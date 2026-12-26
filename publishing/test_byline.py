from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils.html import strip_tags

from .services import decide, propose, publish
from .test_support import consenting_user
from .tests import document


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class BylineTests(TestCase):
    def test_one_name_for_owner_and_editor_across_surfaces(self: "BylineTests") -> None:
        owner = consenting_user("AlexChen", email_verified=True)
        paper = publish(owner, document(authors="Alex Chen"))
        original = paper.current
        for change in ("First", "Second"):
            revision = propose(
                owner,
                paper.pk,
                paper.current_id,
                document(authors="Alex Chen", markdown=f"# {change} change"),
            )
            decide(owner, revision.pk, "accepted")
            paper.refresh_from_db()
        self.assertEqual(paper.byline, ["Alex Chen"])
        self.assertEqual(paper.current.byline, paper.byline)
        self.assertEqual(original.calculate_hash(), original.hash)
        label = "Alex Chen · Corresponding author"
        for url in (reverse("browse"), paper.get_absolute_url(), paper.read_url, original.read_url):
            with self.subTest(url=url):
                page = self.client.get(url)
                self.assertEqual(strip_tags(page.content.decode()).count(label), 1)
                self.assertNotContains(page, "AlexChen")
        citation = self.client.get(paper.read_url).context["citation_config"]["text"]
        self.assertTrue(citation.startswith("Alex Chen. "))
        preview = self.client.post(
            reverse("edit_paper", args=[paper.pk]),
            {
                "base": paper.current_id,
                "markdown": "A new edit",
                "explanation": "Correction",
            },
        )
        self.assertEqual(strip_tags(preview.content.decode()).count(label), 1)
        self.assertNotContains(preview, "AlexChen")
        current = self.client.get(f"/api/v1/papers/{paper.pk}/").json()["current"]
        self.assertEqual(current["authors"], paper.byline)
        self.assertEqual(current["corresponding_author"], "Alex Chen")
        for query in ("Alex Chen", "AlexChen"):
            result = self.client.get("/api/v1/papers/", {"q": query}).json()["papers"][0]
            self.assertEqual(result["authors"], "Alex Chen")
            self.assertEqual(result["corresponding_author"], "Alex Chen")

    def test_distinct_names_and_history_are_preserved(self: "BylineTests") -> None:
        owner = consenting_user("alexchen", email_verified=True)
        editor = consenting_user("Zoe", email_verified=True)
        paper = publish(owner, document(authors="Alex Chen\nBo Sun\nAnna Bel\nAnn Abel"))
        original = paper.current
        revision = propose(editor, paper.pk, paper.current_id, document(markdown="# New result"))
        decide(owner, revision.pk, "accepted")
        paper.refresh_from_db()
        self.assertEqual(paper.byline, ["Alex Chen", "Ann Abel", "Anna Bel", "Bo Sun", "Zoe"])
        self.assertNotIn("Zoe", original.byline)
        detail = self.client.get(paper.get_absolute_url())
        self.assertContains(detail, "Ann Abel, Anna Bel, Bo Sun, Zoe")
        self.assertContains(detail, "Alex Chen", count=1)
        self.assertIn("Alex Chen · Corresponding author", strip_tags(detail.content.decode()))
