"""Assert the self-hosted annotation system's front-end contracts.

批注系统(issue #71)把原来嵌入的 hypothes.is 客户端整个换掉。以下断言锁住几条
一改就容易悄悄回退的契约:

- 运行时不再有任何 hypothes.is 依赖(embed.js、官方 JS、宿主元素样式);
- 入口按钮仍在页头右上角、贴浏览器右边缘(位置沿用 #67 的实现);
- 批注面板与 AI 助手面板**互斥**,靠 window.__aipmPanels 注册表串起来;
- 两个面板的抽屉拖拽走同一份共享实现,不再各抄一套;
- 色板 ≥5 色且亮/暗各一套,高亮文字颜色 inherit(暗色下正文对比度不被拉低);
- 两个判分 provider 的降级/回退分支都在,建议条带来源标注;
- 三态(公开 / 私有 / 仅本机)路径齐全,且前端**不存在把「仅本机」POST 出去的通路**。
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MKCONFIG = ROOT / "mkdocs.yml"
EXTRA_CSS = ROOT / "docs" / "_static" / "css" / "extra.css"
ANNO_CSS = ROOT / "docs" / "_static" / "css" / "annotation.css"
ANNO_JS = ROOT / "docs" / "_static" / "js" / "annotation.js"
SUMMARY_CSS = ROOT / "docs" / "_static" / "css" / "article-summary.css"
SUMMARY_JS = ROOT / "docs" / "_static" / "js" / "article-summary.js"
STORE_JS = ROOT / "docs" / "_static" / "js" / "annotation-store.js"
AUTH_JS = ROOT / "docs" / "_static" / "js" / "annotation-auth.js"
SHARED_JS = ROOT / "docs" / "_static" / "js" / "panel-shared.js"
CHAT_JS = ROOT / "docs" / "_static" / "js" / "chat-widget.js"
HOOK = ROOT / "hooks" / "annotation.py"
SERVER_ANNOTATIONS_TS = (
    ROOT / "annotation-server" / "src" / "annotations.ts"
)


def _strip_comments(src: str) -> str:
    """Drop /* ... */ comments so contract assertions only read code."""
    return re.sub(r"/\*.*?\*/", "", src, flags=re.S)


def _decl(block: str, prop: str) -> str:
    """Return the value of a rule block's last ``prop:`` declaration."""
    hits = re.findall(rf"(?:^|[\s;{{]){re.escape(prop)}\s*:\s*([^;]+);", block)
    return hits[-1].strip() if hits else ""


def _block(src: str, marker: str) -> str:
    """Return the brace-balanced block that starts at ``marker``."""
    start = src.index(marker)
    brace = src.index("{", start)
    depth = 0
    for i in range(brace, len(src)):
        if src[i] == "{":
            depth += 1
        elif src[i] == "}":
            depth -= 1
            if depth == 0:
                return src[start : i + 1]
    raise AssertionError(f"unbalanced block for {marker!r}")


class TestHypothesisIsGone(unittest.TestCase):
    """替换就替换干净,不留双轨。"""

    @classmethod
    def setUpClass(cls):
        cls.mk = MKCONFIG.read_text(encoding="utf-8")

    def test_no_official_embed_or_client_scripts(self):
        for needle in (
            "hypothes.is/embed.js",
            "_static/js/hypothesis.js",
            "_static/js/hypothesis-config.js",
        ):
            self.assertNotIn(needle, self.mk, f"mkdocs.yml 仍有 {needle}")

    def test_hypothesis_assets_are_deleted(self):
        self.assertFalse(
            (ROOT / "docs" / "_static" / "hypothesis").exists(),
            "自托管侧栏外壳目录应已删除",
        )
        for name in ("hypothesis.js", "hypothesis-config.js"):
            self.assertFalse(
                (ROOT / "docs" / "_static" / "js" / name).exists(),
                f"{name} 应已删除",
            )
        self.assertFalse(
            (ROOT / "test" / "test_hypothesis.py").exists(),
            "旧契约测试应已删除",
        )

    def test_no_hosted_sidebar_styles_left(self):
        """宿主元素(hypothesis-sidebar)的样式规则是死代码,一并清掉。"""
        for path in (
            ROOT / "docs" / "_static" / "css" / "chat-widget.css",
            EXTRA_CSS,
            ANNO_CSS,
        ):
            src = path.read_text(encoding="utf-8")
            self.assertNotIn("hypothesis-sidebar", src, f"{path.name} 仍有宿主元素样式")


class TestEntryButton(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.css = EXTRA_CSS.read_text(encoding="utf-8")
        cls.js = ANNO_JS.read_text(encoding="utf-8")

    def test_entry_button_sits_at_the_header_right_edge(self):
        """批注入口贴右边缘，按钮尺寸与页头高度一致。"""
        shared = _block(self.css, ".md-header .md-header__button.aipm-anno-entry {")
        self.assertIn("position: absolute", shared)
        self.assertIn("top: 0", shared)
        self.assertIn("width: 2.4rem", shared)
        self.assertRegex(
            self.css, r"\.md-header \.md-header__button\.aipm-anno-entry \{[^}]*right:\s*0;"
        )

    def test_summary_button_sits_left_of_the_entry(self):
        """AI 总结入口位于批注入口左侧。"""
        css = SUMMARY_CSS.read_text(encoding="utf-8")
        self.assertRegex(
            css, r"\.md-header \.md-header__button\.aipm-summary-entry \{[^}]*right:\s*2\.4rem;"
        )
        mount = _block(self.js, "function mountEntry()")
        self.assertIn("appendChild(entry)", mount)
        self.assertIn("aipm-summary-entry", SUMMARY_JS.read_text(encoding="utf-8"))

    def test_header_reserves_room_for_the_button_pair(self):
        self.assertRegex(self.css, r"\.md-header__inner\s*\{[^}]*padding-inline-end:\s*4\.8rem")

    def test_button_is_injected_into_the_header(self):
        self.assertIn(".md-header__inner", self.js)
        self.assertIn("aipm-anno-entry", self.js)

    def test_mobile_search_covers_the_button(self):
        self.assertIn('[data-md-toggle="search"]:checked ~ .md-header .aipm-anno-entry', self.css)

    def test_entry_button_is_a_toggle(self):
        """入口是开关,不是「只负责开」:开着时再点一次要收起。

        与助手 FAB 的区别:助手的 FAB 在面板开着时整个隐藏(.is-hidden),
        所以它不需要「再点一次」;批注入口一直可见,收起只能由它自己承担。
        """
        block = _block(self.js, 'entry.addEventListener("click"')
        self.assertIn("if (open)", block)
        self.assertIn('panels.close("annotation"', block)
        self.assertIn("revealPanel()", block)
        # 打开那一路抽成了 revealPanel(),入口与智能高亮共用同一份
        self.assertIn('panels.claim("annotation")', _block(self.js, "function revealPanel()"))

    def test_entry_uses_a_sidebar_icon_with_expanded_state(self):
        """右侧面板图标对应入口，无障碍属性同步面板状态。"""
        self.assertIn("dockRight:", self.js)
        self.assertIn("entry.innerHTML = ICON.dockRight", self.js)
        self.assertIn('entry.setAttribute("aria-controls", panel.id)', self.js)
        sync = _block(self.js, "function syncEntry()")
        self.assertIn("aria-expanded", sync)
        self.assertIn("syncEntry();", _block(self.js, "function syncChrome()"))


class TestPanelsAreMutuallyExclusive(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shared = SHARED_JS.read_text(encoding="utf-8")
        cls.anno = ANNO_JS.read_text(encoding="utf-8")
        cls.chat = CHAT_JS.read_text(encoding="utf-8")

    def test_shared_registry_exists(self):
        self.assertIn("window.__aipmPanels", self.shared)
        for fn in ("register", "claim", "close", "isOpen"):
            self.assertIn(f"{fn}: {fn}", self.shared, f"注册表缺少 {fn}")

    def test_both_panels_register(self):
        self.assertIn('register("annotation"', self.anno)
        self.assertIn('register("chat"', self.chat)

    def test_both_panels_switch_via_claim(self):
        """两个方向共用同一个动作:claim 先关另一个再开自己。"""
        self.assertIn('claim("annotation")', self.anno)
        self.assertIn('claim("chat")', self.chat)

    def test_registry_is_loaded_before_both_panels(self):
        mk = MKCONFIG.read_text(encoding="utf-8")
        # 共享件写成静态条目(hooks 追加的资源永远排在后面),因此天然在两个面板之前
        self.assertIn("_static/js/panel-shared.js?v=", mk)

    def test_drawer_drag_is_shared_not_copied(self):
        """两个面板都用共享件的 attachSheetDrag,不再各写一份拖拽实现。"""
        self.assertIn("attachSheetDrag", self.shared)
        self.assertIn("attachSheetDrag", self.anno)
        self.assertIn("attachSheetDrag", self.chat)
        for src, name in ((self.anno, "annotation.js"), (self.chat, "chat-widget.js")):
            self.assertNotIn("onDragDown", src, f"{name} 里还留着自写的拖拽实现")

    def test_both_panels_use_the_same_width_token(self):
        css = ANNO_CSS.read_text(encoding="utf-8")
        self.assertIn("--aipm-anno-w: var(--aipm-chat-w", css)


class TestPalette(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.store = STORE_JS.read_text(encoding="utf-8")
        cls.extra = EXTRA_CSS.read_text(encoding="utf-8")
        cls.anno_css = ANNO_CSS.read_text(encoding="utf-8")

    def test_at_least_five_colours(self):
        palette = self.store[
            self.store.index("var PALETTE = [") : self.store.index("var DEFAULT_COLOR")
        ]
        self.assertGreaterEqual(palette.count('{ id: "'), 5)
        for pid in ("yellow", "green", "blue", "pink", "purple"):
            self.assertIn(f'id: "{pid}"', palette)

    def test_light_and_dark_values(self):
        """色值定义在 extra.css 的页头入口与色板区域。"""
        section = self.extra[self.extra.index("5.7 页头入口") :]
        light, _, slate = section.partition('[data-md-color-scheme="slate"]')
        self.assertGreaterEqual(len(re.findall(r"--aipm-anno-[\w-]+: #", light)), 5)
        self.assertGreaterEqual(len(re.findall(r"--aipm-anno-[\w-]+: #", slate)), 5)

    def test_marks_keep_the_text_colour(self):
        """高亮只换底色,文字颜色 inherit —— 暗色下正文对比度不被拉低。

        面板引文行里那层是同一笔的副本,和正文里的 <mark> 合用同一条规则 ——
        判据因此落在共用的那一条上,两边都跑不掉。"""
        block = _block(self.anno_css, ".aipm-anno-mark,\n.aipm-anno__quote-ink {")
        self.assertIn("color: inherit", block)

    def test_number_keys_one_to_five(self):
        self.assertIn("/^[1-5]$/.test(e.key)", ANNO_JS.read_text(encoding="utf-8"))


class TestJudgeDegradation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.server_dir = ROOT / "annotation-server" / "src" / "highlight"

    def test_both_providers_exist(self):
        if not self.server_dir.exists():  # pragma: no cover - 子模块未检出
            self.skipTest("annotation-server 子模块未检出")
        for name in ("jev-provider.ts", "llm-provider.ts", "judge.ts", "rules.ts"):
            self.assertTrue((self.server_dir / name).exists(), f"缺少 {name}")

    def test_suggestions_carry_a_source_label(self):
        """建议通知显示服务端返回的模型名称。"""
        self.assertIn('if (source === "jev") return "Jev"', self.js)
        self.assertIn('if (source === "llm") return "语言模型"', self.js)

    def test_unavailable_degrades_without_breaking_annotations(self):
        """智能高亮不可用时显示提示，临时故障使用冷却时间。"""
        block = _block(self.js, "function smartHighlight(")
        self.assertIn("res.status === 503", block)
        self.assertIn('res.body.error === "highlight_not_configured"', block)
        self.assertIn("批注功能不受影响", block)
        self.assertIn("cooldownUntil = Date.now()", block)

    def test_rate_limit_cooldown(self):
        block = _block(self.js, "function smartHighlight(")
        self.assertIn("res.status === 429", block)
        self.assertIn("cooldownUntil", block)

    def test_same_page_result_is_reused(self):
        self.assertIn("suggestCache[page]", self.js)


class TestHeadIconClick(unittest.TestCase):
    """智能批注的缓存、管理员重新生成与服务端授权。

    三条容易悄悄回退的约定:
    - 默认仍是缓存优先,只有重新生成这一条路跳过页内那层缓存;
    - 重新生成检查管理员身份；服务端校验权限，
      (未登录 401、非站长 403)拦住伪造的请求 —— 判分一次就是一次真金白银的调用。
      站长按登录名也认得出:服务端比站点旧的那段窗口里,签发会话与 /api/auth/me
      都还没有 admin 标记;
    - 服务端不认 refresh 时(照旧读缓存)要说明白,不能把旧结论摆成新一轮结果。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.auth = AUTH_JS.read_text(encoding="utf-8")
        cls.server_src = ROOT / "annotation-server" / "src"

    def _server_file(self, rel):
        path = self.server_src / rel
        if not path.exists():  # pragma: no cover - 子模块未检出
            self.skipTest("annotation-server 子模块未检出")
        return path.read_text(encoding="utf-8")

    # ---- 前端:缓存优先与重新生成 ----

    def test_the_page_cache_is_read_first_unless_refreshing(self):
        block = _block(self.js, "function smartHighlight(")
        self.assertIn("if (!refresh && suggestCache[page])", block)

    def test_refresh_rides_along_with_the_session(self):
        block = _block(self.js, "function smartHighlight(")
        self.assertIn("refresh: refresh", block)
        self.assertIn("auth.token()", block)

    def test_smart_annotation_branches_on_identity(self):
        handler = _block(self.js, "function smartAnnotationAction()")
        self.assertIn("auth.isAdmin()", handler)
        self.assertIn("smartHighlight({ refresh: true })", handler)
        self.assertIn("smartHighlight();", handler)
        self.assertIn('smart.addEventListener("click", smartAnnotationAction)', self.js)

    def test_admin_requires_a_verified_session(self):
        block = _block(self.auth, "function isAdmin()")
        self.assertIn("session?.admin === true", block)
        self.assertNotIn("login", block)
        self.assertIn("if (session) session.admin = false;", self.auth)

    def test_site_management_checks_github_id(self):
        server = self._server_file("server.ts")
        self.assertIn("management.adminIds.has(actor.githubId)", server)
        self.assertIn("if (!administrator(user))", server)

    def test_the_owner_click_regenerates(self):
        """管理员的智能批注操作请求重新生成。"""
        handler = _block(self.js, "function smartAnnotationAction()")
        self.assertNotIn("panelMode", handler)
        self.assertLess(
            handler.index("auth.isAdmin()"),
            handler.index("smartHighlight({ refresh: true })"),
        )

    def test_a_refresh_the_server_would_not_take_is_said_out_loud(self):
        """服务端比站点旧时不认 refresh(那个字段被丢掉,照旧读缓存),回包里于是带
        cached:true —— 真判过的结果从不带这个标记。把这份旧结论当成新一轮结果摆出来
        等于撒谎,所以条子上要写明它没有重新判分。"""
        block = _block(self.js, "function renderSuggestions(")
        self.assertIn("if (refreshed && payload.cached)", block)
        self.assertIn("服务端没有重新判分", block)
        # 判据落在「重新生成这一条路」上:普通读缓存不带这个提示
        caller = _block(self.js, "function smartHighlight(")
        self.assertIn("{ refreshed: refresh }", caller)

    def test_a_click_during_the_automatic_pass_is_queued_not_dropped(self):
        """自动高亮进行期间，普通点击复用当前请求，管理员可以排队重新生成。"""
        block = _block(self.js, "function smartHighlight(")
        current = _block(block, "if (smartInFlight.revision === revision)")
        self.assertIn("if (!refresh || !smartInFlight.auto)", current)
        self.assertIn("smartInFlight.manual = true;", current)
        self.assertIn("pendingSmart = { page: page, revision: revision, opts: opts };", block)
        self.assertIn("if (auto && pendingSmart) return;", block)
        self.assertIn("drainPendingSmart();", _block(block, "finally {"))
        queue = _block(self.js, "function drainPendingSmart()")
        self.assertIn("smartHighlight(pending.opts);", queue)
        self.assertIn("pagePath() !== pending.page", queue)
        self.assertIn("smartRevision !== pending.revision", queue)
        self.assertIn("resetSmartQueue();", _block(self.js, "function onPageChange()"))

    def test_smart_annotation_does_not_double_spend(self):
        """计算正文指纹期间也要合并重复请求。"""
        block = _block(self.js, "function smartHighlight(")
        self.assertLess(block.index("if (smartInFlight !== null) {"), block.index("smartInFlight = job;"))
        self.assertLess(block.index("smartInFlight = job;"), block.index("await store.smartContentDigest("))
        cleanup = _block(block, "finally {")
        self.assertLess(cleanup.index("smartInFlight = null;"), cleanup.index("drainPendingSmart();"))

    def test_the_admin_flag_comes_from_the_server(self):
        self.assertIn("isAdmin: isAdmin", self.auth)
        self.assertIn("res.body.admin === true", self.auth)

    # ---- 服务端 ----

    def test_the_refresh_flag_is_gated_at_the_route(self):
        block = _block(self._server_file("server.ts"), "async function handleSuggest(")
        self.assertIn("parsed.data.refresh", block)
        self.assertIn("login_required", block)
        self.assertIn("administrator(actor)", block)
        self.assertIn("forbidden", block)

    def test_the_admin_list_is_configurable(self):
        self.assertIn("ADMIN_LOGINS", self._server_file("config.ts"))
        self.assertIn(
            "export function isAdmin(actor: Author, adminLogins: string[])",
            self._server_file("annotations.ts"),
        )

    def test_refresh_skips_the_cache_but_not_the_guardrails(self):
        """管理操作复用正在生成的结果，新请求需要经过限流和并发检查。"""
        source = self._server_file("highlight/index.ts")
        block = _block(source, "async suggest(")
        self.assertLess(block.index("if (!model?.personal)"), block.index("this.pending.get(key)"))
        cache = block.index("!raw.refresh && cached?.coverage")
        self.assertLess(cache, block.index("this.limiter.tryAcquire(ipKey)"))
        self.assertLess(block.index("this.limiter.tryAcquire(ipKey)"), block.index("this.generate("))
        generation = _block(source, "private async generate(")
        self.assertLess(generation.index("this.semaphore.acquire("), generation.index("this.judgeChunk("))

    # ---- 前端:换一份列表(普通用户那条路) ----

    def test_title_switches_lists(self):
        """标题切换列表并清理当前编辑状态。"""
        block = _block(self.js, "function togglePanelMode()")
        self.assertIn('panelMode === "comments" ? "annotations" : "comments"', block)
        self.assertIn("syncMode();", block)
        self.assertIn("render();", block)
        # 在编辑卡里写了一半的草稿不该跨模式跟过去
        self.assertIn("editorDraft = null;", block)
        self.assertEqual(self.js.count('panelMode === "comments" ? "annotations" : "comments"'), 1)
        self.assertIn('els.title.addEventListener("click", togglePanelMode)', self.js)

    def test_title_describes_its_switch_action(self):
        """标题提示对应当前模式的切换动作。"""
        hint = _block(self.js, "function modeSwitchHint()")
        self.assertIn('panelMode === "comments"', hint)
        self.assertIn("切回批注", hint)
        self.assertIn("切到评论", hint)
        self.assertIn("var hint = modeSwitchHint();", _block(self.js, "function syncMode()"))


class TestAutomaticSmartHighlight(unittest.TestCase):
    """自动智能批注由站点设置控制，每个页面的自动批注保留用户选择。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.store = STORE_JS.read_text(encoding="utf-8")

    def test_enabled_automatic_highlight_runs_on_page_change(self):
        self.assertIn("autoSmart();", _block(self.js, "function onPageChange("))
        auto = _block(self.js, "function autoSmart()")
        self.assertIn("smartHighlight({ auto: true })", auto)
        request = _block(self.js, "function smartHighlight(")
        self.assertLess(request.index("applySmart(withLiveBlocks(suggestCache[page]));"),
                        request.index("requestSmartQuotes(blocks,"))

    def test_automatic_generation_is_scoped_to_the_model_and_density(self):
        run = _block(self.js, "function smartHighlight(")
        self.assertIn("store.smartContentDigest(title, palette, blocks)", run)
        self.assertIn("config.modelFingerprint, config.density, config.contentDigest", run)
        self.assertLess(run.index("await store.smartContentDigest("), run.index("store.smartDone(page, config.fingerprint)"))
        self.assertLess(run.index("store.smartDone(page, config.fingerprint)"), run.index("requestSmartQuotes(blocks,"))
        digest = _block(self.store, "function smartContentDigest(")
        self.assertIn('crypto.subtle.digest("SHA-256"', digest)
        self.assertIn("JSON.stringify([title, palette, blocks])", digest)
        self.assertIn("store.markSmartDone(page, payload.fingerprint)", _block(self.js, "function applySmart("))
        self.assertIn(
            "store.markSmartDone(pagePath(), payload.fingerprint, true)", _block(self.js, "function revertSmart(payload)")
        )

    def test_incomplete_highlights_remain_retryable(self):
        complete = _block(self.js, "function completeSuggestions(")
        self.assertIn("payload.degraded.every(", complete)
        self.assertIn("DELIBERATE_SKIP", complete)
        self.assertNotIn("payload.suggestions.length", complete)
        request = _block(self.js, "function requestSmartQuotes(")
        self.assertLess(request.index("completeSuggestions(response.body)"), request.index("sessionStorage.setItem("))
        run = _block(self.js, "function smartHighlight(")
        self.assertIn("if (completeSuggestions(res.body)) suggestCache[page] = res.body;", run)
        self.assertIn("auto && attemptedAuto === config.fingerprint", run)
        apply = _block(self.js, "function applySmart(")
        self.assertIn("if (completeSuggestions(payload)) store.markSmartDone(page, payload.fingerprint);", apply)
        self.assertIn("else store.markSmartIncomplete(page);", apply)
        incomplete = _block(self.store, "function markSmartIncomplete(")
        self.assertIn("excluded", incomplete)
        self.assertNotIn("fingerprint", incomplete)

    def test_the_record_outlives_the_annotations(self):
        """用户把自动写下的高亮删光之后,「删光了」与「从没判过」必须分得出来 ——
        这一笔记在批注数据之外的另一个键上。"""
        self.assertIn('var K_SMART = "aipm-anno-smart";', self.store)
        self.assertIn("s.pages", _block(self.store, "function smartState()"))
        self.assertIn("state.pages[page]", _block(self.store, "function markSmartDone("))
        self.assertIn(
            "entry.revoked || entry.fingerprint === fingerprint",
            _block(self.store, "function smartDone("),
        )
        # 它是这台设备上的账,不跟着导出 / 导入走
        self.assertNotIn("smartState", _block(self.store, "function exportPayload()"))
        self.assertNotIn("smartState", _block(self.store, "function importPayload(text)"))

    def test_the_record_never_touches_the_network(self):
        for fn in ("smartDone", "markSmartDone"):
            self.assertNotIn("fetch(", _block(self.store, f"function {fn}("))

    def test_the_automatic_pass_leaves_the_panel_alone_and_stays_quiet(self):
        """点 ✨ 才动界面、才把失败念出来;自动那条是后台动作。"""
        block = _block(self.js, "function smartHighlight(")
        self.assertIn("var auto = !!(opts && opts.auto);", block)
        self.assertIn("manual: !auto", block)
        self.assertIn("if (job.manual && current()) setSmartbar(text, kind);", block)
        # 面板切模式、叫出面板、撤选区都只对点击成立
        ui = block[block.index("if (!auto) {") : block.index("if (smartInFlight !== null) {")]
        self.assertIn("revealPanel();", ui)
        self.assertIn("clearSelection();", ui)
        self.assertNotIn("setSmartbar(", _block(self.js, "function autoSmart()"))

    def test_the_automatic_pass_lands_what_it_found(self):
        block = _block(self.js, "function smartHighlight(")
        self.assertIn("applySmart(withLiveBlocks(res.body), { refreshed: refresh });", block)

    def test_a_stale_answer_lands_on_no_page(self):
        """判分要几秒,回来时人可能已经在别的页面上 —— 块 id 是位置序号,
        两页的 b0 是两段文字,照着写下去就是错位的高亮。"""
        block = _block(self.js, "function smartHighlight(")
        self.assertIn("pagePath() === page && smartRevision === revision && smartVisible()", block)
        cache_at = block.index("suggestCache[page] = res.body;")
        self.assertLess(block.index("selected?.modelFingerprint !== config.modelFingerprint"), cache_at)
        self.assertLess(block.index("selected.density !== config.density"), cache_at)
        guard = block.index("if (!current() || pendingSmart?.opts?.refresh) return;")
        self.assertLess(cache_at, guard)
        self.assertLess(guard, block.index("applySmart(withLiveBlocks(res.body)"))
        self.assertIn("anno.smartOwner === currentSmartOwner()", _block(self.js, "function annotationVisible("))
        self.assertIn("smartOwner: currentSmartOwner()", _block(self.js, "function applySmart("))

    def test_the_smart_annotations_are_signed_with_the_model_id(self):
        """署名写生成它的那个模型型号,不写「本机」。"""
        block = _block(self.js, "function applySmart(")
        self.assertIn("var who = judgeLabel(payload);", block)
        self.assertNotIn("本机", block)
        self.assertNotIn("auth.user()", block)


class TestThreeVisibilities(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.store = STORE_JS.read_text(encoding="utf-8")
        cls.auth = AUTH_JS.read_text(encoding="utf-8")

    def test_all_three_paths_are_offered(self):
        options = self.js[self.js.index("var VIS_OPTIONS = ["):self.js.index("function visOptionOf(")]
        for vis, label, icon in (("public", "公开", "globe"), ("private", "私有", "lock"),
                                 ("local", "仅本机", "device")):
            self.assertRegex(options, rf'id: "{vis}", label: "{label}"[^}}]*icon: ICON\.{icon}\b')
        self.assertIn("data-vis=\"' + v.id + '\"", _block(self.js, "function visOptionsHtml("))

    def test_unknown_visibility_fails_fast(self):
        block = _block(self.js, "function visOptionOf(")
        self.assertIn('throw new Error("unknown visibility: " + id);', block)

    def test_public_and_private_go_to_the_server(self):
        block = _block(self.js, "function submitAnnotation(")
        self.assertIn('store.createAnnotation(payload,', block)

    def test_local_annotations_never_reach_the_server(self):
        """「仅本机」只有 localStorage 一条路 —— 前端没有把它 POST 出去的通路。"""
        block = _block(self.js, "function submitAnnotation(")
        local_branch = block.index('if (visibility === "local")')
        server_call = block.index('store.createAnnotation(payload,')
        self.assertLess(
            local_branch,
            server_call,
            "「仅本机」分支必须在任何服务端调用之前返回",
        )
        # 两个「仅本机」分支都直接返回,落不到下面那段服务端调用
        for segment in block[:server_call].split('if (visibility === "local")')[1:]:
            self.assertIn("return", segment, "「仅本机」分支必须直接返回")
        # 请求体里的 visibility 用的是参数,不是字面量 —— 配合上面的提前返回,
        # 到得了 POST 的只可能是 public / private
        payload = block[block.index("var payload = {"):server_call]
        self.assertIn("visibility: visibility", payload)
        self.assertNotIn('visibility: "local"', payload)

    def test_local_store_never_talks_to_the_network(self):
        for fn in ("localAdd", "localUpdate", "localRemove", "localList"):
            body = _block(self.store, f"function {fn}(")
            self.assertNotIn("fetch(", body, f"{fn} 不应触网")

    def test_quota_failure_is_surfaced_not_swallowed(self):
        self.assertIn("QuotaError", self.store)
        self.assertIn("本地存储已满", self.store)

    def test_draft_survives_the_oauth_round_trip(self):
        self.assertIn("saveDraft", self.store)
        self.assertIn("loginForDraft", self.auth)
        self.assertIn("maybeRestoreDraft", self.js)

    def test_an_edit_keeps_its_own_visibility_through_login(self):
        """编辑中的那条登录回来仍是用户选的那一档,仅本机不会被换成公开。"""
        draft = _block(self.js, "function draftForLogin()")
        self.assertIn('visibility: editing || pageComment ? draft.visibility :', draft)
        restore = _block(self.js, "function maybeRestoreDraft()")
        self.assertIn('visibility: resumeKind === "edit" || draft.scope === "page" ? draft.visibility : null,', restore)
        self.assertIn('if (resumeKind !== "edit") activeVis = draft.visibility || null;', restore)
        self.assertIn('if (editorDraft && editorDraft.kind === "edit") return editorDraft.visibility;',
                      _block(self.js, "function defaultVisibility()"))

    def test_token_never_stays_in_the_url(self):
        """一次性 code 换到 token 后立刻 replaceState 抹掉参数。"""
        block = _block(self.auth, "function consumeAuthCode()")
        self.assertIn("history.replaceState", block)
        self.assertIn("url.searchParams.delete(CODE_PARAM)", block)

    def test_session_is_a_bearer_token_not_a_cookie(self):
        self.assertIn('headers.Authorization = "Bearer " + opts.token', self.store)
        self.assertNotIn("credentials:", self.store)


class TestSharedPanelContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.mk = MKCONFIG.read_text(encoding="utf-8")

    def test_panel_is_mounted_on_body_top_level(self):
        self.assertIn("document.body.appendChild(panel)", self.js)
        self.assertIn("document.body.appendChild(toolbar)", self.js)

    def test_no_mutation_observer_rebuild(self):
        """换页后靠 document$ 重新加载与重锚,不写 MutationObserver 重建逻辑。"""
        self.assertNotIn("new MutationObserver", self.js)
        self.assertIn("document$.subscribe", self.js)

    def test_dock_narrowing_matches_the_chat_panel(self):
        self.assertIn("html.aipm-anno-mode--dock.aipm-anno-open .md-container", self.css)
        self.assertIn("margin-right: calc(var(--aipm-anno-w) + var(--aipm-anno-sbw))", self.css)

    def test_three_snap_points(self):
        for snap in ("peek", "half", "expanded"):
            self.assertIn(f'[data-snap="{snap}"]', self.css)

    def test_hook_is_registered_and_enabled(self):
        self.assertIn("- hooks/annotation.py", self.mk)
        self.assertIn("annotation:", self.mk)
        self.assertTrue(HOOK.exists(), "缺少构建期注入 hook")
        hook = HOOK.read_text(encoding="utf-8")
        for asset in (
            "annotation-store.js",
            "annotation-auth.js",
            "annotation.js",
            "annotation.css",
        ):
            self.assertIn(asset, hook)

    def test_script_load_order(self):
        """store → auth → panel:后一个在 IIFE 里直接读前一个的命名空间。"""
        hook = HOOK.read_text(encoding="utf-8")
        order = [
            hook.index("annotation-store.js"),
            hook.index("annotation-auth.js"),
            hook.index("annotation.js"),
        ]
        self.assertEqual(order, sorted(order), "注入顺序必须是 store → auth → panel")

    def test_reduced_motion(self):
        self.assertIn("@media (prefers-reduced-motion: reduce)", self.css)

    def test_no_innerHTML_with_server_content(self):
        """批注正文一律 textContent 渲染(存储的 token 在 localStorage,有 XSS 面)。"""
        self.assertIn("var bodyText = escapeText(anno.body);", self.js)
        self.assertIn("body.textContent = bodyText;", self.js)
        self.assertNotIn("innerHTML = anno.body", self.js)

    def test_block_ids_use_a_position_counter(self):
        """正文编号按文档顺序生成。"""
        block = _block(self.js, "function extractBlocks(")
        self.assertIn('var id = "b" + seq++;', block)
        self.assertNotIn('id: "b" + out.length', block)

    def test_list_renders_without_opening_the_panel(self):
        """高亮在页面打开时就该可见,不依赖面板是否打开。"""
        block = _block(self.js, "function onPageChange(")
        self.assertIn("ensureAnnotationsLoaded();", block)
        self.assertNotIn("if (open) ensureAnnotationsLoaded();", block)

    def test_scope_mine_is_filtered_to_private(self):
        """scope=mine 回的是本人全部(含公开),直接 concat 会把自己的公开批注显示两遍。"""
        self.assertIn('a.visibility === "private"', self.js)
        self.assertIn("privateList = mine.filter(", self.js)

    def test_orphans_are_not_listed_twice(self):
        """每条批注在统一列表中渲染一次，未定位标识由卡片展示。"""
        apply = _block(self.js, "function applyAll()")
        self.assertIn("orphanIds[anno.id] = true;", _block(apply, "if (range === null)"))
        self.assertEqual(apply.count("orphanIds[anno.id] = true;"), 1)
        render = _block(self.js, "function render()")
        self.assertIn("renderItem(anno, !!orphanIds[anno.id])", render)
        self.assertEqual(render.count("renderItem("), 1)

    def test_uploaded_local_copy_is_not_reanchored(self):
        """本地那条上传后不再重复渲染高亮(服务端那份负责),也不该变成孤儿。"""
        self.assertIn("store.serverIdOf(anno.id)", _block(self.js, "function isShadow("))
        block = _block(self.js, "function applyAll(")
        self.assertIn("if (isShadow(anno))", block)
        self.assertIn("continue;", block)

    def test_uploaded_local_copy_is_not_listed(self):
        """面板里只列服务端那份:本机那份留着,改回仅本机时原样复用。"""
        self.assertIn("!isShadow(anno)", _block(self.js, "function listed("))

    def test_fab_stays_reachable_while_annotation_panel_is_open(self):
        """批注面板开着时 FAB「询问助手」是切回 AI 面板的入口,不能被面板盖住。"""
        self.assertIn("html.aipm-anno-mode--dock.aipm-anno-open .aipm-chat__fab", self.css)
        self.assertIn("html.aipm-anno-mode--sheet.aipm-anno-open .aipm-chat__fab", self.css)

    def test_panel_buttons_keep_the_page_selection(self):
        """点面板里的按钮不该清掉正文选区(「重新锚定」正靠它)。"""
        self.assertIn('e.target.closest("button")', self.js)


class TestSmartHighlightBlockSources(unittest.TestCase):
    """issue #87:送去判分的块必须是「站内正文索引里找得到的文字」。

    前端按 DOM 抽块,抽到的未必都是页面正文 —— 主题模板塞进 article 的页脚版权行
    (partials/comments.html)就不在索引里(索引按 page.content 建),原文送去只会被
    服务端判为「不属于该页」。而服务端那条 400 会整批判死:改之前每一页都有一块
    验不过,首页的 hero 眉题更是第一块,用户看到的就是「智能高亮失败:块 b0 的文本
    不属于该页面(not_in_page)」。

    两侧各钉一条:前端把模板块挡在编号之后(保住 id→段落映射,服务端同页缓存按页面
    内容哈希共享),服务端逐块给结论、只丢验不过的块并降级,一块都验不过才 400。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.index_store_path = ROOT / "annotation-server" / "src" / "index-store.ts"
        cls.highlight_path = ROOT / "annotation-server" / "src" / "highlight" / "index.ts"

    def test_template_chrome_is_not_sent_as_a_block(self):
        block = _block(self.js, "function extractBlocks(")
        self.assertIn('el.closest(".page-copyright")', block)

    def test_chrome_filter_runs_after_numbering(self):
        """模板块要占一个编号但不送出:改编号会让别人缓存里的建议落到错段落。"""
        block = _block(self.js, "function extractBlocks(")
        numbered = block.index('var id = "b" + seq++;')
        skipped = block.index('el.closest(".page-copyright")')
        self.assertGreater(
            skipped, numbered, "模板文字的过滤必须在编号之后(与已高亮块同一条理由)"
        )

    def test_judging_sends_the_whole_page(self):
        """手工批注与智能批注可以在同一块正文内共存。"""
        block = _block(self.js, "function smartHighlight(")
        self.assertIn("var blocks = extractBlocks();", block)
        self.assertIn("requestSmartQuotes(blocks,", block)
        request = _block(self.js, "async function requestSmartQuotes(")
        self.assertIn("requestSmartBatches(blocks,", request)
        self.assertIn("if (!config.personal)", request)
        batches = _block(self.js, "async function requestSmartBatches(")
        self.assertIn("while (index < blocks.length)", batches)
        self.assertIn("blocks.slice(start, index)", batches)
        self.assertIn("headers: config.headers", block)
        self.assertIn("density: config.density", block)
        self.assertNotIn("mark.aipm-anno-mark", _block(self.js, "function extractBlocks("))

    def test_only_untouched_smart_suggestions_are_replaced(self):
        store = STORE_JS.read_text(encoding="utf-8")
        self.assertIn("!generatedSmart(a)", _block(store, "function replaceSmart("))
        generated = _block(store, "function generatedSmart(")
        for guard in ("a.updatedAt === a.createdAt", "!a.body", "!a.replies?.length", "!a.likedByMe", "!serverIdOf(a.id)"):
            self.assertIn(guard, generated)
        self.assertIn("store.smartExclusions(pagePath())", _block(self.js, "function freshSuggestions("))

    def test_cache_shares_graded_quotes_across_densities_for_one_article_and_model(self):
        service = self._server_source(self.highlight_path, "function highlightCacheKey(")
        key = _block(service, "function highlightCacheKey(")
        for field in ("contentHash", "req.blocks", "req.palette", "model?.cacheNamespace"):
            self.assertIn(field, key)
        self.assertNotIn("req.density", key)
        self.assertIn("s.importance >= minimumImportance[density]", _block(service, "function selectQuotes("))
        self.assertIn("options.density", _block(self.js, "function highlightSettings("))

    def _server_source(self, path, marker):
        """读子模块里服务端的源码;修复还没随 gitlink 同步进来时跳过。

        子模块 gitlink 由 Bump Submodules 工作流每 6h 从子模块 main 同步一次:
        在这条修复合入子模块 main 之前,这里读到的还是旧代码。跳过的理由必须写明,
        免得「测试绿了」被当成「服务端也有这条修复」。
        """
        if not path.exists():
            self.skipTest("annotation-server 子模块未检出")
        src = path.read_text(encoding="utf-8")
        if marker not in src:
            self.skipTest(f"{path.name} 尚未同步到含 {marker} 的 commit")
        return src

    def test_server_decodes_index_entities(self):
        """索引是构建期 html.escape 过的:不解码,含 < > & 引号 撇号的段落全验不过。"""
        src = self._server_source(self.index_store_path, "normalizeIndexText")
        block = _block(src, "export function normalizeIndexText(")
        self.assertIn("decodeEntities(", block)
        self.assertIn("stripIndexTags(", block)

    def test_server_drops_unverifiable_blocks_instead_of_rejecting_the_batch(self):
        index_store = self._server_source(self.index_store_path, "normalizeIndexText")
        block = _block(index_store, "export function verifyBlocks(")
        self.assertIn("accepted", block)
        self.assertIn("rejected", block)
        self.assertNotIn("reason: 'not_in_page' };", block)

        service = self._server_source(self.highlight_path, "async suggest(")
        self.assertIn("if (!accepted.length) return invalid('blocks_not_in_page'", service)
        self.assertIn("const degraded = [...rejected, ...skipped]", service)


class TestSmartbarNoticeScope(unittest.TestCase):
    """智能批注通知的模型名称、判定状态和页面范围。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    def test_source_line_uses_the_model_id(self):
        """通知使用服务端返回的模型名称。"""
        self.assertIn("function judgeLabel(payload)", self.js)
        block = _block(self.js, "function judgeLabel(payload)")
        self.assertIn("payload.model", block)
        self.assertNotIn('"Claude"', self.js)

    def test_head_wraps_instead_of_truncating(self):
        """标题行换行、不省略 —— 截掉尾巴的「来源」等于没写。"""
        block = _block(self.css, ".aipm-anno__smart-head {")
        self.assertNotIn("text-overflow: ellipsis", block)
        self.assertNotIn("white-space: nowrap", block)
        self.assertIn("min-width: 0", block, "可缩:不然会把关闭按钮顶出条子")

    def test_deliberate_skips_are_not_reported_as_undecided(self):
        """仅告知用户哪些正文未获得判定结果。"""
        deliberate = _block(self.js, "var DELIBERATE_SKIP = {")
        for reason in ("too_short", "code", "navigation", "duplicate", "not_worth"):
            self.assertIn(reason, deliberate, f"{reason} 是刻意跳过,不该计进未判定")
        for reason in ("not_in_page", "no_answer", "budget_exhausted"):
            self.assertNotIn(reason, deliberate, f"{reason} 是真失败,必须报出来")
        block = _block(self.js, "function renderSuggestions(payload, page, opts)")
        self.assertIn("DELIBERATE_SKIP[code]", block)
        self.assertIn("段没能判定", block)
        self.assertNotIn('" 段未判定"', self.js)

    def test_smartbar_follows_the_page(self):
        """换页后条子不能继续说上一页的事。"""
        page_change = _block(self.js, "function onPageChange(")
        self.assertIn("syncSmartbar();", page_change)
        sync = _block(self.js, "function syncSmartbar()")
        self.assertIn("suggestCache[page]", sync, "新页有缓存就直接摆出来")
        self.assertIn('setSmartbar("", "")', sync, "没有缓存就收起")

    def test_dismissal_is_per_page_and_beats_the_auto_restore(self):
        """用户亲手关掉的条子不许自动弹回来 —— 但「关掉」只对那一页作数。

        「换页时收起」与「用户点了叉」是同一个可见结果(条子不见了),得分两个状态
        记:前者换回来要能自动恢复,后者不能。第一版把它们混成一个 hidden 判断,
        结果是换页再回来时缓存好的结果也摆不出来了。
        """
        self.assertIn("var smartbarDismissed = null;", self.js)
        close = self.js[self.js.index("smartClose.addEventListener") :]
        close = close[: close.index("});")]
        self.assertIn("smartbarDismissed = pagePath();", close)
        sync = _block(self.js, "function syncSmartbar()")
        self.assertIn("if (smartbarDismissed === page) return;", sync)
        # 有新内容要显示时,「关过」的记号清掉
        self.assertIn("smartbarDismissed = null;", _block(self.js, "function setSmartbar(text, kind)"))
        self.assertIn(
            "smartbarDismissed = null;", _block(self.js, "function renderSuggestions(payload, page, opts)")
        )

    def test_cached_result_rebinds_block_ranges(self):
        """缓存里的 Range 指向上一份 DOM:按块 id 重绑,绑不上的块宁可丢掉。"""
        self.assertIn("function withLiveBlocks(payload)", self.js)
        block = _block(self.js, "function withLiveBlocks(payload)")
        self.assertIn("extractBlocks(true)", block, "已落过高亮的块也要取到(否则它会「不存在」)")
        self.assertIn("b.text === payload.blocks[index].text", block)
        self.assertIn("blocks: current ? live : []", block)
        render = _block(self.js, "function renderSuggestions(payload, page, opts)")
        self.assertIn("payload = withLiveBlocks(payload);", render)

    def test_smartbar_records_which_page_it_describes(self):
        self.assertIn("var smartbarPage = null;", self.js)
        block = _block(self.js, "function setSmartbar(text, kind)")
        self.assertIn("smartbarPage = pagePath();", block)
        self.assertIn("smartbarPage = null;", block)
        render = _block(self.js, "function renderSuggestions(payload, page, opts)")
        self.assertIn("smartbarPage = page || pagePath();", render)


@unittest.skipUnless(SERVER_ANNOTATIONS_TS.exists(), "annotation-server 子模块未检出")
class TestServerSideVisibilityRules(unittest.TestCase):
    """前后端同一条边界:服务端也不接受「仅本机」。"""

    def test_server_rejects_local_visibility(self):
        src = SERVER_ANNOTATIONS_TS.read_text(encoding="utf-8")
        block = _block(src, "export function normalizeVisibility(")
        self.assertIn("raw === 'public' || raw === 'private'", block)
        self.assertNotIn("local", block)


class TestUiReviewRound(unittest.TestCase):
    """第二轮验收(2026-09-21)定下的界面契约。

    这几条都是「改回去也照样能跑、但用户会立刻看出来」的那类,所以钉在源码上。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    def test_headings_are_not_highlight_candidates(self):
        """标题不再送判:单独成条时是一句没头没尾的标题(「产品设计要点」)。"""
        line = next(
            l for l in self.js.splitlines() if l.strip().startswith("var BLOCK_SELECTOR")
        )
        for tag in ("h2", "h3", "h4", "h5"):
            self.assertNotIn(tag, line, f"标题 {tag} 又混进候选块了")
        self.assertIn("p", line)
        self.assertIn("blockquote", line)

    def test_only_exact_fragments_are_used(self):
        block = _block(self.js, "function locateFragment(")
        for guard in ("block.text === s.quote", "s.prefix", "s.suffix", "if (at >= 0) return null;",
                      "rangeFromOffsets(nodes, start, end)", "!== s.quote"):
            self.assertIn(guard, block)
        self.assertIn("computeSelectors(s.range)", _block(self.js, "function applySmart("))
        self.assertNotIn("selectNodeContents", _block(self.js, "function extractBlocks("))

    def test_smart_highlight_is_a_two_state_toggle(self):
        """通知提供启用与撤销操作。"""
        self.assertNotIn("aipm-anno__smart-list", self.js)
        self.assertNotIn("aipm-anno__smart-item", self.css)
        block = _block(self.js, "function renderSuggestions(payload")
        self.assertIn("启用(", block)
        self.assertIn("撤销(", block)
        self.assertIn("smartAnnos()", block)

    def test_smart_batch_lands_as_local_only(self):
        """智能高亮落库只落到「仅本机」,且带 origin 标记以便整批撤销。"""
        block = _block(self.js, "function applySmart(")
        self.assertIn('origin: "smart"', block)
        self.assertIn('visibility: "local"', block)
        self.assertNotIn("/api/annotations", block)

    def test_duplicate_or_overlapping_fragments_are_skipped(self):
        block = _block(self.js, "function freshSuggestions(")
        self.assertIn("span.start < fragment.end && fragment.start < span.end", block)
        self.assertIn("!replacing.has(mark.dataset.annoId)", block)
        self.assertIn("store.replaceSmart(page, records)", _block(self.js, "function applySmart("))

    def test_panel_head_keeps_only_account_and_close(self):
        """智能高亮搬去了页头:面板页头这一串只剩账号与关闭(顺序即视觉顺序),
        账号是头一颗。"""
        head = self.js[
            self.js.index('class="aipm-anno__iconbtn aipm-anno__account"') :
            self.js.index('class="aipm-anno__iconbtn aipm-anno__close"')
        ]
        self.assertIn("用 GitHub 登录", head)
        self.assertNotIn("aipm-anno__smart", head)

    def test_composer_is_a_draft_card(self):
        """草稿在操作栏提供画法入口，引文同步显示当前样式。"""
        card = _block(self.js, "function buildEditor(")
        self.assertIn('"aipm-anno__draft"', card)
        self.assertIn("markerControl(null)", card)
        self.assertNotIn("swatchHtml()", card)
        self.assertNotIn("aipm-anno__badge", card)
        self.assertNotIn("avatarOf(", card)
        self.assertIn("opts.body = input.value", card)
        block = _block(self.js, "function syncComposer()")
        self.assertIn("els.draft.setAttribute(\"data-color\"", block)
        self.assertIn("els.ink.dataset.style = activeStyle", block)
        self.assertIn("els.marker.disabled = pending", block)

    def test_visibility_picker_starts_the_actions_row(self):
        """可见范围位于操作栏起点，未登录时选择公开或私有需要登录。"""
        card = _block(self.js, "function buildEditor(")
        self.assertLess(card.index("actions.appendChild(vis.root)"), card.index("aipm-anno__save"))
        picker = _block(self.js, "function buildVisPicker(")
        self.assertIn("aipm-anno__vismenu", picker)
        self.assertIn("list.innerHTML = visOptionsHtml();", picker)
        # 按钮上是当前范围的图标与名称,再加一颗箭头
        self.assertIn("aipm-anno__visicon", picker)
        self.assertIn("aipm-anno__vislabel", picker)
        self.assertIn("ICON.chevron", picker)
        handler = _block(self.js, 'nodes.vislist.addEventListener("click"')
        self.assertIn("loginForDraft(", handler)
        self.assertIn('vis === "public" || vis === "private"', handler)
        # 选择先记下来,登录往返带回的草稿才是用户选的那一档
        self.assertLess(handler.index("activeVis = vis"), handler.index("loginForDraft("))
        self.assertLess(handler.index("editorDraft.visibility = vis"), handler.index("loginForDraft("))

    def test_the_logged_out_explainer_is_gone(self):
        """用户点名删掉的那行提示不许回来。"""
        self.assertNotIn("只会存在这台设备上", self.js)
        self.assertNotIn("用 GitHub 登录后可以保存为公开或私有", self.js)


class TestUiRoundThree(unittest.TestCase):
    """可见范围筛选、全页评论、卡片一致性和内联编辑卡。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.store = STORE_JS.read_text(encoding="utf-8")

    def test_filter_offers_all_and_each_visibility(self):
        """筛选菜单提供全部、公开、私有和仅本机。"""
        start = self.js.index('class="aipm-anno__filter"')
        menu = self.js[start:self.js.index("</select>", start)]
        self.assertIn('<option value="all">全部</option>', menu)
        self.assertIn("VIS_OPTIONS.map(", menu)
        self.assertIn("v.id", menu)
        self.assertIn("v.label", menu)
        self.assertIn('panel.querySelector(".aipm-anno__filter select")', self.js)

    def test_filter_defaults_and_membership_are_mode_specific(self):
        """批注列表与评论列表各自默认展示全部记录。"""
        self.assertIn('var filters = { annotations: "all", comments: "all" }', self.js)
        match = _block(self.js, "function matchesFilter(")
        self.assertIn('filters[panelMode] === "all" || filters[panelMode] === groupOf(anno)', match)
        group = _block(self.js, "function groupOf(")
        self.assertIn('if (isLocal(anno)) return "local"', group)
        self.assertIn('anno.visibility === "private" ? "private" : "public"', group)

    def test_position_key_falls_back_in_three_steps(self):
        apply = _block(self.js, "function applyAll()")
        self.assertIn("offsetOf(nodes, range.startContainer, range.startOffset)", apply)
        self.assertIn("offsetOf(nodes, range.endContainer, range.endOffset)", apply)
        self.assertLess(apply.index("positions.set(anno.id, { start: start, end: end,"),
                        apply.index("markRange(range, anno, nodes)"))
        block = _block(self.js, "function positionKey(")
        self.assertIn("positions.get(anno.id)", block)
        self.assertLess(block.index("return position.start"), block.index('"TextPositionSelector"'))
        self.assertLess(block.index("return sels[i].start"), block.index("return Infinity"))

    def test_orphans_sort_after_located_annotations(self):
        """定位失败的批注统一排在已定位的批注之后。"""
        compare = _block(self.js, "function byPosition(")
        self.assertIn("!!orphanIds[a.id] !== !!orphanIds[b.id]", compare)
        self.assertLess(compare.index("return orphanIds[a.id] ? 1 : -1"),
                        compare.index("return positionKey(a) - positionKey(b)"))
        self.assertIn("orphanIds = {};", _block(self.js, "function applyAll()"))

    def test_list_is_sorted_by_document_position(self):
        """批注按正文位置排;评论另有一套排序比较器(见 TestUiRoundFour)。"""
        block = _block(self.js, "function render()")
        self.assertIn('var inComments = panelMode === "comments"', block)
        self.assertIn("items.sort(inComments ? commentComparator(store.prefs().commentSort) : byPosition)", block)

    # ---- 全页评论 ----

    def test_page_comments_are_never_orphans(self):
        """全页评论本来就没有位置,画不出高亮也不该被打成「未在正文中定位」。"""
        block = _block(self.js, "function applyAll()")
        self.assertIn("isPageComment(anno)", block)
        self.assertIn("continue;", block)

    def test_page_comment_target_carries_the_scope_flag(self):
        self.assertIn('scope: "page"', _block(self.js, "function submitAnnotation("))

    def test_title_toggles_between_annotations_and_comments(self):
        block = _block(self.js, "function syncMode()")
        self.assertIn('"评论"', block)
        self.assertIn('"批注"', block)
        # 智能高亮按钮不在面板里了,不随模式显隐;它那条回执按页走,也不跟着模式收
        self.assertNotIn("aipm-anno__smart", block)
        self.assertNotIn("setSmartbar", block)

    def test_smart_button_is_not_hidden_by_the_panel_mode(self):
        """按钮站在面板外面,显隐就不该再跟着面板里的模式走 —— 面板关着的时候用户
        看不见当前是哪一份列表,一颗「有时在、有时不在」的页头按钮就是没来由的
        闪烁。所以它一直可见,点击时把面板叫出来、回执摆在智能高亮条上。"""
        block = _block(self.js, "function smartHighlight(")
        self.assertIn("revealPanel()", block)
        self.assertNotIn("smartBtn.hidden", self.js)
        # 面板里的 iconbtn 不再有需要 [hidden] 收回的那一颗,规则随之删掉
        self.assertNotIn(".aipm-anno__iconbtn[hidden]", self.css)

    def test_the_regeneration_leaves_the_list_alone(self):
        """判的是正文,面板里当前是「批注」还是「评论」与它无关 —— 回执(智能高亮条
        与「启用 / 撤销」操作)长在面板里、不跟着列表换。所以判分这一条路
        不切列表:站长在评论那一份里点页头那颗图标,判完之后人还在评论里。"""
        block = _block(self.js, "function smartHighlight(")
        self.assertNotIn("panelMode", _strip_comments(block))
        # 切列表只此两处:标题那颗胶囊与划词落批注;判分这一条路不在其中
        self.assertNotIn("togglePanelMode()", block)

    def test_comment_mode_still_offers_the_selection_toolbar(self):
        """在评论视图里划词也要出悬浮窗(第三轮验收第 6 条),而且落了批注要切回
        批注视图 —— 否则新卡片落在一个只列整页评论的列表里,看起来像没反应。"""
        handler = self.js[self.js.index('document.addEventListener("selectionchange"') :]
        handler = handler[: handler.index("toolbar.addEventListener")]
        self.assertNotIn('panelMode === "comments"', handler)
        # 切视图那句抽成了 showInAnnotations():划词落高亮(不写字)那条路也要切,
        # 两个入口共用一份,不再是 startCreate 里的私有动作。
        helper = _block(self.js, "function showInAnnotations()")
        self.assertIn('panelMode = "annotations"', helper)
        self.assertIn("showInAnnotations()", _block(self.js, "function startCreate()"))
        self.assertIn("showInAnnotations()", _block(self.js, "function quickHighlight()"))

    def test_comment_mode_has_a_persistent_textarea(self):
        box = _block(self.js, "function buildCommentBox(")
        self.assertIn('box.input.addEventListener("focus"', box)
        self.assertIn('box.form.classList.add("aipm-anno__publish", "rr-block")', box)
        self.assertIn('box.form.prepend(avatarOf(me, "/account/#profile"))', _block(self.js, "function syncCommentBox()"))
        self.assertIn('if (!box.save.disabled) box.form.requestSubmit(box.save)', box)

    # ---- 卡片:四个操作各归其位 ----

    def test_card_actions_are_positioned_not_listed(self):
        """批注操作区包含改色按钮和编辑、删除菜单。"""
        item = _block(self.js, "function renderItem(anno, isOrphan)")
        self.assertIn("if (canEdit(anno)) acts.prepend(markerControl(anno))", item)
        marker = _block(self.js, "function markerControl(")
        self.assertIn("aipm-anno__dotwrap", marker)
        self.assertIn('dot.type = "button"', marker)
        self.assertIn("ICON.marker", marker)
        self.assertIn("itemActions(anno)", item)
        self.assertIn("headTools(anno)", _block(self.js, "function itemActions("))
        self.assertIn("cardTools(anno)", _block(self.js, "function headTools("))
        tools = _block(self.js, "function cardTools(")
        # 断言的是「两颗带 data-action 的图标按钮」,不锁具体的类名
        self.assertIn('"edit"', tools)
        self.assertIn('"delete"', tools)
        self.assertIn("ICON.edit", tools)
        self.assertIn("startEdit(anno)", tools)
        self.assertIn("removeAnnotation(anno)", tools)
        for gone in ('actionButton("改色"', 'actionButton("删除"', 'actionButton("编辑"'):
            self.assertNotIn(gone, item)
            self.assertNotIn(gone, tools)

    def test_head_tools_sit_tight_at_the_right_end(self):
        """右端那排图标挨在一起,把顶栏宽度让给名字与可见范围。"""
        head = _block(self.js, "function headTools(")
        order = [head.index(call) for call in ("askButton(anno)", "cardReplyButton(anno)", "cardTools(anno)")]
        self.assertEqual(order, sorted(order))
        rule = _block(self.css, ".aipm-anno__headtools {")
        self.assertIn("margin-inline-start: auto;", rule)
        self.assertIn("flex: none;", rule)

    def test_recolour_goes_through_the_dot_popover(self):
        self.assertIn("function togglePop(", self.js)
        pop = _block(self.js, "function togglePop(")
        self.assertIn("styleHtml()", pop)
        self.assertIn("swatchHtml()", pop)
        self.assertIn("patchAnnotation(anno, { color: color })", pop)
        self.assertIn("patchAnnotation(anno, { style: style })", pop)
        self.assertIn("syncComposer()", pop)
        self.assertIn("closePop()", _block(self.js, "function render()"))

    def test_body_less_cards_show_only_the_quote(self):
        item = _block(self.js, "function renderItem(anno, isOrphan)")
        self.assertIn("if (bodyText) {", item)
        self.assertNotIn("(只有高亮,没有文字)", self.js)

    # ---- 内联编辑卡 ----

    def test_annotation_editor_is_produced_by_render(self):
        """划词批注按正文位置插入列表。"""
        self.assertIn("materializeEditor()", _block(self.js, "function render()"))
        shell = self.js[: self.js.index("function render()")]
        self.assertNotIn("aipm-anno__composer", shell)
        self.assertNotIn("aipm-anno__input", shell)

    def test_edit_happens_in_place(self):
        item = _block(self.js, "function renderItem(anno, isOrphan)")
        self.assertIn('editorDraft.kind === "edit"', item)

    def test_create_editor_is_sorted_like_a_card(self):
        """新建的批注卡落在它选中那段文字的位置上,而不是钉在面板底部。"""
        self.assertIn("positionKey({", _block(self.js, "function draftKey()"))
        self.assertIn("positionKey({", _block(self.js, "function draftKey()"))

    def test_edit_can_change_visibility(self):
        """服务端批注的可见性可以就地改;本机批注改成公开/私有就是「连这次编辑
        一起上传」,不能只上传旧正文。"""
        block = _block(self.js, "function submitEditor()")
        self.assertIn("patch.visibility", block)
        self.assertIn("uploadLocal(", block)

    def test_a_draft_remembers_what_it_was_editing(self):
        """编辑到一半去登录,回来要接着编那一条 —— 当成新建的话草稿没有选区,
        用户只会撞上「先在正文里选中一段话」。"""
        draft = _block(self.js, "function draftForLogin()")
        self.assertIn("resumeId:", draft)
        self.assertIn("resumeKind:", draft)
        restore = _block(self.js, "function maybeRestoreDraft()")
        self.assertIn("draft.resumeId", restore)

    def test_reply_editor_belongs_to_its_card(self):
        editor = _block(self.js, "function appendReplyEditor(card, anno)")
        self.assertIn('editorDraft.kind !== "reply"', editor)
        self.assertIn("editorDraft.annoId !== anno.id", editor)
        self.assertIn("materializeEditor()", editor)

    # ---- 账号 ----

    def test_account_icon_switches_with_login_state(self):
        block = _block(self.js, "function syncAccountButton()")
        self.assertIn("ICON.login", block)
        self.assertIn("aipm-anno__avatar", block)
        # avatarUrl 是可选字段,缺了要退回登录名首字母
        self.assertIn("avatarUrl", block)
        self.assertIn("avatar--letter", block)

    # ---- 移动端 ----

    def test_mobile_opens_the_editor_at_the_tallest_snap(self):
        """手机上一划词就要写字,抽屉不能停在 peek 那一条上。"""
        self.assertIn('setSnap("expanded"', _block(self.js, "function beginEditor("))

    def test_peek_height_follows_the_inline_editor(self):
        """编辑卡搬进列表之后,peek 不能再量那条已经不存在的底部输入区。"""
        block = _block(self.js, "function refreshPeek()")
        self.assertIn("els.composer ||", block)
        self.assertNotIn("els.composer.offsetHeight", block)

    def test_compact_does_not_fade_the_editor(self):
        self.assertIn(
            ".aipm-anno.is-compact .aipm-anno__list > *:not(.aipm-anno__composer)",
            self.css,
        )

    # ---- 样式 ----

    def test_card_is_a_positioning_context(self):
        cards = _block(self.css, ".aipm-anno__item,\n.aipm-anno__draft {")
        self.assertIn("position: relative;", cards)
        self.assertIn("border: 1px solid", cards)
        self.assertIn("margin-bottom:", cards)
        comment = _block(self.css, ".aipm-anno__comment {")
        self.assertIn("position: relative;", comment)
        self.assertIn("border-bottom: 1px solid", comment)

class TestUiRoundFour(unittest.TestCase):
    """列表筛选、三类画法、悬浮窗、评论排序、回复权限和点赞。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.store = STORE_JS.read_text(encoding="utf-8")

    def test_unified_list_filters_before_sorting(self):
        """统一列表先筛选记录和模式，再对符合可见范围的内容排序。"""
        block = _block(self.js, "function render()")
        sequence = ("publicList.concat(privateList).concat(localList)", ".filter(listed)",
                    ".filter(inMode)", ".filter(matchesFilter)", ".filter(inPassage)",
                    "items.sort(", "items.forEach(")
        positions = [block.index(step) for step in sequence]
        self.assertEqual(positions, sorted(positions))
        self.assertEqual(block.count("items.sort("), 1)

    def test_filter_change_updates_the_active_mode(self):
        change = _block(self.js, 'els.filter.addEventListener("change"')
        self.assertIn("filters[panelMode] = els.filter.value", change)
        self.assertIn('if (panelMode === "annotations") applyAll()', change)
        self.assertIn("render()", change)
        self.assertIn("els.filter.value = filters[panelMode]", self.js)
        self.assertIn('els.filter.setAttribute("aria-label", "筛选" + label)', _block(self.js, "function syncMode()"))

    def test_same_sentence_uses_overlapping_document_positions(self):
        """同句批注按正文位置相交判定，其他位置的相同文本独立显示。"""
        sentence = _block(self.js, "function sentenceAt(")
        self.assertIn('granularity: "sentence"', self.js)
        self.assertIn("sentences.segment(text).containing(at)", sentence)
        self.assertIn("base + sentence.index", sentence)
        self.assertIn("start + sentence.segment.length", sentence)
        scope = _block(self.js, "function inPassage(")
        self.assertIn('!passage || panelMode === "comments" || anno.id === passage.id', scope)
        self.assertIn("positions.get(anno.id)", scope)
        self.assertIn("pos.start < passage.end && pos.end > passage.start", scope)

    def test_mark_opens_passage_and_return_keeps_visibility_selection(self):
        self.assertIn('document.addEventListener("click", openPassage)', self.js)
        self.assertIn('document.addEventListener("keydown", openPassage)', self.js)
        action = _block(self.js, "function openPassage(")
        self.assertIn("mark.tabIndex < 0", action)
        self.assertIn('e.key !== "Enter" && e.key !== " "', action)
        self.assertIn("passage = sentenceAt(mark, e)", action)
        restore = _block(self.js, 'els.allPassages.addEventListener("click"')
        self.assertLess(restore.index("passage = null"), restore.index("render()"))
        self.assertNotIn("filters[", restore)
        self.assertIn("els.filter.focus(", restore)

    def test_private_empty_state_offers_login(self):
        """未登录时，私有范围的空列表提供登录入口。"""
        empty = _block(self.js, "function emptyState(")
        self.assertIn('=== "private" && !auth.isLoggedIn()', empty)
        self.assertIn('addEventListener("click", openAccount)', empty)
        self.assertIn("if (!items.length && !pending) els.list.appendChild(emptyState())",
                      _block(self.js, "function render()"))

    # ---- 三类画法 ----

    def test_three_styles_are_offered_as_icons(self):
        styles = self.js[self.js.index("var STYLES = [") : self.js.index("var COMMENT_SORTS")]
        for sid in ("underline", "highlight", "both"):
            self.assertIn(f'id: "{sid}"', styles)
        self.assertIn("icon:", styles)
        # 图标按钮,不是文字按钮
        builder = _block(self.js, "function styleHtml()")
        self.assertIn("st.icon", builder)
        self.assertIn("aipm-anno__tb-style", builder)
        self.assertIn('aria-label="', builder)
        # 按钮正面是图标,文字只进 title / aria-label
        self.assertIn("st.icon +", builder)
        self.assertIn('"</button>"', builder)

    def test_annotation_filter_hides_ink_and_keeps_text_readable(self):
        """筛选时同步隐藏正文的底色和下划线，保留正文与排版。"""
        mark = _block(self.js, "function markRange(")
        self.assertIn('setAttribute("data-group", groupOf(anno))', mark)
        sync = _block(self.js, "function syncGroupVisibility(")
        self.assertIn('cl.toggle("aipm-anno-hide-" + g, off)', sync)
        self.assertIn('filters.annotations !== "all" && filters.annotations !== g', sync)
        self.assertIn('document.querySelectorAll', sync)
        render = _block(self.js, "function render()")
        self.assertIn("syncGroupVisibility();", render)
        for group in ("public", "private", "local"):
            rule = _block(
                self.css,
                f'.aipm-anno-hide-{group} .aipm-anno-mark[data-group="{group}"]',
            )
            self.assertEqual(_decl(rule, "background"), "transparent")
            self.assertEqual(_decl(rule, "border-bottom-color"), "transparent")
            self.assertNotIn("display", rule)
            self.assertNotIn("visibility", rule)

    def test_hidden_highlights_leave_the_tab_order(self):
        """收走的那几条也不再留在 Tab 序列里:看不见的东西被键盘停在上面,焦点环会
        凭空画在一段没有任何标记的文字上。aria-label 不能撤 —— 打成 aria-hidden 会
        把那段正文一起读没了。"""
        sync = _block(self.js, "function syncGroupVisibility(")
        self.assertIn('setAttribute("tabindex", off ? "-1" : "0")', sync)
        self.assertNotIn("aria-hidden", _strip_comments(sync))

    def test_count_and_sort_controls_follow_the_filter(self):
        """计数、排序和折叠入口根据筛选后的评论更新。"""
        block = _block(self.js, "function render(")
        self.assertLess(block.index(".filter(matchesFilter)"), block.index("els.count.textContent"))
        self.assertIn("items.length ? String(items.length)", block)
        self.assertIn('panelMode === "comments" && items.length > 0', block)
        self.assertIn("els.filters.appendChild(sortRow(items.some(repliesOf)))", block)
        self.assertIn("if (!hasReplies) return row", _block(self.js, "function sortRow("))

    def test_comment_filter_leaves_page_highlights_alone(self):
        """正文标记始终按批注视图的筛选条件显示。"""
        sync = _strip_comments(_block(self.js, "function syncGroupVisibility("))
        self.assertIn("filters.annotations", sync)
        self.assertNotIn("filters.comments", sync)
        self.assertNotIn("panelMode", sync)

    def test_store_owns_the_style_whitelist(self):
        self.assertIn('ANNO_STYLES = ["underline", "highlight", "both"]', self.store)
        self.assertIn('DEFAULT_STYLE = "highlight"', self.store)

    def test_unknown_style_falls_back(self):
        fn = _block(self.js, "function styleOf(")
        self.assertIn("store.ANNO_STYLES.indexOf(st)", fn)

    def test_marks_carry_the_style(self):
        mark = _block(self.js, "function markRange(")
        self.assertIn('mark.setAttribute("data-style", styleOf(anno))', mark)
        for style in ("underline", "highlight", "both"):
            self.assertIn(f'[data-style="{style}"]', self.css)
        # 墨色与底色两个变量,画法决定用哪个
        self.assertIn("--aipm-mark-wash", self.css)
        self.assertIn("--aipm-mark-ink", self.css)

    def test_other_readers_public_annotations_share_one_underline(self):
        """他人的公开批注使用同一套淡下划线，自己的批注保留颜色和画法。"""
        self.assertIn('anno.visibility === "public" && !canEdit(anno)', _block(self.js, "function isReaderMark("))
        style = _block(self.js, "function styleOf(")
        self.assertIn('if (isReaderMark(anno)) return "underline"', style)
        self.assertIn("anno.style", style)
        self.assertIn('isReaderMark(anno) ? "reader" : anno.color || store.DEFAULT_COLOR',
                      _block(self.js, "function markColor("))
        self.assertIn('mark.setAttribute("data-color", markColor(anno))', _block(self.js, "function markRange("))
        self.assertIn("var color = markColor(anno)", _block(self.js, "function renderItem("))
        reader = _block(self.css, '.aipm-anno-mark[data-color="reader"],\n.aipm-anno__item[data-color="reader"] {')
        self.assertIn("--aipm-mark-ink: color-mix(", reader)
        self.assertIn("transparent", reader)

    def test_matching_marks_have_priority_then_own_marks(self):
        priority = _block(self.js, "function markPriority(")
        self.assertIn('filters.annotations !== "all" && filters.annotations !== groupOf(anno)', priority)
        self.assertIn("(hidden ? 2 : 0) + (isReaderMark(anno) ? 1 : 0)", priority)
        self.assertIn("return markPriority(a) - markPriority(b)", _block(self.js, "function applyAll()"))

    # ---- 悬浮窗 ----

    def test_toolbar_keeps_styles_and_colours_in_the_draw_palette(self):
        """工具条首行显示四个操作，划线菜单包含画法与颜色。"""
        bar = self.js[self.js.index("toolbar.innerHTML =") :]
        bar = bar[: bar.index("document.body.appendChild(toolbar)")]
        sequence = ("aipm-anno__tb-draw", "aipm-anno__tb-annotate", "aipm-anno__tb-ask",
                    "aipm-anno__tb-cancel", 'class="aipm-anno__tb-palette" hidden',
                    "styleHtml()", "swatchHtml()")
        order = [bar.index(step) for step in sequence]
        self.assertEqual(order, sorted(order))
        self.assertIn('aria-expanded="false" aria-controls="aipm-anno-palette"', bar)

    def test_toolbar_drops_the_visibility_chips(self):
        """可见范围不在这条悬浮窗上问了 —— 划词挑颜色是「把这段划出来」,
        犯不着每次先答一遍给谁看。那个选择留在编辑卡的菜单里。"""
        self.assertNotIn("visChipsHtml", self.js)
        self.assertNotIn("aipm-anno__tb-vis", self.js)
        self.assertNotIn("aipm-anno__tb-vis", self.css)
        bar = self.js[self.js.index("toolbar.innerHTML =") :]
        bar = bar[: bar.index("document.body.appendChild(toolbar)")]
        for vis in ("公开", "私有", "仅本机"):
            self.assertNotIn(vis, bar)

    def test_toolbar_actions_have_visible_labels(self):
        bar = self.js[self.js.index("toolbar.innerHTML =") :]
        bar = bar[: bar.index("document.body.appendChild(toolbar)")]
        for label in ("划线", "写批注", "问助手", "取消"):
            self.assertIn(label + "</button>", bar)

    def test_palette_changes_the_same_highlight(self):
        handler = _block(self.js, 'toolbar.addEventListener("click"')
        self.assertIn("quickHighlight()", _block(handler, "if (drawButton.contains(e.target))"))
        self.assertEqual(handler.count("quickHighlight()"), 1)
        self.assertIn("store.setLastColor(activeColor)", handler)
        self.assertIn("updateHighlight({ color: activeColor })", handler)
        self.assertIn("updateHighlight({ style: activeStyle })", handler)
        update = _block(self.js, "function updateHighlight(")
        self.assertIn("selection.highlight.then(", update)
        self.assertIn("patchAnnotation(anno, patch)", update)

    def test_draw_immediately_creates_or_removes_one_empty_annotation(self):
        fn = _block(self.js, "function quickHighlight()")
        self.assertIn('submitAnnotation(selection.selectors, "", visibility, false,', fn)
        self.assertIn('setPalette(true, false)', fn)
        self.assertIn("removeAnnotation(anno)", _block(fn, "if (selection.highlight)"))
        guard = _block(self.js, "function editableHighlight(")
        for check in ("!canEdit(anno)", "isShadow(anno)", "anno.body", "repliesOf(anno)",
                      'anno.origin === "smart"', "isPageComment(anno)"):
            self.assertIn(check, guard)
        self.assertNotIn("beginEditor", fn)
        self.assertNotIn("openPanel", fn)
        for vis in ("public", "private", "local"):
            self.assertNotIn(f'data-vis="{vis}"', fn)

    def test_only_the_pen_opens_the_editor(self):
        """写字这件事只有笔那条路要。"""
        handler = self.js[self.js.index('toolbar.addEventListener("click"') :]
        handler = handler[: handler.index("\n  /*")]
        pen = handler[handler.index("aipm-anno__tb-annotate") :]
        self.assertIn("startCreate()", pen)
        self.assertIn("beginEditor", _block(self.js, "function startCreate()"))

    def test_quick_highlight_stays_quiet_when_it_works(self):
        """落上了就是落上了,不再弹一条「已高亮 · 仅本机」:高亮当场画在正文里,
        看得见,那句话只是把视线从被划的那段拉到屏幕底下去。
        页面上的 toast 留着给**失败**用 —— 面板没开的时候,面板里那两条提示条
        都够不着,没有它「没划上」会看起来像「划上了」。"""
        self.assertNotIn("flash(", _block(self.js, "function quickHighlight()"))
        self.assertNotIn("VIS_SHORT", self.js, "短标签只剩道贺那句话在用,一并删掉")
        self.assertIn("aipm-anno__toast", self.css)
        self.assertIn("aipm-anno__toast", self.js)
        fn = _block(self.js, "function flash(")
        self.assertIn("toast.hidden = false", fn)
        self.assertIn("setTimeout", fn)
        self.assertIn("flash(text", _block(self.js, "function setHint("))

    # ---- 新卡落位 ----

    def test_new_card_lands_where_its_text_is(self):
        block = _block(self.js, "function render()")
        self.assertIn("draftRank", block)
        self.assertIn("draftRank <= positionKey(anno)", block)

    def test_new_comment_editor_precedes_the_scrollable_list(self):
        sync = _block(self.js, "function syncCommentBox()")
        self.assertIn('if (panelMode !== "comments")', sync)
        self.assertIn("if (!box.form.isConnected) panel.insertBefore(box.form, els.list)", sync)
        self.assertIn("box.actions.remove()", sync)
        self.assertIn("syncCommentBox()", _block(self.js, "function render()"))
        self.assertIn("flex: none", _block(self.css, ".aipm-anno__publish {"))

    # ---- 评论排序 ----

    def test_comment_sort_has_two_modes(self):
        """「热度 / 最新发布 / 最多回复」收成「最热 / 最新」两颗 —— 「最多回复」
        并进「最热」,因为热度本来就是点赞 + 回复。"""
        sorts = self.js[
            self.js.index("var COMMENT_SORTS = [") : self.js.index("function isPageComment(")
        ]
        self.assertIn('{ id: "hot", label: "最热" }', sorts)
        self.assertIn('{ id: "newest", label: "最新" }', sorts)
        self.assertNotIn("mostReplies", sorts)
        self.assertIn('COMMENT_SORTS = ["hot", "newest"]', self.store)
        self.assertNotIn("mostReplies", self.store)

    def test_sort_row_carries_no_label(self):
        """「排序」这个提示语按验收意见去掉 —— 芯片自己写着「最热 / 最新」,
        语义交给 radiogroup 的 aria-label。"""
        row = _block(self.js, "function sortRow(")
        self.assertNotIn("aipm-anno__sort-label", row)
        self.assertIn('setAttribute("aria-label", "评论排序")', row)
        self.assertNotIn("aipm-anno__sort-label", self.css)

    def test_most_replies_is_folded_into_hot(self):
        """两颗芯片背后只有两条分支:最新按时间,最热按热度。"""
        fn = _block(self.js, "function commentComparator(sort)")
        self.assertIn('sort === "newest"', fn)
        self.assertIn("hotOf(b) - hotOf(a)", fn)
        self.assertNotIn("mostReplies", fn)

    def test_hot_is_likes_plus_replies(self):
        self.assertIn("(anno.likeCount || 0) + repliesOf(anno)", _block(self.js, "function hotOf("))

    def test_sort_is_persisted_and_switchable(self):
        row = _block(self.js, "function sortRow(")
        self.assertIn('store.setPrefs({ commentSort: s.id })', row)
        self.assertIn("is-active", row)
        # 批注不参与评论排序
        self.assertIn("commentComparator(store.prefs().commentSort) : byPosition", _block(self.js, "function render()"))

    # ---- 回复 ----

    def test_reply_box_is_not_a_draft_card(self):
        """回复框与新批注卡故意不同形:不要颜色、画法、可见范围那些「批注自己的」控件。"""
        box = _block(self.js, "function buildReplyEditor(")
        self.assertIn("aipm-anno__replybox", box)
        self.assertNotIn("aipm-anno__draft", box)
        self.assertNotIn("swatchHtml()", box)
        self.assertNotIn("buildVisPicker()", box)
        self.assertIn('save.textContent = "回复"', box)

    def test_reply_to_a_reply_carries_parent_id(self):
        start = _block(self.js, "function startReply(anno, reply)")
        self.assertIn("parentId: reply ? reply.id : null", start)
        self.assertIn('placeholder: "回复 " + who + "…"', start)

    def test_replies_go_through_the_reply_endpoint(self):
        """回复**不能**走 PATCH 的整数组 replies —— 那条是「仅作者」的,
        而回复的定义就是别人回你。"""
        fn = _block(self.js, "function postReply(")
        self.assertIn('"/replies"', fn)
        self.assertIn('method: "POST"', fn)
        self.assertNotIn("patchAnnotation(", fn)

    def test_logged_out_can_only_touch_local(self):
        """未登录只能在本机批注与回复:服务端那两条路都要记名。"""
        can = _block(self.js, "function canReply(")
        self.assertIn("if (isLocal(anno)) return true", can)
        self.assertIn("auth.isLoggedIn()", can)
        self.assertIn("登录后回复", _block(self.js, "function cardReplyButton(anno)"))

    def test_reply_deletion_respects_authorship(self):
        can = _block(self.js, "function canDeleteReply(")
        self.assertIn("reply.author.githubId === me.githubId", can)
        self.assertIn("canEdit(anno)", can)
        fn = _block(self.js, "function removeReply(")
        self.assertIn("/replies/", fn)
        self.assertIn('method: "DELETE"', fn)

    # ---- 点赞 ----

    def test_like_button_on_all_annotations(self):
        acts = _block(self.js, "function itemActions(anno)")
        self.assertIn("acts.appendChild(likeButton(anno))", acts)
        self.assertNotIn("if (!isLocal(anno)) acts.appendChild(likeButton(anno))", acts)
        btn = _block(self.js, "function likeButton(")
        self.assertIn("ICON.heart", btn)
        self.assertIn("ICON.heartOutline", btn)
        self.assertIn("likeCount", btn)

    def test_server_liking_needs_login(self):
        fn = _block(self.js, "function toggleLike(")
        self.assertIn("auth.login(location.href)", fn)
        self.assertIn('!isLocal(anno) &&', fn)
        self.assertIn('store.setLike(anno, !liked,', fn)
        # 就地更新,不整页重拉(点赞是高频轻动作,重拉会把列表滚回顶部)
        self.assertIn("anno.likeCount = res.body.annotation.likeCount", fn)

    # ---- 发出去的形状 ----

    def test_style_and_colour_are_sent_on_create(self):
        fn = _block(self.js, "function submitAnnotation(")
        self.assertIn("style: annoStyle", fn)
        self.assertIn("color: annoColor", fn)
        # 不给就按当前选中的那一对归一(见 colorOf / styleIdOf),给了就用给的
        self.assertIn("return activeColor;", _block(self.js, "function colorOf(id)"))
        self.assertIn(": activeStyle;", _block(self.js, "function styleIdOf(id)"))

    def test_style_and_colour_are_patched_together(self):
        fn = _block(self.js, "function submitEditor()")
        self.assertIn("var patch = { body: body, color: activeColor, style: activeStyle };", fn)
        self.assertIn("patchAnnotation(target, patch)", fn)
        self.assertIn("store.localUpdate(target.page, target.id, patch)", fn)

class TestUiRoundFive(unittest.TestCase):
    """第五轮验收:页头收拢到右侧 / 评论卡另起一套 / 评论编辑卡落在入口按钮上。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    # ---- 页头:账号与关闭贴右边 ----

    def test_head_actions_are_pushed_right_as_one_group(self):
        """两颗图标按钮各给一个 margin-left:auto 的话,富余空间会被**平摊**成两段
        —— 账号就飘到中间去了。auto 只能落在这一串的第一颗身上。

        头一颗曾经是智能高亮,还配着一条「它 [hidden] 时把 auto 交接给账号」的相邻
        兄弟规则;那颗按钮搬去页头之后,这一串固定是账号 → 关闭,交接规则也就没有
        存在的理由。"""
        head = self.css[self.css.index(".aipm-anno__head .aipm-anno__account {") :]
        head = head[: head.index(".aipm-anno__iconbtn {")]
        self.assertIn("margin-left: auto", head)
        # 账号与关闭自己**不**再各要一份,这一串里也不再提智能高亮
        self.assertNotIn(".aipm-anno__head .aipm-anno__close {", head)
        self.assertNotIn(".aipm-anno__head .aipm-anno__smart", self.css)
        # 顺序即视觉顺序:账号 → 关闭
        panel = self.js[self.js.index("var panel = document.createElement(\"div\");") :]
        panel = panel[: panel.index("document.body.appendChild(panel)")]
        order = [panel.index("aipm-anno__account"), panel.index("aipm-anno__close")]
        self.assertEqual(order, sorted(order))

    # ---- 评论卡:另起一套骨架 ----

    def test_comment_card_does_not_reuse_the_annotation_skeleton(self):
        """评论保留作者和时间，使用独立的正文样式。"""
        item = _block(self.js, "function renderCommentItem(anno)")
        self.assertIn("aipm-anno__comment", item)
        for gone in ("aipm-anno__dotwrap", "aipm-anno__item-quote", "aipm-anno__item-body", "data-color"):
            self.assertNotIn(gone, item)
        # 它自己的骨架在 CSS 里另起一块,不复用 .aipm-anno__item 的规则
        self.assertIn(".aipm-anno__comment {", self.css)
        self.assertIn(".aipm-anno__cbody {", self.css)

    def test_comment_card_shows_avatar_name_and_time(self):
        head = _block(self.js, "function commentHead(")
        comment = _block(self.js, "function renderCommentItem(")
        self.assertIn("avatarOf(author)", head)
        self.assertIn("aipm-anno__cname", head)
        self.assertIn("aipm-anno__ctime", comment)
        self.assertIn("relTime(anno.createdAt)", comment)
        # 头像缺了要退回首字母,而不是留一块空白
        avatar = _block(self.js, "function avatarOf(")
        self.assertIn("avatarUrl", avatar)
        self.assertIn("is-letter", avatar)
        self.assertIn("error", avatar)
        # 时间戳走 <time> 并带完整时间做 title
        self.assertIn("time.dateTime = anno.createdAt", comment)
        self.assertIn("time.title = absTime(anno.createdAt)", comment)

    def test_author_links_use_the_account_or_article_public_profile(self):
        profile = _block(self.js, "function profileUrl(")
        self.assertIn("Number.isSafeInteger(id)", profile)
        self.assertIn("auth.user()?.githubId === id", profile)
        self.assertIn('return "/account/#profile"', profile)
        self.assertIn('return "/account/#user/" + id + pagePath()', profile)
        self.assertIn("authorNode(", _block(self.js, "function avatarOf("))
        self.assertIn("authorNode(", _block(self.js, "function nameOf("))

    def test_relative_time_falls_back_to_a_date(self):
        fn = _block(self.js, "function relTime(iso)")
        for unit in ("刚刚", "分钟前", "小时前", "天前"):
            self.assertIn(unit, fn)
        self.assertIn("absTime(iso).slice(0, 10)", fn)

    def test_comment_authorship_is_shown_in_the_header(self):
        """自己的评论通过用户名颜色标识。"""
        item = _block(self.js, "function renderCommentItem(anno)")
        self.assertIn('setAttribute("data-mine"', item)
        self.assertIn("canEdit(anno)", item)
        rule = _block(self.css, '.aipm-anno__comment[data-mine="true"] .aipm-anno__cname {')
        self.assertIn("color: var(--aipm-anno-accent)", rule)
        self.assertNotIn("border-left", _block(self.css, ".aipm-anno__comment {"))

    def test_comment_cards_are_measured_for_peek(self):
        """抽屉的 peek 高度按「一张卡」算 —— 评论卡得进这条查询,否则评论视图下
        peek 会掉到占位高度。"""
        self.assertIn('.aipm-anno__comment"', _block(self.js, "function refreshPeek()"))

    # ---- 评论编辑卡 ----

    def test_comment_editor_shares_the_composer(self):
        """评论共用编辑区和可见范围，画法与引文专供批注。"""
        fn = _block(self.js, "function buildEditor(")
        self.assertIn('form.setAttribute("data-editor", comment ? "comment" : opts.kind)', fn)
        self.assertIn("if (!comment && opts.quote)", fn)
        self.assertIn("markerControl(null)", _block(fn, "if (!comment)"))
        for gone in ("swatchHtml()", "styleHtml()"):
            self.assertNotIn(gone, fn)
        self.assertIn("buildVisPicker()", fn)

    def test_comment_and_annotation_placeholders(self):
        """仅批注支持留空。"""
        fn = _block(self.js, "function buildEditor(")
        self.assertIn('comment ? "写下你的评论…" : "写下批注（可留空）…"', fn)
        self.assertIn('comment && opts.kind === "create" ? "发布" : "保存"', fn)

    def test_editor_shows_the_range_on_the_menu_button(self):
        """可见范围按钮显示名称和图标。"""
        sync = _block(self.js, "function syncComposer()")
        self.assertIn('var option = visOptionOf(vis)', sync)
        self.assertIn('.querySelector(".aipm-anno__vislabel").textContent = option.label;', sync)
        self.assertIn('.querySelector(".aipm-anno__visicon").innerHTML = option.icon;', sync)

    def test_comment_header_combines_anonymous_local_identity_and_visibility(self):
        """未登录的本机记录只显示一个带图标的可见范围入口。"""
        head = _block(self.js, "function commentHead(anno)")
        local = _block(head, "if (isLocal(anno)")
        self.assertIn("who.appendChild(visChip(anno, true))", local)
        self.assertNotIn("avatarOf(", local)
        self.assertNotIn("nameOf(", local)
        self.assertIn("head.appendChild(visChip(anno))", head)
        self.assertIn("itemActions(anno)", _block(self.js, "function renderCommentItem("))
        self.assertIn("acts.appendChild(headTools(anno))", _block(self.js, "function itemActions("))

    def test_comment_body_cannot_be_empty(self):
        fn = _block(self.js, "function submitEditor()")
        self.assertIn('setHint("评论不能是空的。")', fn)
        # 批注仍然允许空正文(那就是「只划线不写字」)
        self.assertNotIn('setHint("批注不能是空的。")', fn)

    def test_editor_dispatch_covers_three_shapes(self):
        fn = _block(self.js, "function materializeEditor()")
        self.assertIn("buildReplyEditor(editorDraft)", fn)
        self.assertIn("buildEditor(editorDraft, isCommentDraft())", fn)
        self.assertIn("editorDraft.page === true", _block(self.js, "function syncCommentBox()"))

    def test_login_round_trip_remembers_a_page_comment(self):
        """编辑到一半去登录,回来要回到同一个位置上 —— 忘了 scope 就会拿不到选区
        的评论草稿去走批注那条路。"""
        draft = _block(self.js, "function draftForLogin()")
        self.assertIn('var pageComment = !!paused || isCommentDraft()', draft)
        self.assertIn('scope: pageComment ? "page" : null', draft)
        restore = _block(self.js, "function maybeRestoreDraft()")
        self.assertIn('page: draft.scope === "page"', restore)

    # ---- 共用件 ----

    def test_shared_pieces_are_shared(self):
        """批注和评论共用回复区、操作菜单与可见范围控件。"""
        item = _block(self.js, "function renderItem(anno, isOrphan)")
        comment = _block(self.js, "function renderCommentItem(anno)")
        self.assertIn("commentHead(anno)", comment)
        head = _block(self.js, "function commentHead(anno)")
        self.assertIn("itemActions(anno)", item)
        self.assertIn("itemActions(anno)", comment)
        self.assertIn("visChip(anno)", item)
        self.assertIn("visChip(anno)", head)
        self.assertIn("headTools(anno)", _block(self.js, "function itemActions("))
        self.assertEqual(self.js.count("function repliesBox("), 1)
        self.assertEqual(self.js.count("function itemActions("), 1)
        self.assertEqual(self.js.count("function cardTools("), 1)
        self.assertEqual(self.js.count("function headTools("), 1)
        self.assertEqual(self.js.count("function visChip("), 1)

    def test_both_cards_share_one_reply_list(self):
        """批注卡和评论卡共用分组、折叠和分页。"""
        item = _block(self.js, "function renderItem(anno, isOrphan)")
        comment = _block(self.js, "function renderCommentItem(anno)")
        # 批注卡多传一个「默认折起来」—— 层级本身仍是同一份实现
        self.assertIn("repliesBox(anno, { cardFold: true, folded: true })", item)
        self.assertIn("repliesBox(anno, { cardFold: true })", comment)
        for fn in (
            "function repliesBox(",
            "function replyHead(",
            "function replyBody(",
            "function replyViewOf(",
            "function replyThreads(",
        ):
            self.assertEqual(self.js.count(fn), 1, f"{fn} 应当只有一份实现")
        # 回复区不认面板模式:层级与折叠对「批注 / 评论」两边是同一件事,
        # 一旦这里出现 panelMode 分支,就意味着两边开始各走各的
        box = _block(self.js, "function repliesBox(anno, opts)")
        self.assertNotIn("panelMode", box)

    def test_aria_labels_follow_the_card_type(self):
        tools = _block(self.js, "function cardTools(")
        self.assertIn('isPageComment(anno) ? "评论" : "批注"', tools)
        self.assertIn('"编辑这条" + what', tools)
        self.assertIn('"删除这条" + what', tools)


class TestReplyThreadFollowsItsParent(unittest.TestCase):
    """回复按照讨论关系排列，删除父回复后保留后续对话。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.box = _block(cls.js, "function repliesBox(anno, opts)")

    def test_replies_follow_the_order_of_publication_in_their_thread(self):
        groups = _block(self.js, "function replyThreads(replies)")
        self.assertIn("return tsMs(a.createdAt) - tsMs(b.createdAt);", groups)
        self.assertIn("ordered.forEach(function (reply)", groups)
        self.assertIn("var parent = byId.get(reply.parentId);", groups)
        self.assertIn("parent ? parent.thread :", groups)
        self.assertIn("if (parent) thread.replies.push(reply);", groups)
        self.assertIn("else threads.push(thread);", groups)
        self.assertIn("appendReply(reply, byId.get(reply.parentId).reply)", self.box)

    def test_editor_is_last_in_both_card_layouts(self):
        for signature in ("function renderItem(anno, isOrphan)", "function renderCommentItem(anno)"):
            card = _block(self.js, signature)
            self.assertLess(card.index("wrap.appendChild(box)"), card.index("appendReplyEditor(wrap, anno)"))
            self.assertEqual(card.count("appendReplyEditor(wrap, anno)"), 1)

    def test_reply_box_uses_the_card_width(self):
        self.assertEqual(_decl(_block(self.css, ".aipm-anno__replybox {"), "margin"), ".75rem 0 .1rem")
        self.assertIn(
            "--aipm-anno-thread-inset: calc(.5rem + 2px)",
            _block(self.css, ".aipm-anno__replies {"),
        )


class TestReplyShowsItsAuthor(unittest.TestCase):
    """回复展示头像、GitHub 用户名和作者标识。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.head = _block(cls.js, "function replyHead(anno, reply)")

    def test_a_reply_carries_an_avatar(self):
        self.assertIn("var author = displayAuthor(reply.author);", self.head)
        self.assertIn("avatarOf(author)", self.head)
        # 回复是缩进一层的二级内容,头像比评论卡顶栏那颗小一档
        self.assertIn('av.classList.add("is-sm")', self.head)
        self.assertIn("width: 1.15rem", _block(self.css, ".aipm-anno__cavatar.is-sm {"))

    def test_a_reply_uses_the_shared_username_node(self):
        self.assertIn('nameOf(author, "aipm-anno__reply-who")', self.head)
        self.assertIn("text-overflow: ellipsis", _block(self.css, "\n.aipm-anno__reply-who {"))

    def test_the_floor_owner_wears_a_badge(self):
        """「这条是楼主的」。几十层的高楼里作者本人的一句话比别人的重,而这个
        信息只有 githubId 说得清 —— 名字可以重,认不出来。"""
        self.assertIn("isFloorOwner(anno, reply)", self.head)
        self.assertIn('badge.textContent = "作者"', self.head)
        self.assertIn("is-author", self.head)
        self.assertIn("var(--md-accent-fg-color)", _block(self.css, ".aipm-anno__badge.is-author {"))
        fn = _block(self.js, "function isFloorOwner(anno, reply)")
        self.assertIn("owner.githubId === who.githubId", fn)
        # githubId 为 0 的是「本机」那份本地落款,不是任何人的账号
        self.assertIn("if (!(owner.githubId > 0)) return false;", fn)


class TestRepliesAreFoldedAndPaged(unittest.TestCase):
    """回复预览、讨论开合和分页。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.box = _block(cls.js, "function repliesBox(anno, opts)")

    def test_the_state_outlives_a_single_render(self):
        """面板每敲一个字就整个重建一遍 —— 展开态要是记在节点上,刚展开的那几条
        会当场收回去。所以它存在模块级的 replyView 里,按批注 id 分。"""
        self.assertIn("var replyView = {};", self.js)
        fn = _block(self.js, "function replyViewOf(annoId)")
        self.assertIn("replyView[annoId]", fn)
        self.assertIn("var view = replyViewOf(anno.id);", self.box)

    def test_each_thread_shares_one_fold_state(self):
        self.assertIn("var REPLY_PREVIEW = 3;", self.js)
        self.assertIn("var id = thread.root.id;", self.box)
        self.assertIn("view.closed[id] = expanded;", self.box)
        self.assertLess(self.box.index("if (!expanded) return;"), self.box.index("thread.replies.slice("))

    def test_thread_preview_includes_all_descendants(self):
        self.assertIn("var total = thread.replies.length;", self.box)
        self.assertIn("var limit = view.rows[id] || REPLY_PREVIEW;", self.box)
        self.assertIn("thread.replies.slice(0, limit)", self.box)
        self.assertIn("if (total > limit)", self.box)
        self.assertIn('"查看更多回复（剩余 " + (total - limit)', self.box)

    def test_thread_pagination_keeps_the_first_new_reply_in_focus(self):
        self.assertIn("var REPLY_ROWS_MAX = 20;", self.js)
        self.assertIn("view.rows[id] = limit + REPLY_ROWS_MAX;", self.box)
        self.assertIn("var next = thread.replies[limit];", self.box)
        self.assertIn("CSS.escape(next.id)", self.box)

    def test_top_level_replies_are_paged(self):
        self.assertIn("var REPLY_PAGE = 20;", self.js)
        self.assertIn("groups.threads.slice(0, page * REPLY_PAGE)", self.box)
        self.assertIn('"展开更多回复(" + restThreads + " 条)"', self.box)
        self.assertIn("view.page = page + 1;", self.box)
        self.assertIn("var restThreads = groups.threads.length - shownThreads.length;", self.box)

    def test_the_reply_being_answered_is_forced_into_view(self):
        self.assertIn("var editor = byId.get(replyParent);", self.box)
        self.assertIn("page = Math.max(page, Math.floor(editor.thread.index / REPLY_PAGE) + 1);", self.box)
        self.assertIn("if (editing) limit = Math.max(limit, editor.position);", self.box)

    def test_a_fresh_reply_opens_its_way_back_into_view(self):
        fn = _block(self.js, "function openReplyTarget(anno, replyId)")
        self.assertIn("view.revealId = replyId;", fn)
        self.assertIn("var rootId = saved.thread.root.id;", self.box)
        self.assertIn("delete view.closed[rootId];", self.box)
        self.assertIn("view.page = Math.max(view.page, Math.floor(saved.thread.index / REPLY_PAGE) + 1);", self.box)
        self.assertIn("Math.max(view.rows[rootId] || REPLY_PREVIEW, saved.position)", self.box)
        post = _block(self.js, "function postReply(anno, body, parentId)")
        self.assertIn("openReplyTarget(anno, reply.id);", post)
        self.assertIn("openReplyTarget(anno, saved[saved.length - 1].id);", post)

    def test_the_count_only_shows_when_there_is_something_to_manage(self):
        self.assertIn("if (replies.length > REPLY_PREVIEW) {", self.box)
        self.assertIn('"共 " + replies.length + " 条回复"', self.box)
        self.assertIn("color: var(--md-default-fg-color--light)", _block(self.css, ".aipm-anno__replies-count {"))

    def test_the_expanders_share_one_shape(self):
        """三处开合(层里那颗、整段末尾那颗、批注卡上那颗)是同一件事(把没铺出来的
        铺出来),所以同一套形:文字链的样子、按钮的行为(能聚焦、能回车),但不带
        按钮的框。"""
        self.assertIn("moreButton(", self.box)
        self.assertIn('"aipm-anno__reply-more"', self.box)
        self.assertIn('"aipm-anno__replies-more"', self.box)
        self.assertIn('"aipm-anno__replies-fold"', self.box)
        rule = _block(
            self.css,
            ".aipm-anno__reply-more,\n.aipm-anno__replies-more,\n.aipm-anno__replies-fold {",
        )
        self.assertIn("border: 0", rule)
        self.assertIn("background: transparent", rule)
        self.assertIn(".aipm-anno__reply-more:focus-visible,", self.css)


class TestOnlyTopLevelRepliesFold(unittest.TestCase):
    """只有一级回复提供整组讨论的开合按钮。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.box = _block(cls.js, "function repliesBox(anno, opts)")

    def test_only_the_thread_root_has_a_toggle(self):
        self.assertIn("var line = appendReply(thread.root, null);", self.box)
        self.assertLess(self.box.index("if (!total) return;"), self.box.index("line.appendChild(toggle)"))
        self.assertLess(self.box.index("line.appendChild(toggle)"), self.box.index("thread.replies.slice("))
        self.assertNotIn("toggle", _block(self.box, "function appendReply("))
        self.assertEqual(self.box.count("line.appendChild(toggle)"), 1)

    def test_toggle_counts_the_whole_thread(self):
        self.assertIn('toggle.setAttribute("aria-expanded", String(expanded))', self.box)
        self.assertIn('(expanded ? "收起 " : "展开 ") + total + " 条回复"', self.box)
        self.assertIn("ICON.chevron", self.box)

    def test_toggle_restores_keyboard_focus(self):
        change = _block(self.box, 'var toggle = moreButton("aipm-anno__reply-more"')
        self.assertIn("CSS.escape(anno.id)", change)
        self.assertIn("CSS.escape(id)", change)
        self.assertLess(change.index("render();"), change.index(".focus({ preventScroll: true })"))

    def test_the_editor_keeps_its_thread_open(self):
        self.assertIn("editor.thread === thread && editor.position > 0", self.box)
        self.assertIn("toggle.disabled = true;", self.box)


class TestCommentPanelFoldsAllOriginalComments(unittest.TestCase):
    """评论面板一次收放所有原始评论的回复区。

    原始评论一多,一条条点开太慢:想通读讨论要全展开,想只看大家说了什么要全收起来。
    它抄的是单张卡同一个状态字段(view.folded),所以不是另一套开关 —— 全收之后再
    单独点开某一条,以那一次为准。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.row = _block(cls.js, "function sortRow(")
        cls.fn = _block(cls.js, "function foldAllComments(folded)")

    def test_the_two_controls_live_in_the_comment_control_row(self):
        self.assertIn('"展开全部回复"', self.row)
        self.assertIn('"收起全部回复"', self.row)
        self.assertIn("foldAllComments(", self.row)
        # 排序是单选组,这两颗不是它的选项 —— 摆在 radiogroup 外面
        self.assertIn('group.setAttribute("role", "radiogroup")', self.row)
        self.assertLess(self.row.index("row.appendChild(group)"), self.row.index("row.appendChild(all)"))

    def test_it_covers_only_comments_in_the_selected_scope(self):
        """全部展开和全部折叠仅作用于当前筛选范围内的整页评论。"""
        self.assertIn("publicList.concat(privateList).concat(localList)", self.fn)
        self.assertIn("if (!isPageComment(anno) || !matchesFilter(anno)) return;", self.fn)
        self.assertIn("replyViewOf(anno.id).folded = folded;", self.fn)

    def test_it_reuses_the_per_card_state(self):
        """与单张卡共用一个字段:全收之后再点开某一条,那条就该是开的。"""
        self.assertIn("card.folded === undefined", _block(self.js, "function repliesBox(anno, opts)"))
        self.assertIn("replyViewOf(anno.id).folded = folded;", self.fn)


class TestAnnotationCardFoldsItsRepliesByDefault(unittest.TestCase):
    """批注卡的回复区默认折起来,评论卡不折。

    批注面板是拿来扫读正文里那些标记的:一屏十几条批注,每条都摊开几十行回复就
    没法扫了。评论区反过来 —— 去评论面板就是来看对话的,再折一道只是多一次点击。
    所以差异落在**两张卡各自的传参**上,不是落在 repliesBox 里判面板模式:实现
    仍然是同一份,只是默认态不同。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.box = _block(cls.js, "function repliesBox(anno, opts)")

    def test_the_annotation_card_asks_for_the_folded_default(self):
        item = _block(self.js, "function renderItem(anno, isOrphan)")
        comment = _block(self.js, "function renderCommentItem(anno)")
        self.assertIn("repliesBox(anno, { cardFold: true, folded: true })", item)
        # 评论卡也传 cardFold(「全部折叠」要靠它),但**不传** folded —— 默认展开
        self.assertIn("repliesBox(anno, { cardFold: true })", comment)
        self.assertNotIn("folded: true", comment)
        # 实现仍然只有一份
        self.assertEqual(self.js.count("function repliesBox("), 1)

    def test_folded_shows_one_particle_carrying_the_count(self):
        box = self.box
        self.assertIn("var cardFold = !!(opts && opts.cardFold) && replies.length > 0;", box)
        self.assertIn(
            "card.folded === undefined ? !!(opts && opts.folded) : card.folded === true", box
        )
        self.assertIn('"展开 " + replies.length + " 条回复"', box)
        self.assertIn("aipm-anno__replies-fold", box)
        # 折起来的那一版就是全部:下面那整套(树、折叠、翻页)一行都不铺
        fold_at = box.index("return wrap;")
        self.assertLess(fold_at, box.index("var groups = replyThreads(replies);"))
        # 一条回复都没有时连这颗都不挂 —— 「展开 0 条回复」是废话
        self.assertIn("replies.length > 0;", box)

    def test_unfolding_leaves_a_way_back(self):
        """「默认收起」不能是一次性开关:点开一次就从此摊着,等于没有默认。"""
        box = self.box
        self.assertIn('"收起全部回复"', box)
        self.assertIn("card.folded = true;", box)

    def test_the_folded_state_outlives_a_single_render(self):
        """面板重绘时保持卡片和讨论的展开状态。"""
        self.assertIn("v = { page: 1, closed: {}, rows: {} };", self.js)
        # 三态:没点过就是 undefined,按各张卡自己的默认来
        self.assertIn("card.folded === undefined", self.box)
        self.assertIn("card.folded = false;", self.box)

    def test_an_open_editor_is_never_folded_away(self):
        """在折起来的批注卡上点「回复」,等于说要看这块回复区 —— 输入框得有落脚
        的地方,不然它落在一块没有任何出处的空白里。"""
        self.assertIn("if (cardFolded && !replyingHere) {", self.box)
        start = _block(self.js, "function startReply(anno, reply)")
        self.assertIn("replyViewOf(anno.id).folded = false;", start)
        # 发完那次重渲染也不能把它折回去
        post = _block(self.js, "function openReplyTarget(anno, replyId)")
        self.assertIn("view.folded = false;", post)

    def test_the_particle_looks_like_the_other_expanders(self):
        rule = _block(
            self.css,
            ".aipm-anno__reply-more,\n.aipm-anno__replies-more,\n.aipm-anno__replies-fold {",
        )
        self.assertIn("border: 0", rule)
        self.assertIn("background: transparent", rule)
        self.assertIn(
            ".aipm-anno__reply-more:focus-visible,\n"
            ".aipm-anno__replies-more:focus-visible,\n"
            ".aipm-anno__replies-fold:focus-visible {",
            self.css,
        )
        # 它是整块回复区的开关,不往里缩进
        self.assertNotIn(".aipm-anno__replies-fold[data-depth]", self.css)


class TestDeepRepliesGoFlat(unittest.TestCase):
    """所有回复对齐，子回复通过 @ 定位父回复。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.box = _block(cls.js, "function repliesBox(anno, opts)")
        cls.body = _block(cls.js, "function replyBody(reply, parent)")

    def test_only_replies_with_an_existing_parent_show_a_mention(self):
        self.assertIn("appendReply(reply, byId.get(reply.parentId).reply)", self.box)
        self.assertIn("if (parent) {", self.body)
        self.assertIn('"@" + loginOf(displayAuthor(parent.author))', self.body)
        self.assertLess(self.body.index('p.append(at, " ")'), self.body.index("createTextNode(reply.body)"))
        self.assertNotIn("data-depth", self.box)

    def test_the_at_mark_jumps_to_the_reply_it_answers(self):
        self.assertIn('at.closest(".aipm-anno__replies")', self.body)
        self.assertIn("CSS.escape(parent.id)", self.body)
        self.assertIn("aipm-anno__reply-at", self.body)
        fn = _block(self.js, "function jumpToReply(target)")
        self.assertIn("target.focus({ preventScroll: true })", fn)
        self.assertIn("target.scrollIntoView(", fn)
        self.assertIn("prefers-reduced-motion: reduce", fn)
        self.assertNotIn("render();", fn)

    def test_the_target_is_highlighted_temporarily(self):
        fn = _block(self.js, "function jumpToReply(target)")
        self.assertIn('classList.add("is-flash")', fn)
        self.assertIn('classList.remove("is-flash")', fn)
        self.assertIn(
            "background: var(--aipm-anno-tint)",
            _block(self.css, ".aipm-anno__reply.is-flash {"),
        )

    def test_the_at_mark_looks_like_a_link_but_is_a_button(self):
        """它不导航到任何地址,只是个跳转动作 —— 用 <button> 才能被键盘停住。
        面板里「这次点击算不算点在正文上」靠 e.target.closest("button") 判断,
        它因此也不会顺手清掉正文的选区。"""
        rule = _block(self.css, ".aipm-anno__reply-at {")
        self.assertIn("color: var(--aipm-anno-accent)", rule)
        self.assertIn("overflow-wrap: anywhere", rule)
        self.assertIn("background: transparent", rule)
        self.assertIn('at.type = "button"', self.body)


class TestTheThreadBarBelongsToEachReply(unittest.TestCase):
    """批注回复使用左边线，评论回复共用背景。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    def test_the_box_itself_brings_no_bar(self):
        rule = _block(self.css, ".aipm-anno__replies {")
        self.assertEqual(_decl(rule, "border-left"), "")
        self.assertEqual(_decl(rule, "padding-left"), "")
        self.assertEqual(_decl(_block(self.css, ".aipm-anno__comment .aipm-anno__reply {"), "border"), "0")

    def test_every_reply_carries_it(self):
        rule = _block(self.css, ".aipm-anno__reply {")
        self.assertEqual(
            _decl(rule, "border-left"), "2px solid var(--md-default-fg-color--lightest)"
        )
        self.assertEqual(_decl(rule, "padding-left"), ".5rem")
        self.assertNotIn(".aipm-anno__reply[data-depth]", self.css)
        self.assertNotIn(".aipm-anno__reply-more[data-depth]", self.css)

    def test_the_gap_between_bars_is_the_item_spacing(self):
        """条与条之间的间隔不是另画的一笔 —— 就是条目自己那 .3rem 的上下边距。"""
        self.assertEqual(_decl(_block(self.css, ".aipm-anno__reply {"), "margin"), ".3rem 0")

    def test_the_rows_without_a_bar_line_up_with_the_ones_that_have_it(self):
        """回复计数与展开控件保持正文对齐。"""
        self.assertEqual(
            _decl(_block(self.css, ".aipm-anno__replies {"), "--aipm-anno-thread-inset"),
            "calc(.5rem + 2px)",
        )
        rule = _block(
            self.css,
            ".aipm-anno__replies-count,\n.aipm-anno__replies-more {",
        )
        self.assertEqual(_decl(rule, "margin-left"), "var(--aipm-anno-thread-inset)")
        self.assertLess(self.css.index(rule), self.css.index(".aipm-anno__input--reply {"))


class TestReplyAndDeleteAreIcons(unittest.TestCase):
    """批注卡上的「回复 / 删除」不再写字,改用图标按钮。

    参照 hypothes.is 的卡片:回复是一支回勾箭头、删除是一个垃圾桶、编辑是铅笔 ——
    这几个动作在所有评论系统里都长着同一张脸,写字只会把一行按钮撑成一行字。
    名字挪进 title 与 aria-label(图标唯一的可读副本);删除另加一道二次确认 ——
    图标按钮比文字链好点错,而删掉的东西回不来。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    # ---- 图标按钮这件东西本身 ----

    def test_icon_button_keeps_its_name_in_the_attributes(self):
        """它没有文字,title 与 aria-label 就是它的名字 —— 少写 aria-label 等于
        对读屏软件隐身。"""
        fn = _block(self.js, "function ibtn(")
        self.assertIn('b.className = "aipm-anno__ibtn"', fn)
        self.assertIn("b.title = label", fn)
        self.assertIn('b.setAttribute("aria-label", label)', fn)
        self.assertIn("b.innerHTML = icon", fn)

    def test_icon_button_has_hover_and_focus_states(self):
        rule = _block(self.css, "\n.aipm-anno__ibtn {")
        self.assertIn("width: 1.4rem", rule)
        self.assertIn("height: 1.4rem", rule)
        self.assertIn("fill: currentColor", _block(self.css, "\n.aipm-anno__ibtn svg {"))
        self.assertIn(".aipm-anno__ibtn:hover {", self.css)
        self.assertIn(".aipm-anno__ibtn:focus-visible {", self.css)

    def test_the_old_text_link_tools_are_gone(self):
        """两颗按钮替掉了旧的 .aipm-anno__item-edit / __item-close,以及回复链上
        那两条文字链,别留半套。"""
        for gone in ("aipm-anno__item-edit", "aipm-anno__item-close", "function replyTool("):
            self.assertNotIn(gone, self.js)
            self.assertNotIn(gone, self.css)

    # ---- 回复:名字一行,操作固定在右端 ----

    def test_reply_tools_use_the_shared_action_menu(self):
        head = _block(self.js, "function replyHead(anno, reply)")
        self.assertIn("aipm-anno__reply-tools", head)
        self.assertIn("actionMenu(", head)
        self.assertIn("ICON.reply", head)
        self.assertIn("ICON.trash", head)
        self.assertIn('confirmDelete(del, "回复"', head)

    def test_every_reply_gets_a_head_line_of_its_own(self):
        """回复排成「头一行 + 正文」。操作按钮挂在这条回复自己的头一行右端,每条
        回复的按钮因此落在同一个横坐标上 —— 连排时它们跟在正文尾巴后面,一条一个
        位置,扫下去是散的。头一行与正文各自成块,回复列表因此读起来是「一个人
        一句话」,而不是一长串文字。"""
        box = _block(self.js, "function repliesBox(anno, opts)")
        head = _block(self.js, "function replyHead(anno, reply)")
        body = _block(self.js, "function replyBody(reply, parent)")
        self.assertIn("replyHead(anno, reply)", box)
        self.assertIn("replyBody(reply, parent)", box)
        self.assertIn("aipm-anno__reply-head", head)
        self.assertIn("relTime(reply.createdAt)", head)
        self.assertIn("aipm-anno__reply-body", body)
        self.assertIn("display: flex", _block(self.css, ".aipm-anno__reply-head {"))
        self.assertEqual(self.js.count("function replyHead("), 1)
        self.assertEqual(self.js.count("function replyBody("), 1)

    def test_reply_tools_are_always_visible(self):
        """触屏没有 hover。原先那套「平时 opacity .55、悬停才实」在小屏上等于把
        按钮藏了一半 —— 现在靠一档浅灰压住存在感,不再用 opacity 藏。"""
        self.assertNotIn("opacity", _block(self.css, ".aipm-anno__reply-tools {"))
        self.assertNotIn(".aipm-anno__reply:hover .aipm-anno__reply-tools", self.css)

    # ---- 删除:垃圾桶 + 二次确认 ----

    def test_card_delete_is_a_trash_icon_not_a_close(self):
        """叉写在卡片右上角,点的人多半以为那张卡只是收起来 —— 它却是一按就删。
        垃圾桶没有第二种读法,也正好跟左边那支铅笔配成一对(编辑 / 删除)。"""
        tools = _block(self.js, "function cardTools(")
        self.assertIn("ICON.trash", tools)
        self.assertNotIn("ICON.close", tools)

    def test_delete_requires_the_panel_confirmation_dialog(self):
        fn = _block(self.js, "function openDeleteConfirmation(")
        self.assertIn('document.createElement("dialog")', fn)
        self.assertIn("dialog.showModal()", fn)
        self.assertIn('dialog.setAttribute("role", "alertdialog")', fn)
        self.assertIn("onConfirm()", fn)
        self.assertIn("panel.getBoundingClientRect()", fn)
        self.assertIn("backdrop-filter: blur(4px)", _block(self.css, ".aipm-anno__delete-overlay {"))

    def test_both_deletes_use_the_shared_confirmation(self):
        """批注、评论与回复使用相同的删除确认入口。"""
        tools = _block(self.js, "function cardTools(")
        self.assertIn("confirmDelete(del,", tools)
        self.assertIn("removeAnnotation(anno)", tools)
        head = _block(self.js, "function replyHead(anno, reply)")
        self.assertIn("confirmDelete(del,", head)
        self.assertIn("removeReply(anno, reply)", head)

    # ---- 回复按钮的位置 ----

    def test_the_reply_button_stands_with_the_other_card_tools(self):
        """评论提供直接回复，批注菜单提供回复、编辑和删除。"""
        acts = _block(self.js, "function itemActions(anno)")
        self.assertNotIn("ICON.reply", acts)
        self.assertIn("headTools(anno)", acts)
        head = _block(self.js, "function cardReplyButton(anno)")
        self.assertIn("iconButton(ICON.reply", head)
        self.assertNotIn('actionButton("回复"', head)
        self.assertIn("if (isPageComment(anno)) acts.appendChild(cardReplyButton(anno))", acts)
        for card in ("function renderItem(anno, isOrphan)", "function renderCommentItem(anno)"):
            self.assertIn("itemActions(anno)", _block(self.js, card))
        tools = _block(self.js, "function headTools(")
        self.assertIn("if (!isPageComment(anno)) tools.appendChild(cardReplyButton(anno))", tools)
        # 回勾箭头在编辑 / 删除之前:垃圾桶在最右,与每条回复那一行一致
        self.assertLess(tools.index("cardReplyButton(anno)"), tools.index("cardTools(anno)"))
        self.assertNotIn(".aipm-anno__item-actions .aipm-anno__ibtn", self.css)

    def test_every_card_keeps_a_way_to_reply(self):
        """回不成时(未登录看别人的批注)这颗按钮还在,只是名字换成「登录后回复」,
        点下去先去登录 —— 提示没丢,丢的只是那一行字。它与可编辑是两回事:未登录
        时铅笔垃圾桶都不在,这颗还在,所以没有跟 cardTools 合成一颗。"""
        head = _block(self.js, "function cardReplyButton(anno)")
        self.assertIn('"登录后回复"', head)
        self.assertIn("auth.loginForDraft(draftForLogin())", head)
        self.assertNotIn("canEdit(", head)
        self.assertIn("cardReplyButton(anno)", _block(self.js, "function headTools("))

    def test_annotation_footer_keeps_metadata_and_operations_separate(self):
        item = _block(self.js, "function renderItem(")
        self.assertIn("footer.append(meta, acts)", item)
        self.assertIn("meta.appendChild(visChip(anno))", item)
        self.assertIn("meta.appendChild(time)", item)
        self.assertIn("white-space: nowrap", _block(self.css, ".aipm-anno__ctime {"))
        orphan = _block(item, "if (isOrphan)")
        self.assertIn('"reanchor"', orphan)
        self.assertIn("wrap.appendChild(notice)", orphan)
        self.assertNotIn("reanchor", _block(self.js, "function itemActions("))


class TestSnapAnimationStaysSmooth(unittest.TestCase):
    """三段抽屉吸附必须真的跑完那 240ms,别每帧被量具重置一次。

    批注面板的 peek 高度靠实测量出来(卡片高 + 把手 + 页头)。早先那版量之前先把
    面板切到 data-snap="peek"、量完再切回来,以为"同一个任务里做完,浏览器只画
    一帧"。可中间要读 offsetHeight / getComputedStyle —— 那是一次强制样式与布局,
    浏览器因此真的提交了 peek 这个中间态;列表是面板的 flex 子项,高度一变就触发
    ResizeObserver,回调又走 applyMetrics → refreshPeek → 再切一次。于是吸附动画
    每一帧都被 retarget 一次,过渡时钟永远停在 ~17ms:实测 240ms 的过渡两秒才蹭到
    目标高度的九成,落点还差几十像素,慢拖时干脆一动不动。

    AI 助手面板当年踩的是同一个坑(issue #73),修法是"量具只借几何、不碰停靠点
    状态"。批注面板不需要量具类 —— 它的把手与页头不随停靠点变形,卡片在滚动列表
    里始终按自然高度排版,所以直接不碰 data-snap 即可。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    def test_peek_measure_never_fakes_the_snap_state(self):
        code = _strip_comments(_block(self.js, "function refreshPeek()"))
        # 量高度不改停靠点状态(注释里可以提,代码里不许写)
        self.assertNotIn("data-snap", code)
        self.assertNotIn("setAttribute", code)

    def test_metrics_are_not_rewritten_while_animating(self):
        """动画期间 ResizeObserver 每帧都来,不能让它每帧写一遍 CSS 变量。"""
        block = _block(self.js, "new ResizeObserver(function ()")
        self.assertIn('classList.contains("is-dragging")', block)
        self.assertIn('classList.contains("is-snapping")', block)
        # 动画落定后补一次对账,动画中间跳过的那些不会丢
        snap = _block(self.js, "function markSnapping()")
        self.assertIn("applyMetrics()", snap)

    def test_apply_metrics_is_idempotent(self):
        """值没变就不写 —— 改文档根上的 CSS 变量要作废整棵树的样式计算。"""
        block = _block(self.js, "function applyMetrics()")
        self.assertRegex(block, r"if \(key === appliedMetrics\) return;")

    def test_compact_fade_is_declared_in_both_directions(self):
        """淡出 120ms 跟手指;淡入要跟面板吸附同长,不能瞬跳。

        transition 取的是"变化之后"那条规则的声明:只在 .is-compact 里写,
        类一摘掉就退回基础规则,而基础规则里没有 opacity —— 淡入 0 → 1 无插值。
        """
        base = self.css.index(".aipm-anno__list > *:not(.aipm-anno__composer),")
        compact = self.css.index(
            ".aipm-anno.is-compact .aipm-anno__list > *:not(.aipm-anno__composer),"
        )
        self.assertLess(base, compact, "基础态那条要写在 compact 那条之前")
        base_rule = _block(self.css[base:], ".aipm-anno__list > *:not(.aipm-anno__composer),")
        self.assertIn("opacity var(--aipm-anno-dur)", base_rule)
        compact_rule = _block(
            self.css[compact:],
            ".aipm-anno.is-compact .aipm-anno__list > *:not(.aipm-anno__composer),",
        )
        self.assertIn("opacity .12s linear", compact_rule)



class TestScrimTracksTheFinger(unittest.TestCase):
    """抽屉后面那层压暗:既要跟手,又不能把缓动做两遍。

    1. **跟手**。早先遮罩明暗只由 data-level 推,而 data-level 只在松手/点按时提交
       (syncChrome 的四个调用点都不在拖拽路径上)。实测慢拖到 441px(二段是 464)
       背景仍全透明,松手才从 0 开始跑满 240ms —— 拖到哪儿都一样。
    2. **只走 opacity**。早先 opacity 与 background-color 一起过渡,屏幕上看到的压暗
       是两者相乘 = 0.2·p²,缓动做了两遍(实测 35% 进度处只有 24%,单次缓动应是
       49%);而且 background-color 是绘制属性,每帧都要整屏重栅格。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")
        cls.shared = SHARED_JS.read_text(encoding="utf-8")
        cls.chat_js = CHAT_JS.read_text(encoding="utf-8")
        cls.chat_css = (ROOT / "docs" / "_static" / "css" / "chat-widget.css").read_text(encoding="utf-8")

    # ---- 1. 跟手 ----

    def test_shared_code_exposes_a_height_to_value_lerp(self):
        self.assertIn("function snapLerp(", self.shared)
        self.assertRegex(
            self.shared, r"SCRIM_AT\s*=\s*\{\s*peek:\s*0,\s*half:\s*0?\.5,\s*expanded:\s*1\s*\}"
        )
        self.assertIn("snapLerp: snapLerp,", self.shared)
        self.assertIn("SCRIM_AT: SCRIM_AT,", self.shared)

    def test_drag_height_is_published_every_frame(self):
        """共享件每帧把跟手高度交出来(只在拖动中,吸附动画由 CSS 过渡接管)。"""
        block = _block(self.shared, "function attachSheetDrag(")
        self.assertIn("opts.onDragHeight(h, m)", block)

    def test_both_panels_dim_the_scrim_while_dragging(self):
        """两个面板必须同一套:占同一块屏幕区域,互相 claim 时要接得上。"""
        for js, ns in ((self.js, "panels"), (self.chat_js, "SHARED")):
            self.assertIn("onDragStart", js)
            self.assertIn("onDragHeight", js)
            self.assertIn(
                "%s.snapLerp(%s.ORDER, m, h, %s.SCRIM_AT)" % (ns, ns, ns), js
            )
            self.assertIn('els.scrim.style.opacity = String(', js)

    def test_drag_scrim_is_not_transitioned(self):
        """跟手期间带过渡的话,每帧都在追一个移动的目标(和面板高度那条同理)。"""
        for css, prefix in ((self.css, "aipm-anno"), (self.chat_css, "aipm-chat")):
            rule = _block(css, ".%s__scrim.is-dragging {" % prefix)
            self.assertIn("transition: none;", rule)

    def test_release_and_close_hand_the_scrim_back_to_css(self):
        """松手/关闭时要撤掉 inline opacity,否则它会压过 data-level。"""
        pairs = (
            (self.js, "function clearDragHeight()", "function closePanel()"),
            (self.chat_js, "const clearDragHeight = () =>", "const closePanel = (via) =>"),
        )
        for js, clear_marker, close_marker in pairs:
            for marker in (clear_marker, close_marker):
                block = _block(js, marker)
                self.assertIn('els.scrim.classList.remove("is-dragging");', block)
                self.assertIn('els.scrim.style.opacity = "";', block)

    # ---- 2. 明暗只走 opacity ----

    def test_scrim_transitions_opacity_only(self):
        for css, prefix in ((self.css, "aipm-anno"), (self.chat_css, "aipm-chat")):
            # 只看声明:注释里正解释着为什么不该有 background-color
            rule = _strip_comments(_block(css, ".%s__scrim {" % prefix))
            self.assertIn("background: rgba(0, 0, 0, .4);", rule)
            self.assertNotIn("background-color", rule)
            self.assertIn('opacity: .5;', _block(css, '.%s__scrim[data-level="half"] {' % prefix))
            self.assertIn('opacity: 1;', _block(css, '.%s__scrim[data-level="full"] {' % prefix))

    def test_scrim_darkness_matches_the_previous_representation(self):
        """换了表示法,压暗的深浅不能跟着变(旧写法:背景 .2/.4、opacity 恒为 1)。"""
        for css, prefix in ((self.css, "aipm-anno"), (self.chat_css, "aipm-chat")):
            base = float(
                re.search(
                    r"\.%s__scrim \{[^}]*background: rgba\(0, 0, 0, (\.\d+)\)" % prefix,
                    css,
                    re.S,
                ).group(1)
            )
            half = float(
                re.search(
                    r'\.%s__scrim\[data-level="half"\] \{\s*opacity: (\.?\d+)' % prefix, css
                ).group(1)
            )
            full = float(
                re.search(
                    r'\.%s__scrim\[data-level="full"\] \{\s*opacity: (\.?\d+)' % prefix, css
                ).group(1)
            )
            self.assertAlmostEqual(base * half, 0.2, places=6)
            self.assertAlmostEqual(base * full, 0.4, places=6)

    def test_both_scrims_stay_verbatim_in_sync(self):
        """除去类名前缀,两份遮罩规则应当逐字相同 —— 一处改了另一处没跟上就会分叉。"""

        def block(css, prefix):
            start = css.index(".%s__scrim {" % prefix)
            end = css.index("html.", start)
            # 注释与空行不算分叉,比的是声明本身
            return re.sub(r"\s+", " ", _strip_comments(css[start:end])).strip().replace(
                prefix, "aipm-X"
            )

        self.assertEqual(
            block(self.css, "aipm-anno"), block(self.chat_css, "aipm-chat")
        )



class TestHidingAColumnDoesNotResizeTheList(unittest.TestCase):
    """收掉一栏只是「这几条先不看了」,不该顺手把整栏卡片撑宽。

    列表是 overflow-y: auto —— 内容够长才挂滚动条,不够长那条就整根撤掉。眼睛收掉
    一栏是让内容变短的最短路径,于是滚动条一走、内容区当场宽出一条:实测 1440×900
    收掉「公开」栏,.aipm-anno__list 的 clientWidth 从 387 跳到 402,卡片与分组头
    跟着右移 15px(357 → 372)。变的是宽度,不是排版,所以看起来像整栏抖了一下。

    scrollbar-gutter: stable 让槽位常驻:有没有滚动条,内容宽度都是同一个值。
    代价是列表短的时候右边也留一条空槽 —— 比整栏文字横跳一次安静得多。
    认不得这条属性的浏览器(老 Safari)退回原先的样子,不比现在更坏。
    """

    @classmethod
    def setUpClass(cls):
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    def test_the_list_reserves_its_scrollbar_gutter(self):
        rule = _strip_comments(_block(self.css, "\n.aipm-anno__list {"))
        # 得先是滚动容器,stable 才有意义;写 stable 的同时不能把 overflow-y 拿掉
        self.assertIn("overflow-y: auto;", rule)
        self.assertIn("scrollbar-gutter: stable;", rule)
        # both-edges 会在左边也多留一条,内容整体左移 —— 那不是这里要的
        self.assertNotIn("both-edges", rule)

    def test_the_list_is_the_only_scrolling_box_in_the_panel(self):
        """列表保持独立滚动,顶层菜单在空间不足时允许滚动选项。"""
        menu = _block(self.css, ".aipm-anno__toolmenu {")
        self.assertIn("position: fixed", menu)
        self.assertIn("overflow-y: auto", menu)
        dialog = _block(self.css, ".aipm-anno__delete-card {")
        self.assertIn("overflow-y: auto", dialog)
        rule = _strip_comments(self.css.replace(menu, "").replace(dialog, ""))
        scrollables = re.findall(r"(?:^|[;{\s])overflow(?:-y)?:\s*(?:auto|scroll)", rule)
        self.assertEqual(len(scrollables), 1)


class TestUiRoundSix(unittest.TestCase):
    """第六轮:标题按钮要看得出来是按钮 —— 「能点」不能只在悬停时才说。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    def test_title_has_no_border_at_rest(self):
        """标题切换按钮使用无边框样式。"""
        rule = _block(self.css, ".aipm-anno__title {")
        self.assertIn("border: 0", rule)
        self.assertIn("border-radius: .2rem", rule)
        self.assertIn("cursor: pointer", rule)
        self.assertIn("background: transparent", rule)

    def test_title_carries_a_swap_glyph(self):
        """切换箭头位于标题按钮中，并设置 aria-hidden。"""
        self.assertIn("swap:", self.js)
        panel = self.js[self.js.index('var panel = document.createElement("div");') :]
        panel = panel[: panel.index("document.body.appendChild(panel)")]
        button = panel[panel.index("aipm-anno__title") :]
        button = button[: button.index("aipm-anno__count")]
        self.assertIn("aipm-anno__title-label", button)
        self.assertIn("ICON.swap", button)
        self.assertIn('aria-hidden="true"', self.js[self.js.index("swap:") :][:200])

    def test_the_mode_flip_rewrites_only_the_label(self):
        """每次换模式都要改按钮正面的字,改的必须是那个 label span —— 对整颗按钮写
        textContent 会把尾巴上的图标一并抹掉,换一次模式按钮就秃了。

        aria-label 跟着当前模式走:读屏该听到「点下去会发生什么」(切到评论),
        而不是一句恒定的「切换批注与评论」。
        """
        block = _block(self.js, "function syncMode()")
        self.assertIn("els.titleLabel.textContent = label", block)
        self.assertNotIn("els.title.textContent", block)
        self.assertIn('els.title.setAttribute("aria-label", hint)', block)
        self.assertIn('els.title.setAttribute("aria-pressed"', block)


class TestUiRoundSeven(unittest.TestCase):
    """第七轮:面板里的引文要长得跟正文里那一笔一样,点它还要能回到正文。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    # ---- 引文 = 正文里那一笔的副本 ----

    def test_the_quote_is_not_a_grey_bar_any_more(self):
        """引文从前是一条灰杠加一段灰字,跟正文里画的那一笔毫无关系。现在它的
        底色与下划线由卡片上的 data-style / data-color 决定 —— 面板上看到的引文,
        就该跟文章里那段被画上的话长得一样。"""
        rule = _block(self.css, ".aipm-anno__item-quote {")
        self.assertNotIn("border-left", rule)
        self.assertNotIn("--md-default-fg-color--light", rule)
        self.assertIn("cursor: pointer", rule)

    def test_the_paint_lands_on_an_inline_layer(self):
        """底色与下划线必须落在**行内**那一层上:落在块级的 <blockquote> 上会拉成
        一条通栏色带(只划线那种画法最露馅:整行底下一条直线,连字与字之间的空档也
        划过去),而正文里那一笔是贴着字的。"""
        item = _block(self.js, "function renderItem(")
        self.assertIn("q.appendChild(quoteInk(", item)
        ink = _block(self.js, "function quoteInk(")
        self.assertIn("aipm-anno__quote-ink", ink)
        self.assertIn('ink.setAttribute("data-style", style)', ink)
        base = _block(self.css, ".aipm-anno-mark,\n.aipm-anno__quote-ink {")
        self.assertIn("background: transparent", base)
        self.assertIn("border-bottom: 2px solid transparent", base)
        for style in ("underline", "highlight", "both"):
            self.assertIn(f'.aipm-anno__quote-ink[data-style="{style}"]', self.css)

    def test_context_is_drawn_only_for_verified_short_quotes(self):
        context = _block(self.js, "function quoteContext(")
        self.assertIn("range.toString() !== quote", context)
        self.assertIn("sentences.segment(text).containing(start)", context)
        self.assertIn("end > sentence.index + sentence.segment.length", context)
        self.assertIn("quote.length > 10", context)
        item = _block(self.js, "function renderItem(")
        self.assertLess(item.index("quoteSurrounding(context.before)"), item.index("quoteInk("))
        self.assertLess(item.index("quoteInk("), item.index("quoteSurrounding(context.after)"))
        self.assertNotIn("quoteSurrounding(", _block(self.js, "function buildEditor("))

    def test_the_colour_table_is_shared_not_copied(self):
        """色值表只写一份:这条批注是什么色本来就记在卡片的 data-color 上,引文那层
        继承就拿到了。再抄五遍的话,日后加第六个色必然只改一处。"""
        for color in ("yellow", "green", "blue", "pink", "purple"):
            self.assertIn(f'.aipm-anno__item[data-color="{color}"]', self.css)
            self.assertIn(f'.aipm-anno__draft[data-color="{color}"]', self.css)
        self.assertNotIn(".aipm-anno__quote-ink[data-color=", self.css)

    def test_the_draft_quote_matches_the_saved_one(self):
        """「写的时候看到的排版,就是发出去之后的排版」—— 草稿卡上的引文走同一层
        quoteInk,不再自己留一条左边线。"""
        editor = _block(self.js, "function buildEditor(")
        self.assertIn("quoteInk(activeStyle", editor)
        rule = _block(self.css, ".aipm-anno__quote {")
        self.assertNotIn("border-left-color: inherit", rule)

    # ---- 点引文跳回正文 ----

    def test_the_quote_is_a_button_that_is_not_a_button(self):
        """它是「跳回正文」的入口,就得按按钮那一套写(role + tabindex + 名字);
        但不能真做成 <button> —— 引文是可以被选中、复制走的一段话,而面板对按钮的
        mousedown 一律 preventDefault,那样就选不动了。"""
        item = _block(self.js, "function renderItem(")
        self.assertIn('q.setAttribute("role", "button")', item)
        self.assertIn('q.setAttribute("tabindex", "0")', item)
        self.assertIn("q.setAttribute(\"aria-label\",", item)

    def test_enter_and_space_jump_too(self):
        """role="button" 就得配键盘:回车与空格都要算数,否则那颗按钮只有鼠标能用。"""
        block = _block(self.js, 'els.list.addEventListener("keydown"')
        self.assertIn('e.key !== "Enter"', block)
        self.assertIn('e.key !== " "', block)
        self.assertIn("jumpFromQuote(q)", block)

    def test_a_drag_inside_the_quote_does_not_jump(self):
        """引文是可以被选中、复制走的一段话。拖选完松手会送来一次 click,那不是
        「回去」的意思。两道闸门拦它 —— 只看选区拦不住:手滑到那行文字的末尾之外
        松手时浏览器会把选区收回去(实测),所以还得看指针挪没挪窝。"""
        i = self.js.index("var quotePress = null;")
        block = self.js[i : self.js.index("键盘走同一条路", i)]
        self.assertIn("quotePress", block)
        self.assertIn("Math.abs(e.clientX - quotePress.x) > 4", block)
        self.assertIn("q.contains(sel.anchorNode)", block)

    def test_the_jump_prefers_the_passages_own_mark(self):
        """先找这条批注自己那一笔 <mark>;找不到才退到文字所在的那个块 —— 退的那一
        档对应「锚到了、但那段文字已被别人的高亮占住」(同一句话被两个人划线),
        文字确实在页面上,只是那一笔不在它名下。"""
        fn = _block(self.js, "function passageAnchor(")
        self.assertIn("mark.aipm-anno-mark[data-anno-id=", fn)
        self.assertIn("resolved[anno.id]", fn)
        self.assertIn("closest(BLOCK_SELECTOR)", fn)

    def test_a_passage_with_no_position_says_so(self):
        """两样都没有(真没定位到)时给一句回执 —— 点了没反应比说一句更糟。"""
        fn = _block(self.js, "function jumpToPassage(")
        self.assertIn("flash(", fn)
        self.assertIn("return", fn)

    def test_the_sheet_gets_out_of_the_way_first(self):
        """手机上面板是一张抽屉:半开或近全屏时正文正压在它底下,直接滚过去会
        「跳了等于没跳」。先把抽屉收回头一档(peek),落点才在面板外面。"""
        fn = _block(self.js, "function jumpToPassage(")
        self.assertIn('mode === "sheet"', fn)
        self.assertIn('snap !== "peek"', fn)
        self.assertIn('setSnap("peek")', fn)

class TestTheFloatingToolbarNeverStrands(unittest.TestCase):
    """第八轮:划词悬浮窗只能跟「当前这一次划词」一样长寿。

    它是 position: fixed 的,锚点(被划的那段话)却是正文里会动的东西 —— 页面一滚、
    面板一开、窗口一缩放,那个坐标就跟锚点对不上了。之前没有任何一条路会收它,于是
    它一直挂在屏幕上、压在各组件上面(用户报的「它会一直悬浮在那里」)。这一组把
    「什么时候该收」和「收的时候动了什么」都钉住。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")

    # ---- 该收的三个出口 ----

    def test_opening_the_panel_takes_it_with_it(self):
        """点页头那颗入口按钮并不保证把正文选区收掉(实测 headless Chromium 下就不
        收),所以不能指望 selectionchange 顺手清掉 —— 开面板那一步得自己收。"""
        fn = _block(self.js, "function openPanel()")
        self.assertIn("hideToolbar()", fn)
        # 收起那一侧本来就有,别在重构里丢掉
        self.assertIn("hideToolbar()", _block(self.js, "function closePanel()"))

    def test_a_page_scroll_takes_it_too(self):
        """scroll 不冒泡 —— 挂在 window 的捕获相上才收得到所有滚动容器。"""
        block = self.js[self.js.index('window.addEventListener(\n    "scroll"') :]
        block = block[: block.index("onViewportChange")] if "onViewportChange" in block else block
        self.assertIn("hideToolbar()", block)
        self.assertIn("capture: true", block)
        self.assertIn("passive: true", block)

    def test_a_viewport_change_takes_it_too(self):
        """窗口缩放 / 转屏 / 停靠↔抽屉换形态:正文重排,坐标同样作废。"""
        fn = self.js[self.js.index("var onViewportChange = function () {") :]
        fn = fn[: fn.index("};")]
        self.assertIn("hideToolbar()", fn)
        self.assertIn("applyMode()", fn)

    # ---- 收的判据:锚点动没动 ----

    def test_only_the_scrollers_that_carry_the_anchor_count(self):
        """判据是「这个滚动容器里有没有锚点」,不是「有没有发生滚动」。侧栏、目录、
        面板自己的列表滚起来时锚点纹丝不动,收掉工具条才是错的 —— 用户手里那段话
        还在原地,画法/颜色那几颗按钮没理由消失。"""
        block = self.js[self.js.index('window.addEventListener(\n    "scroll"') :]
        self.assertIn("target.contains(anchor)", block)
        self.assertIn("pendingSelection.range.startContainer", block)

    def test_the_scroll_path_leaves_the_selection_alone(self):
        """滚滚页面收工具条,绝不能顺手把正文选区撤掉:「重新锚定」的整个流程就是
        「在正文里选好一段话,回到面板点那颗按钮」,撤了选区那条路就只剩一句
        「先在正文里选中一段话」。"""
        block = self.js[self.js.index('window.addEventListener(\n    "scroll"') :]
        block = block[: block.index("var onViewportChange")]
        self.assertNotIn("clearSelection", block)
        self.assertNotIn("removeAllRanges", block)
        # 反过来:重新锚定读的是**活着的**正文选区,不是工具条那份 pendingSelection
        self.assertIn("selectionInContent()", _block(self.js, "function reanchor("))

    def test_the_quick_highlight_keeps_the_controls_after_clearing_selection(self):
        fn = _block(self.js, "function quickHighlight()")
        self.assertIn("clearSelection()", fn)
        self.assertIn("selection.highlight = submitAnnotation(", fn)
        handler = _block(self.js, 'document.addEventListener("selectionchange"')
        self.assertLess(handler.index("pendingSelection.highlight"), handler.index("hideToolbar()"))
        self.assertIn("selection.isCollapsed", handler)
        helper = _block(self.js, "function clearSelection()")
        self.assertIn("removeAllRanges()", helper)

    def test_the_panel_reveal_takes_it_even_when_the_panel_is_already_open(self):
        """点 ✨ 时面板常常已经开着 —— 那条路会从 openPanel 的 `if (open) return`
        上早退,把「开面板就收浮窗」整个跳过去。所以这一收得写在 revealPanel 的
        最前面,早退之前。"""
        fn = _block(self.js, "function revealPanel()")
        self.assertIn("hideToolbar()", fn)
        self.assertLess(
            fn.index("hideToolbar()"), fn.index("if (open) return"),
            "hideToolbar 必须在早退之前",
        )

    def test_the_smart_highlight_does_not_leave_it_hanging_over_the_panel(self):
        """✨ 判的是整页正文,跟手上选中那一段无关,接下来还要往正文里插一整批
        <mark> —— 选区留着的话,DOM 一动又会把浮窗摆回面板前面。"""
        fn = _block(self.js, "function smartHighlight(")
        self.assertIn("revealPanel()", fn)
        self.assertIn("clearSelection()", fn)


class TestSmartbarNotificationsCanBeDismissed(unittest.TestCase):
    """通知条自己能收(issue #88)。

    条子上的报错/进行中原本只能等下一次通知把它顶掉 —— 报错会一直挂在那儿,而
    「正在分析…」跑到一半不想等了也没有出路。右端补一颗关闭按钮。

    几条容易回退的契约:
    - 按钮是**常驻节点**,不能写进 panel.innerHTML —— 条子正文是 textContent 整段
      重写的,写进壳子里的节点第一次重画就被摘掉,留下的引用指向孤儿,挂不回来;
    - 每一次重画(纯文字 / 结果条)都得把它 appendChild 回去;
    - 收起条子 ≠ 撤销结果:建议缓存不动,再点 ✨ 原地回来;
    - 正文要可缩(min-width:0),否则长通知会把自己撑到内容宽,把按钮顶出去。
    """

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")
        cls.css = ANNO_CSS.read_text(encoding="utf-8")

    def test_the_button_is_one_persistent_node(self):
        """常驻的那一个,不是每次现造的 —— 也就不能写在 panel.innerHTML 里。"""
        shell = self.js[
            self.js.index("panel.innerHTML =") : self.js.index("document.body.appendChild(panel)")
        ]
        self.assertNotIn("aipm-anno__smart-close", shell, "按钮又写回外壳里了")
        self.assertEqual(
            self.js.count('className = "aipm-anno__smart-close"'), 1, "关闭按钮被造了不止一个"
        )
        decl = self.js[self.js.index('var smartClose = document.createElement("button")') :]
        decl = decl[: decl.index("setSmartbar")]
        self.assertIn("ICON.close", decl)
        self.assertIn('setAttribute("aria-label"', decl)

    def test_every_repaint_puts_the_button_back(self):
        """两处重画都要挂回去:textContent 一清,按钮就跟着没了。"""
        self.assertIn("appendChild(smartClose)", _block(self.js, "function setSmartbar(text, kind)"))
        self.assertIn(
            "appendChild(smartClose)", _block(self.js, "function renderSuggestions(payload")
        )

    def test_dismissing_only_hides_the_strip(self):
        """收起不等于撤销:缓存留着,再点 ✨ 原地摆回来,不重新请求、不撞冷却。"""
        handler = self.js[self.js.index("smartClose.addEventListener") :]
        handler = _strip_comments(handler[: handler.index("});")])
        self.assertIn('setSmartbar("", "")', handler)
        self.assertNotIn("suggestCache", handler)
        self.assertNotIn("localRemove", handler)

    def test_the_message_can_shrink_so_the_button_never_gets_pushed_out(self):
        """flex 行里不给 min-width:0,长通知就撑到内容宽,把关闭按钮顶到条子外面 ——
        通知越长越关不掉,正好反了。"""
        rule = _block(self.css, ".aipm-anno__smart-text {")
        self.assertEqual(_decl(rule, "flex"), "1 1 auto")
        self.assertEqual(_decl(rule, "min-width"), "0")
        # 报错文案是让人读完的,换行而不是省略号收尾
        self.assertEqual(_decl(rule, "text-overflow"), "")

    def test_the_button_is_muted_until_hovered(self):
        """它站在条子上而不是页头,颜色跟着 data-kind 走(warn 粉 / busy 灰),
        压的只是不透明度。"""
        rule = _block(self.css, ".aipm-anno__smart-close {")
        self.assertEqual(_decl(rule, "flex"), "none")
        self.assertEqual(_decl(rule, "color"), "inherit")
        self.assertLess(float(_decl(rule, "opacity")), 1)
        self.assertIn(".aipm-anno__smart-close:hover", self.css)
        self.assertIn(".aipm-anno__smart-close:focus-visible", self.css)


class TestAnnotationToolbar(unittest.TestCase):
    """正文选区的批注工具栏。"""

    @classmethod
    def setUpClass(cls):
        cls.js = ANNO_JS.read_text(encoding="utf-8")

    def test_the_pen_still_marks_the_write_annotation_button(self):
        """笔没有从别处消失:工具栏上那颗「写批注」还是它。"""
        toolbar = self.js[self.js.index('var toolbar = document.createElement("div")') :]
        toolbar = toolbar[: toolbar.index("document.body.appendChild(toolbar)")]
        button = toolbar[toolbar.index("aipm-anno__tb-annotate") :]
        self.assertIn("ICON.pen", button)


if __name__ == "__main__":
    unittest.main()


if __name__ == "__main__":
    unittest.main()
