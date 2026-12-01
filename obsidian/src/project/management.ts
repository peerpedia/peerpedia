import { configText } from "./chapters";
import { CONFIG_PATH, type FileChange } from "./store";
import type { PaperConfig, ProjectSnapshot, SourceFile } from "./types";

export function configChange(
  project: ProjectSnapshot,
  config: PaperConfig,
): FileChange {
  const current = project.files.find(
    (file: SourceFile): boolean => file.path === CONFIG_PATH,
  )!;
  return {
    path: CONFIG_PATH,
    beforeDigest: current.digest,
    afterText: configText(config),
  };
}

export function newPaper(title: string, chaptered: boolean): FileChange[] {
  const config: PaperConfig = {
    title,
    authors: "",
    abstract: "",
    primary_category: "",
    secondary_categories: [],
    license: "",
  };
  const file = chaptered ? "chapters/Introduction.md" : "paper.md";
  return [
    { path: CONFIG_PATH, beforeDigest: null, afterText: configText(config) },
    { path: file, beforeDigest: null, afterText: "" },
  ];
}
