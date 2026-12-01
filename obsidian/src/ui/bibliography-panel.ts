import { openTextFile, warnNavigationFailure } from "../host/source-navigation";
import { vaultPath } from "../project/path-identity";
import { FuzzySuggestModal, Notice, type App } from "obsidian";

import { readEntries, type BibliographyEntry } from "../bibliography/document";
import type { LanguageWorker } from "../host/language-worker";
import type { VaultProjectStore } from "../host/vault-store";
import { configChange } from "../project/management";
import type { FileChange } from "../project/store";
import type { ProjectSnapshot, SourceFile } from "../project/types";
import { errorMessage } from "./conflict-modal";
import { PaperForm } from "./paper-form";

interface BibliographyPanelContext {
  app: App;
  store: VaultProjectStore;
  worker: LanguageWorker;
  project: ProjectSnapshot;
}

function fieldText(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function renameForm(context: BibliographyPanelContext, key: string): void {
  const form = new PaperForm(context.app, `Rename @${key}`);
  const input = form.field("New citation key", key);
  form.submit("Rename citation key", async (): Promise<void> => {
    const live = form.request.begin((): boolean => form.contentEl.isConnected);
    const result = await context.worker.run("citationRename", {project:context.project,from:key,to:input.value.trim()});
    if (!live()) return;
    await context.store.apply(context.project.root, context.project.revision,result.changes);
    new Notice(`Updated ${result.count} citations.`);
  });
  form.open();
}

/** Native fuzzy search owns filtering, keyboard navigation and selection. */
export async function openBibliography(context: BibliographyPanelContext): Promise<void> {
  const source = context.project.files.find((file: SourceFile): boolean => file.path === context.project.config.bibliography);
  if (!source) {
    const path = context.project.config.bibliography ?? "references.yaml";
    const changes: FileChange[] = [{path, beforeDigest: null, afterText: ""}];
    if (!context.project.config.bibliography) changes.push(configChange(context.project, {...context.project.config, bibliography: path}));
    await context.store.apply(context.project.root, context.project.revision, changes);
    await openTextFile(context.app, vaultPath(context.project.root, path));
    return;
  }
  let entries: readonly BibliographyEntry[] = [];
  try { entries = readEntries(source.text); }
  catch (error: unknown) { new Notice(errorMessage(error)); }
  class References extends FuzzySuggestModal<BibliographyEntry | string> {
    override getItems(): (BibliographyEntry | string)[] { return ["Edit YAML source", ...entries]; }
    override getItemText(item: BibliographyEntry | string): string {
      return typeof item === "string" ? item : ["@" + item.key, item.fields.title ?? item.fields.translatedtitle,
        item.fields.author, item.fields.year].map(fieldText).filter(Boolean).join(" · ");
    }
    override onChooseItem(item: BibliographyEntry | string, _event: MouseEvent | KeyboardEvent): void {
      if (typeof item === "string") void openTextFile(context.app, vaultPath(context.project.root, source!.path)).catch(warnNavigationFailure);
      else renameForm(context, item.key);
    }
  }
  const modal = new References(context.app);
  modal.setPlaceholder("Search title, author or citation key");
  modal.setInstructions([{command: "↵", purpose: "Edit source or rename the selected citation key"}]);
  modal.open();
}
