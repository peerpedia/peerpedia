"""Isolated Obsidian, synthetic loopback TLS, synthetic account in native secret storage."""

from __future__ import annotations
from copy import deepcopy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import json
import runpy
import socket
import ssl
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from threading import Thread
from typing import Any
from uuid import UUID, uuid4
from playwright.sync_api import Page, Locator, BrowserContext, sync_playwright

root = Path(__file__).resolve().parents[2]
app, package, evidence = (Path(arg).resolve() for arg in sys.argv[1:])
evidence.mkdir(parents=True, exist_ok=True)
base = runpy.run_path(str(root / "obsidian/scripts/validate-offline-host.py"))
raw = json.loads((root / "tests/fixtures/publication-protocol/v4.json").read_text())
requests: list[str] = []
posts: list[tuple[str, bytes]] = []
commits: dict[str, tuple[bytes, dict[str, Any]]] = {}
token = "synthetic-host-only-593c83"
username = "isolated-writer"
proposal_owner = username
proposal_status = "pending"
accepted: dict[str, Any] | None = None


def digest(source: str) -> str:
    return hashlib.sha256(source.encode()).hexdigest()


def receipt(payload: dict[str, Any], ordinal: int) -> dict[str, Any]:
    row = deepcopy(raw)
    m = row["manifest"]
    m["submission_id"] = str(UUID(int=ordinal))
    if payload["paper_id"]:
        row.update(status="pending", pull_request=dict(id=str(UUID(int=99)), snapshot=ordinal - 1))
    for key in (
        "title",
        "authors",
        "abstract",
        "explanation",
        "primary_category",
        "secondary_categories",
        "license",
        "base_hash",
    ):
        m[key] = payload[key]
    m.update(
        contributor_name=username,
        markdown_sha256=digest(payload["markdown"]),
        bibliography_sha256=digest(payload["bibliography"]),
        chapters=[
            dict(id=c["id"], title=c["title"], markdown_sha256=digest(c["markdown"]))
            for c in payload["chapters"]
        ],
    )
    row.update(
        chapters=payload["chapters"],
        markdown=payload["markdown"],
        bibliography=payload["bibliography"],
        ai_assisted=payload["ai_assisted"],
    )
    row["hash"] = digest(json.dumps(m, sort_keys=True, ensure_ascii=False, separators=(",", ":")))
    row["snapshot_identifier"] = "240229." + row["hash"][:12]
    return row


class Handler(BaseHTTPRequestHandler):
    def log_message(self: Handler, format: str, *args: object) -> None:
        pass

    def reply(self: Handler, value: dict[str, Any], status: int = 200) -> None:
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self: Handler) -> None:
        requests.append(self.path)
        if self.path == "/api/v1/me/":
            if self.headers.get("Authorization") != "Bearer " + token:
                self.reply({"detail": "raw fixture request data"}, 401)
                return
            self.reply(
                dict(
                    username=username,
                    expires_at="2099-01-01T00:00:00Z",
                    scopes=["publish", "propose"],
                    agreement=dict(url="/agreement/", version="1", accepted=True),
                )
            )
        elif self.path == "/api/v1/licenses/":
            self.reply(dict(licenses=[dict(code="CC-BY-4.0", label="CC BY 4.0", url="/license/")]))
        elif self.path == "/api/v1/categories/":
            self.reply(dict(categories=[dict(code="math.AG", name="Algebraic Geometry")]))
        elif self.path == f"/api/v1/papers/{raw['manifest']['paper_id']}/" and commits:
            current = accepted or next(iter(commits.values()))[1]
            self.reply(
                dict(
                    paper_id=current["manifest"]["paper_id"],
                    paper_identifier=current["paper_identifier"],
                    current=current,
                )
            )
        elif self.path.endswith("/prs/"):
            last = list(commits.values())[-1][1]
            pr = last["pull_request"]
            self.reply(
                dict(
                    paper_id=raw["manifest"]["paper_id"],
                    next=None,
                    prs=[
                        dict(
                            id=pr["id"],
                            head_id=last["manifest"]["submission_id"],
                            head_hash=last["hash"],
                            contributor=proposal_owner,
                            status=proposal_status,
                        )
                    ]
                    if pr
                    else [],
                )
            )
        elif self.path.startswith("/api/v1/submissions/"):
            for _, row in commits.values():
                if self.path == f"/api/v1/submissions/{row['manifest']['submission_id']}/":
                    self.reply(row)
                    return
            self.reply({}, 404)
        else:
            self.reply({}, 500)

    def do_POST(self: Handler) -> None:
        assert (
            self.path == "/api/v1/push/" and self.headers.get("Authorization") == "Bearer " + token
        )
        body = self.rfile.read(int(self.headers["Content-Length"]))
        posts.append((self.headers["Idempotency-Key"], body))
        key = posts[-1][0]
        replay = key in commits
        if not replay:
            payload = json.loads(body)
            if payload.get("expected_head"):
                previous = list(commits.values())[-1][1]
                assert previous["hash"] == payload["expected_head"]
                previous["status"] = "superseded"
            commits[key] = (body, receipt(payload, len(commits) + 1))
        assert commits[key][0] == body
        if len(posts) == 1:
            self.connection.shutdown(socket.SHUT_RDWR)
            self.connection.close()
        else:
            self.reply(commits[key][1], 200 if replay else 201)


def modal(context: BrowserContext, title: str) -> Locator:
    for _ in range(130):
        for page in context.pages:
            form = page.locator(".modal").filter(has_text=title)
            if form.count() and form.is_visible():
                marker = "acceptance-" + uuid4().hex
                form.evaluate(
                    """/** @param {HTMLElement} el @param {string} marker @returns {void} */
                    (el,marker) => el.setAttribute('data-acceptance-modal',marker)""",
                    marker,
                )
                return page.locator(f'[data-acceptance-modal="{marker}"]')
        time.sleep(0.1)
    raise AssertionError(
        str([(p.url, p.locator("body").inner_text()[-850:]) for p in context.pages])
    )


def command(page: Page, name: str) -> None:
    assert page.evaluate(
        "/** @param {string} id @returns {boolean} */ id => app.commands.executeCommandById(id)",
        "peerpedia:" + name,
    )


with tempfile.TemporaryDirectory(prefix="r5-host-") as tmp:
    work = Path(tmp)
    cert, key = work / "cert.pem", work / "key.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=127.0.0.1",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
            "-keyout",
            str(key),
            "-out",
            str(cert),
        ],
        check=True,
        capture_output=True,
    )
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(cert, key)
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    origin = f"https://127.0.0.1:{server.server_port}"
    Thread(target=server.serve_forever, daemon=True).start()
    vault, profile = work / "vault", work / "profile"
    fixture = work / "document.json"
    fixture.write_text(
        json.dumps(
            dict(
                title="Isolated host submission",
                authors="Test author",
                abstract="A synthetic paper.",
                primary_category="math.AG",
                secondary_categories=[],
                license="CC-BY-4.0",
                markdown="",
                chapters=[
                    dict(id="intro", title="Intro", markdown="# Intro\n\nOriginal text"),
                    dict(
                        id="proof",
                        title="Proof",
                        markdown="# Proof\n\n"
                        + r"$\frac{a}{b}$"
                        + "\n\n```math {@eq:diagram}\n"
                        + r"\begin{tikzcd} A\arrow[r] & B\end{tikzcd}"
                        + "\n```",
                    ),
                ],
                bibliography="",
            )
        )
    )
    base["prepare"](vault, profile, package, fixture)
    reserved_fixture = vault / "Reserved member"
    reserved_fixture.mkdir()
    (reserved_fixture / "paper.md").write_text("Reserved fixture source")
    (reserved_fixture / "paper.json").write_text(
        json.dumps(
            {
                "title": "Reserved fixture",
                "authors": "Fixture",
                "abstract": "Synthetic",
                "bibliography": "notes/.PeerPedia/refs.yaml",
            }
        )
    )
    with (
        sync_playwright() as pw,
        base["isolated_host"](
            app, profile, work / "home", evidence / "host-process.log"
        ) as address,
    ):
        browser = pw.chromium.connect_over_cdp(address)
        context = browser.contexts[0]
        for _ in range(130):
            pages = [p for p in context.pages if p.url.endswith("/index.html")]
            if pages:
                break
            time.sleep(0.15)
        page = pages[0]
        page.bring_to_front()
        page.set_default_timeout(15000)
        page.wait_for_function("window.app?.workspace?.layoutReady")
        assert Path(page.evaluate("app.vault.adapter.getBasePath()")).resolve() == vault.resolve()
        page.evaluate("window.r5Https = require('node:https').request")
        chrome = base["offline"](page, context, vault / base["PLUGIN"] / "renderer")
        page.evaluate(
            """/** @param {{origin:string, ca:string}} config @returns {void} */ config => {
          window.blockedSiteAttempts = 0;
          require('node:https').request = /** @param {URL|string|object} input @param {object|Function} optionsOrCallback @param {Function} callback @returns {object} */ (input,optionsOrCallback,callback) => {
            const objectInput = typeof input === 'object' && !(input instanceof URL);
            const options = objectInput ? input : (typeof optionsOrCallback === 'object' ? optionsOrCallback : {});
            const url = objectInput
              ? new URL((options.protocol || 'https:') + '//' + options.hostname + (options.port ? ':' + options.port : '') + (options.path || '/'))
              : new URL(input);
            if (url.origin!==config.origin) { window.blockedSiteAttempts++; throw new Error("off-origin"); }
            const listener = typeof optionsOrCallback === 'function' ? optionsOrCallback : callback;
            return window.r5Https(url,{...options,ca:config.ca},listener);
          };
        }""",
            dict(origin=origin, ca=cert.read_text()),
        )
        trust = page.get_by_role("button", name="Trust author and enable plugins")
        if trust.is_visible():
            trust.click()
        page.evaluate("""/** @returns {void} */ () => {
            app.secretStorage.setSecret('peerpedia-test', 'invalid-synthetic-token');
        }""")
        page.evaluate("app.plugins.enablePluginAndSave('peerpedia')")
        base["open_source"](page, base["PROJECT"] + "/intro.md")
        assert page.locator(".peerpedia-project-panel").count() == 0
        page.wait_for_function("!!app.commands.commands['peerpedia:submit-paper']")
        assert not requests
        command(page, "connect-account")
        form = modal(context, "Connect Peerpedia")
        form.get_by_label("Site URL").fill(origin)
        form.get_by_role("button", name="Link...", exact=True).click()
        chooser = modal(context, "Select secret")
        chooser.get_by_text("peerpedia-test", exact=True).click()
        chooser.get_by_role("button", name="Save", exact=True).click()
        form.get_by_role("button", name="Connect and verify account").click()
        form.get_by_role("alert").get_by_text(
            "The site request failed (HTTP 401).", exact=True
        ).wait_for()
        assert "raw fixture request data" not in form.inner_text()
        form.page.screenshot(path=str(evidence / "account-error.png"))
        page.evaluate("""/** @param {string} token @returns {void} */ token => {
            app.secretStorage.setSecret('peerpedia-test', token);
            window.originalGetSecret = app.secretStorage.getSecret.bind(app.secretStorage);
            app.secretStorage.getSecret = /** @returns {never} */ () => {throw new Error('Synthetic unavailable secret storage');};
        }""", token)
        form.get_by_role("button", name="Connect and verify account").click()
        form.get_by_role("alert").get_by_text("The operation could not be completed.", exact=True).wait_for()
        page.evaluate("void (app.secretStorage.getSecret = window.originalGetSecret)")
        form.get_by_role("button", name="Connect and verify account").click()
        try:
            form.wait_for(state="hidden")
        except Exception:
            print("Account dialog:", form.inner_text(), flush=True)
            raise
        settings = json.loads((vault / base["PLUGIN"] / "data.json").read_text())
        assert token not in json.dumps(settings)
        assert settings["connection"]["secret"] == "peerpedia-test"
        command(page, "connect-account")
        form = modal(context, "Peerpedia account")
        form.get_by_role("button", name="Verify connection").click()
        form.wait_for(state="hidden")
        page.screenshot(path=str(evidence / "account.png"))
        print("PASS native SecretComponent selection, storage failure and saved-secret reuse without plaintext settings")
        command(page, "preview-paper")
        base["open_source"](page, base["PROJECT"] + "/proof.md")
        frame = page.frame_locator(".peerpedia-preview iframe")
        equation = frame.locator(".katex-mathml").first
        equation.wait_for(state="attached")
        geometry = equation.evaluate("""/** @param {Element} node @returns {object} */ node => {
            const doc = node.ownerDocument, style = getComputedStyle(node);
            const tag = getComputedStyle(doc.querySelector('.bm-tikz-layout'));
            return {position:style.position, overflow:style.overflow,
              rule:getComputedStyle(doc.querySelector('.frac-line')).borderBottomWidth,
              grid:tag.gridTemplateColumns, svg:!!doc.querySelector('.bm-tikz-layout svg')};
        }""")
        assert geometry["position"] == "absolute" and geometry["overflow"] == "hidden", geometry
        assert (
            geometry["rule"] != "0px" and len(geometry["grid"].split()) == 3 and geometry["svg"]
        ), geometry
        page.locator(".peerpedia-preview iframe").screenshot(path=evidence / "preview-math.png")
        print("PASS themed preview fraction and tagged diagram", geometry, flush=True)
        base["open_source"](page, base["PROJECT"] + "/intro.md")
        command(page, "submit-paper")
        form = modal(context, "Publish or update paper")
        form.get_by_label("Explanation").fill("Host confirmation")
        form.get_by_label("AI assisted").check()
        form.get_by_role("button", name="Review frozen submission").click()
        frozen = form.get_by_label("Frozen source").input_value()
        assert "Original text" in frozen
        form.get_by_role("button", name="Confirm submission", exact=True).click()
        form.get_by_role("alert").filter(has_text="Unable to connect").wait_for()
        assert len(posts) == 1 and len(commits) == 1
        form.get_by_role("button", name="Confirm submission", exact=True).click()
        form.wait_for(state="hidden")
        assert len(posts) == 2 and posts[0] == posts[1] and len(commits) == 1
        settings = json.loads((vault / base["PLUGIN"] / "data.json").read_text())
        link = settings["links"][base["PROJECT"]]
        assert set(link) == {"origin", "paperId", "acceptedId"}
        assert token not in json.dumps(settings)
        assert not (vault / base["PROJECT"] / ".peerpedia-obsidian").exists()
        print("PASS frozen source, same-dialog idempotent retry and identifier-only association", flush=True)

        command(page, "import-paper")
        download = modal(context, "Download accepted paper")
        download.get_by_label("Paper link").fill(origin + "/papers/" + link["paperId"] + "/")
        download.get_by_label("New folder").fill("Downloaded")
        download.get_by_role("button", name="Download", exact=True).click()
        download.wait_for(state="hidden")
        path = "Downloaded/chapters/Intro.md"
        page.evaluate("""/** @param {string} path @returns {void} */ path => {
            window.sourceLeaf = app.workspace.getLeavesOfType('markdown').find(/** @param {{view:{file?:{path:string}}}} leaf @returns {boolean} */ leaf => leaf.view.file?.path === path);
        }""", path)
        base["open_source"](page, path)
        page.evaluate("""/** @param {string} path @returns {Promise<void>} */ async path => {
            const file = app.vault.getFileByPath(path);
            await app.vault.process(file, /** @returns {string} */ () => '# Intro\\n\\nLocal change');
        }""", path)
        page.wait_for_function("sourceLeaf.view.editor.getValue().includes('Local change')")
        payload = json.loads(posts[0][1])
        payload["chapters"][0]["markdown"] = "# Intro\n\nRemote change"
        payload["markdown"] = "\n\n".join(chapter["markdown"] for chapter in payload["chapters"])
        payload["base_hash"] = next(iter(commits.values()))[1]["hash"]
        accepted = receipt(payload, 99)
        commits["remote"] = (b"", accepted)
        command(page, "remote-versions")
        comparison = modal(context, "Merge accepted version")
        merge = comparison.locator(".cm-mergeView")
        editable = merge.locator(".cm-content[contenteditable=true]")
        comparison.page.screenshot(path=evidence / "merge-before.png")
        editable.filter(has_text="<<<<<<<").wait_for()
        comparison.get_by_role("button", name="Confirm merge", exact=True).click()
        comparison.get_by_role("alert").filter(has_text="Resolve all conflicts").wait_for()
        arrows = comparison.get_by_role("button", name="Revert this chunk", exact=True)
        arrows.first.click()
        assert "Local change" not in editable.inner_text()
        editable.click()
        comparison.page.keyboard.press("Meta+z")
        editable.filter(has_text="Local change").wait_for()
        for _ in range(10):
            comparison.page.wait_for_timeout(100)
            if not arrows.count():
                break
            arrows.first.click()
        assert "<<<<<<<" not in editable.inner_text()
        comparison.page.screenshot(path=evidence / "merge.png")
        comparison.get_by_role("button", name="Confirm merge", exact=True).click()
        comparison.wait_for(state="hidden")
        assert (vault / path).read_text() == "# Intro\n\nRemote change"
        print("PASS real CodeMirror conflict review, adoption, undo and confirmed native merge", flush=True)
        assert not chrome and page.evaluate("window.pluginNodeRequests === 0 && window.blockedSiteAttempts === 0")
    server.shutdown()
