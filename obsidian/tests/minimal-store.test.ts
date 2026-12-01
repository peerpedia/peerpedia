import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { VaultProjectStore } from "../src/host/vault-store";
import { testVault } from "./vault";
import { projectFixture } from "./fixtures";
import type { SourceFile } from "../src/project/types";
import type { FileChange } from "../src/project/store";

const dirs: string[] = [];
afterEach(async (): Promise<void> => {
  for (const dir of dirs.splice(0)) await rm(dir, {recursive:true,force:true});
});
async function fixture(buffers: (path: string) => readonly string[] = (): string[] => []): Promise<{dir:string;store:VaultProjectStore}> {
  const dir = await mkdtemp(join(tmpdir(), "minimal-peerpedia-"));
  dirs.push(dir);
  const store = new VaultProjectStore(dir, testVault(dir), {buffers});
  await store.create("paper", projectFixture().files.map((f: SourceFile): FileChange => ({path:f.path, beforeDigest:null, afterText:f.text})));
  return {dir,store};
}
test("native writes leave only manuscript files, no transaction archive", async (): Promise<void> => {
  const {dir,store} = await fixture();
  const p = await store.read("paper");
  const file = p.files.find((f: SourceFile): boolean => f.path.endsWith("Introduction.md"))!;
  await store.apply("paper", p.revision, [{path:file.path,beforeDigest:file.digest,afterText:"# Changed\n"}]);
  expect(await readFile(join(dir,"paper",file.path),"utf8")).toBe("# Changed\n");
  expect((await readdir(join(dir,"paper"))).sort()).toEqual(["chapters","paper.json","references.yaml"]);
});
test("preflight rejects unsaved buffers before writing any merge file", async (): Promise<void> => {
  let dirty = false;
  const {dir,store} = await fixture((path: string): string[] => dirty && path.endsWith("Proof.md") ? ["unsaved"] : []);
  const p = await store.read("paper");
  dirty = true;
  const changes = p.files.filter((f: SourceFile): boolean => f.path.endsWith(".md")).map((f: SourceFile): FileChange => ({path:f.path,beforeDigest:f.digest,afterText:"replacement"}));
  await expect(store.apply("paper",p.revision,changes)).rejects.toThrow();
  expect(await readFile(join(dir,"paper",changes[0].path),"utf8")).toContain("Introduction");
});
test("imports require a new folder and reject paths outside the paper", async (): Promise<void> => {
  const {store} = await fixture();
  await expect(store.create("paper",[])).rejects.toThrow();
  await expect(store.create("escape",[{path:"../leak.md",beforeDigest:null,afterText:"bad"}])).rejects.toThrow();
});
