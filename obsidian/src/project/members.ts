import { isManuscriptPath, pathKey } from "./path-identity";
import { ProjectReadError, type ChapterSpec, type PaperConfig } from "./types";

export const CONFIG_PATH = "paper.json";

export function projectMembers(config: PaperConfig): readonly string[] {
  const chapters =
    config.chapters?.map((chapter: ChapterSpec): string => chapter.file) ?? [];
  const members = [CONFIG_PATH, ...(chapters.length ? chapters : ["paper.md"])];
  if (config.bibliography) members.push(config.bibliography);
  const paths = new Map([[pathKey(CONFIG_PATH), CONFIG_PATH]]);
  for (const path of members.slice(1)) {
    if (!isManuscriptPath(path))
      throw new ProjectReadError(CONFIG_PATH, `Unsafe project path "${path}".`);
    const key = pathKey(path);
    const previous = paths.get(key);
    if (previous !== undefined) {
      throw new ProjectReadError(
        CONFIG_PATH,
        `Paths "${previous}" and "${path}" refer to the same file or have a case or Unicode conflict.`,
      );
    }
    paths.set(key, path);
  }
  return members;
}
