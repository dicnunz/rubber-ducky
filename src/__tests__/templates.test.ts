import { describe, it, expect } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  generateWorkspaceMd,
  generateClaudeMd,
  generateBackendSkills,
  generateReferenceFiles,
  type BackendConfig,
} from "../lib/templates.js";

describe("generateWorkspaceMd", () => {
  it("produces valid YAML frontmatter", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing" });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    expect(match).not.toBeNull();

    const frontmatter = parseYaml(match![1]);
    expect(frontmatter).toBeDefined();
    expect(frontmatter.name).toBe("Test");
    expect(frontmatter.purpose).toBe("Testing");
  });

  it("includes required frontmatter fields", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing" });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.name).toBe("Test");
    expect(frontmatter.purpose).toBe("Testing");
    expect(frontmatter.version).toBe("0.1.0");
    expect(frontmatter.created).toBeDefined();
  });

  it("handles special characters in name and purpose", () => {
    const content = generateWorkspaceMd({
      name: "Project: Alpha & Beta",
      purpose: 'Track "everything" with colons: yes',
    });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.name).toBe("Project: Alpha & Beta");
    expect(frontmatter.purpose).toBe('Track "everything" with colons: yes');
  });

  it("includes a markdown body section", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing" });
    const parts = content.split("---");
    const body = parts.slice(2).join("---").trim();

    expect(body).toContain("# Test");
  });

  it("omits backends key entirely when no backends provided", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing" });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter).not.toHaveProperty("backends");
  });

  it("includes backend configs in frontmatter when provided", () => {
    const backends: BackendConfig[] = [
      { type: "github" },
      { type: "jira", server_url: "https://myorg.atlassian.net", project_key: "PROJ" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends).toHaveLength(2);
    expect(frontmatter.backends[0].type).toBe("github");
    expect(frontmatter.backends[1].type).toBe("jira");
    expect(frontmatter.backends[1].server_url).toBe("https://myorg.atlassian.net");
    expect(frontmatter.backends[1].project_key).toBe("PROJ");
  });

  it("includes asana backend config in frontmatter", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends).toHaveLength(1);
    expect(frontmatter.backends[0].type).toBe("asana");
    expect(frontmatter.backends[0].workspace_id).toBe("12345");
  });

  it("includes identifier_field for Asana backends when provided", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345", project_gid: "67890", identifier_field: "RINGO" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends[0].identifier_field).toBe("RINGO");
    expect(frontmatter.backends[0].project_gid).toBe("67890");
  });

  it("does not include cli_mode in frontmatter", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing" });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter).not.toHaveProperty("cli_mode");
    expect(content).not.toContain("cli_mode");
  });

  it("includes identifier_field in asana backend config when provided", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345", project_gid: "67890", identifier_field: "RINGO" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends[0].identifier_field).toBe("RINGO");
  });

  it("includes ingest_scope in frontmatter when provided", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", ingest_scope: "mine" });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.ingest_scope).toBe("mine");
  });

  it("omits ingest_scope from frontmatter when not provided", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing" });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter).not.toHaveProperty("ingest_scope");
  });

  it("includes naming_source and naming_case for Asana backends when provided", () => {
    const backends: BackendConfig[] = [
      {
        type: "asana",
        workspace_id: "12345",
        project_gid: "67890",
        identifier_field: "TIK",
        naming_source: "identifier",
        naming_case: "preserve",
      },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends[0].naming_source).toBe("identifier");
    expect(frontmatter.backends[0].naming_case).toBe("preserve");
  });

  it("omits naming_source and naming_case when not provided", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends[0]).not.toHaveProperty("naming_source");
    expect(frontmatter.backends[0]).not.toHaveProperty("naming_case");
  });

  it("emits ref_pattern on backends when provided", () => {
    const backends: BackendConfig[] = [
      { type: "jira", project_key: "GEORGE", ref_pattern: "GEORGE-\\d+" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends[0].ref_pattern).toBe("GEORGE-\\d+");
  });

  it("emits intake config when provided", () => {
    const content = generateWorkspaceMd({
      name: "Test",
      purpose: "Testing",
      intake: {
        primary_backend: "asana",
        primary_project: "RINGO",
        mirror_to: "jira",
        mirror_project: "GEORGE",
      },
    });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.intake.primary_backend).toBe("asana");
    expect(frontmatter.intake.primary_project).toBe("RINGO");
    expect(frontmatter.intake.mirror_to).toBe("jira");
    expect(frontmatter.intake.mirror_project).toBe("GEORGE");
  });

  it("omits intake when not provided", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing" });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter).not.toHaveProperty("intake");
  });

  it("omits empty intake fields", () => {
    const content = generateWorkspaceMd({
      name: "Test",
      purpose: "Testing",
      intake: {
        primary_backend: "asana",
        primary_project: "RINGO",
      },
    });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.intake.primary_backend).toBe("asana");
    expect(frontmatter.intake).not.toHaveProperty("mirror_to");
    expect(frontmatter.intake).not.toHaveProperty("mirror_project");
  });

  it("emits repo_labels when provided", () => {
    const content = generateWorkspaceMd({
      name: "Test",
      purpose: "Testing",
      repo_labels: [
        { repo: "myorg/storefront", label: "repo:storefront" },
        { repo: "myorg/inventory", label: "repo:inventory" },
      ],
    });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.repo_labels).toHaveLength(2);
    expect(frontmatter.repo_labels[0].repo).toBe("myorg/storefront");
    expect(frontmatter.repo_labels[0].label).toBe("repo:storefront");
  });

  it("omits repo_labels when not provided or empty", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing" });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter).not.toHaveProperty("repo_labels");
  });
});

describe("generateClaudeMd", () => {
  it("includes workspace identity", () => {
    const content = generateClaudeMd({ name: "Dev Log", purpose: "Daily tracking" });

    expect(content).toContain("Dev Log");
    expect(content).toContain("Daily tracking");
  });

  it("references UBIQUITOUS_LANGUAGE.md when backends are configured", () => {
    const content = generateClaudeMd({
      name: "Test",
      purpose: "Testing",
      backends: [{ type: "github" }],
    });

    expect(content).toContain("@UBIQUITOUS_LANGUAGE.md");
  });

  it("does NOT reference UBIQUITOUS_LANGUAGE.md when no backends are configured", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).not.toContain("Import and follow @UBIQUITOUS_LANGUAGE.md");
  });

  it("includes a Connected integrations placeholder when no backends", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).toContain("## Connected integrations");
    expect(content).toContain("/connect");
  });

  it("includes key file pointers", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).toContain("workspace.md");
    expect(content).toContain("wiki/");
  });

  it("includes CLI command reference", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).toContain("rubber-ducky page create");
    expect(content).toContain("rubber-ducky task start");
    expect(content).toContain("rubber-ducky asap add");
    expect(content).toContain("rubber-ducky log append");
  });

  it("includes common request mapping table", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).toContain("User says");
    expect(content).toContain("You do");
  });

  it("describes the primary interface role", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).toContain("You are the primary interface");
  });

  it("includes backend info when backends configured", () => {
    const content = generateClaudeMd({
      name: "Test",
      purpose: "Testing",
      backends: [{ type: "github" }],
    });

    expect(content).toContain("Configured backends: github");
    expect(content).toContain("rubber-ducky backend check");
  });

  it("includes credential safety guardrail when backends configured", () => {
    const content = generateClaudeMd({
      name: "Test",
      purpose: "Testing",
      backends: [{ type: "asana" }],
    });

    expect(content).toContain("Never ask the user to paste API tokens");
    expect(content).toContain("@references/backend-setup.md");
  });

  it("does not include credential guardrail when no backends configured", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).not.toContain("Never ask the user to paste API tokens");
  });

  it("does not include cli_mode references", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).not.toContain("cli_mode");
  });

  it("includes rubber-ducky ingest command in CLI reference", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).toContain("rubber-ducky ingest");
  });

  it("does not include MCP server references for Asana/Jira backends", () => {
    const content = generateClaudeMd({
      name: "Test",
      purpose: "Testing",
      backends: [
        { type: "asana", workspace_id: "12345" },
        { type: "jira", server_url: "https://myorg.atlassian.net" },
      ],
    });

    expect(content).not.toContain("MCP server");
    expect(content).not.toContain("mcp.asana.com");
    expect(content).not.toContain("mcp.atlassian.com");
  });
});

describe("generateBackendSkills", () => {
  it("returns empty array when no backends provided", () => {
    expect(generateBackendSkills()).toEqual([]);
    expect(generateBackendSkills([])).toEqual([]);
  });

  it("asana ingest skill includes vocabulary-aware tagging post-ingest", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/skills/ingest-asana/SKILL.md")!;

    expect(ingest.content).toContain("UBIQUITOUS_LANGUAGE.md");
    expect(ingest.content).toContain("tags");
  });

  it("asana ingest skill includes bulk ingest with project and section refs", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/skills/ingest-asana/SKILL.md")!;

    expect(ingest.content).toContain("project:");
    expect(ingest.content).toContain("section:");
    expect(ingest.content).toContain("--mine");
    expect(ingest.content).toContain("--all");
  });

  it("includes workspace ID in skill when configured", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345" },
    ];
    const skills = generateBackendSkills(backends);

    expect(skills[0].content).toContain("12345");
  });

  it("jira ingest skill includes vocabulary-aware tagging post-ingest", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net", project_key: "GEORGE" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/skills/ingest-jira/SKILL.md")!;

    expect(ingest.content).toContain("UBIQUITOUS_LANGUAGE.md");
    expect(ingest.content).toContain("tags");
  });

  it("jira ingest skill includes bulk and scope options", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net", project_key: "GEORGE" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/skills/ingest-jira/SKILL.md")!;

    expect(ingest.content).toContain("project:");
    expect(ingest.content).toContain("--mine");
    expect(ingest.content).toContain("--all");
  });

  it("includes server URL and project key in jira skill when configured", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net", project_key: "GEORGE" },
    ];
    const skills = generateBackendSkills(backends);

    expect(skills[0].content).toContain("https://myorg.atlassian.net");
    expect(skills[0].content).toContain("GEORGE");
  });

  it("all ingest skills include vocabulary scanning instructions", () => {
    const backends: BackendConfig[] = [
      { type: "github" },
      { type: "asana" },
      { type: "jira" },
    ];
    const ingestSkills = generateBackendSkills(backends)
      .filter((s) => s.path.includes("ingest-"));

    for (const skill of ingestSkills) {
      expect(skill.content).toContain("UBIQUITOUS_LANGUAGE.md");
      expect(skill.content).toContain("tags");
    }
  });

  it("all ingest skills include attachment handling instructions", () => {
    const backends: BackendConfig[] = [
      { type: "github" },
      { type: "asana" },
      { type: "jira" },
    ];
    const ingestSkills = generateBackendSkills(backends)
      .filter((s) => s.path.includes("ingest-"));

    for (const skill of ingestSkills) {
      expect(skill.content).toContain("raw/");
    }
  });

  it("all ingest skills include comment ingestion instructions", () => {
    const backends: BackendConfig[] = [
      { type: "github" },
      { type: "asana" },
      { type: "jira" },
    ];
    const ingestSkills = generateBackendSkills(backends)
      .filter((s) => s.path.includes("ingest-"));

    for (const skill of ingestSkills) {
      expect(skill.content).toContain("comment");
      expect(skill.content).toContain("timestamp");
      expect(skill.content).toContain("author");
    }
  });

  it("all ingest skills include prerequisites section with credential safety", () => {
    const backends: BackendConfig[] = [
      { type: "github" },
      { type: "asana" },
      { type: "jira" },
    ];
    const ingestSkills = generateBackendSkills(backends)
      .filter((s) => s.path.includes("ingest-"));

    for (const skill of ingestSkills) {
      expect(skill.content).toContain("## Prerequisites");
      expect(skill.content).toContain("@references/backend-setup.md");
      expect(skill.content).toContain("do NOT ask for credentials");
    }
  });

  it("ingest-jira skill recovers inline via list+set on missing project_key", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/skills/ingest-jira/SKILL.md")!;

    expect(ingest.content).toMatch(/No project specified and no project_key/i);
    expect(ingest.content).toContain("rubber-ducky backend configure jira --list --json");
    expect(ingest.content).toContain("--project-key <KEY>");
    expect(ingest.content).toMatch(/do not ask the user to look it up/i);
  });

  it("ingest-asana skill recovers inline via list+set on missing project_gid", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "123" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/skills/ingest-asana/SKILL.md")!;

    expect(ingest.content).toMatch(/No ref provided and no default project configured/i);
    expect(ingest.content).toContain("rubber-ducky backend configure asana --list --json");
    expect(ingest.content).toContain("--project-gid <GID>");
    expect(ingest.content).toMatch(/do not ask the user to look it up/i);
  });

});

describe("generateClaudeMd natural-language triggers", () => {
  it("instructs the agent to dispatch good-morning greetings directly", () => {
    const content = generateClaudeMd({ name: "W", purpose: "P" });

    expect(content).toContain("/good-morning");
    expect(content).toContain("do not ask for confirmation");
  });

  it("instructs the agent to dispatch wrap-up triggers directly", () => {
    const content = generateClaudeMd({ name: "W", purpose: "P" });

    expect(content).toContain("/wrap-up");
    expect(content).toContain("eod");
  });
});

describe("generateReferenceFiles", () => {
  it("returns universal files when no backends provided", () => {
    const refs = generateReferenceFiles();
    const paths = refs.map((r) => r.path);

    expect(paths).toContain("references/frontmatter-templates.md");
    expect(paths).toContain("references/when-to-use-cli.md");
    expect(paths).toHaveLength(2);
  });

  it("returns universal files for empty backends array", () => {
    const refs = generateReferenceFiles([]);
    const paths = refs.map((r) => r.path);

    expect(paths).toContain("references/frontmatter-templates.md");
    expect(paths).toContain("references/when-to-use-cli.md");
    expect(paths).toHaveLength(2);
  });

  it("includes github ticket template and backend-setup when github backend configured", () => {
    const backends: BackendConfig[] = [{ type: "github" }];
    const refs = generateReferenceFiles(backends);
    const paths = refs.map((r) => r.path);

    expect(paths).toContain("references/github-ticket-template.md");
    expect(paths).toContain("references/backend-setup.md");
    expect(paths).not.toContain("references/jira-ticket-template.md");
    expect(paths).not.toContain("references/asana-ticket-template.md");
  });

  it("includes jira ticket template and backend-setup when jira backend configured", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://example.atlassian.net" },
    ];
    const refs = generateReferenceFiles(backends);
    const paths = refs.map((r) => r.path);

    expect(paths).toContain("references/jira-ticket-template.md");
    expect(paths).toContain("references/backend-setup.md");
    expect(paths).not.toContain("references/github-ticket-template.md");
    expect(paths).not.toContain("references/asana-ticket-template.md");
  });

  it("includes asana ticket template and backend-setup when asana backend configured", () => {
    const backends: BackendConfig[] = [{ type: "asana" }];
    const refs = generateReferenceFiles(backends);
    const paths = refs.map((r) => r.path);

    expect(paths).toContain("references/asana-ticket-template.md");
    expect(paths).toContain("references/backend-setup.md");
  });

  it("includes all ticket templates when all backends configured", () => {
    const backends: BackendConfig[] = [
      { type: "github" },
      { type: "jira", server_url: "https://example.atlassian.net" },
      { type: "asana" },
    ];
    const refs = generateReferenceFiles(backends);
    const paths = refs.map((r) => r.path);

    expect(paths).toHaveLength(6);
    expect(paths).toContain("references/frontmatter-templates.md");
    expect(paths).toContain("references/when-to-use-cli.md");
    expect(paths).toContain("references/backend-setup.md");
    expect(paths).toContain("references/github-ticket-template.md");
    expect(paths).toContain("references/jira-ticket-template.md");
    expect(paths).toContain("references/asana-ticket-template.md");
  });

  it("frontmatter templates reference contains all three page types", () => {
    const refs = generateReferenceFiles();
    const fm = refs.find((r) => r.path === "references/frontmatter-templates.md")!;

    expect(fm.content).toContain("## Daily page");
    expect(fm.content).toContain("## Task page");
    expect(fm.content).toContain("## Project page");
  });

  it("frontmatter templates reference contains status vocabulary", () => {
    const refs = generateReferenceFiles();
    const fm = refs.find((r) => r.path === "references/frontmatter-templates.md")!;

    expect(fm.content).toContain("## Valid statuses");
    expect(fm.content).toContain("backlog");
    expect(fm.content).toContain("in-progress");
    expect(fm.content).toContain("done");
    expect(fm.content).toContain("deferred");
  });

  it("ticket templates contain field mapping tables", () => {
    const backends: BackendConfig[] = [
      { type: "github" },
      { type: "jira", server_url: "https://example.atlassian.net" },
      { type: "asana" },
    ];
    const refs = generateReferenceFiles(backends);

    for (const name of ["github", "jira", "asana"]) {
      const ref = refs.find((r) => r.path === `references/${name}-ticket-template.md`)!;
      expect(ref.content).toContain("Field mapping");
      expect(ref.content).toContain("Status mapping");
    }
  });

  it("when-to-use-cli reference contains decision guide", () => {
    const refs = generateReferenceFiles();
    const cli = refs.find((r) => r.path === "references/when-to-use-cli.md")!;

    expect(cli.content).toContain("## The rule");
    expect(cli.content).toContain("## Decision guide");
  });

  it("when-to-use-cli reference does not contain cli_mode toggle section", () => {
    const refs = generateReferenceFiles();
    const cli = refs.find((r) => r.path === "references/when-to-use-cli.md")!;

    expect(cli.content).not.toContain("cli_mode");
  });

  it("backend-setup reference includes sections for each configured backend", () => {
    const backends: BackendConfig[] = [
      { type: "github" },
      { type: "asana" },
      { type: "jira", server_url: "https://example.atlassian.net" },
    ];
    const refs = generateReferenceFiles(backends);
    const setup = refs.find((r) => r.path === "references/backend-setup.md")!;

    expect(setup.content).toContain("## GitHub");
    expect(setup.content).toContain("## Asana");
    expect(setup.content).toContain("## Jira");
    expect(setup.content).toContain("Never paste API tokens");
  });

  it("backend-setup reference has PAT instructions for Asana", () => {
    const backends: BackendConfig[] = [{ type: "asana" }];
    const refs = generateReferenceFiles(backends);
    const setup = refs.find((r) => r.path === "references/backend-setup.md")!;

    expect(setup.content).toContain("## Asana");
    expect(setup.content).toContain("ASANA_ACCESS_TOKEN");
    expect(setup.content).toContain("Personal Access Token");
    expect(setup.content).not.toContain("claude mcp add");
    expect(setup.content).not.toContain("## GitHub");
    expect(setup.content).not.toContain("## Jira");
  });

  it("backend-setup reference has API token instructions for Jira", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://example.atlassian.net" },
    ];
    const refs = generateReferenceFiles(backends);
    const setup = refs.find((r) => r.path === "references/backend-setup.md")!;

    expect(setup.content).toContain("## Jira");
    expect(setup.content).toContain("JIRA_API_TOKEN");
    expect(setup.content).toContain("JIRA_EMAIL");
    expect(setup.content).not.toContain("claude mcp add");
  });

  it("backend-setup reference does not include MCP server management section", () => {
    const backends: BackendConfig[] = [
      { type: "github" },
      { type: "asana" },
      { type: "jira", server_url: "https://example.atlassian.net" },
    ];
    const refs = generateReferenceFiles(backends);
    const setup = refs.find((r) => r.path === "references/backend-setup.md")!;

    expect(setup.content).not.toContain("Adding MCP servers");
    expect(setup.content).not.toContain("claude mcp add");
    expect(setup.content).not.toContain("/mcp");
  });

  it("backend-setup reference is not generated when no backends configured", () => {
    const refs = generateReferenceFiles();
    const paths = refs.map((r) => r.path);

    expect(paths).not.toContain("references/backend-setup.md");
  });
});