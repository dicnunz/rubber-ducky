import { Command } from "commander";
import * as path from "node:path";
import * as clack from "@clack/prompts";
import { findWorkspaceRoot } from "../lib/workspace.js";
import { formatOutput, ExitCode } from "../lib/output.js";
import { exitWithError } from "../lib/cli-errors.js";
import { findJiraCandidates } from "../lib/triage-candidates.js";

export function registerTriageCandidatesCommand(program: Command): void {
  program
    .command("triage-candidates")
    .description(
      "Scan an Asana page for Jira key mentions present in the workspace"
    )
    .argument("<page-path>", "Path to the Asana page file (relative to workspace root or absolute)")
    .action(
      (pagePath: string, _opts: Record<string, unknown>, cmd: Command) => {
        const globalOpts = cmd.parent?.opts() ?? {};
        const jsonMode = globalOpts.json === true || !process.stdout.isTTY;

        const workspaceRoot = findWorkspaceRoot();
        if (!workspaceRoot) {
          exitWithError(
            "Not inside a Rubber-Ducky workspace. Run `rubber-ducky init` to create one.",
            { json: jsonMode },
            ExitCode.NotFound,
          );
        }

        // Resolve page path — if relative, resolve from workspace root
        const resolvedPath = path.isAbsolute(pagePath)
          ? pagePath
          : path.join(workspaceRoot, pagePath);

        try {
          const candidates = findJiraCandidates(resolvedPath, workspaceRoot);

          if (jsonMode) {
            console.log(
              formatOutput(
                { success: true, candidates },
                { json: true, humanReadable: "" }
              )
            );
          } else {
            if (candidates.length === 0) {
              clack.log.info("No Jira candidates found in page body.");
            } else {
              clack.log.info(`Found ${candidates.length} candidate(s):`);
              for (const c of candidates) {
                clack.log.info(`  ${c.jiraKey} (found in ${c.location})`);
              }
            }
          }
        } catch (error) {
          exitWithError(error, { json: jsonMode }, ExitCode.Unclassified);
        }
      }
    );
}
