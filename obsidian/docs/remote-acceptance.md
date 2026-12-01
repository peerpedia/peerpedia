# Minimal-client remote acceptance

All tests use synthetic accounts and disposable databases/vaults. Nothing is
published to Peerpedia and no live website or server is changed.

`npm --prefix obsidian test -- tests/remote-journey.test.ts` covers publish,
lost-response retry with the same key, download, proposal, acceptance, independent
local/remote merge, resubmission and stale-base rejection. The explicit Django
variant runs with `npm --prefix obsidian run test:django`.

Set `PEERPEDIA_TEST_SITE_ROOT` to an isolated checkout to verify the unchanged
website protocol. This rewrite was checked against a local archive of
`a7924af4bebfb435e9465a2f3f4d7abedf8f0d6e`, with temporary PostgreSQL. No website
source changes are required. Chapter titles use the existing site's parser;
source bytes and local filenames are not rewritten on publication.

`validate-publication-host.py APP PACKAGE EVIDENCE` tests the actual packaged
plugin in a disposable Obsidian profile against synthetic loopback HTTPS. It
covers native secrets, frozen source confirmation, idempotent retry in the same
window, identifier-only persisted association, download, CodeMirror conflict
adoption/undo and confirmed native merge.

There is no restart recovery or append-to-proposal contract. Closing an uncertain
submission dialog loses its retry key; inspect the website before resubmitting.
Multi-file merge writes are not atomic and have no private recovery journal.
