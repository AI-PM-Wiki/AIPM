(() => {
  "use strict";
  const auth = window.__aipmAnnoAuth;
  const store = window.__aipmAnnoStore;
  const path = "/api/me/library";
  const guestKey = "aipm-reading-library-guest-v1";
  const pauseKey = () => "aipm-reading-paused:" + (auth.user()?.githubId ?? "guest");
  const isPaused = () => localStorage.getItem(pauseKey()) === "true";
  const resume = "#aipm-resume";
  const dwell = 8000;
  const interval = 30000;
  let current;
  let saved;
  let savedAt = 0;
  const writes = new Set();

  function articlePath(page) {
    return typeof page === "string" && page.length <= 512 && page.endsWith("/") &&
      /^\/(?!\/|account\/|404\/|search\/|_static\/)[^?#\\]+\/$/.test(page) &&
      new URL(page, location.origin).pathname === page;
  }

  function owner() {
    const token = auth.token();
    if (token && !auth.isVerified()) throw new Error("请检查网络并刷新页面，确认登录状态。");
    return token;
  }

  function verify(token) {
    if (token !== owner()) throw new Error("登录状态已变更，请刷新页面。");
  }

  function guestList() {
    return JSON.parse(localStorage.getItem(guestKey) || "[]").filter(item => articlePath(item.page))
      .sort((a, b) => Date.parse(b.readAt || b.savedAt) - Date.parse(a.readAt || a.savedAt));
  }

  function changeGuest(input) {
    const items = guestList();
    const now = new Date();
    if (input.action === "remove" || input.action === "clear") {
      for (const item of items) {
        if (input.action === "clear" || item.page === input.page) {
          Object.assign(item, { readAt: null, days: [], position: 0, progress: 0 });
        }
      }
    } else {
      let item = items.find(entry => entry.page === input.page);
      if (!item) {
        item = { page: input.page, readAt: null, savedAt: null, days: [], position: 0, progress: 0 };
        items.push(item);
      }
      if (input.title) item.title = input.title;
      if (input.action === "save") item.savedAt ??= now.toISOString();
      if (input.action === "unsave") item.savedAt = null;
      if (input.action === "read") {
        const day = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        item.days = [...new Set([...item.days, day])].sort().slice(-730);
        item.readAt = now.toISOString();
        item.progress = Math.max(item.progress, input.progress);
        item.position = input.position;
      }
    }
    localStorage.setItem(guestKey, JSON.stringify(items.filter(item => item.savedAt || item.readAt)));
  }

  async function request(token, input, onlySaved = false) {
    verify(token);
    const headers = { Authorization: "Bearer " + token };
    if (input) headers["Content-Type"] = "application/json";
    const response = await fetch(store.ANNO_API_BASE + path + (onlySaved ? "?saved=1" : ""), {
      method: input ? "POST" : "GET", headers, body: input ? JSON.stringify(input) : undefined,
      keepalive: !!input, redirect: "error", signal: AbortSignal.timeout(10000)
    });
    const result = await response.json();
    verify(token);
    if (response.status === 401) auth.forget();
    if (!response.ok) throw new Error(result.message || "无法同步阅读记录，请稍后重试。");
    return result;
  }

  async function list() {
    const token = owner();
    if (!token) return guestList();
    await Promise.all(writes);
    const { items } = await request(token);
    return items;
  }

  async function update(input, token = owner()) {
    if (input.action !== "clear" && !articlePath(input.page)) throw new Error("文章路径无效。");
    if (input.action === "remove" || input.action === "clear") await Promise.all(writes);
    verify(token);
    if (!token) return changeGuest(input);
    const pending = request(token, input);
    writes.add(pending);
    try {
      await pending;
    } finally {
      writes.delete(pending);
    }
  }

  async function setSaved({ page, title }, enabled) {
    const token = owner();
    await update(enabled ? { action: "save", page, title } : { action: "unsave", page }, token);
    verify(token);
    if (saved) {
      if (enabled) saved.add(page);
      else saved.delete(page);
    }
    if (current?.page === page) showSaved(current, enabled);
  }

  window.AipmLibrary = Object.freeze({
    list, setSaved, isPaused, articlePath,
    setPaused(paused) {
      if (paused) localStorage.setItem(pauseKey(), "true");
      else localStorage.removeItem(pauseKey());
      syncAttention();
    },
    removeHistory: page => update({ action: "remove", page }),
    clearHistory: () => update({ action: "clear" }),
    resumeUrl: record => {
      if (!articlePath(record.page)) throw new Error("文章路径无效。");
      return record.page + (record.readAt && record.position > 0 ? resume : "");
    }
  });

  function showSaved(state, enabled) {
    state.button.disabled = false;
    state.button.setAttribute("aria-pressed", String(enabled));
    state.button.setAttribute("aria-label", enabled ? "取消收藏" : "收藏文章");
    state.button.dataset.label = enabled ? "已收藏" : "收藏";
    state.button.title = state.button.getAttribute("aria-label") + (state.token ? "" : "（仅本机）");
  }

  function report(state, error) {
    if (current !== state) return;
    state.button.disabled = false;
    state.button.dataset.label = "重试";
    state.button.title = "阅读记录同步失败，点击重试。" + error.message;
    state.button.setAttribute("aria-label", state.button.title);
  }

  function bounds(state) {
    const top = state.heading.getBoundingClientRect().top + scrollY;
    const end = state.article.querySelector(".aipm-article-nav, .page-copyright");
    const bottom = (end?.getBoundingClientRect().top || state.article.getBoundingClientRect().bottom) + scrollY;
    return { top, bottom, distance: Math.max(0, bottom - innerHeight) };
  }

  function measure(state) {
    const { top, bottom, distance } = bounds(state);
    const ratio = Math.min(1, Math.max(0, (scrollY + innerHeight - top) / Math.max(1, bottom - top)));
    state.progress = Math.max(state.progress ?? 0, Math.floor(100 * ratio));
    state.position = distance ? Math.min(1, Math.max(0, scrollY / distance)) : 0;
  }

  function persist(state) {
    if (state.progress === undefined || state.token !== auth.token() || isPaused() ||
        (state.position === state.sent && state.progress === state.sentProgress)) return;
    const { page, title, progress, position, token } = state;
    state.sent = position;
    state.sentProgress = progress;
    state.lastWrite = performance.now();
    update({ action: "read", page, title, progress, position, offset: new Date().getTimezoneOffset() }, token)
      .catch(error => {
        state.sent = undefined;
        report(state, error);
      });
  }

  function stop(state) {
    clearTimeout(state.timer);
    state.timer = null;
    if (state.start !== null) {
      state.elapsed += performance.now() - state.start;
      state.start = null;
    }
    persist(state);
  }

  function active(state) {
    return state === current && !document.hidden && document.hasFocus() && !isPaused() && state.heading.isConnected &&
      state.page === location.pathname && state.token === auth.token();
  }

  function syncAttention() {
    const state = current;
    if (!state) return;
    if (!active(state)) return stop(state);
    if (state.start !== null) return;
    state.start = performance.now();
    state.timer = setTimeout(() => {
      state.timer = null;
      if (!active(state)) return;
      measure(state);
      persist(state);
    }, Math.max(0, dwell - state.elapsed));
  }

  function onScroll() {
    const state = current;
    if (!state || state.progress === undefined || !active(state)) return;
    measure(state);
    if (state.timer === null) {
      state.timer = setTimeout(() => {
        state.timer = null;
        if (active(state)) persist(state);
      }, Math.max(1000, interval - (performance.now() - state.lastWrite)));
    }
  }

  async function refresh(state) {
    const restore = location.hash === resume;
    const { token, page } = state;
    verify(token);
    let records;
    if (restore || !token) {
      records = await list();
    } else if (!saved || Date.now() - savedAt > 60000) {
      const result = await request(token, null, true);
      if (current !== state) return;
      saved = new Set(result.saved);
      savedAt = Date.now();
    }
    if (current !== state) return;
    const record = records?.find(item => item.page === page);
    showSaved(state, records ? !!record?.savedAt : saved.has(page));
    if (restore && location.hash === resume) {
      history.replaceState(history.state, "", location.pathname + location.search);
      if (record?.position > 0) requestAnimationFrame(() => {
        if (current === state && !location.hash) {
          window.scrollTo({ top: bounds(state).distance * record.position, behavior: "instant" });
        }
      });
    }
  }

  function mount() {
    const page = location.pathname;
    const heading = document.querySelector(".md-content__inner > h1");
    if (current && current.heading === heading && current.token === auth.token() && current.page === page) return;
    if (current) {
      stop(current);
      current.button.remove();
      current = null;
    }
    if (!heading || !articlePath(page) || document.querySelector("[data-aipm-account]")) return;
    const article = heading.parentElement;
    if (!article.querySelector("[data-original-document-start]")) return;
    const title = heading.textContent.trim().slice(0, 300).toWellFormed();
    if (!title) return;
    const button = document.createElement("button");
    button.className = "aipm-bookmark";
    button.type = "button";
    button.disabled = true;
    button.setAttribute("aria-label", "收藏文章");
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17l-7-4-7 4Z"/></svg>';
    heading.before(button);
    const state = current = { page, title, token: auth.token(), heading, article, button,
      timer: null, elapsed: 0, start: null, lastWrite: 0 };
    button.addEventListener("click", async () => {
      if (state !== current || state.token !== auth.token()) return;
      button.disabled = true;
      try {
        if (button.dataset.label === "重试") {
          saved = null;
          await refresh(state);
          persist(state);
        } else {
          await setSaved(state, button.getAttribute("aria-pressed") !== "true");
        }
      } catch (error) {
        report(state, error);
      }
    });
    refresh(state).catch(error => report(state, error));
    syncAttention();
  }

  async function start() {
    await auth.ready();
    auth.onChange(() => {
      saved = null;
      mount();
    });
    document.addEventListener("visibilitychange", syncAttention);
    window.addEventListener("focus", syncAttention);
    window.addEventListener("blur", syncAttention);
    window.addEventListener("pagehide", () => { if (current) stop(current); });
    window.addEventListener("pageshow", syncAttention);
    window.addEventListener("hashchange", () => {
      if (current && current.page === location.pathname && location.hash === resume) {
        const state = current;
        refresh(state).catch(error => report(state, error));
      }
    });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("storage", event => {
      if (event.key === pauseKey() || event.key === null) syncAttention();
      if (event.key === guestKey && current && !current.token) {
        showSaved(current, guestList().some(item => item.page === current.page && item.savedAt));
      }
    });
    if (typeof document$ !== "undefined") document$.subscribe(mount);
    mount();
  }
  if (window.__aipmIntegrityReady) start();
  else window.addEventListener("aipm-integrity-change", () => {
    if (window.__aipmIntegrityReady) start();
  }, { once: true });
})();
