import { inspectChapter } from "../../../editor/chapter-title.js";
import { UserFacingError } from "../user-error";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { toPublicationDocument, type PublicationDocument } from "../project/publication";
import type { ProjectSnapshot } from "../project/types";
import { isUuid } from "./links";
import { exactOrigin } from "./transport";
import type { AccountInfo, RemoteBinding, VerifiedSnapshot } from "./types";
import { object, ProtocolError, verifySnapshot } from "./verify";

export type SubmissionIntent = "publish"|"append-pr"|"new-pr";
export interface SubmissionDetails { explanation:string; aiAssisted:boolean }
export interface PreparedSubmission {
  id:string; origin:string; username:string; intent:SubmissionIntent; sourceRevision:string; payloadJson:string;
}
interface Payload extends PublicationDocument {
  paper_id:string|null; base_hash:string|null; explanation:string; ai_assisted:boolean; pull_request_id?:string; expected_head?:string;
}
export function defaultIntent(binding: RemoteBinding|null, username: string): SubmissionIntent {
  if (!binding) return "publish";
  return binding.activePr?.status === "pending" && binding.activePr.owner === username ? "append-pr" : "new-pr";
}

export function checkAccount(account: AccountInfo, username: string, intent: SubmissionIntent): void {
  if (account.username !== username) throw new UserFacingError("The token belongs to a different account. Connect the account that prepared this submission.");
  if (!account.scopes.includes(intent === "publish" ? "publish" : "propose")) throw new UserFacingError("The token lacks the required submission scope.");
  if (Date.parse(account.expiresAt) <= Date.now()) throw new UserFacingError("The token has expired. Reconnect your account.");
  if (!account.agreement.accepted) throw new UserFacingError("Read and accept the publishing agreement on the website.");
}

// Django CharField uses Python str.strip(), including U+001C–U+001F and U+0085.
function formText(value: string): string {
  return value.replace(/^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu,"");
}

export function publication(project: ProjectSnapshot): PublicationDocument {
  const doc = toPublicationDocument(project);
  return {...doc,title:formText(doc.title),authors:formText(doc.authors),abstract:formText(doc.abstract),
    chapters:doc.chapters.map((chapter: PublicationDocument["chapters"][number]): PublicationDocument["chapters"][number] => ({...chapter,title:inspectChapter(chapter.markdown).title}))};
}

/** Requests are created here and persisted inside the checksummed submission record. */
export function frozenPayload(request: PreparedSubmission): Payload {
  return JSON.parse(request.payloadJson) as Payload;
}

export function prepareSubmission(project: ProjectSnapshot, binding: RemoteBinding|null, account: AccountInfo, intent: SubmissionIntent,
  details: SubmissionDetails, selectedOrigin?: string): PreparedSubmission {
  const agreementOrigin = new URL(account.agreement.url).origin;
  const origin = exactOrigin(selectedOrigin ?? agreementOrigin).origin;
  if (origin !== agreementOrigin || (binding && binding.origin !== origin)) throw new UserFacingError("The selected site differs from the account or paper binding.");
  checkAccount(account,account.username,intent);
  const initial = intent === "publish";
  if (initial !== !binding || (intent === "append-pr" && defaultIntent(binding,account.username) !== intent)) throw new UserFacingError("The paper or proposal is unavailable for this submission.");
  const doc = publication(project);
  for (const [label,value] of [["title",doc.title],["authors",doc.authors],["abstract",doc.abstract],
    ["primary subject",doc.primary_category],["license",doc.license]]) {
    if (!value) throw new UserFacingError("Enter the " + label + " in the paper details before submitting.");
  }
  const explanation = formText(details.explanation) || (initial ? "Initial publication." : "");
  if (!explanation) throw new UserFacingError("Enter an explanation for this proposal.");
  if (binding && binding.acceptedBase.document.license && binding.acceptedBase.document.license !== doc.license) throw new UserFacingError("A proposal must use the paper’s existing license.");
  const payloadJson = JSON.stringify({...doc,paper_id:binding?.paperId ?? null,base_hash:binding?.acceptedBase.hash ?? null,
    explanation,ai_assisted:details.aiAssisted,
    ...(intent === "append-pr" ? {pull_request_id:binding!.activePr!.id,expected_head:binding!.activePr!.hash} : {})});
  return Object.freeze({id:randomUUID(),origin,username:account.username,intent,sourceRevision:project.revision,payloadJson});
}

export interface PushReceipt {snapshot:VerifiedSnapshot; proposal:{id:string;number:number}|null}

export interface AppendHead {id:string; submissionId:string; hash:string; number:number}
export function verifyReceipt(request: PreparedSubmission, raw: unknown, head?: AppendHead|null): PushReceipt {
  const row = object(raw), snapshot = verifySnapshot(row);
  const {paper_id,base_hash,explanation,ai_assisted,pull_request_id,expected_head,...doc} = frozenPayload(request);
  if (!equal(doc,snapshot.document) || row.ai_assisted !== ai_assisted || snapshot.manifest.contributor_name !== request.username
    || snapshot.manifest.explanation !== explanation || snapshot.manifest.base_hash !== base_hash
    || (paper_id && snapshot.paperId !== paper_id)) throw new ProtocolError();
  if (request.intent === "publish") {
    if (row.pull_request !== null || snapshot.status !== "accepted") throw new ProtocolError();
    return {snapshot,proposal:null};
  }
  const pr = object(row.pull_request);
  if (!isUuid(pr.id) || typeof pr.snapshot !== "number" || !Number.isSafeInteger(pr.snapshot)
    || (pull_request_id ? !head || head.id !== pull_request_id || head.hash !== expected_head || !isUuid(head.submissionId)
      || !Number.isSafeInteger(head.number) || head.number < 1 || pr.id !== head.id || pr.snapshot !== head.number+1
      || snapshot.submissionId === head.submissionId || snapshot.hash === expected_head : pr.snapshot !== 1)) throw new ProtocolError();
  return {snapshot,proposal:{id:pr.id,number:pr.snapshot}};
}
