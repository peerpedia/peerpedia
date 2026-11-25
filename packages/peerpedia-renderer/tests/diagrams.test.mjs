import test from "node:test";
import assert from "node:assert/strict";
import { renderDocument } from "../node.mjs";
import { createDiagrams } from "../diagrams.mjs";
import { diagramSvg, diagramFences } from "../diagram-svg.mjs";
import { isDiagramFontCss, diagramFontCss } from "../diagram-fonts.mjs";

/** @param {string} kind @param {string} source @returns {string} */
function fence(kind, source) {
  return "```" + kind + "\n" + source + "\n```";
}
const circle = String.raw`\begin{tikzpicture}\draw (0,0) circle (1);\node at (0,0) {$r$};\end{tikzpicture}`;

test("all engines render together, retain text, and namespace repeated SVGs", /** @returns {Promise<void>} */ async () => {
  const source = [
    fence("typst", "Hello $x^2$"),
    fence("cetz", "circle((0,0), radius:1)\ncontent((0,0), $r$)"),
    fence("tikzkit", circle),
    fence("tikz", circle),
  ].join("\n\n");
  const result = await renderDocument({
    pages: [
      { id: "one", markdown: source },
      { id: "two", markdown: source },
    ],
    diagrams: true,
  });
  for (const page of result.pages) {
    assert.equal((page.html.match(/<svg\b/g) ?? []).length, 4);
    assert.doesNotMatch(page.html, /<script|<foreignObject|data-highlight=/);
    assert.doesNotMatch(page.html, /<use\b/);
    assert.match(
      page.html,
      /class="typst-text"[^>]*>[\s\S]*?<path[^>]*outline_glyph/,
    );
    assert.ok(diagramFontCss(page.html).length > 0);
  }
  const ids = result.pages.flatMap(
    /** @param {{html:string}} p @returns {string[]} */ (p) =>
      [...p.html.matchAll(/id="(diagram-[^"]+)"/g)].map(
        /** @param {RegExpMatchArray} m @returns {string} */ (m) => m[1],
      ),
  );
  assert.equal(ids.length, new Set(ids).size);
});

test("unknown fences remain code and diagrams:false never compiles", /** @returns {Promise<void>} */ async () => {
  const source = fence("typst", "#not-a-function()");
  const result = await renderDocument({ source, diagrams: false });
  assert.match(result.pages[0].html, /data-highlight="typst"/);
  const wrapped = await renderDocument({
    source: "````text\n" + fence("cetz", "bad()") + "\n````",
    diagrams: true,
  });
  assert.doesNotMatch(wrapped.pages[0].html, /<svg/);
  assert.equal(
    diagramFences(
      '<pre class="bm-code-block" data-highlight="rust"><code>typst</code></pre>',
    ).fences.length,
    0,
  );
});

test("mixed engines share source and paper limits, including cached chapters", /** @returns {Promise<void>} */ async () => {
  await assert.rejects(
    renderDocument({
      source: fence("typst", "a".repeat(32769)),
      diagrams: true,
    }),
    /32 KB/,
  );
  const source = Array.from(
    { length: 33 },
    /** @param {unknown} _v @param {number} i @returns {string} */ (_v, i) =>
      fence(i % 2 ? "cetz" : "typst", "bad()"),
  ).join("\n\n");
  await assert.rejects(
    renderDocument({ source, diagrams: true }),
    /32 diagrams/,
  );
  const page = { id: "cached", markdown: fence("typst", "Small") };
  await renderDocument({ pages: [page], diagrams: true });
  await assert.rejects(
    renderDocument({
      pages: [
        page,
        {
          id: "large",
          markdown: Array(32).fill(fence("cetz", "circle((0,0))")).join("\n\n"),
        },
      ],
      diagrams: true,
    }),
    /32 diagrams/,
  );
});

test("Typst cannot read host files or fetch packages; invalid diagrams recover", /** @returns {Promise<void>} */ async () => {
  for (const source of [
    '#read("/etc/passwd")',
    '#read("https://example.com/test")',
    '#import "@preview/cetz:0.5.3": *',
    '#import "@preview/not-shipped:1.0.0": *',
  ]) {
    await assert.rejects(
      renderDocument({ source: fence("typst", source), diagrams: true }),
      /typst diagram/,
    );
  }
  await assert.rejects(
    renderDocument({
      source: fence(
        "tikzkit",
        String.raw`\begin{tikzpicture}\badCommand\end{tikzpicture}`,
      ),
      diagrams: true,
    }),
    /tikz block/,
  );
  const valid = await renderDocument({
    source: fence("typst", "Recovered"),
    diagrams: true,
  });
  assert.match(valid.pages[0].html, /<svg/);
});

test("compilation deadlines stop the worker and subsequent diagrams recover", /** @returns {Promise<void>} */ async () => {
  const compiler = createDiagrams({ timeout: 1, workerIdleTimeout: 0 });
  try {
    await assert.rejects(
      compiler.render(
        '<pre class="bm-code-block" data-highlight="typst"><code>#for n in range(5000) { rect(width: 2pt, height: 2pt) }</code></pre>',
        { file: "loop.md" },
      ),
      /timed out/,
    );
  } finally {
    await compiler.close();
  }
  const valid = await renderDocument({
    source: fence("typst", "After timeout"),
    diagrams: true,
  });
  assert.match(valid.pages[0].html, /<svg/);
});

test("SVG normalization rejects active content and preserves safe local fonts", /** @returns {void} */ () => {
  const font =
    "@font-face{font-family:TikZKitCMUSerif;font-style:normal;font-weight:400;src:url('data:font/woff;base64,AAAA') format('woff')}";
  assert.equal(isDiagramFontCss(font), true);
  assert.equal(diagramFontCss(`<style type="text/css">${font}</style>`), font);
  assert.equal(diagramFontCss(`<style>${font}</style>`), font);
  assert.equal(diagramFontCss(`<style>${font}body{display:none}</style>`), "");
  assert.equal(isDiagramFontCss(font + "body{display:none}"), false);
  const svg = diagramSvg(
    `<svg xmlns="http://www.w3.org/2000/svg"><style>${font}</style><style>svg{display:none}</style><script>bad()</script><foreignObject>bad</foreignObject><defs><path id="unsafe/id" d="M0 0"/></defs><use href="#unsafe/id" onload="bad()"/><use href="https://example.com/x.svg"/><path fill="url(https://example.com/x)"/></svg>`,
    "safe",
  );
  assert.throws(
    /** @returns {string} */ () =>
      diagramSvg(
        '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,AAAA"/></svg>',
        "image",
      ),
    /Embedded images/,
  );
  assert.match(svg, /<style>@font-face/);
  assert.doesNotMatch(svg, /<use\b/);
  assert.match(svg, /<g[^>]*transform="translate\(0 0\)"[^>]*><path d="M0 0"/);
  assert.doesNotMatch(
    svg,
    /onload|https:|foreignObject|<script|<image|display:none/,
  );
});

test("Typst gradients, tiling and physical units survive normalization", /** @returns {Promise<void>} */ async () => {
  const source =
    "#rect(width:2cm, height:1cm, fill:gradient.linear(red,blue))\n#rect(width:2cm,height:1cm,fill:tiling(size:(6pt,6pt))[#rect(width:2pt,height:2pt,fill:black,stroke:none)])";
  const result = await renderDocument({
    source: fence("typst", source),
    diagrams: true,
  });
  const html = result.pages[0].html;
  assert.match(html, /<linearGradient[^>]*href="#diagram-/);
  assert.match(html, /<pattern[^>]*patternUnits="userSpaceOnUse"/);
  assert.match(html, /width="[\d.]+pt"/);
  assert.match(html, /<stop[^>]*stop-color=/);
});

test("Typst diagnostics use one-based source-block locations", /** @returns {Promise<void>} */ async () => {
  await assert.rejects(
    renderDocument({ source: fence("typst", "#missing()"), diagrams: true }),
    /block:1:2/,
  );
  await assert.rejects(
    renderDocument({ source: fence("cetz", "missing()"), diagrams: true }),
    /block:1:1/,
  );
});

test("TikZKit retains offline fonts for multiple Unicode families", /** @returns {Promise<void>} */ async () => {
  const source = String.raw`\begin{tikzpicture}\node at (0,0) {\rmfamily αβγ};\node at (0,1) {\sffamily αβγ};\node at (0,2) {\ttfamily αβγ};\end{tikzpicture}`;
  const result = await renderDocument({
    source: fence("tikzkit", source),
    diagrams: true,
  });
  assert.ok(diagramFontCss(result.pages[0].html).length > 2_000_000);
});

test("SVG instances expand safely with offsets and reject reference cycles", /** @returns {void} */ () => {
  const source =
    '<svg xmlns="http://www.w3.org/2000/svg"><defs><g id="shape"><path d="M0 0 L1 1"/></g></defs><use href="#shape" x="3" y="4" transform="scale(2)"/></svg>';
  assert.match(
    diagramSvg(source, "test"),
    /transform="scale\(2\) translate\(3 4\)"/,
  );
  assert.throws(
    /** @returns {string} */ () =>
      diagramSvg(
        '<svg xmlns="http://www.w3.org/2000/svg"><defs><g id="a"><use href="#a"/></g></defs><use href="#a"/></svg>',
        "test",
      ),
    /Circular SVG/,
  );
});

test("SVG instance expansion enforces byte limits before serialization", /** @returns {void} */ () => {
  const path = "M0 0" + " L0 0".repeat(20_000);
  const source = `<svg xmlns="http://www.w3.org/2000/svg"><defs><path id="p" d="${path}"/></defs>${'<use href="#p"/>'.repeat(100)}</svg>`;
  assert.ok(source.length < 200_000);
  assert.throws(
    /** @returns {string} */ () => diagramSvg(source, "test"),
    /output exceeds 8 MB/,
  );
});
