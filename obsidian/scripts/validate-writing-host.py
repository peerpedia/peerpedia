"""Exercise BananaMark's native editor extensions in a throwaway Obsidian vault."""
from __future__ import annotations
import runpy
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import ConsoleMessage, Error, Page, sync_playwright

root = Path(__file__).resolve().parents[2]
base = runpy.run_path(str(root / "obsidian/scripts/validate-offline-host.py"))


def set_source(page: Page, marked: str) -> None:
    page.evaluate("""/** @param {{text:string, offset:number}} input @returns {void} */ input => {
        const editor = sourceLeaf.view.editor;
        editor.setValue(input.text);
        editor.setCursor(editor.offsetToPos(input.offset));
        editor.focus();
    }""", {"text": marked.replace("▮", ""), "offset": marked.index("▮")})


def check(page: Page, evidence: Path) -> None:
    for marked, label, expected in [
        (":::th▮", "::: theorem", "::: theorem\n\n:::"),
        ("$\\fr▮$", "\\frac", "$\\frac{}{}$"),
        ("$$\n\\begin{ali▮}\nx\n\\end{ali}\n$$", "\\begin{aligned}",
         "$$\n\\begin{aligned}\nx\n\\end{aligned}\n$$"),
        ("# Native {@native}\n\nSee @nat▮", "native", "# Native {@native}\n\nSee @native"),
        ("<la▮", "lang", "<lang ></lang>"),
    ]:
        set_source(page, marked)
        page.keyboard.press("Control+Space")
        choice = page.locator(".cm-tooltip-autocomplete").get_by_text(label, exact=True)
        choice.wait_for()
        page.wait_for_timeout(100)
        choice.click()
        actual = page.evaluate("sourceLeaf.view.editor.getValue()")
        print("APPLY", repr(label), repr(actual), flush=True)
        assert actual == expected, (label, expected, actual)
        page.keyboard.press("Escape")
        page.keyboard.press("Meta+z")
        assert page.evaluate("sourceLeaf.view.editor.getValue()") == marked.replace("▮", "")
    page.screenshot(path=evidence / "upstream-writing.png")
    print("PASS direct BananaMark snippets, local references, TeX and native undo", flush=True)


if __name__ == "__main__":
    app, package, evidence = (Path(arg).resolve() for arg in sys.argv[1:])
    evidence.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="peerpedia-writing-") as temporary:
        folder = Path(temporary)
        vault, profile = folder / "vault", folder / "profile"
        base["prepare"](vault, profile, package, root / "obsidian/tests/fixtures/render-paper.json")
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
