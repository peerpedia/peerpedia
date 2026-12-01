import { pool, type Pool } from "workerpool";

/** Run the production browser bundle with workerpool's Node worker transport. */
export function nodePool(source: string): Pool {
  const bootstrap = `
    const { parentPort } = require("node:worker_threads");
    globalThis.self = globalThis;
    /** @param {string} type @param {(event: {data: unknown}) => void} receive @returns {void} */
    globalThis.addEventListener = (type, receive) => {
      if (type === "message") parentPort.on("message", /** @param {unknown} data @returns {void} */ data => receive({data}));
    };
    /** @param {unknown} data @returns {void} */
    globalThis.postMessage = data => parentPort.postMessage(data);
  `;
  return pool(bootstrap + source, {workerType: "thread", maxWorkers: 1, workerThreadOpts: {eval: true}});
}
