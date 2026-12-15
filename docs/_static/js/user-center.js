(() => {
  "use strict";

  const personal = {
    profile: ["个人资料", "M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0"],
    annotations: ["我的批注", "M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1ZM9 8h6M9 12h4"],
    ai: ["AI 设置", "M10 3q1 8 9 9-8 1-9 9-1-8-8-9 7-1 8-9ZM19 2v6M16 5h6"],
    providers: ["个人模型服务", "m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"]
  };
  const management = {
    admin: ["管理概览", "M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z"],
    "admin-providers": ["站点模型服务", "M3 4h18v6H3ZM3 14h18v6H3ZM7 7h1M7 17h1"],
    "admin-models": ["功能配置", "M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7ZM13 14h4v6h-4Z"],
    "admin-usage": ["用量管理", "M4 20h16M5 16v-4m7 4V4m7 12V8"],
    "admin-logs": ["操作记录", "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2"]
  };
  const scopes = { all: "全部", private: "私有", public: "公开", local: "仅本机" };
  let controller;
  let currentRoot;
  let activeRoute;
  let auth;
  let store;

  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function icon(d) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const path = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("uc-icon");
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  }

  function link(text, href, cls) {
    const el = node("a", cls, text);
    el.href = href;
    return el;
  }

  function button(text, action, cls = "") {
    const el = node("button", "uc-button " + cls, text);
    el.type = "button";
    el.addEventListener("click", action);
    return el;
  }

  function navigation(route) {
    const nav = node("nav", "uc-nav");
    nav.setAttribute("aria-label", "用户中心");
    function group(title, items) {
      const section = node("div", "uc-group");
      section.append(node("div", "uc-caption", title));
      for (const [key, [label, shape]] of Object.entries(items)) {
        const item = link(label, "#" + key, "uc-nav-link");
        item.prepend(icon(shape));
        if (key === route) item.setAttribute("aria-current", "page");
        section.append(item);
      }
      nav.append(section);
    }
    group("用户中心", personal);
    if (auth.isAdmin()) group("站点管理", management);
    return nav;
  }

  function identity(user) {
    const wrap = node("div", "uc-identity");
    if (user?.avatarUrl) {
      const image = node("img", "uc-avatar");
      image.referrerPolicy = "no-referrer";
      image.alt = "";
      image.src = user.avatarUrl;
      wrap.append(image);
    } else {
      const avatar = node("span", "uc-avatar");
      avatar.append(icon(personal.profile[1]));
      wrap.append(avatar);
    }
    const text = node("div");
    text.append(node("div", "uc-name", user?.name || user?.login || "访客"),
      node("div", "uc-muted", user ? "@" + user.login : "尚未登录"));
    wrap.append(text);
    return wrap;
  }

  function profile(container, user) {
    const card = node("section", "uc-card uc-profile");
    const top = node("div", "uc-row");
    top.append(identity(user));
    if (user) {
      top.append(button("退出登录", () => auth.logout()));
      card.append(top);
      for (const [label, value] of [
        ["GitHub ID", user.githubId],
        ["账号身份", auth.isAdmin() ? "站点管理员" : "普通用户"]
      ]) {
        const row = node("div", "uc-row");
        row.append(node("span", "uc-muted", label), node("span", "", value));
        card.append(row);
      }
    } else {
      top.append(button("通过 GitHub 登录", () => auth.login(), "uc-button--primary"));
      card.append(top, node("div", "uc-muted", "登录后可以在不同设备上查看公开和私有批注。仅本机批注保存在当前浏览器。"));
    }
    const shortcuts = node("div", "uc-shortcuts");
    for (const [key, detail] of [
      ["annotations", "查找引文和笔记，返回文章继续阅读"],
      ["ai", "调整高亮密度、模型与搜索方式"]
    ]) {
      const [label, shape] = personal[key];
      const item = link("", "#" + key, "uc-card uc-shortcut");
      item.append(icon(shape), node("div", "uc-title", label), node("div", "uc-muted", detail));
      shortcuts.append(item);
    }
    container.append(card, shortcuts);
  }

  function annotationCard(record, remove) {
    const card = node("article", "uc-card uc-note");
    const top = node("div", "uc-row");
    const url = new URL(record.page, location.origin);
    if (url.origin === location.origin && url.protocol === location.protocol && !url.username && !url.password) {
      const source = link(record.title || url.pathname, location.origin + url.pathname, "uc-source");
      source.addEventListener("click", event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return;
        sessionStorage.setItem("aipm-open-annotation", JSON.stringify({
          page: url.pathname, id: record.id, expiresAt: Date.now() + 30000
        }));
      });
      top.append(source);
    }
    top.append(node("span", "uc-badge", scopes[record.visibility]));
    card.append(top);
    if (record.quote) card.append(node("blockquote", "uc-quote", record.quote));
    if (record.body) card.append(node("div", "uc-body", record.body));
    const bottom = node("div", "uc-row");
    const date = new Date(record.updatedAt || record.createdAt);
    bottom.append(node("span", "uc-muted", Number.isFinite(date.getTime()) ?
      date.toLocaleString("zh-CN", {dateStyle: "medium", timeStyle: "short"}) : ""));
    const actions = node("div", "uc-actions");
    const erase = button("删除", () => {
      const confirm = button("确认删除", async () => {
        confirm.disabled = cancel.disabled = true;
        const error = await remove(record);
        if (error) {
          actions.replaceChildren(node("span", "uc-error", error), erase);
          erase.focus();
        }
      }, "uc-button--danger");
      const cancel = button("取消", () => {
        actions.replaceChildren(erase);
        erase.focus();
      });
      actions.replaceChildren(node("span", "uc-muted", "同时删除回复，无法恢复。"), cancel, confirm);
      cancel.focus();
    }, "uc-quiet");
    actions.append(erase);
    bottom.append(actions);
    card.append(bottom);
    return card;
  }

  async function annotations(container, signal) {
    const token = auth.token();
    const local = Object.values(store.exportPayload().pages).flat()
      .filter(a => a.visibility === "local" && !store.serverIdOf(a.id) && !store.generatedSmart(a));
    const notice = node("div", "uc-muted");
    notice.setAttribute("role", "status");
    container.append(notice);
    let items = local;
    if (token) {
      notice.textContent = "正在加载批注…";
      const result = await store.request("/api/me/annotations", { token });
      if (signal.aborted || auth.token() !== token) return;
      if (result.status === 401) return auth.forget();
      if (result.ok && Array.isArray(result.body?.annotations)) {
        items = local.concat(result.body.annotations);
        notice.remove();
      } else {
        notice.append("暂时无法获取账号批注，当前仅显示本机记录。", button("重新加载", () => show(true)));
      }
    } else {
      notice.append("登录后还可以查看你的公开与私有批注。", button("登录 GitHub", () => auth.login()));
    }
    const titles = new Map(Array.from(document.querySelectorAll('.md-sidebar .md-nav__link[href]'),
      a => [a.pathname, a.textContent.trim()]));
    const records = items.map(a => ({
      ...a, title: a.title || titles.get(a.page),
      quote: a.target?.selectors?.find(s => s.type === "TextQuoteSelector")?.exact || ""
    })).sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt));
    const tools = node("div", "uc-tools");
    const search = node("input", "uc-control");
    search.type = "search";
    search.placeholder = "搜索引文、批注或文章路径";
    search.setAttribute("aria-label", "搜索我的批注");
    const scope = node("select", "uc-control");
    scope.setAttribute("aria-label", "可见范围");
    for (const [value, text] of Object.entries(scopes)) scope.add(new Option(text, value));
    tools.append(search, scope);
    const counts = node("div", "uc-muted");
    counts.setAttribute("role", "status");
    const list = node("div", "uc-note-list");
    container.append(tools, counts, list);
    let limit = 20;

    async function remove(record) {
      if (signal.aborted || token !== auth.token()) return "登录状态已变更。";
      if (record.visibility === "local") {
        store.localRemove(record.page, record.id);
      } else {
        const result = await store.request("/api/annotations/" + encodeURIComponent(record.id), {method: "DELETE", token});
        if (signal.aborted || token !== auth.token()) return;
        if (result.status === 401) return auth.forget();
        if (!result.ok && result.status !== 404) return result.body?.message || "删除失败，请重试。";
        const shadow = store.localList(record.page).find(a => store.serverIdOf(a.id) === record.id);
        if (shadow) store.localRemove(shadow.page, shadow.id);
      }
      const index = records.indexOf(record);
      if (index !== -1) records.splice(index, 1);
      update();
      search.focus({preventScroll: true});
    }

    function update() {
      const query = search.value.trim().toLowerCase();
      const filtered = records.filter(a => (scope.value === "all" || scope.value === a.visibility) &&
        [a.title, a.body, a.page, a.quote].some(s => s?.toLowerCase().includes(query)));
      counts.textContent = filtered.length + " 条记录 · 按更新时间排列";
      list.replaceChildren(...filtered.slice(0, limit).map(a => annotationCard(a, remove)));
      if (!filtered.length) list.append(node("div", "uc-card uc-empty", records.length ?
        "没有匹配的批注，试试其他关键词或可见范围。" : "在文章中选择文字并写下批注后，就可以在这里查看。"));
      if (filtered.length > limit) list.append(button("显示更多", () => {
        limit += 20;
        update();
      }));
    }
    search.addEventListener("input", update);
    scope.addEventListener("change", update);
    update();
  }

  function show(force = false) {
    const root = document.querySelector("[data-aipm-account]");
    const key = location.hash.slice(1);
    const admin = Object.hasOwn(management, key);
    const route = admin || Object.hasOwn(personal, key) ? key : "profile";
    if (!force && root === currentRoot && activeRoute === route) return;
    controller?.abort();
    const switching = !!root && currentRoot === root && route !== activeRoute;
    currentRoot = root;
    activeRoute = route;
    if (!root) return;
    window.__aipmPanels?.closeAll();
    controller = new AbortController();
    const { signal } = controller;
    const layout = node("div", "uc-layout");
    // 保留浏览器的 hashchange，用户中心的子页面由本组件处理。
    layout.addEventListener("click", event => {
      if (event.target.closest('a[href^="#"]')) event.stopPropagation();
    });
    const main = node("div", "uc-main");
    const top = node("div", "uc-row uc-heading");
    const title = node("h1", "uc-heading-title", (admin ? management : personal)[route][0]);
    title.tabIndex = -1;
    top.append(title, link("返回知识库", "/", "uc-home"));
    const pane = node("div", "uc-pane");
    main.append(top, pane);
    layout.append(navigation(route), main);
    root.replaceChildren(layout);
    if (switching) {
      title.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    root.querySelector('[aria-current="page"]')?.scrollIntoView({block: "nearest", inline: "nearest"});
    if (admin && !auth.isAdmin()) {
      pane.append(node("div", "uc-card", "此页面仅供站点管理员使用。"));
      if (!auth.user()) pane.append(button("通过 GitHub 登录", () => auth.login(), "uc-button--primary"));
    } else if (route === "profile") profile(pane, auth.user());
    else if (route === "annotations") annotations(pane, signal);
    else (admin ? window.AipmAdmin : window.AipmAI).render(pane, route, { auth, store, signal });
  }

  async function start() {
    auth = window.__aipmAnnoAuth;
    store = window.__aipmAnnoStore;
    await auth.ready();
    auth.onChange(() => show(true));
    window.addEventListener("hashchange", () => show());
    window.addEventListener("pageshow", event => {
      if (event.persisted) show(true);
    });
    if (typeof document$ !== "undefined") document$.subscribe(() => show());
    show();
  }
  if (window.__aipmIntegrityReady) start();
  else window.addEventListener("aipm-integrity-change", () => {
    if (window.__aipmIntegrityReady) start();
  }, {once: true});
})();
