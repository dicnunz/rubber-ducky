---
name: pull-active
description: "Pull-active skill — refresh active tasks from backends"
risk_class: soft
---

# Pull Active

Pull latest state from backends for all active tasks.

## Behavior

### Step 1 — Find active tasks with backend refs

Scan `wiki/tasks/` for task pages that:
- Have status `in-progress`, `in-review`, `pending`, or `blocked`
- Have at least one backend reference (`gh_ref`, `jira_ref`, or `asana_ref`)

Use `rubber-ducky frontmatter get <file>` to read each task's frontmatter.

### Step 2 — Read workspace backend config

Read `workspace.md` frontmatter to get configured backends. Only pull from backends that are configured and support the `pull` capability.

### Step 3 — Pull from each backend

For each active task with a backend reference:
1. Run `rubber-ducky backend check <backend-type>` to verify connectivity
2. Use the backend's pull capability to fetch latest state
3. Compare with the local wiki page

### Step 4 — Report changes

For each task, report what changed:
- Status changes (e.g., "PROJ-123: in-progress → in-review in Jira")
- New comments
- Assignee changes
- Due date changes

### Step 5 — Update wiki pages

For each task with changes:
1. Update frontmatter fields that changed (`status`, `assignee`, `due`, `comment_count`)
2. Append new comments to the ## Comments section
3. Set `updated` to current timestamp
4. Add activity log entry: "- Pulled from <backend> on <date>"

### Step 6 — Summary

Output a summary: "<N> tasks checked, <M> updated, <K> unchanged."
