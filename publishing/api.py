"""Versioned JSON API. Writes never use session cookies."""

from collections.abc import Callable
from functools import wraps
import hashlib
import json
import uuid
from typing import Concatenate, ParamSpec
from django.conf import settings
from django.core.exceptions import PermissionDenied, RequestDataTooBig, ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import transaction
from django.http import Http404, HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import path, reverse
from django.utils.crypto import salted_hmac
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.debug import sensitive_variables
from accounts.models import User
from accounts.security import limited
from accounts.tokens import authenticate_token
from .forms import UploadForm
from .models import (
    ApiPush,
    Submission,
    SubmissionSource,
    PullRequest,
    Review,
    Comment,
)
from .subjects import TAXONOMY
from .services import _propose, propose, publish
from .editor import GuestForm, accept_guest, guest_identity
from .queries import public_papers, submission_queryset, search_papers
from .licensing import require_agreement, acceptance, VERSION, LICENSES


class APIError(Exception):
    def __init__(self, code, message, status=400, details=None):
        self.code, self.message, self.status, self.details = code, message, status, details


def error_response(code, message, status, details=None):
    return JsonResponse(
        {"error": {"code": code, "message": message, "details": details}}, status=status
    )


P = ParamSpec("P")


def offset(value: str | None) -> int:
    try:
        return min(1_000_000, max(0, int(value or 0)))
    except ValueError:
        return 0


def endpoint(
    method: str = "GET", authenticated: bool = False
) -> Callable[
    [Callable[Concatenate[HttpRequest, P], HttpResponse]],
    Callable[Concatenate[HttpRequest, P], HttpResponse],
]:
    def decorate(
        view: Callable[Concatenate[HttpRequest, P], HttpResponse],
    ) -> Callable[Concatenate[HttpRequest, P], HttpResponse]:
        @csrf_exempt
        @wraps(view)
        @sensitive_variables("raw")
        def wrapped(request: HttpRequest, /, *args: P.args, **kwargs: P.kwargs) -> HttpResponse:
            try:
                if request.method != method:
                    raise APIError("method_not_allowed", f"Use {method}.", 405)
                if authenticated:
                    authorization = request.headers.get("Authorization", "")
                    raw = authorization[7:] if authorization.startswith("Bearer ") else ""
                    request.api_token = authenticate_token(raw)
                    if not request.api_token:
                        raise APIError(
                            "invalid_token", "A valid, unexpired access token is required.", 401
                        )
                    request.user = request.api_token.user
                response = view(request, *args, **kwargs)
                if response.status_code == 429:
                    retry = response.get("Retry-After", "3600")
                    response = error_response(
                        "rate_limited", "Too many pushes. Try again later.", 429
                    )
                    response["Retry-After"] = retry
            except APIError as error:
                response = error_response(error.code, error.message, error.status, error.details)
            except Http404:
                response = error_response("not_found", "Paper or submission not found.", 404)
            except PermissionDenied:
                response = error_response("forbidden", "This action is not permitted.", 403)
            except RequestDataTooBig:
                response = error_response("too_large", "The request exceeds the upload limit.", 413)
            except UnicodeError:
                response = error_response("invalid_document", "Use valid UTF-8 text.", 400)
            except ValidationError as error:
                code = getattr(error, "code", None)
                response = error_response(
                    code or "stale_base",
                    " ".join(error.messages),
                    403 if code == "agreement_required" else 409,
                )
            if response.status_code == 401:
                response["WWW-Authenticate"] = "Bearer"
            if response.status_code == 405:
                response["Allow"] = method
            response["Cache-Control"] = "no-store"
            return response

        return wrapped

    return decorate


def snapshot(submission: Submission) -> dict[str, object]:
    pr = getattr(submission, "pr_commit", None)
    return {
        "paper_identifier": submission.paper.public_id,
        "wiki_enabled": submission.paper.wiki_enabled,
        "authors": submission.byline,
        "corresponding_author": submission.paper.owner.username,
        "snapshot_identifier": submission.public_id,
        "paper_url": submission.paper.get_absolute_url(),
        "read_url": submission.read_url,
        "via_cli": submission.via_cli,
        "ai_assisted": submission.ai_assisted,
        "pull_request": {"id": str(pr.request_id), "snapshot": pr.number} if pr else None,
        "hash": submission.hash,
        "manifest": submission.manifest(),
        "markdown": submission.markdown,
        "chapters": submission.chapters,
        "bibliography": submission.bibliography,
        "status": submission.status,
        "url": submission.get_absolute_url(),
        "licensing": submission.licensing,
    }


@endpoint(authenticated=True)
def me(request):
    return JsonResponse(
        {
            "username": request.user.username,
            "scopes": ["propose"] + (["publish"] if request.api_token.can_publish else []),
            "expires_at": request.api_token.expires_at.isoformat(),
            "agreement": {
                "version": VERSION,
                "accepted": bool(acceptance(request.user)),
                "url": reverse("agreements"),
            },
        }
    )


@endpoint()
def categories(request):
    return JsonResponse(TAXONOMY)


@endpoint()
def licenses(request):
    return JsonResponse(
        {
            "agreement_version": VERSION,
            "accept_url": reverse("agreements"),
            "licenses": [
                {"code": code, "label": item[0], "url": item[1], "description": item[2]}
                for code, item in LICENSES.items()
            ],
        }
    )


@endpoint()
def search(request: HttpRequest) -> JsonResponse:
    query = request.GET.get("q", "").strip()
    subject = request.GET.get("subject", "")
    sort = request.GET.get("sort", "latest")
    if len(query) > 200 or len(subject) > 100 or sort not in {"latest", "rating"}:
        raise APIError(
            "invalid_request", "Use a query up to 200 characters and latest or rating sort."
        )
    start = offset(request.GET.get("offset"))
    try:
        papers = search_papers(query, subject, sort)
    except Http404:
        raise APIError("invalid_request", "Unknown subject filter.")
    rows = list(papers[start : start + 26])
    return JsonResponse(
        {
            "query": query,
            "subject": subject,
            "sort": sort,
            "papers": [
                {
                    "paper_id": str(item.pk),
                    "paper_identifier": item.public_id,
                    "title": item.current.title,
                    "authors": "\n".join(item.byline),
                    "wiki_enabled": item.wiki_enabled,
                    "abstract": item.current.abstract,
                    "primary_category": item.current.primary_category,
                    "secondary_categories": item.current.secondary_categories,
                    "corresponding_author": item.owner.username,
                    "average_rating": item.average,
                    "rating_count": item.review_count,
                    "accepted_at": item.accepted_at,
                    "submission_id": str(item.current_id),
                    "hash": item.current.hash,
                    "url": item.get_absolute_url(),
                    "read_url": item.read_url,
                }
                for item in rows[:25]
            ],
            "next": start + 25 if len(rows) > 25 else None,
        }
    )


@endpoint()
def paper_prs(request, paper_id):
    item = get_object_or_404(public_papers(), pk=paper_id)
    start = offset(request.GET.get("offset"))
    prs = list(
        PullRequest.objects.filter(paper=item)
        .select_related("head__decision", "contributor")
        .order_by("-created_at", "-pk")[start : start + 101]
    )
    return JsonResponse(
        {
            "paper_id": str(item.pk),
            "prs": [
                {
                    "id": str(pr.pk),
                    "contributor": pr.contributor.username,
                    "head_id": str(pr.head_id),
                    "head_hash": pr.head.hash,
                    "status": pr.head.status,
                    "explanation": pr.head.explanation,
                    "created_at": pr.created_at,
                    "url": pr.head.get_absolute_url(),
                }
                for pr in prs[:100]
            ],
            "next": start + 100 if len(prs) > 100 else None,
        }
    )


@endpoint()
def paper(request, paper_id=None, public_id=None):
    item = get_object_or_404(
        public_papers(), **({"public_id": public_id} if public_id else {"pk": paper_id})
    )
    return JsonResponse(
        {
            "paper_id": str(item.pk),
            "paper_identifier": item.public_id,
            "url": item.get_absolute_url(),
            "current": snapshot(item.current),
        }
    )


@endpoint()
def submission(request, submission_id=None, public_id=None):
    lookup = {"public_id": public_id} if public_id else {"pk": submission_id}
    return JsonResponse(snapshot(get_object_or_404(submission_queryset(), **lookup)))


def push_retry(request, key, fingerprint):
    existing = (
        ApiPush.objects.select_related("submission__paper")
        .filter(user=request.user, key=key)
        .first()
    )
    if existing:
        if existing.request_hash != fingerprint:
            raise APIError(
                "idempotency_conflict",
                "This request ID was already used for different content.",
                409,
            )
        if existing.submission.paper.is_hidden:
            raise Http404()
        return JsonResponse(snapshot(existing.submission))
    return None


@endpoint(method="POST", authenticated=True)
@limited("api_push", limit=40, seconds=3600)
def push(request: HttpRequest) -> JsonResponse:
    return receive_push(request, guest=False)


@endpoint(method="POST")
@limited("guest-wiki-push", limit=6, seconds=3600)
def guest_push(request: HttpRequest) -> JsonResponse:
    if request.headers.get("Authorization") or request.user.is_authenticated:
        raise PermissionDenied
    return receive_push(request, guest=True)


@sensitive_variables("raw")
def receive_push(request: HttpRequest, *, guest: bool) -> JsonResponse:
    if request.content_type != "application/json":
        raise APIError("invalid_content_type", "Send application/json.", 415)
    try:
        payload = json.loads(request.body)
        key = uuid.UUID(request.headers.get("Idempotency-Key", ""))
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise APIError("invalid_request", "Provide valid JSON and a UUID Idempotency-Key header.")
    fields = {"paper_id", "base_hash", "title", "authors", "abstract", "markdown", "explanation"}
    optional = {
        "rights_confirmed",
        "primary_category",
        "secondary_categories",
        "pull_request_id",
        "expected_head",
        "discussion_ids",
        "ai_assisted",
        "license",
        "chapters",
        "bibliography",
    }
    if guest:
        optional.add("guest")
    if (
        not isinstance(payload, dict)
        or not fields <= set(payload)
        or set(payload) - fields - optional
    ):
        raise APIError("invalid_request", "Expected fields: " + ", ".join(sorted(fields)))
    for field in fields - {"paper_id", "base_hash"}:
        if not isinstance(payload[field], str):
            raise APIError("invalid_request", f"{field} must be text.")
    if "primary_category" in payload and not isinstance(payload["primary_category"], str):
        raise APIError("invalid_request", "primary_category must be an arXiv category code.")
    if "secondary_categories" in payload and (
        not isinstance(payload["secondary_categories"], list)
        or not all(isinstance(code, str) for code in payload["secondary_categories"])
    ):
        raise APIError(
            "invalid_request", "secondary_categories must be a list of arXiv category codes."
        )
    if type(payload.get("ai_assisted", False)) is not bool:
        raise APIError("invalid_request", "ai_assisted must be true or false.")
    pr_id, expected = payload.get("pull_request_id"), payload.get("expected_head")
    try:
        if pr_id is not None:
            uuid.UUID(pr_id)
            if not isinstance(expected, str) or len(expected) != 64:
                raise ValueError()
        elif expected is not None:
            raise ValueError()
    except (ValueError, TypeError, AttributeError):
        raise APIError(
            "invalid_request",
            "Use a PR UUID with its expected full head hash.",
        )
    if len(payload["markdown"].encode("utf-8")) > settings.MAX_MARKDOWN_BYTES:
        raise APIError("too_large", "Markdown must be 1 MB or smaller.", 413)
    initial = payload["paper_id"] is None
    if type(payload.get("rights_confirmed", False)) is not bool:
        raise APIError("invalid_request", "rights_confirmed must be true or false.")
    direct = payload.get("rights_confirmed") is True
    if (guest or direct) and (initial or pr_id):
        raise APIError("wiki_required", "Choose an existing wiki paper.", 403)
    if guest:
        raw = request.headers.get("X-Peerpedia-Guest", "")
        agreement = payload.get("guest")
        if (
            len(raw) != 32
            or any(c not in "0123456789abcdef" for c in raw)
            or not isinstance(agreement, dict)
            or not isinstance(agreement.get("guest_name", ""), str)
        ):
            raise APIError("invalid_request", "Provide a guest identity and agreement.")
        form_guest = GuestForm(agreement)
        if agreement.get("agree") is not True or not form_guest.is_valid():
            raise APIError(
                "agreement_required", "Check the guest name and accept the current agreement.", 403
            )
        name = form_guest.cleaned_data["guest_name"]
        guest_id = salted_hmac("wiki-guest", raw + name, algorithm="sha256").hexdigest()[:32]
        existing = User.objects.filter(email=f"{guest_id}@guest.invalid", is_active=False).first()
        if existing:
            request.user = existing
    if initial:
        if pr_id is not None:
            raise APIError("invalid_request", "Only revisions can update PRs.")
        if payload["base_hash"] is not None:
            raise APIError("invalid_request", "A new paper cannot have a base hash.")
        if not request.api_token.can_publish:
            raise APIError(
                "insufficient_scope",
                "This token only permits proposals. Enable new-paper publication on a new token.",
                403,
            )
    else:
        try:
            uuid.UUID(payload["paper_id"])
            if not isinstance(payload["base_hash"], str) or len(payload["base_hash"]) != 64:
                raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise APIError("invalid_request", "Provide a paper UUID and its full base hash.")
    fingerprint = hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()
    if request.user.is_authenticated:
        retry = push_retry(request, key, fingerprint)
        if retry is not None:
            return retry
    # Preserve exact receipts for pushes completed before discussion links were retired.
    if payload.get("discussion_ids", []) != []:
        raise APIError("invalid_request", "This server no longer accepts discussion links.")
    if not guest:
        require_agreement(request.user)
    item = get_object_or_404(public_papers(), pk=payload["paper_id"]) if not initial else None
    if item and (direct or guest) and not item.wiki_enabled:
        raise APIError("wiki_disabled", "Wiki editing is off for this paper.", 403)
    if item and item.wiki_enabled and not direct and not pr_id:
        raise APIError(
            "rights_required", "Confirm rights to publish a wiki edit with --confirm-rights.", 403
        )
    if item and item.current.hash != payload["base_hash"]:
        raise APIError(
            "stale_base",
            "A newer version exists. Fetch it and reconcile your local changes before pushing.",
            409,
        )
    pr, expected_id = None, None
    if pr_id is not None:
        pr = get_object_or_404(
            PullRequest.objects.select_related("head"),
            pk=pr_id,
            paper=item,
            contributor=request.user,
        )
        if pr.head.hash != expected or pr.head.status != "pending":
            raise APIError(
                "stale_pr",
                "This PR changed or closed. Read its current head before preparing another snapshot.",
                409,
            )
        expected_id = pr.head_id
    # Old clients may omit subjects when editing: inherit the accepted snapshot.
    # Explicit empty/invalid values still fail validation. Retries above retain
    # their original request fingerprint, even across the schema upgrade.
    form_payload = {
        "primary_category": item.current.primary_category if item else "",
        "secondary_categories": item.current.secondary_categories if item else [],
        **payload,
    }
    form = UploadForm(
        {**form_payload, "base": str(item.current_id) if item else ""},
        {"file": SimpleUploadedFile("paper.md", payload["markdown"].encode("utf-8"))},
        initial_publication=initial,
    )
    if not form.is_valid():
        raise APIError(
            "invalid_document",
            "Correct the document or metadata before pushing.",
            details=form.errors.get_json_data(),
        )
    data = form.submission_data()
    for field in ("chapters", "bibliography"):
        if field in payload:
            data[field] = payload[field]
    if "license" in payload:
        data["license"] = payload["license"]
    from .documents import prepare

    prepared = prepare(data, None if initial else item.current)
    with transaction.atomic():
        if guest:
            request.user = accept_guest(guest_identity(guest_id, name))
        # Serialize only retry checks and writes, across all tokens for this account.
        User.objects.select_for_update(no_key=True).get(pk=request.user.pk)
        retry = push_retry(request, key, fingerprint)
        if retry is not None:
            return retry
        if initial:
            record = publish(request.user, prepared).current
        elif guest:
            record = _propose(
                request.user,
                item.pk,
                item.current_id,
                prepared,
                pull_request_id=None,
                expected_head=None,
                direct=True,
            )
        else:
            record = propose(
                request.user,
                item.pk,
                item.current_id,
                prepared,
                pull_request_id=pr.pk if pr else None,
                expected_head=expected_id,
                direct=direct,
            )
        SubmissionSource.objects.create(
            submission=record, ai_assisted=payload.get("ai_assisted", False)
        )
        ApiPush.objects.create(
            user=request.user, key=key, request_hash=fingerprint, submission=record
        )
        return JsonResponse(snapshot(record), status=201)


@endpoint()
def paper_reviews(request, paper_id):
    from django.db.models import Avg, Count

    item = get_object_or_404(public_papers(), pk=paper_id)
    query = Review.objects.filter(paper=item, is_hidden=False)
    start = offset(request.GET.get("offset"))
    rows = list(
        query.order_by("-updated_at", "-pk").values(
            "id", "user__username", "score", "text", "created_at", "updated_at"
        )[start : start + 101]
    )
    for row in rows:
        row["author"] = row.pop("user__username")
    return JsonResponse(
        {
            "paper_id": str(item.pk),
            "summary": query.aggregate(average=Avg("score"), count=Count("pk")),
            "reviews": rows[:100],
            "next": start + 100 if len(rows) > 100 else None,
        }
    )


@endpoint()
def pr_feedback(request: HttpRequest, pr_id: uuid.UUID) -> JsonResponse:
    pr = get_object_or_404(
        PullRequest.objects.select_related("head"), pk=pr_id, paper__is_hidden=False
    )
    start = offset(request.GET.get("offset"))
    commits = list(
        pr.commits.select_related("submission", "submission__source").order_by("number")[
            start : start + 101
        ]
    )
    rows = [
        {
            "submission_id": str(c.submission_id),
            "hash": c.submission.hash,
            "number": c.number,
            "explanation": c.submission.explanation,
            "via_cli": c.submission.via_cli,
            "ai_assisted": c.submission.ai_assisted,
        }
        for c in commits[:100]
    ]
    return JsonResponse(
        {
            "id": str(pr.pk),
            "paper_id": str(pr.paper_id),
            "head_id": str(pr.head_id),
            "head_hash": pr.head.hash,
            "status": pr.head.status,
            "snapshots": rows,
            "next": start + 100 if len(commits) > 100 else None,
        }
    )


@endpoint()
def pr_comments(request, pr_id):
    pr = get_object_or_404(PullRequest, pk=pr_id, paper__is_hidden=False)
    start = offset(request.GET.get("offset"))
    rows = list(
        Comment.objects.filter(submission__pr_commit__request=pr, is_hidden=False)
        .order_by("created_at", "pk")
        .values("id", "user__username", "text", "created_at", "submission_id")[start : start + 101]
    )
    for row in rows:
        row["author"] = row.pop("user__username")
    return JsonResponse({"comments": rows[:100], "next": start + 100 if len(rows) > 100 else None})


urlpatterns = [
    path("papers/", search),
    path("papers/<uuid:paper_id>/prs/", paper_prs),
    path("licenses/", licenses),
    path("papers/<uuid:paper_id>/reviews/", paper_reviews),
    path("prs/<uuid:pr_id>/", pr_feedback),
    path("prs/<uuid:pr_id>/comments/", pr_comments),
    path("categories/", categories),
    path("me/", me),
    path("papers/<uuid:paper_id>/", paper),
    path("papers/<paper_code:public_id>/", paper),
    path("submissions/<uuid:submission_id>/", submission),
    path("submissions/<paper_code:public_id>/", submission),
    path("push/", push),
    path("guest-push/", guest_push),
]
