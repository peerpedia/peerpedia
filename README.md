# Peerpedia for Obsidian

Write papers with Obsidian's native editor and file explorer, use BananaMark writing assistance, and render papers locally. The Peerpedia website handles publication, proposals, review and discussion.

## Install

Requires **Obsidian Desktop 1.15.1 or newer on an Apple silicon Mac**. Windows, Linux, Intel Macs and mobile are not supported by this package.

Open the [official Obsidian directory entry](https://community.obsidian.md/plugins/peerpedia), choose **Add to Obsidian**, then **Install** and **Enable**. You can also search for **Peerpedia** under **Settings → Community plugins → Browse**. For manual installation, download the ZIP from [release 0.1.4](https://github.com/peerpedia/peerpedia/releases/tag/0.1.4) and copy its `peerpedia` folder into your vault's plugin directory. See the [0.1.4 installation guide](https://github.com/peerpedia/peerpedia/blob/0.1.4/obsidian/docs/installation.md).

**0.1.4 is a breaking plugin update.** Back up paper folders and finish pending old-version operations before upgrading. Old plugin state is not migrated. Reconnect using Obsidian Secret Storage, and download remote papers into new folders to establish their association. Preserve unpublished local work separately; do not copy old plugin `data.json` into a fresh installation.

## Write and preview

1. Open the command palette (**⌘P**) and choose **Peerpedia: Create paper**. This creates a folder with `paper.json` and `paper.md`.
2. Write in Obsidian's Markdown editor. BananaMark writing assistance is available in Source mode for papers identified by `paper.json`.
3. Run **Peerpedia: Open paper preview** for equations, theorem blocks, references and TikZ, Typst, CeTZ or TikZKit diagrams. Rendering runs locally and works offline without an account or server compilation.
4. Use Obsidian's file explorer to create, rename and delete chapter files. Filenames identify local chapters and determine natural reading order; renaming a file creates a new chapter identity. There is no separate chapter list or persistent management panel.
5. Use **Peerpedia: Edit paper JSON** for settings and **Peerpedia: Edit bibliography YAML** for references. Bibliography stays in `.yaml` or `.yml` files; it is not converted to Markdown.

Keep unrelated Markdown notes outside the paper folder. The existing website derives published chapter titles from Markdown headings; publication does not rewrite local filenames or text. Downloads and reviewed merges project remote chapter titles into local filenames.

## Remote interaction

Use **Peerpedia: Connect account** to select a token in Obsidian Secret Storage. Explicit remote actions contact the Peerpedia site you select:

- **Download paper** imports its accepted version into a new folder.
- **Publish or update paper** lets you review the saved manuscript before submitting. Each update creates a new proposal; proposal history and review remain on the website.
- **Merge accepted version** automatically combines independent local and remote edits. Review the editable result and resolve conflicts before saving. Unsaved editors and changed local files block replacement.

The plugin records the site, paper ID and accepted base ID for each associated folder. It does not keep local manuscript snapshots or a recovery journal. Keep an uncertain submission's dialog open to retry the exact request; closing it or restarting discards that retry request. Multi-file saves are not atomic. Use Obsidian's recovery/trash or your backups if a write is interrupted.

See the [0.1.4 usage guide](https://github.com/peerpedia/peerpedia/blob/0.1.4/obsidian/docs/usage.md) for details.

## Privacy and offline resources

Editing and preview make no website calls. There is no client-side telemetry. Credentials use Obsidian Secret Storage; plugin settings store the secret's name. Server requests follow the selected site's privacy policy. The plugin is free.

Renderers, diagram engines and fonts are bundled for offline use. No separate Node.js, Python or TeX installation is required. Install the plugin separately on each supported Mac if its files exceed your sync service's per-file limit.

## Development

The [released plugin source](https://github.com/peerpedia/peerpedia/tree/0.1.4/obsidian) is pinned by tag `0.1.4`. To reproduce that release, check out the tag and follow its [build instructions](https://github.com/peerpedia/peerpedia/blob/0.1.4/obsidian/docs/installation.md#build). The renderer and theme are shared packages; updating this plugin does not require deploying the website.

[Report an issue](https://github.com/peerpedia/peerpedia/issues) · [0.1.4 release notes](https://github.com/peerpedia/peerpedia/releases/tag/0.1.4) · [Website and CLI development](docs/website.md)

Peerpedia code is [MIT licensed](LICENSE). Third-party renderer and font notices accompany the plugin in `styles.css`. Papers have their own author-selected licenses.
