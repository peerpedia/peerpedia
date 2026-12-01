import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { browserDiagrams } from "@peerpedia/bananamark-diagrams/build";
import { fileURLToPath } from "node:url";

test("TikZKit-only browser builds exclude Typst workers, WASM and resources", /** @returns {Promise<void>} */ async () => {
  const options = await browserDiagrams({ engines: ["tikzkit"] });
  assert.deepEqual(Object.keys(options.workers), ["tikzkit-worker.mjs"]);
  assert.equal(
    Object.keys(options.inputs).some(
      /** @param {string} name @returns {boolean} */ (name) =>
        /myriaddreamin|diagram-resource:/.test(name),
    ),
    false,
  );
  const result = await build({
    entryPoints: [
      fileURLToPath(
        new URL(import.meta.resolve("@peerpedia/bananamark-diagrams/tikzkit")),
      ),
    ],
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
    alias: options.alias,
    define: options.define,
    plugins: options.plugins,
  });
  assert.doesNotMatch(
    result.outputFiles[0].text,
    /typst_ts_web_compiler_bg|New Computer Modern/,
  );
});

test("browser configuration preserves the host's own resource URLs", /** @returns {Promise<void>} */ async () => {
  const { alias, define, plugins } = await browserDiagrams({ engines: [] });
  const result = await build({
    stdin: {
      contents: 'export const icon = new URL("./icon.svg", import.meta.url);',
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    alias,
    define,
    plugins,
  });
  assert.match(result.outputFiles[0].text, /import\.meta\.url/);
  assert.doesNotMatch(result.outputFiles[0].text, /file:\/\/\/bananamark/);
});
