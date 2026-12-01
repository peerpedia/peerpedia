import { UserFacingError } from "../user-error";
import { join } from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import type { VaultFiles } from "../project/vault-files";
import type { ProjectSnapshot } from "../project/types";
import { decodeJson, HttpStatusError, PeerpediaApi } from "./api";
import { sourceDigest } from "../project/store";
import { isBindingSuccessor, readVersion, writeVersion } from "./binding";
import { checkAccount, frozenPayload, publication, verifyReceipt, type AppendHead, type PreparedSubmission, type PushReceipt } from "./submit";
import type { RemoteBinding, Transport, VerifiedSnapshot } from "./types";
import { isUuid } from "./links";
import { object, ProtocolError } from "./verify";

const state = ".peerpedia-obsidian";
export const pendingPush = "submit-pending.json";
type Storage = <T>(root:string, operation:(tree:VaultFiles, readCurrent:()=>Promise<ProjectSnapshot>)=>Promise<T>)=>Promise<T>;
interface Pending {
  request: PreparedSubmission; previous: string | null; parent: RemoteBinding | null; head?: AppendHead;
  attempted: boolean; receipt?: PushReceipt; revision: string | null;
}
function predecessor(value: unknown, request: PreparedSubmission): AppendHead {
  const row = object(value), payload = frozenPayload(request);
  if (!isUuid(row.id) || !isUuid(row.submissionId) || row.id !== payload.pull_request_id || row.hash !== payload.expected_head
    || typeof row.number !== "number" || !Number.isSafeInteger(row.number) || row.number < 1) throw new ProtocolError();
  return {id: row.id, submissionId: row.submissionId, hash: String(row.hash), number: row.number};
}
async function readPending(tree: VaultFiles, root: string): Promise<Pending | null> {
  const source = await tree.source(join(root, state, pendingPush));
  if (!source) return null;
  const row = object(JSON.parse(source.text));
  if (row.schema !== 4 || row.digest !== sourceDigest(Buffer.from(JSON.stringify(row.data)))) throw new ProtocolError();
  return {...object(row.data), revision: source.digest} as unknown as Pending;
}
function requirePending(pending: Pending | null, request: PreparedSubmission): asserts pending is Pending {
  if (!pending || !equal(pending.request, request)) throw new UserFacingError("The original submission was processed or changed. Reopen the paper.");
}
async function save(tree: VaultFiles, root: string, pending: Pending): Promise<void> {
  const {revision, ...data} = pending;
  const text = JSON.stringify({schema: 4, data, digest: sourceDigest(Buffer.from(JSON.stringify(data)))});
  await tree.change(join(root, state, pendingPush), revision, text);
  pending.revision = sourceDigest(Buffer.from(text));
}
async function retire(tree: VaultFiles, root: string, request: PreparedSubmission, kind: string): Promise<void> {
  await tree.rename(join(root, state, pendingPush), join(root, state, "submit-" + request.id + "-" + kind + ".json"));
}
function nextBinding(binding: RemoteBinding|null, request: PreparedSubmission, receipt: PushReceipt): RemoteBinding {
  const {snapshot,proposal} = receipt;
  if (!proposal) return {schemaVersion:2,origin:request.origin,paperId:snapshot.paperId,acceptedBase:snapshot,
    workingBase:snapshot,lastSubmitted:snapshot,activePr:null};
  if (!binding || binding.paperId !== snapshot.paperId || binding.origin !== request.origin) throw new ProtocolError();
  if (request.intent === "new-pr" && (binding.activePr?.id === proposal.id || binding.proposalSource?.id === proposal.id)) throw new ProtocolError();
  return {...binding,lastSubmitted:snapshot,proposalSource:{...proposal,snapshot},
    activePr:snapshot.status === "superseded" ? null : {id:proposal.id,owner:request.username,
      submissionId:snapshot.submissionId,hash:snapshot.hash,status:snapshot.status}};
}
function rejection(status: number, body: Uint8Array): "retry" | "terminal" | "unknown" {
  try {
    const code = object(object(decodeJson(body)).error).code;
    if ((status === 401 && code === "invalid_token") || (status === 429 && code === "rate_limited")) return "retry";
    if ((status === 400 && code === "invalid_document") || (status === 409 &&
      ["stale_base", "stale_pr", "license_mismatch", "license_required"].includes(String(code)))) return "terminal";
  } catch { /* An unknown response keeps the original request available for retry. */ }
  return "unknown";
}

export class SubmissionJournal {
  constructor(private readonly locked: Storage) {}
  pending(root: string): Promise<Pending | null> {
    return this.locked(root, (tree: VaultFiles): Promise<Pending | null> => readPending(tree, root));
  }
  async persistRequest(root: string, request: PreparedSubmission, expectedDigest?: string|null, live?: ()=>boolean, reviewed?: AppendHead|null): Promise<void> {
    await this.locked(root, async (tree: VaultFiles, readCurrent: ()=>Promise<ProjectSnapshot>): Promise<void> => {
      if (await readPending(tree, root)) throw new UserFacingError("A submission is awaiting confirmation. Retry the saved request.");
      const {binding, digest, pendingWrite} = await readVersion(tree, root);
      if (pendingWrite || (expectedDigest !== undefined && expectedDigest !== digest)) throw new UserFacingError("Check the paper binding and recover any unfinished operation first.");
      const {paper_id,base_hash,pull_request_id,expected_head,explanation,ai_assisted,...doc} = frozenPayload(request);
      if (binding ? binding.origin !== request.origin || binding.paperId !== paper_id || binding.acceptedBase.hash !== base_hash : paper_id !== null)
        throw new UserFacingError("The submission base changed. Review it again.");
      const pending: Pending = {request, previous: digest, parent: binding, attempted: false, revision: null};
      if (request.intent === "append-pr") pending.head = predecessor(reviewed, request);
      const current = await readCurrent();
      if (current.revision !== request.sourceRevision || !equal(doc, publication(current))) throw new UserFacingError("The manuscript changed. Preview it again before confirming.");
      if (live && !live()) throw new UserFacingError("Submission canceled.");
      await tree.directories(join(root, state));
      await save(tree, root, pending);
    });
  }
  private async finish(tree: VaultFiles, root: string, pending: Pending): Promise<VerifiedSnapshot> {
    if (!pending.receipt) throw new UserFacingError("A verified receipt is unavailable. Retry the saved submission to retrieve it.");
    const target = nextBinding(pending.parent, pending.request, pending.receipt);
    const {digest} = await readVersion(tree, root);
    if (digest === pending.previous) await writeVersion(tree, root, target, pending.previous, undefined, pending.request.id);
    else if (!await isBindingSuccessor(tree, root, target, pending.previous))
      throw new UserFacingError("The paper binding changed. Review the saved receipt.");
    await retire(tree, root, pending.request, "complete");
    return pending.receipt.snapshot;
  }
  sendPrepared(root: string, request: PreparedSubmission, token: string, transport: Transport): Promise<VerifiedSnapshot> {
    return this.locked(root, async (tree: VaultFiles): Promise<VerifiedSnapshot> => {
      const pending = await readPending(tree, root);
      requirePending(pending, request);
      if (pending.receipt) return this.finish(tree, root, pending);
      if (!token) throw new UserFacingError("Connect your account before retrying the submission.");
      checkAccount(await new PeerpediaApi(request.origin, transport).me(token), request.username, request.intent);
      const uncertain = pending.attempted;
      pending.attempted = true;
      await save(tree, root, pending);
      const result = await transport.request(request.origin, "/api/v1/push/", "POST", {
        "Content-Type": "application/json", Accept: "application/json", Authorization: "Bearer " + token,
        "Idempotency-Key": request.id,
      }, Buffer.from(request.payloadJson, "utf8"));
      if (result.status !== 200 && result.status !== 201) {
        const outcome = rejection(result.status, result.body);
        if (!uncertain && outcome !== "unknown" && pending.receipt === undefined) {
          pending.attempted = false;
          await save(tree, root, pending);
          if (outcome === "terminal") await retire(tree, root, request, "rejected");
        }
        throw new HttpStatusError(result.status);
      }
      const raw = decodeJson(result.body), receipt = verifyReceipt(request, raw, pending.head);
      if ((result.status === 201 && (receipt.proposal && receipt.snapshot.status !== "pending"))
        || JSON.stringify(raw).includes(JSON.stringify(token).slice(1, -1))) throw new ProtocolError();
      pending.receipt = receipt;
      await save(tree, root, pending);
      return this.finish(tree, root, pending);
    });
  }
}
