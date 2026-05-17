import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { parse as parseYaml } from "yaml";
import { setupWorkspaceWithBackends } from "./helpers.js";
import {
  createWorkspace,
  updateWorkspaceBackend,
  loadWorkspaceConfig,
  defaultRefPatternForBackend,
  refPatternForBackend,
  type WorkspaceOptions,
} from "../lib/workspace.js";
import type { BackendConfig } from "../lib/templates.js";

describe("createWorkspace", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const defaultOpts: WorkspaceOptions = {
    name: "My Workspace",
    targetDir: "", // set per test
  };

  function opts(overrides?: Record<string, unknown>): WorkspaceOptions {
    const merged = {
      ...defaultOpts,
      targetDir: path.join(tmpDir, "my-workspace"),
      ...overrides,
    };
    return { name: merged.name as string, targetDir: merged.targetDir as string };
  }

  describe("directory structure", () => {
    it("creates wiki/daily/, wiki/tasks/, wiki/projects/, and raw/ directories", async () => {
      const result = await createWorkspace(opts());

      expect(fs.existsSync(path.join(result.workspacePath, "wiki", "daily"))).toBe(true);
      expect(fs.existsSync(path.join(result.workspacePath, "wiki", "tasks"))).toBe(true);
      expect(fs.existsSync(path.join(result.workspacePath, "wiki", "projects"))).toBe(true);
      expect(fs.existsSync(path.join(result.workspacePath, "raw"))).toBe(true);
    });

    it("drops .gitkeep files in empty content directories so git tracks them", async () => {
      const result = await createWorkspace(opts());

      for (const dir of [
        "wiki/daily",
        "wiki/tasks",
        "wiki/projects",
        "wiki/meetings",
        "wiki/spikes",
        "wiki/weekly",
        "wiki/repos",
        "raw",
      ]) {
        expect(fs.existsSync(path.join(result.workspacePath, dir, ".gitkeep"))).toBe(true);
      }
    });

    it("creates the workspace in the specified target directory", async () => {
      const target = path.join(tmpDir, "custom-target");
      const result = await createWorkspace(opts({ targetDir: target }));

      expect(result.workspacePath).toBe(target);
      expect(fs.existsSync(target)).toBe(true);
    });

    it("throws if the target directory already exists and is non-empty", async () => {
      const target = path.join(tmpDir, "existing");
      fs.mkdirSync(target, { recursive: true });
      fs.writeFileSync(path.join(target, "file.txt"), "content");

      await expect(createWorkspace(opts({ targetDir: target }))).rejects.toThrow(
        /already exists and is not empty/
      );
    });

    it("succeeds on empty existing directory", async () => {
      const target = path.join(tmpDir, "empty-dir");
      fs.mkdirSync(target, { recursive: true });

      const result = await createWorkspace(opts({ targetDir: target }));
      expect(result.workspacePath).toBe(target);
    });
  });

  describe("workspace.md generation", () => {
    it("creates workspace.md with valid YAML frontmatter", async () => {
      const result = await createWorkspace(opts());
      const content = fs.readFileSync(
        path.join(result.workspacePath, "workspace.md"),
        "utf-8"
      );

      // Should start and end with frontmatter delimiters
      expect(content).toMatch(/^---\n/);
      expect(content).toMatch(/\n---\n/);
    });


    it("includes version field in frontmatter", async () => {
      const result = await createWorkspace(opts());
      const content = fs.readFileSync(
        path.join(result.workspacePath, "workspace.md"),
        "utf-8"
      );

      expect(content).toContain("version: 0.1.0");
    });

    it("includes a markdown body after frontmatter", async () => {
      const result = await createWorkspace(opts());
      const content = fs.readFileSync(
        path.join(result.workspacePath, "workspace.md"),
        "utf-8"
      );

      const parts = content.split("---");
      // parts[0] is empty (before first ---), parts[1] is frontmatter, parts[2]+ is body
      const body = parts.slice(2).join("---").trim();
      expect(body.length).toBeGreaterThan(0);
    });
  });

  describe("CLAUDE.md generation", () => {
    it("creates CLAUDE.md", async () => {
      const result = await createWorkspace(opts());
      expect(
        fs.existsSync(path.join(result.workspacePath, "CLAUDE.md"))
      ).toBe(true);
    });



    it("does NOT reference UBIQUITOUS_LANGUAGE.md in silent init (no backends)", async () => {
      const result = await createWorkspace(opts());
      const content = fs.readFileSync(
        path.join(result.workspacePath, "CLAUDE.md"),
        "utf-8"
      );

      expect(content).not.toContain("Import and follow @UBIQUITOUS_LANGUAGE.md");
    });

    it("includes a Connected integrations placeholder when no backends", async () => {
      const result = await createWorkspace(opts());
      const content = fs.readFileSync(
        path.join(result.workspacePath, "CLAUDE.md"),
        "utf-8"
      );

      expect(content).toContain("## Connected integrations");
      expect(content).toContain("/connect");
    });

    it("includes CLI command reference and request mapping", async () => {
      const result = await createWorkspace(opts());
      const content = fs.readFileSync(
        path.join(result.workspacePath, "CLAUDE.md"),
        "utf-8"
      );

      expect(content).toContain("rubber-ducky page create");
      expect(content).toContain("User says");
    });
  });


  describe("Obsidian vault compatibility", () => {
    it("creates .obsidian directory for vault recognition", async () => {
      const result = await createWorkspace(opts());
      expect(
        fs.existsSync(path.join(result.workspacePath, ".obsidian"))
      ).toBe(true);
    });

    it("pre-enables Dataview in community-plugins.json", async () => {
      const result = await createWorkspace(opts());
      const cpPath = path.join(result.workspacePath, ".obsidian", "community-plugins.json");
      expect(fs.existsSync(cpPath)).toBe(true);
      const enabled = JSON.parse(fs.readFileSync(cpPath, "utf-8"));
      expect(enabled).toContain("dataview");
    });

    it("seeds conservative Dataview settings (inline on, JS off)", async () => {
      const result = await createWorkspace(opts());
      const settingsPath = path.join(
        result.workspacePath, ".obsidian", "plugins", "dataview", "data.json",
      );
      expect(fs.existsSync(settingsPath)).toBe(true);
      const settings = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
      expect(settings.enableInlineDataview).toBe(true);
      // JS execution stays opt-in for security.
      expect(settings.enableInlineDataviewJs).toBe(false);
      expect(settings.enableDataviewJs).toBe(false);
    });

    it("includes Obsidian config files in filesCreated", async () => {
      const result = await createWorkspace(opts());
      expect(result.filesCreated).toContain(".obsidian/community-plugins.json");
      expect(result.filesCreated).toContain(".obsidian/plugins/dataview/data.json");
    });
  });

  describe("examples", () => {
    it("ships the example walkthroughs into examples/ at init time", async () => {
      const result = await createWorkspace(opts());

      const personalFinances = path.join(result.workspacePath, "examples", "personal-finances.md");
      const telegram = path.join(result.workspacePath, "examples", "telegram-ingest.md");

      expect(fs.existsSync(personalFinances)).toBe(true);
      expect(fs.existsSync(telegram)).toBe(true);
      expect(result.filesCreated).toContain("examples/personal-finances.md");
      expect(result.filesCreated).toContain("examples/telegram-ingest.md");
    });
  });

  describe("backend configuration", () => {

    it("omits the backends key entirely when none provided (silent init)", async () => {
      const result = await createWorkspace(opts());
      const content = fs.readFileSync(path.join(result.workspacePath, "workspace.md"), "utf-8");
      const match = content.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = parseYaml(match![1]);

      expect(frontmatter).not.toHaveProperty("backends");
    });

  });



  describe("reference file generation", () => {
    it("creates references directory", async () => {
      const result = await createWorkspace(opts());
      const refsDir = path.join(result.workspacePath, "references");

      expect(fs.existsSync(refsDir)).toBe(true);
    });

    it("creates universal reference files", async () => {
      const result = await createWorkspace(opts());

      const fmPath = path.join(result.workspacePath, "references", "frontmatter-templates.md");
      const cliPath = path.join(result.workspacePath, "references", "when-to-use-cli.md");

      expect(fs.existsSync(fmPath)).toBe(true);
      expect(fs.existsSync(cliPath)).toBe(true);
    });

    it("includes reference files in filesCreated", async () => {
      const result = await createWorkspace(opts());

      expect(result.filesCreated).toContain("references/frontmatter-templates.md");
      expect(result.filesCreated).toContain("references/when-to-use-cli.md");
    });

    it("backend-specific reference files surface via getBundledReferenceFiles when backends are in workspace.md", async () => {
      // createWorkspace itself no longer scaffolds per-backend reference files
      // (no caller passes backends). The flow now is: user runs /connect, the
      // workspace.md gets a backend entry, then `rubber-ducky update` (which
      // calls getBundledReferenceFiles) installs the backend-specific refs.
      const { getBundledReferenceFiles } = await import("../lib/bundled-assets.js");
      const target = path.join(tmpDir, "ws-refs");
      await setupWorkspaceWithBackends(target, [{ type: "github" }]);

      const refs = getBundledReferenceFiles(target);
      const gh = refs.find(
        (r) => r.relativePath === "references/github-ticket-template.md",
      );
      expect(gh).toBeDefined();
      expect(gh!.content).toContain("GitHub Ticket Template");
    });

    it("does not create backend-specific files for unconfigured backends", async () => {
      const result = await createWorkspace(opts());

      const ghPath = path.join(result.workspacePath, "references", "github-ticket-template.md");
      const jiraPath = path.join(result.workspacePath, "references", "jira-ticket-template.md");
      const asanaPath = path.join(result.workspacePath, "references", "asana-ticket-template.md");

      expect(fs.existsSync(ghPath)).toBe(false);
      expect(fs.existsSync(jiraPath)).toBe(false);
      expect(fs.existsSync(asanaPath)).toBe(false);
    });

    it("includes references in dirsCreated", async () => {
      const result = await createWorkspace(opts());

      expect(result.dirsCreated).toContain("references");
    });
  });

  describe("result object", () => {
    it("returns workspace path and list of created files", async () => {
      const result = await createWorkspace(opts());

      expect(result.workspacePath).toBeDefined();
      expect(result.filesCreated).toBeInstanceOf(Array);
      expect(result.filesCreated.length).toBeGreaterThan(0);
      expect(result.filesCreated).toContain("workspace.md");
      expect(result.filesCreated).toContain("CLAUDE.md");
      // UBIQUITOUS_LANGUAGE.md no longer ships with silent init
      expect(result.filesCreated).not.toContain("UBIQUITOUS_LANGUAGE.md");
    });

    it("returns list of created directories", async () => {
      const result = await createWorkspace(opts());

      expect(result.dirsCreated).toBeInstanceOf(Array);
      expect(result.dirsCreated).toContain("wiki/daily");
      expect(result.dirsCreated).toContain("wiki/tasks");
      expect(result.dirsCreated).toContain("wiki/projects");
      expect(result.dirsCreated).toContain("raw");
    });

    it("creates .rubber-ducky/transactions directory", async () => {
      const result = await createWorkspace(opts());

      expect(result.dirsCreated).toContain(".rubber-ducky/transactions");
      expect(
        fs.existsSync(path.join(result.workspacePath, ".rubber-ducky", "transactions")),
      ).toBe(true);
    });

    it("includes .rubber-ducky/ in generated .gitignore", async () => {
      const result = await createWorkspace(opts());

      const gitignore = fs.readFileSync(
        path.join(result.workspacePath, ".gitignore"),
        "utf-8",
      );
      expect(gitignore).toContain(".rubber-ducky/");
    });
  });

});

describe("updateWorkspaceBackend", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function readFrontmatter(wsDir: string): Record<string, unknown> {
    const content = fs.readFileSync(path.join(wsDir, "workspace.md"), "utf-8");
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    return parseYaml(match![1]);
  }

  it("writes naming_source and naming_case to an existing Asana backend", async () => {
    const targetDir = path.join(tmpDir, "ws-update");
    await setupWorkspaceWithBackends(targetDir, [
        { type: "asana", workspace_id: "ws-123", project_gid: "proj-456" },
      ]);

    updateWorkspaceBackend(targetDir, "asana", {
      naming_source: "identifier",
      naming_case: "preserve",
      identifier_field: "TIK",
    });

    const fm = readFrontmatter(targetDir);
    const asana = (fm.backends as BackendConfig[])[0];
    expect(asana.naming_source).toBe("identifier");
    expect(asana.naming_case).toBe("preserve");
    expect(asana.identifier_field).toBe("TIK");
    // Existing fields preserved
    expect(asana.workspace_id).toBe("ws-123");
    expect(asana.project_gid).toBe("proj-456");
  });

  it("preserves markdown body after frontmatter update", async () => {
    const targetDir = path.join(tmpDir, "ws-body");
    await setupWorkspaceWithBackends(targetDir, [{ type: "asana", workspace_id: "ws-123" }]);

    updateWorkspaceBackend(targetDir, "asana", {
      naming_source: "title",
    });

    const content = fs.readFileSync(path.join(targetDir, "workspace.md"), "utf-8");
    // Helper derives the workspace name from the basename of `targetDir`
    expect(content).toContain("# ws-body");
    expect(content).toContain("wiki/daily/");
  });

  it("writes naming_source gid without naming_case", async () => {
    const targetDir = path.join(tmpDir, "ws-gid");
    await setupWorkspaceWithBackends(targetDir, [{ type: "asana", workspace_id: "ws-123" }]);

    updateWorkspaceBackend(targetDir, "asana", {
      naming_source: "gid",
    });

    const fm = readFrontmatter(targetDir);
    const asana = (fm.backends as BackendConfig[])[0];
    expect(asana.naming_source).toBe("gid");
    expect(asana).not.toHaveProperty("naming_case");
  });
});

describe("createWorkspace + new config abstractions", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-config-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("scaffolds wiki/meetings and wiki/spikes directories", async () => {
    const target = path.join(tmpDir, "ws");
    const result = await createWorkspace({
      name: "Test",
      targetDir: target,
    });

    expect(fs.existsSync(path.join(result.workspacePath, "wiki", "meetings"))).toBe(true);
    expect(fs.existsSync(path.join(result.workspacePath, "wiki", "spikes"))).toBe(true);
    expect(fs.existsSync(path.join(result.workspacePath, "wiki", "meetings", ".gitkeep"))).toBe(true);
    expect(fs.existsSync(path.join(result.workspacePath, "wiki", "spikes", ".gitkeep"))).toBe(true);
  });

  it("does NOT scaffold .claude/voice.md (no longer generated at init)", async () => {
    const target = path.join(tmpDir, "ws");
    const result = await createWorkspace({
      name: "Test",
      targetDir: target,
    });

    const voicePath = path.join(result.workspacePath, ".claude", "voice.md");
    expect(fs.existsSync(voicePath)).toBe(false);
  });

  it("persists intake and repo_labels via loadWorkspaceConfig", async () => {
    // createWorkspace no longer takes intake/repo_labels — they're set by
    // /connect or by the user editing workspace.md directly. Test the read
    // path by writing workspace.md frontmatter manually.
    const target = path.join(tmpDir, "ws");
    await createWorkspace({ name: "Test", targetDir: target });

    const wsPath = path.join(target, "workspace.md");
    const original = fs.readFileSync(wsPath, "utf-8");
    const fm = original.match(/^---\n([\s\S]*?)\n---/)![1];
    const augmented =
      `${fm}\n` +
      `intake:\n` +
      `  primary_backend: asana\n` +
      `  primary_project: RINGO\n` +
      `  mirror_to: jira\n` +
      `  mirror_project: GEORGE\n` +
      `repo_labels:\n` +
      `  - repo: myorg/storefront\n` +
      `    label: repo:storefront\n`;
    fs.writeFileSync(
      wsPath,
      original.replace(/^---\n[\s\S]*?\n---/, `---\n${augmented}\n---`),
      "utf-8",
    );

    const cfg = loadWorkspaceConfig(target);
    expect(cfg.intake?.primary_backend).toBe("asana");
    expect(cfg.intake?.primary_project).toBe("RINGO");
    expect(cfg.intake?.mirror_to).toBe("jira");
    expect(cfg.intake?.mirror_project).toBe("GEORGE");
    expect(cfg.repo_labels).toEqual([
      { repo: "myorg/storefront", label: "repo:storefront" },
    ]);
  });

  it("loadWorkspaceConfig returns undefined intake/repo_labels when absent", async () => {
    const target = path.join(tmpDir, "ws");
    await createWorkspace({ name: "Test", targetDir: target });

    const cfg = loadWorkspaceConfig(target);
    expect(cfg.intake).toBeUndefined();
    expect(cfg.repo_labels).toBeUndefined();
  });

  it("loadWorkspaceConfig surfaces backend ref_pattern", async () => {
    const target = path.join(tmpDir, "ws");
    await setupWorkspaceWithBackends(target, [
        { type: "jira", project_key: "GEORGE", ref_pattern: "GEORGE-\\d+" },
      ]);

    const cfg = loadWorkspaceConfig(target);
    expect(cfg.backends[0].ref_pattern).toBe("GEORGE-\\d+");
  });
});

describe("ref pattern resolution", () => {
  it("returns sensible defaults per backend type", () => {
    expect(defaultRefPatternForBackend("jira")).toBe("[A-Z][A-Z0-9_]+-\\d+");
    expect(defaultRefPatternForBackend("github")).toBe(
      "[a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+#\\d+"
    );
    expect(defaultRefPatternForBackend("asana")).toBeNull();
  });

  it("explicit ref_pattern on a backend wins over default", () => {
    const backend: BackendConfig = {
      type: "jira",
      ref_pattern: "CUSTOM-\\d+",
    };
    expect(refPatternForBackend(backend)).toBe("CUSTOM-\\d+");
  });

  it("falls back to default when ref_pattern is absent", () => {
    const backend: BackendConfig = { type: "jira" };
    expect(refPatternForBackend(backend)).toBe("[A-Z][A-Z0-9_]+-\\d+");
  });

  it("returns null for asana when no explicit pattern is set", () => {
    const backend: BackendConfig = { type: "asana" };
    expect(refPatternForBackend(backend)).toBeNull();
  });
});
