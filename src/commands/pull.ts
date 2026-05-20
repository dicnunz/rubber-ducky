/**
 * `rubber-ducky pull <backend> [task-file] [--all | --active] [--dry-run]`
 *
 * The keystone reconciliation verb. Applies a backend's current state to
 * an existing wiki task page (or to every page that carries a ref for
 * the requested backend, with `--all`, optionally narrowed to active
 * statuses with `--active`).
 *
 * - `--dry-run` emits typed `PullDelta[]` JSON and writes nothing.
 * - `github` is gracefully skipped — it has no `pull` capability.
 * - Description drift is reported as `{length, hash}` deltas, never
 *   auto-written (issue #111 Q10).
 *
 * See ADR 0005 for the principle this verb rests on: the wiki is the
 * source of truth; pull is the primitive that brings wiki frontmatter
 * back into agreement with the backend on the User's command.
 */

import { Command } from "commander";
import * as clack from "@clack/prompts";
import chalk from "chalk";
import {
  findWorkspaceRoot,
  loadWorkspaceConfig,
} from "../lib/workspace.js";
import {
  getBackend,
  requireCredentials,
  type Backend,
  type BackendCredentials,
} from "../lib/backend.js";
import type { BackendConfig } from "../lib/templates.js";
import {
  ExitCode,
  formatOutput,
  resolveOutputFromAnyDepth,
  summarizeArray,
  type OutputOptions,
} from "../lib/output.js";
import { exitWithError } from "../lib/cli-errors.js";
import {
  pullOne,
  selectPullTargets,
  type BulkPullResult,
  type PullFileResult,
} from "../lib/pull.js";

const VALID_BACKENDS = ["asana", "jira", "github"] as const;
type ValidBackend = (typeof VALID_BACKENDS)[number];

export function registerPullCommand(program: Command): void {
  program
    .command("pull")
    .description(
      "Pull current backend state into an existing wiki task page's frontmatter (or every page with --all / --active)",
    )
    .argument("<backend>", `Backend to pull from (${VALID_BACKENDS.join(" | ")})`)
    .argument("[task-file]", "Path to a single task page (relative to the workspace root). Omit when using --all or --active.")
    .option("--dry-run", "Compute deltas and emit them as JSON; do not modify any file")
    .option("--all", "Process every wiki page that carries a ref for this backend")
    .option("--active", "Process every wiki page with status in {in-progress, in-review, pending, blocked}")
    .action(async (
      backendName: string,
      taskFile: string | undefined,
      opts: { dryRun?: boolean; all?: boolean; active?: boolean },
      cmd: Command,
    ) => {
      const out = resolveOutputFromAnyDepth(cmd);
      const workspaceRoot = requireWorkspace(out);

      if (!(VALID_BACKENDS as readonly string[]).includes(backendName)) {
        exitWithError(
          `<backend> must be one of: ${VALID_BACKENDS.join(", ")} (got "${backendName}").`,
          out,
          ExitCode.InvalidInput,
        );
      }
      const validBackend = backendName as ValidBackend;
      const dryRun = opts.dryRun === true;
      const bulkScope = bulkScopeFromFlags(opts);

      if (bulkScope && taskFile) {
        exitWithError(
          "Pass either <task-file> or a bulk flag (--all / --active), not both.",
          out,
          ExitCode.InvalidInput,
        );
      }
      if (!bulkScope && !taskFile) {
        exitWithError(
          "Provide <task-file>, or use --all / --active for a bulk pull.",
          out,
          ExitCode.InvalidInput,
        );
      }

      const backend = resolveBackendOrExit(workspaceRoot, validBackend, out);

      if (bulkScope) {
        const targets = selectPullTargets({
          workspaceRoot,
          backendName: validBackend,
          activeOnly: bulkScope === "active",
        });
        const results: PullFileResult[] = [];
        for (const target of targets) {
          results.push(
            await pullOne({
              workspaceRoot,
              backend,
              taskFile: target,
              dryRun,
            }),
          );
        }
        const bulk = summarizeBulk(results);
        renderBulk(validBackend, bulk, dryRun, out);
        if (bulk.errored > 0) process.exit(ExitCode.ExternalError);
        return;
      }

      // Single-file mode — taskFile guaranteed defined by the gate above.
      const result = await pullOne({
        workspaceRoot,
        backend,
        taskFile: taskFile as string,
        dryRun,
      });
      renderSingle(result, out);
      if (!result.success) process.exit(ExitCode.ExternalError);
    });
}

// ---------------------------------------------------------------------------
// Bulk helpers
// ---------------------------------------------------------------------------

type BulkScope = "all" | "active";

function bulkScopeFromFlags(opts: {
  all?: boolean;
  active?: boolean;
}): BulkScope | null {
  if (opts.active) return "active";
  if (opts.all) return "all";
  return null;
}

function summarizeBulk(results: PullFileResult[]): BulkPullResult {
  const updated = results.filter((r) => r.success && r.updated).length;
  const skipped = results.filter((r) => r.skipped).length;
  const errored = results.filter((r) => !r.success).length;
  return {
    processed: results.length,
    updated,
    skipped,
    errored,
    results,
  };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderSingle(
  result: PullFileResult,
  out: OutputOptions,
): void {
  if (out.json) {
    console.log(formatOutput(result, out));
    return;
  }

  if (!result.success) {
    clack.log.error(`pull ${result.file} failed: ${result.error}`);
    return;
  }
  if (result.skipped) {
    clack.log.warn(`Skipped ${chalk.cyan(result.file)}: ${result.reason}`);
    return;
  }
  if (!result.updated) {
    clack.log.success(`${chalk.cyan(result.file)} already in sync with ${chalk.bold(result.backend)}`);
    return;
  }
  const verb = result.dryRun ? "Would update" : "Updated";
  clack.log.success(
    `${verb} ${chalk.cyan(result.file)} from ${chalk.bold(result.backend)}:`,
  );
  for (const change of result.changes ?? []) {
    clack.log.info(`  ${change}`);
  }
}

function renderBulk(
  backendName: string,
  bulk: BulkPullResult,
  dryRun: boolean,
  out: OutputOptions,
): void {
  if (out.json) {
    const errors = bulk.results.filter((r) => !r.success);
    console.log(
      formatOutput(
        {
          success: true,
          backend: backendName,
          dryRun,
          processed: bulk.processed,
          updated: bulk.updated,
          skipped: bulk.skipped,
          errored: bulk.errored,
          results: summarizeArray(bulk.results, out),
          errors: summarizeArray(errors, out),
        },
        out,
      ),
    );
    return;
  }

  const headline =
    `Bulk pull ${backendName}: ${bulk.processed} processed, ` +
    `${bulk.updated} updated, ${bulk.skipped} skipped` +
    (bulk.errored > 0 ? `, ${bulk.errored} errored` : "");
  const severity = bulk.errored > 0 ? "error" : "success";
  clack.log[severity](headline);
  for (const r of bulk.results) {
    if (!r.success) {
      clack.log.error(`  ${r.file}: ${r.error}`);
    } else if (r.skipped) {
      clack.log.warn(`  ${r.file}: ${r.reason}`);
    } else if (r.updated) {
      const verb = dryRun ? "would update" : "updated";
      clack.log.info(`  ${r.file}: ${verb} (${(r.changes ?? []).join("; ")})`);
    }
  }
}

// ---------------------------------------------------------------------------
// Backend resolution
// ---------------------------------------------------------------------------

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

function resolveBackendOrExit(
  workspaceRoot: string,
  backendName: ValidBackend,
  out: OutputOptions,
): Backend {
  // GitHub has no `pull` capability but the verb should still load a
  // backend instance so the gracefully-skip path goes through the
  // standard pullOne() flow. We don't need real credentials to construct
  // the github backend — `getBackend` accepts an empty options object
  // for github and `pullOne` short-circuits before any network call.
  if (backendName === "github") {
    const workspace = loadWorkspaceConfig(workspaceRoot);
    const config: BackendConfig = workspace.backends.find(
      (b) => b.type === "github",
    ) ?? { type: "github" };
    return getBackend(config);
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

  return getBackend(config, credentialsToOptions(credentials));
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
