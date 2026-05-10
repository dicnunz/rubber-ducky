import * as fs from "node:fs";
import * as path from "node:path";
import { createWorkspace } from "../lib/workspace.js";
import type { BackendConfig } from "../lib/templates.js";

/**
 * Test helper — set up a workspace with the given backends pre-configured.
 *
 * Calls the silent `createWorkspace`, then patches `workspace.md` with the
 * requested backends array. Replaces the old pattern of passing
 * `{backends: [...]}` to `createWorkspace` directly, which is no longer
 * supported (silent init only takes name + targetDir; backends arrive via
 * `/connect` at runtime, or via this helper in tests that need to exercise
 * the post-connect state).
 */
export async function setupWorkspaceWithBackends(
  target: string,
  backends?: BackendConfig[],
): Promise<void> {
  await createWorkspace({
    name: path.basename(target),
    targetDir: target,
  });
  if (!backends || backends.length === 0) return;

  const wsPath = path.join(target, "workspace.md");
  const existing = fs.readFileSync(wsPath, "utf-8");
  const match = existing.match(/^---\n([\s\S]*?)\n---/);
  if (!match) throw new Error("workspace.md missing frontmatter");
  const fm = match[1];

  const backendsYaml = "backends:\n" + backends.map((b) => {
    const lines = [`  - type: ${b.type}`];
    for (const [k, v] of Object.entries(b)) {
      if (k === "type") continue;
      if (Array.isArray(v)) {
        lines.push(`    ${k}: [${v.map((x) => JSON.stringify(x)).join(", ")}]`);
      } else if (v !== undefined) {
        lines.push(`    ${k}: ${JSON.stringify(v)}`);
      }
    }
    return lines.join("\n");
  }).join("\n");

  const newFm = `${fm}\n${backendsYaml}`;
  fs.writeFileSync(
    wsPath,
    existing.replace(/^---\n[\s\S]*?\n---/, `---\n${newFm}\n---`),
    "utf-8",
  );
}
