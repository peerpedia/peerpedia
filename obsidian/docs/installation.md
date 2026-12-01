# Install Peerpedia for Obsidian

Requires Obsidian Desktop 1.15.1 or newer on an Apple silicon Mac. Writing and preview work offline; Node.js, Python and TeX are not required at runtime.

## Official directory

Open [Peerpedia in the official directory](https://community.obsidian.md/plugins/peerpedia), choose **Add to Obsidian**, then **Install** and **Enable**. Alternatively, search for **Peerpedia** in **Settings → Community plugins → Browse**. Use the same settings page to check for updates.

The listing is available for installation. Its automated review includes warnings, so listing does not mean every check passed or that the plugin is security-certified.

## Manual installation

**0.1.4 does not migrate old plugin state.** Complete pending operations in the old version and keep a backup before upgrading.

Download [Peerpedia 0.1.4 for Apple silicon Macs](https://github.com/peerpedia/peerpedia/releases/download/0.1.4/peerpedia-obsidian-0.1.4-darwin-arm64.zip) and its [SHA-256 checksum](https://github.com/peerpedia/peerpedia/releases/download/0.1.4/peerpedia-obsidian-0.1.4-darwin-arm64.zip.sha256). With both in the same folder, run `shasum -a 256 -c peerpedia-obsidian-0.1.4-darwin-arm64.zip.sha256`; the result should say `OK`.

1. Extract the archive. The `peerpedia` folder contains exactly `main.js`, `manifest.json` and `styles.css`. To build from source instead, use the commands below.
2. Open your vault folder. In Finder, press **⌘⇧.** to show hidden folders and locate `.obsidian/plugins/` (or your custom configuration directory).
3. If Peerpedia is already installed, disable it and back up its plugin and paper folders, including `data.json` and hidden `.peerpedia-obsidian/` state. The 0.1.4 does not migrate previous state layouts; finish pending work in the old version before changing versions.
4. Place the three new files in `plugins/peerpedia/`. Old `native/` and `renderer/` directories are not used by the 0.1.4. Keep your backup for rollback; reconnect the account and re-import remote papers into new folders when adopting the current state layout.
5. Enable community plugins and **Peerpedia**. Open a manuscript and run **Peerpedia: Open paper preview** from **⌘P**. See [Usage](usage.md) for project creation, import and publication.

The 0.1.4 stores a native secret name in `data.json`, never a token. Use **Connect or disconnect a Peerpedia account → Link...** to select or create a secret in Obsidian. Old credential references are not migrated.

## Disable, roll back or remove

Use **Disconnect** to unlink the account. Manage or delete the saved token through Obsidian’s secret storage, or revoke it on Peerpedia.

Disable the plugin before replacing its files. For rollback, restore the previous plugin folder and settings from your backup. Your manuscripts, bibliography, binding and recovery records remain in the vault; keep them together. Removing the plugin does not retract published content. Resolve any pending submission before changing versions.

## Build

Use Node.js 22.13+ in the 22.x series or Node.js 24+ on Linux or macOS. From the repository root, `npm run build` installs locked dependencies and produces the three plugin files. To choose a new output directory instead:

```sh
npm ci --prefix packages/bananamark-diagrams --ignore-scripts
npm ci --prefix packages/peerpedia-renderer --ignore-scripts
npm run prepare:browser --prefix packages/peerpedia-renderer
npm ci --prefix packages/peerpedia-theme --ignore-scripts
npm ci --prefix editor --ignore-scripts
npm ci --prefix obsidian
npm run package --prefix obsidian -- /absolute/path/to/new-output/peerpedia
```

Choose a new output directory; the packager refuses to overwrite an existing destination. Installation needs only the three output files. Third-party notices are included in `styles.css` so they remain available after standard installation. The two pinned dependency compatibility patches live in `packages/peerpedia-renderer/patches/`; applying them does not download a runtime.

### Host file operations

The 0.1.4 uses Obsidian’s vault API for files and secret storage for tokens. It has no custom native C component or Xcode rebuild step. The renderer, fonts and diagram engines remain bundled for offline use.

## Validate a candidate in an isolated vault

These commands launch the supplied Obsidian application with a disposable profile,
Home and vault. They do not install into your working vault. Use Python 3.12 for
`pgserver` compatibility when also running the Django integration test.

```sh
python3.12 -m venv .test-tools/obsidian-ci
.test-tools/obsidian-ci/bin/pip install -r requirements.lock -r requirements-browser.txt pgserver==0.1.4
.test-tools/obsidian-ci/bin/python obsidian/scripts/validate-offline-host.py /Applications/Obsidian.app /absolute/path/to/new-output/peerpedia obsidian/tests/fixtures/render-paper.json /absolute/path/to/offline-evidence
.test-tools/obsidian-ci/bin/python obsidian/scripts/validate-publication-host.py /Applications/Obsidian.app /absolute/path/to/new-output/peerpedia /absolute/path/to/publication-evidence
.test-tools/obsidian-ci/bin/python obsidian/scripts/validate-writing-host.py /Applications/Obsidian.app /absolute/path/to/new-output/peerpedia /absolute/path/to/writing-evidence
.test-tools/obsidian-ci/bin/python obsidian/scripts/validate-native-conflicts.py /Applications/Obsidian.app /absolute/path/to/new-output/peerpedia obsidian/tests/fixtures/render-paper.json /absolute/path/to/recovery-evidence
PEERPEDIA_TEST_PYTHON="$PWD/.test-tools/obsidian-ci/bin/python" npm run test:django --prefix obsidian
```

Publication validation uses a synthetic account and a local HTTPS fixture server.
Django validation starts a separate temporary database and service. Neither sends
requests to the production Peerpedia site. See the migration results document in
`docs/superpowers/plans` for limitations of the host file API comparison.
