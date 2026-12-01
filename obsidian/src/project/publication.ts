import { z } from "zod";
import { paperSchema } from "./types";
import { chapterName } from "./path-identity";
import {
  ProjectReadError,
  type ChapterSpec,
  type ProjectSnapshot,
  type SourceFile,
} from "./types";

export type PublicationDocument = z.infer<typeof documentSchema>;

export const documentSchema = paperSchema.omit({ bibliography: true }).extend({
  chapters: z
    .array(
      z.strictObject({
        id: z.string(),
        title: z.string(),
        markdown: z.string(),
      }),
    )
    .default([])
    .readonly(),
  markdown: z.string().default(""),
  bibliography: z.string(),
});

function sourceText(files: ReadonlyMap<string, string>, path: string): string {
  const text = files.get(path);
  if (text === undefined)
    throw new ProjectReadError(
      path,
      `Missing project file "${path}".`,
      "missing",
    );
  return text;
}

export function toPublicationDocument(
  snapshot: ProjectSnapshot,
): PublicationDocument {
  const {
    chapters: specs,
    bibliography: bibliographyPath,
    secondary_categories,
    ...metadata
  } = snapshot.config;
  const files = new Map(
    snapshot.files.map((file: SourceFile): readonly [string, string] => [
      file.path,
      file.text,
    ]),
  );
  const chapters = (specs ?? []).map(
    (chapter: ChapterSpec): PublicationDocument["chapters"][number] => {
      const markdown = sourceText(files, chapter.file);
      return { id: chapter.id, title: chapterName(chapter.file), markdown };
    },
  );
  return {
    ...metadata,
    secondary_categories: secondary_categories.slice().sort(),
    chapters,
    markdown: chapters.length
      ? chapters
          .map(
            (chapter: PublicationDocument["chapters"][number]): string =>
              chapter.markdown,
          )
          .join("\n\n")
      : sourceText(files, "paper.md"),
    bibliography: bibliographyPath ? sourceText(files, bibliographyPath) : "",
  };
}
