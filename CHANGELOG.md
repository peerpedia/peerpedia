# Release notes

## 0.2.1

- Opt-in wiki editing, direct guest pushes and version restore with full history.
- Alphabetical bylines and a separate corresponding author.
- Guest ratings and written reviews.

## 0.2.0

- Find words and phrases across chapters. Jump between highlighted matches and return to your reading position.
- Guests can comment on papers and propose edits without an account. Guest posts are public, require agreement acceptance and have rate limits. Only the corresponding author can accept a proposal.
- The online editor highlights Markdown and math, completes formulas and theorem blocks, and suggests references across chapters and the bibliography.
- Live previews run in the browser and keep the last valid rendering while you type. Reviewing a proposal compiles the full paper with diagrams.
- Paper pages distinguish online editing from uploading a revision. Sign-in, account and review screens use consistent controls and shorter prompts.
- The CLI and Codex plugin share the new website version. Existing CLI commands and API paths are unchanged. The Obsidian plugin remains at 0.1.4.

## Obsidian 0.1.4

- Reduce maintained plugin production source to 2996 lines, including declarations, CSS and the charged shared changes. Reuse Obsidian, BananaMark, CodeMirror and node-diff3 instead of parallel local implementations.
- Use filenames as chapter titles and identities, with natural filename ordering. Manage files in Obsidian; use commands instead of a persistent management panel or duplicate chapter list.
- Keep the existing bibliography YAML format, native source editing, fuzzy reference search and cross-chapter citation-key rename.
- Use native secret selection/storage and native vault file operations; remove the custom C component. Keep interrupted-write recovery and exact-request submission retries.
- Keep rendering local and offline, including TikZ, Typst, CeTZ and TikZKit. No account is required for editing or preview.
- Preserve explicit chapter titles in the shared server renderer so filename-based submissions keep their reviewed titles.
- **Breaking change:** no migration of old chapter-list configuration, credential references, binding layouts or recovery journals. Finish pending work and back up the old plugin/paper folders before upgrading. Reconnect through the native secret chooser and re-import remote papers into new folders. YAML bibliography source is unchanged. Disconnect unlinks an account without deleting a user-managed secret.
- Obsidian releases are now versioned independently from the website and CLI. Requires Obsidian Desktop 1.15.1 or newer; native validation uses Apple silicon macOS.

## 0.1.3

### Official Obsidian directory candidate

- Install the Obsidian plugin from three files, with the shared website renderer, fonts and diagram engine embedded for offline use. No separate renderer process or credential helper is needed.
- Use Obsidian secret storage for account tokens. Users replacing the older Keychain-based manual package reconnect once; existing macOS Keychain entries are left untouched.
- Simplify References to a searchable list, YAML source editing with validation, and safe citation-key renaming across the paper.
- Share the language worker and analysis cache across writing tools and previews; keep cancellation local to each consumer.
- Update the website Help and installation guide to match the released UI and upgrade path. The plugin remains a manual installation for Apple silicon Macs with Obsidian 1.15.1 or newer.
- Require offline Obsidian and publication host checks alongside the backend, browser, quality and security release gates; preserve bounded production builds.

### Initial manual package

- Release the Peerpedia Obsidian plugin for Apple silicon Macs, with a bundled offline renderer and shared website styles.
- Write in a compact source-and-preview workspace with BananaMark syntax assistance, chapter navigation and shared references.
- Import papers, compare website changes and explicitly publish frozen versions from Obsidian.
- Add an integrated Obsidian Help guide covering installation, preview, account tokens, publication, updates and troubleshooting.
- Synchronize the website, CLI, Codex plugin and Obsidian package at 0.1.3.

## 0.1.2

- Use the single-column journal layout for paper discovery, abstracts, full-text reading, accounts, uploads and Help. The mobile contents menu folds away while reading.
- Navigate chapters with Previous chapter and Next chapter. Readers can resume their saved position without marking chapters complete.
- Publish and revise papers by uploading source files, and discuss the paper as a whole on its abstract page.

## 0.1.1

- Use BananaMark for Markdown, theorem blocks, references, bibliography, editor completion, and server-rendered KaTeX and TikZ.
- Adopt `{@label}` declarations and BananaMark YAML bibliographies. Wiki-style links remain disabled. Existing manuscripts must use the new grammar; BibTeX and the old syntax are no longer parsed.
- Save published HTML, diagrams, reference targets, and discussion indexes as durable reading copies. Current articles remain readable when the renderer is unavailable.
- Render only the selected chapter for editor previews, retain book-wide numbering and references, and avoid overlapping preview requests. Review renders the complete book once.
- Compile content before short publication transactions, with revision and accepted-base checks inside the transaction. Maintain the shared TikZ cache while the renderer is idle.
- Match formula sizes to surrounding text. Support multi-line `aligned` formulas, with one number per fenced `math` block.
- Use dated public paper and snapshot identifiers, open reading links at the accepted snapshot, and show actionable publication requirements and field errors.
- Write shared bibliographies to `references.yaml` in CLI working copies and source downloads. Verify downloaded source archives using their declared bibliography filename.
- Synchronize website, CLI, editor, and plugin versions; update setup, writing, architecture, verification, and release instructions.

Immutable source snapshots and their hashes are preserved. Reading-copy backfill
requires current articles to render, reports incompatible historical snapshots,
and leaves those historical sources unchanged.

## 0.1.0

The first public release brings the website, command-line client, editor, and
Peerpedia plugin under one version number.

- Write Markdown in the browser or upload files. Organize a longer work into chapters.
- Render mathematics, CD and TikZ diagrams, theorem blocks, tables, cross-references, and BibTeX citations.
- Propose changes through PRs with multiple immutable snapshots. Corresponding authors accept revisions.
- Discuss passages with threaded comments, ratings, and votes. AI tools can read feedback and propose revisions but cannot write feedback or vote.
- Search public papers by title, author, and arXiv subject.
- Use username/password or configured Google sign-in. Authors choose each paper's license.
- Install the standalone CLI from a wheel without cloning the server repository.
- Learn the website and CLI separately, with actual rendered writing examples.

The software uses the MIT license. Paper licenses are separate.

Earlier CLI numbers such as 0.5.0 and 0.6.0 were development labels.
This release starts the shared public version sequence at 0.1.0.
API paths, content hashes, database migration numbers, and document-format
versions keep their existing meanings.
