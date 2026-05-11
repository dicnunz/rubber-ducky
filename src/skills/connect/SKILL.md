---
name: connect
description: "Connect skill — wire an external integration into the workspace"
---

# Connect

Wire an external system into this workspace as an integration. Replaces the
older `/get-setup` skill.

## Arguments

`$ARGUMENTS` — the integration to connect. Examples:
- A builtin: `asana`, `jira`, `github`
- A [Printing Press](https://github.com/mvanhorn/cli-printing-press)-generated
  CLI: `linear-pp-cli`, `slack-pp-cli`, etc.
- Any other CLI binary on `$PATH`: `<binary-name>`

If `$ARGUMENTS` is empty, ask the user which integration they want.

## Three dispatch paths

### Path 1 — Builtin (asana | jira | github)

These have hand-written CLI subcommands and skill templates. Use the existing
discovery/configuration flow:

1. **Auth.** Tell the user what env vars are needed (`ASANA_ACCESS_TOKEN` for
   Asana; `JIRA_EMAIL` + `JIRA_API_TOKEN` + `JIRA_SERVER_URL` for Jira;
   `gh auth login` for GitHub). Walk them through populating `.env.local`
   if they don't already have one. **Never** accept pasted credentials in chat.
2. **Verify connectivity.** Run `rubber-ducky backend check <type>`. If it
   fails, work with the user to debug — usually missing env vars or wrong
   server URL.
3. **Discovery & configure.** Run `rubber-ducky backend configure <type>`.
   This auto-discovers project IDs / workspace IDs / repo names and writes
   them to `workspace.md`. For Asana, also run
   `rubber-ducky asana configure-naming` to choose the task-page filename
   scheme (identifier custom field, title, or GID).
4. **Install matching skill.** The integration's ingest/push/comment skills
   ship as templates. Run `rubber-ducky update` so the workspace picks them
   up; the user picks "overwrite" / "new" for each as needed.
5. **Update CLAUDE.md.** Append a line under `## Connected integrations`:
   the integration name and a pointer to `rubber-ducky backend list` for
   current config.
6. **Optional initial ingest.** Offer to run `/ingest-<type>` (or its
   `--mine` variant) to pull existing assigned work into the wiki.

### Path 2 — pp-CLI (binary name ends in `-pp-cli`, or matches a press catalog entry)

The [Printing Press](https://github.com/mvanhorn/cli-printing-press) generates
agent-native Go CLIs with predictable conventions (auto-JSON on pipe, typed
exit codes, local SQLite). Each printed CLI ships with its own per-CLI skill
that knows how to talk to its service. Rubber-ducky's job is the bridge.

1. **Check binary.** Run `which <name>`. If missing, check whether the
   press itself is installed: `which printing-press`. If neither:
   - If Go is on `$PATH`: offer to install the press with
     `go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest`.
   - If Go is not on `$PATH`: stop and instruct the user to install Go from
     https://go.dev/dl, then re-run.
   - Once the press is available, use it to print/install the requested CLI.
2. **Inspect the CLI.** Run `<binary> --help` and the help for its main
   list/get verbs. Run a small sample command (e.g.
   `<binary> issues list --json | head`) to see the shape of its data — but
   only if the user has authenticated already.
3. **Draft a bridge guidance doc.** Create
   `.rubber-ducky/integrations/<name>.md` (slug from binary, e.g.
   `linear` for `linear-pp-cli`). The doc describes:
   - How resources from the service map to wiki task pages (filename, frontmatter
     fields including `source:`, `ref:`, status mapping)
   - How to fetch (which CLI verbs to use)
   - That the press installs a per-CLI skill (`/<name>`) that handles
     service operations; rubber-ducky composes its output with
     `rubber-ducky page create task` to write the wiki side
   Walk the user through confirming each section. Don't make up status
   mappings — ask the user, or read them from a sample command.
4. **Update CLAUDE.md.** Append under `## Connected integrations`: the
   integration name and a pointer to its bridge doc at
   `.rubber-ducky/integrations/<name>.md`.
5. **Update workspace.md.** Add to an `integrations:` list at the root of
   the frontmatter (create the list if missing).
6. **Optional initial ingest.** Offer to fetch some resources and ingest
   into the wiki using the bridge doc's mapping.

### Path 3 — Generic CLI (no `-pp-cli` suffix, not a builtin)

Same as Path 2, but skip the press-install step. The user is responsible for
installing the binary; assume it's already on `$PATH`. If `which <name>`
fails, abort with a helpful error.

## What this skill does NOT do

- **No credential handling.** Tokens go in `.env.local` (or via the CLI's own
  auth, like `gh auth login`). Never accept pasted credentials.
- **No reinventing the per-integration skill.** For pp-CLIs, the press's own
  skill is what the user invokes for service operations. For builtins, the
  hand-written `/ingest-asana`, `/ingest-jira`, `/ingest-github` skills
  exist. `/connect` does not author per-operation skills generically.
- **No YAML manifest schema.** The bridge doc is markdown guidance, not
  parsed configuration.

## Re-running on an existing integration

If the integration is already in `workspace.md` or has a bridge doc, ask:
"This integration is already connected — re-run setup, update the bridge
doc, or cancel?" Never silently overwrite.

## Output

A short summary at the end:
- What was added (workspace.md updates, bridge doc, CLAUDE.md note)
- Where the bridge doc lives (`.rubber-ducky/integrations/<name>.md` for
  non-builtins)
- What's available now (per-CLI skill name; ingest command; etc.)
- One-line next-step suggestion (typically: "Want to run an initial ingest?")
