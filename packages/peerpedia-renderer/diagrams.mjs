import { tikz } from "bananamark-tikz";
import { diagrams } from "@peerpedia/bananamark-diagrams";

/** Compose independent plugins under Peerpedia's per-document time budget.
 * @param {import('@peerpedia/bananamark-diagrams').DiagramOptions & {fonts?:object}} options
 * @returns {import('./core.d.mts').DiagramCompiler} */
export function createDiagrams(options = {}) {
  let spent = 0;
  /** @returns {number} */
  function remaining() {
    const time = (options.totalTimeout ?? 20000) - spent;
    if (time <= 0)
      throw new Error("Diagram compilation exceeded the paper time limit.");
    return time;
  }
  return {
    /** @param {string} html @param {{file?:string}} page @returns {Promise<string>} */
    async render(html, page) {
      // Each chapter gets the remaining document budget; workers and SVG caches
      // are shared by the engine packages across these short-lived plugin objects.
      for (const factory of [tikz, diagrams]) {
        const plugin = factory({ ...options, totalTimeout: remaining() });
        const start = performance.now();
        try {
          html = await plugin.postprocess(html, page);
        } finally {
          spent += performance.now() - start;
          await plugin.close();
        }
      }
      return html;
    },
    /** @returns {Promise<void>} */
    async close() {},
  };
}
