import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { parse as yamlParse } from "yaml";

import {
  loadWorkspaceConfig,
  updateWorkspaceIntake,
} from "../lib/workspace.js";

function writeMinimalWorkspace(dir: string, extraFrontmatter: string = ""): void {
  const body = `---
name: test
version: 0.1.0
created: 2024-01-01
backends: []${extraFrontmatter ? `\n${extraFrontmatter}` : ""}
---

# test
`;
  fs.writeFileSync(path.join(dir, "workspace.md"), body, "utf-8");
}

function readIntake(dir: string): Record<string, unknown> | undefined {
  const content = fs.readFileSync(path.join(dir, "workspace.md"), "utf-8");
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  if (!match) throw new Error("no frontmatter");
  const fm = yamlParse(match[1]);
  return fm.intake;
}

describe("updateWorkspaceIntake", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-intake-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("creates the intake block when none exists", () => {
    writeMinimalWorkspace(tmpDir);

    updateWorkspaceIntake(tmpDir, {
      primary_backend: "asana",
      primary_project: "1234567890",
    });

    const after = readIntake(tmpDir);
    expect(after).toEqual({
      primary_backend: "asana",
      primary_project: "1234567890",
    });
  });

  it("merges partial updates without dropping existing fields", () => {
    writeMinimalWorkspace(
      tmpDir,
      `intake:\n  primary_backend: asana\n  primary_project: "1234567890"`,
    );

    updateWorkspaceIntake(tmpDir, {
      mirror_to: "jira",
      mirror_project: "WEB",
    });

    const after = readIntake(tmpDir);
    expect(after).toEqual({
      primary_backend: "asana",
      primary_project: "1234567890",
      mirror_to: "jira",
      mirror_project: "WEB",
    });
  });

  it("removes a field when its value is null", () => {
    writeMinimalWorkspace(
      tmpDir,
      `intake:\n  primary_backend: asana\n  primary_project: "1234567890"\n  mirror_to: jira\n  mirror_project: WEB`,
    );

    updateWorkspaceIntake(tmpDir, {
      mirror_to: null as never,
      mirror_project: null as never,
    });

    const after = readIntake(tmpDir);
    expect(after).toEqual({
      primary_backend: "asana",
      primary_project: "1234567890",
    });
  });

  it("preserves the markdown body verbatim", () => {
    writeMinimalWorkspace(tmpDir);
    const before = fs.readFileSync(path.join(tmpDir, "workspace.md"), "utf-8");
    const bodyBefore = before.split(/^---\n[\s\S]*?\n---/m)[1];

    updateWorkspaceIntake(tmpDir, {
      primary_backend: "asana",
      primary_project: "1234567890",
    });

    const after = fs.readFileSync(path.join(tmpDir, "workspace.md"), "utf-8");
    const bodyAfter = after.split(/^---\n[\s\S]*?\n---/m)[1];
    expect(bodyAfter).toBe(bodyBefore);
  });

  it("makes intake visible to loadWorkspaceConfig", () => {
    writeMinimalWorkspace(tmpDir);
    updateWorkspaceIntake(tmpDir, {
      primary_backend: "asana",
      primary_project: "1234567890",
    });

    const config = loadWorkspaceConfig(tmpDir);
    expect(config.intake).toEqual({
      primary_backend: "asana",
      primary_project: "1234567890",
    });
  });

  it("throws when workspace.md has no frontmatter", () => {
    fs.writeFileSync(path.join(tmpDir, "workspace.md"), "no frontmatter here", "utf-8");
    expect(() =>
      updateWorkspaceIntake(tmpDir, { primary_backend: "asana" }),
    ).toThrow(/no YAML frontmatter/);
  });
});
