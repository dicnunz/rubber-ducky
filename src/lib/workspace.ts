import * as fs from "node:fs";
import * as path from "node:path";
import { parse as parseYaml, stringify as yamlStringify } from "yaml";
import {
  generateWorkspaceMd,
  generateClaudeMd,
  generateClaudeSettings,
  generateContextPageTemplates,
  generateGitignore,
  generateBackendSkills,
  generateReferenceFiles,
  VAULT_SETTINGS_TEMPLATE,
  type BackendConfig,
  type IngestScope,
  type IntakeConfig,
  type RepoLabel,
} from "./templates.js";
import { SETTINGS_FILENAME } from "./settings.js";
import { getBundledTemplates, getBundledObsidianConfig, getBundledExamples } from "./bundled-assets.js";
import { summarizeArray, type ArrayEnvelope } from "./output.js";

// User-facing content dirs that start empty. Git doesn't track empty folders,
// so scaffolded workspaces drop a `.gitkeep` in each to keep them in the repo.
const GITKEEP_DIRS = new Set([
  "wiki/daily",
  "wiki/tasks",
  "wiki/projects",
  "wiki/meetings",
  "wiki/spikes",
  "wiki/weekly",
  "wiki/repos",
  "raw",
]);

export interface WorkspaceOptions {
  name: string;
  targetDir: string;
}

export interface WorkspaceResult {
  workspacePath: string;
  filesCreated: string[];
  dirsCreated: string[];
}

/**
 * Public JSON contract for `rubber-ducky init`. The two array fields default
 * to a `{count, sample}` envelope and become full arrays under `--verbose`.
 * Mode is the discriminator — within either mode the field shape is stable.
 */
export interface WorkspaceJson {
  success: true;
  workspacePath: string;
  filesCreated: string[] | ArrayEnvelope<string>;
  dirsCreated: string[] | ArrayEnvelope<string>;
}

/**
 * Shape a `WorkspaceResult` for JSON output. Pure transformation — co-located
 * with `createWorkspace` so the source type and its on-the-wire contract
 * evolve together. CLI handler is glue: `formatOutput(workspaceResultToJson(...))`.
 */
export function workspaceResultToJson(
  result: WorkspaceResult,
  opts: { verbose?: boolean },
): WorkspaceJson {
  return {
    success: true,
    workspacePath: result.workspacePath,
    filesCreated: summarizeArray(result.filesCreated, opts),
    dirsCreated: summarizeArray(result.dirsCreated, opts),
  };
}

const DIRS = [
  "wiki/daily",
  "wiki/tasks",
  "wiki/projects",
  "wiki/meetings",
  "wiki/spikes",
  "wiki/weekly",
  "wiki/repos",
  "raw",
  "references",
  ".obsidian",
  ".rubber-ducky/transactions",
];

/**
 * Install bundled skills, backend-specific skills, reference files, and
 * Claude Code settings into a workspace directory. Called by createWorkspace.
 */
interface InstalledFiles {
  bundled: string[];
  skills: string[];
  refs: string[];
  obsidian: string[];
  examples: string[];
  settings: string;
}

function installWorkspaceFiles(targetDir: string, backends?: BackendConfig[]): InstalledFiles {
  // Bundled skills and agents (good-morning, wrap-up, grill-me, etc.)
  const bundled = getBundledTemplates();
  for (const template of bundled) {
    const templatePath = path.join(targetDir, template.relativePath);
    fs.mkdirSync(path.dirname(templatePath), { recursive: true });
    fs.writeFileSync(templatePath, template.content, "utf-8");
  }

  // Backend-specific skill files (ingest-github, ingest-asana, ingest-jira)
  const skills = generateBackendSkills(backends);
  for (const skill of skills) {
    const skillPath = path.join(targetDir, skill.path);
    fs.mkdirSync(path.dirname(skillPath), { recursive: true });
    fs.writeFileSync(skillPath, skill.content, "utf-8");
  }

  // Reference template files (frontmatter-templates, ticket templates, etc.)
  const refs = generateReferenceFiles(backends);
  for (const ref of refs) {
    const refPath = path.join(targetDir, ref.path);
    fs.mkdirSync(path.dirname(refPath), { recursive: true });
    fs.writeFileSync(refPath, ref.content, "utf-8");
  }

  // Obsidian vault config — Dataview pre-enabled with conservative defaults
  const obsidian = getBundledObsidianConfig();
  for (const cfg of obsidian) {
    const cfgPath = path.join(targetDir, cfg.relativePath);
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, cfg.content, "utf-8");
  }

  // Worked examples (walkthroughs) — read-only contributor-authored
  // walkthroughs that ship alongside wiki/, never edited by the system.
  const examples = getBundledExamples();
  for (const example of examples) {
    const examplePath = path.join(targetDir, example.relativePath);
    fs.mkdirSync(path.dirname(examplePath), { recursive: true });
    fs.writeFileSync(examplePath, example.content, "utf-8");
  }

  // Claude Code settings (permissions for CLI, git, gh, etc.)
  const settingsPath = path.join(targetDir, ".claude", "settings.json");
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, generateClaudeSettings(backends), "utf-8");

  return {
    bundled: bundled.map((t) => t.relativePath),
    skills: skills.map((s) => s.path),
    refs: refs.map((r) => r.path),
    obsidian: obsidian.map((c) => c.relativePath),
    examples: examples.map((e) => e.relativePath),
    settings: ".claude/settings.json",
  };
}

export async function createWorkspace(opts: WorkspaceOptions): Promise<WorkspaceResult> {
  const { name, targetDir } = opts;

  // Check if target exists and is non-empty
  if (fs.existsSync(targetDir)) {
    const entries = fs.readdirSync(targetDir);
    if (entries.length > 0) {
      throw new Error(
        `Directory "${targetDir}" already exists and is not empty. ` +
        `init creates a fresh workspace — choose an empty directory or remove existing content first.`
      );
    }
  }

  // Create workspace directory
  fs.mkdirSync(targetDir, { recursive: true });

  // Create subdirectories. Git doesn't track empty folders, so drop a
  // `.gitkeep` in each user-facing content dir so it survives the first commit.
  for (const dir of DIRS) {
    fs.mkdirSync(path.join(targetDir, dir), { recursive: true });
    if (GITKEEP_DIRS.has(dir)) {
      fs.writeFileSync(path.join(targetDir, dir, ".gitkeep"), "", "utf-8");
    }
  }

  const templateOpts = { name };

  // Backend-specific scaffolding (UBIQUITOUS_LANGUAGE, status-mapping,
  // .env.example, ingest skills) is no longer generated at init time — those
  // land when the user runs `/connect <integration>` from inside Claude.
  const coreFiles: Array<{ name: string; content: string }> = [
    { name: "workspace.md", content: generateWorkspaceMd(templateOpts) },
    { name: "CLAUDE.md", content: generateClaudeMd(templateOpts) },
    { name: ".gitignore", content: generateGitignore() },
    // Vault-level settings: confirm-policy, ingest controls, and any future
    // vault-level knob. Generated at init so users never see a "settings
    // missing" error and can immediately tune defaults. Inline comments in
    // the template explain each key.
    { name: SETTINGS_FILENAME, content: VAULT_SETTINGS_TEMPLATE },
  ];

  for (const file of coreFiles) {
    const filePath = path.join(targetDir, file.name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, file.content, "utf-8");
  }

  // Scaffold ongoing-context-capture pages. The `/ingest-writing` skill
  // appends to these throughout the vault's lifetime; pre-creating them
  // means the user (and the Agent) can see the schema from day one rather
  // than discovering it lazily on first paste.
  const contextPages = generateContextPageTemplates();
  for (const page of contextPages) {
    const pagePath = path.join(targetDir, page.relativePath);
    fs.mkdirSync(path.dirname(pagePath), { recursive: true });
    fs.writeFileSync(pagePath, page.content, "utf-8");
  }

  // Install bundled skills, references, and settings. No backends are
  // configured at init, so no per-backend skills get generated.
  const installed = installWorkspaceFiles(targetDir);

  return {
    workspacePath: targetDir,
    filesCreated: [
      ...coreFiles.map((f) => f.name),
      ...contextPages.map((p) => p.relativePath),
      ...installed.bundled,
      ...installed.skills,
      ...installed.refs,
      ...installed.obsidian,
      ...installed.examples,
      installed.settings,
    ],
    dirsCreated: DIRS.filter((d) => d !== ".obsidian"),
  };
}

export type { IngestScope, IntakeConfig, RepoLabel } from "./templates.js";

export interface WorkspaceConfig {
  name: string;
  /**
   * Optional. Silent `init` does not collect a purpose; only workspaces
   * created by older flows or hand-edited will have one. Consumers must
   * handle absence (don't render an empty `Purpose:` line, etc.).
   */
  purpose?: string;
  version: string;
  created: string;
  backends: BackendConfig[];
  workspaceRoot: string;
  ingest_scope?: IngestScope;
  intake?: IntakeConfig;
  repo_labels?: RepoLabel[];
}

/**
 * Walk up from startDir looking for a directory containing workspace.md.
 * Returns the absolute path of the workspace root, or null if none found.
 */
export function findWorkspaceRoot(startDir?: string): string | null {
  let current = path.resolve(startDir ?? process.cwd());

  while (true) {
    if (fs.existsSync(path.join(current, "workspace.md"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      // Reached filesystem root
      return null;
    }
    current = parent;
  }
}

/**
 * Read and parse workspace.md frontmatter from a workspace root directory.
 * Throws if workspace.md is missing or has no valid YAML frontmatter.
 */
export function loadWorkspaceConfig(workspaceRoot: string): WorkspaceConfig {
  const wsFile = path.join(workspaceRoot, "workspace.md");

  if (!fs.existsSync(wsFile)) {
    throw new Error(`workspace.md not found in "${workspaceRoot}"`);
  }

  const content = fs.readFileSync(wsFile, "utf-8");
  const match = content.match(/^---\n([\s\S]*?)\n---/);

  if (!match) {
    throw new Error(
      `Invalid workspace.md: no YAML frontmatter found in "${wsFile}"`
    );
  }

  const frontmatter = parseYaml(match[1]);

  return {
    name: frontmatter.name,
    purpose: frontmatter.purpose,
    version: frontmatter.version,
    created: frontmatter.created,
    backends: frontmatter.backends ?? [],
    workspaceRoot,
    ingest_scope: frontmatter.ingest_scope,
    intake: frontmatter.intake,
    repo_labels: frontmatter.repo_labels,
  };
}

/**
 * Default ticket-reference regex per backend type, used when a backend doesn't
 * declare its own `ref_pattern`. Returns null if there's no sensible default
 * (e.g. Asana, where refs are workspace-specific identifier fields).
 */
export function defaultRefPatternForBackend(
  backendType: BackendConfig["type"]
): string | null {
  switch (backendType) {
    case "jira":
      return "[A-Z][A-Z0-9_]+-\\d+";
    case "github":
      return "[a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+#\\d+";
    case "asana":
      return null;
    default:
      return null;
  }
}

/**
 * Resolve the ref pattern for a backend: explicit config wins, falls back to default.
 */
export function refPatternForBackend(backend: BackendConfig): string | null {
  return backend.ref_pattern ?? defaultRefPatternForBackend(backend.type);
}

/**
 * Update specific fields on a backend entry in workspace.md.
 * Merges `fields` into the first backend matching `backendType`,
 * preserving existing fields and the markdown body.
 */
export function updateWorkspaceBackend(
  workspaceRoot: string,
  backendType: string,
  fields: Record<string, unknown>,
): void {
  const wsFile = path.join(workspaceRoot, "workspace.md");
  const content = fs.readFileSync(wsFile, "utf-8");
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
  if (!fmMatch) {
    throw new Error(`Invalid workspace.md: no YAML frontmatter found`);
  }

  const body = content.slice(fmMatch[0].length);
  const frontmatter = parseYaml(fmMatch[1]);
  const backends: Record<string, unknown>[] = frontmatter.backends ?? [];

  const idx = backends.findIndex(
    (b) => b.type === backendType
  );
  if (idx === -1) {
    throw new Error(`No ${backendType} backend found in workspace.md`);
  }

  backends[idx] = { ...backends[idx], ...fields };
  frontmatter.backends = backends;

  const newFrontmatter = yamlStringify(frontmatter).trimEnd();
  fs.writeFileSync(wsFile, `---\n${newFrontmatter}\n---${body}`, "utf-8");
}

/**
 * Field-update payload for `updateWorkspaceIntake`. `null` is a sentinel for
 * "delete this field" — distinct from "leave unchanged" (omit the key) and
 * from a regular value set. `IntakeConfig`'s literal unions don't admit
 * `null`, so the deletion sentinel has to live in the input type explicitly
 * rather than being smuggled in via casts.
 */
export type IntakeUpdate = {
  [K in keyof IntakeConfig]?: IntakeConfig[K] | null;
};

/**
 * Merge fields into `workspace.md`'s `intake:` block, creating it if absent.
 * Used by `/new-ticket` on first run to persist the user's answers to the
 * "where do new tickets go?" setup questions so subsequent runs are silent.
 *
 * Setting a field to `null` removes it from the block (e.g., to clear an
 * earlier `mirror_to` after the user reconfigures intake).
 */
export function updateWorkspaceIntake(
  workspaceRoot: string,
  fields: IntakeUpdate,
): void {
  const wsFile = path.join(workspaceRoot, "workspace.md");
  const content = fs.readFileSync(wsFile, "utf-8");
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
  if (!fmMatch) {
    throw new Error(`Invalid workspace.md: no YAML frontmatter found`);
  }

  const body = content.slice(fmMatch[0].length);
  const frontmatter = parseYaml(fmMatch[1]);

  const existing: Record<string, unknown> = (frontmatter.intake as Record<string, unknown>) ?? {};
  const merged: Record<string, unknown> = { ...existing };
  for (const [k, v] of Object.entries(fields)) {
    if (v === null || v === undefined) {
      delete merged[k];
    } else {
      merged[k] = v;
    }
  }

  frontmatter.intake = merged;

  const newFrontmatter = yamlStringify(frontmatter).trimEnd();
  fs.writeFileSync(wsFile, `---\n${newFrontmatter}\n---${body}`, "utf-8");
}
