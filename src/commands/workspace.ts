import { Command } from "commander";
import * as clack from "@clack/prompts";
import chalk from "chalk";
import {
  findWorkspaceRoot,
  loadWorkspaceConfig,
  updateWorkspaceIntake,
} from "../lib/workspace.js";
import { ExitCode, formatOutput } from "../lib/output.js";
import { exitWithError } from "../lib/cli-errors.js";

/**
 * Workspace-level configuration commands. Today this exposes just the
 * `intake:` block in `workspace.md` — it's the surface `/new-ticket` reads
 * on every run and writes back to on first use. Other top-level workspace
 * fields are managed via `backend configure` or hand-editing.
 */
export function registerWorkspaceCommand(program: Command): void {
  const ws = program
    .command("workspace")
    .description("Workspace-level configuration");

  const intake = ws
    .command("intake")
    .description("Manage the intake config (where new tickets originate, and where they get mirrored to)");

  intake
    .command("show")
    .description("Print the current intake config, or null if unset")
    .action((_opts: unknown, cmd: Command) => {
      const globalOpts = cmd.parent?.parent?.parent?.opts() ?? {};
      const jsonMode = globalOpts.json === true || !process.stdout.isTTY;

      const workspaceRoot = findWorkspaceRoot();
      if (!workspaceRoot) {
        exitWithError(
          "Not inside a Rubber-Ducky workspace. Run `rubber-ducky init` to create one.",
          { json: jsonMode },
          ExitCode.NotFound,
        );
      }

      try {
        const config = loadWorkspaceConfig(workspaceRoot!);
        const intakeConfig = config.intake ?? null;

        if (jsonMode) {
          console.log(formatOutput(
            { success: true, intake: intakeConfig },
            { json: jsonMode }
          ));
        } else {
          if (!intakeConfig) {
            clack.log.info("No intake config set. Run `/new-ticket` or `rubber-ducky workspace intake set` to configure.");
          } else {
            const lines = [
              `primary_backend: ${chalk.cyan(intakeConfig.primary_backend)}`,
              `primary_project: ${chalk.cyan(intakeConfig.primary_project)}`,
            ];
            if (intakeConfig.mirror_to) {
              lines.push(`mirror_to:       ${chalk.cyan(intakeConfig.mirror_to)}`);
            }
            if (intakeConfig.mirror_project) {
              lines.push(`mirror_project:  ${chalk.cyan(intakeConfig.mirror_project)}`);
            }
            clack.log.info(lines.join("\n"));
          }
        }
      } catch (error) {
        exitWithError(error, { json: jsonMode }, ExitCode.Unclassified);
      }
    });

  intake
    .command("set")
    .description("Set or update one or more intake fields")
    .option("--primary-backend <name>", "Backend new tickets originate in (asana | jira | github)")
    .option("--primary-project <id>", "Project / board / repo identifier in the primary backend")
    .option("--mirror-to <name>", "Backend new tickets get mirrored to after intake (optional)")
    .option("--mirror-project <id>", "Project identifier in the mirror backend (required when --mirror-to is set)")
    .option("--clear-mirror", "Remove the mirror_to / mirror_project fields")
    .action((opts: {
      primaryBackend?: string;
      primaryProject?: string;
      mirrorTo?: string;
      mirrorProject?: string;
      clearMirror?: boolean;
    }, cmd: Command) => {
      const globalOpts = cmd.parent?.parent?.parent?.opts() ?? {};
      const jsonMode = globalOpts.json === true || !process.stdout.isTTY;

      const workspaceRoot = findWorkspaceRoot();
      if (!workspaceRoot) {
        exitWithError(
          "Not inside a Rubber-Ducky workspace. Run `rubber-ducky init` to create one.",
          { json: jsonMode },
          ExitCode.NotFound,
        );
      }

      // Validate backend names against the supported set up-front so a
      // typo writes nothing instead of half-writing and bouncing on the
      // next consumer (loadWorkspaceConfig is loose about this).
      const VALID = new Set(["asana", "jira", "github"]);
      if (opts.primaryBackend !== undefined && !VALID.has(opts.primaryBackend)) {
        exitWithError(
          `--primary-backend must be one of: asana, jira, github (got "${opts.primaryBackend}")`,
          { json: jsonMode },
          ExitCode.InvalidInput,
        );
      }
      if (opts.mirrorTo !== undefined && !VALID.has(opts.mirrorTo)) {
        exitWithError(
          `--mirror-to must be one of: asana, jira, github (got "${opts.mirrorTo}")`,
          { json: jsonMode },
          ExitCode.InvalidInput,
        );
      }
      if (opts.mirrorTo !== undefined && opts.mirrorProject === undefined) {
        exitWithError(
          "--mirror-to also requires --mirror-project.",
          { json: jsonMode },
          ExitCode.InvalidInput,
        );
      }
      if (
        opts.primaryBackend === undefined &&
        opts.primaryProject === undefined &&
        opts.mirrorTo === undefined &&
        opts.mirrorProject === undefined &&
        !opts.clearMirror
      ) {
        exitWithError(
          "Nothing to set. Pass at least one of --primary-backend, --primary-project, --mirror-to, --mirror-project, --clear-mirror.",
          { json: jsonMode },
          ExitCode.InvalidInput,
        );
      }

      try {
        const fields: Record<string, unknown> = {};
        if (opts.primaryBackend !== undefined) fields.primary_backend = opts.primaryBackend;
        if (opts.primaryProject !== undefined) fields.primary_project = opts.primaryProject;
        if (opts.clearMirror) {
          fields.mirror_to = null;
          fields.mirror_project = null;
        } else {
          if (opts.mirrorTo !== undefined) fields.mirror_to = opts.mirrorTo;
          if (opts.mirrorProject !== undefined) fields.mirror_project = opts.mirrorProject;
        }

        updateWorkspaceIntake(workspaceRoot!, fields as never);
        const after = loadWorkspaceConfig(workspaceRoot!).intake ?? null;

        if (jsonMode) {
          console.log(formatOutput(
            { success: true, intake: after },
            { json: jsonMode }
          ));
        } else {
          clack.log.success(`Updated intake config in workspace.md.`);
        }
      } catch (error) {
        exitWithError(error, { json: jsonMode }, ExitCode.Unclassified);
      }
    });
}
