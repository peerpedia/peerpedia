import { createHash } from "node:crypto";
import { createDiagrams } from "./diagrams.mjs";
import { createDocumentRenderer } from "./core.mjs";
export const renderDocument = createDocumentRenderer({
  /** @param {string} source @returns {string} */
  hash: (source) => createHash("sha256").update(source).digest("hex"),
  createDiagrams,
  /** @returns {string|undefined} */
  get cacheDirectory() {
    return process.env.BANANAMARK_CACHE || undefined;
  },
});
