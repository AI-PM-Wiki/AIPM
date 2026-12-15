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
                page.get_by_role("button", name="打开批注面板").click()
                panel = page.locator("#aipm-annotations")
                panel.locator(".aipm-anno__title").click()
                panel.locator(".aipm-anno__newbtn").click()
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
