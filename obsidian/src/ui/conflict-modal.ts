import { Modal, Notice, type App } from "obsidian";
import { styleModal } from "./controls";
import { userErrorMessage } from "../user-error";
import type { VaultProjectStore } from "../host/vault-store";
import { RECOVERY_DIR, type RecoveryNotice } from "../project/recovery";
import { ProjectReadError } from "../project/types";

export async function openLocalFile(path: string, reveal: boolean): Promise<void> {
  const { shell } = await import("electron");
  if (reveal) { shell.showItemInFolder(path); return; }
  const error = await shell.openPath(path);
  if (error) throw new Error(error);
}

export function errorMessage(error: unknown, fallback: string = "The operation could not be completed."): string {
  if (error instanceof ProjectReadError) return `Unable to read "${error.issue.path}". ${error.issue.message} Check the source file.`;
  return userErrorMessage(error, fallback);
}

export class ConflictModal extends Modal {
  constructor(app: App, private readonly error: unknown, private readonly records: readonly RecoveryNotice[],
    private readonly reveal: (record: RecoveryNotice) => Promise<void>) { super(app); }

  override onOpen(): void {
    styleModal(this,true);
    this.setTitle("Review file changes");
    this.contentEl.createEl("p", { text: errorMessage(this.error) });
    for (const record of this.records) {
      this.contentEl.createEl("p", { text: record.message });
      this.contentEl.createEl("p", { text: record.paths.join(", ") });
      this.contentEl.createEl("button", { text: "View recovery files" }).onclick = (): void => {
        void this.reveal(record).catch((error: unknown): void => { new Notice(errorMessage(error)); });
      };
    }
    this.contentEl.createEl("button", { text: "Back" }).onclick = (): void => this.close();
  }
}

export async function revealRecovery(app: App, store: VaultProjectStore, root: string, record: RecoveryNotice): Promise<void> {
  const form = new Modal(app);
  form.setTitle("Recovery files");
  styleModal(form,true);
  form.contentEl.createEl("p", { text: record.message });
  try {
    const files = await store.recoveryFiles(root, record.transactionId);
    for (const file of files) {
      form.contentEl.createEl("h4", { text: file.path });
      for (const version of file.versions) {
        const details = form.contentEl.createEl("details");
        details.createEl("summary", { text: version.label });
        details.createEl("pre", { text: version.text });
      }
    }
  } catch { form.contentEl.createEl("p", { text: "Some content could not be read. Check the original files in the recovery folder." }); }
  form.contentEl.createEl("button", {text:"Reveal in Finder", cls:"peerpedia-button"}).onclick = (): void => {
    void store.localPath(root, RECOVERY_DIR + "/" + record.transactionId)
      .then((path: string): Promise<void> => openLocalFile(path, true))
      .catch((error: unknown): void => { new Notice(errorMessage(error)); });
  };
  form.open();
}
