import { Command } from "commander";
import chalk from "chalk";
import { ExitCode, formatOutput, resolveOutputOptions } from "../lib/output.js";
import { exitWithError } from "../lib/cli-errors.js";
import { findWorkspaceRoot } from "../lib/workspace.js";
import {
  getPpStatus,
  listLibrary,
  whereIs,
  findGaps,
  isValidPpName,
  PP_NPM,
  ppInstallCommand,
} from "../lib/pp.js";

export function registerPpCommand(program: Command): void {
  const pp = program
    .command("pp")
    .description(`Printing Press awareness: report installed CLIs and project gaps. Browse the upstream catalog with \`${PP_NPM} list\`.`);

  pp.command("status")
    .description("Report PP binary install state and local library size")
    .action((_opts: unknown, cmd: Command) => {
      const globalOpts = cmd.parent?.parent?.opts() ?? {};
      const out = resolveOutputOptions(globalOpts);

      try {
        const status = getPpStatus();
        const human = renderStatusHuman(status);
        console.log(
          formatOutput(
            { success: true, ...status },
            { ...out, humanReadable: human },
          ),
        );
      } catch (error) {
        exitWithError(error, out, ExitCode.Unclassified);
      }
    });

  pp.command("installed")
    .description("List Printing Press CLIs printed locally (under ~/printing-press/library/)")
    .action((_opts: unknown, cmd: Command) => {
      const globalOpts = cmd.parent?.parent?.opts() ?? {};
      const out = resolveOutputOptions(globalOpts);

      try {
        const installed = listLibrary();
        console.log(
          formatOutput(
            { success: true, count: installed.length, entries: installed },
            { ...out, humanReadable: renderInstalledTable(installed) },
          ),
        );
      } catch (error) {
        exitWithError(error, out, ExitCode.Unclassified);
      }
    });

  pp.command("gap")
    .description("Cross-reference project data_sources against installed PP CLIs")
    .argument("[project]", "Specific project slug; omit to scan all projects")
    .action((project: string | undefined, _opts: unknown, cmd: Command) => {
      const globalOpts = cmd.parent?.parent?.opts() ?? {};
      const out = resolveOutputOptions(globalOpts);

      const workspaceRoot = findWorkspaceRoot();
      if (!workspaceRoot) {
        exitWithError(
          "Not inside a Rubber-Ducky workspace. Run `rubber-ducky init` to create one.",
          out,
          ExitCode.NotFound,
        );
      }

      try {
        const report = findGaps(workspaceRoot, project);
        console.log(
          formatOutput(
            {
              success: true,
              project: project ?? null,
              gaps: report.gaps,
              ignored: report.ignored,
            },
            { ...out, humanReadable: renderGapReport(report, project) },
          ),
        );
      } catch (error) {
        exitWithError(error, out, ExitCode.Unclassified);
      }
    });

  pp.command("where")
    .description("Print the local path for an installed Printing Press CLI")
    .argument("<name>", "Catalog entry name (e.g., mercury, notion, stripe)")
    .action((name: string, _opts: unknown, cmd: Command) => {
      const globalOpts = cmd.parent?.parent?.opts() ?? {};
      const out = resolveOutputOptions(globalOpts);

      if (!isValidPpName(name)) {
        exitWithError(
          `Invalid CLI name "${name}". Names must start with a lowercase letter or digit and may contain only lowercase letters, digits, and hyphens.`,
          out,
          ExitCode.InvalidInput,
        );
      }

      try {
        const resolved = whereIs(name);
        if (!resolved) {
          exitWithError(
            `Printing Press CLI "${name}" is not installed. Run \`${ppInstallCommand(name)}\` to print it.`,
            out,
            ExitCode.NotFound,
          );
        }
        console.log(
          formatOutput(
            { success: true, name, path: resolved },
            { ...out, humanReadable: resolved },
          ),
        );
      } catch (error) {
        exitWithError(error, out, ExitCode.Unclassified);
      }
    });
}

function renderStatusHuman(status: ReturnType<typeof getPpStatus>): string {
  const lines: string[] = [];
  const bin = status.binary;
  if (bin.installed) {
    const versionPart = bin.version ? ` ${bin.version}` : "";
    const pathPart = bin.path ? ` (${bin.path})` : "";
    lines.push(`${chalk.bold("binary:")}   printing-press${versionPart}${pathPart}`);
  } else if (bin.error) {
    lines.push(`${chalk.bold("binary:")}   present but version probe failed — ${bin.error}`);
  } else {
    lines.push(
      `${chalk.bold("binary:")}   \`printing-press\` not on PATH (only needed to author new CLIs). ` +
        `To install published CLIs, run \`${PP_NPM} install <name>\` — no Go toolchain required.`,
    );
  }
  lines.push(`${chalk.bold("library:")}  ${status.library.path} — ${status.library.count} CLI(s) printed`);
  return lines.join("\n");
}

function renderInstalledTable(installed: ReturnType<typeof listLibrary>): string {
  if (installed.length === 0) {
    return `No PP CLIs installed locally. Run \`${ppInstallCommand("<name>")}\` to print one.`;
  }
  const header = `${pad("NAME", 20)} ${pad("CLI", 24)} ${pad("MCP", 24)} PATH`;
  const body = installed.map((c) =>
    `${pad(c.name, 20)} ${pad(c.cliBinaryName, 24)} ${pad(c.mcpBinaryName, 24)} ${c.path}`,
  );
  return [header, ...body].join("\n");
}

function renderGapReport(
  report: ReturnType<typeof findGaps>,
  project: string | undefined,
): string {
  const lines: string[] = [];
  if (project) {
    lines.push(`project: ${project}`);
  } else {
    lines.push("scope: all projects");
  }
  if (report.gaps.length === 0) {
    lines.push("All referenced PP CLIs are installed.");
  } else {
    lines.push("");
    lines.push("gaps:");
    for (const g of report.gaps) {
      lines.push(`  ${g.project} → pp:${g.name}    NOT INSTALLED  → ${g.action}`);
    }
  }
  if (report.ignored.length > 0) {
    lines.push("");
    lines.push("non-PP entries (informational):");
    for (const i of report.ignored) {
      lines.push(`  ${i.project} → ${i.source}    (${i.reason})`);
    }
  }
  return lines.join("\n");
}

function pad(s: string, width: number): string {
  if (s.length >= width) return s;
  return s + " ".repeat(width - s.length);
}
