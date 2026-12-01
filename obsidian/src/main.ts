import { UserFacingError } from "./user-error";
import {
  FileSystemAdapter,
  MarkdownView,
  Notice,
  Plugin,
  type TAbstractFile,
  type WorkspaceLeaf,
} from "obsidian";
import { VaultProjectStore } from "./host/vault-store";
import { openBuffers } from "./host/file-events";
import { findPaperRoot } from "./host/writing-projects";
import { writingExtension } from "./host/editor-extension";
import { BrowserRendererClient } from "./preview/browser-renderer-client";
import { NodeTransport } from "./remote/transport";
import { storedIdentity } from "./remote/account";
import { linkSchema, type Link } from "./remote/session";
import type { AccountIdentity } from "./remote/types";
import { PaperActions } from "./ui/paper-actions";
import { ConnectionModal } from "./ui/connection-modal";
import { PREVIEW_VIEW, PreviewView } from "./ui/preview-view";
import { PaperForm } from "./ui/paper-form";
import { errorMessage } from "./ui/conflict-modal";

export default class PeerpediaPlugin extends Plugin {
  projectStore?: VaultProjectStore;
  private connection: AccountIdentity | null = null;
  private links: Record<string, Link> = Object.create(null);

  override async onload(): Promise<void> {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) return;
    const data = (await this.loadData()) as {
      connection?: unknown;
      links?: Record<string, unknown>;
    } | null;
    this.connection = storedIdentity(data?.connection);
    for (const [root, value] of Object.entries(data?.links ?? {})) {
      const parsed = linkSchema.safeParse(value);
      if (parsed.success) this.links[root] = parsed.data;
    }
    const store = (this.projectStore = new VaultProjectStore(
      adapter.getBasePath(),
      this.app.vault,
      {
        buffers: (path: string): readonly string[] =>
          openBuffers(this.app, path),
      },
    ));
    const transport = new NodeTransport();
    const renderer = new BrowserRendererClient();
    this.register((): void => {
      void renderer.dispose();
    });
    this.register((): void =>
      this.app.workspace.detachLeavesOfType(PREVIEW_VIEW),
    );
    const actions = new PaperActions(
      this.app,
      store,
      transport,
      (): AccountIdentity | null => this.connection,
      this.links,
      (): Promise<void> => this.saveSettings(),
    );
    const paperRoot = (file: TAbstractFile | null): string | undefined =>
      findPaperRoot(this.app, file?.path);
    let opening = false;
    const run =
      (action: () => void | Promise<void>): (() => void) =>
      (): void => {
        if (PaperForm.current || opening) {
          new Notice("Finish or close the current paper dialog first.");
          return;
        }
        opening = true;
        void Promise.resolve()
          .then(action)
          .catch((error: unknown): void => {
            new Notice(errorMessage(error));
          })
          .finally((): void => {
            opening = false;
          });
      };
    this.registerView(
      PREVIEW_VIEW,
      (leaf: WorkspaceLeaf): PreviewView =>
        new PreviewView(leaf, store, renderer, paperRoot),
    );
    this.addCommand({
      id: "preview-paper",
      name: "Open paper preview",
      callback: run(async (): Promise<void> => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view?.file || paperRoot(view.file) === undefined)
          throw new UserFacingError("Open a chapter first.");
        const leaf =
          this.app.workspace.getLeavesOfType(PREVIEW_VIEW)[0] ??
          this.app.workspace.createLeafBySplit(view.leaf, "vertical");
        await leaf.setViewState({
          type: PREVIEW_VIEW,
          state: { file: view.file.path },
          active: false,
        });
        leaf.setGroupMember(view.leaf);
        this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
      }),
    });
    this.addCommand({
      id: "connect-account",
      name: "Connect account",
      callback: run((): void => {
        new ConnectionModal(
          this.app,
          this.connection,
          transport,
          async (identity: AccountIdentity | null): Promise<void> => {
            this.connection = identity;
            await this.saveSettings();
          },
        ).open();
      }),
    });
    this.addCommand({
      id: "create-paper",
      name: "Create paper",
      callback: run((): void => actions.create()),
    });
    this.addCommand({
      id: "import-paper",
      name: "Download paper",
      callback: run((): void => actions.import()),
    });
    const commands: [string, string, (root: string) => Promise<void>][] = [
      [
        "manage-paper",
        "Edit paper JSON",
        (root: string): Promise<void> => actions.source(root, false),
      ],
      [
        "open-references",
        "Edit bibliography YAML",
        (root: string): Promise<void> => actions.source(root, true),
      ],
      [
        "remote-versions",
        "Merge accepted version",
        (root: string): Promise<void> => actions.merge(root),
      ],
      [
        "submit-paper",
        "Publish or update paper",
        (root: string): Promise<void> => actions.submit(root),
      ],
    ];
    for (const [id, name, action] of commands)
      this.addCommand({
        id,
        name,
        callback: run(async (): Promise<void> => {
          const root = paperRoot(this.app.workspace.getActiveFile());
          if (root === undefined)
            throw new UserFacingError("Open a file in a paper folder first.");
          await action(root);
        }),
      });
    this.registerEditorExtension(
      writingExtension(
        (path: string): boolean => findPaperRoot(this.app, path) !== undefined,
      ),
    );
  }

  private async saveSettings(): Promise<void> {
    await this.saveData({ connection: this.connection, links: this.links });
  }
}
