(() => {
  "use strict";

  const features = {
    highlight: "智能高亮",
    summary: "AI 总结",
    assistant: "AI 助手"
  };
  const requestKinds = { ...features, test: "连接测试" };
  const protocols = {
    anthropic: "Anthropic Messages",
    openai: "OpenAI Compatible",
    jev: "Jev · TypeSafe"
  };
  const summaryViews = { brief: "快速摘要", reading: "AI 精读", mindmap: "思维导图" };
  const sources = {
    manual: "手动定价", deepseek: "DeepSeek 官方价格", openrouter: "OpenRouter 官方目录",
    newapi: "当前服务 · New API", basellm: "New API 预设来源 · BaseLLM", modelsdev: "models.dev 参考价"
  };
  const count = value => value.toLocaleString("zh-CN");
  const money = value => value > 0 && value < 0.000001 ? "< $0.000001" : value.toLocaleString("en-US", {
    style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6
  });
  const duration = ms => ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(2) + " 秒";
  const percent = (part, total) => total ? (part * 100 / total).toFixed(1) + "%" : "—";
  const localTime = iso => new Date(iso).toLocaleString("zh-CN", { hour12: false });

  function node(tag, classes, text) {
    const el = document.createElement(tag);
    if (classes) el.className = classes;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function group(classes, ...children) {
    const div = node("div", classes);
    div.append(...children);
    return div;
  }

  const title = text => node("h2", "uc-title", text);
  const hint = text => node("div", "uc-muted sa-meta", text);
  const row = (...content) => group("sa-row", ...content);
  const actions = (...content) => group("sa-actions", ...content);
  const card = (...content) => group("uc-card sa-card", ...content);
  const status = (text, tone = "") => node("span", "sa-badge " + tone, text);
  const valueText = text => node("div", "sa-value", text);
  const button = (label, action, style = "") => {
    const el = node("button", "uc-button " + style, label);
    el.type = "button";
    el.addEventListener("click", action);
    return el;
  };

  function link(label, route) {
    const el = node("a", "sa-link", label);
    el.href = "#" + route;
    return el;
  }

  function feedback() {
    const el = node("div", "sa-feedback");
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    return el;
  }

  function notify(target, message, type = "") {
    target.dataset.tone = type;
    target.textContent = message;
  }

  function input(type, value, properties = {}) {
    const el = node("input", "sa-control");
    Object.assign(el, { type, value, required: true, ...properties });
    return el;
  }

  function select(options, selected) {
    const el = node("select", "sa-control");
    for (const [value, label] of options) el.add(new Option(label, value));
    el.value = selected;
    return el;
  }

  function field(label, control, description) {
    const el = node("label", "sa-field");
    el.append(node("span", "sa-label", label), control);
    if (description) el.append(hint(description));
    return el;
  }

  function toggle(label, checked) {
    const el = node("label", "sa-toggle");
    const control = input("checkbox", "", { required: false, checked });
    el.append(control, node("span", "", label));
    return { el, control };
  }

  function serviceName(config, id) {
    return config.providers.find(p => p.id === id)?.name || id || "未配置";
  }

  function assigned(config, provider) {
    return [
      ...Object.entries(features).map(([id, label]) => ({ label, ...config.features[id] })),
      ...Object.entries(summaryViews).map(([id, label]) => ({ label, ...config.features.summary.views?.[id] })),
      { label: "智能高亮辅助评分", ...config.scorer }
    ].filter(setting => setting.providerId === provider.id);
  }

  function modelLabel(config, selection) {
    if (!selection?.model) return "未配置";
    return serviceName(config, selection.providerId) + " / " + selection.model;
  }

  function requestLabel(config, call) {
    if (call.personal) return "个人服务";
    const provider = config.providers.find(p => p.id === call.providerId);
    if (!provider && call.feature === "test") return "站点服务 · " + call.model;
    return (provider?.protocol === "jev" ? "辅助评分 · " : "") + modelLabel(config, call);
  }

  function reservationSummary(item) {
    return item.unconfirmed ? count(item.unconfirmed) + " 次用量待核对，预留 " + money(item.reservedUsd) : "";
  }

  function billingLabel(call) {
    if (call.usageStatus === "unsent") return "请求未发出";
    if (call.usageStatus === "rejected") return "服务拒收";
    if (call.usageStatus === "unknown") return call.personal ? "个人用量待核对" : "待核对，预留 " + money(call.reservedUsd);
    return call.personal ? "用户付费" : money(call.costUsd);
  }

  function overview(root, config) {
    const { usage, calls, limits } = config;
    const total = key => usage.reduce((sum, item) => sum + item[key], 0);
    const requests = total("requests");
    const metric = (label, value, detail) => group("sa-metric",
      hint(label), valueText(value), hint(detail));
    const metrics = group("sa-metrics",
      metric("请求次数", count(requests), "成功率 " + percent(total("successes"), requests)),
      metric("预估费用", money(total("costUsd")), limits.dailyBudgetUsd
        ? "每日预算 " + money(limits.dailyBudgetUsd) : "未设置每日预算"),
      metric("Token 用量", count(total("inputTokens") + total("outputTokens")),
        "输入 " + count(total("inputTokens")) + " · 输出 " + count(total("outputTokens"))),
      metric("缓存命中", count(total("cached")), "占全部请求 " + percent(total("cached"), requests)));
    const today = card(row(title("今日用量"), link("用量管理", "admin-usage")), metrics);
    if (limits.dailyBudgetUsd) {
      const used = total("costUsd") + total("reservedUsd") + config.pendingUsd;
      const meter = node("progress", "sa-budget");
      meter.max = limits.dailyBudgetUsd;
      meter.value = used;
      meter.setAttribute("aria-label", "今日预算使用进度");
      today.append(group("sa-stack", meter, row(hint("已使用及预留 " + percent(used, limits.dailyBudgetUsd)),
        hint("剩余 " + money(Math.max(limits.dailyBudgetUsd - used, 0))))));
    }
    if (config.pendingUsd) today.append(hint("进行中的请求预留 " + money(config.pendingUsd)));
    if (total("unconfirmed")) {
      today.append(hint(reservationSummary({ unconfirmed: total("unconfirmed"), reservedUsd: total("reservedUsd") })));
    }
    today.append(hint("按 UTC 自然日统计。一次操作可能产生多次请求。费用根据站点服务单价估算，个人服务由用户自行付费。"));
    root.append(today);

    const models = card(row(title("全站模型"), link("功能配置", "admin-models")));
    for (const [id, label] of Object.entries(features)) {
      const defaults = config.features[id];
      const recent = calls.find(call => call.feature === id);
      const line = group("sa-stack", node("strong", "", label), valueText("默认 · " + modelLabel(config, defaults)));
      if (id === "summary") {
        for (const [view, name] of Object.entries(summaryViews)) {
          if (defaults.views?.[view]) line.append(hint(name + " · " + modelLabel(config, defaults.views[view])));
        }
      }
      if (id === "highlight") {
        if (config.scorer) line.append(hint("辅助评分 · " + modelLabel(config, config.scorer)));
      }
      if (recent) {
        line.append(hint("最近请求 · " + requestLabel(config, recent) + " · " + localTime(recent.at)));
      }
      models.append(row(line, recent ? callStatus(recent) : status("暂无请求")));
    }
    root.append(models);

    const services = card(row(title("服务状态"), link("模型服务", "admin-providers")));
    if (!config.providers.length) services.append(hint("尚未添加站点模型服务。"));
    for (const provider of config.providers) {
      const last = calls.find(c => !c.personal && c.providerId === provider.id && !c.cached);
      const detail = group("sa-stack", node("strong", "", provider.name), hint(provider.endpoint));
      const spent = config.modelUsage.filter(s => s.providerId === provider.id)
        .reduce((sum, item) => sum + item.costUsd, 0);
      detail.append(hint("今日费用 " + money(spent) + (last
        ? " · " + requestKinds[last.feature] + " · " + last.model + " · " + localTime(last.at) : "")));
      services.append(row(detail,
        !provider.enabled ? status("已停用") : last ? callStatus(last) : status("暂无调用")));
    }
    root.append(services);
  }

  function callStatus(call) {
    if (!call.ok) return status("请求失败", "sa-bad");
    return status(call.cached ? "缓存命中" : "请求成功", "sa-good");
  }

  function usageView(root, config, save) {
    const { limits } = config;
    const budget = input("number", limits.dailyBudgetUsd, { min: 0, max: 1000000, step: "any" });
    const rate = input("number", limits.requestsPerMinute, { min: 1, max: 10000 });
    const concurrency = input("number", limits.concurrency, { min: 1, max: 256 });
    const form = node("form", "uc-card sa-card");
    form.append(title("全站使用限制"),
      group("sa-fields",
        field("每日预算（美元）", budget, "填写 0 表示不限制预算。"),
        field("每分钟请求上限", rate, "一次 AI 总结会产生 2 至 3 次模型请求。"),
        field("最大并发请求数", concurrency)));
    bindSubmit(form, "保存使用限制", () => save({ limits: {
      dailyBudgetUsd: budget.valueAsNumber, requestsPerMinute: rate.valueAsNumber,
      concurrency: concurrency.valueAsNumber
    } }));
    root.append(form);

    const usage = card(title("今日功能用量"),
      hint("按 UTC 自然日统计。用量记录不完整时，预留金额占用当日预算，和已知费用分开显示。请与服务商账单核对。"));
    if (config.pendingUsd) usage.append(hint("进行中的请求预留 " + money(config.pendingUsd)));
    for (const item of config.usage) {
      const detail = group("sa-usage", row(node("strong", "", requestKinds[item.feature]), valueText(money(item.costUsd))),
        group("sa-stat-list",
          hint("请求 " + count(item.requests) + " 次"),
          hint("成功率 " + percent(item.successes, item.requests)),
          hint("缓存命中率 " + percent(item.cached, item.requests)),
          hint("输入 Token " + count(item.inputTokens)),
          hint("输出 Token " + count(item.outputTokens)),
          hint("平均耗时 " + (item.requests ? duration(item.avgDurationMs) : "—")),
          hint("首个 Token " + (item.avgFirstTokenMs != null ? duration(item.avgFirstTokenMs) : "—"))));
      if (item.unconfirmed) detail.append(hint(reservationSummary(item)));
      usage.append(detail);
    }
    if (!config.usage.length) usage.append(hint("今天还没有请求。"));
    root.append(usage);

    const modelUsage = card(title("今日站点模型用量"));
    for (const item of config.modelUsage) {
      const detail = group("sa-stack",
        node("strong", "", serviceName(config, item.providerId) + " / " + item.model),
        hint("请求 " + count(item.requests) + " 次 · 成功率 " + percent(item.successes, item.requests)),
        hint("输入 " + count(item.inputTokens) + " · 输出 " + count(item.outputTokens) + " Token"));
      if (item.unconfirmed) detail.append(hint(reservationSummary(item)));
      modelUsage.append(row(detail, valueText(money(item.costUsd))));
    }
    if (!config.modelUsage.length) modelUsage.append(hint("今天尚未使用站点模型。"));
    root.append(modelUsage);

    const filter = select([["", "全部请求"], ...Object.entries(requestKinds)], "");
    filter.setAttribute("aria-label", "按类型筛选请求");
    const failures = toggle("仅查看失败", false);
    const list = group("sa-list");
    const renderCalls = () => {
      const calls = config.calls.filter(c => (!filter.value || c.feature === filter.value) &&
        (!failures.control.checked || !c.ok));
      list.replaceChildren(...calls.map(c => {
        const details = group("sa-stack",
          node("strong", "", requestKinds[c.feature] + " · " + requestLabel(config, c)),
          hint(localTime(c.at) + " · " + duration(c.durationMs) + " · " + billingLabel(c)));
        if (c.usageStatus !== "unknown" || c.inputTokens || c.outputTokens) {
          details.append(hint((c.usageStatus === "unknown" ? "已返回部分用量 · " : "") +
            "输入 " + count(c.inputTokens) + " · 输出 " + count(c.outputTokens) + " Token"));
        }
        if (c.errorCode) details.append(hint("错误代码 " + c.errorCode));
        return row(details, callStatus(c));
      }));
      if (!calls.length) list.append(hint("没有符合条件的记录。"));
    };
    filter.addEventListener("change", renderCalls);
    failures.control.addEventListener("change", renderCalls);
    renderCalls();
    root.append(card(row(title("最近请求"), actions(filter, failures.el)), hint("显示最近 100 条请求，时间按当前设备的时区显示。"), list));
  }

  function logView(root, config) {
    const list = group("sa-list");
    for (const item of config.logs) {
      list.append(row(group("sa-stack", node("strong", "", item.action), hint(item.actor + " · 配置版本 " + item.version)),
        node("time", "uc-muted sa-meta", localTime(item.at))));
    }
    if (!config.logs.length) list.append(hint("尚无管理操作记录。"));
    root.append(card(title("站点配置变更"), hint("显示最近 100 次变更，时间按当前设备的时区显示。"), list));
  }

  function bindSubmit(form, label, submit, extraButtons = []) {
    const save = node("button", "uc-button uc-button--primary", label);
    save.type = "submit";
    const note = feedback();
    form.append(note, actions(...extraButtons, save));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      notify(note, "正在保存…");
      try {
        await submit();
      } catch (error) {
        notify(note, error.message, "error");
      } finally {
        save.disabled = false;
      }
    });
  }

  function modelView(root, config, save) {
    const form = node("form", "uc-card sa-card");
    const choices = config.providers
      .filter(provider => provider.enabled && provider.protocol !== "jev")
      .flatMap(provider => provider.models.map(model => ({
        providerId: provider.id, label: provider.name + " / " + model, model
      })));
    form.append(row(title("全站默认模型"), link("管理模型服务", "admin-providers")),
      hint("默认模型用于没有个人选择的请求。站点模型选择与个人 API 可分别授权。"));
    if (!choices.length) form.append(hint("请先添加并启用支持文本生成的模型服务。"));
    function modelPicker(current, emptyLabel, entries = choices) {
      const options = entries.map((choice, index) => [String(index), choice.label]);
      options.unshift(["", emptyLabel]);
      const index = current ? entries.findIndex(c => c.providerId === current.providerId && c.model === current.model) : -1;
      return select(options, index < 0 ? "" : String(index));
    }
    const controls = {};
    const overrides = {};
    const scorers = config.providers.filter(p => p.enabled && p.protocol === "jev")
      .flatMap(p => p.models.map(model => ({ providerId: p.id, label: p.name + " / " + model, model })));
    const scorer = modelPicker(config.scorer, "关闭辅助评分", scorers);
    for (const [id, label] of Object.entries(features)) {
      const current = config.features[id];
      const model = modelPicker(current, "未配置");
      const selection = toggle("允许选择站点模型", current.allowSelection);
      const personal = toggle("允许使用个人 API", current.allowPersonal);
      controls[id] = { model, selection, personal };
      const rule = group("sa-rule", field(label, model), actions(selection.el, personal.el));
      rule.setAttribute("role", "group");
      rule.setAttribute("aria-label", label);
      if (id === "summary") {
        const fields = group("sa-fields");
        for (const [key, viewLabel] of Object.entries(summaryViews)) {
          const picker = modelPicker(current.views?.[key], "沿用 AI 总结");
          fields.append(field(viewLabel, picker));
          overrides[key] = picker;
        }
        rule.append(group("sa-overrides", fields,
          hint("各视图可单独指定默认模型。用户选择 AI 总结模型后，三个视图统一使用用户的选择。")));
      }
      if (id === "highlight") {
        rule.append(field("Jev 辅助评分", scorer), link("管理 Jev 服务", "admin-providers"));
      }
      form.append(rule);
    }
    bindSubmit(form, "保存全站默认模型", () => {
      const next = {};
      for (const [id, control] of Object.entries(controls)) {
        const choice = choices[control.model.value];
        next[id] = {
          providerId: choice?.providerId || "",
          model: choice?.model || "",
          allowSelection: control.selection.control.checked,
          allowPersonal: control.personal.control.checked
        };
      }
      next.summary.views = {};
      for (const [view, control] of Object.entries(overrides)) {
        const choice = choices[control.value];
        if (choice) next.summary.views[view] = { providerId: choice.providerId, model: choice.model };
      }
      if (Object.keys(next.summary.views).length && !next.summary.providerId) {
        throw new Error("请先为 AI 总结选择默认模型。");
      }
      const selected = scorers[scorer.value];
      return save({ features: next, scorer: selected ? { providerId: selected.providerId, model: selected.model } : null });
    });
    root.append(form);
  }

  function connectionTest(scope, getRequest, request) {
    const note = feedback();
    const clear = () => notify(note, "");
    scope.addEventListener("input", clear);
    scope.addEventListener("change", clear);
    const test = button("测试连接", async () => {
      const body = getRequest();
      if (!body) return;
      const controls = scope.querySelectorAll(":is(input, textarea, select, button):enabled");
      for (const control of controls) control.disabled = true;
      notify(note, "正在连接…");
      try {
        await request("/api/models/test", body);
        notify(note, body.model + " 连接成功。", "success");
      } catch (error) {
        notify(note, error.message, "error");
      } finally {
        for (const control of controls) control.disabled = false;
      }
    });
    return { test, note };
  }

  function priceSummary(price) {
    return ["输入 " + money(price.inputCostPerMtok), "输出 " + money(price.outputCostPerMtok),
      price.cacheReadCostPerMtok != null && "缓存读取 " + money(price.cacheReadCostPerMtok),
      price.cacheWriteCostPerMtok != null && "缓存写入 " + money(price.cacheWriteCostPerMtok)]
      .filter(Boolean).join(" · ");
  }

  function matchLabel(rate) {
    return [rate.vendor, rate.sourceModel !== rate.model && rate.sourceModel].filter(Boolean).join(" / ");
  }

  function priceEditor({ provider, baseUrl, request, getModels, protocol, inputPrice, outputPrice }) {
    const source = select(Object.entries(sources), provider?.priceSync?.source || "manual");
    const vendor = select([["", "按模型自动识别"]], "");
    const vendors = field("参考厂商", vendor);
    const note = feedback();
    const preview = button("预览价格", () => updatePrices());
    const rows = group("sa-price-list");
    const info = hint("");
    const selection = group("sa-fields", field("价格来源", source), vendors);
    const box = group("sa-price-editor", row(title("模型定价"), preview), selection, info, note, rows);
    const edits = new Map();
    let book = provider?.priceBook;
    let selectedSource = !!provider;
    let serial = 0;
    const catalogs = new Map();
    const hasVendors = () => source.value === "modelsdev" || source.value === "basellm";
    const knownVendors = new Set(["https://api.openai.com", "https://api.anthropic.com",
      "https://api.moonshot.ai", "https://api.moonshot.cn"]);
    const origin = () => URL.canParse(baseUrl.value) ? new URL(baseUrl.value).origin : "";
    let vendorSource = provider?.priceSync?.source;
    if (provider?.priceSync?.vendor) {
      const id = provider.priceSync.vendor;
      vendor.add(new Option(id, id, true, true));
    }

    function priceSync() {
      if (source.value === "manual") return undefined;
      if (hasVendors() && vendor.value) {
        return { source: source.value, vendor: vendor.value };
      }
      return { source: source.value };
    }

    function price(id) {
      return book?.rates.find(entry => entry.model === id);
    }

    function priceInput(label, value, optional = false) {
      const control = input("number", value ?? "", {
        required: !optional, step: "any", min: 0, max: 1000000, placeholder: optional ? "同输入单价" : ""
      });
      return { control, element: field(label, control) };
    }

    function editPrice(item) {
      const inputs = {
        inputCostPerMtok: priceInput("输入单价", item.inputCostPerMtok),
        outputCostPerMtok: priceInput("输出单价", item.outputCostPerMtok),
        cacheReadCostPerMtok: priceInput("缓存读取", item.cacheReadCostPerMtok, true),
        cacheWriteCostPerMtok: priceInput("缓存写入", item.cacheWriteCostPerMtok, true)
      };
      edits.set(item.model, { inputs, form: group("sa-fields sa-price-fields",
        ...Object.values(inputs).map(entry => entry.element)) });
    }

    function override(model) {
      const fields = edits.get(model)?.inputs;
      if (!fields) return null;
      const values = { model };
      for (const [key, entry] of Object.entries(fields)) {
        if (entry.control.value !== "") values[key] = entry.control.valueAsNumber;
      }
      return values;
    }
    for (const item of provider?.manualPrices ?? []) editPrice(item);

    function ratesFor(model) {
      const current = book?.effectivePrices?.find(rate => rate.model === model) ||
        (book === provider?.priceBook && provider?.effectivePrices?.find(rate =>
          rate.model === model && !provider.manualPrices?.some(entry => entry.model === model)));
      return override(model) || (price(model) && (current || price(model))) ||
        { inputCostPerMtok: inputPrice.valueAsNumber, outputCostPerMtok: outputPrice.valueAsNumber };
    }

    function renderRows() {
      rows.replaceChildren();
      if (box.hidden) return;
      for (const id of getModels().slice(0, 100)) {
        const edit = edits.get(id);
        const match = price(id);
        const tag = edit ? "手动" : match ? ["已匹配", matchLabel(match)].filter(Boolean).join(" · ")
          : book ? "未匹配 · 使用服务单价" : source.value === "manual" ? "使用服务单价" : "等待预览";
        const line = group("sa-price-row");
        const action = button(edit ? "恢复默认" : "单独定价", () => {
          if (edit) edits.delete(id);
          else editPrice({ ...ratesFor(id), model: id });
          renderRows();
          edits.get(id)?.inputs.inputCostPerMtok.control.focus({ preventScroll: true });
        });
        line.append(row(group("sa-stack", node("strong", "", id), hint(tag)), action));
        if (edit) line.append(edit.form);
        else if (match || book || source.value === "manual") {
          const rate = ratesFor(id);
          if (!match && book && !rate.inputCostPerMtok && !rate.outputCostPerMtok) {
            line.append(node("span", "uc-error", "未获取到报价。当前服务按零费用统计，请核对或单独定价。"));
          } else line.append(valueText(priceSummary(rate)));
          if (match?.tiers?.length) {
            const details = node("details", "sa-price-tiers");
            details.append(node("summary", "", "分时或分级单价"));
            details.append(hint("基础单价 · " + priceSummary(match)));
            for (const tier of match.tiers) {
              const clock = n => String(Math.floor(n / 100)).padStart(2, "0") + ":" + String(n % 100).padStart(2, "0");
              const label = [
                tier.days?.map(day => ({ monday: "周一", tuesday: "周二", wednesday: "周三", thursday: "周四",
                  friday: "周五", saturday: "周六", sunday: "周日" })[day]).join("、"),
                tier.start != null && clock(tier.start) + "–" + clock(tier.end) + " UTC",
                tier.excludeChineseHolidays && "中国法定节假日除外",
                tier.minTokens != null && "输入达到 " + count(tier.minTokens) + " Token"
              ].filter(Boolean).join(" · ");
              details.append(hint(label + " · " + priceSummary(tier)));
            }
            line.append(details);
          }
        }
        rows.append(line);
      }
    }

    function reset() {
      serial++;
      preview.disabled = false;
      book = undefined;
      notify(note, "");
      renderRows();
    }

    async function updatePrices() {
      if (box.hidden || source.value === "manual") return;
      if (!getModels().length || !baseUrl.reportValidity()) {
        notify(note, "请填写 API 地址并添加模型。", "error");
        return;
      }
      const attempt = ++serial;
      preview.disabled = true;
      notify(note, "正在读取价格…");
      try {
        const response = await request("/api/admin/prices", {
          baseUrl: baseUrl.value.trim(), protocol: protocol.value, priceSync: priceSync(), models: getModels()
        });
        if (attempt !== serial) return;
        book = response;
        renderRows();
        notify(note, localTime(book.updatedAt) + " · 匹配 " + book.rates.length + " 个模型" +
          (book.missing.length ? "，未匹配 " + book.missing.length + " 个。" : "。"),
          book.rates.length ? "success" : "error");
      } catch (error) {
        if (attempt === serial) notify(note, error.message, "error");
      } finally {
        if (attempt === serial) preview.disabled = false;
      }
    }

    async function syncMode() {
      preview.hidden = source.value === "manual";
      vendors.hidden = !hasVendors();
      info.textContent = ({
        manual: "各模型沿用服务单价，也可以单独定价。",
        deepseek: "从 DeepSeek 官网同步分时和缓存价格。高峰时段按工作日及法定节假日计算。",
        openrouter: "按完整模型 ID 或唯一的模型名称匹配 OpenRouter 目录。",
        newapi: "使用当前渠道的 Token 倍率或分级单价。分组折扣请单独定价。",
        basellm: "使用 New API 官方预设同源的 BaseLLM 厂商目录，按目录汇率折算成美元。",
        modelsdev: "按模型自动识别厂商。参考单价请与服务商账单核对。"
      })[source.value];
      if (!preview.hidden) info.textContent += " 每天自动同步，单独定价的模型保持不变。";
      renderRows();
      if (vendors.hidden || box.hidden) return;
      const key = source.value;
      if (vendorSource !== key) {
        vendor.replaceChildren(new Option("按模型自动识别", ""));
        vendorSource = key;
      }
      if (catalogs.has(key) && vendor.options.length > 1) return;
      try {
        if (!catalogs.has(key)) catalogs.set(key, request("/api/admin/prices/vendors?source=" + key));
        const result = await catalogs.get(key);
        if (source.value !== key) return;
        const current = vendor.value;
        vendor.replaceChildren(new Option("按模型自动识别", ""), ...result.vendors.map(v => new Option(v.name, v.id)));
        if (current && !result.vendors.some(v => v.id === current)) vendor.add(new Option(current, current));
        vendor.value = current;
      } catch (error) {
        catalogs.delete(key);
        if (source.value === key) notify(note, error.message, "error");
      }
    }
    function serviceChanged() {
      if (!selectedSource) {
        source.value = origin() === "https://api.deepseek.com" ? "deepseek"
          : origin() === "https://api.nvc.ac" ? "newapi"
          : origin() === "https://openrouter.ai" ? "openrouter" : knownVendors.has(origin()) ? "basellm" : "manual";
      }
      reset();
      syncMode();
    }
    source.addEventListener("change", () => {
      selectedSource = true;
      reset();
      syncMode();
      if (getModels().length && baseUrl.checkValidity()) updatePrices();
    });
    vendor.addEventListener("change", () => {
      selectedSource = true;
      reset();
      if (getModels().length && baseUrl.checkValidity()) updatePrices();
    });
    inputPrice.addEventListener("change", renderRows);
    outputPrice.addEventListener("change", renderRows);
    syncMode();
    return {
      box, serviceChanged, reset, updatePrices, ratesFor, source,
      settings() {
        if (box.hidden) return {};
        const manualPrices = getModels().map(override).filter(Boolean);
        return { priceSync: priceSync(), manualPrices };
      }
    };
  }

  function serviceEditor(root, config, provider, request, save, cancel, action) {
    const id = provider?.id || crypto.randomUUID();
    const form = node("form", "uc-card sa-card");
    form.autocomplete = "off";
    const name = input("text", provider?.name || "", { maxLength: 80, pattern: ".*\\S.*" });
    const baseUrl = input("url", provider?.baseUrl || "", {
      maxLength: 512, placeholder: "https://…", spellcheck: false, pattern: "https://.+"
    });
    const protocol = select(Object.entries(protocols), provider?.protocol || "anthropic");
    const apiKey = input("password", "", {
      maxLength: 2048, autocomplete: "new-password", spellcheck: false, pattern: ".*\\S.*",
      placeholder: provider ? "留空保留当前密钥" : "输入服务商提供的密钥"
    });
    const enabled = toggle("启用服务", provider?.enabled ?? true);
    const autoDiscover = toggle("每天检查可用模型", provider?.autoDiscover ?? !provider);
    const schedule = group("sa-stack", autoDiscover.el, hint("只读取模型目录。加入清单并保存后，读者才可以选择新增模型。"));
    const models = node("textarea", "sa-control");
    Object.assign(models, {
      required: true, rows: 3, value: provider?.models.join("\n") || "", spellcheck: false
    });
    const inputPrice = input("number", provider?.inputCostPerMtok ?? 0, { min: 0, max: 1000000, step: "any" });
    const outputPrice = input("number", provider?.outputCostPerMtok ?? 0, { min: 0, max: 1000000, step: "any" });
    const timeout = input("number", provider?.timeoutMs ?? 60000, { min: 1000, max: 180000 });
    const testModel = select([], "");
    const modelHelp = hint("");
    const getModels = () => [...new Set(models.value.split("\n").map(s => s.trim()).filter(Boolean))];
    const prices = priceEditor({ provider, baseUrl, request, getModels, protocol, inputPrice, outputPrice });
    const discovery = window.AipmAI.discovery({
      request, multiple: true, selected: getModels,
      credentials() {
        if (!baseUrl.reportValidity() || !apiKey.reportValidity()) return null;
        if (!apiKey.value.trim()) return { providerId: id };
        return { protocol: protocol.value, baseUrl: baseUrl.value.trim(), apiKey: apiKey.value.trim() };
      },
      choose(ids) {
        const next = [...new Set([...getModels(), ...ids])];
        if (next.length > 100) throw new Error("一个服务最多保存 100 个模型，请减少选择。");
        models.value = next.join("\n");
        models.dispatchEvent(new Event("input", { bubbles: true }));
        prices.updatePrices();
      }
    });
    const publicQuery = () => ({ publicPricing: true, protocol: protocol.value, baseUrl: baseUrl.value.trim() });
    const browse = button("查看公开目录", () => {
      if (baseUrl.reportValidity()) discovery.load(publicQuery());
    });
    const syncBrowse = () => { browse.hidden = prices.source.value !== "newapi"; };
    prices.source.addEventListener("change", syncBrowse);
    syncBrowse();
    discovery.header.append(browse);
    const syncModels = () => {
      const next = getModels();
      const previous = testModel.value;
      models.setCustomValidity(next.length < 1 || next.length > 100 || next.some(m => m.length > 160)
        ? "请填写 1 至 100 个模型，每个模型名称最多 160 个字符。" : "");
      testModel.replaceChildren(...next.map(id => new Option(id, id)));
      if (next.includes(previous)) testModel.value = previous;
    };
    const syncKey = () => {
      apiKey.required = !provider || provider.baseUrl !== baseUrl.value.trim() || provider.protocol !== protocol.value;
      if (provider) apiKey.placeholder = apiKey.required ? "地址或协议变更后需要重新填写密钥" : "留空保留当前密钥";
    };
    models.addEventListener("input", () => {
      syncModels();
      prices.reset();
    });
    models.addEventListener("change", () => {
      if (getModels().length && baseUrl.checkValidity()) prices.updatePrices();
    });
    const targetChanged = () => {
      apiKey.value = "";
      syncKey();
      discovery.reset();
      prices.serviceChanged();
      syncBrowse();
    };
    baseUrl.addEventListener("input", targetChanged);
    protocol.addEventListener("change", targetChanged);
    apiKey.addEventListener("input", discovery.reset);
    baseUrl.addEventListener("change", () => {
      if (!name.value && URL.canParse(baseUrl.value)) name.value = new URL(baseUrl.value).hostname;
    });
    syncModels();
    syncKey();
    const keyField = field("API Key", apiKey, provider
      ? "当前密钥 " + provider.keyHint + "。地址或协议变更后需要重新填写密钥。"
      : "密钥将发送到站点后端保存，请确认服务地址可信。");
    const { test, note } = connectionTest(form, () => {
      if (!form.reportValidity()) return null;
      const model = testModel.value;
      const costs = prices.ratesFor(model);
      const draft = {
        billing: "site", providerId: id, model, timeoutMs: timeout.valueAsNumber,
        inputCostPerMtok: costs.inputCostPerMtok, outputCostPerMtok: costs.outputCostPerMtok,
        cacheReadCostPerMtok: costs.cacheReadCostPerMtok, cacheWriteCostPerMtok: costs.cacheWriteCostPerMtok
      };
      if (apiKey.value.trim()) {
        return { ...draft, protocol: protocol.value, baseUrl: baseUrl.value.trim(), apiKey: apiKey.value.trim() };
      }
      if (!provider?.models.includes(model)) {
        notify(note, "请提供密钥，或保存新模型后测试。", "error");
        return null;
      }
      return draft;
    }, request);
    const testArea = group("sa-test", field("测试模型", testModel), test);
    const testHelp = hint("测试连接会发送实际请求。本站按表单中的单价预留预算，并根据服务返回的用量记录费用。");
    function syncProtocol() {
      const scorer = protocol.value === "jev";
      modelHelp.textContent = scorer
        ? "每行填写一个 Jev 模型 ID。保存后可在功能配置中选择智能高亮的辅助评分模型。"
        : "每行填写一个完整的模型 ID。";
      baseUrl.placeholder = scorer ? "https://api.typesafe.ai" : "https://…";
    }
    protocol.addEventListener("change", syncProtocol);
    syncProtocol();
    form.append(row(title(provider ? "编辑模型服务" : "添加模型服务"), enabled.el));
    if (!provider) form.append(window.AipmAI.servicePresets(name, protocol, baseUrl, apiKey, url => {
      if (url === "https://api.nvc.ac") discovery.load(publicQuery());
    }));
    form.append(
      group("sa-fields", field("服务名称", name), field("API 协议", protocol)),
      field("API Base URL", baseUrl), keyField, schedule, discovery.element, group("sa-stack", field("模型名称", models), modelHelp),
      group("sa-fields", field("未匹配时的输入单价", inputPrice), field("未匹配时的输出单价", outputPrice), field("超时时间（毫秒）", timeout)),
      hint("美元 / 百万 Token。各模型的实际单价见下方列表。"),
      prices.box,
      testArea, note, testHelp);
    bindSubmit(form, "保存模型服务", () => {
      const updated = {
        id, name: name.value.trim(), protocol: protocol.value, baseUrl: baseUrl.value.trim(),
        models: getModels(), enabled: enabled.control.checked,
        autoDiscover: autoDiscover.control.checked,
        ...prices.settings(),
        inputCostPerMtok: inputPrice.valueAsNumber, outputCostPerMtok: outputPrice.valueAsNumber,
        timeoutMs: timeout.valueAsNumber
      };
      if (apiKey.value.trim()) updated.apiKey = apiKey.value.trim();
      if (provider) {
        const blocked = assigned(config, provider).filter(rule =>
          !updated.enabled || (updated.protocol === "jev") !== (provider.protocol === "jev") || !updated.models.includes(rule.model));
        if (blocked.length) throw new Error("请先在功能配置中更改" + blocked.map(rule => rule.label).join("、") + "的默认模型。");
      }
      const providers = provider ? config.providers.map(item => item.id === id ? updated : item)
        : [...config.providers, updated];
      return save({ providers });
    }, [button("取消", cancel)]);
    root.replaceChildren(form);
    name.focus();
    if (action === "discover") discovery.load();
    else if (action === "pricing") {
      prices.source.value = "newapi";
      prices.source.dispatchEvent(new Event("change", { bubbles: true }));
      prices.box.scrollIntoView({ block: "nearest" });
    }
    else if (provider?.autoDiscover && provider.enabled) discovery.prefetch();
  }

  function providersView(root, config, save, request, reload) {
    const edit = (provider, action) => serviceEditor(root, config, provider, request, save, () => {
      root.replaceChildren();
      providersView(root, config, save, request, reload);
      root.querySelector("button").focus();
    }, action);
    root.append(row(hint("测试连接将向对应服务发送请求，可能产生费用。"),
      button("添加模型服务", () => edit(), "uc-button--primary")));
    if (!config.providers.length) root.append(card(title("尚未添加模型服务"),
      hint("添加模型服务后，请在功能配置中分配默认模型。")));
    for (const provider of config.providers) {
      const usages = assigned(config, provider);
      const entry = card(row(title(provider.name), status(provider.enabled ? "已启用" : "已停用",
        provider.enabled ? "sa-good" : "")), group("sa-stack",
        hint(protocols[provider.protocol] + " · 实际请求地址"), valueText(provider.endpoint),
        hint("API Base URL " + provider.baseUrl),
        hint("API Key " + provider.keyHint + " · 超时 " + duration(provider.timeoutMs))),
        hint("美元 / 百万 Token · " + sources[provider.priceSync?.source || "manual"] +
          (provider.priceSync?.vendor ? " / " + provider.priceSync.vendor : "")));
      if (provider.priceSync) {
        const note = feedback();
        const refresh = button("同步价格", async () => {
          refresh.disabled = true;
          notify(note, "正在同步单价…");
          try {
            await request("/api/admin/prices", { providerId: provider.id });
            await reload();
          } catch (error) {
            notify(note, error.message, "error");
          } finally {
            refresh.disabled = false;
          }
        });
        const date = provider.priceBook?.updatedAt;
        entry.append(row(hint(date ? "最近同步 " + localTime(date) + " · 每天更新" : "等待同步"), refresh), note);
        if (provider.priceError) notify(note, provider.priceError, "error");
      }
      const priceList = group("sa-price-list");
      for (const cost of provider.effectivePrices) {
        const manual = provider.manualPrices?.some(p => p.model === cost.model);
        const rate = provider.priceBook?.rates.find(p => p.model === cost.model);
        const label = manual ? "单独定价" : rate ? [rate.tiers?.length ? "分时或分级" : "已同步", matchLabel(rate)]
          .filter(Boolean).join(" · ") : provider.priceBook ? "未匹配 · 服务单价" : "服务单价";
        const unpriced = provider.priceSync && !manual && !rate && !cost.inputCostPerMtok && !cost.outputCostPerMtok;
        priceList.append(group("sa-price-row", row(node("strong", "", cost.model), status(label)),
          unpriced ? node("span", "uc-error", "尚无报价，当前按零费用统计。") : hint(priceSummary(cost))));
      }
      entry.append(priceList);
      entry.setAttribute("role", "group");
      entry.setAttribute("aria-label", provider.name);
      if (provider.autoDiscover && provider.enabled) {
        const check = provider.catalogStatus;
        const info = group("sa-catalog");
        if (!check) info.append(hint("正在获取模型目录，刷新数据可查看检查结果。"));
        else {
          info.append(hint("模型目录 · " + localTime(check.checkedAt)));
          if (check.error) info.append(node("span", "uc-error", check.error));
          else {
            info.append(valueText("可用 " + count(check.count) + " 个 · " + count(check.additional) + " 个尚未添加"));
            if (check.missing.length) info.append(node("span", "uc-error", "目录未列出 " + check.missing.join("、") + "，请核对后再调整。"));
          }
        }
        entry.append(info);
      }
      if (usages.length) entry.append(row(hint("默认用于 " + usages.map(rule => rule.label).join("、")),
        link("更改默认模型", "admin-models")));
      if (provider.protocol === "jev") {
        if (!usages.length && provider.enabled) entry.append(link("选择辅助评分模型", "admin-models"));
      }
      const commands = actions();
      const model = select(provider.models.map(id => [id, id]), provider.models[0]);
      model.setAttribute("aria-label", provider.name + " 测试模型");
      const { test, note } = connectionTest(entry, () => ({
        providerId: provider.id, model: model.value, timeoutMs: provider.timeoutMs
      }), request);
      if (provider.models.length > 1) commands.append(model);
      commands.append(test, button("获取模型", () => edit(provider, "discover")));
      if (provider.priceSync?.source !== "newapi" && new URL(provider.baseUrl).origin === "https://api.nvc.ac") {
        commands.append(button("预览渠道价格", () => edit(provider, "pricing")));
      }
      commands.append(button("编辑", () => edit(provider)));
      entry.append(note);
      if (!usages.length) {
        const remove = button("移除", async () => {
          if (!window.confirm("确认从全站移除模型服务「" + provider.name + "」及对应密钥？")) return;
          remove.disabled = true;
          try {
            await save({ providers: config.providers.filter(p => p.id !== provider.id) });
          } catch (error) {
            notify(note, error.message, "error");
          } finally {
            remove.disabled = false;
          }
        }, "uc-button--danger");
        commands.append(remove);
      }
      entry.append(commands);
      root.append(entry);
    }
  }

  const views = {
    admin: overview,
    "admin-providers": providersView,
    "admin-models": modelView,
    "admin-usage": usageView,
    "admin-logs": logView
  };

  async function render(container, route, { auth, store, signal }) {
    const token = auth.token();
    if (!token || !auth.isAdmin()) {
      container.replaceChildren(hint("此页面仅供站点管理员使用。"));
      return;
    }
    const root = group("sa-admin rr-block");
    const body = group("sa-body");
    const note = feedback();
    const refresh = button("刷新数据", () => load());
    const timestamp = hint("");
    root.append(row(timestamp, refresh), note, body);
    container.replaceChildren(root);
    const current = () => !signal.aborted && root.isConnected && auth.token() === token && auth.isAdmin();

    async function request(path, payload, cancel) {
      if (!current()) throw new Error("请确认登录状态。");
      const options = { token, signal: cancel ? AbortSignal.any([signal, cancel]) : signal };
      const response = await store.request(path,
        payload ? { ...options, body: payload, method: "POST" } : options);
      if (!current()) throw new Error("页面或登录状态已变更。");
      if (response.status === 401) {
        auth.forget();
        throw new Error("登录已过期，请重新登录。");
      }
      if (response.status === 403) {
        body.replaceChildren();
        notify(note, "此操作需要管理员权限。", "error");
        throw new Error(note.textContent);
      }
      if (response.status === 409) throw new Error("配置已更新，请刷新数据后重新编辑。");
      if (!response.ok || !response.body) {
        throw new Error(response.body?.message || "站点服务暂时不可用，请稍后重试。");
      }
      return response.body;
    }

    const path = "/api/admin/config";
    function display(config) {
      const save = async changes => {
        refresh.disabled = true;
        body.inert = true;
        try {
          const { version, providers, features, limits, scorer } = config;
          const next = { version, providers, features, limits, scorer, ...changes };
          next.providers = next.providers.map(({ priceBook, priceError, effectivePrices, endpoint, keyHint, catalogStatus, ...data }) => data);
          const result = await request(path, next);
          display(result);
          notify(note, "站点配置已保存。", "success");
          note.scrollIntoView({ block: "nearest" });
          window.AipmAI.refresh().catch(() => {
            if (current()) notify(note, "站点配置已保存，个人模型列表更新失败。请刷新页面。", "error");
          });
        } finally {
          body.inert = false;
          refresh.disabled = false;
        }
      };
      body.replaceChildren();
      timestamp.textContent = "配置版本 " + config.version + " · 读取于 " + new Date().toLocaleTimeString("zh-CN");
      views[route](body, config, save, request, load);
    }
    async function load() {
      refresh.disabled = true;
      body.inert = true;
      notify(note, "正在读取站点配置…");
      try {
        display(await request(path));
        notify(note, "");
      } catch (error) {
        if (current()) notify(note, error.message, "error");
      } finally {
        body.inert = false;
        refresh.disabled = false;
      }
    }
    await load();
  }

  window.AipmAdmin = { render };
})();
