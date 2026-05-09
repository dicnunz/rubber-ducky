import { describe, it, expect } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  generateWorkspaceMd,
  generateClaudeMd,
  generateUbiquitousLanguageMd,
  generateStatusMappingMd,
  generateBackendSkills,
  generateReferenceFiles,
  type BackendConfig,
  type VocabularyOptions,
} from "../lib/templates.js";
import { parseStatusMapping } from "../lib/status-mapping.js";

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

  it("includes empty backends array when no backends provided", () => {
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing" });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends).toEqual([]);
  });

  it("includes backend configs in frontmatter when provided", () => {
    const backends: BackendConfig[] = [
      { type: "github", mcp_server: "github" },
      { type: "jira", server_url: "https://myorg.atlassian.net", project_key: "PROJ" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends).toHaveLength(2);
    expect(frontmatter.backends[0].type).toBe("github");
    expect(frontmatter.backends[0].mcp_server).toBe("github");
    expect(frontmatter.backends[1].type).toBe("jira");
    expect(frontmatter.backends[1]).not.toHaveProperty("mcp_server");
    expect(frontmatter.backends[1].server_url).toBe("https://myorg.atlassian.net");
    expect(frontmatter.backends[1].project_key).toBe("PROJ");
  });

  it("includes asana backend config in frontmatter", () => {
    const backends: BackendConfig[] = [
      { type: "asana", mcp_server: "asana", workspace_id: "12345" },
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

  it("does not include mcp_server for new Asana backends", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends[0]).not.toHaveProperty("mcp_server");
  });

  it("does not include mcp_server for new Jira backends", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net", project_key: "PROJ" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends[0]).not.toHaveProperty("mcp_server");
  });

  it("tolerates existing mcp_server field for Asana backends", () => {
    const backends: BackendConfig[] = [
      { type: "asana", mcp_server: "asana", workspace_id: "12345" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    // Should still work — the field is tolerated but not emitted for Asana/Jira
    expect(frontmatter.backends[0].type).toBe("asana");
  });

  it("still includes mcp_server for GitHub backends", () => {
    const backends: BackendConfig[] = [
      { type: "github", mcp_server: "github" },
    ];
    const content = generateWorkspaceMd({ name: "Test", purpose: "Testing", backends });
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    const frontmatter = parseYaml(match![1]);

    expect(frontmatter.backends[0].mcp_server).toBe("github");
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
      { type: "asana", mcp_server: "asana", workspace_id: "12345", project_gid: "67890", identifier_field: "RINGO" },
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

describe("generateVoiceMd", () => {
  it("produces a non-empty markdown template", async () => {
    const { generateVoiceMd } = await import("../lib/templates.js");
    const content = generateVoiceMd();

    expect(content).toContain("# Voice Profile");
    expect(content).toContain("## Tone");
    expect(content).toContain("## Audience assumptions");
    expect(content).toContain("## Formatting preferences");
    expect(content).toContain("## Word choices to prefer");
    expect(content).toContain("## Word choices to avoid");
    expect(content).toContain("## Examples");
  });
});

describe("generateClaudeMd", () => {
  it("includes workspace identity", () => {
    const content = generateClaudeMd({ name: "Dev Log", purpose: "Daily tracking" });

    expect(content).toContain("Dev Log");
    expect(content).toContain("Daily tracking");
  });

  it("references UBIQUITOUS_LANGUAGE.md", () => {
    const content = generateClaudeMd({ name: "Test", purpose: "Testing" });

    expect(content).toContain("@UBIQUITOUS_LANGUAGE.md");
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
      backends: [{ type: "github", mcp_server: "github" }],
    });

    expect(content).toContain("Configured backends: github");
    expect(content).toContain("rubber-ducky backend check");
  });

  it("includes credential safety guardrail when backends configured", () => {
    const content = generateClaudeMd({
      name: "Test",
      purpose: "Testing",
      backends: [{ type: "asana", mcp_server: "asana" }],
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

describe("generateUbiquitousLanguageMd", () => {
  it("has a title", () => {
    const content = generateUbiquitousLanguageMd();

    expect(content).toContain("# Ubiquitous Language");
  });

  it("includes placeholder sections for terms", () => {
    const content = generateUbiquitousLanguageMd();

    // Should have some structure for adding terms
    expect(content).toContain("##");
  });

  it("always includes status vocabulary", () => {
    const content = generateUbiquitousLanguageMd();

    expect(content).toContain("backlog");
    expect(content).toContain("to-do");
    expect(content).toContain("in-progress");
    expect(content).toContain("in-review");
    expect(content).toContain("pending");
    expect(content).toContain("blocked");
    expect(content).toContain("done");
    expect(content).toContain("deferred");
  });

  it("includes status vocabulary even when custom vocabulary is provided", () => {
    const vocabulary: VocabularyOptions = {
      brands: ["Acme"],
      teams: ["Frontend"],
      labels: ["urgent"],
    };
    const content = generateUbiquitousLanguageMd(vocabulary);

    expect(content).toContain("backlog");
    expect(content).toContain("done");
    expect(content).toContain("deferred");
  });

  it("includes brands section when brands are provided", () => {
    const vocabulary: VocabularyOptions = {
      brands: ["Acme Corp", "Widget Co"],
    };
    const content = generateUbiquitousLanguageMd(vocabulary);

    expect(content).toContain("## Brands");
    expect(content).toContain("Acme Corp");
    expect(content).toContain("Widget Co");
  });

  it("includes teams section when teams are provided", () => {
    const vocabulary: VocabularyOptions = {
      teams: ["Frontend", "Backend", "DevOps"],
    };
    const content = generateUbiquitousLanguageMd(vocabulary);

    expect(content).toContain("## Teams");
    expect(content).toContain("Frontend");
    expect(content).toContain("Backend");
    expect(content).toContain("DevOps");
  });

  it("includes labels section when labels are provided", () => {
    const vocabulary: VocabularyOptions = {
      labels: ["urgent", "bug", "feature"],
    };
    const content = generateUbiquitousLanguageMd(vocabulary);

    expect(content).toContain("## Labels");
    expect(content).toContain("urgent");
    expect(content).toContain("bug");
    expect(content).toContain("feature");
  });

  it("retains the 9-section structure even when sections are empty", () => {
    const vocabulary: VocabularyOptions = {
      brands: ["Acme"],
      teams: [],
      labels: [],
    };
    const content = generateUbiquitousLanguageMd(vocabulary);

    expect(content).toContain("## Brands");
    // Teams is optional and only appears when explicitly populated
    expect(content).not.toContain("## Teams");
    // Labels stays in the template even when empty so users see where to add tags
    expect(content).toContain("## Labels");
  });

  it("renders vocabulary terms as table rows", () => {
    const vocabulary: VocabularyOptions = {
      brands: ["Acme Corp"],
    };
    const content = generateUbiquitousLanguageMd(vocabulary);

    // Brands should be in a markdown table
    expect(content).toMatch(/\|\s*Acme Corp\s*\|/);
  });

  it("produces valid output with no vocabulary provided", () => {
    const content = generateUbiquitousLanguageMd();

    expect(content).toContain("# Ubiquitous Language");
    expect(content).toContain("## Statuses");
    expect(content).toContain("## Custom terms");
  });
});

describe("generateBackendSkills", () => {
  it("returns empty array when no backends provided", () => {
    expect(generateBackendSkills()).toEqual([]);
    expect(generateBackendSkills([])).toEqual([]);
  });

  it("generates ingest-asana and get-setup skills when asana backend is configured", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345" },
    ];
    const skills = generateBackendSkills(backends);
    const paths = skills.map((s) => s.path);

    expect(skills).toHaveLength(2);
    expect(paths).toContain(".claude/commands/ingest-asana.md");
    expect(paths).toContain(".claude/commands/get-setup.md");
    const ingest = skills.find((s) => s.path === ".claude/commands/ingest-asana.md")!;
    expect(ingest.content).toContain("Ingest Asana Task");
    expect(ingest.content).toContain("/ingest-asana");
    expect(ingest.content).toContain("rubber-ducky backend check asana");
    expect(ingest.content).toContain("rubber-ducky ingest asana");
    expect(ingest.content).toContain("--json");
    expect(ingest.content).not.toContain("Asana MCP server");
  });

  it("asana ingest skill includes vocabulary-aware tagging post-ingest", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/commands/ingest-asana.md")!;

    expect(ingest.content).toContain("UBIQUITOUS_LANGUAGE.md");
    expect(ingest.content).toContain("tags");
  });

  it("asana ingest skill includes bulk ingest with project and section refs", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/commands/ingest-asana.md")!;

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

  it("generates ingest-github and get-setup skills when github backend is configured", () => {
    const backends: BackendConfig[] = [
      { type: "github", mcp_server: "github" },
    ];
    const skills = generateBackendSkills(backends);
    const paths = skills.map((s) => s.path);

    expect(skills).toHaveLength(2);
    expect(paths).toContain(".claude/commands/ingest-github.md");
    expect(paths).toContain(".claude/commands/get-setup.md");
    const ingest = skills.find((s) => s.path === ".claude/commands/ingest-github.md")!;
    expect(ingest.content).toContain("Ingest GitHub");
    expect(ingest.content).toContain("/ingest-github");
    expect(ingest.content).toContain("rubber-ducky backend check github");
    expect(ingest.content).toContain("issue");
    expect(ingest.content).toContain("PR");
  });

  it("generates ingest-jira and get-setup skills when jira backend is configured", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net", project_key: "GEORGE" },
    ];
    const skills = generateBackendSkills(backends);
    const paths = skills.map((s) => s.path);

    expect(skills).toHaveLength(2);
    expect(paths).toContain(".claude/commands/ingest-jira.md");
    expect(paths).toContain(".claude/commands/get-setup.md");
    const ingest = skills.find((s) => s.path === ".claude/commands/ingest-jira.md")!;
    expect(ingest.content).toContain("Ingest Jira");
    expect(ingest.content).toContain("/ingest-jira");
    expect(ingest.content).toContain("rubber-ducky backend check jira");
    expect(ingest.content).toContain("rubber-ducky ingest jira");
    expect(ingest.content).toContain("--json");
    expect(ingest.content).not.toContain("Atlassian Remote MCP server");
  });

  it("jira ingest skill includes vocabulary-aware tagging post-ingest", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net", project_key: "GEORGE" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/commands/ingest-jira.md")!;

    expect(ingest.content).toContain("UBIQUITOUS_LANGUAGE.md");
    expect(ingest.content).toContain("tags");
  });

  it("jira ingest skill includes bulk and scope options", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net", project_key: "GEORGE" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/commands/ingest-jira.md")!;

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

  it("generates ingest skills and get-setup for all three backends", () => {
    const backends: BackendConfig[] = [
      { type: "github", mcp_server: "github" },
      { type: "asana" },
      { type: "jira" },
    ];
    const skills = generateBackendSkills(backends);

    expect(skills).toHaveLength(4);
    const paths = skills.map((s) => s.path);
    expect(paths).toContain(".claude/commands/ingest-github.md");
    expect(paths).toContain(".claude/commands/ingest-asana.md");
    expect(paths).toContain(".claude/commands/ingest-jira.md");
    expect(paths).toContain(".claude/commands/get-setup.md");
  });

  it("all ingest skills include vocabulary scanning instructions", () => {
    const backends: BackendConfig[] = [
      { type: "github", mcp_server: "github" },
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
      { type: "github", mcp_server: "github" },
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
      { type: "github", mcp_server: "github" },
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
      { type: "github", mcp_server: "github" },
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

  it("get-setup skill uses PAT/API token instructions instead of MCP for Asana/Jira", () => {
    const backends: BackendConfig[] = [
      { type: "github", mcp_server: "github" },
      { type: "asana" },
      { type: "jira", server_url: "https://myorg.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).toContain("# Get Setup");
    expect(setup.content).toContain("rubber-ducky backend check github");
    expect(setup.content).toContain("rubber-ducky backend check asana");
    expect(setup.content).toContain("rubber-ducky backend check jira");
    expect(setup.content).toContain("gh auth login");
    // Asana uses PAT, not MCP OAuth
    expect(setup.content).toContain("ASANA_ACCESS_TOKEN");
    expect(setup.content).toContain("Personal Access Token");
    expect(setup.content).not.toContain("mcp.asana.com");
    expect(setup.content).not.toContain("/mcp");
    expect(setup.content).not.toContain("claude mcp add --transport sse asana");
    // Jira uses API token, not MCP OAuth
    expect(setup.content).toContain("JIRA_EMAIL");
    expect(setup.content).toContain("JIRA_API_TOKEN");
    expect(setup.content).not.toContain("mcp.atlassian.com");
    expect(setup.content).not.toContain("claude mcp add --transport sse atlassian-remote");
    expect(setup.content).toContain("Never ask the user to paste API tokens");
  });

  it("get-setup skill includes jira server URL when configured", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).toContain("https://myorg.atlassian.net");
  });

  it("get-setup skill for asana-only workspace guides PAT creation", () => {
    const backends: BackendConfig[] = [
      { type: "asana", mcp_server: "asana" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).toContain("Personal Access Token");
    expect(setup.content).toContain("ASANA_ACCESS_TOKEN");
    expect(setup.content).toContain("rubber-ducky backend check asana");
    expect(setup.content).toContain("environment variable");
    expect(setup.content).not.toContain("OAuth");
    expect(setup.content).not.toContain("MCP server");
  });

  it("get-setup skill for jira-only workspace guides API token creation", () => {
    const backends: BackendConfig[] = [
      { type: "jira", mcp_server: "atlassian-remote", server_url: "https://example.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).toContain("API token");
    expect(setup.content).toContain("JIRA_EMAIL");
    expect(setup.content).toContain("JIRA_API_TOKEN");
    expect(setup.content).toContain("rubber-ducky backend check jira");
    expect(setup.content).toContain("environment variable");
    expect(setup.content).not.toContain("OAuth");
    expect(setup.content).not.toContain("MCP server");
  });

  it("get-setup skill instructs Claude to run configure-naming after Asana credential verification", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345", project_gid: "67890" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).toContain("rubber-ducky asana configure-naming");
  });

  it("get-setup skill does not mention configure-naming for non-Asana backends", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).not.toContain("configure-naming");
  });

  it("get-setup skill mentions re-running init for discovery when config incomplete", () => {
    const backends: BackendConfig[] = [
      { type: "asana", mcp_server: "asana" },
      { type: "jira", mcp_server: "atlassian-remote", server_url: "https://example.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).toContain("rubber-ducky init");
    expect(setup.content).toContain("auto-discover");
  });

  it("get-setup skill runs backend configure non-interactively before ingest", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345", project_gid: "67890" },
      { type: "jira", server_url: "https://myorg.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).toContain("Step 4 — Ensure each backend has a default project");
    // Non-interactive flow — Bash tool can't render clack prompts.
    expect(setup.content).toContain("rubber-ducky backend configure <type> --list --json");
    expect(setup.content).toContain("--project-key <KEY>");
    expect(setup.content).toContain("--project-gid <GID>");
    // Explanation blurbs for URL patterns still present as a fallback.
    expect(setup.content).toContain("/browse/");
    expect(setup.content).toContain("app.asana.com/0/");
  });

  it("get-setup skill handles multiple backends one at a time in both configure and ingest", () => {
    const backends: BackendConfig[] = [
      { type: "asana" },
      { type: "jira", server_url: "https://myorg.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    // Step 4 must instruct the agent to do configure one backend at a time,
    // not fetch all lists up front and ask a combined question.
    expect(setup.content).toMatch(/one at a time/i);
    expect(setup.content).toMatch(/do \*\*not\*\* fetch both lists up front/i);

    // Step 5 must instruct the agent to ask per-backend for ingest, too.
    expect(setup.content).toMatch(/ask per backend — not one grouped question/i);
  });

  it("get-setup skill offers initial ingest for asana and jira backends", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345", project_gid: "67890" },
      { type: "jira", server_url: "https://myorg.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).toContain("Step 5 — Offer initial ingest");
    expect(setup.content).toContain("rubber-ducky ingest asana --mine --json");
    expect(setup.content).toContain("rubber-ducky ingest jira --mine --json");
    // --mine is the safe default; --all is only mentioned in a do-not warning
    expect(setup.content).toMatch(/do \*\*not\*\* pass `--all`/i);
  });

  it("get-setup skill offers github ingest via /ingest-github when github backend present", () => {
    const backends: BackendConfig[] = [{ type: "github" }];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).toContain("Step 5 — Offer initial ingest");
    expect(setup.content).toContain("/ingest-github");
  });

  it("get-setup skill omits the Step 4 default-project flow for github-only setups but still surfaces the github repo configure command", () => {
    // GitHub doesn't have a single "default project" — but it does have a
    // tracked-repos list managed via `backend configure github --add-repo`.
    const backends: BackendConfig[] = [{ type: "github" }];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    expect(setup.content).not.toContain("Step 4 — Ensure each backend has a default project");
    expect(setup.content).toContain("rubber-ducky backend configure github --add-repo");
  });

  it("ingest-jira skill recovers inline via list+set on missing project_key", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://myorg.atlassian.net" },
    ];
    const skills = generateBackendSkills(backends);
    const ingest = skills.find((s) => s.path === ".claude/commands/ingest-jira.md")!;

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
    const ingest = skills.find((s) => s.path === ".claude/commands/ingest-asana.md")!;

    expect(ingest.content).toMatch(/No ref provided and no default project configured/i);
    expect(ingest.content).toContain("rubber-ducky backend configure asana --list --json");
    expect(ingest.content).toContain("--project-gid <GID>");
    expect(ingest.content).toMatch(/do not ask the user to look it up/i);
  });

  it("get-setup skill instructs Claude to check for custom ID fields before setting naming defaults", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345", project_gid: "67890" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    // The template should reference id_fields so Claude checks the configure response
    expect(setup.content).toContain("id_fields");
    // Should instruct to ask the user about custom ID fields when detected
    expect(setup.content).toMatch(/custom.*ID.*field/i);
    // Should instruct to use --naming-source identifier when user picks an ID field
    expect(setup.content).toContain("--naming-source identifier");
    expect(setup.content).toContain("--identifier-field");
  });

  it("get-setup skill defaults to title naming silently when no custom ID fields found", () => {
    const backends: BackendConfig[] = [
      { type: "asana", workspace_id: "12345", project_gid: "67890" },
    ];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md")!;

    // Should still mention title + lower as the default when no ID fields
    expect(setup.content).toContain("--naming-source title");
    expect(setup.content).toContain("--naming-case lower");
  });

  it("get-setup skill skips ingest step when no ingestable backends are configured", () => {
    const backends: BackendConfig[] = [];
    const skills = generateBackendSkills(backends);
    const setup = skills.find((s) => s.path === ".claude/commands/get-setup.md");

    // No backends at all means no get-setup skill is generated.
    expect(setup).toBeUndefined();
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

describe("generateStatusMappingMd", () => {
  it("includes type: config frontmatter", () => {
    const content = generateStatusMappingMd();
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    expect(match).not.toBeNull();
    const frontmatter = parseYaml(match![1]);
    expect(frontmatter.type).toBe("config");
  });

  it("includes Jira section when Jira backend is configured", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://x.atlassian.net" },
    ];
    const content = generateStatusMappingMd(backends);
    expect(content).toContain("## Jira → wiki");
    expect(content).toContain("`In Progress` → `in-progress`");
    expect(content).not.toContain("## Asana → wiki");
  });

  it("includes Asana section when Asana backend is configured", () => {
    const backends: BackendConfig[] = [{ type: "asana" }];
    const content = generateStatusMappingMd(backends);
    expect(content).toContain("## Asana → wiki");
    expect(content).toContain("`In Progress` → `in-progress`");
    expect(content).not.toContain("## Jira → wiki");
  });

  it("includes both sections when both backends are configured", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://x.atlassian.net" },
      { type: "asana" },
    ];
    const content = generateStatusMappingMd(backends);
    expect(content).toContain("## Jira → wiki");
    expect(content).toContain("## Asana → wiki");
  });

  it("includes no backend sections when no backends are configured", () => {
    const content = generateStatusMappingMd();
    expect(content).not.toContain("## Jira → wiki");
    expect(content).not.toContain("## Asana → wiki");
  });

  it("always includes Wiki vocabulary section", () => {
    const content = generateStatusMappingMd();
    expect(content).toContain("## Wiki vocabulary");
    expect(content).toContain("UBIQUITOUS_LANGUAGE");
  });

  it("is parseable by the status-mapping parser", () => {
    const backends: BackendConfig[] = [
      { type: "jira", server_url: "https://x.atlassian.net" },
      { type: "asana" },
    ];
    const content = generateStatusMappingMd(backends);
    const mapping = parseStatusMapping(content);
    expect(mapping.jira["in progress"]).toBe("in-progress");
    expect(mapping.asana["done"]).toBe("done");
  });
});
