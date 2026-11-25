import { diagramRecipe } from "./diagram-recipe.mjs";
import { tikz } from "bananamark-tikz";
import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { LRUCache } from "lru-cache";
import { parseFragment, serialize } from "parse5";
import { diagramFences, diagramSvg } from "./diagram-svg.mjs";

/** @typedef {import("./diagram-svg.mjs").Fence} Fence */
// Each engine owns one serial worker. SVGs share the existing host cache transport.
/** @typedef {{worker?:Worker,timer?:ReturnType<typeof setTimeout>,queue:Promise<unknown>,jobs?:number}} Slot */
/** @type {Map<string,Slot>} */
const slots = new Map();
const results = new LRUCache({ max: 128, maxSize: 8 * 1024 * 1024 });
/** @param {Slot} slot @returns {Promise<void>} */
async function stop(slot) {
  clearTimeout(slot.timer);
  const worker = slot.worker;
  slot.worker = undefined;
  slot.jobs = 0;
  if (worker) await worker.terminate();
}
/** @param {Slot} slot @param {string} engine @param {{kind:string,source:string}} input @param {number} timeout @returns {Promise<string>} */
async function run(slot, engine, input, timeout) {
  clearTimeout(slot.timer);
  // Upstream compiler memoization grows during long uninterrupted editing. Reuse
  // engines for ordinary edits, then release the entire VM while keeping SVG caches.
  if ((slot.jobs ?? 0) >= 128) await stop(slot);
  slot.jobs = (slot.jobs ?? 0) + 1;
  const current = (slot.worker ??= new Worker(
    new URL(
      engine === "tikzkit" ? "./tikzkit-worker.mjs" : "./typst-worker.mjs",
      import.meta.url,
    ),
  ));
  try {
    return await new Promise(
      /** @param {(svg:string)=>void} resolve @param {(error:Error)=>void} reject @returns {void} */ (
        resolve,
        reject,
      ) => {
        /** @returns {void} */
        function cleanup() {
          clearTimeout(timer);
          current.off("message", message);
          current.off("error", error);
          current.off("exit", exit);
        }
        /** @param {{svg?:string,error?:string,recoverable?:boolean}} value @returns {void} */
        function message(value) {
          cleanup();
          if (value.error || typeof value.svg !== "string")
            reject(
              Object.assign(
                new Error(value.error || "Invalid diagram response."),
                { recoverable: Boolean(value.error && value.recoverable) },
              ),
            );
          else resolve(value.svg);
        }
        /** @param {Error} cause @returns {void} */
        function error(cause) {
          cleanup();
          reject(cause);
        }
        /** @param {number} code @returns {void} */
        function exit(code) {
          error(new Error(`Diagram worker exited (${code}).`));
        }
        const timer = setTimeout(
          /** @returns {void} */ () =>
            error(new Error("Diagram compilation timed out.")),
          timeout,
        );
        current.once("message", message);
        current.once("error", error);
        current.once("exit", exit);
        current.postMessage(input);
      },
    );
  } catch (error) {
    if (!error.recoverable) await stop(slot);
    throw error;
  }
}
/** @typedef {{cache?:string,timeout?:number,totalTimeout?:number,workerIdleTimeout?:number,fonts?:object}} Options */
/** @param {Options} options @returns {import('./core.d.mts').DiagramCompiler} */
export function createDiagrams(options = {}) {
  const used = new Set();
  let spent = 0;
  /** @param {Fence} fence @returns {Promise<string>} */
  async function compile(fence) {
    const engine = fence.kind === "tikzkit" ? "tikzkit" : "typst";
    // Source/resource fingerprints invalidate SVGs independently of the public version.
    const key = createHash("sha256")
      .update(JSON.stringify([await diagramRecipe(), fence.kind, fence.source]))
      .digest("hex");
    const cached = results.get(key);
    if (typeof cached === "string") return cached;
    const file = options.cache ? join(options.cache, key + ".json") : undefined;
    if (file) {
      try {
        const data = JSON.parse(await readFile(file, "utf8"));
        if (typeof data.svg === "string" && data.svg.length <= 8 * 1024 * 1024)
          return data.svg;
      } catch (error) {
        if (error.code !== "ENOENT" && !(error instanceof SyntaxError))
          throw error;
      }
    }
    const slot = slots.get(engine) ?? { queue: Promise.resolve() };
    slots.set(engine, slot);
    used.add(slot);
    const pending = slot.queue.then(
      /** @returns {Promise<string>} */ async () => {
        const remaining = (options.totalTimeout ?? 20000) - spent;
        if (remaining <= 0)
          throw new Error("Diagram compilation exceeded the paper time limit.");
        const start = performance.now();
        try {
          return diagramSvg(
            await run(
              slot,
              engine,
              { kind: fence.kind, source: fence.source },
              Math.min(options.timeout ?? 8000, remaining),
            ),
            "diagram",
          );
        } finally {
          spent += performance.now() - start;
        }
      },
    );
    slot.queue = pending.catch(/** @returns {void} */ () => {});
    const svg = await pending;
    results.set(key, svg, { size: new TextEncoder().encode(svg).byteLength });
    if (file) {
      await mkdir(options.cache, { recursive: true });
      await writeFile(file, JSON.stringify({ svg }));
    }
    return svg;
  }
  return {
    /** @param {string} html @param {{file?:string}} page @returns {Promise<string>} */
    async render(html, page) {
      const before = performance.now();
      if (html.includes("bm-tikz-source")) {
        const remaining = (options.totalTimeout ?? 20000) - spent;
        if (remaining <= 0)
          throw new Error("Diagram compilation exceeded the paper time limit.");
        const legacy = tikz({ ...options, totalTimeout: remaining });
        try {
          html = await legacy.render(html, page);
        } finally {
          await legacy.close();
          spent += performance.now() - before;
        }
      }
      const { tree, fences } = diagramFences(html);
      if (!tree || !fences.length) return html;
      for (const [index, fence] of fences.entries()) {
        try {
          const svg = diagramSvg(
            await compile(fence),
            "diagram-" +
              createHash("sha256")
                .update(
                  JSON.stringify([
                    page.file ?? "main",
                    fence.kind,
                    fence.source,
                  ]),
                )
                .digest("hex")
                .slice(0, 12) +
              "-" +
              index,
          );
          const replacement = parseFragment(
            `<div class="bm-math-rendered bm-math-display bm-tikz-rendered"><span class="bm-tikz-body">${svg}</span></div>`,
          ).childNodes[0];
          const parent = fence.node.parentNode;
          replacement.parentNode = parent;
          parent.childNodes.splice(
            parent.childNodes.indexOf(fence.node),
            1,
            replacement,
          );
        } catch (error) {
          throw Object.assign(
            new Error(`${fence.kind} diagram ${index + 1}: ${error.message}`),
            { file: page.file },
          );
        }
      }
      return serialize(tree);
    },
    /** @returns {Promise<void>} */
    async close() {
      for (const slot of used) {
        // Queue idle disposal behind any other document already using this engine.
        await slot.queue;
        clearTimeout(slot.timer);
        if (!options.workerIdleTimeout) await stop(slot);
        else {
          slot.timer = setTimeout(
            /** @returns {void} */ () => {
              void stop(slot);
            },
            options.workerIdleTimeout,
          );
          slot.timer.unref?.();
          slot.worker?.unref();
        }
      }
    },
  };
}
