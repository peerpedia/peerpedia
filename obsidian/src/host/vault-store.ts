import { Events } from "obsidian";
import { UserFacingError } from "../user-error";
import { basename, dirname, join } from "node:path";

import type { TAbstractFile } from "obsidian";

import { isManuscriptPath, pathKey } from "../project/path-identity";
import {
  CONFIG_PATH, parsePaperConfig, projectMembers, projectRevision, type FileChange,
  type MergeCommit,
} from "../project/store";
import { ProjectReadError, type ProjectSnapshot } from "../project/types";

import { VaultFiles, type FileVault } from "../project/vault-files";
import { safePath, writeTransaction, resumeWrite, type WriteHost } from "../project/transaction";

import { readVersion, type BindingVersion } from "../remote/binding";
import { SubmissionJournal } from "../remote/journal";
import type { RemoteBinding } from "../remote/types";

import { discoverChapters, isChapterPath } from "../project/chapters";

function isWithin(path: string, root: string): boolean {
  return root === "" || path === root || path.startsWith(root + "/");
}

// Also protects separate store instances from publishing intermediate plugin writes.
const writes = new Map<string, Promise<unknown>>();

export class VaultProjectStore extends Events {
  private readonly files: VaultFiles;
  constructor(private readonly basePath: string, private readonly vault: FileVault,
    private readonly host: WriteHost = {}) { super(); this.files = new VaultFiles(vault); }

  async read(root: string): Promise<ProjectSnapshot> {
    if (root) safePath(root);
    const tree = this.files;
    const metadata = await tree.source(join(root, CONFIG_PATH));
    if (!metadata) throw new ProjectReadError(CONFIG_PATH, "Missing paper.json in " + root, "missing");
    const indexed = this.vault.getFiles().map((file: TAbstractFile): string => file.path)
      .filter((path: string): boolean => isManuscriptPath(path, this.vault.configDir));
    if (indexed.some((path: string): boolean => basename(path) === CONFIG_PATH && path !== join(root, CONFIG_PATH)
      && (isWithin(path, root) || isWithin(root, dirname(path) === "." ? "" : dirname(path)))))
      throw new UserFacingError("Nested papers are not supported.");
    const paths = indexed.filter((path: string): boolean => isWithin(path, root))
      .map((path: string): string => root ? path.slice(root.length + 1) : path).filter(isChapterPath);
    const config = discoverChapters(parsePaperConfig(metadata.text), paths);
    const files = [{...metadata, path: CONFIG_PATH}];
    for (const path of projectMembers(config).slice(1)) {
      const file = await tree.source(join(root, path));
      if (file) files.push({...file, path});
    }
    return {root, config, files, revision: projectRevision(files)};
  }

  async localPath(root: string, path: string): Promise<string> {
    this.files.path(path);
    this.files.path(root);
    if (!await this.vault.adapter.exists(join(root, path))) throw new UserFacingError("The source file was not found.");
    return join(this.basePath, root, path);
  }

  private async exclusive<T>(root: string, operation: (tree: VaultFiles) => Promise<T>): Promise<T> {
    if (root) safePath(root);
    const key = pathKey(join(this.basePath, root));
    if (writes.has(key)) throw new UserFacingError("This paper is being saved. Try again shortly.");
    const pending = operation(this.files);
    writes.set(key, pending);
    this.refresh(root);
    try { return await pending; } finally { writes.delete(key); this.refresh(root); }
  }

  readonly submissions = new SubmissionJournal(<T>(root: string, action: (tree: VaultFiles, readCurrent: ()=>Promise<ProjectSnapshot>)=>Promise<T>): Promise<T> =>
    this.exclusive(root,(tree: VaultFiles): Promise<T> => action(tree,async (): Promise<ProjectSnapshot> => {
      const project = await this.read(root);
      return writeTransaction(tree,root,project,[],this.host,(): Promise<ProjectSnapshot> => this.read(root));
    })));

  async readBindingVersion(root: string): Promise<BindingVersion> {
    if (root) safePath(root);
    return readVersion(this.files,root);
  }

  async recoverWrite(root: string): Promise<void> {
    await this.exclusive(root, (tree: VaultFiles): Promise<ProjectSnapshot> =>
      resumeWrite(tree, root, this.host, (): Promise<ProjectSnapshot> => this.read(root)));
  }

  create(root: string, changes: readonly FileChange[], initialBinding?: RemoteBinding): Promise<ProjectSnapshot> {
    return this.exclusive(root, async (tree: VaultFiles): Promise<ProjectSnapshot> => {
      safePath(root);
      const parent = dirname(root);
      if ((await tree.list(parent)).some((name: string): boolean => pathKey(name) === pathKey(basename(root)))) {
        throw new UserFacingError("The destination folder already exists. Choose a different name.");
      }
      for (let ancestor = parent;; ancestor = dirname(ancestor)) {
        if ((await tree.list(ancestor)).some((name: string): boolean => pathKey(name) === CONFIG_PATH)) {
          throw new UserFacingError("Create the new paper outside existing paper folders.");
        }
        if (ancestor === ".") break;
      }
      await tree.mkdir(root);
      const commit = initialBinding ? {binding: initialBinding, expectedDigest: null} : undefined;
      return writeTransaction(tree, root, null, changes, this.host, (): Promise<ProjectSnapshot> => this.read(root), commit);
    });
  }

  apply(root: string, expectedRevision: string, changes: readonly FileChange[], merge?: MergeCommit): Promise<ProjectSnapshot> {
    return this.exclusive(root, async (tree: VaultFiles): Promise<ProjectSnapshot> => {
      const project = await this.read(root);
      if (project.revision !== expectedRevision) throw new UserFacingError("The paper changed elsewhere. Reload it and review the changes.");
      return writeTransaction(tree, root, project, changes, this.host, (): Promise<ProjectSnapshot> => this.read(root), merge);
    });
  }

  refresh(root?: string): void { this.trigger("refresh", root); }

}
