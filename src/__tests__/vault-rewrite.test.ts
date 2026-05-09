import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { renameAndRewrite } from "../lib/vault-rewrite.js";

// Check whether a file exists on disk with the exact casing of `filePath`.
// `fs.existsSync` is unreliable on case-insensitive filesystems (macOS APFS,
// Windows NTFS) because lowercase and uppercase paths resolve to the same
// inode — so asserting that a renamed-for-case-only file "no longer exists"
// must compare against the directory listing's actual entry names.
function fileExistsWithCase(filePath: string): boolean {
  const dir = path.dirname(filePath);
  const name = path.basename(filePath);
  if (!fs.existsSync(dir)) return false;
  return fs.readdirSync(dir).includes(name);
}

describe("vault-rewrite", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-rewrite-"));
    // Create wiki/tasks and wiki/daily directories
    fs.mkdirSync(path.join(tmpDir, "wiki", "tasks"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "wiki", "daily"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "wiki", "projects"), { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("renameAndRewrite", () => {
    it("renames a file from oldPath to newPath", () => {
      const oldPath = path.join(tmpDir, "wiki", "tasks", "ringo-123.md");
      const newPath = path.join(tmpDir, "wiki", "tasks", "RINGO-123.md");
      fs.writeFileSync(oldPath, "---\ntitle: Test\n---\n## Description\n");

      renameAndRewrite(oldPath, newPath, tmpDir);

      expect(fileExistsWithCase(newPath)).toBe(true);
      expect(fileExistsWithCase(oldPath)).toBe(false);
    });

    it("rewrites [[wikilinks]] in other vault files to the new filename", () => {
      const oldPath = path.join(tmpDir, "wiki", "tasks", "ringo-123.md");
      const newPath = path.join(tmpDir, "wiki", "tasks", "RINGO-123.md");
      fs.writeFileSync(oldPath, "---\ntitle: Test\n---\n## Description\n");

      // A daily page referencing the old name
      const dailyPath = path.join(tmpDir, "wiki", "daily", "2026-01-01.md");
      fs.writeFileSync(
        dailyPath,
        "---\ntitle: 2026-01-01\n---\n## Work log\n- Worked on [[ringo-123]]\n"
      );

      renameAndRewrite(oldPath, newPath, tmpDir);

      const dailyContent = fs.readFileSync(dailyPath, "utf-8");
      expect(dailyContent).toContain("[[RINGO-123]]");
      expect(dailyContent).not.toContain("[[ringo-123]]");
    });

    it("rewrites wikilinks across multiple files", () => {
      const oldPath = path.join(tmpDir, "wiki", "tasks", "george-45.md");
      const newPath = path.join(tmpDir, "wiki", "tasks", "GEORGE-45.md");
      fs.writeFileSync(oldPath, "---\ntitle: Test\n---\n");

      const daily1 = path.join(tmpDir, "wiki", "daily", "2026-01-01.md");
      const daily2 = path.join(tmpDir, "wiki", "daily", "2026-01-02.md");
      const project = path.join(tmpDir, "wiki", "projects", "my-project.md");

      fs.writeFileSync(daily1, "See [[george-45]] for details\n");
      fs.writeFileSync(daily2, "Also [[george-45]] here\n");
      fs.writeFileSync(project, "Tasks: [[george-45]], [[other-task]]\n");

      renameAndRewrite(oldPath, newPath, tmpDir);

      expect(fs.readFileSync(daily1, "utf-8")).toContain("[[GEORGE-45]]");
      expect(fs.readFileSync(daily2, "utf-8")).toContain("[[GEORGE-45]]");
      expect(fs.readFileSync(project, "utf-8")).toContain("[[GEORGE-45]]");
      // Other links untouched
      expect(fs.readFileSync(project, "utf-8")).toContain("[[other-task]]");
    });

    it("handles wikilinks with display text (piped links)", () => {
      const oldPath = path.join(tmpDir, "wiki", "tasks", "ringo-123.md");
      const newPath = path.join(tmpDir, "wiki", "tasks", "RINGO-123.md");
      fs.writeFileSync(oldPath, "---\ntitle: Test\n---\n");

      const dailyPath = path.join(tmpDir, "wiki", "daily", "2026-01-01.md");
      fs.writeFileSync(
        dailyPath,
        "See [[ringo-123|RINGO ticket]] for details\n"
      );

      renameAndRewrite(oldPath, newPath, tmpDir);

      const content = fs.readFileSync(dailyPath, "utf-8");
      expect(content).toContain("[[RINGO-123|RINGO ticket]]");
    });

    it("handles multiple wikilinks on the same line", () => {
      const oldPath = path.join(tmpDir, "wiki", "tasks", "ringo-123.md");
      const newPath = path.join(tmpDir, "wiki", "tasks", "RINGO-123.md");
      fs.writeFileSync(oldPath, "---\ntitle: Test\n---\n");

      const dailyPath = path.join(tmpDir, "wiki", "daily", "2026-01-01.md");
      fs.writeFileSync(
        dailyPath,
        "Links: [[ringo-123]] and [[ringo-123|alias]] done\n"
      );

      renameAndRewrite(oldPath, newPath, tmpDir);

      const content = fs.readFileSync(dailyPath, "utf-8");
      expect(content).toBe("Links: [[RINGO-123]] and [[RINGO-123|alias]] done\n");
    });

    it("does not rewrite partial matches", () => {
      const oldPath = path.join(tmpDir, "wiki", "tasks", "ringo-12.md");
      const newPath = path.join(tmpDir, "wiki", "tasks", "RINGO-12.md");
      fs.writeFileSync(oldPath, "---\ntitle: Test\n---\n");

      const dailyPath = path.join(tmpDir, "wiki", "daily", "2026-01-01.md");
      fs.writeFileSync(
        dailyPath,
        "See [[ringo-123]] and [[ringo-12]] here\n"
      );

      renameAndRewrite(oldPath, newPath, tmpDir);

      const content = fs.readFileSync(dailyPath, "utf-8");
      expect(content).toContain("[[ringo-123]]"); // not rewritten
      expect(content).toContain("[[RINGO-12]]"); // rewritten
    });

    it("is a no-op when oldPath and newPath are the same", () => {
      const filePath = path.join(tmpDir, "wiki", "tasks", "RINGO-123.md");
      fs.writeFileSync(filePath, "---\ntitle: Test\n---\n");

      const dailyPath = path.join(tmpDir, "wiki", "daily", "2026-01-01.md");
      fs.writeFileSync(dailyPath, "See [[RINGO-123]] here\n");

      renameAndRewrite(filePath, filePath, tmpDir);

      expect(fs.existsSync(filePath)).toBe(true);
      expect(fs.readFileSync(dailyPath, "utf-8")).toBe("See [[RINGO-123]] here\n");
    });

    it("rewrites wikilinks in the renamed file itself", () => {
      const oldPath = path.join(tmpDir, "wiki", "tasks", "ringo-123.md");
      const newPath = path.join(tmpDir, "wiki", "tasks", "RINGO-123.md");

      // Another task also being renamed
      const other = path.join(tmpDir, "wiki", "tasks", "george-45.md");
      fs.writeFileSync(other, "---\ntitle: Other\n---\n");

      fs.writeFileSync(
        oldPath,
        "---\ntitle: Test\n---\n## See also\n- [[george-45]]\n"
      );

      // Only rename ringo-123 for now — george-45 link stays as-is
      renameAndRewrite(oldPath, newPath, tmpDir);

      const content = fs.readFileSync(newPath, "utf-8");
      // george-45 was not renamed, so it stays as-is
      expect(content).toContain("[[george-45]]");
    });

    it("handles case-insensitive wikilink matching", () => {
      const oldPath = path.join(tmpDir, "wiki", "tasks", "ringo-123.md");
      const newPath = path.join(tmpDir, "wiki", "tasks", "RINGO-123.md");
      fs.writeFileSync(oldPath, "---\ntitle: Test\n---\n");

      const dailyPath = path.join(tmpDir, "wiki", "daily", "2026-01-01.md");
      fs.writeFileSync(
        dailyPath,
        "See [[Ringo-123]] and [[RINGO-123]] and [[ringo-123]] here\n"
      );

      renameAndRewrite(oldPath, newPath, tmpDir);

      const content = fs.readFileSync(dailyPath, "utf-8");
      // All case variants should be rewritten to the new name
      expect(content).toBe("See [[RINGO-123]] and [[RINGO-123]] and [[RINGO-123]] here\n");
    });
  });
});
