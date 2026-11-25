import { BananamarkError, defineDialect, transformFragment } from "bananamark";
import { dialectOptions } from "./dialect.js";

export const PAPER_LIMITS = Object.freeze({
  chapters: 64,
  textBytes: 1024 * 1024,
  diagrams: 32,
  diagramBytes: 32 * 1024,
});
const encoder = new TextEncoder();
/** @param {string} value @returns {number} */
export const byteLength = (value) => encoder.encode(value).byteLength;
const TIKZ_ENVIRONMENT = /\\begin\s*\{\s*(?:tikzcd|tikzpicture)\s*\}/;
const dialect = defineDialect(dialectOptions);
const parser = dialect.language.language.parser;

/** @param {string} opening @param {number[]} sizes @returns {void} */
function collectCaptionDiagrams(opening, sizes) {
  if (!opening.includes("caption=")) return;
  try {
    // BananaMark's fragment transform runs the website's caption extraction
    // on the opening fence and protects literal examples in its inline code.
    const { nodes } = transformFragment(opening, { dialect });
    if (
      !nodes.some(
        /** @param {{type:string}} node @returns {boolean} */ (node) =>
          node.type === "caption",
      )
    )
      return;
    for (const node of nodes) {
      if (
        node.type === "math" &&
        node.tex !== undefined &&
        TIKZ_ENVIRONMENT.test(node.tex)
      ) {
        sizes.push(byteLength(node.tex));
      }
    }
  } catch (error) {
    // An invalid caption can still be edited, and the rest of the draft remains checkable.
    if (!(error instanceof BananamarkError)) throw error;
  }
}

/** @param {string} source @returns {number[]} */
export function diagramSizes(source) {
  if (!/tikz|typst|cetz/.test(source)) return [];
  /** @type {number[]} */
  const diagrams = [];
  // The website normalizes CRLF during rendering. Parse the same text here, and
  // leave the original string in the snapshot and publication document.
  const normalized = source.replace(/\r\n?/g, "\n");
  /** @param {import("bananamark").SyntaxNodeRef["node"]} node @returns {string} */
  const read = (node) => normalized.slice(node.from, node.to);
  parser.parse(normalized).iterate({
    /** @param {import("bananamark").SyntaxNodeRef} ref @returns {false|void} */
    enter(ref) {
      const node = ref.node;
      const info = node.firstChild?.nextSibling;
      if (ref.name === "FencedCode") {
        const language = info && read(info).trim().split(/[ \t]/, 1)[0];
        const code = node.getChildren("CodeText").map(read).join("");
        if (
          ["tikz", "typst", "cetz", "tikzkit"].includes(language ?? "") ||
          (language === "math" && TIKZ_ENVIRONMENT.test(code))
        ) {
          diagrams.push(byteLength(code));
        }
        if (language === "tikz" && info) {
          collectCaptionDiagrams(
            normalized.slice(node.from, info.to),
            diagrams,
          );
        }
        // A source example may have a complete nested grammar of its own.
        return false;
      }
      if ((ref.name === "DisplayMath" || ref.name === "InlineMath") && info) {
        const tex = read(info);
        if (TIKZ_ENVIRONMENT.test(tex)) diagrams.push(byteLength(tex.trim()));
        return false;
      }
    },
  });
  return diagrams;
}

/** @param {number} total @param {number} size @returns {string|undefined} */
export function diagramIssue(total, size) {
  if (total > PAPER_LIMITS.diagrams)
    return `Use up to ${PAPER_LIMITS.diagrams} diagrams.`;
  if (size > PAPER_LIMITS.diagramBytes)
    return "Keep each diagram at or below 32 KiB.";
}

/** @typedef {{path:string, source:string}} PaperSource */
/** @typedef {{path:string, message:string}} PaperIssue */
/** @param {PaperSource[]} chapters @param {PaperSource|undefined} bibliography
 * @param {(source:string)=>readonly number[]} scan @returns {PaperIssue[]} */
export function validatePaper(chapters, bibliography, scan = diagramSizes) {
  /** @type {PaperIssue[]} */
  const issues = [];
  if (chapters.length > PAPER_LIMITS.chapters)
    issues.push({
      path: "paper.json",
      message: `Use up to ${PAPER_LIMITS.chapters} chapters.`,
    });
  let bytes = Math.max(0, chapters.length - 1) * 2;
  let total = 0;
  for (const { path, source } of [
    ...chapters,
    ...(bibliography ? [bibliography] : []),
  ]) {
    bytes += byteLength(source);
    if (/[\u0000\uD800-\uDFFF]/u.test(source))
      issues.push({ path, message: "Use valid UTF-8 without NUL characters." });
    if (path === bibliography?.path) continue;
    for (const size of scan(source)) {
      const countIssue =
        ++total === PAPER_LIMITS.diagrams + 1
          ? diagramIssue(total, 0)
          : undefined;
      if (countIssue) issues.push({ path, message: countIssue });
      const message = diagramIssue(0, size);
      if (message) issues.push({ path, message });
    }
  }
  if (bytes > PAPER_LIMITS.textBytes)
    issues.push({
      path: "paper.json",
      message: "The complete paper and bibliography must fit in 1 MiB.",
    });
  return issues;
}
