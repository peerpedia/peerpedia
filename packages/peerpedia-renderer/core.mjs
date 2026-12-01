import { createBook, createRenderer, defineDialect } from "bananamark";
import { parseFragment, serialize } from "parse5";
import { decodeHTMLAttribute } from "entities";
import { LRUCache } from "lru-cache";
import { dialectOptions, numbering } from "./dialect.js";
import { diagramFences } from "@peerpedia/bananamark-diagrams/svg";
import { inspectChapter } from "./chapter-title.js";

import {
  PAPER_LIMITS,
  byteLength,
  diagramSizes,
  diagramIssue,
  validatePaper,
} from "./validation.mjs";

const dialect = defineDialect(dialectOptions);

/** @param {import("parse5").DefaultTreeAdapterMap["node"]} node
 * @returns {Generator<import("parse5").DefaultTreeAdapterMap["node"]>} */
function* htmlNodes(node) {
  yield node;
  if ("childNodes" in node)
    for (const child of node.childNodes) yield* htmlNodes(child);
  if ("content" in node) yield* htmlNodes(node.content);
}
/** @typedef {{id: string, title?: string, markdown: string}} Page */
/** @typedef {{pages?: Page[], source?: string, action?: string, bibliography?: string, reader?: string, prefix?: string,
 * diagrams?: boolean, staticUrl?: string, numberSections?: boolean}} DocumentInput */
/** @typedef {ReturnType<typeof createBook>} Book */
/** @typedef {ReturnType<Book["transform"]>} ResolvedDocument */
/** @typedef {ReturnType<typeof createRenderer>} Renderer */
/** @typedef {{render:(html:string, options:object)=>Promise<string>, close:()=>Promise<void>}} DiagramCompiler */
/** @typedef {{hash:(source:string)=>string, createDiagrams?:(options:object)=>DiagramCompiler, cacheDirectory?:string}} RenderPlatform */
/** @typedef {{id:string,level:number,label:string,title:boolean,number:string}} PageHeading */
/** @typedef {{html:string,headings:PageHeading[],diagramCount:number}} CompiledChapter */
/** @typedef {{id:string,title:string,html:string,headings:PageHeading[]}} RenderedPage */
/** @typedef {{pages:RenderedPage[],targets:object[],entries:Record<string, object>,warnings:string[]}} RenderedDocument */

/** Create an isolated renderer with explicit host capabilities.
 * @param {RenderPlatform} platform @returns {(input:DocumentInput)=>Promise<RenderedDocument|{images:boolean}>} */
export function createDocumentRenderer(platform) {
  /** @type {LRUCache<string, CompiledChapter>} */
  const chapters = new LRUCache({ max: 256, maxSize: 16 * 1024 * 1024 });

  /** @type {LRUCache<string, ReturnType<typeof sourceInfo>>} */
  const sources = new LRUCache({ max: 256, maxSize: 4 * 1024 * 1024 });

  /** Only fingerprints of source that passed BananaMark's own math checks. */
  /** @type {LRUCache<string,boolean>} */
  const validated = new LRUCache({ max: 256 });

  /** @param {string} source @returns {ReturnType<typeof inspectChapter> & {diagrams:number[]}} */
  function sourceInfo(source) {
    const cached = sources.get(source);
    if (cached) return cached;
    const info = { ...inspectChapter(source), diagrams: diagramSizes(source) };
    sources.set(source, info, {
      size: Math.max(1, byteLength(source) + byteLength(info.title)),
    });
    return info;
  }

  /** @param {string} html @returns {string} */
  function plain(html) {
    let text = "";
    for (const node of htmlNodes(parseFragment(html))) {
      if (node.nodeName === "#text" && "value" in node) text += node.value;
    }
    return text;
  }

  /** Put each embedded help example's fragment links and SVG resources in its own namespace.
   * @param {string} html @param {string} prefix @returns {string} */
  function prefixExampleIds(html, prefix) {
    const fragment = parseFragment(html);
    /** @param {string} _match @param {string} id @returns {string} */
    function svgReference(_match, id) {
      return "url(#" + prefix + id + ")";
    }
    for (const element of htmlNodes(fragment)) {
      if (!("attrs" in element)) continue;
      for (const attribute of element.attrs) {
        const { name, value } = attribute;
        if (name === "id") attribute.value = prefix + value;
        else if (
          (name === "href" || name === "xlink:href") &&
          value.startsWith("#")
        )
          attribute.value = "#" + prefix + value.slice(1);
        else if (element.namespaceURI === "http://www.w3.org/2000/svg")
          attribute.value = value.replace(/url\(#([^)]*)\)/g, svgReference);
      }
    }
    return serialize(fragment);
  }

  /** @param {Page} page @param {ResolvedDocument} resolved @param {Renderer} renderer
   * @param {DiagramCompiler|null} diagrams @param {number} previousDiagrams @param {string} prefix @returns {Promise<CompiledChapter>} */
  async function compileChapter(
    page,
    resolved,
    renderer,
    diagrams,
    previousDiagrams,
    prefix,
  ) {
    const info = { key: page.id, file: page.id + ".md", lang: "en" };
    const { imageOffset } = sourceInfo(page.markdown);
    if (imageOffset >= 0) {
      const lines = page.markdown.slice(0, imageOffset).split("\n");
      throw Object.assign(
        new Error("Images are not supported. Use a TikZ diagram instead."),
        {
          file: info.file,
          line: lines.length,
          column: lines.at(-1).length + 1,
        },
      );
    }
    const result = renderer.renderDocument(resolved, info);
    let diagramCount = 0;
    if (diagrams) {
      for (const fence of diagramFences(result.html).fences) {
        const issue = diagramIssue(
          previousDiagrams + ++diagramCount,
          byteLength(fence.source),
        );
        if (issue) throw new Error(issue);
      }
      // Inspect only the renderer's diagram placeholders. The library replaces them
      // with SVG; ordinary chapters pass through as a single immutable string.
      for (const match of result.html.matchAll(
        /<span(?: id="[^"]*")? class="bm-math-rendered(?: bm-math-display)? bm-tikz-source" data-tex="([^"]*)"/g,
      )) {
        const issue = diagramIssue(
          previousDiagrams + ++diagramCount,
          byteLength(decodeHTMLAttribute(match[1])),
        );
        if (issue) throw new Error(issue);
      }
      if (diagramCount) result.html = await diagrams.render(result.html, info);
    }
    const headings = [];
    for (const [n, heading] of result.headings.entries()) {
      const { id, level } = heading,
        title = resolved.meta.headingTitles[id];
      headings.push({
        level,
        id: prefix + id,
        number: resolved.meta.sectionNumbers[id] ?? "",
        title: n === 0 && level === 1,
        // Rich labels are rendered as standalone title fragments. A chapter's HTML
        // is never reopened to recover its table of contents.
        label:
          title === undefined
            ? ""
            : !title.nodes.length && /^[\p{L}\p{N} .,-]+$/u.test(title.markdown)
              ? title.markdown
              : plain(renderer.renderFragment(title, info)),
      });
    }
    return {
      html: prefix ? prefixExampleIds(result.html, prefix) : result.html,
      headings,
      diagramCount,
    };
  }

  /** @param {DocumentInput} input @returns {Promise<RenderedDocument|{images:boolean}>} */
  async function renderDocument(input) {
    if (input.action === "scan")
      return { images: sourceInfo(input.source || "").images };
    const pages = input.pages || [
      { id: "main", title: "", markdown: input.source || "" },
    ];
    if (
      !pages.length ||
      pages.length > PAPER_LIMITS.chapters ||
      byteLength(JSON.stringify(input)) > 2_000_000
    )
      throw new Error("Document is too large.");
    const issues = validatePaper(
      pages.map(
        /** @param {Page} page @returns {{path:string,source:string}} */ (
          page,
        ) => ({ path: page.id + ".md", source: page.markdown }),
      ),
      input.bibliography
        ? { path: "bibliography", source: input.bibliography }
        : undefined,
      /** @param {string} source @returns {number[]} */ (source) =>
        sourceInfo(source).diagrams,
    );
    if (issues.length)
      throw Object.assign(new Error(issues[0].message), {
        file: issues[0].path,
      });
    const reader = input.reader || "",
      prefix = input.prefix || "";
    /** @param {string} key @returns {string} */
    function url(key) {
      return reader + "?chapter=" + encodeURIComponent(key);
    }
    /** @param {string} key @returns {{url:string}} */
    function resolvePageLink(key) {
      return { url: url(key) };
    }
    const renderer = createRenderer({ dialect, resolvePageLink });
    const book = createBook({ dialect, numbering });
    const handles = [],
      titles = [],
      sourceKeys = [];
    for (const [i, page] of pages.entries()) {
      let source = page.markdown;
      if (i === pages.length - 1 && input.bibliography?.trim()) {
        const fence = "`".repeat(
          Math.max(
            3,
            ...[...input.bibliography.matchAll(/`+/g)].map(
              (m) => m[0].length + 1,
            ),
          ),
        );
        source +=
          "\n\n## References*\n\n" +
          fence +
          "bibliography\n" +
          input.bibliography +
          "\n" +
          fence +
          "\n";
      }
      const title = page.title || sourceInfo(page.markdown).title;
      titles.push(title);
      const sourceKey = platform.hash(source);
      sourceKeys.push(sourceKey);
      handles.push(
        book.add(source, {
          key: page.id,
          // Let BananaMark catch errors even in unused source (e.g. a footnote)
          // on the first build. Identical source already passed the same dialect.
          checkMath: !validated.has(sourceKey),
          title,
          position: input.numberSections === false ? [] : [i + 1],
          file: page.id + ".md",
        }),
      );
    }
    let diagramCount = 0;
    const rendered = [],
      entries = {};
    if (input.diagrams && !platform.createDiagrams)
      throw new Error("A diagram compiler is required.");
    const diagrams = input.diagrams
      ? platform.createDiagrams({
          cache: platform.cacheDirectory,
          fonts: {
            /** @param {string} font @returns {string} */
            href(font) {
              return (
                (input.staticUrl || "/static/") +
                "vendor/bananamark/tikz/" +
                font +
                ".ttf"
              );
            },
          },
          timeout: 8000,
          totalTimeout: 20000,
          workerIdleTimeout: 30000,
        })
      : null;
    try {
      for (const [i, page] of pages.entries()) {
        // Transform resolves all cross-chapter captions, numbering and bibliography
        // before a cache lookup. An invalid chapter cannot reuse a previous success.
        const resolved = book.transform(handles[i]);
        const key = platform.hash(
          JSON.stringify([
            page.id,
            page.markdown,
            resolved,
            reader,
            prefix,
            Boolean(diagrams),
            input.staticUrl || "/static/",
          ]),
        );
        let compiled = chapters.get(key);
        if (!compiled) {
          compiled = await compileChapter(
            page,
            resolved,
            renderer,
            diagrams,
            diagramCount,
            prefix,
          );
          const size =
            byteLength(compiled.html) +
            byteLength(JSON.stringify(compiled.headings));
          chapters.set(key, compiled, { size });
        }
        validated.set(sourceKeys[i], true);
        diagramCount += compiled.diagramCount;
        const issue = diagramIssue(diagramCount, 0);
        if (issue) throw new Error(issue);
        rendered.push({
          id: page.id,
          title: titles[i],
          html: compiled.html,
          headings: structuredClone(compiled.headings),
        });
        for (const entry of resolved.meta.bibliography)
          entries[entry.key] = { ...entry, author: entry.citationLabel };
      }
    } finally {
      await diagrams?.close();
    }
    const targets = [];
    const anchors = new Map();
    for (const page of pages) anchors.set(page.id, new Set([""]));
    for (const label of book.labels()) {
      anchors.get(label.page)?.add(prefix + label.anchor);
      targets.push({
        id: prefix + label.anchor,
        label: label.name,
        chapter: label.page,
        kind: label.kind === "bibliography" ? "citation" : label.kind,
        text: label.text,
        title: "",
        line: label.line,
        end_line: label.line,
        explicit: true,
        url:
          url(label.page) +
          (label.anchor ? "#" + encodeURIComponent(prefix + label.anchor) : ""),
      });
    }
    for (const [index, page] of pages.entries()) {
      targets.push({
        id: "",
        label: page.id,
        chapter: page.id,
        kind: "chapter",
        text: titles[index],
        title: "",
        explicit: false,
        url: url(page.id),
      });
    }
    for (const page of rendered) {
      for (const heading of page.headings) {
        const ids = anchors.get(page.id);
        if (heading.title || ids.has(heading.id)) continue;
        ids.add(heading.id);
        targets.push({
          id: heading.id,
          label: heading.id,
          chapter: page.id,
          kind: "heading",
          text: heading.label,
          title: "",
          explicit: false,
          url: url(page.id) + "#" + encodeURIComponent(heading.id),
        });
      }
    }
    return { pages: rendered, targets, entries, warnings: [] };
  }

  return renderDocument;
}
