import type { App, MarkdownView } from "obsidian";
import { pathKey } from "../project/path-identity";

export function openBuffers(app: App, path: string): readonly string[] {
  const key = pathKey(path);
  const buffers: string[] = [];
  for (const leaf of app.workspace.getLeavesOfType("markdown")) {
    const view = leaf.view as MarkdownView;
    if (view.file && view.editor && pathKey(view.file.path) === key) {
      if (leaf === app.workspace.activeLeaf)
        buffers.unshift(view.editor.getValue());
      else buffers.push(view.editor.getValue());
    }
  }
  return buffers;
}
