import {
  MarkdownView, Notice, type App, type WorkspaceLeaf,
} from "obsidian";

import type { LabelTarget } from "../language/index";
import type { ProjectSnapshot } from "../project/types";
import { vaultPath } from "./writing-projects";

export async function openTextFile(app: App, path: string): Promise<WorkspaceLeaf> {
  const leaf = app.workspace.getLeavesOfType("markdown").find((leaf: WorkspaceLeaf): boolean =>
    leaf.view instanceof MarkdownView && leaf.view.file?.path === path) ?? app.workspace.getLeaf("tab");
  await leaf.setViewState({type: "markdown", state: {file: path, mode: "source", source: true}, active: true});
  return leaf;
}

/** Native editor line navigation owns scrolling and cursor placement. */
export async function openSourceTarget(app: App, project: ProjectSnapshot, target: Pick<LabelTarget, "path" | "line">): Promise<boolean> {
  const path = vaultPath(project.root, target.path);
  if (!app.vault.getFileByPath(path)) return false;
  const leaf = await openTextFile(app, path);
  leaf.setEphemeralState({line: target.line - 1});
  return true;
}

export function warnNavigationFailure(): void {
  new Notice("The source changed or could not be opened. Try navigating to it again.");
}
