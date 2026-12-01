import { bananamark } from "bananamark-codemirror";
import { dialect } from "../language/index";
import { Compartment, Prec, StateEffect, type Transaction, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { linter } from "@codemirror/lint";
import { editorInfoField, editorLivePreviewField, type TFile } from "obsidian";
import { externalLabels, type ExternalLabel } from "./suggest";
import type { LanguageWorker } from "./language-worker";
import type { WritingProjects } from "./writing-projects";

/** Obsidian supplies scope and other chapters; BananaMark installs the editor behavior. */
export class WritingEditors {
  private readonly views = new Set<EditorView>();
  private readonly refresh = StateEffect.define<void>();
  constructor(private readonly enabled: (path: string) => boolean) {}

  invalidate(): void {
    queueMicrotask((): void => {
      for (const view of this.views) view.dispatch({effects: this.refresh.of(undefined)});
    });
  }
  extension(projects: WritingProjects, worker: LanguageWorker): Extension {
    const editors = this, scope = new Compartment(), labelsChanged = StateEffect.define<void>();
    return [scope.of([]), ViewPlugin.fromClass(class {
      private path?: string;
      private generation = 0;
      private alive = true;
      private readonly labels: ExternalLabel[] = [];
      private readonly active = [EditorView.editorAttributes.of({class: "peerpedia-writing"}),
        Prec.high(bananamark({dialect, completion: {otherLabels: (): ExternalLabel[] => this.labels}, lint: {labels: this.labels}})),
        linter(null, {delay: 300, needsRefresh: (update: ViewUpdate): boolean => update.transactions.some(
          (transaction: Transaction): boolean => transaction.effects.some((effect: StateEffect<unknown>): boolean => effect.is(labelsChanged)))}),
      ];
      constructor(private readonly view: EditorView) {
        editors.views.add(view);
        this.sync();
      }
      update(update: ViewUpdate): void {
        if (update.docChanged || this.path !== editors.scopedFile(this.view)?.path || update.transactions.some(
          (transaction: Transaction): boolean => transaction.effects.some((effect: StateEffect<unknown>): boolean => effect.is(editors.refresh)))) this.sync();
      }
      destroy(): void { this.alive = false; editors.views.delete(this.view); }
      private sync(): void {
        const path = editors.scopedFile(this.view)?.path, generation = ++this.generation;
        this.path = path;
        void Promise.resolve().then(async (): Promise<void> => {
          if (!this.alive || generation !== this.generation) return;
          if (path ? scope.get(this.view.state) !== this.active : scope.get(this.view.state) === this.active)
            this.view.dispatch({effects: scope.reconfigure(path ? this.active : [])});
          let labels: ExternalLabel[] = [];
          try {
            if (path) {
              const snapshot = await projects.completionSnapshot(path, this.view.state.doc.toString());
              labels = externalLabels(await worker.run("labels", snapshot.project), snapshot.path);
            }
          } catch { /* BananaMark still works while paper metadata is incomplete. */ }
          if (!this.alive || generation !== this.generation) return;
          this.labels.splice(0, this.labels.length, ...labels);
          this.view.dispatch({effects: labelsChanged.of(undefined)});
        });
      }
    })];
  }
  private scopedFile(view: EditorView): TFile | null {
    const file = view.state.field(editorInfoField, false)?.file;
    return file && /\.md$/i.test(file.path) && view.state.field(editorLivePreviewField, false) === false && this.enabled(file.path) ? file : null;
  }
}
