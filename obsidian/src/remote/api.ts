import { UserFacingError } from "../user-error";
import { decodeAccount } from "./account";
import { isPublicId, isUuid } from "./links";
import { exactOrigin } from "./transport";
import type { AccountInfo, Transport, VerifiedSnapshot } from "./types";
import { object, ProtocolError, verifySnapshot } from "./verify";

export class HttpStatusError extends UserFacingError {
  constructor(readonly status: number) {
    super(`The site request failed (HTTP ${status}).`);
  }
}

function identifier(value: string): string {
  if (!isUuid(value) && !isPublicId(value)) throw new ProtocolError();
  return value;
}

export function decodeJson(body: Uint8Array): unknown {
  try {
    const source = new TextDecoder("utf-8", { fatal: true }).decode(body);
    return JSON.parse(source);
  } catch {
    throw new ProtocolError();
  }
}

export class PeerpediaApi {
  constructor(
    readonly origin: string,
    private readonly transport: Transport,
  ) {
    exactOrigin(origin);
  }

  private async get(route: string, token?: string): Promise<unknown> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token !== undefined) {
      if (!/^[\x21-\x7e]+$/u.test(token))
        throw new UserFacingError("Enter a valid access token.");
      headers.Authorization = "Bearer " + token;
    }
    const response = await this.transport.request(
      this.origin,
      "/api/v1/" + route,
      "GET",
      headers,
      null,
    );
    if (response.status !== 200) throw new HttpStatusError(response.status);
    return decodeJson(response.body);
  }

  async current(paperId: string): Promise<VerifiedSnapshot> {
    const wrapper = object(
      await this.get("papers/" + identifier(paperId) + "/"),
    );
    const raw = object(wrapper.current);
    const result = verifySnapshot(raw);
    if (
      result.status !== "accepted" ||
      result.paperId !== wrapper.paper_id ||
      wrapper.paper_identifier !== raw.paper_identifier ||
      (wrapper.paper_identifier !== null &&
        !isPublicId(wrapper.paper_identifier)) ||
      (isUuid(paperId)
        ? result.paperId !== paperId
        : wrapper.paper_identifier !== paperId)
    )
      throw new ProtocolError();
    return result;
  }

  async snapshot(id: string): Promise<VerifiedSnapshot> {
    const row = object(await this.get("submissions/" + identifier(id) + "/"));
    const result = verifySnapshot(row);
    if ((isUuid(id) ? result.submissionId : result.publicId) !== id)
      throw new ProtocolError();
    return result;
  }

  async me(token: string): Promise<AccountInfo> {
    const raw = await this.get("me/", token);
    try {
      return decodeAccount(this.origin, raw);
    } catch {
      throw new ProtocolError();
    }
  }
}
