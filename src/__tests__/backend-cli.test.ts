import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

const CLI_PATH = path.resolve(__dirname, "..", "cli.ts");
const TSX_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "node_modules",
  ".bin",
  "tsx"
);

function runCli(args: string[], cwd?: string): string {
  return execFileSync(TSX_PATH, [CLI_PATH, ...args], {
    encoding: "utf-8",
    cwd,
    env: { ...process.env, NO_COLOR: "1" },
  });
}

describe("backend CLI", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "rubber-ducky-backend-cli-test-")
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("backend list --json", () => {
    it("lists configured github backend with capabilities", () => {
      const target = path.join(tmpDir, "ws-gh");
      const backends = JSON.stringify([
        { type: "github", mcp_server: "github" },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(["--json", "backend", "list"], target);
      const result = JSON.parse(output);

      expect(result.success).toBe(true);
      expect(result.backends).toHaveLength(1);
      expect(result.backends[0].name).toBe("github");
      expect(result.backends[0].type).toBe("github");
      expect(result.backends[0].implemented).toBe(true);
      expect(result.backends[0].capabilities).toContain("ingest");
      expect(result.backends[0].capabilities).toContain("push");
      expect(result.backends[0].capabilities).toContain("comment");
      expect(result.backends[0].capabilities).not.toContain("pull");
      expect(result.backends[0].capabilities).not.toContain("transition");
    });

    it("lists configured asana backend with capabilities", () => {
      const target = path.join(tmpDir, "ws-asana");
      const backends = JSON.stringify([
        { type: "asana", mcp_server: "asana" },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(["--json", "backend", "list"], target);
      const result = JSON.parse(output);

      expect(result.success).toBe(true);
      expect(result.backends).toHaveLength(1);
      expect(result.backends[0].name).toBe("asana");
      expect(result.backends[0].type).toBe("asana");
      expect(result.backends[0].implemented).toBe(true);
      expect(result.backends[0].capabilities).toContain("ingest");
      expect(result.backends[0].capabilities).toContain("pull");
      expect(result.backends[0].capabilities).toContain("push");
      expect(result.backends[0].capabilities).toContain("comment");
      expect(result.backends[0].capabilities).not.toContain("transition");
    });

    it("shows empty list when no backends configured", () => {
      const target = path.join(tmpDir, "ws-empty");
      runCli(["--json", "init", target]);

      const output = runCli(["--json", "backend", "list"], target);
      const result = JSON.parse(output);

      expect(result.success).toBe(true);
      expect(result.backends).toHaveLength(0);
    });

    it("lists configured jira backend with full capabilities", () => {
      const target = path.join(tmpDir, "ws-jira");
      const backends = JSON.stringify([
        { type: "jira", mcp_server: "atlassian-remote", server_url: "https://myorg.atlassian.net" },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(["--json", "backend", "list"], target);
      const result = JSON.parse(output);

      expect(result.backends).toHaveLength(1);
      expect(result.backends[0].name).toBe("jira");
      expect(result.backends[0].implemented).toBe(true);
      expect(result.backends[0].capabilities).toContain("ingest");
      expect(result.backends[0].capabilities).toContain("pull");
      expect(result.backends[0].capabilities).toContain("push");
      expect(result.backends[0].capabilities).toContain("comment");
      expect(result.backends[0].capabilities).toContain("transition");
    });

    it("lists multiple backends with mixed implementation status", () => {
      const target = path.join(tmpDir, "ws-multi");
      const backends = JSON.stringify([
        { type: "github", mcp_server: "github" },
        { type: "asana", mcp_server: "asana" },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(["--json", "backend", "list"], target);
      const result = JSON.parse(output);

      expect(result.success).toBe(true);
      expect(result.backends).toHaveLength(2);
      expect(result.backends[0].implemented).toBe(true);
      expect(result.backends[1].implemented).toBe(true);
    });

    it("lists github and jira backends both as implemented", () => {
      const target = path.join(tmpDir, "ws-gh-jira");
      const backends = JSON.stringify([
        { type: "github", mcp_server: "github" },
        { type: "jira", mcp_server: "atlassian-remote", server_url: "https://myorg.atlassian.net" },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(["--json", "backend", "list"], target);
      const result = JSON.parse(output);

      expect(result.success).toBe(true);
      expect(result.backends).toHaveLength(2);
      expect(result.backends[0].implemented).toBe(true);
      expect(result.backends[1].implemented).toBe(true);
    });

    it("errors when run outside a workspace", () => {
      try {
        runCli(["--json", "backend", "list"], tmpDir);
        expect.fail("Should have thrown");
      } catch (error: unknown) {
        const err = error as { stdout?: string };
        const output = JSON.parse(err.stdout ?? "{}");
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/not inside/i);
      }
    });
  });

  describe("backend check --json", () => {
    it("errors when run outside a workspace", () => {
      try {
        runCli(["--json", "backend", "check", "github"], tmpDir);
        expect.fail("Should have thrown");
      } catch (error: unknown) {
        const err = error as { stdout?: string };
        const output = JSON.parse(err.stdout ?? "{}");
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/not inside/i);
      }
    });

    it("errors for unconfigured backend", () => {
      const target = path.join(tmpDir, "ws-no-gh");
      runCli(["--json", "init", target]);

      try {
        runCli(["--json", "backend", "check", "github"], target);
        expect.fail("Should have thrown");
      } catch (error: unknown) {
        const err = error as { stdout?: string };
        const output = JSON.parse(err.stdout ?? "{}");
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/not configured/i);
      }
    });

    it("errors when no backends configured and no name given", () => {
      const target = path.join(tmpDir, "ws-no-backends");
      runCli(["--json", "init", target]);

      try {
        runCli(["--json", "backend", "check"], target);
        expect.fail("Should have thrown");
      } catch (error: unknown) {
        const err = error as { stdout?: string };
        const output = JSON.parse(err.stdout ?? "{}");
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/no backends configured/i);
      }
    });
  });

  describe("help", () => {
    it("backend command appears in main help", () => {
      const output = runCli(["--help"]);
      expect(output).toContain("backend");
    });

    it("backend list, check, and configure appear in backend help", () => {
      const output = runCli(["backend", "--help"]);
      expect(output).toContain("list");
      expect(output).toContain("check");
      expect(output).toContain("configure");
    });
  });

  describe("backend configure", () => {
    it("github configure without repo flags reports a usage error", () => {
      const target = path.join(tmpDir, "ws-github-no-flags");
      const backends = JSON.stringify([{ type: "github", mcp_server: "github" }]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      try {
        runCli(["--json", "backend", "configure", "github"], target);
        throw new Error("expected failure");
      } catch (err) {
        const stdout = (err as { stdout?: string | Buffer }).stdout?.toString() ?? "";
        const output = JSON.parse(stdout);
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/--repos.*--add-repo.*--remove-repo/);
      }
    });

    it("--add-repo appends to an empty repos list", () => {
      const target = path.join(tmpDir, "ws-github-add-empty");
      const backends = JSON.stringify([{ type: "github", mcp_server: "github" }]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(
        ["--json", "backend", "configure", "github", "--add-repo", "myorg/project-a"],
        target
      );
      const result = JSON.parse(output);
      expect(result.success).toBe(true);
      expect(result.repos).toEqual(["myorg/project-a"]);

      const workspaceMd = fs.readFileSync(path.join(target, "workspace.md"), "utf-8");
      expect(workspaceMd).toMatch(/repos:[\s\S]*myorg\/project-a/);
    });

    it("--add-repo accepts comma-separated values and dedupes against existing", () => {
      const target = path.join(tmpDir, "ws-github-add-many");
      const backends = JSON.stringify([
        { type: "github", mcp_server: "github", repos: ["myorg/project-a"] },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(
        [
          "--json",
          "backend",
          "configure",
          "github",
          "--add-repo",
          "myorg/project-a, myorg/project-b, myorg/project-c",
        ],
        target
      );
      const result = JSON.parse(output);
      expect(result.success).toBe(true);
      expect(result.repos).toEqual([
        "myorg/project-a",
        "myorg/project-b",
        "myorg/project-c",
      ]);
    });

    it("--remove-repo drops repos from the tracked list", () => {
      const target = path.join(tmpDir, "ws-github-remove");
      const backends = JSON.stringify([
        {
          type: "github",
          mcp_server: "github",
          repos: ["myorg/a", "myorg/b", "myorg/c"],
        },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(
        [
          "--json",
          "backend",
          "configure",
          "github",
          "--remove-repo",
          "myorg/b",
        ],
        target
      );
      const result = JSON.parse(output);
      expect(result.success).toBe(true);
      expect(result.repos).toEqual(["myorg/a", "myorg/c"]);
    });

    it("--repos replaces the entire list", () => {
      const target = path.join(tmpDir, "ws-github-replace");
      const backends = JSON.stringify([
        {
          type: "github",
          mcp_server: "github",
          repos: ["myorg/old-a", "myorg/old-b"],
        },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(
        [
          "--json",
          "backend",
          "configure",
          "github",
          "--repos",
          "myorg/new-a,myorg/new-b",
        ],
        target
      );
      const result = JSON.parse(output);
      expect(result.success).toBe(true);
      expect(result.repos).toEqual(["myorg/new-a", "myorg/new-b"]);
    });

    it("--repos with empty value clears the list", () => {
      const target = path.join(tmpDir, "ws-github-clear");
      const backends = JSON.stringify([
        { type: "github", mcp_server: "github", repos: ["myorg/a"] },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(
        ["--json", "backend", "configure", "github", "--repos", ""],
        target
      );
      const result = JSON.parse(output);
      expect(result.success).toBe(true);
      expect(result.repos).toEqual([]);
    });

    it("rejects repo values that aren't in owner/repo format", () => {
      const target = path.join(tmpDir, "ws-github-bad-format");
      const backends = JSON.stringify([{ type: "github", mcp_server: "github" }]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      try {
        runCli(
          ["--json", "backend", "configure", "github", "--add-repo", "not-a-valid-repo"],
          target
        );
        throw new Error("expected failure");
      } catch (err) {
        const stdout = (err as { stdout?: string | Buffer }).stdout?.toString() ?? "";
        const output = JSON.parse(stdout);
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/owner\/repo format/);
      }
    });

    it("rejects truly unsupported backend types", () => {
      const target = path.join(tmpDir, "ws-unsupported");
      const backends = JSON.stringify([{ type: "github", mcp_server: "github" }]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      try {
        runCli(["--json", "backend", "configure", "gitlab"], target);
        throw new Error("expected failure");
      } catch (err) {
        const stdout = (err as { stdout?: string | Buffer }).stdout?.toString() ?? "";
        const output = JSON.parse(stdout);
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/jira, asana, github/i);
      }
    });

    it("errors when backend type is not configured in the workspace", () => {
      const target = path.join(tmpDir, "ws-github-only");
      const backends = JSON.stringify([{ type: "github", mcp_server: "github" }]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      try {
        runCli(["--json", "backend", "configure", "jira"], target);
        throw new Error("expected failure");
      } catch (err) {
        const stdout = (err as { stdout?: string | Buffer }).stdout?.toString() ?? "";
        const output = JSON.parse(stdout);
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/no jira backend/i);
      }
    });

    it("refuses --json mode without non-interactive flags since clack can't run headless", () => {
      const target = path.join(tmpDir, "ws-jira");
      const backends = JSON.stringify([
        { type: "jira", server_url: "https://example.atlassian.net" },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      try {
        runCli(["--json", "backend", "configure", "jira"], target);
        throw new Error("expected failure");
      } catch (err) {
        const stdout = (err as { stdout?: string | Buffer }).stdout?.toString() ?? "";
        const output = JSON.parse(stdout);
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/interactive configure requires a TTY/i);
        // The error message should point the caller at the non-interactive flags
        expect(output.error).toMatch(/--list/);
        expect(output.error).toMatch(/--project-key/);
      }
    });

    it("persists --project-key non-interactively for jira", () => {
      const target = path.join(tmpDir, "ws-jira-set");
      const backends = JSON.stringify([
        { type: "jira", server_url: "https://example.atlassian.net" },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(
        ["--json", "backend", "configure", "jira", "--project-key", "GEORGE"],
        target
      );
      const result = JSON.parse(output);
      expect(result.success).toBe(true);
      expect(result.project_key).toBe("GEORGE");

      const workspaceMd = fs.readFileSync(path.join(target, "workspace.md"), "utf-8");
      expect(workspaceMd).toContain("project_key: GEORGE");
    });

    it("persists naming config non-interactively for asana", () => {
      const target = path.join(tmpDir, "ws-asana-naming");
      const backends = JSON.stringify([{ type: "asana", mcp_server: "asana" }]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(
        [
          "--json",
          "backend",
          "configure",
          "asana",
          "--naming-source",
          "title",
          "--naming-case",
          "lower",
        ],
        target
      );
      const result = JSON.parse(output);
      expect(result.success).toBe(true);
      expect(result.naming_source).toBe("title");
      expect(result.naming_case).toBe("lower");

      const workspaceMd = fs.readFileSync(path.join(target, "workspace.md"), "utf-8");
      expect(workspaceMd).toContain("naming_source: title");
      expect(workspaceMd).toContain("naming_case: lower");
    });

    it("rejects invalid --naming-case values", () => {
      const target = path.join(tmpDir, "ws-asana-bad-case");
      const backends = JSON.stringify([{ type: "asana", mcp_server: "asana" }]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      try {
        runCli(
          ["--json", "backend", "configure", "asana", "--naming-case", "upper"],
          target
        );
        throw new Error("expected failure");
      } catch (err) {
        const stdout = (err as { stdout?: string | Buffer }).stdout?.toString() ?? "";
        const output = JSON.parse(stdout);
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/preserve, lower/);
      }
    });

    it("rejects invalid --naming-source values", () => {
      const target = path.join(tmpDir, "ws-asana-bad-src");
      const backends = JSON.stringify([{ type: "asana", mcp_server: "asana" }]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      try {
        runCli(
          ["--json", "backend", "configure", "asana", "--naming-source", "bogus"],
          target
        );
        throw new Error("expected failure");
      } catch (err) {
        const stdout = (err as { stdout?: string | Buffer }).stdout?.toString() ?? "";
        const output = JSON.parse(stdout);
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/identifier, title, gid/);
      }
    });

    it("requires --identifier-field when naming-source is identifier", () => {
      const target = path.join(tmpDir, "ws-asana-needs-id");
      const backends = JSON.stringify([{ type: "asana", mcp_server: "asana" }]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      try {
        runCli(
          [
            "--json",
            "backend",
            "configure",
            "asana",
            "--naming-source",
            "identifier",
          ],
          target
        );
        throw new Error("expected failure");
      } catch (err) {
        const stdout = (err as { stdout?: string | Buffer }).stdout?.toString() ?? "";
        const output = JSON.parse(stdout);
        expect(output.success).toBe(false);
        expect(output.error).toMatch(/--identifier-field/);
      }
    });

    it("persists --project-gid and --workspace-id non-interactively for asana", () => {
      const target = path.join(tmpDir, "ws-asana-set");
      const backends = JSON.stringify([
        { type: "asana", mcp_server: "asana" },
      ]);
      runCli(["--json", "init", target, "--backends-json", backends]);

      const output = runCli(
        [
          "--json",
          "backend",
          "configure",
          "asana",
          "--workspace-id",
          "111",
          "--project-gid",
          "222",
        ],
        target
      );
      const result = JSON.parse(output);
      expect(result.success).toBe(true);
      expect(result.workspace_id).toBe("111");
      expect(result.project_gid).toBe("222");

      const workspaceMd = fs.readFileSync(path.join(target, "workspace.md"), "utf-8");
      expect(workspaceMd).toMatch(/workspace_id:\s*['"]?111['"]?/);
      expect(workspaceMd).toMatch(/project_gid:\s*['"]?222['"]?/);
    });
  });
});
