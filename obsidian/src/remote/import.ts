import { planMergedFiles } from "./merge";
import {
  chapterFiles,
  chapterId,
  chapterName,
  compareChapterNames,
} from "../project/chapters";
import { type FileChange } from "../project/store";
import type { PublicationDocument } from "../project/publication";
import type { VerifiedSnapshot } from "./types";

export function importChanges(
  snapshot: VerifiedSnapshot,
): readonly FileChange[] {
  return planMergedFiles(null, snapshot.document);
}

/** Compare the local filename representation without modifying the verified remote snapshot. */
export function localDocument(snapshot: VerifiedSnapshot): PublicationDocument {
  const document = snapshot.document,
    paths = chapterFiles(document.chapters);
  const chapters = document.chapters.map(
    (
      chapter: PublicationDocument["chapters"][number],
      index: number,
    ): PublicationDocument["chapters"][number] => ({
      ...chapter,
      id: chapterId(paths[index]),
      title: chapterName(paths[index]),
    }),
  );
  chapters.sort(
    (
      a: PublicationDocument["chapters"][number],
      b: PublicationDocument["chapters"][number],
    ): number => compareChapterNames(a.title, b.title),
  );
  return {
    ...document,
    chapters,
    markdown: chapters.length
      ? chapters
          .map(
            (chapter: PublicationDocument["chapters"][number]): string =>
              chapter.markdown,
          )
          .join("\n\n")
      : document.markdown,
  };
}
