import { BananamarkError } from "bananamark";

import { UserFacingError } from "../src/user-error";
import {
  failure,
  isRecord,
  type RenderFailure,
  type RenderPage,
  type RenderRequest,
  type RenderResponse,
} from "./protocol";
import type {
  DocumentInput,
  RenderedDocument,
} from "../../packages/peerpedia-renderer/core.mjs";

const STATIC_URL = "./";
const SITE_TIKZ_FONTS = "./vendor/bananamark/tikz/";

interface Chapter {
  id: string;
  markdown: string;
  title?: string;
}

function localFonts(html: string): string {
  // TikZ's generated font sheet precedes the article HTML. Its font files ship in the shared theme.
  return html.replace(
    /^<style data-tikz-fonts>[^<]*<\/style>/,
    (style: string): string => style.replaceAll(SITE_TIKZ_FONTS, "./tikz/"),
  );
}

/** Use current upstream diagnostics; infrastructure failures keep a generic message. */
function manuscriptDiagnostic(error: unknown): string | undefined {
  if (error instanceof BananamarkError || error instanceof UserFacingError)
    return error.message;
  if (
    error instanceof Error &&
    isRecord(error) &&
    (error.message === "Document is too large." ||
      (typeof error.file === "string" &&
        /^(?:[A-Za-z0-9_-]{1,64}\.md|bibliography)$/.test(error.file)))
  )
    return error.message;
  return undefined;
}

function normalizeError(
  request: RenderRequest,
  error: unknown,
  last?: Chapter,
): RenderFailure {
  const message = manuscriptDiagnostic(error);
  const result = failure(
    request,
    message ?? "The local renderer could not complete this request.",
  );
  if (message === undefined || !isRecord(error)) return result;
  if (
    typeof error.file === "string" &&
    /^[A-Za-z0-9_-]{1,64}\.md$/.test(error.file)
  )
    result.error.file = error.file;
  if (typeof error.line === "number" && error.line > 0)
    result.error.line = error.line;
  if (typeof error.column === "number" && error.column > 0)
    result.error.column = error.column;
  if (
    last &&
    request.document.bibliography.trim() &&
    result.error.file === `${last.id}.md` &&
    result.error.line
  ) {
    const firstBibLine = last.markdown.split("\n").length + 5;
    if (result.error.line >= firstBibLine) {
      result.error.file = "references.yaml";
      result.error.line -= firstBibLine - 1;
    }
  }
  return result;
}

export async function renderRequest(
  request: RenderRequest,
  renderDocument: (input: DocumentInput) => Promise<RenderedDocument>,
): Promise<RenderResponse> {
  let last: Chapter | undefined;
  try {
    const chapters: readonly Chapter[] = request.document.chapters.length
      ? request.document.chapters
      : [{ id: "main", markdown: request.document.markdown }];
    last = chapters.at(-1);
    const output = await renderDocument({
      pages: chapters,
      bibliography: request.document.bibliography,
      numberSections: request.document.chapters.length > 0,
      diagrams: true,
      staticUrl: STATIC_URL,
    });
    return {
      id: request.id,
      revision: request.revision,
      pages: output.pages.map(
        (
          page: Awaited<ReturnType<typeof renderDocument>>["pages"][number],
        ): RenderPage => ({
          id: page.id,
          title: page.title,
          html: localFonts(page.html),
        }),
      ),
    };
  } catch (error: unknown) {
    return normalizeError(request, error, last);
  }
}
