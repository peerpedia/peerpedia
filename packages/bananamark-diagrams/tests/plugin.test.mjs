import test from "node:test";
import assert from "node:assert/strict";
import { createProcessor } from "bananamark";
import { diagrams } from "@peerpedia/bananamark-diagrams";
import { typst } from "@peerpedia/bananamark-diagrams/typst";
import { tikzkit } from "@peerpedia/bananamark-diagrams/tikzkit";

/** @param {string} kind @param {string} body @returns {string} */
function fence(kind, body) {
  return "```" + kind + "\n" + body + "\n```";
}
const drawing = String.raw`\begin{tikzpicture}\draw (0,0)--(1,1);\end{tikzpicture}`;
test("standard BananaMark plugins compile selected engines and close", /** @returns {Promise<void>} */ async () => {
  const source = [
    fence("typst", "$x^2$"),
    fence("cetz", "circle((0,0), radius:1)"),
    fence("tikzkit", drawing),
  ].join("\n\n");
  for (const [plugin, count] of [
    [diagrams(), 3],
    [typst(), 2],
    [tikzkit(), 1],
  ]) {
    const processor = createProcessor({ plugins: [plugin] });
    try {
      const result = await processor.renderAsync(source, {
        file: "example.md",
      });
      assert.equal((result.html.match(/<svg\b/g) ?? []).length, count);
      assert.equal(
        (result.html.match(/data-highlight=/g) ?? []).length,
        3 - count,
      );
    } finally {
      await processor.close();
    }
  }
});
test("unselected and unknown fences remain byte-for-byte unchanged", /** @returns {Promise<void>} */ async () => {
  const plugin = tikzkit();
  const html =
    '<pre class="bm-code-block" data-highlight="typst"><code>invalid()</code></pre>';
  try {
    assert.equal(await plugin.postprocess(html, { file: "x.md" }), html);
  } finally {
    await plugin.close();
  }
});
