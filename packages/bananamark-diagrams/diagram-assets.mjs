import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
/** Load only shipped resources, never manuscript-selected paths.
 * @returns {Promise<Record<string,Uint8Array>>} */
export async function loadDiagramAssets() {
  const files = {};
  /** @param {URL} directory @param {string} prefix @returns {Promise<void>} */
  async function collect(directory, prefix) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort(
      /** @param {import("node:fs").Dirent} a @param {import("node:fs").Dirent} b @returns {number} */ (
        a,
        b,
      ) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    for (const entry of entries) {
      const url = new URL(
        entry.name + (entry.isDirectory() ? "/" : ""),
        directory,
      );
      const name = prefix + "/" + entry.name;
      if (entry.isDirectory()) await collect(url, name);
      else if (/\.(typ|toml|wasm|otf)$/.test(entry.name))
        files[name] = await readFile(url);
    }
  }
  await collect(new URL("./resources/typst/", import.meta.url), "");
  files.compiler = await readFile(
    require.resolve("@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm"),
  );
  files.renderer = await readFile(
    require.resolve("@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm"),
  );
  return files;
}
