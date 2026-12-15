"""Exercise per-tab personal model settings with the approved provider."""
from __future__ import annotations

import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from harness import Browser
from platform_acceptance import API, SITE


def exercise(engine):
    assert urlsplit(SITE).hostname == "127.0.0.1"
    endpoint = os.environ["AIPM_REAL_MODEL_BASE_URL"]
    key = os.environ["AIPM_REAL_MODEL_API_KEY"]
    model = os.environ["AIPM_REAL_MODEL_NAME"]
    assert urlsplit(endpoint).scheme == "https" and key and model
    browser = Browser(engine, SITE, agent=API, annotation=API, also_ours=(API,))
    page = browser.page
    requests = []
    page.on("request", lambda req: requests.append(req.url) if req.url == API + "/api/highlight/suggest" else None)
    try:
        page.goto(SITE + "/account/#providers")
        page.wait_for_function("window.__aipmIntegrityReady && window.AipmAI.ready()")
        page.get_by_role("button", name="添加服务", exact=True).click()
        editor = page.locator(".ais-editor")
        editor.get_by_label("服务名称").fill(urlsplit(endpoint).hostname)
        editor.get_by_label("API 协议").select_option("anthropic")
        editor.get_by_label("API Base URL").fill(endpoint)
        editor.get_by_label("模型名称").fill(model)
        editor.get_by_label("API Key").fill(key)
        editor.get_by_role("button", name="测试连接").click()
        expect(editor.locator(".ais-status")).to_have_text("连接成功", timeout=70000)
        editor.get_by_role("button", name="保存服务").click()
        expect(page.locator(".ais-list .ais-badge")).to_have_text("本次会话已配置")
        assert page.evaluate("key => !JSON.stringify(localStorage).includes(key)", key)
        assert page.evaluate("key => JSON.stringify(sessionStorage).includes(key)", key)
        page.locator('.uc-nav a[href="#ai"]').click()
        picker = page.locator('.uc-pane select[aria-label="智能高亮模型"]')
        option = picker.locator('option[value^="personal:"]')
        picker.select_option(option.get_attribute("value"))
        assert page.evaluate("() => window.AipmAI.request('highlight').personal")
        assert not page.evaluate("() => window.AipmAI.request('assistant').personal")
        clean_tab = browser.context.new_page()
        clean_tab.goto(SITE + "/account/#providers")
        expect(clean_tab.locator(".ais-list .ais-badge")).to_have_text("需要密钥")
        assert clean_tab.evaluate("key => !JSON.stringify(sessionStorage).includes(key)", key)
        clean_tab.get_by_role("button", name="填写密钥").click()
        clean_tab.locator(".ais-editor").get_by_label("API Key").fill(key)
        clean_tab.get_by_role("button", name="保存服务").click()
        expect(clean_tab.locator(".ais-list .ais-badge")).to_have_text("本次会话已配置")
        first = page.evaluate("() => window.AipmAI.request('highlight').fingerprint")
        other = clean_tab.evaluate("() => window.AipmAI.request('highlight').fingerprint")
        assert first != other and key not in first and key not in other
        page.reload()
        page.wait_for_function("window.__aipmIntegrityReady && window.AipmAI.ready()")
        assert page.evaluate("() => window.AipmAI.request('highlight').fingerprint") == first
        page.goto(SITE + "/ai/evaluation/")
        page.wait_for_function("window.__aipmIntegrityReady && window.AipmAI.ready()")
        page.get_by_role("button", name="打开批注面板").click()
        with page.expect_response(API + "/api/highlight/suggest", timeout=120000) as result:
            page.locator(".aipm-anno__group-smart").click()
        assert result.value.ok and not result.value.json().get("cached")
        assert "x-aipm-highlight" in result.value.request.headers
        ready = page.locator('.aipm-anno__smartbar[data-kind="result"]')
        ready.wait_for()
        page.get_by_role("button", name="智能高亮设置").click()
        picker = page.locator("#aipm-highlight-settings").get_by_role("combobox", name="高亮密度")
        counts = []
        for value in ("detailed", "balanced", "sparse"):
            picker.select_option(value)
            ready.wait_for()
            counts.append(page.evaluate("""() => window.__aipmAnnoStore.localList(location.pathname)
              .filter(a => a.origin === 'smart').length"""))
        assert counts[0] >= counts[1] >= counts[2] and len(requests) == 1
        assert page.evaluate("key => !JSON.stringify(localStorage).includes(key)", key)
        page.goto(SITE + "/account/#providers")
        page.get_by_role("button", name="删除", exact=True).click()
        page.get_by_role("button", name="确认删除", exact=True).click()
        expect(page.locator(".ais-list .ais-empty")).to_be_visible()
        expect(clean_tab.locator(".ais-list .ais-empty")).to_be_visible()
        for tab in (page, clean_tab):
            assert tab.evaluate("key => !JSON.stringify([sessionStorage, localStorage]).includes(key)", key)
        clean_tab.close()
        assert not browser.page_errors
        print("Verified personal API, credential isolation, density reuse and removal", counts)
    finally:
        browser.close()


if __name__ == "__main__":
    with sync_playwright() as runner:
        engine = runner.chromium.launch()
        try:
            exercise(engine)
        finally:
            engine.close()
