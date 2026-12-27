from typing import Any

from django import forms
from django.conf import settings
from django.core.files.uploadedfile import UploadedFile
from .rendering import has_images
from .subjects import ALIASES, METADATA_FIELDS, choices


class UploadForm(forms.Form):
    file = forms.FileField(
        label="Markdown document",
        widget=forms.FileInput(attrs={"accept": ".md"}),
        help_text="Choose one UTF-8 .md file, up to 1 MB.",
    )
    explanation = forms.CharField(
        max_length=5000,
        label="What changed?",
        widget=forms.Textarea(attrs={"rows": 3}),
        help_text="Summarize the change for the corresponding author.",
    )
    title = forms.CharField(max_length=250)
    authors = forms.CharField(
        max_length=2000,
        widget=forms.Textarea(attrs={"rows": 3}),
        help_text="One name per line.",
    )
    abstract = forms.CharField(max_length=10000, widget=forms.Textarea(attrs={"rows": 5}))
    primary_category = forms.ChoiceField(
        choices=[("", "Choose a primary subject"), *choices()],
        label="Primary subject",
    )
    secondary_categories = forms.MultipleChoiceField(
        choices=choices(),
        required=False,
        label="Cross-list subjects",
        widget=forms.CheckboxSelectMultiple,
    )
    base = forms.UUIDField(required=False, widget=forms.HiddenInput)

    def __init__(
        self: "UploadForm", *args: Any, initial_publication: bool = False, **kwargs: Any
    ) -> None:
        super().__init__(*args, **kwargs)
        if initial_publication:
            self.fields["explanation"].widget = forms.HiddenInput()
            self.fields["explanation"].required = False
        else:
            self.fields["base"].required = True

    @property
    def paper_details(self: "UploadForm") -> list[forms.BoundField]:
        return [self[name] for name in METADATA_FIELDS]

    def clean(self):
        data = super().clean()
        primary = data.get("primary_category")
        secondary = data.get("secondary_categories", [])
        codes = [ALIASES.get(code, code) for code in [primary, *secondary] if code]
        if len(codes) != len(set(codes)):
            self.add_error(
                "secondary_categories",
                "Choose each subject only once, including its arXiv aliases; do not repeat the primary subject.",
            )
        data["secondary_categories"] = sorted(secondary)
        return data

    def clean_file(self: "UploadForm") -> UploadedFile:
        upload = self.cleaned_data["file"]
        if not upload.name.lower().endswith(".md"):
            raise forms.ValidationError("Upload a Markdown file ending in .md.")
        if upload.size > settings.MAX_MARKDOWN_BYTES:
            raise forms.ValidationError("The Markdown file must be 1 MB or smaller.")
        try:
            source = upload.read().decode("utf-8")
        except UnicodeDecodeError:
            raise forms.ValidationError("Save your Markdown using UTF-8 encoding.")
        if not source.strip() or "\x00" in source:
            raise forms.ValidationError("Upload a nonempty text document.")
        self.markdown = source
        if has_images(source):
            raise forms.ValidationError(
                "Images are not supported in this release. Remove image references before submitting."
            )
        # Raw HTML is displayed as text rather than interpreted.
        return upload

    def submission_data(self):
        return {
            "title": self.cleaned_data["title"],
            "authors": self.cleaned_data["authors"],
            "abstract": self.cleaned_data["abstract"],
            "explanation": self.cleaned_data["explanation"] or "Initial publication.",
            "markdown": self.markdown,
            "primary_category": self.cleaned_data["primary_category"],
            "secondary_categories": self.cleaned_data["secondary_categories"],
        }


class GuestUploadForm(UploadForm):
    corresponding_author = forms.RegexField(
        r"^[^\x00-\x1f\x7f-\x9f\u2028\u2029]+$",
        max_length=100,
        label="Corresponding author",
        error_messages={"invalid": "Enter one name."},
    )
    authors = forms.CharField(
        label="Coauthors (optional)",
        required=False,
        max_length=1899,
        widget=forms.Textarea(attrs={"rows": 2}),
        help_text="One name per line.",
    )

    def submission_data(self: "GuestUploadForm") -> dict[str, Any]:
        data = super().submission_data()
        data["authors"] = (
            " ".join(self.cleaned_data["corresponding_author"].split()) + "\n" + data["authors"]
        ).strip()
        return data


class ReviewForm(forms.Form):
    score = forms.TypedChoiceField(
        coerce=int,
        choices=[(i, f"{i} {'star' if i == 1 else 'stars'}") for i in range(1, 6)],
        widget=forms.RadioSelect,
        label="Your rating",
    )
    text = forms.CharField(
        max_length=10000,
        widget=forms.Textarea(
            attrs={"rows": 5, "placeholder": "Share your assessment of this paper…"}
        ),
        label="Your review",
        help_text="Both a rating and a written review are required.",
    )


class CommentForm(forms.Form):
    text = forms.CharField(
        max_length=5000,
        widget=forms.Textarea(attrs={"rows": 4, "placeholder": "Discuss this submission…"}),
        label="Add to the conversation",
    )
