# Walkthrough — Telegram bot ingestion (via Printing Press)

> An end-to-end guide to wiring up a Telegram bot whose messages land in `telegram-pp-cli`'s local SQLite store, where Claude can search across receipts, photos, voice notes, and plain text.
>
> Starts from "I've never used Telegram." Everything inside Claude Code is run by *talking to Claude* — the underlying CLI invocations are handled by skills. The only steps you do by hand are the ones that genuinely can't be done from inside Claude Code: account creation in the Telegram app, BotFather chat, writing the token to `.env.local`, and scheduling the periodic sync.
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

## What Claude handles, and what you handle

| Step | Who does it |
|---|---|
| Install the Telegram app and create your account | You (in the Telegram app on your phone) |
| Create the bot in `@BotFather` and grab the token | You (in the Telegram app) |
| Store the token in `.env.local` | You (or ask Claude to do it for you) |
| Print the CLI via `/printing-press telegram` | Slash command in Claude Code |
| First-run wiring (token verify, initial sync) | Conversation with Claude |
| Schedule periodic `sync` | You (set up `launchd` / `systemd` / cron) or ask Claude to write the config for you |
| Record `pp:telegram` on a project | Conversation with Claude |
| Verify the gap is closed | Conversation with Claude |

The two genuinely-manual sections (Telegram account + BotFather chat, and scheduling) are the ones where Claude can't drive — everything else is a slash command or a conversation.

---

## Step 1 — Install Telegram and create an account

Skip this section if you already use Telegram.

1. Install **Telegram** on your phone — [iOS App Store](https://apps.apple.com/app/telegram-messenger/id686449807) or [Google Play](https://play.google.com/store/apps/details?id=org.telegram.messenger). The desktop app is also fine for testing later; the phone is what you'll use day-to-day.
2. Open it. It asks for your phone number, sends an SMS code, you set a name. That's the entire account creation — there's no signup form.

You do **not** need Telegram Premium. The Bot API is free for everyone.

---

## Step 2 — Create your bot via @BotFather

This whole section happens inside the Telegram app — Claude can't do it for you.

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

Three things first-time bot users miss:

- **Your bot doesn't "exist" as code.** Telegram just routes messages to whoever's polling for them. When `telegram-pp-cli sync` runs, the bot is "online" for that call. The rest of the time, nothing is running — messages queue on Telegram's side for up to 24 hours.

- **Bots can't initiate conversations.** Telegram requires the *user* to send the first message. Send `/start` in your bot's chat right now if you haven't — otherwise the first poll will see nothing and you'll wonder why.

- **One poller per bot.** If a scheduled `sync` is running and you also start a foreground watcher, Telegram returns `Conflict: terminated by other getUpdates request`. Pick one.

---

## Step 4 — Store the token in `.env.local`

Two options:

**a) Ask Claude:**

> **You:** *I have a Telegram bot token I need to add to .env.local. The variable name is TELEGRAM_BOT_TOKEN and the value is [paste it].*

Claude will append the line to `.env.local` and confirm the file is gitignored.

**b) Do it yourself in an editor:**

```
# .env.local
TELEGRAM_BOT_TOKEN=7234567890:AAH-Bx9Lq3KwZpQfR2sT5vW8xY1zE6fG7hI
```

Either way, confirm before moving on:

> **You:** *Confirm .env.local is gitignored and not staged.*

Claude will run `git check-ignore .env.local && git status .env.local` and report.

> Note: PP-generated CLIs may use a different env-var name than `TELEGRAM_BOT_TOKEN`. After the print finishes, ask Claude to check the printed CLI's help output for the exact variable it expects.

---

## Step 5 — Print the CLI

> **You:** *Is Printing Press installed and ready?*

Claude will report. If the binary isn't installed yet, install it (this is the one piece of setup that has to happen outside Claude Code):

```
go install github.com/mvanhorn/cli-printing-press/v4/cmd/printing-press@latest
```

Then, in Claude Code:

> **You:** `/printing-press telegram`

This is a fresh print (the `telegram` catalog entry isn't yet published in PP's library), so the print runs the full research → generation → scoring → dogfood pipeline. When it finishes you'll have `telegram-pp-cli` and `telegram-pp-mcp` on your `$PATH`, both under `~/printing-press/library/telegram/`.

Verify with Claude:

> **You:** *What PP CLIs are installed?*

You should see `telegram` in the list.

<details>
<summary>What Claude does behind the scenes</summary>

`rubber-ducky pp status` for the install probe, `rubber-ducky pp installed` for the inventory, and `rubber-ducky pp where telegram` if you ask Claude to show you the install path.

</details>

---

## Step 6 — First-run wiring

> **You:** *Walk me through verifying telegram-pp-cli works. What's its auth flow look like? Pull any pending messages and tell me what's there.*

Claude will read `telegram-pp-cli --help` to discover the exact command surface (defined at print-time), verify your token works, run a one-shot sync, and report what came in. The contract is consistent regardless of the exact subcommand names: `sync` pulls everything pending from Telegram into local SQLite.

If `sync` reports zero messages: send something in your bot chat (a *"hello"* message), and tell Claude to sync again.

---

## Step 7 — Schedule `sync` to run periodically

`telegram-pp-cli sync` is one-shot. You want it running on a schedule so the bot effectively becomes "always on."

**Easiest path: ask Claude.**

> **You:** *Set up a launchd job to run telegram-pp-cli sync every two minutes. Use ~/my-work-log as the working directory and log to .rubber-ducky/telegram-pp-sync.log.*

Claude will write the plist, place it under `~/Library/LaunchAgents/`, and tell you the `launchctl load` command to run.

If you'd rather do it by hand, the three standard recipes:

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

```cron
*/2 * * * * /usr/local/bin/telegram-pp-cli sync >> /Users/brandt/my-work-log/.rubber-ducky/telegram-pp-sync.log 2>&1
```

---

## Step 8 — Tell rubber-ducky which projects depend on this

> **You:** *Add pp:telegram as a data source for the personal-finances project, then verify the gap is closed.*

Claude will append `pp:telegram` to the project page's `data_sources` and check that the CLI is installed locally. From this point on, when you ask Claude about transactions or receipts for that project, it knows to look at `telegram-pp-cli`'s local store alongside whatever else is wired up.

<details>
<summary>What Claude does behind the scenes</summary>

`rubber-ducky frontmatter array add wiki/projects/personal-finances.md data_sources pp:telegram` to record the dependency, then `rubber-ducky pp gap personal-finances` to confirm the corresponding CLI is installed.

</details>

---

## Step 9 — A worked example

You're out grocery shopping. You pay with Amex, grab the receipt, snap a photo, open Telegram, send it to your bot with caption *"Trader Joe's $87.42 groceries"*.

What happens:

1. Telegram queues the message for your bot.
2. Within a couple of polls, the scheduled job fires `telegram-pp-cli sync`.
3. The CLI pulls the message, downloads the photo, writes both into its local SQLite store with the caption as metadata.
4. Later, when you ask Claude about your recent spending, Claude can pull captured receipts from `telegram-pp-cli` and cross-reference them against `plaid-pp-cli` transactions.

That's the loop. Phone → bot → local store → daily synthesis. No webhook endpoint, no public IP, no Twilio bill.

---

## Security checklist

Ask Claude to run through this once your setup is in place:

- [ ] `TELEGRAM_BOT_TOKEN` (or whatever the printed CLI expects) is in `.env.local`, never in your shell profile, never committed.
- [ ] `git check-ignore .env.local` confirms it's gitignored.
- [ ] BotFather settings: groups disabled, privacy mode enabled.
- [ ] `telegram-pp-cli` is configured to drop messages from non-allowed chat IDs (ask Claude how the printed CLI exposes this — every bot username is globally searchable, so allowlisting is your job).
- [ ] If you ever leak the token, send `/revoke` to BotFather and update `.env.local`.
- [ ] You haven't texted your bot anything you wouldn't want sitting on Telegram's servers (medical IDs, SSN, account numbers in plaintext).

---

## Common pitfalls

- **Messages aren't appearing.** Usually one of: you never sent `/start` to your bot; another `sync` process is running; or your laptop has been closed for over 24 hours (Telegram drops un-ACK'd updates older than that). Ask Claude to inspect the sync log if you're unsure.

- **"Conflict: terminated by other getUpdates request."** Two pollers running against the same bot. Telegram allows exactly one consumer. Kill the duplicate (ask Claude to look at running processes if you can't tell which).

- **Photos look low-resolution.** Telegram delivers an array of `PhotoSize` for each photo; the smallest is first. `telegram-pp-cli` should pick the largest by default — if not, ask Claude to check the printed CLI's docs for a flag.

- **Voice notes aren't transcribed.** Out of scope for the ingestion CLI. Transcription is a separate downstream concern; the `.ogg` file lands in the SQLite store and stays raw until something else picks it up.

- **You forgot which bot is which after creating three of them.** BotFather's `/mybots` command (inside Telegram) lists everything you own.

- **The print failed midway.** PP's pipeline is restartable. Re-run `/printing-press telegram` and it should pick up where it left off.

---

## When this graduates from `docs/drafts/`

This walkthrough lives in `docs/drafts/` until someone (probably you) has run through `/printing-press telegram` end-to-end and confirmed the exact `telegram-pp-cli` command surface. Once verified, promote to `docs/walkthroughs/telegram-ingest.md` and replace the *"ask Claude to check the printed CLI's help output"* hedges with the actual command names.
