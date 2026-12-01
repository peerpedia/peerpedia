import { UserFacingError } from "../user-error";
import { isMap, isScalar, isSeq, parseDocument, type Document, type Pair, type Scalar, type YAMLMap } from "yaml";

export interface BibliographyEntry { key: string; fields: Readonly<Record<string, unknown>> }
type EntryPair = Pair<Scalar<string>, YAMLMap>;
interface BibliographyDocument { doc: Document.Parsed; pairs: EntryPair[]; entries: BibliographyEntry[] }

export function parseBibliography(source: string): BibliographyDocument {
  const doc = parseDocument(source);
  const issue = doc.errors[0] ?? doc.warnings[0];
  if (issue) throw new UserFacingError("Unable to read bibliography YAML: " + issue.message);
  if (doc.contents === null) return {doc, pairs: [], entries: []};
  if (!isMap(doc.contents) || doc.contents.items.some((pair: Pair): boolean =>
    !isScalar(pair.key) || typeof pair.key.value !== "string" || !isMap(pair.value)))
    throw new UserFacingError("Bibliography entries must map text citation keys to fields.");
  const data: Record<string, BibliographyEntry["fields"]> = doc.toJS();
  const pairs = doc.contents.items as EntryPair[];
  return {doc, pairs, entries: pairs.map((pair: EntryPair): BibliographyEntry => ({key: pair.key.value, fields: data[pair.key.value]}))};
}
export function readEntries(source: string): readonly BibliographyEntry[] { return parseBibliography(source).entries; }

export function renameEntry(source: string, from: string, to: string): string {
  const {doc, pairs} = parseBibliography(source);
  const pair = pairs.find((item: EntryPair): boolean => item.key.value === from);
  if (!pair || pairs.some((item: EntryPair): boolean => item.key.value === to)) throw new UserFacingError("Citation key missing or already in use.");
  if (pair.key.anchor) throw new UserFacingError("Citation key " + from + " is shared. Edit the YAML source file.");
  pair.key.value = to;
  return doc.toString();
}

/** Let YAML preserve comments, quoting and collection style when updating its nodes. */
export function rewriteBibliographyProse(source: string, update: (value: string) => string): string {
  const {doc, pairs} = parseBibliography(source);
  let changed = false;
  const inspect = (node: unknown, shared: boolean): void => {
    if (!isMap(node)) return;
    for (const field of ["note", "howpublished"] as const) {
      const value = node.get(field, true);
      const decoded: unknown = node.get(field);
      if (typeof decoded !== "string") continue;
      const after = update(decoded);
      if (after === decoded) continue;
      if (shared || node.anchor || !isScalar(value) || value.anchor)
        throw new UserFacingError(field + " uses shared data. Edit the YAML source file.");
      value.value = after;
      changed = true;
    }
  };
  for (const {value} of pairs) {
    if (!value) continue;
    inspect(value, Boolean(doc.contents?.anchor));
    const versions = value.get("versions", true);
    if (isSeq(versions)) versions.items.forEach((item: unknown): void =>
      inspect(item, Boolean(value.anchor || versions.anchor)));
  }
  return changed ? doc.toString() : source;
}
