import { Command } from "commander";
import * as path from "node:path";
import * as fs from "node:fs";
import chalk from "chalk";
import { createWorkspace } from "../lib/workspace.js";
import { ExitCode, formatOutput, resolveOutputOptions } from "../lib/output.js";

export function registerInitCommand(program: Command): void {
  program
    .command("init")
    .description("Create a new Rubber-Ducky workspace")
    .argument("<directory>", "Target directory (workspace name is derived from its basename)")
    .action(async (directory: string, _opts: unknown, cmd: Command) => {
      const globalOpts = cmd.parent?.opts() ?? {};
      const out = resolveOutputOptions(globalOpts);

      const fullPath = path.resolve(process.cwd(), directory);
      const trimmed = path.basename(fullPath).trim();
      if (!trimmed) {
        console.log(formatOutput(
          { success: false, error: "Workspace name is required" },
          { ...out, humanReadable: "Error: workspace name is required" }
        ));
        process.exit(ExitCode.InvalidInput);
      }

      if (fs.existsSync(fullPath)) {
        const entries = fs.readdirSync(fullPath);
        if (entries.length > 0) {
          const msg =
            `Directory "${fullPath}" already exists and is not empty. ` +
            `init creates a fresh workspace — please choose an empty directory or remove existing content first.`;
          console.log(formatOutput(
            { success: false, error: msg },
            { ...out, humanReadable: `Error: ${msg}` }
          ));
          process.exit(ExitCode.StateConflict);
        }
      }

      try {
        const result = await createWorkspace({
          name: trimmed,
          targetDir: fullPath,
        });

        if (out.json) {
          console.log(formatOutput(
            {
              success: true,
              workspacePath: result.workspacePath,
              filesCreated: result.filesCreated,
              dirsCreated: result.dirsCreated,
            },
            out
          ));
          return;
        }

        const lines = [
          chalk.green(`✓ Created workspace at ${chalk.bold(result.workspacePath)}`),
          "",
          chalk.bold("Next steps:"),
          `  1. ${chalk.cyan(`cd ${path.relative(process.cwd(), fullPath) || fullPath}`)}`,
          `  2. ${chalk.cyan("claude")}`,
          `  3. Type ${chalk.cyan("good morning")} to start your first day`,
          "",
          `To wire up an integration (Asana, Jira, GitHub, or any pp-CLI), run ${chalk.cyan("/connect <name>")} from inside Claude.`,
        ];
        console.log(lines.join("\n"));
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Unknown error";
        console.log(formatOutput(
          { success: false, error: msg },
          { ...out, humanReadable: `Error: ${msg}` }
        ));
        process.exit(ExitCode.Unclassified);
      }
    });
}
