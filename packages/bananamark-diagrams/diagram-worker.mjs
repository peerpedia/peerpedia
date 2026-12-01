import { parentPort } from "node:worker_threads";
/** A source diagnostic leaves initialized engines usable. */
export class DiagramCompileError extends Error {}
/** @typedef {{kind:string,source:string}} DiagramInput */
/** Workers have no network capability, even if an engine adds a remote fallback.
 * @param {(input:DiagramInput)=>Promise<string>} compile @returns {void} */
export function serveDiagrams(compile) {
  globalThis.fetch = /** @returns {Promise<never>} */ async () => {
    throw new Error("Diagram resources must be bundled offline.");
  };
  parentPort.on(
    "message",
    /** @param {DiagramInput} input @returns {Promise<void>} */ async (
      input,
    ) => {
      try {
        parentPort.postMessage({ svg: await compile(input) });
      } catch (error) {
        parentPort.postMessage({
          error: error instanceof Error ? error.message : String(error),
          recoverable: error instanceof DiagramCompileError,
        });
      }
    },
  );
}
