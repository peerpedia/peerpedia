# Peerpedia for Obsidian

Write research papers locally with BananaMark completion, syntax highlighting, shared references and the same article preview used by [Peerpedia](https://peerpedia.dev).

## Install

**0.1.4 is a breaking plugin update.** It does not migrate old plugin state; finish pending operations and follow the [upgrade instructions](obsidian/docs/installation.md) before switching.

Open the [official Obsidian directory entry](https://community.obsidian.md/plugins/peerpedia) and choose **Add to Obsidian**, then **Install** and **Enable**. You can also search for **Peerpedia** under **Settings → Community plugins → Browse**.

Requires **Obsidian Desktop 1.15.1 or newer on an Apple silicon Mac**. Windows, Linux, Intel Macs and mobile are not supported at runtime. The official directory lists the plugin; its automated scorecard also reports warnings and is not a security certification.

For manual installation or upgrading an older package, see the [installation guide](obsidian/docs/installation.md). [Download 0.1.4](https://github.com/peerpedia/peerpedia/releases/tag/0.1.4).

## Write and publish

1. Open the command palette (**⌘P**) and choose **Peerpedia: Create paper** or **Peerpedia: Import paper from Peerpedia**.
2. Write in Obsidian’s **Source mode**. Completion and syntax assistance activate for Markdown files in a paper folder identified by `paper.json`.
3. Run **Peerpedia: Open paper preview** for equations, theorem blocks, TikZ diagrams and references. Obsidian’s built-in reading mode does not render the full BananaMark syntax.
4. Create, rename, move and delete chapter files in Obsidian’s file explorer. The filename (without `.md`) is the chapter title; chapters use natural filename order.
5. Use the command palette for **Paper details**, **Manage references**, **Versions and remote changes**, and **Publish or update paper**. Peerpedia does not add a persistent management sidebar.

Keep a dedicated folder for each paper. All visible Markdown files inside it are chapters (including subfolders), except the configured bibliography; keep unrelated notes outside that folder. Chapter filenames must be unique across the paper. A lone `paper.md` remains a single-file manuscript. `paper.json` holds paper metadata, without a chapter list. Renaming a chapter creates a new chapter identity. Number prefixes such as `01 Introduction.md` control order and are part of the published title.

Import keeps the original remote snapshot for comparison. Remote chapter IDs and ordering are projected into the filename convention locally; the next submitted version uses filename-based IDs and order. The accepted remote version changes only through the normal publication workflow.

Writing and preview work offline without an account. Publication requires a Peerpedia account and access token. Use **https://peerpedia.dev** when connecting. See the [complete usage guide](https://peerpedia.dev/help/obsidian/) and [formatting guide](https://peerpedia.dev/help/writing/).

## Privacy and files

Explicit import, comparison and submission contact the Peerpedia site you select. There is no client-side telemetry. Tokens use Obsidian secret storage. If it is unavailable, reconnect when storage is available. Server requests follow the site’s [privacy policy](https://peerpedia.dev/privacy/). The plugin requires no payment.

The plugin accesses manuscript files through Obsidian’s vault API, uses native secret storage, and retains recovery records for interrupted writes. It does not download or install runtime dependencies. The renderer, fonts and diagram engine are bundled for offline use. Large plugin files may exceed the Obsidian Sync Standard per-file limit; install the plugin separately on each supported Mac if needed.

## Development

The filename-based client must be released together with the server change that preserves explicit chapter titles; older servers derive titles from body headings.

The plugin lives in [obsidian/](obsidian/). The [renderer](packages/peerpedia-renderer/) and [theme](packages/peerpedia-theme/) are shared with the website. Run `npm run build` from the repository root with Node.js 22.13+ (22.x) or 24+ to produce `main.js`, `manifest.json` and `styles.css`. Packaging works on Linux and macOS; running the plugin still requires the supported Mac. See [build and isolated validation](obsidian/docs/installation.md#build).

[Report an issue](https://github.com/peerpedia/peerpedia/issues) · [Release notes](CHANGELOG.md) · [Website and CLI development](docs/website.md)

Peerpedia code is [MIT licensed](LICENSE). Third-party renderer and font notices accompany the plugin in `styles.css`. Papers have their own author-selected licenses.
