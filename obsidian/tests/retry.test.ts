import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Vault } from "obsidian";
import { afterEach, beforeEach, expect, test } from "vitest";
import { VaultProjectStore } from "./vault";
import { prepareSubmission } from "../src/remote/submit";
import { importChanges } from "../src/remote/import";
import type { HttpResponse, Transport, VerifiedSnapshot } from "../src/remote/types";
import { account, details, origin, project, root, snapshot } from "./fixtures/publishing";
import { readFile, readdir } from "node:fs/promises";
import { vi } from "vitest";
import { VaultFiles } from "../src/project/vault-files";
import original from "../../tests/fixtures/publication-protocol/v4.json";
import { binding, receipt, rehash } from "./fixtures/publishing";
import { SubmissionController } from "../src/remote/controller";
import type { RenderPage as RenderResponsePage, RenderRequest, RenderResponse } from "../renderer/protocol";
import type { PreparedSubmission } from "../src/remote/submit";
import { PeerpediaApi } from "../src/remote/api";
import { applyMerge, planMergedFiles, prepareMerge, resolveMerge } from "../src/remote/merge";
import { verifySnapshot } from "../src/remote/verify";

declare const __PEERPEDIA_ANCHORED__: string;
let vault: string, store: VaultProjectStore;
function reopen(): VaultProjectStore { return new VaultProjectStore(vault,{} as Pick<Vault,"on"|"offref">); }
beforeEach(async (): Promise<void> => {
  vault = await mkdtemp(join(tmpdir(),"peerpedia-submit-"));
  store = reopen();
  await store.create(root,importChanges(snapshot));
});
afterEach(async (): Promise<void> => { await rm(vault,{recursive:true,force:true}); });
function response(status: number, raw: unknown): HttpResponse { return {status,headers:{},body:Buffer.from(JSON.stringify(raw))}; }
async function retrySubmission(store: VaultProjectStore, root: string, username: string, token: string, transport: Transport): Promise<VerifiedSnapshot> {
  const controller = new SubmissionController(store, (): {origin: string; username: string; secret: string} => ({origin, username, secret: "fixture"}),
    (): string => token, transport, vi.fn());
  return controller.retry(root, ((await store.submissions.pending(root))?.request)!);
}

test("lost response fences new publishes, reopens the frozen bytes after a local edit and checks actual token owner", async (): Promise<void> => {
  const request = prepareSubmission(project,null,account,"publish",details);
  const posts: [string,string][] = [];
  let user = account.username;
  const transport: Transport = {async request(site: string, route: string, method: string, headers: Readonly<Record<string,string>>, body: Uint8Array|null): Promise<HttpResponse> {
    expect(site).toBe(origin);
    if (route === "/api/v1/me/") return response(200,{...account,expires_at:account.expiresAt,username:user});
    expect(method).toBe("POST");
    posts.push([headers["Idempotency-Key"]!,Buffer.from(body!).toString()]);
    throw new Error("lost");
  }};
  await store.submissions.persistRequest(root,request);
  await expect(store.submissions.sendPrepared(root,request,"token",transport)).rejects.toThrow("lost");
  await writeFile(join(vault,root,"chapters/引言.md"),"later local edit");
  const reopened = reopen();
  await expect(reopened.submissions.persistRequest(root,prepareSubmission(await reopened.read(root),null,account,"publish",details))).rejects.toThrow();
  user = "other";
  await expect(retrySubmission(reopened,root,account.username,"different-token",transport)).rejects.toThrow();
  expect(posts).toHaveLength(1);
  user = account.username;
  await expect(retrySubmission(reopened,root,user,"replacement-token",transport)).rejects.toThrow("lost");
  expect(posts).toEqual([[request.id,request.payloadJson],[request.id,request.payloadJson]]);
});

function site(push:()=>HttpResponse|Promise<HttpResponse>):Transport {
  return {async request(_origin:string,route:string):Promise<HttpResponse> {
    if (route==="/api/v1/me/") return response(200,{...account,expires_at:account.expiresAt});
    if (route==="/api/v1/submissions/"+snapshot.submissionId+"/") return response(200,{...original,status:"pending",pull_request:{id:binding.activePr!.id,snapshot:1}});
    if (route==="/api/v1/categories/") return response(200,{categories:["cs.AI","cs.PL","math.AG"].map((code:string):object=>({code,name:code}))});
    if (route==="/api/v1/licenses/") return response(200,{licenses:[{code:"CC-BY-4.0",label:"CC BY",url:"/license/"}]});
    if (route!=="/api/v1/push/") throw new Error("unexpected route "+route);
    return push();
  }};
}
test.each([401,429,404,500])("HTTP %s keeps the request until manual retry with replacement credentials",async (status:number):Promise<void>=>{
  const request = prepareSubmission(project,null,account,"publish",details);
  let posts = 0;
  const transport = site(():HttpResponse => { ++posts; return posts===1 ? response(status,{error:{code:"not_found"}}) : response(200,receipt(null)); });
  await store.submissions.persistRequest(root,request);
  await expect(store.submissions.sendPrepared(root,request,"temporary-secret",transport)).rejects.toThrow(String(status));
  expect(posts).toBe(1);
  expect((await reopen().submissions.pending(root))?.request ?? null).toEqual(request);
  const success = await retrySubmission(reopen(),root,account.username,"replacement-secret",transport);
  expect(((await store.readBindingVersion(root)).binding)?.acceptedBase).toEqual(success);
  expect(posts).toBe(2);
});
test("first definite document rejection releases the slot; a valid but different receipt keeps it pending",async ():Promise<void>=>{
  const request = prepareSubmission(project,null,account,"publish",details);
  await store.submissions.persistRequest(root,request);
  await expect(store.submissions.sendPrepared(root,request,"secret",site(():HttpResponse=>response(400,{error:{code:"invalid_document"}})))).rejects.toThrow();
  expect((await store.submissions.pending(root))?.request ?? null).toBeNull();
  const next = prepareSubmission(project,null,account,"publish",details);
  await store.submissions.persistRequest(root,next);
  const wrong = receipt(null); wrong.manifest.title+="different";
  await expect(store.submissions.sendPrepared(root,next,"secret",site(():HttpResponse=>response(201,rehash(wrong))))).rejects.toThrow();
  expect((await store.submissions.pending(root))?.request ?? null).toEqual(next);
  expect((await store.readBindingVersion(root)).binding).toBeNull();
});
test.each(["binding.json","-complete.json"])("crash before %s publication keeps the receipt; reopened recovery performs no second POST",async (suffix:string):Promise<void>=>{
  const request = prepareSubmission(project,null,account,"publish",details);
  await store.submissions.persistRequest(root,request);
  const post = vi.fn(():HttpResponse=>response(201,receipt(null)));
  const change = VaultFiles.prototype.change;
  const writeFault = vi.spyOn(VaultFiles.prototype,"change").mockImplementation(async function(this:VaultFiles,path:string,before:string|null,after:string|null):Promise<void> {
    if (suffix === "binding.json" && path.endsWith("/binding.json")) throw new Error("after receipt");
    await change.call(this,path,before,after);
  });
  const rename = VaultFiles.prototype.rename;
  const fault = vi.spyOn(VaultFiles.prototype,"rename").mockImplementation(async function(this:VaultFiles,from:string,to:string):Promise<void> {
    if (to.endsWith(suffix)) throw new Error("after receipt");
    await rename.call(this,from,to);
  });
  try { await expect(store.submissions.sendPrepared(root,request,"synthetic-bearer",site(post))).rejects.toThrow("after receipt"); }
  finally { fault.mockRestore(); writeFault.mockRestore(); }
  const folder = join(vault,root,".peerpedia-obsidian");
  const bytes = await readFile(join(folder,"submit-pending.json"),"utf8");
  expect(bytes).toContain(receipt(null).hash);
  expect(bytes).not.toContain("synthetic-bearer");
  const resumed = reopen();
  expect((await resumed.submissions.pending(root))?.receipt).toBeDefined();
  const result = await resumed.submissions.sendPrepared(root,request,"",{request:vi.fn()});
  expect((await resumed.readBindingVersion(root)).binding).toMatchObject({acceptedBase:result,workingBase:result});
  expect((await resumed.submissions.pending(root))?.request ?? null).toBeNull();
  expect(await readdir(folder)).not.toContain("binding-history");
  expect(post).toHaveBeenCalledTimes(1);
});
test("new proposal supersedes the old association without promoting accepted or working bases",async ():Promise<void>=>{
  const old = {...binding,proposalSource:{id:binding.activePr!.id,number:2,snapshot}};
  await store.saveBinding(root,old,null);
  const request = prepareSubmission(project,old,account,"new-pr",details);
  await store.submissions.persistRequest(root,request);
  await expect(store.saveBinding(root,{...old},(await store.readBindingVersion(root)).digest)).rejects.toThrow();
  const pr = "00000000-0000-0000-0000-0000000000ee";
  const result = await store.submissions.sendPrepared(root,request,"private-bearer",site(():HttpResponse=>response(201,receipt(snapshot.hash,pr))));
  const next = (await store.readBindingVersion(root)).binding;
  expect(next).toMatchObject({acceptedBase:snapshot,workingBase:snapshot,lastSubmitted:result,activePr:{id:pr,hash:result.hash,status:"pending"}});
  expect(next?.proposalSource).toMatchObject({id:pr,number:1,snapshot:result});
});
test("formal failure, a stale renderer result, changed local revision, and a divergent native pane stop confirmation",async ():Promise<void>=>{
  const post = vi.fn(():HttpResponse=>response(201,receipt(null)));
  const render = vi.fn(async (req:RenderRequest):Promise<RenderResponse>=>({id:req.id,revision:req.revision,pages:req.document.chapters.map((ch:RenderRequest["document"]["chapters"][number]):RenderResponsePage => ({id:ch.id,title:ch.title,html:"<p>test</p>"}))}));
  const controller = new SubmissionController(store,():{origin:string;username:string;secret:string}=>({origin,username:account.username,secret:"fixture"}),
    (): string => "new-bearer",site(post),render);
  const signal = new AbortController().signal;
  render.mockImplementationOnce(async (req:RenderRequest):Promise<RenderResponse>=>({id:req.id,revision:req.revision,error:{message:"invalid formula"}}));
  await expect(controller.review(root,"publish",details,signal)).rejects.toThrow("invalid formula");
  render.mockImplementationOnce(async (req:RenderRequest):Promise<RenderResponse>=>({id:req.id,revision:"previous",pages:[]}));
  await expect(controller.review(root,"publish",details,signal)).rejects.toThrow(/revision/);
  const preview = await controller.review(root,"publish",details,signal);
  const draft = new VaultProjectStore(vault,{} as Pick<Vault,"on"|"offref">,{buffers:(path:string):readonly string[]=>path.endsWith("引言.md")?["live unsaved"]:[]});
  await expect(draft.submissions.persistRequest(root,preview.request)).rejects.toThrow();
  await writeFile(join(vault,root,"chapters/引言.md"),"edit after preview");
  await expect(controller.confirm(preview,():boolean=>true)).rejects.toThrow(/changed/);
  expect((await store.submissions.pending(root))?.request ?? null).toBeNull();
  expect(post).not.toHaveBeenCalled();
});
test("one in-flight operation per paper blocks competing submissions while native edits remain available",async ():Promise<void>=>{
  let started!:()=>void, release!:()=>void;
  const start = new Promise<void>((resolve:()=>void):void=>{ started=resolve; });
  const waiting = new Promise<void>((resolve:()=>void):void=>{ release=resolve; });
  const request:PreparedSubmission = prepareSubmission(project,null,account,"publish",details);
  await store.submissions.persistRequest(root,request);
  const original = store.submissions.sendPrepared(root,request,"old-bearer",site(async ():Promise<HttpResponse>=>{
    started(); await waiting; return response(201,receipt(null));
  }));
  await start;
  try {
    const competitor = reopen();
    await expect(competitor.submissions.pending(root)).rejects.toThrow(/being saved/);
    await expect(competitor.submissions.persistRequest(root,prepareSubmission(project,null,account,"publish",details))).rejects.toThrow(/being saved/);
    await expect(retrySubmission(competitor,root,account.username,"new-bearer",site(():HttpResponse=>response(409,{error:{code:"stale_base"}})))).rejects.toThrow();
    await writeFile(join(vault,root,"chapters/引言.md"), "edit during network request");
    expect((await competitor.read(root)).revision).not.toBe(request.sourceRevision);
  } finally { release(); }
  expect((await original).hash).toBe(receipt(null).hash);
  expect((await store.submissions.pending(root))?.request ?? null).toBeNull();
});

test("a later accepted proposal migrates only on confirmed merge and keeps edits after submission",async ():Promise<void>=>{
  await store.saveBinding(root,binding,null);
  const request = prepareSubmission(project,binding,account,"append-pr",details);
  await store.submissions.persistRequest(root,request,undefined,undefined,{id:binding.activePr!.id,submissionId:binding.activePr!.submissionId,hash:binding.activePr!.hash,number:1});
  const raw = receipt(snapshot.hash,binding.activePr!.id,2);
  const pending = await store.submissions.sendPrepared(root,request,"local-bearer",site(():HttpResponse=>response(201,raw)));
  expect(((await store.readBindingVersion(root)).binding)?.acceptedBase.hash).toBe(snapshot.hash);
  const path = join(vault,root,"chapters/引言.md");
  const newer = await readFile(path,"utf8")+"\nUnsubmitted edit";
  await writeFile(path,newer);
  const accepted = verifySnapshot({...raw,status:"accepted"});
  const api = new PeerpediaApi(origin,{request:vi.fn()});
  vi.spyOn(api,"current").mockResolvedValue(accepted);
  vi.spyOn(api,"prs").mockResolvedValue([{...binding.activePr!,status:"accepted",submissionId:accepted.submissionId,hash:accepted.hash}]);
  const edited = await store.read(root);
  const comparison = await prepareMerge(edited,"accepted",store,api);
  expect(comparison.base).toEqual(pending);
  const changes = comparison.result.source;
  await applyMerge(comparison,changes,store);
  expect(await readFile(path,"utf8")).toBe(newer);
  expect((await store.readBindingVersion(root)).binding).toMatchObject({acceptedBase:accepted,workingBase:accepted,lastSubmitted:pending});
});
test("journal tampering is detected before contacting any site",async ():Promise<void>=>{
  const request = prepareSubmission(project,null,account,"publish",details);
  await store.submissions.persistRequest(root,request);
  const path = join(vault,root,".peerpedia-obsidian/submit-pending.json");
  const row: {data:{request:PreparedSubmission}} = JSON.parse(await readFile(path,"utf8"));
  row.data.request.origin = "https://wrong.invalid";
  await writeFile(path,JSON.stringify(row));
  const contact = vi.fn();
  await expect(retrySubmission(reopen(),root,account.username,"private-bearer",{request:contact})).rejects.toThrow();
  expect(contact).not.toHaveBeenCalled();
});

test("a documented credential rejection followed by a definite stale response releases the request",async ():Promise<void>=>{
  await store.saveBinding(root,binding,null);
  const request = prepareSubmission(project,binding,account,"new-pr",details);
  await store.submissions.persistRequest(root,request);
  await expect(store.submissions.sendPrepared(root,request,"expired-secret",site(():HttpResponse=>response(401,{error:{code:"invalid_token"}})))).rejects.toThrow();
  await expect(retrySubmission(store,root,account.username,"replacement-secret",site(():HttpResponse=>response(409,{error:{code:"stale_base"}})))).rejects.toThrow();
  expect((await store.submissions.pending(root))?.request ?? null).toBeNull();
});

test("append requires a reviewed predecessor and reuses it after restart",async ():Promise<void>=>{
  await store.saveBinding(root,binding,null);
  const req = prepareSubmission(project,binding,account,"append-pr",details), previous = binding.activePr!;
  const exact = vi.spyOn(PeerpediaApi.prototype,"proposalSnapshot").mockResolvedValue({snapshot:{...snapshot,status:"pending"},proposal:{id:previous.id,number:6}});
  const first = site(():HttpResponse=>{throw new Error("lost response");});
  try {
    await expect(store.submissions.persistRequest(root,req)).rejects.toThrow();
    await store.submissions.persistRequest(root,req,undefined,undefined,{id:previous.id,submissionId:previous.submissionId,hash:previous.hash,number:6});
    await expect(store.submissions.sendPrepared(root,req,"test-token",first)).rejects.toThrow("lost response");
    expect(exact).not.toHaveBeenCalled();
    exact.mockRejectedValue(new Error("original frozen proof must be used"));
    const bad = {...receipt(snapshot.hash,previous.id,999),status:"superseded"};
    await expect(retrySubmission(reopen(),root,account.username,"test-token",site(():HttpResponse=>response(200,bad)))).rejects.toThrow();
    expect((await reopen().submissions.pending(root))?.request ?? null).toEqual(req);
    const good = {...bad,pull_request:{id:previous.id,snapshot:7}};
    await retrySubmission(reopen(),root,account.username,"test-token",site(():HttpResponse=>response(200,good)));
    expect(((await store.readBindingVersion(root)).binding)?.proposalSource?.number).toBe(7);
    expect(exact).not.toHaveBeenCalled();
  } finally {exact.mockRestore();}
});

test("a changed unrelated head prevents append but allows independent new-proposal review and confirmation",async ():Promise<void>=>{
  await store.saveBinding(root,binding,null);
  const head = binding.activePr!, newId = "00000000-0000-0000-0000-0000000000ee";
  const current = vi.spyOn(PeerpediaApi.prototype,"current").mockResolvedValue(snapshot);
  const prs = vi.spyOn(PeerpediaApi.prototype,"prs").mockResolvedValue([{...head,hash:"a".repeat(64)}]);
  const controller = new SubmissionController(store,():{origin:string;username:string;secret:string}=>({origin,username:account.username,secret:"fixture"}),
    (): string => "site-token",site(():HttpResponse=>response(201,receipt(snapshot.hash,newId))),
    async (req:RenderRequest):Promise<RenderResponse>=>({id:req.id,revision:req.revision,pages:req.document.chapters.map(
      (ch:RenderRequest["document"]["chapters"][number]):RenderResponsePage=>({id:ch.id,title:ch.title,html:"text"}))}));
  try {
    expect((await controller.open(root)).intent).toBe("new-pr");
    await expect(controller.review(root,"append-pr",details,new AbortController().signal)).rejects.toThrow();
    const review = await controller.review(root,"new-pr",details,new AbortController().signal);
    expect(JSON.parse(review.request.payloadJson)).not.toHaveProperty("pull_request_id");
    prs.mockResolvedValue([{...head,hash:"b".repeat(64)}]);
    await controller.confirm(review,():boolean=>true);
    expect(((await store.readBindingVersion(root)).binding)?.activePr?.id).toBe(newId);
  } finally {current.mockRestore(); prs.mockRestore();}
});

test("confirmation sends the reviewed predecessor without redundant preflight; restart keeps that predecessor",async ():Promise<void>=>{
  await store.saveBinding(root,binding,null);
  const head = binding.activePr!;
  const current = vi.spyOn(PeerpediaApi.prototype,"current").mockResolvedValue(snapshot);
  const prs = vi.spyOn(PeerpediaApi.prototype,"prs").mockResolvedValue([head]);
  const exact = vi.spyOn(PeerpediaApi.prototype,"proposalSnapshot").mockResolvedValue({snapshot:{...snapshot,status:"pending"},proposal:{id:head.id,number:6}});
  const post = vi.fn(():HttpResponse=>response(201,receipt(snapshot.hash,head.id,999)));
  const controller = new SubmissionController(store,():{origin:string;username:string;secret:string}=>({origin,username:account.username,secret:"fixture"}),
    (): string => "site-token",site(post),async (req:RenderRequest):Promise<RenderResponse>=>({
      id:req.id,revision:req.revision,pages:req.document.chapters.map((ch:RenderRequest["document"]["chapters"][number]):RenderResponsePage=>
        ({id:ch.id,title:ch.title,html:"<p>test</p>"}))}));
  try {
    const review = await controller.review(root,"append-pr",details,new AbortController().signal);
    exact.mockRejectedValue(new Error("confirmation must use the reviewed immutable predecessor"));
    await expect(controller.confirm(review,():boolean=>true)).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(1);
    expect(exact).toHaveBeenCalledTimes(1);
    const pending = JSON.parse(await readFile(join(vault,root,".peerpedia-obsidian/submit-pending.json"),"utf8"));
    expect(pending.data.head).toEqual({id:head.id,hash:head.hash,submissionId:head.submissionId,number:6});
    expect((await reopen().submissions.pending(root))?.request ?? null).toEqual(review.request);
    post.mockReturnValue(response(200,receipt(snapshot.hash,head.id,7)));
    await retrySubmission(reopen(),root,account.username,"site-token",site(post));
    expect(exact).toHaveBeenCalledTimes(1);
  } finally {current.mockRestore();prs.mockRestore();exact.mockRestore();}
});

test("old submission layouts are rejected without migration or a site request",async ():Promise<void>=>{
  const request = prepareSubmission(project,null,account,"publish",details);
  await store.submissions.persistRequest(root,request);
  const path = join(vault,root,".peerpedia-obsidian/submit-pending.json");
  const row = JSON.parse(await readFile(path,"utf8"));
  delete row.schema;
  await writeFile(path,JSON.stringify(row));
  const post = vi.fn(():HttpResponse=>response(200,receipt(null)));
  await expect(retrySubmission(reopen(),root,account.username,"site-token",site(post))).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
});
test("a verified saved receipt finishes offline even after later paper.json becomes unreadable",async ():Promise<void>=>{
  const req = prepareSubmission(project,null,account,"publish",details);
  await store.submissions.persistRequest(root,req);
  const change = VaultFiles.prototype.change;
  const fault = vi.spyOn(VaultFiles.prototype,"change").mockImplementation(async function(this:VaultFiles,path:string,before:string|null,after:string|null):Promise<void> {
    if (path.endsWith("/binding.json")) throw new Error("before binding");
    await change.call(this,path,before,after);
  });
  try { await expect(store.submissions.sendPrepared(root,req,"local-secret",site(():HttpResponse=>response(201,receipt(null))))).rejects.toThrow("before binding"); }
  finally { fault.mockRestore(); }
  const config = join(vault,root,"paper.json"), damaged = Buffer.from([255]);
  await writeFile(config,damaged);
  const reopened = reopen();
  await expect(reopened.read(root)).rejects.toThrow();
  await reopened.submissions.sendPrepared(root,req,"",{request:vi.fn()});
  expect((await reopened.submissions.pending(root))?.request ?? null).toBeNull();
  expect(await readFile(config)).toEqual(damaged);
});

test("corrupt current state is refused before network; restoring its original record resumes offline", async (): Promise<void> => {
  const request = prepareSubmission(project,null,account,"publish",details);
  await store.submissions.persistRequest(root,request);
  const change = VaultFiles.prototype.change;
  const fault = vi.spyOn(VaultFiles.prototype,"change").mockImplementation(async function(this:VaultFiles,path:string,before:string|null,after:string|null):Promise<void> {
    if (path.endsWith("/binding.json")) throw new Error("before binding");
    await change.call(this,path,before,after);
  });
  try { await expect(store.submissions.sendPrepared(root,request,"local-secret",site(():HttpResponse=>response(201,receipt(null))))).rejects.toThrow("before binding"); }
  finally { fault.mockRestore(); }
  const path = join(vault,root,".peerpedia-obsidian/submit-pending.json");
  const original = await readFile(path,"utf8");
  const damaged = JSON.parse(original);
  damaged.data.receipt.snapshot.status = "withdrawn";
  await writeFile(path,JSON.stringify(damaged));
  const transport = {request:vi.fn()};
  await expect(retrySubmission(reopen(),root,account.username,"local-secret",transport)).rejects.toThrow();
  await expect(reopen().submissions.sendPrepared(root,request,"",{request:vi.fn()})).rejects.toThrow();
  expect(transport.request).not.toHaveBeenCalled();
  await writeFile(path,original);
  await reopen().submissions.sendPrepared(root,request,"",{request:vi.fn()});
  expect((await reopen().submissions.pending(root))?.request ?? null).toBeNull();
});
