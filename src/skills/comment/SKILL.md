---
name: comment
description: "Comment skill — add comment to external ticket from wiki"
---

# Comment

Add a comment to an external ticket from the wiki.

## Arguments

`$ARGUMENTS` — Path to the task page, optionally followed by the comment text (e.g., `wiki/tasks/fix-login-bug.md "Great progress on this"`)

## Behavior

### Step 1 — Read the task page

Read the task page. Extract its backend reference (`gh_ref`, `jira_ref`, or `asana_ref`).

If no backend reference exists, inform the user: "This task has no backend reference. Push it first with /push."

### Step 2 — Get comment text

If comment text was provided in `$ARGUMENTS`, use it. Otherwise, ask the user what they want to comment.

### Step 3 — Show write-back preview

**MANDATORY**: Before executing ANY external write, show a structured preview:

```
Action:  comment
Backend: <backend-name>
Target:  <ref>
Payload:
  text: <comment text>
```

Ask the user to confirm: "Post this comment? (yes/no)"

**Do NOT proceed without explicit confirmation.**

### Step 4 — Execute comment

Only after confirmation, use the backend's comment capability.

### Step 5 — Update wiki and log

1. Append the comment to the task page's ## Comments section
2. Increment `comment_count` in frontmatter
3. Append an audit entry to `wiki/log.md`:
   ```
   rubber-ducky log append "[write-back] comment → <backend> (<ref>)"
   ```
