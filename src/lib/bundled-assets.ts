import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { generateReferenceFiles } from "./templates.js";
import { loadWorkspaceConfig } from "./workspace.js";

export interface BundledTemplate {
  relativePath: string;
  content: string;
  description: string;
}

/** Scope determines where a bundled skill installs. Default is workspace. */
export type SkillScope = "workspace" | "repo";

/**
 * Walk every markdown file under a directory and return paths relative to
 * the directory root, posix-style. Used by the bundled-skill and bundled-agent
 * loaders so adding a sibling file to a skill directory (a template, an
 * example, a project-conventions stub) makes it ship automatically — no
 * code change required when a skill grows past its single SKILL.md.
 */
function walkMarkdown(root: string): string[] {
  const out: string[] = [];
  const stack: string[] = [""];
  while (stack.length > 0) {
    const rel = stack.pop()!;
    const abs = path.join(root, rel);
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        stack.push(child);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        out.push(child);
      }
    }
  }
  return out.sort();
}

/**
 * Parse the YAML frontmatter at the top of a markdown file and return its
 * `description` field. Throws if the file has no frontmatter or no
 * description — every bundled SKILL.md / agent .md is required to carry
 * both, so a missing one is a packaging bug we want to surface loudly.
 */
function readFrontmatterDescription(source: string, content: string): string {
  const match = content.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) {
    throw new Error(`Missing YAML frontmatter in ${source}`);
  }
  const meta = YAML.parse(match[1]) as { description?: string } | null;
  if (!meta || typeof meta.description !== "string" || meta.description.length === 0) {
    throw new Error(`Missing \`description\` field in ${source} frontmatter`);
  }
  return meta.description;
}

/**
 * Parse the YAML frontmatter at the top of a SKILL.md file and return the
 * fields rubber-ducky cares about: `description` (required) and `scope`
 * (optional, defaults to `workspace`). Throws on missing frontmatter,
 * missing description, or an unknown scope value — these are packaging
 * bugs we want to surface at load time.
 */
function readSkillFrontmatter(
  source: string,
  content: string,
): { description: string; scope: SkillScope } {
  const match = content.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) {
    throw new Error(`Missing YAML frontmatter in ${source}`);
  }
  const meta = YAML.parse(match[1]) as
    | { description?: string; scope?: string }
    | null;
  if (
    !meta ||
    typeof meta.description !== "string" ||
    meta.description.length === 0
  ) {
    throw new Error(`Missing \`description\` field in ${source} frontmatter`);
  }
  const rawScope = meta.scope;
  let scope: SkillScope;
  if (rawScope === undefined || rawScope === "workspace") {
    scope = "workspace";
  } else if (rawScope === "repo") {
    scope = "repo";
  } else {
    throw new Error(
      `Unknown \`scope\` value in ${source} frontmatter: ${JSON.stringify(rawScope)} (expected "workspace" or "repo")`,
    );
  }
  return { description: meta.description, scope };
}

/**
 * Resolve an on-disk directory shipped alongside the compiled CLI. The build
 * copies `src/<name>/` into `dist/<name>/` (see package.json `build` script)
 * so `../<name>` relative to *this* loader file resolves correctly under
 * both `tsc`-compiled output and `tsx`-driven dev/test runs. Used by the
 * skills, agents, and examples loaders.
 */
function bundledDir(name: string): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", name);
}

/**
 * Internal: scan `src/skills/` once and group every skill by scope. Each
 * skill's directory ships as a unit — its `SKILL.md` carries the frontmatter
 * (description + optional `scope`), and any sibling markdown files
 * (templates, examples, project-convention stubs) ship alongside it. Sibling
 * files inherit the scope of their skill since they're co-located on disk.
 *
 * Returns:
 * - `workspace[]` — files for skills with `scope: workspace` (default),
 *   shaped as `BundledTemplate[]` with `relativePath` rooted at
 *   `.claude/skills/<name>/...`.
 * - `repo[]`      — files for skills with `scope: repo`, shaped the same
 *   way but with `relativePath` rooted at `.claude/skills/<name>/...`
 *   *without* a workspace/repos prefix. The caller fans these into per-repo
 *   paths once it knows the repo list (see `getBundledRepoSkills`).
 * - `repoSkillNames` — the set of repo-scoped skill names, used for the
 *   cross-scope name-collision check.
 */
function readBundledSkillsBySource(): {
  workspace: BundledTemplate[];
  repo: BundledTemplate[];
  repoSkillNames: Set<string>;
} {
  const dir = bundledDir("skills");
  const workspace: BundledTemplate[] = [];
  const repo: BundledTemplate[] = [];
  const skillScopes = new Map<string, SkillScope>();
  if (!fs.existsSync(dir)) {
    return { workspace, repo, repoSkillNames: new Set() };
  }

  // First pass: resolve each skill's scope from its SKILL.md frontmatter.
  const allFiles = walkMarkdown(dir);
  for (const rel of allFiles) {
    const base = rel.split("/").pop()!;
    if (base !== "SKILL.md") continue;
    const skillName = rel.split("/")[0];
    const content = fs.readFileSync(path.join(dir, rel), "utf-8");
    const { scope } = readSkillFrontmatter(`src/skills/${rel}`, content);
    if (skillScopes.has(skillName)) {
      throw new Error(
        `Duplicate skill directory in src/skills/: ${skillName}`,
      );
    }
    skillScopes.set(skillName, scope);
  }

  // Second pass: emit every file under each skill into the matching bucket.
  for (const rel of allFiles) {
    const skillName = rel.split("/")[0];
    const scope = skillScopes.get(skillName);
    if (!scope) {
      throw new Error(
        `src/skills/${rel} has no sibling SKILL.md — every file under src/skills/<name>/ must belong to a skill whose SKILL.md declares the scope.`,
      );
    }
    const content = fs.readFileSync(path.join(dir, rel), "utf-8");
    const base = rel.split("/").pop()!;
    const description =
      base === "SKILL.md"
        ? readSkillFrontmatter(`src/skills/${rel}`, content).description
        : `Resource for ${skillName} skill — ${base}`;
    const template: BundledTemplate = {
      relativePath: path.posix.join(".claude/skills", rel),
      content,
      description,
    };
    (scope === "workspace" ? workspace : repo).push(template);
  }

  const repoSkillNames = new Set<string>();
  for (const [name, scope] of skillScopes) {
    if (scope === "repo") repoSkillNames.add(name);
  }
  return { workspace, repo, repoSkillNames };
}

/**
 * Workspace-scoped skills bundled with the current CLI version. Every
 * directory under `src/skills/` whose `SKILL.md` has `scope: workspace`
 * (the default) becomes a skill installed at `.claude/skills/<name>/`.
 * Repo-scoped skills are filtered out here — they're emitted instead by
 * `getBundledRepoSkills`, which needs the workspace path to fan them
 * into each repo under `repos/`.
 */
export function getBundledSkills(): BundledTemplate[] {
  return readBundledSkillsBySource().workspace;
}

/**
 * Repo-scoped skills, fanned out across every repo found under
 * `<workspacePath>/repos/`. Each `src/skills/<name>/` directory whose
 * `SKILL.md` declares `scope: repo` becomes N templates — one per repo —
 * with `relativePath` = `repos/<repo>/.claude/skills/<name>/...`. Sibling
 * markdown files inside the skill directory tag along.
 *
 * Returns an empty list when `<workspacePath>/repos/` is absent or contains
 * no directories. The "directory under repos/" is the entire contract —
 * we don't check for a `.git` folder or anything else. A workspace without
 * repos simply doesn't ship the engineering surface.
 */
export function getBundledRepoSkills(workspacePath: string): BundledTemplate[] {
  const { repo } = readBundledSkillsBySource();
  if (repo.length === 0) return [];

  const reposDir = path.join(workspacePath, "repos");
  if (!fs.existsSync(reposDir)) return [];

  const repoNames = fs
    .readdirSync(reposDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();
  if (repoNames.length === 0) return [];

  const out: BundledTemplate[] = [];
  for (const repoName of repoNames) {
    for (const tmpl of repo) {
      out.push({
        relativePath: path.posix.join("repos", repoName, tmpl.relativePath),
        content: tmpl.content,
        description: `${tmpl.description} (repos/${repoName})`,
      });
    }
  }
  return out;
}

/**
 * Agents bundled with the current CLI version. Flat layout: one markdown
 * file per agent under `src/agents/`, each shipped to
 * `.claude/agents/<name>.md` in the workspace. Claude Code does not
 * support directory-based agents today, so we keep agents flat.
 */
export function getBundledAgents(): BundledTemplate[] {
  const dir = bundledDir("agents");
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  return files.map((file) => {
    const content = fs.readFileSync(path.join(dir, file), "utf-8");
    return {
      relativePath: path.posix.join(".claude/agents", file),
      content,
      description: readFrontmatterDescription(`src/agents/${file}`, content),
    };
  });
}

/**
 * All Claude Code artifacts bundled with the current CLI version — skills
 * (directory-based, under `.claude/skills/<name>/`) and agents (flat, under
 * `.claude/agents/<name>.md`). Composition of `getBundledSkills` and
 * `getBundledAgents`; callers that need to distinguish the two should use
 * those functions directly.
 */
export function getBundledTemplates(): BundledTemplate[] {
  return [...getBundledSkills(), ...getBundledAgents()];
}

/**
 * Bundled Obsidian vault configuration — pre-enables Dataview and ships
 * conservative plugin settings so the vault is query-ready as soon as the
 * user installs the Dataview community plugin.
 *
 * This is a separate source from `getBundledTemplates` because the path
 * category is different (`.obsidian/...` vs `.claude/...`). `scanWorkspace`
 * concatenates all sources so existing vaults pick these up via
 * `rubber-ducky update`.
 */
export function getBundledObsidianConfig(): BundledTemplate[] {
  return [
    {
      relativePath: ".obsidian/community-plugins.json",
      content: OBSIDIAN_COMMUNITY_PLUGINS_CONTENT,
      description:
        "Obsidian community-plugin manifest — pre-enables Dataview so the vault picks it up once the plugin is installed via Obsidian's plugin browser",
    },
    {
      relativePath: ".obsidian/plugins/dataview/data.json",
      content: OBSIDIAN_DATAVIEW_DATA_CONTENT,
      description:
        "Dataview plugin settings — conservative defaults (inline queries on, JS execution off) so DQL works out of the box",
    },
  ];
}

// `.obsidian/community-plugins.json` is a flat array of plugin IDs Obsidian
// should consider enabled in this vault. Listing `dataview` here means the
// plugin is enabled the moment the user installs it from Obsidian's
// community plugin browser — no extra toggle. Obsidian still gates community
// plugins behind the user's "trust this vault" prompt on first open, which
// is the right safety boundary; we're not bypassing it.
const OBSIDIAN_COMMUNITY_PLUGINS_CONTENT = `[
  "dataview"
]
`;

// Dataview plugin settings. Intentionally minimal: we set only the values
// that matter for security and basic usability and let Dataview supply its
// own defaults for everything else, so a Dataview version bump can't drift
// against a long list of explicit settings we forgot to update.
//
// - `enableInlineDataview: true`            — \`= this.field\` inline queries render
// - `enableInlineDataviewJs: false`         — JS execution is opt-in, not on by default
// - `enableDataviewJs: false`               — same for JS query blocks
// - `prettyRenderInlineFields: true`        — \`field:: value\` renders as a label, not raw text
// - `showResultCount: true`                 — table queries report match counts
const OBSIDIAN_DATAVIEW_DATA_CONTENT = `{
  "enableInlineDataview": true,
  "enableInlineDataviewJs": false,
  "enableDataviewJs": false,
  "prettyRenderInlineFields": true,
  "showResultCount": true
}
`;

/**
 * Generate the complete set of reference file templates for a workspace.
 * Reads workspace.md to discover configured backends, then generates
 * both universal and backend-specific reference files.
 */
export function getBundledReferenceFiles(
  workspacePath: string
): BundledTemplate[] {
  let backends;
  try {
    const config = loadWorkspaceConfig(workspacePath);
    backends = config.backends;
  } catch {
    // If workspace.md is missing or unreadable, generate universal refs only
    backends = undefined;
  }

  return generateReferenceFiles(backends).map((ref) => ({
    relativePath: ref.path,
    content: ref.content,
    description: `Reference template — ${ref.path}`,
  }));
}

/**
 * Walkthrough markdown shipped into every workspace's `examples/` directory.
 * Acts like a third class of bundled content — read-only, contributor-authored,
 * never edited by Claude or the linter (architecturally adjacent to
 * `references/`, not part of the LLM-maintained `wiki/`).
 *
 * Returns an empty list if the directory is absent — so a stripped install
 * (e.g., a hypothetical future package that omits the examples) degrades to a
 * no-op rather than crashing init/update.
 */
export function getBundledExamples(): BundledTemplate[] {
  const dir = bundledDir("examples");
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  return files.map((file) => ({
    relativePath: path.posix.join("examples", file),
    content: fs.readFileSync(path.join(dir, file), "utf-8"),
    description: `Example walkthrough — ${file.replace(/\.md$/, "")}`,
  }));
}
