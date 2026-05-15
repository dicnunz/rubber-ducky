import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { parse as parseYaml } from "yaml";
import { createWorkspace } from "../lib/workspace.js";
import type { BackendConfig } from "../lib/templates.js";

describe("init — silent (default) workspace creation", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-init-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function readFrontmatter(wsDir: string): Record<string, unknown> {
    const content = fs.readFileSync(path.join(wsDir, "workspace.md"), "utf-8");
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    return parseYaml(match![1]);
  }

  it("creates workspace.md with name, version, created — no purpose, no backends", async () => {
    const targetDir = path.join(tmpDir, "minimal");
    await createWorkspace({ name: "minimal-ws", targetDir });

    const fm = readFrontmatter(targetDir);
    expect(fm.name).toBe("minimal-ws");
    expect(fm.version).toBe("0.1.0");
    expect(fm.created).toBeTruthy();
    expect(fm).not.toHaveProperty("purpose");
    expect(fm).not.toHaveProperty("backends");
    expect(fm).not.toHaveProperty("ingest_scope");
  });

  it("does NOT create UBIQUITOUS_LANGUAGE.md, status-mapping.md, .env.example, or voice.md", async () => {
    const targetDir = path.join(tmpDir, "no-extras");
    await createWorkspace({ name: "no-extras", targetDir });

    expect(fs.existsSync(path.join(targetDir, "UBIQUITOUS_LANGUAGE.md"))).toBe(false);
    expect(fs.existsSync(path.join(targetDir, "wiki/status-mapping.md"))).toBe(false);
    expect(fs.existsSync(path.join(targetDir, ".env.example"))).toBe(false);
    expect(fs.existsSync(path.join(targetDir, ".claude/voice.md"))).toBe(false);
  });

  it("does NOT install /get-setup, /configure-status-mapping, or any /ingest-* skills", async () => {
    const targetDir = path.join(tmpDir, "no-backend-skills");
    await createWorkspace({ name: "no-backend-skills", targetDir });

    // Legacy /get-setup is fully retired — neither the old flat path nor the
    // new skill directory should appear.
    expect(fs.existsSync(path.join(targetDir, ".claude/commands/get-setup.md"))).toBe(false);
    expect(fs.existsSync(path.join(targetDir, ".claude/skills/get-setup"))).toBe(false);
    // Backend ingest skills only land when a backend is configured. This
    // workspace was created with none, so they must not be present.
    for (const name of ["ingest-asana", "ingest-jira", "ingest-github"]) {
      expect(fs.existsSync(path.join(targetDir, ".claude/skills", name, "SKILL.md"))).toBe(false);
    }
  });

  it("installs /connect and the daily-workflow skills", async () => {
    const targetDir = path.join(tmpDir, "with-connect");
    await createWorkspace({ name: "with-connect", targetDir });

    for (const name of ["connect", "good-morning", "wrap-up", "grill-me"]) {
      expect(fs.existsSync(path.join(targetDir, ".claude/skills", name, "SKILL.md"))).toBe(true);
    }
  });

  it("CLAUDE.md has a Connected integrations placeholder when no backends", async () => {
    const targetDir = path.join(tmpDir, "claude-md-placeholder");
    await createWorkspace({ name: "claude-md-placeholder", targetDir });

    const claudeMd = fs.readFileSync(path.join(targetDir, "CLAUDE.md"), "utf-8");
    expect(claudeMd).toContain("## Connected integrations");
    expect(claudeMd).toContain("/connect");
    // No vocabulary file reference when none exists
    expect(claudeMd).not.toContain("Import and follow @UBIQUITOUS_LANGUAGE.md");
  });

  it("creates the standard wiki subdirectories and references/", async () => {
    const targetDir = path.join(tmpDir, "dirs");
    await createWorkspace({ name: "dirs", targetDir });

    expect(fs.existsSync(path.join(targetDir, "wiki/daily"))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, "wiki/tasks"))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, "wiki/projects"))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, "wiki/meetings"))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, "wiki/spikes"))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, "wiki/weekly"))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, "wiki/repos"))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, "references"))).toBe(true);
  });

  it("refuses to overwrite a non-empty target directory", async () => {
    const targetDir = path.join(tmpDir, "occupied");
    fs.mkdirSync(targetDir);
    fs.writeFileSync(path.join(targetDir, "existing.md"), "hello", "utf-8");

    await expect(createWorkspace({ name: "x", targetDir })).rejects.toThrow(
      /already exists and is not empty/
    );
  });
});

// Note: the "legacy path with backends" test was removed when createWorkspace's
// signature was tightened to only take `name` and `targetDir`. Backend
// scaffolding (UBIQUITOUS_LANGUAGE.md, status-mapping.md, .env.example, ingest
// skills) is now triggered exclusively by `/connect <integration>` at runtime.
