import { ChangeSet, Text, type ChangeSpec } from "@codemirror/state";
import { UserFacingError } from "../user-error";
import { inlineReferences, isValidLabel, scanLabels, scanChapter, type Reference } from "../language/index";
import { projectMembers } from "../project/members";
import type { FileChange } from "../project/store";
import type { ProjectSnapshot, SourceFile } from "../project/types";
import { readEntries, renameEntry, rewriteBibliographyProse, type BibliographyEntry } from "./document";

export interface CitationRename { changes: readonly FileChange[]; count: number }

/** One scan feeds collision checks, Markdown edits and YAML prose updates. */
export function previewCitationRename(project: ProjectSnapshot, from: string, to: string): CitationRename {
  const bibliography = project.files.find((file: SourceFile): boolean => file.path === project.config.bibliography);
  if (!bibliography) throw new UserFacingError("The shared bibliography file is missing.");
  if (!readEntries(bibliography.text).some((item: BibliographyEntry): boolean => item.key === from))
    throw new UserFacingError(`Entry "${from}" was not found.`);
  const oldKey = from.normalize("NFC"), newKey = to.normalize("NFC");
  if (!isValidLabel(newKey) || newKey.startsWith("-")) throw new UserFacingError("Enter a valid citation key.");
  if (from === to) throw new UserFacingError("Enter a different citation key.");
  const scanned = projectMembers(project.config).slice(1).map((path: string): {
    file: SourceFile; scan: ReturnType<typeof scanChapter>;
  } => {
    const file = project.files.find((item: SourceFile): boolean => item.path === path);
    if (!file) throw new UserFacingError(`The manuscript file "${path}" was not found.`);
    const scan = file === bibliography ? {...scanLabels(file.text, path, true), references: [], bibliographies: []} : scanChapter(file.text, path);
    if (scan.error) throw new UserFacingError(`Fix the BananaMark syntax in "${path}" first.`);
    return {file, scan};
  });
  const labels = scanned.flatMap((item: typeof scanned[number]): typeof item.scan.labels => item.scan.labels);
  if (labels.filter((item: typeof labels[number]): boolean => item.key === oldKey).length !== 1)
    throw new UserFacingError(`Citation key "${from}" has multiple definitions or could not be located.`);
  if (oldKey !== newKey && labels.some((item: typeof labels[number]): boolean => item.key === newKey))
    throw new UserFacingError(`Citation key "${to}" already exists.`);
  let count = 0;
  const edits = (source: string, references: readonly Reference[]): ChangeSpec[] => references
    .filter((reference: Reference): boolean => reference.key === oldKey)
    .map((reference: Reference): ChangeSpec => {
      const braced = source.startsWith("{@", reference.from);
      let start = reference.from + (braced ? 2 : 1);
      const end = reference.to - Number(braced);
      if (source[start] === "-" && source.slice(start + 1, end).normalize("NFC") === reference.key) start++;
      count++;
      return {from: start, to: end, insert: to};
    });
  const apply = (source: string, changes: ChangeSpec[]): string =>
    ChangeSet.of(changes, source.length).apply(Text.of(source.split("\n"))).toString();
  const prose = (source: string): string => rewriteBibliographyProse(source,
    (value: string): string => apply(value, edits(value, inlineReferences(value))));
  const changes: FileChange[] = [];
  for (const {file, scan} of scanned) {
    let afterText: string;
    if (file === bibliography) afterText = renameEntry(prose(file.text), from, to);
    else {
      const replacements = edits(file.text, scan.references);
      for (const {from: start, to: end} of scan.bibliographies) {
        const source = file.text.slice(start, end), insert = prose(source);
        if (source !== insert) replacements.push({from: start, to: end, insert});
      }
      afterText = apply(file.text, replacements);
    }
    if (afterText !== file.text) changes.push({path: file.path, beforeDigest: file.digest, afterText});
  }
  return {changes, count};
}
