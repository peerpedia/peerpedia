# Minimal Obsidian client

Approved scope: only obsidian/, no website changes, deployment, push or release.
Normal Prettier 80-column runtime source, declarations and CSS plus the existing
30 shared adaptation lines must total at most 3000. Do not relocate runtime logic.

## Design

Obsidian owns file indexing, editing, saves, folders and trash. Paper JSON and
bibliography YAML formats stay unchanged; bibliography filenames are .yaml/.yml. Filenames identify chapters. Render
locally with the existing renderer. BananaMark supplies writing features directly.
Metadata and bibliography use simple source editing, without rename/manager UI.

The plugin records only site, paper and immutable version IDs in plugin data.
Remote snapshots are fetched when needed. Publish or update uses the existing
website protocol and an in-memory frozen request with an idempotency key.
Merge uses node-diff3 and CodeMirror, with explicit review and stale-local checks.
No persistent snapshot cache, write/submit journal, recovery state machine or
history browser. An interrupted multi-file write may require native file recovery;
there is no cross-restart request resumption. Existing local state is not migrated.

### Task 1: Native files and minimal association
Interfaces: ProjectSnapshot, FileChange, VaultProjectStore; plugin data stores Link.
Add failing tests for native saves, stale/unsaved buffers, new-folder import and
minimal association; run focused tests (Expected: failures for removed machinery).
Implement native store and operation-scoped remote fetch; remove journals/recovery.
Run focused tests (Expected: pass).

### Task 2: Editing, preview and remote commands
Interfaces: Task 1 snapshots/store/Link; renderer RenderRequest; existing API.
Add behavior tests for frozen submission, current-version fetching and automatic
merge. Run tests (Expected: failures). Implement minimal commands, native writing
adaptation and review dialogs. Remove manager, cross-file rewriting and history UI.
Run focused tests and typecheck (Expected: pass).

### Task 3: Verification and readability budget
Interfaces: Tasks 1–2 assembled plugin and unchanged website protocol.
Run formatter and enforce physical lines including blanks/comments (Expected:
<=3000 including shared charge). Update retired-contract tests and documentation.
Run full plugin suite, types, build, frozen-site journey and isolated native host
checks (Expected: pass). Get one fresh final code review and fix findings.
Do not publish. Report exact counts and material limitations.
