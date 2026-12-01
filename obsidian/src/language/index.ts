import { Text } from "@codemirror/state";
import { BananamarkError, createBook, defineDialect, type BookLabel } from "bananamark";
import type { SyntaxNodeRef } from "@lezer/common";
import { readMarkdownLink, readReference, transformMarkup } from "bananamark/internal/markup.mjs";
import { withNodes } from "bananamark/internal/nodes.mjs";
import { withSyntax } from "bananamark/internal/switches.mjs";
import { validReferenceName } from "bananamark/internal/scan.mjs";
import { dialectOptions } from "../../../editor/dialect.js";

export interface Range { from: number; to: number }
export interface LabelTarget extends BookLabel { key: string; path: string }
export interface Reference extends Range { key: string }
export const dialect = defineDialect(dialectOptions);

/** BananaMark owns declaration grammar and duplicate/version-key validation. */
export function scanLabels(source: string, path: string, bibliography: boolean = false): {labels: LabelTarget[]; error?: BananamarkError} {
  const book = createBook({dialect, numbering: {headings: {depth: 5}}});
  const fence = "~".repeat(Math.max(3, ...Array.from(source.matchAll(/~+/g), (match: RegExpMatchArray): number => match[0].length + 1)));
  let error: BananamarkError | undefined;
  try { book.add(bibliography ? `${fence}bibliography\n${source}\n${fence}` : source, {key: path || "page", file: path}); }
  catch (cause: unknown) {
    if (!(cause instanceof BananamarkError)) throw cause;
    error = cause;
  }
  const labels = book.labels().map((label: BookLabel): LabelTarget =>
    ({...label, path, key: label.name.normalize("NFC"), line: Math.max(1, label.line - Number(bibliography))}));
  return {labels, error};
}

function captionReferences(source: string, offset: number, tikz: boolean, indentedCode: boolean = false): Reference[] {
  const references: Reference[] = [];
  try {
    withSyntax({ tikz }, (): void => {
      withNodes([], (): void => {
        transformMarkup(source, [], {
          indentedCode,
          resolveReference(key: string, position: number, label?: string): { label: string; node: object } {
            if (label === undefined) {
              const token = readReference(source, position);
              if (token?.key !== undefined) {
                references.push({ key: key.replace(/^-/, "").normalize("NFC"), from: offset + position, to: offset + token.end });
              }
            } else {
              const link = readMarkdownLink(source, position);
              if (link?.reference !== undefined) {
                references.push(...captionReferences(label, offset + position + 1, false));
                const to = offset + link.end - 1;
                references.push({ key: key.normalize("NFC"), from: to - key.length - 1, to });
              }
            }
            return { label: "", node: { type: "reference" } };
          },
        });
      });
    });
  } catch (error: unknown) {
    // Drafts can have incomplete or invalid markup in their captions.
    if (!(error instanceof BananamarkError)) throw error;
  }
  return references;
}

export function inlineReferences(source: string): readonly Reference[] {
  return captionReferences(source, 0, false);
}

export function scanChapter(source: string, path: string): {
  labels: LabelTarget[]; references: Reference[]; error?: BananamarkError; bibliographies: Range[];
} {
  const {labels, error} = scanLabels(source, path);
  const bibliographies: Range[] = [];
  dialect.language.language.parser.parse(source).iterate({
    enter(node: SyntaxNodeRef): false | void {
      if (node.name !== "FencedCode") return;
      const end = source.indexOf("\n", node.from);
      if (/^ {0,3}(?:`{3,}|~{3,})bibliography\s*$/.test(source.slice(node.from, end))) {
        const close = node.node.lastChild;
        bibliographies.push({from: end + 1, to: close?.name === "CodeMark" ? close.from : node.to});
      }
      return false;
    },
  });
  const normalized = source.replace(/\r\n/g, "\n");
  const input = Text.of(normalized.split("\n")), original = Text.of(source.split("\n"));
  const rawOffset = (offset: number): number => {
    const line = input.lineAt(offset);
    return original.line(line.number).from + offset - line.from;
  };
  const references = captionReferences(normalized, 0, true, true)
    .map((reference: Reference): Reference => ({...reference, from: rawOffset(reference.from), to: rawOffset(reference.to)}));
  return {labels, references, error, bibliographies};
}
export function isValidLabel(key: string): boolean { return validReferenceName(key); }
