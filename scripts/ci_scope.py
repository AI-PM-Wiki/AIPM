"""Select unit tests for the merged PR checkout without installing build dependencies."""
from __future__ import annotations

import os
from pathlib import Path, PurePosixPath
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.release_scope import BACKEND, BRAND_ASSETS, METADATA, PANEL, ROOT, RULES, changed_paths


UNIT_INPUTS = {
    "test_agent_native": {BACKEND, "agent-server", "annotation.js", "annotation-store.js", "annotation-agent-entry.js",
                          "ai-settings.js",
                          "annotation-proposal-confirm.js", "chat-widget.js", "chat-widget.css", "context-item.js",
                          "test/js/context-item-check.mjs"},
    "test_annotation": {BACKEND, "annotation-server", "annotation.js", "annotation.css", "annotation-store.js",
                        "user-center.js", "user-center.css", "site-admin.js", "site-admin.css",
                        "reading-library.js", "reading-library.css", "hooks/templates/account.html",
                        "ai-settings.js", "ai-settings.css", "site-select.js", "site-select.css",
                        "annotation-auth.js", "article-summary.js", "article-summary.css", "extra.css",
                        "chat-widget.js", "chat-widget.css", "panel-shared.js", "hooks/annotation.py"},
    "test_chart_context": {BACKEND, "agent-server", "chart-context.js", "chart-context.css", "chat-widget.js",
                           "context-item.js", "docs/service-worker.js"},
    "test_chat_widget": {"chat-widget.js", "chat-widget.css", "annotation.css", "extra.css",
                         "ai-settings.js", "site-admin.js", "ai-settings.css", "site-select.js", "site-select.css"},
    "test_check_characters": {"scripts/check-characters.py", "scripts/char_check.py", "scripts/char-map.json"},
    "test_doc_links": {"scripts/check-doc-links.py", "scripts/doc_links.py"},
    "test_mathjax": {"mathjax.js", "scripts/vendor-mathjax.sh"},
    "test_mermaid_zoom": {"mermaid-zoom.js", "mermaid-zoom.css"},
    "test_mobile_search": {"extra.css"},
    "test_perf_assets": {"netlify.toml"},
    "test_release_check": set(),
    "test_site_navigation": {"hooks/site_navigation.py", "hooks/templates/account.html", "hooks/book_layout.py",
                             "hooks/templates/partials/section-preview.html",
                             "scripts/check-nav.py", "mkdocs-material"},
    "test_static_cache": {*BRAND_ASSETS, "scripts/gen-favicon.py", "reading-style.js", "docs/service-worker.js",
                          "netlify.toml", "chat-widget.js", "annotation.js",
                          "annotation-agent-entry.js", "annotation-proposal-confirm.js", "annotation-auth.js",
                          "annotation-store.js", "user-center.js", "site-admin.js", "ai-settings.js", "reading-library.js"},
}
SERVICE_SOURCES = {"test_agent_native": BACKEND, "test_chart_context": BACKEND,
                   "test_annotation": BACKEND, "test_site_navigation": "mkdocs-material"}


def python_tests(paths):
    """Return fixed unittest module names, or an empty list for full unittest discovery."""
    if {file.stem for file in (ROOT / "test").glob("test*.py")} != UNIT_INPUTS.keys():
        return []
    selected = {"test_release_check"}
    for path in paths:
        if "python" not in unit_checks([path]):
            continue
        file = PurePosixPath(path)
        if file.parent == PurePosixPath("test") and file.stem in UNIT_INPUTS:
            selected.add(file.stem)
            continue
        if path.startswith("test/browser/"):
            if file.name in {"check_comment_composer_ego.mjs", "check_author_profile_ego.mjs"}:
                selected.add("test_annotation")
            if file.suffix == ".py":
                selected.add("test_agent_native")
                if file.stem == "check_reading_style":
                    selected.update(("test_perf_assets", "test_static_cache"))
                if file.stem in {"check_ai_platform", "platform_personal", "platform_acceptance"}:
                    selected.update(("test_annotation", "test_chat_widget"))
            continue
        if path.startswith("docs/_static/js/vendor/mathjax-"):
            selected.update(("test_mathjax", "test_perf_assets"))
            continue
        key = path
        if path.startswith("docs/_static/"):
            if path not in RULES and path not in {PANEL, "docs/_static/css/extra.css"}:
                return []
            key = file.name
            selected.add("test_perf_assets")
        matches = {name for name, inputs in UNIT_INPUTS.items() if key in inputs}
        if not matches and path not in RULES and path not in {"scripts/annotation_scope.mjs"}:
            return []
        selected.update(matches)
    return sorted(selected)


def unit_submodules(names):
    return sorted({SERVICE_SOURCES[name] for name in names or UNIT_INPUTS if name in SERVICE_SOURCES})


def unit_checks(paths):
    checks = set()
    for path in paths:
        file = PurePosixPath(path)
        if path in METADATA or path == "docs/system-design/03-cases/.shared.inc" or (
                path.startswith("docs/") and file.suffix in {".md", ".tex"}):
            continue
        if path in {"scripts/ci_scope.py", "scripts/release_scope.py", ".github/workflows/check-scripts.yml",
                    "package.json", "yarn.lock"}:
            return {"typescript", "javascript", "python"}
        if path in {".prettierrc", "tsconfig.json"} or (path.startswith("scripts/") and path.endswith(".ts")):
            checks.add("typescript")
        elif path == "test/js/context-item-check.mjs":
            checks.add("python")
        elif path.startswith("test/js/") and path.endswith(".test.mjs"):
            checks.add("javascript")
        elif path.startswith(("test/js/", "docs/_static/js/annotation")) or file.name in {
                "ai-settings.js", "user-center.js", "site-admin.js", "reading-library.js"}:
            checks.update(("javascript", "python"))
        elif path in {*BRAND_ASSETS, BACKEND, "agent-server", "annotation-server", "mkdocs-material", "mkdocs.yml",
                      "pyproject.toml", "uv.lock", "docs/service-worker.js", "netlify.toml"}:
            checks.add("python")
        elif path.startswith(("scripts/", "hooks/", "test/", "docs/_static/")) and file.suffix in {
                ".py", ".css", ".js", ".mjs", ".html", ".json", ".sh"}:
            checks.add("python")
        else:
            return {"typescript", "javascript", "python"}
    return checks


def main():
    base = os.environ.get("PR_BASE")
    paths = changed_paths(base, "HEAD") if base else []
    checks = unit_checks(paths) if base else {"typescript", "javascript", "python"}
    for name in ("typescript", "javascript", "python"):
        print(f"{name}={str(name in checks).lower()}")
    print(f"node={str(bool(checks & {'typescript', 'javascript'})).lower()}")
    print(f"backend={str(not base or BACKEND in paths or '.gitmodules' in paths).lower()}")
    if "python" in checks:
        selected = python_tests(paths) if base else []
        print("tests=" + " ".join("test." + name for name in selected))
        print("submodules=" + " ".join(unit_submodules(selected)))


if __name__ == "__main__":
    main()
