import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { runDoctor, type DoctorCheck, type DoctorResult } from "../lib/doctor.js";

function createWorkspace(tmpDir: string, opts?: {
  backends?: Array<{ type: string }>;
  skipDirs?: string[];
  skipFiles?: string[];
}): string {
  const backends = opts?.backends ?? [];
  const skipDirs = opts?.skipDirs ?? [];
  const skipFiles = opts?.skipFiles ?? [];

  // Create directory structure
  const dirs = ["wiki/daily", "wiki/tasks", "wiki/projects", "raw"];
  for (const dir of dirs) {
    if (!skipDirs.includes(dir)) {
      fs.mkdirSync(path.join(tmpDir, dir), { recursive: true });
    }
  }

  // Create workspace.md
  if (!skipFiles.includes("workspace.md")) {
    const backendsYaml = backends.length > 0
      ? `backends:\n${backends.map(b => `  - type: ${b.type}`).join("\n")}`
      : "backends: []";

    fs.writeFileSync(
      path.join(tmpDir, "workspace.md"),
      `---\nname: test-workspace\npurpose: testing\nversion: "0.1.0"\ncreated: "2024-01-01"\n${backendsYaml}\n---\n\n# Test\n`,
      "utf-8"
    );
  }

  // Create CLAUDE.md
  if (!skipFiles.includes("CLAUDE.md")) {
    fs.writeFileSync(
      path.join(tmpDir, "CLAUDE.md"),
      "# Test\n",
      "utf-8"
    );
  }

  // Create UBIQUITOUS_LANGUAGE.md
  if (!skipFiles.includes("UBIQUITOUS_LANGUAGE.md")) {
    fs.writeFileSync(
      path.join(tmpDir, "UBIQUITOUS_LANGUAGE.md"),
      "# Ubiquitous Language\n",
      "utf-8"
    );
  }

  // Create skill/agent files (one stub per bundled template)
  if (!skipFiles.includes("skills")) {
    fs.mkdirSync(path.join(tmpDir, ".claude", "commands"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/good-morning.md"), "# Good Morning\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/wrap-up.md"), "# Wrap Up\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/lint.md"), "# Lint\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/query.md"), "# Query\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/push.md"), "# Push\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/comment.md"), "# Comment\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/transition.md"), "# Transition\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/pull-active.md"), "# Pull Active\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/reconcile.md"), "# Reconcile\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/start.md"), "# Start\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/close.md"), "# Close\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/asap-process.md"), "# ASAP Process\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/ubiquitous-language.md"), "# Ubiquitous Language\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/grill-me.md"), "# Grill Me\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/link.md"), "# Link\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/configure-status-mapping.md"), "# Configure Status Mapping\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/triage.md"), "# Triage\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/meeting-note.md"), "# Meeting Note\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/connect.md"), "# Connect\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/start-project.md"), "# Start Project\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/commands/add-data-source.md"), "# Add Data Source\n", "utf-8");
  }

  if (!skipFiles.includes("agents")) {
    fs.mkdirSync(path.join(tmpDir, ".claude", "agents"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, ".claude/agents/work-historian.md"), "# Work Historian\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/agents/linter.md"), "# Linter\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/agents/ticket-writer.md"), "# Ticket Writer\n", "utf-8");
    fs.writeFileSync(path.join(tmpDir, ".claude/agents/research-partner.md"), "# Research Partner\n", "utf-8");
  }

  return tmpDir;
}

describe("Doctor module", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-doctor-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("runDoctor", () => {
    it("returns all-pass for a healthy workspace", async () => {
      createWorkspace(tmpDir);
      const result = await runDoctor(tmpDir);

      expect(result.healthy).toBe(true);
      expect(result.checks.length).toBeGreaterThan(0);
      expect(result.checks.every((c: DoctorCheck) => c.pass)).toBe(true);
    });

    it("checks workspace.md exists and is valid", async () => {
      createWorkspace(tmpDir);
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "workspace-config");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(true);
    });

    it("fails workspace-config check when workspace.md is missing", async () => {
      createWorkspace(tmpDir, { skipFiles: ["workspace.md"] });
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "workspace-config");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(false);
      expect(check!.message).toMatch(/workspace\.md/i);
    });

    it("fails workspace-config check when workspace.md has invalid frontmatter", async () => {
      createWorkspace(tmpDir);
      // Overwrite with invalid content
      fs.writeFileSync(path.join(tmpDir, "workspace.md"), "no frontmatter here\n", "utf-8");
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "workspace-config");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(false);
    });

    it("checks directory structure", async () => {
      createWorkspace(tmpDir);
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "directory-structure");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(true);
    });

    it("fails directory-structure check when wiki dirs are missing", async () => {
      createWorkspace(tmpDir, { skipDirs: ["wiki/tasks"] });
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "directory-structure");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(false);
      expect(check!.message).toMatch(/wiki\/tasks/);
    });

    it("checks skill files are present", async () => {
      createWorkspace(tmpDir);
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "skill-files");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(true);
    });

    it("fails skill-files check when skills are missing", async () => {
      createWorkspace(tmpDir, { skipFiles: ["skills"] });
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "skill-files");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(false);
    });

    it("checks agent files are present", async () => {
      createWorkspace(tmpDir);
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "agent-files");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(true);
    });

    it("fails agent-files check when agents are missing", async () => {
      createWorkspace(tmpDir, { skipFiles: ["agents"] });
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "agent-files");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(false);
    });

    it("checks backend connectivity with mock exec", async () => {
      createWorkspace(tmpDir, {
        backends: [{ type: "github" }],
      });
      const result = await runDoctor(tmpDir, {
        backendExec: () => "Logged in to github.com account testuser",
      });

      const check = result.checks.find((c: DoctorCheck) => c.name === "backend-connectivity");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(true);
    });

    it("fails backend-connectivity check when backend auth fails", async () => {
      createWorkspace(tmpDir, {
        backends: [{ type: "github" }],
      });
      const result = await runDoctor(tmpDir, {
        backendExec: () => { throw new Error("not authenticated"); },
      });

      const check = result.checks.find((c: DoctorCheck) => c.name === "backend-connectivity");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(false);
    });

    it("skips backend-connectivity check when no backends configured", async () => {
      createWorkspace(tmpDir);
      const result = await runDoctor(tmpDir);

      const check = result.checks.find((c: DoctorCheck) => c.name === "backend-connectivity");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(true);
      expect(check!.message).toMatch(/no backends/i);
    });

    it("reports overall healthy=false when any check fails", async () => {
      createWorkspace(tmpDir, { skipDirs: ["wiki/tasks"] });
      const result = await runDoctor(tmpDir);

      expect(result.healthy).toBe(false);
      expect(result.passed).toBeLessThan(result.total);
    });

    it("includes passed/total counts", async () => {
      createWorkspace(tmpDir);
      const result = await runDoctor(tmpDir);

      expect(result.passed).toBe(result.total);
      expect(result.total).toBeGreaterThan(0);
    });

    it("passes stale-sentinels check when no sentinels exist", async () => {
      createWorkspace(tmpDir);
      const result = await runDoctor(tmpDir);
      const check = result.checks.find((c) => c.name === "stale-sentinels");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(true);
    });

    it("passes stale-sentinels check when sentinel is fresh (< 24h)", async () => {
      createWorkspace(tmpDir);
      // Write a fresh sentinel
      const txDir = path.join(tmpDir, ".rubber-ducky", "transactions");
      fs.mkdirSync(txDir, { recursive: true });
      const sentinel = {
        schemaVersion: 1,
        operation: "merge",
        timestamp: new Date().toISOString(),
        lastUpdated: new Date().toISOString(),
        args: { asanaRef: "RINGO-100", jiraRef: "GEORGE-50" },
        step: "started",
        merged: { filename: "", path: "", stem: "", oldAsanaStem: "", oldJiraStem: "" },
      };
      fs.writeFileSync(
        path.join(txDir, "merge-RINGO-100-GEORGE-50.json"),
        JSON.stringify(sentinel),
        "utf-8",
      );

      const result = await runDoctor(tmpDir);
      const check = result.checks.find((c) => c.name === "stale-sentinels");
      expect(check!.pass).toBe(true);
      expect(check!.message).toContain("active");
    });

    it("fails stale-sentinels check when sentinel is older than 24 hours", async () => {
      createWorkspace(tmpDir);
      const txDir = path.join(tmpDir, ".rubber-ducky", "transactions");
      fs.mkdirSync(txDir, { recursive: true });
      const staleTime = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
      const sentinel = {
        schemaVersion: 1,
        operation: "merge",
        timestamp: staleTime,
        lastUpdated: staleTime,
        args: { asanaRef: "RINGO-100", jiraRef: "GEORGE-50" },
        step: "orphans-deleted",
        merged: { filename: "", path: "", stem: "", oldAsanaStem: "", oldJiraStem: "" },
      };
      fs.writeFileSync(
        path.join(txDir, "merge-RINGO-100-GEORGE-50.json"),
        JSON.stringify(sentinel),
        "utf-8",
      );

      const result = await runDoctor(tmpDir);
      const check = result.checks.find((c) => c.name === "stale-sentinels");
      expect(check!.pass).toBe(false);
      expect(check!.message).toContain("stale");
      expect(check!.message).toContain("--resume");
      expect(check!.message).toContain("--abort");
      expect(check!.message).toContain("RINGO-100");
      expect(result.healthy).toBe(false);
    });
  });

  describe("wishlist check", () => {
    it("passes with a 'no projects' message when projects directory is missing", async () => {
      createWorkspace(tmpDir, { skipDirs: ["wiki/projects"] });
      const result = await runDoctor(tmpDir);
      const check = result.checks.find((c) => c.name === "wishlist");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(true);
      expect(check!.message).toMatch(/no projects directory/i);
    });

    it("passes when no projects have data_sources", async () => {
      createWorkspace(tmpDir);
      const result = await runDoctor(tmpDir);
      const check = result.checks.find((c) => c.name === "wishlist");
      expect(check!.pass).toBe(true);
      expect(check!.message).toMatch(/no open data-source wishlists/i);
    });

    it("reports wishlist entries from project pages", async () => {
      createWorkspace(tmpDir);
      const projectsDir = path.join(tmpDir, "wiki/projects");
      fs.writeFileSync(
        path.join(projectsDir, "housing-search.md"),
        `---
title: Housing Search
type: project
created: "2026-05-09"
data_sources:
  - sniff:https://www.redfin.com
  - wishlist:mls
---

## Description
`,
        "utf-8",
      );
      fs.writeFileSync(
        path.join(projectsDir, "personal-finances.md"),
        `---
title: Personal Finances
type: project
created: "2026-05-09"
data_sources:
  - mercury
---
`,
        "utf-8",
      );

      const result = await runDoctor(tmpDir);
      const check = result.checks.find((c) => c.name === "wishlist");
      expect(check!.pass).toBe(true);
      expect(check!.message).toContain("housing-search");
      expect(check!.message).toContain("mls");
      expect(check!.message).not.toContain("personal-finances →");
    });

    it("treats bare 'wishlist:' (no suffix) as unspecified", async () => {
      createWorkspace(tmpDir);
      fs.writeFileSync(
        path.join(tmpDir, "wiki/projects/x.md"),
        `---
title: X
type: project
created: "2026-05-09"
data_sources:
  - "wishlist:"
---
`,
        "utf-8",
      );

      const result = await runDoctor(tmpDir);
      const check = result.checks.find((c) => c.name === "wishlist");
      expect(check!.message).toContain("unspecified");
    });

    it("ignores malformed data_sources (scalar instead of array)", async () => {
      createWorkspace(tmpDir);
      fs.writeFileSync(
        path.join(tmpDir, "wiki/projects/x.md"),
        `---
title: X
type: project
created: "2026-05-09"
data_sources: not-an-array
---
`,
        "utf-8",
      );

      const result = await runDoctor(tmpDir);
      const check = result.checks.find((c) => c.name === "wishlist");
      expect(check!.pass).toBe(true);
      expect(check!.message).toMatch(/no open data-source wishlists/i);
    });

    it("lists multiple wishlists across multiple projects", async () => {
      createWorkspace(tmpDir);
      fs.writeFileSync(
        path.join(tmpDir, "wiki/projects/a.md"),
        `---
title: A
type: project
created: "2026-05-09"
data_sources:
  - wishlist:mls
  - wishlist:vanguard-api
---
`,
        "utf-8",
      );
      fs.writeFileSync(
        path.join(tmpDir, "wiki/projects/b.md"),
        `---
title: B
type: project
created: "2026-05-09"
data_sources:
  - wishlist:patreon
---
`,
        "utf-8",
      );

      const result = await runDoctor(tmpDir);
      const check = result.checks.find((c) => c.name === "wishlist");
      expect(check!.message).toContain("3 open");
      expect(check!.message).toContain("mls");
      expect(check!.message).toContain("vanguard-api");
      expect(check!.message).toContain("patreon");
    });
  });

  describe("install-gaps check", () => {
    function seedPpLibrary(libDir: string, names: string[]): void {
      fs.mkdirSync(libDir, { recursive: true });
      for (const name of names) fs.mkdirSync(path.join(libDir, name), { recursive: true });
    }

    function seedProject(slug: string, dataSources: string[]): void {
      const ds = dataSources.map((s) => `  - "${s}"`).join("\n");
      fs.writeFileSync(
        path.join(tmpDir, "wiki/projects", `${slug}.md`),
        `---\ntitle: ${slug}\ntype: project\ncreated: "2026-05-09"\ndata_sources:\n${ds}\n---\n`,
        "utf-8"
      );
    }

    it("passes informationally when no projects directory exists", async () => {
      createWorkspace(tmpDir, { skipDirs: ["wiki/projects"] });
      const libDir = path.join(tmpDir, "no-pp-lib");
      const result = await runDoctor(tmpDir, { pp: { libraryRoot: libDir } });
      const check = result.checks.find((c) => c.name === "install-gaps");
      expect(check).toBeDefined();
      expect(check!.pass).toBe(true);
      expect(check!.message).toMatch(/no projects directory/i);
    });

    it("passes when no pp:* entries are referenced", async () => {
      createWorkspace(tmpDir);
      seedProject("housing-search", [
        "sniff:https://www.redfin.com",
        "wishlist:mls",
        "external:monarch",
      ]);
      const libDir = path.join(tmpDir, "pp-library");
      const result = await runDoctor(tmpDir, { pp: { libraryRoot: libDir } });
      const check = result.checks.find((c) => c.name === "install-gaps");
      expect(check!.pass).toBe(true);
      expect(check!.message).toMatch(/all referenced PP CLIs are installed/i);
    });

    it("reports pp:<name> entries that aren't in the library", async () => {
      createWorkspace(tmpDir);
      seedProject("personal-finances", ["pp:plaid", "pp:telegram", "external:monarch"]);
      const libDir = path.join(tmpDir, "pp-library");
      seedPpLibrary(libDir, []); // empty library

      const result = await runDoctor(tmpDir, { pp: { libraryRoot: libDir } });
      const check = result.checks.find((c) => c.name === "install-gaps");
      expect(check!.pass).toBe(true);
      expect(check!.message).toContain("personal-finances");
      expect(check!.message).toContain("pp:plaid");
      expect(check!.message).toContain("pp:telegram");
      expect(check!.message).not.toContain("monarch");
    });

    it("treats legacy bare names as implicit pp: entries", async () => {
      createWorkspace(tmpDir);
      seedProject("legacy", ["mercury"]);
      const libDir = path.join(tmpDir, "pp-library");
      seedPpLibrary(libDir, []);

      const result = await runDoctor(tmpDir, { pp: { libraryRoot: libDir } });
      const check = result.checks.find((c) => c.name === "install-gaps");
      expect(check!.message).toContain("pp:mercury");
    });

    it("doesn't flag pp:<name> entries that are installed", async () => {
      createWorkspace(tmpDir);
      seedProject("personal-finances", ["pp:mercury", "pp:plaid"]);
      const libDir = path.join(tmpDir, "pp-library");
      seedPpLibrary(libDir, ["mercury"]);

      const result = await runDoctor(tmpDir, { pp: { libraryRoot: libDir } });
      const check = result.checks.find((c) => c.name === "install-gaps");
      expect(check!.message).toContain("pp:plaid");
      expect(check!.message).not.toContain("pp:mercury");
    });

    it("install-gaps failures don't drop overall health (informational only)", async () => {
      createWorkspace(tmpDir);
      seedProject("personal-finances", ["pp:plaid"]);
      const libDir = path.join(tmpDir, "pp-library");
      seedPpLibrary(libDir, []);

      const result = await runDoctor(tmpDir, { pp: { libraryRoot: libDir } });
      expect(result.healthy).toBe(true);
      const check = result.checks.find((c) => c.name === "install-gaps");
      expect(check!.pass).toBe(true);
    });
  });
});
