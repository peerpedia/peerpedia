import { createHash } from "node:crypto";

import type { BindingVersion } from "../remote/binding";
import type { RemoteBinding, VerifiedSnapshot } from "../remote/types";
import { CONFIG_PATH } from "./members";
import { ProjectReadError, type ChapterSpec, type PaperConfig, type ProjectSnapshot, type SourceFile } from "./types";

export { CONFIG_PATH, projectMembers } from "./members";
const CONFIG_KEYS = new Set([
  "title", "authors", "abstract", "primary_category", "secondary_categories",
  "license", "chapters", "bibliography",
]);
const CHAPTER_KEYS = new Set(["id", "title", "file"]);

export interface FileChange {
  path: string;
  beforeDigest: string | null;
  afterText: string | null;
}

export interface ProjectEvent {
  kind: "changed" | "conflict" | "missing";
  paths: readonly string[];
}

export type ProjectState = { snapshot: ProjectSnapshot; error?: never } | { snapshot?: never; error: ProjectReadError };
export type ProjectListener = (event: ProjectEvent, state: ProjectState) => void;

export interface MergeCommit { expectedDigest: string; binding: RemoteBinding; revision: string }

export interface ProjectStore {
  /** Present on bound stores supporting durable merge commits through apply. */
  readBindingVersion?(root: string): Promise<BindingVersion>;
  read(root: string): Promise<ProjectSnapshot>;
  readProposalBase?(root: string, proposalId: string, digest: string): Promise<VerifiedSnapshot|null>;
  /** Bound creation resolves only after the verified binding is durably published alongside the source project. */
  create(root: string, changes: readonly FileChange[], initialBinding?: RemoteBinding): Promise<ProjectSnapshot>;
  apply(root: string, expectedRevision: string, changes: readonly FileChange[], merge?: MergeCommit): Promise<ProjectSnapshot>;
  /** Report the initial disk state and subsequent changes with project-relative paths. */
  watch(root: string, listener: ProjectListener): () => void;
}

function configObject(value: unknown, keys: ReadonlySet<string>, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ProjectReadError(CONFIG_PATH, `${label} must be a JSON object.`);
  }
  const fields = value as Record<string, unknown>;
  const unknownKeys = Object.keys(fields).filter((key: string): boolean => !keys.has(key));
  if (unknownKeys.length) {
    throw new ProjectReadError(CONFIG_PATH, `Incompatible ${label}: unknown fields ${unknownKeys.join(", ")}.`);
  }
  return fields;
}

function textField(fields: Record<string, unknown>, key: string, fallback?: string): string {
  const value = fields[key];
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== "string") throw new ProjectReadError(CONFIG_PATH, `"${key}" must be text in paper.json.`);
  return value;
}

function parseChapters(value: unknown): ChapterSpec[] {
  if (!Array.isArray(value)) throw new ProjectReadError(CONFIG_PATH, '"chapters" must be an ordered list.');
  return value.map((item: unknown, index: number): ChapterSpec => {
    const chapter = configObject(item, CHAPTER_KEYS, `chapter ${index + 1} in paper.json`);
    return { id: textField(chapter, "id"), title: textField(chapter, "title"), file: textField(chapter, "file") };
  });
}

export function parsePaperConfig(text: string): PaperConfig {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ProjectReadError(CONFIG_PATH, `Invalid JSON in paper.json: ${detail}`);
  }
  const fields = configObject(value, CONFIG_KEYS, CONFIG_PATH);
  const categories = fields.secondary_categories === undefined ? [] : fields.secondary_categories;
  if (!Array.isArray(categories) || !categories.every((category: unknown): category is string => typeof category === "string")) {
    throw new ProjectReadError(CONFIG_PATH, '"secondary_categories" must be a list of text values.');
  }
  const config: PaperConfig = {
    title: textField(fields, "title"),
    authors: textField(fields, "authors"),
    abstract: textField(fields, "abstract"),
    primary_category: textField(fields, "primary_category", ""),
    secondary_categories: categories,
    license: textField(fields, "license", ""),
  };
  if (fields.chapters !== undefined) config.chapters = parseChapters(fields.chapters);
  if (fields.bibliography !== undefined) config.bibliography = textField(fields, "bibliography");
  return config;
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
