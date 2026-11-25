import { LanguageWorker } from "../src/host/language-worker";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { App } from "obsidian";
import { expect, test, vi } from "vitest";

import { VaultProjectStore } from "../src/host/vault-store";
import { WritingProjects } from "../src/host/writing-projects";
import { analyzeWriting, type WritingAnalysis } from "../src/language/analysis";
import type { ProjectSnapshot } from "../src/project/types";

vi.mock("obsidian", (): { MarkdownView: new () => object } => ({
  MarkdownView: class {},
}));

interface TestWorker {
  run(kind: "analyze", project: ProjectSnapshot): Promise<WritingAnalysis>;
  dispose(): void;
}

vi.mock("../src/host/language-worker", (): { LanguageWorker: new () => TestWorker } => ({
  LanguageWorker: class {
    async run(_kind: "analyze", project: ProjectSnapshot): Promise<WritingAnalysis> {
      return analyzeWriting(project, new Map());
    }
    dispose(): void {}
  },
}));

test("one completed chapter analysis belongs to both views of its current document", async (): Promise<void> => {
  const path = "standalone.md";
  const source = "# Same note\n\nSee @not-defined.\n";
  const left = { state: EditorState.create({ doc: source }), compositionStarted: false } as unknown as EditorView;
  const right = { state: EditorState.create({ doc: source }), compositionStarted: false } as unknown as EditorView;
  expect(left.state.doc).not.toBe(right.state.doc);

  // Neither buffer has a paper.json; the view state supplies each standalone document.
  const app = { vault: {}, workspace: { getLeavesOfType: (): [] => [] } } as unknown as App;
  const projects = new WritingProjects(app, "/nonexistent-peerpedia-vault", (): void => {}, new LanguageWorker(), new VaultProjectStore("/nonexistent-peerpedia-vault", app.vault));
  try {
    projects.attach(left, path);
    projects.attach(right, path);
    await vi.waitFor((): void => {
      expect(projects.current(left)?.chapter.diagnostics[0]?.message).toEqual(expect.stringContaining("not-defined"));
      expect(projects.current(right)?.chapter.diagnostics[0]?.message).toEqual(expect.stringContaining("not-defined"));
    });
    projects.attach(right, null);
    expect(projects.current(right)).toBeNull();
    await vi.waitFor((): void => {
      expect(projects.current(left)?.chapter.diagnostics[0]?.message).toEqual(expect.stringContaining("not-defined"));
    });
  } finally {
    projects.dispose();
  }
});

test("shared disk observations preserve different drafts of the same chapter and survive closing one view", async (): Promise<void> => {
  const base = await mkdtemp(join(tmpdir(), "peerpedia-drafts-"));
  await writeFile(join(base, "paper.json"), JSON.stringify({title:"Paper",authors:"Author",abstract:""}));
  await writeFile(join(base, "paper.md"), "# On disk\n");
  const app = { vault: {on: (): object => ({}), offref: (): void => {}}, workspace: {getLeavesOfType: (): [] => []} } as unknown as App;
  const store = new VaultProjectStore(base, app.vault);
  const left = {state:EditorState.create({doc:"# Left draft\n\n@leftMissing"}),compositionStarted:false} as EditorView;
  const right = {state:EditorState.create({doc:"# Right draft\n\n@rightMissing"}),compositionStarted:false} as EditorView;
  const projects = new WritingProjects(app, base, (): void => {}, new LanguageWorker(), store);
  try {
    projects.attach(left, "paper.md"); projects.attach(right, "paper.md");
    await vi.waitFor((): void => {
      expect(projects.current(left)?.chapter.diagnostics[0]?.message).toContain("leftMissing");
      expect(projects.current(right)?.chapter.diagnostics[0]?.message).toContain("rightMissing");
    });
    await writeFile(join(base, "paper.md"), "# External replacement\n");
    projects.attach(left, null);
    await vi.waitFor((): void => expect(projects.current(right)?.chapter.diagnostics[0]?.message).toContain("rightMissing"));
    expect(projects.current(left)).toBeNull();
    expect((await store.read("")).files[1].text).toBe("# External replacement\n");
    expect((await projects.completionSnapshot("paper.md", right.state.doc.toString()))?.project.files[1].text).toContain("Right draft");
  } finally { projects.dispose(); await rm(base, {recursive:true,force:true}); }
});

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
