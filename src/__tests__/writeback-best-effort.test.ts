import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { bestEffortAuditLog } from "../commands/writeback.js";

/**
 * Unit-test the round-3 fix: `bestEffortAuditLog` must never throw —
 * an audit-log write failure has to surface as a `warning` field on
 * the returned object plus a stderr line, so the calling verb can
 * continue down its success path rather than misreporting the remote
 * write as failed (which would invite a retry-duplicate).
 *
 * This is the same invariant `bestEffortFrontmatter` guarantees for
 * the wiki-frontmatter side; this test pins it for the audit-log side
 * after round 3's review flagged the inconsistency.
 */
describe("bestEffortAuditLog", () => {
  let stderrSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    stderrSpy.mockRestore();
  });

  it("returns the entry on success", () => {
    const result = bestEffortAuditLog(() => ({ entry: "audit ok" }), "ctx");
    expect(result.entry).toBe("audit ok");
    expect(result.warning).toBeUndefined();
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it("returns a warning instead of throwing when the inner write fails", () => {
    const result = bestEffortAuditLog(() => {
      throw new Error("EACCES: permission denied, open 'wiki/log.md'");
    }, "push https://x/123 succeeded");
    expect(result.entry).toBeUndefined();
    expect(result.warning).toMatch(/push https:\/\/x\/123 succeeded/);
    expect(result.warning).toMatch(/EACCES/);
    expect(result.warning).toMatch(/drift detection/);
  });

  it("emits a stderr warning on failure (so operators tailing the session see it)", () => {
    bestEffortAuditLog(() => {
      throw new Error("ENOSPC: disk full");
    }, "comment https://x/c posted");
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    const message = stderrSpy.mock.calls[0][0] as string;
    expect(message).toMatch(/warning:/);
    expect(message).toMatch(/ENOSPC/);
  });

  it("handles a non-Error throw value gracefully", () => {
    const result = bestEffortAuditLog(() => {
      throw "string-thrown-by-rogue-code";
    }, "ctx");
    expect(result.warning).toMatch(/unknown error/);
  });
});
