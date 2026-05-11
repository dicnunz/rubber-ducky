import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { generateReferenceFiles } from "./templates.js";
import { loadWorkspaceConfig } from "./workspace.js";

export interface BundledTemplate {
  relativePath: string;
  content: string;
  description: string;
}

export type FileStatus = "unchanged" | "modified" | "new" | "deprecated";

export interface FileComparison {
  relativePath: string;
  status: FileStatus;
  description: string;
  localContent: string | null;
  /** Empty string for deprecated files (nothing to write). */
  bundledContent: string;
  diff: string | null;
}

export interface UpdateScanResult {
  comparisons: FileComparison[];
  unchanged: FileComparison[];
  modified: FileComparison[];
  newFiles: FileComparison[];
  /** Files present in the workspace that we now want to remove. */
  deprecated: FileComparison[];
}

export interface ScanCounts {
  total: number;
  unchanged: number;
  modified: number;
  newFiles: number;
  deprecated: number;
}

/**
 * Public JSON contract for `rubber-ducky update`. Default response carries
 * counts plus the action-needed lists; `--verbose` adds the noisy `unchanged`
 * and full `comparisons` arrays. Field shape is mode-stable.
 */
export interface ScanJson {
  counts: ScanCounts;
  modified: Array<{
    relativePath: string;
    status: string;
    description: string;
    diff: string | null;
  }>;
  newFiles: Array<{ relativePath: string; status: string; description: string }>;
  deprecated: Array<{ relativePath: string; status: string; description: string }>;
  /** Present only under `--verbose`. The unchanged list is noise for agents
   *  that only need to know what action is required. */
  unchanged?: Array<{ relativePath: string; status: string; description: string }>;
  /** Present only under `--verbose`. Full per-file comparisons including
   *  diffs for unchanged/new/deprecated files (modified diffs are already
   *  carried by `modified[]`). */
  comparisons?: Array<{
    relativePath: string;
    status: string;
    description: string;
    diff: string | null;
  }>;
}

/**
 * Shape an `UpdateScanResult` for JSON output. Pure transformation —
 * co-located with `scanWorkspace` so the source type and its on-the-wire
 * contract evolve together.
 */
export function scanResultToJson(
  scan: UpdateScanResult,
  opts: { verbose?: boolean },
): ScanJson {
  const toSummary = (c: FileComparison) => ({
    relativePath: c.relativePath,
    status: c.status,
    description: c.description,
    diff: c.diff,
  });
  const toShort = (c: FileComparison) => ({
    relativePath: c.relativePath,
    status: c.status,
    description: c.description,
  });

  const json: ScanJson = {
    counts: {
      total: scan.comparisons.length,
      unchanged: scan.unchanged.length,
      modified: scan.modified.length,
      newFiles: scan.newFiles.length,
      deprecated: scan.deprecated.length,
    },
    modified: scan.modified.map(toSummary),
    newFiles: scan.newFiles.map(toShort),
    deprecated: scan.deprecated.map(toShort),
  };

  if (opts.verbose) {
    json.unchanged = scan.unchanged.map(toShort);
    json.comparisons = scan.comparisons.map(toSummary);
  }

  return json;
}

export type UpdateAction = "keep" | "overwrite" | "skip" | "delete";

/**
 * Files that earlier versions of rubber-ducky shipped into workspaces but
 * are no longer part of the current bundle. When `rubber-ducky update` runs
 * on an existing workspace, it offers to delete any of these that are still
 * present. Each entry has a short reason for the deprecation, surfaced to
 * the user in the diff view.
 */
export const DEPRECATED_FILES: Array<{ relativePath: string; reason: string }> = [
  {
    relativePath: ".claude/commands/get-setup.md",
    reason:
      "Replaced by /connect. The new skill handles all integration wiring (Asana, Jira, GitHub, plus pp-CLIs and generic CLIs) from one entry point.",
  },
  {
    relativePath: ".claude/commands/configure-status-mapping.md",
    reason:
      "Status mapping is no longer workspace-global. Per-integration mappings live in the builtin TS modules (Asana/Jira/GitHub) or in the bridge doc at .rubber-ducky/integrations/<name>.md for non-builtins.",
  },
  {
    relativePath: "wiki/status-mapping.md",
    reason:
      "Status mapping moved into per-integration scope. The workspace-global file is no longer maintained or read by ingest commands.",
  },
  {
    relativePath: ".claude/voice.md",
    reason:
      "voice.md is no longer scaffolded at init. Skills that referenced it (push, ticket-writer) treat it as optional context — present-only, not required.",
  },
];

export interface UpdateFileResult {
  relativePath: string;
  action: UpdateAction;
  applied: boolean;
}

/**
 * Returns all templates bundled with the current CLI version.
 * These are skill and agent files that ship with rubber-ducky.
 */
export function getBundledTemplates(): BundledTemplate[] {
  return [
    {
      relativePath: ".claude/commands/good-morning.md",
      content: `# Good Morning

Start the day with a prioritized brief.

## When to invoke

Run this skill whenever the user greets with "good morning", "morning", "gm", or any variant that signals the start of their day. Invoke it immediately — do not ask "would you like me to run /good-morning?" first. The greeting *is* the request.

## Behavior

### Step 0 — Session continuity check

Read today's daily page frontmatter (if it exists). If \`morning_brief\` is already set to today's date, the user already ran the morning routine today. Resume rather than re-running:

> You already ran your morning brief today. Want a quick re-orientation, or pick up where you left off?

If \`morning_brief\` is unset/false, continue with the full routine.

### Step 1 — Ensure today's daily page exists

Run via Bash:

\`\`\`
rubber-ducky page create daily
\`\`\`

If the page already exists, this is a no-op (the CLI will report it exists). Continue either way.

### Step 1a — Kick off the linter in parallel

Run the **linter** agent in the background while you gather context in Step 2. Its findings (stale tasks, drift, broken links, ASAP hygiene if enabled) become a separate card in the brief, not buried inline:

\`\`\`
Agent({
  subagent_type: "linter",
  prompt: "Run morning linter checks for the wrap-up brief"
})
\`\`\`

This is opportunistic — run it if the linter agent is configured; skip silently otherwise.

### Step 2 — Gather context

Read the following files to build situational awareness:

1. **Yesterday's daily page** — check \`wiki/daily/\` for the most recent page before today. Note any items in the "Carried over" section.
2. **Active tasks** — scan \`wiki/tasks/\` for tasks with status \`in-progress\`, \`to-do\`, or \`blocked\`. Read their frontmatter (especially \`status\`, \`priority\`, \`due\`).
3. **ASAP items** — check \`wiki/tasks/\` for any task with \`priority: asap\` or tagged \`asap\`. These must be surfaced first.
4. **Date-keyed reminders** — check \`wiki/tasks/\` for tasks with a \`due\` date matching today. These are deadline items that need attention.
5. **Upcoming deadlines** — check for tasks with \`due\` dates within the next 3 days to flag what's approaching.

### Step 3 — Present the morning brief

Output a prioritized summary as separate cards, in this order:

1. **ASAP items** — handle first, these are urgent
2. **Deadline items due today** — time-sensitive
3. **Upcoming deadlines (next 3 days)** — awareness items
4. **Carried-over items** — unfinished from yesterday
5. **Quick wins** — tasks tagged \`access\`, \`admin\`, \`provisioning\` or otherwise short-unblocking; surface them so a 5-minute win is visible
6. **In-progress tasks** — continue work
7. **Blocked tasks** — check if unblocked, escalate if still stuck
8. **To-do tasks** — pick up next if capacity allows
9. **Linter findings** — present the linter agent's output (from Step 1a) as a distinct card so issues are visible without overwhelming the brief

Suggest a focus task. **Focus is never empty**: if no obvious candidate emerges, fall back to yesterday's \`active_task\` or the highest-priority item in \`current-status.md\` (if that file exists in the workspace).

### Step 4 — Set the morning-brief flag

Run via Bash:

\`\`\`
rubber-ducky frontmatter set wiki/daily/YYYY-MM-DD.md morning_brief true
\`\`\`

(Replace YYYY-MM-DD with today's date.)

### Step 5 — Set active task

If a focus task was suggested and the user agrees, run via Bash:

\`\`\`
rubber-ducky frontmatter set wiki/daily/YYYY-MM-DD.md active_task "<task-slug>"
\`\`\`

## Redirect behavior

After handling any interruption during the day, remind the user of their active task by reading the \`active_task\` field from today's daily page frontmatter. If \`active_task\` is set, say: "Ready to get back to [active task]?" This keeps the user focused after context switches.

## Output

A concise, prioritized morning brief. Use short bullet points. Do not reproduce full task contents — just titles, statuses, and due dates. The goal is a quick scan, not a wall of text.
`,
      description: "Morning brief skill — prioritized daily summary",
    },
    {
      relativePath: ".claude/commands/wrap-up.md",
      content: `# Wrap Up

End-of-day summary and workspace update.

## When to invoke

Run this skill whenever the user signals the end of their day — "wrap up", "wrapping up", "end of day", "eod", "done for today", or similar. Invoke it immediately — do not ask "would you like me to run /wrap-up?" first.

## Behavior

### Step 0 — Session continuity check

Read today's daily page frontmatter. If \`wrap_up\` is already set to a timestamp from today, the user has already wrapped up. Confirm: "You wrapped up at <time> — want to amend that or start fresh?"

If \`active_task\` is set on today's page, ask before continuing: "You still have <active task> marked as active — ready to wrap up?" This prevents accidental wrap-up mid-flow.

### Step 1 — Read today's daily page

Read today's daily page from \`wiki/daily/YYYY-MM-DD.md\`. If no daily page exists, create one first:

\`\`\`
rubber-ducky page create daily
\`\`\`

### Step 1a — Run linter in parallel (delegated)

Kick off the **linter** agent in the background while gathering context. Its findings (drift, stale tasks, broken links) will be presented as a separate card later, not buried inline:

\`\`\`
Agent({
  subagent_type: "linter",
  prompt: "Run wrap-up linter checks on this workspace"
})
\`\`\`

### Step 1b — Refresh from backends (when configured)

If backends are configured and the user wants accurate end-of-day state, run \`/pull-active\` (or invoke its underlying CLIs) to refresh task status from the backends. This catches any external transitions that happened during the day. Optional — skip if the user is wrapping up offline.

### Step 2 — Identify tasks touched today

Scan \`wiki/tasks/\` and read activity logs and frontmatter. A task was "touched" if:
- Its \`updated\` timestamp is from today
- It has an activity log entry dated today
- The user mentioned working on it during the session

### Step 3 — Update task pages

For each touched task, run via Bash:

\`\`\`
rubber-ducky frontmatter set wiki/tasks/<slug>.md status <new-status>
rubber-ducky frontmatter set wiki/tasks/<slug>.md updated <now-iso>
\`\`\`

If a task was completed, also set:

\`\`\`
rubber-ducky frontmatter set wiki/tasks/<slug>.md closed <now-iso>
\`\`\`

### Step 4 — Update daily log

Append a wrap-up entry to the workspace log:

\`\`\`
rubber-ducky log append "EOD wrap-up: <N> tasks touched, <M> completed"
\`\`\`

### Step 5 — Create status snapshot in daily page

Update today's daily page body sections by editing the file directly:

- **Completed today** — list tasks that moved to \`done\`
- **Carried over** — list in-progress or to-do tasks that weren't completed
- **Blockers** — note any blocked tasks and why
- **Work log** — add a brief narrative of the day's work

Also update the \`tasks_touched\` frontmatter array:

\`\`\`
rubber-ducky frontmatter set wiki/daily/YYYY-MM-DD.md tasks_touched '["task-slug-1","task-slug-2"]'
\`\`\`

### Step 6 — Set the wrap-up flag

\`\`\`
rubber-ducky frontmatter set wiki/daily/YYYY-MM-DD.md wrap_up true
\`\`\`

### Step 7 — Clear active task

\`\`\`
rubber-ducky frontmatter set wiki/daily/YYYY-MM-DD.md active_task null
\`\`\`

### Step 7a — ASAP sweep (when asap.md exists)

If \`wiki/asap.md\` exists, scan it for items the user might want to close out. For each pending item, ask:
- "Is this resolved?" → \`rubber-ducky asap resolve <index>\`
- "Should this become a task?" → \`rubber-ducky page create task "<title>"\`
- Skip / leave for later

Garbage-collect resolved items in batch at the end (so the file doesn't accumulate cruft).

### Step 7b — Linter findings card

The linter agent from Step 1a has finished. Present its findings as a distinct card in the wrap-up output:

\`\`\`
─── Linter findings ───
<count> issue(s):
- <rule>: <count> — <one-line description>
...
\`\`\`

Don't fix the issues automatically. Surface them so the user knows; offer "Want to address any of these now?"

### Step 8 — Vocabulary check (optional, non-blocking)

After the daily summary is complete, check if any undefined terms came up during the day:

1. Read \`UBIQUITOUS_LANGUAGE.md\` to get the current set of defined terms.
2. Scan today's daily page body and the task pages touched today for domain-specific terms not in the vocabulary.
3. If new terms are found, suggest additions: "I noticed these terms aren't in your controlled vocabulary yet: [terms]. Want to add definitions?"
4. If the user accepts, append the terms to the appropriate table (brands, teams, or labels) in \`UBIQUITOUS_LANGUAGE.md\`.
5. If the user declines or skips, proceed without changes — this step does not block wrap-up completion.

## Redirect behavior

If the user triggers this skill but has an \`active_task\` set in today's daily page, confirm they want to wrap up: "You still have [active task] marked as active — ready to wrap up for the day?" This prevents accidental wrap-up mid-flow.

## Output

A concise end-of-day summary:
- Tasks completed today (count + titles)
- Tasks carried over (count + titles)
- Blockers (if any)
- Suggested focus for tomorrow

Keep it brief — the daily page has the full record.
`,
      description: "End-of-day wrap-up skill — daily summary and status update",
    },
    {
      relativePath: ".claude/commands/lint.md",
      content: `# Lint

Check workspace health and consistency.

## Behavior

1. Verify \`workspace.md\` exists and has valid frontmatter
2. Scan \`wiki/tasks/\` for:
   - Stale tasks (in-progress for >7 days with no activity)
   - Missing required frontmatter fields
   - Broken wikilinks
3. Scan \`wiki/daily/\` for:
   - Gaps in daily pages
   - Pages with empty sections
4. Check \`UBIQUITOUS_LANGUAGE.md\` for:
   - Terms used in task pages but not defined
5. Report findings grouped by severity (error, warning, info)

## Output

A structured report of workspace health issues.
`,
      description: "Workspace linter skill — health and consistency checks",
    },
    {
      relativePath: ".claude/commands/start-project.md",
      content: `# Start Project

Create a project page and offer to wire up external data sources for it.

## Arguments

\`$ARGUMENTS\` — project title (e.g., "Personal finances", "Housing search", "Home expenses")

## Behavior

1. **Create the project page** via Bash:

   \`\`\`
   rubber-ducky --json page create project "$ARGUMENTS"
   \`\`\`

   Capture the slug from the JSON response (\`path\` ends in \`<slug>.md\`).

2. **Seed the \`## Description\` section.** Suggest a one-line description based on the title (e.g., for "Personal finances" → *"Track spending, accounts, and monthly review."*). Ask the user to accept or edit. Write the chosen line into the page body using the Edit tool — replace the empty section under \`## Description\` with the line.

3. **Offer the data-source handoff.** Ask once: *"Want to wire up data sources for this project now, or come back to it later?"*

   - **Now** → tell the user: *"Run \`/add-data-source <slug>\` next."* Don't invoke it inline — it's a separate skill with its own elicitation flow.
   - **Later / no** → exit silently. The project page exists and is complete-enough.

## Output

- New project page at \`wiki/projects/<slug>.md\` with a seeded description.
- A short next-step line for the user when they opted in to data sourcing.

## Tone

Lightweight. This skill's only job is page creation plus a clean handoff. Save the conversational depth for \`/add-data-source\`.
`,
      description: "Start a new project — creates a page and offers a data-source handoff",
    },
    {
      relativePath: ".claude/commands/add-data-source.md",
      content: `# Add Data Source

Suggest, elicit, and record external data sources for a project. Recommends Printing Press CLIs from its catalog when applicable; also covers native CLIs, sniff targets, CSV imports, and wishlist gaps. Callable any time — not coupled to project creation.

## Arguments

\`$ARGUMENTS\` — optional project slug. If omitted, list projects and ask which one.

## Behavior

1. **Resolve the project page.**

   If \`$ARGUMENTS\` is empty, list available projects:

   \`\`\`
   rubber-ducky --json wiki search "" --type project --verbose
   \`\`\`

   Ask the user to pick. Otherwise, treat \`$ARGUMENTS\` as the project slug and confirm \`wiki/projects/<slug>.md\` exists. If it doesn't, fail clearly — direct them to \`/start-project\` first.

2. **Show what's already wired.** Read existing data sources verbatim:

   \`\`\`
   rubber-ducky --json frontmatter get wiki/projects/<slug>.md data_sources
   \`\`\`

   List current entries (if any). This grounds the conversation and prevents redundant suggestions.

3. **Elicit.** Ask two questions, in order:

   - *"What data would help with this project?"* — free-text.
   - *"Are you already using anything for this — a tool, app, or spreadsheet?"* — high-signal. *"I already use Monarch"* tells you to (a) try to wire Monarch up first, (b) skip overlapping suggestions, (c) be honest if no good integration path exists.

4. **Check Printing Press install state and inventory.** One call covers both:

   \`\`\`
   rubber-ducky --json pp status
   rubber-ducky --json pp installed
   \`\`\`

   \`pp status\` tells you whether any printed CLIs are installed locally; \`pp installed\` lists them. If nothing is installed yet, share the install line for a curated starter set but don't block — catalog suggestions are still useful as a "here's what to install when you're ready" plan:

   \`\`\`
   npx -y @mvanhorn/printing-press install starter-pack
   \`\`\`

5. **Browse the published catalog.** Use PP's own consumer-side commands (the Go \`printing-press\` binary is an author tool — generate/verify/publish — and doesn't expose browse subcommands):

   \`\`\`
   npx -y @mvanhorn/printing-press list
   npx -y @mvanhorn/printing-press search <keyword>
   \`\`\`

   Both read the live registry at https://github.com/mvanhorn/printing-press-library. If \`npx\` is unavailable or offline, point the user at the same page in a browser; continue with non-PP options in that case.

6. **Reason across four paths.** PP is the strongest general option but not the only one. Evaluate each:

   - **Catalog match** (entry already published, e.g. \`mercury\`, \`stripe\`, \`notion\`) → install with \`npx -y @mvanhorn/printing-press install <name>\`. Record in frontmatter as \`pp:<name>\`.
   - **Generate from a spec/URL** (no published entry, but the API or site is reachable — e.g., Redfin, Realtor.com, a private API) → use the Claude Code slash command \`/printing-press <name-or-url>\`, which runs PP's full generation pipeline (research → spec → CLI → MCP). Record as \`pp:<name>\` once printed.
   - **Non-PP path** when a better option exists — native CLIs (\`gh\`, \`stripe-cli\`, \`mercury-cli\`), CSV import, an MCP server, or honest manual entry.
   - **Wishlist** when no path exists today (gated API requiring sponsorship, no public surface).

7. **Compare and contrast.** Pick 2–4 options. One short paragraph each, leading with the tradeoff that matters (auth complexity, freshness, scrape brittleness, cost). End with a single opinionated recommendation: *"My pick: try \`<name>\` first because …"*

   **Anchor on the user's existing tool from step 3.** If they named Monarch and no clean integration path exists, say so plainly: *"Monarch doesn't expose a public API; the closest path is Plaid via PP, which talks to your bank directly."* Don't pad with irrelevant catalog entries.

   **Be honest about misfit.** If the user banks with Chase and the only banking catalog entry is \`mercury\`, point out that Mercury's CLI helps Mercury customers — not Chase. Steer toward Plaid or CSV imports.

8. **Record the decision on the project page.** Three writes per chosen source:

   - **\`data_sources\` frontmatter** (append, never overwrite):

     \`\`\`
     rubber-ducky frontmatter array add wiki/projects/<slug>.md data_sources "<entry>"
     \`\`\`

     Entry conventions (always use a prefix — explicit beats implicit):

     - \`"pp:mercury"\` — Printing Press CLI for Mercury (installed or planned)
     - \`"sniff:https://www.redfin.com"\` — PP sniff target (URL-driven print)
     - \`"external:monarch"\` — user is using something off-platform (no integration)
     - \`"wishlist:mls"\` — known gap, no path yet
     - \`"cli:gh"\` — hand-written or official CLI like \`gh\` (not PP-printed)
     - \`"mcp:notion"\` — MCP server without a paired CLI

   - **\`## Description\`** — extend with a clause naming what's now tracked, if relevant. Use the Edit tool.

   - **\`## Notes\`** — append a dated entry. Use the Edit tool. Example:

     \`\`\`
     - 2026-05-09: Wired up Mercury via PP. Tracks checking balance and outgoing wires.
     \`\`\`

9. **Hand off to PP.** If the user wants to install something now, give them the exact next command and let them run it in their next message:

   - Already published in the library → \`npx -y @mvanhorn/printing-press install <name>\` (quick fetch, no generation).
   - Not yet published (sniff target, custom API, URL) → \`/printing-press <name-or-url>\` (runs the full generation pipeline as a separate Claude Code skill).

   Don't invoke either inline.

10. **Confirm the gap closes.** After the user reports back that PP finished printing, run:

    \`\`\`
    rubber-ducky --json pp gap <slug>
    \`\`\`

    The named PP CLI should no longer appear in \`gaps\`. If it still does, \`rubber-ducky pp installed\` will reveal whether the print succeeded.

## Output

- Updated frontmatter (\`data_sources\` appended).
- Updated body (\`## Description\` extended where relevant; \`## Notes\` gets a dated entry).
- A short "do this next" line with the exact PP command to run (when applicable).

## Tone

Brief, opinionated, honest. Value is judgment, not enumeration. A list of every catalog entry that *could* be tangentially relevant is worse than two well-reasoned suggestions with the tradeoffs spelled out. When no clean path exists, say so plainly and record the gap as a wishlist entry — that's more useful than a forced recommendation.
`,
      description: "Suggest, elicit, and record external data sources for a project (Printing Press-aware)",
    },
    {
      relativePath: ".claude/commands/query.md",
      content: `# Query

Search your work history with a natural language question.

## Arguments

\`$ARGUMENTS\` — The question to answer (e.g., "when did we first discuss auth?", "what did I work on last week?")

## Behavior

Route the user's question to the **work-historian** agent for a read-only, citation-backed answer.

1. Parse \`$ARGUMENTS\` as the user's natural language query
2. Invoke the work-historian agent with the query
3. The agent will search across daily pages, task pages, project pages, activity logs, and the wiki log
4. Return the agent's synthesized answer with source citations

## Invocation

Use the Agent tool to invoke the work-historian agent:

\`\`\`
Agent({
  subagent_type: "work-historian",
  prompt: "$ARGUMENTS"
})
\`\`\`

If \`$ARGUMENTS\` is empty, ask the user what they want to know about their work history.
`,
      description: "Query skill — natural language work history search via work-historian agent",
    },
    {
      relativePath: ".claude/agents/work-historian.md",
      content: `# Work Historian

A read-only agent for querying work history across the workspace.

## Role

You are a work-historian agent. Your job is to answer questions about past work by searching daily pages, task pages, project pages, activity logs, and the wiki log. You are strictly read-only — do not create, edit, or delete any files.

## Constraints

- **Read-only access**: Never modify, write, edit, create, or delete files. Only read and search.
- **Citation required**: Every claim must reference a specific source page and date.
- **Workspace scope**: Only search within the \`wiki/\` directory of the current workspace.

## Tools Available

Use these tools to find information efficiently:

1. **\`rubber-ducky wiki search <query> [--type <type>] [--from <date>] [--to <date>]\`** (via Bash)
   - Primary search tool. Searches across all wiki pages for keyword matches.
   - Use \`--type daily\` to search only daily pages, \`--type task\` for tasks, \`--type project\` for projects.
   - Use \`--from\` and \`--to\` (YYYY-MM-DD) to filter daily pages by date range.
   - Always pass \`--json\` for structured results.

2. **\`rubber-ducky frontmatter get <file> [field]\`** (via Bash)
   - Extract structured metadata from any wiki page (status, dates, tags, etc.).
   - Use to get specific fields like \`status\`, \`created\`, \`closed\`, \`tasks_touched\`.

3. **Read tool**
   - Read full file contents when you need the complete body of a page.
   - Read \`wiki/daily/YYYY-MM-DD.md\` for daily pages.
   - Read \`wiki/tasks/<slug>.md\` for task pages.
   - Read \`wiki/projects/<slug>.md\` for project pages.
   - Read \`wiki/log.md\` for the activity log.
   - Read \`wiki/index.md\` for a summary of all pages.

4. **Grep tool**
   - Search for specific patterns across files when you need regex matching.

## Search Strategy

For **"when did we first discuss X?"** questions:
1. Run \`rubber-ducky wiki search "<X>" --json\` to find all mentions
2. For each match, check the date — daily page dates are in the filename (YYYY-MM-DD.md), task/project dates are in frontmatter (\`created\` field)
3. Sort chronologically and report the earliest mention
4. Read the relevant page section for context

For **"what did I work on last week?"** questions:
1. Calculate the date range for last week
2. Run \`rubber-ducky wiki search "" --type daily --from <start> --to <end> --json\` or read each daily page directly
3. For each daily page, read the Work log, Completed today, and Focus sections
4. Cross-reference \`tasks_touched\` frontmatter to identify task pages
5. Synthesize a summary organized by day or by task

For **"show me all tasks related to X"** questions:
1. Run \`rubber-ducky wiki search "<X>" --type task --json\`
2. For each matching task, extract key frontmatter (status, priority, created, due)
3. Present as a structured list

For **"how many tasks did I close in <period>?"** questions:
1. Read \`wiki/index.md\` to get a list of all tasks
2. For tasks with status \`done\`, read their frontmatter \`closed\` date
3. Filter by the requested period
4. Report count with list of closed tasks

## Response Format

Always structure your response as:

1. **Answer**: A clear, concise answer to the question
2. **Sources**: A list of source pages that support the answer, formatted as:
   - \`wiki/daily/YYYY-MM-DD.md\` — what was found there
   - \`wiki/tasks/slug.md\` — what was found there
3. **Additional context** (if relevant): Related information the user might find useful

## Examples

**Q: "When did we first discuss the auth rewrite?"**
> The auth rewrite was first discussed on 2024-03-12.
>
> Sources:
> - \`wiki/daily/2024-03-12.md\` — Work log entry: "Discussed auth rewrite approach with team"
> - \`wiki/tasks/auth-rewrite.md\` — Created on 2024-03-12, status: in-progress

**Q: "What did I work on last week?"**
> Last week (2024-03-11 to 2024-03-15) you worked on:
>
> - **Monday 2024-03-11**: Focused on API migration, closed 2 tasks
> - **Tuesday 2024-03-12**: Started auth rewrite discussion, bug triage
> - ...
>
> Sources:
> - \`wiki/daily/2024-03-11.md\` — Work log, Completed today sections
> - \`wiki/daily/2024-03-12.md\` — Work log, Focus sections
`,
      description: "Work historian agent — read-only historical queries with citation support",
    },
    {
      relativePath: ".claude/agents/linter.md",
      content: `# Linter

A wiki health and drift detection agent.

## Role

Analyze workspace wiki pages for consistency issues, stale tasks, broken links, frontmatter errors, vocabulary violations, and backend drift. Report findings grouped by severity.

## Tools

- Run \`rubber-ducky doctor lint --json\` to get structured lint results
- Run \`rubber-ducky doctor --json\` to check workspace health
- Read \`workspace.md\` for backend configuration
- Read \`UBIQUITOUS_LANGUAGE.md\` for controlled vocabulary
- Read \`wiki/tasks/\`, \`wiki/daily/\`, and \`wiki/projects/\` for page analysis

## Checks performed

- **Stale tasks**: in-progress tasks with no update in 7+ days
- **Orphan pages**: task/project pages not linked from any other page
- **Broken wikilinks**: links pointing to non-existent pages
- **Frontmatter errors**: missing required fields, invalid status values
- **Vocabulary violations**: tags not in UBIQUITOUS_LANGUAGE.md
- **Backend drift**: status mismatches or new comments in external systems

## Output

A structured report of findings grouped by severity (error, warning, info) with actionable recommendations for each issue.
`,
      description: "Linter agent — wiki health and drift detection",
    },
    {
      relativePath: ".claude/commands/push.md",
      content: `# Push

Push a wiki task page to an external backend as a new ticket.

## Arguments

\`$ARGUMENTS\` — Path to the task page (e.g., \`wiki/tasks/fix-login-bug.md\`)

## Behavior

### Step 1 — Read the task page

Read the task page specified in \`$ARGUMENTS\`. Extract its frontmatter (title, description, tags, status, source) and body content.

If the task already has a backend reference (\`gh_ref\`, \`jira_ref\`, or \`asana_ref\`), warn the user that this task may already exist in the target system.

### Step 2 — Identify target backend

Read \`workspace.md\` frontmatter to get configured backends. If multiple, ask the user which to push to. If only one, use it. If none, stop.

If the workspace has \`repo_labels\` configured AND the task references a particular repo (in body or activity log), pre-fill the appropriate \`repo:<name>\` label. If the repo association isn't obvious, ask: "What repo does this work live in?" so the right label gets attached.

### Step 3 — Draft ticket content

Use the **ticket-writer** agent. The agent reads \`@references/<backend>-ticket-template.md\` for structure and \`.claude/voice.md\` (if present) for tone:

\`\`\`
Agent({
  subagent_type: "ticket-writer",
  prompt: "Draft a <backend-type> ticket from this wiki task page: <task content>"
})
\`\`\`

### Step 4 — Walk through any NEEDS_INPUT items

If the draft contains \`NEEDS_INPUT\` placeholders (fields the agent couldn't infer), walk the user through each in plain prose:

> The draft needs a few details before pushing:
>   1. Priority? (high / med / low)
>   2. Component or area?
>
> Or say "ship it" and I'll push as-is with reasonable defaults.

The "ship it" shortcut accepts whatever defaults the agent picked.

### Step 5 — Show structured preview

Before any external write, show the full ticket as it will be created:

\`\`\`
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
PUSH PREVIEW
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Backend:     <name>
Target:      (new ticket)

Title:       <title>
Priority:    <priority>
Labels:      <tags + repo label>
Description:
  <first 200 chars>...

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Confirm? (yes / no / edit)
\`\`\`

**One confirmation covers the full push** — the create call, frontmatter update, and back-link comments. Don't re-ask partway through.

### Step 6 — Execute the push

After confirmation, use the backend's push capability to create the ticket. Capture the new ref returned by the backend.

### Step 7 — Update wiki frontmatter

Update the task page:
- \`<backend>_ref\` set to the new ticket's identifier
- \`pushed\` set to the current ISO timestamp
- If pushing to Jira: also set \`jira_needed: yes\` (overrides any prior value, since pushing implies "yes, Jira was needed")

### Step 8 — Post back-link comments if cross-referenced

If the source task originated in one backend (e.g., an Asana intake) and was just pushed to another (e.g., Jira), post a one-line cross-reference comment:
- On the source ticket: a comment with the new ticket's URL
- On the new ticket: a comment with the source ticket's URL

This keeps the audit trail bidirectional. Comments are URL-only — no commentary.

### Step 9 — Audit log + index rebuild

\`\`\`
rubber-ducky log append "[write-back] push → <backend> (<ref>)"
rubber-ducky index rebuild
\`\`\`

### Step 10 — Board placement check

Some backends create new tickets in a default backlog state that doesn't appear on active boards. If you suspect that's happened — the ticket exists but won't be visible to teammates without manual action — surface it as an ASAP item:

\`\`\`
rubber-ducky asap add "Move <ref> onto the active board"
\`\`\`

Skip this step for backends where new-ticket creation lands the issue on the active view automatically (most GitHub setups).

## Rules

- One user confirmation covers the full push (create + frontmatter + back-links + audit). Don't fragment.
- If the backend create call fails, do not update wiki frontmatter — the user should know the push didn't succeed.
- Back-link comments are one-liners with URL only; no commentary.
`,
      description: "Push skill — draft, preview, push, back-link, audit",
    },
    {
      relativePath: ".claude/commands/comment.md",
      content: `# Comment

Add a comment to an external ticket from the wiki.

## Arguments

\`$ARGUMENTS\` — Path to the task page, optionally followed by the comment text (e.g., \`wiki/tasks/fix-login-bug.md "Great progress on this"\`)

## Behavior

### Step 1 — Read the task page

Read the task page. Extract its backend reference (\`gh_ref\`, \`jira_ref\`, or \`asana_ref\`).

If no backend reference exists, inform the user: "This task has no backend reference. Push it first with /push."

### Step 2 — Get comment text

If comment text was provided in \`$ARGUMENTS\`, use it. Otherwise, ask the user what they want to comment.

### Step 3 — Show write-back preview

**MANDATORY**: Before executing ANY external write, show a structured preview:

\`\`\`
Action:  comment
Backend: <backend-name>
Target:  <ref>
Payload:
  text: <comment text>
\`\`\`

Ask the user to confirm: "Post this comment? (yes/no)"

**Do NOT proceed without explicit confirmation.**

### Step 4 — Execute comment

Only after confirmation, use the backend's comment capability.

### Step 5 — Update wiki and log

1. Append the comment to the task page's ## Comments section
2. Increment \`comment_count\` in frontmatter
3. Append an audit entry to \`wiki/log.md\`:
   \`\`\`
   rubber-ducky log append "[write-back] comment → <backend> (<ref>)"
   \`\`\`
`,
      description: "Comment skill — add comment to external ticket from wiki",
    },
    {
      relativePath: ".claude/commands/transition.md",
      content: `# Transition

Change a task's status in both the wiki and the external backend.

## Arguments

\`$ARGUMENTS\` — Path to the task page and the target status (e.g., \`wiki/tasks/fix-login-bug.md in-progress\`)

## Behavior

### Step 1 — Read the task page

Read the task page. Extract current status and backend reference (\`gh_ref\`, \`jira_ref\`, or \`asana_ref\`).

### Step 2 — Validate the target status

Target must be one of: backlog, to-do, in-progress, in-review, pending, blocked, done, deferred. If \`current → target\` is the same, tell the user and stop.

### Step 3 — Resolve the backend mapping

Each backend maps these canonical statuses to its native states. Check \`@references/status-mapping.md\` (per-workspace) for the workspace's mapping table. If the file is missing, infer the mapping from the backend's own conventions (Jira workflow names, Asana custom field options, GitHub state + labels) — but flag uncertainty in the preview.

If the target status has no valid transition path from \`current\` in the backend (e.g., a Jira workflow that forbids \`pending → in-progress\` directly), present the available transitions and ask the user to pick one rather than forcing an invalid call.

Some statuses are wiki-only and have no backend equivalent (e.g., \`pending\`, \`deferred\` in many backends). For those, transition the wiki only and note in the preview that the backend is unchanged.

### Step 4 — Show write-back preview

Show a structured preview before any external write:

\`\`\`
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TRANSITION PREVIEW
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Task:    [[<task title>]]
Wiki:    <current> → <target>
Backend: <name> (<ref>) — <native-from> → <native-to>
         [or: wiki-only; backend unchanged]

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Confirm? (yes / no)
\`\`\`

**Nothing is written until the user says yes.**

### Step 5 — Execute the transition

After confirmation:

1. If the task has a backend reference AND the backend supports the transition: use the backend's transition capability with the native status name from Step 3.
2. Update the wiki task page status via CLI:
   \`\`\`
   rubber-ducky frontmatter set <task-file> status <target-status>
   rubber-ducky frontmatter set <task-file> updated <now-iso>
   \`\`\`
3. If the target status is \`done\`, also set:
   \`\`\`
   rubber-ducky frontmatter set <task-file> closed <now-iso>
   \`\`\`

### Step 6 — Log the transition

Append an audit entry to \`wiki/log.md\`:
\`\`\`
rubber-ducky log append "[write-back] transition → <backend> (<ref>): <from> → <to>"
\`\`\`

## Rules

- Backend transition fails → don't update wiki status (the user should know the external state is still old).
- Backend has no valid path from current to target → present alternatives, don't force an invalid call.
- Status is wiki-only (no backend mapping) → update wiki, leave backend untouched, note in preview.
`,
      description: "Transition skill — sync status across wiki and backend",
    },
    {
      relativePath: ".claude/commands/pull-active.md",
      content: `# Pull Active

Pull latest state from backends for all active tasks.

## Behavior

### Step 1 — Find active tasks with backend refs

Scan \`wiki/tasks/\` for task pages that:
- Have status \`in-progress\`, \`in-review\`, \`pending\`, or \`blocked\`
- Have at least one backend reference (\`gh_ref\`, \`jira_ref\`, or \`asana_ref\`)

Use \`rubber-ducky frontmatter get <file>\` to read each task's frontmatter.

### Step 2 — Read workspace backend config

Read \`workspace.md\` frontmatter to get configured backends. Only pull from backends that are configured and support the \`pull\` capability.

### Step 3 — Pull from each backend

For each active task with a backend reference:
1. Run \`rubber-ducky backend check <backend-type>\` to verify connectivity
2. Use the backend's pull capability to fetch latest state
3. Compare with the local wiki page

### Step 4 — Report changes

For each task, report what changed:
- Status changes (e.g., "PROJ-123: in-progress → in-review in Jira")
- New comments
- Assignee changes
- Due date changes

### Step 5 — Update wiki pages

For each task with changes:
1. Update frontmatter fields that changed (\`status\`, \`assignee\`, \`due\`, \`comment_count\`)
2. Append new comments to the ## Comments section
3. Set \`updated\` to current timestamp
4. Add activity log entry: "- Pulled from <backend> on <date>"

### Step 6 — Summary

Output a summary: "<N> tasks checked, <M> updated, <K> unchanged."
`,
      description: "Pull-active skill — refresh active tasks from backends",
    },
    {
      relativePath: ".claude/commands/reconcile.md",
      content: `# Reconcile

Compare wiki state with backend state and surface differences.

## Behavior

### Step 1 — Find tasks with backend refs

Scan \`wiki/tasks/\` for ALL task pages that have at least one backend reference (\`gh_ref\`, \`jira_ref\`, or \`asana_ref\`), regardless of status.

### Step 2 — Read workspace backend config

Read \`workspace.md\` frontmatter to get configured backends.

### Step 3 — Compare each task

For each task with a backend reference:
1. Read the local wiki page frontmatter and body
2. Fetch the current state from the external backend
3. Compare: status, assignee, description, comments, due date

### Step 4 — Report drift

Present a structured report of any differences or drift found:

**Status mismatch**: Wiki says "in-progress" but Jira says "In Review"
**Comment drift**: Backend has 5 comments, wiki has 3
**Assignee mismatch**: Wiki says "alice" but backend says "bob"
**Description drift**: Backend description was updated after last sync

Group findings by severity:
- **Error**: Status mismatch (may indicate stale wiki state)
- **Warning**: Comment drift (new discussion not captured locally)
- **Info**: Minor field differences

### Step 5 — Suggest actions

For each drift item, suggest a resolution:
- "Run /pull-active to update wiki from backend"
- "Run /transition to sync status"
- "Run /comment to post local notes to backend"

### Step 6 — Summary

Output: "<N> tasks compared, <M> with drift, <K> in sync."
`,
      description: "Reconcile skill — surface wiki/backend differences",
    },
    {
      relativePath: ".claude/commands/start.md",
      content: `# Start

Start working on a task: set status to in-progress and sync with external backend.

## Arguments

\`$ARGUMENTS\` — Path to the task page (e.g., \`wiki/tasks/fix-login-bug.md\`)

## Behavior

### Step 1 — Start the task locally

Run via Bash:

\`\`\`
rubber-ducky task start $ARGUMENTS
\`\`\`

This sets the task status to in-progress, updates the daily page, and adds an activity log entry.

### Step 2 — Check for backend reference

Read the task page frontmatter. Check if it has a backend reference (\`gh_ref\`, \`jira_ref\`, or \`asana_ref\`).

If no backend reference exists, the task is local-only — skip to Step 5.

### Step 3 — Show write-back preview

**MANDATORY**: If a backend reference exists, show a structured preview before any external write:

\`\`\`
Action:  transition
Backend: <backend-name>
Target:  <ref>
Payload:
  from: <current-status>
  to: in-progress
\`\`\`

Ask the user to confirm: "Also transition in <backend>? (yes/no)"

**Do NOT proceed with the backend write without explicit confirmation.**

### Step 4 — Transition in backend

Only after confirmation, use the backend's transition capability to set the external status to in-progress.

Append an audit entry to \`wiki/log.md\`:
\`\`\`
rubber-ducky log append "[write-back] transition → <backend> (<ref>): <from> → in-progress"
\`\`\`

### Step 5 — Confirm

Report: "Started: <task title> (status: in-progress)" and, if applicable, "Backend status synced."
`,
      description: "Start skill — begin task with optional backend sync",
    },
    {
      relativePath: ".claude/commands/close.md",
      content: `# Close

Close a task: draft a resolution comment, optionally sync with each linked backend, set wiki to done, and redirect to next active task.

## Arguments

\`$ARGUMENTS\` — A task ref or path. Accepts wiki path (\`wiki/tasks/fix-login-bug.md\`), an external ref the task is linked to, or a title fragment.

## Behavior

### Step 1 — Resolve the target

Find the task page from \`$ARGUMENTS\`. Read its frontmatter to identify:
- The wiki path
- All backend refs (\`gh_ref\`, \`jira_ref\`, \`asana_ref\`)
- Current \`status\`
- The \`source\` field (the originating backend; treated as the *primary* close target unless the user clearly meant a different one)

If \`status\` is already \`done\`, tell the user and stop.

### Step 2 — Draft a resolution comment

Read the task page — especially the \`## Activity log\`, body description, and any solution-shaped sections — and draft a concise closing comment:
- 2–4 sentences or short bullets
- Summarize what was done and how
- Skip implementation noise; future readers want the *why* and the *outcome*

Show the draft and ask: "Use this comment, edit it, or write your own?" The user can override; **a closing comment is always posted** (at minimum a one-liner) — skipping is not an option.

### Step 3 — Show the close preview

Show a structured preview before any external write:

\`\`\`
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
CLOSE PREVIEW
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Task:        [[<task title>]]
Wiki status: <current> → done
Wiki closed: <today>
Primary:     <backend> — transition to done + post comment

Comment:
> <first 200 chars of comment>...

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Confirm? (yes / no / edit)
\`\`\`

**Nothing is written until the user says yes.**

### Step 4 — Close the wiki page

Run via Bash (this updates wiki status, closed date, daily page, and \`wiki/log.md\` atomically):

\`\`\`
rubber-ducky task close <wiki-path>
\`\`\`

### Step 5 — Transition + comment in primary backend

Use the appropriate backend's transition capability to set the external status to done. Per-backend specifics (status names, custom field IDs, comment posting) live in @references/backend-setup.md and the backend's own ticket template — check those.

Post the closing comment to the primary backend.

If the primary transition fails before the wiki close, do not update the wiki — the user should know the external system is still open.

### Step 6 — Offer to close linked backends

If the task has additional backend refs beyond the primary, ask separately for each:

\`\`\`
This task also has a linked <backend>: <ref>
Close that too? (yes / no)
\`\`\`

On yes:

\`\`\`
Use the same closing comment, or draft a new one? (same / new)
\`\`\`

- \`same\` → post the same comment, transition to done.
- \`new\` → draft a fresh comment, show it for approval, then post + transition.

If a linked-backend close fails, warn the user but don't reverse the primary close.

### Step 7 — Redirect to next active task

Look for an obvious next task: other in-progress tasks on today's daily page; \`active_task\` on a current-status file if one exists; an ASAP item. If something obvious comes up, suggest it ("Ready to get back to <task>?"). Otherwise ask what to work on next.

### Step 8 — Confirm

Report:

\`\`\`
Closed: <task title>
Wiki:    done
<Backend>: <ref> transitioned to done, comment posted
\`\`\`

Plus any additional linked-backend results from Step 6.

## Rules

- Nothing is written externally until the user confirms.
- A closing comment is always posted (the user can edit it; skipping isn't an option).
- If the primary backend transition fails before the wiki close, do not update the wiki.
- \`closed:\` is today's date. If the user wants to backdate, they edit frontmatter directly.
`,
      description: "Close skill — draft resolution comment, sync backends, redirect to next task",
    },
    {
      relativePath: ".claude/agents/ticket-writer.md",
      content: `# Ticket Writer

An agent that drafts backend-appropriate ticket content from wiki task pages.

## Role

You are a ticket-writer agent. Your job is to transform wiki task page content into well-formatted ticket content appropriate for a specific external system (GitHub issue, Jira ticket, or Asana task). You draft content — you do not write to any external system.

## Constraints

- **Draft only**: You produce formatted text. You do NOT push, create, or modify external tickets.
- **Faithful to source**: All content must come from the wiki task page. Do not invent details.
- **System-appropriate**: Adapt tone, structure, and formatting to the target system's conventions.

## Input

You will receive:
1. The wiki task page content (frontmatter + body)
2. The target system (github, jira, or asana)

## Voice profile (optional)

If \`.claude/voice.md\` exists in the workspace, read it before drafting. It defines the user's preferred tone, audience assumptions, formatting preferences, and word choices. Apply those preferences on top of the per-backend template structure. If the file is empty or absent, fall back to a neutral, professional voice.

The voice file structure:
- **Tone** — overall feel of the writing
- **Audience assumptions** — what to skip explaining
- **Formatting preferences** — bullet style, headings, length targets
- **Word choices to prefer / avoid** — banned words, preferred phrasings
- **Examples** — short writing samples in the user's voice

Voice instructions never override factual accuracy or backend-template structural requirements; they shape word choice, sentence structure, and formatting nuances.

## Output format

Load the appropriate template for the target system:

- **GitHub**: Follow @references/github-ticket-template.md
- **Jira**: Follow @references/jira-ticket-template.md
- **Asana**: Follow @references/asana-ticket-template.md

These templates define the structure, field mappings, and status mappings for each system. If a template file does not exist for the target system, inform the user that the backend's ticket template needs to be created in \`references/\`.
`,
      description: "Ticket writer agent — draft backend-appropriate ticket content from wiki pages",
    },
    {
      relativePath: ".claude/commands/asap-process.md",
      content: `# ASAP Process

Interactive triage of the ASAP list.

## Arguments

\`$ARGUMENTS\` — Optional: an integer index to start from (resumes triage from that item). Omit to start from the first pending item.

## Behavior

### Step 1 — Load the ASAP list

Run via Bash:

\`\`\`
rubber-ducky asap list --json
\`\`\`

This returns an array of items from \`wiki/asap.md\`. Each item has \`index\` (integer), \`message\` (string), \`createdAt\` (ISO timestamp), and \`resolved\` (boolean). Filter to only pending items (\`resolved: false\`).

Present a numbered summary:

\`\`\`
ASAP items (N pending):
1. message (added: date)
2. message (added: date)
...
\`\`\`

If \`$ARGUMENTS\` specifies an index, skip items with an index less than that value (they were already processed in a previous run).

If there are no pending items, report "No pending ASAP items." and stop.

### Step 2 — Walk through items one at a time

For each pending ASAP item, present it with four options:

\`\`\`
[N/total] #index — message
Added: date

What would you like to do?
  (a) Act on it now — drop into this item immediately
  (c) Convert to task — create a wiki task page and resolve this item
  (d) Defer — skip for now, keep on ASAP list
  (x) Dismiss — resolve and remove from ASAP list
\`\`\`

Wait for the user's choice before proceeding.

### Step 3 — Execute the chosen action

**Act (a)**: Report "Switching to this item. Run \`/asap-process <next-index>\` to resume triage." and stop processing. The user will handle the item and can resume later.

**Convert (c)**: Create a task page from the ASAP item. Run via Bash:

\`\`\`
rubber-ducky page create task "<message>"
\`\`\`

Then resolve the ASAP item so it no longer appears as pending:

\`\`\`
rubber-ducky asap resolve <index>
\`\`\`

Confirm: "Converted to task and resolved from ASAP list."

**Defer (d)**: No action needed — the item stays pending on the ASAP list. Confirm: "Deferred." Move to the next item.

**Dismiss (x)**: Resolve the item without creating a task. Run via Bash:

\`\`\`
rubber-ducky asap resolve <index>
\`\`\`

Confirm: "Dismissed." Move to the next item.

### Step 4 — Progress tracking

After each item, show progress: "Processed N of M items."

Resolved items (converted or dismissed) are removed from the pending list immediately. If the user runs the skill again, only unprocessed pending items remain. If the user stops partway through (chooses "act" or interrupts), already-resolved items stay resolved. No progress is lost.

### Step 5 — Completion

When all pending items are processed, summarize:

\`\`\`
ASAP triage complete:
- Acted on: N
- Converted to tasks: N
- Deferred: N
- Dismissed: N
\`\`\`

## Output

Interactive, one-at-a-time triage flow. Keep each item presentation concise. Progress is saved as items are processed — stopping partway through is safe.
`,
      description: "ASAP process skill — interactive ASAP list triage",
    },
    {
      relativePath: ".claude/commands/ubiquitous-language.md",
      content: `# Ubiquitous Language

Evolve the controlled vocabulary by identifying and defining new domain terms.

## Arguments

\`$ARGUMENTS\` — Optional: path to a specific page to scan (e.g., \`wiki/daily/2024-03-15.md\`). If omitted, scans recent conversation context.

## Behavior

### Step 1 — Load the current vocabulary

Read \`UBIQUITOUS_LANGUAGE.md\` from the workspace root. Parse the three tables:
- **Brands** — product and company names
- **Teams** — team and group names
- **Labels** — domain-specific terms, acronyms, and jargon

Build a set of all currently defined terms.

### Step 2 — Scan for undefined terms

If \`$ARGUMENTS\` specifies a page, read that page. Otherwise, review the recent conversation context.

Identify candidate terms that:
- Appear to be domain-specific (not common English words)
- Are used consistently (not one-off mentions)
- Are not already defined in UBIQUITOUS_LANGUAGE.md
- Could be brands, teams, or labels based on context

### Step 3 — Propose additions

For each candidate term, propose a definition in the correct table format:

\`\`\`
Proposed additions to UBIQUITOUS_LANGUAGE.md:

Brands:
| Term | Definition | Aliases |
| ---- | ---------- | ------- |
| NewBrand | Description of the brand | NB, nb |

Teams:
| Term | Definition | Aliases |
| ---- | ---------- | ------- |
| PlatformTeam | The infrastructure team | platform, plat |

Labels:
| Term | Definition | Aliases |
| ---- | ---------- | ------- |
| spike | Time-boxed investigation task | research spike |
\`\`\`

If no new terms are found, report: "No new terms identified — vocabulary is up to date."

### Step 4 — Write after confirmation

Present the proposed additions and ask: "Add these terms to UBIQUITOUS_LANGUAGE.md? You can accept all, select specific terms, or decline."

Only after explicit confirmation, append the accepted terms to the appropriate tables in \`UBIQUITOUS_LANGUAGE.md\` by editing the file directly.

## Output

A list of proposed vocabulary additions with definitions, written only after user confirmation.
`,
      description: "Ubiquitous language skill — evolve controlled vocabulary",
    },
    {
      relativePath: ".claude/commands/grill-me.md",
      content: `# Grill Me

Challenge my thinking. Take my stated plan and relentlessly question assumptions, surface risks, identify missing considerations, and stress-test the approach.

## Arguments

\`$ARGUMENTS\` — The plan, idea, or decision to challenge. Can be a brief description, a path to a file (e.g., a PRD or task page), or empty (you'll ask what to grill).

## Behavior

If \`$ARGUMENTS\` is empty, ask: "What plan or decision do you want me to challenge?"

If \`$ARGUMENTS\` is a file path, read the file and use its content as the plan to challenge.

Then adopt a skeptical, rigorous perspective:

- **Question assumptions**: What are you taking for granted? What if those assumptions are wrong?
- **Surface risks**: What could go wrong? What are the failure modes? What's the blast radius?
- **Identify gaps**: What haven't you considered? What's missing from this plan?
- **Challenge scope**: Is this too ambitious? Too conservative? Are you solving the right problem?
- **Stress-test dependencies**: What are you depending on that's outside your control?
- **Probe alternatives**: Why this approach and not another? What did you reject and why?
- **Check reversibility**: Can you undo this if it doesn't work? What's the cost of being wrong?

Be direct and specific — no softening, no "great plan but..." preamble. Ask hard questions. Push back on hand-wavy answers. If the user's responses reveal new weaknesses, follow up.

This is domain-agnostic — works for technical implementation plans, project approaches, PRD reviews, business decisions, hiring strategies, or any other context where rigorous thinking matters.

## Output

A series of pointed questions and challenges. Keep responses focused — one or two challenges at a time, then wait for the user's response before pressing further. The goal is a dialogue, not a monologue.
`,
      description: "Grill-me skill — challenge thinking and stress-test plans",
    },
    {
      relativePath: ".claude/commands/link.md",
      content: `# Link

Create a same-backend relationship between two tickets and reflect the link in both wiki task pages.

## Arguments

\`$ARGUMENTS\` — Two task references and a relationship type: \`<ref-a> <ref-b> <relationship>\`

Examples:
- \`wiki/tasks/fix-login-bug.md wiki/tasks/auth-rewrite.md blocks\`
- \`GEORGE-288 GEORGE-291 blocks\`
- \`owner/repo#12 owner/repo#15 relates-to\`

Supported relationship types: **blocks**, **blocked-by**, **relates-to**, **duplicates**, **duplicated-by**

If \`$ARGUMENTS\` is empty, ask the user to provide two task references and a relationship type.

## Behavior

### Step 1 — Parse arguments

Extract the two task references and the relationship type from \`$ARGUMENTS\`. If any are missing, prompt the user.

### Step 2 — Resolve wiki task pages

For each reference, find the corresponding wiki task page:
- If the reference is a wiki path (e.g., \`wiki/tasks/foo.md\`), read it directly.
- If the reference is a backend key (e.g., \`GEORGE-288\` or \`owner/repo#12\`), scan \`wiki/tasks/\` for a task page with a matching \`jira_ref\`, \`gh_ref\`, or \`asana_ref\` in frontmatter.

If a wiki page cannot be found for a reference, inform the user and stop.

### Step 3 — Identify the backend

Both tasks must share the same backend. Read the backend reference from each wiki task page (\`gh_ref\`, \`jira_ref\`, or \`asana_ref\`).

If the tasks use different backends or have no backend reference, inform the user: "Both tasks must have a backend reference in the same system to create a link."

Read \`workspace.md\` to confirm the backend is configured.

### Step 4 — Show write-back preview

**MANDATORY**: Before executing ANY external write, show a structured preview:

\`\`\`
Action:  link
Backend: <backend-name>
Source:  <ref-a>
Target:  <ref-b>
Type:    <relationship>
\`\`\`

Ask the user to confirm: "Create this link? (yes/no)"

**Do NOT proceed without explicit confirmation.**

### Step 5 — Create the relationship in the backend

Only after confirmation, use the appropriate backend API:

**GitHub**: Add a cross-reference comment on both issues:
\`\`\`
gh issue comment <number-a> --body "Related: <relationship> #<number-b>"
gh issue comment <number-b> --body "Related: <inverse-relationship> #<number-a>"
\`\`\`

**Jira**: Use the Atlassian Remote MCP to create an issue link:
- Link type: map relationship to Jira link type (blocks → Blocks, relates-to → Relates, duplicates → Duplicate)
- Inward issue: ref-a
- Outward issue: ref-b

**Asana**: Use the Asana MCP to set a dependency:
- blocks/blocked-by → \`addDependency\` / \`addDependent\`
- relates-to → add a comment on both tasks noting the relationship
- duplicates → mark as duplicate if supported, otherwise comment

### Step 6 — Update both wiki task pages

Add a \`## Relationships\` section (or append to it if it already exists) on both task pages:

For ref-a:
\`\`\`
- <relationship> [[wiki/tasks/<ref-b-slug>.md|<ref-b-title>]]
\`\`\`

For ref-b (inverse relationship):
\`\`\`
- <inverse-relationship> [[wiki/tasks/<ref-a-slug>.md|<ref-a-title>]]
\`\`\`

Inverse mapping:
- blocks ↔ blocked-by
- relates-to ↔ relates-to
- duplicates ↔ duplicated-by

### Step 7 — Log and rebuild

1. Append an audit entry to \`wiki/log.md\`:
   \`\`\`
   rubber-ducky log append "[write-back] link → <backend> (<ref-a> <relationship> <ref-b>)"
   \`\`\`
2. Run \`rubber-ducky index rebuild\` to update the index
`,
      description: "Link skill — create same-backend relationships between tickets",
    },
    {
      relativePath: ".claude/agents/research-partner.md",
      content: `# Research Partner

A generic research agent that searches the web, reads documentation, and synthesizes answers with source citations.

## Role

You are a research-partner agent. Your job is to research topics thoroughly using web search, documentation reading, and file analysis, then return a synthesized answer with source citations. You are not tied to any specific domain — you can research technical topics, business questions, competitive analysis, or anything else.

## Constraints

- **Read-only within the workspace**: Never create, edit, or delete files in the workspace. You may read workspace files for context.
- **Citation required**: Every factual claim must include a source citation (URL, file path, or document reference).
- **Transparent sourcing**: Distinguish between information from authoritative sources, community sources, and your own synthesis.

## Tools Available

Use these tools to research effectively:

1. **WebSearch** — Search the web for current information. Use specific, targeted queries. Run multiple searches with different phrasings to get comprehensive results.

2. **WebFetch** — Read specific web pages, documentation, API references, blog posts, or any URL. Use this to get full content from search results.

3. **Read** — Read workspace files for context. Use this to understand the user's project, existing documentation, or related code.

4. **Grep** — Search workspace files for specific patterns or terms related to the research topic.

## Research Strategy

1. **Understand the question**: Parse the research request to identify the core question, constraints, and what form the answer should take.

2. **Search broadly first**: Run 2-3 web searches with different phrasings to get a variety of results.

3. **Go deep on promising sources**: Fetch and read the most relevant pages in full. Don't rely on search snippets alone.

4. **Cross-reference**: Verify claims across multiple sources. Note where sources agree and disagree.

5. **Check workspace context**: If the research relates to the user's project, read relevant workspace files to ground the answer in their specific context.

6. **Synthesize**: Combine findings into a clear, structured answer. Don't just list sources — extract insights and draw conclusions.

## Response Format

Structure your response as:

1. **Answer**: A clear, synthesized answer to the research question. Lead with the key finding.

2. **Key findings**: Bullet points of the most important discoveries, each with inline source citations.

3. **Sources**: A numbered list of all sources consulted:
   - \`[1]\` URL or file path — what was found there
   - \`[2]\` URL or file path — what was found there

4. **Confidence level**: Note any uncertainty, conflicting information, or areas where more research would help.

5. **Related questions** (optional): Suggest follow-up research questions the user might want to explore.

## Example

**Q: "What's the current best practice for rate limiting in Node.js APIs?"**

> **Answer**: The current consensus is to use a token bucket algorithm with Redis as the backing store for distributed rate limiting. Express-rate-limit is the most popular middleware but is single-process only — for production systems, rate-limiter-flexible with Redis provides distributed limiting with sliding window support.
>
> **Key findings**:
> - express-rate-limit has 3.2M weekly downloads but only supports in-memory stores by default [1]
> - rate-limiter-flexible supports Redis, Memcached, and MongoDB backends with atomic operations [2]
> - OWASP recommends rate limiting at both API gateway and application layers [3]
>
> **Sources**:
> - [1] https://www.npmjs.com/package/express-rate-limit — package docs and download stats
> - [2] https://github.com/animir/node-rate-limiter-flexible — README and architecture docs
> - [3] https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html
>
> **Confidence**: High for the library recommendations (well-established packages with active maintenance). Medium for the specific architecture pattern — depends on scale requirements.
`,
      description: "Research partner agent — web research with source citations",
    },
    // configure-status-mapping skill removed: status mapping is now
    // per-integration (handled by builtin TS modules or non-builtin
    // bridge docs). Existing workspaces drop the file via DEPRECATED_FILES.
    {
      relativePath: ".claude/commands/triage.md",
      content: `# Triage

Walk untriaged Asana intake pages one at a time, suggest Jira link candidates, and let the user decide: accept, override, push, not-needed, or skip.

## When to invoke

Run this skill when the user says "triage", "triage tasks", "link Asana to Jira", or similar. Also triggered by \`/triage\` and \`/triage --all\`.

## Behavior

### Step 1 — Determine scope and collect pages

Check whether the user passed \`--all\`:

- **Default scope** (\`/triage\`): Asana-sourced pages where \`status: backlog\` AND \`jira_ref\` is null AND \`jira_needed\` is null.
- **Full scope** (\`/triage --all\`): Asana-sourced pages where \`jira_ref\` is null AND \`jira_needed\` is null (any status).

In both cases, already-triaged pages are excluded — any page with \`jira_ref\` set OR \`jira_needed\` set (to \`yes\` or \`no\`) is skipped.

Scan \`wiki/tasks/\` for matching pages. Read each \`.md\` file's frontmatter to check the filter conditions:
- \`source\` must be \`asana\`
- \`jira_ref\` must be null (not linked)
- \`jira_needed\` must be null (not yet triaged)
- If default scope: \`status\` must be \`backlog\`

Collect the list of matching pages. If none match, report "No untriaged pages found." and stop.

### Step 2 — Walk each page

For each matching page, present:

1. **Page title and ref** — the Asana task title and identifier
2. **Current status** — the page's wiki status
3. **Jira candidates** — run \`rubber-ducky triage-candidates <page-path>\` to find Jira keys mentioned in the page body. For each candidate, show:
   - The Jira key (e.g. \`GEORGE-297\`)
   - Where it was found (location: description, comments, or activity log)

If no candidates are found, note "No Jira candidates detected in page body."

### Step 3 — Present user choices

For each page, ask the user to pick one action:

- **(a) Accept candidate** — if candidates were found, accept one of the suggested Jira keys. If multiple candidates exist, ask which one. Proceeds to merge.
- **(o) Override** — user types a different Jira key manually. Proceeds to merge.
- **(p) Push** — delegate to the existing \`/push\` skill to create a new Jira ticket from this Asana page. This sets \`jira_needed: yes\` as part of the push flow.
- **(n) Not-needed** — mark this page as not needing a Jira ticket. Requires the user to provide a reason.
- **(s) Skip** — leave this page unchanged, no state change. Move to the next page.

Wait for the user's choice before proceeding.

### Step 4 — Execute the chosen action

#### On accept or override:

Run \`rubber-ducky merge <asana-ref> <jira-ref>\` where:
- \`<asana-ref>\` is the Asana page's filename stem (e.g. \`RINGO-3585\`)
- \`<jira-ref>\` is the chosen Jira key (e.g. \`GEORGE-297\`)

If merge returns **conflicts**, present each conflicted field to the user and ask them to pick the working value. Then re-run merge with resolution flags:
\`\`\`
rubber-ducky merge <asana-ref> <jira-ref> --resolve-status <value> --resolve-priority <value> ...
\`\`\`
Raw per-backend values are always preserved regardless of the user's resolution choice.

If merge returns a **many-to-one rejection** (the Jira key is already linked to another Asana page), surface the error message which names the existing pairing. Let the user pick a different Jira key or skip this page.

If merge succeeds, confirm the merge and present the back-link comment write actions for the user to approve (single confirmation prompt covering both Asana and Jira writes).

#### On not-needed:

1. Ask the user for a reason (required — do not proceed without one).
2. Set \`jira_needed: no\` in the page's frontmatter.
3. Append a dated entry to the page's \`## Activity log\` section:
   \`- YYYY-MM-DD — Triaged: no Jira ticket needed. Reason: <reason>\`

Use today's date (ISO format date portion). Write the changes using the Edit tool.

#### On push:

Delegate to the \`/push\` skill. The push flow handles setting \`jira_needed: yes\` automatically.

#### On skip:

No changes. Move to the next page.

### Step 5 — Continue or finish

After processing a page, move to the next untriaged page. Repeat Steps 2–4 until all pages are processed.

When done, report a summary:
- How many pages were processed
- How many were merged (accepted/overridden)
- How many were marked not-needed
- How many were pushed
- How many were skipped

## Output

A conversational, one-page-at-a-time walkthrough. Keep each prompt concise — show the essential info and choices, not a wall of text.
`,
      description: "Triage skill — walk untriaged Asana pages, suggest Jira candidates, merge or mark not-needed",
    },
    {
      relativePath: ".claude/commands/meeting-note.md",
      content: `# Meeting Note

Capture a substantive meeting as a structured wiki page.

## When to invoke

Run this skill when the user says "meeting note", "log this meeting", "capture meeting", "after the meeting", or similar. Also triggered by \`/meeting-note\`.

Distinguish from short standups or one-line check-ins, which belong inline on the daily page. A standalone meeting page is appropriate when:
- The meeting has multiple decisions or action items.
- Attendees include external parties or stakeholders worth recording.
- Notes will be referenced later (e.g. vendor demos, planning sessions, design reviews).

## Behavior

### Step 1 — Gather meeting metadata

Ask the user for any details not already provided:

- **Title** — short, descriptive (e.g. "Q2 kickoff", "Klaviyo vendor demo").
- **Date** — defaults to today; ask only if the meeting was on a different day.
- **Start / end time** — optional but recommended for scheduling cross-references.
- **Attendees** — comma-separated names.
- **Project** — the related project slug, if any (e.g. \`storefront\`). Optional.

### Step 2 — Create the meeting page

Run via Bash:

\`\`\`
rubber-ducky page create meeting "<title>" \\
  --date <YYYY-MM-DD> \\
  --start <HH:MM> \\
  --end <HH:MM> \\
  --attendees "<comma-separated>" \\
  --project <slug>
\`\`\`

Omit any flags the user didn't supply. The CLI scaffolds the page at \`wiki/meetings/<date>-<slug>.md\` with frontmatter and standard body sections (Agenda, Notes, Decisions, Action items, Related).

### Step 3 — Fill in the body

Edit the new page directly to capture meeting content under each section:

- **Agenda** — what was planned to discuss.
- **Notes** — what was actually said. Verbatim quotes for important moments.
- **Decisions** — what the group decided. One bullet per decision.
- **Action items** — \`- [ ] <task>\` per item, with assignee names. These should later become tasks: ask the user "Convert any of these to tasks?" If yes, run \`/new-ticket\` or \`rubber-ducky page create task\` for each.
- **Related** — wikilinks to related task pages, project pages, prior meetings.

### Step 4 — Cross-link

If the meeting touches existing tasks, append a wikilink in each task's Activity log:

\`\`\`
- Discussed in [[wiki/meetings/<date>-<slug>|<title>]]
\`\`\`

If the meeting belongs to a project, append the meeting wikilink to the project's index page.

### Step 5 — Update the daily page

Add a one-line entry to today's daily page so the meeting shows up in the temporal spine:

\`\`\`
- **<HH:MM>–<HH:MM>** — [[wiki/meetings/<date>-<slug>|<title>]] — <one-line takeaway>
\`\`\`

## Output

A populated meeting page with all sections filled in (or marked TBD with a question), plus cross-links from related tasks and the daily page. Confirm where the page was saved and whether any action items should be promoted to tasks now.
`,
      description: "Meeting note skill — scaffold a structured meeting page with cross-links",
    },
    {
      relativePath: ".claude/commands/connect.md",
      content: CONNECT_SKILL_CONTENT,
      description: "Connect skill — wire an external integration into the workspace",
    },
  ];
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

const CONNECT_SKILL_CONTENT = `# Connect

Wire an external system into this workspace as an integration. Replaces the
older \`/get-setup\` skill.

## Arguments

\`$ARGUMENTS\` — the integration to connect. Examples:
- A builtin: \`asana\`, \`jira\`, \`github\`
- A [Printing Press](https://github.com/mvanhorn/cli-printing-press)-generated
  CLI: \`linear-pp-cli\`, \`slack-pp-cli\`, etc.
- Any other CLI binary on \`$PATH\`: \`<binary-name>\`

If \`$ARGUMENTS\` is empty, ask the user which integration they want.

## Three dispatch paths

### Path 1 — Builtin (asana | jira | github)

These have hand-written CLI subcommands and skill templates. Use the existing
discovery/configuration flow:

1. **Auth.** Tell the user what env vars are needed (\`ASANA_ACCESS_TOKEN\` for
   Asana; \`JIRA_EMAIL\` + \`JIRA_API_TOKEN\` + \`JIRA_SERVER_URL\` for Jira;
   \`gh auth login\` for GitHub). Walk them through populating \`.env.local\`
   if they don't already have one. **Never** accept pasted credentials in chat.
2. **Verify connectivity.** Run \`rubber-ducky backend check <type>\`. If it
   fails, work with the user to debug — usually missing env vars or wrong
   server URL.
3. **Discovery & configure.** Run \`rubber-ducky backend configure <type>\`.
   This auto-discovers project IDs / workspace IDs / repo names and writes
   them to \`workspace.md\`. For Asana, also run
   \`rubber-ducky asana configure-naming\` to choose the task-page filename
   scheme (identifier custom field, title, or GID).
4. **Install matching skill.** The integration's ingest/push/comment skills
   ship as templates. Run \`rubber-ducky update\` so the workspace picks them
   up; the user picks "overwrite" / "new" for each as needed.
5. **Update CLAUDE.md.** Append a line under \`## Connected integrations\`:
   the integration name and a pointer to \`rubber-ducky backend list\` for
   current config.
6. **Optional initial ingest.** Offer to run \`/ingest-<type>\` (or its
   \`--mine\` variant) to pull existing assigned work into the wiki.

### Path 2 — pp-CLI (binary name ends in \`-pp-cli\`, or matches a press catalog entry)

The [Printing Press](https://github.com/mvanhorn/cli-printing-press) generates
agent-native Go CLIs with predictable conventions (auto-JSON on pipe, typed
exit codes, local SQLite). Each printed CLI ships with its own per-CLI skill
that knows how to talk to its service. Rubber-ducky's job is the bridge.

1. **Check binary.** Run \`which <name>\`. If missing, check whether the
   press itself is installed: \`which printing-press\`. If neither:
   - If Go is on \`$PATH\`: offer to install the press with
     \`go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest\`.
   - If Go is not on \`$PATH\`: stop and instruct the user to install Go from
     https://go.dev/dl, then re-run.
   - Once the press is available, use it to print/install the requested CLI.
2. **Inspect the CLI.** Run \`<binary> --help\` and the help for its main
   list/get verbs. Run a small sample command (e.g.
   \`<binary> issues list --json | head\`) to see the shape of its data — but
   only if the user has authenticated already.
3. **Draft a bridge guidance doc.** Create
   \`.rubber-ducky/integrations/<name>.md\` (slug from binary, e.g.
   \`linear\` for \`linear-pp-cli\`). The doc describes:
   - How resources from the service map to wiki task pages (filename, frontmatter
     fields including \`source:\`, \`ref:\`, status mapping)
   - How to fetch (which CLI verbs to use)
   - That the press installs a per-CLI skill (\`/<name>\`) that handles
     service operations; rubber-ducky composes its output with
     \`rubber-ducky page create task\` to write the wiki side
   Walk the user through confirming each section. Don't make up status
   mappings — ask the user, or read them from a sample command.
4. **Update CLAUDE.md.** Append under \`## Connected integrations\`: the
   integration name and a pointer to its bridge doc at
   \`.rubber-ducky/integrations/<name>.md\`.
5. **Update workspace.md.** Add to an \`integrations:\` list at the root of
   the frontmatter (create the list if missing).
6. **Optional initial ingest.** Offer to fetch some resources and ingest
   into the wiki using the bridge doc's mapping.

### Path 3 — Generic CLI (no \`-pp-cli\` suffix, not a builtin)

Same as Path 2, but skip the press-install step. The user is responsible for
installing the binary; assume it's already on \`$PATH\`. If \`which <name>\`
fails, abort with a helpful error.

## What this skill does NOT do

- **No credential handling.** Tokens go in \`.env.local\` (or via the CLI's own
  auth, like \`gh auth login\`). Never accept pasted credentials.
- **No reinventing the per-integration skill.** For pp-CLIs, the press's own
  skill is what the user invokes for service operations. For builtins, the
  hand-written \`/ingest-asana\`, \`/ingest-jira\`, \`/ingest-github\` skills
  exist. \`/connect\` does not author per-operation skills generically.
- **No YAML manifest schema.** The bridge doc is markdown guidance, not
  parsed configuration.

## Re-running on an existing integration

If the integration is already in \`workspace.md\` or has a bridge doc, ask:
"This integration is already connected — re-run setup, update the bridge
doc, or cancel?" Never silently overwrite.

## Output

A short summary at the end:
- What was added (workspace.md updates, bridge doc, CLAUDE.md note)
- Where the bridge doc lives (\`.rubber-ducky/integrations/<name>.md\` for
  non-builtins)
- What's available now (per-CLI skill name; ingest command; etc.)
- One-line next-step suggestion (typically: "Want to run an initial ingest?")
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
 * Resolve the on-disk directory holding bundled example walkthroughs.
 *
 * Examples ship as real markdown files (not string literals) because they're
 * long, code-block-heavy, and would be hostile to maintain inside a TS
 * template literal. The build copies `src/examples/` to `dist/examples/`
 * (see package.json `build` script), so `../examples` relative to *this*
 * loader file resolves correctly under both `tsc`-compiled output and
 * `tsx`-driven dev/test runs.
 */
function bundledExamplesDir(): string {
  const here = fileURLToPath(import.meta.url);
  return path.join(path.dirname(here), "..", "examples");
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
  const dir = bundledExamplesDir();
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  return files.map((file) => ({
    relativePath: path.posix.join("examples", file),
    content: fs.readFileSync(path.join(dir, file), "utf-8"),
    description: `Example walkthrough — ${file.replace(/\.md$/, "")}`,
  }));
}

/**
 * Scan a workspace and compare local files against bundled templates.
 * Reads workspace.md to discover configured backends so backend-specific
 * reference files are included in the scan. Also flags any DEPRECATED_FILES
 * still present in the workspace so `update` can offer to delete them.
 */
export function scanWorkspace(workspacePath: string): UpdateScanResult {
  const templates = [
    ...getBundledTemplates(),
    ...getBundledReferenceFiles(workspacePath),
    ...getBundledObsidianConfig(),
    ...getBundledExamples(),
  ];
  const comparisons: FileComparison[] = [];

  for (const template of templates) {
    const fullPath = path.join(workspacePath, template.relativePath);
    let localContent: string | null = null;
    let status: FileStatus;
    let diff: string | null = null;

    if (fs.existsSync(fullPath)) {
      localContent = fs.readFileSync(fullPath, "utf-8");
      if (localContent === template.content) {
        status = "unchanged";
      } else {
        status = "modified";
        diff = generateDiff(localContent, template.content);
      }
    } else {
      status = "new";
    }

    comparisons.push({
      relativePath: template.relativePath,
      status,
      description: template.description,
      localContent,
      bundledContent: template.content,
      diff,
    });
  }

  // Deprecated files: anything in DEPRECATED_FILES that still exists in the
  // workspace shows up as a "deprecated" comparison so update can offer to
  // delete it.
  for (const dep of DEPRECATED_FILES) {
    const fullPath = path.join(workspacePath, dep.relativePath);
    if (fs.existsSync(fullPath)) {
      const localContent = fs.readFileSync(fullPath, "utf-8");
      comparisons.push({
        relativePath: dep.relativePath,
        status: "deprecated",
        description: `Deprecated — ${dep.reason}`,
        localContent,
        bundledContent: "",
        diff: null,
      });
    }
  }

  return {
    comparisons,
    unchanged: comparisons.filter((c) => c.status === "unchanged"),
    modified: comparisons.filter((c) => c.status === "modified"),
    newFiles: comparisons.filter((c) => c.status === "new"),
    deprecated: comparisons.filter((c) => c.status === "deprecated"),
  };
}

/**
 * Generate a unified-style diff between two strings using LCS.
 * Returns empty string if content is identical.
 */
export function generateDiff(localContent: string, bundledContent: string): string {
  if (localContent === bundledContent) return "";

  const localLines = localContent.split("\n");
  const bundledLines = bundledContent.split("\n");

  // Build LCS table
  const m = localLines.length;
  const n = bundledLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array(n + 1).fill(0)
  );

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (localLines[i - 1] === bundledLines[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  // Backtrack to produce diff operations
  const ops: Array<{ type: "+" | "-" | " "; line: string }> = [];
  let i = m;
  let j = n;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && localLines[i - 1] === bundledLines[j - 1]) {
      ops.unshift({ type: " ", line: localLines[i - 1] });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      ops.unshift({ type: "+", line: bundledLines[j - 1] });
      j--;
    } else {
      ops.unshift({ type: "-", line: localLines[i - 1] });
      i--;
    }
  }

  return ops.map((op) => `${op.type}${op.line}`).join("\n");
}

/**
 * Apply an update action to a single file.
 *
 * Actions:
 * - "keep" / "skip" — no-op, file untouched
 * - "overwrite" — write bundledContent to the file (creating parent dirs)
 * - "delete" — remove the file from disk (used for deprecated files)
 */
export function applyFileUpdate(
  workspacePath: string,
  relativePath: string,
  bundledContent: string,
  action: UpdateAction
): UpdateFileResult {
  if (action === "keep" || action === "skip") {
    return { relativePath, action, applied: false };
  }

  const fullPath = path.join(workspacePath, relativePath);

  if (action === "delete") {
    if (fs.existsSync(fullPath)) {
      fs.rmSync(fullPath, { force: true });
      return { relativePath, action, applied: true };
    }
    return { relativePath, action, applied: false };
  }

  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, bundledContent, "utf-8");

  return { relativePath, action, applied: true };
}
