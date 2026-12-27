from unittest.mock import patch
from django.core.exceptions import PermissionDenied
from django.test import Client, TestCase, override_settings
from django.urls import reverse

from accounts.models import User
from . import bananamark
from .licensing import VERSION, acceptance
from .models import Comment, Notification, Review, Submission
from .notifications import destination
from .services import decide, propose, publish
from .test_chapters import course
from .test_support import consenting_user
from .tests import document


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class GuestEditorTests(TestCase):
    def setUp(self: "GuestEditorTests") -> None:
        self.owner = consenting_user("owner", email_verified=True)
        self.paper = publish(self.owner, course())
        self.base = self.paper.current
        self.edit = reverse("edit_paper", args=[self.paper.pk]) + "?chapter=proof"
        self.comment = reverse("comment", args=[self.base.pk])
        self.review = reverse("review", args=[self.paper.pk])
        self.guest = {"guest_name": "Sam", "version": VERSION, "agree": "on"}
        self.changes = {
            "base": str(self.base.pk),
            "markdown": "# Improved proof\n\n```math {@eq:one}\nx=2\n```\n",
            "explanation": "Correct equation",
        }

    def test_guest_review_and_confirm_preserve_book_and_require_author_decision(
        self: "GuestEditorTests",
    ) -> None:
        with patch(
            "publishing.bananamark.request", side_effect=AssertionError("Unexpected render")
        ):
            self.assertContains(self.client.get(self.edit), "# A proof")
        bananamark._request.cache_clear()
        preview = self.client.post(self.edit, self.changes)
        self.assertContains(preview, "Improved proof")
        self.assertContains(preview, "katex")
        self.assertFalse(self.paper.submissions.exclude(pk=self.base.pk).exists())
        confirm = {"action": "confirm", "token": preview.context["token"], **self.guest}
        for missing in ("rights_confirmed", "agree", "version"):
            invalid = {**confirm, "rights_confirmed": "on", missing: ""}
            self.assertEqual(self.client.post(self.edit, invalid).status_code, 400)
        self.assertEqual(User.objects.count(), 1)
        confirm["rights_confirmed"] = "on"
        misses = bananamark._request.cache_info().misses
        self.assertEqual(self.client.post(self.edit, confirm).status_code, 302)
        self.assertEqual(self.client.post(self.edit, confirm).status_code, 302)
        self.assertEqual(bananamark._request.cache_info().misses, misses)
        proposal = Submission.objects.get(base=self.base)
        self.assertEqual(proposal.chapters[0], self.base.chapters[0])
        self.assertEqual(proposal.chapters[1]["markdown"], self.changes["markdown"])
        self.assertEqual(proposal.bibliography, self.base.bibliography)
        self.assertEqual(proposal.license_code, self.base.license_code)
        self.assertEqual(proposal.status, "pending")
        self.assertIn("Guest", proposal.contributor_name)
        self.assertIn("Sam", proposal.contributor_name)
        self.assertFalse(proposal.contributor.has_usable_password())
        self.assertFalse(proposal.contributor.email_verified)
        self.assertEqual(proposal.agreement, acceptance(proposal.contributor))
        self.paper.refresh_from_db()
        self.assertEqual(self.paper.current_id, self.base.pk)
        with self.assertRaises(PermissionDenied):
            publish(proposal.contributor, document())
        with self.assertRaises(PermissionDenied):
            decide(proposal.contributor, proposal.pk, "accepted")
        decide(self.owner, proposal.pk, "accepted")
        self.paper.refresh_from_db()
        self.assertEqual(self.paper.current_id, proposal.pk)

    def test_reject_stale_or_tampered_preview_and_hidden_paper(self: "GuestEditorTests") -> None:
        preview = self.client.post(self.edit, self.changes)
        self.assertEqual(preview.status_code, 200)
        token = preview.context["token"]
        data = {"action": "confirm", "token": token, "rights_confirmed": "on", **self.guest}
        self.assertEqual(
            self.client.post(self.edit, {**data, "token": token + "x"}).status_code, 400
        )
        self.assertEqual(
            self.client.post(self.edit.replace("proof", "intro"), data).status_code, 400
        )
        self.assertEqual(Client().post(self.edit, data).status_code, 400)
        change = propose(self.owner, self.paper.pk, self.base.pk, course())
        decide(self.owner, change.pk, "accepted")
        self.assertEqual(self.client.post(self.edit, data).status_code, 409)
        self.assertEqual(self.client.post(self.edit, self.changes).status_code, 409)
        self.paper.is_hidden = True
        self.paper.save(update_fields=["is_hidden"])
        self.assertEqual(self.client.get(self.edit).status_code, 404)
        self.assertEqual(
            self.client.post(self.comment, {**self.guest, "text": "Hidden"}).status_code, 404
        )
        self.assertEqual(User.objects.count(), 1)

    def test_guest_comments_require_current_consent_are_escaped_and_limited(
        self: "GuestEditorTests",
    ) -> None:
        data = {**self.guest, "text": "<b>Question</b>"}
        for invalid in (
            {"agree": ""},
            {"version": "old"},
            {"text": " "},
            {"guest_name": "<owner>"},
        ):
            self.assertEqual(self.client.post(self.comment, {**data, **invalid}).status_code, 400)
        self.assertFalse(Comment.objects.exists())
        self.assertEqual(User.objects.count(), 1)
        self.assertEqual(self.client.post(self.comment, data).status_code, 302)
        item = Comment.objects.get()
        self.assertEqual(
            destination(Notification.objects.get(user=self.owner)),
            self.base.get_absolute_url() + "#conversation",
        )
        self.assertIn("Guest", item.user.username)
        self.assertIsNotNone(acceptance(item.user))
        self.assertContains(
            self.client.get(self.base.get_absolute_url()), "&lt;b&gt;Question&lt;/b&gt;"
        )
        self.assertContains(self.client.post(reverse("publish")), "Corresponding author")
        with patch("accounts.security.consume_limit", return_value=False):
            self.assertEqual(self.client.post(self.comment, data).status_code, 429)
            self.assertEqual(self.client.post(self.edit, self.changes).status_code, 429)
        self.assertEqual(Comment.objects.count(), 1)

    def test_guest_rating_is_editable_only_in_its_session(self: "GuestEditorTests") -> None:
        data = {**self.guest, "score": 5, "text": "<b>Useful</b>"}
        self.client.post(self.comment, {**self.guest, "text": "One question."})
        detail = self.paper.get_absolute_url()
        self.assertRedirects(self.client.post(self.review, data), detail + "#reviews")
        original = Review.objects.get()
        self.assertEqual(original.user, Comment.objects.get().user)
        self.assertFalse(original.user.is_active)
        self.assertIsNotNone(acceptance(original.user))
        self.assertEqual(Notification.objects.get(kind="review").actor, original.user)
        page = self.client.get(detail)
        self.assertContains(page, "&lt;b&gt;Useful&lt;/b&gt;")
        self.assertEqual(page.context["own_review"], original)
        other = Client()
        self.assertIsNone(other.get(detail).context["own_review"])
        self.assertEqual(other.post(self.review, {**data, "score": 1}).status_code, 302)
        self.client.post(self.comment, {**self.guest, "guest_name": "Other", "text": "Thanks"})
        self.assertEqual(
            self.client.post(self.review, {**data, "guest_name": "Other", "score": 3}).status_code,
            302,
        )
        original.refresh_from_db()
        self.assertEqual(original.score, 3)
        self.assertIn("Sam", original.user.username)
        self.assertEqual(self.client.get(detail).context["stats"], {"average": 2.0, "count": 2})
        original.is_hidden = True
        original.save(update_fields=["is_hidden"])
        self.assertEqual(self.client.post(self.review, data).status_code, 403)
        self.assertEqual(self.client.get(detail).context["stats"], {"average": 1.0, "count": 1})

    def test_guest_rating_requires_valid_consent_and_limits_attempts(
        self: "GuestEditorTests",
    ) -> None:
        data = {**self.guest, "score": 4, "text": "Clear."}
        self.assertEqual(self.client.get(self.review).status_code, 405)
        self.assertEqual(Client(enforce_csrf_checks=True).post(self.review, data).status_code, 403)
        for invalid in (
            {"agree": ""},
            {"version": "old"},
            {"text": " "},
            {"score": 6},
            {"guest_name": "<Sam>"},
        ):
            response = self.client.post(self.review, {**data, **invalid})
            self.assertContains(response, "Guest name", status_code=400)
        self.assertFalse(Review.objects.exists())
        self.assertEqual(User.objects.count(), 1)
        self.assertEqual(self.client.post(self.review, {**data, "guest_name": ""}).status_code, 302)
        self.assertEqual(Client().post(self.review, data).status_code, 429)
        self.assertEqual(Review.objects.count(), 1)
        self.paper.is_hidden = True
        self.paper.save(update_fields=["is_hidden"])
        self.assertEqual(
            self.client.post(self.review, data, REMOTE_ADDR="192.0.2.1").status_code, 404
        )

    def test_guest_limits_follow_address_even_after_renaming(self: "GuestEditorTests") -> None:
        for i in range(13):
            data = {**self.guest, "text": "Hello", "guest_name": f"Visitor {i}"}
            response = self.client.post(self.comment, data)
            self.assertEqual(response.status_code, 302 if i < 12 else 429)
        for i in range(7):
            preview = self.client.post(self.edit, {**self.changes, "explanation": f"Edit {i}"})
            confirm = {
                **self.guest,
                "action": "confirm",
                "token": preview.context["token"],
                "rights_confirmed": "on",
            }
            response = self.client.post(self.edit, confirm)
            self.assertEqual(response.status_code, 302 if i < 6 else 429)
        self.assertEqual(Comment.objects.count(), 12)
        self.assertEqual(Submission.objects.filter(base=self.base).count(), 6)

    def test_account_without_agreement_cannot_bypass_consent(self: "GuestEditorTests") -> None:
        other = User.objects.create_user("reader", "reader@example.com")
        self.client.force_login(other)
        data = {**self.guest, "text": "Hello", "score": 4}
        for url in (self.review, self.comment):
            self.assertRedirects(
                self.client.post(url, data),
                reverse("verification_needed"),
                fetch_redirect_response=False,
            )
        from allauth.account.models import EmailAddress

        EmailAddress.objects.create(user=other, email=other.email, verified=True)
        for url in (self.edit, self.comment, self.review):
            response = self.client.post(url, data)
            self.assertTrue(response.url.startswith(reverse("agreements")))
        self.assertFalse(Comment.objects.exists())

    def test_verified_editor_preserves_identity_and_blocks_noop(self: "GuestEditorTests") -> None:
        self.client.force_login(self.owner)
        paper = publish(self.owner, document())
        url = reverse("edit_paper", args=[paper.pk])
        changes = {**self.changes, "base": str(paper.current_id)}
        self.assertEqual(
            self.client.post(url, {**changes, "markdown": paper.current.markdown}).status_code, 400
        )
        preview = self.client.post(url, changes)
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(
            self.client.post(
                url,
                {
                    "action": "confirm",
                    "token": preview.context["token"],
                    "rights_confirmed": "on",
                    **self.guest,
                },
            ).status_code,
            302,
        )
        self.assertEqual(Submission.objects.get(base=paper.current).contributor, self.owner)
