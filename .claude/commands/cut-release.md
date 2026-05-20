# Prompt: Cut a release

Drive the end-to-end release flow for this repo: roll the `[Unreleased]` section of `CHANGELOG.md` into a versioned entry, bump `package.json` and `package-lock.json`, push the bump commit to `main`, and cut the matching GitHub release.

This is the irreversible "ship it" path — steps 9 and 10 touch a public remote. This is a **hard-risk** flow: confirm with me before each remote-touching step.

## When to invoke

Invoke when I ask to:

- "cut a release", "ship it", "publish a release"
- "bump the version", "release patch / minor / major", "ship 2.4.0"
- have just merged a PR to `main` and want to publish the next version

Do NOT invoke for:

- logging an external repo's release in the wiki — that's `/release`
- creating a tag without a release — tags are created by `gh release create`
- publishing to npm — I run `npm publish` myself

## What this prompt does NOT do

- Does not run `npm publish`. Remind me at the end; I decide.
- Does not amend prior commits or rewrite history.
- Does not create tags outside of `gh release create`.
- Does not work on any branch other than `main`. If I want to release from a feature branch, abort and ask me to merge first.

## Steps

Execute these in order. Abort with a clear message at any failure — do not paper over a failed check.

### 1. Verify state

Run in parallel:

- `git rev-parse --abbrev-ref HEAD` — must be `main`
- `git status --porcelain` — must be empty (clean working tree)
- `git fetch origin main && git rev-parse HEAD origin/main` — must match

If any check fails, abort and report which one. Do not offer to "fix it up" — I need to land my work cleanly first.

### 1b. Pre-flight: release must not already exist

Once you know the intended `<new-version>` (after step 3), but before doing any work, run:

```
gh release view v<new-version>
```

If it returns a release (exit 0), abort with: "Release v<new-version> already exists at <url>. Aborting — re-running would clobber or fail at step 10." If it returns "release not found" (non-zero exit), continue.

This catches double-invocations and contributor races before any local state changes.

### 2. Read recent commits

- `git describe --tags --abbrev=0` to find the last tag — call this `<prev-version>` (strip the leading `v`). Reuse this value in step 5.
- `git log <last-tag>..HEAD --oneline` to list commits in the pending release

If the list is empty, abort: "Nothing to release since `<last-tag>`."

If `git describe` fails (no tags in repo), record `<prev-version>` as **unset** and proceed; step 5 has a guard for that case.

### 3. Determine bump type

Ask me: patch / minor / major?

Suggest a default based on the commit summary:

- new CLI verbs, new skills, new public behaviour → **minor**
- bug fixes only, internal refactors → **patch**
- removed CLI verb, removed skill, breaking schema change → **major**

Default to **minor** when in doubt for non-trivial changes. Wait for my answer — do not pick for me silently.

### 4. Read or generate the `[Unreleased]` section

Open `CHANGELOG.md` and look at `## [Unreleased]`.

- **If it has content** (I pre-populated during development): use it verbatim. Do not rewrite.
- **If it is empty**: draft entries from the commit list. Show the draft to me and ask for confirmation before writing. Auto-generated changelog text from commit subjects is a known footgun — I review it.

### 5. Rewrite `CHANGELOG.md`

- Rename `## [Unreleased]` to `## [<new-version>] — <today YYYY-MM-DD>`
- Insert a new empty `## [Unreleased]` section above it
- Update the comparison links at the bottom:
  - Update `[Unreleased]: ...compare/v<new-version>...HEAD`
  - Insert `[<new-version>]: https://github.com/brandtam/rubber-ducky/compare/v<prev-version>...v<new-version>` — where `<prev-version>` is the value captured in step 2.

**Guard the prev-version lookup.** Before writing the comparison link, run `git rev-parse v<prev-version>` to verify the tag actually exists on the remote-tracked refs. If it does not (e.g., a previous release was published without a tag, or `<prev-version>` was unset in step 2), omit the `[<new-version>]` compare link entry entirely and add a one-line note in the changelog explaining the gap, e.g.:

```
<!-- No compare link for v<new-version>: v<prev-version> tag is missing. -->
```

Surface this to me so I can decide whether to back-create the missing tag before continuing.

### 6. Bump `package.json` and `package-lock.json`

Use Node directly — not `npm version`. `npm version` creates a git tag automatically; this repo's convention is that tags are created by `gh release create`, not by the version bump.

One way:

```
node -e "const fs=require('fs');for(const f of ['package.json','package-lock.json']){const j=JSON.parse(fs.readFileSync(f));j.version='<new-version>';if(j.packages&&j.packages['']){j.packages[''].version='<new-version>'}fs.writeFileSync(f,JSON.stringify(j,null,2)+'\n')}"
```

Verify with `grep '\"version\"' package.json`.

### 7. Run pre-bump checks

Run in parallel:

- `npx tsc --noEmit`
- `npx vitest run`
- `npm run build`

If any fail, abort. Do not commit a broken version bump. Surface the failure to me and stop.

### 8. Commit

Single commit containing the CHANGELOG rewrite + `package.json` + `package-lock.json`.

```
git add CHANGELOG.md package.json package-lock.json
git commit -m "Bump version to <new-version>"
```

No `Co-Authored-By: Claude` trailer (repo convention).

### 9. Push to `origin main` (IRREVERSIBLE — confirm first)

Show me the commit (`git show HEAD --stat`) and ask for explicit confirmation before running `git push origin main`.

This is the point of no return for the version bump. If I say no, leave the commit local and stop.

### 10. Cut the GitHub release (IRREVERSIBLE — confirm first)

Draft the release title and notes from the new CHANGELOG entry:

- Title: `v<new-version> — <short-summary>` (I can refine)
- Notes: the body of the new `## [<new-version>]` section, with a link back to `CHANGELOG.md` at the bottom

Show me the draft and confirm before running:

```
gh release create v<new-version> --target main \
  --title "<title>" \
  --notes "<notes>"
```

Do not pass `--draft` unless I ask for it. Verify after with `gh release view v<new-version>`.

### 11. Remind about `npm publish`

Do NOT run `npm publish`. Tell me:

> Release v<new-version> is live on GitHub. If you want it on npm, run `npm publish` from `main`.

That's it. Done.

## Safety notes

- **Never** force-push during this flow.
- **Never** skip the pre-bump checks (step 7) — a broken build tagged as a release is worse than no release.
- **Never** create the release tag separately from `gh release create` — keep tag and release atomic.
- If I abort at step 9 or 10, the local commit can be reset with `git reset --soft HEAD~1` if I want to redo it; ask before doing this.
