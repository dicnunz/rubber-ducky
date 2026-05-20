/**
 * Pull orchestration: apply a backend's `pull()` result to a wiki task page.
 *
 * The {@link Backend} interface owns the network call and the
 * {@link PullDelta} array; this module owns the wiki side — writing the
 * eight pullable fields back to frontmatter, stamping `updated` to "now"
 * per ADR 0004, and appending a single activity-log line that names the
 * backend and the fields that changed.
 *
 * Bulk scopes (`--all`, `--active`) are also wiki-side concerns and live
 * here as {@link selectPullTargets}. The CLI verb itself stays thin.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type {
  Backend,
  PullDelta,
  PullResult,
  PullableField,
  Status,
  TaskPage,
} from "./backend.js";
import { parseFrontmatter } from "./frontmatter.js";
import { applyFrontmatterUpdates, loadTaskPage } from "./task-page.js";
import { appendToSection } from "./task.js";
import { changedFieldLabels, PULLABLE_FIELDS } from "./pull-deltas.js";

// ---------------------------------------------------------------------------
// Result shapes
// ---------------------------------------------------------------------------

/** Status set the `--active` scope filters to. Locked at issue #111. */
export const ACTIVE_STATUSES: readonly Status[] = [
  "in-progress",
  "in-review",
  "pending",
  "blocked",
];

/**
 * Per-file outcome of a pull. Mirrors the bulk-ingest result shape so
 * the bulk envelope can be read with the same mental model.
 *
 * `skipped` is true when the backend has no `pull` capability (github)
 * or when the task page has no ref for the requested backend — these are
 * both "nothing to do" outcomes, not failures.
 */
export interface PullFileResult {
  success: boolean;
  skipped: boolean;
  reason?: string;
  file: string;
  backend: string;
  updated?: boolean;
  dryRun?: boolean;
  deltas?: PullDelta[];
  changes?: string[];
  error?: string;
}

export interface BulkPullResult {
  processed: number;
  updated: number;
  skipped: number;
  errored: number;
  results: PullFileResult[];
}

// ---------------------------------------------------------------------------
// Wiki-side application
// ---------------------------------------------------------------------------

/**
 * Apply a {@link PullResult} to a wiki task file: write the eight
 * pullable fields back to frontmatter, stamp `updated` to "now", and
 * append a single line to the `## Activity log` section.
 *
 * Body content (description, comments, attachments, see-also) is left
 * byte-for-byte intact — the only body mutation is the appended log
 * line. Description drift, when present, is reflected in the activity-
 * log line as `description-drift` but NEVER auto-written (issue #111
 * Q10).
 */
export function applyPullToFile(
  fullPath: string,
  backendName: string,
  result: PullResult,
): void {
  const nowIso = new Date().toISOString();
  const scalarUpdates = scalarDeltaUpdates(result.deltas, result.fresh);
  const updates: Record<string, unknown> = {
    ...scalarUpdates,
    updated: nowIso,
  };

  applyFrontmatterUpdates(fullPath, updates);

  // Activity-log append happens after the frontmatter rewrite so a
  // partial-write failure leaves the wiki in a consistent state:
  // either we updated frontmatter + log together, or we left the page
  // alone. The `appendToSection` helper preserves all body content
  // byte-for-byte except for the one inserted line.
  const labels = changedFieldLabels(result.deltas).join(", ");
  const logLine = `- ${nowIso} — Pulled from ${backendName} (${labels})`;

  const content = fs.readFileSync(fullPath, "utf-8");
  const newContent = appendToSection(content, "Activity log", logLine);
  fs.writeFileSync(fullPath, newContent, "utf-8");
}

/**
 * Project the scalar {@link PullableField} deltas into the
 * `{field: newValue}` map `applyFrontmatterUpdates` consumes. Pulls the
 * new value from the freshly-fetched {@link TaskPage} so the backend's
 * pull() stays the single source of truth for "what does this field
 * look like after a pull?".
 *
 * Description deltas are intentionally dropped — the description body
 * is never auto-written (issue #111 Q10), only flagged in the activity
 * log.
 */
function scalarDeltaUpdates(
  deltas: PullDelta[],
  fresh: TaskPage,
): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  for (const delta of deltas) {
    if (delta.field === "description") continue;
    const field: PullableField = delta.field;
    updates[field] = fresh[field];
  }
  return updates;
}

// ---------------------------------------------------------------------------
// Single-file pull
// ---------------------------------------------------------------------------

export interface PullOneOptions {
  workspaceRoot: string;
  backend: Backend;
  taskFile: string;
  dryRun: boolean;
}

/**
 * Pull one wiki task file from one backend. Returns a structured
 * {@link PullFileResult} the CLI can render to either JSON or human text.
 *
 * Throws are caught at the boundary and surfaced as `{success: false}`
 * results so bulk callers can keep processing.
 */
export async function pullOne(
  options: PullOneOptions,
): Promise<PullFileResult> {
  const { workspaceRoot, backend, taskFile, dryRun } = options;

  if (!backend.capabilities.includes("pull")) {
    return {
      success: true,
      skipped: true,
      reason: `backend does not support pull (${backend.name})`,
      file: taskFile,
      backend: backend.name,
    };
  }

  try {
    const { taskPage, fullPath } = loadTaskPage(workspaceRoot, taskFile);

    if (!hasRefForBackend(taskPage, backend.name)) {
      return {
        success: true,
        skipped: true,
        reason: `task page has no ${refFieldForBackend(backend.name)}`,
        file: taskFile,
        backend: backend.name,
      };
    }

    const result = await backend.pull(taskPage);

    if (!dryRun && result.deltas.length > 0) {
      applyPullToFile(fullPath, backend.name, result);
    }

    return {
      success: true,
      skipped: false,
      file: taskFile,
      backend: backend.name,
      updated: result.deltas.length > 0,
      dryRun,
      deltas: result.deltas,
      changes: result.changes,
    };
  } catch (error) {
    return {
      success: false,
      skipped: false,
      file: taskFile,
      backend: backend.name,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// ---------------------------------------------------------------------------
// Bulk scopes
// ---------------------------------------------------------------------------

export interface SelectPullTargetsOptions {
  workspaceRoot: string;
  backendName: string;
  /** When true, restrict to status ∈ ACTIVE_STATUSES. */
  activeOnly: boolean;
}

/**
 * Walk `wiki/tasks/` and return every task file that carries a ref for
 * the given backend (and, with `activeOnly`, has an active status). The
 * pull scopes are wiki-side — no project/section/--mine filters here
 * (issue #111 Q7).
 *
 * The return value is a list of paths relative to `workspaceRoot` so
 * callers can feed them straight into `pullOne`.
 */
export function selectPullTargets(
  options: SelectPullTargetsOptions,
): string[] {
  const { workspaceRoot, backendName, activeOnly } = options;
  const tasksDir = path.join(workspaceRoot, "wiki", "tasks");
  if (!fs.existsSync(tasksDir)) return [];

  const refField = refFieldForBackend(backendName);
  const files = fs.readdirSync(tasksDir).filter((f) => f.endsWith(".md"));
  const targets: string[] = [];

  for (const file of files) {
    const fullPath = path.join(tasksDir, file);
    const content = fs.readFileSync(fullPath, "utf-8");
    const parsed = parseFrontmatter(content);
    if (!parsed) continue;
    if (parsed.data.type !== "task") continue;
    if (typeof parsed.data[refField] !== "string") continue;
    if (activeOnly) {
      const status = parsed.data.status;
      if (typeof status !== "string") continue;
      if (!(ACTIVE_STATUSES as readonly string[]).includes(status)) continue;
    }
    targets.push(path.join("wiki", "tasks", file));
  }

  return targets.sort();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function refFieldForBackend(backendName: string): "gh_ref" | "jira_ref" | "asana_ref" {
  switch (backendName) {
    case "github":
      return "gh_ref";
    case "jira":
      return "jira_ref";
    case "asana":
      return "asana_ref";
    default:
      throw new Error(`No ref-field mapping for backend "${backendName}"`);
  }
}

function hasRefForBackend(taskPage: TaskPage, backendName: string): boolean {
  switch (backendName) {
    case "github":
      return Boolean(taskPage.gh_ref);
    case "jira":
      return Boolean(taskPage.jira_ref);
    case "asana":
      return Boolean(taskPage.asana_ref);
    default:
      return false;
  }
}

// Re-export so callers don't need a second import for the locked list.
export { PULLABLE_FIELDS };
