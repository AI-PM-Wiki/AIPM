"""Exercise the integrated development server in a clean Chromium context."""
from __future__ import annotations

import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from harness import Browser


SITE = os.environ.get("PREVIEW_SITE", "http://127.0.0.1:8036")
API = "http://127.0.0.1:" + os.environ.get("PREVIEW_PORT", "8787")


def highlight(page, label, density, minimum, cached):
    page.goto(SITE + "/account/#ai")
    page.get_by_role("button", name=label, exact=True).click()
    page.goto(SITE + "/ai/evaluation/")
    page.wait_for_function("window.__aipmIntegrityReady && window.AipmAI.ready()")
    opener = page.get_by_role("button", name="打开批注面板")
    if opener.is_visible():
        opener.click()
    with page.expect_response(lambda r: r.url == API + "/api/highlight/suggest", timeout=120000) as pending:
        page.locator(".aipm-anno__group-smart").click()
    response = pending.value
    assert response.ok, response.status
    assert response.request.post_data_json["density"] == density
    assert "x-aipm-highlight" in response.request.headers
    result = response.json()
    if cached:
        assert result.get("cached") is True
    assert all(s["importance"] >= minimum for s in result["suggestions"])
    page.locator('.aipm-anno__smartbar[data-kind="result"]').wait_for()
    assert page.evaluate("""density => {
        const saved = JSON.parse(localStorage.getItem("aipm-anno-smart")).pages[location.pathname];
        const [version, fingerprint, mode, digest] = JSON.parse(saved.fingerprint);
        return version === "quote-v6" && fingerprint === window.AipmAI.request("highlight").fingerprint
          && mode === density && atob(digest).length === 32 && !saved.revoked;
    }""", density)
    quotes = page.evaluate("""() => window.__aipmAnnoStore.localList(location.pathname)
      .filter(a => a.origin === "smart").map(a => a.target.selectors.find(s => s.type === "TextQuoteSelector").exact)""")
    assert quotes and len(set(quotes)) == len(quotes)
    assert all(1 < len(quote) <= 40 for quote in quotes)
    assert page.evaluate("""() => Array.from(document.querySelectorAll("mark.aipm-anno-mark")).every(mark =>
      mark.textContent.trim() !== mark.closest("p,li,blockquote,td,th,dd,dt").textContent.trim())""")
    return set(quotes)


def exercise(engine):
    assert urlsplit(SITE).hostname == "127.0.0.1"
    browser = Browser(engine, SITE, agent=API, annotation=API, also_ours=(API,))
    page = browser.page
    try:
        page.goto(SITE + "/account/#admin")
        page.wait_for_function("window.__aipmIntegrityReady && window.AipmAI.ready()")
        expect(page.get_by_text("此页面仅供站点管理员使用。")).to_be_visible()
        expect(page.locator(".sa-admin")).to_have_count(0)
        expect(page.locator(".uc-nav a[href='#admin']")).to_have_count(0)
        for width in (320, 390, 768, 1440):
            page.set_viewport_size({"width": width, "height": 880})
            for route in ("profile", "annotations", "providers", "ai"):
                page.locator('.uc-nav a[href="#' + route + '"]').click()
                page.locator('.uc-nav a[aria-current="page"][href="#' + route + '"]').wait_for()
                page.locator(".uc-pane > :visible").first.wait_for()
                assert page.evaluate("""() => {
                  const pane = document.querySelector('.uc-pane');
                  return document.documentElement.scrollWidth <= innerWidth && pane.clientWidth + 1 >= pane.scrollWidth;
                }"""), (route, width)
        models = page.locator('.uc-pane select[aria-label="智能高亮模型"]')
        available = models.locator('optgroup[label="站点模型"] option').first
        expect(models).to_be_visible()
        assert available.count(), (page.locator(".uc-pane").inner_text(), browser.page_errors, browser.failed_requests)
        choice = available.get_attribute("value")
        for name in ("智能高亮模型", "AI 总结模型", "AI 助手模型"):
            page.locator('.uc-pane select[aria-label="' + name + '"]').select_option(choice)
        page.get_by_role("button", name="始终联网", exact=True).click()
        sparse = highlight(page, "精简", "sparse", 3, False)
        balanced = highlight(page, "适中", "balanced", 2, True)
        detailed = highlight(page, "详细", "detailed", 1, True)
        assert sparse <= balanced <= detailed
        assert sparse == highlight(page, "精简", "sparse", 3, True)
        print("Highlight counts by density", len(sparse), len(balanced), len(detailed), flush=True)
        panel = page.get_by_role("button", name="智能高亮设置")
        panel.click()
        settings = page.locator("#aipm-highlight-settings")
        expect(settings.get_by_role("combobox", name="智能高亮模型")).to_have_value(choice)
        density = settings.get_by_role("combobox", name="高亮密度")
        for mode, expected in [("balanced", balanced), ("sparse", sparse)]:
            with page.expect_response(API + "/api/highlight/suggest") as changed:
                density.select_option(mode)
            assert changed.value.json()["cached"] is True
            page.locator('.aipm-anno__smartbar[data-kind="result"]').wait_for()
            selections = page.evaluate("""() => window.__aipmAnnoStore.localList(location.pathname)
              .filter(a => a.origin === "smart").map(a => a.target.selectors.find(s => s.type === "TextQuoteSelector").exact)""")
            assert set(selections) == expected
        panel.click()
        toggle = page.locator(".aipm-anno__smart-toggle")
        toggle.click()
        expect(page.locator("mark.aipm-anno-mark")).to_have_count(0)
        toggle.click()
        expect(page.locator("mark.aipm-anno-mark").first).to_be_attached()
        with page.expect_request(API + "/api/summary?*") as summary_request:
            page.get_by_role("button", name="AI 总结", exact=True).click()
        assert "x-aipm-summary" in summary_request.value.headers
        summary = page.locator("#aipm-summary")
        summary.locator(".aipm-summary__overview:visible").wait_for(timeout=150000)
        summary.get_by_role("button", name="联网查找").click()
        summary.locator(".aipm-summary__source").first.wait_for(timeout=30000)
        summary.get_by_role("tab", name="AI 精读").click()
        summary.locator(".aipm-summary__section").first.wait_for()
        summary.get_by_role("tab", name="思维导图").click()
        summary.locator(".aipm-summary__graph svg").first.wait_for(timeout=45000)
        page.get_by_role("button", name="询问助手", exact=True).click()
        chat = page.locator("#aipm-chat")
        expect(chat.get_by_role("combobox", name="联网搜索")).to_have_value("always")
        chat.get_by_role("textbox", name="提问").fill("用一个简短的例子解释评测集污染，并引用一篇研究论文。")
        with page.expect_request(API + "/api/chat") as chat_request:
            chat.get_by_role("button", name="发送", exact=True).click()
        assert "x-aipm-assistant" in chat_request.value.headers and "x-aipm-summary" in chat_request.value.headers
        chat.get_by_role("button", name="发送", exact=True).wait_for(timeout=150000)
        sources = chat.locator(".aipm-chat__sources > details")
        expect(sources).to_have_count(1)
        expect(sources.locator("summary").first).to_contain_text("检索网页")
        assert not sources.evaluate("el => el.open")
        sources.locator("summary").first.click()
        expect(sources.locator('a[href^="https://"]').first).to_be_visible()
        expect(chat.locator(".is-error")).to_have_count(0)
        assert not browser.page_errors, (browser.page_errors, {
            url: reason for url, reason in browser.failed_requests.items() if url.startswith(SITE + "/")
        })
        print("Verified settings, permissions, quotes, undo, summaries, sources and chat")
    finally:
        browser.close()


if __name__ == "__main__":
    with sync_playwright() as runtime:
        engine = runtime.chromium.launch()
        try:
            exercise(engine)
        finally:
            engine.close()
