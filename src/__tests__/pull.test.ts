import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

import {
  applyPullToFile,
  pullOne,
  selectPullTargets,
} from "../lib/pull.js";
import {
  computePullDeltas,
  formatDelta,
  PULLABLE_FIELDS,
} from "../lib/pull-deltas.js";
import type {
  Backend,
  PullResult,
  TaskPage,
} from "../lib/backend.js";

function makeFreshPage(overrides: Partial<TaskPage> = {}): TaskPage {
  return {
    title: "Pull-target task",
    ref: "PROJ-1",
    source: "jira",
    status: "in-progress",
    priority: "High",
    assignee: "Alice",
    tags: ["feature"],
    created: "2026-01-01T00:00:00.000Z",
    updated: "2026-05-19T17:00:00.000Z",
    closed: null,
    pushed: null,
    due: "2026-06-01",
    jira_ref: "https://jira.example.com/browse/PROJ-1",
    asana_ref: null,
    gh_ref: null,
    jira_needed: null,
    asana_status_raw: null,
    jira_status_raw: "In Progress",
    jira_issue_type: "Task",
    comment_count: 3,
    description: "fresh body",
    comments: ["c1"],
    ...overrides,
  };
}

function makeStubBackend(name: string, result: PullResult, capabilities: Backend["capabilities"] = ["pull"]): Backend {
  return {
    name,
    capabilities,
    ingest: async () => {
      throw new Error("not used");
    },
    pull: async () => result,
    push: async () => {
      throw new Error("not used");
    },
    comment: async () => {
      throw new Error("not used");
    },
    findCommentByMarker: async () => ({ found: false }),
    transition: async () => {
      throw new Error("not used");
    },
  };
}

function writeTaskFile(
  workspaceRoot: string,
  slug: string,
  body: string,
  extraFrontmatter: Record<string, unknown> = {},
): { fullPath: string; relativePath: string } {
  const dir = path.join(workspaceRoot, "wiki", "tasks");
  fs.mkdirSync(dir, { recursive: true });
  const fullPath = path.join(dir, `${slug}.md`);
  const fm: Record<string, unknown> = {
    title: slug,
    type: "task",
    status: "to-do",
    priority: null,
    assignee: null,
    tags: [],
    created: "2026-01-01T00:00:00.000Z",
    updated: "2026-01-01T00:00:00.000Z",
    closed: null,
    pushed: null,
    due: null,
    jira_ref: null,
    asana_ref: null,
    gh_ref: null,
    jira_needed: null,
    asana_status_raw: null,
    jira_status_raw: null,
    jira_issue_type: null,
    comment_count: 0,
    ref: null,
    source: null,
    ...extraFrontmatter,
  };
  const fmLines = ["---"];
  for (const [k, v] of Object.entries(fm)) {
    if (Array.isArray(v)) {
      fmLines.push(`${k}: [${v.map((x) => JSON.stringify(x)).join(", ")}]`);
    } else if (v === null) {
      fmLines.push(`${k}: null`);
    } else if (typeof v === "number") {
      fmLines.push(`${k}: ${v}`);
    } else {
      fmLines.push(`${k}: ${JSON.stringify(v)}`);
    }
  }
  fmLines.push("---", body);
  fs.writeFileSync(fullPath, fmLines.join("\n"), "utf-8");
  return { fullPath, relativePath: path.join("wiki", "tasks", `${slug}.md`) };
}

describe("computePullDeltas", () => {
  it("returns scalar deltas for each of the eight pullable fields when they drift", () => {
    const before = makeFreshPage({
      status: "to-do",
      asana_status_raw: null,
      jira_status_raw: null,
      assignee: null,
      due: null,
      priority: null,
      closed: null,
      comment_count: 0,
      description: "fresh body",
    });
    const fresh = makeFreshPage({
      status: "in-progress",
      asana_status_raw: "Sprint 1",
      jira_status_raw: "In Progress",
      assignee: "Alice",
      due: "2026-06-01",
      priority: "High",
      closed: "2026-06-02T00:00:00Z",
      comment_count: 3,
      description: "fresh body",
    });
    const deltas = computePullDeltas(before, fresh);
    const fields = deltas.map((d) => d.field);
    for (const f of PULLABLE_FIELDS) {
      expect(fields).toContain(f);
    }
    expect(fields).not.toContain("description");
  });

  it("emits a description delta carrying length+hash, never the full text", () => {
    const before = makeFreshPage({ description: "old body" });
    const fresh = makeFreshPage({ description: "new body, longer" });
    const deltas = computePullDeltas(before, fresh);
    const drift = deltas.find((d) => d.field === "description");
    expect(drift).toBeDefined();
    if (drift && drift.field === "description") {
      expect(drift.before.length).toBe("old body".length);
      expect(drift.after.length).toBe("new body, longer".length);
      expect(drift.before.hash).toHaveLength(8);
      expect(drift.after.hash).toHaveLength(8);
      expect(drift.before.hash).not.toBe(drift.after.hash);
      // The full text must not appear anywhere on the delta:
      expect(JSON.stringify(drift)).not.toContain("old body");
      expect(JSON.stringify(drift)).not.toContain("new body");
    }
  });

  it("formats scalar deltas as 'field: before → after'", () => {
    const formatted = formatDelta({
      field: "status",
      before: "to-do",
      after: "in-progress",
    });
    expect(formatted).toBe("status: to-do → in-progress");
  });

  it("formats description drift as a length-only summary", () => {
    const formatted = formatDelta({
      field: "description",
      before: { length: 12, hash: "abcd1234" },
      after: { length: 45, hash: "deadbeef" },
    });
    expect(formatted).toMatch(/^description: drifted/);
    expect(formatted).toContain("12");
    expect(formatted).toContain("45");
  });
});

describe("applyPullToFile", () => {
  let workspaceRoot: string;

  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rd-pull-apply-"));
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it("preserves body content byte-for-byte except for one appended activity-log line", () => {
    const body = [
      "",
      "## Description",
      "",
      "Original description body — do not touch.",
      "",
      "## Context",
      "",
      "Background notes the user wrote by hand.",
      "",
      "## Comments",
      "",
      "**@alice** — 2026-01-02:",
      "Comment from upstream, preserved verbatim.",
      "",
      "## Activity log",
      "",
      "- 2026-01-01T00:00:00Z — Ingested from Jira (PROJ-1)",
      "",
      "## See also",
      "",
      "- [[some-related-page]]",
      "",
    ].join("\n");

    const { fullPath } = writeTaskFile(workspaceRoot, "PROJ-1", body, {
      jira_ref: "https://jira.example.com/browse/PROJ-1",
    });
    const before = fs.readFileSync(fullPath, "utf-8");

    const fresh = makeFreshPage();
    const result: PullResult = {
      updated: true,
      changes: ["status: to-do → in-progress"],
      deltas: [{ field: "status", before: "to-do", after: "in-progress" }],
      fresh,
    };

    applyPullToFile(fullPath, "jira", result);
    const after = fs.readFileSync(fullPath, "utf-8");

    // Strip the frontmatter (which legitimately changes) and assert the body
    // is byte-for-byte identical modulo exactly one new activity-log line.
    const fmSplit = /^---\n[\s\S]*?\n---\n/;
    const beforeBody = before.split(fmSplit)[1];
    const afterBody = after.split(fmSplit)[1];
    expect(beforeBody).toBeDefined();
    expect(afterBody).toBeDefined();

    const newLogLineMatch = afterBody.match(
      /- \d{4}-\d{2}-\d{2}T[^\n]*— Pulled from jira[^\n]*\n/,
    );
    expect(newLogLineMatch).not.toBeNull();
    const newLogLine = newLogLineMatch![0];

    // Load-bearing assertion: body bytes match exactly, except for the single
    // inserted activity-log line.
    expect(afterBody.replace(newLogLine, "")).toBe(beforeBody);

    // Readable smoke checks — these would also pass under a body reformat, so
    // they are NOT load-bearing; kept only for diagnostic clarity on failure.
    expect(after).toContain("Original description body — do not touch.");
    expect(after).toContain("- [[some-related-page]]");

    // The activity-log addition matches the expected shape.
    expect(after).toMatch(/- \d{4}-\d{2}-\d{2}T.*— Pulled from jira \(status\)/);

    // Sanity: the after-content is strictly different from the before-content
    // (frontmatter rewritten + log appended).
    expect(after).not.toBe(before);
  });

  it("writes only the eight pullable scalar fields plus `updated` (description is never written)", () => {
    const body = [
      "",
      "## Description",
      "",
      "Original body text.",
      "",
      "## Activity log",
      "",
      "## See also",
      "",
    ].join("\n");

    const { fullPath } = writeTaskFile(workspaceRoot, "TASK-2", body, {
      jira_ref: "https://jira.example.com/browse/TASK-2",
    });

    const fresh = makeFreshPage({
      status: "in-progress",
      assignee: "Bob",
      due: "2026-07-01",
      priority: "Low",
      jira_status_raw: "In Progress",
      comment_count: 5,
      description: "VERY DIFFERENT BODY — must NOT be written",
    });

    const result: PullResult = {
      updated: true,
      changes: [],
      deltas: [
        { field: "status", before: "to-do", after: "in-progress" },
        { field: "assignee", before: null, after: "Bob" },
        { field: "due", before: null, after: "2026-07-01" },
        { field: "priority", before: null, after: "Low" },
        { field: "jira_status_raw", before: null, after: "In Progress" },
        { field: "comment_count", before: 0, after: 5 },
        {
          field: "description",
          before: { length: 18, hash: "11111111" },
          after: { length: 50, hash: "22222222" },
        },
      ],
      fresh,
    };

    applyPullToFile(fullPath, "jira", result);
    const after = fs.readFileSync(fullPath, "utf-8");

    expect(after).toMatch(/^---\n[\s\S]*?status: in-progress/);
    expect(after).toContain("assignee: Bob");
    expect(after).toContain("due: 2026-07-01");
    expect(after).toContain("priority: Low");
    expect(after).toContain("jira_status_raw: In Progress");
    expect(after).toContain("comment_count: 5");

    // Description body MUST be untouched. The drift is reflected only in
    // the activity-log line as `description-drift`.
    expect(after).toContain("Original body text.");
    expect(after).not.toContain("VERY DIFFERENT BODY");
    expect(after).toMatch(/— Pulled from jira \([^)]*description-drift[^)]*\)/);
  });
});

describe("pullOne", () => {
  let workspaceRoot: string;

  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rd-pull-one-"));
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it("dry-run leaves the file unchanged on disk", async () => {
    const body = [
      "",
      "## Description",
      "",
      "Untouched body.",
      "",
      "## Activity log",
      "",
      "## See also",
      "",
    ].join("\n");
    const { fullPath, relativePath } = writeTaskFile(workspaceRoot, "DRY-1", body, {
      jira_ref: "https://jira.example.com/browse/DRY-1",
    });
    const original = fs.readFileSync(fullPath, "utf-8");

    const backend = makeStubBackend("jira", {
      updated: true,
      changes: ["status: to-do → in-progress"],
      deltas: [{ field: "status", before: "to-do", after: "in-progress" }],
      fresh: makeFreshPage({ status: "in-progress" }),
    });

    const result = await pullOne({
      workspaceRoot,
      backend,
      taskFile: relativePath,
      dryRun: true,
    });

    expect(result.success).toBe(true);
    expect(result.dryRun).toBe(true);
    expect(result.updated).toBe(true);
    expect(result.deltas).toHaveLength(1);
    expect(fs.readFileSync(fullPath, "utf-8")).toBe(original);
  });

  it("skips cleanly on a github capability gap (does not crash)", async () => {
    const body = "\n## Description\n\n\n## Activity log\n\n";
    const { relativePath } = writeTaskFile(workspaceRoot, "GH-1", body, {
      gh_ref: "https://github.com/owner/repo/issues/42",
    });

    const ghBackend = makeStubBackend(
      "github",
      {
        updated: false,
        changes: [],
        deltas: [],
        fresh: makeFreshPage(),
      },
      ["ingest", "push", "comment"],
    );

    const result = await pullOne({
      workspaceRoot,
      backend: ghBackend,
      taskFile: relativePath,
      dryRun: false,
    });

    expect(result.success).toBe(true);
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("backend does not support pull (github)");
  });

  it("skips when the wiki page carries no ref for the backend", async () => {
    const body = "\n## Description\n\n\n## Activity log\n\n";
    const { relativePath } = writeTaskFile(workspaceRoot, "NOREF", body);

    const backend = makeStubBackend("jira", {
      updated: false,
      changes: [],
      deltas: [],
      fresh: makeFreshPage(),
    });

    const result = await pullOne({
      workspaceRoot,
      backend,
      taskFile: relativePath,
      dryRun: false,
    });

    expect(result.success).toBe(true);
    expect(result.skipped).toBe(true);
    expect(result.reason).toMatch(/jira_ref/);
  });

  it("writes scalar fields and the activity-log line when not dry-run", async () => {
    const body = [
      "",
      "## Description",
      "",
      "Untouched body.",
      "",
      "## Activity log",
      "",
      "## See also",
      "",
    ].join("\n");
    const { fullPath, relativePath } = writeTaskFile(workspaceRoot, "DOIT", body, {
      jira_ref: "https://jira.example.com/browse/DOIT",
    });

    const fresh = makeFreshPage({
      status: "in-review",
      assignee: "Carol",
      due: "2026-08-01",
      jira_status_raw: "In Review",
      comment_count: 4,
    });
    const backend = makeStubBackend("jira", {
      updated: true,
      changes: [
        "status: to-do → in-review",
        "assignee: null → Carol",
        "due: null → 2026-08-01",
        "jira_status_raw: null → In Review",
        "comment_count: 0 → 4",
      ],
      deltas: [
        { field: "status", before: "to-do", after: "in-review" },
        { field: "assignee", before: null, after: "Carol" },
        { field: "due", before: null, after: "2026-08-01" },
        { field: "jira_status_raw", before: null, after: "In Review" },
        { field: "comment_count", before: 0, after: 4 },
      ],
      fresh,
    });

    const result = await pullOne({
      workspaceRoot,
      backend,
      taskFile: relativePath,
      dryRun: false,
    });

    expect(result.success).toBe(true);
    expect(result.updated).toBe(true);

    const after = fs.readFileSync(fullPath, "utf-8");
    expect(after).toContain("status: in-review");
    expect(after).toContain("assignee: Carol");
    expect(after).toContain("due: 2026-08-01");
    expect(after).toContain("jira_status_raw: In Review");
    expect(after).toContain("comment_count: 4");
    expect(after).toMatch(/— Pulled from jira \(status, assignee, due, jira_status_raw, comment_count\)/);
    expect(after).toContain("Untouched body.");
  });
});

describe("selectPullTargets", () => {
  let workspaceRoot: string;

  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rd-pull-scope-"));
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it("returns every wiki task that carries a ref for the backend (--all)", () => {
    writeTaskFile(workspaceRoot, "j1", "\n## Activity log\n\n", {
      jira_ref: "https://j/J-1",
    });
    writeTaskFile(workspaceRoot, "j2", "\n## Activity log\n\n", {
      jira_ref: "https://j/J-2",
      status: "done",
    });
    // Has only an asana ref — should not surface for a jira pull.
    writeTaskFile(workspaceRoot, "a1", "\n## Activity log\n\n", {
      asana_ref: "https://a/A-1",
    });
    // No backend ref at all.
    writeTaskFile(workspaceRoot, "x1", "\n## Activity log\n\n");

    const targets = selectPullTargets({
      workspaceRoot,
      backendName: "jira",
      activeOnly: false,
    });

    expect(targets).toEqual([
      path.join("wiki", "tasks", "j1.md"),
      path.join("wiki", "tasks", "j2.md"),
    ]);
  });

  it("--active filters to status ∈ {in-progress, in-review, pending, blocked}", () => {
    writeTaskFile(workspaceRoot, "done", "\n## Activity log\n\n", {
      jira_ref: "https://j/D",
      status: "done",
    });
    writeTaskFile(workspaceRoot, "todo", "\n## Activity log\n\n", {
      jira_ref: "https://j/T",
      status: "to-do",
    });
    writeTaskFile(workspaceRoot, "wip", "\n## Activity log\n\n", {
      jira_ref: "https://j/W",
      status: "in-progress",
    });
    writeTaskFile(workspaceRoot, "review", "\n## Activity log\n\n", {
      jira_ref: "https://j/R",
      status: "in-review",
    });
    writeTaskFile(workspaceRoot, "pending", "\n## Activity log\n\n", {
      jira_ref: "https://j/P",
      status: "pending",
    });
    writeTaskFile(workspaceRoot, "blocked", "\n## Activity log\n\n", {
      jira_ref: "https://j/B",
      status: "blocked",
    });

    const targets = selectPullTargets({
      workspaceRoot,
      backendName: "jira",
      activeOnly: true,
    });

    expect(targets.sort()).toEqual(
      [
        path.join("wiki", "tasks", "blocked.md"),
        path.join("wiki", "tasks", "pending.md"),
        path.join("wiki", "tasks", "review.md"),
        path.join("wiki", "tasks", "wip.md"),
      ].sort(),
    );
  });
});
