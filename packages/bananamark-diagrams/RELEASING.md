# Preparing a release

The package is maintained in the Peerpedia monorepo but tests, packs and installs
independently. The public version remains 0.1.3. Preparing a candidate does not
publish it, change a tag, or deploy Peerpedia.

From this package directory:

```sh
npm ci --ignore-scripts
npm run check:release
npm run test:package -- --output /absolute/path/to/new-candidate-directory
```

The output directory must not already exist. It receives the exact tarball that
was installed and tested, plus a SHA-256 checksum. The consumer fixture has no
`overrides`, no install scripts and no access to the source checkout. It checks
all public plugin factories, browser bundling, resource notices, cache
invalidation and the installed dependency audit. Source tests retain coverage
of the existing BananaMark 0.1 integration used by Peerpedia.

TikZKit and its tested dependency graph are bundled using npm's
`bundleDependencies`. This carries the fixed KaTeX and lodash versions into a
consumer installation without asking that application to override its own
packages. Keep their notices in the tarball. Other engines remain pinned npm
dependencies, and their WASM/resources are embedded by the browser build.

The **Diagram package candidate** GitHub workflow runs these checks and uploads
a candidate artifact. It has read-only repository permissions, no npm credential
and no publish step. Download and review its report before planning a release.

## Publishing later

Publishing requires a separate explicit decision and an npm account with write
access to `@peerpedia`. No registry setup, credentials or organization access is
changed by the preparation workflow.

1. Verify the release version has not already been published; npm versions are
   immutable. Do not overwrite an existing version or move a tag to hide changes.
2. Check the candidate checksum and test report, repository links and licenses.
3. In an authenticated maintainer environment, publish the verified `.tgz` with
   public access to `https://registry.npmjs.org/`.
4. Verify the registry tarball integrity and install it in a fresh consumer.

`prepublishOnly` runs the release checks when publishing from the source package.
Publishing an existing tarball uses that artifact, so its prior verification and
checksum must be checked separately. Do not assume an npm login or successful
dry run proves write access to the organization.

The current preparation task does **not** authorize step 3.
