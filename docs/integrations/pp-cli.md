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

## Before you start

**Pick the CLI you want.** Browse the [Printing Press catalog](https://printingpress.dev) for pre-printed CLIs (Linear, Slack, Discord, Stripe, …). If your service isn't pre-printed, the press can also print one from a service's API or website — see the [press's own docs](https://github.com/mvanhorn/cli-printing-press) for that path.

**You'll need Go 1.26.3+.** The press is distributed as a Go module. `/connect` will offer to run `go install` for you, but it can't install Go itself.

| If you have Go | If you don't |
|---|---|
| `/connect <name>-pp-cli` handles the press install for you. | Install Go from [go.dev/dl](https://go.dev/dl) first (it's a single binary; nothing else is required). Then come back to `/connect`. |

Authentication for the printed CLI itself (your Linear API key, your Slack token, etc.) is the press's domain — each `*-pp-cli` ships its own auth flow and its own `/skill` for that flow. `/connect` will tell you what to run; usually it's `<binary> auth` or setting an env var the per-CLI skill describes.

## Connecting a pp-CLI integration

From inside a workspace, with Claude Code running:

```
/connect linear-pp-cli
/connect slack-pp-cli
/connect <something>-pp-cli
```

`/connect` recognizes the `-pp-cli` suffix and runs the pp-CLI dispatch path:

1. **Check the binary.** Runs `which <name>`. If it's already installed, jumps to step 4.
2. **Soft-install the press** if it isn't already on `$PATH`. With Go 1.26.3+, `/connect` offers to run `go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest`. Without Go, it stops here and points you at [go.dev/dl](https://go.dev/dl) — rubber-ducky never installs language toolchains automatically.
3. **Print/install the requested CLI.** One command (`printing-press <api>`); see the [press's docs](https://github.com/mvanhorn/cli-printing-press#install) for what a print does.
4. **Authenticate** if needed. Most pp-CLIs expose `<binary> auth` or read a token from an env var; `/connect` runs the binary's help to find the right path and walks you through it. Credentials land in your workspace's `.env.local` (never your shell profile).
5. **Inspect the CLI.** Runs `<binary> --help` and the help for its main list/get verbs to learn what verbs it exposes and what fields its JSON output includes. Optionally runs a small sample command (e.g. `linear-pp-cli issues list --limit 1 --json`) to confirm the auth works.
6. **Draft a bridge doc.** Creates `.rubber-ducky/integrations/<name>.md` with sections for resource→task mapping, status mapping, fetch verbs, and a pointer to the per-CLI skill. Claude proposes the contents based on the inspection in step 5; you confirm or edit.
7. **Update `CLAUDE.md`** with a one-line entry under `## Connected integrations`: the name plus a pointer to the bridge doc.
8. **Update `workspace.md`** to add the integration to an `integrations:` list.
9. **Optional initial ingest.** Offer to fetch a few resources via the printed CLI and write them into the wiki using the bridge mappings.

## What you can do once it's connected

`/connect` leaves you with three things:

- **The printed CLI on your `$PATH`** — `linear-pp-cli`, `slack-pp-cli`, etc. Use it directly from a shell whenever you want raw access.
- **A per-CLI skill installed by the press** — `/linear`, `/slack`, etc. This is the press's own slash-command for talking to the service. It knows the CLI's verbs and field shapes.
- **A bridge doc** at `.rubber-ducky/integrations/<name>.md` that tells Claude how the CLI's resources map to wiki conventions.

In Claude Code, you describe what you want and Claude composes the two:

> *"Pull in Linear issue ENG-432."*
> Claude → `/linear issues get ENG-432 --json` → reads the bridge doc → `rubber-ducky page create task` with the right frontmatter → writes `wiki/tasks/eng-432.md`.

The bridge doc is yours to evolve. Add fetch verbs as you learn the CLI's idioms, refine the status mapping, document any per-service quirks. Re-running `/connect <name>-pp-cli` on an already-connected integration offers to update the bridge doc rather than overwrite it.

## A worked example: Linear

Starting from a fresh workspace, with Go installed:

```
You:    /connect linear-pp-cli
Claude: linear-pp-cli isn't installed. The Printing Press isn't either.
        Go 1.26.3+ is available — want me to install the press? [y/N]
You:    y
Claude: Installing... done. Now printing linear-pp-cli...
        Done. Found `/linear` skill installed by the press.
        linear-pp-cli needs an API key (https://linear.app/settings/api).
        Once you have it, set LINEAR_API_KEY in .env.local. Ready?
You:    [paste key into .env.local]  done
Claude: Running linear-pp-cli issues list --limit 1 --json...
        Auth works. Drafting bridge doc — here's what I have:

        # Linear (via linear-pp-cli)
        ## How resources map to wiki
        - Each issue → wiki/tasks/<identifier>.md (e.g. ENG-432.md)
        - Status mapping: Todo → to-do, In Progress → in-progress, ...
        ## How to fetch
        - linear-pp-cli issues list --assignee me --json
        - linear-pp-cli issues get <id> --json

        Looks right? [y/edit]
You:    y
Claude: Wrote .rubber-ducky/integrations/linear.md.
        Updated CLAUDE.md and workspace.md.
        Want to do an initial ingest of your assigned issues? [y/N]
```

After that you talk to your vault in plain English. *"Pull in ENG-432"*, *"List my open Linear issues by priority"*, *"Push wiki/tasks/foo.md back to Linear as a new issue"* — Claude knows which tools to compose because the bridge doc told it how.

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
