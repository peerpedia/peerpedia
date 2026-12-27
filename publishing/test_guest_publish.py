from unittest.mock import patch
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase
from django.urls import reverse

from accounts.models import User
from . import bananamark
from .licensing import VERSION
from .models import Paper, Submission
from .services import propose
from .test_support import consenting_user
from .tests import document


class GuestPublicationTests(TestCase):
    def setUp(self: "GuestPublicationTests") -> None:
        self.url = reverse("publish")
        self.form = {
            **document(),
            "corresponding_author": "Ada Example",
            "authors": "Bo Example",
            "source": "# A new paper",
        }
        self.consent = {
            "action": "confirm",
            "license": "CC-BY-4.0",
            "version": VERSION,
            "agree": "on",
            "rights_confirmed": "on",
        }

    def preview(self: "GuestPublicationTests") -> dict[str, str]:
        response = self.client.post(self.url, self.form)
        self.assertContains(response, "Publish paper")
        return {**self.consent, "token": response.context["token"]}

    def test_private_preview_rights_agreement_and_replay(self: "GuestPublicationTests") -> None:
        self.assertContains(self.client.get(self.url), 'id="paper-editor"')
        for author in ("", "A\nB", "A\u2028B"):
            response = self.client.post(self.url, {**self.form, "corresponding_author": author})
            self.assertContains(response, "id_corresponding_author_error")
        data = self.preview()
        misses = bananamark._request.cache_info().misses
        self.assertEqual(Client().post(self.url, data).status_code, 400)
        for key in ("agree", "rights_confirmed", "version", "license"):
            self.assertEqual(self.client.post(self.url, {**data, key: ""}).status_code, 400)
        self.assertFalse(User.objects.exists())
        with patch("accounts.security.consume_limit", side_effect=[True, False]):
            self.assertEqual(self.client.post(self.url, data).status_code, 429)
        self.assertFalse(Paper.objects.exists())
        response = self.client.post(self.url, data)
        self.assertEqual(response.status_code, 201)
        secret = response.context["management_key"]
        self.assertIn("no-store", response["Cache-Control"])
        self.assertEqual(bananamark._request.cache_info().misses, misses)
        paper = Paper.objects.get()
        self.assertFalse(paper.owner.is_active)
        self.assertEqual(paper.corresponding_name, "Ada Example")
        self.assertEqual(paper.byline, ["Ada Example", "Bo Example"])
        self.assertNotEqual(paper.management_digest, secret)
        self.assertRedirects(self.client.post(self.url, data), paper.get_absolute_url())
        self.assertEqual(Submission.objects.count(), 1)
        for url in (
            paper.get_absolute_url(),
            paper.read_url,
            f"/api/v1/papers/{paper.pk}/",
            paper.current.manifest_url,
        ):
            public = Client().get(url)
            self.assertNotContains(public, secret)
            self.assertNotContains(public, paper.management_digest)

    def test_file_and_online_edits_survive_return(self: "GuestPublicationTests") -> None:
        for source in ("", "   ", "![Unsupported](file.jpg)"):
            invalid = self.client.post(self.url, {**self.form, "source": source})
            self.assertIn("file", invalid.context["form"].errors)
            self.assertEqual(invalid.context["source"], source)
        source = "# File source\n\n$x$"
        data = {**self.form, "file": SimpleUploadedFile("demo.md", source.encode())}
        response = self.client.post(self.url, data)
        token = response.context["token"]
        back = self.client.post(self.url, {"token": token, "action": "edit"})
        self.assertContains(back, "# File source")
        self.assertContains(back, 'value="Ada Example"')
        updated = self.client.post(
            self.url, {**self.form, "token": token, "source": "# Updated source"}
        )
        self.assertContains(updated, "Updated source")
        self.assertNotContains(updated, "File source")
        self.assertFalse(Paper.objects.exists())

    def test_management_is_scoped_to_one_paper(self: "GuestPublicationTests") -> None:
        publication = self.client.post(self.url, self.preview())
        secret = publication.context["management_key"]
        paper = Paper.objects.get()
        first = paper.current
        manage = reverse("manage_paper", args=[paper.pk])
        toggle = reverse("wiki_mode", args=[paper.pk])
        owner = Client()
        self.assertNotContains(owner.get(paper.get_absolute_url()), "Enable wiki editing")
        self.assertEqual(owner.post(manage, {"key": "wrong"}).status_code, 400)
        self.assertNotEqual(
            owner.post(toggle, {"mode": "on", "base": first.pk}).get("Location"),
            paper.get_absolute_url(),
        )
        self.assertRedirects(owner.post(manage, {"key": secret}), paper.get_absolute_url())
        self.assertContains(owner.get(paper.get_absolute_url()), "Enable wiki editing")
        member = consenting_user("writer", email_verified=True)
        proposal = propose(member, paper.pk, first.pk, document(markdown="A correction"))
        decision = reverse("decision", args=[proposal.pk])
        self.assertContains(owner.get(proposal.get_absolute_url()), "Accept proposal")
        self.assertEqual(owner.post(decision, {"action": "accepted"}).status_code, 302)
        paper.refresh_from_db()
        self.assertEqual(paper.current_id, proposal.pk)
        self.assertEqual(owner.post(toggle, {"mode": "on", "base": proposal.pk}).status_code, 302)
        restore = reverse("restore_version", args=[paper.pk, first.pk])
        self.assertEqual(owner.post(restore, {"base": proposal.pk}).status_code, 302)
        paper.refresh_from_db()
        self.assertEqual(paper.current.restored_from_id, first.pk)
        self.client.post(self.url, self.preview())
        other = Paper.objects.exclude(pk=paper.pk).get()
        self.assertEqual(
            owner.post(reverse("manage_paper", args=[other.pk]), {"key": secret}).status_code, 400
        )
        self.assertNotContains(owner.get(other.get_absolute_url()), "Enable wiki editing")
        owner.post(reverse("wiki_mode", args=[other.pk]), {"mode": "on", "base": other.current_id})
        other.refresh_from_db()
        self.assertFalse(other.wiki_enabled)
        owner.post(manage, {"action": "lock"})
        self.assertNotContains(owner.get(paper.get_absolute_url()), "Disable wiki editing")
