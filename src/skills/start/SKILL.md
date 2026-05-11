---
name: start
description: "Start skill — begin task with optional backend sync"
---

# Start

Start working on a task: set status to in-progress and sync with external backend.

## Arguments

`$ARGUMENTS` — Path to the task page (e.g., `wiki/tasks/fix-login-bug.md`)

## Behavior

### Step 1 — Start the task locally

Run via Bash:

```
rubber-ducky task start $ARGUMENTS
```

This sets the task status to in-progress, updates the daily page, and adds an activity log entry.

### Step 2 — Check for backend reference

Read the task page frontmatter. Check if it has a backend reference (`gh_ref`, `jira_ref`, or `asana_ref`).

If no backend reference exists, the task is local-only — skip to Step 5.

### Step 3 — Show write-back preview

**MANDATORY**: If a backend reference exists, show a structured preview before any external write:

```
Action:  transition
Backend: <backend-name>
Target:  <ref>
Payload:
  from: <current-status>
  to: in-progress
```

Ask the user to confirm: "Also transition in <backend>? (yes/no)"

**Do NOT proceed with the backend write without explicit confirmation.**

### Step 4 — Transition in backend

Only after confirmation, use the backend's transition capability to set the external status to in-progress.

Append an audit entry to `wiki/log.md`:
```
rubber-ducky log append "[write-back] transition → <backend> (<ref>): <from> → in-progress"
```

### Step 5 — Confirm

Report: "Started: <task title> (status: in-progress)" and, if applicable, "Backend status synced."
