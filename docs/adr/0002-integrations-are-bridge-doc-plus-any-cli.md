# Integrations are bridge-doc + any CLI

New integrations land as a **bridge doc** at `.rubber-ducky/integrations/<name>.md` paired with **whatever CLI / MCP / script the user already has or wants to use**. `/connect` surfaces four options to the user — official CLI, Printing Press–generated `<name>-pp-cli`, MCP server, hand-written CLI — and lets them pick. Rubber-ducky takes no stance on which to choose; the bridge doc is what makes them interchangeable.

## DEPRECATED: hand-rolled `Backend` implementations

The three core hand-rolled `Backend` implementations (Asana, Jira, GitHub) under `src/lib/` are **deprecated**. They predate this direction and are kept for backwards compatibility with existing workspaces; they are **not** the recommended pattern for v1 and will not gain new functionality.

### Migration

When wiring up a service today, prefer in this order:

| If you have…                         | Use                                                                                |
| :----------------------------------- | :--------------------------------------------------------------------------------- |
| GitHub                               | The [`gh`](https://cli.github.com/) CLI via `/connect github` (official CLI path). |
| Jira                                 | [`jira-cli`](https://github.com/ankitpokhrel/jira-cli) via `/connect jira`.        |
| Asana                                | Printing Press: `asana-pp-cli` via `/connect asana` (pp-CLI path).                 |
| Linear, Slack, Discord, internal API | Printing Press: `<service>-pp-cli` via `/connect <service>` (pp-CLI path).         |
| A service with a good MCP server     | MCP path via `/connect <service>`.                                                 |
| A custom CLI / script you wrote      | Hand-write path via `/connect <service>`.                                          |

Existing workspaces with the deprecated Backend modules continue to work, but new workspaces should not add a fourth core backend — the answer is a bridge doc plus the user's chosen transport.

## Why this matters

Without this recorded, a new contributor seeing three core backends would reasonably assume "the pattern is to add a fourth core backend in `src/lib/backends/`" and propose, say, a Linear backend PR against the rubber-ducky repo. The actual answer is: pick or generate a Linear CLI (or use the Linear MCP server, or hand-write a wrapper), write a bridge doc, done — no PR to rubber-ducky needed.

This also pins `/connect`'s intent: when adding a new integration, the conversation surfaces four options (official CLI / pp-CLI / MCP / hand-written) verbatim and lets the user pick — it does not prescribe one or pre-wire any. Rubber-ducky stays transport-agnostic.
