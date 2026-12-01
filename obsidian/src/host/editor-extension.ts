import { bananamark } from "bananamark-codemirror";
import { defineDialect } from "bananamark";
import { dialectOptions } from "../../../editor/dialect.js";
import { Compartment, Prec, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { editorInfoField, editorLivePreviewField } from "obsidian";

/** BananaMark owns writing behavior; this adapter only scopes it to paper source files. */
export function writingExtension(
  enabled: (path: string) => boolean,
): Extension {
  const scope = new Compartment();
  const active = [
    EditorView.editorAttributes.of({ class: "peerpedia-writing" }),
    Prec.high(bananamark({ dialect: defineDialect(dialectOptions) })),
  ];
  return [
    scope.of([]),
    ViewPlugin.fromClass(
      class {
        private alive = true;
        private enabled = false;
        constructor(private readonly view: EditorView) {
          this.update();
        }
        update(): void {
          const file = this.view.state.field(editorInfoField, false)?.file;
          const wanted =
            !!file &&
            /\.md$/i.test(file.path) &&
            enabled(file.path) &&
            this.view.state.field(editorLivePreviewField, false) === false;
          if (wanted === this.enabled) return;
          this.enabled = wanted;
          queueMicrotask((): void => {
            if (this.alive)
              this.view.dispatch({
                effects: scope.reconfigure(this.enabled ? active : []),
              });
          });
        }
        destroy(): void {
          this.alive = false;
        }
      },
    ),
  ];
}
