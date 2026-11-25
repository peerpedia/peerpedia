import test from "node:test";
import assert from "node:assert/strict";
import { diagramSvg } from "@peerpedia/bananamark-diagrams/svg";
import {
  diagramFontCss,
  isDiagramFontCss,
} from "@peerpedia/bananamark-diagrams/fonts";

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
