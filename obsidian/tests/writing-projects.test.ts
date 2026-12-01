import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "obsidian";
import { expect, test, vi } from "vitest";
import { LanguageWorker } from "../src/host/language-worker";
import { VaultProjectStore, testVault } from "./vault";
import { WritingProjects } from "../src/host/writing-projects";
import type { ProjectSnapshot } from "../src/project/types";

vi.mock("obsidian", async (): Promise<object> => ({...await import("./host-events"), MarkdownView: class {}}));
test("standalone notes stay outside the paper adapter", async (): Promise<void> => {
  const app = {vault: {getFileByPath: (): null => null, adapter: {exists: async (): Promise<boolean> => false}}} as unknown as App;
  const projects = new WritingProjects(app, new VaultProjectStore("/unused", app.vault));
  await expect(projects.completionSnapshot("note.md", "See @missing")).rejects.toThrow(/paper folder/);
});

test("on-demand snapshots keep each editor's draft while loading other files from the vault", async (): Promise<void> => {
  const base = await mkdtemp(join(tmpdir(), "peerpedia-drafts-"));
  await writeFile(join(base, "paper.json"), JSON.stringify({title: "Paper", authors: "Author", abstract: ""}));
  await writeFile(join(base, "paper.md"), "# On disk\n");
  const app = {vault: {...testVault(base), on: (): object => ({}), offref: (): void => {}},
    workspace: {getLeavesOfType: (): [] => []}} as unknown as App;
  const store = new VaultProjectStore(base, app.vault), projects = new WritingProjects(app, store);
  try {
    for (const draft of ["left", "right", "left"]) {
      expect((await projects.completionSnapshot("paper.md", "See @" + draft)).project.files[1].text).toBe("See @" + draft);
    }
    await writeFile(join(base, "paper.md"), "# External replacement\n");
    expect((await store.read("")).files[1].text).toContain("External replacement");
    expect((await projects.completionSnapshot("paper.md", "Right draft")).project.files[1].text).toBe("Right draft");
  } finally { await rm(base, {recursive: true, force: true}); }
});
