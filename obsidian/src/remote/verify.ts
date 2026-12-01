import { z } from "zod";
import { UserFacingError } from "../user-error";
import { documentSchema } from "../project/publication";
import { isPublicId, isUuid } from "./links";
import type { VerifiedSnapshot } from "./types";

export class ProtocolError extends UserFacingError {
  constructor() {
    super("The site returned invalid version data.");
  }
}

function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ProtocolError();
  return result.data;
}

export function object(value: unknown): Record<string, unknown> {
  return parsed(z.record(z.string(), z.unknown()), value);
}
export function array(value: unknown): unknown[] {
  return parsed(z.array(z.unknown()), value);
}
export function nonempty(value: unknown): string {
  return parsed(z.string().min(1), value);
}
export function checksum(value: unknown): string {
  return parsed(z.string().regex(/^[0-9a-f]{64}$/u), value);
}
export function readStatus(value: unknown): VerifiedSnapshot["status"] {
  return parsed(
    z.enum(["pending", "accepted", "rejected", "withdrawn", "superseded"]),
    value,
  );
}

/** The selected HTTPS site owns version hashes; the client validates the source it consumes. */
export function verifySnapshot(raw: unknown): VerifiedSnapshot {
  const record = object(raw),
    manifest = object(record.manifest);
  const { paper_id: paperId, submission_id: submissionId } = manifest;
  if (
    manifest.format !== "peerpedia-submission-v4" ||
    !isUuid(paperId) ||
    !isUuid(submissionId)
  )
    throw new ProtocolError();
  const hash = checksum(record.hash),
    publicId = record.snapshot_identifier ?? null;
  if (
    publicId !== null &&
    (!isPublicId(publicId) || !hash.startsWith(publicId.slice(7)))
  )
    throw new ProtocolError();
  if (manifest.base_hash !== null) checksum(manifest.base_hash);
  const document = parsed(
    documentSchema
      .extend({
        primary_category: z.string().min(1),
        license: z.string().min(1),
      })
      .strip(),
    {
      ...manifest,
      markdown: record.markdown,
      chapters: record.chapters,
      bibliography: record.bibliography,
    },
  );
  return {
    paperId,
    submissionId,
    publicId,
    hash,
    status: readStatus(record.status),
    document,
    manifest,
  };
}
