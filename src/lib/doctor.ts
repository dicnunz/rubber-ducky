import * as fs from "node:fs";
import * as path from "node:path";
import { loadWorkspaceConfig } from "./workspace.js";
import { checkConnectivity } from "./backend.js";
import { getBundledTemplates } from "./update.js";
import { findOrphanSentinels, isStale } from "./merge-sentinel.js";
import { parseFrontmatter } from "./frontmatter.js";
import { classifyDataSource, listLibrary, type PpOptions } from "./pp.js";

const WISHLIST_PREFIX = "wishlist:";

export interface DoctorCheck {
  name: string;
  pass: boolean;
  message: string;
}

export interface DoctorResult {
  healthy: boolean;
  checks: DoctorCheck[];
  passed: number;
  total: number;
}

export interface DoctorOptions {
  backendExec?: (args: string[]) => string;
  /** Override for tests — defaults to scanning ~/printing-press/library/. */
  pp?: PpOptions;
}

const REQUIRED_DIRS = [
  "wiki/daily",
  "wiki/tasks",
  "wiki/projects",
  "raw",
];

/**
 * Run all doctor checks against a workspace root directory.
 * Returns a structured result with pass/fail per check.
 */
export async function runDoctor(
  workspaceRoot: string,
  options?: DoctorOptions
): Promise<DoctorResult> {
  const checks: DoctorCheck[] = [];

  checks.push(checkWorkspaceConfig(workspaceRoot));
  checks.push(checkDirectoryStructure(workspaceRoot));
  checks.push(checkSkillFiles(workspaceRoot));
  checks.push(checkAgentFiles(workspaceRoot));
  checks.push(checkStaleSentinels(workspaceRoot));
  checks.push(checkWishlist(workspaceRoot));
  checks.push(checkInstallGaps(workspaceRoot, options?.pp));
  checks.push(await checkBackendConnectivity(workspaceRoot, options));

  const passed = checks.filter((c) => c.pass).length;

  return {
    healthy: checks.every((c) => c.pass),
    checks,
    passed,
    total: checks.length,
  };
}

function checkWorkspaceConfig(workspaceRoot: string): DoctorCheck {
  const wsFile = path.join(workspaceRoot, "workspace.md");

  if (!fs.existsSync(wsFile)) {
    return {
      name: "workspace-config",
      pass: false,
      message: "workspace.md not found",
    };
  }

  try {
    const config = loadWorkspaceConfig(workspaceRoot);
    if (!config.name) {
      return {
        name: "workspace-config",
        pass: false,
        message: "workspace.md is missing required field (name)",
      };
    }
    return {
      name: "workspace-config",
      pass: true,
      message: "workspace.md is valid",
    };
  } catch (error) {
    return {
      name: "workspace-config",
      pass: false,
      message: error instanceof Error ? error.message : "Invalid workspace.md",
    };
  }
}

function checkDirectoryStructure(workspaceRoot: string): DoctorCheck {
  const missing: string[] = [];

  for (const dir of REQUIRED_DIRS) {
    if (!fs.existsSync(path.join(workspaceRoot, dir))) {
      missing.push(dir);
    }
  }

  if (missing.length > 0) {
    return {
      name: "directory-structure",
      pass: false,
      message: `Missing directories: ${missing.join(", ")}`,
    };
  }

  return {
    name: "directory-structure",
    pass: true,
    message: "All required directories present",
  };
}

function checkSkillFiles(workspaceRoot: string): DoctorCheck {
  const templates = getBundledTemplates();
  const skills = templates.filter((t) =>
    t.relativePath.startsWith(".claude/commands/")
  );

  const missing: string[] = [];
  for (const skill of skills) {
    if (!fs.existsSync(path.join(workspaceRoot, skill.relativePath))) {
      missing.push(skill.relativePath);
    }
  }

  if (missing.length > 0) {
    return {
      name: "skill-files",
      pass: false,
      message: `Missing skill files: ${missing.join(", ")}`,
    };
  }

  return {
    name: "skill-files",
    pass: true,
    message: `All ${skills.length} skill files present`,
  };
}

function checkAgentFiles(workspaceRoot: string): DoctorCheck {
  const templates = getBundledTemplates();
  const agents = templates.filter((t) =>
    t.relativePath.startsWith(".claude/agents/")
  );

  const missing: string[] = [];
  for (const agent of agents) {
    if (!fs.existsSync(path.join(workspaceRoot, agent.relativePath))) {
      missing.push(agent.relativePath);
    }
  }

  if (missing.length > 0) {
    return {
      name: "agent-files",
      pass: false,
      message: `Missing agent files: ${missing.join(", ")}`,
    };
  }

  return {
    name: "agent-files",
    pass: true,
    message: `All ${agents.length} agent files present`,
  };
}

async function checkBackendConnectivity(
  workspaceRoot: string,
  options?: DoctorOptions
): Promise<DoctorCheck> {
  let config;
  try {
    config = loadWorkspaceConfig(workspaceRoot);
  } catch {
    return {
      name: "backend-connectivity",
      pass: false,
      message: "Cannot check backends: workspace.md is invalid",
    };
  }

  if (config.backends.length === 0) {
    return {
      name: "backend-connectivity",
      pass: true,
      message: "No backends configured — skipping connectivity check",
    };
  }

  const failures: string[] = [];
  for (const bc of config.backends) {
    const result = await checkConnectivity(bc, options?.backendExec ? { exec: options.backendExec } : undefined);
    if (!result.authenticated) {
      failures.push(`${bc.type}: ${result.error ?? "not authenticated"}`);
    }
  }

  if (failures.length > 0) {
    return {
      name: "backend-connectivity",
      pass: false,
      message: `Backend connectivity failures: ${failures.join("; ")}`,
    };
  }

  return {
    name: "backend-connectivity",
    pass: true,
    message: `All ${config.backends.length} backends connected`,
  };
}

function formatDoctorAge(ms: number): string {
  if (!isFinite(ms)) return "unknown age";
  const hours = Math.floor(ms / (60 * 60 * 1000));
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

function checkWishlist(workspaceRoot: string): DoctorCheck {
  const projectsDir = path.join(workspaceRoot, "wiki/projects");
  if (!fs.existsSync(projectsDir)) {
    return {
      name: "wishlist",
      pass: true,
      message: "No projects directory — nothing to scan for data-source wishlists",
    };
  }

  const items: Array<{ project: string; wish: string }> = [];
  for (const entry of fs.readdirSync(projectsDir)) {
    if (!entry.endsWith(".md")) continue;
    const filePath = path.join(projectsDir, entry);

    let content: string;
    try {
      content = fs.readFileSync(filePath, "utf-8");
    } catch {
      continue;
    }

    const parsed = parseFrontmatter(content);
    if (!parsed) continue;

    const dataSources = parsed.data.data_sources;
    if (!Array.isArray(dataSources)) continue;

    for (const source of dataSources) {
      if (typeof source !== "string") continue;
      if (!source.startsWith(WISHLIST_PREFIX)) continue;
      const suffix = source.slice(WISHLIST_PREFIX.length);
      items.push({
        project: entry.replace(/\.md$/, ""),
        wish: suffix.length > 0 ? suffix : "unspecified",
      });
    }
  }

  if (items.length === 0) {
    return {
      name: "wishlist",
      pass: true,
      message: "No open data-source wishlists",
    };
  }

  const lines = items.map((i) => `  ${i.project} → ${i.wish}`).join("\n");
  return {
    name: "wishlist",
    pass: true,
    message: `${items.length} open data-source wishlist${items.length === 1 ? "" : "s"}:\n${lines}`,
  };
}

/**
 * Scan project pages for `pp:<name>` data-source entries whose corresponding
 * CLI isn't installed in `~/printing-press/library/`. Reports gaps as
 * informational (pass: true) — these are reminders to run /printing-press,
 * not health failures. Mirrors the shape of checkWishlist.
 *
 * Legacy bare names (no prefix) are treated as implicit `pp:` to match the
 * spec's backwards-compatibility story.
 */
function checkInstallGaps(workspaceRoot: string, ppOptions?: PpOptions): DoctorCheck {
  const projectsDir = path.join(workspaceRoot, "wiki/projects");
  if (!fs.existsSync(projectsDir)) {
    return {
      name: "install-gaps",
      pass: true,
      message: "No projects directory — nothing to scan for PP install gaps",
    };
  }

  const installed = new Set(listLibrary(ppOptions).map((c) => c.name));
  const items: Array<{ project: string; name: string }> = [];

  for (const entry of fs.readdirSync(projectsDir)) {
    if (!entry.endsWith(".md")) continue;
    const filePath = path.join(projectsDir, entry);

    let content: string;
    try {
      content = fs.readFileSync(filePath, "utf-8");
    } catch {
      continue;
    }

    const parsed = parseFrontmatter(content);
    if (!parsed) continue;

    const dataSources = parsed.data.data_sources;
    if (!Array.isArray(dataSources)) continue;

    const project = entry.replace(/\.md$/, "");
    for (const source of dataSources) {
      if (typeof source !== "string") continue;
      const classified = classifyDataSource(source);
      if (classified.kind !== "pp") continue;
      if (!installed.has(classified.name)) {
        items.push({ project, name: classified.name });
      }
    }
  }

  if (items.length === 0) {
    return {
      name: "install-gaps",
      pass: true,
      message: "All referenced PP CLIs are installed",
    };
  }

  const lines = items.map((i) => `  ${i.project} → pp:${i.name}`).join("\n");
  return {
    name: "install-gaps",
    pass: true,
    message: `${items.length} PP CLI${items.length === 1 ? "" : "s"} named but not yet printed:\n${lines}`,
  };
}

function checkStaleSentinels(workspaceRoot: string): DoctorCheck {
  const orphans = findOrphanSentinels(workspaceRoot);

  if (orphans.length === 0) {
    return {
      name: "stale-sentinels",
      pass: true,
      message: "No orphaned transaction sentinels",
    };
  }

  const stale = orphans.filter((o) => isStale(o.sentinel));

  if (stale.length === 0) {
    return {
      name: "stale-sentinels",
      pass: true,
      message: `${orphans.length} active sentinel(s) found (not yet stale)`,
    };
  }

  const details = stale.map((o) => {
    const { sentinel } = o;
    const age = formatDoctorAge(o.ageMs);
    return (
      `merge ${sentinel.args.asanaRef} + ${sentinel.args.jiraRef}: ` +
      `step "${sentinel.step}", age ${age}. ` +
      `Resume: ${o.resumeCommand} | Abort: ${o.abortCommand}`
    );
  });

  return {
    name: "stale-sentinels",
    pass: false,
    message:
      `${stale.length} stale sentinel(s) older than 24 hours:\n` +
      details.map((d) => `  ${d}`).join("\n"),
  };
}
