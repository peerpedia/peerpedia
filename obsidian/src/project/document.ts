import { validatePaper, type PaperIssue, type PaperSource } from "../../../packages/peerpedia-renderer/validation.mjs";
import { CONFIG_PATH, projectMembers } from "./store";
import { ProjectReadError, type ProjectIssue, type ProjectSnapshot, type SourceFile } from "./types";

export { toPublicationDocument, type PublicationDocument } from "./publication";

export function validateProject(snapshot: ProjectSnapshot): readonly ProjectIssue[] {
  let members: readonly string[];
  try {
    members = projectMembers(snapshot.config);
  } catch (error: unknown) {
    if (error instanceof ProjectReadError) return [error.issue];
    throw error;
  }
  const files = new Map(snapshot.files.map((file: SourceFile): readonly [string, string] => [file.path, file.text]));
  const issues: ProjectIssue[] = members.filter((path: string): boolean => !files.has(path))
    .map((path: string): ProjectIssue => ({ path, message: `Missing project file "${path}".`, severity: "error" }));
  const source = (path: string): PaperSource => ({ path, source: files.get(path) ?? "" });
  const bibliography = snapshot.config.bibliography;
  const chapters = members.filter((path: string): boolean => path !== CONFIG_PATH && path !== bibliography).map(source);
  return [...issues, ...validatePaper(chapters, bibliography ? source(bibliography) : undefined)
    .map((issue: PaperIssue): ProjectIssue => ({ ...issue, severity: "error" }))];
}
