import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { beforeAll, expect, test } from "vitest";

import { LanguageWorker } from "../src/host/language-worker";
import { projectLabels } from "../src/language/analysis";
import type { LabelTarget } from "../src/language/index";
import { nodePool } from "./worker-pool";
import { editFixture, projectFixture } from "./fixtures";

let bundled: string;

beforeAll(async (): Promise<void> => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../src/language/worker.ts", import.meta.url))],
    external: ["worker_threads", "os", "child_process"], bundle: true, platform: "browser", format: "iife", write: false, minify: true,
  });
  bundled = result.outputFiles[0].text;
});

test("a large chapter's analysis yields the calling event loop and preserves its revision", async (): Promise<void> => {
  const paragraph = "A typical paragraph for a large, valid mathematical paper. This sentence has no unusual notation.\n\n";
  const source = ("# Large valid chapter\n\n" + paragraph.repeat(9000)).slice(0, 762000);
  const project = editFixture(projectFixture(), "chapters/01 Introduction.md", source);
  const worker = new LanguageWorker(bundled, nodePool);
  try {
    const analysis = worker.run("labels", project);
    const first = await Promise.race([
      analysis.then((_result: readonly LabelTarget[]): string => "analysis"),
      new Promise<string>((resolve: (value: string) => void): void => {
        setTimeout((): void => resolve("input timer"), 15);
      }),
    ]);
    expect(first).toBe("input timer");
    const result = await analysis;
    expect(result).toEqual(projectLabels(project));
  } finally {
    await worker.dispose();
  }
});

test("reports a worker crash and rejects further work promptly on disposal", async (): Promise<void> => {
  const worker = new LanguageWorker('throw new Error("worker startup failed")', nodePool);
  try {
    await expect(worker.run("labels", projectFixture())).rejects.toThrow("worker startup failed");
    // Startup errors clear the worker, so the next edit can start a fresh one.
    await expect(worker.run("labels", projectFixture())).rejects.toThrow("worker startup failed");
  } finally {
    await worker.dispose();
  }
  await expect(worker.run("labels", projectFixture())).rejects.toThrow("worker is closed");
});

test("disposal rejects an in-flight request rather than leaving it pending", async (): Promise<void> => {
  const worker = new LanguageWorker(bundled, nodePool);
  const result = expect(worker.run("labels", projectFixture())).rejects.toThrow("Worker terminated");
  await worker.dispose();
  await result;
});

test.each(["[[My note]]", "![image](figure.png)"])("citation rename preserves %s with upstream diagnostic behavior", async (markup: string): Promise<void> => {
  const path = "chapters/01 Introduction.md";
  const source = "See @example and " + markup + ".\n";
  const project = editFixture(projectFixture(), path, source);
  const worker = new LanguageWorker(bundled, nodePool);
  try {
    expect((await worker.run("citationRename", {project, from: "example", to: "fresh"})).changes).toContainEqual(
      expect.objectContaining({path, afterText: source.replace("@example", "@fresh")}));
  } finally {
    await worker.dispose();
  }
});

test.each(["entry: [broken", "*missing", "entry: *missing", "entry: {versions: *missing}"])(
  "unreadable inline YAML blocks citation rename: %s", async (yaml: string): Promise<void> => {
  const path = "chapters/01 Introduction.md";
  const source = "~~~bibliography\n" + yaml + "\n~~~\n";
  const project = editFixture(projectFixture(), path, source);
  const worker = new LanguageWorker(bundled, nodePool);
  try {
    await expect(worker.run("citationRename", {project, from: "example", to: "fresh"})).rejects.toThrow(/BananaMark syntax/);
  } finally {
    await worker.dispose();
  }
});

test("cancelling analysis leaves the next consumer usable", async (): Promise<void> => {
  const worker = new LanguageWorker(bundled, nodePool);
  const abort = new AbortController();
  const first = worker.run("labels", projectFixture(), abort.signal).catch((error: unknown): unknown => error);
  const next = worker.run("labels", projectFixture());
  try {
    abort.abort();
    expect(await first).toBeInstanceOf(Error);
    expect(await next).toEqual(projectLabels(projectFixture()));
  } finally { await worker.dispose(); }
});

test("shared analysis and label data follow the latest draft across papers with identical member paths", async (): Promise<void> => {
  const worker = new LanguageWorker(bundled, nodePool);
  const path = "chapters/01 Introduction.md";
  const first = editFixture(projectFixture(), path, "# First {@first}\n\n@");
  const second = {...editFixture(projectFixture(), path, "# Second {@second}\n\n@"), root:"other-paper"};
  try {
    for (const project of [first, second, first]) {
      await worker.run("labels", project);
      const items = await worker.run("labels", project);
      const wanted = project === first ? "first" : "second";
      expect(items.some((item: {name:string}): boolean => item.name === wanted)).toBe(true);
      expect(items.some((item: {name:string}): boolean => item.name === (wanted === "first" ? "second" : "first"))).toBe(false);
    }
  } finally { await worker.dispose(); }
});
