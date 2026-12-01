/** The Worker adapter uses only the engine basename to select embedded source. */
export function workerURL(engine: string): URL {
  return new URL("./" + engine + "-worker.mjs", "file:///bananamark-diagrams/");
}
