import { stringify as yamlStringify } from "yaml";
import { SETTINGS_TEMPLATE } from "./settings.js";
import type { NamingSource, NamingCase } from "./naming.js";

/**
 * Re-export of the JSONC template written at `rubber-ducky init`. Kept on
 * the templates surface so workspace bootstrapping reaches for one module
 * for all init-time content.
 */
export const VAULT_SETTINGS_TEMPLATE = SETTINGS_TEMPLATE;

/**
 * Ongoing-context-capture pages scaffolded at init time. The `/ingest-writing`
 * skill appends to these — never overwrites — so the schema is intentionally
 * minimal: just enough section structure to keep extractions findable.
 */
export interface ContextPageTemplate {
  /** Path relative to the vault root (e.g. `wiki/voice.md`). */
  relativePath: string;
  content: string;
}

export function generateContextPageTemplates(): ContextPageTemplate[] {
  return [
    { relativePath: "wiki/voice.md", content: VOICE_PAGE_TEMPLATE },
    { relativePath: "wiki/about.md", content: ABOUT_PAGE_TEMPLATE },
    {
      relativePath: "wiki/vocabulary.md",
      content: VOCABULARY_PAGE_TEMPLATE,
    },
    {
      relativePath: "wiki/preferences.md",
      content: PREFERENCES_PAGE_TEMPLATE,
    },
  ];
}

const VOICE_PAGE_TEMPLATE = `---
name: voice
description: "Voice samples and extracted tone patterns. Append-only; never silently overwrite."
---

# Voice

> This page is maintained by the Agent via \`/ingest-writing\`. You can edit it by hand if you want, but you don't have to.

Samples of how the user writes and talks, plus tone patterns extracted from
those samples. Skills that draft on the user's behalf (\`/push\`,
\`/comment\`) read this page to match voice.

## Samples

<!-- Each entry: ### Source — YYYY-MM-DD followed by the raw text and a
short note on why it was kept. Appended by \`/ingest-writing\`. -->

## Extracted patterns

<!-- Short, declarative observations about the user's tone (e.g.
"Prefers active voice; rarely uses adverbs"). Updated as the corpus grows. -->
`;

const ABOUT_PAGE_TEMPLATE = `---
name: about
description: "Factual context about the user — role, team, projects, who-reports-to-whom."
---

# About

> This page is maintained by the Agent via \`/ingest-writing\`. You can edit it by hand if you want, but you don't have to.

Stable facts the Agent should know about the user. Append-only — superseded
facts get marked as such, not deleted, so future drafts don't reassert old
state.

## Identity

<!-- Role, employer, team, where the user sits in the org chart. -->

## Projects

<!-- Active projects, what each is about, why the user cares. -->

## People

<!-- Names, roles, relationships — peers, manager, reports, frequent
collaborators. Source-attributed when added by \`/ingest-writing\`. -->
`;

const VOCABULARY_PAGE_TEMPLATE = `---
name: vocabulary
description: "Terms, acronyms, and internal-system names this workspace expects the Agent to know."
---

# Vocabulary

> This page is maintained by the Agent via \`/ingest-writing\`. You can edit it by hand if you want, but you don't have to.

Terms, acronyms, and internal-system names this workspace uses — the words you
want the Agent to know and use consistently. Append-only.

## Terms

<!-- Each entry: **<term>** — definition. Source-attributed when added by
\`/ingest-writing\`. -->

## Acronyms

<!-- Each entry: **<ACRONYM>** — expansion (one-line note on usage). -->

## Internal system names

<!-- Project codenames, internal tool names, anything an outsider wouldn't
know but the user uses casually. -->
`;

const PREFERENCES_PAGE_TEMPLATE = `---
name: preferences
description: "Communication preferences, style rules, and pet peeves the Agent should respect."
---

# Preferences

> This page is maintained by the Agent via \`/ingest-writing\`. You can edit it by hand if you want, but you don't have to.

How the user wants the Agent to behave when drafting, replying, summarizing,
or otherwise generating content. Append-only.

## Style

<!-- Tone, sentence length, formatting preferences. -->

## Pet peeves

<!-- Patterns to avoid (e.g. "Don't open every Slack message with 'Hey!'"). -->

## Decision-making

<!-- Heuristics the user wants the Agent to apply when faced with ambiguity. -->
`;

export interface BackendConfig {
  type: "github" | "jira" | "asana";
  repos?: string[];
  server_url?: string;
  project_key?: string;
  workspace_id?: string;
  project_gid?: string;
  identifier_field?: string;
  naming_source?: NamingSource;
  naming_case?: NamingCase;
  /**
   * Regex (as string) matching this backend's ticket reference format.
   * Used by linter to validate task `ref` values and by ingest commands to
   * detect refs in source content.
   * Examples: "GEORGE-\\d+" (Jira), "RINGO-\\d+" (Asana with identifier field),
   *           "[a-z0-9-]+/[a-z0-9-]+#\\d+" (GitHub).
   * If absent, a sensible default per backend type is used.
   */
  ref_pattern?: string;
  /** Asana: section within `project_gid` where newly-pushed tasks land. */
  intake_section_gid?: string;
  /**
   * Asana: default assignee for newly-pushed tasks. The literal string "me"
   * resolves server-side to the access-token owner — portable across users.
   * A numeric user GID is also accepted.
   */
  default_assignee?: string;
  /**
   * Asana: display-name → user-GID lookup table used to translate
   * `assignee:` values from wiki task frontmatter into Asana user GIDs at
   * push time. Populated interactively during `backend configure asana`.
   */
  team_members?: Record<string, string>;
}

export type IngestScope = "mine" | "all" | "ask";

/**
 * Defines an intake-then-mirror workflow (e.g., an Asana → Jira pattern where
 * tickets originate in one system and get mirrored into another for tracking).
 * Optional. Workspaces without a two-tier intake leave this unset.
 */
export interface IntakeConfig {
  /** Backend where new tickets originate (e.g. "asana"). */
  primary_backend: "github" | "jira" | "asana";
  /** Project / board / repo identifier in the primary backend (e.g. "RINGO"). */
  primary_project: string;
  /** Optional: backend tickets get mirrored to (e.g. "jira"). */
  mirror_to?: "github" | "jira" | "asana";
  /** Project identifier in the mirror backend (e.g. "GEORGE"). Required when mirror_to is set. */
  mirror_project?: string;
}

/**
 * Maps a repo to a label that should be applied to tracking tickets.
 * E.g. { repo: "myorg/storefront", label: "repo:storefront" }.
 */
export interface RepoLabel {
  repo: string;
  label: string;
}

export interface TemplateOptions {
  name: string;
  /**
   * Optional. Silent `init` doesn't collect a purpose. Tests and any future
   * caller may set one to control the workspace.md/CLAUDE.md prelude.
   */
  purpose?: string;
  backends?: BackendConfig[];
  ingest_scope?: IngestScope;
  intake?: IntakeConfig;
  repo_labels?: RepoLabel[];
}

/**
 * Drop keys whose values are undefined or empty strings, returning a new object.
 * Used to keep workspace.md frontmatter clean when optional fields are omitted.
 */
function pruneEmpty<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== "") {
      (out as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

export function generateWorkspaceMd(opts: TemplateOptions): string {
  const backends = (opts.backends ?? []).map((b) => {
    const entry: Record<string, string | string[] | Record<string, string>> = {
      type: b.type,
    };
    if (b.repos && b.repos.length > 0) entry.repos = b.repos;
    if (b.server_url) entry.server_url = b.server_url;
    if (b.project_key) entry.project_key = b.project_key;
    if (b.workspace_id) entry.workspace_id = b.workspace_id;
    if (b.project_gid) entry.project_gid = b.project_gid;
    if (b.intake_section_gid) entry.intake_section_gid = b.intake_section_gid;
    if (b.default_assignee) entry.default_assignee = b.default_assignee;
    if (b.team_members && Object.keys(b.team_members).length > 0) {
      entry.team_members = b.team_members;
    }
    if (b.identifier_field) entry.identifier_field = b.identifier_field;
    if (b.naming_source) entry.naming_source = b.naming_source;
    if (b.naming_case) entry.naming_case = b.naming_case;
    if (b.ref_pattern) entry.ref_pattern = b.ref_pattern;
    return entry;
  });

  const frontmatter: Record<string, unknown> = {
    name: opts.name,
    version: "0.1.0",
    created: new Date().toISOString().split("T")[0],
  };

  if (opts.purpose && opts.purpose.trim()) {
    frontmatter.purpose = opts.purpose;
  }

  if (backends.length > 0) {
    frontmatter.backends = backends;
  }

  if (opts.ingest_scope) {
    frontmatter.ingest_scope = opts.ingest_scope;
  }

  if (opts.intake) {
    frontmatter.intake = pruneEmpty({
      primary_backend: opts.intake.primary_backend,
      primary_project: opts.intake.primary_project,
      mirror_to: opts.intake.mirror_to,
      mirror_project: opts.intake.mirror_project,
    });
  }

  if (opts.repo_labels && opts.repo_labels.length > 0) {
    frontmatter.repo_labels = opts.repo_labels.map((rl) => ({
      repo: rl.repo,
      label: rl.label,
    }));
  }

  const purposeBlock = opts.purpose && opts.purpose.trim()
    ? `\n${opts.purpose}\n`
    : "";

  const body = `# ${opts.name}
${purposeBlock}
## Structure

- \`wiki/daily/\` — Daily work logs
- \`wiki/tasks/\` — Task pages (one per task)
- \`wiki/projects/\` — Project pages (groups of related tasks)
- \`raw/\` — Immutable input (screenshots, attachments)

## Configuration

Edit this file's frontmatter to configure your workspace. Add an integration
with \`/connect <name>\` from inside Claude Code.

See \`rubber-ducky doctor\` to verify configuration.
`;

  return `---\n${yamlStringify(frontmatter).trimEnd()}\n---\n\n${body}`;
}

export function generateClaudeMd(opts: TemplateOptions): string {
  const backendNames = (opts.backends ?? []).map((b) => b.type);
  const backendSection = backendNames.length > 0
    ? `\nConfigured backends: ${backendNames.join(", ")}. Check connectivity with \`rubber-ducky backend check\`.\n\n**IMPORTANT: Never ask the user to paste API tokens, passwords, or credentials into the chat.** If a backend connectivity check fails, refer the user to @references/backend-setup.md for setup instructions.\n`
    : `\n## Connected integrations\n\nNo integrations connected yet. Run \`/connect <name>\` from inside Claude Code to wire up a builtin (asana, jira, github) or any [Printing Press](https://github.com/mvanhorn/cli-printing-press)-generated \`*-pp-cli\` binary.\n\nOnce an integration is connected, this section will list it along with a pointer to its bridge guidance at \`.rubber-ducky/integrations/<name>.md\`.\n`;

  const purposeBlock = opts.purpose && opts.purpose.trim()
    ? `\n${opts.purpose}\n`
    : "";

  const ubiquitousReference = backendNames.length > 0
    ? "\n\nImport and follow @UBIQUITOUS_LANGUAGE.md for all terms and conventions."
    : "";

  const ubiquitousStructureLine = backendNames.length > 0
    ? "- `UBIQUITOUS_LANGUAGE.md` — Controlled vocabulary for this workspace\n"
    : "";

  const credentialGuardrails = `
## Credential safety

**NEVER** do any of the following:
- Read, cat, print, or display the contents of \`.env\`, \`.env.local\`, \`.env.*\`, or any file that may contain tokens or secrets
- Ask the user to paste API tokens, passwords, or credentials into the chat
- Log, echo, or output environment variable values that contain secrets
- Include token values in commit messages, task pages, or any persisted file
- Store credentials in \`workspace.md\`, \`CLAUDE.md\`, or any tracked file

Credentials belong **only** in the workspace's untracked \`.env.local\` file. If a backend connectivity check fails, direct the user to @references/backend-setup.md — never try to debug by inspecting their token values.
`;

  return `# ${opts.name}
${purposeBlock}
## You are the primary interface

This is a Rubber-Ducky workspace. The user works by talking to you inside Claude Code. When they describe what they want — creating tasks, logging work, capturing ideas — you make it happen.

Use the \`rubber-ducky\` CLI commands listed below for all mechanical operations (page creation, frontmatter updates, logging). This is faster, more reliable, and preserves your context window.

See @references/when-to-use-cli.md for the full rationale on what goes to CLI vs. what stays in Claude Code.

## On a fresh session

Before responding to the user on the first turn of a new conversation, run:

\`\`\`bash
rubber-ducky settings get onboard.completed
\`\`\`

If the value is \`false\`, invoke \`/onboard\` before anything else — that's the short first-run interview that seeds the context pages (\`wiki/voice.md\`, \`about.md\`, \`vocabulary.md\`, \`preferences.md\`). \`/onboard\` flips the flag itself when it completes, so this check is self-quieting after the first run. Whatever the user said on this first turn can wait until \`/onboard\` hands back.

If the value is \`true\`, proceed normally.

## Workspace structure

- \`workspace.md\` — Workspace configuration (YAML frontmatter)
${ubiquitousStructureLine}- \`wiki/daily/\` — Daily work logs (YYYY-MM-DD.md)
- \`wiki/tasks/\` — Task pages (slugified-title.md)
- \`wiki/projects/\` — Project pages
- \`wiki/index.md\` — Auto-generated page index
- \`wiki/log.md\` — Timestamped activity log
- \`raw/\` — Immutable input files (screenshots, attachments)
${backendSection}${credentialGuardrails}${ubiquitousReference}

## CLI commands

All commands support \`--json\` for structured output. Run these via bash.

### Pages and tasks

- \`rubber-ducky page create daily [date]\` — Create a daily page (defaults to today)
- \`rubber-ducky page create task "<title>" [--source <backend>] [--ref <id>]\` — Create a task page
- \`rubber-ducky page create project "<title>"\` — Create a project page
- \`rubber-ducky task start <file>\` — Set task to in-progress, log to daily page
- \`rubber-ducky task close <file>\` — Set task to done, stamp closed date

### Quick capture

- \`rubber-ducky asap add "<message>"\` — Urgent item (persists until resolved)
- \`rubber-ducky asap list\` — Show all ASAP items
- \`rubber-ducky asap resolve <index>\` — Mark ASAP item resolved
- \`rubber-ducky remind add <YYYY-MM-DD> "<message>"\` — Date-keyed reminder
- \`rubber-ducky remind list [date]\` — Show reminders (optionally filtered by date)
- \`rubber-ducky remind resolve <index>\` — Mark reminder resolved
- \`rubber-ducky idea add "<message>"\` — Capture an idea for later
- \`rubber-ducky idea list\` — Show all ideas
- \`rubber-ducky screenshot ingest <path> "<title>"\` — Import screenshot + create task page

### Wiki operations

- \`rubber-ducky index rebuild\` — Regenerate wiki/index.md
- \`rubber-ducky log append "<message>"\` — Add timestamped entry to wiki/log.md
- \`rubber-ducky wiki search "<query>" [--type <type>] [--from <date>] [--to <date>]\` — Search pages

### Frontmatter

- \`rubber-ducky frontmatter get <file> [field]\` — Read frontmatter (all or one field)
- \`rubber-ducky frontmatter set <file> <field> <value>\` — Write a frontmatter field
- \`rubber-ducky frontmatter validate <file> [--type <type>]\` — Validate against schema

### Ingest

- \`rubber-ducky ingest asana [ref]\` — Ingest Asana task(s) into wiki (single GID, project:<gid>, section:<gid>)
- \`rubber-ducky ingest jira [ref]\` — Ingest Jira issue(s) into wiki (single key, project:<key>)
- Flags: \`--mine\` (only my tasks), \`--all\` (all tasks), \`--json\` (structured output)

### Asana

- \`rubber-ducky asana configure-naming\` — Configure how task filenames are generated (source, casing, live preview)

### Workspace health

- \`rubber-ducky doctor\` — Run health checks (structure, config, backends)
- \`rubber-ducky doctor lint\` — Lint pages (stale tasks, orphans, broken links, schema)
- \`rubber-ducky backend list\` — Show configured backends
- \`rubber-ducky backend check [name]\` — Verify backend connectivity
- \`rubber-ducky backend configure <jira|asana>\` — Interactively pick a default project and save to workspace.md
- \`rubber-ducky status\` — Show workspace info
- \`rubber-ducky update\` — Update skills to latest bundled versions

## Conventions

### Schema

- All pages use YAML frontmatter + markdown body — see @references/frontmatter-templates.md for complete schemas
- Task statuses: backlog, to-do, in-progress, in-review, pending, blocked, done, deferred
- Daily pages are named YYYY-MM-DD.md
- Task pages are named by slugified title (lowercase, hyphens, no special characters)
- **YAML frontmatter quoting**: always double-quote titles, refs, URLs, dates and any value containing colons or special YAML characters. Unquoted strings break Obsidian's Properties panel.

### Wikilinks

- Use \`[[wikilinks]]\` for cross-references between pages
- A broken wikilink is a *gap signal*, not just an error — it usually means a page should be created. Treat the linter's broken-link warnings as TODOs, not failures.
- Filenames must match wikilink targets exactly (case included). Use hyphens, not slashes.

### Activity log

Every task page has an \`## Activity log\` section. Append a one-line entry on every meaningful touch:

\`\`\`
- **YYYY-MM-DD** — [[wiki/daily/YYYY-MM-DD]] — what happened
\`\`\`

This compounds in value over time: it's how future-you reconstructs *why* a decision was made.

### Append-only operations log

\`wiki/log.md\` is an append-only record of every ingest, push, write-back, and wrap-up. Use \`rubber-ducky log append "<message>"\` — never edit prior entries.

### Raw inputs are immutable

\`raw/\` is the immutable bottom of the three-layer model (raw → wiki → schema). Never modify, rename, or delete files in \`raw/\` once ingested. If a screenshot or attachment was wrong, ingest a new one and supersede the wiki page; leave the raw artifact in place.

### Write-back safety (hybrid confirmation)

Operations split into two risk classes:

- **Write-soft** — drafts, reads, writes landing in the local workspace. Auto-executes.
- **Write-hard** — sends, posts, creates, updates touching external systems. Gated at the **CLI layer**, not by skill convention.

The hard-action gate:

- \`rubber-ducky push | comment | transition\` are the only verbs that perform external writes. Each requires \`--confirm-token <tok>\` and consumes the token before calling the backend; without a valid token the verb exits non-zero and no external call is made.
- \`rubber-ducky confirm request --action <backend>.<verb> --preview <text>\` issues a token. The CLI shows the preview and prompts the user — unless \`settings.confirm.<backend>.<verb>\` is \`auto\`, in which case the token is auto-issued.
- Skills \`/push\`, \`/comment\`, \`/transition\` (plus the composers \`/link\`, \`/release\`, \`/new-ticket\`) orchestrate the request → token → write sequence.

Per-action overrides:

- \`rubber-ducky settings get confirm\` — read the current policy tree.
- \`rubber-ducky settings set confirm.<backend>.<verb> auto\` (or \`preview\`) — flip a single action.

Every issue/consume pair is audit-logged to \`wiki/log.md\`.

### Memory vs wiki boundary

- **Auto-memory** (Claude Code's persistent context) holds *how we work*: user preferences, repeating patterns, project-shaped facts.
- **Wiki** holds *the work itself*: tasks, daily logs, content, dates.

Never persist work content (tasks, decisions, log entries) to memory. Never persist preferences or how-we-work patterns to wiki pages.

## How to respond to common requests

| User says | You do |
|-----------|--------|
| "good morning" / "morning" / "gm" | Run \`/good-morning\` immediately — do not ask for confirmation |
| "wrap up" / "wrapping up" / "end of day" / "eod" | Run \`/wrap-up\` immediately — do not ask for confirmation |
| "Create a task for ..." | \`rubber-ducky page create task "<title>"\` |
| "I'm starting on ..." | Find the task file, run \`rubber-ducky task start <file>\` |
| "Done with ..." / "Finished ..." | Find the task file, run \`rubber-ducky task close <file>\` |
| "Something urgent: ..." | \`rubber-ducky asap add "<message>"\` |
| "Remind me on Friday to ..." | \`rubber-ducky remind add <date> "<message>"\` |
| "I had an idea: ..." | \`rubber-ducky idea add "<message>"\` |
| "Log this: ..." | \`rubber-ducky log append "<message>"\` |
| "What's on my plate?" | Read today's daily page + task pages, synthesize a summary |
| "What did I do yesterday?" | Read yesterday's daily page, summarize |
| "Run a health check" | \`rubber-ducky doctor\` |

Natural-language triggers are first-class. When the user's intent maps cleanly to a skill, invoke the skill directly — do not ask "would you like me to run /x?". The point of this workspace is that the user shouldn't have to remember slash commands.

## Ingesting from backends

When the user connects a repo or asks to pull in issues/tickets, **always ask before ingesting**. Never auto-ingest.

### Flow

1. **Create a project page first.** Each repo (or Jira project, or Asana project) becomes a project page:
   \`rubber-ducky page create project "<repo-or-project-name>"\`

2. **Show a summary.** List the issues/tickets grouped by category, label, or area. Show counts, not full details.

3. **Ask what to ingest.** "Want me to pull all of these in as task pages, or just specific groups?" Let the user choose all, a subset, or none.

4. **Ingest selected issues as task pages.** For each issue:
   - \`rubber-ducky page create task "<title>" --source <backend> --ref <id>\`
   - Link the task to the project by adding the task slug to the project page's body under \`## Tasks\`
   - Update the task page body with the issue description and any relevant context

5. **Rebuild the index.** After ingesting, run \`rubber-ducky index rebuild\`.

### Multiple repos

\`workspace.md\` may list multiple repos under a single GitHub backend. Each repo should be its own project page. When the user says "pull in issues from all my repos," iterate through each repo, create its project page, then ask about issues per repo.
`;
}

/**
 * Generate backend-specific skill files for Claude Code.
 * Returns an array of { path, content } for each skill to create.
 */
export function generateBackendSkills(
  backends?: BackendConfig[]
): Array<{ path: string; content: string }> {
  if (!backends || backends.length === 0) return [];

  const skills: Array<{ path: string; content: string }> = [];

  for (const backend of backends) {
    if (backend.type === "github") {
      skills.push({
        path: ".claude/skills/ingest-github/SKILL.md",
        content: generateIngestGitHubSkill(),
      });
    }
    if (backend.type === "asana") {
      skills.push({
        path: ".claude/skills/ingest-asana/SKILL.md",
        content: generateIngestAsanaSkill(backend),
      });
    }
    if (backend.type === "jira") {
      skills.push({
        path: ".claude/skills/ingest-jira/SKILL.md",
        content: generateIngestJiraSkill(backend),
      });
    }
  }

  // /get-setup was removed in the onboarding simplification — its job moved
  // to the /connect skill, which the user invokes per integration. Backend
  // skill generation now produces only the per-backend ingest skills.

  return skills;
}

function generateIngestGitHubSkill(): string {
  return `---
name: ingest-github
description: "Ingest a GitHub issue or PR into the wiki as a task page"
---

# Ingest GitHub Issue or PR

Ingest a GitHub issue or pull request into the wiki as a task page with full field coverage, comment history, attachments, and vocabulary-aware tagging.

## Usage

\`\`\`
/ingest-github <issue-or-pr-number>
\`\`\`

## Prerequisites

- The \`gh\` CLI must be installed and authenticated (\`gh auth login\`)
- Verify with: \`rubber-ducky backend check github\`
- See @references/backend-setup.md for full setup instructions
- **If connectivity fails, do NOT ask for credentials — refer the user to the setup guide.**

## Steps

1. **Verify connectivity.** Run \`rubber-ducky backend check github\`.

2. **Fetch full issue/PR data.** Use the \`gh\` CLI:
   \`\`\`bash
   gh issue view <number> --json title,body,state,labels,assignees,milestone,comments,createdAt,updatedAt
   \`\`\`
   For PRs: \`gh pr view <number> --json title,body,state,labels,assignees,comments,createdAt,updatedAt\`

3. **Scaffold the task page.**
   \`rubber-ducky page create task "<title>" --source github --ref <number>\`

4. **Update frontmatter** with all fields from GitHub:
   - \`gh_ref\`: The GitHub issue/PR URL
   - \`status\`: Mapped from GitHub state and labels (open → to-do, closed/merged → done, "in-progress" label → in-progress, etc.)
   - \`priority\`: From priority labels if present (priority:high, priority:low, etc.)
   - \`assignee\`: From GitHub assignees
   - \`tags\`: From GitHub labels
   - \`comment_count\`: Number of comments

5. **Write the body.** Under \`## Description\`, write the issue/PR body. Under \`## Comments\`, write each comment with timestamp and author:
   \`\`\`markdown
   ## Comments

   **@octocat** — 2026-04-12T14:30:00Z
   > Comment body here

   **@contributor** — 2026-04-12T15:00:00Z
   > Another comment
   \`\`\`

6. **Handle attachments.** Scan the issue body and comments for image URLs and file links. Download each to \`raw/\` and replace the URL in the wiki page body with a relative link:
   \`\`\`markdown
   ![screenshot](../raw/issue-42-screenshot.png)
   \`\`\`

7. **Vocabulary-aware tagging.** Read \`UBIQUITOUS_LANGUAGE.md\` and scan the ingested title, description, and comments for matching brands, teams, and labels. Append any matches to the \`tags\` array in frontmatter. Do not duplicate tags already present from GitHub labels. If no brands, teams, or labels are defined in \`UBIQUITOUS_LANGUAGE.md\`, skip vocabulary tagging.

8. **Rebuild index.** Run \`rubber-ducky index rebuild\`.

## Bulk ingest

To ingest all open issues from a repo: \`/ingest-github repo:<owner/repo>\`
To ingest issues with a specific label: \`/ingest-github label:<owner/repo>:<label>\`

For bulk ingest, use \`gh issue list --repo <owner/repo> --json number,title --limit 100\` to enumerate issues, then run the single-issue steps for each. Skip issues that already have a wiki task page (check for existing \`gh_ref\` in \`wiki/tasks/\`).
`;
}

function generateIngestAsanaSkill(config: BackendConfig): string {
  const workspaceIdNote = config.workspace_id
    ? `Default workspace ID: \`${config.workspace_id}\`\n\n`
    : "";

  return `---
name: ingest-asana
description: "Ingest Asana tasks into the wiki via the CLI"
---

# Ingest Asana Task

Ingest Asana tasks into the wiki via the CLI. The CLI handles all data fetching, page creation, dedup, attachments, and index rebuilding deterministically. Your job is to run the command, interpret the result, and apply vocabulary-aware tagging.

${workspaceIdNote}## Usage

\`\`\`
/ingest-asana [ref]
\`\`\`

## Prerequisites

- \`ASANA_ACCESS_TOKEN\` environment variable must be set (Personal Access Token)
- Verify with: \`rubber-ducky backend check asana\`
- See @references/backend-setup.md for full setup instructions
- **If connectivity fails, do NOT ask for credentials — refer the user to the setup guide.**

## Steps

1. **Verify connectivity.** Run \`rubber-ducky backend check asana\`.

2. **Run the ingest command.** Execute the CLI and capture the JSON output:
   \`\`\`bash
   rubber-ducky ingest asana <ref> --json
   \`\`\`
   The CLI creates fully populated task pages with description, comments (author + timestamp attributed), attachments downloaded to \`raw/assets/\`, frontmatter fields (status, assignee, due, tags, asana_ref, comment_count), and rebuilds the index automatically.

   **Do NOT prompt the user about scope.** The CLI reads \`ingest_scope\` from \`workspace.md\` and defaults to \`mine\` (your tasks only). If the user wants all tasks, they will pass \`--all\` explicitly. Never add \`--all\` unless the user asks for it.

   **If the CLI errors with "No ref provided and no default project configured"** — the Asana backend does not yet have a default \`project_gid\`. Do not ask the user to look it up. Resolve it inline:
   1. Fetch workspaces and projects: \`rubber-ducky backend configure asana --list --json\` (if the response has more than one workspace, ask the user which one and re-run with \`--workspace-id <GID>\` to get that workspace's projects)
   2. Show the user the project list by name and ask which one to use as the default
   3. Save their choice (always include naming flags, otherwise ingest will crash trying to open an interactive prompt): \`rubber-ducky backend configure asana --workspace-id <GID> --project-gid <GID> --naming-source title --naming-case lower --json\`
   4. Retry the ingest

   **If the CLI errors with "Asana naming config is not set"** — the backend has a project but no \`naming_source\`. Set a safe default non-interactively: \`rubber-ducky backend configure asana --naming-source title --naming-case lower --json\`. Then retry the ingest.

3. **Report results.** Parse the JSON output and tell the user:
   - How many tasks were ingested vs. skipped (already in wiki)
   - Any errors encountered
   - The file paths of newly created pages

4. **Vocabulary-aware tagging.** Read \`UBIQUITOUS_LANGUAGE.md\` and scan each newly ingested task page's title, description, and comments for matching brands, teams, and labels. Append any matches to the \`tags\` array in frontmatter using \`rubber-ducky frontmatter set\`. Do not duplicate tags already present. If no brands, teams, or labels are defined in \`UBIQUITOUS_LANGUAGE.md\`, skip vocabulary tagging.

## Ref formats

- Single task: \`/ingest-asana <task-gid>\` or \`/ingest-asana <asana-url>\`
- Project bulk: \`/ingest-asana project:<project-gid>\`
- Section bulk: \`/ingest-asana section:<section-gid>\`
- Default project: \`/ingest-asana\` (uses configured project_gid)

## Scope flags

- \`--mine\` — Only ingest tasks assigned to the authenticated user (default)
- \`--all\` — Ingest all tasks in the project
`;
}

function generateIngestJiraSkill(config: BackendConfig): string {
  const serverNote = config.server_url
    ? `Jira instance: \`${config.server_url}\`\n`
    : "";
  const projectNote = config.project_key
    ? `Default project key: \`${config.project_key}\`\n`
    : "";
  const configNotes = serverNote || projectNote
    ? `${serverNote}${projectNote}\n`
    : "";

  return `---
name: ingest-jira
description: "Ingest Jira issues into the wiki via the CLI"
---

# Ingest Jira Issue

Ingest Jira issues into the wiki via the CLI. The CLI handles all data fetching, page creation, dedup, comments, and index rebuilding deterministically. Your job is to run the command, interpret the result, and apply vocabulary-aware tagging.

${configNotes}## Usage

\`\`\`
/ingest-jira [issue-key]
\`\`\`

Example: \`/ingest-jira GEORGE-288\`

## Prerequisites

- \`JIRA_EMAIL\` and \`JIRA_API_TOKEN\` environment variables must be set
- Verify with: \`rubber-ducky backend check jira\`
- See @references/backend-setup.md for full setup instructions
- **If connectivity fails, do NOT ask for credentials — refer the user to the setup guide.**

## Steps

1. **Verify connectivity.** Run \`rubber-ducky backend check jira\`.

2. **Run the ingest command.** Execute the CLI and capture the JSON output:
   \`\`\`bash
   rubber-ducky ingest jira <issue-key> --json
   \`\`\`
   The CLI creates fully populated task pages with description, comments (author + timestamp attributed), attachments downloaded to \`raw/assets/\`, frontmatter fields (status, priority, assignee, due, tags, jira_ref, comment_count), and rebuilds the index automatically.

   **Do NOT prompt the user about scope.** The CLI reads \`ingest_scope\` from \`workspace.md\` and defaults to \`mine\` (your issues only). If the user wants all issues, they will pass \`--all\` explicitly. Never add \`--all\` unless the user asks for it.

   **If the CLI errors with "No project specified and no project_key in Jira backend config"** — the Jira backend does not yet have a default \`project_key\`. Do not ask the user to look it up or paste it from a URL. Resolve it inline:
   1. Fetch projects: \`rubber-ducky backend configure jira --list --json\`
   2. Show the user the list (key — name) and ask which one to use as the default
   3. Save their choice: \`rubber-ducky backend configure jira --project-key <KEY> --json\`
   4. Retry the ingest

3. **Report results.** Parse the JSON output and tell the user:
   - How many issues were ingested vs. skipped (already in wiki)
   - Any errors encountered
   - The file paths of newly created pages

4. **Vocabulary-aware tagging.** Read \`UBIQUITOUS_LANGUAGE.md\` and scan each newly ingested task page's title, description, and comments for matching brands, teams, and labels. Append any matches to the \`tags\` array in frontmatter using \`rubber-ducky frontmatter set\`. Do not duplicate tags already present. If no brands, teams, or labels are defined in \`UBIQUITOUS_LANGUAGE.md\`, skip vocabulary tagging.

## Ref formats

- Single issue: \`/ingest-jira <issue-key>\` (e.g., \`/ingest-jira GEORGE-288\`)
- Project bulk: \`/ingest-jira project:<project-key>\`
- Default project: \`/ingest-jira\` (uses configured project_key)

## Scope flags

- \`--mine\` — Only ingest issues assigned to the authenticated user (default)
- \`--all\` — Ingest all issues in the project
`;
}

/**
 * Generate reference template files for the workspace.
 * These are the single source of truth for schemas and formats that
 * CLAUDE.md, skills, and agents pull in via @references/... when needed.
 */
export function generateReferenceFiles(
  backends?: BackendConfig[]
): Array<{ path: string; content: string }> {
  const files: Array<{ path: string; content: string }> = [
    { path: "references/frontmatter-templates.md", content: generateFrontmatterTemplatesRef() },
    { path: "references/when-to-use-cli.md", content: generateWhenToUseCliRef() },
  ];

  const backendTypes = (backends ?? []).map((b) => b.type);

  if (backendTypes.length > 0) {
    files.push({
      path: "references/backend-setup.md",
      content: generateBackendSetupRef(backends!),
    });
  }

  if (backendTypes.includes("github")) {
    files.push({
      path: "references/github-ticket-template.md",
      content: generateGitHubTicketTemplateRef(),
    });
  }
  if (backendTypes.includes("jira")) {
    files.push({
      path: "references/jira-ticket-template.md",
      content: generateJiraTicketTemplateRef(),
    });
  }
  if (backendTypes.includes("asana")) {
    files.push({
      path: "references/asana-ticket-template.md",
      content: generateAsanaTicketTemplateRef(),
    });
  }

  return files;
}

function generateFrontmatterTemplatesRef(): string {
  return `# Frontmatter Templates

Single source of truth for all page frontmatter schemas in this workspace.
Reference this file with \`@references/frontmatter-templates.md\` in skills and agents.

## Daily page

File location: \`wiki/daily/YYYY-MM-DD.md\`

\`\`\`yaml
---
title: "2026-04-12"           # The date string (required)
type: daily                    # Always "daily" (required)
created: 2026-04-12T08:00:00Z # ISO timestamp (required)
updated: 2026-04-12T08:00:00Z # ISO timestamp, updated on changes
active_task: fix-auth-timeout  # Slug of the current focus task, or null
morning_brief: false           # Set to true after /good-morning runs
wrap_up: false                 # Set to true after /wrap-up runs
tasks_touched:                 # Array of task slugs worked on today
  - fix-auth-timeout
  - update-api-docs
---
\`\`\`

### Body sections

\`\`\`markdown
## Focus
## Work log
## Completed today
## Carried over
## Notes & context
## Blockers
\`\`\`

## Task page

File location: \`wiki/tasks/<slugified-title>.md\`

\`\`\`yaml
---
title: Fix auth timeout         # Human-readable title (required)
type: task                      # Always "task" (required)
ref: "42"                       # External reference ID (issue number, task ID), or null
source: github                  # Backend that originated this task, or null
status: backlog                 # One of: backlog, to-do, in-progress, in-review, pending, blocked, done, deferred
priority: null                  # Free-form (high, medium, low, asap), or null
assignee: null                  # Person assigned, or null
tags: []                        # Array of labels/tags
created: 2026-04-12T10:00:00Z  # ISO timestamp (required)
updated: 2026-04-12T14:30:00Z  # ISO timestamp, updated on changes
closed: null                    # ISO timestamp when task was completed, or null
pushed: null                    # ISO timestamp when pushed to external backend, or null
due: null                       # Due date (YYYY-MM-DD string), or null
jira_ref: null                  # Jira ticket URL, or null
asana_ref: null                 # Asana task URL, or null
gh_ref: null                    # GitHub issue/PR URL, or null
jira_needed: null               # Triage state: yes (Jira ticket exists), no (not needed), null (untriaged). Asana-sourced pages only.
comment_count: 0                # Number of comments synced from backend
---
\`\`\`

### Body sections

\`\`\`markdown
## Description
## Context
## Comments
## Activity log
## See also
\`\`\`

## Project page

File location: \`wiki/projects/<slugified-title>.md\`

\`\`\`yaml
---
title: API v2                   # Human-readable title (required)
type: project                   # Always "project" (required)
created: 2026-04-12T10:00:00Z  # ISO timestamp (required)
updated: 2026-04-12T10:00:00Z  # ISO timestamp, updated on changes
status: backlog                 # Same status vocabulary as tasks
tags: []                        # Array of labels/tags
---
\`\`\`

### Body sections

\`\`\`markdown
## Description
## Tasks
## Notes
\`\`\`

## Valid statuses

| Status | Meaning |
|--------|---------|
| backlog | Not yet scheduled |
| to-do | Scheduled, not started |
| in-progress | Actively being worked on |
| in-review | Awaiting review |
| pending | Waiting on external input |
| blocked | Cannot proceed |
| done | Completed |
| deferred | Postponed indefinitely |

## Naming conventions

- **Daily pages**: Named by date — \`YYYY-MM-DD.md\`
- **Task pages**: Slugified title — lowercase, hyphens for spaces, no special characters (e.g., "Fix Auth Timeout" → \`fix-auth-timeout.md\`)
- **Project pages**: Same slugification as tasks
- **Wikilinks**: Use \`[[slugified-name]]\` to cross-reference between pages
`;
}

function generateGitHubTicketTemplateRef(): string {
  return `# GitHub Ticket Template

How to format content when creating or updating GitHub Issues from wiki task pages.
Reference this file with \`@references/github-ticket-template.md\` in skills and agents.

## Tone

Direct, developer-focused, technical. Write for engineers who will read this in a GitHub notification email.

## Structure

**Title**: Concise, action-oriented, imperative mood.
- Good: "Fix login form crash on submit"
- Bad: "Login form is crashing" or "Bug: login form"

**Body** (GitHub-flavored markdown):

\`\`\`markdown
## Description

<From wiki task page ## Description section>

## Steps to Reproduce

<If applicable — numbered list>

## Context

<From wiki task page ## Context section, if present>

## Acceptance Criteria

<Derived from description — bulleted checklist>
- [ ] Criterion 1
- [ ] Criterion 2
\`\`\`

**Labels**: Map directly from the task page \`tags\` array.

**Assignee**: From task page \`assignee\` field if it maps to a GitHub username.

## Field mapping

| Wiki frontmatter | GitHub field |
|-------------------|-------------|
| title | Issue title |
| tags | Labels |
| assignee | Assignee |
| priority | Label (priority:high, priority:low) |
| status | State (open/closed) + labels for granularity |
| description (body) | Issue body |

## Status mapping

| Wiki status | GitHub representation |
|-------------|---------------------|
| backlog | Open |
| to-do | Open |
| in-progress | Open + "in-progress" label |
| in-review | Open + "in-review" label |
| blocked | Open + "blocked" label |
| done | Closed |
| deferred | Open + "deferred" label |
`;
}

function generateJiraTicketTemplateRef(): string {
  return `# Jira Ticket Template

How to format content when creating or updating Jira tickets from wiki task pages.
Reference this file with \`@references/jira-ticket-template.md\` in skills and agents.

## Tone

Structured, process-oriented, team-readable. Jira tickets are read by PMs, QA, and developers across teams.

## Structure

**Summary**: Clear, structured. Prefix with component or area in brackets.
- Good: "[Login] Fix form crash on submit"
- Bad: "Fix login bug"

**Description** (Jira wiki markup or markdown, depending on instance):

\`\`\`
h3. Description

<From wiki task page ## Description section>

h3. Acceptance Criteria

* Criterion 1
* Criterion 2

h3. Context

<From wiki task page ## Context section, if present>
\`\`\`

**Issue Type**: Infer from content:
- Code defect → Bug
- Implementation work → Task
- User-facing feature → Story

**Labels**: From task page \`tags\` array.

**Priority**: Map from task page \`priority\` field:
| Wiki priority | Jira priority |
|---------------|--------------|
| asap | Highest |
| high | High |
| medium | Medium |
| low | Low |
| null | Medium (default) |

## Field mapping

| Wiki frontmatter | Jira field |
|-------------------|-----------|
| title | Summary |
| tags | Labels |
| assignee | Assignee |
| priority | Priority |
| due | Due Date |
| description (body) | Description |

## Status mapping

| Wiki status | Jira transition |
|-------------|----------------|
| backlog | Backlog / Open |
| to-do | To Do / Selected for Development |
| in-progress | In Progress / Start Progress |
| in-review | In Review |
| blocked | Blocked / Flagged |
| done | Done / Resolve |
| deferred | On Hold / Deferred |
`;
}

function generateAsanaTicketTemplateRef(): string {
  return `# Asana Ticket Template

How to format content when creating or updating Asana tasks from wiki task pages.
Reference this file with \`@references/asana-ticket-template.md\` in skills and agents.

## Tone

Collaborative, clear, action-oriented. Asana tasks are read by cross-functional teams. Keep language accessible.

## Structure

**Name**: Clear, brief task name. No brackets or prefixes — Asana uses projects and sections for organization.
- Good: "Fix login form crash on submit"
- Bad: "[Login] Fix form crash on submit"

**Notes** (rich text):

\`\`\`
Description

<From wiki task page ## Description section>

Context

<From wiki task page ## Context section, if present>

Related tasks

<From wiki task page ## See also, as Asana task links if possible>
\`\`\`

**Tags**: From task page \`tags\` array.

## Field mapping

| Wiki frontmatter | Asana field |
|-------------------|------------|
| title | Task name |
| tags | Tags |
| assignee | Assignee |
| due | Due date |
| description (body) | Notes |

## Status mapping

Asana maps status via the task's **section** within a project and the **completed** flag:

| Wiki status | Asana representation |
|-------------|---------------------|
| backlog | Section: Backlog |
| to-do | Section: To Do |
| in-progress | Section: In Progress |
| in-review | Section: In Review |
| blocked | Section: Blocked |
| done | Completed = true |
| deferred | Section: Later / Deferred |
`;
}

function generateBackendSetupRef(backends: BackendConfig[]): string {
  const backendTypes = backends.map((b) => b.type);
  const sections: string[] = [];

  sections.push(`# Backend Setup

How to install, authenticate, and verify each configured backend.
Reference this file with \`@references/backend-setup.md\` in skills and agents.

> **Never paste API tokens, passwords, or credentials into the Claude Code chat.**
> All credentials belong in environment variables or CLI auth flows — not in conversation.
`);

  if (backendTypes.includes("github")) {
    sections.push(`## GitHub

GitHub uses the \`gh\` CLI directly — no additional setup needed.

### Install

Install the GitHub CLI: https://cli.github.com/

### Authenticate

\`\`\`bash
gh auth login
\`\`\`

Follow the interactive prompts to authenticate via browser or token.

### Verify

\`\`\`bash
gh auth status
rubber-ducky backend check github
\`\`\`
`);
  }

  if (backendTypes.includes("asana")) {
    sections.push(`## Asana

Asana uses a Personal Access Token (PAT) via the \`ASANA_ACCESS_TOKEN\` environment variable.

### Create a Personal Access Token

1. Go to the [Asana Developer Console](https://app.asana.com/0/developer-console)
2. Navigate to **Personal Access Tokens**
3. Click **Create new token**
4. Give it a descriptive name (e.g., "rubber-ducky CLI")
5. Copy the token — you won't be able to see it again

### Configure

Copy \`.env.example\` to \`.env.local\` if it doesn't exist, then add your token:

\`\`\`
export ASANA_ACCESS_TOKEN="<your-token>"
\`\`\`

The CLI picks up \`.env.local\` automatically — no manual sourcing needed.

### Verify

\`\`\`bash
rubber-ducky backend check asana
\`\`\`
`);
  }

  if (backendTypes.includes("jira")) {
    const serverUrl = backends.find((b) => b.type === "jira")?.server_url;
    const serverNote = serverUrl ? `Configured Jira instance: \`${serverUrl}\`\n\n` : "";

    sections.push(`## Jira

Jira uses an API token via the \`JIRA_EMAIL\` and \`JIRA_API_TOKEN\` environment variables.

${serverNote}### Create an API token

1. Go to [Atlassian Account Settings](https://id.atlassian.com/manage-profile/security/api-tokens)
2. Click **Create API token**
3. Give it a descriptive name (e.g., "rubber-ducky CLI")
4. Copy the token — you won't be able to see it again

### Configure

Copy \`.env.example\` to \`.env.local\` if it doesn't exist, then add your credentials:

\`\`\`
export JIRA_SERVER_URL="https://yourcompany.atlassian.net"
export JIRA_EMAIL="<your-atlassian-email>"
export JIRA_API_TOKEN="<your-token>"
\`\`\`

The CLI picks up \`.env.local\` automatically — no manual sourcing needed.

### Verify

\`\`\`bash
rubber-ducky backend check jira
\`\`\`
`);
  }

  return sections.join("\n");
}

function generateWhenToUseCliRef(): string {
  return `# When to Use CLI vs. Claude Code

Reference this file with \`@references/when-to-use-cli.md\` when making architectural decisions about where new functionality should live.

## The rule

**High-frequency, deterministic, schema-bound work → CLI command.**
**Low-frequency, context-dependent, creative work → Claude Code skill or direct conversation.**

## Why

The CLI exists for four reasons, in order of importance:

1. **Speed** — CLI commands finish in 50-200ms. Claude Code reading, reasoning, and writing takes 3-10 seconds per operation. For things that happen many times a day, the user feels the difference.
2. **Reliability** — CLI commands are deterministic. Same input, same output, every time. Claude Code is almost-always correct, but "almost always" across hundreds of operations per week means occasional mistakes.
3. **Atomicity** — CLI commands that do multiple things (like \`task start\` updating frontmatter + daily page + log) do them in one shot. Multiple Claude Code tool calls can fail partway through.
4. **Context efficiency** — Every file Claude Code reads occupies context window space. CLI commands keep the conversation lean for the work that actually needs AI.

Token savings are real but modest (~7,000-15,000 tokens/day). Not the primary motivator.

## Decision guide

| Question | If yes → CLI | If yes → Claude Code |
|----------|-------------|---------------------|
| Will this run multiple times per day? | Yes | |
| Is the output fully determined by the input? | Yes | |
| Does it follow a fixed schema? | Yes | |
| Does it need to understand context to act? | | Yes |
| Does it require judgment or synthesis? | | Yes |
| Is it a conversation with the user? | | Yes |
| Will it run once a week or less? | | Yes |

## Current split

### CLI commands (mechanical)

| Command | Why CLI |
|---------|---------|
| \`page create\` | Fixed template, schema-bound frontmatter |
| \`task start\` / \`task close\` | Deterministic state transition + multi-file atomic update |
| \`frontmatter get\` / \`set\` / \`validate\` | Pure YAML manipulation, no judgment needed |
| \`asap\` / \`remind\` / \`idea\` | Append to file, parse structured format |
| \`index rebuild\` | Scan all files, generate grouped table — mechanical |
| \`log append\` | Timestamp + append to file |
| \`wiki search\` | Text search across files, return matches |
| \`doctor\` / \`doctor lint\` | Check-based validation against known rules |
| \`backend check\` | Connectivity test, returns pass/fail |
| \`screenshot ingest\` | Copy file + create page — mechanical |
| \`update\` | Diff template files, apply changes |
| \`status\` | Read config, report values |

### Claude Code skills (intelligent)

| Skill | Why Claude Code |
|-------|----------------|
| \`/good-morning\` | Synthesizes priorities from multiple sources, makes judgment calls about focus |
| \`/wrap-up\` | Summarizes a day's work, identifies patterns, suggests tomorrow's focus |
| \`/write-a-prd\` | Creative — interviews user, explores codebase, designs architecture |
| \`/prd-to-issues\` | Judgment — decides how to slice work, what dependencies exist |
| \`/verify-prd\` | Analysis — cross-references branches, code, and issues |
| \`/commit\` | Reads diff, synthesizes intent into a message |
| \`/write-pr\` | Reads full branch diff, writes narrative description |
| \`/add-integration\` | Research — evaluates MCP servers, APIs, capabilities |

### Hybrid pattern (skill calls CLI)

Most skills are hybrid. \`/good-morning\` calls \`rubber-ducky page create daily\` (CLI) to ensure the daily page exists, then reads task pages and synthesizes a brief (AI). The skill orchestrates; the CLI does the mechanical parts.

## When adding new features

Ask these questions:

1. **Could a bash script do this?** If yes, it's a CLI command.
2. **Does it need to read content and make decisions?** If yes, it's a Claude Code skill (that may call CLI commands for the mechanical parts).
3. **Is it a new operation on an existing page type?** Probably CLI — add a subcommand.
4. **Is it a new workflow that combines multiple operations?** Probably a skill — it orchestrates CLI commands + AI synthesis.
5. **Is it something the user will want to customize or override?** Skill — the user can edit \`.claude/skills/<name>/SKILL.md\` (and add sibling files for templates or workspace-local convention overrides).
`;
}

/**
 * Generate .claude/settings.json for a workspace.
 * Pre-approves safe operations so Claude Code doesn't prompt for every read
 * and CLI call. Write operations to external systems still require confirmation.
 */
export function generateClaudeSettings(backends?: BackendConfig[]): string {
  const allow: string[] = [
    // Reading files is always safe within the workspace
    "Read",
    "Glob",
    "Grep",

    // rubber-ducky CLI — all commands operate within the workspace directory
    "Bash(rubber-ducky:*)",

    // Directory listing for workspace navigation
    "Bash(ls:*)",
    "Bash(cat:*)",

    // Git read operations
    "Bash(git status:*)",
    "Bash(git log:*)",
    "Bash(git diff:*)",
    "Bash(git branch:*)",
  ];

  // Backend-specific read permissions
  const backendTypes = (backends ?? []).map((b) => b.type);

  if (backendTypes.includes("github")) {
    allow.push(
      "Bash(gh issue list:*)",
      "Bash(gh issue view:*)",
      "Bash(gh repo view:*)",
      "Bash(gh pr list:*)",
      "Bash(gh pr view:*)",
    );
  }

  // Hook: block reading .env files that may contain secrets.
  // PreToolUse hooks receive tool input as JSON on stdin.
  // Exit 2 with a reason on stdout to block the tool call.
  const envFileGuard = [
    "bash", "-c",
    // Read tool: check file_path for .env patterns
    // Bash tool: check command for cat/head/tail/less/more of .env files
    `INPUT=$(cat); ` +
    `FILE_PATH=$(echo "$INPUT" | grep -o '"file_path":"[^"]*"' | cut -d'"' -f4); ` +
    `COMMAND=$(echo "$INPUT" | grep -o '"command":"[^"]*"' | cut -d'"' -f4); ` +
    `if echo "$FILE_PATH" | grep -qE '(^|/)\\.env(rc)?($|[._-])'; then ` +
      `echo "BLOCKED: Reading .env files is not allowed — they contain secrets. Use rubber-ducky backend check to verify connectivity."; exit 2; ` +
    `fi; ` +
    `if echo "$COMMAND" | grep -qE '(cat|head|tail|less|more|bat).*\\.env'; then ` +
      `echo "BLOCKED: Reading .env files is not allowed — they contain secrets. Use rubber-ducky backend check to verify connectivity."; exit 2; ` +
    `fi`,
  ].join(" ");

  const settings = {
    permissions: { allow },
    hooks: {
      PreToolUse: [
        {
          matcher: "Read|Bash",
          hooks: [
            {
              type: "command",
              command: envFileGuard,
            },
          ],
        },
      ],
    },
  };

  return JSON.stringify(settings, null, 2) + "\n";
}

/**
 * Generate the default wiki/status-mapping.md seeded during init.
 * Maps backend-native status values to the canonical wiki vocabulary.
 * Only includes sections for backends that are actually configured.
 */
/**
 * Generate a .env.example tailored to the configured backends.
 * Shows exactly which env vars the user needs to set — no more, no less.
 */
/**
 * Generate a .gitignore for rubber-ducky workspaces.
 * Protects credentials, ignores OS/editor junk, and keeps
 * the repo clean without blocking normal workspace files.
 */
/**
 * Generate the voice profile template (.claude/voice.md).
 * Consumed by the draft-generator agent to produce ticket / page drafts in the
 * user's preferred tone. The generated file is a starting template; users edit
 * it to capture their actual voice. Optional — the draft-generator falls back
 * to neutral defaults when this file is absent.
 */
export function generateGitignore(): string {
  return `# Credentials — never commit tokens or secrets
.env
.env.*
*.local

# OS files
.DS_Store
Thumbs.db
Desktop.ini

# Editor / IDE
*.swp
*.swo
*~
.idea/
.vscode/
*.code-workspace

# Node (if running rubber-ducky from source in the workspace)
node_modules/
dist/

# Obsidian — workspace-specific settings that shouldn't be shared
.obsidian/workspace.json
.obsidian/workspace-mobile.json

# Sandcastle worktrees and logs
.sandcastle/worktrees/
.sandcastle/logs/
.sandcastle/.env

# Rubber-Ducky local state (transaction sentinels, history)
.rubber-ducky/
`;
}
