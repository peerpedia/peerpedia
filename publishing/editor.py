"""Edit one public source at a time. Sign the reviewed input, never client HTML."""

from typing import Any
from uuid import UUID, uuid4

from django import forms
from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.core import signing
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.http import Http404, HttpRequest, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.utils.safestring import mark_safe
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from accounts.models import User
from accounts.security import limited, verified_required
from .comparisons import diff_lines
from .documents import PreparedDocument, combined, pages, prepare
from .licensing import (
    AcceptanceForm,
    PublicationConsentForm,
    VERSION,
    agreement_required,
    document_hash,
)
from .models import AgreementAcceptance, Paper, Submission
from .queries import public_papers
from .services import _propose, propose
from .subjects import METADATA_FIELDS


class GuestForm(AcceptanceForm):
    guest_name = forms.RegexField(
        r"^[\w -]+$",
        max_length=30,
        required=False,
        label="Guest name (optional)",
        error_messages={"invalid": "Use letters, numbers, spaces, hyphens or underscores."},
    )

    def _identity(self: "GuestForm", request: HttpRequest) -> User:
        # No sign-in, verified address, password or access to account features.
        name = self.cleaned_data["guest_name"]
        key = request.session.get("guest_key")
        if not key or request.session.get("guest_name") != name:
            key = uuid4().hex
            request.session.update({"guest_key": key, "guest_name": name})
        label = f"Guest · {name} · {key[:10]}" if name else f"Guest · {key[:10]}"
        user, _ = User.objects.get_or_create(
            email=f"{key}@guest.invalid",
            username=label,
            is_active=False,
            defaults={"password": make_password(None)},
        )
        return user

    def actor(self: "GuestForm", request: HttpRequest, *, reviewer: User | None = None) -> User:
        user = reviewer or self._identity(request)
        AgreementAcceptance.objects.get_or_create(
            user=user, version=VERSION, document_hash=document_hash()
        )
        return user


class EditForm(forms.Form):
    base = forms.UUIDField(widget=forms.HiddenInput)
    markdown = forms.CharField(
        strip=False,
        max_length=settings.MAX_MARKDOWN_BYTES,
        widget=forms.Textarea(attrs={"spellcheck": "false", "aria-label": "Markdown source"}),
    )
    explanation = forms.CharField(
        max_length=5000,
        label="What changed?",
        widget=forms.Textarea(
            attrs={"rows": 2, "placeholder": "Describe your change for the author."}
        ),
    )

    def clean_markdown(self: "EditForm") -> str:
        source = self.cleaned_data["markdown"].replace("\r\n", "\n").replace("\r", "\n")
        if not source.strip() or len(source.encode()) > settings.MAX_MARKDOWN_BYTES:
            raise ValidationError("Use nonempty Markdown up to 1 MB.")
        return source


def revision(base: Submission, index: int, edit: dict[str, Any]) -> PreparedDocument:
    source = edit["markdown"]
    chapters = list(base.chapters)
    if chapters:
        chapters[index] = {**chapters[index], "markdown": source}
    data = {key: getattr(base, key) for key in METADATA_FIELDS}
    return prepare(
        {
            **data,
            "id": edit["id"],
            "explanation": edit["explanation"],
            "markdown": combined(chapters) if chapters else source,
            "chapters": chapters,
            "bibliography": base.bibliography,
        },
        base,
    )


@limited("guest-proposal", limit=6, seconds=3600)
@transaction.atomic
def submit_guest(
    request: HttpRequest, paper: Paper, prepared: PreparedDocument, guest: GuestForm
) -> HttpResponse:
    actor = guest.actor(request)
    proposal = _propose(
        actor, paper.pk, paper.current_id, prepared, pull_request_id=None, expected_head=None
    )
    return redirect(proposal.get_absolute_url())


@never_cache
@require_http_methods(["GET", "POST"])
def editor(request: HttpRequest, paper_id: UUID) -> HttpResponse:
    if "scope" in request.GET:
        return redirect("propose", paper_id)
    if request.user.is_authenticated:
        return verified_required(agreement_required(edit_paper))(request, paper_id)
    return edit_paper(request, paper_id)


@limited("editor", limit=40, seconds=3600)
def edit_paper(request: HttpRequest, paper_id: UUID) -> HttpResponse:
    paper = get_object_or_404(public_papers(), pk=paper_id)
    base = paper.current
    book = pages(base)
    chapter = request.GET.get("chapter", book[0]["id"])
    index = next((i for i, p in enumerate(book) if p["id"] == chapter), None)
    if index is None:
        raise Http404
    original = book[index]["markdown"]
    post = request.method == "POST"
    action = request.POST.get("action")
    confirm = action == "confirm"
    guest = (
        None
        if request.user.is_authenticated
        else GuestForm(
            request.POST if confirm else None,
            initial={"guest_name": request.session.get("guest_name", "")},
        )
    )
    consent = PublicationConsentForm(request.POST if confirm else None, paper=paper)
    token = request.POST.get("token", "")
    data = request.POST if post else None
    if post:
        reviewer = request.user.pk or request.session.setdefault("edit_key", uuid4().hex)
        salt = f"paper-edit:{paper.pk}:{chapter}:{reviewer}"
    if confirm or action == "edit":
        try:
            data = signing.loads(token, salt=salt, max_age=3600)
        except signing.BadSignature:
            return render(
                request,
                "error.html",
                {
                    "heading": "Preview expired",
                    "detail": "Return to the editor and review your changes again.",
                },
                status=400,
            )
    form = EditForm(data, initial={"base": base.pk, "markdown": original})
    status = 200
    if post and form.is_valid():
        edit = form.cleaned_data
        if edit["base"] != base.pk:
            form.add_error(
                None,
                "A newer version was accepted. Copy your changes and reopen the latest paper before editing.",
            )
            status = 409
        elif edit["markdown"] == original.replace("\r\n", "\n").replace("\r", "\n"):
            form.add_error("markdown", "Make a change to the source before submitting.")
        elif action != "edit":
            if not confirm:
                edit.update(id=str(uuid4()), base=str(base.pk))
                token = signing.dumps(edit, salt=salt, compress=True)
            else:
                edit["id"] = data["id"]
            try:
                prepared = revision(base, index, edit)
                if confirm and consent.is_valid() and (guest is None or guest.is_valid()):
                    if guest is not None:
                        return submit_guest(request, paper, prepared, guest)
                    proposal = propose(request.user, paper.pk, base.pk, prepared)
                    return redirect(proposal.get_absolute_url())
                return render(
                    request,
                    "publishing/preview.html",
                    {
                        "editor": True,
                        "paper": paper,
                        "data": prepared.data,
                        "token": token,
                        "consent_form": consent,
                        "guest_form": guest,
                        "subjects": base.subjects,
                        "diff": diff_lines(original, edit["markdown"]),
                        "body": mark_safe(prepared.result["pages"][index]["html"]),
                    },
                    status=400 if confirm else 200,
                )
            except IntegrityError:
                existing = Submission.objects.filter(pk=edit["id"], base=base).first()
                if not existing:
                    raise
                return redirect(existing.get_absolute_url())
            except ValidationError as error:
                form.add_error("markdown", error)
    if post and form.errors and status == 200:
        status = 400
    return render(
        request,
        "publishing/editor.html",
        {
            "form": form,
            "paper": paper,
            "chapter": book[index],
            "preview": {
                "pages": book,
                "index": index,
                "numberSections": bool(base.chapters),
                "bibliography": base.bibliography,
            },
        },
        status=status,
    )
