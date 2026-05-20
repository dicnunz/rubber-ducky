import { Command } from "commander";
import * as path from "node:path";
import * as clack from "@clack/prompts";
import chalk from "chalk";
import {
  findWorkspaceRoot,
  loadWorkspaceConfig,
} from "../lib/workspace.js";
import {
  assertCapability,
  getBackend,
  type Backend,
  type BackendCredentials,
  requireCredentials,
  VALID_STATUSES,
  type Status,
  type TaskPage,
} from "../lib/backend.js";
import type { BackendConfig } from "../lib/templates.js";
import {
  loadTaskPage,
  applyFrontmatterUpdates,
  TaskPageError,
} from "../lib/task-page.js";
import {
  ConfirmError,
  consumeToken,
  type ConfirmTokenRecord,
} from "../lib/confirm.js";
import { logWriteAction } from "../lib/writeback.js";
import {
  postBacklinks,
  findOtherBackendForBacklink,
  type BacklinkSide,
} from "../lib/backlinks.js";
import { appendLog } from "../lib/wiki.js";
import {
  ExitCode,
  formatOutput,
  resolveOutputFromAnyDepth,
  type OutputOptions,
} from "../lib/output.js";
import { exitWithError } from "../lib/cli-errors.js";

/**
 * `rubber-ducky push | comment | transition` — the hard-action CLI verbs.
 * Each one requires `--confirm-token <tok>` and consumes the token through
 * {@link consumeToken} *before* invoking the underlying backend write. A
 * skill that issues a token via `rubber-ducky confirm request` and then
 * skips calling one of these verbs has not authorized a write — the
 * external system stays untouched.
 *
 * This is the CLI-level enforcement promised by the plan's locked
 * principle: the confirm-token is meaningless until it crosses the gate
 * inside the verb that performs the write, so no markdown drift in a
 * skill can sneak past it.
 *
 * Action descriptors used with `confirm request --action`:
 *   - `<backend>.push`        (e.g. `github.push`)
 *   - `<backend>.comment`     (e.g. `jira.comment`)
 *   - `<backend>.transition`  (e.g. `asana.transition`)
 *
 * The descriptor convention matches `settings.confirm.<transport>.<verb>`
 * so per-action overrides land naturally.
 */
export function registerWritebackCommands(program: Command): void {
  registerPushCommand(program);
  registerCommentCommand(program);
  registerTransitionCommand(program);
}

// --------------------------------------------------------------------------
// push
// --------------------------------------------------------------------------

function registerPushCommand(program: Command): void {
  program
    .command("push")
    .description("Push a wiki task page to an external backend as a new ticket (consumes a confirm-token)")
    .argument("<task-file>", "Path to the task page (relative to the workspace root)")
    .requiredOption(
      "--backend <type>",
      "Backend to push to (github | jira | asana). Must be configured in workspace.md.",
    )
    .requiredOption(
      "--confirm-token <token>",
      "Token from `rubber-ducky confirm request --action <backend>.push`. Consumed before the write.",
    )
    .option(
      "--allow-overwrite",
      "Permit pushing a task that already has a <backend>_ref set. Without this flag, push refuses to create a duplicate ticket. Use only after deliberately confirming the existing ticket should be abandoned.",
    )
    .action(async (
      taskFile: string,
      opts: { backend: string; confirmToken: string; allowOverwrite?: boolean },
      cmd: Command,
    ) => {
      const out = resolveOutputFromAnyDepth(cmd);
      const workspaceRoot = requireWorkspace(out);
      const action = `${opts.backend}.push`;

      try {
        const consumed = consumeToken(workspaceRoot, opts.confirmToken, action);
        auditConsume(workspaceRoot, consumed);
      } catch (error) {
        handleConfirmError(error, out, action);
      }

      try {
        // Load the task page first so the idempotency check can surface
        // the duplicate-push failure with a clearer error than "no
        // backend configured." A duplicate is a user-state problem, not
        // a config problem — the message should match the cause.
        const { taskPage, fullPath } = loadTaskPage(workspaceRoot, taskFile);

        // Idempotency gate: refuse to push when the task already carries
        // a ref for this backend. The confirm-token authorizes "yes,
        // push"; it does not authorize "yes, abandon the existing ticket
        // and create a new one." Without this check, an agent
        // re-invoking `/push` on an already-pushed page would silently
        // create a duplicate ticket and orphan the original from the wiki.
        const existingRef = readExistingRef(taskPage, opts.backend);
        if (existingRef && !opts.allowOverwrite) {
          exitWithError(
            `Task already has ${backendRefField(opts.backend)}=${existingRef}. ` +
              `Refusing to create a duplicate ticket. Pass --allow-overwrite to override after ` +
              `confirming the existing ticket should be abandoned.`,
            out,
            ExitCode.StateConflict,
          );
        }

        const { backend, config } = resolveAndCheckBackend(
          workspaceRoot,
          opts.backend,
          "push",
          out,
        );

        const result = await backend.push(taskPage);

        // F2 ordering: audit-log first, then stamp wiki frontmatter.
        // BOTH local-side updates run best-effort because the external
        // ticket already exists by this point — a thrown error here
        // would mislead the user into retrying and creating a duplicate.
        const audit = bestEffortAuditLog(
          () =>
            logWriteAction(
              workspaceRoot,
              {
                action: "push",
                backend: opts.backend,
                target: result.ref,
                payload: { ref: result.ref, url: result.url },
              },
              result.url,
            ),
          `push ${result.url} succeeded`,
        );

        const nowIso = new Date().toISOString();
        const refField = backendRefField(opts.backend);
        const updates: Record<string, unknown> = {
          [refField]: result.url,
          pushed: nowIso,
          updated: nowIso,
        };
        if (opts.backend === "jira") {
          // Pushing to Jira implies the answer to "was Jira needed?"
          updates.jira_needed = "yes";
        }
        const frontmatterWarning = bestEffortFrontmatter(
          fullPath,
          updates,
          `push ${result.url} succeeded`,
        );

        // Discriminator for callers that branch on backend type.
        void config;

        // Cross-backend backlinks: if this page already had a ref on
        // the OTHER backend, post a comment on each side pointing at
        // its sibling. Best-effort — the remote ticket creation
        // already succeeded, so a failure here is a stderr warning,
        // never a non-zero exit (which would invite a duplicate-push
        // retry). The marker check inside `postBacklinks` makes the
        // retry idempotent if the user does rerun.
        const backlinkWarnings = await tryPostBacklinks({
          workspaceRoot,
          createdBackend: opts.backend,
          createdUrl: result.url,
          taskPage,
        });

        if (out.json) {
          console.log(
            formatOutput(
              {
                success: true,
                backend: opts.backend,
                ref: result.ref,
                url: result.url,
                task: path.relative(workspaceRoot, fullPath),
                ...(audit.entry ? { auditEntry: audit.entry } : {}),
                ...(audit.warning ? { auditWarning: audit.warning } : {}),
                ...(frontmatterWarning
                  ? { frontmatterWarning }
                  : {}),
                ...(backlinkWarnings.length > 0
                  ? { backlinkWarnings }
                  : {}),
              },
              out,
            ),
          );
        } else {
          clack.log.success(
            `Pushed ${chalk.cyan(taskFile)} to ${chalk.bold(opts.backend)}: ${chalk.bold(result.url)}`,
          );
          if (audit.warning) clack.log.warn(audit.warning);
          if (frontmatterWarning) clack.log.warn(frontmatterWarning);
          for (const warning of backlinkWarnings) clack.log.warn(warning);
        }
      } catch (error) {
        handleWritebackError(error, out);
      }
    });
}

/**
 * Surface the existing backend-specific ref on a TaskPage so the
 * duplicate-push guard reports the value the user needs to look at.
 * Returns null when no ref exists yet (the legitimate first-push case).
 */
function readExistingRef(
  taskPage: { gh_ref: string | null; jira_ref: string | null; asana_ref: string | null },
  backendName: string,
): string | null {
  switch (backendName) {
    case "github":
      return taskPage.gh_ref;
    case "jira":
      return taskPage.jira_ref;
    case "asana":
      return taskPage.asana_ref;
    default:
      return null;
  }
}

/**
 * Apply a frontmatter update under the principle "the external write
 * already happened — local-side bookkeeping must not abort the success
 * path." Returns a warning string on failure (for inclusion in the JSON
 * envelope) and undefined on success. The remote write's audit log is
 * the source of truth; the frontmatter is convenience.
 */
function bestEffortFrontmatter(
  fullPath: string,
  updates: Record<string, unknown>,
  contextLabel: string,
): string | undefined {
  try {
    applyFrontmatterUpdates(fullPath, updates);
    return undefined;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    return (
      `${contextLabel} but wiki frontmatter update failed: ${reason}. ` +
      `The remote write is recorded in wiki/log.md; the task page may need a manual sync.`
    );
  }
}

// --------------------------------------------------------------------------
// comment
// --------------------------------------------------------------------------

function registerCommentCommand(program: Command): void {
  program
    .command("comment")
    .description("Post a comment on an external ticket linked from a wiki task page (consumes a confirm-token)")
    .argument("<task-file>", "Path to the task page (relative to the workspace root)")
    .requiredOption(
      "--backend <type>",
      "Backend to comment on (github | jira | asana). Must be configured in workspace.md.",
    )
    .requiredOption(
      "--text <text>",
      "Comment body. Pass via shell-quoted argument or `--text \"$(cat file.md)\"`.",
    )
    .requiredOption(
      "--confirm-token <token>",
      "Token from `rubber-ducky confirm request --action <backend>.comment`. Consumed before the write.",
    )
    .action(async (
      taskFile: string,
      opts: { backend: string; text: string; confirmToken: string },
      cmd: Command,
    ) => {
      const out = resolveOutputFromAnyDepth(cmd);
      const workspaceRoot = requireWorkspace(out);
      const action = `${opts.backend}.comment`;

      if (!opts.text || opts.text.trim().length === 0) {
        exitWithError(
          "Comment --text must be a non-empty string.",
          out,
          ExitCode.InvalidInput,
        );
      }

      try {
        const consumed = consumeToken(workspaceRoot, opts.confirmToken, action);
        auditConsume(workspaceRoot, consumed);
      } catch (error) {
        handleConfirmError(error, out, action);
      }

      try {
        const { backend } = resolveAndCheckBackend(
          workspaceRoot,
          opts.backend,
          "comment",
          out,
        );
        const { taskPage, fullPath } = loadTaskPage(workspaceRoot, taskFile);

        const result = await backend.comment(taskPage, opts.text);

        // F2 ordering: audit first (best-effort), then frontmatter
        // (also best-effort). Both local-side steps run under the
        // "external write already happened — don't lie about it" rule.
        const targetRef = pickRef(taskPage, opts.backend);
        const audit = bestEffortAuditLog(
          () =>
            logWriteAction(
              workspaceRoot,
              {
                action: "comment",
                backend: opts.backend,
                target: targetRef,
                payload: { text: opts.text },
              },
              result.commentUrl,
            ),
          `comment ${result.commentUrl} posted`,
        );

        const nowIso = new Date().toISOString();
        const frontmatterWarning = bestEffortFrontmatter(
          fullPath,
          {
            comment_count: taskPage.comment_count + 1,
            updated: nowIso,
          },
          `comment ${result.commentUrl} posted`,
        );

        if (out.json) {
          console.log(
            formatOutput(
              {
                success: true,
                backend: opts.backend,
                target: targetRef,
                commentUrl: result.commentUrl,
                task: path.relative(workspaceRoot, fullPath),
                ...(audit.entry ? { auditEntry: audit.entry } : {}),
                ...(audit.warning ? { auditWarning: audit.warning } : {}),
                ...(frontmatterWarning ? { frontmatterWarning } : {}),
              },
              out,
            ),
          );
        } else {
          clack.log.success(
            `Commented on ${chalk.bold(opts.backend)} (${chalk.cyan(targetRef)}): ${result.commentUrl}`,
          );
          if (audit.warning) clack.log.warn(audit.warning);
          if (frontmatterWarning) clack.log.warn(frontmatterWarning);
        }
      } catch (error) {
        handleWritebackError(error, out);
      }
    });
}

// --------------------------------------------------------------------------
// transition
// --------------------------------------------------------------------------

function registerTransitionCommand(program: Command): void {
  program
    .command("transition")
    .description("Transition a task's status in both the wiki and the linked backend (consumes a confirm-token)")
    .argument("<task-file>", "Path to the task page (relative to the workspace root)")
    .requiredOption(
      "--backend <type>",
      "Backend to transition (github | jira | asana). Must be configured in workspace.md.",
    )
    .requiredOption(
      "--to <status>",
      `Target status (one of: ${VALID_STATUSES.join(", ")})`,
    )
    .requiredOption(
      "--confirm-token <token>",
      "Token from `rubber-ducky confirm request --action <backend>.transition`. Consumed before the write.",
    )
    .action(async (
      taskFile: string,
      opts: { backend: string; to: string; confirmToken: string },
      cmd: Command,
    ) => {
      const out = resolveOutputFromAnyDepth(cmd);
      const workspaceRoot = requireWorkspace(out);
      const action = `${opts.backend}.transition`;

      if (!(VALID_STATUSES as readonly string[]).includes(opts.to)) {
        exitWithError(
          `--to must be one of: ${VALID_STATUSES.join(", ")} (got "${opts.to}").`,
          out,
          ExitCode.InvalidInput,
        );
      }

      try {
        const consumed = consumeToken(workspaceRoot, opts.confirmToken, action);
        auditConsume(workspaceRoot, consumed);
      } catch (error) {
        handleConfirmError(error, out, action);
      }

      try {
        const { backend } = resolveAndCheckBackend(
          workspaceRoot,
          opts.backend,
          "transition",
          out,
        );
        const { taskPage, fullPath } = loadTaskPage(workspaceRoot, taskFile);
        const target = opts.to as Status;

        const result = await backend.transition(taskPage, target);

        // F2 ordering: audit first (best-effort), then frontmatter
        // (also best-effort). External transition already applied.
        const targetRef = pickRef(taskPage, opts.backend);
        const audit = bestEffortAuditLog(
          () =>
            appendLog(
              workspaceRoot,
              `[write-back] transition → ${opts.backend} (${targetRef}): ${result.previousStatus} → ${result.newStatus}`,
            ),
          `transition ${result.previousStatus} → ${result.newStatus} applied`,
        );

        const nowIso = new Date().toISOString();
        const updates: Record<string, unknown> = {
          status: result.newStatus,
          updated: nowIso,
        };
        if (result.newStatus === "done") {
          updates.closed = nowIso;
        }
        const frontmatterWarning = bestEffortFrontmatter(
          fullPath,
          updates,
          `transition ${result.previousStatus} → ${result.newStatus} applied`,
        );

        if (out.json) {
          console.log(
            formatOutput(
              {
                success: true,
                backend: opts.backend,
                target: targetRef,
                previousStatus: result.previousStatus,
                newStatus: result.newStatus,
                task: path.relative(workspaceRoot, fullPath),
                ...(audit.entry ? { auditEntry: audit.entry } : {}),
                ...(audit.warning ? { auditWarning: audit.warning } : {}),
                ...(frontmatterWarning ? { frontmatterWarning } : {}),
              },
              out,
            ),
          );
        } else {
          clack.log.success(
            `Transitioned ${chalk.cyan(taskFile)} on ${chalk.bold(opts.backend)}: ` +
              `${result.previousStatus} → ${result.newStatus}`,
          );
          if (audit.warning) clack.log.warn(audit.warning);
          if (frontmatterWarning) clack.log.warn(frontmatterWarning);
        }
      } catch (error) {
        handleWritebackError(error, out);
      }
    });
}

// --------------------------------------------------------------------------
// shared helpers
// --------------------------------------------------------------------------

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

/**
 * Look up the requested backend in workspace.md, instantiate it with the
 * right credentials, and assert that it supports the requested capability.
 * Exits the process with a typed code on any failure — these are
 * preconditions that command actions don't proceed without.
 */
function resolveAndCheckBackend(
  workspaceRoot: string,
  backendName: string,
  capability: "push" | "comment" | "transition",
  out: OutputOptions,
): { backend: Backend; config: BackendConfig } {
  if (backendName !== "github" && backendName !== "jira" && backendName !== "asana") {
    exitWithError(
      `--backend must be one of: github, jira, asana (got "${backendName}").`,
      out,
      ExitCode.InvalidInput,
    );
  }

  const workspace = loadWorkspaceConfig(workspaceRoot);
  const config = workspace.backends.find((b) => b.type === backendName);
  if (!config) {
    exitWithError(
      `Backend "${backendName}" is not configured in this workspace. Run \`/connect ${backendName}\` first.`,
      out,
      ExitCode.NotFound,
    );
  }

  let credentials: BackendCredentials;
  try {
    credentials = requireCredentials(config);
  } catch (error) {
    exitWithError(error, out, ExitCode.AuthError);
  }

  const backend = getBackend(config, credentialsToOptions(credentials));

  try {
    assertCapability(backend, capability);
  } catch (error) {
    exitWithError(error, out, ExitCode.InvalidInput);
  }

  return { backend, config };
}

function credentialsToOptions(
  credentials: BackendCredentials,
): { token?: string; email?: string; apiToken?: string } {
  switch (credentials.type) {
    case "asana":
      return { token: credentials.accessToken };
    case "jira":
      return { email: credentials.email, apiToken: credentials.apiToken };
    case "github":
      return {};
  }
}

/**
 * Which frontmatter field carries the ref for a given backend. Centralized
 * so adding or renaming a backend ref only touches one map.
 */
function backendRefField(backendName: string): string {
  switch (backendName) {
    case "github":
      return "gh_ref";
    case "jira":
      return "jira_ref";
    case "asana":
      return "asana_ref";
    default:
      // resolveAndCheckBackend already filtered this; the default is a
      // defensive guard, not a reachable branch under normal flow.
      throw new Error(`No ref field mapping for backend "${backendName}"`);
  }
}

function pickRef(
  taskPage: { gh_ref: string | null; jira_ref: string | null; asana_ref: string | null; ref: string | null },
  backendName: string,
): string {
  switch (backendName) {
    case "github":
      return taskPage.gh_ref ?? taskPage.ref ?? "(unknown)";
    case "jira":
      return taskPage.jira_ref ?? taskPage.ref ?? "(unknown)";
    case "asana":
      return taskPage.asana_ref ?? taskPage.ref ?? "(unknown)";
    default:
      return taskPage.ref ?? "(unknown)";
  }
}

function handleConfirmError(
  error: unknown,
  out: OutputOptions,
  action: string,
): never {
  if (error instanceof ConfirmError) {
    const code =
      error.reason === "missing" || error.reason === "expired"
        ? ExitCode.NotFound
        : error.reason === "action_mismatch" || error.reason === "session_mismatch"
          ? ExitCode.StateConflict
          : ExitCode.InvalidInput;
    exitWithError(
      `${error.message} (expected action: ${action})`,
      out,
      code,
    );
  }
  exitWithError(error, out, ExitCode.Unclassified);
}

/**
 * Audit the consumption of a confirm-token on the same `[confirm] consume`
 * line the standalone `rubber-ducky confirm consume` command produces, so
 * the wiki log records every consumption symmetrically — whether the
 * token was burned by a hard-action verb in-process or by the standalone
 * verb. Without this, skills using the verbs would issue → write without
 * a paired consume line, which would defeat the trail-based drift
 * detection the audit log is meant to support.
 */
function auditConsume(
  workspaceRoot: string,
  record: ConfirmTokenRecord,
): void {
  try {
    appendLog(
      workspaceRoot,
      `[confirm] consume ${record.action} (policy=${record.policy})`,
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    process.stderr.write(
      `warning: confirm audit-log update failed (${reason}); the consume succeeded but wiki/log.md is out of sync.\n`,
    );
  }
}

/**
 * Best-effort wrapper around an audit-log write performed after a
 * successful remote operation. Same principle as
 * {@link bestEffortFrontmatter}: the external write already happened, so
 * an audit-log failure must NOT roll back the user-facing success path —
 * a retry caused by a misreported failure would create a duplicate
 * remote artifact (the exact case the duplicate-push guard is meant to
 * prevent). A failure surfaces as a stderr warning and as an
 * `auditWarning` field in the JSON envelope so the trail loss is loud
 * without being fatal.
 *
 * The deliberate cost: a missing `[write-back]` line in `wiki/log.md`
 * is harder to spot than a thrown error, so drift detection on the log
 * cannot assume every successful write has a paired entry. The
 * `frontmatterWarning`/`auditWarning` JSON fields are the
 * machine-readable signal that something went wrong on the local side.
 */
/** @internal exported for unit testing of the failure path. */
export function bestEffortAuditLog<T extends { entry: string }>(
  write: () => T,
  contextLabel: string,
): { entry?: string; warning?: string } {
  try {
    const result = write();
    return { entry: result.entry };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    const warning =
      `${contextLabel} but wiki/log.md update failed: ${reason}. ` +
      `The remote write succeeded; drift detection on the wiki log will miss this entry.`;
    process.stderr.write(`warning: ${warning}\n`);
    return { warning };
  }
}

/**
 * Resolve the human label and Backend instance for a given backend
 * type. Throws inside the caller's try/catch so backlink failures stay
 * best-effort — never reaches the user as a non-zero exit.
 */
function resolveBacklinkSide(
  workspaceRoot: string,
  backendType: "asana" | "jira",
  url: string,
): BacklinkSide {
  const workspace = loadWorkspaceConfig(workspaceRoot);
  const config = workspace.backends.find((b) => b.type === backendType);
  if (!config) {
    throw new Error(
      `Backend "${backendType}" is not configured in this workspace`,
    );
  }
  const credentials = requireCredentials(config);
  const backend = getBackend(config, credentialsToOptions(credentials));
  return {
    backend,
    label: backendType === "asana" ? "Asana" : "Jira",
    url,
  };
}

/**
 * Drive the backlink helper from the push command, returning warning
 * strings for the caller to surface. Any thrown error (missing config,
 * missing credentials, backend instantiation failure) becomes a single
 * warning — the principle is the same one `bestEffortAuditLog` rests
 * on: the remote ticket already exists, and a thrown error would
 * mislead the user into a retry that the duplicate-push guard would
 * then refuse.
 */
async function tryPostBacklinks(args: {
  workspaceRoot: string;
  createdBackend: string;
  createdUrl: string;
  taskPage: TaskPage;
}): Promise<string[]> {
  const other = findOtherBackendForBacklink(args.createdBackend, args.taskPage);
  if (!other) return [];

  if (args.createdBackend !== "asana" && args.createdBackend !== "jira") {
    return [];
  }
  const createdType: "asana" | "jira" = args.createdBackend;

  try {
    const existingSide = resolveBacklinkSide(
      args.workspaceRoot,
      other.type,
      other.url,
    );
    const createdSide = resolveBacklinkSide(
      args.workspaceRoot,
      createdType,
      args.createdUrl,
    );

    // Stamp the freshly-minted URL on the TaskPage so the created-side
    // `backend.comment()` can read its own ref out of the matching
    // `<backend>_ref` field. The original taskPage object came off
    // disk before the push wrote the ref — without this merge, the
    // created-side comment call has no target to act on.
    const refField = backendRefField(createdType);
    const taskPageWithNewRef: TaskPage = {
      ...args.taskPage,
      [refField]: args.createdUrl,
    } as TaskPage;

    const result = await postBacklinks({
      existing: existingSide,
      created: createdSide,
      taskPage: taskPageWithNewRef,
    });

    for (const warning of result.warnings) {
      process.stderr.write(`warning: ${warning}\n`);
    }
    return result.warnings;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const warning =
      `Cross-backend backlink skipped: ${reason}. ` +
      `The primary push succeeded; rerun push once the other backend is configured to add the link.`;
    process.stderr.write(`warning: ${warning}\n`);
    return [warning];
  }
}

function handleWritebackError(error: unknown, out: OutputOptions): never {
  if (error instanceof TaskPageError) {
    const code =
      error.reason === "missing"
        ? ExitCode.NotFound
        : ExitCode.InvalidInput;
    exitWithError(error, out, code);
  }
  exitWithError(error, out, ExitCode.ExternalError);
}
