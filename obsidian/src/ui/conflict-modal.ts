import { shell } from "electron";
export { userErrorMessage as errorMessage } from "../user-error";
import type { VaultProjectStore } from "../host/vault-store";
import { RECOVERY_DIR } from "../project/recovery";

/** The native file manager opens recovery records without a second file browser. */
export async function revealRecovery(store: VaultProjectStore, root: string): Promise<void> {
  shell.showItemInFolder(await store.localPath(root, RECOVERY_DIR));
}
