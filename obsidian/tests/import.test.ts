import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Vault } from "obsidian";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { VaultProjectStore } from "./vault";
import { VaultFiles } from "../src/project/vault-files";
import type { ProjectStore } from "../src/project/store";
import { PeerpediaApi } from "../src/remote/api";
import { checkRemote } from "../src/remote/controller";
import { importPaper } from "../src/remote/import";
import type { HttpResponse, RemoteBinding, RemoteTarget } from "../src/remote/types";
import { first as old, previous as earlier, current } from "./fixtures/versions";
import { rehash } from "./fixtures/publishing";

let vault: string;
let store: VaultProjectStore;
const origin = "https://fixture.invalid";
const qualifier = old.paper_identifier;
const paper = old.manifest.paper_id;
const target: RemoteTarget = {kind:"snapshot", identifier:old.manifest.submission_id, expectedPaperIdentifier:qualifier};
const calls: string[] = [];
function api(status: number = 200, head: typeof current | typeof earlier = current): PeerpediaApi {
  return new PeerpediaApi(origin, {request: async (_origin: string, path: string): Promise<HttpResponse> => {
    calls.push(path);
    let body: unknown;
    if (path === "/api/v1/submissions/" + old.manifest.submission_id + "/") body = old;
    else if ([qualifier, paper].some((id: string): boolean => path === "/api/v1/papers/" + id + "/")) {
      body = {paper_id:paper,paper_identifier:qualifier,current:head};
    } else if (path === "/api/v1/papers/" + paper + "/prs/") body = {paper_id:paper,prs:[],next:null};
    else throw new Error("unexpected route");
    return {status, headers:{}, body:Buffer.from(JSON.stringify(body))};
  }});
}
beforeEach(async (): Promise<void> => {
  vault = await mkdtemp(join(tmpdir(),"peerpedia-import-"));
  store = new VaultProjectStore(vault, {} as Pick<Vault,"on"|"offref">);
  calls.length = 0;
});
afterEach(async (): Promise<void> => { vi.restoreAllMocks(); await rm(vault,{recursive:true,force:true}); });

test("version-qualified import keeps the exact historical source and records the verified current paper separately", async (): Promise<void> => {
  const projectStore: ProjectStore = {readBindingVersion:store.readBindingVersion.bind(store),create:store.create.bind(store),apply:store.apply.bind(store),
    read:store.read.bind(store)};
  await importPaper(target,"historical",api(),projectStore);
  expect(await readFile(join(vault,"historical/paper.md"),"utf8")).toBe(old.markdown);
  expect((await store.readBindingVersion("historical")).binding).toMatchObject({origin,paperId:paper,
    workingBase:{hash:old.hash},acceptedBase:{hash:current.hash},activePr:null,lastSubmitted:null});
  expect(calls).toEqual(["/api/v1/submissions/" + old.manifest.submission_id + "/", "/api/v1/papers/" + qualifier + "/"]);
});
test("chaptered import derives filenames and preserves exact source bytes and bibliography", async (): Promise<void> => {
  const result = await importPaper({kind:"paper",identifier:paper},"chaptered",api(),store);
  expect(result.config.chapters?.map((ch: {file:string}): string => ch.file)).toEqual(["chapters/引言.md","chapters/结果.md"]);
  for (const [i,ch] of result.config.chapters!.entries()) {
    expect(await readFile(join(vault,"chaptered",ch.file),"utf8")).toBe(current.chapters[i].markdown);
  }
  expect(await readFile(join(vault,"chaptered",result.config.bibliography!),"utf8")).toBe(current.bibliography);
  expect(calls).toEqual(["/api/v1/papers/" + paper + "/"]);
});
test("refuses every existing target including an empty directory", async (): Promise<void> => {
  await mkdir(join(vault,"occupied"));
  await expect(importPaper(target,"occupied",api(),store)).rejects.toThrow(/already exists/i);
  expect(await readdir(join(vault,"occupied"))).toEqual([]);
});
test("a valid snapshot qualified by a different paper fails before any vault write", async (): Promise<void> => {
  const other = structuredClone(old);
  other.manifest.paper_id = "00000000-0000-0000-0000-000000000002";
  rehash(other);
  const client = new PeerpediaApi(origin,{request:async (_origin: string, route: string): Promise<HttpResponse> => {
    calls.push(route);
    const body = route.startsWith("/api/v1/submissions/") ? old : {paper_id:other.manifest.paper_id,paper_identifier:qualifier,current:other};
    return {status:200,headers:{},body:Buffer.from(JSON.stringify(body))};
  }});
  await expect(importPaper(target,"mismatch",client,store)).rejects.toThrow(/different paper than the snapshot/i);
  expect(calls).toEqual(["/api/v1/submissions/" + old.manifest.submission_id + "/", "/api/v1/papers/" + qualifier + "/"]);
  expect(await readdir(vault)).toEqual([]);
});
test("unsafe chapter ids fail before a directory or projected chapter is created", async (): Promise<void> => {
  const client = api();
  const bad = await client.current(paper);
  bad.document.chapters = [{id:"../../escape",title:"bad",markdown:"bad"}];
  vi.spyOn(client,"current").mockResolvedValue(bad);
  await expect(importPaper({kind:"paper",identifier:paper},"nested",client,store)).rejects.toThrow(/chapter/i);
  expect(await readdir(vault)).toEqual([]);
});
test("closing the form while the current response is pending cancels before commit", async (): Promise<void> => {
  const client = api();
  const head = await client.current(paper);
  let live = true;
  vi.spyOn(client,"current").mockImplementation(async (): Promise<typeof head> => { live = false; return head; });
  await expect(importPaper(target,"cancelled",client,store,():boolean => live)).rejects.toThrow(/canceled|changed/i);
  expect(await readdir(vault)).toEqual([]);
});
test("an interrupted binding commit is reported and recoverable after restart without another request", async (): Promise<void> => {
  const change = VaultFiles.prototype.change;
  vi.spyOn(VaultFiles.prototype,"change").mockImplementation(async function(this:VaultFiles,path:string,before:string|null,after:string|null):Promise<void> {
    if (path.endsWith("/binding.json")) throw new Error("disk interrupted");
    await change.call(this,path,before,after);
  });
  await expect(importPaper(target,"partial",api(),store)).rejects.toThrow();
  expect(await readFile(join(vault,"partial/paper.md"),"utf8")).toBe(old.markdown);
  vi.restoreAllMocks();
  const reopened = new VaultProjectStore(vault, {} as Pick<Vault,"on"|"offref">);
  expect(await reopened.readBindingVersion("partial")).toMatchObject({pendingWrite:true,binding:null});
  await writeFile(join(vault,"partial/paper.md"),"post-interruption local work");
  await expect(reopened.recoverWrite("partial")).rejects.toThrow(/changed/i);
  expect(await readFile(join(vault,"partial/paper.md"),"utf8")).toBe("post-interruption local work");
  await writeFile(join(vault,"partial/paper.md"),old.markdown);
  await reopened.recoverWrite("partial");
  expect((await reopened.readBindingVersion("partial")).binding).toMatchObject({workingBase:{hash:old.hash},acceptedBase:{hash:current.hash}});
  expect(calls).toHaveLength(2);
});
test("an explicit check preserves local edits and working base, and a subsequent hidden/401 failure preserves binding bytes", async (): Promise<void> => {
  await importPaper(target,"edit",api(200,earlier),store);
  await writeFile(join(vault,"edit/paper.md"),"local changes");
  const check = await checkRemote((await store.readBindingVersion("edit")).binding!,api());
  expect(check.current.hash).toBe(current.hash);
  const before = await store.readBindingVersion("edit");
  expect(before.binding).toMatchObject({workingBase:{hash:old.hash},acceptedBase:{hash:earlier.hash}});
  for (const status of [404,401,503]) await expect(checkRemote(before.binding!,api(status))).rejects.toThrow(String(status));
  expect(await store.readBindingVersion("edit")).toEqual(before);
  expect(await readFile(join(vault,"edit/paper.md"),"utf8")).toBe("local changes");
});

test("a missing bound proposal or a mismatched site leaves the project's binding intact", async (): Promise<void> => {
  const project = await importPaper(target,"proposal",api(),store);
  const {binding,digest} = await store.readBindingVersion(project.root);
  const withPr: RemoteBinding = {...binding!,activePr:{id:"00000000-0000-0000-0000-000000000099",hash:old.hash,
    submissionId:old.manifest.submission_id,owner:"synthetic",status:"pending"}};
  await store.saveBinding(project.root,withPr,digest);
  const before = await store.readBindingVersion(project.root);
  await expect(checkRemote(before.binding!,api())).rejects.toThrow(/linked proposal is currently unavailable/i);
  expect(await store.readBindingVersion(project.root)).toEqual(before);
  const lastCall = calls.length;
  await expect(checkRemote({...withPr,origin:"https://another.invalid"},api())).rejects.toThrow(/selected site/i);
  expect(calls).toHaveLength(lastCall);
});

test("a crash immediately after the shared write intent resumes import offline without manuscript files", async (): Promise<void> => {
  const file = VaultFiles.prototype.file;
  const fault = vi.spyOn(VaultFiles.prototype,"file").mockImplementation(async function(this:VaultFiles,path:string,text:string):Promise<void> {
    await file.call(this,path,text);
    if (path.endsWith("write-pending.json")) throw new Error("intent saved");
  });
  await expect(importPaper(target,"early",api(),store)).rejects.toThrow();
  expect(await readdir(join(vault,"early"))).toEqual([".peerpedia-obsidian"]);
  expect(await readdir(join(vault,"early/.peerpedia-obsidian"))).toEqual(["recovery", "write-pending.json"]);
  fault.mockRestore();
  const reopened = new VaultProjectStore(vault,{} as Pick<Vault,"on"|"offref">);
  await reopened.recoverWrite("early");
  expect(await readFile(join(vault,"early/paper.md"),"utf8")).toBe(old.markdown);
  expect((await reopened.readBindingVersion("early")).binding).toMatchObject({workingBase:{hash:old.hash},acceptedBase:{hash:current.hash}});
  expect(calls).toHaveLength(2);
});

test("partial chapter recovery checks every present member and native draft before restoring only missing files", async (): Promise<void> => {
  const change = VaultFiles.prototype.change;
  const fault = vi.spyOn(VaultFiles.prototype,"change").mockImplementation(async function(this:VaultFiles,path:string,before:string|null,after:string|null):Promise<void> {
    if (path === "partial-chapters/chapters/结果.md") throw new Error("interrupted second chapter");
    await change.call(this,path,before,after);
  });
  const root = "partial-chapters";
  await expect(importPaper({kind:"paper",identifier:paper},root,api(),store)).rejects.toThrow();
  fault.mockRestore();
  const chapter = join(vault,root,"chapters/引言.md"), missing = join(vault,root,"chapters/结果.md");
  const inode = (await stat(chapter)).ino;
  const exact = current.chapters[0].markdown;
  expect(await readFile(chapter,"utf8")).toBe(exact);
  let drafts: readonly string[] = [];
  const reopened = new VaultProjectStore(vault,{} as Pick<Vault,"on"|"offref">,{
    buffers:(path: string): readonly string[] => path === root + "/chapters/引言.md" ? drafts : [],
  });
  await writeFile(chapter,"external version");
  await expect(reopened.recoverWrite(root)).rejects.toThrow(/changed/i);
  expect(await readFile(chapter,"utf8")).toBe("external version");
  await expect(stat(missing)).rejects.toMatchObject({code:"ENOENT"});
  await writeFile(chapter,exact);
  drafts = ["unsaved native work"];
  await expect(reopened.recoverWrite(root)).rejects.toThrow(/unsaved changes/i);
  await expect(stat(missing)).rejects.toMatchObject({code:"ENOENT"});
  expect((await reopened.readBindingVersion(root)).binding).toBeNull();
  drafts = [];
  await reopened.recoverWrite(root);
  expect((await stat(chapter)).ino).toBe(inode);
  expect(await readFile(missing,"utf8")).toBe(current.chapters[1].markdown);
  expect(await readFile(join(vault,root,"references.yaml"),"utf8")).toBe(current.bibliography);
  expect((await reopened.readBindingVersion(root)).binding).toMatchObject({workingBase:{hash:current.hash}});
  expect(calls).toHaveLength(1);
});

test("remote check never overwrites a concurrent binding commit", async (): Promise<void> => {
  await importPaper(target, "race", api(), store);
  const before = await store.readBindingVersion("race");
  await checkRemote(before.binding!, api());
  expect(await store.readBindingVersion("race")).toEqual(before);
  const remote = api();
  const current = remote.current.bind(remote);
  vi.spyOn(remote, "current").mockImplementationOnce(async (id: string): ReturnType<typeof current> => {
    await store.saveBinding("race", {...before.binding!,lastSubmitted:before.binding!.workingBase}, before.digest);
    return current(id);
  });
  await checkRemote(before.binding!, remote);
  expect((await store.readBindingVersion("race")).binding?.lastSubmitted).toEqual(before.binding!.workingBase);
});
