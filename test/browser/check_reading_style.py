"""Reading preferences on built pages using real Chromium interactions."""

import json
import unittest

from playwright.sync_api import expect, sync_playwright

from harness import ROOT, WORK, StaticSite


class ReadingStyleCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        (WORK / "settings").mkdir(parents=True, exist_ok=True)
        cls.site = StaticSite(ROOT / "site")
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.site.close()

    def setUp(self):
        self.context = self.browser.new_context(viewport={"width": 1600, "height": 1000})
        self.addCleanup(self.context.close)
        self.page = self.context.new_page()
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def load(self):
        self.page.goto(self.site.base + "/product-manager/02/01/", wait_until="domcontentloaded")
        self.page.get_by_role("button", name="站点设置", exact=True).wait_for()

    def open(self):
        self.page.get_by_role("button", name="站点设置", exact=True).click()
        self.page.get_by_role("dialog", name="站点设置", exact=True).wait_for(state="visible")
        self.page.wait_for_function("""() => document.querySelector('.aipm-reading-style__window')
          .getAnimations().every(animation => animation.playState !== 'running')""")

    def wait_closed(self):
        self.page.get_by_role("dialog", name="站点设置", exact=True).wait_for(state="hidden")

    def select(self, group, label):
        self.page.get_by_role("group", name=group, exact=True).get_by_text(label, exact=True).click()

    def select_style(self, name, label):
        control = self.page.get_by_role("combobox", name=name, exact=True)
        control.click()
        menu = self.page.get_by_role("listbox", name=name, exact=True)
        menu.get_by_role("option", name=label, exact=True).click()
        expect(menu).to_be_hidden()
        self.check_choice_style(control)

    def check_choice_style(self, control):
        expect(control).to_have_css("outline-style", "none")
        expect(control).to_have_css("box-shadow", "none")
        expect(control).to_have_css("text-decoration-line", "none")

    def test_listbox_in_settings_dialog(self):
        self.load()
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        for tab in ("排版", "通用", "外观"):
            panel.get_by_role("tab", name=tab, exact=True).click()
            for select in panel.get_by_role("combobox").all():
                self.check_picker(select)
            for switch in panel.get_by_role("switch").all():
                switch.focus()
                self.check_choice_style(switch)
            for radio in panel.locator(".aipm-reading-style__options input:checked:visible").all():
                radio.press("Space")
                label = radio.locator("+ span")
                expect(label).to_have_css("box-shadow", "none")
                expect(label).to_have_css("text-decoration-line", "none")
        heading = panel.get_by_role("combobox", name="标题样式")
        menu = panel.get_by_role("listbox", name="标题样式")
        initial = heading.input_value()
        heading.press("Space")
        expect(menu).to_be_focused()
        expect(heading).to_have_attribute("aria-expanded", "true")
        self.assertFalse(heading.evaluate("el => el.matches(':open')"))
        self.assertEqual(menu.get_by_role("option", selected=True).inner_text(),
                         heading.locator("option:checked").inner_text())
        self.page.keyboard.press("End")
        self.page.keyboard.press("Escape")
        expect(menu).to_be_hidden()
        expect(heading).to_be_focused()
        expect(heading).to_have_value(initial)
        heading.press("ArrowDown")
        self.page.keyboard.press("Home")
        self.page.keyboard.press("ArrowDown")
        self.page.keyboard.press("Enter")
        expect(heading).to_have_value("structured")
        expect(self.page.locator("html")).to_have_attribute("data-reading-heading", "structured")
        expect(heading).to_have_css("outline-style", "none")
        heading.click()
        self.page.keyboard.press("Tab")
        expect(menu).to_be_hidden()
        expect(panel.get_by_role("combobox", name="加粗样式")).to_be_focused()
        heading.click()
        panel.locator(".aipm-reading-style__preview-head").click()
        expect(menu).to_be_hidden()
        expect(panel).to_be_visible()

    def check_picker(self, control):
        control.press("Space")
        menu = self.page.locator(".aipm-select-list")
        expect(menu).to_be_focused()
        expect(menu).to_have_css("outline-style", "none")
        expect(menu).to_have_css("text-decoration-line", "none")
        self.assertTrue(menu.get_by_role("option").evaluate_all("""rows => rows.length > 0 &&
          rows.every(row => getComputedStyle(row).textDecorationLine === 'none')"""))
        self.page.keyboard.press("Escape")
        expect(control).to_be_focused()
        self.check_choice_style(control)
        self.assertTrue(control.evaluate("el => el.matches(':focus-visible')"))

    def test_picker_focus_in_panels_and_account(self):
        self.load()
        self.page.wait_for_function("window.__aipmIntegrityReady && window.AipmAI.ready()")
        for button, panel in (("AI 总结", "#aipm-summary"), ("询问助手", "#aipm-chat"),
                              ("打开批注面板", "#aipm-annotations")):
            with self.subTest(panel=panel):
                self.page.get_by_role("button", name=button, exact=True).click()
                self.page.wait_for_function("""selector => document.querySelector(selector).getAnimations()
                  .every(animation => animation.playState !== 'running')""", arg=panel)
                if panel == "#aipm-annotations":
                    self.page.get_by_role("button", name="智能高亮设置").click()
                controls = self.page.locator(panel + " select:visible")
                self.assertGreater(controls.count(), 0)
                for control in controls.all():
                    self.check_picker(control)
                self.page.keyboard.press("Escape")
                if panel == "#aipm-annotations":
                    trigger = self.page.get_by_role("button", name="智能高亮设置")
                    expect(trigger).to_be_focused()
                    self.check_choice_style(trigger)
        self.page.goto(self.site.base + "/account/#history", wait_until="domcontentloaded")
        progress = self.page.get_by_role("switch", name="记录阅读进度")
        progress.press("Tab")
        self.page.keyboard.press("Shift+Tab")
        expect(progress).to_be_focused()
        self.check_choice_style(progress)
        self.page.goto(self.site.base + "/account/#ai", wait_until="domcontentloaded")
        self.page.locator(".ais-panel select").first.wait_for()
        for control in self.page.locator(".ais-panel select:visible").all():
            self.check_picker(control)
        for option in self.page.locator(".ais-options .ais-option:visible").all():
            option.focus()
            self.check_choice_style(option)
        self.page.goto(self.site.base + "/account/#providers", wait_until="domcontentloaded")
        self.page.get_by_role("button", name="添加服务", exact=True).click()
        self.check_picker(self.page.get_by_label("API 协议", exact=True))
        preset = self.page.get_by_role("group", name="常用服务").get_by_role("button").first
        preset.focus()
        self.check_choice_style(preset)

    def test_annotation_palette_keyboard_feedback(self):
        self.page.goto(self.site.base + "/ai/rag/", wait_until="domcontentloaded")
        self.page.wait_for_function("window.__aipmIntegrityReady && window.__aipmAnno")
        self.page.locator(".md-content__inner > p").first.evaluate("""p => {
          getSelection().setBaseAndExtent(p.firstChild, 2, p.firstChild, 14)
        }""")
        toolbar = self.page.get_by_role("group", name="选中文本操作")
        draw = toolbar.locator(".aipm-anno__tb-draw")
        expect(draw).to_be_visible()
        self.page.keyboard.press("Tab")
        expect(draw).to_be_focused()
        self.check_choice_style(draw)
        draw.press("Enter")
        mark = self.page.locator('mark.aipm-anno-mark[data-group="local"]')
        expect(mark).to_be_visible()
        draw.press("ArrowDown")
        self.page.keyboard.press("End")
        colors = toolbar.get_by_role("group", name="划线颜色")
        self.check_choice_style(colors.locator(":focus"))
        selected = colors.locator(".is-active .aipm-anno__swatch-dot")
        expect(selected).to_have_css("outline-style", "none")
        self.assertNotEqual(selected.evaluate("el => getComputedStyle(el, '::after').content"), "none")
        self.page.keyboard.press("Escape")
        expect(colors).to_be_hidden()
        expect(draw).to_be_focused()
        self.check_choice_style(draw)
        draw.press("Enter")
        expect(mark).to_have_count(0)

    def test_comment_visibility_sort_and_action_choices(self):
        self.load()
        self.page.get_by_role("button", name="打开批注面板").click()
        self.page.locator(".aipm-anno__title").click()
        editor = self.page.get_by_role("form", name="发表评论")
        editor.get_by_role("textbox").click()
        visibility = editor.get_by_role("button", name="可见范围")
        visibility.press("Space")
        menu = self.page.get_by_role("listbox", name="可见范围")
        expect(menu.get_by_role("option", selected=True)).to_be_focused()
        self.page.keyboard.press("ArrowUp")
        self.check_choice_style(menu.locator(":focus"))
        self.page.keyboard.press("Escape")
        expect(visibility).to_be_focused()
        self.check_choice_style(visibility)
        expect(visibility.locator(".aipm-anno__vislabel")).to_have_css("text-decoration-line", "none")
        visibility.click()
        menu.get_by_role("option", name="仅本机").click()
        expect(visibility).to_have_attribute("aria-label", "可见范围：仅本机")
        editor.get_by_role("textbox").fill("阅读时按章节显示小标题。")
        editor.locator('button[type="submit"]').click()
        sort = self.page.get_by_role("radiogroup", name="评论排序").get_by_role("radio", checked=True)
        sort.press("ArrowRight")
        expect(sort).to_be_focused()
        self.check_choice_style(sort)
        self.assertEqual(sort.evaluate("node => getComputedStyle(node, '::after').content"), "none")
        trigger = self.page.locator('.aipm-anno__comment [aria-haspopup="menu"]')
        trigger.press("Enter")
        self.check_choice_style(self.page.get_by_role("menu").locator(":focus"))
        self.page.keyboard.press("Escape")
        expect(trigger).to_be_focused()
        self.check_choice_style(trigger)

    def test_docked_resize_handle_uses_neutral_grey(self):
        self.load()
        self.open()
        self.page.get_by_role("tab", name="外观", exact=True).click()
        self.select_style("外观", "跟随浏览器")
        self.page.locator('label[title="玫红"]').click()
        self.close_settings()
        self.page.get_by_role("button", name="询问助手", exact=True).click()
        panel = self.page.locator("#aipm-chat")
        handle = panel.get_by_role("separator", name="调整侧控栏宽度")
        for scheme in ("light", "dark"):
            with self.subTest(scheme=scheme):
                self.page.emulate_media(color_scheme=scheme)
                expect(self.page.locator("body")).to_have_attribute("data-md-color-scheme",
                                                                    "slate" if scheme == "dark" else "default")
                panel.get_by_role("textbox", name="提问").focus()
                self.page.mouse.move(100, 100)
                self.page.wait_for_function("""node => getComputedStyle(node,'::after').opacity === '0'""",
                                            arg=handle.element_handle())
                handle.hover()
                self.page.wait_for_function("""node => getComputedStyle(node,'::after').opacity === '0.3'""",
                                            arg=handle.element_handle())
                self.assertEqual(handle.evaluate("""node => {
                  const line = getComputedStyle(node, '::after');
                  return [line.backgroundColor, line.width, node.offsetWidth];
                }"""), ["rgb(128, 128, 128)", "1px", 10])
                bounds = handle.bounding_box()
                width = panel.bounding_box()["width"]
                self.page.mouse.down()
                self.page.mouse.move(bounds["x"] - 35, bounds["y"] + 40)
                self.assertEqual(handle.evaluate("node => getComputedStyle(node, '::after').backgroundColor"),
                                 "rgb(128, 128, 128)")
                self.page.mouse.up()
                self.assertAlmostEqual(panel.bounding_box()["width"], width + 40, delta=1)
                handle.press("ArrowRight")
                self.assertAlmostEqual(panel.bounding_box()["width"], width + 24, delta=1)
                expect(handle).to_have_css("outline-style", "none")

    def styles(self):
        return self.page.locator(".md-content__inner").evaluate("""node => {
          const style = getComputedStyle(node);
          return { size: style.fontSize, line: style.lineHeight, font: style.fontFamily };
        }""")

    def close_settings(self):
        self.page.get_by_role("button", name="关闭站点设置", exact=True).click()
        self.wait_closed()

    def check_toc(self, toc, current, *, show_all=False):
        location = toc.locator('[aria-current="location"]')
        if current:
            expect(location).to_have_text(current)
        else:
            expect(location).to_have_count(0)
        self.page.wait_for_function("""node => node.getAnimations({subtree: true})
          .every(animation => animation.playState !== 'running')""", arg=toc.element_handle())
        state = toc.evaluate("""(node, all) => {
          const items = [...node.querySelectorAll(':scope > .md-nav__item')];
          const visible = link => link.checkVisibility({visibilityProperty: true}) && link.offsetHeight > 0;
          const links = [...node.querySelectorAll('a')].filter(visible);
          const expected = items.flatMap(item => all || item.querySelector('[aria-current="location"]')
            ? [...item.querySelectorAll('a')] : [item.querySelector('a')]);
          const track = node.querySelector('.pm-toc-track path').getBBox();
          const bounds = node.getBoundingClientRect();
          return {
            actual: links.map(a => a.hash), expected: expected.map(a => a.hash),
            chapters: items.length, total: node.querySelectorAll('a').length,
            end: track.y + track.height, last: links.at(-1).getBoundingClientRect().bottom - bounds.top + node.scrollTop,
            width: track.width, marker: parseFloat(node.style.getPropertyValue('--pm-toc-marker-height')),
          };
        }""", show_all)
        self.assertGreaterEqual(state["chapters"], 4)
        self.assertGreater(state["total"], state["chapters"])
        self.assertEqual(state["actual"], state["expected"])
        self.assertAlmostEqual(state["end"], state["last"], delta=1)
        if current and not show_all:
            expect(location).to_be_in_viewport(ratio=1)
            self.assertLess(len(state["actual"]), state["total"])
            self.assertGreater(state["marker"], 0)
        return state

    def test_smart_toc_tracks_available_space_and_navigation(self):
        self.page.goto(self.site.base + "/pm/", wait_until="domcontentloaded")
        toc = self.page.locator('.md-sidebar--secondary [data-md-component="toc"]')
        root = self.page.locator("html")
        expect(root).to_have_attribute("data-reading-toc", "all")
        self.check_toc(toc, None, show_all=True)
        self.page.locator('.md-content__inner a[href$="strategy/"]').first.click()
        self.page.wait_for_url("**/pm/strategy/")
        expect(root).to_have_attribute("data-reading-toc", "current")
        self.check_toc(toc, None)
        self.page.locator(".md-content__inner h4").filter(has_text="护城河的识别与测量").evaluate(
            "node => node.scrollIntoView({behavior:'instant'})")
        self.check_toc(toc, "护城河的识别与测量")
        self.page.set_viewport_size({"width": 1600, "height": 1650})
        expect(root).to_have_attribute("data-reading-toc", "all")
        self.check_toc(toc, "护城河的识别与测量", show_all=True)
        fit = toc.evaluate("""list => innerHeight - list.closest('.md-sidebar__scrollwrap').clientHeight
          + list.parentElement.offsetHeight""")
        for height, mode in ((fit, "all"), (fit - 1, "current"), (fit, "all")):
            with self.subTest(height=height):
                self.page.set_viewport_size({"width": 1600, "height": height})
                expect(root).to_have_attribute("data-reading-toc", mode)
                self.check_toc(toc, "护城河的识别与测量", show_all=mode == "all")
                self.assertTrue(toc.evaluate("""list => {
                  const area = list.closest('.md-sidebar__scrollwrap');
                  return area.scrollHeight <= area.clientHeight;
                }"""))
        self.open()
        self.page.get_by_role("tab", name="外观", exact=True).click()
        expect(self.page.get_by_role("combobox", name="目录样式")).to_have_value("auto")

    def test_smart_toc_uses_drawer_height(self):
        self.page.emulate_media(reduced_motion="reduce")
        self.page.set_viewport_size({"width": 390, "height": 1000})
        self.page.goto(self.site.base + "/ai/architecture/", wait_until="domcontentloaded")
        self.page.locator('.md-header label[for="__drawer"]').click()
        self.page.locator('.md-sidebar--primary .md-nav__link[for="__toc"]').click()
        toc = self.page.locator('.md-sidebar--primary [data-md-component="toc"]')
        for height, mode in ((1000, "all"), (550, "current"), (1000, "all")):
            with self.subTest(height=height):
                self.page.set_viewport_size({"width": 390, "height": height})
                expect(self.page.locator("html")).to_have_attribute("data-reading-toc", mode)
                self.check_toc(toc, None, show_all=mode == "all")

    def test_smart_toc_resolves_each_window_independently(self):
        url = self.site.base + "/ai/architecture/"
        self.page.goto(url, wait_until="domcontentloaded")
        short = self.context.new_page()
        short.set_viewport_size({"width": 1280, "height": 430})
        short.goto(url, wait_until="domcontentloaded")
        self.open()
        self.page.get_by_role("tab", name="外观", exact=True).click()
        for label, tall_mode, short_mode in (("全部标题", "all", "all"), ("跟随阅读", "current", "current"),
                                             ("智能推荐", "all", "current")):
            with self.subTest(label=label):
                self.select_style("目录样式", label)
                expect(self.page.locator("html")).to_have_attribute("data-reading-toc", tall_mode)
                expect(short.locator("html")).to_have_attribute("data-reading-toc", short_mode)
        short.reload(wait_until="domcontentloaded")
        expect(short.locator("#aipm-settings-toc")).to_have_value("auto")
        expect(short.locator("html")).to_have_attribute("data-reading-toc", "current")
        short.set_viewport_size({"width": 1280, "height": 900})
        expect(short.locator("html")).to_have_attribute("data-reading-toc", "all")
        self.assertEqual(json.loads(short.evaluate('localStorage.getItem("aipm-reading-style")'))["toc"], "auto")

    def test_toc_expands_the_entire_current_chapter(self):
        self.page.goto(self.site.base + "/pm/strategy/", wait_until="domcontentloaded")
        toc = self.page.locator('.md-sidebar--secondary [data-md-component="toc"]')
        self.open()
        self.page.get_by_role("tab", name="外观", exact=True).click()
        choice = self.page.get_by_role("combobox", name="目录样式")
        self.assertEqual(choice.locator("option").all_text_contents(), ["智能推荐", "全部标题", "跟随阅读"])
        expect(choice).to_have_value("auto")
        self.select_style("目录样式", "全部标题")
        self.close_settings()
        self.page.reload(wait_until="domcontentloaded")
        self.check_toc(toc, None, show_all=True)
        self.open()
        self.page.get_by_role("tab", name="外观", exact=True).click()
        expect(choice).to_have_value("all")
        self.select_style("目录样式", "跟随阅读")
        self.close_settings()
        self.assertEqual(self.check_toc(toc, None)["width"], 0)
        expect(toc.locator(".pm-toc-marker")).to_have_css("transition-duration", "0.26s")
        toc.get_by_role("link", name="竞争战略框架", exact=True).click()
        chapter = self.check_toc(toc, "竞争战略框架")
        self.assertGreater(len(chapter["actual"]), chapter["chapters"])
        self.page.set_viewport_size({"width": 1440, "height": 360})
        for text in ("五力的 AI 行业实例", "定位声明与验证", "护城河的建设节奏", "定位声明与验证"):
            with self.subTest(heading=text):
                self.page.locator(".md-content__inner h4").filter(has_text=text).evaluate(
                    "node => node.scrollIntoView({behavior:'instant'})")
                self.assertGreater(self.check_toc(toc, text)["width"], 16)
        self.page.evaluate("""async () => {
          const headings = document.querySelectorAll('.md-content__inner h4');
          for (const index of [3, 0, 2]) {
            headings[index].scrollIntoView({behavior: 'instant'});
            await new Promise(requestAnimationFrame);
          }
        }""")
        self.check_toc(toc, "护城河的识别与测量")
        self.page.evaluate("window.scrollTo({top:document.body.scrollHeight, behavior:'instant'})")
        leaf = self.check_toc(toc, "来源说明")
        self.assertEqual(len(leaf["actual"]), leaf["chapters"])
        self.page.reload(wait_until="domcontentloaded")
        expect(self.page.locator("html")).to_have_attribute("data-reading-toc", "current")
        self.open()
        self.page.get_by_role("tab", name="外观", exact=True).click()
        expect(choice).to_have_value("current")
        self.page.get_by_role("button", name="恢复默认").click()
        expect(choice).to_have_value("auto")
        self.close_settings()
        self.page.evaluate("window.scrollTo({top:0, behavior:'instant'})")
        self.check_toc(toc, None)

    def test_toc_direct_link_and_mobile_drawer(self):
        self.load()
        self.open()
        self.page.get_by_role("tab", name="外观", exact=True).click()
        self.select_style("目录样式", "跟随阅读")
        self.close_settings()
        self.page.set_viewport_size({"width": 390, "height": 450})
        self.page.emulate_media(reduced_motion="reduce")
        self.page.goto(self.site.base + "/pm/strategy/#护城河的识别与测量", wait_until="domcontentloaded")
        self.page.locator('.md-header label[for="__drawer"]').click()
        self.page.locator('.md-sidebar--primary .md-nav__link[for="__toc"]').click()
        toc = self.page.locator('.md-sidebar--primary [data-md-component="toc"]')
        self.check_toc(toc, "护城河的识别与测量")
        self.assertGreater(toc.evaluate("node => node.scrollTop"), 0)
        expect(toc.get_by_role("link", name="护城河的建设节奏")).to_be_visible()
        expect(toc.locator(":scope > .md-nav__item > nav").first).to_have_css("transition-duration", "0s")
        expect(toc.locator(".pm-toc-marker")).to_have_css("transition-duration", "0s")

    def test_sidebar_switches_reclaim_the_full_column_width(self):
        self.page.set_viewport_size({"width": 1440, "height": 720})
        self.page.goto(self.site.base + "/ai/rag/", wait_until="domcontentloaded")
        self.assertEqual(self.page.locator(".md-header [data-sidebar]").count(), 0)
        typography = self.page.get_by_role("tabpanel", name="排版")
        group = typography.get_by_role("group", name="正文布局")
        nav = group.get_by_role("switch", name="章节导航")
        toc = group.get_by_role("switch", name="文章目录")
        article = self.page.locator(".md-content__inner")
        left = self.page.locator(".md-sidebar--primary")
        right = self.page.locator(".md-sidebar--secondary")
        base = article.bounding_box()["width"]
        left_width = left.bounding_box()["width"]
        right_width = right.bounding_box()["width"]

        def check(navigation, contents):
            for button, sidebar, shown in ((nav, left, navigation), (toc, right, contents)):
                expect(button).to_have_attribute("aria-checked", str(shown).lower())
                self.assertEqual(button.get_attribute("aria-controls"), sidebar.get_attribute("id"))
                self.assertEqual(sidebar.is_visible(), shown)
            width = base + (0 if navigation else left_width) + (0 if contents else right_width)
            self.assertAlmostEqual(article.bounding_box()["width"], width, delta=1)

        self.open()
        width_row = typography.get_by_role("group", name="正文宽度").bounding_box()
        self.assertAlmostEqual(group.bounding_box()["y"], width_row["y"] + width_row["height"], delta=1)
        preview = self.page.locator(".aipm-reading-style__preview")
        initial = preview.bounding_box()
        check(True, True)
        nav.click()
        check(False, True)
        wider = preview.bounding_box()
        self.assertLess(wider["x"], initial["x"])
        self.assertAlmostEqual(wider["x"] + wider["width"], initial["x"] + initial["width"], delta=1)
        toc.click()
        check(False, False)
        full = preview.bounding_box()
        self.assertAlmostEqual(full["x"], wider["x"], delta=1)
        self.assertGreater(full["width"], wider["width"])
        self.close_settings()
        self.assertAlmostEqual(article.bounding_box()["width"], base + left_width + right_width, delta=1)
        self.page.reload(wait_until="domcontentloaded")
        self.open()
        check(False, False)
        nav.press("Enter")
        check(True, False)
        toc.press("Space")
        check(True, True)
        contents = right.locator('[data-md-component="toc"]')
        expect(self.page.locator("html")).to_have_attribute("data-reading-toc", "current")
        self.check_toc(contents, None)
        self.page.get_by_role("tab", name="外观", exact=True).click()
        self.select_style("目录样式", "全部标题")
        self.page.get_by_role("tab", name="排版", exact=True).click()
        self.close_settings()
        self.check_toc(contents, None, show_all=True)
        scroll = right.locator(".md-sidebar__scrollwrap")
        self.assertTrue(scroll.evaluate("node => node.scrollHeight > node.clientHeight"))
        scroll.evaluate("node => node.scrollTop = node.scrollHeight")
        expect(right.locator(".md-nav__link").last).to_be_in_viewport(ratio=1)
        self.page.keyboard.press("m")
        self.open()
        check(False, True)
        self.close_settings()
        self.page.keyboard.press("t")
        self.open()
        check(False, False)
        self.close_settings()
        self.page.keyboard.press("b")
        self.open()
        check(True, True)
        nav.click()
        toc.click()
        self.page.get_by_role("button", name="恢复默认").click()
        check(True, True)
        self.assertAlmostEqual(preview.bounding_box()["width"], initial["width"], delta=1)

    def test_sidebar_switches_keep_the_current_heading_in_place(self):
        self.page.goto(self.site.base + "/ai/rag/", wait_until="domcontentloaded")
        self.page.evaluate("() => document.fonts.ready")
        heading = self.page.locator("#rag-的基本流程")
        heading.evaluate("node => scrollBy({top: node.getBoundingClientRect().top - 76, behavior: 'instant'})")
        for side in ("navigation", "toc", "navigation", "toc"):
            self.open()
            self.page.locator(f'button[data-sidebar="{side}"]').click()
            self.page.keyboard.press("Escape")
            self.wait_closed()
            self.assertAlmostEqual(heading.bounding_box()["y"], 76, delta=1)

    def test_sidebar_controls_follow_the_page_and_drawer(self):
        self.load()
        tools = self.page.get_by_role("group", name="正文布局")
        nav = tools.locator('[data-sidebar="navigation"]')
        toc = tools.locator('[data-sidebar="toc"]')
        self.open()
        expect(toc).to_have_attribute("aria-checked", "true")
        self.close_settings()
        self.page.locator(".md-sidebar--primary").get_by_role("link", name="2 产品基础", exact=True).click()
        self.page.wait_for_url("**/product-manager/02/")
        self.open()
        expect(tools.get_by_role("switch")).to_have_count(1)
        expect(nav).to_be_visible()
        self.close_settings()
        self.assertFalse(self.page.locator(".md-sidebar--secondary").is_visible())
        self.page.locator('.md-sidebar--primary a[href$="/product-manager/02/01/"]').click()
        self.page.wait_for_url("**/product-manager/02/01/")
        self.open()
        expect(tools.get_by_role("switch")).to_have_count(2)
        expect(toc).to_have_attribute("aria-checked", "true")
        toc.click()
        nav.click()
        self.close_settings()
        for width in (1219, 960, 959, 390):
            with self.subTest(width=width):
                self.page.set_viewport_size({"width": width, "height": 844})
                self.open()
                expect(nav).to_be_hidden()
                expect(tools.get_by_role("switch")).to_have_count(1 if width >= 960 else 0)
                self.close_settings()
                self.page.locator('label[for="__drawer"].md-header__button').click()
                drawer = self.page.locator(".md-sidebar--primary")
                expect(drawer).to_be_in_viewport()
                self.page.locator(".md-overlay").click(position={"x": width - 24, "y": 120})
                expect(drawer).not_to_be_in_viewport()
        self.page.set_viewport_size({"width": 1220, "height": 844})
        self.open()
        for control in (nav, toc):
            expect(control).to_be_visible()
            expect(control).to_have_attribute("aria-checked", "false")
            control.click()
            expect(control).to_have_attribute("aria-checked", "true")

    def test_controls_apply_save_reload_and_navigate(self):
        self.load()
        header_size = self.page.locator(".md-header").evaluate("node => getComputedStyle(node).fontSize")
        self.assertTrue(self.page.locator(".aipm-reading-entry").evaluate("""node => {
          const siblings = [...node.parentElement.children];
          return siblings.indexOf(node.parentElement.querySelector('[data-md-component="palette"]')) < siblings.indexOf(node)
            && node.nextElementSibling.matches('label[for="__search"]');
        }"""))
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        self.assertEqual(panel.get_by_role("button", name="关闭站点设置").inner_text(), "")
        self.assertEqual(self.page.locator(".aipm-reading-entry .aipm-reading-style__gear").count(), 1)
        self.assertFalse(self.page.locator('.md-header [data-md-component="palette"]').is_visible())
        self.assertEqual(self.page.locator(".mkdocs-toggle-sidebar-button").count(), 0)
        slider = panel.get_by_role("slider", name="字号")
        slider.focus()
        slider.press("End")
        self.select("行距", "宽松")
        self.select_style("字体", "思源宋体")
        self.select("正文宽度", "宽阔")
        self.assertEqual(self.styles()["size"], "22px")
        self.assertAlmostEqual(float(self.styles()["line"].removesuffix("px")), 46.2, places=1)
        self.assertIn("Songti SC", self.styles()["font"])
        self.assertEqual(panel.locator("#aipm-reading-size-value").inner_text(), "22 px")
        self.assertEqual(self.page.locator(".md-header").evaluate("node => getComputedStyle(node).fontSize"), header_size)
        self.page.reload(wait_until="domcontentloaded")
        self.assertEqual(self.styles()["size"], "22px")
        self.open()
        self.assertTrue(panel.get_by_role("group", name="行距", exact=True).get_by_role("radio", name="宽松").is_checked())
        panel.get_by_role("button", name="关闭站点设置").click()
        self.page.locator('.md-sidebar--primary a[href$="/product-manager/02/02/"]').click()
        self.page.wait_for_url("**/product-manager/02/02/", wait_until="domcontentloaded")
        self.assertEqual(self.styles()["size"], "22px")
        self.assertEqual(self.page.locator(".aipm-reading-entry").count(), 1)
        self.open()
        panel.get_by_role("button", name="恢复默认").click()
        self.assertEqual(self.styles()["size"], "15px")
        self.assertEqual(self.styles()["line"], "27px")
        saved = json.loads(self.page.evaluate('localStorage.getItem("aipm-reading-style")'))
        self.assertEqual(saved, {"size": 15, "spacing": "standard", "width": "standard", "font": "sans",
                                 "heading": "structured", "emphasis": "marker", "toc": "auto", "color": "indigo",
                                 "customColor": "#4051b5", "indent": "none", "autoSmart": "off"})

    def test_automatic_annotation_preferences_persist_and_sync(self):
        self.load()
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        panel.get_by_role("tab", name="通用", exact=True).click()
        group = panel.get_by_role("group", name="自动智能批注", exact=True)
        self.assertTrue(group.get_by_role("radio", name="关闭", exact=True).is_checked())
        self.select("自动智能批注", "开启")
        saved = json.loads(self.page.evaluate('localStorage.getItem("aipm-reading-style")'))
        self.assertEqual(saved["autoSmart"], "on")
        self.page.reload(wait_until="domcontentloaded")
        self.open()
        panel.get_by_role("tab", name="通用", exact=True).click()
        self.assertTrue(group.get_by_role("radio", name="开启", exact=True).is_checked())
        second = self.context.new_page()
        second.goto(self.page.url, wait_until="domcontentloaded")
        second.wait_for_function('document.documentElement.dataset.autoSmart === "on"')
        self.select("自动智能批注", "关闭")
        second.wait_for_function('document.documentElement.dataset.autoSmart === "off"')
        self.select("自动智能批注", "开启")
        panel.get_by_role("button", name="恢复默认").click()
        self.assertTrue(group.get_by_role("radio", name="关闭", exact=True).is_checked())
        second.wait_for_function('document.documentElement.dataset.autoSmart === "off"')
        for width in (320, 390):
            self.page.set_viewport_size({"width": width, "height": 844})
            row = group.bounding_box()
            choices = group.locator(".aipm-reading-style__options").bounding_box()
            self.assertGreaterEqual(choices["x"], row["x"])
            self.assertLessEqual(choices["x"] + choices["width"], row["x"] + row["width"])

    def test_width_and_cross_tab_preferences(self):
        self.load()
        self.open()
        widths = []
        for label in ("紧凑", "标准", "宽阔"):
            self.select("正文宽度", label)
            widths.append(self.page.locator(".md-content").bounding_box()["width"])
        self.assertLess(widths[0], widths[1])
        self.assertLess(widths[1], widths[2])
        second = self.context.new_page()
        second.goto(self.page.url, wait_until="domcontentloaded")
        self.page.get_by_role("slider", name="字号").focus()
        self.page.get_by_role("slider", name="字号").press("End")
        second.wait_for_function('getComputedStyle(document.querySelector(".md-content__inner")).fontSize === "22px"')
        self.page.get_by_role("tab", name="外观", exact=True).click()
        self.select_style("目录样式", "跟随阅读")
        self.page.locator('label[title="青绿"]').click()
        expect(second.locator("html")).to_have_attribute("data-reading-toc", "current")
        icon = self.page.locator('link[rel="icon"]').get_attribute("href")
        expect(second.locator(".md-logo img").first).to_have_attribute("src", icon)
        second.get_by_role("button", name="站点设置", exact=True).click()
        second.get_by_role("button", name="恢复默认").click()
        self.page.wait_for_function('getComputedStyle(document.querySelector(".md-content__inner")).fontSize === "15px"')
        expect(self.page.get_by_role("combobox", name="目录样式")).to_have_value("auto")
        expect(self.page.locator("html")).to_have_attribute("data-reading-toc", "all")

    def test_keyboard_dismissal_theme_and_search(self):
        self.load()
        entry = self.page.get_by_role("button", name="站点设置", exact=True)
        entry.focus()
        entry.press("Enter")
        self.assertEqual(entry.get_attribute("aria-expanded"), "true")
        self.page.keyboard.press("Escape")
        self.wait_closed()
        self.assertTrue(entry.evaluate("node => node === document.activeElement"))
        self.assertEqual(entry.get_attribute("aria-expanded"), "false")
        entry.press("Space")
        self.page.get_by_role("button", name="关闭站点设置").click()
        self.wait_closed()
        self.assertTrue(entry.evaluate("node => node === document.activeElement"))
        self.open()
        self.assertTrue(self.page.locator("#aipm-reading-style").evaluate("node => node.matches(':modal')"))
        for _ in range(20):
            self.page.keyboard.press("Tab")
            self.assertTrue(self.page.evaluate("document.querySelector('#aipm-reading-style').contains(document.activeElement)"))
        self.page.mouse.click(5, 250)
        self.wait_closed()
        self.assertEqual(entry.get_attribute("aria-expanded"), "false")
        scheme = self.page.locator("body").get_attribute("data-md-color-scheme")
        self.open()
        self.page.get_by_role("tab", name="外观", exact=True).click()
        self.select_style("外观", "浅色" if scheme == "slate" else "深色")
        self.assertNotEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), scheme)
        self.assertEqual(entry.get_attribute("aria-expanded"), "true")
        self.page.get_by_role("tab", name="排版", exact=True).click()
        self.page.get_by_role("slider", name="字号").focus()
        self.page.get_by_role("slider", name="字号").press("Home")
        self.page.keyboard.press("Escape")
        self.wait_closed()
        self.page.locator('input[data-md-component="search-query"]').fill("产品")
        self.assertEqual(entry.get_attribute("aria-expanded"), "false")
        self.assertEqual(self.styles()["size"], "14px")

    def test_settings_keyboard_preserves_background_panels(self):
        self.load()
        entry = self.page.get_by_role("button", name="站点设置", exact=True)
        for name, selector in (("询问助手", "#aipm-chat"), ("打开批注面板", "#aipm-annotations")):
            with self.subTest(panel=name):
                self.page.get_by_role("button", name=name, exact=True).click()
                background = self.page.locator(selector)
                self.assertEqual(background.get_attribute("aria-hidden"), "false")
                self.open()
                self.page.get_by_role("button", name="关闭站点设置", exact=True).focus()
                self.page.keyboard.press("Shift+Tab")
                self.assertTrue(self.page.locator("#aipm-reading-style").evaluate(
                    "node => node.contains(document.activeElement)"))
                self.page.keyboard.press("Escape")
                self.wait_closed()
                self.assertEqual(background.get_attribute("aria-hidden"), "false")
                self.assertTrue(entry.evaluate("node => node === document.activeElement"))
                self.page.keyboard.press("Escape")
                self.assertEqual(background.get_attribute("aria-hidden"), "true")

    def test_mobile_themes_small_height_and_print(self):
        for width, height, theme in ((390, 844, "light"), (320, 844, "dark"), (667, 375, "dark")):
            with self.subTest(width=width, theme=theme):
                context = self.browser.new_context(viewport={"width": width, "height": height},
                                                   is_mobile=True, has_touch=True, color_scheme=theme)
                self.addCleanup(context.close)
                self.page = context.new_page()
                self.page.on("pageerror", lambda error: self.errors.append(str(error)))
                self.load()
                self.page.get_by_role("button", name="站点设置", exact=True).tap()
                panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
                panel.wait_for(state="visible")
                self.page.wait_for_function("""() => document.querySelector('.aipm-reading-style__window')
                  .getAnimations().every(animation => animation.playState !== 'running')""")
                bounds = panel.bounding_box()
                self.assertEqual(bounds["x"], 0)
                self.assertEqual(bounds["width"], width)
                self.assertLessEqual(bounds["y"] + bounds["height"], height)
                self.select("行距", "宽松")
                self.select("正文宽度", "宽阔")
                self.select_style("字体", "思源宋体")
                panel.get_by_role("slider", name="字号").focus()
                panel.get_by_role("slider", name="字号").press("End")
                self.assertEqual(self.styles()["size"], "22px")
                self.assertEqual(self.page.evaluate("document.documentElement.scrollWidth"), width)
                self.assertGreater(float(self.page.locator(".book-original h3").first.evaluate("node => getComputedStyle(node).fontSize").removesuffix("px")), 22)
                panel.get_by_role("button", name="恢复默认").tap()
                self.assertEqual(self.styles()["size"], "15px")
                self.assertEqual(self.page.evaluate("document.documentElement.scrollWidth"), width)
                panel.get_by_role("tab", name="通用", exact=True).tap()
                language = panel.get_by_role("combobox", name="站点语言")
                language.select_option("zh-CN")
                self.assertEqual(language.locator("option").all_text_contents(), ["简体中文"])
                panel.get_by_role("tab", name="外观", exact=True).tap()
                self.select_style("标题样式", "主题色")
                self.select_style("加粗样式", "下划线")
                self.assertEqual(self.page.evaluate("document.documentElement.scrollWidth"), width)
                for name in ("排版", "外观", "通用"):
                    panel.get_by_role("tab", name=name, exact=True).tap()
                    controls = panel.locator(".aipm-reading-style__settings").bounding_box()
                    preview_bounds = panel.locator(".aipm-reading-style__preview-pane").bounding_box()
                    self.assertAlmostEqual(controls["y"] + controls["height"], preview_bounds["y"], delta=1)
                    self.assertAlmostEqual(preview_bounds["y"] + preview_bounds["height"], height, delta=1)
                    self.assertGreaterEqual(preview_bounds["height"], height * .39)
                close = panel.get_by_role("button", name="关闭站点设置").bounding_box()
                reset = panel.get_by_role("button", name="恢复默认").bounding_box()
                self.assertGreaterEqual(close["x"], reset["x"] + reset["width"])
                panel.get_by_role("tab", name="外观", exact=True).tap()
                if width == 320:
                    panel.get_by_role("button", name="恢复默认").tap()
                    self.page.screenshot(path=str(WORK / "settings/mobile-dark.png"))
                preview = panel.locator(".aipm-reading-style__preview")
                self.assertTrue(preview.is_visible())
                self.assertTrue(panel.get_by_role("tab", name="排版", exact=True).is_visible())
                self.assertLessEqual(preview.bounding_box()["width"], width)
                self.assertEqual(preview.evaluate("node => node.scrollWidth <= node.clientWidth"), True)
                self.assertGreater(preview.locator("p").count(), 10)
                scroll = panel.locator(".aipm-reading-style__preview-scroll")
                body = panel.locator(".aipm-reading-style__body")
                controls_scroll = body.evaluate("node => node.scrollTop")
                scroll.hover()
                self.page.mouse.wheel(0, 500)
                self.page.wait_for_function("document.querySelector('.aipm-reading-style__preview-scroll').scrollTop > 0")
                self.assertEqual(body.evaluate("node => node.scrollTop"), controls_scroll)
                if width == 390:
                    scroll.evaluate("node => { node.scrollTop = 0; }")
                    self.page.screenshot(path=str(WORK / "settings/mobile-preview.png"))
                panel.get_by_role("tab", name="排版", exact=True).tap()
                self.select("首行样式", "首行缩进")
                self.assertEqual(preview.locator(".book-original > p").first.evaluate("node => getComputedStyle(node).textIndent"), "30px")
                panel.get_by_role("button", name="关闭站点设置").tap()
                self.wait_closed()
                self.assertEqual(self.page.locator('.aipm-reading-entry').get_attribute("aria-expanded"), "false")
                self.page.emulate_media(media="print")
                self.assertFalse(self.page.locator(".aipm-reading-entry").is_visible())

    def test_appearance_colors_typography_and_language(self):
        self.load()
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        tab = panel.get_by_role("tab", name="排版", exact=True)
        tab.focus()
        tab.press("ArrowRight")
        self.assertEqual(panel.get_by_role("tab", name="外观", exact=True).get_attribute("aria-selected"), "true")
        heading = self.page.locator(".md-content__inner .book-original h3").first
        emphasis = self.page.locator(".md-content__inner .book-original p strong").first
        self.select_style("标题样式", "简洁")
        self.assertEqual(heading.evaluate("node => getComputedStyle(node).borderInlineStartWidth"), "0px")
        self.select_style("标题样式", "层次")
        self.assertEqual(heading.evaluate("node => getComputedStyle(node).borderInlineStartWidth"), "3px")
        self.select_style("加粗样式", "纯文字")
        self.assertEqual(emphasis.evaluate("node => getComputedStyle(node).backgroundImage"), "none")
        self.select_style("加粗样式", "下划线")
        self.assertEqual(emphasis.evaluate("node => getComputedStyle(node).textDecorationLine"), "underline")
        self.select_style("加粗样式", "淡色标记")
        self.assertIn("linear-gradient", emphasis.evaluate("node => getComputedStyle(node).backgroundImage"))
        self.select_style("标题样式", "主题色")
        for dark in (False, True):
            self.select_style("外观", "深色" if dark else "浅色")
            previous = set()
            for label in ("靛蓝", "海蓝", "青绿", "琥珀", "玫红", "紫罗兰"):
                panel.get_by_role("group", name="主题色", exact=True).locator(f'label[title="{label}"]').click()
                self.page.wait_for_function("""() => getComputedStyle(document.querySelector('.md-content__inner .book-original h3')).color ===
                  getComputedStyle(document.querySelector('.md-content__inner .book-original a')).color""")
                values = self.page.evaluate("""() => {
                  const heading = document.querySelector('.md-content__inner .book-original h3');
                  const link = document.querySelector('.md-content__inner .book-original a');
                  const preview = document.querySelector('.aipm-reading-style__preview h3');
                  return { heading: getComputedStyle(heading).color, link: getComputedStyle(link).color,
                    preview: getComputedStyle(preview).color };
                }""")
                self.assertEqual(values["heading"], values["link"])
                self.assertEqual(values["heading"], values["preview"])
                previous.add(values["link"])
            self.assertEqual(len(previous), 6)
        panel.get_by_role("button", name="恢复默认").click()
        panel.screenshot(path=str(WORK / "settings/desktop-appearance.png"))
        panel.get_by_role("group", name="主题色", exact=True).locator('label[title="青绿"]').click()
        self.select_style("标题样式", "简洁")
        self.select_style("加粗样式", "下划线")
        self.page.reload(wait_until="domcontentloaded")
        self.open()
        panel.get_by_role("tab", name="外观", exact=True).click()
        self.assertTrue(panel.get_by_role("radio", name="青绿", exact=True).is_checked())
        self.assertEqual(panel.get_by_role("combobox", name="标题样式", exact=True).input_value(), "simple")
        self.assertEqual(panel.get_by_role("combobox", name="加粗样式", exact=True).input_value(), "underline")

    def test_appearance_modes_follow_browser_and_persist(self):
        self.page.emulate_media(color_scheme="light")
        self.load()
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        panel.get_by_role("tab", name="外观", exact=True).click()
        appearance = panel.get_by_role("combobox", name="外观", exact=True)
        self.assertEqual(appearance.locator("option").all_text_contents(), ["跟随浏览器", "深色", "浅色"])
        self.assertEqual(panel.locator("#aipm-settings-appearance > div").evaluate_all("""nodes => nodes.map(node =>
          node.getAttribute('aria-label') || node.querySelector('label').textContent)"""),
          ["主题色", "外观", "标题样式", "加粗样式", "目录样式"])
        self.assertEqual(panel.get_by_role("button", name="全文显示", exact=True).count(), 0)
        self.select_style("外观", "深色")
        self.assertEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), "slate")
        self.page.emulate_media(color_scheme="dark")
        self.page.emulate_media(color_scheme="light")
        self.assertEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), "slate")
        self.page.reload(wait_until="domcontentloaded")
        self.open()
        panel.get_by_role("tab", name="外观", exact=True).click()
        self.assertEqual(appearance.input_value(), "dark")
        self.assertEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), "slate")
        self.select_style("外观", "浅色")
        self.page.emulate_media(color_scheme="dark")
        self.assertEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), "default")
        self.select_style("外观", "跟随浏览器")
        self.assertEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), "slate")
        self.page.emulate_media(color_scheme="light")
        self.page.wait_for_function("document.body.dataset.mdColorScheme === 'default'")
        self.page.emulate_media(color_scheme="dark")
        self.page.wait_for_function("document.body.dataset.mdColorScheme === 'slate'")
        self.page.reload(wait_until="domcontentloaded")
        self.open()
        panel.get_by_role("tab", name="外观", exact=True).click()
        self.assertEqual(appearance.input_value(), "auto")
        self.assertEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), "slate")
        self.select_style("外观", "浅色")
        panel.get_by_role("button", name="恢复默认").click()
        self.assertEqual(appearance.input_value(), "auto")
        self.assertEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), "slate")
        second = self.context.new_page()
        second.goto(self.page.url, wait_until="domcontentloaded")
        second.get_by_role("button", name="站点设置", exact=True).click()
        second.get_by_role("tab", name="外观", exact=True).click()
        self.select_style("外观", "深色")
        second.wait_for_function("document.querySelector('#aipm-settings-scheme').value === 'dark'")
        self.assertEqual(second.locator("body").get_attribute("data-md-color-scheme"), "slate")
        second.get_by_role("combobox", name="外观", exact=True).select_option("auto")
        self.page.wait_for_function("document.querySelector('#aipm-settings-scheme').value === 'auto'")
        self.assertEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), "slate")
        self.assertEqual(second.locator("body").get_attribute("data-md-color-scheme"), "default")

    def test_centered_modal_article_preview_and_reduced_motion(self):
        self.load()
        self.page.evaluate("window.scrollTo(0, 300)")
        scroll = self.page.evaluate("scrollY")
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        window = panel.locator(".aipm-reading-style__window").bounding_box()
        self.assertAlmostEqual(window["x"] + window["width"] / 2, 800, delta=1)
        self.assertAlmostEqual(window["y"] + window["height"] / 2, 500, delta=1)
        controls = panel.locator(".aipm-reading-style__settings").bounding_box()
        preview = panel.locator(".aipm-reading-style__preview-pane").bounding_box()
        self.assertAlmostEqual(controls["x"] + controls["width"], preview["x"], delta=1)
        self.assertAlmostEqual(controls["y"], preview["y"], delta=1)
        self.assertIn("blur", panel.evaluate("node => getComputedStyle(node, '::backdrop').backdropFilter"))
        self.assertTrue(self.page.evaluate("getComputedStyle(document.documentElement).overflow === 'hidden'"))
        article = panel.locator(".aipm-reading-style__preview")
        self.assertEqual(article.locator("h1").inner_text(), self.page.locator(".md-content__inner > h1").inner_text())
        self.assertEqual(article.locator("p").count(), self.page.locator(".md-content__inner p").count())
        self.assertGreater(article.locator("img").count(), 0)
        self.assertGreater(article.locator("strong").count(), 0)
        self.assertEqual(article.locator("[id], a[href], button, [data-book-footnote]").count(), 0)
        reset = panel.get_by_role("button", name="恢复默认")
        self.assertEqual(reset.inner_text(), "")
        self.assertTrue(reset.evaluate("node => node.parentElement.classList.contains('aipm-reading-style__toolbar')"))
        self.select_style("字体", "思源宋体")
        self.assertIn("Songti SC", article.evaluate("node => getComputedStyle(node).fontFamily"))
        panel.screenshot(path=str(WORK / "settings/desktop-typography.png"))
        panel.get_by_role("button", name="关闭站点设置").click()
        self.wait_closed()
        self.assertEqual(self.page.evaluate("scrollY"), scroll)
        self.assertFalse(self.page.evaluate("document.documentElement.classList.contains('aipm-settings-open')"))
        self.page.emulate_media(reduced_motion="reduce")
        self.open()
        self.assertEqual(panel.locator(".aipm-reading-style__window").evaluate("node => getComputedStyle(node).animationName"), "none")
        self.page.keyboard.press("Escape")
        self.wait_closed()

    def test_homepage_svg_preview_preserves_article_rendering(self):
        for width, height in ((1600, 1000), (390, 844)):
            for theme in ("light", "dark"):
                with self.subTest(width=width, theme=theme):
                    self.page.set_viewport_size({"width": width, "height": height})
                    self.page.emulate_media(color_scheme=theme)
                    self.page.goto(self.site.base + "/", wait_until="domcontentloaded")
                    self.open()
                    panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
                    scheme = "slate" if theme == "dark" else "default"
                    if self.page.locator("body").get_attribute("data-md-color-scheme") != scheme:
                        panel.get_by_role("tab", name="外观", exact=True).click()
                        self.select_style("外观", "深色" if theme == "dark" else "浅色")
                        panel.get_by_role("tab", name="排版", exact=True).click()
                    self.assertEqual(self.page.locator("body").get_attribute("data-md-color-scheme"), scheme)
                    styles = self.page.evaluate("""() => {
                      const properties = ['fill', 'stroke', 'strokeWidth', 'strokeLinecap',
                        'strokeLinejoin', 'opacity', 'shapeRendering'];
                      const inspect = selector => {
                        const svg = document.querySelector(selector);
                        return [svg, ...svg.querySelectorAll('*')].map(node => {
                          const style = getComputedStyle(node);
                          return Object.fromEntries(properties.map(property => [property, style[property]]));
                        });
                      };
                      return {
                        source: inspect('.md-content__inner .pm-wordmark > svg'),
                        preview: inspect('.aipm-reading-style__preview .pm-wordmark > svg'),
                      };
                    }""")
                    self.assertEqual(styles["source"], styles["preview"])
                    icon = panel.locator(".aipm-reading-style__close > svg")
                    self.assertEqual(icon.evaluate("node => getComputedStyle(node).fill"), "none")
                    self.assertNotEqual(icon.evaluate("node => getComputedStyle(node).stroke"), "none")
                    self.assertEqual(icon.evaluate("node => getComputedStyle(node).width"), "18px")
                    self.page.get_by_role("button", name="关闭站点设置").click()
                    self.wait_closed()

    def test_brand_bitmaps_match_the_pixel_grid(self):
        self.page.goto(self.site.base + "/", wait_until="domcontentloaded")
        matches = self.page.evaluate("""async () => {
          const manifest = await (await fetch('/manifest.webmanifest')).json();
          const svg = new Image();
          svg.src = '/favicon.svg';
          await svg.decode();
          const pixels = (image, size) => {
            const ctx = new OffscreenCanvas(size, size).getContext('2d');
            ctx.drawImage(image, 0, 0, size, size);
            return ctx.getImageData(0, 0, size, size).data;
          };
          const results = {};
          for (const {src} of manifest.icons) {
            const image = new Image();
            image.src = src;
            await image.decode();
            const expected = pixels(svg, image.naturalWidth);
            const actual = pixels(image, image.naturalWidth);
            results[src] = image.naturalWidth === image.naturalHeight &&
              actual.every((channel, index) => channel === expected[index]);
          }
          return results;
        }""")
        self.assertEqual(matches, {"favicon.ico": True, "favicon_192x192.png": True, "favicon_512x512.png": True})

    def test_brand_icons_use_the_reading_palette(self):
        self.page.goto(self.site.base + "/", wait_until="domcontentloaded")
        self.open()
        self.page.get_by_role("tab", name="外观", exact=True).click()
        self.page.wait_for_function("""() => document.querySelector('link[rel="icon"]').href.startsWith('data:image/svg+xml,')""")
        for scheme in ("浅色", "深色"):
            self.select_style("外观", scheme)
            assistant_colors = set()
            for label in ("靛蓝", "海蓝", "青绿", "琥珀", "玫红", "紫罗兰", "自选颜色"):
                with self.subTest(scheme=scheme, label=label):
                    if label == "自选颜色":
                        self.page.get_by_label("自选颜色", exact=True).fill("#cc316b")
                    else:
                        self.page.locator(f'label[title="{label}"]').click()
                    colors = self.page.evaluate("""async () => {
                      const favicon = document.querySelector('link[rel="icon"]').href;
                      const images = [...document.querySelectorAll('.md-logo img')];
                      await Promise.all(images.map(image => image.decode()));
                      const ctx = document.createElement('canvas').getContext('2d');
                      ctx.drawImage(images[0], 0, 0, 16, 16);
                      const pixel = (x, y) => [...ctx.getImageData(x, y, 1, 1).data];
                      const rgba = value => {
                        ctx.fillStyle = value;
                        ctx.fillRect(0, 0, 1, 1);
                        return pixel(0, 0);
                      };
                      const body = getComputedStyle(document.body);
                      const marks = [...document.querySelectorAll('.pm-wordmark > svg > path:last-child')];
                      return {
                        matching: images.length === 2 && images.every(image => image.src === favicon),
                        assistant: getComputedStyle(document.querySelector('.aipm-chat__fab')).backgroundImage,
                        theme: rgba(body.getPropertyValue('--md-typeset-a-color')),
                        surface: rgba(body.getPropertyValue('--md-default-bg-color')),
                        antenna: pixel(7, 1), eyes: [pixel(5, 8), pixel(10, 8)],
                        face: pixel(8, 8), outside: pixel(2, 2),
                        marks: marks.map(mark => rgba(getComputedStyle(mark).fill)),
                      };
                    }""")
                    self.assertTrue(colors["matching"])
                    self.assertEqual(colors["antenna"], colors["theme"])
                    self.assertEqual(colors["eyes"], [colors["theme"]] * 2)
                    self.assertEqual(colors["face"], colors["surface"])
                    self.assertEqual(colors["outside"][3], 0)
                    self.assertEqual(colors["marks"], [colors["theme"]] * 2)
                    assistant_colors.add(colors["assistant"])
            self.assertEqual(len(assistant_colors), 7)
        self.close_settings()
        icon = self.page.locator('link[rel="icon"]').get_attribute("href")
        self.page.reload(wait_until="domcontentloaded")
        expect(self.page.locator('link[rel="icon"]')).to_have_attribute("href", icon)
        expect(self.page.locator(".md-header .md-logo img")).to_have_attribute("src", icon)
        expect(self.page.locator(".md-nav .md-logo img")).to_have_attribute("src", icon)
        self.page.locator(".md-content__inner .aipm-article-nav__link--next").click()
        self.page.wait_for_url("**/intro/htc/")
        expect(self.page.locator('link[rel="icon"]')).to_have_attribute("href", icon)
        expect(self.page.locator(".md-logo img").first).to_have_attribute("src", icon)
        self.page.goto(self.site.base + "/ai/rag/", wait_until="domcontentloaded")
        expect(self.page.locator('link[rel="icon"]')).to_have_attribute("href", icon)
        expect(self.page.locator(".md-logo img").first).to_have_attribute("src", icon)
        note = self.page.locator(".md-content__inner details.note").first
        self.assertTrue(note.evaluate("""node => getComputedStyle(node).borderLeftColor ===
          getComputedStyle(node.querySelector('summary'), '::before').backgroundColor"""))

    def test_mermaid_preview_preserves_rendered_diagrams(self):
        self.page.goto(self.site.base + "/pm/", wait_until="domcontentloaded")
        self.page.wait_for_function("""() => {
          const diagrams = [...document.querySelectorAll('.md-content__inner div.mermaid')];
          return diagrams.length > 0 && diagrams.every(node =>
            node.hasAttribute('data-mermaid-zoom-ready') && node.getBoundingClientRect().height > 0);
        }""")
        self.page.evaluate("""() => {
          window.readingPreviewDiagrams = [...document.querySelectorAll('.md-content__inner div.mermaid')]
            .map(host => ({host, parent: host.parentElement, inert: host.inert}));
        }""")
        for width in (1440, 390):
            for theme in ("浅色", "深色"):
                with self.subTest(width=width, theme=theme):
                    self.page.set_viewport_size({"width": width, "height": 900})
                    self.open()
                    panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
                    panel.get_by_role("tab", name="外观", exact=True).click()
                    self.select_style("外观", theme)
                    self.assertTrue(self.page.evaluate("""() => window.readingPreviewDiagrams.every(({host}) =>
                      document.querySelector('.aipm-reading-style__preview').contains(host) && host.inert &&
                      host.getBoundingClientRect().height > 0)"""))
                    self.assertEqual(panel.locator(".aipm-reading-style__preview button").count(), 0)
                    self.assertTrue(panel.locator(".aipm-reading-style__preview").evaluate("node => node.scrollWidth <= node.clientWidth"))
                    panel.get_by_role("button", name="关闭站点设置").click()
                    self.wait_closed()
                    self.assertEqual(self.page.evaluate("""() => window.readingPreviewDiagrams.map(({host, parent, inert}) => ({
                      parentMatches: host.parentElement === parent,
                      parent: host.parentElement?.className,
                      originalParent: parent.className,
                      inertMatches: host.inert === inert,
                      inArticle: document.querySelector('.md-content__inner').contains(host),
                      visible: host.getBoundingClientRect().height > 0,
                    })).filter(state => !state.parentMatches || !state.inertMatches || !state.inArticle || !state.visible)"""), [])
                    self.page.locator(".md-content__inner .mermaid-zoom__figure").first.hover()
                    self.page.get_by_role("button", name="打开 Mermaid 大图", exact=True).first.click(timeout=5000)
                    self.page.locator("#aipm-mermaid-dialog").wait_for(state="visible")
                    self.page.locator('#aipm-mermaid-dialog button[data-mermaid-action="close"]').click()
                    self.page.locator("#aipm-mermaid-dialog").wait_for(state="hidden")

    def test_main_site_heading_and_emphasis_settings(self):
        self.page.goto(self.site.base + "/pm/requirements/", wait_until="domcontentloaded")
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        panel.get_by_role("tab", name="外观", exact=True).click()
        for label, border, weight in (("简洁", "0px", "650"), ("层次", "3px", "750")):
            with self.subTest(heading=label):
                self.select_style("标题样式", label)
                for root in (".md-content__inner", ".aipm-reading-style__preview"):
                    heading = self.page.locator(f"{root} h3").first
                    self.assertEqual(heading.evaluate("node => getComputedStyle(node).borderInlineStartWidth"), border)
                    self.assertEqual(heading.evaluate("node => getComputedStyle(node).fontWeight"), weight)
        for label, decoration, marker in (("纯文字", "none", False), ("下划线", "underline", False),
                                           ("淡色标记", "none", True)):
            with self.subTest(emphasis=label):
                self.select_style("加粗样式", label)
                for root in (".md-content__inner", ".aipm-reading-style__preview"):
                    emphasis = self.page.locator(f"{root} > p strong").first
                    self.assertEqual(emphasis.evaluate("node => getComputedStyle(node).textDecorationLine"), decoration)
                    self.assertEqual("linear-gradient" in emphasis.evaluate("node => getComputedStyle(node).backgroundImage"), marker)
        self.select_style("标题样式", "主题色")
        panel.get_by_role("radio", name="青绿", exact=True).check()
        self.page.wait_for_function("""() =>
          getComputedStyle(document.querySelector('.md-content__inner h3')).color ===
          getComputedStyle(document.querySelector('.md-content__inner p a[href]')).color
        """)
        colors = self.page.evaluate("""() => ({
          headings: [...document.querySelectorAll('.md-content__inner :is(h1, h2, h3, h4), .aipm-reading-style__preview :is(h1, h2, h3, h4)')]
            .map(node => getComputedStyle(node).color),
          accent: getComputedStyle(document.querySelector('.md-content__inner p a[href]')).color,
        })""")
        self.assertEqual(set(colors["headings"]), {colors["accent"]})
        panel.get_by_role("button", name="关闭站点设置").click()
        self.wait_closed()
        self.page.reload(wait_until="domcontentloaded")
        self.open()
        panel.get_by_role("tab", name="外观", exact=True).click()
        self.assertEqual(panel.get_by_role("combobox", name="标题样式", exact=True).input_value(), "accent")
        self.assertEqual(panel.get_by_role("combobox", name="加粗样式", exact=True).input_value(), "marker")
        self.assertIn("linear-gradient", self.page.locator(".md-content__inner > p strong").first.evaluate("node => getComputedStyle(node).backgroundImage"))

    def test_main_site_mobile_reading_preferences(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.goto(self.site.base + "/pm/requirements/", wait_until="domcontentloaded")
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        panel.get_by_role("tab", name="外观", exact=True).click()
        self.select_style("标题样式", "简洁")
        self.select_style("加粗样式", "下划线")
        for dark in (False, True):
            with self.subTest(dark=dark):
                self.select_style("外观", "深色" if dark else "浅色")
                for root in (".md-content__inner", ".aipm-reading-style__preview"):
                    heading = self.page.locator(f"{root} h3").first
                    self.assertEqual(heading.evaluate("node => getComputedStyle(node).borderInlineStartWidth"), "0px")
                    self.assertEqual(heading.evaluate("node => getComputedStyle(node).paddingInlineStart"), "0px")
                    self.assertEqual(heading.evaluate("node => getComputedStyle(node).fontWeight"), "650")
                    emphasis = self.page.locator(f"{root} > p strong").first
                    self.assertEqual(emphasis.evaluate("node => getComputedStyle(node).textDecorationLine"), "underline")
        panel.get_by_role("tab", name="排版", exact=True).click()
        panel.get_by_role("slider", name="字号").focus()
        panel.get_by_role("slider", name="字号").press("End")
        self.select("行距", "宽松")
        self.select_style("字体", "思源宋体")
        self.select("首行样式", "首行缩进")
        for root in (".md-content__inner", ".aipm-reading-style__preview"):
            paragraph = self.page.locator(f"{root} > p").first
            self.assertEqual(paragraph.evaluate("node => getComputedStyle(node).fontSize"), "22px")
            self.assertAlmostEqual(float(paragraph.evaluate("node => getComputedStyle(node).lineHeight").removesuffix("px")), 46.2, places=1)
            self.assertEqual(paragraph.evaluate("node => getComputedStyle(node).textIndent"), "44px")
            self.assertIn("Songti SC", paragraph.evaluate("node => getComputedStyle(node).fontFamily"))
        self.assertLessEqual(self.page.evaluate("document.documentElement.scrollWidth"), 390)
        self.assertTrue(panel.locator(".aipm-reading-style__preview").evaluate("node => node.scrollWidth <= node.clientWidth"))

    def test_custom_color_contrast_persistence_and_reset(self):
        self.load()
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        panel.get_by_role("tab", name="外观", exact=True).click()
        self.select_style("标题样式", "主题色")
        picker = panel.get_by_label("自选颜色", exact=True)
        self.assertEqual(picker.get_attribute("type"), "color")
        self.assertEqual(panel.locator(".aipm-reading-style__custom-color output").count(), 0)
        self.assertTrue(picker.evaluate("""node => {
          const input = node.getBoundingClientRect();
          const swatch = node.nextElementSibling.getBoundingClientRect();
          return input.x <= swatch.x && input.y <= swatch.y &&
            input.right >= swatch.right && input.bottom >= swatch.bottom;
        }"""))
        for dark in (False, True):
            self.select_style("外观", "深色" if dark else "浅色")
            for color in ("#ffffff", "#000000", "#00ff00", "#d52e69"):
                picker.fill(color)
                self.assertEqual(picker.get_attribute("data-selected"), "true")
                self.assertEqual(picker.input_value(), color)
                contrast = panel.locator(".aipm-reading-style__preview").evaluate("""node => {
                  const canvas = document.createElement('canvas');
                  canvas.width = canvas.height = 1;
                  const context = canvas.getContext('2d');
                  const luminance = color => {
                    context.fillStyle = color;
                    context.fillRect(0, 0, 1, 1);
                    const rgb = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => {
                      value /= 255;
                      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
                    });
                    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
                  };
                  const foreground = luminance(getComputedStyle(node.querySelector('h3')).color);
                  const background = luminance(getComputedStyle(node).backgroundColor);
                  return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
                }""")
                self.assertGreaterEqual(contrast, 4.5)
        self.page.reload(wait_until="domcontentloaded")
        self.open()
        panel.get_by_role("tab", name="外观", exact=True).click()
        self.assertEqual(picker.input_value(), "#d52e69")
        self.assertEqual(picker.get_attribute("data-selected"), "true")
        panel.get_by_role("button", name="恢复默认").click()
        self.assertEqual(picker.input_value(), "#4051b5")
        self.assertTrue(panel.get_by_role("radio", name="靛蓝", exact=True).is_checked())
        self.assertEqual(picker.get_attribute("data-selected"), "false")

    def test_paragraph_indent_preview_persistence_and_general_tab(self):
        self.load()
        self.open()
        panel = self.page.get_by_role("dialog", name="站点设置", exact=True)
        paragraph = self.page.locator(".md-content__inner .book-original > p").filter(has_text="产品经理是做什么的").first
        preview = panel.locator(".book-original > p").filter(has_text="产品经理是做什么的").first
        self.assertEqual(paragraph.evaluate("node => getComputedStyle(node).textIndent"), "0px")
        self.select("首行样式", "首行缩进")
        for node in (paragraph, preview):
            self.assertEqual(node.evaluate("node => getComputedStyle(node).textIndent"), "30px")
        figure = self.page.locator(".md-content__inner figure p").first
        self.assertEqual(figure.evaluate("node => getComputedStyle(node).textIndent"), "0px")
        panel.get_by_role("slider", name="字号").focus()
        panel.get_by_role("slider", name="字号").press("End")
        self.assertEqual(paragraph.evaluate("node => getComputedStyle(node).textIndent"), "44px")
        self.page.reload(wait_until="domcontentloaded")
        self.open()
        self.assertTrue(panel.get_by_role("radio", name="首行缩进", exact=True).is_checked())
        self.assertEqual(paragraph.evaluate("node => getComputedStyle(node).textIndent"), "44px")
        self.select("首行样式", "首行顶格")
        self.assertEqual(paragraph.evaluate("node => getComputedStyle(node).textIndent"), "0px")
        typography = panel.get_by_role("tab", name="排版", exact=True)
        typography.focus()
        typography.press("End")
        self.assertEqual(panel.get_by_role("tab", name="通用", exact=True).get_attribute("aria-selected"), "true")
        language = panel.get_by_role("combobox", name="站点语言", exact=True)
        self.assertTrue(language.is_visible())
        self.assertEqual(language.locator("option").all_text_contents(), ["简体中文"])
        self.assertEqual(language.evaluate("node => node.closest('[role=tabpanel]').id"), "aipm-settings-general")
        panel.get_by_role("tab", name="通用", exact=True).press("ArrowRight")
        self.assertEqual(typography.get_attribute("aria-selected"), "true")
        panel.get_by_role("button", name="恢复默认").click()
        self.assertTrue(panel.get_by_role("radio", name="首行顶格", exact=True).is_checked())

    def test_font_library_loads_selected_typefaces(self):
        self.load()
        self.assertEqual(self.page.locator("link[data-reading-font]").count(), 0)
        self.open()
        selector = self.page.get_by_role("combobox", name="字体", exact=True)
        self.assertEqual(selector.locator("option").all_text_contents(),
                         ["默认黑体", "思源黑体", "思源宋体", "站酷小薇", "站酷快乐", "马善政楷书", "龙藏行书"])
        for value, family in (("noto", "Noto Sans SC"), ("serif", "Noto Serif SC"),
                              ("xiaowei", "ZCOOL XiaoWei"), ("kuaile", "ZCOOL KuaiLe"),
                              ("mashan", "Ma Shan Zheng"), ("longcang", "Long Cang")):
            with self.subTest(font=family):
                selector.select_option(value)
                self.page.wait_for_function("value => document.querySelector(`link[data-reading-font='${value}']`)?.dataset.loaded === 'true'", arg=value)
                loaded = self.page.evaluate("""async family => {
                  const faces = await document.fonts.load(`16px "${family}"`, '产品经理阅读样式');
                  return faces.length > 0 && faces.every(face => face.status === 'loaded');
                }""", family)
                self.assertTrue(loaded)
                self.assertIn(family, self.styles()["font"])
                self.assertIn(family, self.page.locator(".aipm-reading-style__preview").evaluate("node => getComputedStyle(node).fontFamily"))
        self.page.reload(wait_until="domcontentloaded")
        self.open()
        self.assertEqual(selector.input_value(), "longcang")
        self.page.get_by_role("button", name="恢复默认").click()
        self.assertEqual(selector.input_value(), "sans")
