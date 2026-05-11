# Drafts

Forward-looking specs for work that hasn't been built yet. **Drafts have one life and die on ship.**

## What goes here

Proposals, design sketches, and spec docs for changes still under discussion. A draft is for getting a shape right *before* code exists.

## What doesn't

Shipped designs, retrospectives, "here's why we built it this way" rationale. Those don't live here:

- **The decision** belongs in the PR description and the commit message — they're versioned with the code and surface in `git blame`.
- **The code** is the source of truth for what was built. A draft and shipped code are guaranteed to drift; the draft will lose.
- **An architectural pattern** that needs to outlive the code (e.g. "we will never use $LIBRARY for HTTP") gets promoted to `docs/architecture/`, not left as a draft.

## Lifecycle

A draft has exactly two exits:

1. **Deleted on ship.** The PR that implements the draft removes the file in the same commit. Default outcome.
2. **Promoted to `docs/architecture/`.** Rare. Only when the *decision* (not the implementation) is the load-bearing thing future engineers need to find. Promote with a header that says when it shipped and why it's kept.

If a draft sits here longer than the work it describes, that's a smell — it's either describing shipped work (delete it) or describing work nobody is doing (delete it).

## Why this rule exists

Drafts that outlive their work are worse than no doc: a future reader will treat "what we planned to do six months ago" as "what we currently believe," and the gap between proposal and reality will be invisible until they act on the stale doc. Killing drafts on ship is the only way to keep this directory legible.
