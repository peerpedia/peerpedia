# Obsidian shared validation and disk observation

Version remains 0.1.3. No publication, deployment, installed-plugin replacement or user-vault changes were performed. The exact candidate is `.preview/simplification/final/peerpedia`.

## Changes

- Existing renderer package now owns manuscript byte/chapter limits and four-engine diagram inspection. Local precheck and rendering share these rules. Rendered placeholders retain a second limit check because rendered expansion can differ from source. TikZ caption handling and literal code examples remain supported.
- Directory panel, preview and language service receive the same completed disk snapshot from one `VaultProjectStore`. Active papers share one filesystem watcher and one set of Vault file events. Each root has its own read queue; the final subscriber releases its state. Unsaved editor buffers remain per view.
- `read`, transaction preconditions, submission review and descriptor-pinned writes remain fresh. A UI snapshot is never the authority for saving. Cancellation is checked before each delivered event, including a retained baseline; write-time read errors wait for the completed write.
- Existing remote controller returns the checked binding version together with its remote observation. Recovery UI is reused directly by both the panel and native-conflict notification. Existing initialization/event wiring remains in `main.ts`; no new packages were created.

## Real host measurements

Obsidian 1.15.1, isolated disposable offline profiles on the same Mac. Each run opened the manuscript directory panel, native editor/language service and preview. Five external edits and five editor edits were sampled. Instrumentation wraps the actual project-store read method; preview latency ends at a changed rendered revision and `Preview updated`, polled every 5 ms. Neither run contacts an account.

| Measurement | Previous package | Final candidate |
| --- | ---: | ---: |
| Complete reads during opening | 15 | 7 |
| Complete reads per external edit, five samples | 6, 6, 6, 6, 6 | 1, 1, 1, 1, 1 |
| Median editor edit → preview | 328.0 ms | 327.3 ms |
| Editor edit → preview range | 323.4–334.3 ms | 319.3–337.4 ms |
| `main.js` bytes | 38,500,446 | 38,503,808 |

The measured improvement is fewer repeated reads. These samples do **not** establish a meaningful end-to-end latency improvement. There was no new memory benchmark. The complete offline runtime is retained; bundle size changed by +3,362 bytes.

Previous `main.js` SHA-256: `af8451d06b14be4df277f573cd3875037e356e6395ba4959595b64b0851cb361`.
Final `main.js` SHA-256: `ee3806f3bfb147ffc1c3221b5fa953b49e07b23a32229ceb6971024589e17823`.

Reproduce with `obsidian/bench/observation.py` as documented in the benchmark README. Raw evidence: `.preview/simplification/before/results.json` and `.preview/simplification/final-measure/results.json`.

## Code accounting

Same physical-line metric as the baseline, including comments and blank lines, excluding tests/build scripts/benchmarks/dependencies/shared packages:

| Plugin production scope | Before | After |
| --- | ---: | ---: |
| `obsidian/src` TypeScript excluding declarations | 8,748 | 8,700 |
| Complete plugin production code (81 files: src, renderer, declarations, native C, CSS) | 9,404 | 9,356 |

The plugin itself removes **48 net lines**. This is not a repository-wide line reduction: shared validation plus its declarations adds 157 lines and renderer core adds 20 net lines, for +129 production lines across the changed plugin/shared-renderer scopes. Part of the plugin decrease is code moved into shared validation; the substantive simplification is removing duplicate reads, observer instances and UI-level remote rereads. Tests and the reusable host benchmark are counted separately.

## Verification

- Obsidian suite: 283 passed, 2 existing opt-in tests skipped.
- Shared renderer: 17 passed. Django diagram-engine/Help tests: 6 passed.
- Obsidian TypeScript and explicit-type lint passed; shared validation also passed TypeScript `checkJs`.
- Community check: 0 errors, 35 pre-existing warnings. Version/license check remains 0.1.3.
- Independent final source review identified fence-token, write-time error and unsubscribe boundary issues. Each has a regression observed failing before the fix and passing afterward; no remaining review findings.
- Exact final three-file package: offline TikZ, Typst, CeTZ, TikZKit, embedded fonts, cross-chapter links, bibliography editing and unloading passed in a fresh real Obsidian host, with no HTTP(S) requests.
- Exact final package native-conflict host: both chapters retain before/editor/external versions after restart; clean external changes, CRLF and ordinary autosave create no spurious recovery records; malformed and nested projects remain actionable.
- Exact final package publication host against a synthetic local server: revised source requires reconfirmation, retry is idempotent, later editor changes survive, custom paths and missing members remain actionable, proposal comparisons/import/manual checks and native completion/undo pass. No production submission was made.

Native and publication evidence: `.preview/simplification/final-conflicts/` and `.preview/simplification/final-publication/`; offline evidence: `.preview/simplification/final-offline/`.
