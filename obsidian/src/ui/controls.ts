import type { Modal } from "obsidian";

export function styleModal(modal: Modal, wide: boolean = false): void {
  if (wide) modal.modalEl.addClass("peerpedia-modal-wide");
  modal.contentEl.addClass("peerpedia-paper-form");
}
