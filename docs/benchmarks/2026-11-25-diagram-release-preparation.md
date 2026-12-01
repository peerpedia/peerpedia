# Diagram package release preparation — 2026-11-25

Prepared `@peerpedia/bananamark-diagrams` **0.1.3** without publishing, changing a
version, logging into npm, pushing a release, or deploying either host.

## Installation and package boundary

The tarball now includes TikZKit's corrected dependency graph through
`bundleDependencies`. Actual consumer resolution retains KaTeX 0.18.4 and
lodash-es 4.18.1. The peer range accepts BananaMark 0.1 and 0.3. The clean consumer
selected 0.3.0 automatically, with **no overrides and installation scripts
disabled**. The test strips inherited npm configuration and asserts the
consumer uses npm's default hoisted layout. Existing Peerpedia remains on its previously corrected BananaMark
0.1 setup; this package does not upgrade that application or fix separately
pinned old consumer dependencies.

The source checkout uses a package-local nested npm layout. Clean `npm ci` from
the repository root using `--prefix` passed. This avoids npm's repeated hoisted
override resolution when preparing bundled dependencies. `.npmrc` is explicitly
checked absent from the tarball, so ordinary consuming applications retain
their own installation layout.

Repository/subdirectory, homepage, issue URL, keywords and public npm registry
configuration are present. `check:release` and `prepublishOnly` run checks; the
manual **Diagram package candidate** workflow uses Node 22/24/26 and uploads the
tested tarball, SHA-256 checksum and report. It has read-only repository
permissions, no npm credentials and no publishing step. The workflow has been
validated locally but was not dispatched remotely.

## Verification

- Package typecheck and 7 source tests passed against the existing BananaMark 0.1.
- Packed external consumer: 7 plugin/browser/SVG tests passed with BananaMark
  0.3.0; resource notices and effective transitive dependency cache invalidation
  passed; audit reported **0 vulnerabilities**.
- Shared renderer: 16 tests passed.
- Obsidian: 272 passed, 2 existing optional tests skipped; typecheck passed.
- Actual three-file Obsidian candidate in a fresh disposable vault: old TikZ,
  Typst, CeTZ, TikZKit, Unicode fonts, shared paper rendering, bibliography actions
  and worker unload passed with no HTTP requests. User vaults were not modified.
- Version agreement and changed JavaScript formatting checks passed.

The first concurrent host test/package run collided in the shared theme build
output. Running the suite after the separate package build finished passed; no
product code change was needed for that test invocation collision.

## Local candidate

The verified artifact is retained under `.preview/diagram-release/candidate/`
with `SHA256SUMS` and `verification.json`. The tarball is 11,280,538 bytes; its
SHA-256 is `27fee7c6d00dd20d25133b4f35f5f2fb9d60b913e0e89d54895f16c12fd07511`.
Its greater tarball size includes dependencies previously fetched separately;
it does not add another compiler to the Obsidian bundle. The complete offline
Obsidian `main.js` remains 38,500,446 bytes, identical in size to the preceding
candidate. No new runtime performance claim is made.

Host evidence: `.preview/diagram-release/host/`. Publishing later still requires
an explicit decision, version availability and npm organization write access;
none was attempted in this task.
