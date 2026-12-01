import { projectMembers } from "../project/members";
import type { ProjectSnapshot, SourceFile } from "../project/types";
import { scanLabels, type LabelTarget } from "./index";

export function projectLabels(project: ProjectSnapshot): LabelTarget[] {
  const members = new Set(projectMembers(project.config).slice(1));
  return project.files.filter((file: SourceFile): boolean => members.has(file.path))
    .flatMap((file: SourceFile): LabelTarget[] => scanLabels(file.text, file.path, file.path === project.config.bibliography).labels);
}
