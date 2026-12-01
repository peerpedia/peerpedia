import { UserFacingError } from "../user-error";
import { randomUUID } from "node:crypto";
import { toPublicationDocument } from "../project/publication";
import { shell } from "electron";
import { debounce, FileView, MarkdownView, Notice, type TFile, type WorkspaceLeaf } from "obsidian";

import type { RenderPage, RenderSuccess } from "../../renderer/protocol";
import { openBuffers } from "../host/file-events";
import { warnNavigationFailure } from "../host/source-navigation";
import { withEditorSources } from "../host/writing-projects";
import { PreviewReader } from "../preview/reader";
import type { RenderService } from "../preview/browser-renderer-client";
import { pathKey, vaultPath } from "../project/path-identity";
import type { VaultProjectStore } from "../host/vault-store";
import type { ChapterSpec, ProjectSnapshot } from "../project/types";
import { errorMessage } from "./conflict-modal";

export const PREVIEW_VIEW = "peerpedia-paper-preview";

export class PreviewView extends FileView {
  private root: string | null = null;
  private project?: ProjectSnapshot;
  private active?: AbortController;
  private readonly renderLater = debounce((): void => { void this.render(); }, 300, true);
  private status!: HTMLElement;
  private reader?: PreviewReader;
  private shown?: RenderSuccess;
  private page?: RenderPage;
  private closed = false;

  constructor(leaf: WorkspaceLeaf, private readonly store: VaultProjectStore,
    private readonly renderer: RenderService, private readonly paperRoot: (file: TFile) => string | undefined) {
    super(leaf);
  }

  override getViewType(): string { return PREVIEW_VIEW; }
  override getDisplayText(): string { return "Paper preview"; }
  override getIcon(): string { return "book-open"; }
  override canAcceptExtension(extension: string): boolean { return extension === "md"; }

  override async onLoadFile(file: TFile): Promise<void> {
    const root = this.paperRoot(file) ?? null;
    if (this.file !== file || this.closed) return;
    if (root === this.root) {
      const page = this.filePage();
      if (page) this.show(page);
      this.updateBuffers();
      return;
    }
    this.root = root;
    this.project = this.shown = this.page = undefined;
    this.reader?.clear();
    this.updateBuffers();
  }

  override async onOpen(): Promise<void> {
    this.contentEl.addClass("peerpedia-preview");
    this.addAction("file-pen-line", "Go to source", (): void => { void this.goToSource().catch(warnNavigationFailure); });
    const update = (): void => this.updateBuffers();
    this.registerEvent(this.app.workspace.on("editor-change", update));
    for (const ref of [this.app.vault.on("create", update), this.app.vault.on("modify", update),
      this.app.vault.on("delete", update), this.app.vault.on("rename", update)]) this.registerEvent(ref);
    const refresh = this.store.on("refresh", update);
    this.register((): void => this.store.offref(refresh));
    this.registerDomEvent(window, "focus", update);
    const state = this.contentEl.createDiv({cls: "peerpedia-preview-state"});
    this.status = state.createDiv({attr: {role: "status"}});
    const frame = this.contentEl.createEl("iframe", {attr: {title: "Paper manuscript"}});
    this.reader = new PreviewReader(frame, (value: string): void => this.openLink(value));
    this.updateBuffers();
  }

  override async onClose(): Promise<void> {
    this.closed = true;
    this.renderLater.cancel();
    this.active?.abort();
  }

  updateBuffers(): void {
    if (this.closed) return;
    this.active?.abort();
    this.renderLater();
  }

  private async render(): Promise<void> {
    if (this.closed || !this.reader) return;
    const active = this.active = new AbortController();
    try {
      if (this.root === null) { this.status.setText("Waiting for a paper…"); return; }
      this.status.setText("Rendering preview…");
      const disk = await this.store.read(this.root);
      const project = withEditorSources(disk, (path: string): string | undefined => openBuffers(this.app, path)[0]);
      if (active.signal.aborted) return;
      this.project = project;
      if (project.revision !== this.shown?.revision) {
        const document = toPublicationDocument(project);
        const id = randomUUID();
        const result = await this.renderer.render({id, revision: project.revision, document}, active.signal);
        if (active.signal.aborted) return;
        if ("error" in result) {
          const {file, line, column, message} = result.error;
          throw new UserFacingError([this.errorFile(file), line, column, message].filter(Boolean).join(" · "));
        }
        if (result.id !== id || result.revision !== project.revision) throw new UserFacingError("The preview revision does not match.");
        this.shown = result;
        const page = result.pages.find((item: RenderPage): boolean => item.id === this.page?.id) ?? this.filePage() ?? result.pages[0];
        if (page) this.show(page);
      }
      this.status.setText("Preview updated");
    } catch (error: unknown) {
      if (!active.signal.aborted) this.status.setText("Preview failed · " + errorMessage(error)
        + (this.shown ? " · Showing the last successful preview" : " · No preview available"));
    }
  }

  private chapterPath(id: string): string | undefined {
    return this.project?.config.chapters?.find((chapter: ChapterSpec): boolean => chapter.id === id)?.file
      ?? (id === "main" ? "paper.md" : undefined);
  }

  private filePage(): RenderPage | undefined {
    if (!this.project) return undefined;
    return this.shown?.pages.find((page: RenderPage): boolean => {
      const path = this.chapterPath(page.id);
      return !!path && pathKey(vaultPath(this.project!.root, path)) === pathKey(this.file?.path ?? "");
    });
  }

  private errorFile(file?: string): string | undefined {
    if (file === "references.yaml") return this.project?.config.bibliography ?? file;
    return file?.endsWith(".md") && this.project ? this.chapterPath(file.slice(0, -3)) ?? file : file;
  }

  private show(page: RenderPage): void {
    this.page = page;
    this.reader?.show(page);
  }

  private openLink(link: string): void {
    if (link.startsWith("#") || link.startsWith("?")) {
      const url = new URL(link, "https://preview.invalid/");
      const id = url.searchParams.get("chapter") ?? this.page?.id;
      const page = this.shown?.pages.find((item: RenderPage): boolean => item.id === id);
      if (!page) return;
      this.show(page);
      let fragment: string | null = null;
      try { fragment = decodeURIComponent(url.hash.slice(1)); } catch { /* Malformed link. */ }
      if (fragment !== null && this.reader?.scroll(fragment || null)) return;
      this.reader?.scroll(null);
    } else void shell.openExternal(link).catch((): void => { new Notice("Unable to open the external link."); });
  }

  private async goToSource(): Promise<void> {
    const { project, page } = this;
    if (!project || !page) return;
    const path = this.chapterPath(page.id);
    const file = path && this.app.vault.getFileByPath(vaultPath(project.root, path));
    if (!file) { warnNavigationFailure(); return; }
    const leaf = this.app.workspace.getLeavesOfType("markdown").find((leaf: WorkspaceLeaf): boolean =>
      leaf.view instanceof MarkdownView && leaf.view.file === this.file) ?? this.app.workspace.getLeaf("tab");
    leaf.setGroupMember(this.leaf);
    await leaf.openFile(file, {active: true});
  }
}
