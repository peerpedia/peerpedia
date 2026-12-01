from pathlib import Path
from tempfile import TemporaryDirectory

from django.test import SimpleTestCase, override_settings

from .artifacts import _renderer_version
from .bananamark import request


class DiagramEngineTests(SimpleTestCase):
    def test_website_compiles_new_fences_with_shared_renderer(self: "DiagramEngineTests") -> None:
        source = "\n\n".join(
            (
                "```typst\n$x^2$\n```",
                "```cetz\ncircle((0,0), radius:1)\n```",
                r"```tikzkit"
                + "\n"
                + r"\begin{tikzpicture}\draw (0,0)--(1,1);\end{tikzpicture}"
                + "\n```",
            )
        )
        result = request(source=source, diagrams=True)
        self.assertEqual(result["pages"][0]["html"].count("<svg"), 3)
        self.assertNotIn("<script", result["pages"][0]["html"])

    def test_reading_copy_fingerprint_tracks_shared_code_locks_and_resources(
        self: "DiagramEngineTests",
    ) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name in (
                "editor/package-lock.json",
                "editor/dialect.js",
                "editor/chapter-title.js",
                "editor/render-document.mjs",
                "publishing/artifacts.py",
                "packages/peerpedia-renderer/core.mjs",
                "packages/peerpedia-renderer/package-lock.json",
                "packages/bananamark-diagrams/runtime.mjs",
                "packages/bananamark-diagrams/npm-shrinkwrap.json",
                "packages/bananamark-diagrams/resources/fonts/text.otf",
            ):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("before")
            with override_settings(BASE_DIR=root):
                for name in (
                    "peerpedia-renderer/core.mjs",
                    "peerpedia-renderer/package-lock.json",
                    "bananamark-diagrams/runtime.mjs",
                    "bananamark-diagrams/npm-shrinkwrap.json",
                    "bananamark-diagrams/resources/fonts/text.otf",
                ):
                    _renderer_version.cache_clear()
                    before = _renderer_version("/static/")
                    (root / "packages" / name).write_text("after")
                    _renderer_version.cache_clear()
                    self.assertNotEqual(before, _renderer_version("/static/"))
            _renderer_version.cache_clear()
