# Remove the Asana×Jira merge subsystem

The merge subsystem — `runMerge` and everything it touched — has been deleted from this repo. Its job was to reconcile two wiki pages (one ingested from Asana, one from Jira) representing the same task into a single canonical page.

## What was removed

**Library:**
- `src/lib/merge.ts` — merge orchestrator (475 lines)
- `src/lib/merge-sentinel.ts` — resumable-merge state machine (468 lines)
- `src/lib/frontmatter-merge.ts` — Asana×Jira frontmatter reconciliation (143 lines)
- `src/lib/body-merge.ts` — Asana×Jira body reconciliation with provenance suffix (200 lines)

**Command:**
- `src/commands/merge.ts` — the `rubber-ducky merge` CLI verb (514 lines)
- `src/commands/shared.ts` — only contained `guardOrphanSentinel`, which existed solely to detect interrupted merges

**Cross-cutting cleanup:**
- `doctor.ts` lost its `checkStaleSentinels` health check (merge was the only writer of sentinels)
- `ingest-shared.ts` lost `checkMergedPage` / `updateMergedPageSections` / `handleMergedReingest` (the "is this dedup hit a merged page? then update only one backend's sections" path)
- `asana-ingest.ts` and `jira-ingest.ts` lost their `mergedInfo.isMerged` branches
- `ingest.ts` and `migrate.ts` lost their `guardOrphanSentinel` preflight calls
- `/triage` skill lost its **(a) Accept candidate** and **(o) Override** paths (both called `rubber-ducky merge`); it now offers only **(p) Push**, **(n) Not-needed**, **(s) Skip**

**Tests:** `merge.test.ts`, `merge-cli.test.ts`, `merge-resume.test.ts`, `merge-sentinel.test.ts`, `merged-reingest.test.ts`, `frontmatter-merge.test.ts`, `body-merge.test.ts`.

Roughly 1,800 lines of source + tests deleted in total.

## What stayed (despite looking related)

- `src/lib/vault-rewrite.ts` — built for merge, but `migrate.ts` also uses it for wikilink-aware file renames. Keeps its keep.
- `src/skills/reconcile/SKILL.md` — different concept: surface drift between wiki and backend state; does not call `merge`.
- `src/skills/link/SKILL.md` — same-backend relationship marker (blocks, blocked-by, etc.); does not call `merge`.
- `TaskPage` fields `jira_needed`, `asana_status_raw`, `jira_status_raw` — still used by the triage Push path and by ingest's status-mapping translation.

## Why this was removed

The merge feature solved a workflow that nobody in this codebase is currently running:

1. Independently ingest a task from Asana → one wiki page.
2. Independently ingest the matching ticket from Jira → a second wiki page.
3. Discover they're the same work; reconcile them into one canonical page.

The actual workflow this codebase is built around is **Asana-first, then Push to create the Jira side**: ingest from Asana, triage, optionally push a new Jira ticket via `/push`. There's only ever one wiki page per task, so there's nothing to merge. The merge code was sitting in the public scaffold as load-bearing infrastructure for a use case that left the building.

Beyond being latent, the code was conspicuously hyper-specific:
- `body-merge.ts` hardcoded `"Asana description"` and `"Jira description"` as canonical section headers.
- `frontmatter-merge.ts` had `asana_status_raw` / `jira_status_raw` baked into its return shape.
- `merge-sentinel.ts` named its sentinel file pattern `merge-<asanaRef>-<jiraRef>.json`.

This is the kind of personal-workflow specialization that, per the project's general policy, belongs outside the public repo.

## How to bring it back

The code is preserved in git history. The pre-deletion commit is `9f5fb8a` (`9f5fb8a78db6e32f1b36854d83eff02a0440fadb` — "Ship v1 helper-first reframing with CLI-enforced confirm gate").

To recover the merge subsystem in its last working form:

```bash
git checkout 9f5fb8a -- \
  src/lib/merge.ts \
  src/lib/merge-sentinel.ts \
  src/lib/frontmatter-merge.ts \
  src/lib/body-merge.ts \
  src/commands/merge.ts \
  src/commands/shared.ts \
  src/__tests__/merge.test.ts \
  src/__tests__/merge-cli.test.ts \
  src/__tests__/merge-resume.test.ts \
  src/__tests__/merge-sentinel.test.ts \
  src/__tests__/merged-reingest.test.ts \
  src/__tests__/frontmatter-merge.test.ts \
  src/__tests__/body-merge.test.ts
```

You'll also need to restore the cross-cutting reattachments: re-add `registerMergeCommand` to `cli.ts`, re-add the `guardOrphanSentinel` preflight calls to `migrate.ts` / `ingest.ts`, re-add `checkStaleSentinels` to `doctor.ts`, restore the merged-page re-ingest path in `ingest-shared.ts` (and its `mergedInfo.isMerged` branches in `asana-ingest.ts` / `jira-ingest.ts`), and restore the (a) / (o) paths in `/triage`. The diff against `9f5fb8a` for those files shows exactly what's needed.

## Why record this at all

A new contributor finding `vault-rewrite.ts` mentioning a removed merge-sentinel might assume there's a missing module to write. The `jira_needed` field's "did we create a Jira ticket for this Asana task?" framing only makes sense once you know the workflow it's part of. This ADR is a sign on the path saying: *the merge subsystem used to live here; it was removed because the workflow it served doesn't run in this scaffold; if you need it back, here's where to get it.*

If a future contributor (or future-you) wants a generic *N-way wiki reconciliation* feature — not Asana×Jira specifically — that's a fresh design problem, not a revival of this code. The deleted code was never generic; rebuilding it generic would be a rewrite, not a checkout.
