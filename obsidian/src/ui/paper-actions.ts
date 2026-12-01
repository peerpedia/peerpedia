import { UserFacingError } from "../user-error";
import { Notice, type App } from "obsidian";
import type { VaultProjectStore } from "../host/vault-store";
import { newPaper } from "../project/management";
import type { ProjectSnapshot, SourceFile } from "../project/types";
import { PeerpediaApi } from "../remote/api";
import { importChanges, localDocument } from "../remote/import";
import { parseRemoteLink } from "../remote/links";
import {
  linkTo,
  loadBinding,
  requireCurrent,
  send,
  type Link,
} from "../remote/session";
import { prepareSubmission } from "../remote/submit";
import type { AccountIdentity, Transport } from "../remote/types";
import { PaperForm, button } from "./paper-form";
import { MergeView } from "./merge-view";
import { DEFAULT_ORIGIN } from "../remote/account";

export class PaperActions {
  constructor(
    private readonly app: App,
    private readonly store: VaultProjectStore,
    private readonly transport: Transport,
    private readonly identity: () => AccountIdentity | null,
    private readonly links: Record<string, Link>,
    private readonly save: () => Promise<void>,
  ) {}

  create(): void {
    const form = new PaperForm(this.app, "Create paper");
    const folder = form.field("New folder");
    const title = form.field("Paper title");
    form.submit("Create", async (): Promise<void> => {
      const project = await this.store.create(
        folder.value.trim(),
        newPaper(title.value, false),
      );
      await this.openChapter(project);
    });
    form.open();
  }

  import(): void {
    const form = new PaperForm(this.app, "Download accepted paper");
    const origin = form.field(
      "Site URL",
      this.identity()?.origin ?? DEFAULT_ORIGIN,
    );
    const url = form.field("Paper link");
    const folder = form.field("New folder");
    form.submit("Download", async (): Promise<void> => {
      const api = new PeerpediaApi(origin.value.trim(), this.transport);
      const target = parseRemoteLink(url.value.trim(), api.origin);
      if (target.kind !== "paper")
        throw new UserFacingError(
          "Use the paper link to download its accepted version.",
        );
      const snapshot = await api.current(target.identifier);
      if (!form.contentEl.isConnected) return;
      const root = folder.value.trim();
      const project = await this.store.create(root, importChanges(snapshot));
      this.links[root] = linkTo(api.origin, snapshot);
      await this.save();
      await this.openChapter(project);
    });
    form.open();
  }

  async source(root: string, references: boolean): Promise<void> {
    const project = await this.store.read(root);
    const path = references
      ? (project.config.bibliography ?? "references.yaml")
      : "paper.json";
    if (references && !project.config.bibliography) {
      const metadata = project.files.find(
        (item: SourceFile): boolean => item.path === "paper.json",
      )!;
      const { chapters: _, ...config } = project.config;
      await this.store.apply(root, project.revision, [
        { path, beforeDigest: null, afterText: "" },
        {
          path: "paper.json",
          beforeDigest: metadata.digest,
          afterText:
            JSON.stringify({ ...config, bibliography: path }, null, 2) + "\n",
        },
      ]);
    }
    await this.app.workspace.getLeaf("tab").setViewState({
      type: "markdown",
      state: {
        file: root ? root + "/" + path : path,
        mode: "source",
        source: true,
      },
      active: true,
    });
  }

  async merge(root: string): Promise<void> {
    const link = this.links[root];
    if (!link)
      throw new UserFacingError("Download or publish this paper first.");
    const api = new PeerpediaApi(link.origin, this.transport);
    const project = await this.store.read(root);
    const base = await api.snapshot(link.acceptedId);
    const target = await api.current(link.paperId);
    if (base.paperId !== link.paperId)
      throw new UserFacingError("The base belongs to another paper.");
    new MergeView(
      this.app,
      project,
      localDocument(base),
      localDocument(target),
      this.store,
      async (): Promise<void> => {
        this.links[root] = linkTo(link.origin, target);
        await this.save();
      },
    ).open();
  }

  async submit(root: string): Promise<void> {
    const identity = this.identity();
    if (!identity) throw new UserFacingError("Connect an account first.");
    const token = this.app.secretStorage.getSecret(identity.secret);
    if (!token) throw new UserFacingError("Select an access token first.");
    const api = new PeerpediaApi(identity.origin, this.transport);
    const link = this.links[root];
    const loaded = link ? await loadBinding(link, api) : null;
    if (loaded) await requireCurrent(loaded.binding, api);
    const account = await api.me(token);
    if (account.username !== identity.username)
      throw new UserFacingError("Reconnect the correct account.");
    const project = await this.store.read(root);
    const form = new PaperForm(this.app, "Publish or update paper");
    const explanation = form.field("Explanation");
    const ai = form.contentEl
      .createEl("label", { text: "AI assisted" })
      .createEl("input", { type: "checkbox" });
    const prepare = button(
      form.contentEl,
      "Review frozen submission",
      (): void => {
        try {
          const binding = loaded?.binding ?? null;
          const request = prepareSubmission(
            project,
            binding,
            account,
            binding ? "new-pr" : "publish",
            { explanation: explanation.value, aiAssisted: ai.checked },
            identity.origin,
          );
          form.contentEl.empty();
          form.contentEl.createEl("p", {
            text: "Only the source below will be sent. Retry in this window after a network error; closing it discards the retry key.",
          });
          const source = form.field("Frozen source", request.payloadJson, true);
          source.readOnly = true;
          form.submit("Confirm submission", async (): Promise<void> => {
            const result = await send(request, token, this.transport);
            this.links[root] = {
              ...linkTo(identity.origin, result.snapshot),
              acceptedId: link?.acceptedId ?? result.snapshot.submissionId,
            };
            await this.save();
            new Notice(
              "Submitted: " +
                (result.snapshot.publicId ?? result.snapshot.submissionId),
            );
          });
        } catch (error: unknown) {
          new Notice(
            error instanceof Error
              ? error.message
              : "Unable to prepare submission.",
          );
        }
      },
    );
    prepare.addClass("mod-cta");
    form.open();
  }

  private async openChapter(project: ProjectSnapshot): Promise<void> {
    const path = project.config.chapters?.[0]?.file ?? "paper.md";
    const file = this.app.vault.getFileByPath(project.root + "/" + path);
    if (file) await this.app.workspace.getLeaf("tab").openFile(file);
  }
}
