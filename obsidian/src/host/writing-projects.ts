import { dirname } from "node:path/posix";

import type { App } from "obsidian";

import { vaultPath } from "../project/path-identity";
import { isManuscriptPath, pathKey } from "../project/path-identity";
import { CONFIG_PATH, projectRevision, sourceDigest } from "../project/store";
import type { ProjectSnapshot, SourceFile } from "../project/types";

export { vaultPath } from "../project/path-identity";

export function editorText(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Overlay the native LF buffer only when it differs from the original disk text (which may be CRLF). */
export function withEditorSources(
  disk: ProjectSnapshot,
  read: (path: string) => string | undefined,
): ProjectSnapshot {
  const files = disk.files.map((file: SourceFile): SourceFile => {
    if (file.path === CONFIG_PATH) return file;
    const open = read(vaultPath(disk.root, file.path));
    return open !== undefined && open !== editorText(file.text)
      ? { path: file.path, text: open, digest: sourceDigest(Buffer.from(open)) }
      : file;
  });
  return { ...disk, files, revision: projectRevision(files) };
}

/** Native file indexing is the shared source of paper membership for commands and editors. */
export function findPaperRoot(
  app: App,
  path: string | undefined,
): string | undefined {
  if (!path || !isManuscriptPath(path, app.vault.configDir)) return undefined;
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    const root = folder === "." ? "" : folder;
    if (app.vault.getFileByPath(vaultPath(root, CONFIG_PATH))) return root;
    if (!root) return undefined;
  }
}
