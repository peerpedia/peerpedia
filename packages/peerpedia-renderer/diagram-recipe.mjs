import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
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
    "package-lock.json",
    "diagrams.mjs",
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
  return digest.digest("hex");
}
