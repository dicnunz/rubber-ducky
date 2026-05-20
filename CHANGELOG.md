# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Earlier history (pre-2.2.0) lives in git log. Versions 1.x and 2.0 were not changelog-tracked.

## [Unreleased]

## [2.3.0] — 2026-05-19

The wiki ↔ backend reconciliation release (PR #117). Adds a `pull`
primitive, rewrites `/reconcile` end-to-end against real CLI verbs,
wires the twice-daily reconciliation ritual into `/good-morning` and
`/wrap-up`, and introduces cross-backend backlinks on push.

### Added

- `rubber-ducky pull <backend> <file>` — new CLI verb. Applies backend
  state to existing wiki frontmatter with byte-for-byte body
  preservation. Supports `--all`, `--active`, `--dry-run`, and `--json`
  for typed pairwise `PullDelta[]` output. GitHub is gracefully skipped
  as a capability gap.
- Cross-backend backlinks on push: pushing a wiki page that already
  carries another backend's ref now posts mutual link comments on both
  sides, idempotent via a `rubber-ducky-backlink:<url>` marker.
- ADR 0004 (`updated` field means last sync time) and ADR 0005 (wiki is
  source of truth, reconciliation makes it true).
- Design walk-through promoted from drafts to `docs/workflows.html`.

### Changed

- `/reconcile` skill rewritten end-to-end against the new `pull` verb:
  three parallel `pull --active --dry-run --json` fan-outs, 3-way merge
  in the skill, four resolution moves (accept asana / accept jira /
  accept wiki / skip). Risk class bumped soft → hard.
- `/good-morning` adds Step 1b and `/wrap-up` adds Step 3a — both now
  fire `/reconcile`, operationalizing the twice-daily reconciliation
  ritual from ADR 0005.
- Jira ingest stamps `updated: now` per ADR 0004 (was backend mtime).
- `/start` and `/close` skills swept of aspirational "use the backend's
  X capability" framing in favour of real `/transition` and `/comment`
  invocations through the confirm-token gate.
- `/help` surfaces the reconciliation ritual and links to the workflow
  doc.

### Removed

- `/pull-active` skill retired in favour of `/reconcile` (strict
  superset). Existing user vaults clean up automatically on next
  `rubber-ducky update` via a `workspace-sync` deprecation entry.
- Dead `gh_comment_count` frontmatter field removed.

## [2.2.0] — 2026-05-18

Small fix-up release focused on the Asana / Jira push path.

- Route Asana pushes through project + section + assignee resolution
  instead of relying on a single workspace default.
- Make Jira issue type explicit per-push rather than inferred.

[Unreleased]: https://github.com/brandtam/rubber-ducky/compare/v2.3.0...HEAD
[2.3.0]: https://github.com/brandtam/rubber-ducky/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/brandtam/rubber-ducky/compare/v2.0.0...v2.2.0
