import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Vault } from "obsidian";
import { afterEach, expect, test, vi } from "vitest";
import { VaultProjectStore, testVault } from "./vault";
import { VaultProjectStore as NativeStore } from "../src/host/vault-store";
import { VaultFiles } from "../src/project/vault-files";
import type { FileChange } from "../src/project/store";
import type { ProjectSnapshot, SourceFile } from "../src/project/types";
import { projectFixture } from "./fixtures";

const directories: string[] = [];
const events = {} as Pick<Vault, "on" | "offref">;
afterEach(async (): Promise<void> => {
  vi.restoreAllMocks();
  for (const path of directories.splice(0)) await fs.rm(path, {recursive: true, force: true});
});
async function setup(): Promise<{base: string; store: VaultProjectStore; project: ProjectSnapshot}> {
  const base = await fs.mkdtemp(join(tmpdir(), "peerpedia-writes-"));
  directories.push(base);
  for (const file of projectFixture().files) {
    const path = join(base, "paper", file.path);
    await fs.mkdir(dirname(path), {recursive: true});
    await fs.writeFile(path, file.text);
  }
  const store = new VaultProjectStore(base, events);
  return {base, store, project: await store.read("paper")};
}
function change(file: SourceFile, text: string | null): FileChange {
  return {path: file.path, beforeDigest: file.digest, afterText: text};
}
test("stale revision cannot replace an externally edited manuscript", async (): Promise<void> => {
  const {base, store, project} = await setup(), file = project.files[1];
  await fs.writeFile(join(base, "paper", file.path), "External edit");
  await expect(store.apply("paper", project.revision, [change(file, "Plugin edit")])).rejects.toThrow();
  expect(await fs.readFile(join(base, "paper", file.path), "utf8")).toBe("External edit");
});
test("existing files use Vault.process and chapter removals use Vault.trash", async (): Promise<void> => {
  const {base, project} = await setup(), file = project.files[1];
  const vault = testVault(base);
  const process = vi.spyOn(vault, "process"), trash = vi.spyOn(vault, "trash");
  const store = new NativeStore(base, Object.assign(vault, events));
  const saved = await store.apply("paper", project.revision, [change(file, "Saved")]);
  expect(process).toHaveBeenCalledOnce();
  await store.apply("paper", saved.revision, [change(saved.files[1], null)]);
  expect(trash).toHaveBeenCalledWith(expect.objectContaining({path: "paper/" + file.path}), true);
  expect((await fs.readdir(join(base, ".trash"))).length).toBe(1);
});
test("a partial save keeps before and proposed content and never replays over newer edits", async (): Promise<void> => {
  const {base, store, project} = await setup(), [first, second] = project.files.slice(1);
  const write = VaultFiles.prototype.change;
  vi.spyOn(VaultFiles.prototype, "change").mockImplementation(async function(this: VaultFiles, path: string, before: string | null, after: string | null): Promise<void> {
    if (path.endsWith(second.path)) throw new Error("Disk full");
    await write.call(this, path, before, after);
  });
  await expect(store.apply("paper", project.revision, [change(first, "One"), change(second, "Two")])).rejects.toThrow(/recovery/i);
  await fs.writeFile(join(base, "paper", first.path), "Later edit");
  const [transactionId] = await fs.readdir(join(base, "paper/.peerpedia-obsidian/recovery"));
  const recovered = JSON.parse(await fs.readFile(join(base, "paper/.peerpedia-obsidian/recovery", transactionId, "journal.json"), "utf8"));
  expect(recovered.files).toContainEqual(expect.objectContaining({path: first.path, beforeText: first.text, afterText: "One"}));
  expect(await fs.readFile(join(base, "paper", first.path), "utf8")).toBe("Later edit");
  expect(await fs.readFile(join(base, "paper", second.path), "utf8")).toBe(second.text);
});
test("unsaved split pane content prevents overwrite without creating a recovery operation", async (): Promise<void> => {
  const {base, project} = await setup(), file = project.files[1];
  const store = new VaultProjectStore(base, events, {buffers: (path: string): string[] => path.endsWith(file.path) ? [file.text, "Unsaved draft"] : []});
  await expect(store.apply("paper", project.revision, [change(file, "Plugin edit")])).rejects.toThrow(/unsaved/);
  expect(await fs.readFile(join(base, "paper", file.path), "utf8")).toBe(file.text);
  await expect(fs.stat(join(base, "paper/.peerpedia-obsidian/recovery"))).rejects.toMatchObject({code: "ENOENT"});
});
test("an edit between validation and process is rejected by the native callback", async (): Promise<void> => {
  const {base, project} = await setup(), file = project.files[1];
  const vault = testVault(base), process = vault.process;
  vi.spyOn(vault, "process").mockImplementation(async (target: Parameters<Vault["process"]>[0], fn: (text: string) => string): Promise<string> => {
    await fs.writeFile(join(base, target.path), "External edit");
    return process(target, fn);
  });
  const store = new NativeStore(base, Object.assign(vault, events));
  await expect(store.apply("paper", project.revision, [change(file, "Plugin edit")])).rejects.toThrow();
  expect(await fs.readFile(join(base, "paper", file.path), "utf8")).toBe("External edit");
});
