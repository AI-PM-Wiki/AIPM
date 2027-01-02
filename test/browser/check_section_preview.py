"""Read and follow chapter references on the built System Design Primer."""

import unittest
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright

from harness import ROOT, StaticSite


LATENCY = "每个程序员都应该知道的延迟数据"
INTERVIEW = "/system-design/02-interview/"


class SectionPreviewCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.site = StaticSite(ROOT / "site")
        cls.addClassCleanup(cls.site.close)
        cls.playwright = sync_playwright().start()
        cls.addClassCleanup(cls.playwright.stop)
        cls.browser = cls.playwright.chromium.launch()
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.errors = []

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def visit(self, path, width=1440, scheme="light"):
        context = self.browser.new_context(viewport={"width": width, "height": 860},
                                           is_mobile=width < 768, has_touch=width < 768,
                                           color_scheme=scheme)
        self.addCleanup(context.close)
        page = context.new_page()
        page.on("pageerror", lambda error: self.errors.append(str(error)))
        page.goto(self.site.base + path, wait_until="domcontentloaded")
        page.locator(".system-design .section-preview-trigger").first.wait_for(state="attached")
        return page

    def link(self, page, name):
        return page.locator(".system-design").get_by_role("link", name=name, exact=True)

    def test_markdown_mirrors_include_all_shared_case_sections(self):
        cases = sorted((ROOT / "site/system-design/03-cases").glob("[0-9]*.md"))
        self.assertEqual(len(cases), 8)
        for case in cases:
            with self.subTest(case=case.name):
                source = case.read_text(encoding="utf-8")
                self.assertNotIn("--8<--", source)
                self.assertIn("## 第一步，明确用例和约束", source)
                self.assertIn("### 持续改进", source)
                self.assertIn(LATENCY, source)

    def test_all_distinct_references_open_their_own_destinations(self):
        page = self.visit("/system-design/")
        site = ROOT / "site"
        seen = set()
        for path in sorted((site / "system-design").rglob("index.html")):
            url = self.site.base + "/" + path.parent.relative_to(site).as_posix() + "/"
            if page.url != url:
                page.goto(url, wait_until="domcontentloaded")
            article = page.locator(".book-original.system-design")
            article.locator(".section-preview-trigger").first.wait_for(state="attached", timeout=5000)
            for image in article.locator("img").all():
                image.scroll_into_view_if_needed()
                geometry = image.evaluate("""async image => {
                    await image.decode();
                    return {
                        reserved: [Number(image.getAttribute('width')), Number(image.getAttribute('height'))],
                        actual: [image.naturalWidth, image.naturalHeight],
                        caption: image.closest('figure').querySelector('figcaption').textContent,
                        alt: image.alt
                    };
                }""")
                self.assertEqual(geometry["reserved"], geometry["actual"], url)
                self.assertTrue(geometry["alt"], url)
                self.assertEqual(geometry["alt"], geometry["caption"], url)
            links = article.locator("a[href]:not(.headerlink)")
            references = links.evaluate_all("""nodes => nodes.map(link => ({
                href: link.href,
                internal: link.origin === location.origin,
                preview: link.getAttribute('aria-haspopup') === 'dialog',
                touch: link.nextElementSibling?.matches('.section-preview-trigger') === true
            }))""")
            for index, ref in enumerate(references):
                self.assertEqual(ref["internal"], ref["preview"], (url, ref))
                self.assertEqual(ref["internal"], ref["touch"], (url, ref))
                if not ref["internal"] or ref["href"] in seen:
                    continue
                seen.add(ref["href"])
                link = links.nth(index)
                link.evaluate("node => node.scrollIntoView({block: 'center', behavior: 'instant'})")
                link.press("ArrowDown")
                panel = page.locator("#section-preview")
                panel.wait_for(timeout=5000)
                self.assertEqual(panel.locator("footer a").get_attribute("href"), ref["href"])
                self.assertTrue(panel.locator("h2").first.inner_text().strip(), ref)
                self.assertGreater(panel.locator(".section-preview-content > *").count(), 0, ref)
                page.keyboard.press("Escape")
                panel.wait_for(state="detached", timeout=2000)
        self.assertGreaterEqual(len(seen), 116)

    def test_mobile_case_figure_caption_and_zoom(self):
        page = self.visit("/system-design/03-cases/08-scaling-aws/", width=320, scheme="dark")
        article = page.locator(".system-design")
        self.assertEqual(article.locator("figure").count(), 7)
        figure = article.locator("figure").last
        figure.scroll_into_view_if_needed()
        caption = figure.locator("figcaption").inner_text()
        self.assertIn("后台服务", caption)
        self.assertEqual(page.evaluate("document.documentElement.scrollWidth"), 320)
        bounds = figure.locator("img").bounding_box()
        self.assertGreaterEqual(bounds["x"], 0)
        self.assertLessEqual(bounds["x"] + bounds["width"], 320)
        figure.get_by_role("button", name="打开图片大图").tap()
        dialog = page.get_by_role("dialog", name=caption, exact=True)
        dialog.wait_for(timeout=5000)
        self.assertTrue(dialog.locator("img").is_visible())
        dialog.get_by_role("button", name="关闭", exact=True).tap()
        self.assertTrue(figure.locator("img").is_visible())

    def test_search_opens_an_appendix_and_a_case(self):
        page = self.visit("/system-design/")
        for term, destination in (("延迟数据", "/system-design/21-appendix/02-latency/"),
                                  ("销售排行榜", "/system-design/03-cases/07-sales-rank/")):
            query = page.locator('input[data-md-component="search-query"]')
            query.fill(term)
            result = page.locator(f'.md-search-result a[href$="{destination}"]').first
            result.wait_for(state="visible", timeout=10000)
            self.assertEqual(page.locator(".md-search-result a[href]").first.get_attribute("href"),
                             self.site.base + destination)
            result.click()
            page.wait_for_url(self.site.base + destination)
            page.locator(".system-design").wait_for()
            self.assertIn(term, page.locator(".md-content__inner > h1").inner_text())

    def preview(self, page, title):
        panel = page.get_by_role("dialog", name=title, exact=True)
        panel.wait_for(timeout=5000)
        self.assertEqual(page.locator("#section-preview").count(), 1)
        self.assertFalse(panel.locator(".section-preview-content [id], .headerlink, .section-preview-trigger").count())
        bounds = panel.bounding_box()
        viewport = page.viewport_size
        self.assertGreaterEqual(min(bounds["x"], bounds["y"]), 0)
        self.assertLessEqual(bounds["x"] + bounds["width"], viewport["width"])
        self.assertLessEqual(bounds["y"] + bounds["height"], viewport["height"])
        return panel

    def test_latency_table_uses_a_separate_scroll_area_and_preserves_the_link(self):
        page = self.visit(INTERVIEW)
        link = self.link(page, LATENCY)
        link.hover()
        panel = self.preview(page, LATENCY)
        self.assertEqual(link.get_attribute("aria-expanded"), "true")
        self.assertEqual(panel.locator("tbody tr").count(), 15)
        self.assertIn("0.5 ns", panel.locator("tbody tr").first.inner_text())
        self.assertIn("150 ms", panel.locator("tbody tr").last.inner_text())
        area = panel.locator(".section-preview-content").bounding_box()
        table = panel.locator("table").bounding_box()
        self.assertLessEqual(table["y"] + table["height"], area["y"] + area["height"])
        self.assertLessEqual(table["width"], area["width"])
        self.assertEqual(link.evaluate("node => node.href"),
                         panel.get_by_role("link", name="查看完整章节").get_attribute("href"))
        before = page.evaluate("scrollY")
        panel.locator(".section-preview-content").hover()
        page.mouse.wheel(0, 320)
        page.wait_for_function("document.querySelector('.section-preview-content')?.scrollTop > 0")
        self.assertEqual(page.evaluate("scrollY"), before)
        self.assertEqual(page.url, self.site.base + INTERVIEW)
        page.keyboard.press("Escape")
        panel.wait_for(state="detached")
        self.assertEqual(link.get_attribute("aria-expanded"), "false")
        link.click()
        page.wait_for_url("**/system-design/21-appendix/02-latency/")
        self.assertEqual(page.locator(".system-design tbody tr").count(), 15)

    def test_keyboard_opens_only_the_named_section_and_follows_nested_links(self):
        page = self.visit("/system-design/", scheme="dark")
        link = self.link(page, "最终一致性")
        link.scroll_into_view_if_needed()
        link.focus()
        panel = self.preview(page, "最终一致性")
        self.assertIn("电子邮件", panel.inner_text())
        self.assertNotIn("强一致性", panel.inner_text())
        link.press("ArrowDown")
        self.assertTrue(panel.locator(".section-preview-content").evaluate("node => node === document.activeElement"))
        page.keyboard.press("Escape")
        panel.wait_for(state="detached")
        self.assertTrue(link.evaluate("node => node === document.activeElement"))
        link.press("ArrowDown")
        dns = self.preview(page, "最终一致性").get_by_role("link", name="DNS", exact=True)
        self.assertEqual(dns.get_attribute("href"), self.site.base + "/system-design/11-dns/")
        dns.click()
        page.wait_for_url("**/system-design/11-dns/")
        page.locator("#section-preview").wait_for(state="detached")
        self.assertEqual(page.locator(".md-content__inner > h1").inner_text(), "域名系统")

    def test_same_page_heading_keeps_subsections_and_images(self):
        page = self.visit("/system-design/16-database/")
        link = self.link(page, "主从复制").first
        link.hover()
        panel = self.preview(page, "主从复制")
        self.assertIn("主从复制的局限", panel.inner_text())
        self.assertNotIn("主主复制的局限", panel.inner_text())
        picture = panel.locator("img")
        picture.scroll_into_view_if_needed()
        page.wait_for_function("document.querySelector('#section-preview img')?.naturalWidth > 0")
        self.assertEqual(picture.get_attribute("src"), self.site.base + "/system-design/images/primary_replica.png")
        panel.get_by_role("link", name="查看完整章节").click()
        page.wait_for_function("decodeURIComponent(location.hash) === '#主从复制'")
        page.locator("#section-preview").wait_for(state="detached")
        self.assertEqual(page.locator("#主从复制").count(), 1)

    def test_moving_between_open_table_references_updates_the_preview(self):
        page = self.visit(INTERVIEW)
        powers = self.link(page, "2 的次方表")
        latency = self.link(page, LATENCY)
        powers.hover()
        self.assertEqual(self.preview(page, "2 的次方表").locator("tbody tr").count(), 8)
        latency.hover()
        self.assertEqual(self.preview(page, LATENCY).locator("tbody tr").count(), 15)
        self.assertEqual(powers.get_attribute("aria-expanded"), "false")
        powers.hover()
        self.assertEqual(self.preview(page, "2 的次方表").locator("tbody tr").count(), 8)
        self.assertEqual(latency.get_attribute("aria-expanded"), "false")

    def test_chapter_change_does_not_leave_controls_or_multiple_previews(self):
        page = self.visit(INTERVIEW)
        self.link(page, "2 的次方表").hover()
        self.link(page, LATENCY).hover()
        panel = self.preview(page, LATENCY)
        links = page.locator(".system-design a[href]:not(.headerlink)")
        self.assertEqual(links.evaluate_all("""nodes => nodes.filter(node =>
            node.hasAttribute("aria-haspopup") !== (node.origin === location.origin)
        ).map(node => node.href)"""), [])
        page.mouse.move(2, 2)
        panel.wait_for(state="detached", timeout=3000)
        self.link(page, "设计一个短链接服务").hover()
        case = self.preview(page, "设计 Pastebin 或 Bitly")
        self.assertIn("生成短链接", case.inner_text())
        self.assertIn("持续改进", case.inner_text())
        self.assertEqual(case.locator("img").count(), 2)
        self.assertGreater(case.locator("pre code").count(), 0)
        case.get_by_role("link", name="查看完整章节").click()
        page.wait_for_url("**/system-design/03-cases/01-pastebin/")
        self.link(page, LATENCY).hover()
        self.preview(page, LATENCY)
        page.locator('[data-md-component="tabs"] a').get_by_text("给产品经理讲技术", exact=True).click()
        page.wait_for_url("**/product-manager-tech/")
        page.locator("#section-preview").wait_for(state="detached")
        self.assertEqual(page.locator(".section-preview-trigger").count(), 0)

    def test_touch_button_and_ordinary_tap(self):
        for width, scheme in ((390, "light"), (320, "dark")):
            with self.subTest(width=width):
                page = self.visit(INTERVIEW, width=width, scheme=scheme)
                trigger = page.get_by_role("button", name="预览" + LATENCY, exact=True)
                trigger.tap()
                panel = self.preview(page, LATENCY)
                self.assertEqual(panel.locator("tbody tr").count(), 15)
                self.assertEqual(page.url, self.site.base + INTERVIEW)
                self.assertEqual(page.evaluate("document.documentElement.scrollWidth"), width)
                panel.get_by_role("button", name="关闭预览").tap()
                panel.wait_for(state="detached")
                self.link(page, LATENCY).tap()
                page.wait_for_url("**/system-design/21-appendix/02-latency/")
                self.assertEqual(unquote(urlsplit(page.url).path), "/system-design/21-appendix/02-latency/")
