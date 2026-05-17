import { Command } from "commander";
import * as clack from "@clack/prompts";
import chalk from "chalk";
import { findWorkspaceRoot } from "../lib/workspace.js";
import {
  ConfirmError,
  consumeToken,
  issueToken,
  policyFor,
  pruneExpired,
  TOKEN_TTL_MS,
} from "../lib/confirm.js";
import { appendLog } from "../lib/wiki.js";
import {
  ExitCode,
  formatOutput,
  resolveOutputFromAnyDepth,
  type OutputOptions,
} from "../lib/output.js";
import { exitWithError } from "../lib/cli-errors.js";

/**
 * `rubber-ducky confirm ...` — issuance and validation for the hybrid
 * confirmation gate. Skills use these verbs as the only way to authorize a
 * hard write:
 *
 *   1. Skill calls `confirm request --action <descriptor> --preview <text>`.
 *   2. CLI checks `settings.confirm.<descriptor>` — auto-issues on `auto`,
 *      prompts the user on `preview`. On yes, prints a token to stdout.
 *   3. Skill passes the token to a hard-action CLI verb via
 *      `--confirm-token <tok>`. That verb consumes the token through
 *      `consumeToken` before invoking any external write — making the
 *      gate CLI-enforced, not convention.
 *
 * Every issuance, decline, and consumption lands in `wiki/log.md` so the
 * audit trail is symmetric across all three outcomes.
 */
export function registerConfirmCommand(program: Command): void {
  const confirm = program
    .command("confirm")
    .description("Issue or consume a confirmation token for a hard-write action");

  confirm
    .command("request")
    .description("Request a confirm-token, prompting the user unless the action's policy is `auto`")
    .requiredOption(
      "--action <descriptor>",
      "Action descriptor (e.g. jira.comment, slack.send) — matches settings.confirm.<path>",
    )
    .option(
      "--preview <text>",
      "Structured preview to show the user before they confirm. Ignored when the action's policy is `auto`.",
    )
    .action(async (
      opts: { action: string; preview?: string },
      cmd: Command,
    ) => {
      const out = resolveOutputFromAnyDepth(cmd);
      const workspaceRoot = requireWorkspace(out);

      try {
        // Sweep stale tokens before issuing — cheap insurance against the
        // token directory growing unbounded over a long-running vault.
        pruneExpired(workspaceRoot);

        const policy = policyFor(workspaceRoot, opts.action);
        const requiresPrompt = policy === "preview";

        if (requiresPrompt) {
          // Non-TTY callers can't answer the prompt. Fail closed rather
          // than auto-issue — the whole point of the gate is to surface
          // external writes to a human first. There is no --yes escape
          // hatch on purpose; an unattended caller that needs a token
          // must declare the action `auto` in settings.json so the
          // bypass is recorded as configuration, not as a one-off flag.
          if (!process.stdin.isTTY) {
            safeAppendLog(
              workspaceRoot,
              `[confirm] decline ${opts.action} (reason=non_tty, policy=preview)`,
            );
            exitWithError(
              `Action "${opts.action}" requires confirmation but stdin is not a TTY. ` +
                `Either run in an interactive shell, or set \`confirm.${opts.action} = "auto"\` in settings.json after deliberate review.`,
              out,
              ExitCode.InvalidInput,
            );
          }

          if (opts.preview && opts.preview.trim().length > 0) {
            // `console.log` so the preview ends up on stdout for the
            // user, separate from clack's stderr-flavored prompts.
            console.log(opts.preview.trimEnd());
          }

          const answer = await clack.confirm({
            message: `Confirm ${chalk.bold(opts.action)}?`,
            initialValue: false,
          });
          if (clack.isCancel(answer) || answer !== true) {
            const reason = clack.isCancel(answer) ? "cancelled" : "declined";
            safeAppendLog(
              workspaceRoot,
              `[confirm] decline ${opts.action} (reason=${reason}, policy=preview)`,
            );
            exitWithError(
              `Action "${opts.action}" was not confirmed; no token issued.`,
              out,
              ExitCode.StateConflict,
            );
          }
        }

        const record = issueToken(workspaceRoot, opts.action, policy);

        // Audit every issuance so the wiki log has a paper trail of
        // confirmations parallel to writes. Issuance + consumption pair on
        // matching action descriptors.
        safeAppendLog(
          workspaceRoot,
          `[confirm] issue ${opts.action} (policy=${policy}, expires in ${Math.round(TOKEN_TTL_MS / 1000)}s)`,
        );

        if (out.json) {
          console.log(
            formatOutput(
              {
                success: true,
                token: record.token,
                action: record.action,
                policy: record.policy,
                expiresAtMs: record.expiresAtMs,
              },
              out,
            ),
          );
        } else {
          // Human-readable but still mechanically capturable: a single
          // line beginning with the token so a skill can `awk` it out.
          console.log(record.token);
        }
      } catch (error) {
        handleConfirmError(error, out);
      }
    });

  confirm
    .command("consume")
    .description("Validate a confirm-token and burn it on success — used by hard-action commands as an explicit gate")
    .requiredOption("--token <token>", "Token returned by `confirm request`")
    .requiredOption("--action <descriptor>", "Action descriptor the token must be bound to")
    .action(async (opts: { token: string; action: string }, cmd: Command) => {
      const out = resolveOutputFromAnyDepth(cmd);
      const workspaceRoot = requireWorkspace(out);

      try {
        const record = consumeToken(workspaceRoot, opts.token, opts.action);
        safeAppendLog(
          workspaceRoot,
          `[confirm] consume ${record.action} (policy=${record.policy})`,
        );

        if (out.json) {
          console.log(
            formatOutput(
              {
                success: true,
                action: record.action,
                policy: record.policy,
                issuedAtMs: record.issuedAtMs,
              },
              out,
            ),
          );
        } else {
          clack.log.success(`Confirmed ${chalk.bold(opts.action)} (policy=${record.policy})`);
        }
      } catch (error) {
        handleConfirmError(error, out);
      }
    });
}

function requireWorkspace(out: OutputOptions): string {
  const root = findWorkspaceRoot();
  if (!root) {
    exitWithError(
      "Not inside a Rubber-Ducky workspace. Run `rubber-ducky init` to create one.",
      out,
      ExitCode.NotFound,
    );
  }
  return root;
}

function handleConfirmError(error: unknown, out: OutputOptions): never {
  if (error instanceof ConfirmError) {
    exitWithError(error, out, confirmErrorExitCode(error.reason));
  }
  exitWithError(error, out, ExitCode.Unclassified);
}

/**
 * Map each {@link ConfirmError.reason} to its typed exit code. Kept as a
 * total function (every reason returns) so adding a new reason in
 * `confirm.ts` produces a TypeScript narrowing error here instead of
 * silently falling through to Unclassified.
 */
function confirmErrorExitCode(reason: ConfirmError["reason"]): ExitCode {
  switch (reason) {
    case "missing":
    case "expired":
      return ExitCode.NotFound;
    case "action_mismatch":
    case "session_mismatch":
      return ExitCode.StateConflict;
    case "malformed":
      return ExitCode.InvalidInput;
  }
}

/**
 * Best-effort audit-log append. The audit trail matters but a failure
 * here should never roll back the user-facing operation — confirmed and
 * declined tokens have already produced their effect by the time we log.
 * Surfacing the failure to stderr keeps it visible to operators
 * tail-ing the session without aborting the path.
 */
function safeAppendLog(workspaceRoot: string, message: string): void {
  try {
    appendLog(workspaceRoot, message);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    process.stderr.write(
      `warning: confirm audit-log update failed (${reason}); wiki/log.md is out of sync.\n`,
    );
  }
}
