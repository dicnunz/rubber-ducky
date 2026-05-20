/**
 * Shared helpers for computing {@link PullDelta} arrays from a wiki
 * {@link TaskPage} compared against a freshly-fetched backend snapshot.
 *
 * Both the Asana and Jira backend `pull()` implementations call
 * {@link computePullDeltas} so the eight pullable fields stay defined in
 * exactly one place. Adding a ninth field starts here, not in two backend
 * files that drifted apart.
 *
 * Description drift (issue #111, Q10) is detected via length + hash, never
 * via the full string — the `--dry-run` JSON envelope must not leak the
 * description body to consumers.
 */

import { createHash } from "node:crypto";
import type { PullableField, PullDelta, TaskPage } from "./backend.js";

/**
 * The eight pullable fields, in the order the CLI surfaces them. Kept as a
 * tuple so `for (const field of PULLABLE_FIELDS)` is exhaustive at the
 * type level — TypeScript will flag any new {@link PullableField} that
 * isn't added here.
 */
export const PULLABLE_FIELDS: readonly PullableField[] = [
  "status",
  "asana_status_raw",
  "jira_status_raw",
  "assignee",
  "due",
  "priority",
  "closed",
  "comment_count",
];

/**
 * Compute the typed pairwise deltas between a wiki page and a freshly-
 * pulled backend snapshot. Description drift is appended as the special
 * `{length, hash}` envelope when the two descriptions differ.
 */
export function computePullDeltas(
  current: TaskPage,
  fresh: TaskPage,
): PullDelta[] {
  const deltas: PullDelta[] = [];

  for (const field of PULLABLE_FIELDS) {
    const before = current[field] as string | number | null;
    const after = fresh[field] as string | number | null;
    if (before !== after) {
      deltas.push({ field, before, after });
    }
  }

  if (current.description !== fresh.description) {
    deltas.push({
      field: "description",
      before: descriptionEnvelope(current.description),
      after: descriptionEnvelope(fresh.description),
    });
  }

  return deltas;
}

/**
 * Format a delta as the `"<field>: <before> → <after>"` line used in
 * `PullResult.changes` and the wiki activity-log entry. Description deltas
 * collapse to `"description: drifted (length 123 → 456)"` so the log line
 * stays short and never embeds the full text.
 */
export function formatDelta(delta: PullDelta): string {
  if (delta.field === "description") {
    return (
      `description: drifted (length ${delta.before.length} → ` +
      `${delta.after.length})`
    );
  }
  const before = renderScalar(delta.before);
  const after = renderScalar(delta.after);
  return `${delta.field}: ${before} → ${after}`;
}

/**
 * Compact label for an activity-log line — just the field name, joined
 * with commas: `(status, assignee, comment_count)`. Description drift
 * shows up as `description-drift` so the entry is grep-friendly without
 * spilling content.
 */
export function changedFieldLabels(deltas: PullDelta[]): string[] {
  return deltas.map((d) =>
    d.field === "description" ? "description-drift" : d.field,
  );
}

function renderScalar(value: string | number | null): string {
  if (value === null) return "null";
  return String(value);
}

function descriptionEnvelope(text: string): { length: number; hash: string } {
  return {
    length: text.length,
    // Short hash (8 hex chars from sha-256) is enough for "did the body
    // change" — full hash would just make logs noisier.
    hash: createHash("sha256").update(text).digest("hex").slice(0, 8),
  };
}
