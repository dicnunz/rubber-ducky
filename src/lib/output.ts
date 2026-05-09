/**
 * Press-style CLI conventions for rubber-ducky's output.
 *
 * Goals (mirroring CLI Printing Press's agent-native conventions):
 *
 * 1. Auto-JSON on pipe — when stdout is not a TTY, emit JSON by default so
 *    downstream agents don't need a `--json` flag for every call. `--no-json`
 *    overrides this for the rare "I'm piping but want human text" case.
 * 2. `--compact` — in JSON mode, replace long array values with `{count: N}`
 *    placeholders so token spend stays bounded.
 * 3. Typed exit codes — see `ExitCode` below. Agents key on numeric codes
 *    instead of parsing error text.
 */

export interface OutputOptions {
  /** True if --json was set OR stdout is not a TTY (and --no-json wasn't given). */
  json: boolean;
  /** Pre-formatted human text, used when json is false. */
  humanReadable?: string;
  /** True if --compact was set. JSON output drops large nested arrays. */
  compact?: boolean;
  /** Test injection. Defaults to whatever caller chose for json. */
  isTTY?: boolean;
}

/**
 * Standard exit codes — keep in sync with docs/cli-reference.md "Conventions".
 *
 * 0 — success
 * 2 — invalid input (bad flags, missing args, malformed values)
 * 3 — not found (workspace, page, integration, file)
 * 4 — auth / credential error (env var missing, token rejected)
 * 5 — external service error (4xx/5xx from Asana/Jira/etc.)
 * 7 — state conflict (target exists, page already exists, double-init)
 *
 * Code 1 is reserved for unclassified errors (legacy behavior). Prefer one of
 * the typed codes above when the failure mode is recognizable.
 */
export const ExitCode = {
  Success: 0,
  Unclassified: 1,
  InvalidInput: 2,
  NotFound: 3,
  AuthError: 4,
  ExternalError: 5,
  StateConflict: 7,
} as const;
export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

/**
 * Format a result for stdout. In JSON mode, the data object is serialized;
 * if `compact` is true, large arrays are collapsed into `{count: N}` to
 * keep agent token spend bounded. In non-JSON mode, the human-readable
 * string is returned (falling back to pretty JSON if none was provided).
 */
export function formatOutput(data: unknown, options: OutputOptions): string {
  const useJson = options.json || options.isTTY === false;

  if (useJson) {
    const payload = options.compact ? compactify(data) : data;
    return JSON.stringify(payload, null, 2);
  }

  return options.humanReadable ?? JSON.stringify(data, null, 2);
}

/**
 * Threshold above which an array is collapsed in compact mode. Picked so
 * small lists (e.g., a 3-element backends array) survive untouched while
 * verbose lists (filesCreated with 30 entries) get summarized.
 */
const COMPACT_ARRAY_THRESHOLD = 5;

/**
 * Recursively rewrite a value for `--compact`:
 * - Arrays longer than COMPACT_ARRAY_THRESHOLD become { count, sample } where
 *   sample holds the first 3 entries.
 * - Strings longer than 200 chars become { length, preview } (preview = first
 *   100 chars).
 * - Objects are walked; primitives pass through untouched.
 */
function compactify(value: unknown): unknown {
  if (Array.isArray(value)) {
    if (value.length > COMPACT_ARRAY_THRESHOLD) {
      return {
        count: value.length,
        sample: value.slice(0, 3).map(compactify),
      };
    }
    return value.map(compactify);
  }

  if (typeof value === "string" && value.length > 200) {
    return { length: value.length, preview: value.slice(0, 100) };
  }

  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = compactify(v);
    }
    return out;
  }

  return value;
}

/**
 * Resolve global CLI flags to a single OutputOptions. Looks at:
 * - `--json` / `--no-json` (explicit override)
 * - `process.stdout.isTTY` (auto-JSON on pipe when --no-json not given)
 * - `--compact` (only meaningful in JSON mode)
 *
 * Use this from every command's action handler so behavior is uniform.
 */
export function resolveOutputOptions(
  globalOpts: Record<string, unknown>,
  humanReadable?: string
): OutputOptions {
  const explicitJson = globalOpts.json === true;
  const explicitNoJson = globalOpts.json === false; // commander sets to false when --no-json
  const isTTY = process.stdout.isTTY ?? true;

  // Auto-JSON on pipe unless the user explicitly said --no-json.
  const json = explicitJson || (!explicitNoJson && !isTTY);

  return {
    json,
    isTTY,
    compact: globalOpts.compact === true,
    humanReadable,
  };
}
