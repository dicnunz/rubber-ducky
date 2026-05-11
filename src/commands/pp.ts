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
  listCatalog,
} from "../lib/pp.js";

export function registerPpCommand(program: Command): void {
  const pp = program
    .command("pp")
    .description("Printing Press integration: discover catalog entries, list installed CLIs, find install gaps");

  pp.command("status")
    .description("Report PP binary install state, library count, and catalog freshness")
    .action((_opts: unknown, cmd: Command) => {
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
        const status = getPpStatus(workspaceRoot);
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

  pp.command("list")
    .description("List catalog entries from the local cache (refresh with `rubber-ducky update`)")
    .option("--category <name>", "Filter to a single catalog category")
    .option("--installed", "Show only entries that are printed locally")
    .option("--missing", "Show only entries not yet printed locally")
    .action((opts: { category?: string; installed?: boolean; missing?: boolean }, cmd: Command) => {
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

      if (opts.installed && opts.missing) {
        exitWithError(
          "--installed and --missing are mutually exclusive.",
          out,
          ExitCode.InvalidInput,
        );
      }

      try {
        let entries = listCatalog(workspaceRoot);
        if (opts.category) {
          entries = entries.filter((e) => e.category === opts.category);
        }
        if (opts.installed) {
          entries = entries.filter((e) => e.installed);
        }
        if (opts.missing) {
          entries = entries.filter((e) => !e.installed);
        }

        const projection = entries.map((e) => ({
          name: e.name,
          displayName: e.displayName,
          category: e.category,
          tier: e.tier,
          verifiedDate: e.verifiedDate,
          installed: e.installed,
        }));

        console.log(
          formatOutput(
            { success: true, count: projection.length, entries: projection },
            { ...out, humanReadable: renderCatalogTable(projection) },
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
    .argument("<name>", "Catalog entry name (e.g., mercury, plaid, telegram)")
    .action((name: string, _opts: unknown, cmd: Command) => {
      const globalOpts = cmd.parent?.parent?.opts() ?? {};
      const out = resolveOutputOptions(globalOpts);

      try {
        const resolved = whereIs(name);
        if (!resolved) {
          exitWithError(
            `Printing Press CLI "${name}" is not installed. Run /printing-press ${name} to print it.`,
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
  } else {
    lines.push(
      `${chalk.bold("binary:")}   not installed — ` +
        "install with `go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest`",
    );
  }
  lines.push(`${chalk.bold("library:")}  ${status.library.path} — ${status.library.count} CLI(s) printed`);
  const cat = status.catalog;
  if (cat.entries === 0) {
    lines.push(`${chalk.bold("catalog:")}  no cache — run \`rubber-ducky update\` to fetch`);
  } else {
    const fetched = cat.fetchedAt ? `, fetched ${cat.fetchedAt}` : "";
    const sha = cat.commitSha ? `, commit ${cat.commitSha.slice(0, 7)}` : "";
    lines.push(`${chalk.bold("catalog:")}  ${cat.entries} entries${fetched}${sha}`);
  }
  return lines.join("\n");
}

interface CatalogRow {
  name: string;
  displayName?: string;
  category?: string;
  tier?: string;
  verifiedDate?: string;
  installed: boolean;
}

function renderCatalogTable(rows: CatalogRow[]): string {
  if (rows.length === 0) return "No catalog entries match.";
  const header = `${pad("NAME", 20)} ${pad("CATEGORY", 24)} ${pad("TIER", 10)} ${pad("VERIFIED", 12)} INSTALLED`;
  const body = rows.map((r) =>
    `${pad(r.name, 20)} ${pad(r.category ?? "—", 24)} ${pad(r.tier ?? "—", 10)} ${pad(r.verifiedDate ?? "—", 12)} ${r.installed ? "yes" : "no"}`,
  );
  return [header, ...body].join("\n");
}

function renderInstalledTable(installed: ReturnType<typeof listLibrary>): string {
  if (installed.length === 0) {
    return "No PP CLIs installed locally. Run /printing-press <name> to print one.";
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
