# Minimal client results (unpublished)

Only obsidian/ changed. No website source, deployment, server build, push or
release operation was performed. Work remains on codex/obsidian-minimal-client.

## Readable source accounting

Prettier 80-column runtime source, declarations and CSS: 2932 physical lines,
including blanks and comments. Add the previously charged 30 unchanged shared
adaptation lines: 2962 total. The same accounting at the starting commit was
5583 after normal formatting: reduction 2621. No runtime implementation was moved
outside the plugin. npm run check:size enforces formatting and the budget and
runs in the regular test suite. Upstream packages and test/build tooling are
separate from this runtime-source measure.

## Final behavior

Native Obsidian files/editor, native YAML/JSON source editing, direct BananaMark
writing extension, local offline renderer, accepted-paper download, frozen
publish/new-proposal submission, and on-demand automatic three-way merge.
Bibliography paths are YAML (.yaml/.yml), never Markdown. Existing YAML content
is not converted. The site/paper/base ID are the only saved paper association.

## Explicit tradeoffs

- No persistent local snapshots, submission/write journal, rollback manager or
  restart resume. A partial multi-file failure requires native recovery/backup;
  closing an uncertain request loses its retry key, so check the website first.
- Updates create new proposals; append/history/historical downloads remain on the
  website. Old plugin state is not migrated. Re-download to establish association.
- Downloads and reviewed merges use website heading titles as filenames; mere
  publication never renames local files. No separate chapter identity registry.

## Evidence

- Full plugin suite: 99 passed, 2 opt-in cases skipped; 29 test files passed.
- Separate unchanged-site Django/PostgreSQL journey: passed against a local
  archive of a7924af4bebfb435e9465a2f3f4d7abedf8f0d6e.
- Typecheck, explicit parameter/return annotations and source budget: passed.
- Fresh disposable package: .preview/obsidian-minimal-reviewed/peerpedia.
- Isolated Obsidian: offline TikZ/Typst/CeTZ/TikZKit and embedded fonts, native
  YAML/JSON autosave, source/preview linkage, no local-edit network calls,
  upstream snippets/TeX/current-page references and undo, native guarded files,
  secret storage, frozen submission retry, conflict adoption/undo/save.
- Fresh independent reviewer identified bibliography/chapter path collision,
  host-native path separators and inherited folder-name associations. The user
  clarified YAML-only references, eliminating the collision state at config
  parsing. The remaining two issues were reproduced and fixed with regression
  tests. No minor findings remain deferred.

No package was installed into a personal vault or published.
