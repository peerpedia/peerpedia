import { parse, stringify } from "yaml";

import {
  chapterFiles,
  chapterName,
  compareChapterNames,
  configText,
} from "../project/chapters";
import { UserFacingError } from "../user-error";
import { isDeepStrictEqual as equal } from "node:util";
import { pathKey } from "../project/path-identity";
import {
  documentSchema,
  type PublicationDocument,
} from "../project/publication";
import { type FileChange } from "../project/store";
import type { ProjectSnapshot, SourceFile } from "../project/types";
import { mergeDiff3 } from "node-diff3";

export interface MergeResult {
  source: string;
  conflict: boolean;
}
type Chapter = PublicationDocument["chapters"][number];
export function mergeSource(document: PublicationDocument): string {
  const { markdown, chapters, ...metadata } = documentSchema
    .strip()
    .parse(document);
  return stringify({
    ...metadata,
    ...(chapters.length
      ? {
          chapters: [...chapters].sort((a: Chapter, b: Chapter): number =>
            compareChapterNames(a.title, b.title),
          ),
        }
      : { markdown }),
  });
}
function decode(source: string): PublicationDocument {
  try {
    const doc = documentSchema.parse(parse(source));
    parse(doc.bibliography);
    if (doc.chapters.length)
      doc.markdown = doc.chapters
        .map((chapter: Chapter): string => chapter.markdown)
        .join("\n\n");
    return doc;
  } catch (error: unknown) {
    throw new UserFacingError(
      "Invalid merge result: " +
        (error instanceof Error ? error.message : String(error)),
    );
  }
}

/** Upstream owns line merging, conflict markers and the base/local/remote representation. */
export function mergeDocuments(
  base: PublicationDocument | null,
  local: PublicationDocument,
  remote: PublicationDocument,
): MergeResult {
  const result = mergeDiff3(
    mergeSource(local).split("\n"),
    base ? mergeSource(base).split("\n") : [],
    mergeSource(remote).split("\n"),
    { label: { a: "Local", o: "Base", b: "Remote" } },
  );
  return { source: result.result.join("\n"), conflict: result.conflict };
}

export function resolveMerge(
  result: MergeResult,
  source: string = result.source,
): PublicationDocument {
  if (/^(?:<<<<<<< Local|\|{7} Base|=======|>>>>>>> Remote)$/m.test(source))
    throw new UserFacingError(
      "Resolve all conflicts first. Remove the conflict markers from the result.",
    );
  return decode(source);
}

export function planMergedFiles(
  project: ProjectSnapshot | null,
  merged: PublicationDocument,
): readonly FileChange[] {
  const { chapters, markdown, bibliography, ...metadata } = merged;
  const config = { ...project?.config, ...metadata };
  const files = new Map(
    (project?.files ?? []).map((f: SourceFile): [string, SourceFile] => [
      f.path,
      f,
    ]),
  );
  const changes: FileChange[] = [];
  const update = (path: string, afterText: string): void => {
    const previous = files.get(path);
    if (previous?.text !== afterText)
      changes.push({ path, beforeDigest: previous?.digest ?? null, afterText });
  };
  const wanted = new Set<string>();
  const names = chapters.map((chapter: Chapter): string =>
    pathKey(chapter.title),
  );
  if (project && new Set(names).size !== names.length)
    throw new UserFacingError(
      "Two chapters have the same filename. Rename one in Obsidian before merging.",
    );
  const paths = chapterFiles(chapters);
  chapters.forEach((item: Chapter, index: number): void => {
    const prior = project?.config.chapters?.find(
      (chapter: { id: string }): boolean => chapter.id === item.id,
    );
    const path =
      prior &&
      chapterName(prior.file) === item.title &&
      !(chapters.length === 1 && prior.file === "paper.md")
        ? prior.file
        : paths[index];
    const collision = [...files.keys()].find(
      (old: string): boolean => old !== path && pathKey(old) === pathKey(path),
    );
    if (collision)
      throw new UserFacingError(
        "Apply this case-only filename change in Obsidian before merging: " +
          collision,
      );
    wanted.add(path);
    update(path, item.markdown);
  });
  if (!chapters.length) {
    wanted.add("paper.md");
    update("paper.md", markdown);
  }
  for (const file of project?.files ?? []) {
    if (
      /\.md$/i.test(file.path) &&
      file.path !== project?.config.bibliography &&
      !wanted.has(file.path)
    )
      changes.push({
        path: file.path,
        beforeDigest: file.digest,
        afterText: null,
      });
  }
  if (!project || bibliography || config.bibliography) {
    config.bibliography ??= "references.yaml";
    update(config.bibliography, bibliography);
  }
  if (!project || !equal(project.config, config))
    update("paper.json", configText(config));
  return changes;
}
