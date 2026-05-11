import { Command } from "commander";
import * as clack from "@clack/prompts";
import * as fs from "node:fs";
import * as path from "node:path";
import chalk from "chalk";
import {
  scanWorkspace,
  scanResultToJson,
  applyFileUpdate,
  type UpdateAction,
} from "../lib/update.js";
import { refreshCatalog, type RefreshResult } from "../lib/catalog.js";
import { ExitCode, formatOutput, resolveOutputOptions, type OutputOptions } from "../lib/output.js";
import { exitWithError } from "../lib/cli-errors.js";

export function registerUpdateCommand(program: Command): void {
  program
    .command("update")
    .description("Update workspace skills, agents, and Printing Press catalog cache")
    .option("--no-catalog", "Skip refreshing the Printing Press catalog from GitHub")
    .action(async (opts: { catalog: boolean }, cmd: Command) => {
      const globalOpts = cmd.parent?.opts() ?? {};
      const out = resolveOutputOptions(globalOpts);
      const workspacePath = process.cwd();

      // Verify this is a workspace
      if (!fs.existsSync(path.join(workspacePath, "workspace.md"))) {
        exitWithError(
          "Not a Rubber-Ducky workspace (workspace.md not found). Run this command from your workspace directory.",
          out,
          ExitCode.NotFound,
        );
      }

      const scan = scanWorkspace(workspacePath);

      let catalog: RefreshResult | null = null;
      if (opts.catalog !== false) {
        catalog = await refreshCatalog(workspacePath);
      }

      if (out.json) {
        await runNonInteractive(scan, catalog, out);
        return;
      }

      await runInteractive(workspacePath, scan, catalog);
    });
}

async function runNonInteractive(
  scan: ReturnType<typeof scanWorkspace>,
  catalog: RefreshResult | null,
  out: OutputOptions,
): Promise<void> {
  const output = formatOutput(
    {
      success: true,
      scan: scanResultToJson(scan, out),
      catalog: catalog
        ? {
            status: catalog.status,
            fetched: catalog.fetched,
            removed: catalog.removed,
            warnings: catalog.warnings,
          }
        : { status: "skipped", fetched: 0, removed: 0, warnings: [] },
    },
    {
      ...out,
      humanReadable: buildHumanSummary(scan) + buildCatalogSummary(catalog),
    }
  );
  console.log(output);
}

async function runInteractive(
  workspacePath: string,
  scan: ReturnType<typeof scanWorkspace>,
  catalog: RefreshResult | null,
): Promise<void> {
  clack.intro(chalk.bold("rubber-ducky update"));

  // Summary
  const total = scan.comparisons.length;
  const unchanged = scan.unchanged.length;
  const modified = scan.modified.length;
  const newCount = scan.newFiles.length;
  const deprecatedCount = scan.deprecated.length;

  clack.log.info(
    `Scanned ${total} bundled template(s): ${unchanged} unchanged, ${modified} modified, ${newCount} new, ${deprecatedCount} deprecated`
  );

  reportCatalogResult(catalog);

  if (modified === 0 && newCount === 0 && deprecatedCount === 0) {
    clack.outro(chalk.green("Everything is up to date!"));
    return;
  }

  const results: Array<{ path: string; action: string }> = [];

  // Handle deprecated files first — these are skills/files that were
  // previously bundled but removed. Offering deletion before installs and
  // overwrites means the workspace converges on the current expected layout.
  for (const file of scan.deprecated) {
    clack.log.warn(
      `${chalk.yellow("Deprecated:")} ${file.relativePath}\n  ${file.description}`
    );

    const action = await clack.select({
      message: `Delete deprecated file ${file.relativePath}?`,
      options: [
        { value: "delete", label: "Delete" },
        { value: "keep", label: "Keep (you may have customized it)" },
      ],
    });

    if (clack.isCancel(action)) {
      clack.cancel("Update cancelled.");
      process.exit(0);
    }

    const updateAction = action as UpdateAction;
    applyFileUpdate(workspacePath, file.relativePath, "", updateAction);
    results.push({ path: file.relativePath, action: updateAction });
  }

  // Handle modified files
  for (const file of scan.modified) {
    clack.log.warn(
      `${chalk.yellow("Modified:")} ${file.relativePath}\n  ${file.description}`
    );

    if (file.diff) {
      const diffLines = file.diff.split("\n").slice(0, 20);
      const preview = diffLines
        .map((line) => {
          if (line.startsWith("+")) return chalk.green(line);
          if (line.startsWith("-")) return chalk.red(line);
          return chalk.dim(line);
        })
        .join("\n");
      const truncated = file.diff.split("\n").length > 20 ? "\n  ... (truncated)" : "";
      clack.log.message(`${preview}${truncated}`);
    }

    const action = await clack.select({
      message: `${file.relativePath} has local modifications. What do you want to do?`,
      options: [
        { value: "keep", label: "Keep local version" },
        { value: "overwrite", label: "Overwrite with bundled version" },
      ],
    });

    if (clack.isCancel(action)) {
      clack.cancel("Update cancelled.");
      process.exit(0);
    }

    const updateAction = action as UpdateAction;
    applyFileUpdate(workspacePath, file.relativePath, file.bundledContent, updateAction);
    results.push({ path: file.relativePath, action: updateAction });
  }

  // Handle new files
  for (const file of scan.newFiles) {
    clack.log.info(
      `${chalk.blue("New:")} ${file.relativePath}\n  ${file.description}`
    );

    const action = await clack.select({
      message: `Install new file ${file.relativePath}?`,
      options: [
        { value: "overwrite", label: "Install" },
        { value: "skip", label: "Skip" },
      ],
    });

    if (clack.isCancel(action)) {
      clack.cancel("Update cancelled.");
      process.exit(0);
    }

    const updateAction = action as UpdateAction;
    applyFileUpdate(workspacePath, file.relativePath, file.bundledContent, updateAction);
    results.push({ path: file.relativePath, action: updateAction });
  }

  // Summary
  const installed = results.filter((r) => r.action === "overwrite").length;
  const kept = results.filter((r) => r.action === "keep").length;
  const skipped = results.filter((r) => r.action === "skip").length;
  const deleted = results.filter((r) => r.action === "delete").length;

  const parts: string[] = [];
  if (installed > 0) parts.push(`${installed} installed/updated`);
  if (deleted > 0) parts.push(`${deleted} deleted`);
  if (kept > 0) parts.push(`${kept} kept`);
  if (skipped > 0) parts.push(`${skipped} skipped`);

  clack.outro(chalk.green(`Done! ${parts.join(", ")}.`));
}

function buildHumanSummary(scan: ReturnType<typeof scanWorkspace>): string {
  const lines: string[] = [];
  lines.push(`Scanned ${scan.comparisons.length} bundled template(s):`);
  lines.push(`  ${scan.unchanged.length} unchanged`);
  lines.push(`  ${scan.modified.length} modified`);
  lines.push(`  ${scan.newFiles.length} new`);
  lines.push(`  ${scan.deprecated.length} deprecated`);

  if (scan.modified.length > 0) {
    lines.push("");
    lines.push("Modified files:");
    for (const f of scan.modified) {
      lines.push(`  ${f.relativePath} — ${f.description}`);
    }
  }

  if (scan.newFiles.length > 0) {
    lines.push("");
    lines.push("New files available:");
    for (const f of scan.newFiles) {
      lines.push(`  ${f.relativePath} — ${f.description}`);
    }
  }

  if (scan.deprecated.length > 0) {
    lines.push("");
    lines.push("Deprecated files (still present, candidates for deletion):");
    for (const f of scan.deprecated) {
      lines.push(`  ${f.relativePath} — ${f.description}`);
    }
  }

  return lines.join("\n");
}

function buildCatalogSummary(catalog: RefreshResult | null): string {
  if (!catalog) return "\n\nPP catalog: skipped";
  if (catalog.status === "skipped") return "\n\nPP catalog: skipped";
  if (catalog.status === "failed") {
    const warn = catalog.warnings[0] ?? "unknown failure";
    return `\n\nPP catalog: failed (${warn})`;
  }
  const removedSuffix = catalog.removed > 0 ? `, ${catalog.removed} stale removed` : "";
  return `\n\nPP catalog: ${catalog.fetched} entries cached${removedSuffix}`;
}

function reportCatalogResult(catalog: RefreshResult | null): void {
  if (!catalog) {
    clack.log.info("PP catalog: skipped (--no-catalog)");
    return;
  }
  if (catalog.status === "ok") {
    const removedSuffix = catalog.removed > 0 ? `, ${catalog.removed} stale removed` : "";
    clack.log.success(`PP catalog: ${catalog.fetched} entries cached${removedSuffix}`);
    for (const warning of catalog.warnings) {
      clack.log.warn(`  ${warning}`);
    }
    return;
  }
  // status === "failed"
  clack.log.warn(
    `PP catalog: refresh failed. ${catalog.warnings.length > 0 ? catalog.warnings[0] : "Existing cache (if any) preserved."}`
  );
}
