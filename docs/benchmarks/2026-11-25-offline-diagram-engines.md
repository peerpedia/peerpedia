# Offline diagram engines — 0.1.3

Implemented `typst`, `cetz` and explicit `tikzkit` fences in the shared renderer.
The existing `tikz` compiler and complete offline TeX archive remain available.
The website and Obsidian use identical engine entry points, package/font bytes,
SVG normalization and source limits. No public version changed.

## Verification

- Shared renderer: 19 tests, including mixed engines, cached limits, unsupported
  packages/host files, deadlines/recovery, gradients, tiling, SVG reference cycles,
  embedded font CSS and source diagnostic locations.
- Plugin: 272 passing, 2 existing opt-in skips; editor: 13 passing.
- Website integration and Help: 6 passing. Reading-copy fingerprints track
  shared renderer source, locks and resources independently of the release label.
- Type checks and explicit function types pass. Dependency audit: zero findings.
  Community lint retains its existing 36 warnings, with zero errors.
- Website and bundled browser renderer return byte-identical documents for the
  Typst, CeTZ and TikZKit fixtures, with HTTP(S) blocked.
- Actual Obsidian 1.15.1 acceptance uses only the three packaged files in a fresh,
  disposable vault. It covers the original TikZ, new engines, text/math glyphs,
  gradients, tiling, multiple Unicode font families, offline edits, bibliography,
  and worker cleanup on unload. User vaults were not modified.

The host removes SVG `use` elements and inline style elements. The shared SVG
normalizer therefore expands local references into drawing elements, with cycle,
node-count and output-size limits. The reader installs strictly validated data
font rules through its existing stylesheet mechanism; host HTML sanitization
remains enabled. Screenshots are inspected in addition to DOM assertions.

## Performance

Local Apple Silicon, Node 26.0.0; fresh process per engine, 60 distinct simple
figures. Timing includes the shared document renderer. Warm is the median after
initialization and changes the diagram each time (not a cache-hit benchmark).
Memory is whole-process peak RSS, **not** isolated compiler memory or Obsidian UI
memory. The TeX fixture is a circle with a label; Typst uses a rectangle and math,
CeTZ a circle and math, so these are indicative workloads, not equal-language
or equal-pixel benchmarks.

| Fence | Cold (ms) | Warm median (ms) | Process peak RSS (MiB) |
| --- | ---: | ---: | ---: |
| typst | 195.9 | 1.7 | 307.2 |
| cetz | 243.8 | 4.0 | 347.2 |
| tikzkit | 394.4 | 7.1 | 238.5 |
| tikz | 735.6 | 114.7 | 439.1 |

A separate 32-diagram mixed-engine paper completed in about 3.2 seconds with a
490 MiB process peak. A 2,000-edit CeTZ endurance run exposed accumulating
upstream runtime caches: peak RSS reached 741 MiB. New-engine workers now recycle
after 128 compilation attempts while successful SVG caches survive. Repeating
2,000 edits reduced peak RSS to 459 MiB; RSS during the final 1,000 edits stayed within 407–459 MiB. Recycling added
about 210–260 ms once per 128 compilations; the full-run mean was 5.35 ms. This is a measured workload, not a universal memory ceiling. Individual
complex diagrams still have an 8-second compilation deadline and 8 MiB output
limit. Idle workers stop after 30 seconds.

## Distribution

The complete offline package grows because it includes Typst compiler/renderer
WASM, CeTZ/oxifmt sources and WASM, text/math fonts, and the TikZKit interpreter.
The candidate `main.js` is approximately 38.5 MB; the three-file installation ZIP
is approximately 25.3 MB. Engines initialize only when their fence is used.

CeTZ is pinned at 0.4.2 and oxifmt at 1.0.0 for typst.ts 0.7.0. Arbitrary package,
font and host-file access is unavailable. TikZKit is explicit and does not claim
full TeX compatibility; unsupported commands report diagnostics instead of
silently switching engines. Usage and limitations are documented in the English
Help and plugin guide. Release replacement and deployment are separate from
this local candidate validation.
