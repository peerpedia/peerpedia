# Independent diagram plugin verification — 2026-11-25

The new `packages/bananamark-diagrams` package owns Typst/CeTZ and TikZKit
compilation, SVG/font handling, offline resources, recipe fingerprints, resource
notices and browser worker construction. Its factories implement BananaMark's
`name/postprocess/close` contract. Peerpedia's renderer composes this plugin with
`bananamark-tikz` and retains manuscript limits and host cache integration.

Public release labels remain **0.1.3**. No npm publication, website deployment or
replacement of the existing Obsidian release was performed.

## Verification

- Independent package: 7 tests passed, including provider selection, standard
  BananaMark integration, SVG safety, selected browser workers and preservation
  of the host's `import.meta.url`.
- Packed installation outside the repository: standard API and browser build
  tests passed; bundled resource notices present; changed effective transitive
  dependency metadata changes the cache recipe. The documented consuming-app
  security overrides were applied; installed dependency audit: 0 vulnerabilities.
  npm does not inherit a dependency's overrides, so an unconfigured consuming
  application is not the audited installation recipe.
- Shared renderer: 16 tests passed. Three existing SVG tests moved to the owning
  package; no test coverage was removed.
- Obsidian: 272 passed, 2 existing opt-in tests skipped. All 38 test files passed.
- Editor: 13 passed. Django diagram/Help tests: 6 passed.
- Package/renderer/Obsidian typechecks, explicit TypeScript function types,
  formatting and public version checks passed. Community lint: 0 errors,
  36 existing warnings.
- Independent Chrome bundles for all new engines and TikZKit alone rendered with
  networking disabled. No HTTP(S) requests. Typst, CeTZ and TikZKit HTML was
  byte-identical to the equivalent plain BananaMark Node processor output.
- Exact three-file Obsidian candidate in a fresh disposable vault: shared paper
  rendering, original TikZ, KaTeX, cross-chapter references, all new engines,
  Unicode fonts, gradients/patterns, bibliography actions and unload cleanup
  passed. No HTTP(S) requests or changes to the user's vault. Screenshots of the
  actual diagrams were inspected for visible glyphs and geometry.

Docker install/copy/prune paths and CI setup were updated and reviewed. Docker is
not available on this workstation; the container build remains a CI check.

## Artifact comparison

Candidate: `.preview/diagram-package/candidate/peerpedia/`.
Evidence: `.preview/diagram-package/host/`, standalone browser screenshots,
`browser-results.json`, and the Node/browser parity check in the same directory.

`main.js` is 38,500,446 bytes, compared with 38,536,205 bytes for the preceding
local feature candidate. This is a packaging boundary change, not a significant
size reduction. The current Obsidian distribution still embeds all engines for
complete offline use. Consumers selecting only TikZKit exclude Typst workers,
WASM and resource archives from their browser bundle; npm dependencies remain
installed. The existing 128-attempt worker recycling and bounded SVG caches were
preserved; no new long-session memory benchmark is claimed for this refactor.
