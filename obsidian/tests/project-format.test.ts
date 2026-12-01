import { validatePaper, type PaperIssue, type PaperSource } from "../../packages/peerpedia-renderer/validation.mjs";
import { chapterId, configText } from "../src/project/chapters";
import { link, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { EventRef, TAbstractFile, Vault } from "obsidian";
import { afterEach, expect, test, vi } from "vitest";

import { VaultFiles } from "../src/project/vault-files";
import { VaultProjectStore } from "./vault";
import { projectMembers } from "../src/project/members";
import { toPublicationDocument } from "../src/project/publication";
import type { ChapterSpec, PaperConfig, ProjectSnapshot, SourceFile } from "../src/project/types";
import { editFixture, projectFixture } from "./fixtures";

// Exercise the shared renderer's limits directly; the plugin no longer wraps this API.
function rendererIssues(project: ProjectSnapshot): readonly PaperIssue[] {
  const source = (path: string): PaperSource => ({path, source:project.files.find((file: SourceFile): boolean => file.path === path)?.text ?? ""});
  const bibliography = project.config.bibliography;
  return validatePaper(projectMembers(project.config).slice(1).filter((path: string): boolean => path !== bibliography).map(source),
    bibliography ? source(bibliography) : undefined);
}

type ObservedEvent = "create" | "modify" | "delete" | "rename";
type VaultListener = (file: TAbstractFile, oldPath: string) => void;

class VaultEvents implements Pick<Vault, "on" | "offref"> {
  private readonly events = new Map<EventRef, { name: ObservedEvent; callback: VaultListener }>();

  on(name: ObservedEvent, callback: VaultListener): EventRef {
    const ref = {} as EventRef;
    this.events.set(ref, { name, callback });
    return ref;
  }

  offref(ref: EventRef): void {
    this.events.delete(ref);
  }

  emit(name: ObservedEvent, path: string, oldPath: string = ""): void {
    for (const event of this.events.values()) {
      if (event.name === name) event.callback({ path } as TAbstractFile, oldPath);
    }
  }

  get size(): number {
    return this.events.size;
  }
}

const temporary: string[] = [];
const subscriptions: (() => void)[] = [];

afterEach(async (): Promise<void> => {
  for (const stop of subscriptions.splice(0)) stop();
  for (const folder of temporary.splice(0)) await rm(folder, { recursive: true, force: true });
});

async function writeProject(vaultPath: string, project: ProjectSnapshot): Promise<string> {
  const root = join(vaultPath, project.root);
  for (const file of project.files) {
    const path = join(root, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.text);
  }
  return root;
}

async function vaultFixture(project: ProjectSnapshot = projectFixture()): Promise<{
  path: string; root: string; vault: VaultEvents; store: VaultProjectStore;
}> {
  const path = await mkdtemp(join(tmpdir(), "peerpedia-project-"));
  temporary.push(path);
  const vault = new VaultEvents();
  const root = await writeProject(path, project);
  return { path, root, vault, store: new VaultProjectStore(path, vault) };
}

function configure(project: ProjectSnapshot, config: PaperConfig): ProjectSnapshot {
  return {...editFixture(project, "paper.json", configText(config)), config};
}

test("single-file projects allow draft metadata and preserve source bytes", async (): Promise<void> => {
  const project = projectFixture();
  const configured = configure({...project,files:project.files.filter((file:SourceFile):boolean => !/\.md$/.test(file.path))}, { ...project.config, chapters: [] });
  const source = "\uFEFF# 草稿\r\n\r\n";
  const { store } = await vaultFixture(editFixture(configured, "paper.md", source));
  const snapshot = await store.read("paper");
  const document = toPublicationDocument(snapshot);
  expect(document.markdown).toBe(source);
  expect(document.chapters).toEqual([]);
  expect(document.bibliography).toBe(project.files[3].text);
  expect(snapshot.files.map((file: SourceFile): string => file.path)).toEqual(["paper.json", "paper.md", "references.yaml"]);
  expect(snapshot.files.find((file: SourceFile): boolean => file.path === "paper.md")?.digest)
    .toBe(editFixture(project, "paper.md", source).files.at(-1)?.digest);
});

test("filename order, raw text, sorted categories and bibliography form the publication", async (): Promise<void> => {
  const {store} = await vaultFixture();
  const snapshot = await store.read("paper");
  const document = toPublicationDocument(snapshot);
  expect(document.chapters.map((chapter: {title:string}): string => chapter.title)).toEqual(["01 Introduction","02 Proof"]);
  expect(document.chapters[0].id).toBe(chapterId("01 Introduction.md"));
  expect(document.markdown).toBe(projectFixture().files.slice(1,3).map((file:SourceFile):string => file.text).join("\n\n"));
  expect(document.secondary_categories).toEqual(["math.AG","math.AT"]);
  expect(document.bibliography).toBe(projectFixture().files[3].text);
  expect(snapshot.revision).toBe(projectFixture().revision);
});

test("chapter titles come from filenames even when body headings and old manifest titles differ", (): void => {
  const project = projectFixture();
  const text = "~~~md\n# Code\n~~~\n\n> # Quote\n\n::: theorem\n# Inside\n:::\n\n## Secondary\n\n# **Actual** [title](https://example.org) {@sec:actual}";
  const first = editFixture(project, project.config.chapters![0].file, text);
  const snapshot = editFixture(first, project.config.chapters![1].file, "No heading\n");
  const document = toPublicationDocument(snapshot);
  expect(document.chapters.map((chapter: { title: string }): string => chapter.title))
    .toEqual(["01 Introduction", "02 Proof"]);
  expect(snapshot.config.chapters?.map((chapter: ChapterSpec): string => chapter.title)).toEqual(["Introduction", "Proof"]);
});

test("64 explicit chapters are valid and the 65th produces a diagnosis without losing text", (): void => {
  let project = projectFixture();
  const chapters: ChapterSpec[] = [];
  for (let index = 1; index <= 65; index++) {
    const item = { id: `ch${index}`, title: `Chapter ${index}`, file: `chapters/${index}.md` };
    chapters.push(item);
    project = editFixture(project, item.file, `# ${item.title}\n`);
  }
  expect(rendererIssues(configure(project, { ...project.config, chapters: chapters.slice(0, 64) }))).toEqual([]);
  const draft = configure(project, { ...project.config, chapters });
  expect(rendererIssues(draft)).toContainEqual(expect.objectContaining({ path: "paper.json", message: expect.stringMatching(/64 chapters/) }));
  expect(toPublicationDocument(draft).chapters).toHaveLength(65);
});

test("validation counts UTF-8 bytes, book separators and bibliography together", (): void => {
  const project = projectFixture();
  const config = { ...project.config, chapters: [] };
  const limit = "é".repeat(1024 * 512);
  let draft = editFixture(configure(project, config), "paper.md", limit);
  draft = editFixture(draft, "references.yaml", "");
  expect(rendererIssues(draft)).toEqual([]);
  draft = editFixture(draft, "references.yaml", "😀");
  expect(rendererIssues(draft)).toContainEqual(expect.objectContaining({ message: expect.stringMatching(/1 MiB/) }));

  const [intro, proof] = project.config.chapters!;
  let chaptered = editFixture(project, intro.file, limit);
  chaptered = editFixture(chaptered, proof.file, "");
  chaptered = editFixture(chaptered, "references.yaml", "");
  expect(rendererIssues(chaptered)).toContainEqual(expect.objectContaining({ message: expect.stringMatching(/1 MiB/) }));
});

test("validation reports total and individual diagram limits outside ordinary code fences", (): void => {
  const project = projectFixture();
  const config = { ...project.config, chapters: [], bibliography: undefined };
  const diagram = "```tikz\n\\begin{tikzpicture}\\end{tikzpicture}\n```\n";
  const quoted = "~~~markdown\n" + diagram.repeat(40) + "~~~\n";
  const draft = configure(project, config);
  expect(rendererIssues(editFixture(draft, "paper.md", quoted + diagram.repeat(32)))).toEqual([]);
  const mathDiagram = "$\\begin{tikzcd}A\\end{tikzcd}$";
  const largeDiagram = "```tikz\n" + "%".repeat(32769) + "\n```\n";
  const source = quoted + diagram.repeat(31) + largeDiagram + "\n" + mathDiagram;
  const issues = rendererIssues(editFixture(draft, "paper.md", source));
  expect(issues).toContainEqual(expect.objectContaining({ path: "paper.md", message: expect.stringMatching(/32 diagrams/) }));
  expect(issues).toContainEqual(expect.objectContaining({ path: "paper.md", message: expect.stringMatching(/32 KiB/) }));
});

const tikzFence = "~~~tikz\n\\begin{tikzpicture}\\end{tikzpicture}\n~~~\n";

function withDiagramCaption(caption: string): string {
  return tikzFence.replace("~~~tikz", (): string => `~~~tikz {caption="${caption}"}`);
}

test("validation counts the formula rendered within a TikZ caption", (): void => {
  const project = projectFixture();
  const draft = configure(project, { ...project.config, chapters: [], bibliography: undefined });
  const diagram = "$\\begin{tikzcd} A \\end{tikzcd}$";
  const captioned = withDiagramCaption(`D ${diagram} and \`${diagram}\``);
  expect(rendererIssues(editFixture(draft, "paper.md", tikzFence.repeat(30) + captioned))).toEqual([]);
  expect(rendererIssues(editFixture(draft, "paper.md", tikzFence.repeat(31) + captioned)))
    .toContainEqual(expect.objectContaining({ path: "paper.md", message: expect.stringMatching(/32 diagrams/) }));
});

test("validation measures TikZ formulas in captions in UTF-8 bytes", (): void => {
  const project = projectFixture();
  const draft = configure(project, { ...project.config, chapters: [], bibliography: undefined });
  const open = "\\begin{tikzcd}";
  const close = "\\end{tikzcd}";
  const padding = "é".repeat((32768 - Buffer.byteLength(open + close)) / 2);
  const boundary = open + padding + close;
  expect(Buffer.byteLength(boundary)).toBe(32768);
  expect(rendererIssues(editFixture(draft, "paper.md", withDiagramCaption(`$${boundary}$`)))).toEqual([]);
  const above = editFixture(draft, "paper.md", withDiagramCaption(`$${open}${padding}é${close}$`));
  expect(rendererIssues(above))
    .toContainEqual(expect.objectContaining({ path: "paper.md", message: expect.stringMatching(/32 KiB/) }));
});

test("an unfinished caption does not suppress diagram diagnostics elsewhere in the draft", (): void => {
  const project = projectFixture();
  const draft = configure(project, { ...project.config, chapters: [], bibliography: undefined });
  const unfinished = withDiagramCaption("<unsupported> $\\begin{tikzcd} A") + tikzFence.repeat(32);
  const snapshot = editFixture(draft, "paper.md", unfinished);
  expect(rendererIssues(snapshot))
    .toContainEqual(expect.objectContaining({ path: "paper.md", message: expect.stringMatching(/32 diagrams/) }));
  expect(toPublicationDocument(snapshot).markdown).toBe(unfinished);
});

test("deleted chapters leave membership while a missing bibliography remains an error", async (): Promise<void> => {
  const { root, store } = await vaultFixture();
  await rm(join(root, "chapters/01 Introduction.md"));
  await rm(join(root, "references.yaml"));
  const missing = await store.read("paper");
  expect(missing.config.chapters?.[0].file).toBe("chapters/02 Proof.md");
  expect(missing.config.bibliography).toBe("references.yaml");
  expect((): unknown => toPublicationDocument(missing)).toThrow(/references/);
  await writeFile(join(root, "chapters/01 Introduction.md"), "");
  await writeFile(join(root, "references.yaml"), "");
  const empty = await store.read("paper");
  expect(empty.revision).not.toBe(missing.revision);
  expect(rendererIssues(empty)).toEqual([]);
  expect(toPublicationDocument(empty).chapters[0].markdown).toBe("");
  expect(toPublicationDocument(empty).bibliography).toBe("");
});

test("native rename changes the chapter identity and title while preserving its content", async (): Promise<void> => {
  const {root,store} = await vaultFixture();
  const before = await store.read("paper"), intro = before.config.chapters![0];
  await rename(join(root,intro.file),join(root,"moved.md"));
  const after = await store.read("paper");
  expect(after.revision).not.toBe(before.revision);
  const moved = toPublicationDocument(after).chapters.find((chapter:{title:string}):boolean => chapter.title === "moved")!;
  expect(moved.id).not.toBe(intro.id);
  expect(moved.markdown).toBe(toPublicationDocument(before).chapters[0].markdown);
});

test("retired chapter lists are rejected without changing the manuscript", async (): Promise<void> => {
  const project = projectFixture();
  const text = JSON.stringify({...project.config, chapters: [{id:"old", title:"Old", file:"../outside.md"}]});
  const {store, root} = await vaultFixture(editFixture(project, "paper.json", text));
  await expect(store.read("paper")).rejects.toThrow(/Unrecognized key.*chapters/);
  expect(await readFile(join(root, "paper.json"), "utf8")).toBe(text);
});

test("reports a nested root from both levels without merging their manifests", async (): Promise<void> => {
  const { path, store } = await vaultFixture();
  await writeProject(path, { ...projectFixture(), root: "paper/sub" });
  await expect(store.read("paper")).rejects.toThrow(/nested/i);
  await expect(store.read("paper/sub")).rejects.toThrow(/nested/i);
  await writeProject(path, {...projectFixture(), root:""});
  await expect(store.read("paper")).rejects.toThrow(/nested/i);
});

test("unknown configuration fields yield an error and keep original files", async (): Promise<void> => {
  const project = projectFixture();
  const text = configText({ ...project.config, unknown_feature: { to_keep: true } } as PaperConfig);
  const { store, root } = await vaultFixture(editFixture(project, "paper.json", text));
  await expect(store.read("paper")).rejects.toThrow(/Unrecognized key.*unknown_feature/i);
  expect(await readFile(join(root, "paper.json"), "utf8")).toBe(text);

});

test("draft metadata gets defaults and a plain empty draft remains readable", async (): Promise<void> => {
  const project = projectFixture();
  const { root, store } = await vaultFixture(editFixture({...project,files:project.files.filter((file:SourceFile):boolean => !/\.md$/.test(file.path))}, "paper.md", ""));
  await writeFile(join(root, "paper.json"), '{"title":"","authors":"","abstract":""}');
  const snapshot = await store.read("paper");
  expect(snapshot.config).toEqual({
    title: "", authors: "", abstract: "", primary_category: "", secondary_categories: [], license: "",
  });
  expect(rendererIssues(snapshot)).toEqual([]);
  expect(toPublicationDocument(snapshot)).toMatchObject({ markdown: "", chapters: [], bibliography: "" });
});



test("CLI incoming snapshots and plugin recovery files do not register nested projects", async (): Promise<void> => {
  const { path, store } = await vaultFixture();
  for (const root of ["paper/.peerpedia/incoming-example", "paper/.peerpedia-obsidian/recovery/transaction"]) {
    await writeProject(path, { ...projectFixture(), root });
  }
  const snapshot = await store.read("paper");
  expect(snapshot.files).toHaveLength(4);
});

test("the CLI's empty bibliography setting declares no file", async (): Promise<void> => {
  const project = projectFixture();
  const configured = configure(project, { ...project.config, bibliography: "" });
  const { root, store } = await vaultFixture(configured);
  await rm(join(root, "references.yaml"));
  const snapshot = await store.read("paper");
  expect(snapshot.config.bibliography).toBe("");
  expect(rendererIssues(snapshot)).toEqual([]);
  expect(toPublicationDocument(snapshot).bibliography).toBe("");
});



test("manuscript membership and entered roots refuse reserved components before file inspection", async (): Promise<void> => {
  const paper = projectFixture(), {store} = await vaultFixture(paper);
  for (const reserved of [".PeerPedia", ".PEERPEDIA-OBSIDIAN", ".Obsidian", ".GIT"]) {
    const folder = "notes/" + reserved;
    expect((): readonly string[] => projectMembers({...paper.config, bibliography: folder + "/refs.yaml"})).toThrow(/unsafe project path/i);
    expect((): readonly string[] => projectMembers({...paper.config, chapters: [{id:"one",title:"One",file:folder + "/one.md"}]})).toThrow(/unsafe project path/i);
    await expect(store.read(folder + "/absent")).rejects.toThrow(/invalid file path/i);
  }
});

test("protects a custom config directory without treating its files as nested papers", async (): Promise<void> => {
  const project = projectFixture();
  const { path, vault } = await vaultFixture(project);
  const configDir = "paper/settings";
  await mkdir(join(path, configDir));
  await writeFile(join(path, configDir, "paper.json"), "private config");
  const store = new VaultProjectStore(path, Object.assign(vault, { configDir }));
  const snapshot = await store.read("paper");
  expect(snapshot.files.length).toBeGreaterThan(1);
  await expect(store.apply("paper", snapshot.revision, [
    { path: "settings/notes.md", beforeDigest: null, afterText: "do not write" },
  ])).rejects.toThrow(/configuration/i);
  await expect(store.read("paper/settings")).rejects.toThrow(/configuration/i);
  expect(await readFile(join(path, configDir, "paper.json"), "utf8")).toBe("private config");
});

for (const language of ["typst", "cetz", "tikzkit"]) {
  test(`validation includes ${language} in the shared diagram limits`, (): void => {
    const project = projectFixture();
    const draft = configure(project, { ...project.config, chapters: [], bibliography: undefined });
    const fence = (code: string): string => `~~~${language}\n${code}\n~~~\n`;
    const mixed = tikzFence.repeat(31) + fence("x");
    expect(rendererIssues(editFixture(draft, "paper.md", mixed))).toEqual([]);
    expect(rendererIssues(editFixture(draft, "paper.md", mixed + fence("x"))))
      .toContainEqual(expect.objectContaining({ path: "paper.md", message: expect.stringMatching(/32 diagrams/) }));
    expect(rendererIssues(editFixture(draft, "paper.md", fence("é".repeat(16385)))))
      .toContainEqual(expect.objectContaining({ path: "paper.md", message: expect.stringMatching(/32 KiB/) }));
    expect(rendererIssues(editFixture(draft, "paper.md", "````text\n" + fence("x").repeat(40) + "````"))).toEqual([]);
  });
}







test("ordinary code fences with diagram-like names are not diagrams", (): void => {
  const draft = configure(projectFixture(), {...projectFixture().config, chapters:[],bibliography:undefined});
  for (const language of ["tikz", "typst", "cetz", "tikzkit"]) {
    const source = `~~~${language}{example}\ncode\n~~~\n`.repeat(33);
    expect(rendererIssues(editFixture(draft, "paper.md", source))).toEqual([]);
  }
});

test("bibliography paths keep YAML extensions and reject Markdown files", async (): Promise<void> => {
  const {parsePaperConfig} = await import("../src/project/store");
  const {chapters: _, ...metadata} = projectFixture().config;
  for (const bibliography of ["references.yaml","library/refs.yml"])
    expect(parsePaperConfig(JSON.stringify({...metadata,bibliography})).bibliography).toBe(bibliography);
  for (const bibliography of ["references.md","chapters/Refs.md","paper.md"])
    expect((): unknown => parsePaperConfig(JSON.stringify({...metadata,bibliography}))).toThrow();
});
