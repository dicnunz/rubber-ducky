[← Docs index](./README.md)

# Skills reference

Skills are Claude Code commands you invoke with `/name`. They live under `.claude/skills/<name>/` inside each workspace as directories — each one holds a `SKILL.md` entry file and any sibling files the skill needs (templates, examples, workspace-local convention overrides). You can read them, edit them, or write new ones. Bundled skills are installed during `init` and refreshed by `rubber-ducky update`.

Agents are specialized sub-agents that skills can invoke for focused work. They live as flat markdown files under `.claude/agents/<name>.md`.

> **Skills are shorthand, not required.** You don't need to type `/good-morning` — saying *"start my morning brief"* works just as well, and Claude Code will route to the right skill. This reference exists so you can see what's available, understand what Claude Code is doing under the hood, and edit skill behavior when you want to.

### Workspace scope vs. repo scope

Most rubber-ducky skills are **workspace-scoped** — they install at `<vault>/.claude/skills/` and apply everywhere (the wiki, dailies, meetings, ingest flows). A smaller set are **repo-scoped** engineering skills that install at `<vault>/repos/<repo>/.claude/skills/` for each repo you check out under `repos/`, so they only fire when you're actually working in a code repo. The two sets compose: open Claude Code at the vault root and the workspace skills are available; `cd` into `repos/<somerepo>/` and the engineering skills layer on top.

Skills are grouped below by when you'd reach for them.

---

## Daily workflow

### `/good-morning`

Creates today's daily page (no-op if it already exists), scans for urgent items, deadlines, carried-over work, and in-progress tasks, and surfaces a prioritized brief. Suggests a focus task for the day and records it to the daily page's `active_task` field so later interruptions can redirect you back.

Use at the start of every day.

### `/wrap-up`

End-of-day summary. Updates task statuses, stamps today's daily page with completed / carried-over / blocked items, runs the vocabulary check, and suggests a focus task for tomorrow. Clears `active_task` so the next morning starts fresh.

### `/asap`

Capture an open-ended ASAP item — something to surface until handled, with no
specific date. Wraps `rubber-ducky asap add` with dedup against the current
list, context inference from the immediately preceding conversation, and
disambiguation from `/remind` (which is for date-keyed items). Ends with a
one-line redirect back to today's active task.

### `/asap-process`

Interactive triage of the ASAP list. For each item, you act on it, convert it to a task, defer it, or dismiss it.

### `/remind`

Add a date-keyed reminder. Parses natural-language dates ("Friday", "May 4th",
"next Thursday", "in two weeks") to absolute `YYYY-MM-DD`, dedupes against
existing reminders on the same date, and optionally cascades the date onto a
related task's `due:` frontmatter (always asked, never silent).

### `/grill-me`

Stress-test a plan. Relentlessly challenges your assumptions, surfaces risks, identifies blind spots until you reach a shared understanding. Useful before committing to a design or before kicking off a big piece of work.

### `/meeting-note`

Capture a substantive meeting as a structured wiki page. Walks the user through metadata (title, date, start/end, attendees, optional project), invokes `rubber-ducky page create meeting` to scaffold `wiki/meetings/<date>-<slug>.md`, then guides population of the Agenda / Notes / Decisions / Action items / Related sections. Cross-links from related task pages and the daily page. Offers to promote action items to tasks via `/new-ticket`.

Use this for meetings worth referencing later (vendor demos, planning, design reviews). Short standups belong inline on the daily page, not as standalone meeting pages.

### `/ubiquitous-language`

Scan the current conversation for domain terms and propose additions to your controlled vocabulary in `UBIQUITOUS_LANGUAGE.md`. Prevents drift between how you talk about things and how they're recorded.

---

## Task and backend operations

### `/start <task-file>`

Begin a task. Transitions status to in-progress, sets it as the active task on today's daily page, and — if the task is linked to an external backend — syncs the transition there.

### `/close <task-file>`

Finish a task. Transitions to done, stamps the closed timestamp, clears active-task status, and syncs with the backend.

### `/new-ticket [seed-text]`

Originate a brand-new ticket from scratch. Reads `intake:` from `workspace.md`
to know which backend new tickets go to (and which optional backend they're
mirrored to after). On first run — when intake is unset — walks the user
through three numbered setup questions and persists the answers; on
subsequent runs the setup is silent. Drafts the ticket via `ticket-writer`,
previews, creates in the primary backend on confirmation, ingests into the
wiki, and optionally offers to mirror downstream.

### `/push <task-file>`

Create an external ticket from a wiki task page. Uses the `ticket-writer` agent to draft backend-appropriate content, previews the payload, and pushes on confirmation.

### `/comment <task-file> <message>`

Add a comment to the external ticket linked to a wiki task. Preview before posting.

### `/transition <task-file>`

Sync a task's status between wiki and backend. For Jira, fetches valid transitions from the workflow and asks you to pick. For Asana and GitHub, maps wiki status to the backend's open/closed concept.

### `/reconcile`

Refresh all active tasks (in-progress, in-review, pending, blocked) from their external backends and surface drift between the wiki and each backend. Runs `pull --dry-run` per linked backend, assembles a 3-way view per ticket, presents drift in plain English, and walks the User through resolution one ticket at a time via four moves (accept Asana / accept Jira / accept wiki / skip). The twice-daily ritual invoked by `/good-morning` and `/wrap-up`.

### `/release <repo-name> [version]`

Log a release from a code repository's changelog. Reads
`wiki/repos/<repo-name>.md` for the upstream `repo`, `changelog_path`, and
ticket-reference regex (gathered via numbered setup questions on first run,
silent thereafter), fetches the changelog via `gh api`, extracts ticket refs,
and prepends a release section to the repo page. Then offers a batch
finalize across every backend each ticket is linked to — wiki, Jira, Asana,
GitHub — with a single shared closing comment.

### `/weekly-summary`

Generate a curated weekly summary covering "last summary to this summary".
Splits work into Theme (has a backend ref) and Admin (wiki-only),
surfaces in-review work alongside completed (never under "upcoming"), and
applies aggressive curation rules (~6–10 Theme + ~8–12 Admin under "In
Progress and Upcoming"; backlog-dump is the failure mode). For backends
whose manual board rank isn't exposed by their API/MCP (e.g., Asana), asks
for screenshots once at the start of curation so the prioritization signal
isn't lost.

### `/link <task-a> <task-b> <relationship>`

Create a same-backend relationship between two tickets (e.g., `blocks`, `relates-to`, `duplicates`). Supported relationships vary by backend.

### `/ingest-jira [issue-key | project:KEY]`

Pull a Jira issue into the wiki with full data — description, comments, attachments, vocabulary-aware tagging. See [Jira integration](./integrations/jira.md).

### `/ingest-asana [gid | custom-id | project:gid | section:gid]`

Pull an Asana task into the wiki with full data. See [Asana integration](./integrations/asana.md).

### `/ingest-github [number | repo:owner/name | label:owner/name:label]`

Pull a GitHub issue or PR into the wiki with full data. See [GitHub integration](./integrations/github.md).

### `/connect <integration>`

Wire an external integration into the workspace. Replaces the older `/get-setup` and `/configure-status-mapping` skills with a single conversational entry point. Three dispatch paths:

- **Builtin** — `/connect asana`, `/connect jira`, `/connect github`. Walks you through token creation, `.env.local` setup, project discovery, naming-strategy choice (Asana), and an optional initial ingest.
- **pp-CLI** — any binary ending in `-pp-cli` (e.g., `/connect linear-pp-cli`). Recognizes the [Printing Press](./integrations/pp-cli.md) suffix; offers to install the press and the requested CLI if missing, then drafts a markdown bridge doc at `.rubber-ducky/integrations/<name>.md` describing how the integration's resources map to wiki conventions.
- **Generic CLI** — any other binary on `$PATH`. Same as the pp-CLI path but skips the press install step; you bring the binary, `/connect` builds the bridge doc.

Re-run on an already-connected integration to update settings or refresh the bridge doc.

---

## Development and planning

These skills live in the main repo's `.claude/commands/` and are intended for rubber-ducky contributors. They aren't bundled into user workspaces. (Developer skills haven't been migrated to the directory layout yet — only the bundled user-workspace skills have.)

### `/commit`

Generate a structured commit message from the current diff. Follows the project's commit style.

### `/write-pr [number]`

Generate or update a pull-request description from the branch diff. Pass an existing PR number to update it in place.

### `/write-a-prd`

Interactive PRD authoring. Relentlessly interviews you until the design tree is resolved, then writes a PRD with user stories and implementation decisions, opened as a GitHub issue labeled `PRD`.

### `/prd-to-issues <prd-number>`

Break a PRD into vertical-slice GitHub issues — tracer bullets that each cut through all layers end-to-end.

### `/verify-prd <prd-number>`

Post-implementation audit against a PRD. Finds unmerged branches, migration conflicts, missing features.

### `/add-integration <name>`

Research and scaffold a new external-service integration (Slack, Linear, etc.) — backend interface, REST client, tests, skill.

---

## Repo-scoped engineering skills

These skills install once per repo under `<vault>/repos/<repo>/.claude/skills/` and only activate when you're working inside that repo. They're empty no-ops in workspaces that don't have a `repos/` folder.

### `/code-review`

Critique the working diff in the current repo against its integration branch (`main`/`master`). Surfaces blocking issues (correctness, security, edge cases), worth-raising tradeoffs, and minor readability nits — each cited by `file:line`. Opportunistically queries the workspace wiki for prior context on the change before drafting the review.

For more engineering skills beyond this seed set, install Matt Pocock's collection inside any repo: `npx skills@latest add mattpocock/skills`. Those land in the repo's `.claude/skills/` and compose with rubber-ducky's set.

---

## Utility

### `/query <natural-language-question>`

Natural-language search across your work history. Invokes the `work-historian` agent to find answers with source citations.

### `/lint`

Check workspace health. Invokes the `linter` agent — stale tasks, broken links, frontmatter errors, vocabulary drift. Same surface as `rubber-ducky doctor lint`, but with the agent's ability to reason about patterns across pages.

---

## Agents

Agents don't get called directly — skills invoke them for focused work. Each agent has a narrow purpose and a strict tool allow-list.

| Agent | Purpose |
|---|---|
| `work-historian` | Read-only historical queries with citation support. Powers `/query`. |
| `linter` | Wiki health and drift detection. Powers `/lint` and the morning brief's health summary. |
| `ticket-writer` | Drafts backend-appropriate ticket content (title, body, labels). Powers `/push`. |
| `research-partner` | Generic web research agent. Searches docs, synthesizes answers with source citations. |

## See also

- [CLI reference](./cli-reference.md) — the underlying `rubber-ducky` commands these skills call.
- [Architecture](./architecture.md) — why we split work between CLI and Claude Code skills.
- [Contributing](./contributing.md) — how to write a new skill.
