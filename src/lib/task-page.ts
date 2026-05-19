import * as fs from "node:fs";
import * as path from "node:path";
import { parseFrontmatter, setFrontmatterField } from "./frontmatter.js";
import { type Status, type TaskPage, VALID_STATUSES } from "./backend.js";

/**
 * Domain helpers for moving a wiki task page in and out of the
 * {@link TaskPage} shape consumed by the {@link Backend} interface. Lives
 * separately from `task.ts` (which owns lifecycle verbs like start/close)
 * because the hard-write CLI verbs (`push`, `comment`, `transition`) need
 * to round-trip a task page through a backend method, and that round-trip
 * deserves its own focused module rather than being smuggled into the
 * lifecycle one.
 */

export class TaskPageError extends Error {
  override readonly name = "TaskPageError";
  constructor(
    message: string,
    /** Tag the failure mode so command-layer code can map to exit codes. */
    readonly reason: "missing" | "malformed" | "wrong_type" | "invalid_status",
  ) {
    super(message);
  }
}

/**
 * Read a task page from disk and project it into the {@link TaskPage}
 * shape. Throws {@link TaskPageError} when the file is missing,
 * frontmatterless, the wrong page type, or carries an unknown status —
 * these are all conditions the CLI surface needs to distinguish.
 */
export function loadTaskPage(
  workspaceRoot: string,
  taskFile: string,
): { taskPage: TaskPage; fullPath: string; content: string } {
  const fullPath = path.join(workspaceRoot, taskFile);
  if (!fs.existsSync(fullPath)) {
    throw new TaskPageError(`Task file not found: ${taskFile}`, "missing");
  }

  const content = fs.readFileSync(fullPath, "utf-8");
  const parsed = parseFrontmatter(content);
  if (!parsed) {
    throw new TaskPageError(`No frontmatter in ${taskFile}`, "malformed");
  }

  const data = parsed.data;
  if (data.type !== "task") {
    throw new TaskPageError(
      `${taskFile} is not a task page (type=${JSON.stringify(data.type)}).`,
      "wrong_type",
    );
  }

  const statusRaw = (data.status ?? "backlog") as string;
  if (!(VALID_STATUSES as readonly string[]).includes(statusRaw)) {
    throw new TaskPageError(
      `${taskFile} has unknown status ${JSON.stringify(statusRaw)}. ` +
        `Valid statuses: ${VALID_STATUSES.join(", ")}.`,
      "invalid_status",
    );
  }

  // Body sections — the Backend.push/comment paths read description and
  // accumulated comments out of the body. Parse them once here so the
  // backends don't each rediscover the convention.
  const { description, comments } = extractBodySections(parsed.body);

  const taskPage: TaskPage = {
    title: String(data.title ?? "Untitled"),
    ref: optionalString(data.ref),
    source: optionalString(data.source),
    status: statusRaw as Status,
    priority: optionalString(data.priority),
    assignee: optionalString(data.assignee),
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    created: optionalString(data.created) ?? "",
    updated: optionalString(data.updated) ?? "",
    closed: optionalString(data.closed),
    pushed: optionalString(data.pushed),
    due: optionalString(data.due),
    jira_ref: optionalString(data.jira_ref),
    asana_ref: optionalString(data.asana_ref),
    gh_ref: optionalString(data.gh_ref),
    jira_needed: normalizeYesNo(data.jira_needed),
    asana_status_raw: optionalString(data.asana_status_raw),
    jira_status_raw: optionalString(data.jira_status_raw),
    jira_issue_type: optionalString(data.jira_issue_type),
    comment_count: typeof data.comment_count === "number" ? data.comment_count : 0,
    description,
    comments,
  };

  return { taskPage, fullPath, content };
}

/**
 * Atomically rewrite a task page's frontmatter with the given field
 * updates (merged on top of whatever's already there). Used by the
 * hard-write CLI verbs after a backend call succeeds — they need to
 * stamp `pushed`, set `<backend>_ref`, bump `updated`, etc.
 *
 * Returns the relative path the caller passed in, for ergonomic chaining.
 */
export function applyFrontmatterUpdates(
  fullPath: string,
  updates: Record<string, unknown>,
): void {
  let content = fs.readFileSync(fullPath, "utf-8");
  for (const [field, value] of Object.entries(updates)) {
    content = setFrontmatterField(content, field, value);
  }
  fs.writeFileSync(fullPath, content, "utf-8");
}

/**
 * Extract `## Description` and `## Comments` bodies from a task page.
 * Comment entries are returned as raw blocks separated by the
 * convention used elsewhere ("**@author** — timestamp\n> body"). The
 * backend layer is responsible for any further structuring; this just
 * preserves what's there.
 */
function extractBodySections(body: string): {
  description: string;
  comments: string[];
} {
  const sections = splitBodySections(body);
  const description = sections["Description"]?.trim() ?? body.trim();
  const commentsBlock = sections["Comments"];
  const comments = commentsBlock ? splitCommentBlocks(commentsBlock) : [];
  return { description, comments };
}

function splitBodySections(body: string): Record<string, string> {
  const sections: Record<string, string> = {};
  let heading: string | null = null;
  let buffer: string[] = [];

  const flush = (): void => {
    if (heading !== null) {
      sections[heading] = buffer.join("\n");
    }
  };

  for (const line of body.split("\n")) {
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match) {
      flush();
      heading = match[1];
      buffer = [];
    } else if (heading !== null) {
      buffer.push(line);
    }
  }
  flush();
  return sections;
}

/**
 * Split a `## Comments` block into individual entries. The convention in
 * `frontmatter-templates.md` is `**@author** — timestamp` headers
 * separating each comment; we split on those.
 */
function splitCommentBlocks(block: string): string[] {
  const trimmed = block.trim();
  if (trimmed.length === 0) return [];
  const blocks = trimmed.split(/\n(?=\*\*@)/g);
  return blocks.map((b) => b.trim()).filter((b) => b.length > 0);
}

function optionalString(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const s = String(value);
  return s.length === 0 ? null : s;
}

function normalizeYesNo(value: unknown): "yes" | "no" | null {
  if (value === "yes") return "yes";
  if (value === "no") return "no";
  return null;
}
