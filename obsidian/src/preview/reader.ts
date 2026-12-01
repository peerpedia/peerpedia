import { diagramFontCss } from "../../../packages/bananamark-diagrams/diagram-fonts.mjs";
import { sanitizeHTMLToDom } from "obsidian";
import type { RenderPage } from "../../renderer/protocol";
import { articleFragment } from "./article";

const frameDocument = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">
<style>html{background:white}body{margin:0 auto;padding:1.5rem;max-width:48rem}</style>
</head><body><article class="peerpedia-article peerpedia-theme-tokens"></article></body></html>`;

declare const __PEERPEDIA_THEME__: string;

/** Only the host can write into the frame. Styles come from the local theme or strictly validated embedded diagram fonts. */
export class PreviewReader {
  private article?: HTMLElement;
  private diagramFonts?: HTMLStyleElement;
  private page?: RenderPage;
  private anchor: string | null = null;

  constructor(frame: HTMLIFrameElement, link: (value: string) => void) {
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.addEventListener("load", (): void => {
      const doc = frame.contentDocument;
      const article = doc?.querySelector("article");
      if (!doc || !article) return;
      this.article = article;
      doc.head.appendChild(doc.createElement("style")).textContent = __PEERPEDIA_THEME__;
      this.diagramFonts = doc.head.appendChild(doc.createElement("style"));
      article.addEventListener("click", (event: MouseEvent): void => {
        const anchor = (event.target as Element | null)?.closest?.("a[data-preview-link]");
        if (!anchor) return;
        event.preventDefault();
        if (event.isTrusted) link(anchor.getAttribute("data-preview-link")!);
      });
      this.paint();
    });
    frame.srcdoc = frameDocument;
  }

  clear(): void {
    this.page = undefined;
    this.anchor = null;
    this.article?.replaceChildren();
    if (this.diagramFonts) this.diagramFonts.textContent = "";
  }

  show(page: RenderPage): void {
    if (page === this.page) return;
    const preserveScroll = this.page?.id === page.id;
    this.page = page;
    if (!preserveScroll) this.anchor = null;
    this.paint(preserveScroll);
  }

  scroll(id: string | null): boolean {
    this.anchor = id;
    const doc = this.article?.ownerDocument;
    const target = id ? doc?.getElementById(id) : this.article;
    if (target) {
      target.scrollIntoView({block: "start"});
    }
    return Boolean(target) || !doc;
  }

  private paint(preserveScroll: boolean = false): void {
    if (!this.page || !this.article) return;
    const scroller = this.article.ownerDocument.scrollingElement;
    const top = scroller?.scrollTop ?? 0;
    if (this.diagramFonts) this.diagramFonts.textContent = diagramFontCss(this.page.html);
    this.article.replaceChildren(articleFragment(this.article.ownerDocument, sanitizeHTMLToDom(this.page.html)));
    if (preserveScroll && scroller) scroller.scrollTop = top;
    else this.scroll(this.anchor);
  }
}
