import { build } from "esbuild";
import { beforeAll, expect, test } from "vitest";
import { BrowserRendererClient } from "../src/preview/browser-renderer-client";
import type { RenderRequest } from "../renderer/protocol";
import { projectFixture } from "./fixtures";
import { toPublicationDocument } from "../src/project/publication";
import { nodePool } from "./worker-pool";

const request: RenderRequest = {id: "same", revision: "1", document: toPublicationDocument(projectFixture())};
let source: string;
beforeAll(async (): Promise<void> => {
  const bundled = await build({stdin: {contents: `
    import {worker} from "workerpool";
    worker({render: async (request: {id: string; revision: string}): Promise<object> => {
      if (request.id === "error") throw new Error("renderer failed");
      await new Promise<void>((resolve: () => void): void => {setTimeout(resolve, 50)});
      return {...request, pages: []};
    }});
  `, loader: "ts", resolveDir: process.cwd()}, external: ["worker_threads", "os", "child_process"], bundle: true, platform: "browser", format: "iife", write: false});
  source = bundled.outputFiles[0].text;
});

test("cancelling a render preserves the next consumer, even with duplicate IDs", async (): Promise<void> => {
  const client = new BrowserRendererClient(source, nodePool), abort = new AbortController();
  try {
    const first = client.render(request, abort.signal);
    const second = client.render(request, new AbortController().signal);
    abort.abort();
    expect(await first).toHaveProperty("error");
    expect(await second).toHaveProperty("pages");
  } finally { await client.dispose(); }
});

test("renderer errors surface and subsequent requests recover", async (): Promise<void> => {
  const client = new BrowserRendererClient(source, nodePool);
  try {
    expect(await client.render({...request, id: "error"}, new AbortController().signal)).toMatchObject({error: {message: "renderer failed"}});
    expect(await client.render(request, new AbortController().signal)).toHaveProperty("pages");
  } finally { await client.dispose(); }
});

test("unloading cancels active and queued renders and prevents restarting", async (): Promise<void> => {
  const client = new BrowserRendererClient(source, nodePool);
  const first = client.render(request, new AbortController().signal);
  const second = client.render(request, new AbortController().signal);
  await client.dispose();
  expect(await first).toHaveProperty("error");
  expect(await second).toHaveProperty("error");
  expect(await client.render(request, new AbortController().signal)).toHaveProperty("error");
});
