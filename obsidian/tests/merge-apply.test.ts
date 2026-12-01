import { chapterId } from "../src/project/chapters";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Vault } from "obsidian";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { VaultProjectStore } from "./vault";
import { VaultFiles } from "../src/project/vault-files";
import { projectRevision, sourceDigest, type FileChange } from "../src/project/store";
import type { SourceFile } from "../src/project/types";
import { toPublicationDocument } from "../src/project/publication";
import { PeerpediaApi } from "../src/remote/api";
import { importChanges } from "../src/remote/import";
import { applyMerge, mergeDocuments, prepareMerge, planMergedFiles, resolveMerge } from "../src/remote/merge";
import type { RemoteBinding, RemoteCheck, VerifiedSnapshot } from "../src/remote/types";
import { verifySnapshot } from "../src/remote/verify";
import { first as raw1, previous as raw3, current as raw4, singleFile } from "./fixtures/versions";

const prior = verifySnapshot(raw3), current = verifySnapshot(raw4);
const origin = "https://fixture.invalid", root = "manuscript";
const binding: RemoteBinding = {schemaVersion:2,origin,paperId:prior.paperId,acceptedBase:current,workingBase:prior,
  lastSubmitted:null,activePr:null};
const events = {} as Pick<Vault,"on"|"offref">;
let vault: string;
let store: VaultProjectStore;
let api: PeerpediaApi;
beforeEach(async (): Promise<void> => {
  vault = await mkdtemp(join(tmpdir(),"peerpedia-merge-"));
  store = new VaultProjectStore(vault,events);
  await store.create(root,importChanges(prior),binding);
  api = new PeerpediaApi(origin,{request:vi.fn()});
  vi.spyOn(api,"current").mockResolvedValue(current);
  vi.spyOn(api,"prs").mockResolvedValue([]);
});
afterEach(async (): Promise<void> => { vi.restoreAllMocks(); await rm(vault,{recursive:true,force:true}); });

test("historical comparison uses its displayed target offline and refuses changed local files", async (): Promise<void> => {
  const project = await store.read(root);
  const comparison = await prepareMerge(project,"accepted",store,api);
  expect(comparison.base?.hash).toBe(prior.hash);
  expect((await store.readBindingVersion(root)).binding).toEqual(binding);
  const changes = comparison.result.source;
  vi.mocked(api.current).mockRejectedValue(new Error("offline"));
  await writeFile(join(vault,root,"paper.md"),"external");
  await expect(applyMerge(comparison,changes,store)).rejects.toThrow();
  expect(await readFile(join(vault,root,"paper.md"),"utf8")).toBe("external");
  await writeFile(join(vault,root,"paper.md"),prior.document.markdown);
  await applyMerge(comparison,changes,store);
  expect(((await store.readBindingVersion(root)).binding)?.workingBase.hash).toBe(current.hash);
  expect(api.current).toHaveBeenCalledTimes(1);
});
test("completed source journal recovers failed binding publication offline, changed files block recovery", async (): Promise<void> => {
  const project = await store.read(root), comparison = await prepareMerge(project,"accepted",store,api);
  const changes = comparison.result.source;
  const change = VaultFiles.prototype.change;
  const fault = vi.spyOn(VaultFiles.prototype,"change").mockImplementation(async function(this: VaultFiles, path: string, before: string|null, after: string|null):Promise<void> {
    if (path.endsWith("/binding.json")) throw new Error("fault during binding publish");
    await change.call(this,path,before,after);
  });
  await expect(applyMerge(comparison,changes,store)).rejects.toThrow();
  fault.mockRestore();
  expect((await store.readBindingVersion(root)).binding).toEqual(binding);
  const path = join(vault,root,"chapters/引言.md");
  const merged = await readFile(path,"utf8");
  await writeFile(path,"my new edit");
  const reopened = new VaultProjectStore(vault,events);
  await expect(reopened.recoverWrite(root)).rejects.toThrow();
  expect((await reopened.readBindingVersion(root)).binding).toEqual(binding);
  await writeFile(path,merged);
  await reopened.recoverWrite(root);
  expect(((await reopened.readBindingVersion(root)).binding)?.workingBase.hash).toBe(current.hash);
  expect(api.current).toHaveBeenCalledTimes(1);
});

test("new proposal head uses its retained local base and confirmation requires no network", async (): Promise<void> => {
  const submitted = verifySnapshot({...raw3,status:"pending"});
  const latest = verifySnapshot({...raw4,status:"pending"});
  const pr = {id:"00000000-0000-0000-0000-000000000abc",owner:"writer",submissionId:submitted.submissionId,hash:submitted.hash,status:"pending" as const};
  const head = {...pr,submissionId:latest.submissionId,hash:latest.hash};
  const bound = {...binding,acceptedBase:prior,workingBase:submitted,lastSubmitted:submitted,activePr:pr};
  await store.saveBinding(root,bound,(await store.readBindingVersion(root)).digest);
  vi.mocked(api.prs).mockResolvedValue([head]);
  const snapshot = vi.spyOn(api,"proposalSnapshot").mockImplementation(async (id:string):Promise<Awaited<ReturnType<PeerpediaApi["proposalSnapshot"]>>> =>
    id === latest.submissionId ? {snapshot:latest,proposal:{id:pr.id,number:3}} : {snapshot:submitted,proposal:{id:pr.id,number:1}});
  const project = await store.read(root), comparison = await prepareMerge(project,"proposal",store,api);
  expect(comparison.base).toEqual(submitted);
  expect((await store.readBindingVersion(root)).binding).toEqual(bound);
  const changes = comparison.result.source;
  vi.mocked(api.prs).mockRejectedValue(new Error("offline"));
  await applyMerge(comparison,changes,store);
  expect((await store.readBindingVersion(root)).binding).toMatchObject({acceptedBase:prior,workingBase:latest,lastSubmitted:submitted,activePr:head});
  expect(snapshot.mock.calls.map(([id]:[string]):string => id)).toEqual([latest.submissionId]);
});

test("unproved historic ancestry requires manual choices and a wrong proposal receipt cannot authorize a head", async (): Promise<void> => {
  const submitted = verifySnapshot({...raw3,status:"superseded"}), latest = verifySnapshot({...raw4,status:"pending"});
  const pr = {id:"00000000-0000-0000-0000-000000000abc",owner:"writer",submissionId:latest.submissionId,hash:latest.hash,status:"pending" as const};
  const bound = {...binding,workingBase:submitted,lastSubmitted:null,activePr:pr};
  await store.saveBinding(root,bound,(await store.readBindingVersion(root)).digest);
  vi.mocked(api.prs).mockResolvedValue([pr]);
  const exact = vi.spyOn(api,"proposalSnapshot").mockImplementation(async (id:string):Promise<Awaited<ReturnType<PeerpediaApi["proposalSnapshot"]>>> =>
    id === latest.submissionId ? {snapshot:latest,proposal:{id:pr.id,number:3}} : {snapshot:submitted,proposal:{id:pr.id,number:4}});
  const project = await store.read(root), comparison = await prepareMerge(project,"proposal",store,api);
  expect(comparison.base).toBeNull();
  expect(comparison.result.conflict).toBe(true);
  expect((): unknown => resolveMerge(comparison.result)).toThrow();
  await expect(applyMerge(comparison,comparison.result.source,store)).rejects.toThrow();
  exact.mockResolvedValueOnce({snapshot:latest,proposal:{id:latest.paperId,number:3}});
  await expect(prepareMerge(project,"proposal",store,api)).rejects.toThrow(/proposal version/i);
  expect((await store.readBindingVersion(root)).binding).toEqual(bound);
});

test("acceptance of the submitted proposal retains edits made locally since submitting", async (): Promise<void> => {
  const submitted = verifySnapshot({...raw3,status:"pending"});
  const bound = {...binding,workingBase:prior,lastSubmitted:submitted};
  await store.saveBinding(root,bound,(await store.readBindingVersion(root)).digest);
  vi.mocked(api.current).mockResolvedValue(prior);
  vi.spyOn(api,"proposalSnapshot").mockResolvedValue({snapshot:prior,proposal:null});
  await writeFile(join(vault,root,"paper.md"),"my later edit");
  const project = await store.read(root), comparison = await prepareMerge(project,"accepted",store,api);
  expect(comparison.base).toEqual(submitted);
  const changes = comparison.result.source;
  await applyMerge(comparison,changes,store);
  expect(await readFile(join(vault,root,"paper.md"),"utf8")).toBe("my later edit");
  expect((await store.readBindingVersion(root)).binding).toMatchObject({workingBase:prior,lastSubmitted:submitted});
});

test("an unsaved buffer and a cancel in the confirm recheck both precede intent publication", async (): Promise<void> => {
  const native = new VaultProjectStore(vault,events,{buffers:(path:string):readonly string[] => path.endsWith("paper.md") ? ["unsaved in pane"] : []});
  const project = await native.read(root), comparison = await prepareMerge(project,"accepted",native,api);
  const changes = comparison.result.source;
  await expect(applyMerge(comparison,changes,native,():boolean => false)).rejects.toThrow(/merge canceled/i);

  await expect(applyMerge(comparison,changes,native)).rejects.toThrow(/unsaved changes/i);
  expect((await native.readBindingVersion(root)).pendingWrite).toBe(false);
  expect((await native.read(root)).revision).toEqual(project.revision);
});

test("no files change before the journal; interrupted saves resume only over captured file versions", async (): Promise<void> => {
  const project = await store.read(root);
  const comparison = await prepareMerge(project,"accepted",store,api);
  const changes = comparison.result.source;
  const file = VaultFiles.prototype.file;
  const first = vi.spyOn(VaultFiles.prototype,"file").mockImplementation(async function(this:VaultFiles,path:string,body:string,mode?:number):Promise<void> {
    if (path.endsWith("/journal.json")) throw new Error("fixture before source journal");
    await file.call(this,path,body);
  });
  await expect(applyMerge(comparison,changes,store)).rejects.toThrow();
  first.mockRestore();
  const reopened = new VaultProjectStore(vault,events);
  expect((await reopened.readBindingVersion(root)).pendingWrite).toBe(false);
  expect((await reopened.readBindingVersion(root)).binding).toEqual(binding);
  expect((await reopened.readBindingVersion(root)).pendingWrite).toBe(false);
  const change = VaultFiles.prototype.change;
  const fault = vi.spyOn(VaultFiles.prototype,"change").mockImplementation(async function(this:VaultFiles,path:string,before:string|null,after:string|null):Promise<void> {
    if (path.endsWith("/chapters/结果.md")) throw new Error("fixture second chapter fault");
    await change.call(this,path,before,after);
  });
  await expect(applyMerge(comparison,changes,reopened)).rejects.toThrow();
  fault.mockRestore();
  // Manifest last: first created chapter is still outside the original membership.
  expect(await readFile(join(vault,root,"chapters/引言.md"),"utf8")).toBe(current.document.chapters[0].markdown);
  await writeFile(join(vault,root,"chapters/引言.md"), "later local draft");
  await expect(reopened.recoverWrite(root)).rejects.toThrow(/changed/);
  expect(await readFile(join(vault,root,"chapters/引言.md"),"utf8")).toBe("later local draft");
  expect((await reopened.readBindingVersion(root)).pendingWrite).toBe(true);
  expect((await reopened.readBindingVersion(root)).binding).toEqual(binding);
  await writeFile(join(vault,root,"chapters/引言.md"), current.document.chapters[0].markdown);
  await reopened.recoverWrite(root);
  expect((await reopened.readBindingVersion(root)).binding?.workingBase.hash).toBe(current.hash);
  expect((await reopened.readBindingVersion(root)).pendingWrite).toBe(false);
});

function version(n: number, markdown: string, base: VerifiedSnapshot, status: VerifiedSnapshot["status"]): VerifiedSnapshot {
  return verifySnapshot({...singleFile(n, markdown, base.hash), status});
}

test("after an accepted merge the last incorporated PR snapshot outranks the older last submission", async (): Promise<void> => {
  const accepted = verifySnapshot(raw1);
  const submitted = version(200,"first\nshared\nend",accepted,"pending");
  const incorporated = version(201,"middle\nshared\nend",accepted,"pending");
  const nextAccepted = version(202,accepted.document.markdown,accepted,"accepted");
  const latest = version(203,"middle\nshared\nnext",accepted,"pending");
  const pr = {id:"00000000-0000-0000-0000-000000000abc",owner:"writer",submissionId:incorporated.submissionId,hash:incorporated.hash,status:"pending" as const};
  const bookRoot = "cross";
  const setup = {...binding,acceptedBase:accepted,workingBase:incorporated,lastSubmitted:submitted,activePr:pr,proposalSource:{id:pr.id,number:2,snapshot:incorporated}};
  const book = await store.create(bookRoot,importChanges(incorporated),setup);
  vi.mocked(api.current).mockResolvedValue(nextAccepted);
  vi.mocked(api.prs).mockResolvedValue([{...pr,submissionId:latest.submissionId,hash:latest.hash}]);
  const comparison = await prepareMerge(book,"accepted",store,api);
  expect(comparison.base?.hash).toBe(accepted.hash);
  await applyMerge(comparison,comparison.result.source,store);
  await writeFile(join(vault,bookRoot,"paper.md"),"my later edit\nshared\nend");
  expect(((await store.readBindingVersion(bookRoot)).binding)?.workingBase.hash).toBe(nextAccepted.hash);
  const versions = [submitted,incorporated,latest];
  vi.spyOn(api,"proposalSnapshot").mockImplementation(async (id: string): Promise<Awaited<ReturnType<PeerpediaApi["proposalSnapshot"]>>> => {
    const i = versions.findIndex((v: VerifiedSnapshot): boolean => v.submissionId === id);
    return {snapshot:versions[i],proposal:{id:pr.id,number:i+1}};
  });
  const project = await store.read(bookRoot), update = await prepareMerge(project,"proposal",store,api);
  expect(update.base?.hash).toBe(incorporated.hash);
  expect(update.result.conflict).toBe(false);
  const merged = resolveMerge(update.result);
  expect(merged.markdown).toBe("my later edit\nshared\nnext");
  await applyMerge(update,update.result.source,store);
  expect((await store.readBindingVersion(bookRoot)).binding).toMatchObject({acceptedBase:nextAccepted,workingBase:latest,lastSubmitted:submitted});
});

test("restart after binding commit verifies its exact successor before closing the same intent", async (): Promise<void> => {
  const project = await store.read(root), comparison = await prepareMerge(project,"accepted",store,api);
  const changes = comparison.result.source;
  const rename = VaultFiles.prototype.rename;
  const fault = vi.spyOn(VaultFiles.prototype,"rename").mockImplementation(async function(this: VaultFiles,from:string,to:string):Promise<void> {
    if (from.endsWith("/write-pending.json")) throw new Error("fixture before intent archive");
    await rename.call(this,from,to);
  });
  await expect(applyMerge(comparison,changes,store)).rejects.toThrow();
  fault.mockRestore();
  const first = await store.readBindingVersion(root);
  expect(first).toMatchObject({pendingWrite:true,binding:{workingBase:current}});
  await expect(store.saveBinding(root,binding,first.digest)).rejects.toThrow(/unfinished file operation/i);
  const reopened = new VaultProjectStore(vault,events);
  await reopened.recoverWrite(root);
  expect(await reopened.readBindingVersion(root)).toMatchObject({pendingWrite:false,digest:first.digest});
});


test("accepted merge retains superseded historical proposal source and leaves newer head outstanding across reopen", async (): Promise<void> => {
  const parent = verifySnapshot(raw1);
  const historic = version(310,"old\nshared\nend",parent,"superseded");
  const accepted = version(311,parent.document.markdown,parent,"accepted");
  const newer = version(312,"old\nshared\nremote",parent,"pending");
  const head = {id:"00000000-0000-0000-0000-000000000abc",owner:"writer",submissionId:newer.submissionId,hash:newer.hash,status:"pending" as const};
  const bookRoot = "historical";
  const initial = {...binding,acceptedBase:parent,workingBase:historic,proposalSource:{id:head.id,number:2,snapshot:historic}};
  const book = await store.create(bookRoot,importChanges(historic),initial);
  vi.mocked(api.current).mockResolvedValue(accepted);
  vi.mocked(api.prs).mockResolvedValue([head]);
  const ordinal = 2;
  vi.spyOn(api,"proposalSnapshot").mockImplementation(async (id:string):Promise<Awaited<ReturnType<PeerpediaApi["proposalSnapshot"]>>> =>
    id === historic.submissionId ? {snapshot:historic,proposal:{id:head.id,number:ordinal}} : {snapshot:newer,proposal:{id:head.id,number:4}});
  const acceptedUpdate = await prepareMerge(book,"accepted",store,api);
  expect(acceptedUpdate.check.activePr).toEqual(head);
  expect((await store.readBindingVersion(bookRoot)).binding).toEqual(initial);
  await applyMerge(acceptedUpdate,acceptedUpdate.result.source,store);
  expect((await store.readBindingVersion(bookRoot)).binding).toMatchObject({workingBase:accepted,acceptedBase:accepted,activePr:null,lastSubmitted:null,proposalSource:{id:head.id,number:2,snapshot:historic}});
  await writeFile(join(vault,bookRoot,"paper.md"),"my edit\nshared\nend");
  const project = await store.read(bookRoot);
  const now = await prepareMerge(project,"proposal",store,api);
  expect(now.base?.hash).toBe(historic.hash);
  const reopened = new VaultProjectStore(vault,events);
  const again = await prepareMerge(project,"proposal",reopened,api);
  expect(again.base?.hash).toBe(historic.hash);
  const merge = resolveMerge(again.result);
  expect(merge.markdown).toBe("my edit\nshared\nremote");
  await applyMerge(again,again.result.source,reopened);
  const completed = (await reopened.readBindingVersion(bookRoot)).binding;
  expect(completed).toMatchObject({acceptedBase:accepted,workingBase:newer,activePr:head,lastSubmitted:null});
  expect(completed?.proposalSource).toMatchObject({id:head.id,number:4,snapshot:newer});
});

test("case-colliding remote addition is stopped before changing either source", async (): Promise<void> => {
  const project = await store.create("case-book",importChanges(current));
  const base = toPublicationDocument(project);
  const left = {id:chapterId("Appendix.md"),title:"Appendix",markdown:"# Appendix\n"};
  const right = {id:chapterId("appendix.md"),title:"appendix",markdown:"# appendix\n"};
  const edited = await store.apply(project.root,project.revision,planMergedFiles(project,{...base,chapters:[...base.chapters,left]}));
  const merged = mergeDocuments(base,toPublicationDocument(edited),{...base,chapters:[...base.chapters,right]});
  expect(():unknown => planMergedFiles(edited,resolveMerge(merged))).toThrow(/filename|Resolve all conflicts/i);
  expect(await readFile(join(vault,project.root,"chapters/Appendix.md"),"utf8")).toBe(left.markdown);
});
