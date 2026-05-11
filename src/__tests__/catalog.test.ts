import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import {
  refreshCatalog,
  loadCachedCatalog,
  getCatalogManifest,
} from "../lib/catalog.js";

interface FetchCall {
  url: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: { "Content-Type": "application/json" },
  });
}

function textResponse(text: string, status = 200): Response {
  return new Response(text, {
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: { "Content-Type": "text/plain" },
  });
}

function makeFetchStub(handler: (url: string) => Response | Promise<Response>): {
  fn: typeof fetch;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({ url });
    return handler(url);
  }) as typeof fetch;
  return { fn, calls };
}

const MERCURY_YAML = `name: mercury
display_name: Mercury
description: Business banking API
category: payments
spec_url: https://example.com/mercury.json
spec_format: json
openapi_version: "3.0"
tier: official
verified_date: "2026-05-06"
homepage: https://docs.mercury.com/reference
`;

const KAYAK_YAML = `name: kayak
display_name: Kayak
description: Flight aggregator.
category: other
tier: community
verified_date: "2026-04-11"
homepage: https://www.kayak.com
`;

const STRIPE_YAML = `name: stripe
display_name: Stripe
description: Payments.
category: payments
tier: official
homepage: https://stripe.com
`;

function dirListing(
  entries: Array<{ name: string; sha: string }>
): unknown {
  return entries.map((e) => ({
    name: e.name,
    path: `catalog/${e.name}`,
    sha: e.sha,
    type: "file",
    download_url: `https://raw.example.com/catalog/${e.name}`,
  }));
}

describe("refreshCatalog", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-catalog-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("writes catalog files and manifest on a clean refresh", async () => {
    const { fn } = makeFetchStub((url) => {
      if (url.includes("/contents/catalog")) {
        return jsonResponse(
          dirListing([
            { name: "mercury.yaml", sha: "merc-sha" },
            { name: "kayak.yaml", sha: "kay-sha" },
          ])
        );
      }
      if (url.includes("/commits/main")) {
        return jsonResponse({ sha: "abc123" });
      }
      if (url.endsWith("mercury.yaml")) return textResponse(MERCURY_YAML);
      if (url.endsWith("kayak.yaml")) return textResponse(KAYAK_YAML);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await refreshCatalog(tmpDir, { fetchImpl: fn });

    expect(result.status).toBe("ok");
    expect(result.fetched).toBe(2);
    expect(result.warnings).toEqual([]);
    expect(result.manifest?.commitSha).toBe("abc123");
    expect(result.manifest?.entries.map((e) => e.name).sort()).toEqual([
      "kayak",
      "mercury",
    ]);

    const cacheDir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    expect(fs.existsSync(path.join(cacheDir, "mercury.yaml"))).toBe(true);
    expect(fs.existsSync(path.join(cacheDir, "kayak.yaml"))).toBe(true);
    expect(fs.existsSync(path.join(cacheDir, "_manifest.json"))).toBe(true);
  });

  it("returns failed when the directory listing fails", async () => {
    const { fn } = makeFetchStub((url) => {
      if (url.includes("/contents/catalog")) {
        return new Response("rate limited", { status: 403, statusText: "Forbidden" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await refreshCatalog(tmpDir, { fetchImpl: fn });

    expect(result.status).toBe("failed");
    expect(result.fetched).toBe(0);
    expect(result.warnings[0]).toMatch(/403|Forbidden/);

    // Existing cache (none here) is preserved — no cache dir created.
    expect(fs.existsSync(path.join(tmpDir, ".rubber-ducky/pp-catalog"))).toBe(false);
  });

  it("preserves existing cache when directory listing fails", async () => {
    // Pre-populate cache
    const cacheDir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, "mercury.yaml"), MERCURY_YAML, "utf-8");

    const { fn } = makeFetchStub(() =>
      Promise.reject(new Error("network down"))
    );

    const result = await refreshCatalog(tmpDir, { fetchImpl: fn });

    expect(result.status).toBe("failed");
    expect(result.warnings[0]).toMatch(/network down/);

    // Cache file untouched
    expect(fs.readFileSync(path.join(cacheDir, "mercury.yaml"), "utf-8")).toBe(MERCURY_YAML);
  });

  it("commits partial results when some individual file fetches fail", async () => {
    const { fn } = makeFetchStub((url) => {
      if (url.includes("/contents/catalog")) {
        return jsonResponse(
          dirListing([
            { name: "mercury.yaml", sha: "merc" },
            { name: "kayak.yaml", sha: "kay" },
          ])
        );
      }
      if (url.includes("/commits/main")) {
        return jsonResponse({ sha: "abc123" });
      }
      if (url.endsWith("mercury.yaml")) return textResponse(MERCURY_YAML);
      if (url.endsWith("kayak.yaml")) {
        return new Response("server error", { status: 500, statusText: "Server Error" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await refreshCatalog(tmpDir, { fetchImpl: fn });

    expect(result.status).toBe("ok");
    expect(result.fetched).toBe(1);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings[0]).toMatch(/kayak\.yaml.*500/);
    expect(result.manifest?.entries.map((e) => e.name)).toEqual(["mercury"]);
  });

  it("prunes stale local entries that no longer exist upstream", async () => {
    // Seed cache with an entry that won't be in the new listing
    const cacheDir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, "stripe.yaml"), STRIPE_YAML, "utf-8");
    fs.writeFileSync(path.join(cacheDir, "mercury.yaml"), MERCURY_YAML, "utf-8");

    const { fn } = makeFetchStub((url) => {
      if (url.includes("/contents/catalog")) {
        // mercury still there; stripe removed upstream
        return jsonResponse(dirListing([{ name: "mercury.yaml", sha: "merc" }]));
      }
      if (url.includes("/commits/main")) {
        return jsonResponse({ sha: "abc" });
      }
      if (url.endsWith("mercury.yaml")) return textResponse(MERCURY_YAML);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await refreshCatalog(tmpDir, { fetchImpl: fn });

    expect(result.removed).toBe(1);
    expect(fs.existsSync(path.join(cacheDir, "stripe.yaml"))).toBe(false);
    expect(fs.existsSync(path.join(cacheDir, "mercury.yaml"))).toBe(true);
  });

  it("preserves cache when listing succeeds but every file download fails", async () => {
    // Seed cache with two entries the listing will still report
    const cacheDir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, "mercury.yaml"), MERCURY_YAML, "utf-8");
    fs.writeFileSync(path.join(cacheDir, "kayak.yaml"), KAYAK_YAML, "utf-8");

    // Pre-seed a manifest so we can prove it isn't clobbered
    const priorManifest = {
      fetchedAt: "2026-05-01T00:00:00.000Z",
      commitSha: "prior-sha",
      entries: [
        { name: "mercury", sha: "prior-merc" },
        { name: "kayak", sha: "prior-kay" },
      ],
    };
    fs.writeFileSync(
      path.join(cacheDir, "_manifest.json"),
      JSON.stringify(priorManifest, null, 2),
      "utf-8"
    );

    const { fn } = makeFetchStub((url) => {
      if (url.includes("/contents/catalog")) {
        return jsonResponse(
          dirListing([
            { name: "mercury.yaml", sha: "new-merc" },
            { name: "kayak.yaml", sha: "new-kay" },
          ])
        );
      }
      if (url.includes("/commits/main")) {
        return jsonResponse({ sha: "new-sha" });
      }
      // Every individual file download fails — the real-world transient case
      return new Response("upstream error", { status: 500, statusText: "Server Error" });
    });

    const result = await refreshCatalog(tmpDir, { fetchImpl: fn });

    expect(result.status).toBe("failed");
    expect(result.fetched).toBe(0);
    expect(result.removed).toBe(0);
    expect(result.warnings.length).toBeGreaterThan(0);

    // Cache files untouched — stale beats absent
    expect(fs.readFileSync(path.join(cacheDir, "mercury.yaml"), "utf-8")).toBe(MERCURY_YAML);
    expect(fs.readFileSync(path.join(cacheDir, "kayak.yaml"), "utf-8")).toBe(KAYAK_YAML);

    // Manifest preserved — the prior commit sha must still be readable
    const manifestOnDisk = JSON.parse(
      fs.readFileSync(path.join(cacheDir, "_manifest.json"), "utf-8")
    );
    expect(manifestOnDisk.commitSha).toBe("prior-sha");
    expect(manifestOnDisk.entries).toEqual(priorManifest.entries);

    // RefreshResult exposes the preserved manifest, not an empty one
    expect(result.manifest?.commitSha).toBe("prior-sha");
  });

  it("keeps a stale cached file when its download fails but it is still in the listing", async () => {
    // Seed cache with both files
    const cacheDir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, "mercury.yaml"), MERCURY_YAML, "utf-8");
    fs.writeFileSync(path.join(cacheDir, "kayak.yaml"), KAYAK_YAML, "utf-8");

    const FRESHER_MERCURY = MERCURY_YAML + "# refreshed\n";

    const { fn } = makeFetchStub((url) => {
      if (url.includes("/contents/catalog")) {
        return jsonResponse(
          dirListing([
            { name: "mercury.yaml", sha: "new-merc" },
            { name: "kayak.yaml", sha: "new-kay" },
          ])
        );
      }
      if (url.includes("/commits/main")) {
        return jsonResponse({ sha: "new-sha" });
      }
      if (url.endsWith("mercury.yaml")) return textResponse(FRESHER_MERCURY);
      if (url.endsWith("kayak.yaml")) {
        return new Response("server error", { status: 500, statusText: "Server Error" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await refreshCatalog(tmpDir, { fetchImpl: fn });

    expect(result.status).toBe("ok");
    expect(result.fetched).toBe(1);
    expect(result.removed).toBe(0);

    // mercury refreshed; kayak kept as stale local copy
    expect(fs.readFileSync(path.join(cacheDir, "mercury.yaml"), "utf-8")).toBe(FRESHER_MERCURY);
    expect(fs.readFileSync(path.join(cacheDir, "kayak.yaml"), "utf-8")).toBe(KAYAK_YAML);
  });

  it("tolerates commit-sha endpoint failure with null commitSha", async () => {
    const { fn } = makeFetchStub((url) => {
      if (url.includes("/contents/catalog")) {
        return jsonResponse(dirListing([{ name: "mercury.yaml", sha: "merc" }]));
      }
      if (url.includes("/commits/main")) {
        return new Response("rate limited", { status: 403, statusText: "Forbidden" });
      }
      if (url.endsWith("mercury.yaml")) return textResponse(MERCURY_YAML);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await refreshCatalog(tmpDir, { fetchImpl: fn });

    expect(result.status).toBe("ok");
    expect(result.fetched).toBe(1);
    expect(result.manifest?.commitSha).toBeNull();
  });
});

describe("loadCachedCatalog", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-catalog-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns empty when cache directory doesn't exist", () => {
    expect(loadCachedCatalog(tmpDir)).toEqual([]);
  });

  it("parses YAML files into CatalogEntry objects, sorted by name", () => {
    const dir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "mercury.yaml"), MERCURY_YAML, "utf-8");
    fs.writeFileSync(path.join(dir, "kayak.yaml"), KAYAK_YAML, "utf-8");

    const entries = loadCachedCatalog(tmpDir);
    expect(entries.map((e) => e.name)).toEqual(["kayak", "mercury"]);

    const mercury = entries.find((e) => e.name === "mercury");
    expect(mercury?.displayName).toBe("Mercury");
    expect(mercury?.category).toBe("payments");
    expect(mercury?.tier).toBe("official");
    expect(mercury?.specUrl).toBe("https://example.com/mercury.json");
  });

  it("skips malformed YAML silently", () => {
    const dir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "mercury.yaml"), MERCURY_YAML, "utf-8");
    fs.writeFileSync(path.join(dir, "broken.yaml"), ":\n  this: is: not: valid: yaml", "utf-8");

    const entries = loadCachedCatalog(tmpDir);
    expect(entries.map((e) => e.name)).toEqual(["mercury"]);
  });

  it("skips files without a name field", () => {
    const dir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "nameless.yaml"),
      "description: missing name field\ncategory: other\n",
      "utf-8"
    );

    expect(loadCachedCatalog(tmpDir)).toEqual([]);
  });

  it("parses well-formed mcp blocks into transport/orchestration/endpointTools", () => {
    const dir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "withmcp.yaml"),
      `name: withmcp
mcp:
  transport:
    - stdio
    - http
  orchestration: single-server
  endpoint_tools: list_endpoints
`,
      "utf-8"
    );

    const [entry] = loadCachedCatalog(tmpDir);
    expect(entry.mcp?.transport).toEqual(["stdio", "http"]);
    expect(entry.mcp?.orchestration).toBe("single-server");
    expect(entry.mcp?.endpointTools).toBe("list_endpoints");
  });

  it("strips a malformed mcp.transport (non-string elements) to undefined", () => {
    const dir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "bad-transport.yaml"),
      `name: bad-transport
mcp:
  transport:
    - stdio
    - 42
  orchestration: ok
`,
      "utf-8"
    );

    const [entry] = loadCachedCatalog(tmpDir);
    expect(entry.mcp?.transport).toBeUndefined();
    expect(entry.mcp?.orchestration).toBe("ok");
  });

  it("ignores _manifest.json", () => {
    const dir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "mercury.yaml"), MERCURY_YAML, "utf-8");
    fs.writeFileSync(path.join(dir, "_manifest.json"), "{}", "utf-8");

    const entries = loadCachedCatalog(tmpDir);
    expect(entries.map((e) => e.name)).toEqual(["mercury"]);
  });
});

describe("getCatalogManifest", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rubber-ducky-catalog-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns null when the manifest doesn't exist", () => {
    expect(getCatalogManifest(tmpDir)).toBeNull();
  });

  it("returns the manifest after a successful refresh", async () => {
    const { fn } = makeFetchStub((url) => {
      if (url.includes("/contents/catalog")) {
        return jsonResponse(dirListing([{ name: "mercury.yaml", sha: "merc" }]));
      }
      if (url.includes("/commits/main")) {
        return jsonResponse({ sha: "abc" });
      }
      if (url.endsWith("mercury.yaml")) return textResponse(MERCURY_YAML);
      throw new Error(`Unexpected: ${url}`);
    });

    await refreshCatalog(tmpDir, { fetchImpl: fn });
    const manifest = getCatalogManifest(tmpDir);
    expect(manifest).not.toBeNull();
    expect(manifest!.commitSha).toBe("abc");
    expect(manifest!.entries).toEqual([{ name: "mercury", sha: "merc" }]);
    expect(typeof manifest!.fetchedAt).toBe("string");
  });

  it("returns null for a malformed manifest file", () => {
    const dir = path.join(tmpDir, ".rubber-ducky/pp-catalog");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "_manifest.json"), "{ not valid json", "utf-8");
    expect(getCatalogManifest(tmpDir)).toBeNull();
  });
});
