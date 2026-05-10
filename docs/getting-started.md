[← Docs index](./README.md)

# Getting started

This guide walks you from nothing to a working Rubber-Ducky workspace in under five minutes.

## Prerequisites

Three pieces of software need to be installed before you begin:

1. **[Node.js](https://nodejs.org/) 18 or later.** Rubber-Ducky is a Node CLI. If you don't have Node, grab the LTS build from [nodejs.org](https://nodejs.org/).

2. **[Obsidian](https://obsidian.md/).** Download and install — you don't need to create a vault yet. Rubber-Ducky creates one for you.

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

Clone, build, and link:

```bash
git clone https://github.com/brandtam/rubber-ducky.git
cd rubber-ducky
npm install
npm run build
npm link                          # makes `rubber-ducky` available globally
```

Verify:

```bash
rubber-ducky --version
```

If you see a version number, you're set. If you get "command not found," re-check `npm link`.

### Using pnpm instead

pnpm works, but needs one extra step the first time you install a global pnpm package on a machine: pnpm's global bin directory has to be on your `PATH`.

```bash
pnpm install
pnpm build

# one-time, only if you've never used pnpm's global bin before:
pnpm setup
source ~/.zshrc                   # or open a new terminal

pnpm link --global
```

If `pnpm setup` errors with `ERR_PNPM_BAD_SHELL_SECTION`, you already have a pnpm block in your shell rc — pnpm's global bin is likely on your `PATH` already, and you can skip straight to `pnpm link --global`. If linking still fails with "bin directory ... is not in PATH," reconcile the existing block manually or re-run `pnpm setup --force`.

## Uninstall

Remove the global command:

```bash
npm unlink -g rubber-ducky        # or: pnpm unlink --global   (from the repo dir)
```

## Create your workspace

Pick a directory name for your work log. This becomes an Obsidian vault.

```bash
rubber-ducky init my-work-log
```

That's it — there are no prompts. `init` always creates a minimal workspace and exits in under a second. The directory must be empty (or not yet exist); Rubber-Ducky won't overwrite anything.

What you get:

```
my-work-log/
├── workspace.md                 # Workspace config (just name + version + created)
├── CLAUDE.md                    # Claude Code context file
├── .claude/
│   ├── commands/                # Claude Code skills (good-morning, wrap-up, connect, …)
│   ├── agents/                  # Claude Code agents
│   └── settings.json            # Claude Code permissions
├── wiki/
│   ├── daily/                   # Daily work logs (YYYY-MM-DD.md)
│   ├── tasks/                   # Task pages
│   ├── projects/                # Project pages — folder note per project (`<slug>.md`)
│   ├── meetings/                # Meeting notes
│   ├── spikes/                  # Investigations, RFCs, research docs
│   ├── index.md                 # Auto-generated index
│   └── log.md                   # Timestamped activity log
├── references/                  # Shared templates (frontmatter schemas, etc.)
├── raw/                         # Screenshots, attachments, immutable inputs
└── .obsidian/                   # Obsidian vault marker
```

The five `wiki/` subdirectories all share the same frontmatter contract: every page has typed YAML so Claude can query it as data instead of fuzzy text. See [Working across multiple projects](#working-across-multiple-projects) below for how `wiki/projects/` works as a hub.

> **What's *not* in a fresh workspace.** No `UBIQUITOUS_LANGUAGE.md`, no `.env.example`, no `wiki/status-mapping.md`, no per-backend ingest skills. Those used to be scaffolded by an interactive wizard at init time. They now land later — only when you wire up an integration with `/connect` (see below) — so a brand-new workspace stays minimal and onboarding stays under 60 seconds.

## (Optional) Put your code repos alongside your brain

If you want Claude Code to operate on your codebases from the same workspace it uses for your brain, drop the repos into a `repos/` directory at the workspace root:

```bash
cd my-work-log
mkdir repos
mv ~/path/to/some-project repos/
```

Claude Code launched from the workspace root then has filesystem access to both your notes *and* your code. The next step (Open in Obsidian) configures Obsidian to ignore `repos/` so it doesn't index your codebase as notes. This pattern is entirely optional.

## Open it in Obsidian

1. Open Obsidian.
2. Click **Open folder as vault**.
3. Select the `my-work-log/` directory.

Your workspace files appear in the sidebar. The `wiki/` folder is where everything lives — daily logs, tasks, projects, meetings, and spikes accumulate here as you work.

While you're in **Settings**, two toggles are worth flipping at setup:

- **Files and links → New link format** → set to **"Shortest path when possible"**. Wikilinks stay short and survive moves between folders.
- **Files and links → Excluded files** → add `repos/` if you used the pattern above. Keeps Obsidian's graph and search focused on notes.

**Install Dataview.** The vault ships with Dataview pre-enabled in `.obsidian/community-plugins.json` and conservative settings (inline queries on, JS execution off) in `.obsidian/plugins/dataview/data.json`. Open **Settings → Community plugins → Browse**, search for **Dataview**, and click **Install**. Once installed it picks up the bundled config automatically — no extra toggles. (JS-mode queries stay off by default; flip them on per-vault if you need them.)

## (Optional) Back it with a git remote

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

## Start Claude Code

Open a terminal, `cd` into your workspace, and start Claude Code:

```bash
cd my-work-log
claude
```

Claude Code reads `CLAUDE.md` from the workspace root — that file tells it about the structure, conventions, and available skills.

## Start your first day

Rubber-Ducky is designed to be talked to in plain English. You rarely need to memorize commands or slash-skills — just describe what you want ("ingest the Asana task TIK-4647", "log that I finished the auth bug", "remind me about the deploy on Friday") and Claude Code picks the right tool behind the scenes. Skills like `/good-morning` and `/wrap-up` are shorthand for common patterns, but they're never required — they're just convenient.

Inside Claude Code:

```
good morning
```

This creates today's daily page (e.g., `wiki/daily/2026-04-14.md`), scans for existing tasks, and gives you a prioritized brief. On day one the brief will be mostly empty — expected.

You're set. Obsidian is open, Claude Code is running, today's daily page exists. Start talking.

## Wiring up an integration

When you want to connect Asana, Jira, GitHub, or a [Printing Press](https://github.com/mvanhorn/cli-printing-press)-generated CLI (Slack, Linear, Discord, Stripe, …), invoke `/connect` from inside Claude Code:

```
/connect asana
/connect jira
/connect github
/connect linear-pp-cli       # any binary ending in -pp-cli
/connect <some-other-cli>    # any CLI on $PATH
```

`/connect` walks the integration setup conversationally — it asks for what it needs (env vars, project IDs, etc.), runs auto-discovery via the rubber-ducky CLI, and (for non-builtins) writes a small markdown bridge doc at `.rubber-ducky/integrations/<name>.md` describing how that integration's resources map to wiki conventions.

Per-integration setup details (auth flows, where to get tokens, naming choices) live in the [integration guides](#integration-guides). Ignore them until you're ready to connect; a workspace with no integrations is a perfectly valid daily log.

## Already have a vault?

There's no built-in import. The recommendation is:

1. Run `rubber-ducky init my-fresh-log` to create a clean workspace.
2. Open both your old vault and the new workspace, then ask Claude Code (in the new workspace) to help you bring over the parts you want — task notes, project pages, meeting logs. Claude reads the old files, suggests where they belong under `wiki/`, and writes them with the right frontmatter.

This is intentionally manual. Everyone's existing notes are organized differently; an automated migration would either lose information or scatter it. A guided pass with Claude Code preserves both.

## Refreshing an existing workspace after a `rubber-ducky` upgrade

When you upgrade rubber-ducky and want your existing workspaces to pick up new bundled skills (and drop deprecated ones), run:

```bash
cd my-work-log
rubber-ducky update
```

This scans your workspace against the bundled templates and shows you a per-file diff: new skills to install, modified skills to re-pull, deprecated skills to delete (e.g., `/get-setup` and `/configure-status-mapping`, both replaced by `/connect`). You decide each action.

## Reference templates

Every workspace includes a `references/` directory with shared templates that Claude Code loads on demand via the `@references/filename.md` syntax:

- **`references/frontmatter-templates.md`** — YAML schema for daily, task, and project pages. Single source of truth for valid fields and values.
- **`references/when-to-use-cli.md`** — decision guide for when Claude should use the CLI vs. handle something directly.
- **`references/<backend>-ticket-template.md`** — tone, structure, field mappings, and status mappings for each configured backend. Created only when you `/connect` that backend.

Edit these to customize how Claude formats content for your specific systems.

## Working across multiple projects

A single workspace can hold work for any number of projects. The convention is light:

- **`wiki/projects/<slug>.md`** is the project's homepage — a folder note with whatever context belongs at the project level (links, owner, status, scope).
- If a project grows enough content to warrant its own folder, create a sibling **`wiki/projects/<slug>/`** for the nested pages. The folder note and folder coexist; Obsidian treats `<slug>.md` as the index when you click the folder.
- Tasks, meetings, and spikes that belong to a project add an optional **`project: <slug>`** field to their frontmatter. The field is optional — pages without it are still valid; the project field just enables project-scoped queries.
- Daily pages get an H2 section per project you touched that day, plus a **`projects_touched: [slug-a, slug-b]`** frontmatter field that the daily-page skills maintain automatically.
- CLI commands that create pages accept **`--project <slug>`** to set the field at creation time. See the [CLI reference](./cli-reference.md) for which commands support it.

Folder existence under `wiki/projects/` is the only registration step. There's no separate "create a project" command — drop a `<slug>.md` in `wiki/projects/`, start using `project: <slug>` in related pages, and queries that group or filter by project will find it.

## Integration guides

- **[Asana](./integrations/asana.md)** — auth, configuration, ingest, write-back, troubleshooting.
- **[Jira](./integrations/jira.md)** — auth, configuration, ingest, write-back, troubleshooting.
- **[GitHub](./integrations/github.md)** — auth, configuration, ingest, write-back, troubleshooting.

## Next steps

- Browse the [CLI reference](./cli-reference.md) for every command and flag.
- Explore [Claude Code skills](./skills-reference.md) you can use day to day.
- Understand the design — [Architecture](./architecture.md).
