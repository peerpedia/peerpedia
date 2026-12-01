import type { Vault } from "obsidian";
import { basename, dirname } from "node:path";
import { UserFacingError } from "../user-error";
import { isRelativePath, pathKey } from "./path-identity";
import { sourceDigest } from "./store";
import type { SourceFile } from "./types";

export type FileVault = Pick<Vault, "adapter" | "configDir" | "getFiles" | "getFileByPath" | "create" | "createFolder" | "process" | "trash">;

/** Obsidian owns disk writes, indexing, editor notifications and trash behavior. */
export class VaultFiles {
  constructor(readonly vault: FileVault) {}

  path(path: string): string {
    if (path === "." || path === "") return "";
    const config = pathKey(this.vault.configDir);
    const key = pathKey(path);
    if (!isRelativePath(path) || key === config || key.startsWith(config + "/"))
      throw new UserFacingError("File paths must stay inside the vault and outside its configuration directory.");
    return path;
  }

  async source(path: string): Promise<SourceFile | undefined> {
    path = this.path(path);
    if (!await this.vault.adapter.exists(path)) return undefined;
    const text = await this.vault.adapter.read(path);
    return { path, text, digest: sourceDigest(Buffer.from(text)) };
  }

  async list(path: string): Promise<string[]> {
    path = this.path(path);
    if (path && !await this.vault.adapter.exists(path)) return [];
    const result = await this.vault.adapter.list(path);
    return [...result.files, ...result.folders].map((name: string): string => basename(name));
  }

  async directories(path: string): Promise<void> {
    path = this.path(path);
    if (!path || await this.vault.adapter.exists(path)) return;
    await this.directories(dirname(path));
    await this.mkdir(path);
  }

  async mkdir(path: string): Promise<void> {
    path = this.path(path);
    if (path.split("/").some((part: string): boolean => part.startsWith("."))) await this.vault.adapter.mkdir(path);
    else await this.vault.createFolder(path);
  }

  async file(path: string, text: string): Promise<void> {
    path = this.path(path);
    if (await this.vault.adapter.exists(path)) throw new UserFacingError("The destination already exists: " + path);
    if (path.split("/").some((part: string): boolean => part.startsWith("."))) await this.vault.adapter.write(path, text);
    else await this.vault.create(path, text);
  }

  async change(path: string, before: string | null, after: string | null): Promise<void> {
    path = this.path(path);
    if (before === null) {
      if (after !== null) await this.file(path, after);
      return;
    }
    const checked = (text: string): string => {
      if (sourceDigest(Buffer.from(text)) !== before) throw new UserFacingError("The file changed. Reload " + path);
      return after ?? text;
    };
    const file = this.vault.getFileByPath(path);
    if (after === null) {
      checked(await this.vault.adapter.read(path));
      if (file) await this.vault.trash(file, true);
      else await this.vault.adapter.trashLocal(path);
    } else if (file) await this.vault.process(file, checked);
    else await this.vault.adapter.process(path, checked);
  }

  async rename(from: string, to: string): Promise<void> {
    this.path(from); this.path(to);
    if (await this.vault.adapter.exists(to)) throw new UserFacingError("The destination already exists: " + to);
    await this.vault.adapter.rename(from, to);
  }
}
