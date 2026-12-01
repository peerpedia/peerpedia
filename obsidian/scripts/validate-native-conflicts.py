"""Run protected plugin writes, restart recovery and command-based UI regressions in a disposable vault."""

from __future__ import annotations

from contextlib import contextmanager
from importlib import import_module
from pathlib import Path
import signal
import sys
from tempfile import TemporaryDirectory
import time
from typing import Any, Iterator

from playwright.sync_api import Page, Playwright, sync_playwright

host = import_module("validate-offline-host")
PROJECT = host.PROJECT


@contextmanager
def window(
    playwright: Playwright, app: Path, profile: Path, vault: Path, scratch: Path, log: Path
) -> Iterator[Page]:
    (profile / "DevToolsActivePort").unlink(missing_ok=True)
    with host.isolated_host(app, profile, scratch, log) as address:
        ctx = playwright.chromium.connect_over_cdp(address).contexts[0]
        for _ in range(120):
            pages = [candidate for candidate in ctx.pages if candidate.url.endswith("index.html")]
            if pages:
                break
            time.sleep(0.1)
        page = pages[0]
        page.set_default_timeout(12000)
        page.wait_for_function("window.app?.workspace?.layoutReady")
        assert Path(page.evaluate("app.vault.adapter.getBasePath()")).resolve() == vault
        requests = host.offline(page, ctx, vault / host.PLUGIN / "renderer")
        trust = page.get_by_role("button", name="Trust author and enable plugins")
        if trust.is_visible():
            trust.click()
        # Keep menus in the disposable host DOM so the real menu actions are testable.
        page.evaluate("app.vault.setConfig('nativeMenus', false)")
        page.evaluate("app.plugins.enablePluginAndSave('peerpedia')")
        page.wait_for_function("!!app.plugins.getPlugin('peerpedia')?.projectStore")
        for auxiliary in ctx.pages:
            if auxiliary != page and auxiliary.url == "about:blank":
                auxiliary.close()
        page.bring_to_front()
        yield page
        assert not requests, requests



def main(app: Path, package: Path, fixture: Path, evidence: Path) -> None:
    evidence.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="ppf-") as scratch, sync_playwright() as playwright:
        root = Path(scratch).resolve()
        vault, profile = root / "独立 验收库", root / "profile"
        host.prepare(vault, profile, package, fixture)
        paper = vault / PROJECT
        original = (paper / "intro.md").read_text()
        with window(playwright, app, profile, vault, root / "home1", evidence / "native-write1.log") as page:
            host.open_source(page, PROJECT + "/intro.md")
            page.evaluate("""/** @returns {void} */ () => {
                const editor = sourceLeaf.view.editor;
                editor.focus();
                editor.setCursor({line:0, ch:0});
            }""")
            page.keyboard.insert_text("Unsaved native draft ")
            rejected = page.evaluate("""/** @param {string} root @returns {Promise<string>} */ async root => {
                const store = app.plugins.getPlugin('peerpedia').projectStore;
                const project = await store.read(root);
                const file = project.files.find(/** @param {{path:string}} file @returns {boolean} */ file => file.path === 'intro.md');
                try { await store.apply(root, project.revision, [{path:file.path, beforeDigest:file.digest, afterText:'Replacement'}]); }
                catch (error) { return String(error); }
                return 'unexpected write';
            }""", PROJECT)
            assert "unsaved" in rejected.lower(), rejected
            assert (paper / "intro.md").read_text() == original
            assert page.evaluate("sourceLeaf.view.editor.getValue().startsWith('Unsaved native draft ')")
            assert not (paper / ".peerpedia-obsidian/recovery").exists()
            page.evaluate("sourceLeaf.view.save()")
            print("PASS unsaved native draft rejects plugin writes without a separate conflict archive", flush=True)
            interrupted = page.evaluate("""/** @param {string} root @returns {Promise<string>} */ async root => {
                const store = app.plugins.getPlugin('peerpedia').projectStore;
                const project = await store.read(root);
                const process = app.vault.process.bind(app.vault);
                app.vault.process = /** @param {{path:string}} file @param {(text:string)=>string} fn @returns {Promise<string>} */ async (file, fn) => {
                    if (file.path === root + '/proof.md') throw new Error('Synthetic interrupted write');
                    return process(file, fn);
                };
                try {
                    const changes = ['intro.md', 'proof.md'].map(/** @param {string} path @returns {object} */ path => ({
                        path, beforeDigest:project.files.find(/** @param {{path:string}} file @returns {boolean} */ file => file.path === path).digest,
                        afterText:'Recovered ' + path,
                    }));
                    await store.apply(root, project.revision, changes);
                    return 'unexpected success';
                } catch (error) { return String(error); }
                finally { app.vault.process = process; }
            }""", PROJECT)
            assert "recovery" in interrupted.lower(), interrupted
            assert (paper / "intro.md").read_text() == "Recovered intro.md"
            assert (paper / "proof.md").read_text() != "Recovered proof.md"
            assert (paper / ".peerpedia-obsidian/write-pending.json").exists()
            print("PASS interrupted native write keeps the pending operation", flush=True)
        with window(playwright, app, profile, vault, root / "home2", evidence / "native-write2.log") as page:
            page.evaluate("""/** @param {string} root @returns {Promise<void>} */ async root => {
                await app.plugins.getPlugin('peerpedia').projectStore.recoverWrite(root);
            }""", PROJECT)
            assert (paper / "intro.md").read_text() == "Recovered intro.md"
            assert (paper / "proof.md").read_text() == "Recovered proof.md"
            assert not (paper / ".peerpedia-obsidian/write-pending.json").exists()
            assert len(list((paper / ".peerpedia-obsidian/recovery").glob("*/journal.json"))) == 1
            host.open_source(page, PROJECT + "/intro.md")
            page.evaluate("app.commands.executeCommandById('peerpedia:recover-paper')")
            page.locator(".modal").get_by_role("button", name="Open saved recovery files", exact=True).wait_for()
            print("PASS fresh native host resumes the partial write and exposes saved files", flush=True)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, host.exit_on_termination)
    main(*(Path(arg).resolve() for arg in sys.argv[1:]))
