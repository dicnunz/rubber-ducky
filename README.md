# rubber-ducky

> **Your AI helper in Obsidian.**
>
> Spin up a vault for anything — work, a project, your life — and talk to rubber-ducky about it. It remembers across sessions and acts on what you tell it. You can ignore the vault; rubber-ducky doesn't.

`rubber-ducky` creates per-context [Obsidian](https://obsidian.md/)-compatible vaults that [Claude Code](https://claude.ai/claude-code) maintains across sessions. You talk to Claude; Claude calls deterministic `rubber-ducky` CLI verbs that update typed markdown files in the vault. The same CLI-first pattern extends outward — when you ask rubber-ducky to act on an external service (a ticket tracker, a chat tool, a repo), it bridges to whichever CLI you've wired up.

**Claude is the brain, CLIs are the hands.** The vault is plain markdown you can open in any editor.

## Demo

Two ~40-second walkthroughs of the same product in two different vaults — proof that the same verbs and the same vault shape work whatever the context.

<!-- DEMO GIFS — placeholder while assets are recorded.

Asset checklist (recorded after the verification smoke-test passes):

- `docs/demo/engineering-day.gif` — engineering vault: `good morning` brief → start auth bug task → recall yesterday's trace → close + draft update.
- `docs/demo/engineering-day.md`  — full transcript.
- `docs/demo/saturday-morning.gif` — boat vault: `good morning` brief → start fuel-filter task → recall procedure from last September → set future reminder → close + surface frequency pattern → capture follow-up.
- `docs/demo/saturday-morning.md` — full transcript.

Generic tool names in both (no specific ticket tracker / supplier / marina). Layout-agnostic.
-->

| Engineering day (vault: `work`) | Saturday morning (vault: `boat`) |
| :-----------------------------: | :------------------------------: |
| _GIF coming soon_               | _GIF coming soon_                |

## Install

> **v1 is engineer-installable** — you'll clone, build, and link from source. An Obsidian plugin that bundles the CLI is the planned lower-barrier path; see [What's next](#whats-next) below.

Prerequisites: [Node.js 18+](https://nodejs.org/) and [Claude Code](https://claude.ai/claude-code) authenticated. Obsidian is recommended for browsing the vault but not required.

```bash
git clone https://github.com/brandtam/rubber-ducky.git
cd rubber-ducky
npm install
npm run build
npm link                          # makes `rubber-ducky` available globally

rubber-ducky init my-vault        # creates a fresh vault — works for anything
cd my-vault
claude                            # start Claude Code in the vault
```

Inside Claude, say `hi` and the Agent will get you set up. After that, say `help` anytime to see what rubber-ducky can do — or just start talking: describe a task you're starting, or paste raw material (a draft, an email, an article) and ask it to learn from it.

To uninstall the global command later: `npm unlink -g rubber-ducky`.

## Supported surfaces

The CLI-first architecture needs Claude to have shell access to the machine where `rubber-ducky` is installed. That works on:

- **Claude Code CLI** — primary supported surface.
- **Claude Code Desktop** (the "Code" mode in Anthropic's desktop app) — same runtime, fully supported.
- **Obsidian + Terminal plugin** — an optional visual chrome over Claude Code. The vault is browsable in Obsidian's editor; `claude` runs in an in-Obsidian terminal pane. Type `help` once you're in Claude to see how to set this up.

Not supported in v1: Claude Cowork mode (no host-machine shell access) or vault-only use without a Claude session.

## Configuration

Vault-level settings live in `settings.json` (JSONC) at the vault root, alongside `workspace.md`. They're mutated via CLI verbs, not hand-edits, so values stay validated and changes are audit-logged:

```bash
rubber-ducky settings get <path>            # read a setting (e.g. ingest.auto_on_wrap_up)
rubber-ducky settings set <path> <value>    # write a setting (type-validated)
rubber-ducky settings enable <feature>      # convenience for boolean-flip on
rubber-ducky settings disable <feature>     # convenience for boolean-flip off
```

Skills surface these in natural language too — `"stop ingesting"` maps to `rubber-ducky settings disable ingest.auto_on_wrap_up`.

### Hybrid action confirmation

Operations split into two risk classes:

- **Write-soft** (drafts, reads, local-vault writes) — auto-execute.
- **Write-hard** (sends, posts, creates, updates touching external systems) — preview-then-confirm by default.

Enforcement is CLI-level. Hard-action commands (`rubber-ducky push`, `comment`, `transition`) require `--confirm-token <tok>` and consume the token internally before invoking the backend; without a valid token the verb exits non-zero **and no external call is made**. Tokens come from `rubber-ducky confirm request`, which prompts the user with a structured preview (or auto-issues if `settings.confirm.<descriptor>` is `auto`). Higher-level skills (`/link`, `/release`, `/new-ticket`) compose the primitive verbs, so each external write inherits the same gate.

Per-action overrides under `confirm.*` let power users say _"always auto-confirm Jira comments"_ or _"always preview Slack DMs."_

## Integrations

Integrations are added on demand, not pre-wired. When you ask rubber-ducky to act on an unwired service, `/connect` surfaces four options inline:

1. **Official CLI** (recommended) — if the service ships one (`gh`, `jira-cli`, etc.), install it and rubber-ducky bridges to it.
2. **Printing-press CLI** — generate a `<service>-pp-cli` from the API (requires Go).
3. **MCP server** — point rubber-ducky at a service's MCP server if one fits your situation.
4. **Hand-write** — you already have a custom CLI or script. Tell rubber-ducky what to call.

You pick the mechanism that fits. The bridge doc at `.rubber-ducky/integrations/<name>.md` is what makes them all interchangeable.

## What's next

The planned lower-barrier path is a Rubber-Ducky **Obsidian plugin** that bundles the CLI: install Obsidian and the plugin from Obsidian's community plugin browser, and the workspace scaffolds itself — no clone/build step. Not yet scheduled; v1 stays engineer-installable in the meantime.

## Documentation

- **[Getting started](./docs/getting-started.md)** — install, create a workspace, first-day walkthrough.
- **[CLI reference](./docs/cli-reference.md)** — every `rubber-ducky` command with examples.
- **[Skills reference](./docs/skills-reference.md)** — every Claude Code skill grouped by workflow.
- **[Architecture](./docs/architecture.md)** — the three-layer model, why CLI-first, the Claude-vs-CLI split.
- **[Contributing](./docs/contributing.md)** — add a backend, write a skill, testing conventions.

## Background

The name comes from [rubber duck debugging](https://en.wikipedia.org/wiki/Rubber_duck_debugging). The project started after a shoulder surgery forced its author off the keyboard — coding entirely through speech-to-text, narrating work like talking to a rubber duck that actually talked back. The pattern worked, but the context evaporated at the end of every session. That's when Andrej Karpathy's [LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) pattern surfaced — use an Obsidian vault as persistent context the AI maintains across sessions — and rubber-ducky took shape around it.

## Acknowledgments

`rubber-ducky` is a direct implementation of the [LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) pattern described by [Andrej Karpathy](https://github.com/karpathy). The core insight — that LLMs should maintain the wiki while humans curate sources and ask questions — shapes every design decision in this project.

Several of the Claude Code skills are inspired by and adapted from [Matt Pocock's skills collection](https://github.com/mattpocock/skills) — a curated set of reusable agent commands for planning, development, and knowledge work.

## License

MIT
