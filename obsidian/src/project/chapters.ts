import sanitize from "sanitize-filename";
import truncate from "truncate-utf8-bytes";
import { createHash } from "node:crypto";
import { chapterName, pathKey, isManuscriptPath } from "./path-identity";
import { ProjectReadError, type ChapterSpec, type PaperConfig } from "./types";

const order = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "variant",
});

export function compareChapterNames(a: string, b: string): number {
  return order.compare(a, b) || (a < b ? -1 : Number(a > b));
}

export { chapterName } from "./path-identity";

export function chapterId(path: string): string {
  return (
    "c-" +
    createHash("sha256").update(chapterName(path)).digest("hex").slice(0, 32)
  );
}

export function isChapterPath(path: string): boolean {
  return (
    /\.md$/i.test(path) &&
    isManuscriptPath(path) &&
    !path.split("/").some((part: string): boolean => part.startsWith("."))
  );
}

/** chapters exists only in the computed snapshot, never as a second on-disk directory. */
export function discoverChapters(
  metadata: PaperConfig,
  paths: readonly string[],
): PaperConfig {
  const { chapters: _derived, ...config } = metadata;
  const markdown = paths.filter(
    (path: string): boolean =>
      isChapterPath(path) && path !== config.bibliography,
  );
  if (!markdown.length || (markdown.length === 1 && markdown[0] === "paper.md"))
    return config;
  const names = new Set<string>();
  const chapters = markdown.map((file: string): ChapterSpec => {
    const title = chapterName(file),
      key = pathKey(title);
    if (!title.trim() || names.has(key))
      throw new ProjectReadError(
        file,
        "Empty or duplicate chapter filename. Use a unique name for each chapter.",
      );
    names.add(key);
    return { id: chapterId(file), title, file };
  });
  chapters.sort((a: ChapterSpec, b: ChapterSpec): number =>
    compareChapterNames(a.title, b.title),
  );
  return { ...config, chapters };
}

export function configText(config: PaperConfig): string {
  const { chapters: _derived, ...metadata } = config;
  return JSON.stringify(metadata, null, 2) + "\n";
}

/** Deterministic portable names for remote snapshots, with no filesystem writes. */
export function chapterFiles(
  chapters: readonly { id: string; title: string }[],
): string[] {
  const names = chapters.map(
    (chapter: { id: string; title: string }): string => {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(chapter.id))
        throw new ProjectReadError("paper.json", "Invalid chapter ID.");
      // A filename-identified chapter already came from a valid native file.
      // Preserve it exactly, including characters that need escaping only on other platforms.
      if (
        chapter.id === chapterId(chapter.title + ".md") &&
        !chapter.title.includes("/") &&
        isChapterPath(chapter.title + ".md") &&
        Buffer.byteLength(chapter.title) <= 252
      )
        return chapter.title;
      const name = sanitize(chapter.title.normalize("NFC"), {
        replacement: "_",
      });
      return truncate(!name || name.startsWith(".") ? "_" + name : name, 160);
    },
  );
  const used = new Set<string>();
  return names.map((name: string, index: number): string => {
    const duplicates =
      names.filter((other: string): boolean => pathKey(other) === pathKey(name))
        .length > 1;
    const stem = truncate(name, 160);
    let unique = duplicates ? stem + " (" + chapters[index].id + ")" : name;
    let suffix = 2;
    while (used.has(pathKey(unique)))
      unique = stem + " (" + chapters[index].id + "-" + suffix++ + ")";
    used.add(pathKey(unique));
    return "chapters/" + unique + ".md";
  });
}
