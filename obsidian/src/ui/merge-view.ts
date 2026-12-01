import { MergeView as CodeMergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import type { App } from "obsidian";
import type { ProjectSnapshot } from "../project/types";
import type { ProjectStore } from "../project/store";
import {
  toPublicationDocument,
  type PublicationDocument,
} from "../project/publication";
import {
  mergeDocuments,
  mergeSource,
  resolveMerge,
  planMergedFiles,
} from "../remote/merge";
import { PaperForm } from "./paper-form";

export class MergeView extends PaperForm {
  private editor?: CodeMergeView;
  constructor(
    app: App,
    private readonly project: ProjectSnapshot,
    private readonly base: PublicationDocument,
    private readonly remote: PublicationDocument,
    private readonly store: ProjectStore,
    private readonly saved: () => Promise<void>,
  ) {
    super(app, "Merge accepted version");
    this.modalEl.addClass("peerpedia-modal-wide");
  }

  override onOpen(): void {
    const { project, base, remote, store, saved } = this;
    const result = mergeDocuments(base, toPublicationDocument(project), remote);
    this.contentEl.createEl("p", {
      text: result.conflict
        ? "Resolve the marked conflicts on the left. The right side is the remote version."
        : "Changes were merged automatically. Review the result and filenames on the left before saving.",
    });
    this.editor = new CodeMergeView({
      parent: this.contentEl,
      root: this.contentEl.ownerDocument,
      a: {
        doc: result.source,
        extensions: [
          EditorView.lineWrapping,
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
        ],
      },
      b: {
        doc: mergeSource(remote),
        extensions: [
          EditorView.lineWrapping,
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
        ],
      },
      revertControls: "b-to-a",
      collapseUnchanged: { margin: 3 },
    });
    this.submit("Confirm merge", async (): Promise<void> => {
      const merged = resolveMerge(result, this.editor!.a.state.doc.toString());
      await store.apply(
        project.root,
        project.revision,
        planMergedFiles(project, merged),
      );
      await saved();
    });
  }
  override onClose(): void {
    super.onClose();
    this.editor?.destroy();
  }
}
