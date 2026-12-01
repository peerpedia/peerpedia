import raw from "../../../tests/fixtures/publication-protocol/v4.json";
import { rehash, type Receipt } from "./publishing";
import { sourceDigest } from "../../src/project/store";

/** A history written entirely in the current protocol, including single-file manuscripts. */
export function singleFile(id: number, markdown: string, baseHash: string | null = null): Receipt {
  const record: Receipt = structuredClone(raw);
  record.chapters = [];
  record.bibliography = "";
  record.markdown = markdown;
  record.manifest.chapters = [];
  record.manifest.bibliography_sha256 = sourceDigest(Buffer.from(""));
  record.manifest.markdown_sha256 = sourceDigest(Buffer.from(markdown));
  record.manifest.submission_id = "00000000-0000-0000-0000-" + String(id).padStart(12, "0");
  record.manifest.base_hash = baseHash;
  return rehash(record);
}
export const first = singleFile(1, "# First version\n\nOriginal manuscript.\n");
export const previous = singleFile(3, raw.markdown, first.hash);
export const current = rehash({...structuredClone(raw), manifest: {...raw.manifest, base_hash: previous.hash}});
