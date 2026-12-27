"""Paper-scoped management for a guest publisher, independent of sign-in."""

from collections.abc import Callable
from functools import wraps
from hashlib import sha256
from secrets import compare_digest, token_urlsafe
from typing import Any, Concatenate, ParamSpec
from uuid import UUID, uuid4

from django.db import transaction
from django.http import HttpRequest, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.debug import sensitive_post_parameters, sensitive_variables
from django.views.decorators.http import require_http_methods

from accounts.models import User
from accounts.security import limited, verified_required
from .documents import prepare
from .editor import accept_guest, guest_identity
from .licensing import agreement_required, acceptance
from .models import Paper
from .queries import public_papers
from .services import _publish


def manages(request: HttpRequest, paper: Paper) -> bool:
    return request.user.pk == paper.owner_id or bool(
        paper.management_digest
        and request.session.get(f"manager:{paper.pk}") == paper.management_digest
    )


def grant(request: HttpRequest, paper: Paper) -> None:
    request.session.cycle_key()
    request.session[f"manager:{paper.pk}"] = paper.management_digest


@limited("guest-publication", 3, 3600)
@sensitive_variables("key")
def publish_guest(request: HttpRequest, data: dict[str, Any], name: str) -> HttpResponse:
    prepared = prepare(data)
    key = token_urlsafe(32)
    with transaction.atomic():
        owner = accept_guest(guest_identity(uuid4().hex, name))
        paper = _publish(owner, prepared, management_digest=sha256(key.encode()).hexdigest())
    grant(request, paper)
    return render(
        request, "publishing/manage.html", {"paper": paper, "management_key": key}, status=201
    )


@never_cache
@sensitive_post_parameters("key")
@require_http_methods(["GET", "POST"])
@limited("manage-guest-paper", 10, 900)
def manage(request: HttpRequest, paper_id: UUID) -> HttpResponse:
    paper = get_object_or_404(public_papers(), pk=paper_id, management_digest__isnull=False)
    if request.method == "POST":
        if request.POST.get("action") == "lock":
            request.session.pop(f"manager:{paper.pk}", None)
            return redirect(paper.get_absolute_url())
        digest = sha256(request.POST.get("key", "").strip().encode()).hexdigest()
        if compare_digest(digest, paper.management_digest):
            grant(request, paper)
            return redirect(paper.get_absolute_url())
    return render(
        request,
        "publishing/manage.html",
        {"paper": paper, "invalid": request.method == "POST"},
        status=400 if request.method == "POST" else 200,
    )


P = ParamSpec("P")


def paper_action(
    view: Callable[Concatenate[HttpRequest, User, P], HttpResponse],
) -> Callable[Concatenate[HttpRequest, P], HttpResponse]:
    @verified_required
    @agreement_required
    def member(request: HttpRequest, /, *args: P.args, **kwargs: P.kwargs) -> HttpResponse:
        return view(request, request.user, *args, **kwargs)

    @wraps(view)
    def dispatch(request: HttpRequest, /, *args: P.args, **kwargs: P.kwargs) -> HttpResponse:
        # Authorize only this paper. A management key is never an account credential.
        if any(k.startswith("manager:") for k in request.session.keys()):
            lookup = (
                {"pk": kwargs["paper_id"]}
                if "paper_id" in kwargs
                else {"submissions__pk": kwargs["submission_id"]}
            )
            paper = get_object_or_404(public_papers(), **lookup)
            if paper.management_digest and manages(request, paper):
                if not acceptance(paper.owner):
                    return HttpResponse("Review the current submission agreement.", status=403)
                return view(request, paper.owner, *args, **kwargs)
        return member(request, *args, **kwargs)

    return dispatch
