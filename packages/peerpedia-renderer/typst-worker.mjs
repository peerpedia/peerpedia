import { createTypstCompiler } from "@myriaddreamin/typst.ts/compiler";
import { createTypstRenderer } from "@myriaddreamin/typst.ts/renderer";
import {
  loadFonts,
  withPackageRegistry,
  withAccessModel,
} from "@myriaddreamin/typst.ts/options.init";
import { MemoryAccessModel } from "@myriaddreamin/typst.ts/fs/memory";
import { loadDiagramAssets } from "./diagram-assets.mjs";
import { serveDiagrams, DiagramCompileError } from "./diagram-worker.mjs";
const compiler = createTypstCompiler(),
  renderer = createTypstRenderer();
/** @type {Promise<void>|undefined} */
let initialized;
/** @returns {Promise<void>} */
async function initialize() {
  const assets = await loadDiagramAssets();
  await compiler.init({
    getModule: /** @returns {Promise<Uint8Array>} */ async () =>
      assets.compiler,
    beforeBuild: [
      withAccessModel(new MemoryAccessModel()),
      loadFonts([assets["/fonts/text.otf"], assets["/fonts/math.otf"]], {
        assets: false,
      }),
      withPackageRegistry({
        resolve:
          /** @param {{namespace:string,name:string,version:string}} spec @returns {string} */ (
            spec,
          ) => {
            if (
              spec.namespace === "preview" &&
              ((spec.name === "cetz" && spec.version === "0.4.2") ||
                (spec.name === "oxifmt" && spec.version === "1.0.0"))
            )
              return "/" + spec.name;
            throw new Error(
              "Offline packages: @preview/cetz:0.4.2 and @preview/oxifmt:1.0.0 only.",
            );
          },
      }),
    ],
  });
  await renderer.init({
    getModule: /** @returns {Promise<Uint8Array>} */ async () =>
      assets.renderer,
  });
  for (const [path, bytes] of Object.entries(assets))
    if (path.startsWith("/cetz/") || path.startsWith("/oxifmt/"))
      compiler.mapShadow(path, bytes);
}
serveDiagrams(
  /** @param {{kind:string,source:string}} input @returns {Promise<string>} */ async ({
    kind,
    source,
  }) => {
    await (initialized ??= initialize());
    const prelude =
      '#set page(width: auto, height: auto, margin: 2pt)\n#set text(font: "New Computer Modern")\n';
    const body =
      kind === "cetz"
        ? '#import "@preview/cetz:0.4.2": canvas, draw\n#canvas({\nimport draw: *\n' +
          source +
          "\n})"
        : source;
    compiler.addSource("/main.typ", prelude + body);
    // runWithWorld releases the WASM snapshot immediately after exporting the artifact.
    const result = await compiler.runWithWorld(
      { mainFilePath: "/main.typ", inputs: {} },
      /** @param {import("@myriaddreamin/typst.ts/compiler").TypstWorld} world @returns {Promise<object>} */
      async (world) => world.vector({ diagnostics: "full" }),
    );
    if (!result.result)
      throw new DiagramCompileError(
        (result.diagnostics ?? [])
          .map(
            /** @param {{path:string,range:string,message:string}} d @returns {string} */ (
              d,
            ) =>
              `${d.path === "/main.typ" ? "block" : d.path}:${
                d.path === "/main.typ"
                  ? d.range.replace(
                      /(\d+):(\d+)/g,
                      /** @param {string} _match @param {string} line @param {string} column @returns {string} */
                      (_match, line, column) =>
                        `${Math.max(1, Number(line) - (kind === "cetz" ? 5 : 2) + 1)}:${Number(column) + 1}`,
                    )
                  : d.range
              }: ${d.message}`,
          )
          .join("\n") || "Typst compilation failed.",
      );
    return renderer.renderSvg({
      artifactContent: result.result,
      format: "vector",
      data_selection: { body: true, defs: true, css: false, js: false },
    });
  },
);
