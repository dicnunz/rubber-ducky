import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

const CLI_PATH = path.resolve(__dirname, "..", "cli.ts");
const TSX_PATH = path.resolve(__dirname, "..", "..", "node_modules", ".bin", "tsx");

interface RunResult {
  stdout: string;
  stderr: string;
  status: number;
}

function runCli(args: string[], cwd: string, libraryRoot: string): string {
  return execFileSync(TSX_PATH, [CLI_PATH, ...args], {
    encoding: "utf-8",
    cwd,
    env: {
      ...process.env,
      NO_COLOR: "1",
      RUBBER_DUCKY_PP_LIBRARY: libraryRoot,
    },
  });
}

function runCliExpectFail(args: string[], cwd: string, libraryRoot: string): RunResult {
  try {
    const stdout = execFileSync(TSX_PATH, [CLI_PATH, ...args], {
      encoding: "utf-8",
      cwd,
      env: {
        ...process.env,
        NO_COLOR: "1",
        RUBBER_DUCKY_PP_LIBRARY: libraryRoot,
      },
    });
    return { stdout, stderr: "", status: 0 };
  } catch (error: unknown) {
    const err = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
      status: err.status ?? 1,
    };
  }
}

function seedWorkspace(tmpDir: string): void {
  const dirs = ["wiki/daily", "wiki/tasks", "wiki/projects", "raw"];
  for (const dir of dirs) {
    fs.mkdirSync(path.join(tmpDir, dir), { recursive: true });
  }
  fs.writeFileSync(
    path.join(tmpDir, "workspace.md"),
    `---\nname: test-workspace\npurpose: testing\nversion: "0.1.0"\ncreated: "2024-01-01"\nbackends: []\n---\n\n# Test\n`,
    "utf-8"
  );
}

function seedLibrary(libDir: string, names: string[]): void {
  fs.mkdirSync(libDir, { recursive: true });
  for (const name of names) {
    fs.mkdirSync(path.join(libDir, name), { recursive: true });
  }
}

function seedProject(vault: string, slug: string, dataSources: string[]): void {
  const ds = dataSources.map((s) => `  - "${s}"`).join("\n");
  fs.writeFileSync(
    path.join(vault, "wiki/projects", `${slug}.md`),
    `---\ntitle: ${slug}\ntype: project\ncreated: "2026-05-09"\ndata_sources:\n${ds}\n---\n\n## Description\n`,
    "utf-8"
  );
}

describe("rubber-ducky pp", () => {
  let tmpDir: string;
  let libDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-cli-test-"));
    libDir = path.join(tmpDir, "pp-library");
    seedWorkspace(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("pp status", () => {
    it("returns binary, library, and catalog blocks as JSON", () => {
      seedLibrary(libDir, ["mercury", "stripe"]);
      const output = runCli(["--json", "pp", "status"], tmpDir, libDir);
      const result = JSON.parse(output);

      expect(result.success).toBe(true);
      expect(result.binary).toBeDefined();
      expect(typeof result.binary.installed).toBe("boolean");
      expect(result.library.path).toBe(libDir);
      expect(result.library.count).toBe(2);
      expect(result.catalog.entries).toBe(0); // no manifest seeded
    });

    it("fails with NotFound outside a workspace", () => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pp-no-ws-"));
      try {
        const { status } = runCliExpectFail(["--json", "pp", "status"], outside, libDir);
        expect(status).toBe(3); // ExitCode.NotFound
      } finally {
        fs.rmSync(outside, { recursive: true, force: true });
      }
    });
  });

  describe("pp installed", () => {
    it("lists installed CLIs sorted by name with derived binary names", () => {
      seedLibrary(libDir, ["stripe", "mercury"]);
      const output = runCli(["--json", "pp", "installed"], tmpDir, libDir);
      const result = JSON.parse(output);

      expect(result.success).toBe(true);
      expect(result.count).toBe(2);
      expect(result.entries.map((e: { name: string }) => e.name)).toEqual([
        "mercury",
        "stripe",
      ]);
      expect(result.entries[0].cliBinaryName).toBe("mercury-pp-cli");
      expect(result.entries[0].mcpBinaryName).toBe("mercury-pp-mcp");
    });

    it("returns count=0 when nothing is printed locally", () => {
      const output = runCli(["--json", "pp", "installed"], tmpDir, libDir);
      const result = JSON.parse(output);
      expect(result.count).toBe(0);
      expect(result.entries).toEqual([]);
    });
  });

  describe("pp list", () => {
    beforeEach(() => {
      // Seed a minimal catalog cache for the workspace.
      const catalogDir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
      fs.mkdirSync(catalogDir, { recursive: true });
      fs.writeFileSync(
        path.join(catalogDir, "mercury.yaml"),
        `name: mercury\ndisplay_name: Mercury\ncategory: payments\ntier: official\nverified_date: "2026-05-06"\n`,
        "utf-8"
      );
      fs.writeFileSync(
        path.join(catalogDir, "telegram.yaml"),
        `name: telegram\ndisplay_name: Telegram Bot\ncategory: social-and-messaging\ntier: community\nverified_date: "2026-03-24"\n`,
        "utf-8"
      );
    });

    it("returns the cached catalog with installed flags", () => {
      seedLibrary(libDir, ["mercury"]);
      const output = runCli(["--json", "pp", "list"], tmpDir, libDir);
      const result = JSON.parse(output);

      expect(result.success).toBe(true);
      expect(result.count).toBe(2);
      const byName = Object.fromEntries(
        result.entries.map((e: { name: string; installed: boolean }) => [e.name, e.installed])
      );
      expect(byName).toEqual({ mercury: true, telegram: false });
    });

    it("filters by --category", () => {
      const output = runCli(["--json", "pp", "list", "--category", "payments"], tmpDir, libDir);
      const result = JSON.parse(output);
      expect(result.entries.map((e: { name: string }) => e.name)).toEqual(["mercury"]);
    });

    it("filters by --installed", () => {
      seedLibrary(libDir, ["mercury"]);
      const output = runCli(["--json", "pp", "list", "--installed"], tmpDir, libDir);
      const result = JSON.parse(output);
      expect(result.entries.map((e: { name: string }) => e.name)).toEqual(["mercury"]);
    });

    it("filters by --missing", () => {
      seedLibrary(libDir, ["mercury"]);
      const output = runCli(["--json", "pp", "list", "--missing"], tmpDir, libDir);
      const result = JSON.parse(output);
      expect(result.entries.map((e: { name: string }) => e.name)).toEqual(["telegram"]);
    });

    it("rejects --installed and --missing together with InvalidInput", () => {
      const { stdout, status } = runCliExpectFail(
        ["--json", "pp", "list", "--installed", "--missing"],
        tmpDir,
        libDir
      );
      expect(status).toBe(2); // ExitCode.InvalidInput
      const result = JSON.parse(stdout);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/mutually exclusive/);
    });
  });

  describe("pp gap", () => {
    it("flags pp:<name> entries that aren't installed and ignores other prefixes", () => {
      seedProject(tmpDir, "personal-finances", [
        "pp:plaid",
        "pp:telegram",
        "external:monarch",
        "wishlist:401k",
      ]);
      seedLibrary(libDir, []);
      const output = runCli(["--json", "pp", "gap", "personal-finances"], tmpDir, libDir);
      const result = JSON.parse(output);

      expect(result.success).toBe(true);
      expect(result.project).toBe("personal-finances");
      expect(result.gaps.map((g: { name: string }) => g.name).sort()).toEqual([
        "plaid",
        "telegram",
      ]);
      expect(result.ignored.length).toBe(2);
    });

    it("returns no gaps when the named PP CLIs are installed", () => {
      seedProject(tmpDir, "personal-finances", ["pp:mercury"]);
      seedLibrary(libDir, ["mercury"]);
      const output = runCli(["--json", "pp", "gap", "personal-finances"], tmpDir, libDir);
      const result = JSON.parse(output);
      expect(result.gaps).toEqual([]);
    });

    it("walks every project when no slug is given", () => {
      seedProject(tmpDir, "a", ["pp:mercury"]);
      seedProject(tmpDir, "b", ["pp:stripe"]);
      seedLibrary(libDir, []);
      const output = runCli(["--json", "pp", "gap"], tmpDir, libDir);
      const result = JSON.parse(output);
      expect(result.project).toBeNull();
      expect(result.gaps.length).toBe(2);
    });
  });

  describe("pp where", () => {
    it("returns the install path as JSON", () => {
      seedLibrary(libDir, ["mercury"]);
      const output = runCli(["--json", "pp", "where", "mercury"], tmpDir, libDir);
      const result = JSON.parse(output);
      expect(result.success).toBe(true);
      expect(result.name).toBe("mercury");
      expect(result.path).toBe(path.join(libDir, "mercury"));
    });

    it("fails NotFound when the CLI isn't installed", () => {
      const { stdout, status } = runCliExpectFail(
        ["--json", "pp", "where", "mercury"],
        tmpDir,
        libDir
      );
      expect(status).toBe(3);
      const result = JSON.parse(stdout);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/mercury.*not installed/);
    });

    it("fails InvalidInput on a name that tries to escape the library", () => {
      const { stdout, status } = runCliExpectFail(
        ["--json", "pp", "where", "../escape"],
        tmpDir,
        libDir
      );
      expect(status).toBe(2); // ExitCode.InvalidInput
      const result = JSON.parse(stdout);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/Invalid CLI name/);
    });
  });

  describe("pp update", () => {
    it("fails NotFound outside a workspace", () => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pp-no-ws-"));
      try {
        const { status } = runCliExpectFail(["--json", "pp", "update"], outside, libDir);
        expect(status).toBe(3); // ExitCode.NotFound
      } finally {
        fs.rmSync(outside, { recursive: true, force: true });
      }
    });

    it("appears in `pp --help` so it's discoverable", () => {
      const output = runCli(["pp", "--help"], tmpDir, libDir);
      expect(output).toContain("update");
      expect(output).toContain("Refresh the Printing Press catalog");
    });
  });

  describe("human-readable output", () => {
    it("pp installed prints a table-ish layout without --json", () => {
      seedLibrary(libDir, ["mercury", "stripe"]);
      const output = runCli(["pp", "installed"], tmpDir, libDir);
      expect(output).toContain("mercury");
      expect(output).toContain("stripe");
      expect(output).toContain("mercury-pp-cli");
    });

    it("pp status reports both binary and library states without --json", () => {
      const output = runCli(["pp", "status"], tmpDir, libDir);
      expect(output).toContain("binary:");
      expect(output).toContain("library:");
      expect(output).toContain("catalog:");
    });
  });
});
