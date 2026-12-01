# Compact writing workspace

Open a chapter, then run **Peerpedia: Open paper preview** or click the book icon.
The preview is linked to that native editor pane through Obsidian. It follows files
opened in the linked pane; unrelated tabs do not change its paper. Use the command palette for paper
operations; Peerpedia has no persistent management sidebar. The current source file
selects the paper. BananaMark writing assistance remains available.

- Use Obsidian’s file explorer to create, open, rename, move and delete chapters.
  Filenames supply chapter titles and natural filename order supplies reading order.
- **Peerpedia: Manage references** opens Obsidian’s native fuzzy search. Choose
  **Edit YAML source** to open the existing file in Obsidian’s editor, or choose a reference to rename
  its citation key across the paper. Renaming uses one confirmation and checks for
  changed files before saving. If the shared file is missing, the command creates the configured YAML file (or `references.yaml`) and opens it in the native editor. Bibliography files and formats are unchanged.
- **Peerpedia: Paper details** opens the existing `paper.json` in Obsidian’s editor. **Create paper**, **Import paper from
  Peerpedia**, and **Connect or disconnect a Peerpedia account** are separate commands.
- **Peerpedia: Publish or update paper** reviews a new paper or public proposal.
  Confirm after reviewing the rendered manuscript, disclosure and exact source.
  Local editing never uploads automatically.
- **Peerpedia: Versions and remote changes** opens remote checks and three-way
  comparisons. **Review and recover paper operations** opens interrupted imports,
  merges, submissions and saved file versions. With no paper selected, enter its
  folder path in the recovery prompt.

# Write and publish a paper in Obsidian

## Create and edit

Run **Peerpedia: Create paper**, enter a new folder name within your vault and choose **Single file** or **Multiple chapters**. Create further Markdown files with Obsidian’s file explorer. Every visible Markdown file in the dedicated paper folder and its subfolders becomes a chapter, except the configured bibliography. Use unique filenames: the filename without `.md` is the local chapter title, and renaming it creates a new chapter identity. Numeric prefixes such as `01 Introduction.md` control natural reading order and remain part of the title. Keep unrelated notes outside the paper folder. A lone root `paper.md` remains a single-file manuscript. Use **Paper details** to edit authors, abstract, subjects and license in `paper.json`. YAML and JSON editing use Obsidian’s native source editor, autosave, search and undo. The plugin does not convert these files. Invalid drafts can be saved; preview and publication report their errors. The reference search waits for the active editor to save before reading entries.

`paper.json` stores paper metadata and the bibliography path; no chapter list is maintained. Old chapter-list configurations are not accepted. Keep `paper.json`, the Markdown files and bibliography together. An external editor may change these same files. Ordinary editing and external file changes use Obsidian’s handling; the plugin no longer captures a separate three-version draft for each external edit. Plugin writes still check unsaved buffers and file revisions, and preserve recovery records when interrupted. Use **Review and recover paper operations** to reveal the recovery folder in Finder; `journal.json` contains the original and proposed contents for interrupted writes. A stale revision or unsaved editor blocks a write before it starts; reload and compare again. No separate conflict archive is created for a rejected write. Indexed files refresh through Obsidian events. External JSON/YAML changes that Obsidian does not index refresh when you return to the app or run **Open paper preview** again; submissions always re-read and validate sources.

## Write and preview offline

Writing assistance automatically activates for Markdown files inside a paper folder (identified by `paper.json`). No separate folder/file rules are stored. Use Obsidian's **Source mode** for BananaMark completions, diagnostics and reference navigation. BananaMark supplies the language, highlighting, folding, indentation and formula editing. Its completion sources use CodeMirror’s native menu, filtering and snippet fields (including Tab between fields). Semantic diagnostics use BananaMark’s first reported error and CodeMirror’s underline/tooltip UI. The plugin supplies cross-chapter labels on demand. Reopen the completion menu after changing a definition in another chapter. Source navigation uses BananaMark’s declaration locations and opens bibliography definitions in the native YAML source editor; bibliography renaming updates source citations. The editor extensions are disabled in Live Preview and outside paper folders; the explicit definition-navigation command also works in a paper’s Live Preview editor. Run **Go to BananaMark reference definition** on a reference to jump to its source.

From a manuscript chapter, press **⌘P** and run **Peerpedia: Open paper preview**. Obsidian’s own reading mode does not render the complete BananaMark format. The book ribbon icon also opens the preview; the built-in **Outline** panel remains Obsidian’s heading navigator. The shared website renderer lays out the whole paper, including cross-chapter references, KaTeX, bibliography and TikZ. Scrolling in the preview keeps your source position. Use **Go to source** to open the displayed chapter in the linked editor. File changes follow Obsidian’s linked panes; cursor movement does not scroll the preview. The preview has no second chapter list; use Obsidian’s file explorer to choose chapters. The preview keeps its reading position when the same chapter is rendered again. On a render error the previous successful preview stays visible while you correct the manuscript. Preview supports up to 64 chapters, 1 MiB of combined manuscript and bibliography, and 32 diagrams of up to 32 KiB each. A render times out after 40 seconds.

## Import a public paper or check a revision

Run **Import paper from Peerpedia**. Choose the HTTPS site, paste its paper, snapshot or version reading link and enter a new destination folder under an existing parent. Paper links open the current accepted version. Version links let you work from the selected historical snapshot using the current v4 publication format. Retired protocol formats and old plugin state layouts are not supported. Reading a public paper requires no account. The selected HTTPS server is the authority for version hashes; the plugin checks response structure and resolved identities instead of independently reproducing the server’s canonical manifest hash. Submission receipts must still match the sent document, account, proposal and predecessor. The website derives published chapter titles from Markdown headings (or uses “Untitled chapter”); the plugin prepares these titles using the same parser without editing the source files. Local preview and filenames remain local choices.

Continue editing the same local files after import or publication. **Peerpedia: Versions and remote changes → Check remote version** reads the current accepted version and linked proposal status without rewriting local binding state. Opening, typing and local preview leave the site alone. **Compare accepted version** or **Compare open proposal** opens a comparison. Historical remote snapshots remain unchanged; comparison projects them into local filenames and identities, which the next submission uses. Apply case-only filename changes through Obsidian’s explorer before merging. Review the editable merge result alongside the remote document. Both sides use the same filename projection. A changed remote chapter title may produce a local rename when you explicitly confirm the merge; review filenames as well as text. The standard diff3 markers show local, base and remote text for conflicts. Resolve those markers by editing or using CodeMirror’s native arrows to adopt remote changes; native undo remains available. Unresolved markers block saving. It compares an editable YAML representation of the manuscript, including metadata and chapter contents; the result is written back to the existing Markdown and bibliography files. Conflict boundaries follow the library defaults. The merge base is the retained working snapshot or proposal snapshot; the client does not reconstruct remote history. If a suitable base is unavailable, the editor opens a manual comparison. **Confirm merge** checks local revisions and applies the displayed snapshot without another site request, so it also works offline. A later submission lets the server reject a stale base or proposal head. **Review and recover paper operations → Finish interrupted save** resumes imports, merges and ordinary plugin saves through the same file operation. It stops if any file or open editor has diverged from the saved before/after contents.

## Connect and submit

1. On the Peerpedia website, accept the publishing agreement and create a token with the permission you need. Initial publication requires permission to publish new papers. Proposals require proposal permission.
2. Run **Connect or disconnect a Peerpedia account**, enter the site's HTTPS origin, and use **Link...** to select or add the token through Obsidian’s native secret chooser. Select **Connect and verify account**. The notice shows the account and permissions. Plugin settings store only the site, username and secret name. Old credential references are not migrated. If secret storage is unavailable, retry when it is available. **Disconnect** unlinks the account; manage or delete the secret in Obsidian’s secret storage.
3. Run **Peerpedia: Publish or update paper**. The **Subjects** and **Licenses** links open the current server resources; the plugin keeps no catalog cache. Set manuscript metadata in **Paper details**. Revisions retain the existing paper license.
4. Choose the submission type and state your explanation and whether AI assisted you. **Publish a new paper** makes a public accepted paper. **Create a new proposal** submits a public revision for the corresponding author to consider. For your linked, open proposal, **Add a snapshot to the open proposal** is the default. You can choose a separate proposal.
5. Inspect the destination, account, explanation, AI choice, exact source and changes in the same form. Review the rendered manuscript in **Open paper preview**. **Confirm submission** validates and renders locally, then sends the displayed revision. If the manuscript changes, select **Reload manuscript**, review the refreshed source, then confirm again. The result links to the public snapshot.
6. After a website acceptance, use **Check remote version**, **Compare accepted version** and **Confirm merge**. Edits made since the accepted submission remain available in the local manuscript. A later submission can propose them.

If a connection drops after confirmation, run **Review and recover paper operations** and select **Resume submission**, or reopen **Publish or update paper**. **Retry saved submission** reuses the exact earlier submission, including its original content, even if you have edited the file since. A verified receipt can be finished offline with **Finish from saved receipt**. After a rate limit, wait and retry manually. For an expired token, reconnect the original site and username. Check the remote version and compare after a stale-version message.

The plugin stores its local binding and recovery data in each paper’s `.peerpedia-obsidian/`. The current binding uses schema 2: one current record containing the working base and the latest retained proposal snapshot, with a checksum over the whole cached binding. There is no binding history chain or migration from old layouts. File operations use `write-pending.json` plus a recovery record; old import/merge journals are not migrated. Submissions use one schema-4 `submit-pending.json` with a checksum over its frozen request, attempt state and verified receipt; completed records are archived together. Older layouts are not migrated. A damaged pending record is rejected; restore its original backup before resuming. A paper allows only one plugin operation at a time, while ordinary native editing remains available. Back it up with the manuscript. The CLI uses separate state. Coordinate submissions if you work on the same paper with both clients. Website decisions, discussion and reviews remain on the website.

### Offline diagram engines

The Peerpedia preview and website use the same diagram renderers. Choose the
engine with the code fence language; nothing is downloaded while rendering.
Existing `tikz` blocks continue to use the TeX engine.

````markdown
```typst
#set text(size: 12pt)
$ integral_0^1 x^2 dif x = 1/3 $
```

```cetz
circle((0, 0), radius: 1)
line((0, 0), (1, 0), mark: (end: ">"))
content((0.5, 0.2), $r$)
```

```tikzkit
\begin{tikzpicture}
  \draw (0,0) circle (1);
  \node at (0,0) {$r$};
\end{tikzpicture}
```
````

`typst` accepts a complete Typst snippet with an automatically sized page and a
2 pt margin. `cetz` supplies the CeTZ canvas and imports `draw`, so write drawing
statements directly without `#canvas` or leading `#` commands. For a complete
CeTZ document, use `typst` and import `"@preview/cetz:0.4.2"` explicitly.

The offline package includes CeTZ 0.4.2, its oxifmt 1.0.0 dependency, and New
Computer Modern text and math fonts. Other packages, host files, system fonts
and remote resources are unavailable. Each block is independent. Typst/CeTZ
errors are reported by the Peerpedia preview. Completion candidates and insertion
behavior come from `bananamark-codemirror`; the plugin does not add Typst/CeTZ/TikZKit
completion rules. These engines remain available by typing their fence names.

`tikzkit` uses a JavaScript interpreter for supported TikZ syntax, with its own
offline fonts. It is not a full TeX implementation and can differ visually from
`tikz`. Unsupported commands report an error; change the fence to `tikz` when
full TeX compatibility is needed. Engines are never substituted automatically.

All engines share the limit of 32 diagrams per paper and 32 KiB of source per
diagram. New-engine SVG output is limited to 8 MiB. Compilers start on demand,
reuse workers and compiled graphics, and stop idle workers after 30 seconds.

New-engine workers are also recycled after 128 compilation attempts to bound
long-session compiler memoization. Successful SVG caches survive this recycle.
