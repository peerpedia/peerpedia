import { createPlugin } from "./runtime.mjs";
/** @param {import("./index.mjs").DiagramOptions} options @returns {import("./index.mjs").DiagramPlugin} */
export function diagrams(options = {}) {
  return createPlugin(options, ["typst", "cetz", "tikzkit"]);
}
