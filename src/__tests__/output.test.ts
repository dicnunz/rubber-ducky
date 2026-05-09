import { describe, it, expect } from "vitest";
import {
  ExitCode,
  formatOutput,
  resolveOutputOptions,
} from "../lib/output.js";

describe("ExitCode", () => {
  it("exposes the documented typed codes", () => {
    expect(ExitCode.Success).toBe(0);
    expect(ExitCode.Unclassified).toBe(1);
    expect(ExitCode.InvalidInput).toBe(2);
    expect(ExitCode.NotFound).toBe(3);
    expect(ExitCode.AuthError).toBe(4);
    expect(ExitCode.ExternalError).toBe(5);
    expect(ExitCode.StateConflict).toBe(7);
  });
});

describe("formatOutput", () => {
  it("returns JSON string when json flag is true", () => {
    const result = formatOutput({ success: true, data: "hello" }, { json: true });
    const parsed = JSON.parse(result);

    expect(parsed.success).toBe(true);
    expect(parsed.data).toBe("hello");
  });

  it("returns human-readable string when json flag is false", () => {
    const result = formatOutput(
      { success: true, message: "Done!" },
      { json: false, humanReadable: "Done!" }
    );

    expect(result).toBe("Done!");
    expect(() => JSON.parse(result)).toThrow();
  });

  it("returns JSON for non-TTY environments (auto-JSON on pipe)", () => {
    const result = formatOutput(
      { success: true },
      { json: false, isTTY: false }
    );
    const parsed = JSON.parse(result);

    expect(parsed.success).toBe(true);
  });

  it("returns human-readable for TTY when json is false", () => {
    const result = formatOutput(
      { success: true },
      { json: false, isTTY: true, humanReadable: "All good" }
    );

    expect(result).toBe("All good");
  });

  it("--compact collapses long arrays in JSON output", () => {
    const data = {
      ok: true,
      filesCreated: Array.from({ length: 30 }, (_, i) => `file-${i}.md`),
    };
    const result = formatOutput(data, { json: true, compact: true });
    const parsed = JSON.parse(result);
    expect(parsed.filesCreated).toHaveProperty("count", 30);
    expect(parsed.filesCreated).toHaveProperty("sample");
    expect(parsed.filesCreated.sample).toHaveLength(3);
  });

  it("--compact leaves short arrays untouched", () => {
    const data = { ok: true, backends: ["asana", "jira"] };
    const result = formatOutput(data, { json: true, compact: true });
    const parsed = JSON.parse(result);
    expect(parsed.backends).toEqual(["asana", "jira"]);
  });

  it("--compact summarizes long string values", () => {
    const data = { description: "x".repeat(500) };
    const result = formatOutput(data, { json: true, compact: true });
    const parsed = JSON.parse(result);
    expect(parsed.description).toEqual({
      length: 500,
      preview: "x".repeat(100),
    });
  });

  it("--compact recurses into nested objects", () => {
    const data = {
      result: {
        ok: true,
        files: Array.from({ length: 20 }, (_, i) => `f${i}`),
      },
    };
    const result = formatOutput(data, { json: true, compact: true });
    const parsed = JSON.parse(result);
    expect(parsed.result.files).toHaveProperty("count", 20);
  });
});

describe("resolveOutputOptions", () => {
  it("explicit --json wins over TTY autodetect", () => {
    const opts = resolveOutputOptions({ json: true });
    expect(opts.json).toBe(true);
  });

  it("explicit --no-json wins over non-TTY pipe", () => {
    // Commander sets json: false when --no-json is given.
    const opts = resolveOutputOptions({ json: false });
    expect(opts.json).toBe(false);
  });

  it("propagates --compact", () => {
    const opts = resolveOutputOptions({ json: true, compact: true });
    expect(opts.compact).toBe(true);
  });

  it("compact defaults to false when not set", () => {
    const opts = resolveOutputOptions({ json: true });
    expect(opts.compact).toBe(false);
  });
});
