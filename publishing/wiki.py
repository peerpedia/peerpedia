"""Author-controlled wiki mode and append-only restoration of published versions."""

from uuid import UUID

from django.contrib import messages
from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.http import HttpRequest, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.views.decorators.http import require_POST

from accounts.security import limited
from accounts.models import User
from .documents import PreparedDocument, prepare
from .guest_papers import manages, paper_action
from .models import ModerationEvent, Paper, RenderedSubmission, Submission
from .queries import public_papers
from .services import _propose
from .subjects import METADATA_FIELDS


def can_restore(request: HttpRequest, paper: Paper) -> bool:
    user = request.user
    return paper.wiki_enabled and (
        manages(request, paper) or (user.is_staff and user.has_perm("publishing.change_paper"))
    )


@require_POST
@paper_action
@transaction.atomic
def mode(request: HttpRequest, actor: User, paper_id: UUID) -> HttpResponse:
    paper = get_object_or_404(Paper.objects.select_for_update(), pk=paper_id, is_hidden=False)
    if paper.owner_id != actor.pk:
        raise PermissionDenied
    value = request.POST.get("mode")
    if value not in ("on", "off") or request.POST.get("base") != str(paper.current_id):
        return HttpResponse("Refresh the paper before changing wiki editing.", status=409)
    enabled = value == "on"
    if paper.wiki_enabled != enabled:
        paper.wiki_enabled_at = timezone.now() if enabled else None
        paper.save(update_fields=["wiki_enabled_at"])
        ModerationEvent.objects.create(
            actor=actor,
            target=f"paper:{paper.pk}",
            reason=f"Wiki editing {value} at {paper.current_id}",
        )
    return redirect(paper.get_absolute_url())


def restored_document(target: Submission, paper: Paper) -> PreparedDocument:
    data = {
        key: getattr(target, key)
        for key in (*METADATA_FIELDS, "markdown", "chapters", "bibliography")
    }
    data.update(explanation=f"Restored {target.public_id}", restored_from=target)
    copy = (
        RenderedSubmission.objects.filter(submission=target, source_hash=target.hash)
        .order_by("-created_at", "-pk")
        .first()
    )
    if not copy:
        return prepare(data, paper.current)
    # Stored reference links belong to the old snapshot. store() adds the new prefix.
    result = copy.result
    for ref in result["targets"]:
        ref["url"] = ref["url"].removeprefix(target.read_url)
    return PreparedDocument(data, result, copy.renderer_version, paper.current_id)


@require_POST
@paper_action
@limited("restore", 20, 3600)
def restore(request: HttpRequest, actor: User, paper_id: UUID, version_id: UUID) -> HttpResponse:
    paper = get_object_or_404(public_papers(), pk=paper_id)
    if not can_restore(request, paper):
        raise PermissionDenied
    target = get_object_or_404(paper.submissions, pk=version_id, decision__action="accepted")
    try:
        if request.POST.get("base") != str(paper.current_id) or target.pk == paper.current_id:
            raise ValidationError("Refresh the history before restoring this version.")
        if target.licensing["code"] != paper.current.licensing["code"]:
            raise ValidationError("The version has a different license.")
        _propose(
            actor,
            paper.pk,
            paper.current_id,
            restored_document(target, paper),
            pull_request_id=None,
            expected_head=None,
            direct=True,
        )
    except ValidationError as exc:
        return render(
            request,
            "error.html",
            {"heading": "Could not restore this version", "detail": " ".join(exc.messages)},
            status=409,
        )
    messages.success(request, f"Restored {target.public_id}.")
    return redirect(paper.get_absolute_url() + "?tab=history")
