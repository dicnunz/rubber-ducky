/**
 * Cross-backend backlink posting.
 *
 * When `push` creates a new backend item from a wiki page that already
 * carries a ref for a different backend, both sides should learn about
 * the other so anyone working from inside Asana or Jira (without the
 * wiki in front of them) can navigate to the sibling ticket.
 *
 * Mechanism: a `backend.comment()` on each side, gated by
 * `backend.findCommentByMarker()` so re-running push on the same page
 * never duplicates the comment.
 *
 * Best-effort by contract: a failure here must NOT roll back the
 * caller's success path — the primary ticket creation already
 * succeeded, and reporting failure would invite a duplicate-push retry
 * (the exact failure mode the duplicate-push guard exists to prevent).
 * Errors are captured as warning strings the caller surfaces to stderr
 * / JSON output.
 */

import type { Backend, TaskPage } from "./backend.js";

/** A configured backend together with the URL we'd link to on its side. */
export interface BacklinkSide {
  /** Backend instance — must support `comment` and `findCommentByMarker`. */
  backend: Backend;
  /** Human-facing system label used in the comment text (e.g. "Asana", "Jira"). */
  label: string;
  /** Public URL of the item on this side — what the OTHER side will link to. */
  url: string;
}

export interface PostBacklinksOptions {
  /** The side whose ticket already existed before this push. */
  existing: BacklinkSide;
  /** The side that was just created by the push. */
  created: BacklinkSide;
  /**
   * TaskPage carrying refs for BOTH sides. `existing.backend.comment` and
   * `created.backend.comment` both read their target from the matching
   * `<backend>_ref` field on this page, so callers must ensure the
   * created-side ref is stamped before calling — typically by passing a
   * shallow-merged TaskPage with the new URL filled in.
   */
  taskPage: TaskPage;
}

export interface BacklinkOutcome {
  /** Which side this outcome describes (the side the comment was posted ON). */
  side: "existing" | "created";
  /** "posted" = new comment; "skipped" = already present; "failed" = error. */
  status: "posted" | "skipped" | "failed";
  /** Set when `status === "posted"` or `"skipped"` — URL of the comment / item. */
  commentUrl?: string;
  /** Set when `status === "failed"`. Human-readable error message. */
  error?: string;
}

export interface PostBacklinksResult {
  outcomes: BacklinkOutcome[];
  /**
   * One warning string per failed outcome, formatted for stderr / JSON
   * surfacing by the caller. Empty when both sides succeeded or skipped.
   */
  warnings: string[];
}

/**
 * Build the idempotency marker for a backlink comment. The other-side
 * URL uniquely identifies the link, so re-running push on the same page
 * (which produces the same URL) reliably matches the existing comment
 * via substring search inside `findCommentByMarker`.
 */
export function backlinkMarker(otherUrl: string): string {
  return `rubber-ducky-backlink:${otherUrl}`;
}

/** One side of the Asana <-> Jira pair, identified by backend type and item URL. */
export interface BacklinkPeer {
  type: "asana" | "jira";
  url: string;
}

/**
 * Decide whether a freshly-completed push has a sibling backend ref
 * worth linking to. Returns both sides as narrowed `("asana" | "jira")`
 * peers, or null when the page only carries the just-pushed ref — the
 * "only one ref at push time" branch of the acceptance criteria, where
 * no backlink is attempted at all.
 *
 * Returning `createdType` as a narrowed union (not the caller's
 * `string`) lets the call site skip its own type-narrowing guard: if
 * the result is non-null, both sides are known to be in the
 * Asana/Jira matrix.
 *
 * Scope is deliberately Asana <-> Jira: those are the two backends the
 * issue calls out, and both implement `comment` + `findCommentByMarker`
 * with the marker-substring search the idempotency rule depends on.
 * GitHub stays out of the matrix until we have a per-backend
 * configuration story for it.
 */
export function findOtherBackendForBacklink(
  createdBackend: string,
  taskPage: Pick<TaskPage, "asana_ref" | "jira_ref">,
): { other: BacklinkPeer; createdType: "asana" | "jira" } | null {
  if (createdBackend === "jira" && taskPage.asana_ref) {
    return {
      other: { type: "asana", url: taskPage.asana_ref },
      createdType: "jira",
    };
  }
  if (createdBackend === "asana" && taskPage.jira_ref) {
    return {
      other: { type: "jira", url: taskPage.jira_ref },
      createdType: "asana",
    };
  }
  return null;
}

/**
 * Compose the backlink comment body. Minimal emoji policy matches the
 * rest of the codebase; the marker lives on its own line as plain text
 * so any future viewer (or `findCommentByMarker`) can spot it without
 * HTML-comment rendering quirks across Asana / Jira.
 */
export function backlinkCommentText(otherLabel: string, otherUrl: string): string {
  return `Linked from ${otherLabel}: ${otherUrl}\n\n${backlinkMarker(otherUrl)}`;
}

/**
 * Post a backlink comment on a single side, skipping if the marker is
 * already present. Returns a structured outcome rather than throwing —
 * the caller aggregates outcomes from both sides and reports warnings.
 */
async function postOneSide(
  side: BacklinkSide,
  other: BacklinkSide,
  taskPage: TaskPage,
  which: "existing" | "created",
): Promise<BacklinkOutcome> {
  try {
    const marker = backlinkMarker(other.url);
    const existing = await side.backend.findCommentByMarker(taskPage, marker);
    if (existing.found) {
      return {
        side: which,
        status: "skipped",
        ...(existing.commentUrl ? { commentUrl: existing.commentUrl } : {}),
      };
    }

    const text = backlinkCommentText(other.label, other.url);
    const result = await side.backend.comment(taskPage, text);
    return {
      side: which,
      status: "posted",
      commentUrl: result.commentUrl,
    };
  } catch (error) {
    return {
      side: which,
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Post mutual backlink comments between two backend items. Both sides
 * are attempted independently — a failure on one does not short-circuit
 * the other. Idempotent via marker lookup.
 */
export async function postBacklinks(
  options: PostBacklinksOptions,
): Promise<PostBacklinksResult> {
  const outcomes: BacklinkOutcome[] = [];

  outcomes.push(
    await postOneSide(options.existing, options.created, options.taskPage, "existing"),
  );
  outcomes.push(
    await postOneSide(options.created, options.existing, options.taskPage, "created"),
  );

  const warnings: string[] = [];
  for (const outcome of outcomes) {
    if (outcome.status === "failed") {
      const label =
        outcome.side === "existing" ? options.existing.label : options.created.label;
      warnings.push(
        `Backlink comment to ${label} failed: ${outcome.error}. ` +
          `The primary push succeeded; rerun push to retry the backlink (the marker check makes the retry safe).`,
      );
    }
  }

  return { outcomes, warnings };
}
