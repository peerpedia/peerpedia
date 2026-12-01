# Minimal-client local acceptance

Run `npm --prefix obsidian test`, `typecheck`, `check:types`, and `check:size`.
The size command verifies Prettier 80-column output exactly and counts all physical
lines, including comments, blanks, declarations and CSS. It adds 30 existing
shared adaptation lines; test/build tooling and upstream packages are separate.
No runtime code was moved out of the plugin to satisfy the limit.

Build a fresh disposable package with `npm --prefix obsidian run package --
/absolute/new/output/peerpedia`. Packaging must not run concurrently with tests
that rebuild the shared theme.

`validate-offline-host.py APP PACKAGE FIXTURE EVIDENCE` creates a disposable vault
and profile. It verifies native linked panes, unchanged editor identity, native
YAML/JSON editing, autosave, offline diagrams/fonts, no HTTP(S), worker cleanup,
and native secret storage/file APIs. It never installs into a personal vault.

The rewrite intentionally retires tests for removed cross-file writing services,
reference renaming, snapshot journals and restart recovery. Native file
compare-and-set, stale revision, unsaved buffer and automatic merge tests remain.
