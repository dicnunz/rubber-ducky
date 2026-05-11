import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import {
  classifyDataSource,
  findGaps,
  getBinaryInfo,
  getCatalogInfo,
  getPpStatus,
  listCatalog,
  listLibrary,
  whereIs,
} from "../lib/pp.js";

function makeExecStub(handlers: Record<string, (args: string[]) => string>) {
  return (cmd: string, args: string[]): string => {
    const handler = handlers[cmd];
    if (!handler) {
      const err = new Error(`Unexpected exec: ${cmd}`);
      throw err;
    }
    return handler(args);
  };
}

function seedLibrary(libRoot: string, names: string[]): void {
  fs.mkdirSync(libRoot, { recursive: true });
  for (const name of names) {
    fs.mkdirSync(path.join(libRoot, name), { recursive: true });
  }
}

function seedProject(
  vaultRoot: string,
  slug: string,
  dataSources: string[]
): void {
  const projectsDir = path.join(vaultRoot, "wiki/projects");
  fs.mkdirSync(projectsDir, { recursive: true });
  const ds = dataSources.map((s) => `  - "${s}"`).join("\n");
  fs.writeFileSync(
    path.join(projectsDir, `${slug}.md`),
    `---\ntitle: ${slug}\ntype: project\ncreated: "2026-05-09"\ndata_sources:\n${ds}\n---\n\n## Description\n`,
    "utf-8"
  );
}

describe("classifyDataSource", () => {
  it("recognizes pp:<name>", () => {
    expect(classifyDataSource("pp:plaid")).toEqual({ kind: "pp", name: "plaid" });
  });

  it("recognizes sniff:<url>", () => {
    expect(classifyDataSource("sniff:https://www.redfin.com")).toEqual({
      kind: "sniff",
      name: "https://www.redfin.com",
    });
  });

  it("recognizes external:<name>", () => {
    expect(classifyDataSource("external:monarch")).toEqual({
      kind: "external",
      name: "monarch",
    });
  });

  it("recognizes wishlist:<name>", () => {
    expect(classifyDataSource("wishlist:401k-api")).toEqual({
      kind: "wishlist",
      name: "401k-api",
    });
  });

  it("recognizes cli:<name>", () => {
    expect(classifyDataSource("cli:gh")).toEqual({ kind: "cli", name: "gh" });
  });

  it("recognizes mcp:<name>", () => {
    expect(classifyDataSource("mcp:notion")).toEqual({ kind: "mcp", name: "notion" });
  });

  it("treats bare names as implicit pp: for legacy compatibility", () => {
    expect(classifyDataSource("mercury")).toEqual({ kind: "pp", name: "mercury" });
  });

  it("treats unknown prefixes as 'other' rather than guessing", () => {
    expect(classifyDataSource("weird-prefix:something")).toEqual({
      kind: "other",
      name: "weird-prefix:something",
    });
  });
});

describe("getBinaryInfo", () => {
  it("reports installed=true when --version succeeds", () => {
    const exec = makeExecStub({
      "printing-press": () => "printing-press 4.12.0",
      which: () => "/usr/local/bin/printing-press\n",
    });
    const info = getBinaryInfo({ execImpl: exec });
    expect(info.installed).toBe(true);
    expect(info.version).toBe("4.12.0");
    expect(info.path).toBe("/usr/local/bin/printing-press");
  });

  it("reports a clean installed=false when the binary isn't on PATH (ENOENT)", () => {
    const exec = makeExecStub({
      "printing-press": () => {
        const err = new Error("spawn printing-press ENOENT") as NodeJS.ErrnoException;
        err.code = "ENOENT";
        throw err;
      },
    });
    const info = getBinaryInfo({ execImpl: exec });
    expect(info.installed).toBe(false);
    expect(info.version).toBeUndefined();
    expect(info.path).toBeUndefined();
    expect(info.error).toBeUndefined();
  });

  it("surfaces stderr when the binary is on PATH but the version probe fails", () => {
    const exec = makeExecStub({
      "printing-press": () => {
        const err = new Error("Command failed") as Error & { stderr?: string };
        err.stderr = "dyld: Library not loaded: @rpath/libssl.3.dylib\n";
        throw err;
      },
    });
    const info = getBinaryInfo({ execImpl: exec });
    expect(info.installed).toBe(false);
    expect(info.error).toBe("dyld: Library not loaded: @rpath/libssl.3.dylib");
    expect(info.version).toBeUndefined();
  });

  it("falls back to the error message when no stderr is attached", () => {
    const exec = makeExecStub({
      "printing-press": () => {
        throw new Error("printing-press exited with status 137");
      },
    });
    const info = getBinaryInfo({ execImpl: exec });
    expect(info.installed).toBe(false);
    expect(info.error).toBe("printing-press exited with status 137");
  });

  it("tolerates `which` failing after a successful --version probe", () => {
    const exec = makeExecStub({
      "printing-press": () => "printing-press 4.12.0",
      which: () => {
        throw new Error("which failed");
      },
    });
    const info = getBinaryInfo({ execImpl: exec });
    expect(info.installed).toBe(true);
    expect(info.version).toBe("4.12.0");
    expect(info.path).toBeUndefined();
  });

  it("falls back to the trimmed line when no semver is present", () => {
    const exec = makeExecStub({
      "printing-press": () => "dev build",
      which: () => "",
    });
    const info = getBinaryInfo({ execImpl: exec });
    expect(info.version).toBe("build");
  });
});

describe("listLibrary", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-library-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns empty when the library doesn't exist", () => {
    expect(listLibrary({ libraryRoot: path.join(tmpDir, "nope") })).toEqual([]);
  });

  it("lists printed CLIs as sorted entries with derived binary names", () => {
    seedLibrary(tmpDir, ["stripe", "mercury", "twilio"]);
    const result = listLibrary({ libraryRoot: tmpDir });
    expect(result.map((e) => e.name)).toEqual(["mercury", "stripe", "twilio"]);
    expect(result[0]).toMatchObject({
      name: "mercury",
      cliBinaryName: "mercury-pp-cli",
      mcpBinaryName: "mercury-pp-mcp",
    });
    expect(result[0].path).toBe(path.join(tmpDir, "mercury"));
  });

  it("skips hidden directories and files", () => {
    seedLibrary(tmpDir, ["mercury", ".cache", ".git"]);
    fs.writeFileSync(path.join(tmpDir, "README.md"), "x", "utf-8");
    const result = listLibrary({ libraryRoot: tmpDir });
    expect(result.map((e) => e.name)).toEqual(["mercury"]);
  });
});

describe("whereIs", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-where-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("resolves to the install path when present", () => {
    seedLibrary(tmpDir, ["mercury"]);
    expect(whereIs("mercury", { libraryRoot: tmpDir })).toBe(path.join(tmpDir, "mercury"));
  });

  it("returns null when the name isn't installed", () => {
    expect(whereIs("mercury", { libraryRoot: tmpDir })).toBeNull();
  });

  it("returns null when a path of the same name is a file, not a directory", () => {
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "mercury"), "x", "utf-8");
    expect(whereIs("mercury", { libraryRoot: tmpDir })).toBeNull();
  });

  it("rejects names that try to escape the library root", () => {
    // Without the validation guard, `path.join(tmpDir, "../foo")` would
    // resolve to the parent dir — and if that exists, whereIs would happily
    // return it. The guard makes "I can only point inside the library" a
    // precondition, not an accident of input shape.
    fs.mkdirSync(path.join(tmpDir, "..", "escape-target"), { recursive: true });
    expect(whereIs("../escape-target", { libraryRoot: tmpDir })).toBeNull();
    expect(whereIs("../../tmp", { libraryRoot: tmpDir })).toBeNull();
  });

  it("rejects names with disallowed characters", () => {
    seedLibrary(tmpDir, ["mercury"]);
    expect(whereIs("Mercury", { libraryRoot: tmpDir })).toBeNull();
    expect(whereIs("mercury/inner", { libraryRoot: tmpDir })).toBeNull();
    expect(whereIs("merc ury", { libraryRoot: tmpDir })).toBeNull();
    expect(whereIs("", { libraryRoot: tmpDir })).toBeNull();
  });
});

describe("getCatalogInfo", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-catalog-info-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("reports zero entries when no manifest exists", () => {
    expect(getCatalogInfo(tmpDir)).toEqual({ entries: 0 });
  });

  it("reflects the manifest when present", () => {
    const manifestDir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(manifestDir, { recursive: true });
    const manifest = {
      fetchedAt: "2026-05-10T00:00:00Z",
      commitSha: "abc1234",
      entries: [
        { name: "mercury", sha: "m" },
        { name: "stripe", sha: "s" },
      ],
    };
    fs.writeFileSync(
      path.join(manifestDir, "_manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf-8"
    );
    expect(getCatalogInfo(tmpDir)).toEqual({
      entries: 2,
      fetchedAt: "2026-05-10T00:00:00Z",
      commitSha: "abc1234",
    });
  });
});

describe("getPpStatus", () => {
  let tmpDir: string;
  let libDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-status-test-"));
    libDir = path.join(tmpDir, "library");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("aggregates binary + library + catalog state", () => {
    seedLibrary(libDir, ["mercury"]);
    const exec = makeExecStub({
      "printing-press": () => "printing-press 4.12.0",
      which: () => "/usr/local/bin/printing-press",
    });
    const status = getPpStatus(tmpDir, { execImpl: exec, libraryRoot: libDir });
    expect(status.binary.installed).toBe(true);
    expect(status.library.count).toBe(1);
    expect(status.library.path).toBe(libDir);
    expect(status.catalog.entries).toBe(0);
  });
});

describe("findGaps", () => {
  let tmpDir: string;
  let libDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-gaps-test-"));
    libDir = path.join(tmpDir, "library");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns an empty report when there's no projects directory", () => {
    expect(findGaps(tmpDir, undefined, { libraryRoot: libDir })).toEqual({
      gaps: [],
      ignored: [],
    });
  });

  it("flags pp:<name> entries that aren't in the library", () => {
    seedProject(tmpDir, "personal-finances", ["pp:plaid", "pp:telegram", "external:monarch", "wishlist:401k"]);
    seedLibrary(libDir, []); // nothing installed

    const report = findGaps(tmpDir, "personal-finances", { libraryRoot: libDir });
    expect(report.gaps.map((g) => g.name).sort()).toEqual(["plaid", "telegram"]);
    expect(report.gaps[0]).toMatchObject({
      project: "personal-finances",
      name: "plaid",
      action: "Run /printing-press plaid",
    });
    expect(report.ignored.map((i) => i.source).sort()).toEqual([
      "external:monarch",
      "wishlist:401k",
    ]);
  });

  it("treats bare names as implicit pp: entries", () => {
    seedProject(tmpDir, "legacy-project", ["mercury"]);
    seedLibrary(libDir, []);
    const report = findGaps(tmpDir, "legacy-project", { libraryRoot: libDir });
    expect(report.gaps.map((g) => g.name)).toEqual(["mercury"]);
  });

  it("does not flag pp:<name> entries that are already installed", () => {
    seedProject(tmpDir, "personal-finances", ["pp:mercury", "pp:plaid"]);
    seedLibrary(libDir, ["mercury"]);
    const report = findGaps(tmpDir, "personal-finances", { libraryRoot: libDir });
    expect(report.gaps.map((g) => g.name)).toEqual(["plaid"]);
  });

  it("walks every project when no slug is provided", () => {
    seedProject(tmpDir, "a", ["pp:mercury"]);
    seedProject(tmpDir, "b", ["pp:stripe"]);
    seedLibrary(libDir, []);
    const report = findGaps(tmpDir, undefined, { libraryRoot: libDir });
    expect(report.gaps.map((g) => `${g.project}:${g.name}`).sort()).toEqual([
      "a:mercury",
      "b:stripe",
    ]);
  });

  it("returns empty when the named slug doesn't exist", () => {
    seedProject(tmpDir, "real", ["pp:mercury"]);
    seedLibrary(libDir, []);
    const report = findGaps(tmpDir, "nonexistent", { libraryRoot: libDir });
    expect(report.gaps).toEqual([]);
  });
});

describe("listCatalog", () => {
  let tmpDir: string;
  let libDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-listcatalog-test-"));
    libDir = path.join(tmpDir, "library");
    const catalogDir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(catalogDir, { recursive: true });
    fs.writeFileSync(
      path.join(catalogDir, "mercury.yaml"),
      `name: mercury\ndisplay_name: Mercury\ncategory: payments\ntier: official\n`,
      "utf-8"
    );
    fs.writeFileSync(
      path.join(catalogDir, "plaid.yaml"),
      `name: plaid\ndisplay_name: Plaid\ncategory: payments\ntier: community\n`,
      "utf-8"
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("annotates each catalog entry with installed status", () => {
    seedLibrary(libDir, ["mercury"]);
    const listing = listCatalog(tmpDir, { libraryRoot: libDir });
    const byName = Object.fromEntries(listing.map((e) => [e.name, e.installed]));
    expect(byName).toEqual({ mercury: true, plaid: false });
  });
});
