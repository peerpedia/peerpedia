import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { UserFacingError } from "../user-error";
import type { VaultFiles } from "./vault-files";
import { isManuscriptPath, pathKey } from "./path-identity";
import { RECOVERY_DIR } from "./recovery";
import { CONFIG_PATH, type FileChange, type MergeCommit } from "./store";
import type { ProjectSnapshot, SourceFile } from "./types";
import { isBindingSuccessor, readVersion, writeVersion, WRITE_PENDING } from "../remote/binding";
import { isUuid } from "../remote/links";

export interface WriteHost { buffers?(vaultPath: string): readonly string[] }
interface WriteLog { files: (FileChange & {beforeText: string | null})[]; commit?: MergeCommit }
export function safePath(path: string): void {
  if (!isManuscriptPath(path)) throw new UserFacingError("Invalid file path: " + path);
}
async function newJournal(tree: VaultFiles, directory: string): Promise<string> {
  const journal = join(directory, RECOVERY_DIR, randomUUID());
  await tree.directories(journal);
  return journal;
}
async function checkedWrites(tree: VaultFiles, root: string, files: readonly FileChange[], host: WriteHost, resume: boolean): Promise<FileChange[]> {
  const changes: FileChange[] = [], keys = new Set<string>();
  for (const file of files) {
    safePath(file.path);
    if (typeof file.afterText !== "string" && file.afterText !== null) throw new UserFacingError("Invalid saved file contents.");
    if (keys.has(pathKey(file.path))) throw new UserFacingError("Repeated file path: " + file.path);
    keys.add(pathKey(file.path));
    const current = await tree.source(join(root, file.path));
    if ((current?.digest ?? null) !== file.beforeDigest && (!resume || (current?.text ?? null) !== file.afterText))
      throw new UserFacingError("The file changed: " + file.path);
    if (host.buffers?.(join(root, file.path)).some((text: string): boolean =>
      text.replace(/\r\n?/g, "\n") !== (current?.text ?? "").replace(/\r\n?/g, "\n")))
      throw new UserFacingError("There are unsaved changes in " + file.path);
    if ((current?.text ?? null) !== file.afterText) changes.push({...file, beforeDigest: current?.digest ?? null});
  }
  return changes.sort((a: FileChange, b: FileChange): number => Number(a.path === CONFIG_PATH) - Number(b.path === CONFIG_PATH));
}

/** Imports, merges and ordinary edits share the same resumable native file operation. */
export async function resumeWrite(tree: VaultFiles, root: string, host: WriteHost, readResult: () => Promise<ProjectSnapshot>): Promise<ProjectSnapshot> {
  const marker = await tree.source(join(root, WRITE_PENDING));
  const id: unknown = marker && JSON.parse(marker.text).transaction;
  if (!isUuid(id)) throw new UserFacingError("No valid pending file operation was found.");
  const journal = join(root, RECOVERY_DIR, id);
  const source = await tree.source(join(journal, "journal.json"));
  if (!source) throw new UserFacingError("The recovery record is incomplete.");
  const log: WriteLog = JSON.parse(source.text);
  const commit = log.commit;
  if (commit) {
    const version = await readVersion(tree, root);
    if (version.digest !== commit.expectedDigest && !await isBindingSuccessor(tree, root, commit.binding, commit.expectedDigest))
      throw new UserFacingError("The binding changed. Check the recovery record.");
  }
  const changes = await checkedWrites(tree, root, log.files, host, true);
  for (const file of changes) {
    await tree.directories(join(root, dirname(file.path)));
    await tree.change(join(root, file.path), file.beforeDigest, file.afterText);
  }
  const project = await readResult();
  if (commit) {
    if ((await readVersion(tree, root)).digest === commit.expectedDigest)
      await writeVersion(tree, root, commit.binding, commit.expectedDigest, id);
  }
  if (!await tree.source(join(journal, "complete"))) await tree.file(join(journal, "complete"), "ok\n");
  await tree.rename(join(root, WRITE_PENDING), join(journal, "write-intent.json"));
  return project;
}

export async function writeTransaction(tree: VaultFiles, root: string, base: ProjectSnapshot | null,
  changes: readonly FileChange[], host: WriteHost, readResult: () => Promise<ProjectSnapshot>, commit?: MergeCommit): Promise<ProjectSnapshot> {
  if (await tree.source(join(root, WRITE_PENDING))) throw new UserFacingError("Recover the unfinished file operation first.");
  if (new Set(changes.map((change: FileChange): string => pathKey(change.path))).size !== changes.length) throw new UserFacingError("Repeated file paths.");
  const files = new Map((base?.files ?? []).map((file: SourceFile): [string, WriteLog["files"][number]] =>
    [file.path, {path: file.path, beforeDigest: file.digest, beforeText: file.text, afterText: file.text}]));
  for (const change of changes) files.set(change.path, {...change,
    beforeText: files.get(change.path)?.beforeText ?? (await tree.source(join(root, change.path)))?.text ?? null});
  const writes = await checkedWrites(tree, root, [...files.values()], host, false);
  if (!writes.length && !commit) return readResult();
  const version = await readVersion(tree, root);
  if (version.pendingSubmission || (commit && version.digest !== commit.expectedDigest)) throw new UserFacingError("The binding changed or a submission is pending.");
  const journal = await newJournal(tree, root);
  await tree.file(join(journal, "journal.json"), JSON.stringify({files: [...files.values()], commit}));
  await tree.file(join(root, WRITE_PENDING), JSON.stringify({transaction: journal.split("/").at(-1)}));
  try { return await resumeWrite(tree, root, host, readResult); }
  catch (error: unknown) {
    throw new UserFacingError("The save did not finish. Review the original and proposed contents in Paper recovery.", {cause: error});
  }
}
