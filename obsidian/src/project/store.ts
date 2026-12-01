import { z } from "zod";
import { createHash } from "node:crypto";

import type { VaultProjectStore } from "../host/vault-store";
import type { RemoteBinding } from "../remote/types";
import { CONFIG_PATH } from "./members";
import { ProjectReadError, paperSchema, type PaperConfig, type SourceFile } from "./types";

export { CONFIG_PATH, projectMembers } from "./members";
export interface FileChange {
  path: string;
  beforeDigest: string | null;
  afterText: string | null;
}

export interface MergeCommit { expectedDigest: string | null; binding: RemoteBinding }

export type ProjectStore = Pick<VaultProjectStore, "readBindingVersion" | "read" | "create" | "apply">;

export function parsePaperConfig(text: string): PaperConfig {
  try { return paperSchema.parse(JSON.parse(text)); }
  catch (error: unknown) {
    throw new ProjectReadError(CONFIG_PATH, "Invalid paper.json: " +
      (error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : String(error)));
  }
}

export function sourceDigest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function projectRevision(files: readonly SourceFile[]): string {
  const pairs = files.map((file: SourceFile): readonly [string, string] => [file.path, file.digest]);
  pairs.sort(([left]: readonly [string, string], [right]: readonly [string, string]): number =>
    left < right ? -1 : Number(left > right),
  );
  return createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
}
