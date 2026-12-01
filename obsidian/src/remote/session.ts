import { z } from "zod";
import { UserFacingError } from "../user-error";
import { PeerpediaApi, decodeJson, HttpStatusError } from "./api";
import {
  checkAccount,
  verifyReceipt,
  type PreparedSubmission,
  type PushReceipt,
} from "./submit";
import type { RemoteBinding, Transport, VerifiedSnapshot } from "./types";

export const linkSchema = z.object({
  origin: z.url(),
  paperId: z.uuid(),
  acceptedId: z.uuid(),
});
export type Link = z.infer<typeof linkSchema>;

export function linkTo(origin: string, snapshot: VerifiedSnapshot): Link {
  return {
    origin,
    paperId: snapshot.paperId,
    acceptedId: snapshot.submissionId,
  };
}

export async function loadBinding(
  link: Link,
  api: PeerpediaApi,
): Promise<{ binding: RemoteBinding }> {
  if (link.origin !== api.origin)
    throw new UserFacingError("Connect to this paper's site first.");
  const accepted = await api.snapshot(link.acceptedId);
  if (accepted.paperId !== link.paperId || accepted.status !== "accepted")
    throw new UserFacingError(
      "The saved base is not an accepted version of this paper.",
    );
  return {
    binding: {
      origin: link.origin,
      paperId: link.paperId,
      acceptedBase: accepted,
    },
  };
}

/** The caller retains this exact request while the confirmation dialog stays open. */
export async function send(
  request: PreparedSubmission,
  token: string,
  transport: Transport,
): Promise<PushReceipt> {
  const api = new PeerpediaApi(request.origin, transport);
  checkAccount(await api.me(token), request.username, request.intent);
  const response = await transport.request(
    request.origin,
    "/api/v1/push/",
    "POST",
    {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      "Idempotency-Key": request.id,
    },
    Buffer.from(request.payloadJson),
  );
  if (response.status !== 200 && response.status !== 201)
    throw new HttpStatusError(response.status);
  return verifyReceipt(request, decodeJson(response.body));
}

export async function requireCurrent(
  binding: RemoteBinding,
  api: PeerpediaApi,
): Promise<void> {
  const current = await api.current(binding.paperId);
  if (current.hash !== binding.acceptedBase.hash)
    throw new UserFacingError(
      "Merge the latest accepted version before submitting.",
    );
}
