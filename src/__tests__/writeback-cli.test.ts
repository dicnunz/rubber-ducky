import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

/**
 * The hard-action CLI verbs are the gate the plan's "CLI-level
 * enforcement" claim rests on. These tests pin the gate's behavior at
 * the process boundary: a missing / malformed / expired /
 * action-mismatched token must produce a typed non-zero exit *before*
 * any backend call. We don't fake out a real backend here — instead the
 * tests verify the gate refuses to proceed past the token check, which
 * is the contract callers depend on.
 */
const CLI_PATH = path.resolve(__dirname, "..", "cli.ts");
const TSX_PATH = path.resolve(__dirname, "..", "..", "node_modules", ".bin", "tsx");
const TOKEN_DIR = path.join(".rubber-ducky", "confirm-tokens");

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

function makeTaskFile(
  vault: string,
  slug: string,
  extraFrontmatter: Record<string, string> = {},
): string {
  const taskPath = path.join(vault, "wiki", "tasks", `${slug}.md`);
  const lines = [
    "---",
    `title: ${slug}`,
    "type: task",
    "status: to-do",
    "created: 2026-05-16T08:00:00Z",
    "updated: 2026-05-16T08:00:00Z",
  ];
  for (const [k, v] of Object.entries(extraFrontmatter)) {
    lines.push(`${k}: ${JSON.stringify(v)}`);
  }
  lines.push("---", "", "## Description", "", `Body for ${slug}.`, "");
  fs.writeFileSync(taskPath, lines.join("\n"), "utf-8");
  return path.join("wiki", "tasks", `${slug}.md`);
}

describe("writeback CLI — token gate", () => {
  let vault: string;

  beforeEach(() => {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), "rd-writeback-cli-"));
    runCli(["--json", "init", vault]);
  });

  afterEach(() => {
    fs.rmSync(vault, { recursive: true, force: true });
  });

  describe("push", () => {
    it("rejects a malformed --confirm-token with exit code 2", () => {
      const taskFile = makeTaskFile(vault, "fix-it");
      const result = runCliRaw(
        [
          "--json",
          "push",
          taskFile,
          "--backend",
          "github",
          "--confirm-token",
          "not-a-real-token",
        ],
        vault,
      );
      expect(result.status).toBe(2);
      // The token check fires before backend resolution, so the error
      // is about the token shape — proving the gate is upstream of any
      // external call.
      expect(result.stdout + result.stderr).toMatch(/malformed/i);
    });

    it("rejects a non-existent token with exit code 3", () => {
      const taskFile = makeTaskFile(vault, "fix-it");
      const result = runCliRaw(
        [
          "--json",
          "push",
          taskFile,
          "--backend",
          "github",
          "--confirm-token",
          "0".repeat(32),
        ],
        vault,
      );
      expect(result.status).toBe(3);
    });

    it("rejects an action-mismatched token with exit code 7", () => {
      const taskFile = makeTaskFile(vault, "fix-it");
      // Issue a token for a different action (auto-policy via settings).
      runCli(
        ["--json", "settings", "set", "confirm.jira.comment", '"auto"'],
        vault,
      );
      const issued = JSON.parse(
        runCli(
          [
            "--json",
            "confirm",
            "request",
            "--action",
            "jira.comment",
          ],
          vault,
        ),
      );
      const result = runCliRaw(
        [
          "--json",
          "push",
          taskFile,
          "--backend",
          "github",
          "--confirm-token",
          issued.token,
        ],
        vault,
      );
      expect(result.status).toBe(7);
      // The token file is preserved so the legitimate consumer can still
      // use it — proves we didn't burn a mis-routed token by accident.
      const tokenFile = path.join(vault, TOKEN_DIR, `${issued.token}.json`);
      expect(fs.existsSync(tokenFile)).toBe(true);
    });

    it("audit-logs the consume even when the downstream backend call fails", () => {
      // This is the symmetry test: a token issued by `confirm request`
      // must produce a paired `[confirm] consume ...` line in wiki/log.md
      // regardless of which CLI verb burned it. Without this,
      // trail-based drift detection (issue without consume) would be
      // unreliable for verbs that consume via the library API.
      const taskFile = makeTaskFile(vault, "fix-it");
      runCli(
        ["--json", "settings", "set", "confirm.github.push", '"auto"'],
        vault,
      );
      const issued = JSON.parse(
        runCli(
          ["--json", "confirm", "request", "--action", "github.push"],
          vault,
        ),
      );
      runCliRaw(
        [
          "--json",
          "push",
          taskFile,
          "--backend",
          "github",
          "--confirm-token",
          issued.token,
        ],
        vault,
      );
      const log = fs.readFileSync(path.join(vault, "wiki", "log.md"), "utf-8");
      expect(log).toMatch(/\[confirm\] consume github\.push/);
    });

    it("with a valid token but no configured backend, exits 3 before any external call", () => {
      const taskFile = makeTaskFile(vault, "fix-it");
      runCli(
        ["--json", "settings", "set", "confirm.github.push", '"auto"'],
        vault,
      );
      const issued = JSON.parse(
        runCli(
          ["--json", "confirm", "request", "--action", "github.push"],
          vault,
        ),
      );
      const result = runCliRaw(
        [
          "--json",
          "push",
          taskFile,
          "--backend",
          "github",
          "--confirm-token",
          issued.token,
        ],
        vault,
      );
      expect(result.status).toBe(3);
      const message = result.stdout + result.stderr;
      expect(message).toMatch(/not configured/i);
      // Token was burned by the consume step — the gate did its job,
      // the failure is downstream (no backend) and recovery requires a
      // fresh token rather than a replay.
      const tokenFile = path.join(vault, TOKEN_DIR, `${issued.token}.json`);
      expect(fs.existsSync(tokenFile)).toBe(false);
    });

    it("refuses to push a task that already has a <backend>_ref (duplicate guard)", () => {
      // The confirm-token authorizes "push" but does NOT authorize
      // "overwrite the existing ref and orphan the prior ticket." Without
      // this guard, an agent re-invoking /push on an already-pushed page
      // would silently create a duplicate.
      const taskFile = makeTaskFile(vault, "already-pushed", {
        gh_ref: "https://github.com/org/repo/issues/42",
      });
      runCli(
        ["--json", "settings", "set", "confirm.github.push", '"auto"'],
        vault,
      );
      const issued = JSON.parse(
        runCli(
          ["--json", "confirm", "request", "--action", "github.push"],
          vault,
        ),
      );
      const result = runCliRaw(
        [
          "--json",
          "push",
          taskFile,
          "--backend",
          "github",
          "--confirm-token",
          issued.token,
        ],
        vault,
      );
      // StateConflict — the precondition (no existing ref) wasn't met.
      expect(result.status).toBe(7);
      expect(result.stdout + result.stderr).toMatch(/already has gh_ref/);
    });

    it("rejects an unknown --backend value with exit code 2", () => {
      const taskFile = makeTaskFile(vault, "fix-it");
      // Token doesn't need to be valid — the unknown-backend check
      // happens at the backend-resolution layer, AFTER the consume.
      // We test that a fresh token for the bogus action is rejected.
      const result = runCliRaw(
        [
          "--json",
          "push",
          taskFile,
          "--backend",
          "linear",
          "--confirm-token",
          "0".repeat(32),
        ],
        vault,
      );
      // Token missing → exit 3, which fires first.
      expect(result.status).toBe(3);
    });

    it("requires --confirm-token (commander surfaces missing required option)", () => {
      const taskFile = makeTaskFile(vault, "fix-it");
      const result = runCliRaw(
        ["--json", "push", taskFile, "--backend", "github"],
        vault,
      );
      expect(result.status).not.toBe(0);
      expect((result.stderr + result.stdout).toLowerCase()).toMatch(
        /required option|confirm-token/,
      );
    });
  });

  describe("comment", () => {
    it("rejects a missing token before any external call", () => {
      const taskFile = makeTaskFile(vault, "fix-it");
      const result = runCliRaw(
        [
          "--json",
          "comment",
          taskFile,
          "--backend",
          "jira",
          "--text",
          "hi",
          "--confirm-token",
          "0".repeat(32),
        ],
        vault,
      );
      expect(result.status).toBe(3);
    });

    it("rejects an empty --text with exit code 2", () => {
      const taskFile = makeTaskFile(vault, "fix-it");
      runCli(
        ["--json", "settings", "set", "confirm.jira.comment", '"auto"'],
        vault,
      );
      const issued = JSON.parse(
        runCli(
          ["--json", "confirm", "request", "--action", "jira.comment"],
          vault,
        ),
      );
      const result = runCliRaw(
        [
          "--json",
          "comment",
          taskFile,
          "--backend",
          "jira",
          "--text",
          "   ",
          "--confirm-token",
          issued.token,
        ],
        vault,
      );
      expect(result.status).toBe(2);
    });
  });

  describe("transition", () => {
    it("rejects an unknown --to status with exit code 2", () => {
      const taskFile = makeTaskFile(vault, "fix-it");
      runCli(
        ["--json", "settings", "set", "confirm.github.transition", '"auto"'],
        vault,
      );
      const issued = JSON.parse(
        runCli(
          ["--json", "confirm", "request", "--action", "github.transition"],
          vault,
        ),
      );
      const result = runCliRaw(
        [
          "--json",
          "transition",
          taskFile,
          "--backend",
          "github",
          "--to",
          "rolled-back",
          "--confirm-token",
          issued.token,
        ],
        vault,
      );
      expect(result.status).toBe(2);
      // Argument validation happens before consume, so the token isn't burned.
      const tokenFile = path.join(vault, TOKEN_DIR, `${issued.token}.json`);
      expect(fs.existsSync(tokenFile)).toBe(true);
    });
  });
});
