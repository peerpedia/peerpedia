import { createPlugin } from "./runtime.mjs";
/** @param {import("./index.mjs").DiagramOptions} options @returns {import("./index.mjs").DiagramPlugin} */
export function tikzkit(options = {}) {
  return createPlugin(options, ["tikzkit"]);
}
