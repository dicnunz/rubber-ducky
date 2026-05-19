# `updated` frontmatter field means last sync time

The `updated` field on a task page records **the last time the wiki page touched the backend** — i.e. the timestamp of the most recent ingest or pull. It does *not* mean "the backend item's modified-at" and it does *not* mean "the last time any field on this page changed" (including local edits). Skills like `/pull-active` and `/reconcile` reason about *staleness of sync*, which is what this semantic answers.

## Considered alternatives

- **Backend modified-time** (e.g. Jira's `issue.fields.updated`). Rejected: tells you when the upstream changed, but not whether the wiki is in sync. To answer "do I need to pull?" you'd still need a sync timestamp to compare against — so this is at best half the answer.
- **Two fields** (`updated` = any-write, `synced` = last backend touch). Rejected as premature schema growth — no consumer needs the distinction today, and CLAUDE.md prohibits designing for hypothetical future requirements.

## Consequences

- Jira ingest was the outlier; it used to stamp `updated` from `issue.fields.updated` and is changing to "now we touched it" to match Asana and the new `pull` verb.
- Existing wiki pages keep their pre-decision values until the next ingest/pull rewrites them. No retroactive migration.
- A user's local edit to a wiki page does *not* bump `updated`. If we later want "last wiki write of any kind" as a concept, it's a new field, not a redefinition of this one.
