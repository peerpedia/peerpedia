import type { PublicationDocument } from "../project/publication";

export interface AccountInfo {
  username: string;
  scopes: readonly string[];
  expiresAt: string;
  agreement: { version: string; accepted: boolean; url: string };
}

export interface AccountIdentity {
  origin: string;
  username: string;
  secret: string;
}

export interface HttpResponse {
  status: number;
  headers: Readonly<Record<string, string>>;
  body: Uint8Array;
}

export interface Transport {
  request(
    origin: string,
    route: string,
    method: "GET" | "POST",
    headers: Readonly<Record<string, string>>,
    body: Uint8Array | null,
  ): Promise<HttpResponse>;
}

export interface VerifiedSnapshot {
  paperId: string;
  submissionId: string;
  publicId: string | null;
  hash: string;
  status: "pending" | "accepted" | "rejected" | "withdrawn" | "superseded";
  document: PublicationDocument;
  manifest: Readonly<Record<string, unknown>>;
}

export type RemoteTarget =
  | { kind: "paper"; identifier: string }
  | { kind: "snapshot"; identifier: string; expectedPaperIdentifier?: string };

export interface RemoteBinding {
  origin: string;
  paperId: string;
  acceptedBase: VerifiedSnapshot;
}
