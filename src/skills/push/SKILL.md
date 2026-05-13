---
name: push
description: "Push skill — draft, preview, push, back-link, audit"
---

# Push

Push a wiki task page to an external backend as a new ticket.

## Arguments

`$ARGUMENTS` — Path to the task page (e.g., `wiki/tasks/fix-login-bug.md`)

## Behavior

### Step 1 — Read the task page

Read the task page specified in `$ARGUMENTS`. Extract its frontmatter (title, description, tags, status, source) and body content.

If the task already has a backend reference (`gh_ref`, `jira_ref`, or `asana_ref`), warn the user that this task may already exist in the target system.

### Step 2 — Identify target backend

Read `workspace.md` frontmatter to get configured backends. If multiple, ask the user which to push to. If only one, use it. If none, stop.

If the workspace has `repo_labels` configured AND the task references a particular repo (in body or activity log), pre-fill the appropriate `repo:<name>` label. If the repo association isn't obvious, ask: "What repo does this work live in?" so the right label gets attached.

### Step 3 — Draft ticket content

Use the **ticket-writer** agent. The agent reads `@references/<backend>-ticket-template.md` for structure and `.claude/voice.md` (if present) for tone:

```
Agent({
  subagent_type: "ticket-writer",
  prompt: "Draft a <backend-type> ticket from this wiki task page: <task content>"
})
```

### Step 4 — Walk through any NEEDS_INPUT items

If the draft contains `NEEDS_INPUT` placeholders (fields the agent couldn't infer), walk the user through each in plain prose:

> The draft needs a few details before pushing:
>   1. Priority? (high / med / low)
>   2. Component or area?
>
> Or say "ship it" and I'll push as-is with reasonable defaults.

The "ship it" shortcut accepts whatever defaults the agent picked.

### Step 5 — Show structured preview

Before any external write, show the full ticket as it will be created:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
PUSH PREVIEW
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Backend:     <name>
Target:      (new ticket)

Title:       <title>
Priority:    <priority>
Labels:      <tags + repo label>
Description:
  <first 200 chars>...

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Confirm? (yes / no / edit)
```

**One confirmation covers the full push** — the create call, frontmatter update, and back-link comments. Don't re-ask partway through.

### Step 6 — Execute the push

After confirmation, use the backend's push capability to create the ticket. Capture the new ref returned by the backend.

### Step 7 — Update wiki frontmatter

Update the task page:
- `<backend>_ref` set to the new ticket's identifier
- `pushed` set to the current ISO timestamp
- If pushing to Jira: also set `jira_needed: yes` (overrides any prior value, since pushing implies "yes, Jira was needed")

### Step 8 — Post back-link comments if cross-referenced

If the source task originated in one backend (e.g., an Asana intake) and was just pushed to another (e.g., Jira), post a one-line cross-reference comment:
- On the source ticket: a comment with the new ticket's URL
- On the new ticket: a comment with the source ticket's URL

This keeps the audit trail bidirectional. Comments are URL-only — no commentary.

### Step 9 — Audit log + index rebuild

```
rubber-ducky log append "[write-back] push → <backend> (<ref>)"
rubber-ducky index rebuild
```

### Step 10 — Board placement check

Some backends create new tickets in a default backlog state that doesn't appear on active boards. If you suspect that's happened — the ticket exists but won't be visible to teammates without manual action — surface it as an ASAP item:

```
rubber-ducky asap add "Move <ref> onto the active board"
```

Skip this step for backends where new-ticket creation lands the issue on the active view automatically (most GitHub setups).

## Rules

- One user confirmation covers the full push (create + frontmatter + back-links + audit). Don't fragment.
- If the backend create call fails, do not update wiki frontmatter — the user should know the push didn't succeed.
- Back-link comments are one-liners with URL only; no commentary.
