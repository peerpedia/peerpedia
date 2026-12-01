import { UserFacingError } from "../user-error";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { VaultFiles } from "../project/vault-files";
import type { RemoteBinding } from "./types";
import { sourceDigest } from "../project/store";
import { checksum, object, ProtocolError } from "./verify";

export interface BindingVersion {
  binding: RemoteBinding | null;
  digest: string | null;
  pendingWrite: boolean;
  pendingSubmission?: boolean;
}

const state = ".peerpedia-obsidian";
const first = "binding.json";
export const WRITE_PENDING = ".peerpedia-obsidian/write-pending.json";

function contentDigest(binding: unknown): string {
  return sourceDigest(Buffer.from(JSON.stringify(binding)));
}

interface BindingRecord extends Pick<BindingVersion, "binding" | "digest"> {
  previous: string | null;
}
async function record(tree: VaultFiles, root: string): Promise<BindingRecord> {
  const source = await tree.source(join(root, state, first));
  if (!source) return {binding: null, digest: null, previous: null};
  const row = object(JSON.parse(source.text));
  if (row.checksum !== contentDigest(row.binding)) throw new ProtocolError();
  return {binding: row.binding as RemoteBinding, digest: source.digest,
    previous: row.previous === null ? null : checksum(row.previous)};
}

export async function readVersion(tree: VaultFiles, root: string): Promise<BindingVersion> {

  const dir = join(root,state);
  const {binding,digest} = await record(tree,root);
  return {binding, digest, pendingSubmission: !!await tree.source(join(dir, "submit-pending.json")),
    pendingWrite: !!await tree.source(join(root, WRITE_PENDING))};
}

export async function writeVersion(tree: VaultFiles, root: string, binding: RemoteBinding, expectedDigest: string | null, mergeTransaction?: string, submissionId?: string): Promise<void> {
  const dir = join(root,state);
  const {binding:previous,digest} = await record(tree,root);
  const push = await tree.source(join(dir,"submit-pending.json"));
  if (push && (!submissionId || object(object(object(JSON.parse(push.text)).data).request).id !== submissionId)) throw new UserFacingError("Resolve the pending submission first.");
  const intent = await tree.source(join(root, WRITE_PENDING));
  if (intent && (!mergeTransaction || object(JSON.parse(intent.text)).transaction !== mergeTransaction)) throw new UserFacingError("Resolve the unfinished file operation first.");
  if (digest !== expectedDigest) throw new UserFacingError("The local binding changed. Check it again.");
  if (!push && !await tree.source(join(root,"paper.json"))) throw new UserFacingError("The paper is missing paper.json.");
  if (previous && (previous.origin !== binding.origin || previous.paperId !== binding.paperId)) throw new UserFacingError("The paper binding points to a different site or paper.");
  if (isDeepStrictEqual(previous,binding)) return;
  await tree.directories(dir);
  await tree.change(join(dir,first),digest,JSON.stringify({previous:digest,binding:binding,checksum:contentDigest(binding)}));

}

export async function isBindingSuccessor(tree: VaultFiles, root: string, binding: RemoteBinding, previous: string|null): Promise<boolean> {
  const current = await record(tree,root);
  return current.previous === previous && isDeepStrictEqual(current.binding,binding);
}
