"""Verify native guarded file operations in a disposable vault."""
from __future__ import annotations
import runpy
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import ConsoleMessage, Error, Page, sync_playwright

root = Path(__file__).resolve().parents[2]
base = runpy.run_path(str(root / "obsidian/scripts/validate-offline-host.py"))


def check(page: Page, evidence: Path) -> None:
    result = page.evaluate("""/** @param {string} root @returns {Promise<object>} */ async root => {
        const store = app.plugins.getPlugin('peerpedia').projectStore;
        const original = await store.read(root);
        const file = app.vault.getFileByPath(root+'/intro.md');
        const before = original.files.find(/** @param {{path:string}} f @returns {boolean} */ f => f.path === 'intro.md');
        await app.vault.process(file, /** @returns {string} */ () => '# External edit');
        let stale = false;
        try { await store.apply(root,original.revision,[{path:'intro.md',beforeDigest:before.digest,afterText:'overwrite'}]); }
        catch { stale = true; }
        const current = await store.read(root);
        const changed = current.files.find(/** @param {{path:string}} f @returns {boolean} */ f => f.path === 'intro.md');
        await store.apply(root,current.revision,[{path:'intro.md',beforeDigest:changed.digest,afterText:'# Native save'}]);
        let overwrite = false;
        try { await store.create(root,[]); } catch { overwrite = true; }
        let escape = false;
        try { await store.create('Invalid',[{path:'../escape.md',beforeDigest:null,afterText:'bad'}]); }
        catch { escape = true; }
        return {stale,overwrite,escape,text:await app.vault.read(file),journal:await app.vault.adapter.exists(root+'/.peerpedia-obsidian')};
    }""", base["PROJECT"])
    assert result == {"stale": True, "overwrite": True, "escape": True, "text": "# Native save", "journal": False}, result
    print("PASS native guarded writes, new-folder imports and no private recovery journal", flush=True)


if __name__ == "__main__":
    app, package, fixture, evidence = (Path(arg).resolve() for arg in sys.argv[1:])
    evidence.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="peerpedia-writing-") as temporary:
        folder = Path(temporary)
        vault, profile = folder / "vault", folder / "profile"
        base["prepare"](vault, profile, package, fixture)
        with base["isolated_host"](app, profile, folder / "home", evidence / "host-process.log") as address:
            with sync_playwright() as playwright:
                browser = playwright.chromium.connect_over_cdp(address)
                context = browser.contexts[0]
                page = context.pages[0]
                page.set_default_timeout(15000)
                page.bring_to_front()
                page.wait_for_function("window.app?.workspace?.layoutReady")
                errors: list[str] = []
                def remember(error: Error) -> None:
                    errors.append(str(error))
                page.on("pageerror", remember)
                def console_message(message: ConsoleMessage) -> None:
                    if message.type in ("warning", "error"):
                        with (evidence / "console.log").open("a") as log:
                            log.write(message.text + "\n")
                page.on("console", console_message)
                trust = page.get_by_role("button", name="Trust author and enable plugins")
                if trust.is_visible():
                    trust.click()
                    trust.wait_for(state="hidden")
                page.evaluate("""/** @param {string} folder @returns {Promise<void>} */ async folder => {
                    await app.plugins.loadManifests();
                    await app.plugins.enablePluginAndSave('peerpedia');
                }""", base["PROJECT"])
                base["open_source"](page, base["PROJECT"] + "/intro.md")
                page.locator(".peerpedia-writing").wait_for()
                try:
                    check(page, evidence)
                    assert not errors, errors
                finally:
                    page.screenshot(path=evidence / "writing.png")
                    (evidence / "errors.txt").write_text("\n".join(str(error) for error in errors))
