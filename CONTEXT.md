# Rubber-Ducky

A scaffolding tool that creates per-context **Workspaces** — Obsidian vaults that act as a typed, queryable memory layer for an AI **Agent** (Claude).

**Core value prop:** Claude remembers your work across sessions. The wiki is for the Agent first; human readability in Obsidian is a deliberate side effect. Integrations with external work tools (Asana, Jira, etc.) are **optional gravy** — a Workspace with zero integrations is the common case, not a stripped-down demo.

**Audience:** anyone using Claude Code, including users who aren't terminal-comfortable. Past day-1 install (currently the only terminal-bound step), all interaction is natural language to the Agent.

## Language

**Workspace**:
One Obsidian vault that holds one context's wiki, schema, and config. A user typically has several (e.g. work, personal, shared). A shared **Workspace** is **turn-based async** — multiple people may write to it across time, but never concurrently. Sync is delegated to a file-sync layer (Dropbox, Obsidian Sync); git is for backup, not collaboration.
_Avoid_: Vault — the README uses "vault" to meet Obsidian users where they are, but everywhere else (CLI output, error messages, generated wiki content, CLAUDE.md) use Workspace. Also avoid: instance, project (in this codebase, "project" means something narrower — a page under `wiki/projects/`).

**Agent**:
The AI assistant (Claude Code) that reads and writes the wiki within a single Workspace's session.
_Avoid_: Claude (use only when the model brand matters), assistant, AI.

**Wiki**:
The LLM-maintained markdown surface under `wiki/` — the Agent's primary read/write area for daily logs, tasks, projects, meetings, spikes.

**Memory layer**:
The wiki's role from the Agent's perspective — typed, queryable persistence across sessions, so context survives between conversations.

**Skill**:
A markdown file under `.claude/skills/` that the **Agent** invokes when it recognizes a user intent. Wraps one or more **CLI** verbs with the conversational, contextual reasoning the **CLI** itself doesn't do.

**CLI**:
The deterministic verb layer (`rubber-ducky <verb>`). Called by **Skills**, not typed by end users in normal day-to-day operation. The single end-user-facing CLI command is `init` (workspace bootstrap); everything else is internal API for **Skills** and contributors.

**Linter**:
The detection-only safety net for the **Wiki**'s schema. Catches contradictions, broken wikilinks, orphaned pages, stale claims, and frontmatter that's drifted from the contract. Runs on demand — there is no active prevention layer (no Obsidian plugin, no file-save watcher), so a user can introduce schema drift in Obsidian and it sits until the linter is next run.

**Raw layer (`raw/`)**:
The immutable record of what an external system returned at ingest time. Serves two roles: an **audit trail** (proof of source state at ingest) and a **re-lookup substrate** (pull a field that wasn't carried into the **Wiki** without re-hitting the API). Not a rebuild substrate — LLM-driven ingest is non-deterministic, so re-deriving the **Wiki** from `raw/` produces a different wiki, not the original.

**Printing Press (PP)**:
External CLI factory ([github.com/mvanhorn/cli-printing-press](https://github.com/mvanhorn/cli-printing-press)) that generates per-service `<name>-pp-cli` binaries. **One** of several viable paths for adding a new integration — alongside an existing official CLI (e.g. `linear`) or a hand-written CLI. Rubber-ducky takes no stance on which to choose; the **Bridge doc** model makes them all interchangeable.

**Bridge doc**:
A small markdown file at `.rubber-ducky/integrations/<name>.md` that maps an external service's resources to **Wiki** conventions (filename, frontmatter fields, status mapping). Read by the **Agent**, not parsed config. Created by `/connect <name>`. The model by which the world of integrations grows without core changes — and the reason rubber-ducky stays transport-agnostic about which CLI sits behind it.

## Portability

The **Wiki** is plain markdown with YAML frontmatter and `[[wikilinks]]` — universal markdown conventions, not Obsidian-specific. A user can point Logseq, Foam, or any markdown editor at a **Workspace** and read/write the files normally. Obsidian is the recommended frontend; nothing in the data layer requires it.

## Relationships

- A user has one or more **Workspaces** (one per context — work, personal, shared, …).
- Each **Workspace** is paired with one **Agent** session at a time; the Agent's continuity comes from the **Wiki**.
- The **Wiki** is the **Memory layer** for the Agent and the second-brain surface for the user. Same artifact, two readers.
- Interaction flows **User → Agent → Skill → CLI**. The user talks; the **Agent** picks a **Skill**; the **Skill** calls **CLI** verbs. The user is never expected to type a CLI verb during normal operation.

## Example dialogue

> **Dev:** "Is rubber-ducky a second brain?"
> **User:** "It's a memory layer for the **Agent** first. The fact that it's also a usable second brain in Obsidian is a side effect — and a deliberate one, because the structure that makes it good for the **Agent** is the same structure that makes it browsable for me."
> **Dev:** "And one user can have multiple of these?"
> **User:** "Yes — each **Workspace** is its own Obsidian vault, its own **Agent** context. Work, personal, shared with someone else. The tool is a scaffold for instantiating them."

## Flagged ambiguities

- **"Pre-built second brain"** vs **scaffolding tool**: The user described rubber-ducky as "pre-built," but `init` produces a minimal **Workspace** that grows lazily. Resolved: rubber-ducky is a *scaffolding tool* — `init` produces the smallest viable **Workspace**, and `/connect` lazily lands the schema files for each backend the user wires up. "Pre-built" is the marketing framing for "you don't have to design this from scratch."
- **"Shared Workspace"**: Resolved as turn-based async (e.g. shared finances log via Dropbox / Obsidian Sync). True concurrent multi-user is explicitly out of scope.
