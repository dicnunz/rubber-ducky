import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import {
  TaskPageError,
  applyFrontmatterUpdates,
  loadTaskPage,
} from "../lib/task-page.js";

/**
 * loadTaskPage is the read primitive every hard-write CLI verb relies on
 * to produce the {@link TaskPage} shape required by Backend methods.
 * The tests cover every failure mode the verb's exit-code mapping
 * depends on (missing / malformed / wrong_type / invalid_status), plus
 * the body-section parsing the backend layer reads back.
 */
describe("loadTaskPage", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-task-page-test-"));
    fs.mkdirSync(path.join(tmpDir, "wiki", "tasks"), { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function writeTask(relPath: string, content: string): string {
    const full = path.join(tmpDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf-8");
    return full;
  }

  it("throws missing when the file does not exist", () => {
    try {
      loadTaskPage(tmpDir, "wiki/tasks/nope.md");
      throw new Error("expected throw");
    } catch (error) {
      expect(error).toBeInstanceOf(TaskPageError);
      expect((error as TaskPageError).reason).toBe("missing");
    }
  });

  it("throws malformed when the file has no frontmatter", () => {
    writeTask("wiki/tasks/no-fm.md", "# Just a heading\n");
    try {
      loadTaskPage(tmpDir, "wiki/tasks/no-fm.md");
      throw new Error("expected throw");
    } catch (error) {
      expect((error as TaskPageError).reason).toBe("malformed");
    }
  });

  it("throws wrong_type when the page is not a task", () => {
    writeTask(
      "wiki/tasks/daily-misplaced.md",
      "---\ntitle: 2026-05-16\ntype: daily\ncreated: 2026-05-16T08:00:00Z\n---\n",
    );
    try {
      loadTaskPage(tmpDir, "wiki/tasks/daily-misplaced.md");
      throw new Error("expected throw");
    } catch (error) {
      expect((error as TaskPageError).reason).toBe("wrong_type");
    }
  });

  it("throws invalid_status when the page carries an unknown status", () => {
    writeTask(
      "wiki/tasks/bad-status.md",
      "---\ntitle: Whatever\ntype: task\nstatus: maybe\ncreated: 2026-05-16T08:00:00Z\n---\n",
    );
    try {
      loadTaskPage(tmpDir, "wiki/tasks/bad-status.md");
      throw new Error("expected throw");
    } catch (error) {
      expect((error as TaskPageError).reason).toBe("invalid_status");
    }
  });

  it("happy path returns a fully populated TaskPage", () => {
    writeTask(
      "wiki/tasks/fix-it.md",
      [
        "---",
        "title: Fix it",
        "type: task",
        "status: in-progress",
        "tags:",
        "  - alpha",
        "  - beta",
        "created: 2026-05-16T08:00:00Z",
        "updated: 2026-05-16T08:00:00Z",
        "comment_count: 1",
        "---",
        "",
        "## Description",
        "",
        "It's broken.",
        "",
        "## Comments",
        "",
        "**@alice** — 2026-05-16T09:00:00Z",
        "> Looking now",
        "",
      ].join("\n"),
    );

    const { taskPage } = loadTaskPage(tmpDir, "wiki/tasks/fix-it.md");
    expect(taskPage.title).toBe("Fix it");
    expect(taskPage.status).toBe("in-progress");
    expect(taskPage.tags).toEqual(["alpha", "beta"]);
    expect(taskPage.comment_count).toBe(1);
    expect(taskPage.description).toBe("It's broken.");
    expect(taskPage.comments).toHaveLength(1);
    expect(taskPage.comments[0]).toContain("@alice");
  });

  it("normalizes optional string fields to null when absent", () => {
    writeTask(
      "wiki/tasks/minimal.md",
      "---\ntitle: Minimal\ntype: task\nstatus: to-do\ncreated: 2026-05-16T08:00:00Z\n---\n",
    );
    const { taskPage } = loadTaskPage(tmpDir, "wiki/tasks/minimal.md");
    expect(taskPage.ref).toBeNull();
    expect(taskPage.priority).toBeNull();
    expect(taskPage.gh_ref).toBeNull();
    expect(taskPage.jira_ref).toBeNull();
    expect(taskPage.asana_ref).toBeNull();
    expect(taskPage.comment_count).toBe(0);
    expect(taskPage.tags).toEqual([]);
  });
});

describe("applyFrontmatterUpdates", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-fm-update-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("merges fields into the existing frontmatter and preserves the body", () => {
    const full = path.join(tmpDir, "task.md");
    fs.writeFileSync(
      full,
      "---\ntitle: x\ntype: task\nstatus: to-do\ncreated: 2026-05-16T08:00:00Z\n---\n\n## Description\n\nbody\n",
      "utf-8",
    );

    applyFrontmatterUpdates(full, {
      status: "done",
      closed: "2026-05-16T10:00:00Z",
    });

    const updated = fs.readFileSync(full, "utf-8");
    expect(updated).toMatch(/status: done/);
    expect(updated).toMatch(/closed: 2026-05-16T10:00:00Z/);
    expect(updated).toContain("## Description");
    expect(updated).toContain("body");
  });
});
