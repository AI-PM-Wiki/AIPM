"""Assert long-cache headers and service-worker cache-first contract."""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import yaml
import pymdownx.slugs
import pymdownx.emoji
import pymdownx.superfences

ROOT = Path(__file__).resolve().parents[1]
NETLIFY = ROOT / "netlify.toml"
SW = ROOT / "docs" / "service-worker.js"

YEAR = "max-age=31536000"
REVALIDATE = "max-age=0, must-revalidate"


def _header_blocks(text: str) -> list[tuple[str, str]]:
    """Return (for-path, cache-control) pairs from netlify.toml [[headers]]."""
    blocks = re.split(r"\n\[\[headers\]\]\n", text)
    out: list[tuple[str, str]] = []
    for block in blocks[1:]:
        path_m = re.search(r'for = "([^"]+)"', block)
        cc_m = re.search(r'Cache-Control = "([^"]+)"', block)
        if path_m and cc_m:
            out.append((path_m.group(1), cc_m.group(1)))
    return out


class TestNetlifyCacheHeaders(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.headers = dict(_header_blocks(NETLIFY.read_text(encoding="utf-8")))

    def test_default_html_revalidates(self):
        self.assertEqual(self.headers["/*"], f"public, {REVALIDATE}")

    def test_hashed_theme_assets_are_immutable(self):
        # 只列文件名真的带内容哈希的路径:immutable 的语义是「内容变了文件名也变」。
        for path in (
            "/assets/stylesheets/*",          # main.<hash>.min.css
            "/assets/javascripts/*",          # bundle.<hash>.min.js
            "/assets/javascripts/workers/*",  # search.<hash>.min.js
        ):
            with self.subTest(path=path):
                self.assertEqual(
                    self.headers[path],
                    f"public, {YEAR}, immutable",
                )

    def test_unhashed_assets_are_not_immutable(self):
        """文件名不含哈希的路径标 immutable,会把主题升级后的旧文件钉在用户侧一年。

        lunr 语言包尤其危险:worker(search.<hash>.min.js)有哈希会更新,
        它动态 import 的语言包没有,版本一错配搜索就直接失效。
        """
        for path in (
            "/assets/javascripts/toggle-sidebar.js",
            "/assets/javascripts/lunr/*",
            "/assets/javascripts/lunr/min/*",
            "/assets/images/*",
        ):
            with self.subTest(path=path):
                cc = self.headers[path]
                self.assertNotIn("immutable", cc)
                self.assertIn("max-age=86400", cc)

    def test_versioned_static_is_long_cached(self):
        for path in ("/_static/css/*", "/_static/js/*"):
            with self.subTest(path=path):
                self.assertEqual(self.headers[path], f"public, {YEAR}")

    def test_service_worker_and_search_revalidate(self):
        for path in ("/service-worker.js", "/search/*"):
            with self.subTest(path=path):
                self.assertEqual(self.headers[path], f"public, {REVALIDATE}")

    def test_narrow_rules_follow_wide_rules(self):
        """Same header name: later matching rule wins. Long-cache must follow /*."""
        order = [p for p, _ in _header_blocks(NETLIFY.read_text(encoding="utf-8"))]
        self.assertEqual(order[0], "/*")
        self.assertGreater(order.index("/_static/css/*"), order.index("/*"))
        self.assertGreater(
            order.index("/assets/javascripts/toggle-sidebar.js"),
            order.index("/assets/javascripts/*"),
        )
        self.assertGreater(order.index("/service-worker.js"), order.index("/*"))


class TestServiceWorkerLongCache(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = SW.read_text(encoding="utf-8")

    def test_cache_first_for_static(self):
        self.assertIn("cacheFirst", self.src)
        self.assertIn("CACHE_STATIC", self.src)
        self.assertRegex(self.src, r'CACHE_STATIC = "aipm-static-v\d+"')

    def test_logo_and_browser_icon_share_a_versioned_svg(self):
        config = yaml.full_load((ROOT / "mkdocs.yml").read_text(encoding="utf-8"))
        theme = config["theme"]
        self.assertEqual(theme["logo"], theme["favicon"])
        icon = urlsplit(theme["favicon"])
        self.assertIn("v", parse_qs(icon.query))
        docs = ROOT / "docs"
        self.assertEqual(Path(icon.path).suffix, ".svg")
        self.assertGreater((docs / icon.path).stat().st_size, 0)
        manifest = json.loads((docs / config["extra"]["manifest"]).read_text(encoding="utf-8"))
        for entry in manifest["icons"]:
            with self.subTest(icon=entry["src"]):
                self.assertGreater((docs / urlsplit(entry["src"]).path).stat().st_size, 0)

    def test_does_not_intercept_own_script(self):
        self.assertIn('url.pathname === "/service-worker.js"', self.src)

    def test_takes_over_on_activate(self):
        self.assertIn("skipWaiting", self.src)
        self.assertIn("clients.claim", self.src)


class TestAnnotationVersionLink(unittest.TestCase):
    def test_page_scripts_and_confirmation_module_graph_share_version(self):
        config = yaml.full_load((ROOT / "mkdocs.yml").read_text(encoding="utf-8"))
        version = config["extra"]["annotation"]["version"]
        self.assertEqual(version, config["extra"]["chat_agent"]["version"])
        js = ROOT / "docs" / "_static" / "js"
        for name in ("annotation-store.js", "annotation-auth.js", "annotation.js"):
            src = (js / name).read_text(encoding="utf-8")
            self.assertIn(f"assetVersion: {version}" if name != "annotation.js"
                          else f"assetVersion !== {version}", src)
        for name, dependencies in {
            "chat-widget.js": ("annotation-agent-entry.js",),
            "annotation-agent-entry.js": ("annotation-consent-core.js",
                                          "annotation-proposal-confirm.js"),
            "annotation-proposal-confirm.js": ("annotation-request-status.js",
                                             "annotation-confirm-view.js"),
        }.items():
            src = (js / name).read_text(encoding="utf-8")
            for dependency in dependencies:
                with self.subTest(source=name, dependency=dependency):
                    self.assertIn(f"./{dependency}?v={version}", src)


if __name__ == "__main__":
    unittest.main()
