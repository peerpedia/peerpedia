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
  busy = false;

function preview(): void {
  if (busy) return;
  busy = true;
  worker.postMessage({
    revision,
    source: source.value,
    book: revision === 0 ? input : undefined,
  });
}
function changed(): void {
  revision++;
  clearTimeout(timer);
  indicator.textContent = "Updating…";
  timer = window.setTimeout(preview, 180);
}
worker.onmessage = ({
  data,
}: MessageEvent<{ revision: number; html?: string; error?: string }>): void => {
  busy = false;
  if (revision !== data.revision) {
    clearTimeout(timer);
    preview();
    return;
  }
  indicator.textContent = data.error || "Live";
  indicator.classList.toggle("error", !!data.error);
  if (data.html !== undefined) output.innerHTML = data.html;
  else output.replaceChildren();
};
worker.onerror = (): void => {
  indicator.textContent = "Preview unavailable. Use Review changes.";
  source.removeEventListener("input", changed);
};
source.addEventListener("input", changed);
form.addEventListener("reset", (event: Event): void => {
  event.preventDefault();
  if (
    source.value !== original &&
    confirm("Discard your changes and restore the published text?")
  ) {
    source.value = original;
    changed();
  }
});
function protect(event: BeforeUnloadEvent): void {
  if (source.value !== original) event.preventDefault();
}
window.addEventListener("beforeunload", protect);
form.addEventListener("submit", (): void =>
  window.removeEventListener("beforeunload", protect),
);
preview();
