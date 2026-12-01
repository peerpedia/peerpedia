import { UserFacingError } from "../user-error";
import type { LanguageWorker } from "../host/language-worker";
import { openBibliography } from "./bibliography-panel";
import { openTextFile } from "../host/source-navigation";
import { vaultPath } from "../project/path-identity";
import { MarkdownView, Modal, Notice, type App } from "obsidian";
import type { VaultProjectStore } from "../host/vault-store";
import { newPaper } from "../project/management";
import type { ProjectSnapshot } from "../project/types";
import { PeerpediaApi } from "../remote/api";
import { checkRemote, type SubmissionController } from "../remote/controller";
import type { MergeAxis } from "../remote/merge-compare";
import type { RemoteCheck, Transport } from "../remote/types";
import { errorMessage, revealRecovery } from "./conflict-modal";
import { styleModal } from "./controls";
import { ImportModal } from "./import-modal";
import { MergeView } from "./merge-view";
import { button, PaperForm } from "./paper-form";
import { SubmitModal } from "./submit-modal";

export type PaperAction = "metadata" | "references" | "versions" | "submit" | "recovery";

/** Commands capture a paper root; no persistent panel or second paper selection. */
export class PaperActions {
  constructor(private readonly app: App, private readonly store: VaultProjectStore,
    private readonly origin: () => string,
    private readonly transport: Transport, private readonly language: LanguageWorker, private readonly submissions: SubmissionController) {}

  async run(root: string, action: PaperAction): Promise<void> {
    if (action === "recovery") { await this.recovery(root); return; }
    if (action === "submit") {
      new SubmitModal(this.app, root, this.store, this.submissions).open();
      return;
    }
    if (action === "versions") { await this.versions(root); return; }
    if (action === "metadata") { await openTextFile(this.app, vaultPath(root, "paper.json")); return; }
    await this.app.workspace.getActiveViewOfType(MarkdownView)?.save();
    const project = await this.store.read(root);
    await openBibliography({app: this.app, store: this.store, worker: this.language, project});
  }

  private async openCreated(project: ProjectSnapshot): Promise<void> {
    const path = project.config.chapters?.[0]?.file ?? "paper.md";
    await this.app.workspace.openLinkText(project.root ? project.root + "/" + path : path, "", true);
  }

  create(): void {
    const form = new PaperForm(this.app, "Create paper");
    const folder = form.field("New folder in the vault (parent folder must exist)");
    const title = form.field("Paper title");
    const layout = form.contentEl.createEl("select", {attr:{"aria-label":"Manuscript layout"}});
    layout.createEl("option", {text:"Single file",value:"single"});
    layout.createEl("option", {text:"Multiple chapters",value:"chapters"});
    form.submit("Create", async (): Promise<void> => {
      const project = await this.store.create(folder.value.trim(), newPaper(title.value.trim(), layout.value === "chapters"));
      await this.openCreated(project);
    });
    form.open();
  }

  import(): void {
    new ImportModal(this.app, this.origin(), this.transport, this.store,
      (project: ProjectSnapshot): Promise<void> => this.openCreated(project)).open();
  }

  private async versions(root: string): Promise<void> {
    const version = await this.store.readBindingVersion(root);
    if (!version.binding) throw new UserFacingError("This paper is not linked to Peerpedia yet.");
    const project = await this.store.read(root), api = new PeerpediaApi(version.binding.origin, this.transport);
    const form = new Modal(this.app); form.setTitle("Versions and remote changes"); styleModal(form);
    form.contentEl.createEl("p", {text: "Bound site: " + version.binding.origin});
    form.contentEl.createEl("p", {text: "Local accepted base: " + (version.binding.acceptedBase.publicId ?? version.binding.acceptedBase.hash)});
    const status = form.contentEl.createEl("p", {text: "Check remote version to refresh proposal status."});
    if (version.pendingWrite || version.pendingSubmission) {
      button(form.contentEl, "Review pending operation", (): void => {
        form.close(); void this.recovery(root).catch((error: unknown): void => { new Notice(errorMessage(error)); });
      });
    } else {
      const compare = (axis: MergeAxis): void => { form.close(); new MergeView(this.app, project, axis, this.store, api).open(); };
      button(form.contentEl, "Compare accepted version", (): void => compare("accepted"));
      button(form.contentEl, "Compare open proposal", (): void => compare("proposal"));
      button(form.contentEl, "Check remote version", (): void => {
        void checkRemote(version.binding!, api).then((check: RemoteCheck): void => {
          status.setText("Last checked accepted version: " + (check.current.publicId ?? check.current.hash)
            + " · Linked proposal: " + (check.activePr?.status ?? "none"));
        }).catch((error: unknown): void => status.setText(errorMessage(error)));
      });
    }
    form.open();
  }

  chooseRecoveryFolder(): void {
    const form = new PaperForm(this.app, "Recover paper folder");
    const folder = form.field("Paper folder in the vault (blank for vault root)");
    form.submit("Open recovery", (): Promise<void> => this.recovery(folder.value.trim()));
    form.open();
  }

  private async recovery(root: string): Promise<void> {
    const version = await this.store.readBindingVersion(root)
      .catch((error: unknown): undefined => { new Notice(errorMessage(error)); return undefined; });
    const form = new PaperForm(this.app, "Paper recovery");
    form.submit("Open saved recovery files", (): Promise<void> => revealRecovery(this.store, root));
    if (version?.pendingWrite) form.submit("Finish interrupted save", (): Promise<void> => this.store.recoverWrite(root));
    else if (version?.pendingSubmission) button(form.contentEl, "Resume submission", (): void => { form.close(); void this.run(root, "submit"); });
    else form.contentEl.createEl("p", {text: "No pending operations."});
    button(form.contentEl, "Choose another paper folder", (): void => { form.close(); this.chooseRecoveryFolder(); });
    form.open();
  }
}
