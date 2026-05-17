# Rubber-Ducky Obsidian plugin — design

## Context

The project's stated goal is to lower the barrier of entry for non-engineers who want the wiki-LLM workflow. Today's install path (`git clone && npm install && npm run build && npm link`) is engineer-only. An Obsidian plugin is the planned v2 lower-barrier path: install Obsidian, install the rubber-ducky plugin from Obsidian's community plugin browser, and the workspace scaffolds itself — no terminal step required from the user.

This plan lays out the design across three deliverables: a CLI extension (`rubber-ducky init` learns to handle non-empty vault directories), an npm publish of the CLI as a transport mechanism for the plugin, and the Obsidian plugin itself in a new repository.

## Scope (decided during design conversation)

- **Plugin is *just an installer*** — no parallel UX layer, no command-palette entries duplicating skills, no status panes. Once installed, the user interacts with the Agent through Claude exactly as today.
- **Installer is symmetric**: scaffolds on first run *and* syncs on plugin version bump. "Install" includes "keep installed."
- **CLI is the single source of truth for scaffolding.** The plugin shells out to `rubber-ducky init <vault-path>` rather than carrying its own scaffolding logic.
- **npm is the transport.** The CLI gets published to npm; the plugin invokes `npm install -g rubber-ducky` under the hood. Users never type npm; the plugin's button does it.
- **Plugin pins the CLI version.** The plugin's `manifest.json` declares a `cliVersion` it ships against; releases bump both in lockstep. Prevents silent breakage when a new CLI release lands.

---

## Deliverable 1 — CLI extension: `init` into a non-empty vault

### New contract

`rubber-ducky init <dir>` behavior changes:

| State of `<dir>` | Behavior today | Behavior after |
| :--- | :--- | :--- |
| Doesn't exist | Create + scaffold | Unchanged |
| Exists, empty | Scaffold | Unchanged |
| Exists, non-empty, no `workspace.md` | **Refuse** (StateConflict) | **Scaffold into existing** (smart-merge) |
| Exists, has `workspace.md` | Refuse (already non-empty) | Refuse with new message: *"already a workspace; run `rubber-ducky update`"* |

### Per-file merge strategy (smart-merge mode)

The default rule is **write-if-missing, preserve-if-exists**. Two named exceptions:

- **`.obsidian/community-plugins.json`** — JSON array merge. Read existing array, union with bundled (`["dataview"]`), dedupe, write back. Never wipe entries the user already has.
- **`.gitignore`** — line-merge. Append unique lines from `generateGitignore()` that aren't already present in the user's file.

One special-case warning:

- **`CLAUDE.md`** — if the file exists with non-rubber-ducky content (e.g. the user has another agent), write rubber-ducky's content to `CLAUDE.rubber-ducky.md` instead and emit a warning telling the user to merge manually. Detection: check whether the existing file contains the marker phrase `"This is a Rubber-Ducky workspace"`. If yes, it's ours from a prior install — leave it (it's preserve-if-exists). If no, sidecar-write + warn.

### Files to modify

**`src/commands/init.ts`**
- Remove lines 35–44 (the empty-directory rejection).
- Add a new guard before calling `createWorkspace`: check whether `workspace.md` exists in the target; if yes, exit with a `StateConflict` message recommending `update`.
- Pass a new `mergeStrategy: "smart"` option through to `createWorkspace` when the target dir exists and is non-empty; pass `"overwrite"` (today's behavior) when the dir was just created.

**`src/lib/workspace.ts`**
- Add `mergeStrategy: "overwrite" | "smart"` to `WorkspaceOptions`.
- Refactor `createWorkspace` to remove its own empty-directory check (now handled in `init.ts`).
- Refactor `installWorkspaceFiles` and the in-line core/context-page loops to honor the merge strategy. The cleanest factoring is one helper:

  ```ts
  function writeBundled(
    targetDir: string,
    relativePath: string,
    content: string,
    strategy: "overwrite" | "smart"
  ): "written" | "preserved" | "merged"
  ```

  - `"overwrite"` → write unconditionally (today's behavior).
  - `"smart"` → if file doesn't exist, write; else, preserve. The two named exceptions and the `CLAUDE.md` special case dispatch to dedicated mergers (see new module below) before falling through to preserve.

- The return value (`WorkspaceResult.filesCreated`) should distinguish written-vs-preserved-vs-merged so the CLI can report accurately on smart-merge runs ("Created 47 files, preserved 3, merged 1"). Add `filesPreserved: string[]` and `filesMerged: string[]` to `WorkspaceResult`. Update the JSON shape and `workspaceResultToJson` accordingly.

**New: `src/lib/scaffold-merge.ts`**
- Export two pure helpers:
  - `mergeCommunityPluginsJson(existingContent: string, bundledContent: string): string` — parses both as JSON arrays, unions, sorts, re-emits with the same indentation as the bundled.
  - `mergeGitignoreLines(existingContent: string, bundledContent: string): string` — line-merge, preserves order of existing lines, appends new lines from bundled with a separator comment (`# Added by rubber-ducky init`).
- Pure functions for testability. The file-system caller (in `workspace.ts`) reads the existing file, calls the helper, writes the result.

**`src/__tests__/init.test.ts`** (or wherever the init tests live) — add cases for:
- Init into an empty directory (today's path, regression).
- Init into a directory containing only `.obsidian/`.
- Init into a vault with a user-owned `community-plugins.json` containing other plugins → merged correctly, "dataview" added without dropping anything.
- Init into a vault with a user-owned `.gitignore` → lines appended uniquely.
- Init into a vault with a non-rubber-ducky `CLAUDE.md` → sidecar file written.
- Init into a vault with `workspace.md` already present → refused with recommend-update message.

### `update` needs a non-interactive flag (small adjacent change)

`rubber-ducky update` is interactive today (clack prompts per file). The plugin needs to invoke it non-interactively. Add `--apply-all` (or `--yes`) that auto-accepts every install/overwrite/delete prompt. JSON output mode (already exists) reports counts; the new flag affects only the interactive path.

**File:** `src/commands/update.ts` — add the flag, branch the interactive loop so the prompt is skipped and the action defaults to `overwrite` for modified/new and `delete` for deprecated when the flag is set.

---

## Deliverable 2 — npm publish

This is the transport for the plugin and a quality-of-life win for engineer-installers.

**`package.json` additions:**
- `"files": ["dist", "README.md", "LICENSE"]` — explicit allowlist; don't ship `src/`, tests, configs.
- `"prepublishOnly": "npm run build && npm run test"` — guardrail.

**One-time publish:**
- Confirm `npm view rubber-ducky` still returns 404 (verified during finding #5 conversation — yes, available).
- Bump version: current is `2.1.0`; bump to `3.0.0` to mark the new install-path narrative (smart-merge init, plugin support).
- `npm publish --access public` from a clean working tree.

**Optional follow-up (not blocking the plugin):**
- `.github/workflows/release.yml` — tag-driven publish so version bumps are atomic from a Git tag.

After publish, update the README Install section: replace the `git clone && npm install && npm run build && npm link` block with `npm install -g rubber-ducky` (engineer-installable becomes a one-liner). Keep the "v1 is engineer-installable" framing — it's still a terminal step, just a smaller one — until the plugin ships and the README can point at it as the primary path.

---

## Deliverable 3 — Obsidian plugin (new repo)

### Repo

**Name:** `obsidian-rubber-ducky` (new GitHub repo under `brandtam/`).

Obsidian's community plugin submission expects a standalone repo. Submitting to the community plugin browser is a one-time PR to `obsidianmd/obsidian-releases` adding an entry that points at this repo.

### Plugin file layout

Standard Obsidian plugin skeleton (matches the template Obsidian publishes):

```
obsidian-rubber-ducky/
├── manifest.json          # plugin metadata (id, name, version, minAppVersion, cliVersion)
├── package.json           # build deps (obsidian, typescript, esbuild)
├── tsconfig.json
├── esbuild.config.mjs
├── versions.json          # Obsidian version compatibility map
├── main.ts                # plugin entry — onload, onunload, commands
├── src/
│   ├── setup-flow.ts      # the "set up this vault" flow
│   ├── sync-flow.ts       # the "sync this vault" flow
│   ├── cli.ts             # child_process wrappers for node/npm/rubber-ducky checks
│   ├── settings.ts        # plugin settings (lastSyncedCliVersion)
│   └── ui.ts              # Notice helpers, modal helpers
├── styles.css             # minimal
└── README.md
```

### `manifest.json` shape

```json
{
  "id": "rubber-ducky",
  "name": "Rubber-Ducky",
  "version": "1.0.0",
  "minAppVersion": "1.4.0",
  "description": "Scaffolds a Rubber-Ducky workspace into this vault so Claude Code can use it as a memory layer.",
  "author": "Brandt Milczewski",
  "authorUrl": "https://github.com/brandtam",
  "isDesktopOnly": true,
  "cliVersion": "3.0.0"
}
```

`cliVersion` is a custom field Obsidian ignores; the plugin reads it to pin the CLI install (`npm install -g rubber-ducky@<cliVersion>`).

### Plugin behavior — state machine

On `onload`:

1. Read plugin settings (`lastSyncedCliVersion: string | null`).
2. Inspect vault state:
   - `vault.adapter.exists("workspace.md")` → tells us "already a workspace" vs "fresh vault."
3. Branch:

| Vault state | `lastSyncedCliVersion` | Action |
| :--- | :--- | :--- |
| no `workspace.md` | (n/a) | Show Notice with "Set up workspace" button → run setup flow |
| `workspace.md` exists | `null` | Strange state (workspace exists but plugin has no record). Show Notice with "Sync workspace" button → run sync flow |
| `workspace.md` exists | equals `manifest.cliVersion` | Do nothing (steady state) |
| `workspace.md` exists | differs from `manifest.cliVersion` | Show Notice with "Sync workspace" button (plugin updated since last sync) → run sync flow |

Always register two commands in Obsidian's command palette:
- `Rubber-Ducky: Set up this vault` — manual trigger of the setup flow (idempotent).
- `Rubber-Ducky: Sync workspace` — manual trigger of the sync flow.

### Setup flow (`src/setup-flow.ts`)

1. **Check Node.** `child_process.exec("node --version")`. On failure → modal: *"Rubber-Ducky needs Node.js. Install it from [nodejs.org](https://nodejs.org), then click Set up workspace again."* Halt.
2. **Check the CLI.** `child_process.exec("rubber-ducky --version")`. If exit zero AND version matches `manifest.cliVersion` → skip install. Otherwise → install (next step).
3. **Install the CLI.** `child_process.exec("npm install -g rubber-ducky@" + manifest.cliVersion)`. Stream stdout/stderr into a progress Notice. On failure → modal with the error and a "Copy command to clipboard" button so the user can try it themselves.
4. **Run init.** `child_process.exec("rubber-ducky init <vaultPath>")`. The CLI does the smart-merge scaffolding from Deliverable 1.
5. **Record success.** Save `lastSyncedCliVersion = manifest.cliVersion` to plugin settings.
6. **Hand off.** Notice: *"Workspace ready. Open a terminal in this vault and say `hi` to Claude."* Include a link/hint to install the Terminal plugin if it's not enabled (detect via `this.app.plugins.enabledPlugins.has("terminal")` or similar).

### Sync flow (`src/sync-flow.ts`)

1. **Check the CLI.** Same as setup step 2. If version mismatch (plugin pinned to newer CLI than what's installed) → run install.
2. **Run update.** `child_process.exec("rubber-ducky update --apply-all")`. The CLI's non-interactive flag (from Deliverable 1) takes effect.
3. **Record success.** Update `lastSyncedCliVersion`.
4. **Notice.** *"Workspace synced to rubber-ducky v\<cliVersion\>."*

### Cross-platform notes

- **macOS:** `npm install -g` writes to `/usr/local/lib/node_modules` (system Node) or `$NVM_DIR/...` (nvm). Both put the binary on PATH for shells; both also work from `child_process` because Obsidian's Electron inherits the user's environment. Tested pattern.
- **Linux:** Same as macOS.
- **Windows:** `npm install -g` writes to `%APPDATA%\npm`, on user PATH by default. `child_process` works. Need to test on a fresh Windows install before community submission.
- **Mobile:** `manifest.isDesktopOnly: true` declared in advance. Obsidian Mobile won't load the plugin. Aligned with Claude Code being desktop-only.

---

## Verification

### CLI extension (Deliverable 1)
- Unit tests in `src/__tests__/init.test.ts` cover the six cases enumerated above.
- Unit tests for `scaffold-merge.ts` (pure functions) cover JSON array merge, `.gitignore` line merge, edge cases (empty existing file, malformed JSON existing file).
- Manual end-to-end: `rubber-ducky init ~/Documents/MyTestVault` against a directory containing only `.obsidian/`. Verify:
  - Scaffold files appear.
  - `.obsidian/community-plugins.json` retains pre-existing entries plus "dataview".
  - `.gitignore` (if pre-existing) has user lines + appended rubber-ducky lines.
  - Re-running init in the same directory now fails with "already a workspace, run update."

### npm publish (Deliverable 2)
- `npm pack` dry-run to verify the tarball contents match the `files` allowlist (no `src/`, no tests, no configs).
- After publish: `npm install -g rubber-ducky` on a clean machine, verify the CLI runs.

### Plugin (Deliverable 3)
- Local plugin install (symlink `obsidian-rubber-ducky/` into a test vault's `.obsidian/plugins/rubber-ducky/`).
- End-to-end test: fresh Obsidian vault → enable plugin → Notice appears → click Set up → verify CLI gets installed, workspace gets scaffolded, settings get recorded.
- End-to-end test: bump plugin's `cliVersion`, reload Obsidian → Notice appears for sync → click Sync → verify CLI gets updated, workspace gets re-synced via `update --apply-all`.
- Submit a PR to `obsidianmd/obsidian-releases` adding the plugin entry, only after the above passes on macOS, Linux, and Windows.

---

## Critical files (existing — to be modified)

- `src/commands/init.ts` — remove empty-dir check; add workspace.md presence check.
- `src/lib/workspace.ts` — add `mergeStrategy` option; refactor write helpers; extend `WorkspaceResult`.
- `src/commands/update.ts` — add `--apply-all` flag.
- `package.json` — add `files`, `prepublishOnly`; bump version to 3.0.0.
- `README.md` — Install section update to `npm install -g rubber-ducky` once published.

## Critical functions to reuse

- `scanWorkspace` (`src/lib/workspace-sync.ts`) — already powers `update`, can inform the smart-merge logic if we want richer diagnostics on init runs. Not strictly needed for the basic "write-if-missing" path, but a natural extension.
- `applyFileUpdate` (`src/lib/workspace-sync.ts`) — already implements "overwrite | skip | delete" actions. Could be reused for the smart-merge path's overwrite-on-new-file case.
- `getBundledTemplates`, `getBundledObsidianConfig`, `getBundledExamples`, `getBundledReferenceFiles` (`src/lib/bundled-assets.ts`) — already the source of truth for what ships.
- `generateGitignore`, `generateWorkspaceMd`, `generateClaudeMd` (`src/lib/templates.ts`) — already produce the scaffold content.
