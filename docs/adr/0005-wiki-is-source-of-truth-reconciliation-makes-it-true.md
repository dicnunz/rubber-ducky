# Wiki is the source of truth; reconciliation is the workflow that makes it true

The **Wiki** is the canonical record of work across all linked backend systems (Asana, Jira, GitHub). Other actors — teammates, automation, bots — can move, update, or close tickets in those backends *without touching the wiki*. That creates **drift**: the wiki and a backend disagree about the state of the same piece of work.

**Reconciliation** is the workflow that resolves drift. It is not optional cleanup; it is load-bearing infrastructure. Without it, the wiki silently diverges from reality — first on one ticket, then everywhere — and the "source of truth" claim becomes a fiction.

The User runs reconciliation as a twice-daily ritual (morning + evening). The Agent surfaces drift, the User chooses the resolution per disagreement, the tool applies it.

## Why this is recorded

The phrase "wiki is the source of truth" is ambiguous without this ADR. Three plausible-but-wrong readings:

1. *Backends are authoritative; the wiki mirrors them.* (Pull-everything, no agency for the User.)
2. *Wiki is authoritative; backends are write-only mirrors.* (Wiki silently overwrites backends. Breaks teammates' workflows.)
3. *They're peers; last-write-wins.* (Drift accumulates until someone gives up and re-syncs from scratch.)

This codebase chooses none of those. The wiki is the source of truth *normatively* — what we want to be true — but reality enters through backends where other actors operate. Reconciliation is the explicit, user-mediated process that closes the gap between *what the wiki says* and *what is currently true across all linked surfaces*.

## Implications

- **Drift detection is a first-class CLI primitive.** `pull <backend> <file> --dry-run` exists so the reconcile skill can build a multi-backend drift view.
- **Resolution is user-mediated, not policy-driven.** The four moves (accept Asana / accept Jira / accept Wiki / skip) give the User authority to pick the winner per disagreement. The tool never decides on its own.
- **No skip-with-memory.** If drift persists, it re-surfaces next ritual. The wiki cannot be the source of truth if known disagreements stay hidden.
- **`pull` is a primitive, not a policy.** It applies backend state to the wiki on User command — never autonomously. The User's morning ritual is the trigger.
- **Bridge-doc integrations inherit this principle.** When a Slack or email integration lands via bridge-doc (ADR 0002), it inherits the same model: the wiki is the canonical record; the bridge-doc surface is where others can touch the work; reconciliation closes the loop.

## Consequences

- Reconciliation skill (`/reconcile` and/or its successors) is core, not peripheral. Resourcing it matters.
- Verbs like `pull` and `transition` are deliberately scoped to one backend per call so the reconcile skill can compose them. A unified `sync` verb that hides resolution behind policy would violate this ADR.
- A new contributor reading the codebase should be able to find this principle quickly. CONTEXT.md and the verb reference docs should reflect it.
