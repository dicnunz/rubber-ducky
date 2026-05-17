---
name: reconcile
description: "Reconcile skill — surface wiki/backend differences"
risk_class: soft
---

# Reconcile

Compare wiki state with backend state and surface differences.

## Behavior

### Step 1 — Find tasks with backend refs

Scan `wiki/tasks/` for ALL task pages that have at least one backend reference (`gh_ref`, `jira_ref`, or `asana_ref`), regardless of status.

### Step 2 — Read workspace backend config

Read `workspace.md` frontmatter to get configured backends.

### Step 3 — Compare each task

For each task with a backend reference:
1. Read the local wiki page frontmatter and body
2. Fetch the current state from the external backend
3. Compare: status, assignee, description, comments, due date

### Step 4 — Report drift

Present a structured report of any differences or drift found:

**Status mismatch**: Wiki says "in-progress" but Jira says "In Review"
**Comment drift**: Backend has 5 comments, wiki has 3
**Assignee mismatch**: Wiki says "alice" but backend says "bob"
**Description drift**: Backend description was updated after last sync

Group findings by severity:
- **Error**: Status mismatch (may indicate stale wiki state)
- **Warning**: Comment drift (new discussion not captured locally)
- **Info**: Minor field differences

### Step 5 — Suggest actions

For each drift item, suggest a resolution:
- "Run /pull-active to update wiki from backend"
- "Run /transition to sync status"
- "Run /comment to post local notes to backend"

### Step 6 — Summary

Output: "<N> tasks compared, <M> with drift, <K> in sync."
