import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path/posix";
import { win32 } from "node:path";
import { expect, test, vi } from "vitest";
import { testVault } from "./vault";
import { projectFixture } from "./fixtures";
import type { SourceFile } from "../src/project/types";
import type { FileChange } from "../src/project/store";

test("Obsidian paths remain slash-separated when the host path library is Windows", async (): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(),"peerpedia-paths-"));
  vi.resetModules();
  vi.doMock("node:path", (): object => win32);
  try {
    const {VaultProjectStore} = await import("../src/host/vault-store");
    const store = new VaultProjectStore(dir,testVault(dir));
    const project = await store.create("Draft",projectFixture().files.map((file:SourceFile):FileChange => ({path:file.path,beforeDigest:null,afterText:file.text})));
    expect(project.files.map((file:SourceFile):string => file.path)).toContain("chapters/01 Introduction.md");
    expect((await store.read("Draft")).config.title).toBe("A mathematical paper");
  } finally {
    vi.doUnmock("node:path");
    vi.resetModules();
    await rm(dir,{recursive:true,force:true});
  }
});
