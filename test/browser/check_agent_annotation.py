"""Agent 写批注这条通路的真实浏览器用例(2026-09-23)。

    uv run python3 test/browser/run.py annotation

使用构建产物、浏览器、Agent 服务、授权模型与真实批注服务。
工具参数要求通过用户消息提供，断言核对模型、页面与服务的实际行为。

覆盖这条通路要锁住的每一件事:

- **真的写得下去**:采纳之后批注服务收到了那一条,正文里也画出来了 —— 走的是用户
  自己的会话(带他自己的 bearer token),不是助手那一侧直连;
- **可见范围由用户挑定**:卡上三档可切换,挑中哪一档就写哪一档;
- **仅本机一个字节都不出网**:采纳之后本地存下了,批注服务**一条写入记录都没有**;
- **未登录选公开/私有不会静默出网**:不写、存成草稿、页面走去登录;
- **引文不在正文里就不写**:锚不到就没有可写的位置,卡片上直说,而不是静默丢或写歪;
- **换页之后那条建议写不下去**:卡片还在,但它说的那一页已经不是当前这一页;
- **模型提的那一条不会被助手这一侧直接写**:写入这件事在页面上只有「采纳」这一下。
"""
from __future__ import annotations

import json
import unittest
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

from harness import (
    WORK,
    AgentServer,
    AnnotationApi,
    Browser,
    StaticSite,
    RealModel,
    assert_no_page_errors,
    build_site,
)

#: 用例跑在这一页上:正文有段落、有稳定的小标题,引文从它里面取。
PAGE = "/ai/rag/"

#: 助手在页面上提建议用的那个工具名(模型侧看到的全名)。
TOOL = "mcp__wiki__propose_annotation"


def select_article_quote(page, paragraph_index: int = 0) -> dict:
    quote = ("Retrieval-Augmented Generation，检索增强生成",
             "基本流程、关键环节、失败模式与产品设计要点")[paragraph_index]
    return page.locator(".md-content__inner > p").nth(paragraph_index).evaluate(
        """(paragraph, quote) => {
            const article = paragraph.closest('.md-content__inner').textContent;
            if (!article.includes(quote) || article.indexOf(quote) !== article.lastIndexOf(quote)) {
                throw new Error('Expected a unique article quotation');
            }
            const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
                const text = node.textContent;
                const start = text.indexOf(quote);
                if (start === -1) continue;
                const end = start + quote.length;
                const range = document.createRange();
                range.setStart(node, start);
                range.setEnd(node, end);
                const selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                document.dispatchEvent(new Event('selectionchange'));
                if (selection.toString() !== quote) throw new Error('Article selection mismatch');
                return { quote, prefix: text.slice(Math.max(0, start - 8), start), suffix: text.slice(end, end + 8) };
            }
            throw new Error('Expected a complete quotation in the selected paragraph');
        }""",
        quote,
    )


class _Stack:
    """站点、授权模型、Agent 服务与隔离批注服务。

    建站要几十秒,整份文件共用一份。`max_turns` 给 3:一条建议要用掉两轮
    (提建议 → 收到工具结果再作答),留一轮余量。
    """

    def __init__(self):
        self.model = RealModel()
        self.site_dir = build_site(WORK / "site-annotation")
        self.site = StaticSite(self.site_dir)
        self.server = AgentServer(self.site, self.model, max_turns=3)
        self.api = AnnotationApi(self.site)
        self.pw = sync_playwright().start()
        self.engine = self.pw.chromium.launch()

    def close(self) -> None:
        self.engine.close()
        self.server.close()
        self.model.close()
        self.api.close()
        self.site.close()
        self.pw.stop()


_STACK: _Stack | None = None


def stack() -> _Stack:
    global _STACK
    if _STACK is None:
        _STACK = _Stack()
    return _STACK


def tearDownModule() -> None:
    global _STACK
    if _STACK is not None:
        _STACK.close()
        _STACK = None


class AgentAnnotationCase(unittest.TestCase):
    """这条通路共用的东西:那一整套服务,以及「提一条建议」「采纳它」这两下。"""

    def setUp(self):
        self.stack = stack()
        self.site = self.stack.site
        self.api = self.stack.api
        self.model = self.stack.model
        self.api.reset()
        self.browser = Browser(
            self.stack.engine,
            self.site.base,
            # 这个文件里批注服务是这条通路自己的一段:它上面的报错计入失败,
            # 不被当成第三方的记录挡下(见 harness.Browser)。
            agent=self.stack.server.base, annotation=self.api.base, also_ours=(self.api.base,),
        )
        self.addCleanup(self.browser.close)
        self.page = self.browser.page
        self.page.goto(self.site.base + PAGE, wait_until="load")
        self.login()
        self.wait_annos_loaded()
        # 开助手面板 —— 与真实用户点 FAB 是同一条路(输入条在面板里,不开就填不进去)
        self.open_chat()

    # ---- 页面上这几件工具 ----

    def login(self) -> None:
        """把一份会话放进 localStorage 再重新加载 —— 用户登录后回到站上就是这个状态。

        这一下不放进 `add_init_script`:那种脚本**每次导航都会再跑一遍**,于是用例
        里「把登录态摘掉」下一跳就被它盖回来了,未登录那条路根本走不到。"""
        self.session = self.api.login()
        self.page.evaluate(
            "(raw) => localStorage.setItem('aipm-anno-auth', raw)",
            _js(self.session),
        )
        self.page.reload(wait_until="load")
        self.page.wait_for_function("() => window.__aipmChat && window.__aipmAnno")

    def logout(self) -> None:
        with self.page.expect_response(self.api.base + "/api/auth/logout") as result:
            self.page.evaluate("() => window.__aipmAnnoAuth.logout()")
        self.assertTrue(result.value.ok)
        self.page.wait_for_function("() => !window.__aipmAnnoAuth.user()")
        self.assertEqual(self.page.locator(".aipm-chat__proposal").count(), 0)

    def open_chat(self) -> None:
        """开助手面板 —— 与真实用户点 FAB 是同一条路。

        面板的开关**不跨页面加载**:换页或刷新之后它是收起的,恢复出来的卡片因此
        先要有人把面板打开才看得见。用例照做,不绕过界面。"""
        if self.page.locator(".aipm-chat__input").is_visible():
            return
        self.page.click(".aipm-chat__fab")
        self.page.wait_for_selector(".aipm-chat__input", state="visible")

    def wait_annos_loaded(self) -> None:
        """等批注面板把这一页的批注读完(它自己那一趟请求回来)。

        不等的话,「服务端一条写入都没有」这种断言可能量在请求发出之前 —— 那是
        量早了,不是真的没发。"""
        self.page.wait_for_function(
            "() => performance.getEntriesByType('resource')"
            ".some((e) => e.name.includes('/api/annotations'))"
        )

    def ask_about_selection(self) -> dict:
        """划选 → 悬浮窗的「问助手」:这一页因此进了语境,建议才有可写的页面。"""
        anchor = select_article_quote(self.page)
        self.page.click(".aipm-anno__tb-ask")
        self.page.wait_for_selector(".aipm-chat__ctx-chip", state="visible")
        return anchor

    def propose(self, *, message: str = "把这段讲 RAG 的地方标一下", **proposal) -> dict:
        """划选正文并请求真实模型提出建议。

        `proposal` 是模型这一轮给工具的入参;**引文缺省就是刚才划的那一段** ——
        这正是真实用户会走的路(划一段话问助手,助手对这一段提建议)。要试别的引文
        (比如页面上根本没有的一句)就显式传 quote。

        返回刚才划的那段引文；服务端核对当前页面与选区所属页面。"""
        anchor = self.ask_about_selection()
        tool_input = {
            "quote": anchor["quote"],
            "prefix": anchor["prefix"],
            "suffix": anchor["suffix"],
        }
        tool_input.update(proposal)
        self.model.set_script(
            [
                {"tools": [{"name": TOOL, "input": tool_input}]},
                {"text": "已经在卡片里给你标出来了。"},
            ]
        )
        sent = self.send(message + "请严格使用指定的工具参数，原样保留引文和可见范围。")
        self.assertEqual(sent["context"][0]["quote"], anchor["quote"])
        if tool_input["quote"]:
            preview = self.card().frame_locator('iframe[title="批注预览"]')
            preview.locator("#target").wait_for(state="visible")
            self.assertEqual(preview.locator("#target").text_content(), tool_input["quote"])
        return anchor

    def test_draft_quote_locates_article_without_saving(self):
        quote = self.page.locator(".md-content__inner > p").nth(1).inner_text()
        self.propose(quote=quote, prefix="", suffix="", body="检查 RAG 的知识机制与相关资料。",
                     visibility="local")
        preview = self.page.frame_locator("iframe.aipm-proposal-preview")
        target = preview.get_by_role("button", name="定位原文：" + quote, exact=True)
        target.evaluate("element => element.click()")
        self.assertEqual(self.page.locator(".aipm-anno-flash-layer").count(), 0)
        for width, action in ((1280, "click"), (900, "Enter"), (390, " "), (320, "click")):
            with self.subTest(width=width, action=action):
                self.page.set_viewport_size({"width": width, "height": 900})
                self.open_chat()
                if width < 768:
                    for _ in range(3):
                        if self.page.locator("#aipm-chat").get_attribute("data-snap") == "expanded":
                            break
                        self.page.locator(".aipm-chat__grip").press("Enter")
                    self.assertEqual(self.page.locator("#aipm-chat").get_attribute("data-snap"), "expanded")
                self.page.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
                if action == "click":
                    target.click()
                else:
                    target.press(action)
                self.page.wait_for_selector(".aipm-anno-flash-outline", state="visible")
                self.page.wait_for_function("""() => {
                    const rect = document.querySelector('.aipm-anno-flash-outline')?.getBoundingClientRect();
                    return rect && (Math.abs(rect.top + rect.height / 2 - innerHeight / 2) < 40 ||
                        (scrollY === 0 && rect.top >= 0 && rect.bottom < innerHeight));
                }""")
                state = self.page.evaluate("""() => {
                    const p = document.querySelectorAll('.md-content__inner > p')[1];
                    const range = document.createRange();range.selectNodeContents(p);
                    const lines = [];
                    for (const rect of range.getClientRects()) {
                        if (rect.width && rect.height && !lines.some(top => Math.abs(top - rect.top) < 4)) lines.push(rect.top);
                    }
                    return {lines: lines.length, outlines: document.querySelectorAll('.aipm-anno-flash-outline').length,
                        links: p.querySelectorAll('a').length, marks: p.querySelectorAll('mark.aipm-anno-mark').length,
                        count: window.__aipmAnnoStore.localList(location.pathname).length,
                        open: window.__aipmChat.isOpen(), snap: document.querySelector('#aipm-chat').dataset.snap};
                }""")
                self.assertGreater(state["links"], 0)
                self.assertEqual(state["outlines"], state["lines"])
                self.assertEqual(state["marks"], 0)
                self.assertEqual(state["count"], 0)
                self.assertEqual(self.api.writes(), [])
                if width < 768:
                    self.assertEqual(state["snap"], "peek")
                elif width < 1200:
                    self.assertFalse(state["open"])
                self.page.wait_for_selector(".aipm-anno-flash-layer", state="detached")
        assert_no_page_errors(self, self.browser)

    def send(self, text: str) -> dict:
        """发一句问话,等这一轮跑完,返回这一轮的请求体。"""
        before = len(self.browser.chat_bodies)
        instruction = self.model.instruction
        self.model.instruction = ""
        self.page.fill(".aipm-chat__input", text + ("\n" + instruction if instruction else ""))
        self.page.click(".aipm-chat__send")
        self.page.wait_for_function(
            "() => !document.querySelector('.aipm-chat__send').classList.contains('is-stop')"
        )
        self.assertGreater(len(self.browser.chat_bodies), before, "没有发出 /api/chat 请求")
        return self.browser.chat_bodies[-1]

    def card(self, index: int = 0):
        return self.page.locator(".aipm-chat__proposal").nth(index)

    def wait_card(self, index: int = 0) -> None:
        """等卡片露面 —— 它是随那一轮的 SSE 帧长出来的。"""
        self.card(index).wait_for(state="visible", timeout=8000)

    def adopt(self, index: int = 0, visibility: str | None = None) -> None:
        """点「采纳」。visibility 给了就先在卡上把可见范围切到那一档。"""
        card = self.card(index)
        if visibility is not None:
            card.locator(".aipm-chat__proposal-vis").select_option(visibility)
            self.assertEqual(card.locator(".aipm-chat__proposal-vis").input_value(), visibility)
        card.locator(".aipm-chat__proposal-accept").click()
        frame = card.frame_locator('iframe[title="受保护内容"]')
        if visibility is not None:
            frame.locator("#visibility").wait_for(state="visible")
            self.assertEqual(frame.locator("#visibility").inner_text(), VISIBILITY_LABEL[visibility])
        frame.locator("#agree").click()

    def assert_wrong_page(self) -> None:
        card = self.card()
        card.get_by_role("button", name="采纳", exact=True).click()
        self.assertIn("不在当前页面", card.locator(".aipm-chat__proposal-state").inner_text())
        self.assertEqual(card.locator('iframe[title="受保护内容"]').count(), 0)
        self.assertTrue(card.locator(".aipm-chat__proposal-vis").is_enabled())
        self.assertFalse(any(r["path"] == "/api/annotation-permits" for r in self.api.requests))

    def settle(self, index: int = 0) -> str:
        """等卡片给出结果(写完 / 失败 / 存成草稿),返回它写下的那句话。"""
        card = self.card(index)
        frame = card.frame_locator('iframe[title="受保护内容"]')
        frame.locator('section:not([data-status="loading"]):not([data-status="pending"])').wait_for()
        return frame.locator("#state").inner_text()

    def marks(self) -> list[str]:
        return self.page.locator("mark.aipm-anno-mark").all_inner_texts()

    def wait_marks(self, count: int = 1) -> None:
        self.page.wait_for_function(
            "(n) => document.querySelectorAll('mark.aipm-anno-mark').length >= n",
            arg=count,
            timeout=8000,
        )

    def local_annotations(self) -> list[dict]:
        """本机批注(localStorage 里那一份)。"""
        return self.page.evaluate(
            """() => {
                const raw = localStorage.getItem('aipm-anno-local');
                const data = raw ? JSON.parse(raw) : { pages: {} };
                return Object.values(data.pages || {}).flat();
            }"""
        )

    def test_current_page_without_selection_can_receive_a_page_proposal(self):
        self.model.set_script([
            {"tools": [{"name": TOOL, "input": {"scope": "page", "body": "补充适用范围"}}]},
            {"text": "请确认建议。"},
        ])
        body = self.send("为当前文章提出一条评论建议")
        self.assertEqual(body["page"], PAGE)
        self.assertNotIn("context", body)
        self.wait_card()
        preview = self.card().frame_locator('iframe[title="批注预览"]')
        self.assertEqual(preview.locator("#title").inner_text(), "评论草稿")
        self.assertTrue(preview.locator("#quote").is_hidden())
        self.assertIn(self.site.base + PAGE, json.dumps(self.model.messages()[-2:], ensure_ascii=False))
        self.adopt(visibility="local")
        self.assertIn("已写入", self.settle())
        self.assertEqual(self.local_annotations()[0]["page"], PAGE)
        self.assertEqual(self.api.writes(), [])
        assert_no_page_errors(self, self.browser)

    def test_new_turn_tracks_the_page_after_navigation(self):
        self.page.goto(self.site.base + "/ai/prompting/", wait_until="load")
        self.open_chat()
        self.model.set_script([
            {"tools": [{"name": TOOL, "input": {"scope": "page", "body": "补充适用范围"}}]},
            {"text": "请确认建议。"},
        ])
        body = self.send("针对当前文章提出建议")
        self.assertEqual(body["page"], "/ai/prompting/")
        self.assertNotIn("context", body)
        self.wait_card()
        self.adopt(visibility="local")
        self.assertIn("已写入", self.settle())
        self.assertEqual(self.local_annotations()[0]["page"], "/ai/prompting/")
        assert_no_page_errors(self, self.browser)

    def test_regeneration_keeps_the_original_page_after_navigation(self):
        self.model.set_script([
            {"tools": [{"name": TOOL, "input": {"scope": "page", "body": "补充适用范围"}}]},
            {"text": "请确认建议。"},
        ])
        self.send("针对当前文章提出建议")
        self.wait_card()
        self.page.goto(self.site.base + "/ai/prompting/", wait_until="load")
        self.open_chat()
        self.model.set_script([
            {"tools": [{"name": TOOL, "input": {"scope": "page", "body": "补充适用范围"}}]},
            {"text": "请确认建议。"},
        ])
        before = len(self.browser.chat_bodies)
        self.page.locator("[aria-label=\"重新生成回答\"]").last.click()
        self.page.wait_for_function("() => !document.querySelector(\".aipm-chat__send\").classList.contains(\"is-stop\")")
        self.assertEqual(len(self.browser.chat_bodies), before + 1)
        self.assertEqual(self.browser.chat_bodies[-1]["page"], PAGE)
        self.wait_card()
        self.assert_wrong_page()
        self.assertEqual(self.api.writes(), [])
        assert_no_page_errors(self, self.browser)

    # ---- 1. 真的写得下去 ----

    def test_a_proposal_is_written_by_the_users_own_session(self):
        """整条链路:划一段话问助手 → 模型提建议 → 采纳 → 批注服务收到这一条 → 正文里画出来。"""
        anchor = self.propose(
            body="这里是 RAG 的定义",
            color="blue",
            style="underline",
            visibility="public",
            note="建议标成结论色",
        )
        self.assertEqual(self.browser.chat_bodies[-1]["page"], PAGE)
        self.assertEqual(self.browser.chat_bodies[-1]["context"][0]["page"], PAGE)
        self.wait_card()

        card = self.card()
        preview = card.frame_locator('iframe[title="批注预览"]')
        self.assertEqual(anchor["quote"], preview.locator("#target").inner_text())
        self.assertIn("RAG", preview.locator("#body").inner_text())
        self.assertEqual(card.locator(".aipm-chat__proposal-vis").locator("option").count(), 3)
        # 模型说的那一档是卡上的缺省值(用户还能改)
        self.assertEqual(card.locator(".aipm-chat__proposal-vis").input_value(), "public")

        self.assertEqual(self.api.writes(), [], "还没点采纳,服务端不该收到写入")
        self.adopt()
        self.assertIn("已写入", self.settle())

        writes = self.api.writes()
        self.assertEqual(len(writes), 1, f"服务端收到的写入不是一条:{writes}")
        sent = writes[0]["body"]
        self.assertEqual(sent["page"], PAGE)
        self.assertEqual(sent["visibility"], "public")
        self.assertEqual(sent["color"], "blue")
        self.assertEqual(sent["style"], "underline")
        self.assertEqual(sent["body"], "这里是 RAG 的定义")
        self.assertEqual(writes[0]["authorization"], f"Bearer {self.session['token']}", "写入没有带用户自己的会话")
        selectors = sent["target"]["selectors"]
        self.assertEqual([s["type"] for s in selectors][:1], ["TextQuoteSelector"])
        self.assertEqual(selectors[0]["exact"], anchor["quote"], "发出去的不是页面上那段原文")
        self.wait_marks()
        self.assertIn(anchor["quote"], "".join(self.marks()))
        assert_no_page_errors(self, self.browser)

    # ---- 2. 可见范围由用户在卡上挑定 ----

    def test_the_visibility_the_user_picks_is_what_gets_written(self):
        """模型提的是公开,用户在卡上改成私有 —— 写下去的就是私有。"""
        self.propose(visibility="public", body="只给自己看")
        self.wait_card()
        self.adopt(visibility="private")
        self.assertIn("已写入", self.settle())

        writes = self.api.writes()
        self.assertEqual(len(writes), 1, f"服务端收到的写入不是一条:{writes}")
        self.assertEqual(writes[0]["body"]["visibility"], "private")
        public = [a for a in self.api.stored if a["visibility"] == "public"]
        self.assertEqual(public, [], "用户挑的是私有,却写成了公开")
        assert_no_page_errors(self, self.browser)

    # ---- 3. 仅本机一个字节都不出网 ----

    def test_a_local_proposal_never_reaches_the_server(self):
        """模型提「仅本机」(也是缺省档):采纳之后本地存下,服务端一条写入都没有。"""
        self.propose(body="留在自己机器上", note="这条不用发出去")
        self.wait_card()
        self.assertEqual(self.card().locator(".aipm-chat__proposal-vis").input_value(), "local")

        self.adopt()
        self.assertIn("已写入", self.settle())
        self.assertIn("仅本机", self.settle())

        self.assertEqual(self.api.writes(), [], "仅本机那条出了网")
        local = self.local_annotations()
        self.assertEqual(len(local), 1, f"本机批注不是一条:{local}")
        self.assertEqual(local[0]["body"], "留在自己机器上")
        self.assertEqual(local[0]["visibility"], "local")
        self.wait_marks()
        assert_no_page_errors(self, self.browser)

    def test_visibility_is_locked_while_accepting(self):
        self.propose(visibility="public", body="公开建议")
        self.wait_card()
        self.adopt(visibility="public")
        result = self.page.evaluate("""() => {
            const card = document.querySelector('.aipm-chat__proposal');
            const selected = card.querySelector('.aipm-chat__proposal-vis');
            selected.value = 'local';
            selected.dispatchEvent(new Event('change', { bubbles: true }));
            return { locked: selected.disabled, selected: selected.value };
        }""")
        self.assertTrue(result["locked"])
        self.assertEqual(result["selected"], "public")
        self.assertIn("已写入：公开", self.settle())
        self.assertEqual(len(self.api.writes()), 1)
        self.assertEqual(self.api.writes()[0]["body"]["visibility"], "public")
        assert_no_page_errors(self, self.browser)

    def test_page_comment_login_resumes_without_selectors(self):
        self.propose(scope="page", quote="", prefix="", suffix="", visibility="public", body="整页讨论")
        self.wait_card()
        self.logout()
        self.open_chat()
        self.assertEqual(self.page.locator(".aipm-chat__msg--user").count(), 0)
        self.assertEqual(self.api.writes(), [])
        self.login()
        self.open_chat()
        self.wait_card()
        self.assertEqual(self.api.writes(), [])
        self.adopt(visibility="public")
        self.assertEqual(self.settle(), "已写入：公开")
        writes = self.api.writes()
        self.assertEqual(len(writes), 1)
        self.assertEqual(writes[0]["body"]["target"], {"selectors": [], "scope": "page"})
        self.assertEqual(writes[0]["body"]["body"], "整页讨论")
        self.assertEqual(writes[0]["authorization"], f"Bearer {self.session['token']}")
        assert_no_page_errors(self, self.browser)

    def test_lost_response_keeps_original_visibility_after_reload(self):
        self.propose(visibility="public", body="响应丢失后保持公开")
        self.wait_card()
        self.api.drop_next_write_response = True
        self.adopt(visibility="public")
        self.assertIn("结果未知", self.settle())
        self.assertEqual(len(self.api.stored), 1)
        self.assertEqual(self.api.stored[0]["visibility"], "public")
        local_button = self.card().locator(".aipm-chat__proposal-vis")
        self.assertTrue(local_button.is_disabled())
        self.page.reload(wait_until="load")
        self.open_chat()
        self.wait_card()
        local_button = self.card().locator(".aipm-chat__proposal-vis")
        self.assertTrue(local_button.is_disabled())
        self.page.evaluate("""() => {
            const choice = document.querySelector('.aipm-chat__proposal-vis');
            choice.value = 'local';
            choice.dispatchEvent(new Event('change', { bubbles: true }));
        }""")
        self.assertEqual(self.card().locator(".aipm-chat__proposal-vis").input_value(), "public")
        self.assertEqual(self.local_annotations(), [])


    def test_failed_write_is_retried_after_reload(self):
        self.propose(visibility="public", body="网络恢复后保存")
        self.wait_card()
        self.page.context.set_offline(True)
        self.adopt(visibility="public")
        self.assertIn("请求未保存", self.settle())
        self.assertEqual(self.api.writes(), [])
        self.page.context.set_offline(False)
        self.page.reload(wait_until="load")
        self.open_chat()
        self.wait_card()
        self.adopt()
        self.assertIn("已写入：公开", self.settle())
        self.assertEqual(len(self.api.writes()), 1)
        self.assertEqual(self.api.writes()[0]["body"]["body"], "网络恢复后保存")


    # ---- 4. 未登录选公开/私有:不静默出网 ----

    def test_a_public_proposal_without_login_goes_through_the_login_round_trip(self):
        """访客选择公开建议，隔离服务签发会话后在原页面手动确认。"""
        self.logout()
        self.open_chat()
        anchor = self.propose(visibility="public", body="要发出去的")
        self.wait_card()
        self.card().locator(".aipm-chat__proposal-vis").select_option("public")
        self.assertEqual(self.card().locator(".aipm-chat__proposal-vis").input_value(), "public")
        self.card().get_by_role("button", name="采纳", exact=True).click()
        with self.page.expect_response(lambda r: "/api/auth/github/start" in r.url) as start:
            self.card().get_by_role("button", name="登录后手动恢复", exact=True).click()
        self.assertEqual(start.value.status, 503)
        self.assertEqual(start.value.json()["error"], "auth_unavailable")
        return_url, = parse_qs(urlsplit(start.value.url).query)["return"]
        self.assertEqual(urlsplit(return_url)._replace(query="", fragment="").geturl(), self.site.base + PAGE)
        self.assertEqual(self.api.writes(), [])
        self.page.goto(self.site.base + PAGE)
        self.login()
        self.assertEqual(self.page.locator(".aipm-chat__proposal").count(), 0)
        self.page.goto(return_url)
        self.open_chat()
        self.wait_card()
        self.assertEqual(self.api.writes(), [])
        self.assertFalse(any(r["path"] == "/api/annotation-permits" for r in self.api.requests))
        self.adopt()
        self.assertEqual(self.settle(), "已写入：公开")
        self.wait_marks()
        self.assertIn(anchor["quote"], "".join(self.marks()))
        assert_no_page_errors(self, self.browser, expected_load_failures=(start.value.url,))

        writes = self.api.writes()
        self.assertEqual(len(writes), 1, f"服务端收到的写入不是一条:{writes}")
        self.assertEqual(writes[0]["body"]["body"], "要发出去的")
        self.assertEqual(writes[0]["body"]["visibility"], "public")
        self.assertEqual(writes[0]["body"]["page"], PAGE)
        self.assertTrue(
            writes[0]["body"]["target"]["selectors"], "补发出去的那条没有锚点"
        )
        self.assertEqual(
            writes[0]["authorization"], f"Bearer {self.session['token']}", "补发没有带上登录后的会话"
        )
        self.assertEqual(
            [r for r in self.api.requests if r["method"] == "POST" and r["path"] == "/api/annotations"],
            writes,
            "服务端收到的写入请求不止这一条:未登录那一下也在写",
        )
        self.page.reload()
        self.page.wait_for_function("() => window.__aipmChat && window.__aipmAnnoAuth.isVerified()")
        self.assertIsNone(self.page.evaluate("() => localStorage.getItem('aipm-agent-login-draft-v1')"))
        self.assertIsNone(self.page.evaluate("""() => localStorage.getItem(
            'aipm-agent-login-draft-v1:' + window.__aipmAnnoAuth.user().githubId)"""))
        self.assertEqual(len(self.api.writes()), 1)
        logins = self.api.logins()
        self.assertEqual(len(logins), 1, f"登录跳转不是一次:{logins}")
        self.assertIn(PAGE, logins[0]["params"]["return"], "登录回来回不到原来那一页")

    # ---- 5. 引文不在正文里就不写 ----

    def test_a_quote_that_is_not_on_the_page_is_refused(self):
        """将另一篇文章的引文提交给确认组件，任何可见范围均不得写入。"""
        other = self.browser.context.new_page()
        other.goto(self.site.base + "/ai/evaluation/", wait_until="domcontentloaded")
        quote = other.locator(".md-content__inner > p").nth(1).text_content().strip()
        other.close()
        self.assertTrue(quote)
        self.assertNotIn(quote, self.page.locator(".md-content__inner").text_content())
        for visibility in ("local", "private", "public"):
            with self.subTest(visibility=visibility):
                frame_element = self.page.evaluate_handle("""async ({quote, visibility}) => {
                    const {createAgentEntry} = await import(
                        '/_static/js/annotation-agent-entry.js?v=' + window.__aipmAnnoStore.assetVersion);
                    return createAgentEntry().mount({proposal: {
                        id: crypto.randomUUID(), requestId: crypto.randomUUID(), page: location.pathname,
                        scope: 'text', quote, prefix: '', suffix: '', body: '核对文章引文', visibility
                    }});
                }""", {"quote": quote, "visibility": visibility})
                frame = frame_element.as_element().content_frame()
                frame.locator("#target").wait_for(state="visible")
                self.assertEqual(frame.locator("#target").text_content(), quote)
                frame.get_by_role("button", name="确认保存", exact=True).click()
                frame.locator('section[data-status="error"]').wait_for()
                self.assertIn("不在本页正文里", frame.locator("#state").inner_text())
                frame.locator("#cancel").click()
                frame_element.dispose()
        self.assertFalse(any(r["path"] == "/api/annotation-permits" for r in self.api.requests))
        self.assertEqual(self.api.writes(), [])
        self.assertEqual(self.local_annotations(), [])
        self.assertEqual(self.marks(), [])
        assert_no_page_errors(self, self.browser)

    # ---- 6. 换页之后写不下去 ----

    def test_a_proposal_for_a_page_the_reader_left_is_refused(self):
        """卡片还在,但它说的那一页已经不是当前这一页 —— 不写。"""
        self.propose(visibility="public", body="换页之后再采纳")
        self.wait_card()

        self.page.goto(self.site.base + "/", wait_until="load")
        self.page.wait_for_function("() => window.__aipmAnno")
        # 卡片属于会话、不属于页面:换页之后它还在(这一点是刻意的)
        self.open_chat()
        self.wait_card()
        self.assert_wrong_page()
        self.assertEqual(self.api.writes(), [], "换页之后把批注写到了别的页上")
        self.assertEqual(self.local_annotations(), [])
        assert_no_page_errors(self, self.browser)


#: 卡上三档的中文说法(与 chat-widget.js 的 PROPOSAL_VIS 同一份)。
VISIBILITY_LABEL = {
    "local": "仅本机",
    "private": "仅自己可见",
    "public": "公开",
}


def _js(value) -> str:
    return json.dumps(value, ensure_ascii=False)


class IndexUnavailableBrowserTest(unittest.TestCase):
    def test_empty_index_reports_retryable_service_error(self):
        tearDownModule()
        model = RealModel()
        site_dir = build_site(WORK / "site-index-empty")
        site = StaticSite(site_dir)
        site.write("search/index-empty.json", b'{"docs": []}', "application/json")
        server = None
        api = AnnotationApi(site)
        browser = None
        pw = sync_playwright().start()
        engine = pw.chromium.launch()
        try:
            server = AgentServer(site, model, search_index_url=site.base + "/search/index-empty.json")
            browser = Browser(engine, site.base, agent=server.base, annotation=api.base, also_ours=(api.base,))
            page = browser.page
            page.goto(site.base + PAGE, wait_until="load")
            page.click(".aipm-chat__fab")
            page.fill(".aipm-chat__input", "为当前文章提出一条建议")
            with page.expect_response(lambda res: res.url.endswith("/api/chat")) as response_event:
                page.click(".aipm-chat__send")
            response = response_event.value
            self.assertEqual(response.status, 503)
            self.assertEqual(response.json()["error"], "index_unavailable")
            self.assertEqual(response.headers["retry-after"], "10")
            bubble = page.locator(".aipm-chat__msg--ai .aipm-chat__bubble.is-error")
            bubble.wait_for(state="visible")
            self.assertIn("文章索引暂不可用", bubble.inner_text())
            self.assertEqual(model.messages(), [])
            assert_no_page_errors(
                self, browser, expected_load_failures=(server.base + "/api/chat",)
            )
        finally:
            if browser is not None:
                browser.close()
            engine.close()
            if server is not None:
                server.close()
            api.close()
            model.close()
            site.close()
            pw.stop()


if __name__ == "__main__":
    unittest.main()
