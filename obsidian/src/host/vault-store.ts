import { UserFacingError } from "../user-error";
import { basename, dirname, join } from "node:path/posix";

import type { TAbstractFile } from "obsidian";

import { isManuscriptPath, pathKey } from "../project/path-identity";
import {
  CONFIG_PATH,
  parsePaperConfig,
  projectMembers,
  projectRevision,
  type FileChange,
} from "../project/store";
import { ProjectReadError, type ProjectSnapshot } from "../project/types";

import { VaultFiles, type FileVault } from "../project/vault-files";
import { isManuscriptPath as safeMember } from "../project/path-identity";

export interface WriteHost {
  buffers?: (path: string) => readonly string[];
}

function safePath(path: string): void {
  if (
    !safeMember(path) ||
    path.split("/").some((part: string): boolean => part.startsWith("."))
  )
    throw new UserFacingError(
      "Invalid file path. Use a visible path inside the paper folder.",
    );
}

import { discoverChapters, isChapterPath } from "../project/chapters";

function isWithin(path: string, root: string): boolean {
  return root === "" || path === root || path.startsWith(root + "/");
}

// Also protects separate store instances from publishing intermediate plugin writes.
const writes = new Map<string, Promise<unknown>>();

export class VaultProjectStore {
  private readonly files: VaultFiles;
  constructor(
    private readonly basePath: string,
    private readonly vault: FileVault,
    private readonly host: WriteHost = {},
  ) {
    this.files = new VaultFiles(vault);
  }

  async read(root: string): Promise<ProjectSnapshot> {
    if (root) safePath(root);
    const tree = this.files;
    const metadata = await tree.source(join(root, CONFIG_PATH));
    if (!metadata)
      throw new ProjectReadError(
        CONFIG_PATH,
        "Missing paper.json in " + root,
        "missing",
      );
    const indexed = this.vault
      .getFiles()
      .map((file: TAbstractFile): string => file.path)
      .filter((path: string): boolean =>
        isManuscriptPath(path, this.vault.configDir),
      );
    if (
      indexed.some(
        (path: string): boolean =>
          basename(path) === CONFIG_PATH &&
          path !== join(root, CONFIG_PATH) &&
          (isWithin(path, root) ||
            isWithin(root, dirname(path) === "." ? "" : dirname(path))),
      )
    )
      throw new UserFacingError("Nested papers are not supported.");
    const paths = indexed
      .filter((path: string): boolean => isWithin(path, root))
      .map((path: string): string =>
        root ? path.slice(root.length + 1) : path,
      )
      .filter(isChapterPath);
    const config = discoverChapters(parsePaperConfig(metadata.text), paths);
    const files = [{ ...metadata, path: CONFIG_PATH }];
    for (const path of projectMembers(config).slice(1)) {
      const file = await tree.source(join(root, path));
      if (file) files.push({ ...file, path });
    }
    return { root, config, files, revision: projectRevision(files) };
  }

  private async exclusive<T>(
    root: string,
    operation: (tree: VaultFiles) => Promise<T>,
  ): Promise<T> {
    if (root) safePath(root);
    const key = pathKey(join(this.basePath, root));
    if (writes.has(key))
      throw new UserFacingError(
        "This paper is being saved. Try again shortly.",
      );
    const pending = operation(this.files);
    writes.set(key, pending);
    try {
      return await pending;
    } finally {
      writes.delete(key);
    }
  }

  create(
    root: string,
    changes: readonly FileChange[],
  ): Promise<ProjectSnapshot> {
    return this.exclusive(
      root,
      async (tree: VaultFiles): Promise<ProjectSnapshot> => {
        safePath(root);
        const parent = dirname(root);
        if (await this.vault.adapter.exists(root)) {
          throw new UserFacingError(
            "The destination folder already exists. Choose a different name.",
          );
        }
        for (let ancestor = parent; ; ancestor = dirname(ancestor)) {
          if (await this.vault.adapter.exists(join(ancestor, CONFIG_PATH))) {
            throw new UserFacingError(
              "Create the new paper outside existing paper folders.",
            );
          }
          if (ancestor === ".") break;
        }
        for (const change of changes) safePath(change.path);
        await tree.directories(root);
        await this.write(root, changes);
        return this.read(root);
      },
    );
  }

  apply(
    root: string,
    expectedRevision: string,
    changes: readonly FileChange[],
  ): Promise<ProjectSnapshot> {
    return this.exclusive(
      root,
      async (tree: VaultFiles): Promise<ProjectSnapshot> => {
        const project = await this.read(root);
        if (project.revision !== expectedRevision)
          throw new UserFacingError(
            "The paper changed elsewhere. Reload it and review the changes.",
          );
        for (const file of project.files) {
          const buffers = this.host.buffers?.(join(root, file.path)) ?? [];
          if (
            buffers.some(
              (text: string): boolean =>
                text !== file.text.replace(/\r\n?/g, "\n"),
            )
          )
            throw new UserFacingError(
              "Save unsaved open files before applying changes.",
            );
        }
        await this.write(root, changes);
        return this.read(root);
      },
    );
  }

  private async write(
    root: string,
    changes: readonly FileChange[],
  ): Promise<void> {
    for (const change of changes) {
      safePath(change.path);
      const file = await this.files.source(join(root, change.path));
      if ((file?.digest ?? null) !== change.beforeDigest)
        throw new UserFacingError("The file changed. Review the merge again.");
    }
    for (const change of changes) {
      const path = join(root, change.path);
      await this.files.directories(dirname(path));
      await this.files.change(path, change.beforeDigest, change.afterText);
    }
  }
}
