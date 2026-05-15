# Sharing a Workspace is turn-based async only

A Workspace can be shared between people (e.g. via Dropbox or Obsidian Sync), but only **turn-based async** — one person writes at a time, never concurrently. True concurrent multi-user is explicitly out of scope.

This keeps the schema simple: no `owner` fields on pages, no per-person `active_task` partitioning, no conflict-aware skill orchestration. Frontmatter assumes a single writer; sync conflicts produced by concurrent edits are the user's problem to resolve in their file-sync tool.

## Why this matters

Retrofitting true concurrent multi-user later would touch the page schema, the linter, every skill that writes to a daily page, and the Backend interface. Recording this scope decision now stops a future contributor from "fixing" the apparent multi-user gap and accidentally compounding the rewrite cost.
