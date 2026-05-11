# Walkthrough — Telegram bot ingestion (via Printing Press)

> An end-to-end guide to wiring up a Telegram bot whose messages land in `telegram-pp-cli`'s local SQLite store, where Claude can search across receipts, photos, voice notes, and plain text.
>
> Starts from "I've never used Telegram." Assumes you have a working Rubber-Ducky workspace and have run `rubber-ducky pp status` to confirm the PP binary is installed (or are about to install it).
>
> **Status:** draft. References the PP `telegram` catalog entry — at the time of writing it's in the catalog but not yet published in the library, so `/printing-press telegram` triggers a fresh print.

---

## Why Telegram

You'll find a longer comparison in the (forthcoming) `ingestion-paths.md`. The short version:

- **Free.** Bot API has no usage cost. No Twilio bill, no SaaS subscription.
- **Pollable.** PP's generated CLI polls Telegram on a schedule. No public webhook endpoint required, so this works on a laptop that sleeps or behind a NAT.
- **Multi-format.** Plain text, photos, PDFs, voice notes, forwarded messages — all in one API.
- **Mobile-first.** The Telegram app is the capture surface. Anything you can send in a chat works.

The one real privacy caveat: messages flow through Telegram's servers (and are stored there until your bot reads them). That's fine for receipts and pay-stub photos; think twice before texting your bot your social security number.

---

## What PP does, and what you have to do yourself

`/printing-press telegram` generates a `telegram-pp-cli` that handles the entire polling loop, message normalization, file downloads, and SQLite storage. You don't write that code.

What *you* still have to do, because it's not a PP concern:

1. Create a bot in Telegram via `@BotFather` (steps 1–3 below).
2. Store the bot token in `.env.local` (step 4).
3. Run `/printing-press telegram` to generate the CLI (step 5).
4. Schedule `telegram-pp-cli sync` to run periodically (step 7).
5. Record `pp:telegram` in your project's `data_sources` (step 8).

That's the full list.

---

## Step 1 — Install Telegram and create an account

Skip this section if you already use Telegram.

1. Install **Telegram** on your phone — [iOS App Store](https://apps.apple.com/app/telegram-messenger/id686449807) or [Google Play](https://play.google.com/store/apps/details?id=org.telegram.messenger). The desktop app is also fine for testing later; the phone is what you'll use day-to-day.
2. Open it. It asks for your phone number, sends an SMS code, you set a name. That's the entire account creation — there's no signup form.

You do **not** need Telegram Premium. The Bot API is free for everyone.

---

## Step 2 — Create your bot via @BotFather

`@BotFather` is Telegram's official bot for creating bots. You message it like you'd message any contact.

1. In Telegram, tap the search icon and type `BotFather`. The official one has a blue checkmark next to its name. Tap into the chat.
2. Tap **Start** at the bottom (or send `/start`). BotFather replies with a list of available commands.
3. Send `/newbot`. BotFather asks for two things, one at a time:
   - **A display name** for your bot. Something like *"My Rubber-Ducky Inbox"*. Only you will see this.
   - **A username.** Must end in `bot` (e.g., `brandt_ducky_inbox_bot`). It has to be globally unique across Telegram, so prepend something personal. Telegram silently rejects taken names; pad with a unique suffix if you collide.
4. BotFather replies with a message containing your **bot token**. It looks like:

   ```
   7234567890:AAH-Bx9Lq3KwZpQfR2sT5vW8xY1zE6fG7hI
   ```

   **Copy this. It is a credential — anyone holding it can read every message your bot receives and send messages as your bot.** Treat it like a password. If you ever leak it, return to BotFather and send `/revoke` to invalidate it and issue a new one.

5. While you're still in the BotFather chat, lock the bot down:
   - Send `/setjoingroups` → pick your bot → choose **Disable**. (You're not building a group bot.)
   - Send `/setprivacy` → pick your bot → choose **Enable**. (Defense-in-depth — privacy mode is a group-only concern, but groups are now disabled, so this is belt-and-suspenders.)

You can find your bot in Telegram search by its username. Open a chat with it — but don't send anything yet; we'll come back after the token's wired up.

---

## Step 3 — A mental model that will save you grief

Three things first-time bot users miss, and learning them up front is cheaper than learning them by surprise:

- **Your bot doesn't "exist" as code.** Telegram just routes messages to whoever's polling for them. When `telegram-pp-cli sync` runs, the bot is "online" for that call. The rest of the time, nothing is running — messages queue on Telegram's side for up to 24 hours.

- **Bots can't initiate conversations.** Telegram requires the *user* to send the first message. Send `/start` in your bot's chat right now if you haven't — otherwise the first poll will see nothing and you'll wonder why.

- **One poller per bot.** If `telegram-pp-cli sync` is running and you also start a foreground watcher, Telegram returns `Conflict: terminated by other getUpdates request`. Pick one.

---

## Step 4 — Store the token in `.env.local`

This project's convention: secrets go in `.env.local` at the workspace root, never in shell profiles, never committed. The CLI auto-loads `.env.local` on startup (`src/cli.ts`).

In your workspace root:

```bash
# .env.local
TELEGRAM_BOT_TOKEN=7234567890:AAH-Bx9Lq3KwZpQfR2sT5vW8xY1zE6fG7hI
```

`.env.local` is in `.gitignore`. Confirm before moving on:

```bash
git check-ignore .env.local && echo "ignored, safe"
```

If that prints `ignored, safe`, you're set. (Note: PP-generated CLIs may use a different env-var name; check `telegram-pp-cli --help` after the print to see the exact variable name. The conventions are aligned but not lockstep.)

---

## Step 5 — Print the CLI

Confirm PP is reachable first:

```
rubber-ducky pp status
```

If `binary.installed` is `false`, install PP per the instructions in that command's output. Then:

```
/printing-press telegram
```

This is a fresh print (the `telegram` catalog entry isn't yet published in PP's library), so the print runs the full research → generation → scoring → dogfood pipeline. When it finishes you'll have:

- `telegram-pp-cli` on your `$PATH`
- `telegram-pp-mcp` on your `$PATH`
- Both under `~/printing-press/library/telegram/`

Verify:

```
rubber-ducky pp installed
```

You should see `telegram` in the output. `rubber-ducky pp where telegram` prints the install path if you want to inspect what got generated.

---

## Step 6 — First-run wiring

The exact subcommands of `telegram-pp-cli` are defined at print-time, but the shape will be conventional:

```bash
telegram-pp-cli --help              # discover commands
telegram-pp-cli auth verify         # check the token works
telegram-pp-cli sync                # pull pending messages once
telegram-pp-cli search <query>      # query the local SQLite store
```

Whatever the exact command names, the contract is the same: `sync` pulls everything pending from Telegram into local SQLite. Run `sync` once interactively to confirm the wiring works, then schedule it (next step).

If `sync` reports zero messages: send something in your bot chat (a *"hello"* message), then `sync` again. You should see one update arrive.

---

## Step 7 — Schedule `sync` to run periodically

`telegram-pp-cli sync` is one-shot. You'll want it running on a schedule.

### Option A — `launchd` (macOS)

Create `~/Library/LaunchAgents/com.brandtam.telegram-pp-sync.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.brandtam.telegram-pp-sync</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/telegram-pp-cli</string>
    <string>sync</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/Users/brandt/my-work-log</string>
  <key>StartInterval</key>
  <integer>120</integer>
  <key>StandardOutPath</key>
  <string>/Users/brandt/my-work-log/.rubber-ducky/telegram-pp-sync.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/brandt/my-work-log/.rubber-ducky/telegram-pp-sync.log</string>
</dict>
</plist>
```

Load it:

```bash
launchctl load ~/Library/LaunchAgents/com.brandtam.telegram-pp-sync.plist
```

Polls every 2 minutes. `launchd` survives reboots. Adjust `StartInterval` higher (300, 600) if you don't need fast turnaround.

### Option B — `systemd` (Linux)

`~/.config/systemd/user/telegram-pp-sync.service`:

```ini
[Unit]
Description=telegram-pp-cli sync

[Service]
Type=oneshot
WorkingDirectory=/home/brandt/my-work-log
ExecStart=/usr/local/bin/telegram-pp-cli sync
```

`~/.config/systemd/user/telegram-pp-sync.timer`:

```ini
[Unit]
Description=Run telegram-pp-cli sync every 2 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
```

Then:

```bash
systemctl --user enable --now telegram-pp-sync.timer
```

### Option C — `cron`

Crude but works:

```cron
*/2 * * * * /usr/local/bin/telegram-pp-cli sync >> /Users/brandt/my-work-log/.rubber-ducky/telegram-pp-sync.log 2>&1
```

---

## Step 8 — Record `pp:telegram` in a project

Tell rubber-ducky that some project depends on this data source:

```bash
rubber-ducky frontmatter array add wiki/projects/personal-finances.md data_sources pp:telegram
```

Then verify the gap is closed:

```bash
rubber-ducky pp gap personal-finances
```

`pp:telegram` should no longer appear in `gaps:`. From this point on, when you ask Claude about transactions or receipts for that project, it knows to look at `telegram-pp-cli`'s local store alongside Plaid (or whatever else is wired).

---

## Step 9 — A worked example

You're out grocery shopping. You pay with Amex, grab the receipt, snap a photo, open Telegram, send it to your bot with caption *"Trader Joe's $87.42 groceries"*.

What happens:

1. Telegram queues the message for your bot.
2. Within a couple of polls, `launchd` fires `telegram-pp-cli sync`.
3. The CLI pulls the message, downloads the photo, writes both into its local SQLite store with the caption as metadata.
4. Later, when you run `/wrap-up` or do a monthly review, Claude can pull captured receipts from `telegram-pp-cli` and cross-reference them against `plaid-pp-cli` transactions.

That's the loop. Phone → bot → local store → daily synthesis. No webhook endpoint, no public IP, no Twilio bill.

---

## Security checklist

- [ ] `TELEGRAM_BOT_TOKEN` is in `.env.local`, never in your shell profile, never committed.
- [ ] `git check-ignore .env.local` prints `ignored, safe`.
- [ ] BotFather settings: groups disabled, privacy mode enabled.
- [ ] `telegram-pp-cli` is configured to drop messages from non-allowed chat IDs (consult `telegram-pp-cli --help` for the flag name; the underlying API exposes every message your bot receives, so allowlisting is your job).
- [ ] If you ever leak the token, send `/revoke` to BotFather and update `.env.local`.
- [ ] You haven't texted your bot anything you wouldn't want sitting on Telegram's servers (medical IDs, SSN, account numbers in plaintext).

---

## Common pitfalls

- **Messages aren't appearing.** Usually one of: you never sent `/start` to your bot; another `sync` process is running; or your laptop has been closed for over 24 hours (Telegram drops un-ACK'd updates older than that).

- **"Conflict: terminated by other getUpdates request."** Two pollers running against the same bot. Telegram allows exactly one consumer. Kill the duplicate.

- **Photos look low-resolution.** Telegram delivers an array of `PhotoSize` for each photo; the smallest is first. `telegram-pp-cli` should pick the largest by default — if not, check its docs for a flag.

- **Voice notes aren't transcribed.** Out of scope for the ingestion CLI. Transcription is a separate downstream concern; the `.ogg` file lands in the SQLite store and stays raw until something else picks it up.

- **You forgot which bot is which after creating three of them.** BotFather's `/mybots` command lists everything you own; pick one to manage, re-issue tokens, set descriptions, etc.

- **The print failed midway.** PP's pipeline is restartable. Re-run `/printing-press telegram` and it should pick up where it left off (and if the failure was upstream — bad spec, rate limit — wait, then retry).

---

## When this graduates from `docs/drafts/`

This walkthrough lives in `docs/drafts/` until someone (probably you) has run through `/printing-press telegram` end-to-end and confirmed the exact `telegram-pp-cli` command surface. Once verified, promote to `docs/walkthroughs/telegram-ingest.md` and replace the *"the shape will be conventional"* hedges with the actual command names.
