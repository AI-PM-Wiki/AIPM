(() => {
  "use strict";

  const store = window.__aipmAnnoStore;
  const auth = window.__aipmAnnoAuth;
  const features = { highlight: "智能高亮", summary: "AI 总结", assistant: "AI 助手" };
  const densities = { sparse: "精简", balanced: "适中", detailed: "详细" };
  const densityHints = {
    sparse: "只选全文核心",
    balanced: "加入理解核心观点的关键条件",
    detailed: "补充值得回查的数字与例外"
  };
  const searchHints = {
    auto: "助手根据问题决定是否查阅外部资料。",
    always: "每次提问都联网查阅资料。",
    off: "仅使用站内文档和对话内容。"
  };
  const searches = { auto: "自动", always: "始终联网", off: "仅站内" };
  const protocols = { anthropic: "Anthropic Compatible", openai: "OpenAI Compatible" };
  const scope = () => String(auth.user()?.githubId ?? "guest");
  const key = () => "aipm-ai-v1:" + scope();
  const secretKey = (id, account = scope()) => "aipm-ai-key:" + account + ":" + id;
  const read = () => ({
    default: "", assistant: "", highlight: "", summary: "", search: "auto", related: false,
    density: "sparse", providers: [], ...JSON.parse(localStorage.getItem(key()))
  });
  const changed = (feature) => window.dispatchEvent(new CustomEvent("aipm-ai-change", { detail: { feature } }));
  function update(settings, feature) {
    localStorage.setItem(key(), JSON.stringify(settings));
    changed(feature);
  }
  const getSearch = () => read().search;
  function setSearch(value) {
    if (!Object.hasOwn(searches, value)) throw new TypeError("未知的联网模式");
    update({ ...read(), search: value }, "assistant");
  }

  let account = sessionStorage.getItem("aipm-ai-account") || scope();
  function pruneCredentials() {
    const prefix = secretKey("");
    const providers = new Map(read().providers.map(p => [p.id, p]));
    for (const name of Object.keys(sessionStorage)) {
      if (!name.startsWith(prefix)) continue;
      const provider = providers.get(name.slice(prefix.length));
      if (!provider || !credential(provider)) {
        sessionStorage.removeItem(name);
        sessionStorage.removeItem("aipm-ai-quotes");
      }
    }
  }
  function clearKeys(previous) {
    sessionStorage.removeItem("aipm-ai-quotes");
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const name = sessionStorage.key(i);
      if (name.startsWith(secretKey("", previous))) sessionStorage.removeItem(name);
    }
  }
  function syncAccount() {
    const previous = account;
    account = scope();
    sessionStorage.setItem("aipm-ai-account", account);
    if (account !== previous) {
      clearKeys(previous);
      changed("all");
    }
    pruneCredentials();
  }
  auth.onChange(syncAccount);
  window.addEventListener("aipm-integrity-change", syncAccount);
  window.addEventListener("storage", (event) => {
    if (event.key === "aipm-anno-auth" || event.key === null) {
      const next = JSON.parse(event.newValue);
      if (event.key === null || next?.token !== auth.token()) {
        clearKeys(scope());
        changed("all");
      }
    } else if (event.key === key()) {
      pruneCredentials();
      changed("all");
    }
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      pruneCredentials();
      changed("all");
    }
  });

  let catalog = null;
  let catalogError = "";
  let initialized = false;
  let loading;
  function refresh() {
    const task = store.request("/api/models", { signal: AbortSignal.timeout(10000) }).then(({ ok, body }) => {
      if (task !== loading) return;
      const version = catalog?.version;
      if (ok && Array.isArray(body?.providers) && body.features) {
        catalog = body;
        catalogError = "";
      } else {
        catalogError = "暂时无法获取站点模型，请检查连接。";
      }
      const first = !initialized;
      initialized = true;
      if (first || version !== catalog?.version) changed("all");
      window.dispatchEvent(new Event("aipm-ai-catalog"));
    });
    loading = task;
    return task;
  }

  // 凭据与服务版本绑定。其他标签页修改地址后，需要重新填写密钥。
  function credential(provider) {
    const saved = JSON.parse(sessionStorage.getItem(secretKey(provider.id)));
    return saved && saved.revision === provider.revision && saved.baseUrl === provider.baseUrl &&
      saved.protocol === provider.protocol ? saved : null;
  }
  const secret = provider => credential(provider)?.apiKey || "";
  const personalId = (provider) => "personal:" + provider.id;
  const siteId = (provider, model) => JSON.stringify([provider.id, model]);
  function choices(feature, settings) {
    const policy = feature === "default" && catalog ? {
      allowSelection: Object.values(catalog.features).some(item => item.allowSelection),
      allowPersonal: Object.values(catalog.features).some(item => item.allowPersonal)
    } : catalog?.features[feature];
    const models = new Map();
    if (policy?.allowSelection !== false) {
      for (const provider of catalog?.providers || []) {
        if (provider.protocol === "jev") continue;
        for (const model of provider.models) {
          models.set(siteId(provider, model), { provider, model });
        }
      }
    }
    if (policy?.allowPersonal !== false) {
      for (const provider of settings.providers) {
        models.set(personalId(provider), { provider, model: provider.model, personal: true });
      }
    }
    return models;
  }
  function selection(feature, settings) {
    const models = choices(feature, settings);
    const id = settings[feature] || settings.default;
    if (!id || id === "site") return null;
    if (models.has(id)) return models.get(id);
    if (!settings[feature] && catalog?.features[feature]?.[
      id.startsWith("personal:") ? "allowPersonal" : "allowSelection"
    ] === false) return null;
    return undefined;
  }
  function encoded(value) {
    return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
      .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }
  function request(feature, { optional = false } = {}) {
    if (!Object.hasOwn(features, feature)) throw new TypeError("未知的 AI 功能");
    const settings = read();
    const model = selection(feature, settings);
    if (optional && (model === undefined || model?.personal && !secret(model.provider))) return null;
    if (model === undefined) throw new Error("所选模型暂不可用，请在 AI 设置中重新选择。");
    const headers = {};
    const identity = [scope(), feature];
    if (!model) {
      const policy = catalog?.features[feature];
      const add = (ref) => {
        const provider = catalog?.providers.find(p => p.id === ref?.providerId);
        identity.push(ref?.providerId, ref?.model, provider?.revision);
      };
      add(policy);
      if (feature === "summary") for (const view of ["brief", "reading", "mindmap"]) add(policy?.views?.[view]);
    }
    if (feature === "highlight" && !model?.personal) identity.push(catalog?.scorerRevision);
    if (model) {
      const p = model.provider;
      const data = { model: model.model };
      if (model.personal) {
        const saved = credential(p);
        if (!saved?.apiKey) throw new Error("请在用户中心的个人模型服务中填写本次会话的 API Key。");
        identity.push(saved.keyRevision);
        Object.assign(data, { protocol: p.protocol, baseUrl: p.baseUrl, apiKey: saved.apiKey });
      } else data.providerId = p.id;
      headers["X-Aipm-" + feature] = encoded(data);
      identity.push(p.id, p.revision, model.model);
    }
    return { headers, personal: !!model?.personal, density: settings.density, search: settings.search, related: settings.related,
      fingerprint: JSON.stringify(identity) };
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(label, action, variant) {
    const b = el("button", "uc-button" + (variant ? " uc-button--" + variant : ""), label);
    b.type = "button";
    b.addEventListener("click", action);
    return b;
  }
  function quickOptions(select, feature, settings, models, policy, current) {
    const active = settings[feature];
    const options = new Map();
    function add(name, id, disabled = false) {
      if (!name || options.has(name)) return;
      const option = new Option(name, id);
      option.disabled = disabled;
      options.set(name, option);
    }
    if (current && (!current.personal || secret(current.provider))) add(current.model, active);
    if (policy?.model) add(policy.model, current === null ? active : "site");
    for (const [id, item] of models) {
      if (!item.personal || secret(item.provider)) add(item.model, id);
    }
    if (current?.personal && !secret(current.provider)) add(current.model, active, true);
    if (!options.size) add(initialized ? "暂无可用模型" : "正在获取模型…", "", true);
    select.replaceChildren(...options.values());
    select.value = active;
    if (select.selectedIndex < 0) {
      const unavailable = new Option(current?.model || "请选择模型", active, false, true);
      unavailable.disabled = unavailable.hidden = true;
      select.add(unavailable);
      select.title = "请在 AI 设置中检查模型和密钥";
    } else {
      select.title = select.selectedOptions[0].label + (current?.personal ? "（个人付费）" : "");
    }
  }
  function modelOptions(select, feature, quick) {
    const settings = read();
    const policy = catalog?.features[feature];
    const models = choices(feature, settings);
    const current = selection(feature, settings);
    if (quick) return quickOptions(select, feature, settings, models, policy, current);
    select.replaceChildren();
    if (feature === "default") {
      select.add(new Option("使用各功能的站点默认模型", ""));
    } else {
      select.add(new Option("跟随个人默认", ""));
      select.add(new Option("站点默认" + (policy?.model ? " · " + policy.model : ""), "site"));
    }
    for (const personal of [false, true]) {
      const group = el("optgroup");
      group.label = personal ? "个人服务 · 个人付费" : "站点模型";
      for (const [id, item] of models) {
        if (!!item.personal !== personal) continue;
        const label = item.model + " · " + item.provider.name;
        const missing = personal && !secret(item.provider);
        const option = new Option(label + (missing ? "（需填写密钥）" : ""), id);
        option.disabled = missing;
        group.append(option);
      }
      if (group.children.length) select.append(group);
    }
    if (settings[feature] && settings[feature] !== "site" && !models.has(settings[feature])) {
      const missing = new Option("所选模型不可用", settings[feature]);
      missing.disabled = true;
      select.add(missing);
    }
    select.value = settings[feature];
    select.title = current === undefined ? "所选模型不可用" :
      (current?.model || policy?.model || "站点默认") + (current?.personal ? "（个人付费）" : "");
  }
  function modelPicker(feature, quick) {
    const select = el("select", quick ? "aipm-model-quick" : "ais-input");
    select.setAttribute("aria-label", (features[feature] || "个人默认") + "模型");
    modelOptions(select, feature, quick);
    select.addEventListener("change", () => {
      const settings = read();
      settings[feature] = select.value;
      update(settings, feature === "default" ? "all" : feature);
    });
    return select;
  }
  function mount(container, feature) {
    const select = modelPicker(feature, true);
    container.append(select);
    const updatePicker = () => {
      if (select.isConnected) modelOptions(select, feature, true);
      else window.removeEventListener("aipm-ai-change", updatePicker);
    };
    window.addEventListener("aipm-ai-change", updatePicker);
    return select;
  }

  function setDensity(value) {
    if (!Object.hasOwn(densities, value)) throw new TypeError("未知的高亮密度");
    if (value !== read().density) update({ ...read(), density: value }, "highlight");
  }
  function mountHighlight(container) {
    const model = el("label", "ais-quick-field", "高亮模型");
    mount(model, "highlight");
    const level = el("label", "ais-quick-field", "高亮密度");
    const select = el("select", "aipm-model-quick");
    for (const [value, label] of Object.entries(densities)) select.add(new Option(label, value));
    select.addEventListener("change", () => setDensity(select.value));
    const hint = el("span", "ais-quick-hint");
    const sync = () => {
      select.value = read().density;
      hint.textContent = densityHints[select.value];
    };
    level.append(select);
    const info = el("div", "ais-quick-info");
    info.append(hint, link("AI 设置", "/account/#ai"));
    container.replaceChildren(model, level, info);
    window.addEventListener("aipm-ai-change", sync);
    sync();
  }

  function row(title, description, control) {
    const line = el("div", "ais-row");
    const info = el("div", "ais-label");
    info.append(el("div", "ais-name", title), el("div", "uc-muted", description));
    line.append(info, control);
    return line;
  }
  function options(title, values, onChange) {
    const group = el("div", "ais-options");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", title);
    for (const [value, label] of Object.entries(values)) {
      const item = button(label, () => onChange(value));
      item.className = "ais-option";
      item.value = value;
      group.append(item);
    }
    return group;
  }
  function active(group, value) {
    for (const child of group.children) child.setAttribute("aria-pressed", String(child.value === value));
  }
  function link(label, href) {
    const a = el("a", "ais-link", label);
    a.href = href;
    return a;
  }

  function servicePresets(name, protocol, address, password, onSelect) {
    const presets = [
      ["DeepSeek", "anthropic", "https://api.deepseek.com/anthropic"],
      ["OpenAI", "openai", "https://api.openai.com/v1"],
      ["Anthropic", "anthropic", "https://api.anthropic.com"],
      ["OpenRouter", "openai", "https://openrouter.ai/api/v1"]
    ];
    if (protocol.querySelector('option[value="jev"]')) {
      presets.push(["Nvc", "openai", "https://api.nvc.ac"], ["Nvc Jev", "jev", "https://api.nvc.ac"]);
    }
    const group = el("div", "ais-presets");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "常用服务");
    const select = () => {
      presets.forEach(([, type, url], i) => {
        group.children[i].setAttribute("aria-pressed",
          String(url === address.value.trim().replace(/\/+$/, "") && type === protocol.value));
      });
    };
    for (const [title, type, url] of presets) {
      const entry = button(title, () => {
        if (entry.getAttribute("aria-pressed") !== "true") {
          if (!name.value || presets.some(p => p[0] === name.value)) {
            name.value = title;
            name.dispatchEvent(new Event("input", { bubbles: true }));
          }
          protocol.value = type;
          address.value = url;
          address.dispatchEvent(new Event("input", { bubbles: true }));
          protocol.dispatchEvent(new Event("change", { bubbles: true }));
          onSelect?.(url);
        }
        password.focus({ preventScroll: true });
      });
      entry.title = url;
      group.append(entry);
    }
    address.addEventListener("input", select);
    protocol.addEventListener("change", select);
    select();
    return group;
  }

  function discovery({ request, credentials, choose, multiple = false, selected }) {
    const element = el("div", "ais-discovery");
    const header = el("div", "ais-discover-header");
    const retrieve = button("获取模型", loadModels);
    const message = el("span", "ais-discover-note");
    message.setAttribute("role", "status");
    const panel = el("div", "ais-picker");
    const filter = el("input", "ais-input");
    filter.type = "search";
    filter.placeholder = "搜索模型 ID、名称或提供方";
    filter.autocomplete = "off";
    filter.spellcheck = false;
    filter.setAttribute("aria-label", "搜索模型");
    const list = el("div", "ais-results");
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", "可用模型");
    const actions = el("div", "ais-picker-actions");
    const merge = button("添加已选模型", () => {
      const existing = new Set(selected());
      const ids = [...pending].filter(id => !existing.has(id));
      if (ids.length) apply(ids);
      else renderResults();
    }, "primary");
    const close = button("收起列表", collapse);
    const expand = button("展开列表", open);
    const info = el("div", "ais-discover-count");
    info.setAttribute("role", "status");
    actions.append(close);
    if (multiple) actions.append(merge);
    header.append(retrieve, expand, message);
    panel.append(filter, info, list, actions);
    element.append(header, panel);
    let active;
    let models = [];
    let limit = 60;
    const pending = new Set();
    const initial = multiple ? "可选择多个模型，也可以手动填写。" : "从服务商获取列表，或手动填写模型 ID。";

    function reset() {
      active?.abort();
      active = null;
      models = [];
      limit = 60;
      pending.clear();
      filter.value = "";
      panel.hidden = expand.hidden = true;
      list.replaceChildren();
      info.textContent = "";
      retrieve.disabled = false;
      retrieve.textContent = "获取模型";
      element.removeAttribute("aria-busy");
      message.classList.remove("ais-error");
      message.textContent = initial;
    }
    function collapse() {
      panel.hidden = true;
      expand.hidden = false;
      expand.focus({ preventScroll: true });
    }
    function open() {
      expand.hidden = true;
      panel.hidden = false;
      renderResults();
      filter.focus({ preventScroll: true });
    }
    function apply(ids) {
      try {
        choose(ids);
      } catch (error) {
        info.textContent = error.message;
        info.classList.add("ais-error");
        return;
      }
      pending.clear();
      message.textContent = multiple ? "已添加 " + ids.length + " 个模型" : "已选择 " + ids[0];
      collapse();
    }
    function renderResults() {
      const query = filter.value.trim().toLowerCase();
      const matches = models.filter(item => [item.id, item.name, item.owner]
        .some(text => text?.toLowerCase().includes(query)));
      const existing = new Set(selected());
      for (const id of existing) pending.delete(id);
      const updateCount = () => {
        info.classList.remove("ais-error");
        info.textContent = (matches.length ? matches.length + " 个模型" : "没有匹配的模型") +
          (multiple ? " · 已选 " + pending.size + " 个" : "");
        merge.disabled = !pending.size;
      };
      list.replaceChildren();
      list.hidden = !matches.length;
      for (const item of matches.slice(0, limit)) {
        const chosen = existing.has(item.id);
        const entry = el(multiple ? "label" : "button", "ais-choice");
        const label = el("span", "ais-choice-text");
        label.append(el("span", "ais-choice-id", item.id));
        const subtitle = [item.name !== item.id && item.name, item.owner].filter(Boolean).join(" · ");
        if (subtitle) label.append(el("span", "uc-muted", subtitle));
        if (multiple) {
          const box = el("input");
          box.type = "checkbox";
          box.checked = chosen || pending.has(item.id);
          box.disabled = chosen;
          box.setAttribute("aria-label", item.id);
          box.addEventListener("change", () => {
            if (box.checked) pending.add(item.id);
            else pending.delete(item.id);
            updateCount();
          });
          entry.append(box);
        } else {
          entry.type = "button";
          entry.setAttribute("aria-pressed", String(chosen));
          entry.addEventListener("click", () => apply([item.id]));
        }
        entry.append(label);
        if (chosen) entry.append(el("span", "ais-chosen", multiple ? "已添加" : "当前"));
        list.append(entry);
      }
      if (matches.length > limit) list.append(button("显示更多模型", () => {
        const index = limit;
        limit += 60;
        renderResults();
        const item = list.children[index];
        (multiple ? item?.querySelector("input:enabled") : item)?.focus({ preventScroll: true });
        item?.scrollIntoView({ block: "nearest" });
      }));
      list.scrollTop = 0;
      updateCount();
    }
    async function loadModels(background, query) {
      const payload = query || credentials();
      if (!payload) return;
      if (background === true && payload.providerId) payload.cached = true;
      reset();
      const controller = new AbortController();
      active = controller;
      retrieve.disabled = true;
      element.setAttribute("aria-busy", "true");
      message.textContent = "正在读取服务商的模型列表…";
      let result;
      try {
        result = await request("/api/models/discover", payload, controller.signal);
      } catch (error) {
        if (active !== controller) return;
        message.textContent = error.message || "获取失败，请检查服务地址和密钥。";
        message.classList.add("ais-error");
        return;
      } finally {
        if (active === controller) {
          retrieve.disabled = false;
          element.removeAttribute("aria-busy");
        }
      }
      if (active !== controller || !element.isConnected) return;
      models = result.models;
      retrieve.textContent = payload.publicPricing ? "用密钥获取模型" : "刷新列表";
      message.textContent = payload.publicPricing ? "公开目录 · " + models.length + " 个模型，访问权限以密钥为准。" :
        models.length ? "已获取 " + models.length + " 个模型" :
        "服务商没有返回可用模型，请手动填写模型 ID。";
      if (models.length) {
        if (background === true) expand.hidden = false;
        else open();
      }
    }
    filter.addEventListener("input", () => {
      limit = 60;
      renderResults();
    });
    panel.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "Escape" && !(event.target === filter && filter.value)) {
        event.preventDefault();
        collapse();
        return;
      }
      const fromFilter = event.target === filter;
      if (!fromFilter && !list.contains(event.target)) return;
      if (event.key === "Enter" && event.target.type === "checkbox") {
        event.preventDefault();
        event.target.click();
        return;
      }
      if (!["ArrowDown", "ArrowUp"].includes(event.key) && !(fromFilter && event.key === "Enter")) return;
      event.preventDefault();
      const items = [...list.querySelectorAll("button:enabled, input:enabled")];
      const index = items.indexOf(event.target);
      const next = event.key === "ArrowUp" ? index - 1 : index + 1;
      (next < 0 ? filter : items[next])?.focus();
    });
    reset();
    return { element, header, reset, load: query => loadModels(false, query), prefetch: () => loadModels(true) };
  }

  function renderSettings(container, signal) {
    const issue = el("div", "ais-notice");
    issue.setAttribute("role", "status");
    const retry = button("重试", async () => {
      retry.disabled = true;
      await refresh();
      retry.disabled = false;
    });
    const message = el("span");
    issue.append(message, retry);
    const models = el("section", "uc-card ais-panel ais-models");
    const head = el("div", "ais-heading");
    head.append(el("div", "uc-title", "模型选择"), link("管理个人服务", "#providers"));
    models.append(head, el("div", "uc-muted", "个人默认模型适用于所有功能，也可以为每项功能单独选择。"));
    const selectors = new Map();
    for (const feature of ["default", ...Object.keys(features)]) {
      const control = modelPicker(feature, false);
      const field = row(feature === "default" ? "个人默认模型" : features[feature], "", control);
      selectors.set(feature, { control, hint: field.querySelector(".uc-muted") });
      models.append(field);
    }
    const personalNotice = el("div", "ais-callout");
    personalNotice.append(el("span", "", "使用个人服务时，模型费用由个人承担。"),
      link("管理密钥", "#providers"));
    models.append(personalNotice);
    const reading = el("section", "uc-card ais-panel ais-reading");
    reading.append(el("div", "uc-title", "阅读与问答"));
    const auto = options("自动智能高亮", { off: "关闭", on: "开启" }, (value) => {
      document.querySelector('#aipm-settings-general input[name="autoSmart"][value="' + value + '"]').click();
    });
    const density = options("高亮密度", densities, setDensity);
    const search = options("联网搜索", searches, setSearch);
    const related = options("自动获取拓展阅读", { off: "关闭", on: "开启" },
      (value) => update({ ...read(), related: value === "on" }, "summary"));
    const densityRow = row("高亮密度", "", density);
    const searchRow = row("联网搜索", "", search);
    reading.append(
      row("自动智能高亮", "打开文章时自动标记重点，可能产生模型费用。", auto),
      densityRow, searchRow,
      row("自动获取拓展阅读", "打开 AI 总结时，联网查找与文章相关的资料。", related)
    );
    const status = el("div", "uc-muted ais-footnote", "设置自动保存在当前浏览器。");
    status.setAttribute("role", "status");
    function sync() {
      issue.hidden = !catalogError;
      message.textContent = catalogError;
      const settings = read();
      let personal = false;
      for (const [feature, { control, hint }] of selectors) {
        modelOptions(control, feature, false);
        const selected = selection(feature, settings);
        const policy = catalog?.features[feature];
        let automatic = feature === "default" ? "沿用站点设置" :
          policy?.model ? "站点默认 · " + policy.model : "使用站点配置";
        if (feature === "summary" && policy?.views) {
          const views = { brief: "快速摘要", reading: "AI 精读", mindmap: "思维导图" };
          const overrides = Object.entries(views).filter(([key]) => policy.views[key]?.model);
          if (overrides.length) automatic += "，" + overrides
            .map(([key, label]) => label + " · " + policy.views[key].model).join("，");
        }
        hint.classList.toggle("ais-error", selected === undefined || !!selected?.personal && !secret(selected.provider));
        if (selected === undefined) hint.textContent = "所选模型不可用，请重新选择。";
        else if (selected?.personal && !secret(selected.provider)) hint.textContent = "请为本次会话填写密钥。";
        else if (selected) hint.textContent = (selected.personal ? "个人付费" : selected.provider.name) + " · " + selected.model;
        else hint.textContent = automatic;
        personal ||= !!selected?.personal;
      }
      personalNotice.hidden = !personal;
      active(auto, document.documentElement.dataset.autoSmart);
      active(density, settings.density);
      densityRow.querySelector(".uc-muted").textContent = densityHints[settings.density] + "，数量由内容决定。";
      active(search, settings.search);
      searchRow.querySelector(".uc-muted").textContent = searchHints[settings.search];
      active(related, settings.related ? "on" : "off");
    }
    function saved() {
      sync();
      status.textContent = "已保存到当前浏览器";
    }
    container.replaceChildren(issue, models, reading, status);
    window.addEventListener("aipm-ai-change", saved, { signal });
    window.addEventListener("aipm:auto-smart-change", saved, { signal });
    window.addEventListener("aipm-ai-catalog", sync, { signal });
    sync();
  }

  function renderProviders(container, signal) {
    const owner = scope();
    const header = el("section", "uc-card ais-panel ais-intro");
    const heading = el("div", "ais-heading");
    const add = button("添加服务", () => edit(null), "primary");
    heading.append(el("div", "uc-title", "我的模型服务"), add);
    const note = el("div", "uc-muted", "服务配置保存在本机。API Key 仅用于当前标签页，退出登录时清除。");
    header.append(heading, note);
    const editor = el("div", "ais-editor");
    const list = el("div", "ais-list");
    const status = el("div", "ais-status");
    status.setAttribute("role", "status");
    const back = link("前往 AI 设置选择模型", "#ai");
    container.replaceChildren(header, editor, status, list, back);
    function showList() {
      list.replaceChildren();
      const { providers } = read();
      if (!providers.length) {
        const empty = el("div", "ais-empty");
        empty.append(el("div", "ais-name", "尚未添加个人服务"),
          el("div", "uc-muted", "可继续使用网站提供的模型，或为不同功能添加自己的模型。"));
        list.append(empty);
      }
      for (const p of providers) {
        const card = el("section", "uc-card ais-panel ais-service");
        const title = el("div", "ais-heading");
        const available = !!secret(p);
        title.append(el("div", "uc-title", p.name),
          el("span", available ? "ais-badge" : "ais-badge ais-missing", available ? "本次会话已配置" : "需要密钥"));
        const actions = el("div", "ais-actions");
        const editService = button(available ? "编辑" : "填写密钥", () => edit(p));
        const remove = button("删除", () => {
          const explanation = el("span", "ais-error", "删除后，使用此服务的功能将恢复站点默认模型。");
          const confirm = button("确认删除", () => {
            const settings = read();
            if (owner !== scope() || !settings.providers.some(item => item.id === p.id && item.revision === p.revision)) {
              status.textContent = "配置已变更，请检查后重试。";
              showList();
              return;
            }
            settings.providers = settings.providers.filter(item => item.id !== p.id);
            for (const name of ["default", ...Object.keys(features)]) {
              if (settings[name] === personalId(p)) settings[name] = name === "default" ? "" : "site";
            }
            sessionStorage.removeItem(secretKey(p.id));
            sessionStorage.removeItem("aipm-ai-quotes");
            update(settings, "all");
            status.textContent = "已删除个人服务";
            add.focus();
          }, "danger");
          const cancel = button("取消", () => {
            actions.replaceChildren(editService, remove);
            remove.focus();
          });
          actions.replaceChildren(explanation, cancel, confirm);
          cancel.focus();
        }, "danger");
        actions.append(editService, remove);
        const identity = el("div", "ais-identity");
        identity.append(el("span", "ais-model-name", p.model), el("span", "uc-muted", protocols[p.protocol]));
        card.append(title, identity, el("div", "ais-address", p.baseUrl), actions);
        list.append(card);
      }
    }
    function close() {
      editor.replaceChildren();
      list.hidden = header.hidden = back.hidden = false;
      add.focus({ preventScroll: true });
    }
    function edit(existing) {
      status.textContent = "";
      list.hidden = header.hidden = back.hidden = true;
      const form = el("form", "uc-card ais-panel ais-form");
      form.autocomplete = "off";
      form.append(el("div", "uc-title", existing ? "编辑个人服务" : "添加个人服务"));
      function field(label, control) {
        const wrapper = el("label", "ais-field");
        control.setAttribute("aria-label", label);
        wrapper.append(el("span", "ais-name", label), control);
        form.append(wrapper);
      }
      function input(label, type, value, limit, placeholder) {
        const control = el("input", "ais-input");
        control.type = type;
        control.value = value || "";
        control.maxLength = limit;
        control.placeholder = placeholder;
        control.required = true;
        control.autocomplete = type === "password" ? "new-password" : "off";
        control.spellcheck = false;
        field(label, control);
        return control;
      }
      const name = input("服务名称", "text", existing?.name, 60, "用于区分不同的个人服务");
      const protocol = el("select", "ais-input");
      for (const [value, label] of Object.entries(protocols)) protocol.add(new Option(label, value));
      protocol.value = existing?.protocol || "openai";
      field("API 协议", protocol);
      const basic = el("div", "ais-basic");
      basic.append(name.parentElement, protocol.parentElement);
      form.append(basic);
      const address = input("API Base URL", "url", existing?.baseUrl, 512, "");
      const hint = el("div", "uc-muted");
      hint.id = "ais-url-help";
      address.setAttribute("aria-describedby", hint.id);
      address.after(hint);
      const password = input("API Key", "password", "", 2048, "");
      if (!existing) {
        basic.before(servicePresets(name, protocol, address, password));
        address.addEventListener("change", () => {
          if (!name.value && URL.canParse(address.value)) {
            name.value = new URL(address.value).hostname.slice(0, name.maxLength);
            name.setCustomValidity("");
          }
        });
      }
      const disclosure = "本站后端会将密钥和请求转发至所填地址。请确认地址可信。";
      const security = el("div", "uc-muted", disclosure);
      security.id = "ais-key-help";
      password.setAttribute("aria-describedby", security.id);
      password.after(security);
      const model = input("模型名称", "text", existing?.model, 160, "从列表选择或手动输入模型 ID");
      for (const input of [address, model, password]) input.autocapitalize = "none";
      const result = el("div", "ais-status");
      result.setAttribute("role", "status");
      const actions = el("div", "ais-actions");
      const cancel = button("取消", () => {
        password.value = "";
        picker.reset();
        close();
      });
      const save = el("button", "uc-button uc-button--primary", "保存服务");
      save.type = "submit";
      const picker = discovery({
        async request(path, body, requestSignal) {
          const response = await store.request(path, { method: "POST", body,
            signal: AbortSignal.any([signal, requestSignal, AbortSignal.timeout(30000)]) });
          if (!response.ok) {
            if (response.status === 0) throw new Error("连接中断，请检查网络或手动填写模型 ID。");
            if (response.status === 429) throw new Error("获取过于频繁，请稍后再试。");
            throw new Error(response.body?.message || "无法读取列表，请核对地址和密钥，或手动填写模型 ID。");
          }
          return response.body;
        },
        credentials: connection,
        selected: () => [model.value.trim()],
        choose([id]) {
          model.value = id;
          model.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
      model.parentElement.before(picker.element);
      const test = button("测试连接", async () => {
        const data = validate();
        if (!data) return;
        form.setAttribute("aria-busy", "true");
        picker.element.inert = true;
        const controls = form.querySelectorAll(":is(input, select, button):enabled");
        for (const control of controls) control.disabled = true;
        result.classList.remove("ais-error");
        result.textContent = "正在请求模型…";
        const { ok, body, status: code } = await store.request("/api/models/test", {
          method: "POST", signal: AbortSignal.any([signal, AbortSignal.timeout(65000)]), body: data
        });
        if (!form.isConnected || owner !== scope() || signal.aborted) return;
        const success = ok && body?.ok === true;
        result.classList.toggle("ais-error", !success);
        result.textContent = success ? "连接成功" : code === 401 ? "服务拒绝验证，请核对 API Key。" :
          code === 429 ? "测试过于频繁，请稍后重试。" :
          code === 0 ? "无法连接站点服务，请检查网络。" :
          "连接失败，请核对 API 地址、密钥、协议和模型。";
        form.removeAttribute("aria-busy");
        picker.element.inert = false;
        for (const control of controls) control.disabled = false;
        test.focus({ preventScroll: true });
      });
      function storedKey() {
        if (!existing || existing.protocol !== protocol.value || existing.baseUrl !== address.value.trim()) return "";
        return secret(existing);
      }
      function sync() {
        address.placeholder = protocol.value === "openai" ? "https://api.example.com/v1" : "https://api.example.com";
        const unchanged = !!storedKey();
        password.required = !unchanged;
        password.placeholder = unchanged ? "留空继续使用本次会话的密钥" : "输入服务商的 API Key";
        hint.textContent = protocol.value === "openai" ? "请使用公网 HTTPS 地址，并包含接口版本路径，例如 /v1。" :
          "请使用公网 HTTPS 地址，无需填写 /v1/messages。";
      }
      function connection() {
        if (owner !== scope() || signal.aborted || !form.isConnected) return null;
        const settings = read();
        if (existing && !settings.providers.some(p => p.id === existing.id && p.revision === existing.revision)) {
          result.classList.add("ais-error");
          result.textContent = "此服务已在其他页面修改，请取消后重新编辑。";
          return null;
        }
        sync();
        password.setCustomValidity(password.value && !/^[!-~]+$/.test(password.value.trim()) ? "请填写有效的密钥。" : "");
        if (!address.reportValidity() || !password.reportValidity()) return null;
        const url = new URL(address.value.trim());
        if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
            !(url.hostname.includes(".") || url.hostname.startsWith("[")) || /[?#\\\s]/.test(address.value.trim()) ||
            url.href.length > 512) {
          address.setCustomValidity("请填写公网 HTTPS 地址，不可包含账户信息、查询参数或片段。");
          address.reportValidity();
          return null;
        }
        return { protocol: protocol.value, apiKey: password.value.trim() || storedKey(),
          baseUrl: url.href.replace(/\/+$/, "") };
      }
      function validate() {
        for (const control of [name, model]) {
          control.setCustomValidity(control.value.trim() ? "" : "请填写此项。");
        }
        if (/\p{C}/u.test(model.value.trim())) model.setCustomValidity("请移除模型名称中的不可见字符。");
        if (!name.reportValidity()) return;
        const config = connection();
        if (!config || !model.reportValidity()) return;
        return { ...config, model: model.value.trim() };
      }
      function inputChanged(event) {
        if (picker.element.contains(event.target)) return;
        event.target.setCustomValidity("");
        result.textContent = "";
        if (event.target === address || event.target === protocol) {
          if (password.value) {
            password.value = "";
            password.setCustomValidity("");
            security.textContent = "地址或协议已变更，请确认目标服务并重新输入密钥。";
          }
        }
        if (event.target === password) security.textContent = disclosure;
        if ([address, protocol, password].includes(event.target)) picker.reset();
        sync();
      }
      form.addEventListener("input", inputChanged);
      protocol.addEventListener("change", inputChanged);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (test.disabled) return;
        const data = validate();
        if (!data) return;
        const settings = read();
        const { apiKey, ...config } = data;
        const sameConfig = existing && existing.name === name.value.trim() &&
          existing.protocol === config.protocol && existing.baseUrl === config.baseUrl && existing.model === config.model;
        const p = sameConfig ? existing : {
          ...config, name: name.value.trim(), id: existing?.id || crypto.randomUUID(), revision: crypto.randomUUID()
        };
        const current = existing && credential(existing);
        const keyRevision = current?.apiKey === apiKey && current.keyRevision ? current.keyRevision : crypto.randomUUID();
        if (!sameConfig || current?.keyRevision !== keyRevision) sessionStorage.removeItem("aipm-ai-quotes");
        sessionStorage.setItem(secretKey(p.id), JSON.stringify({
          apiKey, protocol: p.protocol, baseUrl: p.baseUrl, revision: p.revision, keyRevision
        }));
        if (existing) settings.providers = settings.providers.map(item => item.id === p.id ? p : item);
        else settings.providers.push(p);
        password.value = "";
        picker.reset();
        update(settings, "all");
        close();
        status.textContent = "已保存「" + p.name + "」，可在 AI 设置中选择。";
      });
      actions.append(test, cancel, save);
      form.append(el("div", "ais-callout",
        "密钥只保存在当前标签页。测试连接和使用模型时，包括自动高亮，服务商可能收取费用。"), result, actions);
      sync();
      editor.replaceChildren(form);
      name.focus();
    }
    showList();
    window.addEventListener("aipm-ai-change", showList, { signal });
  }

  async function render(container, route, { signal }) {
    await loading;
    if (signal.aborted) return;
    if (route === "ai") renderSettings(container, signal);
    if (route === "providers") renderProviders(container, signal);
  }
  window.AipmAI = {
    request, mount, mountHighlight, getSearch, setSearch, render, discovery, servicePresets, ready: () => initialized,
    async refresh() {
      await refresh();
      if (catalogError) throw new Error(catalogError);
    }
  };
  document.getElementById("aipm-settings-general")?.append(
    link("阅读记录与收藏 →", "/account/#history"),
    link("AI 设置与模型服务 →", "/account/#ai")
  );
  refresh();
})();
