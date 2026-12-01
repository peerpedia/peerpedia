import { LanguageWorker } from "./host/language-worker";
import { UserFacingError } from "./user-error";
import { FileSystemAdapter, MarkdownView, Notice, Plugin, type Editor, type MarkdownFileInfo, type TAbstractFile, type WorkspaceLeaf } from "obsidian";

import { openBuffers } from "./host/file-events";
import { VaultProjectStore } from "./host/vault-store";
import { PaperActions, type PaperAction } from "./ui/paper-actions";
import { PREVIEW_VIEW, PreviewView } from "./ui/preview-view";
import { errorMessage } from "./ui/conflict-modal";
import { WritingEditors } from "./host/editor-extension";
import { openSourceTarget, warnNavigationFailure } from "./host/source-navigation";
import { findPaperRoot, WritingProjects } from "./host/writing-projects";
import { inlineReferences, type Reference } from "./language/index";
import { findTarget } from "./language/targets";

import { SubmissionController } from "./remote/controller";
import { BrowserRendererClient } from "./preview/browser-renderer-client";
import type { RenderRequest, RenderResponse } from "../renderer/protocol";
import { DEFAULT_ORIGIN, storedIdentity } from "./remote/account";
import { NodeTransport } from "./remote/transport";
import type { AccountIdentity } from "./remote/types";
import { ConnectionModal } from "./ui/connection-modal";

export default class PeerpediaPlugin extends Plugin {
  projectStore?: VaultProjectStore;
  private connectionIdentity: AccountIdentity|null = null;

  override async onload(): Promise<void> {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) return;
    const settings: {connection?: unknown} | null = await this.loadData();
    const store = new VaultProjectStore(adapter.getBasePath(), this.app.vault, {
      buffers: (path: string): readonly string[] => openBuffers(this.app, path),
    });
    this.projectStore = store;
    const transport = new NodeTransport();
    this.connectionIdentity = storedIdentity(settings?.connection);
    const language = new LanguageWorker();
    this.register((): void => { void language.dispose(); });
    const renderer = new BrowserRendererClient();
    this.register(():void => { void renderer.dispose(); });
    const submissions = new SubmissionController(store,():AccountIdentity|null => this.connectionIdentity,(id:string):string|null => this.app.secretStorage.getSecret(id),transport,
      (request:RenderRequest,signal:AbortSignal):Promise<RenderResponse> => renderer.render(request,signal));
    const actions = new PaperActions(this.app, store, (): string => this.connectionIdentity?.origin ?? DEFAULT_ORIGIN, transport, language, submissions);
    const paperRoot = (file: TAbstractFile | null): string | undefined => findPaperRoot(this.app, file?.path);
    const connection = new ConnectionModal(this.app, this.connectionIdentity, transport,
      (identity: AccountIdentity | null): Promise<void> => this.updateConnection(identity));
    this.addCommand({ id: "connect-account", name: "Connect or disconnect a Peerpedia account", callback: (): void => connection.open() });
    this.register((): void => connection.close());
    this.registerView(PREVIEW_VIEW, (leaf: WorkspaceLeaf): PreviewView => new PreviewView(leaf, store, renderer, paperRoot));
    const openPaperPreview = async (): Promise<void> => {
      const source = this.app.workspace.getActiveViewOfType(MarkdownView);
      const root = source?.file ? paperRoot(source.file) : undefined;
      if (!source?.file || root === undefined) {
        new Notice("Open a chapter in a paper folder first.");
        return;
      }
      store.refresh(root);
      const leaf = this.app.workspace.getLeavesOfType(PREVIEW_VIEW)[0]
        ?? this.app.workspace.createLeafBySplit(source.leaf, "vertical");
      await leaf.setViewState({type: PREVIEW_VIEW, state: {file: source.file.path}, active: false});
      leaf.setGroupMember(source.leaf);
      await this.app.workspace.revealLeaf(leaf);
      this.app.workspace.setActiveLeaf(source.leaf, {focus: true});
    };
    const invoke = (action: () => void | Promise<void>): (() => void) => (): void => {
      void Promise.resolve().then(action).catch((error: unknown): void => { new Notice(errorMessage(error)); });
    };
    this.addCommand({id:"preview-paper",name:"Open paper preview",callback:invoke(openPaperPreview)});
    this.addCommand({id:"create-paper",name:"Create paper",callback:(): void => actions.create()});
    this.addCommand({id:"import-paper",name:"Import paper from Peerpedia",callback:(): void => actions.import()});
    const commands: readonly [PaperAction,string,string][] = [
      ["metadata","manage-paper","Paper details"], ["references","open-references","Manage references"],
      ["versions","remote-versions","Versions and remote changes"], ["submit","submit-paper","Publish or update paper"],
      ["recovery","recover-paper","Review and recover paper operations"],
    ];
    for (const [action,id,name] of commands) this.addCommand({id,name,callback:invoke(async (): Promise<void> => {
      const root = paperRoot(this.app.workspace.getActiveFile());
      if (root === undefined && action === "recovery") { actions.chooseRecoveryFolder(); return; }
      if (root === undefined) throw new UserFacingError("Open a file in a paper folder first.");
      await actions.run(root, action);
    })});
    this.addRibbonIcon("book-open", "Open paper preview", invoke(openPaperPreview));
    const editors = new WritingEditors((path: string): boolean => findPaperRoot(this.app, path) !== undefined);
    const projects = new WritingProjects(this.app, store);
    this.register((): void => this.app.workspace.detachLeavesOfType(PREVIEW_VIEW));
    this.registerEditorExtension(editors.extension(projects, language));
    this.registerEvent(this.app.workspace.on("layout-change", (): void => editors.invalidate()));
    this.registerEvent(this.app.workspace.on("editor-change", (_editor: Editor, info: { file: TAbstractFile | null }): void => {
      if (info.file) editors.invalidate();
    }));

    const refreshWriting = (): void => editors.invalidate();
    this.registerEvent(this.app.vault.on("create", refreshWriting));
    this.registerEvent(this.app.vault.on("modify", refreshWriting));
    this.registerEvent(this.app.vault.on("delete", refreshWriting));
    this.registerEvent(this.app.vault.on("rename", refreshWriting));
    this.addCommand({
      id: "go-to-bananamark-reference",
      name: "Go to BananaMark reference definition",
      editorCheckCallback: (checking: boolean, editor: Editor, view: MarkdownView | MarkdownFileInfo): boolean => {
        if (!(view instanceof MarkdownView)) return false;
        const file = view.file;
        if (!file || paperRoot(file) === undefined || editor.listSelections().length !== 1) return false;
        const cursor = editor.getCursor();
        const reference = inlineReferences(editor.getLine(cursor.line)).find((item: Reference): boolean => item.from <= cursor.ch && cursor.ch <= item.to);
        if (!reference) return false;
        if (!checking) void (async (): Promise<void> => {
          const {project} = await projects.completionSnapshot(file.path, editor.getValue());
          const target = findTarget(reference.key, await language.run("labels", project));
          if (!target) throw new UserFacingError(`No unique definition found for "${reference.key}".`);
          if (!await openSourceTarget(this.app, project, target)) warnNavigationFailure();
        })().catch((error: unknown): void => { new Notice(errorMessage(error)); });
        return true;
      },
    });
  }

  async updateConnection(identity: AccountIdentity | null): Promise<void> {
    await this.saveData({connection: identity});
    this.connectionIdentity = identity;
  }
}
