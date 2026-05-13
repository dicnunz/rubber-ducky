[← Docs index](./README.md)

# Architecture

Rubber-Ducky is a typed, queryable, Obsidian-native memory layer for Claude, with bidirectional sync to your work tools. This page explains what that means in practice and why the pieces are shaped the way they are.

If you're looking for how to *use* any of this, see [getting started](./getting-started.md). If you want to extend it — add a backend, write a skill — see [contributing](./contributing.md). What follows is the "why."

## The shape of the project

Three architectural commitments do most of the work:

1. **Structured frontmatter as a contract.** Every wiki page has a known schema. Claude reads pages as typed data, not fuzzy text.
2. **Obsidian-native conventions.** Wikilinks for graph and backlinks, daily pages as the temporal spine, dataview-ready frontmatter. Users don't learn Rubber-Ducky — they use Obsidian, and Rubber-Ducky respects how Obsidian already works.
3. **CLI as Claude's contract.** A testable, deterministic command surface sits between Claude Code and the filesystem. Claude calls the CLI; the CLI does the mechanical work. Backends talk REST, not MCP.

Each commitment corresponds to a class of pain we're deliberately avoiding, and each shapes what contributions should look like. The rest of this page walks through them.

## Three layers: raw → wiki → schema

Rubber-Ducky is a direct implementation of [Andrej Karpathy's LLM Wiki pattern](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f). The architecture follows the three-layer model:

- **Raw sources** live in `raw/` and never change. Ingested tickets, screenshots, attachments — anything we pulled from somewhere else. This is the immutable bottom of the stack.
- **Wiki** lives in `wiki/` and is LLM-maintained markdown. Daily pages, task pages, project pages — the active surface Claude reads and writes all day. This is what you interact with in Obsidian.
- **Schema** lives in `workspace.md`, `CLAUDE.md`, `references/`, and (once a backend is connected) `UBIQUITOUS_LANGUAGE.md`. These are the contracts that tell both humans and Claude how the wiki is supposed to look — frontmatter shapes, valid statuses, controlled vocabulary, ticket formats. A fresh `init` ships only the bare schema; backend-specific schema files (controlled vocabulary, ticket templates, status mappings) land lazily when you run `/connect <integration>`, so a brand-new workspace stays minimal.

Three operations move data through the layers:

- **Ingest** — pull from external backends (Asana, Jira, GitHub) into `raw/`, then generate a wiki page from the raw data using the schema.
- **Query** — read across the wiki, answering questions with citations. The `work-historian` agent does this.
- **Lint** — check the wiki for contradictions, stale claims, broken links, orphaned pages, and schema violations. The `linter` agent does this.

The clean separation means the wiki is always a function of (raw + schema + LLM decisions). If the wiki gets corrupted, you can rebuild from raw. If the schema changes, you can re-lint to find drift.

## Pillar 1: Structured frontmatter as a contract

Every page has typed YAML frontmatter with a known shape:

- **Daily pages** carry `active_task`, `tasks_touched`, `morning_brief`, `wrap_up`, and timestamps.
- **Task pages** carry `status`, `priority`, `due`, `assignee`, `tags`, backend refs (`gh_ref`, `jira_ref`, `asana_ref`), and lifecycle timestamps.
- **Project pages** carry `status`, `tags`, `data_sources`, and timestamps.

The schema is enforced by the CLI (`rubber-ducky frontmatter validate`) and by the linter. It's documented in the per-workspace `references/frontmatter-templates.md` that Claude Code loads on demand.

**Why this matters.** Without structured frontmatter, an Obsidian vault is a pile of text, and Claude becomes a hopeful searcher — asking "do any of my pages mention refresh tokens?" and grepping through noise. With it, Claude can answer "show me all in-progress tasks with a due date this week" as a structured query, deterministically, without reading page bodies. The frontmatter turns the wiki into something closer to a typed database with markdown content.

It also makes Dataview plugins trivially useful — you get dashboards for free as soon as the schema is consistent.

**Worked example: `data_sources`.** A project page's `data_sources` field is an array with a tiny prefix vocabulary — `"pp:<name>"` for an installed/planned [Printing Press](https://github.com/mvanhorn/cli-printing-press) CLI (e.g., `"pp:plaid"`, `"pp:mercury"`), `"sniff:<url>"` for a PP website-sniff target, `"external:<name>"` for a tool the user already runs off-platform, `"wishlist:<slug>"` for a known data gap with no path yet, and forward-compatible slots `"cli:<name>"` and `"mcp:<name>"` for hand-written CLIs and MCP-only integrations. None of this is free-text. Because the vocabulary is structured, the deterministic side falls out for free: `rubber-ducky doctor` walks every project page and surfaces open `wishlist:` entries as one typed check and `pp:*` entries that haven't been printed yet as another (`install-gaps`), so unfinished intentions stay visible across sessions instead of decaying into forgotten notes. The companion `rubber-ducky pp gap <project>` cross-references `pp:*` entries against the local PP library in one call. The same pattern recurs everywhere — pick a small prefix vocabulary, write it down once, and the rest of the system (queries, linter, doctor, future skills) can reason about it without parsing prose.

## Pillar 2: Obsidian-native conventions

Rubber-Ducky doesn't invent a new interface. It uses Obsidian's native primitives and makes them first-class:

- **Wikilinks (`[[target]]`)** for cross-page references. Obsidian resolves these into clickable navigation, backlinks, and graph edges.
- **Daily pages** as the temporal spine. Every interaction that has a "when" lands on today's page.
- **Controlled vocabulary** in `UBIQUITOUS_LANGUAGE.md` (created by `/connect <integration>` when a backend is wired up — absent in a brand-new workspace). Brands, teams, and labels defined here become the canonical tags across the wiki. The linter flags drift; until the file exists, the vocabulary check is a no-op.
- **Local files on disk.** No sync service, no vendor lock-in, no API rate limits. Git handles versioning.

The payoff: users don't learn Rubber-Ducky — they use Obsidian and Rubber-Ducky keeps their vault coherent. A new user who already knows Obsidian is productive on day one.

## Pillar 3: CLI as Claude's contract

Claude Code could, in principle, do everything Rubber-Ducky's CLI does. Read the file, reason about the YAML, write it back. That works — but it's slow, lossy, and expensive at scale.

The CLI exists because of four compounding problems that show up when Claude does mechanical work directly:

**Speed.** A CLI command finishes in 50–200ms. Claude Code reading a file, reasoning about the YAML, and writing it back takes 3–10 seconds with multiple round-trips. When you say "log this" or "start this task" ten times a day, the CLI makes the tool feel instant instead of sluggish.

**Reliability.** `rubber-ducky frontmatter set` produces valid YAML every single time. Claude Code *almost always* will — but "almost always" across hundreds of operations per week means occasional malformed frontmatter, a forgotten field, or a status value with a typo. The CLI follows the schema deterministically.

**Atomicity.** `rubber-ducky task start` does three things in one shot: updates the task frontmatter, logs to the daily page, and appends to the activity log. If Claude Code did those as three separate tool calls and failed on the second, your workspace would be in an inconsistent state.

**Context window efficiency.** This is the biggest win. Every file Claude Code reads occupies context space for the rest of the conversation. In a long session — which is the point of staying in Claude Code all day — that compounds. The CLI keeps the context clean. Instead of reading a 100-line task page to flip one field, Claude runs a one-liner and gets back `{"success": true}`. Context stays available for the intelligent work that actually needs it.

### The split rule

The decision boundary between "do this via CLI" and "leave this to Claude Code" follows a simple pattern:

| Good fit for CLI | Stays in Claude Code |
|---|---|
| High-frequency (many times/day) | Low-frequency (once a week, once ever) |
| Deterministic (same input → same output) | Context-dependent (needs understanding) |
| Schema-bound (frontmatter, statuses) | Creative (synthesis, summarization) |
| Composable (chains into larger operations) | Conversational (back-and-forth with user) |

Page creation, task transitions, frontmatter updates, index rebuilds, health checks — all CLI. Morning briefs, end-of-day summaries, PRD authoring, integration research — all Claude Code. Each tool does what it's best at.

### Why REST instead of MCP

Asana and Jira both have Model Context Protocol (MCP) servers available. We chose direct REST instead. The tradeoffs:

- **Debuggability.** A REST call has a URL, headers, a body, and a status code. If something's wrong, you `curl` it and see. MCP adds a protocol layer you can't inspect the same way — when an MCP call returns an odd result, you're debugging the server, the transport, and the API at once.
- **Determinism.** REST clients in code are trivial to test with a `fetch` injector. MCP tool calls are harder to stub deterministically in unit tests.
- **No external process.** Every MCP dependency is a server you have to run and keep alive. REST is just HTTP.
- **Coverage.** MCP servers tend to cover the common cases well and the uncommon cases poorly. Talking REST directly means you can reach anything the API exposes without waiting for the MCP server to support it.

GitHub is the exception — it uses the `gh` CLI as a subprocess rather than talking to the REST API directly. That choice predates the Asana/Jira rewrites and leverages `gh`'s own auth handling and caching. New backends should default to direct REST.

## The Backend interface

Every external system — Asana, Jira, GitHub, and whatever comes next — implements the same `Backend` interface from `src/lib/backend.ts`:

```ts
interface Backend {
  name: string;
  capabilities: Capability[];
  ingest(ref: string): Promise<TaskPage>;
  pull(taskPage: TaskPage): Promise<PullResult>;
  push(taskPage: TaskPage): Promise<PushResult>;
  comment(taskPage: TaskPage, text: string): Promise<CommentResult>;
  transition(taskPage: TaskPage, status: Status): Promise<TransitionResult>;
}
```

Backends declare their `capabilities` honestly — if a backend can't `transition`, it says so, and `assertCapability()` throws a clear error rather than silently no-oping. Callers (skills, CLI commands) never branch on backend type — they call the interface and let each backend handle its specifics.

This matters at two moments:

1. **Adding a new backend.** You implement the interface once, and every skill that already uses a backend (push, comment, transition, reconcile, pull-active) works for your new system without modification.
2. **Reasoning about feature parity.** The capability list tells you at a glance what each backend can do. Feature gaps are explicit, not lurking.

## The shared ingest layer

Ingest is where most of the surface area lives — it's how external data gets into the typed wiki — so the plumbing is factored into `src/lib/ingest-shared.ts` rather than reimplemented per backend. The shared layer provides:

- **Dedup.** Tasks already in the wiki are skipped so bulk re-ingests are idempotent and safe to re-run.
- **Page generation.** Consistent frontmatter shape across every backend — a Jira issue and an Asana task produce pages that look the same structurally, even though the source data is wildly different.
- **Concurrency.** Bounded parallelism for bulk ingests so we don't melt rate limits or drown the filesystem.
- **Attachment handling.** Files download to `raw/assets/` so Claude can later inspect them when reading the task page.

A new backend's `-ingest.ts` module (e.g., `asana-ingest.ts`) is mostly the per-backend glue: authenticate, fetch the source data, map fields into the shared `TaskPage` shape. The shared layer does everything else.

## Workspace-level config abstractions

Beyond per-page schema, several workspace-level config concepts shape how
generic skills and agents adapt to a specific instance without hardcoding:

- **`projects/` folder convention** — `wiki/projects/<slug>.md` is a folder-note
  page; when project content grows, a sibling `wiki/projects/<slug>/` folder
  holds project-specific page types. Tasks/meetings/spikes scope to a project
  via the optional `project: <slug>` frontmatter field. Folder existence is
  the only registration; there's no projects array to maintain.

- **Voice profile (`.claude/voice.md`)** — optional markdown file describing
  the user's tone, audience assumptions, formatting preferences, and word
  choices. The `ticket-writer` agent reads it before drafting; absent or empty
  files fall back to a neutral professional voice. Other generative skills
  can opt in to consume it as the workspace grows.

- **Intake workflow (`workspace.md` `intake:` section)** — captures patterns
  like "tickets originate in primary backend X / project Y, then mirror to
  backend Z / project W." Intake-shaped skills consume this config rather
  than hardcoding any specific two-tier pattern.

- **Per-backend `ref_pattern`** — regex (as string) on each backend config
  that matches its ticket reference format. Linter and ingest commands use
  `refPatternForBackend(backend)` from `src/lib/workspace.ts`, which falls
  back to sensible defaults (Jira `[A-Z][A-Z0-9_]+-\d+`, GitHub
  `[a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+#\d+`) when no explicit pattern is set.

- **`repo_labels`** — array of `{ repo, label }` mappings. Push-shaped skills
  attach the matching label to tracking tickets. Generic; instance fills its
  repo list.

- **Repo-scoped skills** — skills whose `SKILL.md` carries `scope: repo`
  install once per directory under `<vault>/repos/`, landing at
  `repos/<repo>/.claude/skills/<name>/`. They activate only when you `cd` into
  a repo, so engineering surface (e.g. `/code-review`) doesn't pollute the
  workspace-root context where you're working in the wiki. Per-repo fan-out is
  handled by `getBundledRepoSkills(workspacePath)` in `src/lib/update.ts`; a
  workspace without `repos/` simply emits zero repo-scope entries. Third-party
  engineering skill packs (e.g. `mattpocock/skills`) installed inside a repo's
  `.claude/skills/` compose with the rubber-ducky-bundled set — no conflict.

The boundary is clear: **framework code is generic; values live in the
workspace's config files.** When an audit-driven feature feels domain-specific,
the right move is usually to introduce a config schema that makes it
parametrizable, not to hardcode the instance's values.

## Integrations beyond the three builtins: bridge docs

The three builtin integrations (Asana, Jira, GitHub) are hand-rolled inside
rubber-ducky — they have dedicated CLI subcommands, hand-written ingest skills,
and a `Backend` interface implementation each. They cover the common case but
they're not the whole story: a workspace might want to pull from Linear,
Slack, Discord, Stripe, or any number of other services that the rubber-ducky
core doesn't know about.

The escape hatch for those is the **bridge doc** model:

- The user installs an external CLI for the service — typically a
  [Printing Press](https://github.com/mvanhorn/cli-printing-press)-generated
  `<name>-pp-cli` binary (Go, agent-native conventions, ships with its own
  Claude Code skill), but any CLI on `$PATH` works.
- They run `/connect <name>` in Claude Code. The skill inspects the binary
  and writes a small markdown doc at `.rubber-ducky/integrations/<name>.md`
  describing how the service's resources map to wiki conventions: filename,
  frontmatter fields, status mapping, fetch verbs, pointer to the per-CLI
  skill.
- `CLAUDE.md` gets a one-line entry under `## Connected integrations`
  pointing at the bridge doc.

Three things this design deliberately avoids:

1. **No YAML manifest schema.** The bridge doc is markdown guidance Claude
   reads, not parsed config. Same shape as `references/*.md`.
2. **No generic ingest skill template.** Builtins use their hand-written
   skills (`/ingest-asana`, etc.); pp-CLI integrations use the press's own
   per-CLI skill. Rubber-ducky doesn't synthesize a third category.
3. **No bundling of the press.** The press is a separate tool with a
   separate release cadence. `/connect` lazily installs it the first time
   someone wants a pp-CLI integration; it never enters the install path for
   a user who only uses builtins.

The result: rubber-ducky core stays focused on the wiki / frontmatter / CLI
contract layer, and the world of integrations grows without core changes.
Adding "Linear support" doesn't require a PR to rubber-ducky — it requires a
press-printed CLI (or a hand-written one) plus a bridge doc that lives in the
user's workspace.

## How a contribution lands

This mental model informs most contribution decisions:

- **Adding a field to frontmatter?** Update the schema in `references/frontmatter-templates.md`, update the TypeScript type, update `frontmatter validate`, update the linter. The contract is load-bearing — don't make it a best-effort convention.
- **Adding a mechanical operation?** It's a CLI command. Make it atomic, give it a `--json` output, and wire a skill if Claude needs to call it.
- **Adding an intelligent workflow?** It's a skill. Each skill is a directory under `.claude/skills/<name>/` with a `SKILL.md` entry file (and any sibling files — templates, examples, workspace-local convention stubs — that the skill needs). Reach for an agent only if the work benefits from a restricted tool surface.
- **Adding a backend?** Implement the `Backend` interface, route through `ingest-shared`, talk REST, and ship a per-backend skill via `generateBackendSkills()`. See [contributing](./contributing.md) for the walkthrough.

## Where to go next

- [Contributing](./contributing.md) — turn this architecture into code.
- [CLI reference](./cli-reference.md) — every command that sits at the CLI-Claude boundary.
- [Skills reference](./skills-reference.md) — every skill Claude Code uses to talk to the CLI.
