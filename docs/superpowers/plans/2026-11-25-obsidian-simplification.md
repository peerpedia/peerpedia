# Obsidian simplification

Approved scope: share paper validation, share disk observation, and consolidate remote orchestration. Keep 0.1.3, full offline support, English UI and existing native transaction protections. Do not publish. No new npm packages. Explicit parameter/return types for changed functions.

## Task 1: Shared validation
Move manuscript limits and diagram inspection into the existing renderer package. Precheck and renderer must cover TikZ, Typst, CeTZ and TikZKit, including mixed engines, UTF-8 sizes, captions and literal code examples. Preserve source paths in diagnostics. Add failing mixed-engine tests, implement, run project-format and renderer tests. Expected: green.

## Task 2: Shared disk observation
Use one VaultProjectStore across panel, preview and language services. Share per-root reads and snapshots and one vault listener set, release at last unsubscribe. Consumers receive completed snapshots rather than rereading. Keep per-editor draft overlays and fresh transactional reads. Add failing multi-subscriber/read-count tests and exercise error recovery, rename, unsubscribe and queued edits. Run complete Obsidian suite. Expected: green.

## Task 3: Controller reuse
Consolidate remote checks/catalog operations in existing controller, keeping UI rendering and actions in panels. Remove redundant orchestration, not just move lines. Run type/community checks, offline host, publication/conflict acceptance, and compare production line count and performance. Expected: green without UI changes.

## Review focus
Check early unsubscribe/root changes, events arriving during reads/writes, multiple editor drafts, malformed/deleted/restored configuration, cached renderer limits and native preconditions. Keep installed vaults, releases and version numbers unchanged.
