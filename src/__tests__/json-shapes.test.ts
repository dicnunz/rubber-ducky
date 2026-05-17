/**
 * Lib-level contract tests for every `*ToJson` shape function.
 *
 * Per-command response shapes live next to their source types in `lib/`.
 * These tests pin the on-the-wire contract — default `{count, sample}`
 * envelopes, full arrays under `--verbose`, and any per-command structural
 * invariants (e.g. update's mode-only fields, wiki search's limit/truncate
 * semantics) — without going through the Commander/CLI layer. New shape
 * functions should land alongside their tests here.
 */

import { describe, it, expect } from "vitest";
import { workspaceResultToJson, type WorkspaceResult } from "../lib/workspace.js";
import { scanResultToJson, type UpdateScanResult, type FileComparison } from "../lib/workspace-sync.js";
import { searchResultToJson, type SearchResult, type SearchMatch } from "../lib/wiki.js";
import {
  bulkIngestExitCode,
  bulkIngestHeadline,
  bulkIngestResultToJson,
  bulkIngestSeverity,
  type BulkIngestResult,
  type IngestResult,
} from "../lib/ingest-shared.js";
import { DEFAULT_SAMPLE_SIZE, ExitCode } from "../lib/output.js";

function fileComparison(
  relativePath: string,
  status: FileComparison["status"],
): FileComparison {
  return {
    relativePath,
    status,
    description: `desc-${relativePath}`,
    localContent: status === "new" ? null : `local-${relativePath}`,
    bundledContent: status === "deprecated" ? "" : `bundled-${relativePath}`,
    diff: status === "modified" ? `diff-${relativePath}` : null,
  };
}

describe("workspaceResultToJson", () => {
  const result: WorkspaceResult = {
    workspacePath: "/tmp/ws",
    filesCreated: Array.from({ length: 30 }, (_, i) => `file-${i}.md`),
    dirsCreated: Array.from({ length: 7 }, (_, i) => `dir-${i}`),
  };

  it("emits {count, sample} envelopes for both arrays by default", () => {
    const json = workspaceResultToJson(result, { verbose: false });
    expect(json.success).toBe(true);
    expect(json.workspacePath).toBe("/tmp/ws");
    expect(json.filesCreated).toMatchObject({ count: 30 });
    expect((json.filesCreated as { sample: string[] }).sample.length).toBe(DEFAULT_SAMPLE_SIZE);
    expect(json.dirsCreated).toMatchObject({ count: 7 });
  });

  it("emits the full arrays under --verbose", () => {
    const json = workspaceResultToJson(result, { verbose: true });
    expect(Array.isArray(json.filesCreated)).toBe(true);
    expect((json.filesCreated as string[]).length).toBe(30);
    expect(Array.isArray(json.dirsCreated)).toBe(true);
  });

  it("count + sample are always present together (even when array is empty)", () => {
    const empty: WorkspaceResult = { workspacePath: "/x", filesCreated: [], dirsCreated: [] };
    const json = workspaceResultToJson(empty, { verbose: false });
    expect(json.filesCreated).toEqual({ count: 0, sample: [] });
  });
});

describe("scanResultToJson", () => {
  const scan: UpdateScanResult = {
    comparisons: [
      fileComparison("a.md", "unchanged"),
      fileComparison("b.md", "modified"),
      fileComparison("c.md", "new"),
      fileComparison("d.md", "deprecated"),
    ],
    unchanged: [fileComparison("a.md", "unchanged")],
    modified: [fileComparison("b.md", "modified")],
    newFiles: [fileComparison("c.md", "new")],
    deprecated: [fileComparison("d.md", "deprecated")],
  };

  it("default returns counts + only the action-needed lists", () => {
    const json = scanResultToJson(scan, { verbose: false });
    expect(json.counts).toEqual({
      total: 4,
      unchanged: 1,
      modified: 1,
      newFiles: 1,
      deprecated: 1,
    });
    expect(json.modified.length).toBe(1);
    expect(json.newFiles.length).toBe(1);
    expect(json.deprecated.length).toBe(1);
    // Mode-discriminated: noisy lists are absent in default mode.
    expect(json.unchanged).toBeUndefined();
    expect(json.comparisons).toBeUndefined();
  });

  it("--verbose adds unchanged + comparisons", () => {
    const json = scanResultToJson(scan, { verbose: true });
    expect(json.unchanged).toBeDefined();
    expect(json.unchanged?.length).toBe(1);
    expect(json.comparisons).toBeDefined();
    expect(json.comparisons?.length).toBe(4);
  });

  it("modified entries carry diff; deprecated/new use the short shape", () => {
    const json = scanResultToJson(scan, { verbose: false });
    expect(json.modified[0].diff).toBe("diff-b.md");
    // Short shape doesn't have a diff field at all
    expect("diff" in json.newFiles[0]).toBe(false);
    expect("diff" in json.deprecated[0]).toBe(false);
  });
});

describe("searchResultToJson", () => {
  function match(relativePath: string): SearchMatch {
    return {
      relativePath,
      type: "task",
      frontmatter: { title: relativePath },
      matchingLines: [{ lineNumber: 1, text: "hit" }],
    };
  }

  const result: SearchResult = {
    query: "auth",
    matches: Array.from({ length: 12 }, (_, i) => match(`task-${i}.md`)),
    totalMatches: 12,
  };

  it("caps matches at limit and reports truncated", () => {
    const json = searchResultToJson(result, { verbose: false, limit: 10 });
    expect(json.totalMatches).toBe(12);
    expect(json.returnedMatches).toBe(10);
    expect(json.truncated).toBe(true);
    expect(json.matches.length).toBe(10);
  });

  it("--verbose returns every match regardless of limit", () => {
    const json = searchResultToJson(result, { verbose: true, limit: 1 });
    expect(json.returnedMatches).toBe(12);
    expect(json.truncated).toBe(false);
    expect(json.matches.length).toBe(12);
  });

  it("truncated is false when limit ≥ totalMatches", () => {
    const json = searchResultToJson(result, { verbose: false, limit: 50 });
    expect(json.truncated).toBe(false);
    expect(json.returnedMatches).toBe(12);
  });

  it("limit 0 returns no matches but reports total accurately", () => {
    const json = searchResultToJson(result, { verbose: false, limit: 0 });
    expect(json.totalMatches).toBe(12);
    expect(json.returnedMatches).toBe(0);
    expect(json.truncated).toBe(true);
    expect(json.matches).toEqual([]);
  });
});

describe("bulkIngestResultToJson", () => {
  function ingestResult(skipped: boolean): IngestResult {
    return { success: true, skipped, filePath: skipped ? undefined : `file-${Math.random()}.md` };
  }

  function erroredResult(message: string): IngestResult {
    return { success: false, skipped: false, error: message };
  }

  const result: BulkIngestResult = {
    ingested: 12,
    skipped: 2,
    errored: 0,
    results: [
      ...Array.from({ length: 12 }, () => ingestResult(false)),
      ...Array.from({ length: 2 }, () => ingestResult(true)),
    ],
  };

  it("emits {count, sample} envelope for results by default", () => {
    const json = bulkIngestResultToJson(result, { verbose: false });
    expect(json.success).toBe(true);
    expect(json.ingested).toBe(12);
    expect(json.skipped).toBe(2);
    expect(json.errored).toBe(0);
    expect(json.results).toMatchObject({ count: 14 });
    expect((json.results as { sample: IngestResult[] }).sample.length).toBe(DEFAULT_SAMPLE_SIZE);
    expect(json.errors).toMatchObject({ count: 0 });
  });

  it("--verbose returns the full results[] and errors[]", () => {
    const json = bulkIngestResultToJson(result, { verbose: true });
    expect(Array.isArray(json.results)).toBe(true);
    expect((json.results as IngestResult[]).length).toBe(14);
    expect(Array.isArray(json.errors)).toBe(true);
    expect((json.errors as IngestResult[]).length).toBe(0);
  });

  it("ingested + skipped + errored equals results.length", () => {
    const withErrors: BulkIngestResult = {
      ingested: 12,
      skipped: 2,
      errored: 3,
      results: [
        ...Array.from({ length: 12 }, () => ingestResult(false)),
        ...Array.from({ length: 2 }, () => ingestResult(true)),
        erroredResult("validation failed"),
        erroredResult("write failed"),
        erroredResult("dedup conflict"),
      ],
    };
    const json = bulkIngestResultToJson(withErrors, { verbose: true });
    expect(json.ingested + json.skipped + json.errored).toBe(
      (json.results as IngestResult[]).length
    );
    expect((json.errors as IngestResult[]).length).toBe(3);
    expect((json.errors as IngestResult[])[0].error).toBe("validation failed");
  });
});

describe("bulkIngestExitCode", () => {
  function r(overrides: Partial<BulkIngestResult>): BulkIngestResult {
    return { ingested: 0, skipped: 0, errored: 0, results: [], ...overrides };
  }

  it("returns Success when nothing errored", () => {
    expect(bulkIngestExitCode(r({ ingested: 10 }))).toBe(ExitCode.Success);
    expect(bulkIngestExitCode(r({ skipped: 5 }))).toBe(ExitCode.Success);
    expect(bulkIngestExitCode(r({ ingested: 10, skipped: 5 }))).toBe(ExitCode.Success);
    expect(bulkIngestExitCode(r({}))).toBe(ExitCode.Success);
  });

  it("returns ExternalError when any task errored, even with successes", () => {
    expect(bulkIngestExitCode(r({ errored: 1 }))).toBe(ExitCode.ExternalError);
    expect(bulkIngestExitCode(r({ ingested: 10, errored: 1 }))).toBe(ExitCode.ExternalError);
    expect(bulkIngestExitCode(r({ ingested: 10, skipped: 5, errored: 1 }))).toBe(
      ExitCode.ExternalError
    );
  });
});

describe("bulkIngestSeverity", () => {
  function r(overrides: Partial<BulkIngestResult>): BulkIngestResult {
    return { ingested: 0, skipped: 0, errored: 0, results: [], ...overrides };
  }

  it("returns success when nothing errored", () => {
    expect(bulkIngestSeverity(r({ ingested: 10 }))).toBe("success");
    expect(bulkIngestSeverity(r({ skipped: 5 }))).toBe("success");
    expect(bulkIngestSeverity(r({}))).toBe("success");
  });

  it("returns warn for partial failure (some ingested or skipped, some errored)", () => {
    expect(bulkIngestSeverity(r({ ingested: 10, errored: 1 }))).toBe("warn");
    expect(bulkIngestSeverity(r({ skipped: 5, errored: 1 }))).toBe("warn");
    expect(bulkIngestSeverity(r({ ingested: 10, skipped: 5, errored: 1 }))).toBe("warn");
  });

  it("returns error when every result errored", () => {
    expect(bulkIngestSeverity(r({ errored: 3 }))).toBe("error");
  });
});

describe("bulkIngestHeadline", () => {
  function r(overrides: Partial<BulkIngestResult>): BulkIngestResult {
    return { ingested: 0, skipped: 0, errored: 0, results: [], ...overrides };
  }

  it("uses the same sentence structure for every backend label", () => {
    const asana = bulkIngestHeadline("Asana tasks", r({ ingested: 12, skipped: 2 }));
    const jira = bulkIngestHeadline("Jira issues", r({ ingested: 12, skipped: 2 }));
    expect(asana).toBe("Bulk ingest Asana tasks: 12 ingested, 2 skipped");
    expect(jira).toBe("Bulk ingest Jira issues: 12 ingested, 2 skipped");
  });

  it("suppresses the errored segment when zero", () => {
    const headline = bulkIngestHeadline("Asana tasks", r({ ingested: 5 }));
    expect(headline).not.toContain("errored");
  });

  it("appends the errored segment when non-zero", () => {
    const headline = bulkIngestHeadline("Jira issues", r({ ingested: 10, errored: 3 }));
    expect(headline).toBe("Bulk ingest Jira issues: 10 ingested, 0 skipped, 3 errored");
  });

  it("applies the count formatter to every count", () => {
    const headline = bulkIngestHeadline(
      "Asana tasks",
      r({ ingested: 12, skipped: 2, errored: 1 }),
      (n) => `<${n}>`,
    );
    expect(headline).toBe("Bulk ingest Asana tasks: <12> ingested, <2> skipped, <1> errored");
  });
});
