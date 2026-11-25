"""Compare real disk observation and edit-to-preview latency in a disposable offline host."""

import json
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
import time
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
app, package, evidence = (Path(arg).resolve() for arg in sys.argv[1:])
evidence.mkdir(parents=True, exist_ok=True)
base = runpy.run_path(str(root / 'obsidian/scripts/validate-offline-host.py'))
with TemporaryDirectory(prefix='peerpedia-observation-') as temporary:
    work = Path(temporary)
    vault, profile = work / 'vault', work / 'profile'
    base['prepare'](vault, profile, package, root / 'obsidian/tests/fixtures/render-paper.json')
    with sync_playwright() as pw, base['isolated_host'](app, profile, work / 'home', evidence / 'host.log') as address:
        context = pw.chromium.connect_over_cdp(address).contexts[0]
        page = None
        for _ in range(100):
            page = next((p for p in context.pages if p.url.endswith('/index.html')), None)
            if page:
                break
            time.sleep(.15)
        assert page
        page.set_default_timeout(45000)
        page.wait_for_function('window.app?.workspace?.layoutReady')
        requests = base['offline'](page, context, package)
        trust = page.get_by_role('button', name='Trust author and enable plugins')
        if trust.is_visible(): trust.click()
        page.evaluate('''/** @returns {Promise<void>} */ async () => {
          await app.plugins.loadManifests(); await app.plugins.enablePluginAndSave('peerpedia');
          const plugin = app.plugins.getPlugin('peerpedia');
          const prototype = Object.getPrototypeOf(plugin.projectStore), original = prototype.read;
          window.diskReads = 0;
          prototype.read = /** @param {string} root @returns {Promise<object>} */ function(root) { window.diskReads++; return original.call(this, root); };
        }''')
        page.evaluate('''/** @param {string} root @returns {Promise<void>} */ root => app.plugins.getPlugin('peerpedia').updateWritingScope({folders:{[root]:true},files:{}})''', base['PROJECT'])
        base['open_source'](page, f"{base['PROJECT']}/intro.md")
        page.evaluate("app.commands.executeCommandById('peerpedia:manage-paper')")
        page.evaluate("app.commands.executeCommandById('peerpedia:preview-paper')")
        page.locator('.peerpedia-preview [role=status]').get_by_text('Preview updated',exact=True).wait_for()
        time.sleep(.5)
        opened = page.evaluate('diskReads')
        results = []
        for i in range(5):
            page.evaluate('diskReads = 0')
            target = vault / base['PROJECT'] / 'proof.md'
            target.write_text(target.read_text() + f'\nExternal sample {i}.\n')
            time.sleep(.5)
            results.append({'externalReads':page.evaluate('diskReads')})
        timings = page.evaluate('''/** @returns {Promise<number[]>} */ async () => {
          const times = [], preview = app.workspace.getLeavesOfType('peerpedia-paper-preview')[0].view;
          for (let i = 0; i < 5; i++) {
            const old = preview.controller.state().renderedRevision, start = performance.now();
            sourceLeaf.view.editor.setValue(sourceLeaf.view.editor.getValue() + '\\nLocal sample ' + i + '.\\n');
            await new Promise(/** @param {()=>void} resolve @param {(error:Error)=>void} reject @returns {void} */ (resolve, reject) => {
              const timer = setInterval(/** @returns {void} */ () => {
                const state = preview.controller.state();
                if (performance.now() - start > 10000) { clearInterval(timer); reject(new Error('Preview timed out')); return; }
                if (!state.busy && state.renderedRevision !== old && preview.status.textContent === 'Preview updated') { clearInterval(timer); resolve(); }
              }, 5);
            });
            times.push(performance.now() - start);
          }
          return times;
        }''')
        page.evaluate("app.plugins.disablePlugin('peerpedia')")
        assert not requests
        result = {'initialReads':opened,'externalChanges':results,'editToPreviewMs':timings,'offline':True}
        (evidence / 'results.json').write_text(json.dumps(result,indent=2))
        print(json.dumps(result,indent=2),flush=True)
