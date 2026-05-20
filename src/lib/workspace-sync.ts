import * as fs from "node:fs";
import * as path from "node:path";
import {
  getBundledTemplates,
  getBundledRepoSkills,
  getBundledReferenceFiles,
  getBundledObsidianConfig,
  getBundledExamples,
} from "./bundled-assets.js";

export type FileStatus = "unchanged" | "modified" | "new" | "deprecated";

export interface FileComparison {
  relativePath: string;
  status: FileStatus;
  description: string;
  localContent: string | null;
  /** Empty string for deprecated files (nothing to write). */
  bundledContent: string;
  diff: string | null;
}

export interface UpdateScanResult {
  comparisons: FileComparison[];
  unchanged: FileComparison[];
  modified: FileComparison[];
  newFiles: FileComparison[];
  /** Files present in the workspace that we now want to remove. */
  deprecated: FileComparison[];
}

export interface ScanCounts {
  total: number;
  unchanged: number;
  modified: number;
  newFiles: number;
  deprecated: number;
}

/**
 * Public JSON contract for `rubber-ducky update`. Default response carries
 * counts plus the action-needed lists; `--verbose` adds the noisy `unchanged`
 * and full `comparisons` arrays. Field shape is mode-stable.
 */
export interface ScanJson {
  counts: ScanCounts;
  modified: Array<{
    relativePath: string;
    status: string;
    description: string;
    diff: string | null;
  }>;
  newFiles: Array<{ relativePath: string; status: string; description: string }>;
  deprecated: Array<{ relativePath: string; status: string; description: string }>;
  /** Present only under `--verbose`. The unchanged list is noise for agents
   *  that only need to know what action is required. */
  unchanged?: Array<{ relativePath: string; status: string; description: string }>;
  /** Present only under `--verbose`. Full per-file comparisons including
   *  diffs for unchanged/new/deprecated files (modified diffs are already
   *  carried by `modified[]`). */
  comparisons?: Array<{
    relativePath: string;
    status: string;
    description: string;
    diff: string | null;
  }>;
}

/**
 * Shape an `UpdateScanResult` for JSON output. Pure transformation —
 * co-located with `scanWorkspace` so the source type and its on-the-wire
 * contract evolve together.
 */
export function scanResultToJson(
  scan: UpdateScanResult,
  opts: { verbose?: boolean },
): ScanJson {
  const toSummary = (c: FileComparison) => ({
    relativePath: c.relativePath,
    status: c.status,
    description: c.description,
    diff: c.diff,
  });
  const toShort = (c: FileComparison) => ({
    relativePath: c.relativePath,
    status: c.status,
    description: c.description,
  });

  const json: ScanJson = {
    counts: {
      total: scan.comparisons.length,
      unchanged: scan.unchanged.length,
      modified: scan.modified.length,
      newFiles: scan.newFiles.length,
      deprecated: scan.deprecated.length,
    },
    modified: scan.modified.map(toSummary),
    newFiles: scan.newFiles.map(toShort),
    deprecated: scan.deprecated.map(toShort),
  };

  if (opts.verbose) {
    json.unchanged = scan.unchanged.map(toShort);
    json.comparisons = scan.comparisons.map(toSummary);
  }

  return json;
}

export type UpdateAction = "keep" | "overwrite" | "skip" | "delete";

/**
 * Files that earlier versions of rubber-ducky shipped into workspaces but
 * are no longer part of the current bundle. When `rubber-ducky update` runs
 * on an existing workspace, it offers to delete any of these that are still
 * present. Each entry has a short reason for the deprecation, surfaced to
 * the user in the diff view.
 */
export const DEPRECATED_FILES: Array<{ relativePath: string; reason: string }> = [
  {
    relativePath: ".claude/commands/get-setup.md",
    reason:
      "Replaced by /connect. The new skill handles all integration wiring (Asana, Jira, GitHub, plus pp-CLIs and generic CLIs) from one entry point.",
  },
  {
    relativePath: ".claude/commands/configure-status-mapping.md",
    reason:
      "Status mapping is no longer workspace-global. Per-integration mappings live in the builtin TS modules (Asana/Jira/GitHub) or in the bridge doc at .rubber-ducky/integrations/<name>.md for non-builtins.",
  },
  {
    relativePath: "wiki/status-mapping.md",
    reason:
      "Status mapping moved into per-integration scope. The workspace-global file is no longer maintained or read by ingest commands.",
  },
  {
    relativePath: ".claude/voice.md",
    reason:
      "voice.md is no longer scaffolded at init. Skills that referenced it (push, ticket-writer) treat it as optional context — present-only, not required.",
  },
  // Bundled skills moved from flat `.claude/commands/<name>.md` to
  // directory-based `.claude/skills/<name>/SKILL.md`. The new files install
  // automatically via the standard scan; these entries clean up the old paths
  // in existing workspaces. Slash-invocation (`/good-morning` etc.) is
  // unchanged — only the on-disk location moves.
  ...[
    "add-data-source",
    "asap-process",
    "close",
    "comment",
    "connect",
    "good-morning",
    "grill-me",
    "ingest-asana",
    "ingest-github",
    "ingest-jira",
    "link",
    "lint",
    "meeting-note",
    "pull-active",
    "push",
    "query",
    "reconcile",
    "start",
    "start-project",
    "transition",
    "triage",
    "ubiquitous-language",
    "wrap-up",
  ].map((name) => ({
    relativePath: `.claude/commands/${name}.md`,
    reason: `Moved to .claude/skills/${name}/SKILL.md — bundled skills are now directory-based so each skill can ship sibling files (templates, examples, workspace-local override stubs). Slash invocation (\`/${name}\`) is unchanged.`,
  })),
  // `/pull-active` retired in favor of `/reconcile`. Both invoke the same
  // `pull` primitive; `/reconcile` superset adds drift detection and the
  // four-move resolution flow. Workspaces that already installed the
  // directory-based skill need it removed.
  {
    relativePath: ".claude/skills/pull-active/SKILL.md",
    reason:
      "Retired in favor of /reconcile, which uses the same `pull` primitive but adds drift detection and per-ticket resolution. Use `/reconcile` to refresh active tasks and surface drift.",
  },
];

export interface UpdateFileResult {
  relativePath: string;
  action: UpdateAction;
  applied: boolean;
}

/**
 * Scan a workspace and compare local files against bundled templates.
 * Reads workspace.md to discover configured backends so backend-specific
 * reference files are included in the scan. Also flags any DEPRECATED_FILES
 * still present in the workspace so `update` can offer to delete them.
 */
export function scanWorkspace(workspacePath: string): UpdateScanResult {
  const templates = [
    ...getBundledTemplates(),
    ...getBundledRepoSkills(workspacePath),
    ...getBundledReferenceFiles(workspacePath),
    ...getBundledObsidianConfig(),
    ...getBundledExamples(),
  ];
  const comparisons: FileComparison[] = [];

  for (const template of templates) {
    const fullPath = path.join(workspacePath, template.relativePath);
    let localContent: string | null = null;
    let status: FileStatus;
    let diff: string | null = null;

    if (fs.existsSync(fullPath)) {
      localContent = fs.readFileSync(fullPath, "utf-8");
      if (localContent === template.content) {
        status = "unchanged";
      } else {
        status = "modified";
        diff = generateDiff(localContent, template.content);
      }
    } else {
      status = "new";
    }

    comparisons.push({
      relativePath: template.relativePath,
      status,
      description: template.description,
      localContent,
      bundledContent: template.content,
      diff,
    });
  }

  // Deprecated files: anything in DEPRECATED_FILES that still exists in the
  // workspace shows up as a "deprecated" comparison so update can offer to
  // delete it.
  for (const dep of DEPRECATED_FILES) {
    const fullPath = path.join(workspacePath, dep.relativePath);
    if (fs.existsSync(fullPath)) {
      const localContent = fs.readFileSync(fullPath, "utf-8");
      comparisons.push({
        relativePath: dep.relativePath,
        status: "deprecated",
        description: `Deprecated — ${dep.reason}`,
        localContent,
        bundledContent: "",
        diff: null,
      });
    }
  }

  return {
    comparisons,
    unchanged: comparisons.filter((c) => c.status === "unchanged"),
    modified: comparisons.filter((c) => c.status === "modified"),
    newFiles: comparisons.filter((c) => c.status === "new"),
    deprecated: comparisons.filter((c) => c.status === "deprecated"),
  };
}

/**
 * Generate a unified-style diff between two strings using LCS.
 * Returns empty string if content is identical.
 */
export function generateDiff(localContent: string, bundledContent: string): string {
  if (localContent === bundledContent) return "";

  const localLines = localContent.split("\n");
  const bundledLines = bundledContent.split("\n");

  // Build LCS table
  const m = localLines.length;
  const n = bundledLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array(n + 1).fill(0)
  );

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (localLines[i - 1] === bundledLines[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  // Backtrack to produce diff operations
  const ops: Array<{ type: "+" | "-" | " "; line: string }> = [];
  let i = m;
  let j = n;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && localLines[i - 1] === bundledLines[j - 1]) {
      ops.unshift({ type: " ", line: localLines[i - 1] });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      ops.unshift({ type: "+", line: bundledLines[j - 1] });
      j--;
    } else {
      ops.unshift({ type: "-", line: localLines[i - 1] });
      i--;
    }
  }

  return ops.map((op) => `${op.type}${op.line}`).join("\n");
}

/**
 * Apply an update action to a single file.
 *
 * Actions:
 * - "keep" / "skip" — no-op, file untouched
 * - "overwrite" — write bundledContent to the file (creating parent dirs)
 * - "delete" — remove the file from disk (used for deprecated files)
 */
export function applyFileUpdate(
  workspacePath: string,
  relativePath: string,
  bundledContent: string,
  action: UpdateAction
): UpdateFileResult {
  if (action === "keep" || action === "skip") {
    return { relativePath, action, applied: false };
  }

  const fullPath = path.join(workspacePath, relativePath);

  if (action === "delete") {
    if (fs.existsSync(fullPath)) {
      fs.rmSync(fullPath, { force: true });
      return { relativePath, action, applied: true };
    }
    return { relativePath, action, applied: false };
  }

  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, bundledContent, "utf-8");

  return { relativePath, action, applied: true };
}
