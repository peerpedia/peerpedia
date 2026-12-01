# Minimal Peerpedia client

Use the command palette. There is no persistent Peerpedia management panel.
The website owns publication, proposals, review, discussion and history.

- **Create paper** creates a new folder with `paper.json` and `paper.md`.
- Use Obsidian's explorer and Markdown editor for chapters, filenames and saving.
  Filenames identify chapters; renaming a file removes the old chapter identity
  and creates a new one. Reading order uses natural filename order. No chapter
  list or stable-ID registry is written to disk.
- **Edit paper JSON** and **Edit bibliography YAML** open the existing source in
  Obsidian's native editor. Bibliography paths must end in `.yaml` or `.yml`;
  YAML format, comments and content are not converted.
  A missing bibliography association creates `references.yaml` and adds its path
  to `paper.json`. Citation renaming and cross-file rewriting are not provided.
- **Open paper preview** opens a linked native pane. All preview computation,
  including diagrams, runs locally. Editing and preview make no website calls.
  BananaMark supplies its source-editor behavior directly; there is no separate
  cross-file label index, writing worker or custom reference navigation system.
- **Connect account** selects a token in Obsidian's Secret Storage. Plugin data
  stores the secret's name, not the token itself.
- **Download paper** fetches the accepted version into a new folder. Historical
  snapshots and proposals are managed on the website.
- **Publish or update paper** freezes the saved manuscript, lets you review its
  exact source and disclosure, then submits after confirmation. Each update
  creates a new proposal against the accepted base. Existing proposals are
  managed on the website; the plugin does not append to them.
- **Merge accepted version** fetches the immutable base and current accepted
  version on demand. node-diff3 automatically combines independent changes.
  Review the editable result on the left; the right shows the remote version.
  CodeMirror supports adopting chunks and undo. Resolve all conflict markers and
  confirm to write. Unsaved editors and changed local files block replacement.

The existing website derives published chapter titles from Markdown headings.
Publishing does not rewrite local filenames or Markdown. Downloads project those
remote titles into filenames; an explicitly confirmed merge may therefore rename
files. Review filenames as well as content in the merge result.

## Small local state and failure behavior

Plugin data records only the site, paper ID and accepted base submission ID for
its folder. It stores no manuscript snapshots, submission journal or history.
Keep a retry dialog open after uncertain delivery: retry reuses the exact request
and idempotency key. Closing it or restarting discards that request; check the
website before creating another submission. Later local edits are not included
in the already frozen request.

Multi-file saves use Obsidian's file API and trash. They are not an atomic folder
transaction. A disk failure or external edit during saving can leave a partial
result; inspect the files and use Obsidian's recovery/trash or your backup. There
is no plugin recovery journal or cross-restart resume mechanism. Moving a paper
folder requires downloading it again to establish the association at the new
path. Old plugin state is not migrated.

This rewrite is local and unpublished. Website code and deployment are outside
its scope.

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
