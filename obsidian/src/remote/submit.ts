import { inspectChapter } from "../../../editor/chapter-title.js";
import { UserFacingError } from "../user-error";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import {
  toPublicationDocument,
  type PublicationDocument,
} from "../project/publication";
import type { ProjectSnapshot } from "../project/types";
import { isUuid } from "./links";
import { exactOrigin } from "./transport";
import type { AccountInfo, RemoteBinding, VerifiedSnapshot } from "./types";
import { object, ProtocolError, verifySnapshot } from "./verify";

export type SubmissionIntent = "publish" | "new-pr";
export interface SubmissionDetails {
  explanation: string;
  aiAssisted: boolean;
}
export interface PreparedSubmission {
  id: string;
  origin: string;
  username: string;
  intent: SubmissionIntent;
  payloadJson: string;
}
interface Payload extends PublicationDocument {
  paper_id: string | null;
  base_hash: string | null;
  explanation: string;
  ai_assisted: boolean;
}
export function checkAccount(
  account: AccountInfo,
  username: string,
  intent: SubmissionIntent,
): void {
  if (account.username !== username)
    throw new UserFacingError(
      "The token belongs to a different account. Reconnect.",
    );
  if (!account.scopes.includes(intent === "publish" ? "publish" : "propose"))
    throw new UserFacingError("The token lacks the required submission scope.");
  if (Date.parse(account.expiresAt) <= Date.now())
    throw new UserFacingError("The token has expired.");
  if (!account.agreement.accepted)
    throw new UserFacingError(
      "Accept the publishing agreement on the website first.",
    );
}

// Match Django's whitespace normalization without changing manuscript bytes.
function formText(value: string): string {
  return value.replace(
    /^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu,
    "",
  );
}
export function publication(project: ProjectSnapshot): PublicationDocument {
  const doc = toPublicationDocument(project);
  return {
    ...doc,
    title: formText(doc.title),
    authors: formText(doc.authors),
    abstract: formText(doc.abstract),
    chapters: doc.chapters.map(
      (
        chapter: PublicationDocument["chapters"][number],
      ): PublicationDocument["chapters"][number] => ({
        ...chapter,
        title: inspectChapter(chapter.markdown).title,
      }),
    ),
  };
}
export function frozenPayload(request: PreparedSubmission): Payload {
  return JSON.parse(request.payloadJson) as Payload;
}
export function prepareSubmission(
  project: ProjectSnapshot,
  binding: RemoteBinding | null,
  account: AccountInfo,
  intent: SubmissionIntent,
  details: SubmissionDetails,
  selectedOrigin?: string,
): PreparedSubmission {
  const origin = exactOrigin(
    selectedOrigin ?? new URL(account.agreement.url).origin,
  ).origin;
  if (
    new URL(account.agreement.url).origin !== origin ||
    (binding && binding.origin !== origin)
  )
    throw new UserFacingError(
      "The account and paper must belong to the selected site.",
    );
  if ((intent === "publish") !== !binding)
    throw new UserFacingError("The paper association changed.");
  checkAccount(account, account.username, intent);
  const doc = publication(project);
  for (const field of [
    "title",
    "authors",
    "abstract",
    "primary_category",
    "license",
  ] as const)
    if (!doc[field])
      throw new UserFacingError("Enter " + field + " in paper.json first.");
  const explanation =
    formText(details.explanation) || (binding ? "" : "Initial publication.");
  if (!explanation)
    throw new UserFacingError("Enter an explanation for this proposal.");
  if (binding && binding.acceptedBase.document.license !== doc.license)
    throw new UserFacingError("Keep the accepted paper's license.");
  return Object.freeze({
    id: randomUUID(),
    origin,
    username: account.username,
    intent,
    payloadJson: JSON.stringify({
      ...doc,
      paper_id: binding?.paperId ?? null,
      base_hash: binding?.acceptedBase.hash ?? null,
      explanation,
      ai_assisted: details.aiAssisted,
    }),
  });
}
export interface PushReceipt {
  snapshot: VerifiedSnapshot;
  proposal: { id: string; number: number } | null;
}
export function verifyReceipt(
  request: PreparedSubmission,
  raw: unknown,
): PushReceipt {
  const row = object(raw),
    snapshot = verifySnapshot(row);
  const { paper_id, base_hash, explanation, ai_assisted, ...doc } =
    frozenPayload(request);
  if (
    !equal(doc, snapshot.document) ||
    row.ai_assisted !== ai_assisted ||
    snapshot.manifest.contributor_name !== request.username ||
    snapshot.manifest.explanation !== explanation ||
    snapshot.manifest.base_hash !== base_hash ||
    (paper_id && snapshot.paperId !== paper_id)
  )
    throw new ProtocolError();
  if (request.intent === "publish") {
    if (row.pull_request !== null || snapshot.status !== "accepted")
      throw new ProtocolError();
    return { snapshot, proposal: null };
  }
  const pr = object(row.pull_request);
  if (!isUuid(pr.id) || pr.snapshot !== 1) throw new ProtocolError();
  return { snapshot, proposal: { id: pr.id, number: 1 } };
}
