import * as clack from "@clack/prompts";
import { formatOutput, ExitCode } from "../lib/output.js";
import {
  assertNoOrphanSentinel,
  OrphanSentinelError,
} from "../lib/merge-sentinel.js";

/**
 * Preflight guard: refuse to proceed if an orphan merge sentinel exists.
 * Emits a structured diagnostic (operation, step, refs, resume/abort
 * commands) so consumers can act on it, then exits `StateConflict` —
 * the typed code for "the workspace is in a state that conflicts with
 * what you're trying to do."
 *
 * Bypasses `exitWithError` because the diagnostic is structured (carries
 * fields beyond a single message string) — the consolidated helper would
 * collapse it to `{success: false, error}`. This is the same pattern the
 * `merge` and `validate` commands use for their structured failures.
 *
 * Every vault-mutating command (merge, migrate, ingest) calls this at
 * the top of its action handler so the output shape is consistent and
 * new commands get the right guard by calling one function.
 */
export function guardOrphanSentinel(
  workspaceRoot: string,
  jsonMode: boolean,
): void {
  try {
    assertNoOrphanSentinel(workspaceRoot);
  } catch (error) {
    if (error instanceof OrphanSentinelError) {
      const { orphan } = error;
      const { sentinel } = orphan;
      if (jsonMode) {
        console.log(
          formatOutput(
            {
              success: false,
              error: "interrupted-transaction",
              operation: sentinel.operation,
              step: sentinel.step,
              asanaRef: sentinel.args.asanaRef,
              jiraRef: sentinel.args.jiraRef,
              resumeCommand: orphan.resumeCommand,
              abortCommand: orphan.abortCommand,
            },
            { json: true, humanReadable: error.message },
          ),
        );
      } else {
        clack.log.error(error.message);
        clack.log.info(`  Resume: ${orphan.resumeCommand}`);
        clack.log.info(`  Abort:  ${orphan.abortCommand}`);
      }
      process.exit(ExitCode.StateConflict);
    }
    throw error;
  }
}
