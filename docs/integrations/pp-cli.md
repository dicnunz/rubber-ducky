[← Docs index](../README.md)

# Printing Press CLIs (`*-pp-cli`)

[CLI Printing Press](https://github.com/mvanhorn/cli-printing-press) is a separate tool that *generates* CLI binaries — `linear-pp-cli`, `slack-pp-cli`, `discord-pp-cli`, `stripe-pp-cli`, and so on — for any service with an API or even a website. The press's printed CLIs follow agent-native conventions (auto-JSON when piped, typed exit codes, local SQLite for fast queries) and ship with their own per-CLI Claude Code skill.

Rubber-Ducky integrates with these CLIs as a *bridge*: the press handles all the per-service knowledge (how to call Linear's API, Slack's webhooks, etc.), and rubber-ducky records how the service's resources should land in the wiki as task pages, daily-log entries, or whatever else makes sense.

## How it differs from the builtins

The three builtin integrations (Asana, Jira, GitHub) are hand-rolled inside rubber-ducky — they have dedicated CLI subcommands (`rubber-ducky asana ingest`, `rubber-ducky backend configure jira`) and pre-written skills (`/ingest-asana`, etc.). Their setup paths under `/connect` know exactly which fields to ask for.

Pp-CLI integrations are different:

- **The CLI is generated and maintained by the press**, not by rubber-ducky.
- **The per-CLI skill comes from the press too** — installing `linear-pp-cli` brings a `/linear` skill that knows how to talk to Linear.
- **Rubber-ducky's only job is the bridge**: a small markdown doc at `.rubber-ducky/integrations/<name>.md` that describes how Linear's issues map to wiki task pages (filename convention, frontmatter fields, status mapping), so Claude can compose `linear-pp-cli` output with `rubber-ducky page create task` correctly.

There is no YAML manifest schema, no plugin contract, no field-mapping config. The bridge doc is markdown guidance Claude reads — same shape as `CLAUDE.md` and `references/*.md`.

## Connecting a pp-CLI integration

From inside a workspace, with Claude Code running:

```
/connect linear-pp-cli
/connect slack-pp-cli
/connect <something>-pp-cli
```

`/connect` recognizes the `-pp-cli` suffix and runs the pp-CLI dispatch path:

1. **Check the binary.** Runs `which <name>`. If missing, checks for the press itself.
2. **Soft-install the press** (if it's not already on `$PATH`). If you have Go 1.26.3+, `/connect` offers to run `go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest` for you. If you don't have Go, it points you at https://go.dev/dl and stops; rubber-ducky never installs language toolchains automatically.
3. **Use the press to print/install the requested CLI.** This is one command (`printing-press <api>`); see the [press's own docs](https://github.com/mvanhorn/cli-printing-press#install) for what happens during a print.
4. **Inspect the CLI.** Runs `<binary> --help` and the help for its main list/get verbs to learn what verbs it exposes and what fields its JSON output includes. Optionally runs a small sample command if you've authenticated.
5. **Draft a bridge doc.** Creates `.rubber-ducky/integrations/<name>.md` with sections for resource→task mapping, status mapping, fetch verbs, and a pointer to the per-CLI skill. Claude proposes the contents based on the inspection in step 4; you confirm or edit.
6. **Update `CLAUDE.md`** with a one-line entry under `## Connected integrations`: the name plus a pointer to the bridge doc.
7. **Update `workspace.md`** to add the integration to an `integrations:` list.
8. **Optional initial ingest.** Offer to fetch a few resources via the press CLI and write them into the wiki using the bridge mappings.

## What's in a bridge doc

A typical `.rubber-ducky/integrations/linear.md` looks like this:

```markdown
# Linear (via linear-pp-cli)

## How resources map to wiki

- Each issue becomes wiki/tasks/<identifier>.md (e.g. ENG-123.md)
- Frontmatter: source: linear, ref: <identifier>, status: <wiki status>
- Status mapping (Linear → wiki):
  - "Todo" → to-do
  - "In Progress" → in-progress
  - "In Review" → in-review
  - "Done" → done
  - "Cancelled" → deferred

## How to fetch

- List my issues: linear-pp-cli issues list --assignee me --json
- Get one: linear-pp-cli issues get <id> --json

## Per-CLI skills

The press installs `/linear` as a Claude Code skill of its own. Use it for all
Linear-specific operations; rubber-ducky composes its output with
`rubber-ducky page create task` to write the wiki side.
```

The doc is yours to edit. Add fields, change mappings, refine fetch verbs as you learn the CLI's idioms. Re-running `/connect <name>` on an already-connected integration offers to update the doc rather than overwrite it.

## Why no manifest format?

The first design instinct is to make this a YAML manifest with declared fields, status enums, and command templates. That instinct is wrong for the same reason rubber-ducky's other context files (`CLAUDE.md`, `references/*.md`) are markdown: agents read prose better than they parse our schemas, and the cost of designing a manifest schema (and keeping it in sync with whatever the press generates) far exceeds the value of having a "structured" form.

Markdown bridge docs let `/connect` lean on Claude's reasoning to compose CLI output and wiki primitives, without any code on rubber-ducky's side that knows what Linear is.

## Where the press itself lives

- Repo: https://github.com/mvanhorn/cli-printing-press
- Catalog of pre-printed CLIs: https://printingpress.dev
- Installation: `go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest` (Go 1.26.3+)

The press is independent of rubber-ducky. You can use the press without rubber-ducky (its CLIs work standalone, with their own skills); you can use rubber-ducky without the press (the three builtin integrations cover the common case). They're well-integrated when used together — the integration is just `/connect <name>-pp-cli`.
