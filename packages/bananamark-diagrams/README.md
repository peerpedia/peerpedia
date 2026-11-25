# BananaMark diagrams

Independent, offline BananaMark plugins for Typst, CeTZ and TikZKit. This package
has no dependency on Peerpedia document models, website services or Obsidian.
It does not replace `bananamark-tikz`; use that plugin for full TeX compatibility.

## Node

Install the package and its BananaMark peer. The package is currently maintained
in this repository and can be installed from an `npm pack` tarball; it has not
been published to npm. A new consumer can install the candidate tarball with
ordinary npm defaults; no consumer `overrides` or installation scripts are needed.
The supported BananaMark peer ranges are `^0.1.0 || ^0.3.0`. New installations
select BananaMark 0.3; existing Peerpedia installations continue using their
already patched BananaMark 0.1 setup. The plugin does not repair an application's
separately pinned old BananaMark dependencies.

TikZKit ships with its tested, corrected KaTeX/lodash dependency graph through
npm's `bundleDependencies`. This changes where those dependencies are delivered,
not the compiler API or offline functionality. Full offline browser builds still
embed the same engine resources. For the default BananaMark 0.3 peer, use Node
22.22.2+, 24.15.0+ or 26+ within those supported release lines.

```js
import { createProcessor } from "bananamark";
import { typst } from "@peerpedia/bananamark-diagrams/typst";
import { tikzkit } from "@peerpedia/bananamark-diagrams/tikzkit";

const processor = createProcessor({ plugins: [typst(), tikzkit()] });
try {
  const page = await processor.renderAsync("```typst\n$x^2$\n```", {
    file: "example.md",
  });
  console.log(page.html);
} finally {
  await processor.close();
}
```

`typst()` handles `typst` and `cetz` fences. `tikzkit()` handles only `tikzkit`.
`diagrams()` from the main entry enables all three. Choose either the combined
plugin or the provider plugins, rather than registering both. Each implements
`{ name, postprocess(html, page), close() }`. Unknown or disabled fences remain
ordinary code. Use BananaMark's asynchronous processor/book API.

CeTZ blocks contain drawing statements inside a canvas with `draw` imported.
Typst blocks contain a complete snippet, with an automatically sized page and
New Computer Modern text/math fonts. Only bundled `@preview/cetz:0.4.2` and
`@preview/oxifmt:1.0.0` imports are available. TikZKit is a subset interpreter;
unsupported commands report a diagnostic recommending a `tikz` block.

Options: `cache` is an optional JSON-cache directory; `timeout` defaults to
8,000 ms per compilation, `totalTimeout` to 20,000 ms per plugin instance, and
`workerIdleTimeout` to zero (close terminates workers). With a positive idle
period, close schedules worker disposal. Engine workers and a bounded SVG cache
are shared in one module instance; each engine serializes compilation. Workers
recycle after 128 attempts, preserving the 128-entry/8 MiB SVG cache. Source
errors preserve a worker; crashes and timeouts discard it. Typst snapshots are
released after every compilation. Compilation budgets exclude queue wait and
cache hits; hosts own manuscript-wide limits and cancellation.

## Browser bundling

Install the optional `esbuild` peer for building. `browserDiagrams()` returns
esbuild `alias`, `define` and `plugins` options plus `inputs` (SHA-256 provenance)
and `workers` (embedded source). The resulting bundle needs no CDN, dynamic
resource downloads, compiler services or additional runtime files.

```js
import { build } from "esbuild";
import { browserDiagrams } from "@peerpedia/bananamark-diagrams/build";

const { alias, define, plugins } = await browserDiagrams({
  engines: ["typst", "tikzkit"],
});
await build({
  entryPoints: ["reader.js"],
  outfile: "reader.bundle.js",
  bundle: true,
  platform: "browser",
  format: "esm",
  alias, define, plugins,
});
```

The reader imports the same plugin factories as the Node example. Build only
`engines: ["tikzkit"]` and import `/tikzkit` to exclude the Typst worker, WASM and
font/package resources from that browser bundle. This selects bundled engines;
it does not remove dependencies from the npm installation. Selecting a factory
whose engine was not bundled fails when compilation is attempted.

Browser hosts need Worker/Blob URLs, WebAssembly and DecompressionStream support.
Use an outer worker for document rendering when appropriate. The package's
browser cache is memory-only; a host may override the filesystem aliases with
its own cache transport. Peerpedia does this to retain SVGs across outer-worker
idle shutdown. The exposed `workers` map lets a host add a legacy worker to the
shared adapter; preserve it in `define.__DIAGRAM_WORKERS__` when composing.

## Output, resources and packaging

The `/svg` entry exports `diagramFences` and `diagramSvg`; `/fonts` exports
`diagramFontCss` and `isDiagramFontCss`. SVG output is bounded, sanitized and
uses BananaMark's diagram classes. Local references, gradients and patterns are
preserved; `<use>` instances are expanded with depth/node/byte limits for hosts
whose sanitizer removes them. Active content is stripped and embedded images
fail explicitly. TikZKit may include validated embedded font-face CSS. Hosts
remain responsible for sanitizing the surrounding article HTML and for their
content/style policies.

`/notices` supplies `resourceNotices(engines?)` and `engineLicense(metadata)`.
A distributor must also include the licenses of its bundled dependencies. The
resources retain upstream licenses and provenance. `npm-shrinkwrap.json` records the tested dependency graph and ships in the
tarball. The cache recipe hashes it, actual installed production dependency
metadata, compiler code and resource bytes, independently of the public release label.

```sh
npm ci --ignore-scripts --prefix packages/bananamark-diagrams
npm test --prefix packages/bananamark-diagrams
npm run typecheck --prefix packages/bananamark-diagrams
npm run test:package --prefix packages/bananamark-diagrams
npm run check:release --prefix packages/bananamark-diagrams
```

The last command packs and installs into a temporary directory outside the
repository, verifies the standard BananaMark API and selected browser build,
checks notices, and audits the installed dependency graph. It requires registry
access during installation and auditing; rendering itself is offline.

The package-local `.npmrc` uses a nested dependency layout so npm can install the
bundled compiler graph with its pinned corrections reproducibly. It is not
included in consumer tarballs. [Release preparation](RELEASING.md) documents the
check-only workflow and how to retain an audited candidate with its checksum.
Preparing or checking the package never publishes it.
