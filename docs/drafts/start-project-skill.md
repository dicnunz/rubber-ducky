# Project skills — draft (`/start-project` + `/add-data-source`)

> Two skills for managing projects and their external data sources. Not yet bundled into user workspaces — would land as entries in `src/lib/update.ts`'s `getBundledTemplates()` once accepted.

---

## `/start-project`

Create a project page. Lightweight — its only job is page creation plus a clean handoff to `/add-data-source` for the data-wiring conversation.

### Arguments

`$ARGUMENTS` — project title (e.g., "Personal finances", "Housing search").

### Behavior

1. **Create the page.** Run:

   ```
   rubber-ducky page create project "$ARGUMENTS"
   ```

   Capture the slug from the JSON response.

2. **Seed the description.** Ask the user *"One-line description of this project?"* — offer a short suggested default based on the title (e.g., for "Personal finances" → *"Track spending, accounts, and monthly review."*). On acceptance or edit, write that line into the project page's `## Description` section.

3. **Offer the data-source handoff.** Ask: *"Want to wire up data sources for this now, or come back to it later?"*

   - **Now** → invoke `/add-data-source <slug>` in the next message.
   - **Later** → exit silently. Project page exists and is complete-enough.

### Output

- New project page at `wiki/projects/<slug>.md` with a seeded description.
- (Optional) handoff line: *"Run `/add-data-source <slug>` when you're ready."*

---

## `/add-data-source`

Suggest, elicit, and record external data sources for an existing project. Callable any time — not coupled to project creation.

### Arguments

`$ARGUMENTS` — optional project slug. If omitted, list existing projects and ask the user to pick.

### Behavior

1. **Resolve the project.** If `$ARGUMENTS` is empty, run `rubber-ducky wiki search --type project` (or equivalent) and ask which one. Load the project page.

2. **Show what's already wired.** Read existing `data_sources:` frontmatter and list current entries verbatim (*"You already have: mercury, sniff:https://www.redfin.com"*). Avoids redundant suggestions and grounds the conversation.

3. **Elicit.** Ask two questions, in order:

   - *"What data would help with this project?"* — free-text.
   - *"Are you already using anything for this — a tool, app, or spreadsheet?"* — high-signal. *"I already use Monarch"* tells us to (a) try to wire Monarch up first, (b) skip suggesting tools that overlap, (c) be honest if no good integration path exists.

4. **Check Printing Press is installed.** Run `printing-press --version`. If missing, share the install line:

   ```
   go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest
   ```

   Don't block — catalog-based suggestions are still useful as a "here's what you could install when you're ready" plan.

5. **Load the cached PP catalog.** Files live at `<vault>/.rubber-ducky/pp-catalog/*.yaml`, refreshed by `rubber-ducky update`. If the cache is empty (fresh vault, never updated), fetch from `https://api.github.com/repos/mvanhorn/cli-printing-press/contents/catalog` on demand and write locally — set the expectation: *"one-time fetch, faster next time."*

6. **Reason and recommend across four paths.** PP is the strongest general option but not the only one:

   - **Catalog match** → `/printing-press <name>` (e.g., `mercury`, `plaid`, `stripe`)
   - **Sniff target** → `/printing-press <url>` (e.g., `https://www.redfin.com`) when no catalog entry exists but the data is on a public site
   - **Non-PP path** → an existing native CLI (`gh`, `stripe-cli`, `mercury-cli`), a CSV import, an MCP server, or honest manual entry — when one of these is a better fit than PP for this project
   - **Wishlist** → record the gap when no path exists yet (gated API, no public surface)

   Pick 2–4 options. One short paragraph each, leading with the tradeoff that matters (auth complexity, freshness, scrape brittleness, cost). End with a single opinionated recommendation: *"My pick: try `<name>` first because …"*

   If the user already named a tool in step 3 (Monarch), evaluate that *first*. Is it in the catalog? Is there a wrapper? Or is the honest answer *"Monarch has no public API; closest alternative is Plaid via PP"*?

7. **Update the project page.** Three writes:

   - **Frontmatter `data_sources`** — append (never overwrite). Conventions:
     - `"mercury"` — catalog match (installed or planned)
     - `"sniff:https://www.redfin.com"` — sniff target for PP
     - `"external:monarch"` — user is using something off-platform
     - `"wishlist:mls"` — known gap, no path yet
   - **`## Description`** — extend the seed line with a clause naming what we're now tracking, if relevant. *"Track spending, accounts, and monthly review. Pulls from Mercury (checking) and Plaid (credit cards)."*
   - **`## Notes`** — append a dated entry: `- 2026-05-10: Wired up Mercury via PP. Tracks balances and outgoing wires.`

8. **Hand off to PP.** If the user wants to install something now, tell them the exact command — `/printing-press mercury` or `/printing-press https://www.redfin.com` — and let them run it in their next message. Don't invoke it inline; PP is its own multi-step skill.

### Output

- Updated frontmatter (`data_sources` appended, never overwritten)
- Updated body (`## Description` extended where relevant; `## Notes` gets a dated entry)
- (Optional) handoff line with the next `/printing-press …` command to run

### Tone

Brief, opinionated, honest. The skill's value is *judgment*, not enumeration. If the user banks with Chase and the only catalog entry is `mercury`, say so — Mercury's CLI doesn't help a Chase customer; steer toward Plaid. If the user already uses Monarch and no clean path exists to bring its data in, say that plainly and suggest the closest alternative.

---

## Implementation prerequisites

These need to land before the skills can ship:

1. **Catalog refresh in `rubber-ducky update`.** Fetch `catalog/*.yaml` from `mvanhorn/cli-printing-press` and write to `<vault>/.rubber-ducky/pp-catalog/`. Network failure → fall back to whatever's cached; surface a soft warning.

2. **`frontmatter array add/remove` subcommand.** Existing `frontmatter set` is scalar-only. Add a small subcommand for appending/removing array entries without overwrite. Used by `/add-data-source`.

3. **`doctor` wishlist surfacing.** Scan all `wiki/projects/*.md` for `data_sources` entries starting with `wishlist:` and report them as open items. Surfaces long-lived gaps without needing a dedicated `/wishlist` skill.

4. **Project listing for `/add-data-source` without args.** Confirm `rubber-ducky wiki search --type project` (or equivalent) returns a usable list. Likely already exists.

---

## What's deliberately out of scope (v1)

- Rubber-Ducky directly replacing tools like Monarch. Worth keeping in mind as a long-term direction, but the v1 skill should help users wire up Monarch (or its data) rather than rebuild it.
- Telemetry / signal back to the PP project about most-wanted wishlist items. Manual for now.
- Auto-invoking `/printing-press` from inside `/add-data-source`. Stays a user-driven handoff to keep skill boundaries clean.
