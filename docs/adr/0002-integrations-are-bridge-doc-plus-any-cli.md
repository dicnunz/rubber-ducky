# Integrations are bridge-doc + any CLI

New integrations land as a **bridge doc** at `.rubber-ducky/integrations/<name>.md` paired with **whatever CLI the user already has or wants to use** — an existing official CLI (e.g. `linear`), a Printing Press–generated `<name>-pp-cli`, or a hand-written CLI on `$PATH`. Rubber-ducky takes no stance on which to choose; the bridge doc is what makes them interchangeable.

The three core hand-rolled `Backend` implementations (Asana, Jira, GitHub) predate this direction and are kept for backwards compatibility, not as the recommended pattern. GitHub remains hand-rolled because `gh` is uniquely good; Asana and Jira would likely be bridge-doc + external CLI if the project started today.

## Why this matters

Without this recorded, a new contributor seeing three core backends would reasonably assume "the pattern is to add a fourth core backend in `src/lib/backends/`" and propose a Linear backend PR against the rubber-ducky repo. The actual answer is: pick or generate a Linear CLI, write a bridge doc, done — no PR to rubber-ducky needed.

This also pins the `/connect` flow's intent: when adding a new integration, the conversation should surface options (existing CLI / PP-generated / hand-written), not prescribe one. Rubber-ducky stays transport-agnostic.
