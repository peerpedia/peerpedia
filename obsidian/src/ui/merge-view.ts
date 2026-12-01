import { localDocument } from "../remote/import";
import { MergeView as CodeMergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import type { App } from "obsidian";
import type { ProjectSnapshot } from "../project/types";
import type { ProjectStore } from "../project/store";
import type { PeerpediaApi } from "../remote/api";
import { applyMerge, mergeSource, prepareMerge } from "../remote/merge";
import type { Comparison, MergeAxis } from "../remote/merge-compare";
import { errorMessage } from "./conflict-modal";
import { styleModal } from "./controls";
import { PaperForm } from "./paper-form";

export class MergeView extends PaperForm {
  private editor?: CodeMergeView;
  constructor(app: App, private readonly project: ProjectSnapshot, private readonly axis: MergeAxis, private readonly store: ProjectStore,
    private readonly api: PeerpediaApi) {
    super(app, axis === "accepted" ? "Compare accepted version" : "Compare open proposal");
    styleModal(this,true);
  }
  override onClose(): void {
    super.onClose();
    this.editor?.destroy();
    this.editor = undefined;
  }
  override onOpen(): void {
    const live = this.request.begin((): boolean => this.contentEl.isConnected);
    this.contentEl.setText("Loading the remote version…");
    void prepareMerge(this.project,this.axis,this.store,this.api).then((comparison: Comparison): void => {
      if (live()) this.renderComparison(comparison, live);
    }).catch((error: unknown): void => { if (live()) this.contentEl.setText(errorMessage(error)); });
  }

  private renderComparison(comparison: Comparison, live: () => boolean): void {
    const box = this.contentEl;
    box.empty();
    const {target,result} = comparison;
    box.createEl("p",{text:"Editable result / Remote version · " + (target.publicId ?? target.hash)});
    box.createEl("p",{text:result.conflict
      ? "Resolve the marked conflicts in the result. Use the arrows to adopt remote changes, or edit and undo normally."
      : "Non-conflicting changes were merged automatically. Review the result, including filenames, before saving."});
    this.editor = new CodeMergeView({
      parent:box, root:box.ownerDocument,
      a:{doc:result.source,extensions:[EditorView.lineWrapping,history(),keymap.of([...defaultKeymap,...historyKeymap])]},
      b:{doc:mergeSource(localDocument(target)),extensions:[EditorView.lineWrapping,EditorState.readOnly.of(true),EditorView.editable.of(false)]},
      revertControls:"b-to-a", collapseUnchanged:{margin:3},
    });
    this.submit("Confirm merge", async (): Promise<void> => {
      await applyMerge(comparison,this.editor!.a.state.doc.toString(),this.store,live);
    });
  }
}
