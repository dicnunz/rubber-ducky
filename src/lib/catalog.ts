import * as fs from "node:fs";
import * as path from "node:path";
import { parse as yamlParse } from "yaml";

const CATALOG_API_URL =
  "https://api.github.com/repos/mvanhorn/cli-printing-press/contents/catalog";
const CATALOG_REF_API_URL =
  "https://api.github.com/repos/mvanhorn/cli-printing-press/commits/main";
const CACHE_RELATIVE_DIR = ".rubber-ducky/pp-catalog";
const MANIFEST_FILENAME = "_manifest.json";
const FETCH_CONCURRENCY = 5;

/**
 * Shape of a Printing Press catalog entry, derived from the YAML files under
 * https://github.com/mvanhorn/cli-printing-press/tree/main/catalog.
 *
 * Only `name` is strictly guaranteed; everything else is best-effort. The
 * `/add-data-source` skill treats the catalog as advisory data — missing or
 * malformed fields degrade gracefully rather than failing the skill.
 */
export interface CatalogEntry {
  name: string;
  displayName?: string;
  description?: string;
  category?: string;
  tier?: "official" | "community" | string;
  homepage?: string;
  specUrl?: string;
  specFormat?: string;
  openapiVersion?: string;
  verifiedDate?: string;
  notes?: string;
  mcp?: { transport?: string[]; orchestration?: string; endpointTools?: string };
  wrapperLibraries?: Array<Record<string, unknown>>;
  knownAlternatives?: Array<Record<string, unknown>>;
  /** Raw parsed YAML data, in case a consumer wants something we haven't lifted yet. */
  raw: Record<string, unknown>;
}

export interface CatalogManifestEntry {
  name: string;
  sha: string;
}

export interface CatalogManifest {
  fetchedAt: string;
  commitSha: string | null;
  entries: CatalogManifestEntry[];
}

export interface RefreshResult {
  status: "ok" | "failed";
  fetched: number;
  removed: number;
  warnings: string[];
  manifest: CatalogManifest | null;
}

export interface RefreshOptions {
  /** Override for testing — defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
}

interface GitHubDirEntry {
  name: string;
  path: string;
  sha: string;
  type: "file" | "dir";
  download_url: string | null;
}

function catalogDir(vaultRoot: string): string {
  return path.join(vaultRoot, CACHE_RELATIVE_DIR);
}

function manifestPath(vaultRoot: string): string {
  return path.join(catalogDir(vaultRoot), MANIFEST_FILENAME);
}

/**
 * Read the cached manifest if present. Returns null when the cache hasn't
 * been initialized or the manifest can't be parsed.
 */
export function getCatalogManifest(vaultRoot: string): CatalogManifest | null {
  const file = manifestPath(vaultRoot);
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
    if (typeof parsed === "object" && parsed && Array.isArray(parsed.entries)) {
      return parsed as CatalogManifest;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Load and parse every catalog YAML file in the local cache. Returns an
 * empty array when the cache is missing or empty. Per-file parse failures
 * are skipped silently — the assumption is that the manifest is the
 * authoritative listing and a corrupt file just means one fewer suggestion.
 */
export function loadCachedCatalog(vaultRoot: string): CatalogEntry[] {
  const dir = catalogDir(vaultRoot);
  if (!fs.existsSync(dir)) return [];

  const entries: CatalogEntry[] = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".yaml")) continue;
    const fullPath = path.join(dir, file);
    let content: string;
    try {
      content = fs.readFileSync(fullPath, "utf-8");
    } catch {
      continue;
    }
    const parsed = parseCatalogYaml(content);
    if (parsed) entries.push(parsed);
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries;
}

function parseCatalogYaml(content: string): CatalogEntry | null {
  let raw: unknown;
  try {
    raw = yamlParse(content);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== "string" || obj.name.length === 0) return null;

  return {
    name: obj.name,
    displayName: typeof obj.display_name === "string" ? obj.display_name : undefined,
    description: typeof obj.description === "string" ? obj.description : undefined,
    category: typeof obj.category === "string" ? obj.category : undefined,
    tier: typeof obj.tier === "string" ? obj.tier : undefined,
    homepage: typeof obj.homepage === "string" ? obj.homepage : undefined,
    specUrl: typeof obj.spec_url === "string" ? obj.spec_url : undefined,
    specFormat: typeof obj.spec_format === "string" ? obj.spec_format : undefined,
    openapiVersion:
      typeof obj.openapi_version === "string" ? obj.openapi_version : undefined,
    verifiedDate: typeof obj.verified_date === "string" ? obj.verified_date : undefined,
    notes: typeof obj.notes === "string" ? obj.notes : undefined,
    mcp: parseMcp(obj.mcp),
    wrapperLibraries: Array.isArray(obj.wrapper_libraries)
      ? (obj.wrapper_libraries as Array<Record<string, unknown>>)
      : undefined,
    knownAlternatives: Array.isArray(obj.known_alternatives)
      ? (obj.known_alternatives as Array<Record<string, unknown>>)
      : undefined,
    raw: obj,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMcp(value: unknown): CatalogEntry["mcp"] {
  if (!isRecord(value)) return undefined;
  const transportRaw = value.transport;
  const transport =
    Array.isArray(transportRaw) && transportRaw.every((x) => typeof x === "string")
      ? (transportRaw as string[])
      : undefined;
  const orchestration =
    typeof value.orchestration === "string" ? value.orchestration : undefined;
  const endpointTools =
    typeof value.endpoint_tools === "string" ? value.endpoint_tools : undefined;
  return { transport, orchestration, endpointTools };
}

/**
 * Fetch the latest Printing Press catalog from GitHub and write it into
 * the vault's local cache directory.
 *
 * Network failures are soft — the existing cache (if any) is preserved and
 * a warning is surfaced via the returned `RefreshResult`. Callers can
 * decide whether to treat a soft failure as user-visible.
 */
export async function refreshCatalog(
  vaultRoot: string,
  options?: RefreshOptions
): Promise<RefreshResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const warnings: string[] = [];

  let listing: GitHubDirEntry[];
  try {
    const res = await fetchImpl(CATALOG_API_URL, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) {
      warnings.push(
        `GitHub returned ${res.status} ${res.statusText} when listing catalog directory`
      );
      return { status: "failed", fetched: 0, removed: 0, warnings, manifest: getCatalogManifest(vaultRoot) };
    }
    const data = await res.json();
    if (!Array.isArray(data)) {
      warnings.push("Unexpected response shape from GitHub directory listing");
      return { status: "failed", fetched: 0, removed: 0, warnings, manifest: getCatalogManifest(vaultRoot) };
    }
    listing = data as GitHubDirEntry[];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`Network error listing catalog: ${message}`);
    return { status: "failed", fetched: 0, removed: 0, warnings, manifest: getCatalogManifest(vaultRoot) };
  }

  const yamlEntries = listing.filter(
    (e) => e.type === "file" && e.name.endsWith(".yaml") && e.name !== "_manifest.json"
  );

  // Resolve a commit sha for the manifest. Best-effort; falls back to null
  // when the commits endpoint is unreachable or rate-limited.
  let commitSha: string | null = null;
  try {
    const res = await fetchImpl(CATALOG_REF_API_URL, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (res.ok) {
      const data = (await res.json()) as { sha?: unknown };
      if (typeof data.sha === "string") commitSha = data.sha;
    }
  } catch {
    /* tolerated — commit sha is informational */
  }

  const dir = catalogDir(vaultRoot);
  fs.mkdirSync(dir, { recursive: true });

  // Fetch files with bounded concurrency. Each succeeded file is written
  // atomically (write to .tmp then rename) so a partial cache can never
  // be observed as if it were complete.
  const contents = new Map<string, string>();
  const fetched: GitHubDirEntry[] = [];

  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < yamlEntries.length) {
      const idx = cursor++;
      const entry = yamlEntries[idx];
      if (!entry.download_url) {
        warnings.push(`No download_url for ${entry.name} — skipped`);
        continue;
      }
      try {
        const res = await fetchImpl(entry.download_url);
        if (!res.ok) {
          warnings.push(`${entry.name}: HTTP ${res.status}`);
          continue;
        }
        const text = await res.text();
        contents.set(entry.name, text);
        fetched.push(entry);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warnings.push(`${entry.name}: ${message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: FETCH_CONCURRENCY }, worker));

  for (const [name, content] of contents.entries()) {
    const finalPath = path.join(dir, name);
    const tmpPath = `${finalPath}.tmp`;
    fs.writeFileSync(tmpPath, content, "utf-8");
    fs.renameSync(tmpPath, finalPath);
  }

  // Prune files no longer present upstream so the cache doesn't accumulate
  // dead entries. Authority is the upstream listing (yamlEntries), not the
  // fetched set — a download failure for a still-extant upstream file must
  // leave the stale local copy in place. Otherwise a transient 5xx during
  // file downloads would wipe the cache even though upstream still has the
  // entry.
  const upstreamNames = new Set(yamlEntries.map((e) => e.name));
  let removed = 0;
  for (const existing of fs.readdirSync(dir)) {
    if (existing === MANIFEST_FILENAME) continue;
    if (!existing.endsWith(".yaml")) continue;
    if (!upstreamNames.has(existing)) {
      try {
        fs.unlinkSync(path.join(dir, existing));
        removed++;
      } catch {
        /* best-effort cleanup */
      }
    }
  }

  const status: RefreshResult["status"] =
    warnings.length > 0 && fetched.length === 0 ? "failed" : "ok";

  // On a full failure (listing succeeded but no files downloaded) preserve
  // the previous manifest. Overwriting it with an empty entries list would
  // destroy the record of what the cache used to contain.
  if (status === "failed") {
    return {
      status,
      fetched: fetched.length,
      removed,
      warnings,
      manifest: getCatalogManifest(vaultRoot),
    };
  }

  const manifest: CatalogManifest = {
    fetchedAt: new Date().toISOString(),
    commitSha,
    entries: fetched.map((e) => ({ name: e.name.replace(/\.yaml$/, ""), sha: e.sha })),
  };

  const manifestTmp = `${manifestPath(vaultRoot)}.tmp`;
  fs.writeFileSync(manifestTmp, JSON.stringify(manifest, null, 2), "utf-8");
  fs.renameSync(manifestTmp, manifestPath(vaultRoot));

  return {
    status,
    fetched: fetched.length,
    removed,
    warnings,
    manifest,
  };
}
