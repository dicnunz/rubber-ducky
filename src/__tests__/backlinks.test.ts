import { describe, it, expect } from "vitest";
import {
  postBacklinks,
  backlinkMarker,
  backlinkCommentText,
  findOtherBackendForBacklink,
  type BacklinkSide,
} from "../lib/backlinks.js";
import type {
  Backend,
  CommentResult,
  FindCommentResult,
  TaskPage,
} from "../lib/backend.js";

/**
 * Cross-backend backlink unit tests.
 *
 * These pin the contract issue #116 ratifies:
 * - both directions get a comment (Asana <-> Jira)
 * - the marker prevents duplicates on re-push
 * - one-sided pages don't trigger calls
 * - a failure on one side is captured as a warning, never thrown — the
 *   primary push has already succeeded by the time we get here
 */

function buildTaskPage(overrides: Partial<TaskPage> = {}): TaskPage {
  return {
    title: "Dark mode",
    ref: null,
    source: null,
    status: "backlog",
    priority: null,
    assignee: null,
    tags: [],
    created: "2026-01-01T00:00:00.000Z",
    updated: "2026-01-01T00:00:00.000Z",
    closed: null,
    pushed: null,
    due: null,
    jira_ref: null,
    asana_ref: null,
    gh_ref: null,
    jira_needed: null,
    asana_status_raw: null,
    jira_status_raw: null,
    jira_issue_type: null,
    comment_count: 0,
    description: "",
    comments: [],
    ...overrides,
  };
}

interface RecordedCall {
  backend: string;
  text: string;
}

interface StubOptions {
  /** Substrings the in-memory comment store should already contain (per backend). */
  preexistingMarkers?: string[];
  /** Comment URL to return on successful `comment()`. */
  commentUrl?: string;
  /** When set, `comment()` throws this error. */
  commentError?: Error;
  /** When set, `findCommentByMarker()` throws this error. */
  findError?: Error;
}

function stubBackend(name: string, options: StubOptions = {}): {
  backend: Backend;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const markers = new Set(options.preexistingMarkers ?? []);

  const backend: Backend = {
    name,
    capabilities: ["comment"],
    ingest: async () => {
      throw new Error(`stub ${name}: ingest not used`);
    },
    pull: async () => {
      throw new Error(`stub ${name}: pull not used`);
    },
    push: async () => {
      throw new Error(`stub ${name}: push not used`);
    },
    comment: async (_taskPage: TaskPage, text: string): Promise<CommentResult> => {
      if (options.commentError) throw options.commentError;
      calls.push({ backend: name, text });
      // Simulate the marker landing on the remote so subsequent finds hit.
      markers.add(text);
      return {
        success: true,
        commentUrl: options.commentUrl ?? `https://${name}.example/comment/1`,
      };
    },
    findCommentByMarker: async (
      _taskPage: TaskPage,
      marker: string,
    ): Promise<FindCommentResult> => {
      if (options.findError) throw options.findError;
      const hit = [...markers].some((c) => c.includes(marker));
      if (!hit) return { found: false };
      return {
        found: true,
        commentUrl: `https://${name}.example/existing-comment`,
      };
    },
    transition: async () => {
      throw new Error(`stub ${name}: transition not used`);
    },
  };

  return { backend, calls };
}

const ASANA_URL = "https://app.asana.com/0/proj/3585";
const JIRA_URL = "https://jira.example.com/browse/GEORGE-297";

describe("findOtherBackendForBacklink", () => {
  it("returns the Asana sibling when pushing to Jira on a page with asana_ref", () => {
    expect(
      findOtherBackendForBacklink("jira", {
        asana_ref: ASANA_URL,
        jira_ref: null,
      }),
    ).toEqual({
      other: { type: "asana", url: ASANA_URL },
      createdType: "jira",
    });
  });

  it("returns the Jira sibling when pushing to Asana on a page with jira_ref", () => {
    expect(
      findOtherBackendForBacklink("asana", {
        asana_ref: null,
        jira_ref: JIRA_URL,
      }),
    ).toEqual({
      other: { type: "jira", url: JIRA_URL },
      createdType: "asana",
    });
  });

  it("returns null when only one ref exists (the push that just stamped it has no sibling to link)", () => {
    // Asana push, no jira_ref yet — the AC's "only one ref at push
    // time" branch. No backlink attempt expected.
    expect(
      findOtherBackendForBacklink("asana", {
        asana_ref: null,
        jira_ref: null,
      }),
    ).toBeNull();
    expect(
      findOtherBackendForBacklink("jira", {
        asana_ref: null,
        jira_ref: null,
      }),
    ).toBeNull();
  });

  it("returns null for backends outside the Asana <-> Jira matrix (GitHub stays opt-out for now)", () => {
    expect(
      findOtherBackendForBacklink("github", {
        asana_ref: ASANA_URL,
        jira_ref: JIRA_URL,
      }),
    ).toBeNull();
  });
});

describe("backlinkMarker", () => {
  it("embeds the other side's URL so re-push reliably matches", () => {
    expect(backlinkMarker(JIRA_URL)).toBe(
      `rubber-ducky-backlink:${JIRA_URL}`,
    );
  });
});

describe("backlinkCommentText", () => {
  it("contains a human-readable line plus the marker on its own line", () => {
    const text = backlinkCommentText("Jira", JIRA_URL);
    expect(text).toContain(`Linked from Jira: ${JIRA_URL}`);
    expect(text).toContain(backlinkMarker(JIRA_URL));
  });
});

describe("postBacklinks", () => {
  it("posts comments on both sides when pushing Jira on a page with an existing Asana ref", async () => {
    const asana = stubBackend("asana");
    const jira = stubBackend("jira");

    const existing: BacklinkSide = {
      backend: asana.backend,
      label: "Asana",
      url: ASANA_URL,
    };
    const created: BacklinkSide = {
      backend: jira.backend,
      label: "Jira",
      url: JIRA_URL,
    };
    const taskPage = buildTaskPage({
      asana_ref: ASANA_URL,
      jira_ref: JIRA_URL,
    });

    const result = await postBacklinks({ existing, created, taskPage });

    expect(result.outcomes.map((o) => ({ side: o.side, status: o.status }))).toEqual([
      { side: "existing", status: "posted" },
      { side: "created", status: "posted" },
    ]);
    expect(result.warnings).toEqual([]);

    // Asana (existing) gets the Jira URL; Jira (created) gets the Asana URL.
    expect(asana.calls).toHaveLength(1);
    expect(asana.calls[0].text).toContain(`Linked from Jira: ${JIRA_URL}`);
    expect(asana.calls[0].text).toContain(backlinkMarker(JIRA_URL));

    expect(jira.calls).toHaveLength(1);
    expect(jira.calls[0].text).toContain(`Linked from Asana: ${ASANA_URL}`);
    expect(jira.calls[0].text).toContain(backlinkMarker(ASANA_URL));
  });

  it("posts the symmetric pair when pushing Asana on a page with an existing Jira ref", async () => {
    const jira = stubBackend("jira");
    const asana = stubBackend("asana");

    const existing: BacklinkSide = {
      backend: jira.backend,
      label: "Jira",
      url: JIRA_URL,
    };
    const created: BacklinkSide = {
      backend: asana.backend,
      label: "Asana",
      url: ASANA_URL,
    };
    const taskPage = buildTaskPage({
      jira_ref: JIRA_URL,
      asana_ref: ASANA_URL,
    });

    const result = await postBacklinks({ existing, created, taskPage });

    expect(result.outcomes.every((o) => o.status === "posted")).toBe(true);
    expect(jira.calls[0].text).toContain(`Linked from Asana: ${ASANA_URL}`);
    expect(asana.calls[0].text).toContain(`Linked from Jira: ${JIRA_URL}`);
  });

  it("skips both sides on re-push when the marker is already present (idempotent)", async () => {
    // Re-push means both backends already carry their backlink comment.
    const asana = stubBackend("asana", {
      preexistingMarkers: [`...prior comment... ${backlinkMarker(JIRA_URL)}`],
    });
    const jira = stubBackend("jira", {
      preexistingMarkers: [`...prior comment... ${backlinkMarker(ASANA_URL)}`],
    });

    const result = await postBacklinks({
      existing: { backend: asana.backend, label: "Asana", url: ASANA_URL },
      created: { backend: jira.backend, label: "Jira", url: JIRA_URL },
      taskPage: buildTaskPage({ asana_ref: ASANA_URL, jira_ref: JIRA_URL }),
    });

    expect(result.outcomes.map((o) => o.status)).toEqual(["skipped", "skipped"]);
    expect(result.warnings).toEqual([]);
    // The critical assertion: no second comment posted on either side.
    expect(asana.calls).toEqual([]);
    expect(jira.calls).toEqual([]);
  });

  it("captures one-side failure as a warning while still posting the other side", async () => {
    const asana = stubBackend("asana", {
      commentError: new Error("asana 500"),
    });
    const jira = stubBackend("jira");

    const result = await postBacklinks({
      existing: { backend: asana.backend, label: "Asana", url: ASANA_URL },
      created: { backend: jira.backend, label: "Jira", url: JIRA_URL },
      taskPage: buildTaskPage({ asana_ref: ASANA_URL, jira_ref: JIRA_URL }),
    });

    expect(result.outcomes[0]).toMatchObject({
      side: "existing",
      status: "failed",
    });
    expect(result.outcomes[0].error).toContain("asana 500");
    expect(result.outcomes[1]).toMatchObject({
      side: "created",
      status: "posted",
    });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("Asana");
    expect(result.warnings[0]).toContain("asana 500");
    // The created-side comment still went out — proves the failure
    // didn't short-circuit the partner write.
    expect(jira.calls).toHaveLength(1);
  });

  it("treats a findCommentByMarker failure as a side failure (does not silently post a duplicate)", async () => {
    const asana = stubBackend("asana", {
      findError: new Error("asana search 503"),
    });
    const jira = stubBackend("jira");

    const result = await postBacklinks({
      existing: { backend: asana.backend, label: "Asana", url: ASANA_URL },
      created: { backend: jira.backend, label: "Jira", url: JIRA_URL },
      taskPage: buildTaskPage({ asana_ref: ASANA_URL, jira_ref: JIRA_URL }),
    });

    expect(result.outcomes[0].status).toBe("failed");
    expect(result.outcomes[0].error).toContain("asana search 503");
    // No comment posted on Asana because we couldn't confirm the marker
    // wasn't already there — the alternative is duplicate backlinks
    // every retry, which is exactly what the marker check exists to prevent.
    expect(asana.calls).toEqual([]);
    expect(jira.calls).toHaveLength(1);
  });
});
