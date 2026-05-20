[← Docs index](./README.md)

# Contributing

This guide covers local dev setup, the two most common contribution shapes (adding a backend, writing a skill), testing conventions, and how to ship a PR.

For the bigger picture of how the pieces fit together, see [architecture](./architecture.md) first.

## Dev setup

```bash
git clone https://github.com/brandtam/rubber-ducky.git
cd rubber-ducky
npm install
npm run build
npm link
```

The project uses TypeScript and ships compiled `.js` to `dist/`.

### Day-to-day commands

```bash
npm run dev -- <command>    # run the CLI via tsx (no build step)
npm test                    # full test suite
npm run test:watch          # vitest watch mode
npm run typecheck           # tsc --noEmit
npm run build               # compile to dist/
```

`npm run dev` lets you iterate on CLI changes without rebuilding:

```bash
npm run dev -- status
npm run dev -- ingest asana TIK-4647
```

## Adding a new backend

A backend is anything you want to ingest tasks from or push tasks to — Slack threads, Linear tickets, Notion databases, etc. Every backend follows the same shape so skills and CLI commands can treat them uniformly.

### The `Backend` interface

Defined in `src/lib/backend.ts`. Every backend implements:

```ts
interface Backend {
  name: string;                           // "github", "jira", "asana", etc.
  capabilities: Capability[];             // which operations are supported
  ingest(ref: string): Promise<TaskPage>;
  pull(taskPage: TaskPage): Promise<PullResult>;
  push(taskPage: TaskPage): Promise<PushResult>;
  comment(taskPage: TaskPage, text: string): Promise<CommentResult>;
  transition(taskPage: TaskPage, status: Status): Promise<TransitionResult>;
}
```

Declare `capabilities` honestly — `assertCapability()` will throw a clear error if a skill calls an unsupported operation, which is preferable to silently no-oping.

### The shape of a new backend

For a new backend called `linear`, you'd typically add:

- `src/lib/linear-client.ts` — thin REST client. Takes a fetch injector for testability. Knows nothing about `TaskPage` or rubber-ducky's domain model — it just speaks the external API.
- `src/lib/linear-backend.ts` — implements `Backend`. Wraps the client, maps external fields to `TaskPage`, maps wiki `Status` values to backend-specific statuses.
- `src/lib/linear-ingest.ts` — uses `ingest-shared.ts` for dedup, page generation, concurrency, and attachment handling. This is the same shared surface every backend's ingest uses.
- Registration in `src/lib/backend.ts` — add a case to `getBackend()` so workspace config can resolve to a backend instance.
- Tests — see [Testing conventions](#testing-conventions).

### The shared ingest layer

`src/lib/ingest-shared.ts` provides the common ingest plumbing: dedup (skip tasks already in the wiki), page generation (consistent frontmatter shape), concurrency (bounded parallelism for bulk ingests), and attachment downloading into `raw/assets/`. New backends should route through it rather than reimplementing page creation.

### Register a backend skill

Bundled skills that know how to invoke your backend from Claude Code live in `src/lib/templates.ts` under `generateBackendSkills()`. Add a case for your new backend type that returns a skill markdown blob (similar to `generateIngestAsanaSkill`). The skill is installed automatically when a user configures your backend during `init`.

## Writing a skill

Skills are directories under `.claude/skills/<name>/` with a `SKILL.md` entry file (and any sibling files the skill needs — output templates, examples, workspace-local override stubs). The skill name becomes a slash-command in Claude Code (`/my-skill`) and Claude Code also auto-discovers skills by their frontmatter `description`.

### Shape of a skill

```
.claude/skills/my-skill/
  SKILL.md          # entry file — required
  template.md       # optional sibling — e.g. an output skeleton
```

`SKILL.md` starts with YAML frontmatter:

```markdown
---
name: my-skill
description: "One-line summary used for auto-discovery"
scope: workspace        # optional; "workspace" (default) or "repo"
---

# My Skill

## Behavior

Step-by-step instructions Claude Code follows when invoked. Reference
CLI commands with fenced code blocks:

\`\`\`
rubber-ducky page create task "..."
\`\`\`

## Output

What Claude should produce at the end.
```

There's no schema enforcement on the body — skills are prompts. But consistent structure (`Behavior` → `Output`) makes them readable and maintainable. The frontmatter `description` is required: it's what Claude Code shows in skill-discovery and what `rubber-ducky update` uses for diff summaries.

If a bundled skill links to repository docs, use a public `https://github.com/brandtam/rubber-ducky/blob/main/docs/...` URL instead of a relative `../../../docs/...` path. Bundled skills are copied into user vaults under `.claude/skills/<name>/`, where the source repo's `docs/` directory is not present.

### Bundled vs. developer-only skills

- **Bundled skills** ship to every user workspace via `init` and `rubber-ducky update`. They live as real markdown files under `src/skills/<name>/SKILL.md` and are loaded by `getBundledSkills()` in `src/lib/update.ts` (a directory walker — no code change needed when you add a skill, just drop the directory in).
- **Workspace vs. repo scope.** A skill's `scope` frontmatter field decides where it installs in the user's workspace. `workspace` (the default) lands at `<vault>/.claude/skills/<name>/` and applies everywhere — these are the productivity/memory skills (`/good-morning`, `/wrap-up`, `/query`, etc.). `repo` lands at `<vault>/repos/<repo>/.claude/skills/<name>/` for each repo the user has checked out under `repos/` — these are engineering skills (`/code-review`, …) that should only fire when you're actually working in a code repo. `getBundledRepoSkills(workspacePath)` in `src/lib/update.ts` handles the per-repo fan-out; skills without `repos/` cleanly degrade to zero installs.
- **Backend-specific skills** are installed only when the user configures a given backend. They're generated programmatically by `src/lib/templates.ts` (`generateBackendSkills()`) because their content varies with backend config (workspace IDs, project keys).
- **Developer-only skills** (like `/commit`, `/write-pr`, `/write-a-prd`) live at the repo root's `.claude/commands/` and are used by contributors working on rubber-ducky itself. They don't ship to user workspaces. (The repo's own developer skills haven't been migrated to the directory layout yet; the bundled set has.)

Where a new skill lands depends on its audience.

### When to use an agent vs. a skill

Agents (`.claude/agents/`) are specialized sub-processes with narrow tool allow-lists — use them when a task needs focused reasoning over a constrained tool surface (e.g., read-only queries, structured output). Skills invoke agents when appropriate. Don't wrap everything in an agent; the overhead isn't worth it for one-shot operations.

## Testing conventions

Tests live in `src/__tests__/` and use [vitest](https://vitest.dev/).

**Good tests check external behavior, not implementation details.** A CLI command's test should invoke the command and assert on stdout, file contents, or exit code — not on which helpers were called along the way.

### Test layout

- `<module>.test.ts` — unit tests for a lib module (pure functions, classes with injected dependencies).
- `<module>-cli.test.ts` — end-to-end CLI tests that spawn the compiled CLI and assert on output.

Examples to read for patterns:

- `asana-backend.test.ts` — backend tests with an injected fetch mock.
- `backend-cli.test.ts` — CLI tests for `backend list` and `backend check`.
- `configure-naming.test.ts` — interactive-prompt tests with a stubbed readline.
- `linter.test.ts` — wiki-state tests with an in-memory workspace fixture.

### Dependency injection for testability

Modules that touch the outside world accept their dependency via a parameter:

- `AsanaClient` takes a `fetch` injector.
- `JiraClient` takes a `fetch` injector.
- CLI commands that spawn subprocesses take an `exec` injector.

This pattern means tests never hit a real Asana/Jira server or shell out to `gh`.

### Running tests

```bash
npm test                    # run everything
npm test -- asana           # filter by name
npm run test:watch          # watch mode for TDD
npm run typecheck           # TS only, no runtime
```

The RGR loop (Red → Green → Refactor) works well here: write a failing test, make it pass with the simplest implementation, then refactor without changing behavior.

## Submitting a PR

1. **Branch from `main`** with a descriptive name:

   ```bash
   git checkout -b feature/linear-backend
   ```

2. **Keep commits atomic.** One commit = one reviewable change. The `/commit` skill generates structured messages from the current diff.

3. **Make sure tests and typecheck pass** before opening the PR:

   ```bash
   npm run typecheck && npm test
   ```

4. **Open the PR.** The `/write-pr` skill drafts a description from your branch diff — use it or write one manually with a Summary and Test plan section.

5. **Link to any related issues** with `Closes #NN` or `Fixes #NN` so they auto-close on merge.

## Where to look next

- [Architecture](./architecture.md) — the "why" behind rubber-ducky's design.
- [CLI reference](./cli-reference.md) — every user-facing command.
- [Skills reference](./skills-reference.md) — every bundled skill.
