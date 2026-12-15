(() => {
  "use strict";

  const store = window.__aipmAnnoStore;
  const auth = window.__aipmAnnoAuth;
  const features = { highlight: "智能高亮", summary: "AI 总结", assistant: "AI 助手" };
  const densities = { sparse: "精简", balanced: "适中", detailed: "详细" };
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
  function modelOptions(select, feature, quick) {
    const settings = read();
    const policy = catalog?.features[feature];
    const models = choices(feature, settings);
    const site = policy?.model || "站点默认";
    const current = selection(feature, settings);
    const name = current?.model || site;
    select.replaceChildren();
    if (feature === "default") {
      select.add(new Option("使用各功能的站点默认模型", ""));
    } else {
      const inherited = current?.personal ? "个人 · " + name : name;
      select.add(new Option(quick && !settings[feature] ? inherited : "跟随个人默认", ""));
      select.add(new Option("站点默认" + (policy?.model ? " · " + site : ""), "site"));
    }
    for (const personal of [false, true]) {
      const group = el("optgroup");
      group.label = personal ? "个人服务 · 个人付费" : "站点模型";
      for (const [id, item] of models) {
        if (!!item.personal !== personal) continue;
        const label = (quick && personal ? "个人 · " : "") + item.model + " · " + item.provider.name;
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
    if (quick) select.add(new Option("管理 AI 设置…", "manage"));
    select.value = settings[feature];
    select.title = current === undefined ? "所选模型不可用" : name + (current?.personal ? "（个人付费）" : "");
  }
  function modelPicker(feature, quick) {
    const select = el("select", quick ? "aipm-model-quick" : "ais-input");
    select.setAttribute("aria-label", (features[feature] || "个人默认") + "模型");
    modelOptions(select, feature, quick);
    select.addEventListener("change", () => {
      if (select.value === "manage") {
        modelOptions(select, feature, quick);
        location.assign("/account/#ai");
        return;
      }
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
      hint.textContent = {
        sparse: "只选全文核心",
        balanced: "加入理解核心观点的关键条件",
        detailed: "补充值得回查的数字与例外"
      }[select.value];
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
    const models = el("section", "uc-card ais-panel");
    const head = el("div", "ais-heading");
    head.append(el("div", "uc-title", "模型选择"), link("管理个人服务", "#providers"));
    models.append(head, el("div", "uc-muted", "设置自动保存在当前浏览器，只对本人有效。"));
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
    const reading = el("section", "uc-card ais-panel");
    reading.append(el("div", "uc-title", "阅读与问答"));
    const auto = options("自动智能高亮", { off: "关闭", on: "开启" }, (value) => {
      document.querySelector('#aipm-settings-general input[name="autoSmart"][value="' + value + '"]').click();
    });
    const density = options("高亮密度", densities, setDensity);
    const search = options("联网搜索", searches, setSearch);
    const related = options("自动获取拓展阅读", { off: "关闭", on: "开启" },
      (value) => update({ ...read(), related: value === "on" }, "summary"));
    reading.append(
      row("自动智能高亮", "与站点设置同步。打开文章时可能产生模型费用。", auto),
      row("高亮密度", "精简只选全文核心，适中加入关键条件，详细再补充值得回查的数字和例外。数量由内容决定。", density),
      row("联网搜索", "自动模式下，助手会根据问题决定是否查阅外部资料。", search),
      row("自动获取拓展阅读", "打开 AI 总结时，联网查找与文章相关的资料。", related)
    );
    const status = el("div", "uc-muted ais-footnote");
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
        const automatic = feature === "default" ? "各功能可单独选择模型。" :
          policy?.model ? "站点默认 · " + policy.model : "使用站点配置";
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
      active(search, settings.search);
      active(related, settings.related ? "on" : "off");
    }
    function saved() {
      sync();
      status.textContent = "已保存设置";
    }
    container.replaceChildren(issue, models, reading, status);
    window.addEventListener("aipm-ai-change", saved, { signal });
    window.addEventListener("aipm:auto-smart-change", saved, { signal });
    window.addEventListener("aipm-ai-catalog", sync, { signal });
    sync();
  }

  function renderProviders(container, signal) {
    const owner = scope();
    const header = el("section", "uc-card ais-panel");
    const heading = el("div", "ais-heading");
    const add = button("添加服务", () => edit(null), "primary");
    heading.append(el("div", "uc-title", "我的模型服务"), add);
    const note = el("div", "uc-muted", "地址和模型保存在本机。API Key 仅保存在当前标签页的会话中，退出登录时清除。");
    const billing = el("div", "ais-callout",
      "测试或使用时，本站后端会将密钥和请求内容转发到你填写的服务地址。费用由你的服务商收取，自动高亮也可能产生费用。");
    header.append(heading, note, billing);
    const editor = el("div", "ais-editor");
    const list = el("div", "ais-list");
    const status = el("div", "ais-status");
    status.setAttribute("role", "status");
    const back = link("前往 AI 设置选择模型 →", "#ai");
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
        const card = el("section", "uc-card ais-panel");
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
        card.append(title, el("div", "ais-name", p.model), el("div", "uc-muted", protocols[p.protocol]),
          el("div", "ais-address", p.baseUrl), actions);
        list.append(card);
      }
    }
    function close() {
      editor.replaceChildren();
      list.hidden = false;
      add.disabled = false;
      add.focus({ preventScroll: true });
    }
    function edit(existing) {
      const saved = existing ? secret(existing) : "";
      status.textContent = "";
      add.disabled = true;
      list.hidden = true;
      const form = el("form", "uc-card ais-panel");
      form.autocomplete = "off";
      form.append(el("div", "uc-title", existing ? "编辑个人服务" : "添加个人服务"));
      function field(label, control) {
        const wrapper = el("label", "ais-field");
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
      const address = input("API Base URL", "url", existing?.baseUrl, 512, "");
      const model = input("模型名称", "text", existing?.model, 160, "填写服务商提供的模型 ID");
      const password = input("API Key", "password", "", 2048, "");
      const hint = el("div", "uc-muted");
      const result = el("div", "ais-status");
      result.setAttribute("role", "status");
      const actions = el("div", "ais-actions");
      const cancel = button("取消", close);
      const save = el("button", "uc-button uc-button--primary", "保存服务");
      save.type = "submit";
      const test = button("测试连接", async () => {
        const data = validate();
        if (!data) return;
        form.setAttribute("aria-busy", "true");
        for (const control of form.elements) control.disabled = true;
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
        for (const control of form.elements) control.disabled = false;
        test.focus({ preventScroll: true });
      });
      function sync() {
        address.placeholder = protocol.value === "openai" ? "https://api.example.com/v1" : "https://api.example.com";
        const unchanged = saved && existing.protocol === protocol.value && existing.baseUrl === address.value.trim();
        password.required = !unchanged;
        password.placeholder = unchanged ? "留空继续使用本次会话的密钥" : "输入服务商的 API Key";
        hint.textContent = protocol.value === "openai" ? "请使用公网 HTTPS 地址，并包含接口版本路径，例如 /v1。" :
          "请使用公网 HTTPS 地址，无需填写 /v1/messages。";
      }
      function validate() {
        if (owner !== scope() || signal.aborted) return;
        const settings = read();
        if (existing && !settings.providers.some(p => p.id === existing.id && p.revision === existing.revision)) {
          result.textContent = "此服务已在其他页面修改，请取消后重新编辑。";
          return;
        }
        sync();
        for (const control of [name, model, address, password]) {
          control.setCustomValidity(control.required && !control.value.trim() ? "请填写此项。" : "");
        }
        if (password.value && !/^[!-~]+$/.test(password.value.trim())) password.setCustomValidity("请填写有效的密钥。");
        if (/\p{C}/u.test(model.value.trim())) model.setCustomValidity("请移除模型名称中的不可见字符。");
        if (!form.reportValidity()) return;
        const url = new URL(address.value.trim());
        if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
            !(url.hostname.includes(".") || url.hostname.startsWith("[")) || /[?#\\\s]/.test(address.value.trim()) ||
            url.href.length > 512) {
          address.setCustomValidity("请填写公网 HTTPS 地址，不可包含账户信息、查询参数或片段。");
          address.reportValidity();
          return;
        }
        return { protocol: protocol.value, model: model.value.trim(), apiKey: password.value.trim() || saved,
          baseUrl: url.href.replace(/\/+$/, "") };
      }
      form.addEventListener("input", (event) => {
        event.target.setCustomValidity("");
        result.textContent = "";
        sync();
      });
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
        update(settings, "all");
        close();
        status.textContent = "已保存「" + p.name + "」，可在 AI 设置中选择。";
      });
      actions.append(test, cancel, save);
      form.append(hint, result, actions);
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
    request, mount, mountHighlight, getSearch, setSearch, render, ready: () => initialized,
    async refresh() {
      await refresh();
      if (catalogError) throw new Error(catalogError);
    }
  };
  document.getElementById("aipm-settings-general")?.append(
    link("AI 设置与模型服务 →", "/account/#ai")
  );
  refresh();
})();
