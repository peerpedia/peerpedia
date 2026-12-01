import type { Vault } from "obsidian";
import { basename, dirname } from "node:path/posix";
import { UserFacingError } from "../user-error";
import { isRelativePath, pathKey } from "./path-identity";
import { sourceDigest } from "./store";
import type { SourceFile } from "./types";

export type FileVault = Pick<
  Vault,
  | "adapter"
  | "configDir"
  | "getFiles"
  | "getFileByPath"
  | "create"
  | "createFolder"
  | "process"
  | "trash"
>;

/** Obsidian owns disk writes, indexing, editor notifications and trash behavior. */
export class VaultFiles {
  constructor(readonly vault: FileVault) {}

  path(path: string): string {
    if (path === "." || path === "") return "";
    const config = pathKey(this.vault.configDir);
    const key = pathKey(path);
    if (!isRelativePath(path) || key === config || key.startsWith(config + "/"))
      throw new UserFacingError(
        "File paths must stay inside the vault and outside its configuration directory.",
      );
    return path;
  }

  async source(path: string): Promise<SourceFile | undefined> {
    path = this.path(path);
    if (!(await this.vault.adapter.exists(path))) return undefined;
    const text = await this.vault.adapter.read(path);
    return { path, text, digest: sourceDigest(Buffer.from(text)) };
  }

  async directories(path: string): Promise<void> {
    path = this.path(path);
    if (!path || (await this.vault.adapter.exists(path))) return;
    await this.directories(dirname(path));
    await this.vault.createFolder(path);
  }

  async change(
    path: string,
    before: string | null,
    after: string | null,
  ): Promise<void> {
    path = this.path(path);
    if (before === null) {
      if (after !== null) await this.vault.create(path, after);
      return;
    }
    const checked = (text: string): string => {
      if (sourceDigest(Buffer.from(text)) !== before)
        throw new UserFacingError("The file changed. Reload " + path);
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
}
