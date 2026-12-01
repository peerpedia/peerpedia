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
            current = next(iter(commits.values()))[1]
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
        assert page.evaluate("!!app.commands.commands['peerpedia:submit-paper']")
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
        form = modal(context, "Publish a version")
        form.get_by_label("Explanation").fill("Host confirmation")
        form.get_by_label("AI assisted").check()
        confirm = form.get_by_role("button", name="Confirm submission", exact=True)
        confirm.or_(form.get_by_role("alert")).wait_for(timeout=50_000)
        assert confirm.is_visible(), form.inner_text()
        assert form.locator("iframe").count() == 0
        assert "Original text" in (form.locator("pre").text_content() or ""), form.locator("pre").text_content()
        manuscript = vault / base["PROJECT"] / "intro.md"

        def edit(body: str) -> None:
            page.evaluate(
                "/** @param {string} s @returns {void} */ s => window.sourceLeaf.view.editor.setValue(s)",
                body,
            )
            for _ in range(120):
                if manuscript.read_text() == body:
                    return
                time.sleep(0.1)
            raise AssertionError("autosave")

        edit("# Intro\n\nConfirmed host edit")
        assert "Original text" in (form.locator("pre").text_content() or ""), form.locator("pre").text_content()
        confirm.click()
        form.get_by_text("The manuscript changed.", exact=False).wait_for()
        assert not posts
        form.get_by_role("button", name="Reload manuscript", exact=True).click()
        confirm.wait_for()
        assert "Confirmed host edit" in (form.locator("pre").text_content() or ""), form.locator("pre").text_content()
        form.page.screenshot(path=str(evidence / "confirm.png"))
        confirm.click()
        form.get_by_role("alert").wait_for()
        assert len(posts) == 1 and len(commits) == 1
        first = json.loads(posts[0][1])
        assert "Confirmed host edit" in first["markdown"] and first["ai_assisted"]
        form.page.keyboard.press("Escape")
        edit("# Intro\n\nUnsubmitted later edit")
        command(page, "submit-paper")
        form = modal(context, "Publish a version")
        form.get_by_role("button", name="Retry saved submission").wait_for()
        assert "Unsubmitted later edit" not in form.inner_text()
        form.page.screenshot(path=str(evidence / "retry.png"))
        form.get_by_role("button", name="Retry saved submission").click()
        form.get_by_text("The site confirmed your submission.", exact=False).wait_for()
        assert (
            len(commits) == 1
            and len(posts) == 2
            and posts[0] == posts[1]
            and "Unsubmitted later edit" in manuscript.read_text()
        )
        state = manuscript.parent / ".peerpedia-obsidian"
        record = json.loads((state / "binding.json").read_text())["binding"]
        assert (
            record["origin"] == origin
            and record["acceptedBase"]["hash"] == receipt(first, 1)["hash"]
        )
        assert not (state / "submit-pending.json").exists()
        assert all(token.encode() not in f.read_bytes() for f in state.rglob("*") if f.is_file())
        assert not chrome and page.evaluate(
            "window.pluginNodeRequests === 0 && window.blockedSiteAttempts === 0"
        )
        print(
            "PASS Obsidian submit + changed revision requires a second confirmation; 2 identical POSTs, 1 snapshot; native later edit retained"
        )
        print(
            "GET",
            requests,
            "POST digest",
            digest(posts[0][1].decode()),
            "render starts",
            page.evaluate("window.packageRendererStarts"),
        )
        form.page.keyboard.press("Escape")
        retained_edit = manuscript.read_text()

        edit(retained_edit)
        for intent in ("Create a new proposal", "Add a snapshot to the open proposal"):
            command(page, "submit-paper")
            form = modal(context, "Publish a version")
            select = form.get_by_label("Submission type")
            select.wait_for()
            assert select.locator("option:checked").inner_text() == intent
            if intent == "Create a new proposal":
                post_count = len(posts)
                form.get_by_role("button", name="Confirm submission").click()
                form.get_by_role("alert").filter(has_text="Enter an explanation").wait_for()
                assert len(posts) == post_count
            form.get_by_label("Explanation").fill(intent)
            confirm = form.get_by_role("button", name="Confirm submission", exact=True)
            confirm.wait_for()
            text = form.text_content() or ""
            assert token not in text and not any(key in text for key, _ in posts)
            assert not any(
                field in text for field in ("payloadJson", "base_hash", "expected_head", "paper_id")
            )
            if intent == "Create a new proposal":
                confirm.click()
                form.get_by_text("The site confirmed your submission.", exact=False).wait_for()
                form.page.keyboard.press("Escape")
                edit("# Intro\n\nUpdated chapter for the proposal.")
                continue
            diff = form.get_by_text("Changes from the previous version", exact=True).locator("..")
            diff.locator("summary").first.click()
            assert diff.locator(".cm-mergeView .cm-editor").count() == 2
            before_after = diff.inner_text()
            assert (
                "Unsubmitted later edit" in before_after
                and "Updated chapter for the proposal." in before_after
            )
            form.page.screenshot(path=str(evidence / "append-review.png"))
            expected_head = list(commits.values())[-1][1]["hash"]
            assert '"markdown":' not in before_after and expected_head not in text, (
                "Review shows raw chapter JSON or a full predecessor hash"
            )
            assert (
                form.get_by_role("link", name="Open proposal on Peerpedia").get_attribute("href")
                == origin + "/prs/" + str(UUID(int=99)) + "/"
            )
            assert token not in text and "Confirmed host edit" not in before_after
            confirm.click()
            form.get_by_text("The site confirmed your submission.", exact=False).wait_for()
            assert json.loads(posts[-1][1])["expected_head"] == expected_head
            assert list(commits.values())[-1][1]["pull_request"]["snapshot"] == 2
            print(
                "PASS human-readable chapter changes and proposal snapshot; exact predecessor sent only with confirmed append"
            )
        form.page.keyboard.press("Escape")
        for proposal_owner, proposal_status, reason in [
            ("different-writer", "pending", "pending · different-writer"),
            (username, "withdrawn", "Linked proposal: withdrawn"),
        ]:
            command(page, "submit-paper")
            form = modal(context, "Publish a version")
            form.get_by_text(reason, exact=False).wait_for()
            assert (
                form.get_by_label("Submission type").locator("option:checked").inner_text()
                == "Create a new proposal"
            )
            form.page.screenshot(path=evidence / ("proposal-" + proposal_status + ".png"))
            form.page.keyboard.press("Escape")
        print("PASS closed and other-owned proposal explanations")
        proposal_owner, proposal_status = username, "pending"
        old = list(commits.values())[1][1]
        request_count = len(requests)
        command(page, "import-paper")
        form = modal(context, "Import paper from Peerpedia")
        form.get_by_label("Site URL").fill(origin)
        form.get_by_label("Paper, snapshot, or version reading link").fill(
            origin + "/submissions/" + old["manifest"]["submission_id"] + "/"
        )
        form.get_by_label("New folder in the vault", exact=False).fill("Historical")
        assert len(requests) == request_count
        form.get_by_role("button", name="Import paper", exact=True).click()
        form.wait_for(state="hidden")
        history = vault / "Historical/.peerpedia-obsidian"
        saved = json.loads((history / "binding.json").read_text())["binding"]
        assert saved["workingBase"]["hash"] == old["hash"] and saved["activePr"] is None
        assert (
            saved["proposalSource"]["id"] == old["pull_request"]["id"]
            and saved["proposalSource"]["number"] == 1
        )
        command(page, "remote-versions")
        remote = modal(context, "Versions and remote changes")
        remote.get_by_role("button", name="Check remote version").click()
        remote.get_by_text("Linked proposal: pending", exact=False).wait_for()
        remote.get_by_text("Last checked accepted version:", exact=False).wait_for()
        tip = json.loads((history / "binding.json").read_text())
        assert tip["binding"] == saved
        assert len(requests) == request_count + 4
        page.screenshot(path=evidence / "historical-proposal.png")
        print(
            "PASS historical import retained snapshot 1; manual check observed snapshot 2 without rewriting the local binding"
        )
        remote.page.keyboard.press("Escape")
        page.bring_to_front()
        base["open_source"](page, "Historical/chapters/intro.md")
        page.evaluate("""/** @returns {void} */ () => {
            const editor = window.sourceLeaf.view.editor;
            editor.setValue("# Native completion\\n\\n:::");
            editor.setCursor(editor.offsetToPos(editor.getValue().length));
            editor.focus();
        }""")
        page.keyboard.press("Control+Space")
        for _ in range(100):
            choices = [
                tab.locator(".cm-tooltip-autocomplete").get_by_text("::: theorem", exact=True)
                for tab in context.pages
                if tab.locator(".cm-tooltip-autocomplete").get_by_text("::: theorem", exact=True).is_visible()
            ]
            if choices:
                break
            time.sleep(0.1)
        assert choices, [
            (tab.url, tab.locator("body").inner_text()[-500:]) for tab in context.pages
        ]
        suggestion = choices[0]
        suggestion.page.screenshot(path=evidence / "native-completion.png")
        suggestion.page.wait_for_timeout(100)
        suggestion.click()
        assert page.evaluate("sourceLeaf.view.editor.getValue().endsWith('::: theorem')")
        page.keyboard.press("Meta+z")
        assert page.evaluate("sourceLeaf.view.editor.getValue().endsWith(':::')")
        assert len(requests) == request_count + 4
        print(
            "PASS native source-mode theorem completion, acceptance and one-step undo without a site request"
        )
        for marked, label, expected in [
            ("$\\fr▮$", "\\frac", "$\\frac{}{}$"),
            ("$$\n\\begin{ali▮}\nx\n\\end{ali}\n$$", "\\begin{aligned}",
             "$$\n\\begin{aligned}\nx\n\\end{aligned}\n$$"),
            ("# Native {@native}\n\nSee @nat▮", "native", "# Native {@native}\n\nSee @native"),
        ]:
            text = marked.replace("▮", "")
            page.evaluate("""/** @param {{text:string, offset:number}} input @returns {void} */ (input) => {
                const editor = window.sourceLeaf.view.editor;
                editor.setValue(input.text);
                editor.setCursor(editor.offsetToPos(input.offset));
                editor.focus();
            }""", {"text": text, "offset": marked.index("▮")})
            page.keyboard.press("Control+Space")
            for _ in range(100):
                choices = [tab.locator(".cm-tooltip-autocomplete").get_by_text(label, exact=True) for tab in context.pages
                           if tab.locator(".cm-tooltip-autocomplete").get_by_text(label, exact=True).is_visible()]
                if choices:
                    break
                time.sleep(0.1)
            assert choices, label
            choices[0].page.wait_for_timeout(100)
            choices[0].click()
            actual = page.evaluate("sourceLeaf.view.editor.getValue()")
            assert actual == expected, (label, expected, actual)
            page.keyboard.press("Meta+z")
            assert page.evaluate("sourceLeaf.view.editor.getValue()") == text
        assert len(requests) == request_count + 4
        print("PASS upstream formula, paired TeX rename and reference completion with native one-step undo")
        base["open_source"](page, reserved_fixture.name + "/paper.md")
        command(page, "open-references")
        for _ in range(100):
            notices = [
                tab.get_by_text("Unsafe project path", exact=False)
                for tab in context.pages
                if tab.get_by_text("Unsafe project path", exact=False).is_visible()
            ]
            if notices:
                break
            time.sleep(0.05)
        assert notices, [
            (tab.url, tab.locator("body").inner_text()[-2000:]) for tab in context.pages
        ]
        assert not (reserved_fixture / "notes").exists()
        page.screenshot(path=evidence / "reserved-member.png")
        assert len(requests) == request_count + 4
        print(
            "PASS ordinary project open refused reserved membership using an absent synthetic path"
        )
        # Change the accepted remote on the synthetic server, then resolve through
        # the production CodeMirror merge UI against a conflicting local draft.
        payload = json.loads(next(iter(commits.values()))[0])
        payload.update(paper_id=old["manifest"]["paper_id"], base_hash=old["hash"])
        payload["chapters"] = deepcopy(old["chapters"])
        local_text = payload["chapters"][0]["markdown"] + "\n\nLocal change"
        payload["chapters"][0]["markdown"] += "\n\nRemote change"
        payload["markdown"] = "\n\n".join(chapter["markdown"] for chapter in payload["chapters"])
        accepted = receipt(payload, 991)
        accepted.update(status="accepted", pull_request=None)
        first_key = next(iter(commits))
        commits[first_key] = (commits[first_key][0], accepted)
        base["open_source"](page, "Historical/chapters/intro.md")
        page.evaluate("""/** @param {string} text @returns {void} */ text => sourceLeaf.view.editor.setValue(text)""", local_text)
        page.wait_for_function("""/** @param {{path:string, text:string}} input @returns {boolean} */ input =>
            require('node:fs').readFileSync(input.path,'utf8') === input.text""",
            arg={"path":str(vault / "Historical/chapters/intro.md"), "text":local_text})
        command(page, "remote-versions")
        versions = modal(context, "Versions and remote changes")
        versions.get_by_role("button", name="Compare accepted version", exact=True).click()
        versions.wait_for(state="hidden")
        comparison = modal(context, "Compare accepted version")
        merge = comparison.locator(".cm-mergeView")
        merge.wait_for()
        editable = merge.locator('.cm-content[contenteditable="true"]')
        (evidence / 'merge-dom.html').write_text(merge.inner_html())
        comparison.page.screenshot(path=evidence / 'merge-editor.png')
        editable.filter(has_text="Local change").wait_for()
        # The native full-document diff can split conflict markers into multiple chunks.
        comparison.get_by_role("button", name="Confirm merge", exact=True).click()
        comparison.get_by_role("alert").filter(has_text="Resolve all conflicts").wait_for()
        arrows = comparison.get_by_role("button", name="Revert this chunk", exact=True)
        arrows.first.click()
        assert "Local change" not in editable.inner_text()
        editable.click()
        comparison.page.keyboard.press("Meta+z")
        editable.filter(has_text="Local change").wait_for()
        # Chunk buttons are laid out in animation frames, including after undo.
        settle = """/** @param {Element} element @returns {Promise<void>} */ async element => {
            for (let frame = 0; frame < 2; frame++) await new Promise(
                /** @param {(value?:void)=>void} done @returns {void} */ done => {
                    element.ownerDocument.defaultView.requestAnimationFrame(/** @returns {void} */ () => done());
                });
        }"""
        merge.evaluate(settle)
        for _ in range(10):
            count = arrows.count()
            if not count:
                break
            arrows.first.click()
            merge.evaluate(settle)
        assert arrows.count() == 0
        assert "Local change" not in editable.inner_text()
        assert "<<<<<<<" not in editable.inner_text()
        editable.filter(has_text="Remote change").wait_for()
        comparison.page.screenshot(path=evidence / "package-merge.png")
        comparison.get_by_role("button", name="Confirm merge", exact=True).click()
        comparison.wait_for(state="hidden")
        expected = payload["chapters"][0]["markdown"]
        page.wait_for_function("""/** @param {{path:string, text:string}} input @returns {boolean} */ input =>
            require('node:fs').readFileSync(input.path,'utf8') === input.text""",
            arg={"path":str(vault / "Historical/chapters/intro.md"), "text":expected})
        assert page.evaluate("sourceLeaf.view.editor.getValue()") == expected
        print("PASS upstream diff view: adopt remote hunk, native undo, confirmed merge and editor cleanup")
        assert not chrome and page.evaluate(
            "window.pluginNodeRequests === 0 && window.blockedSiteAttempts === 0"
        )
        print("PASS zero guarded Chromium, unexpected Node HTTP or off-origin HTTPS attempts")
    server.shutdown()
