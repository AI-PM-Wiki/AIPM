"""真实批注服务的登录恢复草稿与丢失响应回归。"""
import http.client
import http.server
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.request
import urllib.error
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

from harness import ROOT, WORK, StaticSite, AgentServer, build_site, configured_port, requested_port, free_port
from model_provider import RealModel


class ResponseDropProxy(http.server.BaseHTTPRequestHandler):
    drop_next = True
    permits = []
    writes = []
    lookups = []

    def log_message(self, *args):
        pass

    def forward(self):
        payload = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        upstream = http.client.HTTPConnection("127.0.0.1", self.server.service_port, timeout=20)
        headers = dict(self.headers)
        headers["Host"] = f"127.0.0.1:{self.server.service_port}"
        upstream.request(self.command, self.path, body=payload, headers=headers)
        response = upstream.getresponse()
        body = response.read()
        if self.command == "GET" and self.path.startswith("/api/annotation-requests/"):
            self.lookups.append({"path": self.path, "status": response.status, "body": json.loads(body)})
        if self.command == "POST" and self.path == "/api/annotation-permits":
            self.permits.append({"request": json.loads(payload), "status": response.status})
        drop = self.command == "POST" and self.path == "/api/annotations" and self.drop_next
        if self.command == "POST" and self.path == "/api/annotations":
            self.writes.append({"request": json.loads(payload), "status": response.status})
        if drop:
            type(self).drop_next = False
            self.close_connection = True
            self.connection.shutdown(socket.SHUT_RDWR)
            self.connection.close()
        else:
            self.send_response(response.status)
            for name, value in response.getheaders():
                if name.lower() not in {"connection", "transfer-encoding", "content-length"}:
                    self.send_header(name, value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        upstream.close()

    do_GET = forward
    do_POST = forward
    do_OPTIONS = forward


class RealDraftCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.runtime = WORK / "real-draft"
        cls.runtime.mkdir(parents=True, exist_ok=True)
        cls.site = StaticSite(build_site(cls.runtime / "site"))
        cls.addClassCleanup(cls.site.close)
        port = requested_port("AIPM_TEST_ANNOTATION_PORT")
        cls.proxy = http.server.ThreadingHTTPServer(("127.0.0.1", port), ResponseDropProxy)
        cls.addClassCleanup(cls.proxy.server_close)
        cls.annotation = f"http://127.0.0.1:{cls.proxy.server_port}"
        cls.proxy_thread = threading.Thread(target=cls.proxy.serve_forever)
        cls.proxy_thread.start()
        cls.addClassCleanup(cls.proxy_thread.join)
        cls.addClassCleanup(cls.proxy.shutdown)
        cls.service = None
        cls.log = None
        cls.env = dict(os.environ, HOST="127.0.0.1", DEV_AUTH_BYPASS="true", DEV_AUTH_LOGIN="draft-review",
                       SITE_BASE=cls.site.base, ALLOWED_ORIGINS=cls.site.base,
                       RETURN_ORIGINS=cls.site.base,
                       SEARCH_INDEX_URL=cls.site.base + "/search/search_index.json",
                       TMPDIR=str(cls.runtime))
        cls.playwright = sync_playwright().start()
        cls.addClassCleanup(cls.playwright.stop)
        cls.engine = cls.playwright.chromium.launch()
        cls.addClassCleanup(cls.engine.close)

    @classmethod
    def start_service(cls):
        cls.proxy.service_port = configured_port("AIPM_TEST_DRAFT_SERVICE_PORT")
        cls.service_origin = f"http://127.0.0.1:{cls.proxy.service_port}"
        cls.env["PORT"] = str(cls.proxy.service_port)
        cls.log = (cls.runtime / "service.log").open("a")
        cls.service = subprocess.Popen(["node", str(ROOT / "aipm-server" / "main.ts")],
                                       cwd=cls.runtime, env=cls.env,
                                       stdout=cls.log, stderr=subprocess.STDOUT)
        for _ in range(150):
            if cls.service.poll() is not None:
                raise AssertionError((cls.runtime / "service.log").read_text())
            try:
                with urllib.request.urlopen(cls.service_origin + "/healthz", timeout=1):
                    return
            except (urllib.error.URLError, TimeoutError):
                time.sleep(0.1)
        raise AssertionError("批注服务启动超时")

    @classmethod
    def stop_service(cls):
        if cls.service is not None:
            cls.service.terminate()
            cls.service.wait(timeout=15)
            cls.service = None
        if cls.log is not None:
            cls.log.close()
            cls.log = None

    def new_context(self, *, with_agent=False, session=None, mobile=False):
        if with_agent:
            model = RealModel()
            self.addCleanup(model.close)
            agent = AgentServer(self.site, model)
            self.addCleanup(agent.close)
            origin = agent.base
        else:
            origin = f"http://127.0.0.1:{free_port()}"
        storage = None
        if session:
            storage = {"cookies": [], "origins": [{"origin": self.site.base, "localStorage": [
                {"name": "aipm-anno-auth", "value": json.dumps(session)}
            ]}]}
        context = self.engine.new_context(storage_state=storage, is_mobile=mobile, has_touch=mobile)
        context.add_init_script("window.__aipmLocalApi = " + json.dumps({"agent": origin, "annotation": self.annotation}))
        return context

    def setUp(self):
        ResponseDropProxy.permits.clear()
        ResponseDropProxy.lookups.clear()
        self.__class__.data = tempfile.mkdtemp(dir=self.runtime)
        self.env["DATA_DIR"] = self.data
        self.addCleanup(self.stop_service)
        self.start_service()

    def open_editor(self, page, session, body):
        with page.expect_response(self.annotation + "/api/auth/me") as me, \
                page.expect_response("**/api/annotations?*scope=mine") as mine:
            page.goto(self.site.base + "/ai/rag/", wait_until="domcontentloaded")
        self.assertEqual(me.value.status, 200)
        self.assertEqual(me.value.json()["user"]["githubId"], session["user"]["githubId"])
        self.assertEqual(mine.value.status, 200)
        self.assertIsInstance(mine.value.json()["annotations"], list)
        page.wait_for_function("window.__aipmIntegrityReady && window.__aipmAnnoAuth.isLoggedIn()")
        page.locator(".aipm-anno-entry").click()
        page.wait_for_function("document.querySelector('#aipm-annotations').getAnimations().length === 0")
        page.locator(".aipm-anno__title").click()
        page.locator(".aipm-anno__publish textarea").click()
        page.locator(".aipm-anno__input--comment").fill(body)
        page.locator(".aipm-anno__visbtn").click()
        page.locator("button[data-vis=public]").click()
        self.assertEqual(page.locator(".aipm-anno__visbtn").get_attribute("aria-label"), "可见范围：公开")
        self.assertEqual(page.locator(".aipm-anno__input--comment").input_value(), body)

    def dev_session(self):
        request = urllib.request.Request(self.service_origin + "/api/auth/dev", data=b"{}",
                                         headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request) as response:
            return json.load(response)

    def test_guest_comment_chooses_visibility_before_writing(self):
        ResponseDropProxy.writes.clear()
        context = self.new_context()
        self.addCleanup(context.close)
        page = context.new_page()
        url = self.site.base + "/ai/rag/"
        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_function("window.__aipmIntegrityReady")
        page.locator(".aipm-anno-entry").click()
        page.locator(".aipm-anno__title").click()
        editor = page.locator(".aipm-anno__publish")
        editor.locator("textarea").click()
        editor.locator(".aipm-anno__visbtn").click()
        editor.locator("[data-vis=private]").click()
        self.assertEqual(page.url, url)
        self.assertTrue(editor.get_by_role("button", name="登录后发布").is_disabled())
        self.assertIsNone(page.evaluate("window.__aipmAnnoStore.peekDraft()"))
        body = "核对不同用户权限下可检索的资料。"
        editor.locator("textarea").fill(body)
        editor.get_by_role("button", name="收起").click()
        editor.locator("textarea").click()
        self.assertEqual(editor.locator("textarea").input_value(), body)
        self.assertEqual(editor.locator(".aipm-anno__vislabel").inner_text(), "私有")
        with page.expect_response(lambda r: "/api/auth/github/start" in r.url) as login:
            editor.get_by_role("button", name="登录后发布").click()
        self.assertEqual(login.value.status, 503)
        page.wait_for_url(login.value.url, wait_until="domcontentloaded")
        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_function("window.__aipmIntegrityReady")
        draft = page.evaluate("window.__aipmAnnoStore.peekDraft()")
        self.assertEqual((draft["body"], draft["visibility"], draft["scope"]), (body, "private", "page"))
        self.assertEqual(draft["sendState"], "unsent")
        self.assertIsNone(draft["identity"])
        editor.locator("textarea").wait_for(state="visible")
        self.assertEqual(editor.locator("textarea").input_value(), body)
        self.assertEqual(editor.locator(".aipm-anno__vislabel").inner_text(), "私有")
        revised = body + "补充文档权限变更后的场景。"
        editor.locator("textarea").fill(revised)
        with page.expect_response(lambda r: "/api/auth/github/start" in r.url) as login:
            editor.get_by_role("button", name="登录后发布").click()
        self.assertEqual(login.value.status, 503)
        page.wait_for_url(login.value.url, wait_until="domcontentloaded")
        page.goto(url, wait_until="domcontentloaded")
        editor.locator("textarea").wait_for(state="visible")
        saved = page.evaluate("window.__aipmAnnoStore.peekDraft()")
        self.assertEqual((saved["requestId"], saved["visibility"], saved["body"]),
                         (draft["requestId"], "private", revised))
        self.assertEqual(ResponseDropProxy.permits, [])
        self.assertEqual(ResponseDropProxy.writes, [])
        self.assertEqual(page.evaluate("window.__aipmAnnoStore.localList(location.pathname)"), [])

    def test_guest_comment_can_change_scope_after_writing(self):
        ResponseDropProxy.writes.clear()
        context = self.new_context(mobile=True)
        self.addCleanup(context.close)
        page = context.new_page()
        page.set_viewport_size({"width": 320, "height": 568})
        url = self.site.base + "/ai/rag/"
        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_function("window.__aipmIntegrityReady")
        page.locator(".aipm-anno-entry").tap()
        page.locator(".aipm-anno__title").tap()
        editor = page.locator(".aipm-anno__publish")
        body = "比较分组检索与全文检索的结果。"
        editor.locator("textarea").tap()
        self.assertEqual(editor.get_attribute("data-expanded"), "true")
        editor.locator("textarea").fill(body)
        for visibility in ("public", "private", "local"):
            editor.locator(".aipm-anno__visbtn").tap()
            editor.locator(f"[data-vis={visibility}]").tap()
            self.assertEqual(page.url, url)
            self.assertEqual(editor.locator("textarea").input_value(), body)
            action = "发布" if visibility == "local" else "登录后发布"
            button = editor.get_by_role("button", name=action, exact=True)
            self.assertTrue(button.is_enabled())
            rect = button.bounding_box()
            self.assertLessEqual(rect["x"] + rect["width"], 320)
            self.assertIsNone(page.evaluate("window.__aipmAnnoStore.peekDraft()"))
        editor.get_by_role("button", name="收起").tap()
        with page.expect_response(lambda r: "/api/auth/github/start" in r.url) as login:
            page.locator(".aipm-anno__account").tap()
        self.assertEqual(login.value.status, 503)
        page.wait_for_url(login.value.url, wait_until="domcontentloaded")
        page.go_back(wait_until="domcontentloaded")
        self.assertEqual(page.url, url)
        editor.locator("textarea").wait_for(state="visible")
        self.assertEqual(editor.locator("textarea").input_value(), body)
        self.assertEqual(editor.locator(".aipm-anno__vislabel").inner_text(), "仅本机")
        editor.get_by_role("button", name="发布", exact=True).tap()
        page.locator(".aipm-anno__comment").wait_for(state="visible")
        self.assertEqual(page.locator(".aipm-anno__cbody").inner_text(), body)
        self.assertIsNone(page.evaluate("window.__aipmAnnoStore.peekDraft()"))
        self.assertEqual(ResponseDropProxy.permits, [])
        self.assertEqual(ResponseDropProxy.writes, [])

    def open_chat(self, page):
        page.wait_for_function("() => window.__aipmIntegrityReady && window.__aipmChat")
        if page.locator(".aipm-chat__fab").get_attribute("aria-expanded") != "true":
            page.locator(".aipm-chat__fab").click()
        page.locator(".aipm-chat__input").wait_for(state="visible")

    def saved_proposal(self, page, identity):
        proposals = page.evaluate("""identity => JSON.parse(
            localStorage.getItem('aipm-chat-history:' + identity) || '[]'
        ).flatMap(turn => turn.proposals || [])""", identity)
        self.assertEqual(len(proposals), 1)
        return proposals[0]

    def request_proposal(self, page, *, body, visibility, quote=""):
        self.open_chat(page)
        args = {"scope": "text" if quote else "page", "quote": quote, "body": body, "visibility": visibility}
        page.locator(".aipm-chat__input").fill(
            "请在当前文章调用一次 propose_annotation，严格使用下列参数，正文和引文均逐字保留。"
            + json.dumps(args, ensure_ascii=False))
        page.locator(".aipm-chat__send").click()
        card = page.locator(".aipm-chat__proposal")
        card.get_by_role("button", name="采纳", exact=True).wait_for(timeout=180_000)
        page.locator(".aipm-chat__send:not(.is-stop)").wait_for(timeout=180_000)
        identity = page.evaluate("() => window.__aipmAnnoAuth.user()?.githubId ?? 'guest'")
        proposal = self.saved_proposal(page, identity)
        self.assertEqual(proposal["page"], "/ai/rag/")
        self.assertRegex(proposal["requestId"], r"^[A-Za-z0-9_-]{8,128}$")
        self.assertEqual({key: proposal[key] for key in args}, args)
        self.assertTrue(card.locator(".aipm-chat__proposal-vis").is_enabled())
        self.assertEqual(card.locator(".aipm-chat__proposal-vis").input_value(), visibility)
        self.assertEqual(ResponseDropProxy.permits, [])
        self.assertEqual(ResponseDropProxy.writes, [])
        return proposal

    def open_confirmation(self, page, proposal):
        card = page.locator(".aipm-chat__proposal")
        card.get_by_role("button", name="采纳", exact=True).click()
        frame = card.frame_locator('iframe[title="受保护内容"]')
        frame.get_by_role("button", name="确认保存", exact=True).wait_for()
        self.assertEqual(frame.locator("#body").inner_text(), proposal["body"])
        self.assertEqual(frame.locator("#target").text_content(), proposal["quote"])
        label = {"public": "公开", "private": "仅自己可见"}[proposal["visibility"]]
        self.assertEqual(frame.locator("#visibility").inner_text(), label)
        self.assertTrue(card.locator(".aipm-chat__proposal-vis").is_disabled())
        return frame

    def consent_record(self, page, proposal):
        records = page.evaluate("""requestId => JSON.parse(
            localStorage.getItem('aipm-anno-consent-v1')
        ).records.filter(record => record.requestId === requestId)""", proposal["requestId"])
        self.assertEqual(len(records), 1)
        return records[0]

    def test_unknown_draft_keeps_scope_and_retries_original_write(self):
        ResponseDropProxy.drop_next = True
        ResponseDropProxy.writes.clear()
        request = urllib.request.Request(self.service_origin + "/api/auth/dev",
                                         data=b"{}", headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request) as response:
            session = json.load(response)
        before_count = len(json.loads((Path(self.data) / "store.json").read_text())["annotations"])
        context = self.new_context(session=session)
        page = context.new_page()
        try:
            body = "真实服务响应中断"
            self.open_editor(page, session, body)
            with page.expect_event("requestfailed", predicate=lambda r: r.method == "POST" and r.url.endswith("/api/annotations")):
                page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => JSON.parse(localStorage.getItem('aipm-anno-manual-draft-v1') || '{}').resultUnknown === true")
            self.assertEqual(len(ResponseDropProxy.writes), 1)
            self.assertEqual(ResponseDropProxy.writes[0]["status"], 201)
            self.assertTrue(page.locator(".aipm-anno__visbtn").is_disabled())
            self.assertFalse(page.locator(".aipm-anno__input--comment").is_editable())
            page.evaluate("() => document.querySelector('.aipm-anno__visbtn').click()")
            self.assertEqual(page.evaluate("() => JSON.parse(localStorage.getItem('aipm-anno-manual-draft-v1')).visibility"), "public")
            self.assertIsNone(page.evaluate("() => localStorage.getItem('aipm-anno-local')"))
            original = page.evaluate("() => JSON.parse(localStorage.getItem('aipm-anno-manual-draft-v1'))")
            page.reload(wait_until="networkidle")
            self.assertEqual(page.evaluate("() => JSON.parse(localStorage.getItem('aipm-anno-manual-draft-v1'))"), original)
            self.assertEqual(len(ResponseDropProxy.writes), 1)
            self.assertTrue(page.locator(".aipm-anno__visbtn").is_disabled())
            page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => !localStorage.getItem('aipm-anno-manual-draft-v1')")
            self.assertEqual([write["status"] for write in ResponseDropProxy.writes], [201])
            self.assertEqual(ResponseDropProxy.lookups[-1]["path"], "/api/annotation-requests/" + original["requestId"])
            self.assertEqual(ResponseDropProxy.lookups[-1]["body"]["operation"]["status"], "succeeded")
            state = json.loads((Path(self.data) / "store.json").read_text())
            self.assertEqual(len(state["annotations"]), before_count + 1)
            self.assertEqual(sum(a["body"] == body for a in state["annotations"]), 1)
            self.stop_service()
            self.start_service()
            with urllib.request.urlopen(self.service_origin + "/api/annotations?page=/ai/rag/&scope=public") as response:
                annotations = json.load(response)["annotations"]
                self.assertEqual(len(annotations), before_count + 1)
                self.assertEqual(sum(a["body"] == body for a in annotations), 1)
        finally:
            context.close()

    def test_manual_retry_after_storage_failure_keeps_unknown_scope(self):
        ResponseDropProxy.drop_next = False
        ResponseDropProxy.writes.clear()
        request = urllib.request.Request(self.service_origin + "/api/auth/dev",
                                         data=b"{}", headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request) as response:
            session = json.load(response)
        context = self.new_context(session=session)
        page = context.new_page()
        obstruction = Path(self.data) / "store.json.tmp"
        try:
            self.open_editor(page, session, "Manual retry durability review")
            obstruction.mkdir()
            with page.expect_response(lambda response: response.url.endswith("/api/annotations") and response.request.method == "POST") as initial:
                page.locator(".aipm-anno__save").click()
            self.assertEqual(initial.value.status, 503)
            page.wait_for_function("() => document.querySelector(\".aipm-anno__hint\")?.textContent.includes(\"保存失败\")")
            self.assertEqual(len(json.loads((Path(self.data) / "store.json").read_text())["annotations"]), 0)
            obstruction.rmdir()
            ResponseDropProxy.drop_next = True
            with page.expect_event("requestfailed", predicate=lambda req: req.url.endswith("/api/annotations") and req.method == "POST"):
                page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => !document.querySelector(\".aipm-anno__save\").disabled")
            self.assertTrue(page.locator(".aipm-anno__visbtn").is_disabled())
            self.assertFalse(page.locator(".aipm-anno__input--comment").is_editable())
            self.assertTrue(page.evaluate("() => JSON.parse(localStorage.getItem(\"aipm-anno-manual-draft-v1\")).resultUnknown"))
            self.assertEqual([write["status"] for write in ResponseDropProxy.writes], [503, 201])
            self.assertEqual(ResponseDropProxy.writes[0]["request"], ResponseDropProxy.writes[1]["request"])
            self.assertIsNone(page.evaluate("() => localStorage.getItem(\"aipm-anno-local\")"))
            page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => !localStorage.getItem(\"aipm-anno-manual-draft-v1\")")
            self.assertEqual([write["status"] for write in ResponseDropProxy.writes], [503, 201])
            self.assertEqual(ResponseDropProxy.lookups[-1]["body"]["operation"]["status"], "succeeded")
            self.assertEqual(len(json.loads((Path(self.data) / "store.json").read_text())["annotations"]), 1)
            self.stop_service()
            self.start_service()
            with urllib.request.urlopen(self.service_origin + "/api/annotations?page=/ai/rag/&scope=public") as response:
                self.assertEqual(len(json.load(response)["annotations"]), 1)
        finally:
            if obstruction.is_dir():
                obstruction.rmdir()
            context.close()

    def test_new_editor_submission_preserves_unknown_result(self):
        ResponseDropProxy.drop_next = False
        ResponseDropProxy.writes.clear()
        request = urllib.request.Request(self.service_origin + "/api/auth/dev",
                                         data=b"{}", headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request) as response:
            session = json.load(response)
        context = self.new_context(session=session)
        page = context.new_page()
        try:
            self.open_editor(page, session, "New editor interrupted response")
            ResponseDropProxy.drop_next = True
            with page.expect_event("requestfailed", predicate=lambda req: req.url.endswith("/api/annotations") and req.method == "POST"):
                page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => !document.querySelector(\".aipm-anno__save\").disabled")
            draft = page.evaluate("() => JSON.parse(localStorage.getItem(\"aipm-anno-manual-draft-v1\"))")
            self.assertTrue(draft["resultUnknown"])
            self.assertEqual(draft["visibility"], "public")
            self.assertEqual(page.locator(".aipm-anno__input--comment").input_value(), draft["body"])
            self.assertTrue(page.locator(".aipm-anno__visbtn").is_disabled())
            self.assertFalse(page.locator(".aipm-anno__input--comment").is_editable())
            page.reload(wait_until="networkidle")
            self.assertEqual(page.evaluate("() => JSON.parse(localStorage.getItem('aipm-anno-manual-draft-v1'))"), draft)
            self.assertEqual([write["status"] for write in ResponseDropProxy.writes], [201])
            page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => !localStorage.getItem(\"aipm-anno-manual-draft-v1\")")
            self.assertEqual(ResponseDropProxy.lookups[-1]["path"], "/api/annotation-requests/" + draft["requestId"])
            self.assertEqual(ResponseDropProxy.lookups[-1]["status"], 200)
            self.assertEqual([write["status"] for write in ResponseDropProxy.writes], [201])
            state = json.loads((Path(self.data) / "store.json").read_text())["annotations"]
            self.assertEqual(sum(a["body"] == "New editor interrupted response" for a in state), 1)
            self.stop_service()
            self.start_service()
            with urllib.request.urlopen(self.service_origin + "/api/annotations?page=/ai/rag/&scope=public") as response:
                self.assertEqual(sum(a["body"] == "New editor interrupted response" for a in json.load(response)["annotations"]), 1)
        finally:
            context.close()

    def test_unknown_login_logout_and_refresh_reuse_original_request(self):
        ResponseDropProxy.writes.clear()
        ResponseDropProxy.drop_next = True
        request = urllib.request.Request(self.service_origin + "/api/auth/dev", data=b"{}",
                                         headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request) as response:
            session = json.load(response)
        context = self.new_context(session=session)
        page = context.new_page()
        body = "Unknown login lifecycle"
        try:
            self.open_editor(page, session, body)
            with page.expect_event("requestfailed", predicate=lambda r: r.method == "POST" and r.url.endswith("/api/annotations")):
                page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => !document.querySelector('.aipm-anno__save').disabled")
            before = page.evaluate("() => JSON.parse(localStorage.getItem('aipm-anno-manual-draft-v1'))")
            self.assertTrue(before["resultUnknown"])
            page.locator(".aipm-anno__account").click()
            page.locator(".aipm-anno__logout").click()
            page.wait_for_function("() => !localStorage.getItem('aipm-anno-auth')")
            with page.expect_response(lambda r: "/api/auth/github/start" in r.url) as login:
                page.locator(".aipm-anno__account").click()
            self.assertEqual(login.value.status, 503)
            page.goto(self.site.base + "/ai/rag/", wait_until="commit")
            page.locator(".aipm-anno__toast").filter(has_text="原身份无法确认").wait_for(state="visible")
            self.assertTrue(page.locator(".aipm-anno__toast").is_visible())
            self.assertEqual(page.evaluate("() => JSON.parse(localStorage.getItem('aipm-anno-manual-draft-v1'))"), before)
            self.assertEqual(page.locator(".aipm-anno__input--comment").count(), 0)
            self.assertEqual([write["status"] for write in ResponseDropProxy.writes], [201])
            with urllib.request.urlopen(request) as response:
                renewed = json.load(response)
            page.evaluate("auth => localStorage.setItem('aipm-anno-auth', JSON.stringify(auth))", renewed)
            page.reload(wait_until="networkidle")
            self.assertEqual(page.evaluate("() => JSON.parse(localStorage.getItem('aipm-anno-manual-draft-v1'))"), before)
            self.assertTrue(page.locator(".aipm-anno__visbtn").is_disabled())
            self.assertFalse(page.locator(".aipm-anno__input--comment").is_editable())
            with page.expect_response(lambda r: r.request.method == "GET" and "/api/annotation-requests/" in r.url) as retry:
                page.locator(".aipm-anno__save").click()
            self.assertEqual(retry.value.status, 200)
            page.wait_for_function("() => !localStorage.getItem('aipm-anno-manual-draft-v1')")
            page.reload(wait_until="networkidle")
            self.assertEqual([write["status"] for write in ResponseDropProxy.writes], [201])
            self.assertEqual(ResponseDropProxy.lookups[-1]["path"], "/api/annotation-requests/" + before["requestId"])
            self.stop_service()
            self.start_service()
            with urllib.request.urlopen(self.service_origin + "/api/annotations?page=/ai/rag/&scope=public") as response:
                self.assertEqual(sum(a["body"] == body for a in json.load(response)["annotations"]), 1)
        finally:
            context.close()

    def test_definite_failure_local_save_consumes_matching_draft(self):
        ResponseDropProxy.writes.clear()
        ResponseDropProxy.drop_next = False
        request = urllib.request.Request(self.service_origin + "/api/auth/dev", data=b"{}",
                                         headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request) as response:
            session = json.load(response)
        context = self.new_context(session=session)
        page = context.new_page()
        obstruction = Path(self.data) / "store.json.tmp"
        body = "Definite failure local choice"
        try:
            self.open_editor(page, session, body)
            obstruction.mkdir()
            with page.expect_response(lambda r: r.request.method == "POST" and r.url.endswith("/api/annotations")) as failed:
                page.locator(".aipm-anno__save").click()
            self.assertEqual(failed.value.status, 503)
            page.wait_for_function("() => document.querySelector('.aipm-anno__hint')?.textContent.includes('保存失败')")
            self.assertFalse(page.locator(".aipm-anno__visbtn").is_disabled())
            obstruction.rmdir()
            page.locator(".aipm-anno__visbtn").click()
            page.locator("button[data-vis=local]").click()
            page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => !!localStorage.getItem('aipm-anno-local')")
            self.assertIsNone(page.evaluate("() => localStorage.getItem('aipm-anno-manual-draft-v1')"))
            page.reload(wait_until="networkidle")
            self.assertEqual([write["status"] for write in ResponseDropProxy.writes], [503])
            self.stop_service()
            self.start_service()
            with urllib.request.urlopen(self.service_origin + "/api/annotations?page=/ai/rag/&scope=public") as response:
                self.assertEqual(sum(a["body"] == body for a in json.load(response)["annotations"]), 0)
        finally:
            if obstruction.is_dir():
                obstruction.rmdir()
            context.close()

    def test_manual_success_does_not_schedule_another_write(self):
        ResponseDropProxy.writes.clear()
        ResponseDropProxy.drop_next = True
        request = urllib.request.Request(self.service_origin + "/api/auth/dev", data=b"{}",
                                         headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request) as response:
            session = json.load(response)
        context = self.new_context(session=session)
        page = context.new_page()
        body = "Manual success exactly once"
        try:
            self.open_editor(page, session, body)
            with page.expect_event("requestfailed", predicate=lambda r: r.method == "POST" and r.url.endswith("/api/annotations")):
                page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => !document.querySelector('.aipm-anno__save').disabled")
            self.assertTrue(page.locator(".aipm-anno__visbtn").is_disabled())
            with page.expect_response(lambda r: r.request.method == "GET" and "/api/annotation-requests/" in r.url) as retry:
                page.locator(".aipm-anno__save").click()
            self.assertEqual(retry.value.status, 200)
            page.wait_for_function("() => !localStorage.getItem('aipm-anno-manual-draft-v1')")
            page.reload(wait_until="networkidle")
            self.assertEqual([write["status"] for write in ResponseDropProxy.writes], [201])
            self.assertEqual(ResponseDropProxy.lookups[-1]["status"], 200)
            page.locator(".aipm-anno-entry").click()
            page.locator(".aipm-anno__title").click()
            page.locator(".aipm-anno__cbody").filter(has_text=body).wait_for(state="visible")
            self.assertEqual(page.locator(".aipm-anno__comment").count(), 1)
            self.assertEqual(page.locator(".aipm-anno__publish textarea").input_value(), "")
            page.close()
            self.stop_service()
            self.start_service()
            with urllib.request.urlopen(self.service_origin + "/api/annotations?page=/ai/rag/&scope=public") as response:
                self.assertEqual(sum(a["body"] == body for a in json.load(response)["annotations"]), 1)
        finally:
            context.close()

    def test_local_save_preserves_unrelated_draft(self):
        ResponseDropProxy.writes.clear()
        ResponseDropProxy.drop_next = False
        context = self.new_context()
        page = context.new_page()
        other = {"requestId": "other-draft-20260923", "page": "/ai/rag/",
                 "body": "Keep the other draft", "visibility": "public", "resultUnknown": True,
                 "scope": "page", "selectors": None}
        try:
            page.goto(self.site.base + "/ai/rag/", wait_until="load")
            page.locator(".aipm-anno-entry").click()
            page.locator(".aipm-anno__title").click()
            page.locator(".aipm-anno__publish textarea").click()
            page.locator(".aipm-anno__input--comment").fill("Local while another draft exists")
            page.evaluate("draft => localStorage.setItem('aipm-anno-draft', JSON.stringify(draft))", other)
            page.locator(".aipm-anno__save").click()
            page.wait_for_function("() => !!localStorage.getItem('aipm-anno-local')")
            self.assertEqual(page.evaluate("() => JSON.parse(localStorage.getItem('aipm-anno-draft')).requestId"), other["requestId"])
            self.assertEqual(len(ResponseDropProxy.writes), 0)
        finally:
            context.close()

    def test_unsent_proposal_with_request_id_remains_editable_after_login_failure(self):
        ResponseDropProxy.writes.clear()
        ResponseDropProxy.drop_next = False
        context = self.new_context(with_agent=True)
        page = context.new_page()
        try:
            page.goto(self.site.base + "/ai/rag/", wait_until="load")
            proposal = self.request_proposal(page, body="Unsent proposal", visibility="public")
            card = page.locator(".aipm-chat__proposal")
            card.get_by_role("button", name="采纳", exact=True).click()
            recover = card.get_by_role("button", name="登录后手动恢复", exact=True)
            recover.wait_for()
            self.assertTrue(card.locator(".aipm-chat__proposal-vis").is_disabled())
            self.assertEqual(card.locator(".aipm-confirmation-frame").count(), 0)
            self.assertEqual(ResponseDropProxy.permits, [])
            self.assertEqual(ResponseDropProxy.writes, [])
            with page.expect_response(lambda r: "/api/auth/github/start" in r.url) as login:
                recover.click()
            self.assertEqual(login.value.status, 503)
            self.assertEqual(login.value.json()["error"], "auth_unavailable")
            return_url, = parse_qs(urlsplit(login.value.url).query)["return"]
            destination = urlsplit(return_url)
            self.assertEqual(destination._replace(query="", fragment="").geturl(), self.site.base + proposal["page"])
            self.assertIn("aipm_agent_draft", parse_qs(destination.query))
            page.goto(self.site.base + "/ai/rag/", wait_until="load")
            self.open_chat(page)
            draft = page.evaluate("() => JSON.parse(localStorage.getItem('aipm-agent-login-draft-v1'))")
            self.assertEqual(draft["site"], self.site.base)
            self.assertEqual(draft["proposal"], proposal)
            self.assertEqual(self.saved_proposal(page, "guest"), proposal)
            self.assertIsNone(page.evaluate("() => window.__aipmAnnoAuth.user()"))
            self.assertIsNone(page.evaluate("() => localStorage.getItem('aipm-anno-manual-draft-v1')"))
            self.assertIsNone(page.evaluate("() => localStorage.getItem('aipm-anno-consent-v1')"))
            self.assertEqual(card.locator(".aipm-chat__proposal-vis").input_value(), "public")
            self.assertTrue(card.locator(".aipm-chat__proposal-vis").is_disabled())
            card.get_by_role("button", name="采纳", exact=True).click()
            recover.wait_for()
            self.assertTrue(recover.is_enabled())
            self.assertEqual(page.evaluate("() => JSON.parse(localStorage.getItem('aipm-agent-login-draft-v1'))"), draft)
            self.assertEqual(ResponseDropProxy.permits, [])
            self.assertEqual(ResponseDropProxy.writes, [])
            self.assertEqual(ResponseDropProxy.lookups, [])
            self.assertEqual(page.request.get(self.annotation + "/api/annotations?page=/ai/rag/&scope=mine").status, 401)

            session = self.dev_session()
            identity = session["user"]["githubId"]
            page.evaluate("auth => localStorage.setItem('aipm-anno-auth', JSON.stringify(auth))", session)
            with page.expect_response(self.annotation + "/api/auth/me") as me:
                page.reload(wait_until="load")
            self.assertEqual(me.value.json()["user"]["githubId"], identity)
            self.open_chat(page)
            self.assertEqual(card.count(), 0)
            self.assertEqual(page.evaluate("() => JSON.parse(localStorage.getItem('aipm-agent-login-draft-v1'))"), draft)
            page.goto(return_url, wait_until="load")
            self.open_chat(page)
            restored = page.evaluate("""id => JSON.parse(
                localStorage.getItem('aipm-agent-login-draft-v1:' + id)
            )""", identity)
            self.assertEqual(restored, {**draft, "identity": str(identity)})
            self.assertIsNone(page.evaluate("() => localStorage.getItem('aipm-agent-login-draft-v1')"))
            self.assertIsNone(page.evaluate("() => sessionStorage.getItem('aipm-agent-login-intent-v1')"))
            self.assertEqual(page.evaluate("id => JSON.parse(localStorage.getItem('aipm-chat-history:' + id) || '[]')",
                                           identity), [])
            self.assertEqual(self.saved_proposal(page, "guest"), proposal)
            frame = self.open_confirmation(page, proposal)
            frame.locator("#agree:enabled").wait_for()
            frame.locator("#cancel").click()
            frame.get_by_text("已取消，未写入。").wait_for()
            self.assertEqual(ResponseDropProxy.permits, [])
            self.assertEqual(ResponseDropProxy.writes, [])
            self.assertEqual(ResponseDropProxy.lookups, [])
        finally:
            context.close()

    def test_unknown_proposal_login_failure_retains_original_request(self):
        self.reconcile_proposal(body="Proposal unknown login lifecycle", visibility="public")

    def test_unknown_proposal_retry_login_failure_keeps_text_selection(self):
        self.reconcile_proposal(body="Proposal anchored text after login", visibility="private", quote="检索增强生成")

    def reconcile_proposal(self, *, body, visibility, quote=""):
        ResponseDropProxy.writes.clear()
        ResponseDropProxy.drop_next = True
        session = self.dev_session()
        identity = session["user"]["githubId"]
        context = self.new_context(with_agent=True, session=session)
        page = context.new_page()
        try:
            with page.expect_response(self.annotation + "/api/auth/me") as me:
                page.goto(self.site.base + "/ai/rag/", wait_until="load")
            self.assertEqual(me.value.json()["user"]["githubId"], identity)
            page.wait_for_function("() => window.__aipmAnnoAuth.isVerified()")
            proposal = self.request_proposal(page, body=body, visibility=visibility, quote=quote)
            self.assertEqual(self.saved_proposal(page, identity), proposal)
            frame = self.open_confirmation(page, proposal)
            frame.locator("#agree:enabled").wait_for()
            self.assertEqual(ResponseDropProxy.permits, [])
            self.assertEqual(ResponseDropProxy.writes, [])
            with page.expect_event("requestfailed", predicate=lambda r: r.method == "POST" and r.url.endswith("/api/annotations")):
                frame.locator("#agree").click()
            frame.get_by_text("结果未知；只能查询原请求，不能再次提交。").wait_for()
            self.assertTrue(frame.locator("#agree").is_disabled())
            self.assertTrue(frame.locator("#check").is_enabled())
            self.assertFalse(frame.locator("#retry").is_visible())
            before = self.consent_record(page, proposal)
            self.assertEqual(before["status"], "unknown")
            self.assertEqual(before["identity"], str(identity))
            self.assertEqual(before["site"], self.site.base)
            self.assertEqual(before["request"]["proposalId"], proposal["id"])
            self.assertEqual(before["request"]["scope"], proposal["scope"])
            self.assertEqual(before["request"].get("quote", ""), quote)
            target = {"scope": "page", "selectors": []} if not quote else {"selectors": [
                {"type": "TextQuoteSelector", "exact": quote, "prefix": proposal["prefix"], "suffix": proposal["suffix"]}
            ]}
            payload = {key: proposal[key] for key in ("requestId", "page", "body", "visibility", "color", "style")}
            payload["target"] = target
            recorded = [{"request": payload, "status": 201}]
            self.assertEqual(ResponseDropProxy.permits, recorded)
            self.assertEqual(ResponseDropProxy.writes, recorded)
            self.assertEqual(ResponseDropProxy.lookups, [])
            page.locator(".aipm-anno-entry").click()
            page.locator(".aipm-anno__account").click()
            with page.expect_response(self.annotation + "/api/auth/logout") as logout:
                page.locator(".aipm-anno__logout").click()
            self.assertTrue(logout.value.json()["revoked"])
            page.wait_for_function("() => !localStorage.getItem('aipm-anno-auth') && !window.__aipmAnnoAuth.user()")
            self.assertEqual(page.locator(".aipm-chat__proposal").count(), 0)
            mine = self.annotation + "/api/annotations?page=/ai/rag/&scope=mine"
            self.assertEqual(page.request.get(mine).status, 401)
            self.assertEqual(page.request.get(mine, headers={"Authorization": "Bearer " + session["token"]}).status, 401)
            if visibility == "private":
                public = page.request.get(self.annotation + "/api/annotations?page=/ai/rag/&scope=public")
                self.assertEqual(public.json()["annotations"], [])
                stored, = json.loads((Path(self.data) / "store.json").read_text())["annotations"]
                self.assertEqual(page.request.get(self.annotation + "/api/annotations/" + stored["id"]).status, 404)
            with page.expect_response(lambda r: "/api/auth/github/start" in r.url) as login:
                page.locator(".aipm-anno__account").click()
            self.assertEqual(login.value.status, 503)
            for _ in range(2):
                page.goto(self.site.base + "/ai/rag/", wait_until="load")
                self.open_chat(page)
                self.assertEqual(page.locator(".aipm-chat__proposal").count(), 0)
                self.assertEqual(page.locator(".aipm-anno__input--comment").count(), 0)
                self.assertNotIn(body, page.evaluate("() => localStorage.getItem('aipm-chat-history:guest') || ''"))
                self.assertEqual(self.saved_proposal(page, identity), proposal)
                self.assertEqual(self.consent_record(page, proposal), before)
                self.assertEqual(ResponseDropProxy.writes, recorded)
                self.assertEqual(ResponseDropProxy.lookups, [])
            renewed = self.dev_session()
            self.assertEqual(renewed["user"]["githubId"], identity)
            self.assertTrue(renewed["token"] != session["token"])
            page.evaluate("auth => localStorage.setItem('aipm-anno-auth', JSON.stringify(auth))", renewed)
            with page.expect_response(self.annotation + "/api/auth/me") as me:
                page.reload(wait_until="load")
            self.assertEqual(me.value.json()["user"]["githubId"], identity)
            self.open_chat(page)
            self.assertEqual(self.saved_proposal(page, identity), proposal)
            frame = self.open_confirmation(page, proposal)
            frame.get_by_text("结果未知；只能查询原请求，不能再次提交。").wait_for()
            self.assertTrue(frame.locator("#agree").is_disabled())
            self.assertFalse(frame.locator("#retry").is_visible())
            self.assertEqual(self.consent_record(page, proposal), before)
            self.assertEqual(ResponseDropProxy.lookups, [])
            self.assertEqual(ResponseDropProxy.permits, recorded)
            self.assertEqual(ResponseDropProxy.writes, recorded)
            path = "/api/annotation-requests/" + proposal["requestId"]
            with page.expect_response(self.annotation + path) as result:
                frame.locator("#check").click()
            self.assertEqual(result.value.request.method, "GET")
            self.assertTrue(result.value.request.header_value("authorization") == "Bearer " + renewed["token"])
            self.assertEqual(result.value.status, 200)
            operation = result.value.json()["operation"]
            self.assertEqual(operation["status"], "succeeded")
            self.assertEqual(operation["visibility"], visibility)
            self.assertEqual(operation["page"], proposal["page"])
            label = "公开" if visibility == "public" else "仅自己可见"
            frame.get_by_text("已写入：" + label).wait_for()
            after = self.consent_record(page, proposal)
            self.assertEqual(after["status"], "succeeded")
            self.assertEqual(after["annotationId"], operation["annotationId"])
            for field in ("request", "digest", "identity", "session", "permits"):
                self.assertEqual(after[field], before[field])
            page.reload(wait_until="load")
            self.open_chat(page)
            frame = self.open_confirmation(page, proposal)
            frame.get_by_text("已写入：" + label).wait_for()
            self.assertTrue(frame.locator("#agree").is_disabled())
            self.assertFalse(frame.locator("#check").is_visible())
            self.assertEqual([(r["path"], r["status"]) for r in ResponseDropProxy.lookups], [(path, 200)])
            self.assertEqual(ResponseDropProxy.permits, recorded)
            self.assertEqual(ResponseDropProxy.writes, recorded)
            self.stop_service()
            self.start_service()
            saved = page.request.get(mine, headers={"Authorization": "Bearer " + renewed["token"]})
            self.assertEqual(saved.status, 200)
            annotations = saved.json()["annotations"]
            self.assertEqual(len(annotations), 1)
            self.assertEqual(annotations[0]["id"], operation["annotationId"])
            self.assertEqual(annotations[0]["author"]["githubId"], identity)
            self.assertEqual(annotations[0]["body"], body)
            self.assertEqual(annotations[0]["target"], target)
            self.assertEqual(annotations[0]["visibility"], visibility)
        finally:
            context.close()
