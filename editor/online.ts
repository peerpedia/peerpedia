import { basicSetup } from "codemirror";
import { autocompletion } from "@codemirror/autocomplete";
import { syntaxHighlighting } from "@codemirror/language";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import {
  bananamarkLanguage,
  completionSources,
  highlightClasses,
  type Label,
} from "bananamark-codemirror";
import { dialectOptions } from "./dialect.js";

const form = document.querySelector<HTMLFormElement>("#paper-editor")!;
const source = form.querySelector<HTMLTextAreaElement>("#id_markdown")!;
const output = document.getElementById("preview-body")!;
const indicator = document.getElementById("preview-status")!;
const input = JSON.parse(
  document.getElementById("preview-input")!.textContent!,
);
const original: string = input.pages[input.index].markdown.replace(
  /\r\n?/g,
  "\n",
);
const worker = new Worker(form.dataset.worker!);
let revision = 0,
  timer = 0,
  busy = false,
  previewAvailable = true;

// Keep rendering in the worker and only load the grammar and completions here.
let labels: Label[] = [];
const view = new EditorView({
  doc: source.value,
  extensions: [
    basicSetup,
    bananamarkLanguage(dialectOptions),
    syntaxHighlighting(highlightClasses),
    autocompletion({
      override: completionSources({
        ...dialectOptions,
        otherLabels: (): Label[] => labels,
      }),
    }),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({
      class: "peerpedia-article",
      "aria-label": "Markdown source",
      spellcheck: "false",
      autocapitalize: "off",
      autocorrect: "off",
    }),
    EditorView.updateListener.of((update: ViewUpdate): void => {
      if (update.docChanged) changed();
    }),
  ],
});
// Keep the native field for form submission and as a no-script fallback.
source.after(view.dom);
source.hidden = true;
source.required = false;
source.labels?.[0]?.addEventListener("click", (): void => view.focus());

function preview(): void {
  if (busy) return;
  busy = true;
  worker.postMessage({
    revision,
    source: view.state.doc.toString(),
    book: revision === 0 ? input : undefined,
  });
}
function changed(): void {
  if (!previewAvailable) return;
  revision++;
  clearTimeout(timer);
  indicator.textContent = "Updating…";
  timer = window.setTimeout(preview, 180);
}
worker.onmessage = ({
  data,
}: MessageEvent<{
  revision: number;
  html?: string;
  labels?: Label[];
  error?: string;
}>): void => {
  busy = false;
  if (data.labels) labels = data.labels;
  if (revision !== data.revision) {
    clearTimeout(timer);
    preview();
    return;
  }
  indicator.textContent =
    data.error && output.hasChildNodes()
      ? "Last valid preview · " + data.error
      : data.error || "Live";
  indicator.classList.toggle("error", !!data.error);
  if (data.html !== undefined) output.innerHTML = data.html;
};
worker.onerror = (): void => {
  indicator.textContent = "Preview unavailable. Use Review changes.";
  previewAvailable = false;
  worker.terminate();
  clearTimeout(timer);
};

form.addEventListener("reset", (event: Event): void => {
  event.preventDefault();
  if (
    view.state.doc.toString() !== original &&
    confirm("Discard your changes and restore the published text?")
  ) {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: original },
      selection: { anchor: 0 },
      scrollIntoView: true,
    });
  }
});
function protect(event: BeforeUnloadEvent): void {
  if (view.state.doc.toString() !== original) event.preventDefault();
}
window.addEventListener("beforeunload", protect);
form.addEventListener("submit", (): void => {
  source.value = view.state.doc.toString();
  window.removeEventListener("beforeunload", protect);
});
preview();
