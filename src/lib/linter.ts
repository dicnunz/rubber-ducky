import * as fs from "node:fs";
import * as path from "node:path";
import { parseFrontmatter, validateFrontmatter } from "./frontmatter.js";
import { loadWorkspaceConfig } from "./workspace.js";
import { getBackend } from "./backend.js";
import { mapGitHubStateToStatus } from "./github-backend.js";

export type Severity = "error" | "warning" | "info";

export interface LintFinding {
  rule: string;
  severity: Severity;
  file: string | null;
  message: string;
}

export interface LintResult {
  findings: LintFinding[];
  summary: {
    errors: number;
    warnings: number;
    info: number;
    total: number;
  };
}

export interface LinterOptions {
  backendExec?: (args: string[]) => string;
  /**
   * Default stale threshold (in days) applied to any task whose status is
   * not overridden by `staleDaysPerStatus`. Default: 7.
   */
  staleDays?: number;
  /**
   * Per-status stale thresholds. When a status appears here, its value
   * overrides `staleDays` for tasks with that status. Useful for instances
   * that want, say, 14 days for in-progress but 27 for blocked.
   * Status keys use the controlled vocabulary (e.g. `in-progress`, `blocked`,
   * `in-review`).
   */
  staleDaysPerStatus?: Record<string, number>;
}

const DEFAULT_STALE_DAYS = 7;

const WIKILINK_REGEX = /\[\[([^\]|\\]+)(?:\\?\|[^\]]+)?\]\]/g;

interface PageEntry {
  filePath: string;
  relativePath: string;
  type: string;
  data: Record<string, unknown>;
  body: string;
}

/**
 * Run all linter checks against a workspace.
 */
export function runLinter(
  workspaceRoot: string,
  options?: LinterOptions
): LintResult {
  const findings: LintFinding[] = [];
  const pages = scanAllPages(workspaceRoot);
  const vocabulary = loadVocabulary(workspaceRoot);

  findings.push(
    ...checkStaleTasks(
      pages,
      options?.staleDays ?? DEFAULT_STALE_DAYS,
      options?.staleDaysPerStatus
    )
  );
  findings.push(...checkOrphanPages(workspaceRoot, pages));
  findings.push(...checkBrokenWikilinks(workspaceRoot, pages));
  findings.push(...checkFrontmatter(pages));
  findings.push(...checkVocabulary(pages, vocabulary));
  findings.push(...checkEmptyDailyPages(pages));
  findings.push(...checkBackendDrift(workspaceRoot, pages, options));

  return {
    findings,
    summary: {
      errors: findings.filter((f) => f.severity === "error").length,
      warnings: findings.filter((f) => f.severity === "warning").length,
      info: findings.filter((f) => f.severity === "info").length,
      total: findings.length,
    },
  };
}

function scanAllPages(workspaceRoot: string): PageEntry[] {
  const pages: PageEntry[] = [];
  const wikiDir = path.join(workspaceRoot, "wiki");

  const dirs = [
    { dir: "daily", type: "daily" },
    { dir: "tasks", type: "task" },
    { dir: "projects", type: "project" },
  ];

  for (const { dir, type } of dirs) {
    const fullDir = path.join(wikiDir, dir);
    if (!fs.existsSync(fullDir)) continue;

    const files = fs.readdirSync(fullDir).filter((f) => f.endsWith(".md"));
    for (const file of files) {
      const filePath = path.join(fullDir, file);
      const content = fs.readFileSync(filePath, "utf-8");
      const parsed = parseFrontmatter(content);
      if (parsed) {
        pages.push({
          filePath,
          relativePath: path.join("wiki", dir, file),
          type,
          data: parsed.data,
          body: parsed.body,
        });
      }
    }
  }

  return pages;
}

function checkStaleTasks(
  pages: PageEntry[],
  staleDays: number,
  staleDaysPerStatus?: Record<string, number>
): LintFinding[] {
  const findings: LintFinding[] = [];
  const now = Date.now();

  // Statuses worth checking for staleness. Other statuses (backlog, done,
  // deferred) aren't expected to update — checking would just generate noise.
  const trackedStatuses = new Set(
    staleDaysPerStatus
      ? ["in-progress", ...Object.keys(staleDaysPerStatus)]
      : ["in-progress"]
  );

  for (const page of pages) {
    if (page.type !== "task") continue;
    const status = page.data.status as string | undefined;
    if (!status || !trackedStatuses.has(status)) continue;

    const thresholdDays = staleDaysPerStatus?.[status] ?? staleDays;
    const threshold = thresholdDays * 24 * 60 * 60 * 1000;

    const updated = page.data.updated as string | undefined;
    if (!updated) continue;

    const updatedTime = new Date(updated).getTime();
    if (isNaN(updatedTime)) continue;

    if (now - updatedTime > threshold) {
      const daysSince = Math.floor((now - updatedTime) / (24 * 60 * 60 * 1000));
      findings.push({
        rule: "stale-task",
        severity: "warning",
        file: page.relativePath,
        message: `Task "${page.data.title}" has been ${status} for ${daysSince} days with no update`,
      });
    }
  }

  return findings;
}

/**
 * Flag daily pages that have no wikilinks to any task. A daily file with no
 * task references usually indicates a missed ingest or a forgotten work-log
 * update — the day's work isn't traceable from the temporal spine.
 *
 * Daily pages with `morning_brief: false` AND no wikilinks are skipped (they
 * were created but the day hasn't been worked yet).
 */
function checkEmptyDailyPages(pages: PageEntry[]): LintFinding[] {
  const findings: LintFinding[] = [];

  for (const page of pages) {
    if (page.type !== "daily") continue;

    const morningBrief = page.data.morning_brief;
    const wrapUp = page.data.wrap_up;
    const hasMorningBrief =
      morningBrief !== false && morningBrief !== null && morningBrief !== undefined;
    const hasWrapUp =
      wrapUp !== false && wrapUp !== null && wrapUp !== undefined;
    // Only check pages where the day actually began or ended — empty fresh
    // daily pages aren't a problem.
    if (!hasMorningBrief && !hasWrapUp) continue;

    const wikilinkCount = (page.body.match(WIKILINK_REGEX) || []).length;
    const tasksTouched = Array.isArray(page.data.tasks_touched)
      ? (page.data.tasks_touched as unknown[]).length
      : 0;

    if (wikilinkCount === 0 && tasksTouched === 0) {
      findings.push({
        rule: "empty-daily-page",
        severity: "warning",
        file: page.relativePath,
        message: `Daily page has no task wikilinks or tasks_touched entries — likely a missed ingest`,
      });
    }
  }

  return findings;
}

function checkOrphanPages(workspaceRoot: string, pages: PageEntry[]): LintFinding[] {
  const findings: LintFinding[] = [];

  // Collect all wikilink targets across all wiki files (including index.md)
  const linkedPaths = new Set<string>();
  const allFiles = collectAllWikiFiles(workspaceRoot);

  for (const filePath of allFiles) {
    const content = fs.readFileSync(filePath, "utf-8");
    let match;
    const regex = new RegExp(WIKILINK_REGEX.source, "g");
    while ((match = regex.exec(content)) !== null) {
      linkedPaths.add(match[1]);
    }
  }

  // Check task and project pages — daily pages are exempt
  for (const page of pages) {
    if (page.type === "daily") continue;

    const isLinked = linkedPaths.has(page.relativePath);
    if (!isLinked) {
      findings.push({
        rule: "orphan-page",
        severity: "warning",
        file: page.relativePath,
        message: `Page "${page.data.title}" is not linked from any other page`,
      });
    }
  }

  return findings;
}

function collectAllWikiFiles(workspaceRoot: string): string[] {
  const files: string[] = [];
  const wikiDir = path.join(workspaceRoot, "wiki");
  if (!fs.existsSync(wikiDir)) return files;

  // Top-level wiki files (index.md, log.md)
  const topFiles = fs.readdirSync(wikiDir).filter((f) => f.endsWith(".md"));
  for (const f of topFiles) {
    files.push(path.join(wikiDir, f));
  }

  // Subdirectory files
  for (const subdir of ["daily", "tasks", "projects"]) {
    const dir = path.join(wikiDir, subdir);
    if (!fs.existsSync(dir)) continue;
    const subFiles = fs.readdirSync(dir).filter((f) => f.endsWith(".md"));
    for (const f of subFiles) {
      files.push(path.join(dir, f));
    }
  }

  return files;
}

function checkBrokenWikilinks(workspaceRoot: string, pages: PageEntry[]): LintFinding[] {
  const findings: LintFinding[] = [];

  for (const page of pages) {
    const content = fs.readFileSync(page.filePath, "utf-8");
    let match;
    const regex = new RegExp(WIKILINK_REGEX.source, "g");
    while ((match = regex.exec(content)) !== null) {
      const target = match[1];
      const targetPath = path.join(workspaceRoot, target);
      if (!fs.existsSync(targetPath)) {
        findings.push({
          rule: "broken-wikilink",
          severity: "error",
          file: page.relativePath,
          message: `Broken wikilink: [[${target}]] — target does not exist`,
        });
      }
    }
  }

  return findings;
}

function checkFrontmatter(pages: PageEntry[]): LintFinding[] {
  const findings: LintFinding[] = [];

  for (const page of pages) {
    const errors = validateFrontmatter(page.data, page.type);
    for (const error of errors) {
      findings.push({
        rule: "frontmatter-error",
        severity: "error",
        file: page.relativePath,
        message: `${error.field}: ${error.message}`,
      });
    }
  }

  return findings;
}

interface ControlledVocabulary {
  /** Term list from UBIQUITOUS_LANGUAGE.md `## Labels` section. */
  labels: string[] | null;
  /** Term list from UBIQUITOUS_LANGUAGE.md `## Brands` section. */
  brands: string[] | null;
}

/**
 * Extract a list of canonical terms from a markdown table under `## <heading>`.
 * The table's first column holds the canonical name; rows after the header
 * separator are returned. Returns null if the section is missing or empty.
 */
function extractTableTerms(content: string, heading: string): string[] | null {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `## ${escaped}\\s*\\n+\\|[^\\n]+\\|\\s*\\n\\|[-\\s|]+\\|\\s*\\n((?:\\|[^\\n]+\\|\\s*\\n?)*)`
  );
  const match = content.match(re);
  if (!match) return null;

  const terms: string[] = [];
  const rows = match[1].trim().split("\n");
  for (const row of rows) {
    const cellMatch = row.match(/\|\s*([^|]+?)\s*\|/);
    if (cellMatch) terms.push(cellMatch[1].trim());
  }
  return terms.length > 0 ? terms : null;
}

function loadVocabulary(workspaceRoot: string): ControlledVocabulary | null {
  const vocabPath = path.join(workspaceRoot, "UBIQUITOUS_LANGUAGE.md");
  if (!fs.existsSync(vocabPath)) return null;

  const content = fs.readFileSync(vocabPath, "utf-8");
  const labels = extractTableTerms(content, "Labels");
  const brands = extractTableTerms(content, "Brands");

  if (!labels && !brands) return null;
  return { labels, brands };
}

function checkVocabulary(
  pages: PageEntry[],
  vocabulary: ControlledVocabulary | null
): LintFinding[] {
  if (!vocabulary) return [];
  const findings: LintFinding[] = [];

  for (const page of pages) {
    if (vocabulary.labels) {
      const tags = page.data.tags;
      if (Array.isArray(tags)) {
        for (const tag of tags) {
          const tagStr = String(tag);
          if (!vocabulary.labels.includes(tagStr)) {
            findings.push({
              rule: "vocabulary-violation",
              severity: "warning",
              file: page.relativePath,
              message: `Tag "${tagStr}" is not in the controlled vocabulary (UBIQUITOUS_LANGUAGE.md ## Labels)`,
            });
          }
        }
      }
    }

    if (vocabulary.brands) {
      const brands = page.data.brands;
      if (Array.isArray(brands)) {
        for (const brand of brands) {
          const brandStr = String(brand);
          if (!vocabulary.brands.includes(brandStr)) {
            findings.push({
              rule: "vocabulary-violation",
              severity: "warning",
              file: page.relativePath,
              message: `Brand "${brandStr}" is not in the controlled vocabulary (UBIQUITOUS_LANGUAGE.md ## Brands)`,
            });
          }
        }
      }
    }
  }

  return findings;
}

interface GhIssueJson {
  number: number;
  title: string;
  body: string | null;
  state: string;
  url: string;
  labels: { name: string }[];
  comments: { body: string; author: { login: string }; createdAt: string }[];
}

function checkBackendDrift(
  workspaceRoot: string,
  pages: PageEntry[],
  options?: LinterOptions
): LintFinding[] {
  const findings: LintFinding[] = [];

  let config;
  try {
    config = loadWorkspaceConfig(workspaceRoot);
  } catch {
    return findings;
  }

  if (config.backends.length === 0) return findings;

  const hasGitHub = config.backends.some((b) => b.type === "github");
  if (!hasGitHub) return findings;

  // Check each task that has a gh_ref
  for (const page of pages) {
    if (page.type !== "task") continue;
    const ghRef = page.data.gh_ref as string | undefined;
    if (!ghRef) continue;

    try {
      const exec = options?.backendExec;
      if (!exec) continue; // Skip if no exec provided (can't check without gh CLI mock)

      const jsonFields = "number,title,body,state,url,labels,comments";
      // Extract issue/PR number from URL
      const refMatch = ghRef.match(/\/(\d+)$/);
      if (!refMatch) continue;
      const ref = refMatch[1];

      const output = exec(["issue", "view", ref, "--json", jsonFields]);
      const data: GhIssueJson = JSON.parse(output);

      // Check status mismatch
      const labels = data.labels.map((l) => l.name);
      const remoteStatus = mapGitHubStateToStatus(data.state, labels);
      const localStatus = page.data.status as string;

      if (localStatus !== remoteStatus) {
        findings.push({
          rule: "backend-drift",
          severity: "warning",
          file: page.relativePath,
          message: `Status mismatch: wiki says "${localStatus}", GitHub says "${remoteStatus}"`,
        });
      }

      // Check comment count
      const localComments = (page.data.comment_count as number) ?? 0;
      const remoteComments = data.comments.length;

      if (remoteComments > localComments) {
        findings.push({
          rule: "backend-drift",
          severity: "warning",
          file: page.relativePath,
          message: `New comments: wiki has ${localComments}, GitHub has ${remoteComments} (${remoteComments - localComments} new)`,
        });
      }
    } catch {
      // Skip individual task drift checks on error
    }
  }

  return findings;
}
