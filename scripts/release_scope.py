"""Map the committed PR diff to browser modules and their credential groups."""
from __future__ import annotations

import json
import os
from pathlib import Path, PurePosixPath
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BACKEND = "aipm-server"
PANEL = "docs/_static/js/annotation.js"
BRAND_ASSETS = {"docs/favicon.svg", "docs/favicon.ico", "docs/favicon_192x192.png", "docs/favicon_512x512.png"}
DRAFT = "check_annotation_draft_real"
OAUTH = "check_annotation_cache_consent"


def modules(*names):
    return dict.fromkeys(names, "all")


CARDS = modules("check_annotation_ui", "check_annotation_likes")
SEARCH_LAYOUT = ("test_search_overlay_dims_the_docked_panel_and_header_entries",
                 "test_expanded_search_fits_the_header", "test_mobile_search_covers_the_viewport")
PANEL_UI = CARDS | {
    DRAFT: "independent",
    "check_smart_annotation": "all",
    "check_reading_style": ("test_automatic_annotation_preferences_persist_and_sync",
                            "test_annotation_palette_keyboard_feedback",
                            "test_comment_visibility_sort_and_action_choices",
                            "test_picker_focus_in_panels_and_account",
                            "test_settings_keyboard_preserves_background_panels"),
    "check_search": SEARCH_LAYOUT,
}
PROPOSALS = modules("check_agent_annotation", "check_agent_confirmation",
                    "check_agent_confirmation_real") | {DRAFT: "model"}
ANNOTATIONS = PANEL_UI | PROPOSALS | modules(DRAFT, OAUTH, "check_cache_upgrade", "check_ai_platform")
USES_ANNOTATION_SERVER = (CARDS.keys() | PROPOSALS.keys()
                          | {OAUTH, "check_cache_upgrade", "check_smart_annotation"})
CHAT = PROPOSALS | modules("check_chart_flow", "check_chat_mobile", "check_cache_upgrade", "check_ai_platform", OAUTH)
PLATFORM = CHAT | ANNOTATIONS
BOOK = modules("check_book_figures", "check_book_footnotes", "check_book_navigation")
PREVIEW = modules("check_section_preview")
NAV = modules("check_article_navigation", "check_book_navigation", "check_site_switcher",
              "check_reading_style", "check_search", "check_smart_annotation")
READING = modules("check_reading_style", "check_smart_annotation", "check_search", "check_site_switcher")
HEADER = modules("check_search", "check_site_switcher", "check_reading_style", "check_annotation_ui")

# A rule may narrow a mixed module to one group. Multiple matching rules are cumulative.
RULES = {
    **dict.fromkeys(BRAND_ASSETS, HEADER),
    "scripts/gen-favicon.py": HEADER,
    "docs/_static/css/annotation.css": PANEL_UI | modules("check_static_transport"),
    "docs/_static/css/annotation-login-consent.css": modules(OAUTH, DRAFT),
    "docs/_static/js/annotation-auth.js": ANNOTATIONS,
    "docs/_static/js/annotation-store.js": ANNOTATIONS,
    "docs/_static/js/ai-settings.js": PLATFORM | HEADER,
    "docs/_static/css/ai-settings.css": PLATFORM | HEADER,
    "docs/_static/js/site-admin.js": ANNOTATIONS | modules("check_chat_mobile"),
    "docs/_static/css/site-admin.css": ANNOTATIONS,
    "docs/_static/js/user-center.js": ANNOTATIONS | HEADER,
    "docs/_static/css/user-center.css": ANNOTATIONS | HEADER,
    "docs/_static/js/reading-library.js": ANNOTATIONS | NAV,
    "docs/_static/css/reading-library.css": ANNOTATIONS | NAV,
    "docs/_static/js/annotation-agent-entry.js": PROPOSALS | modules(OAUTH),
    "docs/_static/js/annotation-confirm-view.js": PROPOSALS | modules(OAUTH),
    "docs/_static/js/annotation-consent-core.js": PROPOSALS | modules(OAUTH),
    "docs/_static/js/annotation-proposal-confirm.js": PROPOSALS | modules(OAUTH),
    "docs/_static/js/annotation-request-status.js": PROPOSALS | modules(OAUTH, DRAFT),
    "docs/_static/js/chat-widget.js": CHAT | HEADER,
    "docs/_static/css/chat-widget.css": CHAT | HEADER,
    "docs/_static/js/context-item.js": CHAT | CARDS,
    "docs/_static/js/article-summary.js": CHAT | HEADER,
    "docs/_static/css/article-summary.css": HEADER | modules("check_chat_mobile", "check_ai_platform"),
    "docs/_static/js/panel-shared.js": CHAT | ANNOTATIONS | HEADER,
    "docs/_static/css/panel-shared.css": CHAT | ANNOTATIONS | HEADER,
    "docs/_static/js/site-select.js": PLATFORM | HEADER,
    "docs/_static/css/site-select.css": PLATFORM | HEADER,
    "docs/_static/js/chart-context.js": modules("check_chart_flow", "check_chat_mobile"),
    "docs/_static/css/chart-context.css": modules("check_chart_flow", "check_chat_mobile"),
    "docs/_static/js/mermaid-zoom.js": modules("check_reading_style", "check_chart_flow"),
    "docs/_static/css/mermaid-zoom.css": modules("check_reading_style", "check_chart_flow"),
    "docs/_static/js/reading-style.js": READING,
    "docs/_static/css/reading-style.css": READING | BOOK,
    "docs/_static/js/site-switcher.js": HEADER | modules("check_book_navigation"),
    "docs/_static/css/site-switcher.css": HEADER,
    "docs/_static/js/header-line.js": HEADER,
    "docs/_static/js/book-figures.js": modules("check_book_figures"),
    "docs/_static/css/book-figures.css": modules("check_book_figures"),
    "docs/_static/js/book-footnotes.js": modules("check_book_footnotes"),
    "docs/_static/css/book-footnotes.css": modules("check_book_footnotes"),
    "docs/_static/js/section-preview.js": PREVIEW,
    "docs/_static/css/section-preview.css": PREVIEW,
    "docs/system-design/03-cases/.shared.inc": PREVIEW | modules("check_book_navigation"),
    "docs/_static/css/book-typography.css": BOOK | modules("check_reading_style"),
    "docs/_static/js/mathjax.js": modules("check_mathjax"),
    "scripts/vendor-mathjax.sh": modules("check_mathjax"),
    "hooks/annotation.py": ANNOTATIONS,
    "hooks/chat_agent.py": CHAT,
    "hooks/book_footnotes.py": BOOK,
    "hooks/book_layout.py": BOOK | NAV | PREVIEW,
    "hooks/templates/partials/section-preview.html": PREVIEW,
    "hooks/site_navigation.py": NAV | modules("check_annotation_ui", "check_ai_platform"),
    "hooks/templates/account.html": ANNOTATIONS | NAV,
    "hooks/templates/partials/article-navigation.html": modules("check_article_navigation"),
    BACKEND: PLATFORM,
    "agent-server": PROPOSALS | modules("check_chart_flow", "check_chat_mobile"),
    "annotation-server": ANNOTATIONS,
    "test/browser/annotation_service.py": ANNOTATIONS,
    "test/browser/platform_acceptance.py": modules("check_ai_platform"),
    "test/browser/platform_personal.py": modules("check_ai_platform"),
    "test/browser/model_provider.py": PROPOSALS | modules("check_chart_flow"),
    "test/browser/fixtures.py": modules("check_chart_flow"),
    "test/browser/data/smart-annotation-record.json": modules("check_smart_annotation"),
    "test/browser/check_action_menu_ego.mjs": modules("check_annotation_ui"),
    "test/browser/check_selection_toolbar_ego.mjs": modules("check_annotation_ui"),
    "test/browser/check_comment_composer_ego.mjs": modules("check_annotation_ui"),
    "test/browser/check_author_profile_ego.mjs": modules("check_annotation_ui"),
    "test/browser/check_reply_placement_ego.mjs": PANEL_UI,
    "test/browser/check_editor_menu_ego.mjs": PANEL_UI,
    "test/browser/check_editor_ui_ego.mjs": PANEL_UI,
    "test/browser/editor_input_trace.mjs": PANEL_UI | PROPOSALS | modules(DRAFT),
    "test/browser/check_annotation_ui_ego.mjs": modules("check_annotation_ui"),
    "test/browser/check_annotation_likes_ego.mjs": modules("check_annotation_likes"),
    "test/browser/check_agent_annotation.py": modules("check_agent_annotation", "check_agent_confirmation",
                                                      "check_agent_confirmation_real"),
    "test/browser/check_agent_confirmation.py": modules("check_agent_confirmation", "check_agent_confirmation_real"),
}

# These pages supply text, selectors, formulas or images to the browser fixtures.
FIXTURES = {
    "docs/account/index.md": ANNOTATIONS | NAV,
    "docs/ai/architecture.md": {
        "check_reading_style": ("test_smart_toc_uses_drawer_height", "test_smart_toc_resolves_each_window_independently"),
    },
    "docs/ai/evaluation.md": modules("check_ai_platform", "check_annotation_ui"),
    "docs/ai/rag.md": CHAT | ANNOTATIONS | HEADER | modules("check_static_transport"),
    "docs/ai/prompting.md": modules("check_agent_annotation"),
    "docs/ai/jargon.md": modules("check_error_filter"),
    "docs/ai/theorems.md": modules("check_mathjax"),
    "docs/ai/capabilities.md": modules("check_mathjax"),
    "docs/pm/index.md": HEADER,
    "docs/pm/requirements.md": HEADER | {
        "check_book_navigation": ("test_main_site_metadata_is_preserved",),
    },
    "docs/pm/strategy.md": {
        "check_reading_style": ("test_smart_toc_tracks_available_space_and_navigation",
                                "test_toc_expands_the_entire_current_chapter", "test_toc_direct_link_and_mobile_drawer"),
    },
    "docs/index.md": HEADER | modules("check_agent_annotation"),
    "docs/intro/htc.md": modules("check_site_switcher") | {
        "check_reading_style": ("test_brand_icons_use_the_reading_palette",),
    },
    "docs/ai/index.md": modules("check_site_switcher"),
    "docs/job/jd-breakdowns/images/bytedance_developer_ai_pm_jd_01.png": modules("check_chart_flow"),
    "docs/product-manager/00/index.md": {"check_search": SEARCH_LAYOUT},
    "docs/product-manager/02/index.md": {
        "check_reading_style": ("test_sidebar_controls_follow_the_page_and_drawer",),
    },
    "docs/product-manager/02/01/index.md": READING | modules("check_mathjax"),
    "docs/product-manager/02/02/index.md": READING,
}

METADATA = {
    "README.md", "AGENTS.md", "CLAUDE.md", "CODE_OF_CONDUCT.md", "CITATION.bib",
    "test/browser/README.md", "scripts/README.md", "test/toc/README.md",
    ".github/CONTRIBUTING.md", ".github/pull_request_template.md",
}
SOURCE_ONLY = {
    "scripts/check-characters.py", "scripts/char_check.py", "scripts/char-map.json",
    "scripts/check-doc-links.py", "scripts/doc_links.py", "scripts/check-nav.py",
    "scripts/check-upstream-remnants.sh",
}


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def changed_paths(base, head, *options):
    # --no-renames includes both the deleted path and the new path in the union.
    paths = subprocess.check_output(["git", "diff", "--name-only", "-z", "--no-renames",
                                     "--ignore-submodules=none", *options, base, head, "--"], cwd=ROOT)
    return [os.fsdecode(path) for path in paths.split(b"\0") if path]


def nav_only(versions):
    import yaml

    # Compose YAML nodes without invoking the Python constructors in mkdocs.yml.
    def without_nav(source):
        document = yaml.compose(source, Loader=yaml.SafeLoader)
        if not isinstance(document, yaml.MappingNode):
            raise ValueError("Expected a MkDocs configuration mapping")
        document.value = [(key, value) for key, value in document.value if key.value != "nav"]
        return yaml.serialize(document)

    return without_nav(versions[0]) == without_nav(versions[1])


def page_navigation(source):
    from mkdocs.utils import get_markdown_title, meta

    body, metadata = meta.get_data(source)
    return metadata.get("title", get_markdown_title(body)), metadata.get("hide"), metadata.get("template")


def presentation_only(versions):
    result = subprocess.run(["node", "scripts/annotation_scope.mjs"], cwd=ROOT, check=True,
                            input=json.dumps(versions), text=True, stdout=subprocess.PIPE)
    return result.stdout.strip() == "presentation"


def rule(path, available, versions=None):
    """Return the reason and requested groups. None requires the whole suite."""
    if path in METADATA:
        return "metadata", {}
    if path in RULES:
        return "feature", RULES[path]
    if path == PANEL:
        if versions and presentation_only(versions):
            return "annotation display", PANEL_UI
        return "annotation behavior", ANNOTATIONS
    if path == "mkdocs.yml" and versions and nav_only(versions):
        return "navigation", NAV
    if path.startswith("docs/_static/js/vendor/mathjax-"):
        return "MathJax", modules("check_mathjax")
    file = PurePosixPath(path)
    if path.startswith("docs/") and not path.startswith("docs/_static/") and (
        file.suffix in {".md", ".tex"} or ("images" in file.parts and
        file.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".svg"})
    ):
        selected = FIXTURES.get(path, {})
        if path.startswith(("docs/product-manager/", "docs/product-manager-tech/")):
            selected = selected | BOOK | modules("check_article_navigation", "check_site_switcher")
        if path.startswith("docs/system-design/"):
            selected = selected | PREVIEW | modules("check_book_navigation", "check_article_navigation",
                                                    "check_site_switcher", "check_book_figures")
        if path.startswith(("docs/vertical/", "docs/sites/", "docs/business/", "docs/computer-science/")):
            selected = selected | modules("check_site_switcher")
        if versions and page_navigation(versions[0]) != page_navigation(versions[1]):
            return "article navigation", selected | modules("check_article_navigation")
        return "content", selected
    if file.parent == PurePosixPath("test/browser") and file.suffix == ".py" and file.stem in available:
        return "browser test", modules(file.stem)
    if path in SOURCE_ONLY or (file.parent == PurePosixPath("test") and
                               file.match("test_*.py")) or path.startswith("test/js/"):
        return "source checks", {}
    return "shared or unclassified", None


def combined_groups(requests):
    selected = {}
    for request in requests:
        for name, group in request.items():
            previous = selected.get(name, group)
            if isinstance(previous, tuple) and isinstance(group, tuple):
                selected[name] = tuple(sorted(set(previous) | set(group)))
            else:
                selected[name] = group if previous == group else "all"
    return selected


def scope_for_diff(base, head, *, full=False):
    """base is the common ancestor. Inspect both revisions from Git, never the index."""
    available = {path.stem for path in (ROOT / "test/browser").glob("check_*.py")}
    paths = changed_paths(base, head)
    modified = set(changed_paths(base, head, "--diff-filter=M"))
    # Always include new modules until their dependencies are registered.
    additions = available - set().union(*RULES.values(), *FIXTURES.values())
    reasons = {}
    requests = [modules(*sorted(additions))] if paths else []
    for path in paths:
        versions = None
        article = path.startswith("docs/") and path.endswith(".md")
        if not full and path in modified and (article or path in {PANEL, "mkdocs.yml"}):
            versions = [subprocess.check_output(["git", "show", f"{revision}:{path}"], cwd=ROOT, text=True)
                        for revision in (base, head)]
        reason, selected = rule(path, available, versions) if not full else ("full", None)
        if article and path not in modified and selected is not None:
            reason, selected = "article added or removed", selected | modules("check_article_navigation")
        reasons[path] = {"reason": reason, "modules": selected if selected is not None else "all"}
        if selected is None:
            full = True
        else:
            requests.append(selected)
    requested = modules(*sorted(available)) if full else combined_groups(requests)
    if not available or requested.keys() - available:
        raise RuntimeError(f"Missing browser modules: {sorted(requested.keys() - available)}")
    return requested, reasons, full
