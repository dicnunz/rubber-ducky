[← Docs index](./README.md)

# Getting started

This guide walks you from nothing to a working Rubber-Ducky workspace, covering both fresh installs and migrations of existing Obsidian vaults.

## Prerequisites

Three pieces of software need to be installed before you begin:

1. **[Node.js](https://nodejs.org/) 18 or later.** Rubber-Ducky is a Node CLI. If you don't have Node, grab the LTS build from [nodejs.org](https://nodejs.org/).

2. **[Obsidian](https://obsidian.md/).** Download and install — you don't need to create a vault yet. Rubber-Ducky creates one for you (or adopts your existing one).

3. **[Claude Code](https://claude.ai/claude-code).** This is how you interact with your workspace day-to-day. You talk to it throughout the day — telling it what you're working on, asking about related work, asking what you should focus on next — and it drives Rubber-Ducky's skills and CLI behind the scenes to keep your log in sync. The skills (`/good-morning`, `/wrap-up`, etc.) all run inside it. Three substeps:

   **a) Get a Claude account.** You need either a [Claude Pro or Max](https://claude.com/pricing) subscription or a [Claude Console](https://console.anthropic.com/) account with pre-paid credits.

   **b) Install Claude Code.** The native installer auto-updates in the background:

   ```bash
   # macOS / Linux / WSL
   curl -fsSL https://claude.ai/install.sh | bash

   # Windows PowerShell
   irm https://claude.ai/install.ps1 | iex

   # Or via Homebrew
   brew install --cask claude-code
   ```

   **c) Authenticate.** The first time you run `claude` anywhere, it opens your browser for login. Credentials are stored locally — one-time setup.

   ```bash
   claude          # opens browser login on first run
   ```

## Install Rubber-Ducky

Clone the repo and build:

```bash
git clone https://github.com/brandtam/rubber-ducky.git
cd rubber-ducky
npm install
npm run build
```

pnpm works too:

```bash
git clone https://github.com/brandtam/rubber-ducky.git
cd rubber-ducky
pnpm install
pnpm build
```

Make the `rubber-ducky` command available globally:

```bash
# npm — works out of the box
npm link

# pnpm — requires pnpm's global bin in your PATH
pnpm setup            # adds pnpm bin to your shell profile (one-time)
source ~/.zshrc       # reload your shell
pnpm link --global
```

Verify:

```bash
rubber-ducky --version
```

If you see a version number, you're set. If you get "command not found," re-check the link step.

## Choose your path

Two starting scenarios. Pick the one that matches your situation:

- **[Scenario A: Starting fresh](#scenario-a-starting-fresh)** — No existing files, no existing vault.
- **[Scenario B: Migrating an existing vault](#scenario-b-migrating-an-existing-vault)** — You already have an Obsidian vault, markdown second brain, or earlier work log.

---

## Scenario A: Starting fresh

### A1. Create your workspace

Pick a directory name for your work log. This becomes an Obsidian vault.

```bash
rubber-ducky init my-work-log
```

The wizard walks through four things:

1. **Workspace name** — a friendly display label (e.g., "My Work Log") that appears in `workspace.md`. This is display text only — it doesn't need to match the directory you passed to `init`. A folder called `my-work-log/` can have "Engineering Brain" as its workspace name if you prefer.
2. **Purpose** — a one-liner for Claude Code context (e.g., "Track daily engineering work and tasks").
3. **Backends** — optional connections to GitHub, Jira, or Asana. Space to select, Enter to confirm. See the [integration guides](./integrations/asana.md) for details. You can skip all backends and add them later by editing `workspace.md`.
4. **Controlled vocabulary** — brands, teams, and labels for consistent metadata. Skip with Enter; add terms later via `/ubiquitous-language`.

When the wizard finishes you have:

```
my-work-log/
├── workspace.md                 # Workspace config (YAML frontmatter)
├── CLAUDE.md                    # Claude Code context file
├── UBIQUITOUS_LANGUAGE.md       # Controlled vocabulary
├── .claude/
│   ├── commands/                # Claude Code skills
│   ├── agents/                  # Claude Code agents
│   └── settings.json            # Claude Code permissions
├── wiki/
│   ├── daily/                   # Daily work logs (YYYY-MM-DD.md)
│   ├── tasks/                   # Task pages
│   ├── projects/                # Project pages — folder note per project (`<slug>.md`)
│   ├── meetings/                # Meeting notes (substantive meetings get a page)
│   ├── spikes/                  # Investigations, RFCs, research docs
│   ├── index.md                 # Auto-generated index
│   └── log.md                   # Timestamped activity log
├── references/                  # Shared templates (schemas, ticket formats)
├── raw/                         # Screenshots, attachments, immutable inputs
└── .obsidian/                   # Obsidian vault marker (pre-created)
```

The five `wiki/` subdirectories all share the same frontmatter contract: every page has typed YAML so Claude can query it as data instead of fuzzy text. See [Working across multiple projects](#working-across-multiple-projects) below for how `wiki/projects/` works as a hub.

### A2. (Optional) Put your code repos alongside your brain

If you want Claude Code to operate on your codebases from the same workspace it uses for your brain, drop the repos into a `repos/` directory at the workspace root:

```bash
cd my-work-log
mkdir repos
mv ~/path/to/some-project repos/
```

Claude Code launched from the workspace root then has filesystem access to both your notes *and* your code. The next step (A3) configures Obsidian to ignore `repos/` so it doesn't index your codebase as notes. This pattern is entirely optional — skip it if you'd rather keep code repos elsewhere.

### A3. Open it in Obsidian

1. Open Obsidian.
2. Click **Open folder as vault**.
3. Select the `my-work-log/` directory.

Your workspace files appear in the sidebar. The `wiki/` folder is where everything lives — daily logs, tasks, projects, meetings, and spikes accumulate here as you work.

While you're in **Settings**, two toggles are worth flipping at setup:

- **Files and links → New link format** → set to **"Shortest path when possible"**. Wikilinks stay short and survive moves between folders.
- **Files and links → Excluded files** → add `repos/` if you used the A2 pattern. This keeps Obsidian's graph and search focused on notes, not source code.

### A4. (Optional) Back it with a git remote

A brain you've put work into is worth backing up. The brain folder works fine as a git repo:

```bash
cd my-work-log
git init
git add -A
git commit -m "Initial workspace"
```

Add a `.gitignore` for anything you don't want tracked (e.g., `.env.local`, `repos/*/` if you'd rather not track sub-repos from the brain repo, or use submodules instead). Then push to a remote of your choice — three common options:

```bash
# GitHub (private repo) — requires the gh CLI
gh repo create my-work-log --private --source=. --push

# GitLab — adjust group/path as needed
git remote add origin git@gitlab.com:you/my-work-log.git && git push -u origin main

# Skip — keep it local-only and add a remote later
```

Or skip this step entirely and add a remote when you decide where to put it.

### A5. Start Claude Code and finish setup

Open a terminal, `cd` into your workspace, and start Claude Code:

```bash
cd my-work-log
claude
```

Claude Code reads `CLAUDE.md` from the workspace root — that file tells it about the structure, conventions, and available skills.

If you configured any backends during `init`, finish setup from inside Claude Code:

```
/get-setup
```

Today `/get-setup` verifies your credentials, checks backend connectivity, and (for Asana) walks you through naming configuration. It's the home for onboarding logic — as Rubber-Ducky grows, more setup tasks land here so first-time users have one place to go. The skill is only installed if you configured at least one backend; skip this step if you didn't.

**Customize `CLAUDE.md` and `UBIQUITOUS_LANGUAGE.md` for your domain.** The scaffolded versions are generic. Add your team vocabulary, ticket-reference conventions, project conventions, and any tone or workflow rules that should apply across every Claude Code session in this workspace. Both files are plain markdown — edit in Obsidian or your editor of choice. Re-run `/get-setup` after major edits if it surfaces new prompts; otherwise no rebuild is needed.

### A6. Start your first day

Rubber-Ducky is designed to be talked to in plain English. You rarely need to memorize commands or slash-skills — just describe what you want ("ingest the Asana task TIK-4647", "log that I finished the auth bug", "remind me about the deploy on Friday") and Claude Code picks the right tool behind the scenes. Skills like `/good-morning` and `/wrap-up` are shorthand for common patterns, but they're never required — they're just convenient.

Inside Claude Code:

```
good morning
```

This creates today's daily page (e.g., `wiki/daily/2026-04-14.md`), scans for existing tasks, and gives you a prioritized brief. On day one the brief will be mostly empty — expected.

You're set. Obsidian is open, Claude Code is running, today's daily page exists. Start talking.

---

## Scenario B: Migrating an existing vault

Already have an Obsidian vault, a pile of markdown notes, or a previous work-log? Rubber-Ducky adopts it without losing anything.

### B1. Put your vault in a clean state

If your vault is a git repo (recommended), commit or stash pending changes:

```bash
cd ~/path/to/my-vault
git status              # check for uncommitted changes
git add -A && git commit -m "Pre-migration snapshot"
```

If it isn't a git repo, initialize one:

```bash
cd ~/path/to/my-vault
git init
git add -A && git commit -m "Pre-migration snapshot"
```

Either way, you get a safety net: `git checkout .` reverts every change if anything goes sideways.

### B2. Run the init wizard on your existing directory

```bash
rubber-ducky init ~/path/to/my-vault
```

The wizard detects existing markdown and shows you the migration plan:

```
Found existing content in /Users/you/path/to/my-vault:
  47 markdown file(s)
  12 with YAML frontmatter

Migration plan:
  35 file(s) will get frontmatter added
  12 file(s) with existing frontmatter will be preserved
  3 directories will be created
  2 template file(s) will be created
```

After confirmation, the wizard walks through the same questions as a fresh install (name, purpose, backends, vocabulary).

What happens to your files:

- **Markdown without frontmatter** gets a minimal `title` field (derived from filename). Body unchanged.
- **Markdown with existing frontmatter** is preserved untouched.
- **Non-markdown files** (images, PDFs, etc.) are left alone.
- **`CLAUDE.md`** — if present, backed up to `CLAUDE.md.backup` before the bundled version is written. Diff and merge your customizations at your leisure.
- **`UBIQUITOUS_LANGUAGE.md`** and **`workspace.md`** — created if missing; left alone if they exist.
- **`.claude/commands/`** and **`.claude/agents/`** — bundled skills and agents are installed. Bundled skills with matching names overwrite existing ones; custom skills with unique names are untouched.
- **New directories** (`wiki/daily/`, `wiki/tasks/`, `wiki/projects/`, `wiki/meetings/`, `wiki/spikes/`, `raw/`, `references/`, `.obsidian/`) are created if they don't already exist.

### B3. Review the changes

```bash
cd ~/path/to/my-vault
git diff                # see all changes
git diff --stat         # summary
```

If you had a custom `CLAUDE.md`:

```bash
diff CLAUDE.md.backup CLAUDE.md
```

Selectively revert anything you don't want:

```bash
git checkout -- path/to/file.md
```

When you're happy:

```bash
git add -A && git commit -m "Add Rubber-Ducky workspace structure"
```

### B4. Reorganize (optional)

Rubber-Ducky expects tasks in `wiki/tasks/`, dailies in `wiki/daily/`, projects in `wiki/projects/`, meeting notes in `wiki/meetings/`, and investigations in `wiki/spikes/`. Migration doesn't move existing files.

You can reorganize manually, or just start using the new structure going forward. New tasks, dailies, and projects created by the CLI or Claude Code land in the right directories. Old files remain searchable and linkable.

To move existing files in:

```bash
mv my-tasks/*.md wiki/tasks/
rubber-ducky index rebuild
```

### B5. Open in Obsidian

If the vault is already open in Obsidian, it picks up the new files automatically. Otherwise:

1. Open Obsidian.
2. Click **Open folder as vault**.
3. Select your vault directory.

While you're in **Settings**, two toggles are worth flipping:

- **Files and links → New link format** → set to **"Shortest path when possible"**. Wikilinks stay short and survive moves between folders.
- **Files and links → Excluded files** → add `repos/` if you keep code repos alongside the brain. Keeps Obsidian's graph and search focused on notes.

### B6. (Optional) Push to a git remote

You committed a snapshot in B1. If you want that history backed up off-disk, add a remote now:

```bash
# GitHub (private)
gh repo create my-vault --private --source=. --push

# GitLab — adjust group/path as needed
git remote add origin git@gitlab.com:you/my-vault.git && git push -u origin main

# Skip — keep local-only and add a remote later
```

### B7. Start Claude Code and finish setup

```bash
cd ~/path/to/my-vault
claude
```

If you configured any backends during `init`, finish setup from inside Claude Code:

```
/get-setup
```

Today `/get-setup` verifies your credentials, checks backend connectivity, and (for Asana) walks you through naming configuration. It's the home for onboarding logic — as Rubber-Ducky grows, more setup tasks land here. The skill is only installed if you configured at least one backend; skip this step if you didn't.

**Customize `CLAUDE.md` and `UBIQUITOUS_LANGUAGE.md` for your domain.** The scaffolded versions are generic templates. Add your team vocabulary, ticket-reference conventions, project conventions, and any workflow or tone rules that should apply across Claude Code sessions in this workspace. If your migration created a `CLAUDE.md.backup`, diff it against the new template and re-introduce the customizations you want to keep.

### B8. Start your first day

Inside Claude Code:

```
good morning
```

### B9. Verify everything works

```bash
rubber-ducky doctor
```

This checks workspace structure, config validity, and backend connectivity. Anything off, it tells you.

Run the linter against your migrated content:

```bash
rubber-ducky doctor lint
```

The linter flags stale tasks, broken wikilinks, missing frontmatter fields, vocabulary drift, orphan tasks (status without a corresponding daily-page reference), Jira/Asana drift between wiki and backend, missing due dates, and ASAP-bucket hygiene. Useful for getting migrated content into shape — see the [skills reference](./skills-reference.md) for the full rule list.

---

## Reference templates

Every workspace includes a `references/` directory with shared templates that Claude Code loads on demand via the `@references/filename.md` syntax:

- **`references/frontmatter-templates.md`** — YAML schema for daily, task, and project pages. Single source of truth for valid fields and values.
- **`references/when-to-use-cli.md`** — decision guide for when Claude should use the CLI vs. handle something directly.
- **`references/<backend>-ticket-template.md`** — tone, structure, field mappings, and status mappings for each configured backend. Created only for backends you configure.

Edit these to customize how Claude formats content for your specific systems.

## Working across multiple projects

A single workspace can hold work for any number of projects. The convention is light:

- **`wiki/projects/<slug>.md`** is the project's homepage — a folder note with whatever context belongs at the project level (links, owner, status, scope).
- If a project grows enough content to warrant its own folder, create a sibling **`wiki/projects/<slug>/`** for the nested pages. The folder note and folder coexist; Obsidian treats `<slug>.md` as the index when you click the folder.
- Tasks, meetings, and spikes that belong to a project add an optional **`project: <slug>`** field to their frontmatter. The field is optional — pages without it are still valid; the project field just enables project-scoped queries.
- Daily pages get an H2 section per project you touched that day, plus a **`projects_touched: [slug-a, slug-b]`** frontmatter field that the daily-page skills maintain automatically.
- CLI commands that create pages accept **`--project <slug>`** to set the field at creation time. See the [CLI reference](./cli-reference.md) for which commands support it.

Folder existence under `wiki/projects/` is the only registration step. There's no separate "create a project" command — drop a `<slug>.md` in `wiki/projects/`, start using `project: <slug>` in related pages, and queries that group or filter by project will find it.

## Next steps

- Set up a backend — [Asana](./integrations/asana.md), [Jira](./integrations/jira.md), [GitHub](./integrations/github.md).
- Browse the [CLI reference](./cli-reference.md) for every command and flag — including the `--project` flag described above.
- Explore [Claude Code skills](./skills-reference.md) you can use day to day.
- Understand the design — [Architecture](./architecture.md).
