"""Smart annotation settings and manual actions against the real service."""

import base64
import hashlib
import json
from pathlib import Path
import unittest

from mkdocs.commands.build import build
from mkdocs.config import load_config
from playwright.sync_api import expect, sync_playwright

from harness import ROOT, WORK, AnnotationApi, Browser, StaticSite


class SmartAnnotationCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.site = StaticSite(ROOT / "site")
        cls.addClassCleanup(cls.site.close)
        config = load_config(str(ROOT / "mkdocs.yml"), site_url=cls.site.base + "/",
                             site_dir=str(WORK / "smart-annotation-site"))
        config.plugins.on_startup(command="build", dirty=False)
        cls.addClassCleanup(config.plugins.on_shutdown)
        build(config)
        cls.site.serve(config.site_dir)
        cls.api = AnnotationApi(cls.site)
        cls.addClassCleanup(cls.api.close)
        cls.playwright = sync_playwright().start()
        cls.addClassCleanup(cls.playwright.stop)
        cls.engine = cls.playwright.chromium.launch()
        cls.addClassCleanup(cls.engine.close)

    def setUp(self):
        self.api.reset()
        self.browser = Browser(self.engine, self.site.base, annotation=self.api.base, also_ours=(self.api.base,))
        self.addCleanup(self.browser.close)
        self.page = self.browser.page
        self.load("/product-manager/02/01/")

    def tearDown(self):
        self.assertEqual(self.browser.page_errors, [])

    def load(self, path):
        self.page.goto(self.site.base + path, wait_until="load")
        self.page.wait_for_function("window.__aipmAnno && performance.getEntriesByType('resource')"
                                    ".some(entry => entry.name.includes('/api/annotations'))")

    def requests(self):
        return [row for row in self.api.requests
                if row["method"] == "POST" and row["path"] == "/api/highlight/suggest"]

    def open_settings(self):
        self.page.get_by_role("button", name="站点设置", exact=True).click()
        self.page.get_by_role("tab", name="通用", exact=True).click()
        return self.page.get_by_role("group", name="自动智能批注", exact=True)

    def close_settings(self):
        self.page.get_by_role("button", name="关闭站点设置", exact=True).click()
        self.page.get_by_role("dialog", name="站点设置", exact=True).wait_for(state="hidden")

    def test_full_block_legacy_output_is_hidden_but_reader_edits_survive(self):
        """Check the migration against a saved full-block record from the service."""
        record = json.loads((Path(__file__).parent / "data/smart-annotation-record.json").read_text())
        self.page.evaluate("""() => {
            const range = document.createRange();
            range.selectNodeContents([...document.querySelectorAll('.md-content__inner p')]
                .find(paragraph => paragraph.textContent.trim().length > 30));
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }""")
        self.page.locator('.aipm-anno__tb-draw').click()
        expect(self.page.locator('.aipm-anno__tb-draw')).to_have_text('删除划线')
        manual = self.page.evaluate("() => window.__aipmAnnoStore.localList(location.pathname)[0]")
        self.assertNotIn("origin", manual)
        manual_marks = self.page.locator(f'mark.aipm-anno-mark[data-anno-id="{manual["id"]}"]')
        self.page.evaluate("record => window.__aipmAnnoStore.localAdd(record)", record)
        self.load(record["page"])
        marks = self.page.locator(f'mark.aipm-anno-mark[data-anno-id="{record["id"]}"]')
        cards = self.page.locator(f'.aipm-anno__item[data-anno-id="{record["id"]}"]')
        expect(marks).to_have_count(0)
        expect(cards).to_have_count(0)
        expect(manual_marks).not_to_have_count(0)
        self.assertEqual(self.requests(), [])

        self.page.get_by_role("button", name="打开批注面板", exact=True).click()
        with self.page.expect_response("**/api/highlight/suggest") as first_request:
            self.page.get_by_role("button", name="智能批注", exact=True).click()
        self.assertEqual(first_request.value.status, 503)
        first_request.value.body()
        expect(marks).to_have_count(0)
        expect(cards).to_have_count(0)

        self.load(record["page"])
        expect(marks).to_have_count(0)
        expect(cards).to_have_count(0)
        expect(manual_marks).not_to_have_count(0)
        self.page.get_by_role("button", name="打开批注面板", exact=True).click()
        with self.page.expect_response("**/api/highlight/suggest") as second_request:
            self.page.get_by_role("button", name="智能批注", exact=True).click()
        self.assertEqual(second_request.value.status, 503)
        second_request.value.body()
        expect(marks).to_have_count(0)

        self.page.evaluate("window.smartAnnotationDocument = document")
        self.page.locator('.md-sidebar--primary a[href$="/product-manager/02/02/"]').click()
        self.page.wait_for_url("**/product-manager/02/02/")
        self.assertTrue(self.page.evaluate("window.smartAnnotationDocument === document"))
        with self.page.expect_response(lambda response: "/api/annotations?" in response.url
                                       and "%2F02%2F01%2F" in response.url) as annotations:
            self.page.go_back(wait_until="load")
        annotations.value.json()
        self.page.wait_for_url("**/product-manager/02/01/")
        expect(marks).to_have_count(0)
        expect(cards).to_have_count(0)
        expect(manual_marks).not_to_have_count(0)
        expect(self.page.locator(".aipm-anno__smartbar")).to_be_hidden()

        self.open_settings().get_by_text("开启", exact=True).click()
        self.close_settings()
        expect(marks).to_have_count(0)
        expect(cards).to_have_count(0)
        self.open_settings().get_by_text("关闭", exact=True).click()
        self.close_settings()
        expect(marks).to_have_count(0)
        expect(cards).to_have_count(0)
        expect(manual_marks).not_to_have_count(0)

        self.load(record["page"])
        expect(marks).to_have_count(0)
        expect(cards).to_have_count(0)
        expect(manual_marks).not_to_have_count(0)
        self.assertEqual(self.page.evaluate(
            "page => window.__aipmAnnoStore.localList(page)", record["page"]), [manual, record])
        self.page.evaluate("""record => window.__aipmAnnoStore.localUpdate(
            record.page, record.id, { body: '这是一段定义，后文逐项解释了关键词。' })""", record)
        self.load(record["page"])
        expect(marks).to_have_count(1)
        self.page.get_by_role("button", name="打开批注面板", exact=True).click()
        expect(cards).to_contain_text("后文逐项解释了关键词")
        self.page.evaluate("() => window.__aipmAnnoStore.replaceSmart(location.pathname, [])")
        self.load(record["page"])
        expect(marks).to_have_count(1)
        expect(manual_marks).not_to_have_count(0)

    def test_highlight_settings_across_screen_sizes(self):
        self.page.get_by_role("button", name="打开批注面板").click()
        button = self.page.get_by_role("button", name="智能高亮设置")
        settings = self.page.locator("#aipm-highlight-settings")
        button.click()
        expect(settings).to_be_visible()
        density = settings.get_by_role("combobox", name="高亮密度")
        expect(density).to_have_value("sparse")
        for width, value in [(320, "balanced"), (390, "sparse"), (760, "detailed"), (1380, "balanced")]:
            with self.subTest(width=width):
                self.page.set_viewport_size({"width": width, "height": 900})
                density.click()
                menu = self.page.get_by_role("listbox", name="高亮密度")
                expect(menu).to_be_visible()
                label = {"sparse": "精简", "balanced": "适中", "detailed": "详细"}[value]
                menu.get_by_role("option", name=label).click()
                expect(density).to_be_focused()
                expect(density).to_have_css("outline-style", "none")
                expect(settings.get_by_role("combobox", name="智能高亮模型")).to_be_visible()
                self.assertEqual(self.page.evaluate("window.AipmAI.request('highlight').density"), value)
                self.assertTrue(settings.evaluate("""el => [el, el.parentNode.querySelector('.aipm-anno__filters')]
                  .every(node => node.scrollWidth <= node.clientWidth + 1)"""))
        density.press("Enter")
        self.page.keyboard.press("Escape")
        expect(settings).to_be_visible()
        expect(density).to_be_focused()
        density.press("Escape")
        expect(settings).to_be_hidden()
        expect(button).to_be_focused()
        self.assertEqual(self.requests(), [])

    def test_manual_action_applies_to_current_page_only(self):
        self.assertEqual(self.requests(), [])
        self.assertTrue(self.open_settings().get_by_role("radio", name="关闭", exact=True).is_checked())
        self.close_settings()
        self.page.get_by_role("button", name="打开批注面板", exact=True).click()
        with self.page.expect_response("**/api/highlight/suggest") as response:
            self.page.get_by_role("button", name="智能批注", exact=True).click()
        self.assertEqual(response.value.status, 503)
        self.page.locator('.aipm-anno__smartbar[data-kind="warn"]').wait_for()
        self.assertEqual(len(self.requests()), 1)
        self.assertEqual(self.requests()[0]["body"]["page"], "/product-manager/02/01/")
        self.assertEqual(self.requests()[0]["body"]["density"], "sparse")
        self.assertFalse(self.requests()[0]["body"]["refresh"])
        self.page.locator('.md-sidebar--primary a[href$="/product-manager/02/02/"]').click()
        self.page.wait_for_url("**/product-manager/02/02/")
        self.assertEqual(self.page.locator("html").get_attribute("data-auto-smart"), "off")
        self.assertEqual(len(self.requests()), 1)
        expect(self.page.locator(".aipm-anno__smartbar")).to_be_hidden()
        self.load("/product-manager/02/02/")
        self.assertEqual(len(self.requests()), 1)

    def test_unavailable_highlights_are_retryable_and_content_hash_tracks_article(self):
        self.page.get_by_role("button", name="打开批注面板", exact=True).click()
        self.page.get_by_role("button", name="智能高亮设置").click()
        density = self.page.locator("#aipm-highlight-settings").get_by_role("combobox", name="高亮密度")
        trigger = self.page.get_by_role("button", name="智能批注", exact=True)
        for index, mode in enumerate(("sparse", "sparse", "balanced"), 1):
            with self.page.expect_response("**/api/highlight/suggest") as response:
                if mode == "balanced":
                    density.select_option(mode)
                else:
                    trigger.click()
            self.assertEqual(response.value.status, 503)
            self.page.locator('.aipm-anno__smartbar[data-kind="warn"]').wait_for()
            self.assertEqual(len(self.requests()), index)
            self.assertEqual(self.requests()[-1]["body"]["density"], mode)
            self.assertIsNone(self.page.evaluate("localStorage.getItem('aipm-anno-smart')"))
        body = self.requests()[0]["body"]
        original = [body["title"], body["palette"], body["blocks"]]
        raw = json.dumps(original, ensure_ascii=False, separators=(",", ":")).encode()
        expected = base64.b64encode(hashlib.sha256(raw).digest()).decode()
        signature = "data => window.__aipmAnnoStore.smartContentDigest(...data)"
        self.assertEqual(self.page.evaluate(signature, original), expected)
        self.assertGreater(len(body["blocks"]), 1)
        shortened = [body["title"], body["palette"], body["blocks"][:-1]]
        self.assertNotEqual(self.page.evaluate(signature, shortened), expected)

    def test_density_changes_during_a_request_only_send_the_latest_selection(self):
        self.page.wait_for_function("window.__aipmIntegrityReady && window.AipmAI.ready()")
        self.page.get_by_role("button", name="打开批注面板", exact=True).click()
        self.page.get_by_role("button", name="智能高亮设置").click()
        density = self.page.locator("#aipm-highlight-settings").get_by_role("combobox", name="高亮密度")
        target = self.api.base + "/api/highlight/suggest"
        pending = []
        self.page.route(target, lambda route: pending.append(route), times=1)
        with self.page.expect_request(target):
            self.page.get_by_role("button", name="智能批注", exact=True).click()
        density.select_option("balanced")
        density.select_option("detailed")
        self.assertEqual(self.requests(), [])
        self.assertEqual(len(pending), 1)
        with self.page.expect_response(lambda res: res.url == target and res.request.method == "POST"
                                       and res.request.post_data_json["density"] == "detailed") as result:
            pending[0].continue_()
        self.assertEqual(result.value.status, 503)
        self.page.locator('.aipm-anno__smartbar[data-kind="warn"]').wait_for()
        self.assertEqual([row["body"]["density"] for row in self.requests()], ["sparse", "detailed"])
        expect(density).to_have_value("detailed")

    def test_setting_controls_requests_across_navigation_and_reload(self):
        group = self.open_settings()
        with self.page.expect_response("**/api/highlight/suggest") as response:
            group.get_by_text("开启", exact=True).click()
        self.assertEqual(response.value.status, 503)
        self.assertEqual(len(self.requests()), 1)
        self.close_settings()
        self.assertEqual(self.page.locator("#aipm-annotations").get_attribute("aria-hidden"), "true")
        with self.page.expect_response("**/api/highlight/suggest"):
            self.page.locator('.md-sidebar--primary a[href$="/product-manager/02/02/"]').click()
        self.page.wait_for_url("**/product-manager/02/02/")
        self.assertEqual(len(self.requests()), 2)
        with self.page.expect_response("**/api/highlight/suggest"):
            self.load("/product-manager/02/02/")
        self.assertEqual(len(self.requests()), 3)
        self.open_settings().get_by_text("关闭", exact=True).click()
        self.close_settings()
        self.load("/product-manager/02/01/")
        self.assertEqual(len(self.requests()), 3)
        self.assertEqual(self.page.locator("html").get_attribute("data-auto-smart"), "off")


if __name__ == "__main__":
    unittest.main()
