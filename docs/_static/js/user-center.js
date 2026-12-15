(() => {
  "use strict";

  const personal = {
    profile: ["个人主页", "M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0"],
    history: ["阅读记录", "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2"],
    saved: ["我的收藏", "M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z"],
    annotations: ["我的批注", "M5 4h10m-4 16H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M7 9h3m-3 4h1m4-1 7-7 3 3-7 7-4 1z"],
    comments: ["我的评论", "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2ZM7 9h10M7 13h6"],
    replies: ["我的回复", "M10 5 3 11l7 6v-4c5 0 8 1 11 6 0-7-3-10-11-10Z"],
    ai: ["AI 设置", "M10 3q1 8 9 9-8 1-9 9-1-8-8-9 7-1 8-9ZM19 2v6M16 5h6"],
    providers: ["模型服务", "m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"]
  };
  const management = {
    admin: ["管理概览", "M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z"],
    "admin-providers": ["站点模型服务", "M3 4h18v6H3ZM3 14h18v6H3ZM7 7h1M7 17h1"],
    "admin-models": ["功能配置", "M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7ZM13 14h4v6h-4Z"],
    "admin-usage": ["用量管理", "M4 20h16M5 16v-4m7 4V4m7 12V8"],
    "admin-logs": ["操作记录", "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2"]
  };
  const scopes = { all: "全部", private: "私有", public: "公开", local: "仅本机" };
  const discussionViews = {
    annotations: {
      kind: "annotation", description: "你在正文中标记的文字和写下的批注",
      search: "搜索引文、批注或文章", hint: "在文章中选择文字，划线或写下批注，就可以在这里回顾。"
    },
    comments: {
      kind: "comment", description: "你对整篇文章发表的评论",
      search: "搜索评论或文章", hint: "在文章的评论面板发表看法，就可以在这里查看。"
    },
    replies: {
      kind: "reply", description: "你在批注和评论下发表的回复",
      search: "搜索回复、作者或文章", hint: "参与讨论后，你发表的回复会出现在这里。"
    }
  };
  const kindLabels = { annotation: "批注", comment: "评论", reply: "回复" };
  let controller;
  let currentRoot;
  let articleTitles;
  let activeRoute;
  let auth;
  let store;
  const returnKey = "aipm-account-return";
  const restoreKey = "aipm-account-restore";
  const arrow = "M5 12h14m-6-6 6 6-6 6";
  const library = window.AipmLibrary;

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

  function rememberArticle() {
    if (location.pathname === "/account/" || document.querySelector("[data-aipm-account]")) return;
    const hash = location.hash === "#aipm-resume" ? "" : location.hash;
    const title = document.querySelector(".md-content h1")?.textContent.trim() || document.title;
    sessionStorage.setItem(returnKey, JSON.stringify({ path: location.pathname + hash, top: scrollY, title }));
  }

  function header(root) {
    document.querySelector(".md-header .uc-home")?.remove();
    if (!root) {
      const saved = JSON.parse(sessionStorage.getItem(restoreKey) || "null");
      if (saved) {
        sessionStorage.removeItem(restoreKey);
        if (saved.path === location.pathname + location.hash && saved.expires > Date.now()) {
          requestAnimationFrame(() => requestAnimationFrame(() => {
            if (saved.path === location.pathname + location.hash) window.scrollTo({ top: saved.top, behavior: "instant" });
          }));
        }
      }
      return;
    }
    const saved = JSON.parse(sessionStorage.getItem(returnKey) || "null");
    const previous = saved?.path && URL.canParse(saved.path, location.origin) ? new URL(saved.path, location.origin) : null;
    const valid = previous?.origin === location.origin && previous.pathname !== "/account/" &&
      previous.pathname.endsWith("/") && !previous.pathname.startsWith("//");
    const back = link("返回知识库", valid ? previous.pathname + previous.hash : "/", "uc-home");
    back.prepend(icon("M19 12H5m6-6-6 6 6 6"));
    back.addEventListener("click", event => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !valid) return;
      sessionStorage.setItem(restoreKey, JSON.stringify({ ...saved, expires: Date.now() + 30000 }));
    });
    document.querySelector(".md-header__inner").append(back);
  }

  function navigation(route) {
    const nav = node("nav", "uc-nav");
    nav.setAttribute("aria-label", "用户中心");
    if (auth.isAdmin()) {
      const admin = Object.hasOwn(management, route);
      const switcher = node("div", "uc-switch");
      switcher.append(link("个人空间", "#profile", admin ? "" : "uc-selected"),
        link("站点管理", "#admin", admin ? "uc-selected" : ""));
      nav.append(switcher);
    }
    function group(title, items) {
      const section = node("div", "uc-group");
      section.classList.toggle("uc-group--personal", items === personal);
      section.classList.toggle("uc-group--current", Object.hasOwn(items, route) || !auth.isAdmin());
      section.append(node("div", "uc-caption", title));
      for (const [key, [label, shape]] of Object.entries(items)) {
        const item = link(label, "#" + key, "uc-nav-link");
        item.prepend(icon(shape));
        if (key === route) item.setAttribute("aria-current", "page");
        section.append(item);
      }
      nav.append(section);
    }
    group("个人空间", personal);
    if (auth.isAdmin()) group("站点管理", management);
    return nav;
  }

  function identity(user) {
    const wrap = node("div", "uc-identity");
    if (user?.avatarUrl) {
      const image = node("img", "uc-avatar");
      image.referrerPolicy = "no-referrer";
      image.alt = "";
      image.width = image.height = 64;
      image.dataset.aipmNoChart = "";
      image.setAttribute("data-mermaid-zoom-ready", "");
      image.addEventListener("error", () => {
        image.replaceWith(node("span", "uc-avatar", user.login[0].toUpperCase()));
      }, { once: true });
      image.src = user.avatarUrl;
      wrap.append(image);
    } else {
      const avatar = node("span", "uc-avatar");
      avatar.append(user ? user.login[0].toUpperCase() : icon(personal.profile[1]));
      wrap.append(avatar);
    }
    const text = node("div");
    text.append(node("div", "uc-name", user?.name || user?.login || "访客"),
      node("div", "uc-muted", user ? "@" + user.login : "尚未登录"));
    wrap.append(text);
    return wrap;
  }

  function profile(container, user, signal) {
    const card = node("section", "uc-card uc-profile");
    const top = node("div", "uc-row");
    const person = identity(user);
    top.append(person);
    if (user) {
      top.append(button("退出登录", () => auth.logout()));
      const info = node("div", "uc-account-meta");
      info.append(node("span", "uc-badge", auth.isAdmin() ? "站点管理员" : "普通用户"),
        node("span", "uc-muted", "GitHub ID " + user.githubId));
      card.append(top, info);
    } else {
      top.append(button("通过 GitHub 登录", () => auth.login(), "uc-button--primary"));
      card.append(top, node("div", "uc-muted", "访客的阅读记录和收藏保存在本机。登录后使用独立的账号书架，可跨设备同步。"));
    }
    container.append(card);
    loadLibrary(container, signal, "profile");
  }

  function dayKey(date) {
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  function recent(records, key) {
    return records.filter(r => r[key]).sort((a, b) => b[key].localeCompare(a[key]));
  }

  function activity(records) {
    const days = new Map();
    for (const item of records) {
      for (const day of item.days) days.set(day, (days.get(day) || 0) + 1);
    }
    const card = node("section", "uc-card uc-growth");
    const heading = node("div", "uc-row");
    heading.append(node("h2", "uc-title", "阅读轨迹"), node("span", "uc-muted", auth.user() ? "账号同步" : "仅本机"));
    const calendar = node("div", "uc-calendar");
    const today = new Date();
    const since = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 27);
    let active = 0;
    for (let i = 0; i < 28; i++) {
      const date = new Date(since.getFullYear(), since.getMonth(), since.getDate() + i);
      const day = dayKey(date);
      const count = days.get(day) || 0;
      const cell = count ? link("", "#history/" + day, "uc-day") : node("span", "uc-day");
      cell.dataset.level = String(Math.min(count, 4));
      cell.title = day + " 阅读 " + count + " 篇";
      if (!count) cell.setAttribute("role", "img");
      cell.setAttribute("aria-label", cell.title);
      calendar.append(cell);
      if (count) active++;
    }
    const foot = node("div", "uc-row uc-muted");
    const detail = active ? "近 28 天阅读了 " + active + " 天" : "前台阅读满 8 秒后记录进度";
    foot.append(library.isPaused() ? link("已暂停记录 · 管理", "#history", "uc-more") : node("span", "", detail));
    const legend = node("span", "uc-legend", "少");
    for (let i = 0; i < 5; i++) {
      const swatch = node("span");
      swatch.dataset.level = String(i);
      legend.append(swatch);
    }
    legend.append("多");
    foot.append(legend);
    const stats = node("div", "uc-stats");
    const readings = records.filter(r => r.readAt);
    for (const [title, value, destination] of [
      ["读过文章", readings.length, "history"],
      ["已读完", readings.filter(r => r.progress === 100).length, "history/finished"],
      ["已收藏", records.filter(r => r.savedAt).length, "saved"]
    ]) {
      const item = link("", "#" + destination, "uc-stat");
      item.append(node("span", "uc-muted", title), node("strong", "", value));
      stats.append(item);
    }
    card.append(heading, stats, calendar, foot);
    return card;
  }

  function articleRow(record, route, change) {
    const row = node("div", "uc-article");
    const content = link("", library.resumeUrl(record), "uc-article-link");
    const title = node("span", "uc-article-title", record.title);
    const info = node("span", "uc-muted uc-article-info");
    const saved = route === "saved";
    const when = new Date(saved ? record.savedAt : record.readAt);
    const date = dayKey(when) === dayKey(new Date()) ? "今天" :
      when.toLocaleDateString("zh-CN", { month: "short", day: "numeric",
        year: when.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined });
    info.append(node("span", "", date + (saved ? "收藏" : "")));
    if (record.readAt) {
      const progress = node("progress", "uc-progress");
      progress.max = 100;
      progress.value = record.progress;
      progress.setAttribute("aria-label", "阅读进度");
      info.append(progress, node("span", "", record.progress === 100 ? "已读完" : "已读 " + record.progress + "%"));
    } else info.append(node("span", "", "尚未阅读"));
    content.append(title, info);
    row.append(content);
    if (route === "profile") {
      const resume = link("", content.href, "uc-resume");
      resume.setAttribute("aria-label", "继续阅读 " + record.title);
      resume.append(icon(arrow));
      row.append(resume);
      return row;
    }
    const save = button("", () => change(() => library.setSaved(record, !record.savedAt)), "uc-icon-button");
    save.setAttribute("aria-pressed", String(!!record.savedAt));
    save.title = record.savedAt ? "取消收藏" : "收藏文章";
    save.setAttribute("aria-label", save.title);
    save.append(icon(personal.saved[1]));
    row.append(save);
    if (!saved) {
      const erase = button("", () => {
        if (window.confirm("从阅读记录中移除《" + record.title + "》？收藏和批注会保留。")) {
          change(() => library.removeHistory(record.page));
        }
      }, "uc-icon-button uc-erase");
      erase.title = "移除记录";
      erase.setAttribute("aria-label", erase.title);
      erase.append(icon("M5 5l14 14M5 19 19 5"));
      row.append(erase);
    }
    return row;
  }

  function emptyLibrary(saved) {
    const empty = node("div", "uc-empty uc-library-empty");
    empty.append(icon(personal[saved ? "saved" : "history"][1]),
      node("div", "uc-title", saved ? "还没有收藏文章" : "还没有阅读记录"),
      node("div", "uc-muted", saved ? "点击文章标题旁的收藏按钮，就能在这里找到它。" : "打开文章阅读，下一次就可以从上次的位置继续。"),
      link("浏览知识库", "/", "uc-button"));
    return empty;
  }

  function loadLibrary(container, signal, route, filter) {
    const profile = route === "profile";
    const saved = route === "saved";
    const selectedDay = /^\d{4}-\d{2}-\d{2}$/.test(filter) ? filter : "";
    const notice = node("div", "uc-muted uc-library-notice", "正在读取书架…");
    notice.setAttribute("role", "status");
    const card = node("section", "uc-card uc-library");
    const header = node("div", "uc-row");
    const count = node("span", "uc-muted");
    const more = link("全部记录", "#history", "uc-more");
    more.append(icon(arrow));
    const search = node("input", "uc-control");
    search.type = "search";
    search.placeholder = saved ? "搜索收藏的文章" : "搜索读过的文章";
    search.setAttribute("aria-label", search.placeholder);
    const filters = node("select", "uc-control");
    filters.setAttribute("aria-label", "阅读状态");
    for (const [key, title] of [["all", "全部"], ["reading", "阅读中"], ["finished", "已读完"],
      ...(saved ? [["new", "尚未阅读"]] : [])]) filters.add(new Option(title, key));
    if (filter === "finished") filters.value = filter;
    const tools = node("div", "uc-tools");
    const clear = button("清空记录", () => {
      if (window.confirm("清空全部阅读记录和进度？收藏和批注会保留。")) change(() => library.clearHistory());
    }, "uc-quiet");
    const list = node("div", "uc-library-list");
    if (profile) header.append(node("h2", "uc-title", "继续阅读"), more);
    else {
      if (!saved) {
        const settings = node("div", "uc-row uc-history-settings");
        const label = node("div");
        label.append(node("div", "uc-title", "记录阅读进度"), node("div", "uc-muted", "此设置仅影响当前浏览器，手动收藏始终可用。"));
        const control = button("", () => {
          library.setPaused(!library.isPaused());
          sync();
        }, "uc-switch-button");
        control.setAttribute("role", "switch");
        control.setAttribute("aria-label", "记录阅读进度");
        const sync = () => {
          control.setAttribute("aria-checked", String(!library.isPaused()));
          control.textContent = library.isPaused() ? "已暂停" : "已开启";
        };
        window.addEventListener("storage", sync, { signal });
        sync();
        settings.append(label, control);
        card.append(settings);
      }
      if (selectedDay) {
        const period = node("div", "uc-row");
        period.append(node("span", "uc-badge", "阅读日期 " + selectedDay), link("显示全部日期", "#history", "uc-more"));
        card.append(period);
      }
      tools.append(search, filters);
      header.append(count);
      if (!saved) header.append(clear);
      card.append(tools);
    }
    card.append(header, list);
    container.append(notice, card);
    card.hidden = true;
    let items = [];
    let limit = 20;
    function render() {
      const query = search.value.trim().toLowerCase();
      const filtered = items.filter(r => (!selectedDay || r.days.includes(selectedDay)) &&
        (!query || r.title.toLowerCase().includes(query) || r.page.toLowerCase().includes(query)) &&
        (filters.value === "all" || (filters.value === "finished" && r.progress === 100) ||
          (filters.value === "reading" && r.readAt && r.progress < 100) || (filters.value === "new" && !r.readAt)));
      count.textContent = filtered.length + " 篇 · " + (auth.user() ? "账号同步" : "仅本机");
      clear.disabled = !items.length;
      tools.hidden = !items.length;
      more.hidden = !items.length;
      const visible = filtered.slice(0, profile ? 3 : limit);
      list.replaceChildren(...visible.map(record => articleRow(record, route, change)));
      if (!items.length) list.append(emptyLibrary(saved));
      else if (!filtered.length) list.append(node("div", "uc-empty", "没有匹配的文章。"));
      if (!profile && filtered.length > limit) list.append(button("显示更多", () => {
        limit += 20;
        render();
      }));
    }
    async function change(action) {
      if (signal.aborted || card.inert) return;
      card.inert = true;
      try {
        if (action) await action();
        if (signal.aborted) return;
        const records = await library.list();
        if (signal.aborted) return;
        items = recent(records, saved ? "savedAt" : "readAt");
        if (profile) {
          container.querySelector(".uc-growth")?.remove();
          card.before(activity(records));
        }
        notice.replaceChildren();
        card.hidden = false;
        render();
      } catch (error) {
        if (signal.aborted) return;
        notice.replaceChildren(node("span", "uc-error", error.message), button("重新加载", () => change()));
      } finally {
        card.inert = false;
      }
    }
    search.addEventListener("input", render);
    filters.addEventListener("change", render);
    change();
  }

  async function publicProfile(container, hash, signal) {
    const match = /^user\/([1-9]\d*)(\/.*)$/.exec(hash);
    const id = Number(match?.[1]);
    const page = match?.[2];
    const status = node("div", "uc-card uc-empty", "正在加载公开主页…");
    status.setAttribute("role", "status");
    container.append(status);
    if (!Number.isSafeInteger(id) || (page !== "/" && !library.articlePath(page))) {
      status.textContent = "公开主页地址无效。";
      return;
    }
    const result = await store.request("/api/annotations?page=" + encodeURIComponent(page) + "&scope=public", {signal});
    if (signal.aborted) return;
    const data = result.body;
    if (!result.ok || data?.page !== page || data.scope !== "public" || !Array.isArray(data.annotations)) {
      status.replaceChildren("暂时无法加载公开主页。", button("重新加载", () => show(true)));
      return;
    }
    const records = [];
    for (const item of data.annotations) {
      if (item.visibility !== "public" || item.page !== page) continue;
      if (item.author.githubId === id) {
        records.push({ id: item.id, page, author: item.author, body: item.body, createdAt: item.createdAt,
          kind: item.target.scope === "page" ? "评论" : "批注",
          quote: item.target.selectors.find(s => s.type === "TextQuoteSelector")?.exact });
      }
      for (const reply of item.replies) {
        if (reply.author.githubId !== id) continue;
        records.push({ id: reply.id, page, annotationId: item.id, author: reply.author,
          body: reply.body, createdAt: reply.createdAt, kind: "回复" });
      }
    }
    if (!records.length) {
      status.textContent = "这位用户在本文中暂无公开互动。";
      return;
    }
    records.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const card = node("section", "uc-card uc-profile");
    const top = node("div", "uc-row");
    top.append(identity(records[0].author), node("span", "uc-badge", records.length + " 条公开互动"));
    const saved = JSON.parse(sessionStorage.getItem(returnKey) || "null");
    const title = saved?.path?.split("#")[0] === page && saved.title || articleTitles[page] || page;
    const article = link(title, page, "uc-source");
    article.prepend(icon(personal.annotations[1]));
    card.append(top, article);
    const list = node("section", "uc-note-list");
    list.setAttribute("aria-label", "本文中的公开互动");
    let index = 0;
    const more = button("显示更多", append);
    function append() {
      const batch = records.slice(index, index + 20);
      list.append(...batch.map(record => annotationCard(record)));
      index += batch.length;
      more.hidden = index === records.length;
    }
    append();
    container.replaceChildren(card, list, more);
  }

  function annotationCard(record, remove) {
    const card = node("article", "uc-card uc-note");
    const top = node("div", "uc-row");
    const url = new URL(record.page, location.origin);
    if (url.origin === location.origin && url.protocol === location.protocol && !url.username && !url.password) {
      const title = remove ? record.title || url.pathname : "查看原" + record.kind;
      const source = link(title, location.origin + url.pathname, "uc-source");
      if (remove) {
        source.title = "返回原文查看" + record.kind;
        source.append(icon("M7 17 17 7M7 7h10v10"));
      }
      source.addEventListener("click", event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return;
        sessionStorage.setItem("aipm-open-annotation", JSON.stringify({
          page: url.pathname, id: record.annotationId || record.id,
          replyId: record.annotationId ? record.id : undefined, expiresAt: Date.now() + 30000
        }));
      });
      top.append(source);
    }
    top.append(node("span", "uc-badge", remove ? scopes[record.visibility] : record.kind));
    card.append(top);
    if (record.quote) card.append(node("blockquote", "uc-quote", record.quote));
    if (record.body) card.append(node("div", "uc-body", record.body));
    if (remove && record.annotationId) {
      const target = record.replyTo;
      const context = node("div", "uc-context");
      context.append(node("span", "uc-muted", target
        ? "回复 " + target.login + " 的" + kindLabels[target.kind] : "原回复已删除"));
      if (target?.excerpt) context.append(node("span", "uc-excerpt", target.excerpt));
      card.append(context);
    }
    const bottom = node("div", "uc-row");
    const date = new Date(record.updatedAt || record.createdAt);
    bottom.append(node("span", "uc-muted", Number.isFinite(date.getTime()) ?
      date.toLocaleString("zh-CN", {dateStyle: "medium", timeStyle: "short"}) : ""));
    card.append(bottom);
    if (!remove) return card;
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
      const warning = record.annotationId ? "仅删除这条回复，保留其他发言。" :
        "删除这条" + record.kind + "和全部回复后无法恢复。";
      actions.replaceChildren(node("span", "uc-muted", warning), cancel, confirm);
      cancel.focus();
    }, "uc-quiet");
    actions.append(erase);
    bottom.append(actions);
    return card;
  }

  function discussionKind(item) {
    return item.target?.scope === "page" ? "comment" : "annotation";
  }

  function quoteOf(item) {
    return item.target?.selectors?.find(s => s.type === "TextQuoteSelector")?.exact || "";
  }

  function ownsLocal(item) {
    const owner = item.author?.githubId;
    return !owner || owner === auth.user()?.githubId;
  }

  function localDiscussions(kind) {
    const local = Object.values(store.exportPayload().pages).flat()
      .filter(a => a.visibility === "local" && !store.serverIdOf(a.id) && !store.generatedSmart(a));
    if (kind !== "reply") return local.filter(item => ownsLocal(item) && discussionKind(item) === kind);
    return local.flatMap(item => {
      const replies = item.replies || [];
      const parents = new Map(replies.map(reply => [reply.id, reply]));
      return replies.filter(ownsLocal).map(reply => {
        const parent = reply.parentId ? parents.get(reply.parentId) : item;
        return {
          ...reply, annotationId: item.id, page: item.page, title: item.title, visibility: "local",
          replyTo: parent ? {
            login: parent.author?.login || "本机",
            kind: reply.parentId ? "reply" : discussionKind(item),
            excerpt: Array.from(parent.body || quoteOf(parent)).slice(0, 140).join("")
          } : null
        };
      });
    });
  }

  function removeLocal(record) {
    const id = record.annotationId || record.id;
    const item = store.localList(record.page).find(a => a.id === id);
    if (!item || store.serverIdOf(id)) return "记录已变更，请刷新后查看。";
    if (!record.annotationId) {
      if (!ownsLocal(item)) return "只能删除自己的记录。";
      store.localRemove(record.page, id);
      return;
    }
    const reply = item.replies?.find(r => r.id === record.id);
    if (!reply || !ownsLocal(reply)) return "回复已变更，请刷新后查看。";
    store.localUpdate(record.page, id, { replies: item.replies.filter(r => r.id !== record.id) });
  }

  async function discussions(container, route, signal) {
    const view = discussionViews[route];
    const label = kindLabels[view.kind];
    const replies = view.kind === "reply";
    const token = auth.token();
    const notice = node("div", "uc-muted uc-discussion-notice");
    notice.setAttribute("role", "status");
    container.append(notice);
    let remote = [];
    if (token) {
      notice.textContent = "正在加载" + label + "…";
      const path = replies ? "/api/me/replies" : "/api/me/annotations?kind=" + view.kind;
      const result = await store.request(path, { token, signal });
      if (signal.aborted || auth.token() !== token) return;
      if (result.status === 401) return auth.forget();
      const items = replies ? result.body?.replies : result.body?.annotations;
      if (result.ok && Array.isArray(items)) {
        remote = replies ? items : items.filter(item => discussionKind(item) === view.kind);
        notice.remove();
      } else {
        notice.replaceChildren("暂时无法获取账号" + label + "，当前仅显示本机记录。", button("重新加载", () => show(true)));
      }
    } else {
      notice.append("登录后可以查看账号的公开与私有" + label + "。", button("登录 GitHub", () => auth.login()));
    }
    const records = localDiscussions(view.kind).concat(remote).map(a => ({
      ...a, kind: label, title: articleTitles[a.page] || a.title, quote: quoteOf(a)
    })).sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt));
    const tools = node("div", "uc-tools");
    const search = node("input", "uc-control");
    search.type = "search";
    search.placeholder = view.search;
    search.setAttribute("aria-label", "搜索" + personal[route][0]);
    const scope = node("select", "uc-control");
    scope.setAttribute("aria-label", "可见范围");
    for (const [value, text] of Object.entries(scopes)) scope.add(new Option(text, value));
    tools.append(search, scope);
    const info = node("div", "uc-row uc-muted uc-discussion-info");
    const counts = node("span");
    counts.setAttribute("role", "status");
    info.append(node("span", "", view.description), counts);
    const list = node("div", "uc-note-list");
    list.setAttribute("aria-label", personal[route][0]);
    container.append(tools, info, list);
    let limit = 20;

    async function remove(record) {
      if (signal.aborted || token !== auth.token()) return "登录状态已变更。";
      if (record.visibility === "local") {
        const error = removeLocal(record);
        if (error) return error;
      } else {
        const path = "/api/annotations/" + encodeURIComponent(record.annotationId || record.id) +
          (replies ? "/replies/" + encodeURIComponent(record.id) : "");
        const result = await store.request(path, {method: "DELETE", token});
        if (signal.aborted || token !== auth.token()) return;
        if (result.status === 401) return auth.forget();
        if (result.status === 404) return show(true);
        if (!result.ok) return result.body?.message || "删除失败，请重试。";
        if (!replies) {
          const shadow = store.localList(record.page).find(a => store.serverIdOf(a.id) === record.id);
          if (shadow) store.localRemove(shadow.page, shadow.id);
        }
      }
      const index = records.indexOf(record);
      if (index !== -1) records.splice(index, 1);
      if (replies) {
        for (const other of records) {
          if (other.annotationId === record.annotationId && other.parentId === record.id) other.replyTo = null;
        }
      }
      update();
      search.focus({preventScroll: true});
    }

    function update() {
      const query = search.value.trim().toLowerCase();
      const filtered = records.filter(a => (scope.value === "all" || scope.value === a.visibility) &&
        [a.title, a.body, a.page, a.quote, a.replyTo?.login, a.replyTo?.excerpt].some(s => s?.toLowerCase().includes(query)));
      counts.textContent = filtered.length + " 条 · 最近更新优先";
      list.replaceChildren(...filtered.slice(0, limit).map(a => annotationCard(a, remove)));
      if (!filtered.length) {
        const empty = node("div", "uc-card uc-empty uc-library-empty");
        empty.append(icon(personal[route][1]), node("div", "uc-title", (records.length ? "没有匹配的" : "还没有") + label),
          node("div", "uc-muted", records.length ? "试试其他关键词或可见范围。" : view.hint));
        if (!records.length) empty.append(link("浏览知识库", "/", "uc-button"));
        list.append(empty);
      }
      if (filtered.length > limit) list.append(button("显示更多", () => {
        limit += 20;
        update();
      }));
    }
    function filter() {
      limit = 20;
      update();
    }
    search.addEventListener("input", filter);
    scope.addEventListener("change", filter);
    update();
  }

  function show(force = false) {
    const root = document.querySelector("[data-aipm-account]");
    const hash = location.hash.slice(1);
    const visiting = hash === "user" || hash.startsWith("user/");
    const [key, filter] = hash.startsWith("history/") ? hash.split("/") : [hash, ""];
    const admin = Object.hasOwn(management, key);
    const route = admin || Object.hasOwn(personal, key) ? key : "profile";
    const current = root && (visiting || route === "history") ? hash : route;
    if (!force && root === currentRoot && activeRoute === current) return;
    controller?.abort();
    const switching = !!root && currentRoot === root && current !== activeRoute;
    if (currentRoot !== root) articleTitles = root && JSON.parse(root.dataset.articleTitles);
    currentRoot = root;
    activeRoute = current;
    header(root);
    if (!root) return;
    window.__aipmPanels?.closeAll();
    controller = new AbortController();
    const { signal } = controller;
    const layout = node("div", "uc-layout");
    layout.addEventListener("click", event => {
      const anchor = event.target.closest('a[href^="#"]');
      if (!anchor || event.defaultPrevented || event.button !== 0 ||
          event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (location.hash === anchor.hash) return;
      history.pushState(null, "", anchor.hash);
      show();
    });
    const main = node("div", "uc-main");
    const top = node("div", "uc-row uc-heading");
    const title = node("h1", "uc-heading-title", visiting ? "公开主页" : (admin ? management : personal)[route][0]);
    title.tabIndex = -1;
    top.append(title);
    const pane = node("div", "uc-pane");
    main.append(top, pane);
    if (visiting) {
      layout.classList.add("uc-public");
      top.append(link("我的用户中心", "#profile", "uc-button"));
    } else layout.append(navigation(route));
    layout.append(main);
    root.replaceChildren(layout);
    if (switching) {
      title.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    root.querySelector('[aria-current="page"]')?.scrollIntoView({block: "nearest", inline: "nearest"});
    if (visiting) publicProfile(pane, hash, signal);
    else if (admin && !auth.isAdmin()) {
      pane.append(node("div", "uc-card", "此页面仅供站点管理员使用。"));
      if (!auth.user()) pane.append(button("通过 GitHub 登录", () => auth.login(), "uc-button--primary"));
    } else if (route === "profile") profile(pane, auth.user(), signal);
    else if (route === "history" || route === "saved") loadLibrary(pane, signal, route, filter);
    else if (Object.hasOwn(discussionViews, route)) discussions(pane, route, signal);
    else (admin ? window.AipmAdmin : window.AipmAI).render(pane, route, { auth, store, signal });
  }

  async function start() {
    auth = window.__aipmAnnoAuth;
    store = window.__aipmAnnoStore;
    await auth.ready();
    document.addEventListener("click", event => {
      const anchor = event.target.closest("a[href]");
      if (anchor?.origin === location.origin && anchor.pathname === "/account/") rememberArticle();
    }, true);
    window.addEventListener("pagehide", rememberArticle);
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
