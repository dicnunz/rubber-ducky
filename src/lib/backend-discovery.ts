import * as clack from "@clack/prompts";
import chalk from "chalk";
import { createAsanaClient, type AsanaClient } from "./asana-client.js";
import { createJiraClient } from "./jira-client.js";
import { runNamingPrompt } from "./naming-prompt.js";
import type { NamingSource, NamingCase } from "./naming.js";

export interface AsanaIdField {
  name: string;
  id_prefix: string;
}

/**
 * Query a project's custom field settings and return only fields that are
 * Asana ID custom fields (non-null, non-empty `id_prefix`).
 *
 * Accepts an optional pre-built client for testing; otherwise creates one
 * from the token.
 */
export async function detectAsanaIdFields(opts: {
  projectGid: string;
  client?: AsanaClient;
  token?: string;
}): Promise<AsanaIdField[]> {
  const client =
    opts.client ?? createAsanaClient({ token: opts.token! });
  const fields = await client.getCustomFieldSettings(opts.projectGid);
  return fields
    .filter(
      (f) =>
        typeof f.custom_field.id_prefix === "string" &&
        f.custom_field.id_prefix.length > 0,
    )
    .map((f) => ({
      name: f.custom_field.name,
      id_prefix: f.custom_field.id_prefix!,
    }));
}

export interface JiraDiscoveryResult {
  project_key: string;
}

export interface AsanaDiscoveryResult {
  workspace_id: string;
  project_gid: string;
  naming_source: NamingSource;
  naming_case: NamingCase;
  identifier_field?: string;
  intake_section_gid?: string;
  default_assignee?: string;
  team_members?: Record<string, string>;
}

/**
 * Connect to Jira, list projects, and prompt the user to pick a default.
 * Returns the chosen project_key, or null if discovery could not complete.
 * Uses clack prompts — requires an interactive terminal.
 */
export async function discoverJiraConfig(opts: {
  serverUrl: string;
  email: string;
  apiToken: string;
}): Promise<JiraDiscoveryResult | null> {
  const client = createJiraClient({
    serverUrl: opts.serverUrl,
    email: opts.email,
    apiToken: opts.apiToken,
  });

  const spinner = clack.spinner();
  spinner.start("Connecting to Jira...");
  try {
    const me = await client.getMyself();
    spinner.stop(`Connected as ${chalk.cyan(me.displayName)} (${me.emailAddress})`);
  } catch {
    spinner.stop("Could not connect to Jira.");
    return null;
  }

  const projects = await client.getProjects();
  if (projects.length === 0) {
    clack.log.warn("No projects found in your Jira instance.");
    return null;
  }

  const selected = await clack.select({
    message: "Select your default Jira project:",
    options: projects.map((p) => ({ value: p.key, label: `${p.key} — ${p.name}` })),
  });

  if (clack.isCancel(selected)) {
    clack.cancel("Configuration cancelled.");
    return null;
  }

  return { project_key: selected as string };
}

/**
 * Connect to Asana, list workspaces + projects, prompt for default selections
 * and naming strategy. Returns the discovered fields, or null if discovery
 * could not complete. Uses clack prompts — requires an interactive terminal.
 */
export async function discoverAsanaConfig(opts: {
  token: string;
}): Promise<AsanaDiscoveryResult | null> {
  const client = createAsanaClient({ token: opts.token });

  const spinner = clack.spinner();
  spinner.start("Connecting to Asana...");
  let me;
  try {
    me = await client.getMe();
    spinner.stop(`Connected as ${chalk.cyan(me.name)} (${me.email})`);
  } catch {
    spinner.stop("Could not connect to Asana.");
    return null;
  }

  const workspaces = await client.getWorkspaces();
  if (workspaces.length === 0) {
    clack.log.warn("No workspaces found in your Asana account.");
    return null;
  }

  let workspaceGid: string;
  if (workspaces.length === 1) {
    workspaceGid = workspaces[0].gid;
    clack.log.info(`Using workspace: ${chalk.cyan(workspaces[0].name)}`);
  } else {
    const selected = await clack.select({
      message: "Select your Asana workspace:",
      options: workspaces.map((w) => ({ value: w.gid, label: w.name })),
    });

    if (clack.isCancel(selected)) {
      clack.cancel("Configuration cancelled.");
      return null;
    }

    workspaceGid = selected as string;
  }

  const projects = await client.getProjects(workspaceGid);
  if (projects.length === 0) {
    clack.log.warn("No projects found in this workspace.");
    return null;
  }

  const selectedProject = await clack.select({
    message: "Select your default Asana project:",
    options: projects.map((p) => ({ value: p.gid, label: p.name })),
  });

  if (clack.isCancel(selectedProject)) {
    clack.cancel("Configuration cancelled.");
    return null;
  }

  const projectGid = selectedProject as string;

  // Intake section: where newly-pushed tasks land within the project.
  let intakeSectionGid: string | undefined;
  const sections = await client.getSections(projectGid);
  if (sections.length === 0) {
    clack.log.warn(
      "No sections found in this project. New tasks will land at the project root.",
    );
  } else {
    const selectedSection = await clack.select({
      message: "Select the section where new tickets should land (intake):",
      options: sections.map((s) => ({ value: s.gid, label: s.name })),
    });
    if (clack.isCancel(selectedSection)) {
      clack.cancel("Configuration cancelled.");
      return null;
    }
    intakeSectionGid = selectedSection as string;
  }

  // Default assignee: prompt the operator to default new tasks to themselves.
  let defaultAssignee: string | undefined;
  const useSelfAsDefault = await clack.confirm({
    message: `Default new tickets to you (${chalk.cyan(me.name)})?`,
    initialValue: true,
  });
  if (clack.isCancel(useSelfAsDefault)) {
    clack.cancel("Configuration cancelled.");
    return null;
  }
  if (useSelfAsDefault) {
    // Persist the literal "me" — Asana resolves it server-side per token,
    // so the config stays portable when shared across teammates' machines.
    defaultAssignee = "me";
  }

  // Team members: name → GID lookup so wiki frontmatter `assignee: <name>`
  // can be translated to an Asana user GID at push time.
  let teamMembers: Record<string, string> | undefined;
  const projectUsers = await client.getProjectUsers(projectGid);
  const teammates = projectUsers.filter((u) => u.gid !== me.gid);
  if (teammates.length > 0) {
    const selectedTeammates = await clack.multiselect({
      message:
        "Which teammates do you assign tickets to? (space to toggle, enter to confirm)",
      options: teammates.map((u) => ({
        value: u.gid,
        label: u.email ? `${u.name} (${u.email})` : u.name,
      })),
      required: false,
    });
    if (clack.isCancel(selectedTeammates)) {
      clack.cancel("Configuration cancelled.");
      return null;
    }
    const selectedGids = selectedTeammates as string[];
    const map: Record<string, string> = {};
    // Always include the configured user so wiki tasks naming yourself resolve.
    map[me.name] = me.gid;
    for (const gid of selectedGids) {
      const user = teammates.find((u) => u.gid === gid);
      if (user) map[user.name] = user.gid;
    }
    teamMembers = map;
  } else {
    // Still record the operator so `assignee: <self name>` resolves.
    teamMembers = { [me.name]: me.gid };
  }

  const namingResult = await runNamingPrompt({
    client,
    projectGid,
  });

  return {
    workspace_id: workspaceGid,
    project_gid: projectGid,
    naming_source: namingResult.naming_source,
    naming_case: namingResult.naming_case,
    ...(namingResult.identifier_field
      ? { identifier_field: namingResult.identifier_field }
      : {}),
    ...(intakeSectionGid ? { intake_section_gid: intakeSectionGid } : {}),
    ...(defaultAssignee ? { default_assignee: defaultAssignee } : {}),
    ...(teamMembers ? { team_members: teamMembers } : {}),
  };
}
