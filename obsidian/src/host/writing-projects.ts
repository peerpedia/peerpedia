import { dirname } from "node:path";
import { UserFacingError } from "../user-error";

import type { App } from "obsidian";
import { openBuffers } from "./file-events";

import { vaultPath } from "../project/path-identity";
import { isManuscriptPath, pathKey } from "../project/path-identity";
import { CONFIG_PATH, projectRevision, sourceDigest } from "../project/store";
import type { ProjectSnapshot, SourceFile } from "../project/types";
import { VaultProjectStore } from "./vault-store";

export interface CompletionSnapshot {
  project: ProjectSnapshot;
  path: string;
}

export { vaultPath } from "../project/path-identity";

export function editorText(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Overlay the native LF buffer only when it differs from the original disk text (which may be CRLF). */
export function withEditorSources(disk: ProjectSnapshot, read: (path: string) => string | undefined): ProjectSnapshot {
  const files = disk.files.map((file: SourceFile): SourceFile => {
    if (file.path === CONFIG_PATH) return file;
    const open = read(vaultPath(disk.root, file.path));
    return open !== undefined && open !== editorText(file.text) ? {path: file.path, text: open, digest: sourceDigest(Buffer.from(open))} : file;
  });
  return { ...disk, files, revision: projectRevision(files) };
}

/** Native file indexing is the shared source of paper membership for commands and editors. */
export function findPaperRoot(app: App, path: string | undefined): string | undefined {
  if (!path || !isManuscriptPath(path, app.vault.configDir)) return undefined;
  for (let folder = dirname(path);; folder = dirname(folder)) {
    const root = folder === "." ? "" : folder;
    if (app.vault.getFileByPath(vaultPath(root, CONFIG_PATH))) return root;
    if (!root) return undefined;
  }
}

export class WritingProjects {
  constructor(private readonly app: App, private readonly store: VaultProjectStore) {}

  async completionSnapshot(path: string, source: string): Promise<CompletionSnapshot> {
    const root = findPaperRoot(this.app, path);
    if (root === undefined) throw new UserFacingError("Open a file in a paper folder first.");
    const disk = await this.store.read(root);
    return {path: root ? path.slice(root.length + 1) : path,
      project: withEditorSources(disk, (file: string): string | undefined =>
        pathKey(file) === pathKey(path) ? source : openBuffers(this.app, file)[0])};
  }
}
