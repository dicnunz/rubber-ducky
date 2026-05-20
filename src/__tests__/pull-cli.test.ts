import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

/**
 * CLI surface tests for `rubber-ducky pull`. Backend-side network calls
 * are not exercised here — we cover the gracefully-skip path (github),
 * the bulk-scope filtering on top of the real wiki-directory walk, and
 * the input-validation gates so the verb's command-shape contract is
 * pinned at the process boundary.
 *
 * The asana / jira write paths are covered end-to-end by the in-process
 * `pull.test.ts` (using stub backends) — repeating them through a real
 * spawn would only add IO without adding coverage.
 */
const CLI_PATH = path.resolve(__dirname, "..", "cli.ts");
const TSX_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "node_modules",
  ".bin",
  "tsx",
);

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], cwd?: string): string {
  return execFileSync(TSX_PATH, [CLI_PATH, ...args], {
    encoding: "utf-8",
    cwd,
    env: { ...process.env, NO_COLOR: "1" },
  });
}

function runCliRaw(args: string[], cwd?: string): RunResult {
  try {
    const stdout = execFileSync(TSX_PATH, [CLI_PATH, ...args], {
      encoding: "utf-8",
      cwd,
      env: { ...process.env, NO_COLOR: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    const e = error as NodeJS.ErrnoException & {
      status: number | null;
      stdout?: Buffer;
      stderr?: Buffer;
    };
    return {
      status: e.status,
      stdout: e.stdout?.toString("utf-8") ?? "",
      stderr: e.stderr?.toString("utf-8") ?? "",
    };
  }
}

function writeTask(
  vault: string,
  slug: string,
  extras: Record<string, unknown> = {},
): string {
  const dir = path.join(vault, "wiki", "tasks");
  fs.mkdirSync(dir, { recursive: true });
  const fullPath = path.join(dir, `${slug}.md`);
  const fm: Record<string, unknown> = {
    title: slug,
    type: "task",
    status: "to-do",
    created: "2026-05-19T00:00:00.000Z",
    updated: "2026-05-19T00:00:00.000Z",
    ...extras,
  };
  const lines = ["---"];
  for (const [k, v] of Object.entries(fm)) {
    if (v === null) lines.push(`${k}: null`);
    else if (typeof v === "number") lines.push(`${k}: ${v}`);
    else lines.push(`${k}: ${JSON.stringify(v)}`);
  }
  lines.push("---", "", "## Description", "", "Body", "", "## Activity log", "", "## See also", "");
  fs.writeFileSync(fullPath, lines.join("\n"), "utf-8");
  return path.join("wiki", "tasks", `${slug}.md`);
}

describe("pull CLI", () => {
  let vault: string;

  beforeEach(() => {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), "rd-pull-cli-"));
    runCli(["--json", "init", vault]);
  });

  afterEach(() => {
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it("rejects an unknown backend with exit code 2", () => {
    const result = runCliRaw(["--json", "pull", "linear", "wiki/tasks/foo.md"], vault);
    expect(result.status).toBe(2);
    expect(result.stdout + result.stderr).toMatch(/asana, jira, github/);
  });

  it("rejects mixing <task-file> with --all", () => {
    const taskFile = writeTask(vault, "x");
    const result = runCliRaw(["--json", "pull", "jira", taskFile, "--all"], vault);
    expect(result.status).toBe(2);
    expect(result.stdout + result.stderr).toMatch(/either <task-file> or/);
  });

  it("rejects missing <task-file> when no bulk flag is passed", () => {
    const result = runCliRaw(["--json", "pull", "jira"], vault);
    expect(result.status).toBe(2);
    expect(result.stdout + result.stderr).toMatch(/--all \/ --active/);
  });

  it("gracefully skips a single-file pull against github (exit 0, JSON skip envelope)", () => {
    const taskFile = writeTask(vault, "gh-only", {
      gh_ref: "https://github.com/org/repo/issues/1",
    });
    const result = runCliRaw(["--json", "pull", "github", taskFile], vault);
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout);
    expect(payload.success).toBe(true);
    expect(payload.skipped).toBe(true);
    expect(payload.reason).toBe("backend does not support pull (github)");
    expect(payload.backend).toBe("github");
  });

  it("--all on github reports every wiki page with a gh_ref as skipped (capability gap, not a crash)", () => {
    writeTask(vault, "g1", { gh_ref: "https://github.com/org/repo/issues/1" });
    writeTask(vault, "g2", { gh_ref: "https://github.com/org/repo/issues/2" });
    writeTask(vault, "j1", { jira_ref: "https://jira.example.com/browse/J-1" });

    const result = runCliRaw(["--json", "pull", "github", "--all"], vault);
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout);
    expect(payload.processed).toBe(2);
    expect(payload.skipped).toBe(2);
    expect(payload.updated).toBe(0);
    expect(payload.errored).toBe(0);
  });

  it("--active narrows --all to in-progress / in-review / pending / blocked", () => {
    writeTask(vault, "done", {
      gh_ref: "https://github.com/org/repo/issues/1",
      status: "done",
    });
    writeTask(vault, "wip", {
      gh_ref: "https://github.com/org/repo/issues/2",
      status: "in-progress",
    });
    writeTask(vault, "review", {
      gh_ref: "https://github.com/org/repo/issues/3",
      status: "in-review",
    });
    writeTask(vault, "todo", {
      gh_ref: "https://github.com/org/repo/issues/4",
      status: "to-do",
    });

    const result = runCliRaw(["--json", "--verbose", "pull", "github", "--active"], vault);
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout);
    expect(payload.processed).toBe(2);
    const files = (payload.results as { file: string }[]).map((r) => r.file).sort();
    expect(files).toEqual([
      path.join("wiki", "tasks", "review.md"),
      path.join("wiki", "tasks", "wip.md"),
    ]);
  });
});
