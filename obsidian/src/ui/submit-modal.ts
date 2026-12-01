import { MergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { App } from "obsidian";
import { UserFacingError } from "../user-error";
import type { VaultProjectStore } from "../host/vault-store";
import type { SubmissionController } from "../remote/controller";
import { mergeSource } from "../remote/merge";
import { frozenPayload, publication, type SubmissionDetails, type SubmissionIntent } from "../remote/submit";
import type { VerifiedSnapshot } from "../remote/types";
import { errorMessage } from "./conflict-modal";
import { styleModal } from "./controls";
import { button, PaperForm } from "./paper-form";

const labels: Record<SubmissionIntent, string> = {publish: "Publish a new paper", "append-pr": "Add a snapshot to the open proposal", "new-pr": "Create a new proposal"};

export class SubmitModal extends PaperForm {
  private diff?: MergeView;
  private readonly abort = new AbortController();
  private details: SubmissionDetails = {explanation: "", aiAssisted: false};
  constructor(app: App, private readonly root: string, private readonly store: VaultProjectStore, private readonly controller: SubmissionController) {
    super(app, "Publish a version"); styleModal(this, true);
  }
  override onClose(): void { super.onClose(); this.abort.abort(); this.diff?.destroy(); }
  override onOpen(): void {
    this.diff?.destroy();
    this.contentEl.setText("Loading submission details…");
    const live = this.request.begin((): boolean => this.contentEl.isConnected);
    void this.load(live).catch((error: unknown): void => { if (live()) this.contentEl.setText(errorMessage(error)); });
  }
  private async load(live: () => boolean): Promise<void> {
    const pending = await this.store.submissions.pending(this.root);
    if (pending) {
      const {request, receipt: saved} = pending;
      if (!live()) return;
      this.contentEl.empty();
      this.contentEl.createEl("p", {text: saved ? "Finish updating the local binding from the saved receipt offline." : "Retry sends the saved content with the original request ID."});
      this.contentEl.createEl("pre", {text: mergeSource(frozenPayload(request))});
      this.submit(saved ? "Finish from saved receipt" : "Retry saved submission", async (): Promise<void> => {
        const result = await this.controller.retry(this.root, request);
        if (live()) this.result(request.origin, result);
      }, false);
      return;
    }
    const context = await this.controller.open(this.root), project = await this.store.read(this.root);
    if (!live()) return;
    const box = this.contentEl;
    box.empty();
    box.createEl("p", {text: context.identity.origin + " · " + context.identity.username});
    const proposal = context.binding?.activePr;
    if (proposal) box.createEl("p", {text: "Linked proposal: " + proposal.status + " · " + proposal.owner
      + (context.changedHead ? " · Compare the changed proposal before appending." : "")});
    if (proposal) box.createEl("a", {text: "Open proposal on Peerpedia", href: context.identity.origin + "/prs/" + proposal.id + "/",
      attr: {target: "_blank", rel: "noopener noreferrer"}});
    const mode = box.createEl("label", {text: "Submission type "}).createEl("select");
    mode.createEl("option", {text: labels[context.intent], value: context.intent});
    if (context.intent === "append-pr") mode.createEl("option", {text: labels["new-pr"], value: "new-pr"});
    const explanation = this.field("Explanation", this.details.explanation, true);
    const ai = box.createEl("label", {text: "AI assisted "}).createEl("input", {type: "checkbox"});
    ai.checked = this.details.aiAssisted;
    const source = box.createEl("details");
    source.createEl("summary", {text: "Exact source to submit"});
    source.createEl("pre", {text: mergeSource(publication(project))});
    if (context.binding) {
      const section = box.createEl("details");
      section.createEl("summary", {text: "Changes from the previous version"});
      const prior = (): string => mergeSource((mode.value === "append-pr" ? context.proposalHead! : context.binding!.acceptedBase).document);
      const extensions = [EditorView.lineWrapping, EditorState.readOnly.of(true), EditorView.editable.of(false)];
      this.diff = new MergeView({parent: section, root: section.ownerDocument,
        a: {doc: prior(), extensions}, b: {doc: mergeSource(publication(project)), extensions}, collapseUnchanged: {margin: 3}});
      mode.onchange = (): void => { this.diff!.a.dispatch({changes: {from: 0, to: this.diff!.a.state.doc.length, insert: prior()}}); };
    }
    const help = box.createEl("p");
    for (const [label, path] of [["Subjects", "/api/v1/categories/"], ["Licenses", "/licenses/"]])
      help.createEl("a", {text: label + " ↗ ", href: context.identity.origin + path, attr: {target: "_blank", rel: "noopener noreferrer"}});
    box.createEl("p", {text: "Confirming will submit the displayed manuscript publicly."});
    button(box, "Reload manuscript", (): void => {
      this.details = {explanation: explanation.value, aiAssisted: ai.checked}; this.onOpen();
    });
    this.submit("Confirm submission", async (): Promise<void> => {
      this.details = {explanation: explanation.value, aiAssisted: ai.checked};
      const review = await this.controller.review(this.root, mode.value as SubmissionIntent, this.details, this.abort.signal);
      if (review.project.revision !== project.revision) throw new UserFacingError("The manuscript changed. Reload it before confirming.");
      const snapshot = await this.controller.confirm(review, live);
      if (live()) this.result(context.identity.origin, snapshot);
    }, false);
  }
  private result(origin: string, snapshot: VerifiedSnapshot): void {
    this.diff?.destroy();
    this.contentEl.empty();
    this.contentEl.createEl("p", {text: "The site confirmed your submission. Snapshot status · " + snapshot.status});
    this.contentEl.createEl("a", {text: "View public snapshot", href: origin + "/submissions/" + (snapshot.publicId ?? snapshot.submissionId) + "/",
      attr: {target: "_blank", rel: "noopener noreferrer"}});
  }
}
