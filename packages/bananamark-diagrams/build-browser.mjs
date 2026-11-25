import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import { loadDiagramAssets } from "./diagram-assets.mjs";
import { diagramRecipe } from "./diagram-recipe.mjs";
const require = createRequire(import.meta.url);
/** @param {string} name @returns {string} */
function local(name) {
  return fileURLToPath(new URL(name, import.meta.url));
}

/** Build self-contained workers without network or host-file access.
 * Merge the returned esbuild options into the host build; inputs are absolute
 * source paths (plus virtual resource names), with SHA-256 values for provenance.
 * @param {{engines?:readonly ('typst'|'tikzkit')[]}} options
 * @returns {Promise<import('./build-browser.mjs').BrowserDiagrams>} */
export async function browserDiagrams({ engines = ["typst", "tikzkit"] } = {}) {
  const inputs = {};
  const workers = {};
  const digest = await diagramRecipe();
  const files = engines.includes("typst") ? await loadDiagramAssets() : {};
  const entries = Object.entries(files);
  const index = Buffer.from(
    JSON.stringify(
      entries.map(
        /** @param {[string,Uint8Array]} entry @returns {[string,number]} */ ([
          name,
          bytes,
        ]) => [name, bytes.byteLength],
      ),
    ),
  );
  const header = Buffer.alloc(4);
  header.writeUInt32LE(index.byteLength);
  const archive = gzipSync(
    Buffer.concat([
      header,
      index,
      ...entries.map(
        /** @param {[string,Uint8Array]} entry @returns {Uint8Array} */ (
          entry,
        ) => entry[1],
      ),
    ]),
    { level: 9 },
  );
  archive[9] = 255;
  for (const [name, bytes] of entries)
    inputs["diagram-resource:" + name] = createHash("sha256")
      .update(bytes)
      .digest("hex");
  const alias = {
    parse5: require.resolve("parse5"),
    "lru-cache": require.resolve("lru-cache"),
    "@noble/hashes": dirname(require.resolve("@noble/hashes/sha2.js")),
    "node:crypto": local("browser/crypto.ts"),
    "node:worker_threads": local("browser/threads.ts"),
    "node:fs/promises": local("browser/files.ts"),
    "node:path": local("browser/files.ts"),
    buffer: require.resolve("buffer/"),
  };
  const define = {
    __DIAGRAM_ASSETS__: JSON.stringify(archive.toString("base64")),
    __DIAGRAM_RECIPE__: JSON.stringify(digest),
    __DIAGRAM_WORKERS__: "{}",
  };
  /** @type {import('esbuild').Plugin} */
  const plugin = {
    name: "bananamark-diagrams-offline",
    /** @param {import('esbuild').PluginBuild} context @returns {void} */
    setup(context) {
      for (const name of ["diagram-assets", "diagram-recipe", "worker-url"]) {
        context.onResolve(
          { filter: new RegExp(name + "\\.mjs$") },
          /** @param {import('esbuild').OnResolveArgs} args @returns {import('esbuild').OnResolveResult|undefined} */ (
            args,
          ) => {
            // Do not intercept unrelated packages with the same file names.
            if (!args.importer.startsWith(local("./"))) return undefined;
            return { path: local("browser/" + name + ".ts") };
          },
        );
      }
    },
  };
  for (const engine of new Set(engines)) {
    if (engine !== "typst" && engine !== "tikzkit")
      throw new Error("Unknown diagram engine: " + engine);
    const result = await build({
      entryPoints: [local(engine + "-worker.mjs")],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      target: "es2022",
      minify: true,
      alias,
      define: { ...define, "process.env": "{}" },
      plugins: [plugin],
      metafile: true,
    });
    workers[engine + "-worker.mjs"] = result.outputFiles[0].text;
    for (const name of Object.keys(result.metafile.inputs)) {
      if (name.startsWith("<")) continue;
      const path = resolve(name);
      inputs[path] = createHash("sha256")
        .update(await readFile(path))
        .digest("hex");
    }
  }
  define.__DIAGRAM_WORKERS__ = JSON.stringify(workers);
  return { alias, define, plugins: [plugin], inputs, workers };
}
