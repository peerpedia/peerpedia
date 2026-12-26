import time
from django.contrib.auth.models import Permission
from django_otp import DEVICE_ID_SESSION_KEY
from django_otp.plugins.otp_totp.models import TOTPDevice
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from django.urls import reverse

from accounts.models import User
from .licensing import VERSION
from .models import Decision, Notification, Submission
from .notifications import destination
from .services import decide, propose, publish
from .test_chapters import course
from .test_support import consenting_user
from .tests import document


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class WikiTests(TestCase):
    def setUp(self: "WikiTests") -> None:
        self.owner = consenting_user("owner", email_verified=True)
        self.other = consenting_user("zoe", email_verified=True)
        self.paper = publish(self.owner, course())
        self.first = self.paper.current
        self.toggle = reverse("wiki_mode", args=[self.paper.pk])
        self.edit = reverse("edit_paper", args=[self.paper.pk]) + "?chapter=proof"
        self.restore = reverse("restore_version", args=[self.paper.pk, self.first.pk])
        self.owner_client = Client()
        self.owner_client.force_login(self.owner)
        self.guest = {
            "version": VERSION,
            "agree": "on",
            "guest_name": "Ada",
            "rights_confirmed": "on",
        }

    def mode(self: "WikiTests", enabled: bool = True) -> None:
        self.paper.refresh_from_db()
        result = self.owner_client.post(
            self.toggle, {"mode": "on" if enabled else "off", "base": str(self.paper.current_id)}
        )
        self.assertEqual(result.status_code, 302)
        self.paper.refresh_from_db()
        self.assertEqual(self.paper.wiki_enabled, enabled)

    def preview(self: "WikiTests", value: str) -> dict[str, str]:
        self.paper.refresh_from_db()
        data = {
            "base": str(self.paper.current_id),
            "markdown": self.first.chapters[1]["markdown"] + "\n" + value,
            "explanation": "Fix proof",
        }
        page = self.client.post(self.edit, data)
        self.assertEqual(page.status_code, 200)
        return {"action": "confirm", "token": page.context["token"]}

    def test_opt_in_and_mode_change_does_not_publish_old_preview(self: "WikiTests") -> None:
        self.assertFalse(self.paper.wiki_enabled)
        self.client.force_login(self.other)
        self.assertEqual(
            self.client.post(self.toggle, {"mode": "on", "base": self.first.pk}).status_code, 403
        )
        self.client.logout()
        pending = propose(self.other, self.paper.pk, self.first.pk, course())
        normal = self.preview("Not yet")
        self.mode()
        self.assertEqual(self.client.post(self.edit, {**normal, **self.guest}).status_code, 409)
        self.assertEqual(pending.status, "pending")
        wiki = self.preview("A direct edit")
        self.mode(False)
        self.assertEqual(self.client.post(self.edit, {**wiki, **self.guest}).status_code, 409)
        self.assertEqual(self.paper.current_id, self.first.pk)

    def test_guest_edit_rights_returning_guest_and_restore(self: "WikiTests") -> None:
        self.mode()
        preview = self.preview("First change")
        for missing in ("agree", "rights_confirmed"):
            self.assertEqual(
                self.client.post(self.edit, {**preview, **self.guest, missing: ""}).status_code, 400
            )
        self.assertEqual(User.objects.count(), 2)
        self.assertEqual(self.client.post(self.edit, {**preview, **self.guest}).status_code, 302)
        self.paper.refresh_from_db()
        updated = self.paper.current
        self.assertEqual(updated.status, "accepted")
        self.assertEqual(updated.decision.actor, updated.contributor)
        self.assertEqual(updated.base_id, self.first.pk)
        self.assertIsNotNone(updated.agreement)
        self.assertIn("Ada", self.paper.byline)
        self.assertEqual(self.client.post(self.edit, {**preview, **self.guest}).status_code, 409)
        next_edit = self.preview("Second change")
        self.assertEqual(self.client.post(self.edit, next_edit).status_code, 400)
        self.assertEqual(
            self.client.post(self.edit, {**next_edit, "rights_confirmed": "on"}).status_code, 302
        )
        self.paper.refresh_from_db()
        latest = self.paper.current
        self.assertEqual(latest.contributor_id, updated.contributor_id)
        self.assertEqual(self.paper.byline.count("Ada"), 1)
        self.assertEqual(
            self.client.post(
                reverse("comment", args=[latest.pk]), {**self.guest, "text": "Thanks"}
            ).status_code,
            302,
        )
        comment = Notification.objects.get(kind="pr_comment", user=self.owner)
        self.assertEqual(destination(comment), latest.get_absolute_url() + "#conversation")
        self.assertEqual(self.client.post(self.restore, {"base": latest.pk}).status_code, 302)
        self.client.force_login(self.other)
        self.assertEqual(self.client.post(self.restore, {"base": latest.pk}).status_code, 403)
        self.assertEqual(
            self.owner_client.post(self.restore, {"base": updated.pk}).status_code, 409
        )
        with patch(
            "publishing.bananamark.request", side_effect=AssertionError("Unexpected render")
        ):
            self.assertEqual(
                self.owner_client.post(self.restore, {"base": latest.pk}).status_code, 302
            )
        self.paper.refresh_from_db()
        current = self.paper.current
        self.assertEqual(current.chapters, self.first.chapters)
        self.assertEqual(current.bibliography, self.first.bibliography)
        self.assertEqual(current.base_id, latest.pk)
        self.assertEqual(current.restored_from_id, self.first.pk)
        self.assertEqual(current.status, "accepted")
        self.assertEqual(Submission.objects.count(), 4)
        self.assertEqual(Decision.objects.count(), 4)
        self.assertEqual(self.first.calculate_hash(), self.first.hash)
        self.assertIn("Ada", self.paper.byline)

    def test_moderator_can_restore_without_gaining_authorship(self: "WikiTests") -> None:
        self.mode()
        preview = self.preview("New proof")
        self.client.post(self.edit, {**preview, **self.guest})
        self.paper.refresh_from_db()
        self.other.is_staff = True
        self.other.save()
        self.client.force_login(self.other)
        session = self.client.session
        session[DEVICE_ID_SESSION_KEY] = TOTPDevice.objects.create(
            user=self.other, confirmed=True
        ).persistent_id
        session["staff_mfa_verified_at"] = time.time()
        session.save()
        data = {"base": self.paper.current_id}
        self.assertEqual(self.client.post(self.restore, data).status_code, 403)
        self.other.user_permissions.add(Permission.objects.get(codename="change_paper"))
        self.assertEqual(self.client.post(self.restore, data).status_code, 302)
        self.paper.refresh_from_db()
        self.assertEqual(self.paper.current.restored_from_id, self.first.pk)
        self.assertNotIn(self.other.username, self.paper.byline)

    def test_signed_in_upload_respects_current_mode_and_author_metadata(self: "WikiTests") -> None:
        paper = publish(self.owner, document())
        toggle = reverse("wiki_mode", args=[paper.pk])
        upload = reverse("propose", args=[paper.pk])
        self.client.force_login(self.other)
        base = paper.current_id

        def preview_upload() -> dict[str, str]:
            self.owner_client.post(toggle, {"base": base, "mode": "on"})
            data = document(authors="Wrong name", explanation="")
            data.update(base=base, file=SimpleUploadedFile("paper.md", b"# Published revision"))
            preview = self.client.post(upload, data)
            self.assertContains(preview, "Publish changes")
            return {
                "action": "confirm",
                "token": preview.context["token"],
                "rights_confirmed": "on",
            }

        confirm = preview_upload()
        self.owner_client.post(toggle, {"base": base, "mode": "off"})
        self.assertEqual(self.client.post(upload, confirm).status_code, 409)
        self.assertEqual(self.client.post(upload, preview_upload()).status_code, 302)
        paper.refresh_from_db()
        self.assertEqual(paper.current.base_id, base)
        self.assertEqual(paper.current.authors, document()["authors"])
        self.assertEqual(paper.current.markdown, "# Published revision")
        self.assertEqual(paper.byline, ["Ada Example", "Bo Example", "zoe"])

    def test_restore_rejects_foreign_pending_and_current_versions(self: "WikiTests") -> None:
        self.mode()
        other = publish(self.other, course())
        pending = propose(self.other, self.paper.pk, self.first.pk, course())
        for target in (other.current, pending, self.first):
            url = reverse("restore_version", args=[self.paper.pk, target.pk])
            self.assertIn(
                self.owner_client.post(url, {"base": self.first.pk}).status_code, (404, 409)
            )
        self.assertEqual(self.owner_client.get(self.restore).status_code, 405)

    def test_byline_credits_only_published_edits(self: "WikiTests") -> None:
        proposal = propose(self.other, self.paper.pk, self.first.pk, course())
        self.assertNotIn("zoe", self.paper.byline)
        decide(self.owner, proposal.pk, "accepted")
        self.mode()
        data = self.preview("Anonymous")
        self.client.post(self.edit, {**data, **self.guest, "guest_name": ""})
        self.paper.refresh_from_db()
        self.assertEqual(
            self.paper.byline, sorted([*self.first.authors.splitlines(), "zoe"], key=str.casefold)
        )
        self.assertNotIn("zoe", self.first.byline)
        self.assertContains(self.client.get(self.paper.get_absolute_url()), "Corresponding author")
