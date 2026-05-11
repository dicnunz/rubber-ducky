# Spec — Printing Press integration

> Proposal for how `rubber-ducky` should integrate with `mvanhorn/cli-printing-press`. Four tiers, two of which are cheap and worth shipping soon; two of which are more involved and should wait until the cheap tiers stabilize.
>
> **Status:** draft. No code written yet. Goal of this doc is to settle the *shape* of the integration before we touch user-facing walkthroughs (`personal-finances-walkthrough.md`, etc.) that depend on it.

---

## Motivation

PP and rubber-ducky have unusually aligned design values:

| | rubber-ducky | PP-printed CLIs |
|---|---|---|
| Default JSON when piped | ✓ | ✓ |
| Typed exit codes | ✓ (`ExitCode.*`) | ✓ (`0/2/3/4/5/7`) |
| Agent-native flags | ✓ (`--json`, `--verbose`) | ✓ (`--json`, `--compact`, `--dry-run`) |
| Local-first | ✓ (vault on disk) | ✓ (SQLite store) |
| Designed to be called thousands of times by an agent | ✓ | ✓ |
| Frontmatter / metadata over implicit conventions | ✓ | ✓ |

They're the same school of CLI design. A user who's bought into rubber-ducky's conventions will find a PP-printed CLI immediately familiar.

The friction is purely organizational:

- **Two CLIs to remember.** *"Which one tracks Plaid? Which one knows about my project pages?"*
- **No cross-awareness.** Rubber-ducky has no way to know which PP CLIs you've actually printed. PP has no way to know which projects depend on which printed CLI.
- **No single "refresh everything" entry point.** You either run `rubber-ducky update` (vault + catalog) or `<api>-pp-cli sync` (per-printed-CLI). Each project depends on multiple data sources; running them by hand is the friction.

The fix is **a thin coordination layer in rubber-ducky** that knows about PP without owning PP. PP stays the source of truth for catalog entries, printed CLIs, MCP servers, and auth. Rubber-ducky just exposes them through a familiar surface and ties them to project pages.

## Anti-goals (the principal failure modes to avoid)

We will **not**:

- **Auto-install or auto-update PP from rubber-ducky.** Owning the Go toolchain, `$GOPATH`, and PP's release cadence is a support burden we don't need. `rubber-ducky pp status` reports state; the user installs PP via PP's own docs.
- **Mirror PP's catalog inside rubber-ducky.** PP's catalog is canonical. We cache it locally (already do, in `<vault>/.rubber-ducky/pp-catalog/`) — we don't redefine it.
- **Bundle PP's Claude Code skills into rubber-ducky's `update` flow.** PP ships its own skill update path (`gh skill update` or `git pull` on a clone). Mixing the two confuses both.
- **Wrap every PP command.** `rubber-ducky pp run <api> sync` is tempting and wrong — every wrapper hides flags, mistranslates exit codes, and lags behind upstream. The user runs `<api>-pp-cli sync` directly when they want one CLI. Rubber-ducky only orchestrates when the value-add is real (running *several* CLIs for one project).
- **Take over auth flows.** Per-CLI auth lives in PP's conventions (env vars, `~/.config/<api>-pp/`, whatever each printed CLI chose). Rubber-ducky just points to them.

## The four tiers

Tiers 1 and 2 are cheap and worth shipping together. Tier 3 is moderate and should follow once T1+T2 are real and people are using them. Tier 4 is deferred.

---

### Tier 1 — Discovery (read-only, no PP mutations)

New subcommand group: `rubber-ducky pp …`. Every command is read-only with respect to PP and the workspace.

#### `rubber-ducky pp status`

```
$ rubber-ducky pp status
binary:   printing-press 4.12.0 (~/go/bin/printing-press)
skills:   installed via clone (~/code/cli-printing-press, last pulled 2026-05-08)
library:  ~/printing-press/library/ — 4 CLIs printed
catalog:  cached (24 entries, fetched 2026-05-10T18:32Z, commit abc123)
```

Behavior:

- Check `printing-press --version` (via Bash). If missing, print *"printing-press not installed. Install with `go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest`"* and exit non-zero.
- Check `~/printing-press/library/` exists; count entries.
- Read `<vault>/.rubber-ducky/pp-catalog/_manifest.json` for catalog freshness.
- Skills detection is best-effort and informational (look for the cloned repo or the `gh skill list` output if `gh` is available).

JSON output mirrors the structure: `{ success, binary: {installed, version, path}, library: {path, count}, catalog: {entries, fetchedAt, commitSha} }`.

#### `rubber-ducky pp list`

```
$ rubber-ducky pp list
NAME              CATEGORY              TIER       VERIFIED
asana             project-management    community  2026-04-18
discord           social-and-messaging  community  2026-03-21
github            developer-tools       community  2026-04-02
mercury           payments              official   2026-05-06
plaid             payments              community  2026-03-25
stripe            payments              community  2026-04-11
telegram          social-and-messaging  community  2026-03-24
twilio            social-and-messaging  community  2026-04-08
...
```

Reads from the local catalog cache, never the network. Use `rubber-ducky update` if it's stale.

Options:
- `--category <name>` — filter (e.g., `--category payments`).
- `--installed` — only show entries that have been printed locally.
- `--missing` — only show entries referenced by some project's `data_sources` but not installed.

JSON shape: `{ success, entries: [{name, displayName, category, tier, verifiedDate, installed: bool}] }`.

#### `rubber-ducky pp installed`

```
$ rubber-ducky pp installed
NAME       PATH                                   CLI                 MCP
mercury    ~/printing-press/library/mercury       mercury-pp-cli      mercury-pp-mcp
stripe     ~/printing-press/library/stripe        stripe-pp-cli       stripe-pp-mcp
twilio     ~/printing-press/library/twilio        twilio-pp-cli       twilio-pp-mcp
```

Walks `~/printing-press/library/` and reports what's there. Honest about whether the binaries are actually on `$PATH` (separate column or warning if not).

#### `rubber-ducky pp gap [<project-slug>]`

```
$ rubber-ducky pp gap personal-finances
project: personal-finances
data_sources:
  pp:plaid           NOT INSTALLED  → run /printing-press plaid
  pp:telegram        NOT INSTALLED  → run /printing-press telegram
  external:monarch   (off-platform — no PP action)
  wishlist:401k-api  (no path yet — no PP action)
```

Cross-references a project's `data_sources` frontmatter against `~/printing-press/library/`. Anything prefixed `pp:` that isn't installed gets a *"run `/printing-press <name>`"* line. Other prefixes (`external:`, `wishlist:`, `sniff:`) are reported but not actioned.

With no `<project-slug>` argument, runs across every project page and aggregates. Useful for *"what's the total install backlog across my workspace?"*.

JSON shape: `{ success, gaps: [{project, pp_name, action}], ignored: [{project, source, reason}] }`.

#### `rubber-ducky pp where <name>`

```
$ rubber-ducky pp where mercury
~/printing-press/library/mercury
```

One-liner that prints the install path for a printed CLI. Used by `/add-data-source` and by Claude when it wants to read a printed CLI's README or inspect its SQLite store.

### Tier 1 implementation shape

One new file `src/lib/pp.ts`:

```ts
export interface PpStatus {
  binary: { installed: boolean; version?: string; path?: string };
  library: { path: string; count: number };
  catalog: { entries: number; fetchedAt?: string; commitSha?: string | null };
}

export function getPpStatus(): PpStatus;
export function listLibrary(): InstalledCli[];                 // reads ~/printing-press/library/
export function whereIs(name: string): string | null;          // resolves to a path
export function findGaps(vaultRoot: string, projectSlug?: string): Gap[];
```

One new command file `src/commands/pp.ts` that registers the subcommands, all using the existing `formatOutput` / `exitWithError` machinery.

No new dependencies. Everything is `fs`, `path`, `child_process.execFileSync` for `printing-press --version`. ~200–300 lines total + tests.

---

### Tier 2 — Convention upgrade (`pp:*` prefix)

Adopt a `pp:<name>` prefix in project frontmatter `data_sources` lists. Parallels the existing `sniff:`, `external:`, `wishlist:` conventions.

#### Why a prefix at all

Right now `data_sources: [mercury, plaid]` is ambiguous about whether:
- These are PP-printed CLIs.
- These are hand-written CLIs that happen to share the name.
- These are just labels with no associated tooling.

The prefix makes the intent explicit and future-proof:

```yaml
data_sources:
  - pp:plaid              # PP-printed CLI, available via plaid-pp-cli
  - pp:telegram           # PP-printed CLI, available via telegram-pp-cli
  - sniff:https://www.redfin.com   # Existing convention — PP sniff target (not yet printed)
  - external:monarch      # Off-platform; just a marker
  - wishlist:401k-api     # Known gap
  - cli:gh                # (future) Hand-written / official CLI like `gh`
  - mcp:notion            # (future) MCP server, no CLI
```

Skills (`/add-data-source`) write the right prefix automatically based on what the user picked.

#### Backwards compatibility

Existing entries without prefixes (`mercury`, `plaid`) should keep working — interpret as `pp:<name>` by default, since that was the implicit assumption. A migration command (`rubber-ducky frontmatter array normalize <file> data_sources`) can rewrite to explicit prefixes; not urgent.

#### Doctor changes

The existing `checkWishlist` already scans for `wishlist:`-prefixed entries. Extend it with a sibling check `checkInstallGaps` that scans for `pp:*` entries and reports any that aren't in `~/printing-press/library/`:

```
install-gaps: 2 named PP integrations not yet printed
  personal-finances → pp:plaid
  personal-finances → pp:telegram
```

`pass: true` still — these are reminders, not health failures. Same shape as `checkWishlist`.

#### `/add-data-source` skill changes

The skill content already exists in `src/lib/update.ts`. Three concrete edits:

1. **Step 4** — already does `printing-press --version`. Add: also do `rubber-ducky pp status --json` to learn what's already installed, so the skill can phrase suggestions correctly (*"You already have `pp:mercury` installed — using it"* vs *"Recommend `pp:mercury` — needs `/printing-press mercury` first"*).

2. **Step 6** — the catalog-match entry convention becomes `pp:<name>`, not `<name>`.

3. **Step 8** — the install hand-off line becomes *"Run `/printing-press <name>` to print, then add to project: `rubber-ducky frontmatter array add wiki/projects/<slug>.md data_sources pp:<name>`"*.

### Tier 2 implementation shape

- ~30 lines in `src/lib/doctor.ts` (`checkInstallGaps`, mirrors `checkWishlist`).
- Skill content edits in `src/lib/update.ts` for `/add-data-source`.
- Schema in `src/lib/frontmatter.ts` already accepts any string array, so no validator change needed.

---

### Tier 3 — Orchestration (`pp sync`)

Once Tier 1 + 2 ship and the `pp:*` convention is established, the "one-button refresh for a project" command becomes obvious.

#### `rubber-ducky pp sync <project-slug>`

```
$ rubber-ducky pp sync personal-finances
[1/2] plaid-pp-cli sync ... OK (212 transactions in 3.1s)
[2/2] telegram-pp-cli sync ... OK (4 new messages in 0.8s)

2/2 synced, 0 failed, 4.0s total
```

Behavior:

1. Load project page, parse `data_sources` frontmatter.
2. For every `pp:<name>` entry:
   - Resolve to `<name>-pp-cli` on `$PATH` (warn and skip if missing — emit a *"run `/printing-press <name>`"* line).
   - Shell out: `<name>-pp-cli sync --json`.
   - Parse the JSON result, surface a one-line summary.
3. Aggregate: how many synced, how many failed, total elapsed.

Each printed CLI is its own transaction. No cross-CLI atomicity; a Plaid failure doesn't prevent the Telegram sync. Errors are per-CLI, surfaced inline, summarized at the end.

Options:
- `--dry-run` — print what would be synced; don't shell out.
- `--only <name>` — sync just one entry (handy for debugging).
- `--continue-on-error` — default. `--fail-fast` flips it.

JSON shape: `{ success, project, results: [{name, status: "ok"|"failed"|"missing", summary, durationMs, error?}], totalMs }`.

#### `rubber-ducky pp sync --all`

Runs the same loop across every project page in the workspace. Useful for a daily/weekly cron. Order doesn't matter (each entry is independent), so we can run them with bounded parallelism (5 concurrent like the catalog refresh) instead of serial.

#### Auth and rate limits

PP-printed CLIs handle their own auth. Rubber-ducky doesn't see credentials. But if `<name>-pp-cli sync` fails with a typed exit code indicating auth failure (PP uses `3` for "auth required"), surface that with a helpful nudge: *"plaid-pp-cli reports auth failure. Re-link Plaid via the printed CLI's auth command (see `plaid-pp-cli --help`)."*

Rate limits: same story. Each printed CLI manages its own rate limit; rubber-ducky's role is just to surface the failure clearly.

### Tier 3 implementation shape

One file `src/commands/pp-sync.ts`, ~150 lines including the JSON parse + error classification. Reuses the existing concurrency pattern from `catalog.ts`'s worker pool. No new dependencies.

---

### Tier 4 — MCP wiring (deferred)

Every PP print produces `<name>-pp-mcp`. Claude Code can use MCP servers directly via its `mcpServers` config. Tier 4 would automate that registration.

#### `rubber-ducky pp mcp register [<project-slug>]`

Reads project `data_sources`, looks up `pp:*` entries, and writes (or updates) `.claude/settings.json` to register each `<name>-pp-mcp` server. Result: opening Claude Code in this workspace gives Claude direct query access to every relevant SQLite store via MCP — no shell-out through CLIs needed.

#### Why this is deferred

- Claude Code's MCP config surface is evolving. The shape of `mcpServers` entries has changed in recent versions; building automation against it now means rewriting it soon.
- The MCP servers themselves need their own configuration story (auth, working directory, allowed tools). PP's MCP outputs may have prescribed answers; may not.
- Tier 3 (`pp sync`) is the more immediate value-add. Tier 4 is icing.

Revisit Tier 4 after Tier 1–3 are real and Claude Code's MCP UX is more settled.

---

## Decisions so far

- **`pp:<name>` prefix confirmed.** Mirrors PP's own conventions; explicit beats implicit. Skills and walkthroughs write `pp:mercury`, never bare `mercury`.
- **Tier 1 + Tier 2 ship bundled.** Single PR carries both the new `pp` commands and the prefix convention.
- **You'll be the first `/printing-press telegram` publisher.** The telegram walkthrough stays in-scope; it just becomes "run the print, then wire it up" rather than "build the polling loop yourself."
- **Dedicated `rubber-ducky pp` subcommand group.** Agent discoverability beats command-count thrift — Claude is the primary consumer and benefits from a single namespace it can `--help` through.
- **Keep the file-based catalog mirror.** Browsing the catalog should work before PP is installed, since that's how Claude (or a user) decides whether to install PP in the first place. The current `refreshCatalog` implementation stays.
- **No worktree/scope cross-awareness.** `.sandcastle/` is contributor tooling; PP runs in end-user vaults. They never share a user or runtime, so no integration is needed. `rubber-ducky pp installed` reports what's on disk and doesn't care about scopes.
- **No time estimates in any walkthrough or doc.** Personal-finances and other walkthroughs describe steps and complexity (auth-heavy, multi-step, depends on bank-side approval) without quantifying duration. No phasing-by-time-tranches.

## Still to decide

All decisions are resolved. Ready to ship Tier 1 + Tier 2 bundled as a single PR per the landing plan below.

---

## What lands first (if we agree on the tiers)

If you sign off on Tier 1 + Tier 2 as the v1 scope:

1. **PR 1: Tier 1 commands.** New `src/lib/pp.ts`, new `src/commands/pp.ts`, registration in `src/cli.ts`, tests in `src/__tests__/pp.test.ts` and `pp-cli.test.ts`. ~400 lines including tests.

2. **PR 2: Tier 2 conventions.** Update `/add-data-source` skill content in `src/lib/update.ts` (now writes `pp:` prefix). Add `checkInstallGaps` to `src/lib/doctor.ts`. Update tests in `src/__tests__/doctor.test.ts`. ~150 lines.

3. **PR 3 (optional): walkthrough updates.** Once Tier 1 + 2 land, rewrite `docs/drafts/personal-finances-walkthrough.md` to use the `pp:` convention and the new `pp` commands. Decide whether `telegram-ingest.md` survives in any form or gets deleted in favor of *"run `/printing-press telegram`, then `rubber-ducky pp …`"*.

Tier 3 (`pp sync`) becomes PR 4 once people are actually using Tier 1+2 and we know the failure modes.

Tier 4 stays parked.
