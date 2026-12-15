/*
  AI-PM 批注存储(annotation-store.js,2026-09-20)

  三态批注的读写与合并视图。三态是**三件事**,不许混:

    public  存自建批注服务,任何访客不登录也能读;创建需 GitHub 登录;
            只有作者本人能改/删(版主可删公开)。
    private 同样存服务端,但按账号隔离:只有作者本人登录后看得到,
            **换设备登录同一账号能看到**(这正是它与「仅本机」的本质区别)。
    local   匿名也能建、也能改,只存 localStorage,**绝不上传**;
            换设备、清缓存即丢。登录后可在卡片上改为公开或私有。

  所以本文件里有**两套完全独立的读写路径**:服务端那几个走 fetch,本机那套走
  localStorage,中间没有隐式桥。能跨过去的只有面板里的显式动作:uploadLocal()
  把一条本机批注 POST 出去并在本地记下 server id 映射,moveToLocal() 把服务端
  批注写回本机后删除服务端那份 —— 同一段话不会在本地与云端各显示一份。

  存储分片与配额:
  - 本机批注按页面分片(localStorage 单键 aipm-anno-local),键内再按 page 分组;
  - 写入失败(配额满)不静默吞:抛 QuotaError,由面板明确告诉用户去导出/清理。
    数据量到阈值前就提示(阈值见 LOCAL_WARN_BYTES),而不是写崩了才说。
  - 提供 exportJson / importJson,给用户在换设备前自救。

  server id 映射:上传成功后记 localId → serverId;之后本机那条标记为
  uploadedAt,面板只显示服务端那份。改回仅本机时沿用这条本机记录。
*/
(function () {
  "use strict";
  if (window.__aipmIntegrityFailed) throw new Error("annotation asset integrity failure");

  var localHost = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  var ANNO_API_BASE = localHost && window.__aipmLocalApi?.annotation
    ? window.__aipmLocalApi.annotation
    : localHost ? "http://127.0.0.1:8787" : "https://anno-api.nvc.ac";
  if (localHost && window.__aipmLocalApi?.annotation) {
    var endpoint = new URL(ANNO_API_BASE);
    if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" ||
        endpoint.pathname !== "/" || endpoint.search || endpoint.hash ||
        endpoint.username || endpoint.password) throw new Error("invalid local annotation endpoint");
  }

  /* 色板:≥5 色,每色有亮/暗两套值(定义在 annotation.css 的 --aipm-anno-* 变量上)。
     label 是短标签(面板图例与建议条展示),when 是该颜色的使用语义 ——
     后者会作为 Jev 的 choice 选项描述发出去,所以写得像给模型看的判据。 */
  var PALETTE = [
    { id: "yellow", label: "重点", when: "值得记住的重点内容", key: "1" },
    { id: "green", label: "定义", when: "定义与术语的界定", key: "2" },
    { id: "blue", label: "结论", when: "关键结论与判断", key: "3" },
    { id: "pink", label: "数据", when: "数据、指标与事实", key: "4" },
    { id: "purple", label: "警示", when: "坑、风险与注意事项", key: "5" }
  ];
  var DEFAULT_COLOR = "yellow";

  var K_LOCAL = "aipm-anno-local";
  var K_MAP = "aipm-anno-map";
  var K_DRAFT = "aipm-anno-manual-draft-v1";
  var K_LEGACY_DRAFT = "aipm-anno-draft";
  var K_LAST_COLOR = "aipm-anno-last-color";
  var K_PREFS = "aipm-anno-prefs";
  var K_SMART = "aipm-anno-smart";

  /* 批注的画法(与颜色正交):只划线 / 只高亮 / 两者都要。
     放在 store 是因为 prefs() 要校验它 —— 面板文件里那份是渲染用的标签与图标。 */
  var ANNO_STYLES = ["underline", "highlight", "both"];
  var DEFAULT_STYLE = "highlight";
  var COMMENT_SORTS = ["hot", "newest"];
  var LOCAL_WARN_BYTES = 3 * 1024 * 1024; // 约 4–5MB 配额下的提前预警线

  function QuotaError(message) {
    this.name = "QuotaError";
    this.message = message;
  }
  QuotaError.prototype = Object.create(Error.prototype);

  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (e) {
      /* 解析失败(半截写入 / 手工改坏)时退回默认值,不因为一个坏键让面板整个挂掉 */
      return fallback;
    }
  }

  function writeJson(key, value) {
    if (window.__aipmIntegrityFailed || window.__aipmIntegrityReady !== true) throw new Error("annotation asset integrity failure");
    var text = JSON.stringify(value);
    try {
      localStorage.setItem(key, text);
    } catch (e) {
      throw new QuotaError(
        "浏览器本地存储已满,这条「仅本机」批注没能保存。请打开面板导出 JSON 备份后清理旧批注。"
      );
    }
    return text.length;
  }

  function uid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return "l-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  /* ---- 服务端接口 ---- */

  function request(path, opts) {
    opts = opts || {};
    if ((window.__aipmIntegrityFailed || window.__aipmIntegrityReady !== true) &&
        (opts.method || "GET") !== "GET" &&
        (path.startsWith("/api/annotations") || path.startsWith("/api/annotation-requests") ||
         path === "/api/annotation-permits" || path === "/api/reply-permits")) {
      throw new Error("annotation asset integrity failure");
    }
    var headers = Object.assign({ Accept: "application/json" }, opts.headers);
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.token) headers.Authorization = "Bearer " + opts.token;
    if (opts.permit) headers["X-Annotation-Permit"] = opts.permit;
    return fetch(ANNO_API_BASE + path, {
      method: opts.method || "GET",
      redirect: "error",
      signal: opts.signal,
      headers: headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    })
      .then(function (res) {
        return res.text().then(function (text) {
          var body = null;
          try {
            body = text ? JSON.parse(text) : null;
          } catch (e) {
            body = null;
          }
          return { ok: res.ok, status: res.status, body: body, headers: res.headers };
        });
      })
      .catch(function () {
        /* 网络不可达:当作服务不可用,而不是把错误抛给调用方去猜 */
        return { ok: false, status: 0, body: { error: "network" }, headers: null };
      });
  }

  function matchesAnnotation(annotation, payload, identity) {
    var selectors = annotation && annotation.target && annotation.target.selectors;
    var expected = payload.target.selectors;
    return Boolean(annotation && typeof annotation.id === "string" && annotation.id &&
      annotation.page === payload.page &&
      annotation.body === payload.body.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "") &&
      annotation.visibility === payload.visibility && annotation.color === payload.color &&
      annotation.style === payload.style && String(annotation.author?.githubId) === identity &&
      annotation.target?.scope === payload.target.scope && Array.isArray(selectors) &&
      selectors.length === expected.length && expected.every(function (selector, index) {
        return selectors[index] && Object.keys(selector).every(function (key) {
          var value = selector[key];
          return selectors[index][key] === (typeof value === "string" ? value.slice(0, 4000) : value);
        });
      }));
  }

  async function createAnnotation(payload, { token, isCurrent, onSend = function () {} }) {
    if (!token || typeof isCurrent !== "function" || !["public", "private"].includes(payload.visibility)) {
      throw new TypeError("annotation creation dependencies");
    }
    var auth = window.__aipmAnnoAuth;
    var identity = String(auth.user()?.githubId);
    function finish(response, outcome) {
      if (response.status === 401 && auth.token() === token) auth.forget();
      return Object.assign({}, response, { outcome: outcome });
    }
    function unsent() {
      return { ok: false, status: 0, body: { error: "context_changed" }, outcome: "unsent" };
    }
    if (!isCurrent()) return unsent();
    var issued = await request("/api/annotation-permits", { method: "POST", token: token, body: payload });
    if (issued.status !== 201 || typeof issued.body?.permit !== "string" || !issued.body.permit) {
      return finish(issued, "unsent");
    }
    if (!isCurrent()) return unsent();
    var pending = request("/api/annotations", {
      method: "POST", token: token, permit: issued.body.permit, body: payload
    });
    onSend();
    var response = await pending;
    if (response.ok && [200, 201].includes(response.status) &&
        matchesAnnotation(response.body?.annotation, payload, identity)) {
      return finish(response, "succeeded");
    }
    var rejected = response.body && typeof response.body.error === "string" &&
      ((response.status >= 400 && response.status < 500 && ![408, 409].includes(response.status)) ||
       (response.status === 503 && response.body.error === "storage_failed") ||
       (response.status === 507 && ["storage_full", "page_full"].includes(response.body.error)));
    return finish(response, rejected ? "rejected" : "unknown");
  }

  /* ---- 本机(仅本机)---- */

  function loadLocalAll() {
    var data = readJson(K_LOCAL, null);
    if (!data || typeof data !== "object" || typeof data.pages !== "object") {
      return { version: 1, pages: {} };
    }
    return data;
  }

  function localList(page) {
    var all = loadLocalAll();
    var list = all.pages[page];
    return Array.isArray(list) ? list.slice() : [];
  }

  function refreshLocalAuthor(author) {
    if (!Number.isSafeInteger(author.githubId) || author.githubId <= 0) {
      throw new TypeError("GitHub author identity required");
    }
    var all = loadLocalAll();
    var changed = false;
    function refresh(record) {
      var previous = record.author;
      if (!previous || previous.githubId !== author.githubId ||
          (previous.login === author.login && previous.name === author.name &&
           previous.avatarUrl === author.avatarUrl)) return record;
      changed = true;
      return Object.assign({}, record, { author: Object.assign({}, author) });
    }
    Object.keys(all.pages).forEach(function (page) {
      all.pages[page] = all.pages[page].map(function (annotation) {
        var next = refresh(annotation);
        var replies = (annotation.replies || []).map(refresh);
        if (replies.some(function (reply, index) { return reply !== annotation.replies[index]; })) {
          next = Object.assign({}, next, { replies: replies });
        }
        return next;
      });
    });
    if (changed) writeJson(K_LOCAL, all);
    return changed;
  }

  function saveLocalPage(page, list) {
    var all = loadLocalAll();
    if (list.length === 0) delete all.pages[page];
    else all.pages[page] = list;
    return writeJson(K_LOCAL, all);
  }

  function localBytes() {
    try {
      return (localStorage.getItem(K_LOCAL) || "").length;
    } catch (e) {
      return 0;
    }
  }

  function localAdd(anno) {
    var list = localList(anno.page);
    list.push(anno);
    saveLocalPage(anno.page, list);
    return anno;
  }

  function localUpdate(page, id, patch) {
    var list = localList(page);
    var found = null;
    var next = list.map(function (a) {
      if (a.id !== id) return a;
      found = Object.assign({}, a, patch, { updatedAt: new Date().toISOString() });
      return found;
    });
    if (found === null) return null;
    saveLocalPage(page, next);
    return found;
  }

  function localRemove(page, id) {
    var list = localList(page);
    var next = list.filter(function (a) {
      return a.id !== id;
    });
    if (next.length === list.length) return false;
    saveLocalPage(page, next);
    var removed = list.find(function (a) { return a.id === id; });
    if (removed.smartAnchor && generatedSmart(removed)) {
      var state = smartState();
      var entry = state.pages[page];
      if (entry && typeof entry === "object") {
        entry.excluded = Array.from(new Set((entry.excluded || []).concat(removed.smartAnchor.key)));
        writeJson(K_SMART, state);
      }
    }
    forgetServerId(id);
    return true;
  }

  async function setLike(anno, liked, token) {
    if (anno.visibility !== "local") {
      return request("/api/annotations/" + encodeURIComponent(anno.id) + "/like", {
        method: liked ? "PUT" : "DELETE", token: token
      });
    }
    var list = localList(anno.page);
    var index = list.findIndex(function (item) { return item.id === anno.id; });
    if (index < 0) throw new Error("local annotation missing");
    var current = list[index];
    var delta = Number(liked) - Number(current.likedByMe === true);
    var next = Object.assign({}, current, {
      likeCount: (current.likeCount || 0) + delta, likedByMe: liked
    });
    if (next.likeCount < 0) throw new Error("invalid local like count");
    list[index] = next;
    saveLocalPage(anno.page, list);
    return { ok: true, status: 200, body: { annotation: next } };
  }

  /* ---- localId → serverId 映射 ---- */

  function loadMap() {
    var m = readJson(K_MAP, {});
    return m && typeof m === "object" ? m : {};
  }

  function rememberServerId(localId, serverId) {
    var m = loadMap();
    m[localId] = serverId;
    writeJson(K_MAP, m);
  }

  function serverIdOf(localId) {
    return loadMap()[localId] || null;
  }

  function forgetServerId(localId) {
    var m = loadMap();
    if (m[localId] === undefined) return;
    delete m[localId];
    writeJson(K_MAP, m);
  }

  /* ---- 草稿:必须扛过 OAuth 整轮往返 ----
     未登录用户选「公开」→ 引导登录 → 回跳后展示待确认请求。
     草稿存 localStorage(不是内存),因为回跳是一次完整的页面加载。 */

  function saveDraft(draft) {
    try {
      writeJson(K_DRAFT, Object.assign({}, draft, { savedAt: new Date().toISOString() }));
    } catch (e) {
      /* 草稿存不下也不能拦着用户去登录,记个标记由面板提示 */
    }
  }

  function peekDraft() {
    return readJson(K_DRAFT, null);
  }

  function peekLegacyDraft() {
    return readJson(K_LEGACY_DRAFT, null);
  }

  function saveLegacyDraft(draft) {
    writeJson(K_LEGACY_DRAFT, Object.assign({}, draft, {
      savedAt: new Date().toISOString()
    }));
  }


  function clearDraft() {
    try {
      localStorage.removeItem(K_DRAFT);
    } catch (e) {
      /* 静默 */
    }
  }

  /* ---- 偏好:上次用的颜色 / 面板开关 ---- */

  function lastColor() {
    var c = null;
    try {
      c = localStorage.getItem(K_LAST_COLOR);
    } catch (e) {
      c = null;
    }
    return PALETTE.some(function (p) {
      return p.id === c;
    })
      ? c
      : DEFAULT_COLOR;
  }

  function setLastColor(id) {
    try {
      localStorage.setItem(K_LAST_COLOR, id);
    } catch (e) {
      /* 静默 */
    }
  }

  function prefs() {
    var p = readJson(K_PREFS, {});
    return {
      /* 评论排序。批注按正文位置排(那是唯一的合理顺序),只有评论需要挑:
         热度 = 点赞数 + 回复数。 */
      commentSort: COMMENT_SORTS.indexOf(p.commentSort) >= 0 ? p.commentSort : "hot",
      /* 上次用的画法,下次开悬浮窗时预选上 */
      lastStyle: ANNO_STYLES.indexOf(p.lastStyle) >= 0 ? p.lastStyle : DEFAULT_STYLE
    };
  }

  function setPrefs(patch) {
    writeJson(K_PREFS, Object.assign(prefs(), patch));
  }

  /* 自动生成的记录经用户编辑、互动或上传后保留。 */
  function generatedSmart(a) {
    return a.origin === "smart" && a.visibility === "local" && a.updatedAt === a.createdAt &&
      !a.body && !a.replies?.length && !a.likedByMe && !a.likeCount &&
      !a.uploadedAt && !a.pendingLocal && !serverIdOf(a.id);
  }

  function replaceSmart(page, records) {
    var kept = localList(page).filter(function (a) { return !generatedSmart(a); });
    saveLocalPage(page, kept.concat(records));
  }

  function smartState() {
    var s = readJson(K_SMART, null);
    if (!s || typeof s !== "object" || !s.pages || typeof s.pages !== "object") {
      return { version: 1, pages: {} };
    }
    return s;
  }

  async function smartContentDigest(title, palette, blocks) {
    var bytes = new TextEncoder().encode(JSON.stringify([title, palette, blocks]));
    var hash = await crypto.subtle.digest("SHA-256", bytes);
    return btoa(String.fromCharCode(...new Uint8Array(hash)));
  }

  function smartDone(page, fingerprint) {
    var entry = smartState().pages[page];
    if (typeof entry === "string") return !localList(page).some(generatedSmart);
    return !!entry && (entry.revoked || entry.fingerprint === fingerprint);
  }

  function smartExclusions(page) {
    return new Set(smartState().pages[page]?.excluded || []);
  }

  function markSmartDone(page, fingerprint, revoked) {
    var state = smartState();
    state.pages[page] = {
      fingerprint: fingerprint,
      revoked: !!revoked,
      excluded: state.pages[page]?.excluded || []
    };
    writeJson(K_SMART, state);
  }

  function markSmartIncomplete(page) {
    var state = smartState();
    state.pages[page] = { excluded: state.pages[page]?.excluded || [] };
    writeJson(K_SMART, state);
  }

  /* ---- 导出 / 导入 ---- */

  function exportPayload() {
    return {
      format: "aipm-annotations-local",
      version: 1,
      exportedAt: new Date().toISOString(),
      pages: loadLocalAll().pages
    };
  }

  function importPayload(text) {
    var data = JSON.parse(text);
    if (!data || typeof data.pages !== "object") throw new Error("不是本机批注的导出文件");
    var all = loadLocalAll();
    var added = 0;
    Object.keys(data.pages).forEach(function (page) {
      var incoming = Array.isArray(data.pages[page]) ? data.pages[page] : [];
      var existing = Array.isArray(all.pages[page]) ? all.pages[page] : [];
      var ids = {};
      existing.forEach(function (a) {
        ids[a.id] = true;
      });
      incoming.forEach(function (a) {
        if (!a || typeof a.id !== "string" || ids[a.id]) return;
        existing.push(a);
        added++;
      });
      all.pages[page] = existing;
    });
    writeJson(K_LOCAL, all);
    return added;
  }

  window.__aipmAnnoStore = {
    assetVersion: 47,
    ANNO_API_BASE: ANNO_API_BASE,
    PALETTE: PALETTE,
    DEFAULT_COLOR: DEFAULT_COLOR,
    QuotaError: QuotaError,
    LOCAL_WARN_BYTES: LOCAL_WARN_BYTES,

    request: request,
    createAnnotation: createAnnotation,
    setLike: setLike,
    uid: uid,

    localList: localList,
    refreshLocalAuthor: refreshLocalAuthor,
    localAdd: localAdd,
    localUpdate: localUpdate,
    localRemove: localRemove,
    localBytes: localBytes,

    rememberServerId: rememberServerId,
    serverIdOf: serverIdOf,
    forgetServerId: forgetServerId,

    saveDraft: saveDraft,
    peekDraft: peekDraft,
    clearDraft: clearDraft,
    peekLegacyDraft: peekLegacyDraft,
    saveLegacyDraft: saveLegacyDraft,

    ANNO_STYLES: ANNO_STYLES,
    DEFAULT_STYLE: DEFAULT_STYLE,
    COMMENT_SORTS: COMMENT_SORTS,

    lastColor: lastColor,
    setLastColor: setLastColor,
    prefs: prefs,
    setPrefs: setPrefs,

    smartDone: smartDone,
    smartContentDigest: smartContentDigest,
    markSmartDone: markSmartDone,
    markSmartIncomplete: markSmartIncomplete,
    smartExclusions: smartExclusions,
    generatedSmart: generatedSmart,
    replaceSmart: replaceSmart,

    exportPayload: exportPayload,
    importPayload: importPayload
  };
})();
