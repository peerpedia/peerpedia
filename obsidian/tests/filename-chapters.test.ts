import fs from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Vault } from "obsidian";
import { afterEach, expect, test } from "vitest";
import { VaultProjectStore } from "./vault";
import { toPublicationDocument } from "../src/project/publication";
import { configChange, newPaper } from "../src/project/management";
import type { SourceFile } from "../src/project/types";

const folders: string[] = [];
const config = {title:"Paper",authors:"Ada",abstract:"Example",primary_category:"math.GT",secondary_categories:[],license:"CC-BY-4.0"};
afterEach(async (): Promise<void> => {
  for (const path of folders.splice(0)) await fs.rm(path,{recursive:true,force:true});
});
async function paper(): Promise<{base:string;store:VaultProjectStore}> {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(),"peerpedia-filenames-")));
  folders.push(base);
  await fs.mkdir(join(base,"paper/chapters"),{recursive:true});
  await fs.writeFile(join(base,"paper/paper.json"),JSON.stringify(config));
  return {base,store:new VaultProjectStore(base,{} as Pick<Vault,"on"|"offref">)};
}

test("native file creation, rename and deletion determine chapter membership and identity",async (): Promise<void> => {
  const {base,store} = await paper();
  await fs.writeFile(join(base,"paper/chapters/10 Results.md"),"No heading needed.\n");
  await fs.writeFile(join(base,"paper/chapters/2 Methods.md"),"# A different body heading\n");
  let project = await store.read("paper");
  const doc = toPublicationDocument(project);
  expect(doc.chapters.map((c: {title:string}): string => c.title)).toEqual(["2 Methods","10 Results"]);
  expect(doc.markdown).toBe("# A different body heading\n\n\nNo heading needed.\n");
  const oldId = doc.chapters[0].id;
  await fs.rename(join(base,"paper/chapters/2 Methods.md"),join(base,"paper/chapters/1 Approach.md"));
  await fs.unlink(join(base,"paper/chapters/10 Results.md"));
  project = await store.read("paper");
  expect(toPublicationDocument(project).chapters).toEqual([{id:expect.any(String),title:"1 Approach",markdown:"# A different body heading\n"}]);
  expect(project.config.chapters![0].id).not.toBe(oldId);
  expect(JSON.parse(configChange(project,project.config).afterText!)).not.toHaveProperty("chapters");
});

test("hidden notes stay outside the paper",async (): Promise<void> => {
  const {base,store} = await paper();
  await fs.writeFile(join(base,"paper/chapters/Actual.md"),"Body");
  await fs.mkdir(join(base,"paper/.backup"));
  await fs.writeFile(join(base,"paper/.backup/private.md"),"Not a chapter");
  const project = await store.read("paper");
  expect(project.files.map((f:SourceFile):string => f.path)).toEqual(["paper.json","chapters/Actual.md"]);
  expect(toPublicationDocument(project).chapters[0].title).toBe("Actual");
});

test("duplicate filenames in different folders are rejected instead of sharing a chapter identity",async (): Promise<void> => {
  const {base,store} = await paper();
  await fs.writeFile(join(base,"paper/chapters/Intro.md"),"One");
  await fs.writeFile(join(base,"paper/Intro.md"),"Two");
  await expect(store.read("paper")).rejects.toThrow(/duplicate.*name/i);
});

test("new chaptered papers store metadata only and can be read immediately",async (): Promise<void> => {
  const {store} = await paper();
  const changes = newPaper("New",true);
  expect(JSON.parse(changes[0].afterText!)).not.toHaveProperty("chapters");
  const created = await store.create("new",changes);
  expect(toPublicationDocument(created).chapters[0].title).toBe("Introduction");
});

test("remote filenames are safe and duplicate titles never overwrite each other",async (): Promise<void> => {
  const {importChanges, localDocument} = await import("../src/remote/import");
  const {snapshot} = await import("./fixtures/publishing");
  const remote = {...snapshot,document:{...snapshot.document,chapters:[
    {id:"one",title:"../Same: title",markdown:"One"},
    {id:"two",title:"../Same: title",markdown:"Two"},
    {id:"three",title:"A",markdown:"Three"},
  ]}};
  const changes = importChanges(remote);
  const paths = changes.filter((f:{path:string}):boolean => /\.md$/.test(f.path)).map((f:{path:string}):string => f.path);
  expect(new Set(paths).size).toBe(3);
  expect(paths.every((path:string):boolean => /^chapters\/[^/:]+\.md$/.test(path))).toBe(true);
  expect(JSON.parse(changes.find((f:{path:string}):boolean => f.path === "paper.json")!.afterText!)).not.toHaveProperty("chapters");
  const {store} = await paper();
  const saved = await store.create("imported",changes);
  expect(toPublicationDocument(saved)).toEqual(localDocument(remote));
  expect(localDocument({...remote,document:toPublicationDocument(saved)})).toEqual(toPublicationDocument(saved));
});

test("a published native filename round-trips without acquiring a different chapter identity",async (): Promise<void> => {
  const {base,store} = await paper();
  const name = "A * B: question?.md";
  await fs.writeFile(join(base,"paper/chapters",name),"Body");
  const document = toPublicationDocument(await store.read("paper"));
  const {snapshot} = await import("./fixtures/publishing");
  const {localDocument} = await import("../src/remote/import");
  expect(localDocument({...snapshot,document})).toEqual(document);
});

test("Markdown bibliography files do not become chapters",async (): Promise<void> => {
  const {base,store} = await paper();
  await fs.writeFile(join(base,"paper/paper.json"),JSON.stringify({...config,bibliography:"references.md"}));
  await fs.writeFile(join(base,"paper/chapters/Body.md"),"Body");
  await fs.writeFile(join(base,"paper/references.md"),"# YAML comment");
  expect(toPublicationDocument(await store.read("paper")).chapters).toHaveLength(1);
});

test("remote removals delete chapter files through recovery and refuse unsaved edits",async (): Promise<void> => {
  const {base,store} = await paper();
  await fs.writeFile(join(base,"paper/chapters/1 Intro.md"),"Intro");
  await fs.writeFile(join(base,"paper/chapters/2 End.md"),"End");
  const project = await store.read("paper");
  const doc = toPublicationDocument(project);
  const {planMergedFiles} = await import("../src/remote/merge");
  const changes = planMergedFiles(project,{...doc,chapters:doc.chapters.slice(0,1),markdown:"Intro"});
  const editing = new VaultProjectStore(base,{} as Pick<Vault,"on"|"offref">,{
    buffers:(path:string):readonly string[] => path.endsWith("2 End.md") ? ["Unsaved ending"] : [],
  });
  await expect(editing.apply("paper",project.revision,changes)).rejects.toThrow(/unsaved/i);
  expect(await fs.readFile(join(base,"paper/chapters/2 End.md"),"utf8")).toBe("End");
  const updated = await store.apply("paper",project.revision,changes);
  expect(toPublicationDocument(updated).chapters).toHaveLength(1);
  await expect(fs.stat(join(base,"paper/chapters/2 End.md"))).rejects.toMatchObject({code:"ENOENT"});
  const journals = await fs.readdir(join(base,"paper/.peerpedia-obsidian/recovery"));
  expect(journals.length).toBeGreaterThan(0);
});

test("a single surviving root paper.md stays a chapter after a remote merge",async (): Promise<void> => {
  const {base,store} = await paper();
  await fs.writeFile(join(base,"paper/paper.md"),"Intro");
  await fs.writeFile(join(base,"paper/chapters/End.md"),"End");
  const project = await store.read("paper"), doc = toPublicationDocument(project);
  const kept = doc.chapters.find((chapter:{title:string}):boolean => chapter.title === "paper")!;
  const merged = {...doc,chapters:[kept],markdown:kept.markdown};
  const {planMergedFiles} = await import("../src/remote/merge");
  const updated = await store.apply("paper",project.revision,planMergedFiles(project,merged));
  expect(toPublicationDocument(updated)).toEqual(merged);
  expect(updated.config.chapters?.[0].file).toBe("chapters/paper.md");
});

test("an unrelated merge preserves a Markdown-path bibliography",async (): Promise<void> => {
  const {base,store} = await paper();
  await fs.writeFile(join(base,"paper/paper.json"),JSON.stringify({...config,bibliography:"references.md"}));
  await fs.writeFile(join(base,"paper/chapters/Intro.md"),"Intro");
  await fs.writeFile(join(base,"paper/references.md"),"# YAML comment");
  const project = await store.read("paper"), doc = toPublicationDocument(project);
  const {planMergedFiles} = await import("../src/remote/merge");
  const updated = await store.apply("paper",project.revision,planMergedFiles(project,{...doc,abstract:"New abstract"}));
  expect(toPublicationDocument(updated).bibliography).toBe("# YAML comment");
});

test("very long remote chapter titles are bounded without blocking the UI",async (): Promise<void> => {
  const {chapterFiles} = await import("../src/project/chapters");
  const started = performance.now();
  const [file] = chapterFiles([{id:"remote",title:"🧪".repeat(20_000)}]);
  expect(Buffer.byteLength(file)).toBeLessThan(255);
  expect(performance.now()-started).toBeLessThan(500);
},20_000);

test("disambiguating maximum-length remote names still produces valid filenames",async (): Promise<void> => {
  const {chapterFiles,chapterId} = await import("../src/project/chapters");
  const titles = ["A".repeat(252),"a".repeat(252)];
  const paths = chapterFiles(titles.map((title:string):{id:string;title:string} => ({id:chapterId(title+".md"),title})));
  expect(new Set(paths.map((path:string):string => path.toLowerCase())).size).toBe(2);
  for (const path of paths) expect(Buffer.byteLength(path.split("/").at(-1)!)).toBeLessThanOrEqual(255);
});
