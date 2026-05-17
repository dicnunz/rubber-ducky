# Integrations: prefer bridge-doc + any CLI (provisional)

**Status:** Working hypothesis, not yet validated end-to-end.

New integrations are *intended* to land as a **bridge doc** at `.rubber-ducky/integrations/<name>.md` paired with **whatever CLI / MCP / script the user already has or wants to use**. `/connect` surfaces four options to the user — official CLI, Printing Press–generated `<name>-pp-cli`, MCP server, hand-written CLI — and lets them pick. Rubber-ducky takes no stance on which to choose; the bridge doc is what makes them interchangeable.

This is the direction we're trying — not a settled contract. See *Hypothesis status* below.

## Existing hand-rolled `Backend` implementations

The three hand-rolled `Backend` implementations (Asana, Jira, GitHub) under `src/lib/` predate this direction. They work, they're used daily, and they aren't going anywhere — replacing them is more work than they're causing today. The expectation is simply that we don't add a *fourth* one without first trying the bridge-doc path and learning what it can or can't carry.

If you're tempted to add a fourth core `Backend`, that's the reflex this ADR exists to slow down — not forbid. Try bridge-doc first; if it doesn't work for your case, that's a real datapoint and we revisit the ADR.

## Preferred path when wiring up a new service

| If you have…                         | Try                                                                                |
| :----------------------------------- | :--------------------------------------------------------------------------------- |
| GitHub                               | The [`gh`](https://cli.github.com/) CLI via `/connect github` (official CLI path). |
| Jira                                 | [`jira-cli`](https://github.com/ankitpokhrel/jira-cli) via `/connect jira`.        |
| Asana                                | Printing Press: `asana-pp-cli` via `/connect asana` (pp-CLI path).                 |
| Linear, Slack, Discord, internal API | Printing Press: `<service>-pp-cli` via `/connect <service>` (pp-CLI path).         |
| A service with a good MCP server     | MCP path via `/connect <service>`.                                                 |
| A custom CLI / script you wrote      | Hand-write path via `/connect <service>`.                                          |

## Hypothesis status

What we believe but haven't proven:

- The Agent, given a bridge doc + a transport (CLI / MCP), can do what a hand-rolled `Backend` does today — ingest, push, comment, transition, dedup.
- Maintenance burden of N bridge docs is meaningfully lower than maintenance burden of N typed `Backend` implementations.
- Users adding their own integrations find bridge-doc less intimidating than implementing a `Backend` interface.

None of the three is validated. The three existing `Backend` implementations cover the proven path; bridge-doc covers the aspirational one. If a real attempt at a bridge-doc integration exposes load that markdown + an LLM + a CLI structurally can't carry, this ADR gets rewritten — possibly to "we ship hand-rolled Backends from a separate drop-in repo and don't pretend bridge-doc is the answer."

## Why record this at all

Without it, the visible pattern in the codebase is "three Backends, so the way to add Linear is a `LinearBackend`." This ADR is a sign on the path saying *the path turned; we're trying a different direction now* — so a contributor (or future-you) at least pauses and considers bridge-doc before defaulting to the visible pattern.

It also pins `/connect`'s intent: when adding a new integration, the conversation surfaces four options (official CLI / pp-CLI / MCP / hand-written) verbatim and lets the user pick — it does not prescribe one or pre-wire any. Rubber-ducky stays transport-agnostic.
