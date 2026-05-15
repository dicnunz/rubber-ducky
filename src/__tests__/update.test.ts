import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import {
  getBundledTemplates,
  getBundledSkills,
  getBundledRepoSkills,
  getBundledReferenceFiles,
  getBundledObsidianConfig,
  getBundledExamples,
  scanWorkspace,
  generateDiff,
  applyFileUpdate,
  type FileComparison,
} from "../lib/update.js";

describe("getBundledTemplates", () => {
  it("returns an array of bundled templates", () => {
    const templates = getBundledTemplates();

    expect(templates).toBeInstanceOf(Array);
    expect(templates.length).toBeGreaterThan(0);
  });

  it("each template has relativePath, content, and description", () => {
    const templates = getBundledTemplates();

    for (const t of templates) {
      expect(t.relativePath).toBeDefined();
      expect(typeof t.relativePath).toBe("string");
      expect(t.content).toBeDefined();
      expect(typeof t.content).toBe("string");
      expect(t.content.length).toBeGreaterThan(0);
      expect(t.description).toBeDefined();
      expect(typeof t.description).toBe("string");
    }
  });

  it("all template paths are under .claude/skills/ or .claude/agents/", () => {
    const templates = getBundledTemplates();

    for (const t of templates) {
      const valid =
        t.relativePath.startsWith(".claude/skills/") ||
        t.relativePath.startsWith(".claude/agents/");
      expect(valid, `unexpected path: ${t.relativePath}`).toBe(true);
    }
  });

  it("includes good-morning skill template", () => {
    const templates = getBundledTemplates();
    const gm = templates.find(
      (t) => t.relativePath === ".claude/skills/good-morning/SKILL.md"
    );

    expect(gm).toBeDefined();
    expect(gm!.content).toContain("Good Morning");
  });

  it("includes wrap-up skill template", () => {
    const templates = getBundledTemplates();
    const wu = templates.find(
      (t) => t.relativePath === ".claude/skills/wrap-up/SKILL.md"
    );

    expect(wu).toBeDefined();
    expect(wu!.content).toContain("Wrap Up");
  });

  it("includes work-historian agent template", () => {
    const templates = getBundledTemplates();
    const agent = templates.find(
      (t) => t.relativePath === ".claude/agents/work-historian.md"
    );

    expect(agent).toBeDefined();
    expect(agent!.content).toContain("Work Historian");
    expect(agent!.content).toContain("read-only");
    expect(agent!.content).toContain("wiki/daily/");
    expect(agent!.content).toContain("wiki/tasks/");
    expect(agent!.content).toContain("frontmatter");
    expect(agent!.content).toContain("Citation");
  });

  it("work-historian agent enforces read-only access", () => {
    const templates = getBundledTemplates();
    const agent = templates.find(
      (t) => t.relativePath === ".claude/agents/work-historian.md"
    );

    expect(agent).toBeDefined();
    // Agent must explicitly prohibit file modifications
    expect(agent!.content).toMatch(/never modify|read.only|no file modification|do not (write|edit|create|delete)/i);
  });

  it("work-historian agent references rubber-ducky wiki search", () => {
    const templates = getBundledTemplates();
    const agent = templates.find(
      (t) => t.relativePath === ".claude/agents/work-historian.md"
    );

    expect(agent).toBeDefined();
    expect(agent!.content).toContain("rubber-ducky wiki search");
  });

  it("includes query skill template", () => {
    const templates = getBundledTemplates();
    const skill = templates.find(
      (t) => t.relativePath === ".claude/skills/query/SKILL.md"
    );

    expect(skill).toBeDefined();
    expect(skill!.content).toContain("work-historian");
    expect(skill!.content).toContain("query");
  });

  it("query skill routes to work-historian agent", () => {
    const templates = getBundledTemplates();
    const skill = templates.find(
      (t) => t.relativePath === ".claude/skills/query/SKILL.md"
    );

    expect(skill).toBeDefined();
    expect(skill!.content).toContain("work-historian");
  });
});

describe("getBundledObsidianConfig", () => {
  it("ships community-plugins.json listing dataview", () => {
    const cfg = getBundledObsidianConfig();
    const cp = cfg.find((c) => c.relativePath === ".obsidian/community-plugins.json");

    expect(cp).toBeDefined();
    const enabled = JSON.parse(cp!.content);
    expect(enabled).toContain("dataview");
  });

  it("ships dataview settings with conservative defaults", () => {
    const cfg = getBundledObsidianConfig();
    const dv = cfg.find((c) => c.relativePath === ".obsidian/plugins/dataview/data.json");

    expect(dv).toBeDefined();
    const settings = JSON.parse(dv!.content);
    expect(settings.enableInlineDataview).toBe(true);
    // JS execution must default off — security boundary.
    expect(settings.enableInlineDataviewJs).toBe(false);
    expect(settings.enableDataviewJs).toBe(false);
  });

  it("only emits files under .obsidian/", () => {
    // Path-category invariant — `.obsidian/` config is its own producer,
    // separate from `.claude/...` skills served by getBundledTemplates.
    const cfg = getBundledObsidianConfig();
    for (const c of cfg) {
      expect(c.relativePath.startsWith(".obsidian/"), `unexpected path: ${c.relativePath}`).toBe(true);
    }
  });
});

describe("getBundledExamples", () => {
  it("ships every markdown file from src/examples/ under examples/", () => {
    const examples = getBundledExamples();
    expect(examples.length).toBeGreaterThan(0);
    for (const e of examples) {
      expect(e.relativePath.startsWith("examples/"), `unexpected path: ${e.relativePath}`).toBe(true);
      expect(e.relativePath.endsWith(".md"), `expected .md: ${e.relativePath}`).toBe(true);
      expect(e.content.length).toBeGreaterThan(0);
    }
  });

  it("includes the personal-finances and telegram-ingest walkthroughs", () => {
    const paths = getBundledExamples().map((e) => e.relativePath);
    expect(paths).toContain("examples/personal-finances.md");
    expect(paths).toContain("examples/telegram-ingest.md");
  });

  it("never ships pages with the in-progress draft markers we use in repo planning docs", () => {
    // Belt-and-suspenders against accidentally promoting a half-baked draft —
    // the `Status: draft` and `When this graduates from docs/drafts/` headers
    // are repo-only concepts that must not land in user vaults.
    for (const e of getBundledExamples()) {
      expect(e.content).not.toMatch(/\*\*Status:\*\* draft/);
      expect(e.content).not.toMatch(/When this graduates from `docs\/drafts\/`/);
    }
  });
});

describe("good-morning skill template", () => {
  function getGoodMorningTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/good-morning/SKILL.md"
    )!;
  }

  it("instructs to create daily page if missing via CLI", () => {
    const gm = getGoodMorningTemplate();
    expect(gm.content).toContain("rubber-ducky page create daily");
  });

  it("instructs to read active tasks, ASAP items, reminders, and deadlines", () => {
    const gm = getGoodMorningTemplate();
    expect(gm.content).toMatch(/ASAP/i);
    expect(gm.content).toMatch(/reminder/i);
    expect(gm.content).toMatch(/deadline/i);
    expect(gm.content).toMatch(/in-progress/i);
  });

  it("instructs to set morning-brief status flag via CLI", () => {
    const gm = getGoodMorningTemplate();
    expect(gm.content).toContain("rubber-ducky frontmatter set");
    expect(gm.content).toContain("morning_brief");
    expect(gm.content).toContain("true");
  });

  it("documents redirect-to-active-task behavior", () => {
    const gm = getGoodMorningTemplate();
    expect(gm.content).toContain("active_task");
  });

  it("uses CLI commands for mechanical operations", () => {
    const gm = getGoodMorningTemplate();
    expect(gm.content).toContain("rubber-ducky");
  });

  it("tells the agent to invoke on natural-language greetings without confirmation", () => {
    const gm = getGoodMorningTemplate();
    expect(gm.content).toContain("When to invoke");
    expect(gm.content).toMatch(/good morning/i);
    expect(gm.content).toMatch(/do not ask/i);
  });
});

describe("wrap-up skill template", () => {
  function getWrapUpTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/wrap-up/SKILL.md"
    )!;
  }

  it("instructs to update task pages via CLI", () => {
    const wu = getWrapUpTemplate();
    expect(wu.content).toContain("rubber-ducky frontmatter set");
  });

  it("instructs to update daily log via CLI", () => {
    const wu = getWrapUpTemplate();
    expect(wu.content).toContain("rubber-ducky log append");
  });

  it("instructs to create a status snapshot", () => {
    const wu = getWrapUpTemplate();
    expect(wu.content).toMatch(/snapshot|summary|status/i);
  });

  it("instructs to set wrap-up status flag via CLI", () => {
    const wu = getWrapUpTemplate();
    expect(wu.content).toContain("wrap_up");
    expect(wu.content).toContain("true");
  });

  it("documents redirect-to-active-task behavior", () => {
    const wu = getWrapUpTemplate();
    expect(wu.content).toContain("active_task");
  });

  it("uses CLI commands for mechanical operations", () => {
    const wu = getWrapUpTemplate();
    expect(wu.content).toContain("rubber-ducky");
  });

  it("tells the agent to invoke on natural-language end-of-day signals without confirmation", () => {
    const wu = getWrapUpTemplate();
    expect(wu.content).toContain("When to invoke");
    expect(wu.content).toMatch(/wrap up|end of day|eod/i);
    expect(wu.content).toMatch(/do not ask/i);
  });
});

describe("scanWorkspace", () => {
  let tmpDir: string;
  let workspacePath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-update-test-"));
    workspacePath = path.join(tmpDir, "workspace");
    fs.mkdirSync(workspacePath, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function writeBundledFile(relativePath: string, content: string): void {
    const fullPath = path.join(workspacePath, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, "utf-8");
  }

  it("marks files as 'new' when they don't exist locally", () => {
    const result = scanWorkspace(workspacePath);

    expect(result.newFiles.length).toBeGreaterThan(0);
    for (const f of result.newFiles) {
      expect(f.status).toBe("new");
      expect(f.localContent).toBeNull();
    }
  });

  it("marks files as 'unchanged' when local matches bundled", () => {
    const allTemplates = [
      ...getBundledTemplates(),
      ...getBundledReferenceFiles(workspacePath),
      ...getBundledObsidianConfig(),
      ...getBundledExamples(),
    ];
    for (const t of allTemplates) {
      writeBundledFile(t.relativePath, t.content);
    }

    const result = scanWorkspace(workspacePath);

    expect(result.unchanged.length).toBe(allTemplates.length);
    expect(result.modified.length).toBe(0);
    expect(result.newFiles.length).toBe(0);
  });

  it("marks files as 'modified' when local differs from bundled", () => {
    const allTemplates = [
      ...getBundledTemplates(),
      ...getBundledReferenceFiles(workspacePath),
      ...getBundledObsidianConfig(),
      ...getBundledExamples(),
    ];
    // Write all files but modify the first one
    for (const t of allTemplates) {
      writeBundledFile(t.relativePath, t.content);
    }
    const firstTemplate = allTemplates[0];
    writeBundledFile(firstTemplate.relativePath, firstTemplate.content + "\n\n<!-- user customization -->");

    const result = scanWorkspace(workspacePath);

    expect(result.modified.length).toBe(1);
    expect(result.modified[0].relativePath).toBe(firstTemplate.relativePath);
    expect(result.modified[0].status).toBe("modified");
    expect(result.modified[0].diff).not.toBeNull();
  });

  it("returns comparisons array with all files", () => {
    const allTemplates = [
      ...getBundledTemplates(),
      ...getBundledReferenceFiles(workspacePath),
      ...getBundledObsidianConfig(),
      ...getBundledExamples(),
    ];
    const result = scanWorkspace(workspacePath);

    expect(result.comparisons.length).toBe(allTemplates.length);
    expect(result.comparisons.length).toBe(
      result.unchanged.length + result.modified.length + result.newFiles.length
    );
  });

  it("includes backend-specific reference files when workspace has backends", () => {
    // Create a workspace.md with a GitHub backend
    const workspaceMd = [
      "---",
      "name: test",
      "purpose: testing",
      "version: 0.1.0",
      "created: 2026-04-12",
      "backends:",
      "  - type: github",
      "---",
      "",
      "# test",
    ].join("\n");
    fs.writeFileSync(path.join(workspacePath, "workspace.md"), workspaceMd, "utf-8");

    const result = scanWorkspace(workspacePath);
    const refPaths = result.comparisons.map((c) => c.relativePath);

    expect(refPaths).toContain("references/frontmatter-templates.md");
    expect(refPaths).toContain("references/when-to-use-cli.md");
    expect(refPaths).toContain("references/github-ticket-template.md");
    // Should NOT include Jira/Asana since they aren't configured
    expect(refPaths).not.toContain("references/jira-ticket-template.md");
    expect(refPaths).not.toContain("references/asana-ticket-template.md");
  });

  it("includes bundled content in all comparisons", () => {
    const result = scanWorkspace(workspacePath);

    for (const c of result.comparisons) {
      expect(c.bundledContent).toBeDefined();
      expect(c.bundledContent.length).toBeGreaterThan(0);
    }
  });

  it("includes description from template in comparisons", () => {
    const result = scanWorkspace(workspacePath);

    for (const c of result.comparisons) {
      expect(c.description).toBeDefined();
      expect(typeof c.description).toBe("string");
    }
  });
});

describe("generateDiff", () => {
  it("returns empty string for identical content", () => {
    const diff = generateDiff("hello\nworld", "hello\nworld");
    expect(diff).toBe("");
  });

  it("shows added lines with + prefix", () => {
    const diff = generateDiff("hello", "hello\nworld");

    expect(diff).toContain("+world");
  });

  it("shows removed lines with - prefix", () => {
    const diff = generateDiff("hello\nworld", "hello");

    expect(diff).toContain("-world");
  });

  it("shows context lines with space prefix", () => {
    const diff = generateDiff("hello\nold\nworld", "hello\nnew\nworld");

    expect(diff).toContain(" hello");
    expect(diff).toContain("-old");
    expect(diff).toContain("+new");
    expect(diff).toContain(" world");
  });

  it("handles completely different content", () => {
    const diff = generateDiff("aaa\nbbb", "ccc\nddd");

    expect(diff).toContain("-aaa");
    expect(diff).toContain("-bbb");
    expect(diff).toContain("+ccc");
    expect(diff).toContain("+ddd");
  });

  it("handles empty local content", () => {
    const diff = generateDiff("", "hello\nworld");

    expect(diff).toContain("+hello");
    expect(diff).toContain("+world");
  });
});

describe("applyFileUpdate", () => {
  let tmpDir: string;
  let workspacePath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-apply-test-"));
    workspacePath = path.join(tmpDir, "workspace");
    fs.mkdirSync(workspacePath, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("overwrites local file with bundled content when action is 'overwrite'", () => {
    const relPath = ".claude/skills/test/SKILL.md";
    const fullPath = path.join(workspacePath, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, "old content", "utf-8");

    const result = applyFileUpdate(workspacePath, relPath, "new content", "overwrite");

    expect(result.applied).toBe(true);
    expect(result.action).toBe("overwrite");
    expect(fs.readFileSync(fullPath, "utf-8")).toBe("new content");
  });

  it("creates new file when action is 'overwrite' and file does not exist", () => {
    const relPath = ".claude/skills/new-skill/SKILL.md";
    const fullPath = path.join(workspacePath, relPath);

    const result = applyFileUpdate(workspacePath, relPath, "skill content", "overwrite");

    expect(result.applied).toBe(true);
    expect(fs.existsSync(fullPath)).toBe(true);
    expect(fs.readFileSync(fullPath, "utf-8")).toBe("skill content");
  });

  it("does not modify file when action is 'keep'", () => {
    const relPath = ".claude/skills/test/SKILL.md";
    const fullPath = path.join(workspacePath, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, "user content", "utf-8");

    const result = applyFileUpdate(workspacePath, relPath, "new content", "keep");

    expect(result.applied).toBe(false);
    expect(result.action).toBe("keep");
    expect(fs.readFileSync(fullPath, "utf-8")).toBe("user content");
  });

  it("does not create file when action is 'skip'", () => {
    const relPath = ".claude/skills/skipped/SKILL.md";
    const fullPath = path.join(workspacePath, relPath);

    const result = applyFileUpdate(workspacePath, relPath, "content", "skip");

    expect(result.applied).toBe(false);
    expect(result.action).toBe("skip");
    expect(fs.existsSync(fullPath)).toBe(false);
  });
});

describe("push skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/push/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("describes pushing a wiki task to an external backend", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/push/i);
    expect(t.content).toMatch(/backend/i);
    expect(t.content).toMatch(/task/i);
  });

  it("requires write-back safety: preview before confirmation", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/preview/i);
    expect(t.content).toMatch(/confirm/i);
  });

  it("requires audit logging to log.md", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/log/i);
  });

  it("instructs setting jira_needed: yes when pushing to Jira", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/jira_needed/);
    expect(t.content).toMatch(/jira_needed.*yes/i);
  });

  it("instructs overriding prior jira_needed value on push", () => {
    const t = getTemplate();
    // Push must force jira_needed to yes regardless of prior value
    expect(t.content).toMatch(/regardless|override|force/i);
  });
});

describe("comment skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/comment/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("describes adding a comment to an external ticket", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/comment/i);
    expect(t.content).toMatch(/backend/i);
  });

  it("requires write-back safety: preview before confirmation", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/preview/i);
    expect(t.content).toMatch(/confirm/i);
  });

  it("requires audit logging", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/log/i);
  });
});

describe("transition skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/transition/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("describes changing status in both wiki and backend", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/status/i);
    expect(t.content).toMatch(/wiki/i);
    expect(t.content).toMatch(/backend/i);
  });

  it("requires write-back safety: preview before confirmation", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/preview/i);
    expect(t.content).toMatch(/confirm/i);
  });

  it("requires audit logging", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/log/i);
  });
});

describe("pull-active skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/pull-active/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("describes pulling latest state for active tasks", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/pull/i);
    expect(t.content).toMatch(/active/i);
    expect(t.content).toMatch(/backend/i);
  });

  it("scans wiki/tasks for tasks with backend refs", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/wiki\/tasks/i);
  });
});

describe("reconcile skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/reconcile/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("describes comparing wiki state with backend state", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/reconcile|compare/i);
    expect(t.content).toMatch(/wiki/i);
    expect(t.content).toMatch(/backend/i);
  });

  it("surfaces differences between wiki and backend", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/difference|drift|mismatch/i);
  });
});

describe("start skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/start/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("uses rubber-ducky task start for mechanical operation", () => {
    const t = getTemplate();
    expect(t.content).toContain("rubber-ducky task start");
  });

  it("triggers backend transition to in-progress when ref exists", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/backend/i);
    expect(t.content).toMatch(/in-progress/i);
    expect(t.content).toMatch(/transition/i);
  });

  it("requires write-back safety for backend transition", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/preview/i);
    expect(t.content).toMatch(/confirm/i);
  });
});

describe("close skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/close/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("uses rubber-ducky task close for mechanical operation", () => {
    const t = getTemplate();
    expect(t.content).toContain("rubber-ducky task close");
  });

  it("triggers backend transition to done when ref exists", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/backend/i);
    expect(t.content).toMatch(/done/i);
    expect(t.content).toMatch(/transition/i);
  });

  it("requires write-back safety for backend transition", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/preview/i);
    expect(t.content).toMatch(/confirm/i);
  });
});

describe("ticket-writer agent template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/agents/ticket-writer.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("describes drafting ticket content from wiki pages", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/draft/i);
    expect(t.content).toMatch(/ticket/i);
  });

  it("adapts tone to target system", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/github/i);
    expect(t.content).toMatch(/jira/i);
    expect(t.content).toMatch(/asana/i);
  });

  it("is read-only with respect to external systems", () => {
    const t = getTemplate();
    // Ticket writer drafts content but does not write to backends
    expect(t.content).toMatch(/draft|generate|produce/i);
  });
});

describe("asap-process skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/asap-process/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("presents the ASAP list and offers act/convert/defer/dismiss for each item", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/ASAP/i);
    expect(t.content).toMatch(/act/i);
    expect(t.content).toMatch(/convert/i);
    expect(t.content).toMatch(/defer/i);
    expect(t.content).toMatch(/dismiss/i);
  });

  it("calls appropriate CLI commands for task creation and resolution", () => {
    const t = getTemplate();
    expect(t.content).toContain("rubber-ducky page create task");
    expect(t.content).toContain("rubber-ducky asap resolve");
  });

  it("uses rubber-ducky asap list to load items", () => {
    const t = getTemplate();
    expect(t.content).toContain("rubber-ducky asap list --json");
  });

  it("uses integer index for asap resolve, not slugs", () => {
    const t = getTemplate();
    expect(t.content).toContain("rubber-ducky asap resolve <index>");
  });

  it("can be stopped partway through without losing progress", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/stop|partway|resume|progress/i);
  });
});

describe("ubiquitous-language skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/ubiquitous-language/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("scans for undefined terms and proposes additions", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/UBIQUITOUS_LANGUAGE\.md/);
    expect(t.content).toMatch(/scan/i);
    expect(t.content).toMatch(/propos|suggest/i);
  });

  it("writes additions only after user confirmation", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/confirm/i);
  });

  it("supports brands, teams, and labels table format", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/brands/i);
    expect(t.content).toMatch(/teams/i);
    expect(t.content).toMatch(/labels/i);
  });
});

describe("grill-me skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/grill-me/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("is domain-agnostic", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/domain.agnostic|any (kind of )?plan|technical|business|PRD/i);
  });

  it("challenges assumptions and surfaces risks", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/assumption/i);
    expect(t.content).toMatch(/risk/i);
  });

  it("is concise (behavioral prompt, not multi-step workflow)", () => {
    const t = getTemplate();
    // Should not have numbered Step sections like workflow skills
    expect(t.content).not.toMatch(/### Step \d/);
  });
});

describe("research-partner agent template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/agents/research-partner.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("returns synthesized answers with source citations", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/source|citation/i);
    expect(t.content).toMatch(/synthe/i);
  });

  it("is read-only within the workspace", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/read.only/i);
  });

  it("uses web search and documentation reading", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/web.*search|search.*web/i);
    expect(t.content).toMatch(/documentation/i);
  });
});

describe("wrap-up vocabulary check", () => {
  function getWrapUpTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/wrap-up/SKILL.md"
    )!;
  }

  it("includes a vocabulary-check step after daily summary", () => {
    const wu = getWrapUpTemplate();
    expect(wu.content).toMatch(/UBIQUITOUS_LANGUAGE\.md/);
    expect(wu.content).toMatch(/vocabulary|term/i);
  });

  it("vocabulary step is non-blocking", () => {
    const wu = getWrapUpTemplate();
    expect(wu.content).toMatch(/non.blocking|optional|decline|skip/i);
  });
});

describe("link skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/link/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("accepts two task references and a relationship type", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/two|both|pair/i);
    expect(t.content).toMatch(/blocks|relates|duplicates/i);
  });

  it("identifies the backend from task references", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/backend/i);
    expect(t.content).toMatch(/gh_ref|jira_ref|asana_ref/i);
  });

  it("creates the relationship in the external system", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/relationship|link/i);
  });

  it("updates both wiki task pages to reflect the new relationship", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/both.*wiki|both.*task|update.*both/i);
  });

  it("requires write-back safety: preview before confirmation", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/preview/i);
    expect(t.content).toMatch(/confirm/i);
  });

  it("requires audit logging", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/log/i);
  });
});

describe("configure-status-mapping skill template — REMOVED", () => {
  it("is no longer in the bundled templates", () => {
    const found = getBundledTemplates().find(
      (t) => t.relativePath === ".claude/commands/configure-status-mapping.md"
    );
    expect(found).toBeUndefined();
  });

  it("is listed in DEPRECATED_FILES so existing workspaces drop it", async () => {
    const { DEPRECATED_FILES } = await import("../lib/update.js");
    const dep = DEPRECATED_FILES.find(
      (d) => d.relativePath === ".claude/commands/configure-status-mapping.md"
    );
    expect(dep).toBeDefined();
    expect(dep!.reason).toMatch(/per-integration|status mapping/i);
  });
});

describe("triage skill template", () => {
  function getTemplate() {
    return getBundledTemplates().find(
      (t) => t.relativePath === ".claude/skills/triage/SKILL.md"
    )!;
  }

  it("exists as a bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("has a description", () => {
    const t = getTemplate();
    expect(t.description).toBeDefined();
    expect(t.description.length).toBeGreaterThan(0);
  });

  it("default scope filters by status: backlog AND jira_ref null AND jira_needed null", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/backlog/);
    expect(t.content).toMatch(/jira_ref/);
    expect(t.content).toMatch(/jira_needed/);
  });

  it("supports --all flag to widen scope beyond backlog", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/--all/);
  });

  it("excludes already-triaged pages from the walk", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/exclud|skip|filter.*triaged|already.*triaged/i);
  });

  it("scans for Jira candidates using triage-candidates module", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/rubber-ducky triage-candidates|findJiraCandidates|triage.candidates|candidate/i);
  });

  it("presents candidates with the source of the mention", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/description|comments|activity log/i);
    expect(t.content).toMatch(/location|source.*mention|where.*found/i);
  });

  it("implements accept action — invokes rubber-ducky merge", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/accept/i);
    expect(t.content).toMatch(/rubber-ducky merge/);
  });

  it("implements override action — user types a Jira key", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/override|type.*key|different.*key/i);
  });

  it("implements push action — delegates to existing push flow", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/push/i);
  });

  it("implements not-needed action — sets jira_needed: no with reason", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/not.needed/i);
    expect(t.content).toMatch(/jira_needed.*no|jira_needed: no/i);
    expect(t.content).toMatch(/reason/i);
  });

  it("implements skip action — no state change", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/skip/i);
  });

  it("not-needed writes dated entry to activity log", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/activity log/i);
    expect(t.content).toMatch(/Triaged.*no Jira|date.*activity/i);
  });

  it("handles merge conflicts by prompting user for resolution", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/conflict/i);
    expect(t.content).toMatch(/resolution|resolve|pick.*value/i);
  });

  it("handles many-to-one rejection from merge gracefully", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/already linked|many.to.one|one Jira/i);
  });
});

describe("DEPRECATED_FILES + scanWorkspace deletion flow", () => {
  let tmpDir: string;

  beforeEach(async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-deprecated-test-"));
  });

  afterEach(async () => {
    const fs = await import("node:fs");
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("flags get-setup.md as deprecated when it exists in a workspace", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { scanWorkspace } = await import("../lib/update.js");
    const { createWorkspace } = await import("../lib/workspace.js");

    await createWorkspace({ name: "x", targetDir: tmpDir });
    // Simulate a legacy workspace with get-setup.md still present at its old
    // flat path. `init` no longer creates .claude/commands/, so the parent
    // directory must be created here.
    const legacy = path.join(tmpDir, ".claude/commands/get-setup.md");
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, "# legacy", "utf-8");

    const scan = scanWorkspace(tmpDir);
    const dep = scan.deprecated.find(
      (c) => c.relativePath === ".claude/commands/get-setup.md"
    );
    expect(dep).toBeDefined();
    expect(dep!.status).toBe("deprecated");
  });

  it("does NOT flag deprecated files when they aren't present", async () => {
    const { scanWorkspace } = await import("../lib/update.js");
    const { createWorkspace } = await import("../lib/workspace.js");

    await createWorkspace({ name: "x", targetDir: tmpDir });
    const scan = scanWorkspace(tmpDir);
    const dep = scan.deprecated.find(
      (c) => c.relativePath === ".claude/commands/get-setup.md"
    );
    expect(dep).toBeUndefined();
  });

  it("applyFileUpdate with action=delete removes the file from disk", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { applyFileUpdate } = await import("../lib/update.js");
    const { createWorkspace } = await import("../lib/workspace.js");

    await createWorkspace({ name: "x", targetDir: tmpDir });
    const target = path.join(tmpDir, ".claude/commands/get-setup.md");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "# legacy", "utf-8");
    expect(fs.existsSync(target)).toBe(true);

    const result = applyFileUpdate(tmpDir, ".claude/commands/get-setup.md", "", "delete");
    expect(result.applied).toBe(true);
    expect(fs.existsSync(target)).toBe(false);
  });
});

describe("skill scope: workspace vs repo", () => {
  let tmpDir: string;
  let workspacePath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-scope-test-"));
    workspacePath = path.join(tmpDir, "workspace");
    fs.mkdirSync(workspacePath, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("getBundledSkills() returns workspace-scope skills only — no repo-scope SKILL.md at the workspace root", () => {
    const skills = getBundledSkills();
    const codeReview = skills.find(
      (s) => s.relativePath === ".claude/skills/code-review/SKILL.md",
    );
    expect(codeReview).toBeUndefined();
  });

  it("getBundledSkills() still includes existing workspace-scope skills (good-morning, wrap-up)", () => {
    const skills = getBundledSkills();
    const paths = skills.map((s) => s.relativePath);
    expect(paths).toContain(".claude/skills/good-morning/SKILL.md");
    expect(paths).toContain(".claude/skills/wrap-up/SKILL.md");
  });

  it("getBundledSkills() ships the ported work-log skills (asap, remind, new-ticket, release, weekly-summary)", () => {
    const skills = getBundledSkills();
    const paths = skills.map((s) => s.relativePath);
    expect(paths).toContain(".claude/skills/asap/SKILL.md");
    expect(paths).toContain(".claude/skills/remind/SKILL.md");
    expect(paths).toContain(".claude/skills/new-ticket/SKILL.md");
    expect(paths).toContain(".claude/skills/release/SKILL.md");
    expect(paths).toContain(".claude/skills/weekly-summary/SKILL.md");
  });

  it("getBundledRepoSkills() returns an empty list when the workspace has no repos/ directory", () => {
    const result = getBundledRepoSkills(workspacePath);
    expect(result).toEqual([]);
  });

  it("getBundledRepoSkills() returns an empty list when repos/ exists but is empty", () => {
    fs.mkdirSync(path.join(workspacePath, "repos"));
    const result = getBundledRepoSkills(workspacePath);
    expect(result).toEqual([]);
  });

  it("getBundledRepoSkills() fans repo-scope skills into each repo under repos/", () => {
    fs.mkdirSync(path.join(workspacePath, "repos/alpha"), { recursive: true });
    fs.mkdirSync(path.join(workspacePath, "repos/beta"), { recursive: true });

    const result = getBundledRepoSkills(workspacePath);
    const paths = result.map((r) => r.relativePath);

    expect(paths).toContain("repos/alpha/.claude/skills/code-review/SKILL.md");
    expect(paths).toContain("repos/beta/.claude/skills/code-review/SKILL.md");
  });

  it("getBundledRepoSkills() ignores hidden directories under repos/ (e.g. .DS_Store, dotfile sandboxes)", () => {
    fs.mkdirSync(path.join(workspacePath, "repos/alpha"), { recursive: true });
    fs.mkdirSync(path.join(workspacePath, "repos/.cache"), { recursive: true });

    const result = getBundledRepoSkills(workspacePath);
    const paths = result.map((r) => r.relativePath);

    expect(paths.some((p) => p.startsWith("repos/alpha/"))).toBe(true);
    expect(paths.some((p) => p.startsWith("repos/.cache/"))).toBe(false);
  });

  it("repo skills preserve their source content (SKILL.md body is identical across repos)", () => {
    fs.mkdirSync(path.join(workspacePath, "repos/alpha"), { recursive: true });
    fs.mkdirSync(path.join(workspacePath, "repos/beta"), { recursive: true });

    const result = getBundledRepoSkills(workspacePath);
    const alpha = result.find(
      (r) => r.relativePath === "repos/alpha/.claude/skills/code-review/SKILL.md",
    );
    const beta = result.find(
      (r) => r.relativePath === "repos/beta/.claude/skills/code-review/SKILL.md",
    );
    expect(alpha).toBeDefined();
    expect(beta).toBeDefined();
    expect(alpha!.content).toBe(beta!.content);
    expect(alpha!.content).toContain("Code Review");
  });

  it("scanWorkspace() includes repo-scope skill files for each detected repo", () => {
    fs.mkdirSync(path.join(workspacePath, "repos/alpha"), { recursive: true });
    fs.mkdirSync(path.join(workspacePath, "repos/beta"), { recursive: true });

    const result = scanWorkspace(workspacePath);
    const paths = result.comparisons.map((c) => c.relativePath);

    expect(paths).toContain("repos/alpha/.claude/skills/code-review/SKILL.md");
    expect(paths).toContain("repos/beta/.claude/skills/code-review/SKILL.md");
  });

  it("scanWorkspace() emits no repo-scope entries when repos/ does not exist", () => {
    const result = scanWorkspace(workspacePath);
    const repoPaths = result.comparisons
      .map((c) => c.relativePath)
      .filter((p) => p.startsWith("repos/"));
    expect(repoPaths).toEqual([]);
  });
});

describe("code-review skill template", () => {
  function getTemplate() {
    // code-review is repo-scoped, so it doesn't appear in getBundledTemplates()
    // (which only returns workspace-scope content). Read it directly from
    // a transient workspace with one repo so the loader emits it.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rd-codereview-fixture-"));
    try {
      fs.mkdirSync(path.join(tmp, "repos/alpha"), { recursive: true });
      return getBundledRepoSkills(tmp).find(
        (t) =>
          t.relativePath ===
          "repos/alpha/.claude/skills/code-review/SKILL.md",
      )!;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  it("exists as a repo-scoped bundled template", () => {
    expect(getTemplate()).toBeDefined();
  });

  it("declares scope: repo in its frontmatter", () => {
    expect(getTemplate().content).toMatch(/^---[\s\S]*\nscope:\s*repo\b/m);
  });

  it("targets the working diff against an integration branch", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/git diff/i);
    expect(t.content).toMatch(/main|master|merge-base/i);
  });

  it("organizes findings into blocking / worth-raising / minor buckets", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/blocking/i);
    expect(t.content).toMatch(/worth.raising|raise/i);
    expect(t.content).toMatch(/minor/i);
  });

  it("cites findings by file:line", () => {
    const t = getTemplate();
    expect(t.content).toMatch(/file.*line|path\/to\/file|:\d/);
  });
});
