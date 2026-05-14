/**
 * Shared utilities for ingest orchestration across all backends.
 *
 * This module provides the types, dedup logic, page generation, and scope
 * resolution that both Asana and Jira ingest modules share. Extracting
 * these prevents duplication and ensures consistent behavior regardless
 * of which backend is used.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { stringify as yamlStringify } from "yaml";
import type { TaskPage } from "./backend.js";
import type { IngestScope } from "./workspace.js";
import { parseFrontmatter } from "./frontmatter.js";
import { rebuildIndex, appendLog } from "./wiki.js";
import { ExitCode, summarizeArray, type ArrayEnvelope } from "./output.js";

// ---------------------------------------------------------------------------
// Concurrency
// ---------------------------------------------------------------------------

/**
 * Worker count for bulk-ingest `mapWithConcurrency` loops. Per PRD #74, the
 * per-backend Bottleneck limiter is the authoritative throttle, so this value
 * only bounds the local async fan-out — not the outbound request rate.
 */
export const BULK_INGEST_CONCURRENCY = 20;

/**
 * Process items with bounded concurrency. Unlike Promise.all (which launches
 * everything at once), this limits the number of in-flight operations to avoid
 * overwhelming external APIs with rate limits.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await fn(items[index]);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface IngestResult {
  success: boolean;
  skipped: boolean;
  reason?: string;
  existingFile?: string;
  filePath?: string;
  taskPage?: TaskPage;
  attachmentCount?: number;
  error?: string;
}

export interface BulkIngestResult {
  ingested: number;
  skipped: number;
  errored: number;
  results: IngestResult[];
}

/**
 * Public JSON contract for `rubber-ducky ingest <backend>` bulk runs. The
 * `results` and `errors` fields vary by mode: `{count, sample}` by default,
 * full arrays under `--verbose`. Every other field is mode-stable.
 *
 * Invariant: `ingested + skipped + errored === results.length`.
 */
export interface BulkIngestJson {
  success: true;
  ingested: number;
  skipped: number;
  errored: number;
  results: IngestResult[] | ArrayEnvelope<IngestResult>;
  errors: IngestResult[] | ArrayEnvelope<IngestResult>;
}

/**
 * Map a bulk-ingest outcome to the process exit code the CLI should return.
 *
 * The JSON envelope carries the per-task detail; the exit code is the binary
 * verdict that agents and shell scripts key on (see the typed-exit-code
 * contract in `docs/cli-reference.md`). Any non-zero `errored` count is a
 * failure for that verdict — partial success is still failure for scripting
 * purposes.
 */
export function bulkIngestExitCode(result: BulkIngestResult): ExitCode {
  return result.errored > 0 ? ExitCode.ExternalError : ExitCode.Success;
}

/**
 * Map a bulk-ingest outcome to the human-output severity the CLI should use
 * (success / warn / error). Kept here so the icon-color contract stays in
 * sync with `bulkIngestExitCode`'s machine-readable verdict; callers resolve
 * the severity to their logger (e.g. `clack.log[severity]`).
 */
export type BulkIngestSeverity = "success" | "warn" | "error";

export function bulkIngestSeverity(result: BulkIngestResult): BulkIngestSeverity {
  if (result.errored === 0) return "success";
  if (result.ingested + result.skipped > 0) return "warn";
  return "error";
}

/**
 * Build the bulk-ingest headline string shared by every backend. The
 * `errored` segment is suppressed when zero so the happy-path output stays
 * clean; `formatCount` lets the CLI inject styling (e.g. `chalk.bold`)
 * without coupling this layer to a presentation library.
 */
export function bulkIngestHeadline(
  label: string,
  result: BulkIngestResult,
  formatCount: (n: number) => string = String,
): string {
  const parts = [
    `${formatCount(result.ingested)} ingested`,
    `${formatCount(result.skipped)} skipped`,
  ];
  if (result.errored > 0) {
    parts.push(`${formatCount(result.errored)} errored`);
  }
  return `Bulk ingest ${label}: ${parts.join(", ")}`;
}

/**
 * Shape a `BulkIngestResult` for JSON output. Pure transformation —
 * co-located with `finalizeBulkIngest` so the source type and its
 * on-the-wire contract evolve together.
 */
export function bulkIngestResultToJson(
  result: BulkIngestResult,
  opts: { verbose?: boolean },
): BulkIngestJson {
  const errors = result.results.filter((r) => !r.success);
  return {
    success: true,
    ingested: result.ingested,
    skipped: result.skipped,
    errored: result.errored,
    results: summarizeArray(result.results, opts),
    errors: summarizeArray(errors, opts),
  };
}

export interface AttachmentRef {
  name: string;
  isImage: boolean;
}

// ---------------------------------------------------------------------------
// Scope resolution
// ---------------------------------------------------------------------------

/**
 * Resolve the effective scope from CLI flags and workspace config.
 * Precedence: CLI flags (highest) > workspace config > default "mine".
 */
export function resolveScope(opts: {
  mine?: boolean;
  all?: boolean;
  configScope?: IngestScope;
}): "mine" | "all" {
  if (opts.mine) return "mine";
  if (opts.all) return "all";
  if (opts.configScope === "mine") return "mine";
  if (opts.configScope === "all") return "all";
  return "mine";
}

// ---------------------------------------------------------------------------
// Dedup
// ---------------------------------------------------------------------------

/** Map from ref value (URL or key) to relative wiki path. */
export type DedupIndex = Map<string, string>;

/**
 * Build a dedup index by scanning all task files once.
 * Returns a Map from the specified frontmatter field value to relative file path.
 * Call this once before a bulk loop instead of scanning per-task.
 */
export function buildDedupIndex(
  workspaceRoot: string,
  refField: "asana_ref" | "jira_ref" | "gh_ref"
): DedupIndex {
  const tasksDir = path.join(workspaceRoot, "wiki", "tasks");
  if (!fs.existsSync(tasksDir)) return new Map();

  const index = new Map<string, string>();
  const files = fs.readdirSync(tasksDir).filter((f) => f.endsWith(".md"));
  for (const file of files) {
    const content = fs.readFileSync(path.join(tasksDir, file), "utf-8");
    const parsed = parseFrontmatter(content);
    const value = parsed?.data[refField];
    if (typeof value === "string") {
      index.set(value, path.join("wiki", "tasks", file));
    }
  }
  return index;
}

/**
 * Check whether a task with the given ref value already exists.
 * When a DedupIndex is provided, uses O(1) lookup. Otherwise falls
 * back to a full directory scan (acceptable for single-task ingest).
 */
export function findExistingByRef(
  workspaceRoot: string,
  refField: "asana_ref" | "jira_ref" | "gh_ref",
  refValue: string,
  dedupIndex?: DedupIndex
): string | null {
  if (dedupIndex) {
    return dedupIndex.get(refValue) ?? null;
  }

  // Fallback: scan all task files (used for single-task ingest)
  const tasksDir = path.join(workspaceRoot, "wiki", "tasks");
  if (!fs.existsSync(tasksDir)) return null;

  const files = fs.readdirSync(tasksDir).filter((f) => f.endsWith(".md"));
  for (const file of files) {
    const content = fs.readFileSync(path.join(tasksDir, file), "utf-8");
    const parsed = parseFrontmatter(content);
    if (parsed && parsed.data[refField] === refValue) {
      return path.join("wiki", "tasks", file);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Merged-page detection and in-place update (issue #89)
// ---------------------------------------------------------------------------

export interface MergedPageInfo {
  isMerged: boolean;
  filePath: string;
  frontmatter?: Record<string, unknown>;
}

/**
 * Check whether an existing task file is a merged page (both asana_ref and
 * jira_ref populated). Returns the merge status and parsed frontmatter.
 */
export function checkMergedPage(
  workspaceRoot: string,
  relativePath: string
): MergedPageInfo {
  const fullPath = path.join(workspaceRoot, relativePath);
  if (!fs.existsSync(fullPath)) {
    return { isMerged: false, filePath: relativePath };
  }

  const content = fs.readFileSync(fullPath, "utf-8");
  const parsed = parseFrontmatter(content);
  if (!parsed) {
    return { isMerged: false, filePath: relativePath };
  }

  const hasAsanaRef =
    typeof parsed.data.asana_ref === "string" && parsed.data.asana_ref.length > 0;
  const hasJiraRef =
    typeof parsed.data.jira_ref === "string" && parsed.data.jira_ref.length > 0;

  return {
    isMerged: hasAsanaRef && hasJiraRef,
    filePath: relativePath,
    frontmatter: parsed.data,
  };
}

/**
 * Section header regex: matches `## Section name`
 */
const SECTION_HEADER_RE = /^## (.+)$/;

/**
 * Update only one backend's sections on a merged page in place.
 *
 * For `backendName: "Jira"`, updates `## Jira description` and
 * `## Jira comments` sections, and updates `jira_status_raw` (and
 * optionally `status`) in frontmatter. All other sections and
 * frontmatter fields are preserved.
 *
 * Appends a re-ingest entry to the Activity log.
 */
export function updateMergedPageSections(options: {
  workspaceRoot: string;
  existingRelativePath: string;
  backendName: "Asana" | "Jira";
  taskPage: TaskPage;
  /** Canonical status from status-mapping translation (if changed). */
  canonicalStatus?: string;
}): void {
  const { workspaceRoot, existingRelativePath, backendName, taskPage, canonicalStatus } = options;
  const fullPath = path.join(workspaceRoot, existingRelativePath);
  const content = fs.readFileSync(fullPath, "utf-8");
  const parsed = parseFrontmatter(content);
  if (!parsed) throw new Error(`Failed to parse frontmatter from ${fullPath}`);

  const now = new Date().toISOString();
  const fm = { ...parsed.data };

  if (backendName === "Jira") {
    if (taskPage.jira_status_raw != null) {
      fm.jira_status_raw = taskPage.jira_status_raw;
    }
  } else {
    if (taskPage.asana_status_raw != null) {
      fm.asana_status_raw = taskPage.asana_status_raw;
    }
  }
  fm.comment_count = taskPage.comment_count;
  if (canonicalStatus) fm.status = canonicalStatus;
  fm.updated = now;

  // ---- Update body sections ----
  const descSection = `${backendName} description`;
  const commentsSection = `${backendName} comments`;

  // Build fresh section content
  const freshDescription = taskPage.description ?? "";
  const freshComments = taskPage.comments.length > 0
    ? taskPage.comments.map((c) => `${c}\n`).join("\n")
    : "";

  // Parse existing body into sections (ordered)
  const bodyLines = parsed.body.split("\n");
  const sections: Array<{ header: string; lines: string[] }> = [];
  let currentSection: { header: string; lines: string[] } | null = null;
  const preambleLines: string[] = [];

  for (const line of bodyLines) {
    const match = line.match(SECTION_HEADER_RE);
    if (match) {
      if (currentSection) sections.push(currentSection);
      currentSection = { header: match[1], lines: [] };
    } else if (currentSection) {
      currentSection.lines.push(line);
    } else {
      preambleLines.push(line);
    }
  }
  if (currentSection) sections.push(currentSection);

  // Replace backend-scoped sections; preserve everything else
  const rebuiltSections: string[] = [];
  if (preambleLines.length > 0) {
    rebuiltSections.push(preambleLines.join("\n"));
  }

  let addedReIngestLog = false;

  for (const section of sections) {
    rebuiltSections.push(`## ${section.header}`);

    if (section.header === descSection) {
      // Replace with fresh description
      rebuiltSections.push("");
      if (freshDescription) {
        rebuiltSections.push(freshDescription);
      }
      rebuiltSections.push("");
    } else if (section.header === commentsSection) {
      // Replace with fresh comments
      rebuiltSections.push("");
      if (freshComments) {
        rebuiltSections.push(freshComments.trimEnd());
        rebuiltSections.push("");
      }
    } else if (section.header === "Activity log") {
      // Preserve existing entries + append re-ingest
      const existingContent = section.lines.join("\n").trim();
      rebuiltSections.push("");
      if (existingContent) {
        rebuiltSections.push(existingContent);
      }
      rebuiltSections.push(
        `- ${now} — Re-ingested ${backendName} side (${taskPage.ref})`
      );
      rebuiltSections.push("");
      addedReIngestLog = true;
    } else {
      // Preserve as-is
      rebuiltSections.push(section.lines.join("\n"));
    }
  }

  // If no activity log section existed, add one
  if (!addedReIngestLog) {
    rebuiltSections.push("## Activity log");
    rebuiltSections.push("");
    rebuiltSections.push(
      `- ${new Date().toISOString()} — Re-ingested ${backendName} side (${taskPage.ref})`
    );
    rebuiltSections.push("");
  }

  // Reassemble the file
  const yaml = yamlStringify(fm).trimEnd();
  const newBody = rebuiltSections.join("\n");
  const newContent = `---\n${yaml}\n---\n${newBody}`;

  fs.writeFileSync(fullPath, newContent, "utf-8");
}

/**
 * Common re-ingest path for a task whose dedup lookup landed on a merged
 * page. Updates the backend-scoped sections in place and, unless
 * `skipPostProcess` is set, rebuilds the index + appends a log entry.
 */
export function handleMergedReingest(options: {
  workspaceRoot: string;
  existingRelativePath: string;
  backendName: "Asana" | "Jira";
  taskPage: TaskPage;
  canonicalStatus?: string;
  logMessage: string;
  skipPostProcess?: boolean;
}): IngestResult {
  updateMergedPageSections({
    workspaceRoot: options.workspaceRoot,
    existingRelativePath: options.existingRelativePath,
    backendName: options.backendName,
    taskPage: options.taskPage,
    canonicalStatus: options.canonicalStatus,
  });

  if (!options.skipPostProcess) {
    postIngestProcess(options.workspaceRoot, options.logMessage);
  }

  return {
    success: true,
    skipped: false,
    filePath: options.existingRelativePath,
    taskPage: options.taskPage,
  };
}

// ---------------------------------------------------------------------------
// Image detection
// ---------------------------------------------------------------------------

const IMAGE_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp", ".ico",
]);

export function isImageFilename(filename: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
}

// ---------------------------------------------------------------------------
// Page generation
// ---------------------------------------------------------------------------

/**
 * Generate the full markdown content for an ingested task page.
 *
 * Produces frontmatter + body sections (Description, Comments, Attachments,
 * Activity log, See also). The Attachments section is only rendered when
 * attachments are provided.
 */
export function generateIngestedTaskPage(
  taskPage: TaskPage,
  options?: {
    attachments?: AttachmentRef[];
    assetRef?: string;
    source?: string;
    /** Backend name for section scoping (e.g. "Asana", "Jira"). */
    backendName?: string;
  }
): string {
  const frontmatter: Record<string, unknown> = {
    title: taskPage.title,
    type: "task",
    ref: taskPage.ref,
    source: taskPage.source,
    status: taskPage.status,
    priority: taskPage.priority,
    assignee: taskPage.assignee,
    tags: taskPage.tags,
    created: taskPage.created,
    updated: taskPage.updated,
    closed: taskPage.closed,
    pushed: taskPage.pushed,
    due: taskPage.due,
    jira_ref: taskPage.jira_ref,
    asana_ref: taskPage.asana_ref,
    gh_ref: taskPage.gh_ref,
    comment_count: taskPage.comment_count,
  };

  // Write jira_needed for Asana-sourced pages (triage state tracking)
  if (taskPage.source === "asana") {
    frontmatter.jira_needed = taskPage.jira_needed;
  }

  // Write raw status fields when present
  if (taskPage.asana_status_raw != null) {
    frontmatter.asana_status_raw = taskPage.asana_status_raw;
  }
  if (taskPage.jira_status_raw != null) {
    frontmatter.jira_status_raw = taskPage.jira_status_raw;
  }

  const yaml = yamlStringify(frontmatter).trimEnd();
  const sections: string[] = [];

  // Section prefix: "Asana " or "Jira " when backend is specified
  const prefix = options?.backendName ? `${options.backendName} ` : "";

  // ## <Backend> description
  sections.push(`## ${prefix}description`);
  sections.push("");
  if (taskPage.description) {
    sections.push(taskPage.description);
  }
  sections.push("");

  // ## <Backend> comments
  sections.push(`## ${prefix}comments`);
  sections.push("");
  if (taskPage.comments.length > 0) {
    for (const comment of taskPage.comments) {
      sections.push(comment);
      sections.push("");
    }
  }

  // ## Attachments (only when provided)
  const attachments = options?.attachments;
  const assetRef = options?.assetRef;
  if (attachments && attachments.length > 0 && assetRef) {
    sections.push("## Attachments");
    sections.push("");
    for (const att of attachments) {
      const relPath = `../../raw/assets/${assetRef}/${att.name}`;
      if (att.isImage) {
        sections.push(`![${att.name}](${relPath})`);
      } else {
        sections.push(`[${att.name}](${relPath})`);
      }
    }
    sections.push("");
  }

  // ## Activity log
  const sourceName = options?.source ?? taskPage.source ?? "external system";
  sections.push("## Activity log");
  sections.push("");
  sections.push(
    `- ${new Date().toISOString()} \u2014 Ingested from ${sourceName} (${taskPage.ref})`
  );
  sections.push("");

  // ## See also
  sections.push("## See also");
  sections.push("");

  return `---\n${yaml}\n---\n${sections.join("\n")}`;
}

// ---------------------------------------------------------------------------
// Post-processing
// ---------------------------------------------------------------------------

/**
 * Single-write post-processing: rebuild the wiki index AND append a log
 * entry. Use this only when one file was just written and both operations
 * are unconditionally correct (the two single-task ingest paths and the
 * merged-page reingest helper). For aggregate runs whose gating diverges,
 * compose `rebuildIndex` and `appendLog` directly — see
 * `finalizeBulkIngest`.
 */
export function postIngestProcess(
  workspaceRoot: string,
  message: string
): void {
  rebuildIndex(workspaceRoot);
  appendLog(workspaceRoot, message);
}

/**
 * Finalize a bulk ingest: count results, run post-processing once, and return
 * a BulkIngestResult. Shared by all backends so counting and post-processing
 * logic lives in one place.
 */
export function finalizeBulkIngest(
  results: IngestResult[],
  workspaceRoot: string,
  label: string
): BulkIngestResult {
  const ingested = results.filter((r) => r.success && !r.skipped).length;
  const skipped = results.filter((r) => r.skipped).length;
  const errored = results.filter((r) => !r.success).length;

  // Two independent gates: rebuild only when wiki content actually changed,
  // log whenever the run produced any result (even an all-errored one — the
  // workspace audit trail must capture failures, not only successes).
  if (ingested > 0) {
    rebuildIndex(workspaceRoot);
  }
  if (results.length > 0) {
    const message =
      `Bulk ingest ${label}: ${ingested} ingested, ${skipped} skipped, ${errored} errored`;
    appendLog(workspaceRoot, message);
  }

  return { ingested, skipped, errored, results };
}
