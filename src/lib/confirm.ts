import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  loadSettings,
  resolveConfirmPolicy,
  type ConfirmPolicy,
} from "./settings.js";

/**
 * Regex that matches the canonical 128-bit hex token shape this module
 * issues. Exported so the CLI surface, tests, and the prune sweep share
 * one definition — drift here would either let malformed tokens through
 * the validator or wipe legitimate token files during pruning.
 */
export const TOKEN_PATTERN = /^[a-f0-9]{32}$/;

/**
 * Hybrid-confirmation primitives. Hard-action CLI commands (push, comment,
 * transition, link, release, new-ticket) are *CLI-enforced*: they require a
 * confirm-token to actually write. Without one they dry-run and exit
 * non-zero. The token is issued by `rubber-ducky confirm request`, which
 * checks `settings.confirm.<action>` and either prompts the user (preview)
 * or auto-issues (auto). This module is the storage and validation layer.
 *
 * Tokens are file-backed so the issuing process (the `confirm request`
 * invocation Claude calls first) can hand a token to the *separate*
 * write-action process Claude calls second. In-memory would not survive
 * the hop. Tokens are short-lived, single-use, and bound to a specific
 * action descriptor so a leaked `jira.comment` token cannot authorize a
 * `slack.send`.
 */

/**
 * Where tokens live on disk. Co-located with the existing transaction
 * sentinels (`.rubber-ducky/transactions/`) so vault gitignores already
 * exclude them.
 */
export const TOKEN_SUBDIR = path.join(".rubber-ducky", "confirm-tokens");

/**
 * Default token lifetime. A `request → consume` hop is sub-second in
 * practice; one minute is generous to a human typing the next command
 * while still narrow enough that an abandoned token cannot be replayed
 * minutes later. Override via the `RUBBER_DUCKY_CONFIRM_TTL_MS` env var
 * if a specific workflow needs a different window.
 */
export const TOKEN_TTL_MS = (() => {
  const raw = process.env.RUBBER_DUCKY_CONFIRM_TTL_MS;
  if (!raw) return 60_000;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 60_000;
  return parsed;
})();

/**
 * Per-vault session identity. A long random string written once into
 * `.rubber-ducky/session-id` when the first token is issued; subsequent
 * issue/consume calls record the id on the token and refuse to consume
 * a token whose id doesn't match.
 *
 * **What this defends against:**
 *   - Cross-vault accidents: a token file copied (intentionally or via a
 *     symlink mistake) into a different vault's token dir won't consume
 *     in that vault.
 *   - Post-vault-move replay: rotating the id (delete the file; the next
 *     `issueToken` reseeds) invalidates any tokens that were issued
 *     before the rotation.
 *
 * **What it does NOT defend against:**
 *   - A same-UID attacker on the same machine. If the attacker can read
 *     `.rubber-ducky/confirm-tokens/<token>.json` they can also read
 *     `.rubber-ducky/session-id`, so the bind adds nothing. The 60-second
 *     {@link TOKEN_TTL_MS} is the primary defense against same-UID replay.
 *   - A race between a legitimate issuance and a malicious consume on
 *     the same UID. The session-id matches in that window; nothing here
 *     stops it. Mitigation is process-level isolation, which is outside
 *     this module's contract.
 *
 * The id is intentionally vault-local rather than process-local: skill
 * flows are multi-process by design (one process per CLI invocation),
 * so process-level binding would defeat the legitimate use case.
 */
const SESSION_ID_FILE = path.join(".rubber-ducky", "session-id");

/**
 * On-disk shape of a confirm-token. The descriptor is recorded so the
 * consume step can refuse a token that was issued for a different action.
 * The `sessionId` field pins the token to the vault that issued it; the
 * consume path rejects tokens whose `sessionId` does not match the
 * vault's current id.
 */
export interface ConfirmTokenRecord {
  token: string;
  action: string;
  issuedAtMs: number;
  expiresAtMs: number;
  policy: ConfirmPolicy;
  sessionId: string;
}

export class ConfirmError extends Error {
  override readonly name = "ConfirmError";
  constructor(
    message: string,
    /**
     * Short tag for the failure mode — surfaced in JSON output and
     * branched on in tests. The CLI's exit-code map in `commands/confirm.ts`
     * is keyed by these tags, so consumers can branch on numeric exit
     * code without parsing strings.
     */
    readonly reason:
      | "missing"
      | "expired"
      | "action_mismatch"
      | "session_mismatch"
      | "malformed",
  ) {
    super(message);
  }
}

/**
 * Generate a fresh token, write its record to disk, and return both the
 * token string and the record. The caller (typically `confirm request`)
 * is responsible for emitting the token to stdout for the skill to capture.
 *
 * Token entropy is 128 bits — overkill for a vault-local store but cheap
 * and removes any temptation to weaken it later.
 */
export function issueToken(
  workspaceRoot: string,
  action: string,
  policy: ConfirmPolicy,
  now: Date = new Date(),
): ConfirmTokenRecord {
  if (!action || !action.trim()) {
    throw new ConfirmError(
      "Cannot issue a confirm-token without an action descriptor.",
      "malformed",
    );
  }

  const token = crypto.randomBytes(16).toString("hex");
  const issuedAtMs = now.getTime();
  const record: ConfirmTokenRecord = {
    token,
    action,
    issuedAtMs,
    expiresAtMs: issuedAtMs + TOKEN_TTL_MS,
    policy,
    sessionId: ensureSessionId(workspaceRoot),
  };

  const tokenFile = tokenPath(workspaceRoot, token);
  // Tight directory mode so a shared-machine attacker who can list other
  // users' files at least can't enumerate this vault's tokens. The 0o600
  // file mode is belt-and-suspenders for the same threat.
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true, mode: 0o700 });
  // Existing dir doesn't get re-chmodded by mkdirSync; enforce the mode
  // explicitly so an upgrade from a prior install with looser perms
  // tightens on the next issue.
  try { fs.chmodSync(path.dirname(tokenFile), 0o700); } catch { /* best-effort */ }
  fs.writeFileSync(tokenFile, JSON.stringify(record, null, 2), {
    encoding: "utf-8",
    mode: 0o600,
  });

  return record;
}

/**
 * Validate and consume a token in one call. On success the token file is
 * removed (single-use) and the record is returned. On any failure a
 * {@link ConfirmError} is thrown — the caller surfaces it via its normal
 * error-exit path so hard-action commands fail closed.
 *
 * The `expectedAction` parameter binds the token to the verb consuming it.
 * A `jira.comment` token presented to `transition` is rejected even if it
 * hasn't expired, so a stale or mis-routed token cannot escalate an
 * unconfirmed write into a confirmed one.
 */
export function consumeToken(
  workspaceRoot: string,
  token: string,
  expectedAction: string,
  now: Date = new Date(),
): ConfirmTokenRecord {
  // Empty token: caller forgot to pass --confirm-token entirely.
  if (!token) {
    throw new ConfirmError(
      "Confirm-token is required. Run `rubber-ducky confirm request` first.",
      "missing",
    );
  }
  // Wrong shape: distinct from missing — the caller passed *something*
  // but it can't possibly be one of our tokens. Exit code differs so
  // skills can tell the two failure modes apart.
  if (!TOKEN_PATTERN.test(token)) {
    throw new ConfirmError(
      `Confirm-token is malformed (expected 32 hex chars; got ${JSON.stringify(token)}).`,
      "malformed",
    );
  }
  const tokenFile = tokenPath(workspaceRoot, token);
  if (!fs.existsSync(tokenFile)) {
    throw new ConfirmError(
      "Confirm-token not found. It may have expired, been consumed already, or never been issued.",
      "missing",
    );
  }
  let raw: string;
  try {
    raw = fs.readFileSync(tokenFile, "utf-8");
  } catch (error) {
    throw new ConfirmError(
      `Unable to read confirm-token: ${error instanceof Error ? error.message : "unknown error"}`,
      "malformed",
    );
  }
  let record: ConfirmTokenRecord;
  try {
    record = JSON.parse(raw) as ConfirmTokenRecord;
  } catch {
    // Burn the unreadable file so a malformed token can't linger.
    safeUnlink(tokenFile);
    throw new ConfirmError(
      "Confirm-token file is malformed. Run `rubber-ducky confirm request` to issue a fresh one.",
      "malformed",
    );
  }
  if (record.token !== token) {
    safeUnlink(tokenFile);
    throw new ConfirmError(
      "Confirm-token content does not match its filename — file may have been tampered with.",
      "malformed",
    );
  }
  // Session binding — reject tokens whose recorded session id doesn't
  // match this vault's. Defends against cross-vault accidents and
  // post-rotation replay; see SESSION_ID_FILE's docstring for what this
  // does and does not protect against. Specifically, this is NOT a
  // defense against a same-UID attacker on the same machine — that
  // attacker reads the token file and the session-id file with the
  // same privilege.
  const currentSession = readSessionId(workspaceRoot);
  if (currentSession && record.sessionId && record.sessionId !== currentSession) {
    // Don't burn — the legitimate vault still needs the file.
    throw new ConfirmError(
      "Confirm-token was issued under a different workspace session and cannot be consumed here.",
      "session_mismatch",
    );
  }
  if (now.getTime() > record.expiresAtMs) {
    safeUnlink(tokenFile);
    throw new ConfirmError(
      "Confirm-token has expired. Run `rubber-ducky confirm request` to issue a fresh one.",
      "expired",
    );
  }
  if (record.action !== expectedAction) {
    // Don't burn it — the legitimate consumer for this token still needs
    // to be able to use it. The error message tells the operator they're
    // pointing the wrong action at it.
    throw new ConfirmError(
      `Confirm-token was issued for "${record.action}" but presented to "${expectedAction}". Tokens are action-bound.`,
      "action_mismatch",
    );
  }
  // Success: burn the token so it can't be replayed.
  safeUnlink(tokenFile);
  return record;
}

/**
 * Walk the token directory and remove any records past their expiry. Cheap
 * to call before each issue so the directory doesn't accumulate stale files
 * across long-running vault sessions.
 */
export function pruneExpired(
  workspaceRoot: string,
  now: Date = new Date(),
): number {
  const dir = path.join(workspaceRoot, TOKEN_SUBDIR);
  if (!fs.existsSync(dir)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(dir)) {
    // Only touch files that match the canonical `<32-hex>.json` shape we
    // issue. Leaving alien files alone matters if someone misconfigures a
    // path or another tool drops a file here — the prune sweep should
    // never silently destroy data we didn't create.
    if (!/^[a-f0-9]{32}\.json$/.test(entry)) continue;
    const filePath = path.join(dir, entry);
    try {
      const record = JSON.parse(fs.readFileSync(filePath, "utf-8")) as ConfirmTokenRecord;
      if (now.getTime() > record.expiresAtMs) {
        safeUnlink(filePath);
        removed += 1;
      }
    } catch {
      // File looks like one of ours by filename but isn't valid JSON —
      // burn it so a corrupted record can't linger across sweeps.
      safeUnlink(filePath);
      removed += 1;
    }
  }
  return removed;
}

/**
 * Read the policy for an action descriptor without issuing a token. Used by
 * `confirm request` to decide whether to short-circuit the prompt and by
 * doctor / help output to surface the effective policy to the user.
 */
export function policyFor(workspaceRoot: string, action: string): ConfirmPolicy {
  const settings = loadSettings(workspaceRoot);
  return resolveConfirmPolicy(settings, action);
}

function tokenPath(workspaceRoot: string, token: string): string {
  return path.join(workspaceRoot, TOKEN_SUBDIR, `${token}.json`);
}

/**
 * Read this vault's session id, returning `""` when none has been
 * established yet. Used by `consumeToken` to reject tokens carrying a
 * non-matching id — but only when *both* sides have one, so a vault that
 * pre-dates session binding doesn't fail closed on its own pre-existing
 * tokens. The first `issueToken` call seeds the file via `ensureSessionId`.
 */
function readSessionId(workspaceRoot: string): string {
  const file = path.join(workspaceRoot, SESSION_ID_FILE);
  if (!fs.existsSync(file)) return "";
  try {
    return fs.readFileSync(file, "utf-8").trim();
  } catch {
    return "";
  }
}

/**
 * Seed the session-id file lazily on first issuance. The id is 128 bits
 * of randomness, written with mode 0600 under `.rubber-ducky/` (already
 * gitignored). Idempotent: subsequent calls return the existing id.
 */
function ensureSessionId(workspaceRoot: string): string {
  const existing = readSessionId(workspaceRoot);
  if (existing) return existing;
  const id = crypto.randomBytes(16).toString("hex");
  const file = path.join(workspaceRoot, SESSION_ID_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${id}\n`, { encoding: "utf-8", mode: 0o600 });
  return id;
}

function safeUnlink(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // The file may have already been removed by a concurrent consumer; the
    // single-use invariant is what matters, not whether *we* did the unlink.
  }
}
