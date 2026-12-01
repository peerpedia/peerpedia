import { existsSync, statSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile, readdir, rename } from "node:fs/promises";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { DataAdapter, ListedFiles, TFile, TFolder, Vault } from "obsidian";
import { VaultProjectStore as Store } from "../src/host/vault-store";
import type { FileVault } from "../src/project/vault-files";
import type { RemoteBinding } from "../src/remote/types";
import type { WriteHost } from "../src/project/transaction";

/** Test implementation of the documented Vault API; production has no Node fallback. */
export function testVault(base: string, configDir: string = ".obsidian"): FileVault {
  const path = (relative: string): string => join(base, relative);
  const indexed = (name: string): TFile | null => existsSync(path(name)) && statSync(path(name)).isFile()
    ? {path: name} as TFile : null;
  const adapter = {
    exists: async (name: string): Promise<boolean> => existsSync(path(name)),
    read: (name: string): Promise<string> => readFile(path(name), "utf8"),
    readBinary: async (name: string): Promise<ArrayBuffer> => {
      const bytes = await readFile(path(name));
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    },
    writeBinary: (name: string, bytes: ArrayBuffer): Promise<void> => writeFile(path(name), Buffer.from(bytes)),
    write: (name: string, text: string): Promise<void> => writeFile(path(name), text),
    process: async (name: string, fn: (data: string) => string): Promise<string> => {
      const result = fn(await readFile(path(name), "utf8"));
      await writeFile(path(name), result);
      return result;
    },
    mkdir: async (name: string): Promise<void> => { await mkdir(path(name)); },
    rename: (from: string, to: string): Promise<void> => rename(path(from), path(to)),
    trashLocal: async (name: string): Promise<void> => {
      await mkdir(path(".trash"), {recursive: true});
      await rename(path(name), path(".trash/" + randomUUID() + "-" + basename(name)));
    },
    list: async (name: string): Promise<ListedFiles> => {
      const result: ListedFiles = {files: [], folders: []};
      for (const entry of await readdir(path(name), {withFileTypes: true})) {
        (entry.isDirectory() ? result.folders : result.files).push(name ? name + "/" + entry.name : entry.name);
      }
      return result;
    },
  } as unknown as DataAdapter;
  return {adapter, configDir, getFileByPath: indexed,
    getFiles: (): TFile[] => readdirSync(base, {recursive: true, encoding: "utf8"})
      .filter((name: string): boolean => !name.split("/").some((part: string): boolean => part.startsWith(".")))
      .map(indexed).filter((file: TFile | null): file is TFile => file !== null),
    create: async (name: string, text: string): Promise<TFile> => {
      await writeFile(path(name), text, {flag: "wx"});
      return indexed(name)!;
    },
    createFolder: async (name: string): Promise<TFolder> => { await adapter.mkdir(name); return {path: name} as TFolder; },
    process: (file: TFile, fn: (data: string) => string): Promise<string> => adapter.process(file.path, fn),
    trash: (file: TFile, _system: boolean): Promise<void> => adapter.trashLocal(file.path),
  };
}
export class VaultProjectStore extends Store {
  constructor(base: string, events: Pick<Vault, "on" | "offref"> & Partial<Pick<Vault, "configDir">>, host: WriteHost = {}) {
    super(base, Object.assign(testVault(base, events.configDir), {
      on: events.on?.bind(events), offref: events.offref?.bind(events),
    }), host);
  }
  /** Fixtures seed binding versions through the same commit used by real imports and merges. */
  async saveBinding(root: string, binding: RemoteBinding, expectedDigest: string | null): Promise<void> {
    await this.apply(root, (await this.read(root)).revision, [], {binding, expectedDigest});
  }

}
