/** @param {string} engine @returns {URL} */
export function workerURL(engine) {
  return new URL("./" + engine + "-worker.mjs", import.meta.url);
}
