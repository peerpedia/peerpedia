import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
/** @type {Promise<string>|undefined} */
let recipe;
/** Fingerprint pinned engines, renderer source and shipped resources once per process.
 * @returns {Promise<string>} */
export function diagramRecipe() {
  return (recipe ??= fingerprint());
}
/** @returns {Promise<string>} */
async function fingerprint() {
  const digest = createHash("sha256");
  const base = new URL("./", import.meta.url);
  /** @param {string} name @returns {Promise<void>} */
  async function add(name) {
    digest.update(name).update(await readFile(new URL(name, base)));
  }
  for (const name of [
    "npm-shrinkwrap.json",
    "package.json",
    "runtime.mjs",
    "worker-url.mjs",
    "index.mjs",
    "typst.mjs",
    "tikzkit.mjs",
    "diagram-svg.mjs",
    "diagram-fonts.mjs",
    "diagram-worker.mjs",
    "diagram-assets.mjs",
    "diagram-recipe.mjs",
    "typst-worker.mjs",
    "tikzkit-worker.mjs",
  ])
    await add(name);
  /** @param {string} directory @returns {Promise<void>} */
  async function collect(directory) {
    const entries = await readdir(new URL(directory, base), {
      withFileTypes: true,
    });
    entries.sort(
      /** @param {import('node:fs').Dirent} a @param {import('node:fs').Dirent} b @returns {number} */ (
        a,
        b,
      ) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    for (const entry of entries) {
      const name = directory + entry.name;
      if (entry.isDirectory()) await collect(name + "/");
      else await add(name);
    }
  }
  await collect("resources/");
  // npm consumer overrides may change the effective graph despite our shrinkwrap.
  // Include the actual resolved metadata, without installation-specific paths.
  const seen = new Set();
  const metadata = new Set();
  /** @param {string} manifest @returns {Promise<void>} */
  async function dependencies(manifest) {
    if (seen.has(manifest)) return;
    seen.add(manifest);
    const raw = await readFile(manifest, "utf8");
    metadata.add(raw);
    const current = JSON.parse(raw);
    const resolve = createRequire(manifest).resolve;
    for (const name of Object.keys(current.dependencies ?? {}).sort()) {
      let found = false;
      for (const directory of resolve.paths(name + "/package.json") ?? []) {
        const candidate = join(directory, name, "package.json");
        try {
          await readFile(candidate);
        } catch (error) {
          if (error.code === "ENOENT") continue;
          throw error;
        }
        await dependencies(candidate);
        found = true;
        break;
      }
      if (!found) throw new Error("Missing diagram dependency: " + name);
    }
  }
  await dependencies(fileURLToPath(new URL("package.json", base)));
  for (const raw of [...metadata].sort()) digest.update(raw);

  return digest.digest("hex");
}
