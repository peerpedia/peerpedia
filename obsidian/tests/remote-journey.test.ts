import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { VaultProjectStore } from "../src/host/vault-store";
import { testVault } from "./vault";
import { projectFixture } from "./fixtures";
import { PeerpediaApi } from "../src/remote/api";
import { NodeTransport } from "../src/remote/transport";
import { prepareSubmission } from "../src/remote/submit";
import { send, linkTo, loadBinding, requireCurrent } from "../src/remote/session";
import { localDocument, importChanges } from "../src/remote/import";
import { mergeDocuments, resolveMerge, planMergedFiles } from "../src/remote/merge";
import { toPublicationDocument } from "../src/project/publication";
import type { FileChange } from "../src/project/store";
import type { SourceFile } from "../src/project/types";
import { startDjangoServer, startFixtureServer, type JourneySite } from "./fixtures/test-server";

async function journey(site: JourneySite): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(),"peerpedia-minimal-journey-"));
  try {
    const store = new VaultProjectStore(dir,testVault(dir));
    const api = new PeerpediaApi(site.origin,new NodeTransport(site.origin));
    const wire = new NodeTransport(site.origin);
    const account = await api.me(site.token);
    const project = await store.create("paper",projectFixture().files.map((file:SourceFile):FileChange => ({path:file.path,beforeDigest:null,afterText:file.text})));
    const initial = prepareSubmission(project,null,account,"publish",{explanation:"Initial publication.",aiAssisted:false});
    if (site.loseNextResponse) {
      site.loseNextResponse();
      await expect(send(initial,site.token,wire)).rejects.toThrow();
    }
    const first = await send(initial,site.token,wire);
    expect((await send(initial,site.token,wire)).snapshot.submissionId).toBe(first.snapshot.submissionId);
    expect(await site.counts()).toEqual({papers:1,snapshots:1,proposals:0});
    expect(first.snapshot.document.chapters[0].title).toBe("Introduction");
    const imported = await store.create("download",importChanges(first.snapshot));
    expect(imported.config.chapters?.map((item:{title:string}):string => item.title)).toEqual(["Introduction","Proof"]);
    let link = linkTo(site.origin,first.snapshot);
    const loaded = await loadBinding(link,api);
    await requireCurrent(loaded.binding,api);
    const file = imported.files.find((item:SourceFile):boolean => item.path.endsWith("Proof.md"))!;
    const edit = await store.apply("download",imported.revision,[{path:file.path,beforeDigest:file.digest,afterText:file.text+"\nRemote addition.\n"}]);
    const request = prepareSubmission(edit,loaded.binding,account,"new-pr",{explanation:"Add proof.",aiAssisted:false});
    const proposal = await send(request,site.token,wire);
    expect(proposal.proposal?.number).toBe(1);
    await site.accept(proposal.snapshot.submissionId);
    await expect(requireCurrent(loaded.binding,api)).rejects.toThrow(/Merge/);
    // The merge combines an independent local edit with the accepted remote addition.
    const intro = imported.files.find((item:SourceFile):boolean => item.path.endsWith("Introduction.md"))!;
    const withLocal = await store.apply("download",edit.revision,[{path:intro.path,beforeDigest:intro.digest,afterText:intro.text+"\nLocal addition.\n"}]);
    const target = await api.current(link.paperId);
    const result = mergeDocuments(localDocument(first.snapshot),toPublicationDocument(withLocal),localDocument(target));
    expect(result.conflict).toBe(false);
    const merged = resolveMerge(result);
    expect(merged.markdown).toContain("Local addition.");
    expect(merged.markdown).toContain("Remote addition.");
    const saved = await store.apply("download",withLocal.revision,planMergedFiles(withLocal,merged));
    link = linkTo(site.origin,target);
    const next = await loadBinding(link,api);
    await requireCurrent(next.binding,api);
    const final = await send(prepareSubmission(saved,next.binding,account,"new-pr",{explanation:"Local addition.",aiAssisted:false}),site.token,wire);
    expect(final.snapshot.document.markdown).toContain("Local addition.");
    expect(final.snapshot.manifest.base_hash).toBe(target.hash);
    await expect(send({...request,id:crypto.randomUUID()},site.token,wire)).rejects.toMatchObject({status:409});
    expect(await site.counts()).toEqual({papers:1,snapshots:3,proposals:2});
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}
const django = process.env.PEERPEDIA_TEST_DJANGO === "1";
test.skipIf(django)("publish, uncertain response retry, download, update, accept and automatically merge",async ():Promise<void> => {
  const site = await startFixtureServer();
  try { await journey(site); } finally { await site.close(); }
},120000);
test.skipIf(!django)("unchanged Django website accepts the minimal client protocol",async ():Promise<void> => {
  const site = await startDjangoServer();
  try { await journey(site); } finally { await site.close(); }
},120000);
