"""Browser integration tests: actual forms, cookies, CSRF, JS and PostgreSQL."""

from publishing.test_support import consenting_user

import os
import json
from pathlib import Path
import re
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
from django.contrib.staticfiles.testing import StaticLiveServerTestCase
from django.core import mail
from django.db import connections
from django.test import override_settings
from django.urls import reverse
from playwright.sync_api import Dialog, Request, Route, expect, sync_playwright
from accounts.models import User
from django_otp.oath import totp
from django_otp.plugins.otp_totp.models import TOTPDevice
from publishing.models import Draft, Paper, Review, Submission
from publishing.services import publish, propose

PASSWORD = "Browser-Only-Password-938!"
SOURCE = "# Browser paper\n\nOriginal proof. Inline $x^2$.\n\n$$\nx=1\n$$\n\n```python\nvalue = '$notmath$'\n```\n"
REVISED = SOURCE.replace("Original proof.", "Corrected proof.")


@override_settings(DEBUG=True)
class BrowserJourneys(StaticLiveServerTestCase):
    host = "127.0.0.1"

    def setUp(self):
        self.owner = consenting_user("owner", "owner@example.org", PASSWORD, email_verified=True)
        self.contributor = consenting_user(
            "contributor", "contributor@example.org", PASSWORD, email_verified=True
        )
        # Stop Playwright before Django flushes the test database. Its sync API
        # keeps an asyncio loop running on this thread while the browser is open.
        self.playwright = sync_playwright().start()
        self.addCleanup(self.playwright.stop)
        self.browser = self.playwright.chromium.launch()
        self.addCleanup(self.browser.close)
        self.context = self.browser.new_context(
            viewport={"width": 1365, "height": 900}, service_workers="block"
        )
        self.context.set_default_timeout(10000)
        self.context.tracing.start(screenshots=True, snapshots=True, sources=True)
        self.page_errors = []
        self.external_requests = []
        self.context.route("**/*", self.local_requests_only)
        self.context.on(
            "page",
            lambda page: page.on("pageerror", lambda error: self.page_errors.append(str(error))),
        )
        self.page = self.context.new_page()
        self.addCleanup(self.finish_browser)
        self.origin = self.settings(SITE_URL=self.live_server_url)
        self.origin.enable()
        self.addCleanup(self.origin.disable)

    def local_requests_only(self, route):
        if urlsplit(route.request.url).netloc == urlsplit(self.live_server_url).netloc:
            route.continue_()
        else:
            self.external_requests.append(route.request.url)
            route.abort()

    def tearDown(self):
        self.assertEqual(self.page_errors, [], "Browser JavaScript errors")
        self.assertEqual(self.external_requests, [], "Unexpected external browser traffic")

    def finish_browser(self):
        result = self._outcome.result
        failed = any(test.id() == self.id() for test, _ in result.failures + result.errors)
        try:
            if failed:
                folder = Path(os.environ["PEERPEDIA_BROWSER_ARTIFACTS"]) / self._testMethodName
                folder.mkdir(parents=True, exist_ok=True)
                self.page.screenshot(path=str(folder / "page.png"), full_page=True)
                self.context.tracing.stop(path=str(folder / "trace.zip"))
                print(f"Browser failure evidence: {folder}")
            else:
                self.context.tracing.stop()
        finally:
            self.context.close()

    def login(self: "BrowserJourneys", username: str = "owner", password: str = PASSWORD) -> None:
        self.page.goto(self.live_server_url + "/accounts/login/")
        self.page.get_by_label("Username or email").fill(username)
        self.page.get_by_label("Password:", exact=True).fill(password)
        self.page.get_by_role("button", name="Sign in", exact=True).click()
        expect(self.page.get_by_role("link", name=re.compile(r"^Account(?:,|$)"))).to_be_visible()

    def fixture_paper(self, source=SOURCE, **extra):
        return self.database_call(
            lambda: publish(
                self.owner,
                {
                    "license": "CC-BY-4.0",
                    "primary_category": "math.NT",
                    "secondary_categories": [],
                    "title": "Browser paper",
                    "authors": "Ada Example",
                    "abstract": "A private-to-metadata abstract.",
                    "markdown": source,
                    "explanation": "Initial publication.",
                    **extra,
                },
            )
        )

    def database_call(self, function):
        # Keep synchronous ORM work outside Playwright's asyncio thread, without
        # disabling Django's async-safety checks. Never return lazy querysets.
        def call():
            try:
                return function()
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            return pool.submit(call).result()

    def upload(self: "BrowserJourneys", source: str = SOURCE, proposal: bool = False) -> None:
        if proposal:
            self.page.get_by_text("Paper details", exact=True).click()
            expect(self.page.get_by_label("Title:", exact=True)).to_have_value("Browser paper")
            expect(self.page.get_by_label("Authors:", exact=True)).to_have_value("Ada Example")
            expect(self.page.get_by_label("Primary subject:", exact=True)).to_have_value("math.NT")
            self.page.get_by_label("What changed?", exact=True).fill("Correct the proof.")
        else:
            self.page.get_by_label("Title:", exact=True).fill("Browser paper")
            self.page.get_by_label("Authors:", exact=True).fill("Ada Example")
            self.page.get_by_label("Abstract:", exact=True).fill("A private-to-metadata abstract.")
            self.page.get_by_label("Primary subject:", exact=True).select_option("math.NT")
        self.page.get_by_label("Markdown document:", exact=True).set_input_files(
            {"name": "paper.md", "mimeType": "text/markdown", "buffer": source.encode()}
        )
        self.page.get_by_role("button", name=re.compile("^Preview ")).click()

    def assert_math(self):
        expect(self.page.locator(".katex-mathml")).to_have_count(2)
        expect(self.page.locator("mjx-merror, [data-mml-node='merror']")).to_have_count(0)
        expect(self.page.locator("pre code")).to_have_text("value = '$notmath$'\n")
        expect(self.page.locator("pre code .katex")).to_have_count(0)

    def assert_no_page_overflow(self):
        # Search results can already match while the next page's styles are
        # loading. Wait for the layout condition, retaining geometry on failure.
        # wait_for_function evaluates its predicate inside the page and can
        # conflict with our strict CSP. Poll through the automation evaluation
        # context instead, without bypassing CSP for any application scripts.
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if self.page.evaluate(
                "() => document.documentElement.scrollWidth <= window.innerWidth + 1"
            ):
                break
            self.page.wait_for_timeout(50)
        layout = self.page.evaluate("""() => ({
            viewport: innerWidth, width: document.documentElement.scrollWidth,
            overflowing: [...document.querySelectorAll('body *')].filter(element =>
                element.getBoundingClientRect().right > innerWidth + 1
            ).map(element => ({tag: element.tagName, id: element.id, classes: element.className,
                right: element.getBoundingClientRect().right})).slice(0, 15)
        })""")
        self.assertLessEqual(layout["width"], layout["viewport"] + 1, str(layout))

    def test_writing_space_on_desktop_and_phone(self: "BrowserJourneys") -> None:
        paper = self.fixture_paper()
        for path in (reverse("publish"), reverse("edit_paper", args=[paper.pk])):
            self.page.goto(self.live_server_url + path)
            editor = self.page.locator(".cm-editor")
            expect(editor).to_be_visible()
            for width, height in ((1440, 900), (375, 812)):
                self.page.set_viewport_size({"width": width, "height": height})
                box = editor.bounding_box()
                self.assertGreaterEqual(box["height"], height * 0.6)
                self.assertGreaterEqual(box["width"], width * (0.5 if width > 760 else 0.9))
                self.assert_no_page_overflow()

    def test_guest_writes_imports_publishes_and_reopens_management(self: "BrowserJourneys") -> None:
        page = self.page
        page.set_viewport_size({"width": 375, "height": 812})
        page.goto(self.live_server_url + "/")
        page.get_by_role("link", name="Upload paper").click()
        expect(page).to_have_url(self.live_server_url + "/publish/")
        source = page.locator(".cm-editor .cm-content")
        expect(source).to_be_visible()
        self.assert_no_page_overflow()
        source.click()
        page.keyboard.insert_text("# My first draft")
        expect(page.locator("#preview-body")).to_contain_text("My first draft")
        page.get_by_label("Markdown document:", exact=True).set_input_files(
            {"name": "bad.md", "mimeType": "text/markdown", "buffer": b"\xff"}
        )
        expect(page.locator("#source-name")).to_contain_text("Unable to import")
        expect(source).to_contain_text("My first draft")
        page.once("dialog", Dialog.accept)
        page.get_by_label("Markdown document:", exact=True).set_input_files(
            {"name": "new.md", "mimeType": "text/markdown", "buffer": SOURCE.encode()}
        )
        expect(source.locator(".bm-hl-heading").last).to_contain_text("Browser paper")
        source.click()
        page.keyboard.press("ControlOrMeta+End")
        page.keyboard.insert_text("\n\nAn online correction.")
        expect(page.locator("#preview-body")).to_contain_text("An online correction.")
        page.get_by_label("Title:", exact=True).fill("Guest paper")
        page.get_by_label("Corresponding author:", exact=True).fill("Ada Example")
        page.get_by_label("Abstract:", exact=True).fill("A concise abstract.")
        page.get_by_label("Primary subject:", exact=True).select_option("math.NT")
        page.get_by_role("button", name="Preview paper").click()
        expect(page.locator(".render-preview")).to_contain_text("An online correction.")
        expect(page.locator(".author-list")).to_have_text("Ada Example · Corresponding author")
        page.get_by_role("button", name="Edit upload").click()
        expect(source).to_contain_text("An online correction.")
        expect(page.locator("#source-name")).to_have_text("new.md")
        page.get_by_role("button", name="Preview paper").click()
        page.get_by_label("Content license:", exact=True).select_option("CC-BY-4.0")
        page.get_by_label("I accept the").check()
        page.get_by_label("I have authority").check()
        page.get_by_role("button", name="Publish paper").click()
        key = page.get_by_label("Private management key").input_value()
        self.assertTrue(len(key) > 35)
        self.assert_no_page_overflow()
        page.get_by_role("link", name="View paper").click()
        page.get_by_text("Publication details", exact=True).click()
        page.get_by_role("button", name="End management session").click()
        page.get_by_text("Publication details", exact=True).click()
        page.get_by_role("link", name="Manage paper").click()
        page.get_by_label("Private management key").fill(key)
        page.get_by_role("button", name="Manage paper").click()
        page.get_by_text("Publication details", exact=True).click()
        expect(page.get_by_role("button", name="Enable wiki editing")).to_be_visible()

    def test_wiki_guest_publishes_and_owner_restores(self: "BrowserJourneys") -> None:
        paper = self.fixture_paper()
        url = self.live_server_url + paper.get_absolute_url()
        self.login()
        owner = self.page
        owner.goto(url)
        owner.get_by_text("Publication details", exact=True).click()
        owner.get_by_role("button", name="Enable wiki editing").click()
        expect(owner.locator(".paper-actions")).to_contain_text("History")
        guest = self.browser.new_page(viewport={"width": 375, "height": 812})
        try:
            for index in (1, 2):
                guest.goto(url)
                guest.get_by_role("link", name="Edit as guest").click()
                source = guest.locator(".cm-editor").get_by_role("textbox", name="Markdown source")
                expect(source.locator(".bm-hl-heading").first).to_be_visible()
                source.click()
                guest.keyboard.press("ControlOrMeta+a")
                guest.keyboard.insert_text(REVISED + f"\nRevision {index}")
                guest.get_by_role("button", name="Review changes").click()
                if index == 1:
                    guest.get_by_label("Guest name").fill("Aaron")
                    guest.get_by_label("I accept the").check()
                else:
                    expect(guest.get_by_label("I accept the")).to_have_count(0)
                guest.get_by_label("I have authority").check()
                guest.get_by_role("button", name="Publish changes").click()
                expect(guest.locator(".status").first).to_have_text("Accepted")
            guest.goto(url)
            expect(guest.locator(".byline").first).to_have_text("Aaron, Ada Example")
            guest.get_by_role("link", name="History").click()
            expect(guest.get_by_text("Restore", exact=True)).to_have_count(0)
        finally:
            guest.close()
        owner.goto(url)
        owner.get_by_role("link", name="History").click()
        owner.get_by_text("Restore", exact=True).last.click()
        owner.get_by_role("button", name="Restore this version").click()
        expect(owner.locator(".history-row")).to_have_count(4)
        expect(owner.locator(".history-row").first).to_contain_text("Restored")

    def test_guest_editor_and_comment(self: "BrowserJourneys") -> None:
        paper = self.fixture_paper()
        page = self.page
        page.goto(self.live_server_url + paper.get_absolute_url())
        page.get_by_role("link", name="Edit as guest").click()
        source = page.get_by_role("textbox", name="Markdown source")
        expect(source.locator(".bm-hl-heading").last).to_contain_text("Browser paper")
        expect(source.locator(".bm-hl-math-mark").first).to_be_visible()
        self.assert_math()
        with page.expect_request("**/edit/") as review:
            source.click()
            page.keyboard.press("ControlOrMeta+a")
            page.keyboard.insert_text(REVISED)
            expect(page.locator("#preview-body")).to_contain_text("Corrected proof")
            page.set_viewport_size({"width": 375, "height": 812})
            self.assert_no_page_overflow()
            page.get_by_label("What changed?").fill("Fix the proof")
            page.get_by_role("button", name="Review changes").click()
        self.assertEqual(review.value.method, "POST")
        expect(page.locator(".diff-line.addition").last).to_contain_text("Corrected proof")
        page.get_by_role("button", name="Back to editor").click()
        expect(source).to_contain_text("Corrected proof.")
        expect(page.locator("#id_markdown")).to_have_value(REVISED)
        page.get_by_role("button", name="Review changes").click()
        page.get_by_label("Guest name").fill("Visitor")
        page.get_by_label("I accept the").check()
        page.get_by_label("I have authority").check()
        page.get_by_role("button", name="Submit proposal").click()
        expect(page.locator(".status").first).to_have_text("Pending")
        expect(page.locator(".submission-heading")).to_contain_text("Visitor")
        page.goto(self.live_server_url + paper.read_url)
        expect(page.locator("#paper-text")).to_contain_text("Original proof.")
        page.get_by_role("link", name="Comment", exact=True).click()
        page.get_by_label("Add to the conversation").fill("Why does this step work?")
        page.get_by_label("I accept the").check()
        page.get_by_role("button", name="Post comment").click()
        expect(page.locator("#conversation .review")).to_contain_text("Why does this step work?")
        self.assert_no_page_overflow()

    def test_editor_completes_math_and_book_references(self: "BrowserJourneys") -> None:
        from functools import partial
        from publishing.test_chapters import course

        paper = self.database_call(partial(publish, self.owner, course()))
        self.login("contributor")
        page = self.page
        page.goto(self.live_server_url + paper.get_absolute_url())
        page.get_by_role("link", name="Edit online").click()
        expect(page.locator("#preview-status")).to_have_text("Live")
        source = page.get_by_role("textbox", name="Markdown source")
        source.click()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.insert_text("$x$")
        page.keyboard.press("ArrowLeft")
        page.keyboard.type(r"\fra")
        options = page.locator(".cm-tooltip-autocomplete")
        options.get_by_text(r"\frac", exact=True).first.click()
        expect(source).to_contain_text(r"\frac{}{}")
        page.keyboard.type("1")
        expect(source).to_contain_text(r"\frac{1}{}")
        command = source.locator(".bm-hl-command").first
        color = (
            "/** @param {Element} node @returns {string} */ node => getComputedStyle(node).color"
        )
        self.assertNotEqual(command.evaluate(color), source.evaluate(color))
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("@eq:")
        options.get_by_text("eq:one", exact=True).click()
        expect(source).to_contain_text("@eq:one")
        page.keyboard.type(" @we")
        options.get_by_text("wen", exact=True).click()
        expect(source).to_contain_text("@eq:one @wen")

        page.set_viewport_size({"width": 375, "height": 812})
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type(":::theo")
        options.get_by_text("::: theorem", exact=True).click()
        expect(source.locator(".bm-hl-environment-name")).to_have_text("theorem")
        expect(source.locator(".cm-line").last).to_have_text(":::")
        self.assert_no_page_overflow()

        def accept(dialog: Dialog) -> None:
            dialog.accept()

        page.once("dialog", accept)
        page.get_by_role("button", name="Reset changes").click()
        expect(source).to_contain_text("A unique passage about topology")
        expect(page.locator("#preview-status")).to_have_text("Live")

    def test_chapter_citations_and_source_handoff(self: "BrowserJourneys") -> None:
        from publishing.test_chapters import course

        paper = self.database_call(lambda: publish(self.owner, course()))
        self.login()
        self.page.goto(self.live_server_url + paper.current.read_url + "?chapter=intro")
        self.page.get_by_role("link", name="Abstract & reviews", exact=True).click()
        expect(self.page.locator(".paper-metadata")).to_be_visible()
        self.page.go_back()
        for title, suffix in [
            ("Introduction", "?chapter=intro"),
            ("Motivation", "?chapter=intro#motivation"),
        ]:
            self.page.get_by_role("button", name="Copy reference to " + title, exact=True).click()
            expect(self.page.locator('[name="permalink"]')).to_have_value(
                self.live_server_url + paper.current.read_url + suffix
            )
            self.page.get_by_role("button", name="Close reference tools", exact=True).click()
        expect(self.page.get_by_role("link", name="Revise with CLI", exact=True)).to_have_count(0)
        self.page.get_by_role("link", name="Abstract & reviews", exact=True).click()
        self.page.get_by_role("link", name="Revise with CLI", exact=True).click()
        expect(self.page.locator('input[type="file"]')).to_have_count(0)
        expect(self.page.get_by_role("link", name="Open CLI guide", exact=True)).to_have_attribute(
            "href", "/help/cli/"
        )
        with self.page.expect_download() as download:
            self.page.get_by_role("link", name="Download source files", exact=True).click()
        document = course()
        with zipfile.ZipFile(download.value.path()) as archive:
            manifest = json.loads(archive.read("paper.json"))
            self.assertEqual([entry["id"] for entry in manifest["chapters"]], ["intro", "proof"])
            for entry, chapter in zip(manifest["chapters"], document["chapters"], strict=True):
                self.assertEqual(archive.read(entry["file"]).decode(), chapter["markdown"])
            self.assertEqual(
                archive.read(manifest["bibliography"]).decode(), document["bibliography"]
            )
        self.assertEqual(self.database_call(Submission.objects.count), 1)

    def test_author_license_choice_requires_human_agreement(self: "BrowserJourneys") -> None:
        from accounts.models import User
        from publishing.models import AgreementAcceptance
        from publishing.licensing import VERSION

        def create_verified_author() -> User:
            user = User.objects.create_user("license-author", "license@example.org", PASSWORD)
            user.emailaddress_set.create(email=user.email, verified=True, primary=True)
            return user

        new_user = self.database_call(create_verified_author)
        self.login("license-author")
        self.page.goto(self.live_server_url + "/publish/")
        expect(self.page.get_by_role("heading", name="Contribution agreement")).to_be_visible()
        self.assertFalse(
            self.database_call(lambda: AgreementAcceptance.objects.filter(user=new_user).exists())
        )
        self.page.get_by_label("I have read and accept", exact=False).check()
        self.page.get_by_role("button", name="Accept agreement and continue").click()
        self.assertEqual(
            self.database_call(lambda: AgreementAcceptance.objects.get(user=new_user).version),
            VERSION,
        )
        self.upload()
        expect(self.page.get_by_label("Content license:", exact=True)).to_have_value("")
        self.page.get_by_label("Content license:", exact=True).select_option("CC-BY-NC-ND-4.0")
        self.page.get_by_label("I have authority to submit", exact=False).check()
        self.page.get_by_role("button", name="Publish paper", exact=True).click()
        paper = self.database_call(lambda: Paper.objects.get(owner=new_user))
        self.assertEqual(self.database_call(lambda: paper.current.license_code), "CC-BY-NC-ND-4.0")
        self.page.get_by_role("link", name="Upload revision", exact=True).click()
        self.upload(REVISED, proposal=True)
        expect(self.page.get_by_role("link", name="CC BY-NC-ND 4.0", exact=True)).to_be_visible()
        expect(self.page.get_by_label("Content license:", exact=True)).to_have_count(0)
        self.page.get_by_label("I have authority to submit", exact=False).check()
        self.page.get_by_role("button", name="Submit proposal", exact=True).click()
        self.assertEqual(
            self.database_call(lambda: Submission.objects.filter(paper=paper).count()), 2
        )
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.goto(self.live_server_url + "/licenses/")
        self.assert_no_page_overflow()

    def test_upload_preview_publish_reader_and_download(self: "BrowserJourneys") -> None:
        self.login()
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.get_by_role("navigation", name="Main navigation").get_by_role(
            "link", name="Upload paper", exact=True
        ).click()
        expect(self.page).to_have_url(self.live_server_url + "/publish/")
        self.assert_no_page_overflow()
        self.upload()
        expect(self.page.get_by_role("heading", name="Preview paper")).to_be_visible()
        self.assertEqual(self.database_call(Paper.objects.count), 0)
        self.assert_math()
        self.assert_no_page_overflow()
        self.page.get_by_role("button", name="Edit upload").click()
        expect(self.page.get_by_label("Title:", exact=True)).to_have_value("Browser paper")
        expect(self.page.get_by_text("paper.md", exact=True)).to_be_visible()
        self.page.get_by_role("button", name="Preview paper").click()
        self.assert_math()
        self.page.get_by_label("Content license:", exact=True).select_option("CC-BY-4.0")
        consent = self.page.get_by_label("I have authority to submit", exact=False)
        expect(consent).not_to_be_checked()
        self.page.get_by_role("button", name="Publish paper", exact=True).click()
        expect(consent).to_be_focused()
        self.assertEqual(self.database_call(Paper.objects.count), 0)
        consent.check()
        self.page.get_by_role("button", name="Publish paper", exact=True).click()
        expect(self.page.get_by_role("heading", name="Browser paper", exact=True)).to_be_visible()
        self.assertEqual(self.database_call(Paper.objects.count), 1)
        short_hash = self.database_call(lambda: Paper.objects.get().current.public_id)
        metadata_url = self.page.url
        public_id = self.database_call(lambda: Paper.objects.get().public_id)
        self.assertTrue(metadata_url.endswith(f"/papers/{public_id}/"))
        self.page.get_by_text("Publication details", exact=True).click()
        with self.page.expect_download() as event:
            self.page.get_by_role("link", name="Download Markdown", exact=True).click()
        self.assertEqual(Path(event.value.path()).read_bytes(), SOURCE.encode())
        self.page.get_by_role("link", name="Read paper", exact=True).click()
        expect(self.page).to_have_url(self.live_server_url + f"/submissions/{short_hash}/read/")
        self.assert_math()
        expect(self.page.locator(".site-header")).to_be_visible()
        expect(self.page.get_by_role("link", name="Peerpedia home")).to_have_attribute("href", "/")
        expect(self.page.get_by_role("link", name="Abstract & reviews")).to_have_attribute(
            "href", f"/papers/{public_id}/"
        )
        expect(self.page.get_by_role("button", name="Discussions", exact=True)).to_have_count(0)
        self.page.go_back()
        expect(self.page.get_by_role("heading", name="Abstract", exact=True)).to_be_visible()
        metadata = self.page.locator(".publication-details")
        if not metadata.evaluate("element => element.open"):
            metadata.locator("summary").click()
        self.page.get_by_role("link", name="History", exact=True).click()
        expect(self.page.locator(".history-row code").filter(has_text=short_hash)).to_be_visible()

    def test_proposal_diff_conversation_acceptance_and_preserved_history(
        self: "BrowserJourneys",
    ) -> None:
        paper = self.fixture_paper()
        original_id = paper.current_id
        self.login("contributor")
        self.page.goto(self.live_server_url + paper.get_absolute_url())
        self.page.get_by_role("link", name="Upload revision", exact=True).click()
        expect(self.page).to_have_url(self.live_server_url + reverse("propose", args=[paper.pk]))
        self.upload(REVISED, proposal=True)
        expect(self.page.get_by_role("region", name="Markdown source differences")).to_contain_text(
            "+Corrected proof."
        )
        self.assertEqual(self.database_call(Submission.objects.count), 1)
        self.page.get_by_label("I have authority to submit", exact=False).check()
        self.page.get_by_role("button", name="Submit proposal", exact=True).click()
        expect(self.page.locator(".submission-heading .status")).to_have_text("Pending")
        self.database_call(paper.refresh_from_db)
        self.assertEqual(paper.current_id, original_id)
        submission_url = self.page.url
        self.page.get_by_text("Version details", exact=True).click()
        frozen_hash = self.page.locator(".hash-info dd code").first.inner_text()
        expect(self.page.get_by_role("button", name="Accept proposal")).to_have_count(0)
        expect(self.page.get_by_role("region", name="Markdown source differences")).to_be_visible()
        expect(self.page.locator(".source-diff .deletion")).to_contain_text(
            ["---", "-Original proof."]
        )
        expect(self.page.locator(".source-diff .addition")).to_contain_text(
            ["+++", "+Corrected proof."]
        )
        self.page.get_by_label("Add to the conversation").fill("Please check the corrected proof.")
        self.page.get_by_role("button", name="Post comment").click()
        expect(self.page.locator("#conversation .review")).to_contain_text(
            "Please check the corrected proof."
        )
        self.page.get_by_role("link", name=re.compile(r"^Account(?:,|$)")).click()
        self.page.get_by_role("button", name="Sign out").click()
        self.login()
        self.page.goto(submission_url)
        self.page.get_by_role("button", name="Accept proposal").click()
        expect(self.page.locator(".submission-heading .status")).to_have_text("Accepted")
        self.page.get_by_text("Version details", exact=True).click()
        expect(self.page.locator(".hash-info dd code").first).to_have_text(frozen_hash)
        self.database_call(paper.refresh_from_db)
        self.assertNotEqual(paper.current_id, original_id)
        self.assertEqual(self.database_call(lambda: paper.current.hash), frozen_hash)
        self.page.goto(f"{self.live_server_url}/papers/{paper.pk}/?tab=history")
        expect(self.page.get_by_role("link", name="Read this version")).to_have_count(2)
        self.page.get_by_role("link", name="Read this version").last.click()
        expect(self.page.locator(".markdown-body")).to_contain_text("Original proof.")
        self.page.goto(f"{self.live_server_url}/papers/{paper.pk}/read/")
        expect(self.page.locator(".markdown-body")).to_contain_text("Corrected proof.")

    def test_guest_comment_and_rating_on_mobile(self: "BrowserJourneys") -> None:
        paper = self.fixture_paper()
        page = self.page
        page.set_viewport_size({"width": 320, "height": 720})
        page.goto(self.live_server_url + paper.get_absolute_url())
        page.get_by_role("link", name="Comment", exact=True).click()
        page.get_by_label("Add to the conversation").fill("Where is this proved?")
        page.get_by_label("Guest name").fill("Sam")
        page.get_by_label("I accept the").check()
        page.get_by_role("button", name="Post comment").click()
        expect(page.locator("#conversation .review")).to_contain_text("Where is this proved?")
        page.goto(self.live_server_url + paper.get_absolute_url())
        page.get_by_text("Rate and review as guest", exact=True).click()
        expect(page.get_by_label("Guest name")).to_have_value("Sam")
        expect(page.get_by_label("I accept the")).not_to_be_checked()
        page.locator('.paper-star[title="4 stars"]').click()
        page.get_by_label("Your review:", exact=True).fill("Clear proof.")
        page.get_by_label("I accept the").check()
        self.assert_no_page_overflow()
        page.get_by_role("button", name="Publish review").click()
        expect(page.locator(".rating-summary")).to_contain_text("4.0")
        page.get_by_text("Edit your review", exact=True).click()
        expect(page.get_by_label("Your review:", exact=True)).to_have_value("Clear proof.")
        expect(page.get_by_label("I accept the")).not_to_be_checked()
        page.locator('.paper-star[title="5 stars"]').click()
        page.get_by_label("I accept the").check()
        page.get_by_role("button", name="Save review").click()
        expect(page.locator(".rating-summary")).to_contain_text("5.0")
        expect(page.locator("#reviews .review")).to_have_count(1)
        self.assert_no_page_overflow()

    def test_review_required_text_edit_and_browse_rating(self: "BrowserJourneys") -> None:
        paper = self.fixture_paper()
        self.page.goto(self.live_server_url + paper.get_absolute_url())
        self.page.get_by_text("Rate and review as guest", exact=True).click()
        self.page.get_by_role("link", name="Sign in instead").click()
        self.page.get_by_label("Username or email").fill("contributor")
        self.page.get_by_label("Password:", exact=True).fill(PASSWORD)
        self.page.get_by_role("button", name="Sign in", exact=True).click()
        expect(self.page).to_have_url(
            self.live_server_url + paper.get_absolute_url() + "?compose=1#reviews"
        )
        expect(self.page.get_by_label("Your review:", exact=True)).to_be_visible()
        for score in range(1, 6):
            self.page.locator(".paper-star").nth(score - 1).hover()
            for index in range(5):
                expect(self.page.locator(".paper-star svg").nth(index)).to_have_css(
                    "fill", re.compile(r"^rgb\(") if index < score else "rgba(0, 0, 0, 0)"
                )
        self.page.locator('label.paper-star[title="5 stars"]').click()
        expect(self.page.get_by_label("5 stars", exact=True)).to_be_checked()
        self.page.get_by_label("Your review:", exact=True).hover()
        for star in self.page.locator(".paper-star svg").all():
            expect(star).to_have_css("fill", re.compile(r"^rgb\("))
        self.page.get_by_role("button", name="Publish review").click()
        self.assertFalse(
            self.page.get_by_label("Your review:", exact=True).evaluate(
                "element => element.validity.valid"
            )
        )
        self.assertEqual(self.database_call(Review.objects.count), 0)
        self.page.get_by_label("Your review:", exact=True).fill("A useful and clear proof.")
        self.page.get_by_role("button", name="Publish review").click()
        expect(self.page.locator(".rating-summary")).to_contain_text("5.0")
        self.page.get_by_text("Edit your review", exact=True).click()
        self.page.get_by_label("5 stars", exact=True).press("ArrowLeft")
        expect(self.page.get_by_label("4 stars", exact=True)).to_be_checked()
        self.page.get_by_label("Your review:", exact=True).fill(
            "Useful, with one remaining question."
        )
        self.page.get_by_role("button", name="Save review").click()
        expect(self.page.locator("#reviews .review")).to_have_count(1)
        expect(self.page.locator(".rating-summary")).to_contain_text("4.0")
        self.assertEqual(self.database_call(Review.objects.count), 1)
        self.page.get_by_role("link", name="Peerpedia home", exact=True).click()
        self.page.get_by_text("Filters", exact=True).click()
        self.page.get_by_label("Sort by").select_option("rating")
        self.page.get_by_role("button", name="Search", exact=True).click()
        expect(self.page.locator(".paper-row .rating-cell")).to_contain_text("4.0")

    def test_administration_navigation_and_readonly_history(self: "BrowserJourneys") -> None:
        paper = self.fixture_paper()
        self.database_call(
            lambda: User.objects.filter(pk=self.owner.pk).update(is_staff=True, is_superuser=True)
        )
        self.login()
        expect(
            self.page.get_by_role("heading", name="Two-factor authentication", exact=True)
        ).to_be_visible()
        self.page.get_by_label("Confirm your password:", exact=True).fill(PASSWORD)
        self.page.get_by_role("button", name="Set up authenticator", exact=True).click()
        expect(self.page.locator("svg.segno")).to_be_visible()
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.assert_no_page_overflow()
        device = self.database_call(
            lambda: TOTPDevice.objects.get(user=self.owner, confirmed=False)
        )
        self.page.get_by_label("Authenticator or recovery code:", exact=True).fill(
            f"{totp(device.bin_key):06d}"
        )
        self.page.get_by_role("button", name="Confirm authenticator", exact=True).click()
        expect(
            self.page.get_by_role("heading", name="Save your recovery codes", exact=True)
        ).to_be_visible()
        expect(self.page.locator(".auth-panel li code")).to_have_count(8)
        self.page.get_by_role("link", name="I saved my codes · Continue", exact=True).click()
        self.page.set_viewport_size({"width": 1365, "height": 900})
        self.page.get_by_role("link", name=re.compile(r"^Account(?:,|$)")).click()
        self.page.get_by_role("link", name="Admin", exact=True).click()
        expect(self.page.get_by_role("heading", name="Administration", exact=True)).to_be_visible()
        expect(self.page.get_by_role("link", name=re.compile("Paper reviews"))).to_be_visible()
        self.page.get_by_role("link", name=re.compile("Paper snapshots")).click()
        expect(self.page.get_by_role("link", name="Browser paper", exact=True)).to_be_visible()
        self.page.get_by_role("link", name="Browser paper", exact=True).click()
        expect(self.page.get_by_text(paper.current.hash, exact=True)).to_be_visible()
        expect(self.page.locator('input[name="_save"]')).to_have_count(0)
        self.page.get_by_role("link", name="Administration", exact=True).click()
        self.page.set_viewport_size({"width": 390, "height": 844})
        expect(self.page.get_by_role("heading", name="Moderation", exact=True)).to_be_visible()
        self.assert_no_page_overflow()
        self.assertTrue(
            self.page.evaluate(
                "document.querySelector('#user-tools').getBoundingClientRect().bottom <= document.querySelector('#header').getBoundingClientRect().bottom"
            )
        )
        self.page.get_by_role("link", name="Peerpedia home", exact=True).click()
        expect(self.page.get_by_role("heading", name="Papers", exact=True)).to_be_visible()

    def test_signup_verification_logout_and_password_recovery(self: "BrowserJourneys") -> None:
        self.page.goto(self.live_server_url + "/")
        self.page.get_by_role("link", name="Sign in", exact=True).click()
        self.page.get_by_role("link", name="Create an account", exact=True).click()
        self.page.get_by_label("Username:", exact=True).fill("newreader")
        self.page.get_by_label("Email:", exact=True).fill("newreader@example.org")
        self.page.get_by_label("Password:", exact=True).fill(PASSWORD)
        self.page.get_by_label("Password (again):", exact=True).fill(PASSWORD)
        self.page.get_by_role("button", name="Create account", exact=True).click()
        expect(self.page.get_by_role("heading", name="Check your inbox")).to_be_visible()
        self.page.get_by_role("link", name="Upload paper", exact=True).click()
        expect(self.page.get_by_role("heading", name="Check your inbox")).to_be_visible()
        self.assertEqual(len(mail.outbox), 1)
        verification = re.search(r"http://\S+", mail.outbox[-1].body).group()
        self.page.goto(verification)
        self.assertFalse(
            self.database_call(lambda: User.objects.get(username="newreader").email_verified)
        )
        self.page.get_by_role("button", name="Verify email", exact=True).click()
        expect(self.page.get_by_role("status")).to_contain_text("Email verified")
        self.page.get_by_role("link", name=re.compile(r"^Account(?:,|$)")).click()
        self.page.get_by_role("button", name="Sign out", exact=True).click()
        self.page.get_by_role("link", name="Sign in", exact=True).click()
        self.page.get_by_role("link", name="Forgot your password?").click()
        self.page.get_by_label("Email:", exact=True).fill("newreader@example.org")
        self.page.get_by_role("button", name="Send reset link").click()
        expect(self.page).to_have_url(self.live_server_url + "/accounts/password-reset/sent/")
        self.assertEqual(len(mail.outbox), 2)
        reset = re.search(r"http://\S+", mail.outbox[-1].body).group()
        self.page.goto(reset)
        new_password = "Changed-Browser-Password-742!"
        self.page.get_by_label("New password:", exact=True).fill(new_password)
        self.page.get_by_label("New password confirmation:", exact=True).fill(new_password)
        self.page.get_by_role("button", name="Reset password", exact=True).click()
        expect(self.page).to_have_url(self.live_server_url + "/accounts/reset/done/")
        self.login("newreader", new_password)
        self.page.goto(reset)
        expect(self.page.get_by_role("heading", name="This link has expired")).to_be_visible()

    def test_mobile_search_reader_math_and_expandable_diff(self: "BrowserJourneys") -> None:
        paper = self.fixture_paper()
        change = self.database_call(
            lambda: propose(
                self.contributor,
                paper.pk,
                paper.current_id,
                {
                    "license": "CC-BY-4.0",
                    "primary_category": "math.NT",
                    "secondary_categories": [],
                    "title": "Browser paper",
                    "authors": "Ada Example",
                    "abstract": "A private-to-metadata abstract.",
                    "markdown": REVISED,
                    "explanation": "Correct the proof.",
                },
            )
        )
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.goto(self.live_server_url + "/")
        self.page.get_by_role("searchbox", name="Search papers", exact=True).fill("Ada")
        self.page.get_by_role("button", name="Search", exact=True).click()
        expect(self.page.locator(".paper-row")).to_have_count(1)
        expect(self.page.get_by_text("A private-to-metadata abstract.", exact=True)).to_have_count(
            0
        )
        self.assert_no_page_overflow()
        expect(self.page.get_by_role("link", name="Read paper")).to_have_count(0)
        self.page.get_by_role("link", name="Browser paper", exact=True).click()
        expect(self.page.get_by_role("heading", name="Abstract", exact=True)).to_be_visible()
        self.page.get_by_role("link", name="Read paper", exact=True).click()
        self.assert_math()
        self.assert_no_page_overflow()
        self.page.go_back()
        expect(self.page.get_by_role("heading", name="Reviews", exact=False)).to_be_visible()
        self.page.go_back()
        expect(self.page.get_by_role("searchbox", name="Search papers", exact=True)).to_have_value(
            "Ada"
        )
        self.page.goto(f"{self.live_server_url}/submissions/{change.pk}/")
        expect(self.page.get_by_role("region", name="Markdown source differences")).to_be_visible()
        self.assert_no_page_overflow()
        self.page.goto(self.live_server_url + "/")
        self.page.get_by_role("searchbox", name="Search papers", exact=True).fill(
            "no-matching-paper"
        )
        self.page.get_by_role("button", name="Search", exact=True).click()
        expect(
            self.page.locator(".empty-inline").filter(has_text="No papers found")
        ).to_be_visible()

    def test_find_in_paper_and_return(self: "BrowserJourneys") -> None:
        source = "# A **literal** [test]\n\n" + "An unrelated paragraph.\n\n" * 60
        paper = self.fixture_paper(source + "Another literal [test] here.")
        page = self.page
        page.goto(self.live_server_url + paper.current.read_url)
        page.keyboard.press("/")
        search = page.get_by_role("searchbox", name="Find in paper")
        expect(search).to_be_focused()
        search.fill("Literal [TEST]")
        expect(page.locator("#find-count")).to_have_text("1 / 2")
        search.press("Enter")
        expect(page.locator("#find-count")).to_have_text("2 / 2")
        self.assertGreater(page.evaluate("scrollY"), 500)
        self.assertEqual(
            page.evaluate("Array.from(CSS.highlights.get('find-active'))[0].toString()"),
            "literal [test]",
        )
        search.press("Shift+Enter")
        expect(page.locator("#find-count")).to_have_text("1 / 2")
        search.fill("unmatched?")
        expect(page.locator("#find-count")).to_have_text("No matches")
        expect(page.get_by_role("button", name="Next match")).to_be_disabled()
        search.press("Escape")
        expect(search).to_be_hidden()
        self.assertFalse(page.evaluate("CSS.highlights.has('find-active')"))
        expect(page.locator("#paper-text strong")).to_have_text("literal")

    def test_find_across_chapters_on_mobile(self: "BrowserJourneys") -> None:
        from publishing.test_chapters import course

        def book() -> Paper:
            return publish(self.owner, course())

        def abort_index(route: Route) -> None:
            route.abort()

        paper = self.database_call(book)
        page = self.page
        page.set_viewport_size({"width": 320, "height": 640})
        url = self.live_server_url + paper.current.read_url
        page.goto(self.live_server_url + "/")
        page.locator(".paper-title").first.click()
        page.get_by_role("link", name="Read paper", exact=True).click()
        expect(page).to_have_url(url)
        page.get_by_role("button", name="Find in paper").click()
        search = page.get_by_role("searchbox", name="Find in paper")
        search.fill("proof")
        expect(page.locator("#find-count")).to_have_text("2 matches")
        self.assert_no_page_overflow()
        page.route("**/*find=1", abort_index)
        page.get_by_role("button", name="Next match").click()
        expect(page).to_have_url(url + "?chapter=proof")
        expect(search).to_have_value("proof")
        expect(page.locator("#find-count")).to_have_text("1 / 2")
        page.get_by_role("button", name="Previous match").click()
        expect(page.locator("#find-count")).to_have_text("2 / 2")
        search.fill("topology")
        expect(page.locator("#find-count")).to_have_text("1 match")
        self.assert_no_page_overflow()
        page.get_by_role("button", name="Back to where you were").click()
        expect(page).to_have_url(url)
        expect(page.locator(".chapter-heading")).to_contain_text("Chapter 1 of 2")
        expect(search).to_be_hidden()

    def test_reader_contents_scroll_mobile_keyboard_and_icons(self: "BrowserJourneys") -> None:
        paragraph = "A paragraph long enough to give each section a real reading position.\n\n"
        source = "# Reading test\n\nIntroduction.\n\n## First section\n\n" + paragraph * 18
        source += "### A proof\n\n" + paragraph * 18 + "## Last section\n\n"
        source += "| Group | Field |\n| --- | --- |\n| C2 | Q |\n\n" + paragraph * 18
        paper = self.database_call(
            lambda: publish(
                self.owner,
                {
                    "license": "CC-BY-4.0",
                    "primary_category": "math.NT",
                    "secondary_categories": [],
                    "title": "Reading test",
                    "authors": "Ada",
                    "abstract": "Reader navigation test.",
                    "markdown": source,
                    "explanation": "Initial publication.",
                },
            )
        )
        reader_url = f"{self.live_server_url}/papers/{paper.pk}/read/"
        self.page.goto(reader_url)
        navigation = self.page.get_by_role("navigation", name="Table of contents")
        toggle = self.page.locator(".reader-contents summary")
        expect(navigation).to_be_hidden()
        paper_box = self.page.locator("#paper-text").bounding_box()
        toggle.click()
        expect(navigation).to_be_visible()
        self.assertEqual(self.page.locator("#paper-text").bounding_box(), paper_box)
        expect(navigation.get_by_role("link")).to_have_count(3)
        first = navigation.get_by_role("link", name="1 First section", exact=True)
        first.click()
        expect(navigation).to_be_hidden()
        expect(self.page.locator('[data-section="first-section"]')).to_have_attribute(
            "aria-current", "location"
        )
        self.page.locator("#a-proof").evaluate("element => element.scrollIntoView()")
        expect(self.page.locator('[data-section="a-proof"]')).to_have_attribute(
            "aria-current", "location"
        )
        self.page.reload()
        # Reload restores the scroll position, which may differ from the URL fragment.
        expect(self.page.locator('[data-section="a-proof"]')).to_have_attribute(
            "aria-current", "location"
        )
        self.assertTrue(
            self.page.locator("table").evaluate(
                'element => { const table = element.getBoundingClientRect(); const main = element.closest("main").getBoundingClientRect(); return Math.abs((table.left + table.right) - (main.left + main.right)) < 2; }'
            )
        )
        icon = self.page.locator('link[rel="icon"][type="image/svg+xml"]').get_attribute("href")
        self.assertEqual(self.context.request.get(self.live_server_url + icon).status, 200)
        self.assertIn(
            "img-src 'self'",
            self.context.request.get(reader_url).headers["content-security-policy"],
        )
        self.page.set_viewport_size({"width": 390, "height": 844})
        expect(navigation).not_to_be_visible()
        self.page.locator(".reader-contents summary").click()
        expect(navigation).to_be_visible()
        self.page.keyboard.press("Escape")
        expect(navigation).not_to_be_visible()
        self.page.keyboard.press("Enter")
        last = navigation.get_by_role("link", name="2 Last section", exact=True)
        last.click()
        expect(navigation).not_to_be_visible()
        expect(self.page.locator('[data-section="last-section"]')).to_have_attribute(
            "aria-current", "location"
        )
        expect(self.page.locator("#last-section")).to_be_focused()
        self.assertGreaterEqual(self.page.locator("#last-section").bounding_box()["y"], 60)
        self.assert_no_page_overflow()
        self.page.set_viewport_size({"width": 320, "height": 740})
        self.assert_no_page_overflow()
        self.page.emulate_media(media="print")
        expect(toggle).not_to_be_visible()
        self.page.emulate_media(media="screen")
        no_script = self.browser.new_context(
            java_script_enabled=False, viewport={"width": 320, "height": 740}
        )
        try:
            page = no_script.new_page()
            page.goto(reader_url)
            outline = page.get_by_role("navigation", name="Table of contents")
            expect(outline).to_be_hidden()
            page.locator(".reader-contents summary").click()
            expect(outline).to_be_visible()
            page.get_by_role("link", name="2 Last section", exact=True).click()
            expect(page).to_have_url(
                self.live_server_url + paper.current.read_url + "#last-section"
            )
            expect(page.locator("#last-section")).to_be_in_viewport()
        finally:
            no_script.close()

    def test_help_examples_render_and_link_without_publishing(self):
        self.page.goto(self.live_server_url + "/help/writing/")
        expect(self.page.locator("#example-math .katex-mathml")).to_have_count(2)
        expect(self.page.locator("#example-cd .katex-mathml")).to_have_count(1)
        expect(self.page.locator("#example-unnumbered .katex-tag")).to_have_count(0)
        expect(self.page.locator(".help-sample-source .katex")).to_have_count(0)
        expect(self.page.locator("#example-code .markdown-body pre code")).to_have_text(
            "print(2 + 2)\n"
        )
        reference = self.page.locator("#example-references .markdown-body p a").last
        reference.click()
        self.assertIn("#help-references-eq:area", self.page.url)
        expect(self.page.locator('[id="help-references-eq:area"]')).to_be_in_viewport()
        citation = self.page.locator(
            '#example-citation .markdown-body a[href^="#help-citation-bib-"]'
        )
        citation.click()
        expect(
            self.page.locator('#example-citation div[id^="help-citation-bib-"]')
        ).to_be_in_viewport()
        for name in ("tikzcd", "tikzpicture"):
            diagram = self.page.locator(f"#example-{name} .bm-tikz-rendered")
            diagram.scroll_into_view_if_needed()
            expect(diagram.locator("svg")).to_have_count(1)
            self.assertGreater(diagram.locator("svg").bounding_box()["height"], 20)
        expect(self.page.locator("mjx-merror, [data-mml-node='merror']")).to_have_count(0)
        self.assert_no_page_overflow()
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.assert_no_page_overflow()
        source = self.page.locator("#example-table .help-sample-source").bounding_box()
        result = self.page.locator("#example-table .help-sample-result").bounding_box()
        self.assertGreaterEqual(result["y"], source["y"] + source["height"])

    def test_bibliography_version_spacing_matches_each_surface(self: "BrowserJourneys") -> None:
        examples = Path(__file__).resolve().parents[1] / "publishing/data/help_examples"
        citation = (examples / "citation_details.md").read_text(encoding="utf-8")
        bibliography = (examples / "bibliography.yaml").read_text(encoding="utf-8")
        source = citation + "\n\n```bibliography\n" + bibliography + "```\n"
        paper = self.fixture_paper(source)
        self.login()
        self.page.goto(self.live_server_url + "/publish/")
        self.upload(source)
        expect(self.page.get_by_role("heading", name="Preview paper")).to_be_visible()

        folder = Path(os.environ["PEERPEDIA_BROWSER_ARTIFACTS"]) / self._testMethodName
        folder.mkdir(parents=True, exist_ok=True)
        measurements: dict[str, dict[str, float]] = {}
        for surface, url, article, expected_gap, expected_height in (
            ("preview", None, ".render-preview .markdown-body", 3.61, 66.77),
            (
                "help",
                self.live_server_url + "/help/writing/",
                "#example-citation_details .markdown-body",
                3.61,
                66.77,
            ),
            (
                "reader",
                self.live_server_url + paper.current.read_url,
                ".markdown-body",
                18.05,
                81.20,
            ),
        ):
            with self.subTest(surface=surface):
                if url:
                    self.page.goto(url)
                entry = self.page.locator(article + " .bm-bibliography-entry").filter(
                    has=self.page.locator(".bm-bibliography-version")
                )
                version = entry.locator(".bm-bibliography-version")
                expect(version).to_contain_text("2011")
                entry.screenshot(path=folder / f"{surface}.png")
                entry_box = entry.bounding_box()
                main_box = entry.locator(":scope > p").bounding_box()
                version_box = version.bounding_box()
                assert entry_box is not None and main_box is not None and version_box is not None
                gap = version_box["y"] - main_box["y"] - main_box["height"]
                height = entry_box["height"]
                measurements[surface] = {"gap": gap, "height": height}
                self.assertAlmostEqual(gap, expected_gap, delta=0.1)
                self.assertAlmostEqual(height, expected_height, delta=0.1)
        (folder / "metrics.json").write_text(json.dumps(measurements, indent=2) + "\n")

    def test_diagrams_in_reader_and_upload_preview(self: "BrowserJourneys") -> None:
        source = r"""# Diagrams

$$
\begin{CD}
A @>f>> B \\
@VgVV @VVhV \\
C @>k>> D
\end{CD}
$$

```tikz
\begin{tikzcd}
A \arrow[r, "f"] \arrow[d, "g"'] & B \arrow[d, "h"] \\
C \arrow[r, "k"'] & D
\end{tikzcd}
```

```tikz
\begin{tikzpicture}
\draw[blue, thick] (0,0) circle (1);
\end{tikzpicture}
```
"""
        paper = self.fixture_paper(source)
        compiler_requests = []
        self.context.on(
            "request",
            lambda request: (
                compiler_requests.append(request.url)
                if "diagram-worker" in request.url or "core.bin" in request.url
                else None
            ),
        )
        self.page.goto(f"{self.live_server_url}/papers/{paper.pk}/read/")
        expect(self.page.locator(".katex-mathml")).to_have_count(1)
        expect(self.page.locator(".bm-tikz-rendered svg")).to_have_count(2)
        self.assertEqual(compiler_requests, [])
        self.page.reload()
        expect(self.page.locator(".bm-tikz-rendered svg")).to_have_count(2)
        self.assertEqual(compiler_requests, [])
        folder = Path(os.environ["PEERPEDIA_BROWSER_ARTIFACTS"])
        folder.mkdir(parents=True, exist_ok=True)
        self.page.screenshot(path=str(folder / "diagrams-desktop.png"), full_page=True)
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.assert_no_page_overflow()
        self.page.set_viewport_size({"width": 1365, "height": 900})
        self.login()
        self.page.goto(self.live_server_url + "/publish/")
        self.upload(source.replace(r"\draw[blue, thick]", r"\invalidcommand"))
        expect(self.page.get_by_role("alert")).to_contain_text("TikZ")
        expect(self.page.get_by_role("button", name="Publish paper", exact=True)).to_have_count(0)
        self.upload(source)
        expect(self.page.get_by_role("heading", name="Preview paper")).to_be_visible()
        expect(self.page.locator(".bm-tikz-rendered svg")).to_have_count(2)
        self.assertEqual(compiler_requests, [])

    def test_diagram_output_removes_active_content(self):
        source = r"""```tikz
\begin{tikzpicture}
\draw (0,0)--(1,1);
\special{dvisvgm:raw <script>window.pwned=1</script>}
\end{tikzpicture}
```"""
        paper = self.fixture_paper(source)
        self.page.goto(f"{self.live_server_url}/papers/{paper.pk}/read/")
        output = self.page.locator(".bm-tikz-rendered")
        expect(output.locator("svg")).to_have_count(1)
        expect(output.locator("script,foreignObject,iframe,image,[onload]")).to_have_count(0)
        self.assertIsNone(self.page.evaluate("window.pwned"))

    def test_account_recovers_its_private_archived_source(self: "BrowserJourneys") -> None:
        self.login()
        self.page.get_by_role("link", name=re.compile(r"^Account(?:,|$)")).click()
        archive_link = self.page.get_by_role("link", name="Export old drafts", exact=True)
        expect(archive_link).to_have_count(0)
        draft = self.database_call(
            lambda: Draft.objects.create(
                owner=self.owner, data={"title": "Unpublished proof"}, markdown=SOURCE
            )
        )
        local_backup = json.dumps({"markdown": REVISED, "revision": 2})
        for user, contents in [(self.owner, local_backup), (self.contributor, "another account")]:
            self.page.evaluate(
                "([key, contents]) => localStorage.setItem(key, contents)",
                [f"peerpedia:draft:{user.pk}:{draft.pk}:tab-1", contents],
            )
        self.page.reload()
        expect(
            self.page.get_by_role("navigation", name="Main navigation").get_by_role(
                "link", name="Export old drafts", exact=True
            )
        ).to_have_count(0)
        archive_link.click()
        expect(self.page.get_by_role("heading", name="Unpublished proof")).to_be_visible()
        with self.page.expect_download() as download:
            self.page.get_by_role("link", name="Download ZIP").click()
        with zipfile.ZipFile(download.value.path()) as archive:
            self.assertEqual(archive.read("paper.md"), SOURCE.encode())
            self.assertEqual(json.loads(archive.read("paper.json"))["title"], "Unpublished proof")
        backups = self.page.get_by_role("link", name=re.compile("Download browser backup"))
        expect(backups).to_have_count(1)
        with self.page.expect_download() as local_download:
            backups.click()
        self.assertEqual(Path(local_download.value.path()).read_bytes(), local_backup.encode())
        self.assertEqual(self.database_call(Submission.objects.count), 0)

    def test_access_token_creation_one_time_display_and_revocation(self: "BrowserJourneys") -> None:
        self.login()
        self.page.get_by_role("link", name=re.compile(r"^Account(?:,|$)")).click()
        self.page.get_by_role("link", name="Access tokens", exact=True).click()
        self.page.get_by_label("Name:", exact=True).fill("Local assistant")
        self.page.get_by_label("Confirm your password:", exact=True).fill(PASSWORD)
        self.page.get_by_role("button", name="Create token", exact=True).click()
        expect(self.page.get_by_role("heading", name="Copy your token now")).to_be_visible()
        raw = self.page.locator("#new-token").inner_text()
        identity = self.context.request.get(
            self.live_server_url + "/api/v1/me/", headers={"Authorization": "Bearer " + raw}
        )
        self.assertEqual(identity.status, 200)
        self.assertEqual(identity.json()["scopes"], ["propose"])
        self.page.goto(self.live_server_url + "/accounts/tokens/")
        expect(self.page.locator("#new-token")).to_have_count(0)
        self.page.get_by_role("button", name="Revoke Local assistant", exact=True).click()
        expect(self.page.get_by_role("status")).to_contain_text("Access token revoked")
        self.assertEqual(
            self.context.request.get(
                self.live_server_url + "/api/v1/me/", headers={"Authorization": "Bearer " + raw}
            ).status,
            401,
        )

    def test_subject_upload_cross_list_filter_and_mobile(self: "BrowserJourneys") -> None:
        self.login()
        self.page.goto(self.live_server_url + "/publish/")
        self.page.get_by_text("Cross-list subjects (optional)", exact=True).click()
        self.page.get_by_label("Find a cross-list subject").fill("hep-th")
        expect(self.page.get_by_label("math.GR — Group Theory", exact=True)).not_to_be_visible()
        self.page.get_by_label("hep-th — High Energy Physics - Theory", exact=True).check()
        self.page.get_by_label("Find a cross-list subject").fill("unmatched-filter")
        expect(
            self.page.get_by_label("hep-th — High Energy Physics - Theory", exact=True)
        ).to_be_visible()
        self.upload()
        subjects = self.page.locator(".subject-tags")
        expect(subjects.get_by_role("link", name=re.compile("math.NT.*Primary"))).to_be_visible()
        expect(subjects.get_by_role("link", name=re.compile("hep-th"))).to_be_visible()
        self.page.get_by_label("Content license:", exact=True).select_option("CC-BY-4.0")
        self.page.get_by_label("I have authority to submit", exact=False).check()
        self.page.get_by_role("button", name="Publish paper", exact=True).click()
        self.page.get_by_text("Publication details", exact=True).click()
        expect(
            self.page.get_by_role("link", name="hep-th — High Energy Physics - Theory", exact=True)
        ).to_be_visible()
        self.page.get_by_role(
            "link", name="hep-th — High Energy Physics - Theory", exact=True
        ).click()
        expect(self.page.get_by_label("Subject", exact=True)).to_have_value("hep-th")
        expect(self.page.get_by_role("link", name="Browser paper", exact=True)).to_be_visible()
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.get_by_role("searchbox", name="Search papers", exact=True).fill("Ada")
        self.page.get_by_label("Sort by").select_option("rating")
        self.page.get_by_role("button", name="Search", exact=True).click()
        expect(self.page.get_by_label("Subject", exact=True)).to_have_value("hep-th")
        expect(self.page.get_by_role("link", name="Browser paper", exact=True)).to_be_visible()
        self.assert_no_page_overflow()
        self.page.get_by_label("Subject", exact=True).select_option("math.PR")
        self.page.get_by_role("button", name="Search", exact=True).click()
        expect(
            self.page.locator(".empty-inline").filter(has_text="No papers found")
        ).to_be_visible()

    @override_settings(
        GOOGLE_LOGIN_ENABLED=True,
        SOCIALACCOUNT_PROVIDERS={
            "google": {
                "APP": {
                    "client_id": "browser-test-client",
                    "secret": "browser-test-secret",
                    "key": "",
                },
                "SCOPE": ["openid", "email", "profile"],
                "OAUTH_PKCE_ENABLED": True,
            }
        },
    )
    def test_google_signin_button_privacy_and_account_settings(self: "BrowserJourneys") -> None:
        from urllib.parse import parse_qs

        # Intercept the first hop: Chromium does not route every hop in a redirected
        # request. Fetch only our POST, record its Location, and stop before Google.
        destinations = []

        def capture_google_redirect(route):
            response = route.fetch(max_redirects=0)
            self.assertEqual(response.status, 302)
            destinations.append(response.headers["location"])
            route.fulfill(
                status=200, content_type="text/html", body="<h1>Google test destination</h1>"
            )

        route_url = self.live_server_url + "/accounts/google/login/"
        self.context.route(route_url, capture_google_redirect)
        self.page.goto(self.live_server_url + "/accounts/login/")
        expect(self.page.get_by_role("button", name="Continue with Google")).to_be_visible()
        self.page.get_by_role("button", name="Continue with Google").click()
        expect(self.page.get_by_role("heading", name="Google test destination")).to_be_visible()
        self.context.unroute(route_url, capture_google_redirect)
        self.assertEqual(len(destinations), 1)
        self.assertEqual(urlsplit(destinations[0]).hostname, "accounts.google.com")
        query = parse_qs(urlsplit(destinations[0]).query)
        self.assertEqual(
            query["redirect_uri"], [self.live_server_url + "/accounts/google/login/callback/"]
        )
        self.assertEqual(query["code_challenge_method"], ["S256"])
        self.assertEqual(set(query["scope"][0].split()), {"openid", "email", "profile"})
        self.page.goto(
            self.live_server_url + "/accounts/google/login/callback/?state=wrong&code=invalid"
        )
        expect(
            self.page.get_by_role("heading", name="Sign-in could not be completed")
        ).to_be_visible()
        self.login("owner")
        self.page.get_by_role("link", name=re.compile(r"^Account(?:,|$)")).click()
        expect(self.page.get_by_role("heading", name="Account", exact=True)).to_be_visible()
        self.page.get_by_label("Confirm your password").fill("wrong-password")
        self.page.get_by_role("button", name="Connect Google").click()
        expect(
            self.page.get_by_text("Incorrect password. Google was not connected.")
        ).to_be_visible()
        self.page.goto(self.live_server_url + "/privacy/")
        expect(self.page.get_by_role("heading", name="Privacy", exact=True)).to_be_visible()

    def test_dated_snapshot_citation_remains_pinned_after_revision(self: "BrowserJourneys") -> None:
        from publishing.services import decide
        from publishing.tests import document

        paper = self.fixture_paper()
        first = paper.current
        self.page.goto(self.live_server_url + "/")
        self.page.get_by_role("link", name="Browser paper", exact=True).click()
        link = self.page.get_by_role("link", name="Read paper")
        expect(link).to_have_attribute("href", first.read_url)
        link.click()
        expect(self.page).to_have_url(self.live_server_url + first.read_url)
        self.page.locator(".reader-snapshot summary").click()
        expect(self.page.get_by_role("link", name="Snapshot " + first.public_id)).to_be_visible()
        expect(self.page.locator(".reader-snapshot")).to_contain_text("Latest accepted")
        self.page.locator(".reader-snapshot summary").click()
        self.page.get_by_role("button", name="Copy reference to Browser paper", exact=True).click()
        expect(self.page.locator("#reference-permalink")).to_have_value(
            self.live_server_url + first.read_url
        )
        expect(self.page.locator("#reference-citation")).to_have_value(
            re.compile(re.escape(first.public_id))
        )
        expect(self.page.locator("#reference-paper")).to_have_value(
            self.live_server_url + paper.get_absolute_url()
        )
        folder = Path(os.environ["PEERPEDIA_BROWSER_ARTIFACTS"]) / "dated-labels"
        folder.mkdir(parents=True, exist_ok=True)
        self.page.screenshot(path=str(folder / "snapshot-citation.png"))
        self.page.get_by_role("button", name="Close reference tools", exact=True).click()
        revised = self.database_call(
            lambda: propose(
                self.contributor,
                paper.pk,
                first.pk,
                document(title="Revised title", markdown="# Revised title\n\nImproved proof."),
            )
        )
        self.page.goto(self.live_server_url + revised.read_url)
        expect(self.page.locator(".reader-snapshot")).to_contain_text("Pending")
        self.database_call(lambda: decide(self.owner, revised.pk, "accepted"))
        self.page.goto(self.live_server_url + first.read_url)
        expect(self.page.locator(".markdown-body")).to_contain_text("Original proof")
        expect(self.page.locator(".reader-snapshot")).not_to_contain_text("Latest accepted")
        self.page.goto(self.live_server_url + paper.get_absolute_url())
        link = self.page.get_by_role("link", name="Read paper")
        expect(link).to_have_attribute("href", revised.read_url)
        link.click()
        expect(self.page).to_have_url(self.live_server_url + revised.read_url)
        expect(self.page.locator(".markdown-body")).to_contain_text("Improved proof")
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.assert_no_page_overflow()
        self.page.screenshot(path=str(folder / "mobile-reader.png"), full_page=True)

    def test_long_phone_contents_can_be_closed_after_scrolling(self: "BrowserJourneys") -> None:
        from publishing.documents import combined

        chapters = [
            {"id": f"part-{n}", "title": f"Part {n}", "markdown": f"# Part {n}\n\nBody.\n"}
            for n in range(1, 17)
        ]
        paper = self.fixture_paper(combined(chapters), chapters=chapters)
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.goto(self.live_server_url + paper.current.read_url)
        toggle = self.page.locator(".reader-contents summary")
        navigation = self.page.get_by_role("navigation", name="Chapters", exact=True)
        expect(navigation).to_be_hidden()
        toggle.click()
        expect(toggle).to_have_accessible_name("Close contents")
        self.assertLessEqual(
            self.page.locator(".reader-outline").bounding_box()["height"], 844 * 0.25
        )
        last_chapter = navigation.get_by_role("link", name="16. Part 16", exact=True)
        last_chapter.scroll_into_view_if_needed()
        expect(toggle).to_be_in_viewport()
        toggle.click()
        expect(navigation).to_be_hidden()
        toggle.click()
        last_chapter.click()
        expect(self.page.locator(".chapter-heading")).to_contain_text("Chapter 16 of 16")
        expect(navigation).to_be_hidden()

    def test_cross_chapter_references_and_reading_progress(self: "BrowserJourneys") -> None:
        from publishing.test_chapters import course

        paper = self.database_call(lambda: publish(self.owner, course()))
        self.login()
        self.page.goto(self.live_server_url + f"/papers/{paper.pk}/read/?chapter=intro")
        self.page.get_by_role("link", name="(2.1)", exact=True).click()
        expect(self.page).to_have_url(re.compile(r"chapter=proof#eq(?::|%3A)one"))
        expect(self.page.get_by_role("button", name="Back to where you were")).to_be_visible()
        self.page.get_by_role("button", name="Back to where you were").click()
        expect(self.page).to_have_url(re.compile(r"chapter=intro$"))
        expect(self.page.get_by_role("button", name="Mark complete and continue")).to_have_count(0)
        self.page.get_by_role("link", name="Next chapter").click()
        expect(self.page).to_have_url(re.compile(r"chapter=proof$"))
        self.page.set_viewport_size({"width": 390, "height": 844})
        chapters = self.page.get_by_role("navigation", name="Chapters", exact=True)
        expect(chapters).to_be_hidden()
        self.page.locator(".reader-contents summary").click()
        expect(chapters.get_by_role("link", name="1. Introduction", exact=True)).to_be_visible()
        self.page.locator(".reader-contents summary").click()
        self.page.get_by_role("link", name="Previous chapter").click()
        expect(self.page).to_have_url(re.compile(r"chapter=intro$"))
        self.assert_no_page_overflow()

    def test_visitor_resume_opens_saved_chapter_in_one_navigation(self: "BrowserJourneys") -> None:
        from publishing.test_chapters import course

        paper = self.database_call(lambda: publish(self.owner, course()))
        self.page.goto(self.live_server_url + paper.get_absolute_url())
        self.page.evaluate(
            "key => localStorage.setItem(key, JSON.stringify({chapter: 'proof', position: 0.5}))",
            f"peerpedia:reading:visitor:{paper.pk}",
        )
        self.page.reload()
        documents: list[str] = []

        def record_document(request: Request) -> None:
            if request.is_navigation_request():
                documents.append(request.url)

        self.page.on("request", record_document)
        self.page.get_by_role("link", name="Read paper", exact=True).click()
        expect(self.page.locator(".chapter-heading")).to_contain_text("Chapter 2 of 2")
        self.assertEqual(
            documents, [self.live_server_url + paper.current.read_url + "?chapter=proof&resume=1"]
        )
        self.page.goto(self.live_server_url + paper.current.read_url + "#motivation")
        expect(self.page.locator(".chapter-heading")).to_contain_text("Chapter 1 of 2")
        expect(self.page.locator("#motivation")).to_be_in_viewport()
