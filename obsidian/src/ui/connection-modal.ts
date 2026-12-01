import { Notice, SecretComponent, type App } from "obsidian";
import { UserFacingError } from "../user-error";
import { DEFAULT_ORIGIN } from "../remote/account";
import { PeerpediaApi } from "../remote/api";
import type { AccountIdentity, Transport } from "../remote/types";
import { PaperForm } from "./paper-form";

export class ConnectionModal extends PaperForm {
  constructor(
    app: App,
    private identity: AccountIdentity | null,
    private readonly transport: Transport,
    private readonly save: (identity: AccountIdentity | null) => Promise<void>,
  ) {
    super(app, "Peerpedia account");
  }
  override onOpen(): void {
    this.setTitle(this.identity ? "Peerpedia account" : "Connect Peerpedia");
    this.contentEl.empty();
    const live = this.request.begin((): boolean => this.contentEl.isConnected);
    const site = this.field(
      "Site URL",
      this.identity?.origin ?? DEFAULT_ORIGIN,
    );
    site.disabled = !!this.identity;
    let secret = this.identity?.secret ?? "";
    this.contentEl.createEl("p", {
      text: "Select an access token from Obsidian’s secret storage.",
    });
    new SecretComponent(this.app, this.contentEl)
      .setValue(secret)
      .onChange((id: string | null): void => {
        secret = id ?? "";
      });
    this.submit(
      this.identity ? "Verify connection" : "Connect and verify account",
      async (): Promise<void> => {
        const token = this.app.secretStorage.getSecret(secret);
        if (!token) throw new UserFacingError("Select an access token.");
        const origin = site.value.trim(),
          account = await new PeerpediaApi(origin, this.transport).me(token);
        if (
          account.username.includes(token) ||
          (this.identity && this.identity.username !== account.username)
        )
          throw new UserFacingError(
            "The token belongs to another account. Disconnect first.",
          );
        if (!live()) return;
        const identity = { origin, username: account.username, secret };
        await this.save(identity);
        this.identity = identity;
        new Notice(
          "Connected as " +
            account.username +
            ". Permissions: " +
            account.scopes.join(", "),
        );
        if (live()) this.close();
      },
      false,
    );
    if (this.identity)
      this.submit("Disconnect", async (): Promise<void> => {
        await this.save(null);
        this.identity = null;
      });
  }
}
