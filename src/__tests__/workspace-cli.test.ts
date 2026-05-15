import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { setupWorkspaceWithBackends } from "./helpers.js";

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
  stdout: string;
  status: number;
}

function runCli(args: string[], cwd: string): RunResult {
  try {
    const stdout = execFileSync(TSX_PATH, [CLI_PATH, ...args], {
      encoding: "utf-8",
      cwd,
      env: { ...process.env, NO_COLOR: "1" },
    });
    return { stdout, status: 0 };
  } catch (err) {
    const e = err as { stdout?: string; status?: number; message?: string };
    return { stdout: e.stdout ?? "", status: e.status ?? 1 };
  }
}

describe("workspace CLI", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "rubber-ducky-workspace-cli-test-"),
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("workspace intake show", () => {
    it("returns null intake when nothing is configured", async () => {
      const target = path.join(tmpDir, "ws-empty");
      await setupWorkspaceWithBackends(target);

      const { stdout } = runCli(["--json", "workspace", "intake", "show"], target);
      const result = JSON.parse(stdout);

      expect(result.success).toBe(true);
      expect(result.intake).toBeNull();
    });

    it("round-trips a freshly written intake block", async () => {
      const target = path.join(tmpDir, "ws-set");
      await setupWorkspaceWithBackends(target);

      runCli(
        [
          "--json",
          "workspace",
          "intake",
          "set",
          "--primary-backend",
          "asana",
          "--primary-project",
          "1234567890",
        ],
        target,
      );

      const { stdout } = runCli(["--json", "workspace", "intake", "show"], target);
      const result = JSON.parse(stdout);

      expect(result.intake).toEqual({
        primary_backend: "asana",
        primary_project: "1234567890",
      });
    });
  });

  describe("workspace intake set", () => {
    it("rejects an invalid primary-backend value", async () => {
      const target = path.join(tmpDir, "ws-bad");
      await setupWorkspaceWithBackends(target);

      const { stdout, status } = runCli(
        [
          "--json",
          "workspace",
          "intake",
          "set",
          "--primary-backend",
          "trello",
        ],
        target,
      );

      expect(status).not.toBe(0);
      const result = JSON.parse(stdout);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/asana, jira, github/);
    });

    it("rejects --mirror-to without --mirror-project", async () => {
      const target = path.join(tmpDir, "ws-partial");
      await setupWorkspaceWithBackends(target);

      const { stdout, status } = runCli(
        [
          "--json",
          "workspace",
          "intake",
          "set",
          "--mirror-to",
          "jira",
        ],
        target,
      );

      expect(status).not.toBe(0);
      const result = JSON.parse(stdout);
      expect(result.error).toMatch(/--mirror-project/);
    });

    it("rejects a call with no fields to change", async () => {
      const target = path.join(tmpDir, "ws-noop");
      await setupWorkspaceWithBackends(target);

      const { status } = runCli(
        ["--json", "workspace", "intake", "set"],
        target,
      );

      expect(status).not.toBe(0);
    });

    it("--clear-mirror removes mirror_to and mirror_project without touching primary fields", async () => {
      const target = path.join(tmpDir, "ws-clear");
      await setupWorkspaceWithBackends(target);

      runCli(
        [
          "--json",
          "workspace",
          "intake",
          "set",
          "--primary-backend",
          "asana",
          "--primary-project",
          "abc",
          "--mirror-to",
          "jira",
          "--mirror-project",
          "WEB",
        ],
        target,
      );

      runCli(
        ["--json", "workspace", "intake", "set", "--clear-mirror"],
        target,
      );

      const { stdout } = runCli(["--json", "workspace", "intake", "show"], target);
      const result = JSON.parse(stdout);

      expect(result.intake).toEqual({
        primary_backend: "asana",
        primary_project: "abc",
      });
    });

    it("merges partial updates rather than replacing the block", async () => {
      const target = path.join(tmpDir, "ws-merge");
      await setupWorkspaceWithBackends(target);

      runCli(
        [
          "--json",
          "workspace",
          "intake",
          "set",
          "--primary-backend",
          "asana",
          "--primary-project",
          "abc",
        ],
        target,
      );

      runCli(
        [
          "--json",
          "workspace",
          "intake",
          "set",
          "--mirror-to",
          "jira",
          "--mirror-project",
          "WEB",
        ],
        target,
      );

      const { stdout } = runCli(["--json", "workspace", "intake", "show"], target);
      const result = JSON.parse(stdout);

      expect(result.intake).toEqual({
        primary_backend: "asana",
        primary_project: "abc",
        mirror_to: "jira",
        mirror_project: "WEB",
      });
    });
  });
});
