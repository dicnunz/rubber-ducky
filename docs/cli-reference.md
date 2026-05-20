[← Docs index](./README.md)

# CLI reference

Every `rubber-ducky` command, grouped by purpose. All commands run from inside a workspace directory (or a subdirectory of one) — the CLI finds the workspace root by walking upward looking for `workspace.md`.

**Global flags:**

- `-v, --version` — print the installed version.
- `--json` — force structured JSON output. Auto-enabled when stdout is not a TTY (so piping into another tool or capturing in a script Just Works).
- `--no-json` — force human-readable output even when piped. Rare but useful.
- `--verbose` — return full arrays in JSON output instead of `{count, sample}` envelopes. See [Response shapes](#response-shapes) below.

## Conventions

Rubber-Ducky's CLI follows the same agent-native conventions as [Printing Press](./integrations/pp-cli.md)-generated CLIs:

| Behavior | What it does |
|---|---|
| Auto-JSON on pipe | Stdout-not-a-TTY ⇒ JSON output by default. No need for `--json` in scripts or pipes. |
| Small JSON by default | Unbounded arrays collapse to `{count, sample}` envelopes. Pass `--verbose` to get the full list. |
| Typed exit codes | `0` success, `2` invalid input, `3` not found, `4` auth/credential error, `5` external service error, `7` state conflict (target exists, double-init). Code `1` is unclassified. |
| `--dry-run` | Mutating commands accept it (where supported) to preview without writing. |

### Response shapes

Commands that produce potentially large arrays return a `{count, sample}` envelope by default — agents almost always need "did it succeed and roughly what got built", not every entry. Pass `--verbose` (a global flag) to receive the full array under the same field name.

```jsonc
// rubber-ducky --json init my-ws
{
  "success": true,
  "filesCreated": { "count": 30, "sample": ["workspace.md", "CLAUDE.md", "..."] },
  "dirsCreated":  { "count": 7,  "sample": ["wiki/daily", "wiki/tasks", "..."] }
}

// rubber-ducky --json --verbose init my-ws
{
  "success": true,
  "filesCreated": ["workspace.md", "CLAUDE.md", /* 28 more */],
  "dirsCreated":  ["wiki/daily", "wiki/tasks", /* 5 more */]
}
```

Within a single mode, the field shape is stable: in default mode `filesCreated` is always `{count, sample}`; in `--verbose` mode it's always an array. The mode is the discriminator — never the field's runtime size.

Commands affected:

| Command | Default response | `--verbose` adds |
|---|---|---|
| `init` | `filesCreated`/`dirsCreated` as `{count, sample}` | full arrays |
| `update` | `counts`, plus `modified` / `newFiles` / `deprecated` lists | `unchanged` and full `comparisons` |
| `wiki search` | `matches` capped to `--limit` (default 10) with `truncated` flag | every match (overrides `--limit`) |
| `ingest asana` / `ingest jira` (bulk) | `ingested`, `skipped`, `errored`, `results: {count, sample}`, `errors: {count, sample}` | full `results[]` and `errors[]` |
| `pull <backend> --all` / `--active` | `processed`, `updated`, `skipped`, `errored`, `results: {count, sample}`, `errors: {count, sample}` | full `results[]` and `errors[]` |

Agents key on numeric exit codes instead of parsing error text. If you're scripting, prefer `if ! rubber-ducky page get foo; then case $? in 3) ... ;; esac; fi` over string-matching the error.

> **You'll rarely type these yourself.** Claude Code calls the CLI behind the scenes whenever you describe something mechanical — *"log that I finished X"*, *"start this task"*, *"ingest that Asana ticket"*. The CLI is documented here for scripting, debugging, and the occasional moment when you want the operation to be exact and instantaneous.

---

## Workspace management

### `init <directory>`

Create a new workspace. Silent — no prompts, no flags. Always produces a minimal layout.

```bash
rubber-ducky init my-work-log           # create ./my-work-log
rubber-ducky init /tmp/scratch-log      # absolute path also works
```

The directory must be empty (or not yet exist). `init` exits with code 7 if the target exists and has content. To wire up integrations afterward, run `/connect <name>` from inside Claude Code — see [getting started](./getting-started.md).

> **Migrating an existing vault?** There's no built-in migration. Create a fresh workspace with `init`, then ask Claude Code to help you bring over the parts you want from your old vault. See [getting started](./getting-started.md#already-have-a-vault) for the recommended pattern.

### `status`

Show workspace info — name, location, configured backends, counts of daily/task/project pages.

```bash
rubber-ducky status
rubber-ducky status --json
```

### `update`

Update bundled skills and agents to the latest versions shipped with the installed CLI. Diffs every file and lets you choose keep / overwrite / skip per-file.

```bash
rubber-ducky update
```

### `doctor`

Run workspace health checks — structure, config validity, backend connectivity.

```bash
rubber-ducky doctor
```

### `doctor lint`

Lint wiki pages for issues:

- **Stale tasks** — no updates in 7+ days.
- **Orphan pages** — not linked from any other page.
- **Broken wikilinks** — `[[targets]]` that don't exist.
- **Frontmatter schema violations** — missing required fields, invalid status values.
- **Vocabulary drift** — terms not in `UBIQUITOUS_LANGUAGE.md`.

```bash
rubber-ducky doctor lint
rubber-ducky doctor lint --json
```

---

## Pages and frontmatter

### `page create <type> [args]`

Create a daily, task, project, meeting, spike, weekly summary, or repo page.

```bash
rubber-ducky page create daily                     # today's daily page
rubber-ducky page create task "Fix auth timeout"   # new task
rubber-ducky page create task "Cart bug" --project storefront  # task scoped to a project
rubber-ducky page create project "API v2"          # new project (initiative)
rubber-ducky page create meeting "Q2 kickoff" --date 2026-05-08 --start 09:00 --end 10:00 --attendees "Ringo, George"
rubber-ducky page create spike "Evaluate Klaviyo" --project app-audit --vendor Klaviyo
rubber-ducky page create weekly --period-start 2026-05-08 --period-end 2026-05-15
rubber-ducky page create repo storefront-web --repo acme/storefront-web --changelog-path CHANGELOG.md
```

Page-type details:

- **daily** — `wiki/daily/YYYY-MM-DD.md`. Idempotent; if today's page exists the command reports it and exits without error.
- **task** — `wiki/tasks/<slug>.md`. Optional `--source <backend>`, `--ref <id>`, `--project <slug>`.
- **project** — `wiki/projects/<slug>.md`. Folder-note convention: when project notes grow, promote to `wiki/projects/<slug>/` directory alongside the file.
- **meeting** — `wiki/meetings/<date>-<slug>.md`. Optional `--date`, `--start`, `--end`, `--attendees`, `--project`.
- **spike** — `wiki/spikes/<slug>.md`. Optional `--project`, `--vendor`. Spike status starts at `open`; closing requires a `verdict`.
- **weekly** — `wiki/weekly/<period-end>.md`. Optional `--date`, `--period-start`, `--period-end`. `period_end` defaults to today (and doubles as the filename); `period_start` defaults to seven days before. Used by the `/weekly-summary` skill.
- **repo** — `wiki/repos/<slug>.md`. Anchors a code repository's release history. Optional `--repo <owner/repo>`, `--changelog-path <path>` (default `CHANGELOG.md`), `--reference-pattern <regex>`, `--default-branch <name>` (default `main`). Used by the `/release` skill, which reads the frontmatter on every run and writes back to it on first use.

### `frontmatter get <file> <field>`

Read a single frontmatter field from a page.

```bash
rubber-ducky frontmatter get wiki/tasks/fix-auth.md status
# in-progress
```

### `frontmatter set <file> <field> <value>`

Write a frontmatter field (creates or updates).

```bash
rubber-ducky frontmatter set wiki/tasks/fix-auth.md priority high
rubber-ducky frontmatter set wiki/daily/2026-04-14.md active_task fix-auth
```

### `frontmatter validate <file>`

Validate a page's frontmatter against the schema.

```bash
rubber-ducky frontmatter validate wiki/tasks/fix-auth.md
```

---

## Tasks

### `task start <file>`

Atomic transition to in-progress: updates task frontmatter, logs to today's daily page, appends to the activity log.

```bash
rubber-ducky task start wiki/tasks/fix-auth.md
```

### `task close <file>`

Atomic close: sets `status: done`, stamps `closed` timestamp, logs completion.

```bash
rubber-ducky task close wiki/tasks/fix-auth.md
```

---

## Capture

Quick-capture commands for common inputs during the day.

### `asap add | list | resolve`

Urgent items that need to be surfaced in tomorrow's morning brief.

```bash
rubber-ducky asap add "Client reported 500 on checkout"
rubber-ducky asap list
rubber-ducky asap resolve <id>
```

### `remind add | list | resolve`

Date-keyed reminders that surface on their due date.

```bash
rubber-ducky remind add "2026-04-18" "Follow up on deployment"
rubber-ducky remind list
```

### `idea add | list`

Someday/maybe capture.

```bash
rubber-ducky idea add "Add rate limiting to API v2"
rubber-ducky idea list
```

### `screenshot ingest <path> <title>`

Import a screenshot into `raw/assets/` and scaffold a linked task page.

```bash
rubber-ducky screenshot ingest ~/Desktop/bug.png "Checkout 500 error"
```

### `log append <message>`

Add a timestamped entry to `wiki/log.md`.

```bash
rubber-ducky log append "Traced timeout to missing refresh token rotation"
```

---

## Wiki

### `wiki search <query>`

Search across all wiki pages. Returns up to `--limit` matches (default 10); pass `--verbose` to return every match.

```bash
rubber-ducky wiki search "refresh token"
rubber-ducky wiki search "refresh token" --json
rubber-ducky wiki search "refresh token" --json --limit 50
rubber-ducky wiki search "refresh token" --json --verbose   # all matches
```

### `index rebuild`

Regenerate `wiki/index.md` from the current state of all pages.

```bash
rubber-ducky index rebuild
```

Run this after manually moving files into `wiki/tasks/`, `wiki/daily/`, or `wiki/projects/`.

---

## Workspace config

### `workspace intake show`

Print the workspace's `intake:` config block from `workspace.md`, or `null`
if unset.

```bash
rubber-ducky --json workspace intake show
```

```json
{
  "success": true,
  "intake": {
    "primary_backend": "asana",
    "primary_project": "1234567890",
    "mirror_to": "jira",
    "mirror_project": "WEB"
  }
}
```

`primary_backend` / `primary_project` name the backend where new tickets
originate (used by `/new-ticket`). `mirror_to` / `mirror_project` are
optional — set them when you want intake tickets mirrored downstream to a
second backend (e.g. Asana intake → Jira tracking).

### `workspace intake set [flags]`

Merge fields into the `intake:` block. Validates `--primary-backend` and
`--mirror-to` against the supported set (asana, jira, github). Pass
`--clear-mirror` to remove `mirror_to` / `mirror_project` without touching
the primary fields.

```bash
rubber-ducky workspace intake set \
  --primary-backend asana \
  --primary-project 1234567890 \
  --mirror-to jira \
  --mirror-project WEB

rubber-ducky workspace intake set --clear-mirror
```

`/new-ticket` calls this on first run to persist the user's setup answers,
so most users won't invoke it directly.

---

## Backends

### `backend list`

Show configured backends with their type and key fields.

```bash
rubber-ducky backend list
```

### `backend check`

Verify connectivity for each configured backend — token, server URL, default project reachability.

```bash
rubber-ducky backend check
```

### `backend configure <type>`

Configure a backend after `init`. Supports interactive discovery (Jira / Asana) and non-interactive flag-driven updates (all backends). Use this whenever you need to change a backend's project, naming, or — for GitHub — the list of tracked repos.

```bash
# Interactive (Jira / Asana only) — discovers projects via the API and prompts you to pick one
rubber-ducky backend configure jira
rubber-ducky backend configure asana

# Non-interactive: list available projects (Jira / Asana)
rubber-ducky backend configure jira  --list --json
rubber-ducky backend configure asana --list --json

# Non-interactive: set Jira default project
rubber-ducky backend configure jira --project-key GEORGE

# Non-interactive: set Asana workspace + project
rubber-ducky backend configure asana --workspace-id 111 --project-gid 222

# Non-interactive: set Asana naming
rubber-ducky backend configure asana --naming-source title --naming-case lower
rubber-ducky backend configure asana --naming-source identifier --identifier-field "Ticket ID"
rubber-ducky backend configure asana --naming-source identifier-title --identifier-field "Ticket ID" --naming-case preserve
```

The `identifier-title` source combines the custom-field identifier and the task title in a single filename, e.g. `TIK-4647 Some Title.md`. The identifier portion respects `--naming-case`; the title portion preserves its original casing and word spacing.

**Flags by backend:**

| Flag | Backend | Purpose |
|---|---|---|
| `--list` | jira, asana | Print available projects as JSON without changing config |
| `--project-key <key>` | jira | Set the default project key in `workspace.md` |
| `--project-gid <gid>` | asana | Set the default project GID |
| `--workspace-id <gid>` | asana | Set the workspace GID |
| `--naming-source <source>` | asana | `identifier`, `title`, `gid`, or `identifier-title` |
| `--naming-case <case>` | asana | `preserve` or `lower` |
| `--identifier-field <name>` | asana | Required when `--naming-source identifier` or `identifier-title` |
| `--repos <list>` | github | Replace the tracked repo list (comma-separated `owner/repo`); empty value clears |
| `--add-repo <list>` | github | Append one or more `owner/repo` (comma-separated); dedupes |
| `--remove-repo <list>` | github | Remove one or more `owner/repo` from the list |

**GitHub repo management** is intentionally not part of `init` — repos come and go over the life of a workspace, so they're managed by the same command at setup and forever after:

```bash
# At setup time — after `gh auth login`:
rubber-ducky backend configure github --add-repo myorg/project-a
rubber-ducky backend configure github --add-repo myorg/project-b,myorg/project-c

# Later, when a project ends:
rubber-ducky backend configure github --remove-repo myorg/project-a

# Or replace the whole list at once:
rubber-ducky backend configure github --repos myorg/x,myorg/y,myorg/z

# Clear all tracked repos:
rubber-ducky backend configure github --repos ""
```

Run `rubber-ducky backend list` to inspect the current set.

### `ingest asana [ref]`

Ingest Asana tasks. See [Asana integration](./integrations/asana.md) for full detail.

```bash
rubber-ducky ingest asana                      # default project (requires --all or --mine)
rubber-ducky ingest asana 1234567890           # single task by GID
rubber-ducky ingest asana TIK-4647             # single task by custom ID
rubber-ducky ingest asana project:<gid>        # bulk from a project
rubber-ducky ingest asana section:<gid>        # bulk from a section
rubber-ducky ingest asana --mine               # only tasks assigned to you
rubber-ducky ingest asana --all                # all tasks
```

### `ingest jira [ref]`

Ingest Jira issues. See [Jira integration](./integrations/jira.md) for full detail.

```bash
rubber-ducky ingest jira                       # default project
rubber-ducky ingest jira RINGO-4643            # single issue
rubber-ducky ingest jira project:RINGO         # bulk from a project
rubber-ducky ingest jira --mine                # only issues assigned to you
rubber-ducky ingest jira --all                 # all issues
```

### `ingest github [ref]`

Ingest GitHub issues and PRs. See [GitHub integration](./integrations/github.md) for full detail.

```bash
rubber-ducky ingest github 42                           # single item by number
rubber-ducky ingest github repo:myorg/project-a         # bulk from a repo
rubber-ducky ingest github label:myorg/project-a:bug    # filter by label
rubber-ducky ingest github --mine                       # only items assigned to you
rubber-ducky ingest github --all                        # all items
```

---

## Reconciliation

### `pull <backend> [task-file]`

Apply current backend state to an existing wiki task page's frontmatter. The reconciliation primitive — the `/reconcile` skill composes it. Pulls eight scalar fields: `status`, `asana_status_raw`, `jira_status_raw`, `assignee`, `due`, `priority`, `closed`, `comment_count`. Body content (description, comments, attachments, see-also) is preserved byte-for-byte except for one appended line under `## Activity log`.

`<backend>` is one of `asana`, `jira`, or `github`. GitHub has no `pull` capability and is gracefully skipped (`{success: true, skipped: true, reason: "backend does not support pull (github)"}`, exit 0).

```bash
rubber-ducky pull asana wiki/tasks/foo.md          # single file
rubber-ducky pull jira wiki/tasks/foo.md --dry-run # report deltas, write nothing
rubber-ducky pull asana --all                      # every wiki page with an asana_ref
rubber-ducky pull jira --active                    # filter to in-progress / in-review / pending / blocked
```

`--dry-run --json` emits typed `PullDelta[]` arrays. Description drift is reported as `{length, hash}` envelopes, never as the full text, and is never auto-written — manual resolution only (see [ADR 0005](./adr/0005-wiki-is-source-of-truth-reconciliation-makes-it-true.md)).

---

## Asana-specific

### `asana configure-naming`

Re-run the interactive naming picker to change how Asana task files are named (source, casing). Shows live previews of real filenames before confirming.

```bash
rubber-ducky asana configure-naming
```

See [Asana integration → Naming configuration](./integrations/asana.md#naming-configuration) for detail.

---

## Exit codes

- `0` — success.
- `1` — command failed (details on stderr).
- `2` — invalid arguments or usage error.

`--json` mode always emits valid JSON even on error (the error is in the structure), so you can script against it reliably.

## See also

- [Skills reference](./skills-reference.md) — the `/` skills that invoke these commands from Claude Code.
- [Architecture](./architecture.md) — why the CLI exists and how it fits with Claude Code.
