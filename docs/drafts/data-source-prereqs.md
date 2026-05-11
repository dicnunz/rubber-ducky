# Implementation prerequisites — data-source skills

> Three changes that need to land before `/start-project` and `/add-data-source` (see `start-project-skill.md`) can ship. Each is independently shippable in its own PR — they don't have to land together.

---

## 1. Catalog refresh in `rubber-ducky update`

### What it does

After the existing template-diff phase of `update` runs, fetch the latest Printing Press catalog from GitHub and write it to the vault's local cache.

### CLI surface

- `rubber-ducky update` — runs template diff *and* catalog refresh (new default).
- `rubber-ducky update --no-catalog` — skip the catalog step (offline use, sandbox CI, etc.).

No new top-level subcommand. A dedicated `rubber-ducky catalog refresh / list` surface is appealing but unnecessary for v1; defer.

### Cache layout

```
<vault>/.rubber-ducky/pp-catalog/
├── _manifest.json          # { fetchedAt, commitSha, entries: [...] }
├── asana.yaml
├── digitalocean.yaml
├── ... (one per catalog entry)
```

The manifest records `fetchedAt` (ISO timestamp), `commitSha` (the main HEAD sha at fetch time), and the list of entries. Lets the skill display cache age and detect drift across runs.

### Implementation shape

New file `src/lib/catalog.ts`:

```ts
export interface CatalogEntry {
  name: string;
  displayName: string;
  description: string;
  category: string;
  tier: "official" | "community";
  homepage: string;
  specUrl?: string;
  notes?: string;
  mcp?: { transport: string[]; orchestration: string; endpointTools: string };
  knownAlternatives?: { name: string; url?: string; language?: string }[];
  // ...everything from the PP YAML schema
}

export interface CatalogManifest {
  fetchedAt: string;
  commitSha: string;
  entries: { name: string; sha: string }[];
}

export async function refreshCatalog(
  vaultRoot: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<RefreshResult>;

export function loadCachedCatalog(vaultRoot: string): CatalogEntry[];

export function getCatalogManifest(vaultRoot: string): CatalogManifest | null;
```

Wire into `src/commands/update.ts`: after `runInteractive` / `runNonInteractive` complete, call `refreshCatalog(workspaceRoot)` unless `--no-catalog`.

### Fetch strategy

1. `GET https://api.github.com/repos/mvanhorn/cli-printing-press/contents/catalog` — directory listing. Filter to `*.yaml`, skip `catalog.go` and `specs/`.
2. Fetch up to 5 files in parallel via `download_url`.
3. Write atomically: each file goes to `<name>.yaml.tmp`, then `fs.renameSync` once all writes succeed. Manifest written last (after all individual files land).
4. If the directory listing call fails: surface a warning, leave existing cache untouched, exit 0.
5. If individual file fetches fail: commit what succeeded, warn about partial state in the manifest.

### Edge cases

- **No network.** Warning, no error. Existing cache (if any) remains usable.
- **GitHub rate limit (60/hr unauthenticated).** Warning; suggest waiting or adding a token via env var (`GITHUB_TOKEN` honored if present, future enhancement).
- **YAML parse failure on an entry.** Skip the file with a warning naming the entry; don't fail the whole refresh.
- **Catalog entries deleted upstream.** Manifest is authoritative — files not in the new manifest get removed from the local cache to prevent staleness.
- **Concurrent invocation.** Two `update` calls racing on the same vault: the atomic rename means the cache is always self-consistent, but the manifest may flip back and forth. Acceptable.

### Tests

- Mocked `fetch` returning a small synthetic catalog → cache written correctly, manifest accurate.
- `fetch` throwing on directory listing → no cache changes, warning surfaced.
- `fetch` throwing on one of several file downloads → partial cache, manifest reflects which entries succeeded.
- Stale entries removed when no longer in upstream catalog.
- `--no-catalog` flag → no network calls made.

---

## 2. `frontmatter array` subcommand

### What it does

Append, remove, or replace entries in a frontmatter field whose value is a YAML list. Today's `frontmatter set` is scalar-only; shell-quoting a JSON array is awkward and lossy.

### CLI surface

```
rubber-ducky frontmatter array add    <file> <field> <value> [--allow-duplicates]
rubber-ducky frontmatter array remove <file> <field> <value>
rubber-ducky frontmatter array set    <file> <field> <values...>
```

- **`add`** — append `value` to the array. If `field` doesn't exist, create it as `[value]`. Default is unique-append (skip if value already present); `--allow-duplicates` to override.
- **`remove`** — remove `value` from the array. No-op success if value isn't present. If `field` becomes empty, keep it as `[]` (don't delete the field — consumers may rely on its presence).
- **`set`** — variadic replacement of the entire array. For the rare case where overwrite is genuinely wanted.

Values are treated as opaque strings. Typed values (numbers, bools) deferred until needed.

### Implementation shape

In `src/lib/frontmatter.ts`:

```ts
export function addToFrontmatterArray(
  content: string,
  field: string,
  value: string,
  options?: { allowDuplicates?: boolean }
): string;

export function removeFromFrontmatterArray(
  content: string,
  field: string,
  value: string
): string;

export function setFrontmatterArray(
  content: string,
  field: string,
  values: string[]
): string;
```

Each follows the same shape as the existing `setFrontmatterField`: parse → mutate `parsed.data[field]` → re-stringify. Throws `InvalidInput` if `field` exists but is a scalar, not an array.

In `src/commands/frontmatter.ts`: add an `array` subgroup with `add` / `remove` / `set` subcommands. Same JSON-vs-human output handling as the existing scalar commands. Typed exit codes: `2` for "field is a scalar, not an array," `3` for file-not-found, `0` for success (including idempotent no-ops).

### Edge cases

- **Field is a scalar.** Fail with `ExitCode.InvalidInput` and a message naming the field and its current type.
- **Field is null.** Treat as "doesn't exist" — create as `[value]` on add.
- **Value contains special YAML characters.** YAML library handles quoting. Round-trip test required.
- **File has no frontmatter at all.** Existing behavior: error out. Same here.
- **Empty `set` (no values passed).** Set the field to `[]`. Explicit empty is a valid state.

### Tests

- Add to non-existent field → field created as single-element array.
- Add to existing array → appended.
- Add duplicate (default) → array unchanged, exit 0.
- Add duplicate (`--allow-duplicates`) → duplicated entry, exit 0.
- Remove from array → removed; remaining order preserved.
- Remove value not present → no-op, exit 0.
- Remove last element → field becomes `[]`, not removed.
- Set with values → array replaced.
- Set with zero values → field becomes `[]`.
- Field is a scalar → InvalidInput.
- Round-trip with values containing colons, quotes, square brackets.

---

## 3. `doctor` wishlist surfacing

### What it does

Add a new `DoctorCheck` named `wishlist` that scans all project pages for `data_sources` entries starting with `wishlist:` and lists them in the doctor output. Lets long-lived gaps surface naturally without a dedicated `/wishlist` skill.

### Behavior

- Walk `wiki/projects/*.md`.
- For each, parse frontmatter; if `data_sources` exists and is an array, collect entries matching `^wishlist:`.
- Aggregate per project. Report format:

  ```
  wishlist: 3 open data-source wishlists
    housing-search → mls
    retirement-planning → vanguard-api
    side-project → patreon
  ```

- `pass: true` always — these are informational, not health failures. The existing `DoctorCheck` interface stays binary; the message carries the detail.

### Implementation shape

New function in `src/lib/doctor.ts`:

```ts
function checkWishlist(workspaceRoot: string): DoctorCheck {
  const projectsDir = path.join(workspaceRoot, "wiki/projects");
  if (!fs.existsSync(projectsDir)) {
    return { name: "wishlist", pass: true, message: "No projects directory" };
  }

  const items: Array<{ project: string; wish: string }> = [];
  for (const entry of fs.readdirSync(projectsDir)) {
    if (!entry.endsWith(".md")) continue;
    const filePath = path.join(projectsDir, entry);
    const parsed = parseFrontmatter(fs.readFileSync(filePath, "utf-8"));
    if (!parsed) continue;
    const ds = parsed.data.data_sources;
    if (!Array.isArray(ds)) continue;
    for (const source of ds) {
      if (typeof source === "string" && source.startsWith("wishlist:")) {
        items.push({
          project: entry.replace(/\.md$/, ""),
          wish: source.slice("wishlist:".length) || "unspecified",
        });
      }
    }
  }

  if (items.length === 0) {
    return { name: "wishlist", pass: true, message: "No open data-source wishlists" };
  }

  return {
    name: "wishlist",
    pass: true,
    message:
      `${items.length} open data-source wishlist${items.length === 1 ? "" : "s"}:\n` +
      items.map((i) => `  ${i.project} → ${i.wish}`).join("\n"),
  };
}
```

Add `checks.push(checkWishlist(workspaceRoot))` to `runDoctor()`.

### Edge cases

- **No `wiki/projects/` directory.** Skip cleanly; this can happen on freshly-initialized vaults.
- **Project page with no frontmatter.** Skip (won't be a project page in practice).
- **`data_sources` exists but isn't an array.** Skip silently — the schema validator in `validateFrontmatter` should catch the type error elsewhere.
- **Wishlist entry without the `:slug` suffix (just `"wishlist"`).** Report as `unspecified`. The skill should always emit a suffix, but be defensive.
- **Hundreds of wishlist entries.** No truncation — this is actionable info. If it ever becomes noisy, add a `--summary` flag to doctor.

### Tests

- Vault with no projects → "No open data-source wishlists."
- Vault with projects but no `data_sources` field → "No open data-source wishlists."
- Vault with mixed entries (catalog matches, sniff targets, wishlists) → only wishlists reported.
- Multiple wishlists across multiple projects → all listed with correct project names.
- Malformed wishlist entry (`"wishlist:"` with empty suffix) → reported as `unspecified`.
- `data_sources` field as a scalar (malformed) → skipped silently, no crash.

---

## Bonus: schema update for `data_sources`

Not strictly a prereq, but worth landing alongside item 2 so `frontmatter validate` doesn't complain when a project page has `data_sources`:

In `src/lib/frontmatter.ts`'s project page schema, add `data_sources` as an optional array-of-strings field. No validation of entry shape (the `mercury` / `sniff:` / `wishlist:` / `external:` prefix convention is enforced by skill behavior, not schema).

---

## Suggested landing order

1. **Item 2** (`frontmatter array` subcommand) — pure CLI surface addition, no network, easy to test, used by both skills.
2. **Item 3** (`doctor` wishlist check) — depends on item 2's `data_sources` shape being established, but doesn't depend on the array subcommand existing in practice.
3. **Item 1** (catalog refresh in `update`) — most code, network-dependent, can ship last because skills can fetch live on first run as a fallback if the cache is empty.

Each PR is independently reviewable. Skill PRs (`/start-project`, `/add-data-source`) come after all three.
