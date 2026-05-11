# Walkthrough — setting up a Personal Finances project

> A concrete end-to-end example of using `/start-project`, `/add-data-source`, the new `rubber-ducky pp` commands, and the Printing Press together. Covers the realistic mix: things you can wire up cleanly, things that need CSV imports, and things that go on the wishlist because no clean path exists today.
>
> Prereqs: a working workspace (`rubber-ducky init …`), Claude Code installed, and `rubber-ducky update` has run at least once to populate `<vault>/.rubber-ducky/pp-catalog/`. If `printing-press` isn't installed yet, that's fine — `rubber-ducky pp status` will tell you so and catalog suggestions still work as a *"what to install when you're ready"* plan.
>
> Companions: [`telegram-ingest.md`](./telegram-ingest.md) for the bot-token setup used in the optional ingestion path; [`pp-integration.md`](./pp-integration.md) for the design of the `pp:` convention and the `rubber-ducky pp` commands.

---

## What you're building

A `wiki/projects/personal-finances.md` page that:

- Names the accounts and income streams it tracks.
- Lists the data sources feeding it (`data_sources` frontmatter, using the `pp:` / `external:` / `wishlist:` prefix convention) so Claude knows where to look when you ask about money.
- Has dated `## Notes` entries describing what got wired up.
- Surfaces unresolved gaps as `wishlist:` entries that `rubber-ducky doctor` reminds you about, plus `install-gaps` for `pp:*` entries you've named but haven't printed yet.

From there, Claude can help with weekly check-ins, monthly budgeting, and ad-hoc questions like *"how much did I spend on groceries last month?"* by combining the data sources you wired up with the daily-log content it already has.

---

## Goal: what "control of your money" actually means here

Pick the smallest set of feedback loops that genuinely change behavior. A realistic minimum:

1. **Weekly:** *Did I spend more than expected this week?* Requires near-real-time visibility into checking + credit card balances.
2. **Monthly:** *Did income cover expenses? What categories are drifting?* Requires categorized transactions and at least a rough income figure.
3. **Quarterly:** *Are my retirement contributions on track? Net worth moving the right direction?* Requires brokerage / 401k balances.

The order matters: weekly is highest signal, hardest to fake. Get that working first before chasing the 401k integration.

---

## Step 0 — Confirm PP is reachable

Before any data-source work, check where things stand:

```
rubber-ducky pp status
```

You'll get one of three shapes:

- **Binary installed, library populated, catalog cached:** you're ready.
- **Binary not installed, catalog cached:** the skill can still suggest catalog matches — you just can't print them yet. Install with `go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest`.
- **No catalog cache:** run `rubber-ducky update` first to fetch it.

`rubber-ducky pp installed` shows what's already printed locally — useful context before you start naming data sources you might already have.

---

## Step 1 — Create the project page

```
/start-project Personal finances
```

`/start-project` will:

1. Run `rubber-ducky page create project "Personal finances"`. The slug will be `personal-finances`.
2. Offer a one-line description — accept or edit. Suggested: *"Track spending, income, and savings; weekly check-in, monthly review."*
3. Ask whether to wire up data sources now or later.

Answer **now**. It hands off:

```
/add-data-source personal-finances
```

That's the rest of the walkthrough.

---

## Step 2 — `/add-data-source` elicitation

The skill will ask two questions before recommending anything. Be specific in your answers — they steer the recommendations.

**Q: What data would help with this project?**

Good answer (worked example):

> Day-to-day spending from my checking account and credit cards. Income from my paycheck, and ideally my 401k contributions. Balances on retirement accounts so I can see net worth trend.

**Q: Are you already using anything for this — a tool, app, or spreadsheet?**

This is the high-signal question. Examples and what they imply:

| You say… | Skill should… |
|---|---|
| *"Monarch"* | Try to wire Monarch up first; fall back to Plaid (Monarch has no public API). Record as `external:monarch`. |
| *"YNAB"* | Same shape as Monarch — no public consumer API; suggest YNAB CSV import or Plaid. |
| *"Just a spreadsheet"* | Recommend Plaid via PP as the upgrade; offer CSV import as fallback. |
| *"Nothing"* | Recommend Plaid first; explain the auth flow. |
| *"Mercury"* | Use the `pp:mercury` catalog entry directly — that's the cleanest path. (Note: Mercury is a business bank — only relevant if you actually bank there.) |

For the walkthrough, assume the answer is *"Just a spreadsheet and I check my bank apps manually."*

---

## Step 3 — What gets recommended, and why

The skill should produce 2–4 recommendations grouped by what they cover. For personal finance, the realistic shape:

### 3a. Checking + credit card transactions → **Plaid (via PP)**

Plaid is the answer for most US consumer banks and credit cards. PP wraps the spec — the catalog entry is `plaid`:

```
/printing-press plaid
```

What this gets you, once the print finishes:

- A `plaid-pp-cli` binary with local SQLite, balance and transaction commands, and the agent-native flags the rest of the toolchain expects.
- A paired `plaid-pp-mcp` server Claude Code can talk to directly.
- One developer-account-and-Link consent flow per institution. Tokens stored locally per PP's conventions.
- Categorized transactions (Plaid's categories — imperfect but usable as a starting point).

**Tradeoffs to know:**

- Plaid sandbox is free; production access requires a developer account that gates real bank linking. PP's docs cover the current state — read them before installing.
- Some banks rate-limit or break consent periodically. Re-auth is a recurring chore, not a one-time setup.
- Investment account coverage via Plaid varies — fine for taxable brokerage at Schwab/Fidelity, spotty for 401k providers. See the wishlist below.

Record in frontmatter:

```
rubber-ducky frontmatter array add wiki/projects/personal-finances.md data_sources pp:plaid
```

### 3b. Income → **mostly CSV, sometimes Stripe**

If you're a W-2 employee, your payroll provider almost certainly doesn't have a consumer API. ADP, Gusto, Workday, Paychex — all employer-facing.

Realistic options:

- **Plaid catches the deposit.** The paycheck shows up in your checking account; `plaid-pp-cli` will see it as a transaction. That covers *"did income land?"* and the dollar amount. It won't break down gross vs. taxes vs. 401k contribution vs. net.
- **Manual pay-stub log.** Append the gross/taxes/contributions to a notes section each cycle. Tedious but accurate.
- **Stripe (via PP).** Only relevant if you have freelance/contractor income through Stripe. If so:

  ```
  /printing-press stripe
  ```

Record:

```
rubber-ducky frontmatter array add wiki/projects/personal-finances.md data_sources external:payroll-csv
# and if Stripe applies:
rubber-ducky frontmatter array add wiki/projects/personal-finances.md data_sources pp:stripe
```

### 3c. Retirement (401k, IRA, brokerage) → **mixed bag, expect manual**

Honest assessment:

- **Taxable brokerage at Schwab / Fidelity / Vanguard:** Plaid covers this for balance + holdings. Transactions can be flaky. Acceptable for net-worth tracking, weak for *"what trades happened."*
- **401k providers (Fidelity NetBenefits, Empower, Principal, etc.):** Generally no public API. Plaid coverage is unreliable. The honest answer is: log into the web UI on a quarterly cadence, write the balance into a `## Notes` entry.
- **HSA / FSA:** Same shape as 401k. Usually no API. Quarterly manual check-in.

Record:

```
rubber-ducky frontmatter array add wiki/projects/personal-finances.md data_sources pp:plaid
rubber-ducky frontmatter array add wiki/projects/personal-finances.md data_sources wishlist:401k-api
```

(`pp:plaid` is already there from step 3a — `array add` is idempotent, so a re-add is a safe no-op.)

The `wishlist:401k-api` entry surfaces in `rubber-ducky doctor` so you don't forget the gap exists.

### 3d. Budgeting app data (Monarch / YNAB / Copilot) → **external entry**

If you're using one of these, none expose a clean consumer API. Two options:

- **Treat the app as the source of truth.** Record `external:monarch` in `data_sources` and tell Claude *"Monarch has my categories"* during conversations. Claude won't fetch from it, but it knows to defer to it when you mention budget categories.
- **Replace it with Plaid + local categorization.** More work, more control. Worth it only if the app's categorization is consistently wrong for you.

```
rubber-ducky frontmatter array add wiki/projects/personal-finances.md data_sources external:monarch
```

### 3e. (Optional) Ad-hoc capture → **Telegram bot (via PP)**

For everything that doesn't show up in your bank feed — receipts you want to remember, *"check what I spent on this trip"* questions you'd rather text in than open the laptop for — a Telegram bot is the right tool. PP has a `telegram` catalog entry for the Bot API:

```
/printing-press telegram
```

Bot creation (talking to `@BotFather`) and token storage are the same as for any Telegram bot; see [`telegram-ingest.md`](./telegram-ingest.md) for the BotFather walkthrough and `.env.local` token-storage step.

After the print finishes, record:

```
rubber-ducky frontmatter array add wiki/projects/personal-finances.md data_sources pp:telegram
```

Now texting a receipt photo with a caption like *"Trader Joe's $87.42 groceries"* lands in `telegram-pp-cli`'s local SQLite store, where Claude can search for it later.

---

## Step 4 — The recommendation summary you should expect

After elicitation, the skill should give you something like:

> **My pick:** Start with `/printing-press plaid` — that's your highest-leverage move. It covers checking + credit cards (your weekly question) and gives you a partial answer on brokerage balances (your quarterly question). Skip Mercury (business banking — not relevant here). Income tracking via Plaid's transaction view is good enough for v1; CSV-import pay stubs only if/when you want gross-vs-net breakdown. 401k stays a wishlist item — no clean path exists. Want to install Plaid now? Run `/printing-press plaid`.

If your skill *doesn't* give you a clean recommendation like that — if it just lists everything in the catalog — push back. The skill's value is the opinionated cut, not the enumeration.

---

## Step 5 — What the page looks like after wiring

```markdown
---
title: Personal Finances
type: project
status: active
created: "2026-05-10"
data_sources:
  - pp:plaid
  - pp:telegram
  - external:payroll-csv
  - external:monarch
  - wishlist:401k-api
---

## Description

Track spending, income, and savings; weekly check-in, monthly review.
Pulls transaction data from Plaid (checking, credit cards, taxable brokerage).
Ad-hoc receipts captured via Telegram bot. Categories defer to Monarch;
pay-stub breakdown logged manually.

## Notes

- 2026-05-10: Wired up `pp:plaid` (Chase checking, Amex, Fidelity brokerage). Re-auth chore: monthly-ish based on prior experience.
- 2026-05-10: Wired up `pp:telegram` for ad-hoc receipt capture.
- 2026-05-10: Decided to keep Monarch for category management. Will revisit if categorization quality drops.
- 2026-05-10: 401k stays manual until a provider with a real API comes along. Quarterly balance check.
```

---

## Step 6 — Verify the wiring with `pp gap`

The `data_sources` entries are just metadata — they name what *should* be wired up. To confirm the corresponding PP CLIs are actually printed locally:

```
rubber-ducky pp gap personal-finances
```

A healthy state looks like:

```
project: personal-finances
All referenced PP CLIs are installed.

non-PP entries (informational):
  personal-finances → external:payroll-csv    (external: not a printed-CLI dependency)
  personal-finances → external:monarch        (external: not a printed-CLI dependency)
  personal-finances → wishlist:401k-api       (wishlist: not a printed-CLI dependency)
```

If anything `pp:*` hasn't been printed yet, it'll show up in a `gaps:` block with a *"run `/printing-press <name>`"* hint. Run that command, wait for the print, and re-run `pp gap` to confirm the gap closed.

---

## Step 7 — The weekly / monthly / quarterly cadence

This is where it pays off. None of the following requires new skills — `/good-morning`, `/wrap-up`, and ad-hoc conversation already cover it.

### Weekly check-in

Tell Claude: *"Run through this week's spending — anything weird?"*

Claude should:

1. Read `wiki/projects/personal-finances.md` to know what's wired up.
2. Pull the last 7 days of transactions via `plaid-pp-cli` (or query `plaid-pp-mcp` if registered).
3. Compare against your recent baseline (it can scan prior weekly notes for context).
4. Flag outliers: unusually large single charges, category drift, duplicate-looking transactions.
5. Append a dated `## Notes` entry to the project page with the summary.

### Monthly review

Tell Claude: *"Monthly review — pull last month's transactions, categorize against Monarch's buckets, tell me where I drifted, and ask me about anything that doesn't fit."*

Claude should:

1. Pull the full month from `plaid-pp-cli`.
2. Cross-reference against your `external:monarch` note (you'll need to paste recent Monarch category data, or screenshot it — there's no API).
3. Surface variance from your baseline.
4. Ask you about anything ambiguous: *"$340 to AMZN Mktp — groceries, household, or something else?"*
5. Pull captured receipts from `telegram-pp-cli` (if wired) and reconcile against transactions.
6. Write a monthly summary note: *"May 2026: spent X, income Y, drift Z in dining, on-track for retirement target."*

### Quarterly

Manual: log into each retirement account, copy current balance into the project page's `## Notes`. Have Claude compute net-worth trend across the prior four quarterly entries.

This is the part you wish was automated. It isn't. The `wishlist:401k-api` entry in `doctor` is your reminder that the gap is known.

---

## Step 8 — Closing the loop with `doctor`

After everything's wired:

```
rubber-ducky doctor
```

Two relevant checks will surface:

```
wishlist: 1 open data-source wishlist
  personal-finances → 401k-api

install-gaps: All referenced PP CLIs are installed
```

The wishlist entry is a known gap — informational, not a failure. The install-gaps check confirms every `pp:*` you named is actually printed; if it isn't, the message will list the missing ones and tell you what to run.

---

## Common pitfalls

- **Plaid re-auth fatigue.** Expect to re-link Chase and Amex more often than you'd like. Don't take it personally. Some banks intentionally make Plaid relationships brittle.
- **Over-trusting Plaid categories.** They're a starting point, not ground truth. Monarch (or your own rules in Claude) categorize better.
- **Trying to wire up the 401k.** It's a rabbit hole. Plaid sometimes works for some providers; usually doesn't. The CSV-export quarterly approach is genuinely fine — accept it as v1.
- **Logging too aggressively in `## Notes`.** Weekly is a good cadence. Daily transaction lists in the project page become noise. Let `plaid-pp-cli`'s SQLite hold the transactions; let the project page hold the *summary*.
- **Forgetting `wishlist:` entries.** That's why `doctor` exists. If something's not yet wirable, record the gap rather than half-implementing.
- **Naming `pp:<name>` without printing.** Easy to do — you add `pp:plaid` to `data_sources`, then forget to run `/printing-press plaid`. `pp gap` and `doctor`'s `install-gaps` check both catch this.

---

## When this graduates from `docs/drafts/`

This walkthrough lives in `docs/drafts/` while `/start-project`, `/add-data-source`, the catalog refresh, and the `pp` subcommand group are still bedding in. Once they're stable and a user has actually run through this end-to-end (and reported back), promote to `docs/walkthroughs/personal-finances.md` (or similar). Until then, treat the specific PP commands above as illustrative — they reflect intent more than verified shape.
