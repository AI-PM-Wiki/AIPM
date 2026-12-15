"""Exercise the unified server, its public model catalog and personal services."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from harness import ROOT, WORK, Browser, StaticSite, build_site
from service_ports import configured_port


class ReadingPlatformCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = WORK / "reading-platform"
        directory.mkdir(parents=True, exist_ok=True)
        data = Path(tempfile.mkdtemp(dir=directory))
        site = StaticSite(build_site(directory / "site"))
        cls.addClassCleanup(site.close)
        port = configured_port("AIPM_TEST_PLATFORM_PORT")
        cls.env = dict(os.environ, PREVIEW_SITE=site.base, PREVIEW_PORT=str(port))
        origin = f"http://127.0.0.1:{port}"
        env = {k: v for k, v in os.environ.items() if k in {
            "PATH", "HOME", "NODE_USE_ENV_PROXY", "NO_PROXY", "HTTP_PROXY", "HTTPS_PROXY",
            "AIPM_PROVIDER_DNS", "NODE_EXTRA_CA_CERTS", "LANG",
        }}
        env.update(HOST="127.0.0.1", PORT=str(port), DATA_DIR=str(data), TMPDIR=str(data),
                   DEV_AUTH_BYPASS="true", SITE_BASE=site.base, RETURN_ORIGINS=site.base,
                   ALLOWED_ORIGINS=site.base, SEARCH_INDEX_URL=site.base + "/search/search_index.json",
                   ANTHROPIC_API_KEY=os.environ["AIPM_REAL_MODEL_API_KEY"],
                   ANTHROPIC_BASE_URL=os.environ["AIPM_REAL_MODEL_BASE_URL"],
                   MODEL=os.environ["AIPM_REAL_MODEL_NAME"])
        log = (data / "service.log").open("w", encoding="utf-8")
        cls.addClassCleanup(log.close)
        service = subprocess.Popen(["node", str(ROOT / "aipm-server/main.ts")], cwd=data, env=env,
                                   stdout=log, stderr=subprocess.STDOUT)
        cls.addClassCleanup(service.wait, timeout=30)
        cls.addClassCleanup(service.terminate)
        http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if service.poll() is not None:
                raise RuntimeError(f"Unified server failed to start. See {log.name}")
            try:
                with http.open(origin + "/healthz", timeout=1) as response:
                    if not json.load(response)["ok"]:
                        raise RuntimeError("Unified server index unavailable")
                break
            except (urllib.error.URLError, TimeoutError):
                time.sleep(0.1)
        else:
            raise RuntimeError("Unified server readiness timeout")
        cls.http, cls.origin = http, origin

    def test_regular_session_cannot_manage_site(self):
        with self.http.open(self.origin + "/api/auth/dev", data=b"{}", timeout=5) as response:
            session = json.load(response)
        self.assertFalse(session["admin"])
        for method in ("GET", "POST"):
            request = urllib.request.Request(self.origin + "/api/admin/config", method=method,
                                             headers={"Authorization": "Bearer " + session["token"]})
            with self.assertRaises(urllib.error.HTTPError) as rejected:
                self.http.open(request, timeout=5)
            self.assertEqual(rejected.exception.code, 403)
            rejected.exception.close()
        for path, payload in [("/api/models/discover", {"providerId": "default"}),
                              ("/api/admin/prices", {"providerId": "default"}),
                              ("/api/admin/prices/vendors", None)]:
            request = urllib.request.Request(self.origin + path, data=json.dumps(payload).encode() if payload else None,
                headers={"Authorization": "Bearer " + session["token"], "Content-Type": "application/json"})
            with self.assertRaises(urllib.error.HTTPError) as rejected:
                self.http.open(request, timeout=5)
            self.assertEqual(rejected.exception.code, 403)
            rejected.exception.close()

    def test_guest_reading_history_and_return(self):
        site = self.env["PREVIEW_SITE"]
        with sync_playwright() as runner:
            engine = runner.chromium.launch()
            browser = Browser(engine, site, agent=self.origin, annotation=self.origin, also_ours=(self.origin,))
            page = browser.page
            try:
                page.set_viewport_size({"width": 390, "height": 820})
                page.goto(site + "/ai/rag/")
                page.get_by_role("button", name="收藏文章").click()
                expect(page.locator(".aipm-bookmark")).to_have_attribute("aria-pressed", "true")
                page.evaluate("scrollTo(0, 1200)")
                page.wait_for_function("""() => JSON.parse(localStorage.getItem("aipm-reading-library-guest-v1") || "[]")
                    .some(r => r.position > 0 && r.readAt)""", timeout=18000)
                page.get_by_role("button", name="站点设置", exact=True).click()
                page.get_by_role("tab", name="通用").click()
                page.get_by_role("link", name="阅读记录与收藏").click()
                page.wait_for_url(site + "/account/#history")
                expect(page.locator(".uc-article")).to_have_count(1)
                expect(page.locator(".uc-article .uc-progress")).to_be_visible()
                self.assertGreater(page.locator(".uc-progress").evaluate("el => el.value"), 0)
                page.locator(".uc-nav [href='#profile']").click()
                expect(page.locator(".uc-stats strong")).to_have_text(["1", "0", "1"])
                expect(page.locator(".uc-calendar [data-level='1']")).to_have_count(1)
                self.assertEqual(page.locator(".uc-stats strong").first.evaluate("""el => {
                    const style = getComputedStyle(el);
                    return [style.textDecorationLine, style.backgroundImage];
                }"""), ["none", "none"])
                page.locator(".uc-calendar a").click()
                expect(page.get_by_role("link", name="显示全部日期")).to_be_visible()
                expect(page.locator(".uc-article-link")).to_have_count(1)
                page.get_by_role("link", name="返回知识库").click()
                page.wait_for_url(site + "/ai/rag/")
                page.wait_for_function("Math.abs(scrollY-1200)<30")
                expect(page.locator(".uc-home")).to_have_count(0)
                page.goto(site + "/account/#history")
                page.locator(".uc-article-link").click()
                page.wait_for_function("location.pathname === '/ai/rag/' && scrollY > 900")
                page.goto(site + "/account/#history")
                page.once("dialog", lambda dialog: dialog.accept())
                page.get_by_role("button", name="清空记录").click()
                expect(page.locator(".uc-library-empty")).to_be_visible()
                control = page.get_by_role("switch", name="记录阅读进度")
                control.click()
                expect(control).to_have_attribute("aria-checked", "false")
                page.reload()
                expect(control).to_have_attribute("aria-checked", "false")
                page.locator(".uc-nav [href='#saved']").click()
                expect(page.locator(".uc-article")).to_have_count(1)
                page.get_by_role("button", name="取消收藏").click()
                expect(page.locator(".uc-library-empty")).to_be_visible()
                self.assertFalse(browser.page_errors)
            finally:
                browser.close()
                engine.close()

    def test_account_responsive_layout(self):
        site = self.env["PREVIEW_SITE"]
        with sync_playwright() as runner:
            engine = runner.chromium.launch()
            browser = Browser(engine, site, agent=self.origin, annotation=self.origin, also_ours=(self.origin,))
            page = browser.page
            try:
                page.goto(site + "/account/#profile")
                page.wait_for_function("window.__aipmIntegrityReady && window.AipmAI.ready()")
                for width in (320, 390, 540, 660, 768, 860, 1024, 1440):
                    page.set_viewport_size({"width": width, "height": 800})
                    page.emulate_media(color_scheme="dark" if width in (390, 660, 860, 1440) else "light")
                    for view in ("profile", "history", "saved", "annotations", "ai", "providers", "edit"):
                        if view == "edit":
                            page.get_by_role("button", name="添加服务", exact=True).click()
                            page.locator(".ais-form").wait_for()
                        else:
                            page.locator(f'.uc-nav .uc-nav-link[href="#{view}"]').click()
                            page.locator(f'.uc-nav [aria-current="page"][href="#{view}"]').wait_for()
                        page.locator(".uc-pane > :visible").first.wait_for()
                        self.assertTrue(page.evaluate("""() => {
                            const back = document.querySelector('.md-header .uc-home');
                            const area = back.getBoundingClientRect();
                            const pane = document.querySelector('.uc-pane');
                            return document.documentElement.scrollWidth <= innerWidth &&
                              pane.scrollWidth <= pane.clientWidth + 1 &&
                              area.right <= innerWidth && area.left > 0 &&
                              back.contains(document.elementFromPoint(area.x + area.width/2, area.y + area.height/2)) &&
                              [...document.querySelectorAll('.uc-nav-link')].every(item => {
                                const rect = item.getBoundingClientRect();
                                return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 40;
                              });
                        }"""), (width, view))
                page.get_by_role("button", name="站点设置", exact=True).click()
                expect(page.locator(".aipm-reading-style__preview")).to_contain_text("阅读与收藏")
                expect(page.locator(".aipm-reading-style__preview .uc-layout")).to_have_count(0)
                self.assertFalse(browser.page_errors)
            finally:
                browser.close()
                engine.close()

    def test_catalog_discovery(self):
        site = self.env["PREVIEW_SITE"]
        with sync_playwright() as runner:
            engine = runner.chromium.launch()
            browser = Browser(engine, site, agent=self.origin, annotation=self.origin, also_ours=(self.origin,))
            page = browser.page
            try:
                page.set_viewport_size({"width": 320, "height": 780})
                page.goto(site + "/account/#providers")
                page.get_by_role("button", name="添加服务", exact=True).click()
                editor = page.locator(".ais-editor")
                editor.get_by_role("button", name="DeepSeek", exact=True).click()
                expect(editor.get_by_label("API Base URL")).to_have_value("https://api.deepseek.com/anthropic")
                expect(editor.get_by_label("API 协议")).to_have_value("anthropic")
                expect(editor.get_by_label("服务名称")).to_have_value("DeepSeek")
                editor.get_by_label("API 协议").select_option("anthropic")
                editor.get_by_label("API Base URL").fill(os.environ["AIPM_REAL_MODEL_BASE_URL"])
                editor.get_by_label("API Key").fill(os.environ["AIPM_REAL_MODEL_API_KEY"])
                with page.expect_response(self.origin + "/api/models/discover") as response:
                    editor.get_by_role("button", name="获取模型").click()
                self.assertTrue(response.value.ok)
                model = os.environ["AIPM_REAL_MODEL_NAME"]
                editor.get_by_role("searchbox", name="搜索模型").fill(model)
                editor.locator(".ais-choice").filter(has=page.get_by_text(model, exact=True)).first.click()
                expect(editor.get_by_label("模型名称")).to_have_value(model)
                editor.get_by_role("button", name="OpenRouter", exact=True).click()
                expect(editor.get_by_label("API 协议")).to_have_value("openai")
                self.assertFalse(editor.get_by_label("API Key").input_value())
                expect(editor.locator(".ais-results")).to_be_hidden()
                self.assertFalse(browser.page_errors)
            finally:
                browser.close()
                engine.close()

    def test_account_menu_and_private_notes(self):
        with self.http.open(self.origin + "/api/auth/dev", data=b"{}", timeout=5) as response:
            session = json.load(response)
        site = self.env["PREVIEW_SITE"]
        with sync_playwright() as runner:
            engine = runner.chromium.launch()
            browser = Browser(engine, site, agent=self.origin, annotation=self.origin, also_ours=(self.origin,))
            page = browser.page
            try:
                page.goto(site + "/account/#profile")
                page.evaluate("auth => localStorage.setItem('aipm-anno-auth', JSON.stringify(auth))", session)
                page.goto(site + "/ai/rag/")
                page.wait_for_function("window.__aipmIntegrityReady && window.__aipmAnnoAuth.isVerified()")
                page.get_by_role("button", name="收藏文章").click()
                expect(page.locator(".aipm-bookmark")).to_have_attribute("aria-pressed", "true")
                with page.expect_response(lambda r: r.url == self.origin + "/api/me/library" and
                                          r.request.method == "POST" and r.request.post_data_json["action"] == "read",
                                          timeout=18000) as recorded:
                    page.evaluate("scrollTo(0, 1500)")
                self.assertTrue(recorded.value.ok)
                with self.http.open(urllib.request.Request(self.origin + "/api/me/library", headers={
                        "Authorization": "Bearer " + session["token"]}), timeout=5) as response:
                    item = next(row for row in json.load(response)["items"] if row["page"] == "/ai/rag/")
                    self.assertTrue(item["savedAt"] and item["readAt"] and item["days"])
                    self.assertGreater(item["progress"], 0)
                    self.assertGreater(item["position"], 0)
                page.get_by_role("button", name="打开批注面板").click()
                panel = page.locator("#aipm-annotations")
                panel.locator(".aipm-anno__title").click()
                panel.locator(".aipm-anno__publish textarea").click()
                note = "复习 RAG 检索权限"
                panel.locator(".aipm-anno__input--comment").fill(note)
                panel.locator(".aipm-anno__visbtn").click()
                panel.locator("button[data-vis=private]").click()
                with page.expect_response(lambda r: r.url == self.origin + "/api/annotations" and
                                          r.request.method == "POST") as saved:
                    panel.locator(".aipm-anno__save").click()
                self.assertEqual(saved.value.status, 201)
                record = saved.value.json()["annotation"]
                self.assertEqual(record["visibility"], "private")
                self.assertEqual(record["author"]["githubId"], session["user"]["githubId"])
                panel.locator(".aipm-anno__account").click()
                menu = panel.locator("#aipm-account-menu")
                expect(menu.locator('[href="/account/#admin"]')).to_be_hidden()
                expect(menu.get_by_role("link", name="AI 设置")).to_be_visible()
                menu.get_by_role("link", name="用户中心").click()
                page.wait_for_url(site + "/account/#profile")
                expect(page.locator(".uc-profile")).to_contain_text("普通用户")
                expect(page.locator(".uc-profile .aipm-chart, .uc-profile .mermaid-zoom__figure")).to_have_count(0)
                page.locator(".uc-nav [href='#saved']").click()
                expect(page.locator(".uc-article-link")).to_have_count(1)
                page.get_by_role("button", name="取消收藏").click()
                expect(page.locator(".uc-library-empty")).to_be_visible()
                expect(page.locator(".uc-nav [href='#admin']")).to_have_count(0)
                page.locator(".uc-nav [href='#annotations']").click()
                page.get_by_role("searchbox", name="搜索我的批注").fill("检索权限")
                page.locator(".uc-tools select").select_option("private")
                card = page.locator(".uc-note").filter(has_text=note)
                expect(card).to_have_count(1)
                expect(card.locator(".uc-source")).to_have_attribute("href", site + "/ai/rag/")
                card.get_by_role("button", name="删除", exact=True).click()
                card.get_by_role("button", name="取消", exact=True).click()
                card.get_by_role("button", name="删除", exact=True).click()
                with page.expect_response(lambda r: r.request.method == "DELETE" and
                                          r.url == self.origin + "/api/annotations/" + record["id"]) as removed:
                    card.get_by_role("button", name="确认删除", exact=True).click()
                self.assertTrue(removed.value.ok)
                expect(card).to_have_count(0)
                page.reload()
                expect(page.locator(".uc-note-list .uc-empty")).to_be_visible()
                page.locator(".uc-nav [href='#profile']").click()
                page.locator(".uc-profile").get_by_role("button", name="退出登录").click()
                expect(page.locator(".uc-profile")).to_contain_text("尚未登录")
                self.assertFalse(browser.page_errors)
            finally:
                browser.close()
                engine.close()

    def test_reading_features(self):
        subprocess.run([sys.executable, "test/browser/platform_acceptance.py"], cwd=ROOT,
                       env=self.env, timeout=540, check=True)

    def test_personal_service(self):
        subprocess.run([sys.executable, "test/browser/platform_personal.py"], cwd=ROOT,
                       env=self.env, timeout=300, check=True)
