/*
  AI-PM 文档问答 Agent 助手(chat-widget.js,2026-09-20)

  形态:右下角扁平胶囊按钮(图标 + 「询问助手」引导语)。按住可拖拽(有互动感),
  松手弹回右下角原位 —— 拖拽只改手感,不改入口的位置与样式。点开后按视口宽度分三态:
  - 桌面停靠(≥1200px):面板 fixed 贴视口右侧(320–420px),整个 MkDocs 页面
    (页头 + 左侧 nav + 正文 + TOC)整体保留并收窄 —— 页面与面板是两个独立的
    布局区域、两个独立滚动容器;TOC 不再被替换或隐藏
  - 平板浮层(768–1199px):面板浮在页面之上 + 遮罩(页面不收窄,不被完全覆盖)
  - 移动抽屉(<768px):三段式底部抽屉,停靠点 peek(页面优先,高度贴合
    手柄+标题+输入条,约 140px)/
    half(半开,55vh)/ expanded(近全屏,顶部留 --aipm-chat-top-gap 间隙);
    拖拽吸附、点手柄/头部切换、遮罩点击、系统返回、软键盘适配。
    peek 只露手柄 + 标题 + 输入条(不展示历史消息、不显示清屏);peek 与 half 的
    输入框是单行窄条 [输入……][附件][发送](两个按钮都靠右),第三段仍是卡片式输入区

  工程契约:
  - FAB / 遮罩 / 面板都 append 到 document.body 顶层(与 [data-md-toggle] 复选框
    同级),不在 [data-md-component=container] 内:instant 导航换页整体替换
    container 时三者都不受影响,对话状态(消息、滚动、流式)原样存活,无需观察器
    重挂;桌面收窄靠 html.aipm-chat-open.aipm-chat-mode--dock 给 .md-container 加
    margin-right(CSS 规则跟随新容器自动生效)
  - 形态与停靠点写在 <html>/面板 dataset 上:CSS 只读状态、JS 只写状态,几何全部
    交给 CSS(margin-right / 三段高度变量),JS 不做逐帧测量对齐
  - 三段高度由 metrics() 依 window.innerHeight / visualViewport 写入
    --aipm-chat-sheet-*;软键盘抬起时 near-full 高度随可视区收缩,输入框不被遮挡
  - peek 高度按内容实测(量具类 .is-peek-measure 只借 peek 的几何):测高期间
    不改写 data-snap、不动面板高度与消息区显隐 —— 量具绝不能把面板真的切到某个
    停靠点,否则吸附动画中途会把消息滚动层拆掉重建(issue #73)
  - 移动/浮层的系统返回:打开时 pushState 一条自家记录,返回键按
    expanded→half→peek→关闭 逐级回退(回退后补回记录,始终保持一条);
    从 UI 关闭时仅在自家记录仍是栈顶时 history.back(),避免连带退掉用户点开的文档页
  - 与后端请求:POST {message, history, page?, context?} → text/event-stream,帧事件
    ready / sources / delta / done / error;预校验失败返回纯 JSON(400/403/
    413/429/503),映射中文提示(429 附 Retry-After 重试时间)
  - 语境(与批注面板互通):批注面板点「问助手」调 window.__aipmChat.attachContext(item),
    条目显示在输入框上方的语境条里,随下一次提问以 body.context 发出。条目的构造与
    去重在 context-item.js(同一条来源连着送两次只有一条),「仅本机」的批注在那里
    就不会成为语境。发送后清空输入区语境,已发送消息保留对应语境供查看与重新生成。
  - 批注建议(反方向:助手 → 批注):隔离预览呈现引文与正文;
    用户选择可见范围并在确认界面同意后由批注会话执行。
  - FAB 可拖拽(issue #72):外观与位置一律照旧,加的只是交互。锚点在 CSS
    (right/bottom),JS 只写 transform,所以「松手回原位」= 清掉 inline transform
    交回 CSS 过渡 —— JS 不需要知道锚点在哪,锚点被别的面板改(批注面板停靠时让位,
    annotation.css)也照样成立。跟手期间不做布局测量;拖拽超过 4px 才算拖拽,并抑制
    随后的 click(拖完不该顺带开面板);位移径向限位在 20px 内(只许离开原位一点点,
    到边即停,且保证整颗仍在视口内);回弹动画未落定时再按住,接着当前位置继续
    (不跳);拖拽中按横向位移轻微侧倾,松手回正
  - 从 peek 直接发问会自动升到 half(否则回答落在面板可视区之外看不见)
  - 消息操作:每条 AI 回答气泡下方提供常驻「复制」「重新生成」(不随
    hover 显隐);重新生成截断该轮之后的历史并重发其上方那条用户消息
  - 附件:输入卡片内回形针按钮选择文件(也可拖拽进卡片),发送时以
    [附件] 名称(大小) 文本附注进消息体(纯 UI 演示,后端无需改动)
  - 预览站自禁用:location.hostname 以 netlify.app 结尾时不挂载,仅显示
    「预览站不加载问答助手」一行提示
  - 视觉:扁平实色,颜色全走 Material --md-* 变量(亮/暗自动);
    prefers-reduced-motion 禁位移动画
  - 键盘:Enter 发送、Shift+Enter 换行(原生 textarea,对 Material 快捷键豁免);
    Escape 关闭面板(仅面板开时);IME 组字中的 Enter/Escape 不触发;
    遮罩态(浮层 / 半开 / 近全屏)Tab 焦点不逸出面板
  - 无障碍:桌面停靠 role=complementary,抽屉与浮层 role=dialog
    (半开/近全屏 aria-modal=true,peek 非模态);打开后焦点进面板、
    关闭后回到触发按钮;手柄是可点可拖的 button
  - localStorage 存最近会话(≤20 条)+「清空对话」;服务端无状态
*/
(async () => {
  "use strict";

  /* ================================================================
     常量与配置
     ================================================================ */
  const localHost = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const API_BASE = localHost && window.__aipmLocalApi?.agent
    ? window.__aipmLocalApi.agent
    : window.__aipmAnnoStore.ANNO_API_BASE;
  if (localHost && window.__aipmLocalApi?.agent) {
    const endpoint = new URL(API_BASE);
    if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" ||
        endpoint.pathname !== "/" || endpoint.search || endpoint.hash ||
        endpoint.username || endpoint.password) throw new Error("invalid local Agent endpoint");
  }
  const auth = window.__aipmAnnoAuth;
  const HISTORY_PREFIX = "aipm-chat-history:";
  const HISTORY_MAX = 20;              // localStorage 条数上限
  const HISTORY_SEND = 8;              // 每次请求携带的最近历史条数
  const ATTACH_MAX = 4;                // 附件个数上限(纯 UI)

  /* 语境条目(批注面板送来):构造、去重与「仅本机不出本机」那道边界都在
     context-item.js。它必须排在 panel-shared.js 之前(mkdocs.yml extra_javascript),
     缺了它整条互通路径不可用 —— 与 SHARED 一样按硬失败处理,不做降级。 */
  const CTX = window.__aipmContext || null;
  if (CTX === null) {
    console.error("[aipm-chat] context-item.js 未加载:批注面板送不进语境");
  }

  /* 断点:≥75em(1200px)桌面停靠 / ≥48em 且 <1200px 浮层 / <48em 底部抽屉 */
  const MQ_DOCK = window.matchMedia("(min-width: 75em)");
  const MQ_SHEET = window.matchMedia("(max-width: 47.9875em)");

  /* 三段停靠点:peek 贴合内容(手柄+标题+输入条,保底 SHEET_PEEK_MIN)、
     half 55vh、expanded 视口高 - 顶部间隙(PRD:45–60vh / 12–24px 顶部间隙) */
  const SHEET_HALF_VH = 0.55;
  const SHEET_PEEK_MIN = 136;          // peek 保底高度:内容(约 134px)不足时用它
  const SHEET_PEEK_MAX_VH = 0.45;      // peek 上限:附件/多行输入撑高也不超过 45vh(仍低于 half)
  const SHEET_TOP_GAP = 16;            // 近全屏态顶部保留的页面间隙(12–24px)
  const SNAP_MS = 240;                 // 与 CSS --aipm-chat-dur 一致
  const SWIPE_V = 0.45;                // px/ms:快速滑动阈值,超过则直接跳相邻停靠点
  const CLOSE_RATIO = 0.6;             // 下拉到 peek 的该比例以下即关闭
  const SHEET_MIN_H = 56;              // 拖拽下限(再往下就是关闭)

  /* 预览站自禁用:不挂载,仅显示一行提示 */
  if (/\.netlify\.app$/i.test(location.hostname)) {
    const note = document.createElement("div");
    note.className = "aipm-chat--netlify-note";
    note.textContent = "预览站不加载问答助手";
    document.body.appendChild(note);
    return;
  }

  const [{ createAgentEntry }, { createConfirmationView }] = await Promise.all([
    import('./annotation-agent-entry.js?v=47'),
    import('./annotation-confirm-view.js?v=47')
  ]).catch((error) => {
    window.__aipmIntegrityFailed = true;
    window.__aipmIntegrityReady = false;
    window.dispatchEvent(new Event('aipm-integrity-change'));
    throw error;
  });
  await auth.ready();
  const proposalEntry = createAgentEntry();

  /* ================================================================
     DOM 构造(body 顶层,instant 导航换页存活)
     ================================================================ */
  const els = {};

  const SPARK_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19,9l1.25,-2.75L23,5l-2.75,-1.25L19,1l-1.25,2.75L15,5l2.75,1.25L19,9z M11.5,9.5L9,4L6.5,9.5L1,12l5.5,2.5L9,20l2.5,-5.5L17,12L11.5,9.5z M19,15l-1.25,2.75L15,19l2.75,1.25L19,23l1.25,-2.75L23,19l-2.75,-1.25L19,15z"/></svg>';
  const CLOSE_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19,6.4L17.6,5L12,10.6L6.4,5L5,6.4L10.6,12L5,17.6L6.4,19L12,13.4L17.6,19L19,17.6L13.4,12L19,6.4z"/></svg>';
  const SEND_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4,12l1.4,1.4L11,7.8V20h2V7.8l5.6,5.6L20,12l-8,-8L4,12z"/></svg>';
  const STOP_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6,6h12v12H6z"/></svg>';
  const COPY_ICON =
    '<svg class="aipm-chat__icon-copy" viewBox="0 0 24 24" aria-hidden="true"><path d="M16,1H4C2.9,1,2,1.9,2,3v14h2V3h12V1z M19,5H8C6.9,5,6,5.9,6,7v14c0,1.1,0.9,2,2,2h11c1.1,0,2,-0.9,2,-2V7C21,5.9,20.1,5,19,5z"/></svg>';
  const CHECK_ICON =
    '<svg class="aipm-chat__icon-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M9,16.2L4.8,12l-1.4,1.4L9,19L21,7l-1.4,-1.4L9,16.2z"/></svg>';
  const REGEN_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.65,6.35C16.2,4.9 14.21,4,12,4c-4.42,0 -7.99,3.58 -7.99,8s3.57,8 7.99,8c3.73,0 6.84,-2.55 7.73,-6h-2.08c-0.82,2.33 -3.04,4 -5.65,4 -3.31,0 -6,-2.69 -6,-6s2.69,-6 6,-6c1.66,0 3.14,0.69 4.22,1.78L13,11h7V4l-2.35,2.35z"/></svg>';
  const CLIP_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5,6v11.5c0,2.21 -1.79,4 -4,4s-4,-1.79 -4,-4V5c0,-1.38 1.12,-2.5 2.5,-2.5s2.5,1.12 2.5,2.5v10.5c0,0.55 -0.45,1 -1,1s-1,-0.45 -1,-1V6H10v9.5c0,1.38 1.12,2.5 2.5,2.5s2.5,-1.12 2.5,-2.5V5c0,-2.21 -1.79,-4 -4,-4S7,2.79 7,5v12.5c0,3.04 2.46,5.5 5.5,5.5s5.5,-2.46 5.5,-5.5V6h-1.5z"/></svg>';
  const FILE_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14,2H6C4.9,2 4,2.9 4,4v16c0,1.1 0.9,2 2,2h12c1.1,0 2,-0.9 2,-2V8L14,2zM16,18H8v-2h8v2zM16,14H8v-2h8v2zM13,9V3.5L18.5,9H13z"/></svg>';
  const TRASH_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6,19c0,1.1 0.9,2 2,2h8c1.1,0 2,-0.9 2,-2V7H6v12zM19,4h-3.5l-1,-1h-5l-1,1H5v2h14V4z"/></svg>';

  /* FAB:圆形助手入口;可拖拽见文末「FAB 拖拽」一节 */
  const fab = document.createElement("button");
  fab.type = "button";
  fab.className = "aipm-chat__fab";
  fab.title = "询问助手";
  fab.setAttribute("aria-label", "询问助手");
  fab.setAttribute("aria-controls", "aipm-chat");
  fab.setAttribute("aria-expanded", "false");
  fab.innerHTML = SPARK_ICON;
  document.body.appendChild(fab);

  /* 遮罩:浮层形态与抽屉半开/近全屏时显示,点击关闭面板 */
  const scrim = document.createElement("div");
  scrim.className = "aipm-chat__scrim";
  scrim.setAttribute("data-level", "none");
  scrim.setAttribute("aria-hidden", "true");
  document.body.appendChild(scrim);

  const panel = document.createElement("div");
  panel.className = "aipm-chat";
  panel.id = "aipm-chat";
  panel.tabIndex = -1;
  panel.setAttribute("role", "complementary");
  panel.setAttribute("aria-label", "AI-PM 文档问答助手");
  panel.setAttribute("aria-hidden", "true");
  panel.innerHTML =
    /* 拖拽手柄(仅抽屉形态显示;可拖拽、可点击切换停靠点) */
    '<button type="button" class="aipm-chat__grip" aria-label="调整助手面板高度">' +
      '<span class="aipm-chat__grip-bar"></span>' +
    "</button>" +
    '<header class="aipm-chat__head">' +
      '<span class="aipm-chat__head-icon">' + SPARK_ICON + "</span>" +
      '<span class="aipm-chat__title">助手</span>' +
      '<button type="button" class="aipm-chat__iconbtn aipm-chat__clear" title="清空对话" aria-label="清空对话">' +
        TRASH_ICON +
      "</button>" +
      '<button type="button" class="aipm-chat__iconbtn aipm-chat__close" title="关闭(Esc)" aria-label="关闭">' +
        CLOSE_ICON +
      "</button>" +
    "</header>" +
    '<div class="aipm-chat__msgs" role="log" aria-live="polite"></div>' +
    '<form class="aipm-chat__composer">' +
      '<div class="aipm-chat__ctxbar" hidden></div>' +
      '<div class="aipm-chat__attachbar" hidden></div>' +
      '<textarea class="aipm-chat__input" rows="1" placeholder="提出问题…" aria-label="提问"></textarea>' +
      '<div class="aipm-chat__options" role="group" aria-label="助手设置">' +
        '<div class="aipm-chat__model"></div>' +
        '<label class="aipm-chat__web">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/>' +
            '<ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>' +
          '<select aria-label="联网搜索">' +
            '<option value="auto">自动联网</option>' +
            '<option value="always">始终联网</option>' +
            '<option value="off">仅站内</option>' +
          '</select>' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' +
        '</label>' +
      '</div>' +
      '<div class="aipm-chat__inputrow">' +
        '<button type="button" class="aipm-chat__attach" title="添加附件(最多 ' + ATTACH_MAX + ' 个)" aria-label="添加附件">' + CLIP_ICON + "</button>" +
        '<button type="submit" class="aipm-chat__send" title="发送" aria-label="发送" disabled>' + SEND_ICON + "</button>" +
      "</div>" +
      '<input type="file" class="aipm-chat__file" multiple hidden>' +
    "</form>";
  document.body.appendChild(panel);

  els.fab = fab;
  els.scrim = scrim;
  els.panel = panel;
  els.msgs = panel.querySelector(".aipm-chat__msgs");
  els.head = panel.querySelector(".aipm-chat__head");
  els.composer = panel.querySelector(".aipm-chat__composer");
  els.attachbar = panel.querySelector(".aipm-chat__attachbar");
  els.ctxbar = panel.querySelector(".aipm-chat__ctxbar");
  els.input = panel.querySelector(".aipm-chat__input");
  els.send = panel.querySelector(".aipm-chat__send");
  els.clear = panel.querySelector(".aipm-chat__clear");
  els.close = panel.querySelector(".aipm-chat__close");
  els.attach = panel.querySelector(".aipm-chat__attach");
  els.file = panel.querySelector(".aipm-chat__file");
  els.grip = panel.querySelector(".aipm-chat__grip");

  const ai = window.AipmAI;
  const web = panel.querySelector(".aipm-chat__web");
  const webMode = web.querySelector("select");
  const webHints = {
    auto: "助手根据问题决定是否查询外部资料",
    always: "每次回答都检索外部资料",
    off: "使用站内文档和本次对话，不检索外部资料",
  };
  const updateWebMode = () => {
    webMode.value = ai.getSearch();
    web.dataset.mode = webMode.value;
    web.title = webHints[webMode.value];
  };
  ai.mount(panel.querySelector(".aipm-chat__model"), "assistant");
  updateWebMode();
  webMode.addEventListener("change", () => ai.setSearch(webMode.value));
  window.addEventListener("aipm-ai-change", updateWebMode);

  /* ================================================================
     Markdown-lite(先 escapeHtml 再转义,防 XSS;系统提示词已约束
     不产出标题/表格,这里只支持粗体/行内代码/链接/列表)
     ================================================================ */
  const escapeHtml = (s) => String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

  const LINK_RE = /(?<!!)\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

  const inline = (text) => {
    /* 先整体 escapeHtml(防 XSS),再转粗体/链接/行内代码 */
    text = escapeHtml(text);
    /* 先摘出 `行内代码` 占位,避免其中的 ** 与 [](url) 被误转 */
    const codes = [];
    text = text.replace(/`([^`]+)`/g, (m, c) => {
      codes.push(c);
      return "\x00" + (codes.length - 1) + "\x00";
    });
    text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    text = text.replace(LINK_RE, (m, t, u) =>
      `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`);
    text = text.replace(/\x00(\d+)\x00/g, (m, i) => `<code>${codes[+i]}</code>`);
    return text;
  };

  const mdLite = (src) => {
    const out = [];
    let list = null; // { tag: "ul"|"ol", items: [] }
    const flush = () => {
      if (list) {
        out.push(`<${list.tag}><li>${list.items.join("</li><li>")}</li></${list.tag}>`);
        list = null;
      }
    };
    for (const line of String(src).split("\n")) {
      const t = line.trim();
      if (!t) { flush(); continue; }
      const ul = t.match(/^[-*+]\s+(.+)$/);
      const ol = t.match(/^\d+[.)、]\s+(.+)$/);
      if (ul || ol) {
        const tag = ul ? "ul" : "ol";
        if (!list || list.tag !== tag) { flush(); list = { tag, items: [] } }
        list.items.push(inline((ul || ol)[1]));
        continue;
      }
      flush();
      out.push(`<p>${inline(t)}</p>`);
    }
    flush();
    return out.join("");
  };

  /* ================================================================
     SSE 帧切分
     ================================================================ */
  const parseSse = (onFrame) => {
    let buf = "";
    return (chunk) => {
      buf += chunk.replace(/\r\n/g, "\n");
      let idx;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (!raw.trim()) continue;
        let event = "message";
        let data = "";
        for (const line of raw.split("\n")) {
          if (line.startsWith(":")) continue;             // 注释帧(: ping 心跳)
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data += (data ? "\n" : "") + line.slice(5).trim();
        }
        if (!data) continue;
        try {
          onFrame(event, JSON.parse(data));
        } catch (e) {
          console.warn("aipm-chat: 忽略坏帧", e);
        }
      }
    };
  };

  /* ================================================================
     会话状态与持久化
     ================================================================ */
  const history = [];       // [{role, content}] 内存态,与 localStorage 同步
  let conversation = null;
  function currentConversation() {
    const token = auth.token();
    const id = auth.user()?.githubId;
    if (token === null && !auth.user() && localStorage.getItem('aipm-anno-auth') === null) {
      return { key: HISTORY_PREFIX + 'guest', token: null };
    }
    if (!token || !Number.isSafeInteger(id) || id <= 0 || !auth.isVerified() ||
        !auth.sameStoredSession(token, id)) return null;
    return { key: HISTORY_PREFIX + id, token };
  }

  function conversationActive() {
    const current = currentConversation();
    return current !== null && conversation?.key === current.key && current.token === conversation.token;
  }

  const summaryViews = new WeakMap();
  let streaming = null;     // { ac: AbortController }
  let turnSeq = 0;          // turn 级令牌:runTurn 捕获自增值;清空/新 turn 使在飞 turn 失效
  let attachments = [];     // [{name, size, type}] 纯 UI 附件

  /* 语境里的位图带着几百 KB 的 base64,历史写多了会撞上 localStorage 的配额
     (浏览器通常每个 origin 5 MB)。撞上时不该整条会话都不存:先照原样写一遍,
     写不下就**只去掉图像内容**再写一次 —— 聊过什么留着,那一轮「重新生成」时
     图重发不了,但这段对话还在。两次都写不下就与加图像之前一样:这一次不存。 */
  const persist = () => {
    if (!conversationActive()) return false;
    const tail = () => history.slice(-HISTORY_MAX);
    try {
      localStorage.setItem(conversation.key, JSON.stringify(tail()));
      return true;
    } catch (e) { /* 多半是配额满了,去掉图像再试一次 */ }
    try {
      const lean = tail().map((m) =>
        m.context && m.context.length
          ? Object.assign({}, m, {
              context: m.context.map((item) =>
                Object.assign({}, item, { mediaType: "", imageData: "" })
              )
            })
          : m
      );
      localStorage.setItem(conversation.key, JSON.stringify(lean));
      return true;
    } catch (e) { return false; }
  };

  const restore = () => {
    if (!conversationActive()) return;
    try {
      const raw = localStorage.getItem(conversation.key);
      if (!raw) return;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return;
      for (const m of arr.slice(-HISTORY_MAX))
        if (m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string") {
          const rec = { role: m.role, content: m.content };
          if (m.role === 'assistant') {
            if (typeof m.model === 'string') rec.model = m.model.slice(0, 160);
            if (Array.isArray(m.sources)) rec.sources = mergeSources([], m.sources);
          }
          if (m.role === 'assistant' && window.__aipmSummary.isSummary(m.summary)) {
            rec.summary = m.summary;
            if (typeof m.summaryFingerprint === 'string') rec.summaryFingerprint = m.summaryFingerprint;
            rec.summaryView = m.summaryView === 'reading' ? 'reading' : 'mindmap';
          }
          /* 语境随用户消息一起恢复:重新生成那一轮时要按原样重发,
             少了它就会答成另一个问题 */
          if (m.role === "user") {
            rec.context = sanitizeCtx(m.context);
            if (typeof m.page === "string") rec.page = m.page;
          }
          /* 批注建议随助手那条一起恢复:刷新之后卡片还在,没采纳的还能采纳。
             形状过不了的丢掉 —— 读的是 localStorage,不是本进程写下的东西。 */
          else if (Array.isArray(m.proposals)) {
            const kept = m.proposals.filter(isProposalShaped);
            if (kept.length) rec.proposals = kept;
          }
          if (m.role === 'assistant' && ['pending', 'done', 'error'].includes(m.terminal)) rec.terminal = m.terminal;
          if (typeof m.errorCode === 'string') rec.errorCode = m.errorCode.slice(0, 64);
          history.push(rec);
        }
    } catch (e) { /* 坏数据直接忽略 */ }
  };

  /* ================================================================
     渲染(免责条 / 空态 / 气泡 / sources chips / 操作行 / 用量行)
     ================================================================ */
  /* 流式输出只在用户本来就在底部附近时跟随滚动(用户上翻阅读不被打断) */
  let stickBottom = true;
  els.msgs.addEventListener("scroll", () => {
    stickBottom = els.msgs.scrollHeight - els.msgs.scrollTop - els.msgs.clientHeight < 96;
  }, { passive: true });

  const scrollBottom = (force) => {
    if (force || stickBottom) els.msgs.scrollTop = els.msgs.scrollHeight;
  };

  /* 常驻顶部免责条 */
  const addDisclaimer = () => {
    const p = document.createElement("p");
    p.className = "aipm-chat__disclaimer";
    p.textContent = "AI 生成的回答可能包含错误。";
    els.msgs.appendChild(p);
  };

  /* 空态:欢迎语 + 可点的建议问题 */
  const SUGGESTIONS = [
    { label: "认识 AI-PM", question: "这个网站是做什么的？" },
    { label: "理解 AI 概念", question: "什么是 RAG？" },
    { label: "准备求职面试", question: "如何准备产品经理面试？" }
  ];

  const ensureEmpty = () => {
    if (els.msgs.querySelector(".aipm-chat__empty")) return;
    const d = document.createElement("div");
    d.className = "aipm-chat__empty";
    d.innerHTML =
      '<div class="aipm-chat__welcome">' +
        '<div class="aipm-chat__empty-icon">' + SPARK_ICON + "</div>" +
        '<p class="aipm-chat__empty-label">AI-PM 文档助手</p>' +
        '<h2 class="aipm-chat__empty-title">从一个问题开始</h2>' +
        '<p class="aipm-chat__empty-text">查找站内知识，理解 AI 概念，<br>一起探索 AI 产品管理。</p>' +
      "</div>" +
      '<div class="aipm-chat__suggest" role="group" aria-label="推荐问题">' +
        SUGGESTIONS.map(({ label, question }) =>
          `<button type="button" class="aipm-chat__suggest-btn" aria-label="${escapeHtml(question)}">` +
            '<span class="aipm-chat__suggest-content">' +
              `<span class="aipm-chat__suggest-label" aria-hidden="true">${escapeHtml(label)}</span>` +
              `<span class="aipm-chat__suggest-question">${escapeHtml(question)}</span>` +
            "</span>" +
            '<svg class="aipm-chat__suggest-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>' +
          "</button>").join("") +
      "</div>";
    for (const [index, btn] of d.querySelectorAll(".aipm-chat__suggest-btn").entries())
      btn.addEventListener("click", () => {
        if (streaming) return;
        postUser(SUGGESTIONS[index].question, []);
      });
    els.msgs.appendChild(d);
  };

  const clearEmpty = () => {
    const d = els.msgs.querySelector(".aipm-chat__empty");
    if (d) d.remove();
  };

  const addUserBubble = (text, files, context) => {
    const wrap = document.createElement("div");
    wrap.className = "aipm-chat__msg aipm-chat__msg--user";
    const bubble = document.createElement("div");
    bubble.className = "aipm-chat__bubble";
    const body = document.createElement("div");
    body.className = "aipm-chat__text";
    body.textContent = text; // 用户输入按纯文本展示(已由 textContent 转义)
    bubble.appendChild(body);
    /* 随这条提问一起发出去的语境:气泡上原样留一份。这样回头翻会话时看得见
       「当时是拿哪段话问的」—— 语境在提问之后就离开了输入条,不在这里留痕
       就只剩回答里的转述可查。 */
    if (context && context.length) {
      const box = document.createElement("div");
      box.className = "aipm-chat__ctx-inline";
      for (const item of context) {
        const row = document.createElement("div");
        row.className = "aipm-chat__ctx-row";
        const kind = document.createElement("span");
        kind.className = "aipm-chat__ctx-kind";
        kind.textContent = CTX ? CTX.labelOf(item) : "";
        const quote = document.createElement("span");
        quote.className = "aipm-chat__ctx-text";
        quote.textContent = CTX ? CTX.excerptOf(item) : "";
        row.append(kind, quote);
        box.appendChild(row);
      }
      bubble.appendChild(box);
    }
    if (files && files.length) {
      const chips = document.createElement("div");
      chips.className = "aipm-chat__files";
      for (const f of files) {
        const chip = document.createElement("span");
        chip.className = "aipm-chat__file-chip";
        chip.title = f.name + (f.size != null ? " (" + fmtSize(f.size) + ")" : "");
        chip.innerHTML = FILE_ICON + "<span></span>";
        chip.querySelector("span").textContent = f.name;
        chips.appendChild(chip);
      }
      bubble.appendChild(chips);
    }
    wrap.appendChild(bubble);
    els.msgs.appendChild(wrap);
    scrollBottom(true);
    return wrap;
  };

  const addAiBubble = () => {
    const wrap = document.createElement("div");
    wrap.className = "aipm-chat__msg aipm-chat__msg--ai";
    const bubble = document.createElement("div");
    bubble.className = "aipm-chat__bubble";
    const md = document.createElement("div");
    md.className = "aipm-chat__md";
    const sources = document.createElement("div");
    sources.className = "aipm-chat__sources";
    sources.style.display = "none";
    const meta = document.createElement("div");
    meta.className = "aipm-chat__meta";
    bubble.append(md, sources, meta);
    /* 操作行置于气泡下方(常驻,回答完成后显示):复制 / 重新生成 */
    const actions = document.createElement("div");
    actions.className = "aipm-chat__actions";
    actions.hidden = true;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "aipm-chat__act";
    copy.title = "复制";
    copy.setAttribute("aria-label", "复制回答");
    copy.innerHTML = COPY_ICON + CHECK_ICON;
    const regen = document.createElement("button");
    regen.type = "button";
    regen.className = "aipm-chat__act";
    regen.title = "重新生成";
    regen.setAttribute("aria-label", "重新生成回答");
    regen.innerHTML = REGEN_ICON;
    actions.append(copy, regen);
    wrap.append(bubble, actions);
    els.msgs.appendChild(wrap);
    return { wrap, bubble, md, sources, meta, actions, copy, regen };
  };

  const sourceRecord = (source) => {
    if (typeof source?.url !== 'string' || !URL.canParse(source.url)) return null;
    const url = new URL(source.url);
    if (url.username || url.password) return null;
    const internal = url.origin === location.origin || url.origin === 'https://aipm.ac';
    if (url.protocol !== 'https:' && !(localHost && internal && url.protocol === 'http:')) return null;
    const title = typeof source.title === 'string' ? source.title.trim().slice(0, 300) : '';
    const kind = source.kind === 'web' || !internal ? 'web' : 'wiki';
    return { url: url.href, title: title || url.hostname, kind, read: kind === 'wiki' && source.read === true };
  };

  const mergeSources = (existing, incoming) => {
    const pages = new Map();
    for (const item of [...existing, ...incoming]) {
      const source = sourceRecord(item);
      if (!source) continue;
      const url = new URL(source.url);
      url.hash = '';
      const current = pages.get(url.href);
      if (!current || (source.read && !current.read)) pages.set(url.href, source);
    }
    return [...pages.values()];
  };

  const sourceLink = (r) => {
    const a = document.createElement('a');
    a.href = r.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = r.title + '\n' + r.url;
    const title = document.createElement('span');
    title.textContent = r.title;
    a.append(title);
    if (r.kind === 'web') {
      const host = document.createElement('small');
      host.textContent = new URL(r.url).hostname;
      a.append(host);
    }
    return a;
  };

  const renderSources = (ctx) => {
    const { sources, sourceList } = ctx;
    sources.style.display = ctx.webStatus || sourceList.length ? '' : 'none';
    let status = sources.querySelector('[role="status"]');
    if (ctx.webStatus) {
      status ??= document.createElement('span');
      status.className = 'aipm-chat__search-status';
      status.setAttribute('role', 'status');
      status.textContent = ctx.webStatus;
      sources.prepend(status);
    } else status?.remove();
    if (!sourceList.length) return;

    const read = sourceList.filter(source => source.read);
    const webResults = sourceList.filter(source => source.kind === 'web');
    const candidates = sourceList.filter(source => source.kind === 'wiki' && !source.read);
    const labels = [];
    if (read.length) labels.push('查阅站内 ' + read.length + ' 篇');
    if (webResults.length) labels.push('检索网页 ' + webResults.length + ' 条');
    if (!labels.length) labels.push('站内检索结果 ' + candidates.length + ' 篇');
    let details = sources.querySelector('details');
    if (!details) {
      details = document.createElement('details');
      details.append(document.createElement('summary'), document.createElement('div'));
      sources.append(details);
    }
    details.firstElementChild.textContent = labels.join(' · ');
    const list = details.lastElementChild;
    const showCandidates = list.querySelector('details')?.open === true;
    list.replaceChildren();
    for (const [label, group] of [['已查阅的站内文章', read], ['网页搜索结果', webResults], ['站内候选文章', candidates]]) {
      if (!group.length) continue;
      const nested = group === candidates && Boolean(read.length || webResults.length);
      const section = document.createElement(nested ? 'details' : 'div');
      if (nested) section.open = showCandidates;
      if (nested || labels.length > 1) {
        const heading = document.createElement(nested ? 'summary' : 'strong');
        heading.textContent = nested ? label + '（' + group.length + '）' : label;
        section.append(heading);
      }
      section.append(...group.map(sourceLink));
      list.append(section);
    }
  };

  const fmtUsage = (data, model) => {
    const parts = [];
    if (model) parts.push(model);
    if (data.durationMs != null) parts.push(`耗时 ${(data.durationMs / 1000).toFixed(1)} 秒`);
    const usage = data.usage || {};
    const inTok = usage.input_tokens == null ? usage.prompt_tokens :
      usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
    const outTok = usage.output_tokens ?? usage.completion_tokens;
    const tokens = [];
    if (Number.isSafeInteger(inTok) && inTok >= 0) tokens.push('输入 ' + inTok.toLocaleString());
    if (Number.isSafeInteger(outTok) && outTok >= 0) tokens.push('输出 ' + outTok.toLocaleString());
    if (tokens.length) parts.push(tokens.join(' / ') + ' Token');
    if (data.numTurns != null) parts.push(`${data.numTurns} 轮`);
    return parts.join(" · ");
  };

  const setThinking = (md) => {
    md.innerHTML = '<span class="aipm-chat__thinking">思考中<span class="aipm-chat__dots"></span></span>';
  };

  /* 错误映射:error 帧 code / HTTP 状态 / 网络异常。
     model_error 那一档**只给通用提示**:服务端在那个 code 上带的是上游原始报错
     (可能含请求编号、上游措辞),不该出现在用户眼前。图片与模型对不上是唯一
     一条能说清下一步的,因此单开一档。 */
  const ERROR_TEXT = {
    rate_limited: "问答服务的请求窗口已达上限，请等待窗口恢复",
    acceptance_limit: "本机验收累计额度已用完，请联系环境维护者调整额度",
    budget_exceeded: "服务预算已用尽,请明天再试",
    budget_exhausted: "服务预算已用尽,请明天再试",
    max_turns: "本轮对话已到达轮次上限,请清空对话后重试",
    model_error: "模型服务暂时不可用,请稍后重试",
    index_unavailable: "文章索引暂不可用,请稍后重试",
    image_unsupported: "当前模型不接受图像输入,去掉对话框上方的图片语境后再问一次",
    summary_stale: "文章总结已更新，请重新打开 AI 总结后继续讨论。",
    web_search_failed: "联网搜索暂不可用，请稍后重试或选择仅站内。",
    internal: "服务内部错误,请稍后重试",
    http_400: "请求格式有误,请重试",
    http_403: "无权访问问答服务",
    http_413: "问题内容过长,请精简后重试",
    http_429: "请求受到限制，请根据服务提示稍后重试",
    http_503: "问答服务暂不可用,请稍后重试",
    network: "无法连接问答服务,请检查网络后重试",
  };
  const httpErrorText = (status, retry) => {
    let t = ERROR_TEXT["http_" + status] || `问答服务响应异常(HTTP ${status})`;
    if (status === 429 && retry) t += `(${retry} 秒后可重试)`;
    return t;
  };

  function hasLocalAcceptanceStatus() {
    if (!['127.0.0.1', 'localhost'].includes(location.hostname) || !window.__aipmLocalAcceptanceStatus) return false;
    const url = new URL(window.__aipmLocalAcceptanceStatus, location.href);
    if (url.origin !== location.origin) throw new Error('acceptance status must use the page origin');
    return true;
  }
  async function localAcceptanceStatus(signal) {
    if (!hasLocalAcceptanceStatus()) return null;
    const response = await fetch(window.__aipmLocalAcceptanceStatus, { cache: 'no-store', signal });
    if (!response.ok) throw new Error('acceptance status unavailable');
    const status = await response.json();
    if (!Number.isSafeInteger(status.sent) || status.sent < 0 || typeof status.halted !== 'boolean' ||
        (status.limit !== null && (!Number.isSafeInteger(status.limit) || status.limit < 1 || status.sent > status.limit))) {
      throw new Error('acceptance status invalid');
    }
    return status;
  }
  const localStatus = document.createElement('p');
  localStatus.className = 'aipm-chat__local-status';
  localStatus.setAttribute('role', 'status');
  localStatus.hidden = true;
  els.composer.prepend(localStatus);
  function showLocalAcceptance(status) {
    if (!status) return;
    localStatus.hidden = false;
    localStatus.textContent = status.halted ? '本机验收模型连接已停止，请联系环境维护者检查。' : status.limit === null ?
      `本机验收：累计记录 ${status.sent} 次模型请求，用量继续记录。` :
      `本机验收额度：累计剩余 ${status.limit - status.sent} 次模型请求；一次对话可能使用多次请求。`;
    applyMetrics();
  }
  async function refreshLocalAcceptance(signal) {
    const status = await localAcceptanceStatus(signal);
    showLocalAcceptance(status);
    return status;
  }

  els.grip = panel.querySelector(".aipm-chat__grip");
  /* ================================================================
     埋点(自建 umami,见 _static/js/umami.js)
     只报设备/形态/停靠点/页面路径/耗时/是否错误 —— 不报用户输入与回答正文
     ================================================================ */
  const track = (name, data) => {
    try {
      if (window.umami && typeof window.umami.track === "function")
        window.umami.track(name, data);
    } catch (e) { /* 统计失败不影响使用 */ }
  };
  const env = () => ({ mode: mode, snap: mode === "sheet" ? snap : undefined,
                       page: location.pathname, vw: window.innerWidth });

  /* ================================================================
     形态 / 停靠点状态机(状态写在 <html> 与面板 dataset 上,几何交给 CSS)
     ================================================================ */
  const ORDER = ["peek", "half", "expanded"];

  let mode = "dock";        // dock | overlay | sheet
  let open = false;         // 面板是否打开(与停靠点解耦:关闭不清会话)
  let snap = "peek";        // 抽屉停靠点(仅 sheet 形态有效)

  const scrollbarWidth = () => {
    const w = window.innerWidth - document.documentElement.clientWidth;
    return w > 0 ? Math.round(w) : 0;
  };

  /* peek 高度:手柄 + 标题 + 输入条 + 输入条底边距 + 顶边描边 —— 贴合内容,不留空白。
     CSS 不能对 fit-content 做高度过渡(吸附会瞬跳),所以实测成长度写进 CSS 变量。
     只在打开/尺寸变化/输入条高度变化时实测(缓存),拖拽每帧只读缓存。

     量具类 .is-peek-measure 只借 peek 的**几何**(手柄/头部收紧、输入条换成单行窄条)。
     实测量具曾经是把面板真的切到 data-snap="peek" 再切回来 —— 那样测得准,却会在
     吸附动画中途把面板高度改写成 peek 并把消息区 display:none:消息滚动层被拆掉重建,
     下一帧要整片重栅格。二段/三段互切时输入条正好换形,触发 composer 的 ResizeObserver
     回调,这个窗口必然落在吸附动画里,消息区就闪一片(issue #73)。量具只并几何、不碰
     面板高度与消息区显隐,测量就与停靠点状态完全解耦了。 */
  let peekH = SHEET_PEEK_MIN;
  let measuringPeek = false;
  const hasSheetAnimation = () => panel.getAnimations().some(animation =>
    animation.playState === "running" &&
    (animation.transitionProperty === "height" || animation.transitionProperty === "transform")
  );
  const refreshPeek = () => {
    /* els 在初始化早期(首次 applyMetrics)还没建好,先退回保底值 */
    if (mode !== "sheet" || !els.grip || !els.head || !els.composer) { peekH = SHEET_PEEK_MIN; return; }
    if (panel.classList.contains("is-dragging") || panel.classList.contains("is-snapping")) return;
    if (hasSheetAnimation()) return;
    if (measuringPeek) return;        // 量具自身引起的尺寸变化不再回头重测(免 ResizeObserver 回环)
    measuringPeek = true;
    panel.classList.add("is-peek-measure");
    const c = els.composer;
    /* 只算底边距:peek 里输入条的 margin-top 是 auto,取到的是"剩余空间"
       (会把空余算成内容,越量越高),按 fit-content 语义它应该当 0 */
    const mb = parseFloat(getComputedStyle(c).marginBottom) || 0;
    const h = els.grip.offsetHeight + els.head.offsetHeight + c.offsetHeight + mb + 1;
    panel.classList.remove("is-peek-measure");
    measuringPeek = false;
    const cap = Math.round((window.innerHeight || 800) * SHEET_PEEK_MAX_VH);
    peekH = Math.max(SHEET_PEEK_MIN, Math.min(Math.round(h), cap));
  };

  /* 三段高度:视口高与可视区高(软键盘弹出时 visualViewport 更小) */
  const metrics = () => {
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const vv = window.visualViewport;
    const visible = vv ? Math.round(vv.height) : vh;
    return {
      peek: peekH,
      half: Math.max(SHEET_PEEK_MIN, Math.round(vh * SHEET_HALF_VH)),
      expanded: Math.max(SHEET_PEEK_MIN, visible - SHEET_TOP_GAP),
    };
  };

  let appliedMetrics = "";
  const applyMetrics = () => {
    refreshPeek();
    const m = metrics();
    const sbw = scrollbarWidth();
    const key = `${m.peek}/${m.half}/${m.expanded}/${sbw}`;
    if (key === appliedMetrics) return;
    appliedMetrics = key;
    const st = document.documentElement.style;
    st.setProperty("--aipm-chat-sheet-peek", m.peek + "px");
    st.setProperty("--aipm-chat-sheet-half", m.half + "px");
    st.setProperty("--aipm-chat-sheet-expanded", m.expanded + "px");
    st.setProperty("--aipm-chat-sbw", sbw + "px");
  };

  const computeMode = () =>
    MQ_SHEET.matches ? "sheet" : (MQ_DOCK.matches ? "dock" : "overlay");

  /* 遮罩级别:桌面停靠不显示;抽屉 peek 不显示(页面优先);其余全遮罩 */
  const scrimLevel = () => {
    if (!open) return "none";
    if (mode === "dock") return "none";
    if (mode === "sheet") return snap === "peek" ? "none" : (snap === "half" ? "half" : "full");
    return "full";
  };

  /* 背景滚动锁定:桌面停靠不锁(页面与面板各自独立滚动) */
  const locked = () =>
    open && mode !== "dock" && !(mode === "sheet" && snap === "peek");

  const syncRole = () => {
    const modal = open && (mode === "overlay" || (mode === "sheet" && snap !== "peek"));
    panel.setAttribute("role", mode === "dock" ? "complementary" : "dialog");
    if (mode === "dock") panel.removeAttribute("aria-modal");
    else panel.setAttribute("aria-modal", modal ? "true" : "false");
    panel.setAttribute("aria-hidden", open ? "false" : "true");
  };

  const syncChrome = () => {
    const cl = document.documentElement.classList;
    cl.toggle("aipm-chat-open", open);
    cl.toggle("aipm-chat-mode--dock", mode === "dock");
    cl.toggle("aipm-chat-mode--overlay", mode === "overlay");
    cl.toggle("aipm-chat-mode--sheet", mode === "sheet");
    cl.toggle("aipm-chat-locked", locked());
    els.scrim.setAttribute("data-level", scrimLevel());
    fab.classList.toggle("is-hidden", open);
    fab.setAttribute("aria-expanded", open ? "true" : "false");
    syncRole();
  };

  /* 切停靠点:把高度交回 CSS,由三段高度接管并吸附。
     拖拽刚松手时(afterDrag)推迟一帧再交回 —— 先让"跟手高度"这一帧渲染出来,
     浏览器才有正确的过渡起点;顺带免掉强制同步布局(void offsetHeight 实测要 20ms+,
     正是"卡一下再吸附"的来源)*/
  const clearDragHeight = () => {
    panel.style.minHeight = "";
    panel.classList.remove("is-dragging");
    panel.style.height = "";
    /* 遮罩的跟手明暗也一起撤掉:inline opacity 会压过 data-level,
       撤掉的那一帧过渡从头接管,接着吸附动画走。 */
    els.scrim.classList.remove("is-dragging");
    els.scrim.style.opacity = "";
  };

  /* 吸附动画期间打标:消息区上缘渐隐,免得半截文字被硬切(见 CSS .is-snapping) */
  let snapFrame = 0;
  const finishSnapping = () => {
    snapFrame = 0;
    if (hasSheetAnimation()) {
      snapFrame = requestAnimationFrame(finishSnapping);
      return;
    }
    panel.classList.remove("is-snapping");
    if (mode === "sheet") applyMetrics();
  };
  const markSnapping = () => {
    cancelAnimationFrame(snapFrame);
    panel.classList.add("is-snapping");
    snapFrame = requestAnimationFrame(finishSnapping);
  };

  const setSnap = (next, afterDrag) => {
    if (ORDER.indexOf(next) === -1) return;
    const changed = next !== snap;
    snap = next;
    panel.setAttribute("data-snap", next);
    syncChrome();
    if (afterDrag) {
      requestAnimationFrame(() => {
        clearDragHeight();
        markSnapping();
        if (next !== "peek") panel.classList.remove("is-compact");
      });
    } else {
      clearDragHeight();
      if (changed && mode === "sheet") markSnapping();
    }
    track("assistant_panel_mode_change", env());
  };

  /* 视口变化:重算形态与三段高度;跨断点时保持打开状态(会话不清空) */
  const applyMode = () => {
    const next = computeMode();
    const changed = next !== mode;
    mode = next;
    if (changed && open && mode === "sheet") snap = "peek";   // 进入抽屉默认页面优先
    if (mode === "sheet") panel.setAttribute("data-snap", snap);
    else panel.removeAttribute("data-snap");
    applyMetrics();
    syncChrome();
  };

  /* ================================================================
     系统返回键(移动抽屉 / 平板浮层):返回键逐级回退停靠点,peek 时关闭
     ================================================================ */
  let histOwned = false;      // 自家是否占着一条历史记录
  let openedAt = "";          // 打开时的 location(用于判断返回是否落在本页)

  const here = () => location.pathname + location.search + location.hash;

  const pushHistory = () => {
    if (histOwned) return;
    try {
      window.history.pushState({ aipmChat: 1 }, "", location.href);
      histOwned = true;
    } catch (e) { /* 隐私模式等场景静默 */ }
  };

  /* 从 UI 关闭(按钮 / 遮罩 / 手势)时退回自家那条记录。
     仅在自家记录仍是栈顶(未被 instant 导航压在下面)时退回,
     否则会把用户点开的文档页一起退掉 */
  const releaseHistory = () => {
    if (!histOwned) return;
    histOwned = false;
    try {
      if (window.history.state && window.history.state.aipmChat) window.history.back();
    } catch (e) { /* 静默 */ }
  };

  window.addEventListener("popstate", () => {
    if (!open) { histOwned = false; return; }        // releaseHistory() 触发的那次
    if (mode === "dock") return;                      // 桌面停靠不参与系统返回
    if (here() !== openedAt) return;                  // 返回落在别的页面:交给 instant 导航
    /* 这一步已经消费掉自家那条记录,回退后补一条新的,保证"每按一次返回退一级" */
    if (mode === "sheet" && snap === "expanded") { histOwned = false; setSnap("half"); pushHistory(); return; }
    if (mode === "sheet" && snap === "half") { histOwned = false; setSnap("peek"); pushHistory(); return; }
    histOwned = false;                                // peek / 浮层:直接关闭,不再占记录
    closePanel("back");
  });

  /* ================================================================
     打开 / 关闭
     ================================================================ */
  let openedAtMs = 0;

  const openPanel = () => {
    if (open) return;
    open = true;
    openedAt = here();
    openedAtMs = Date.now();
    clearDragHeight();
    cancelAnimationFrame(snapFrame);
    panel.classList.remove("is-compact", "is-snapping", "is-peek-measure");
    if (mode === "sheet") snap = "peek";              // 首次打开默认页面优先态
    applyMetrics();
    syncChrome();
    if (mode === "sheet") {
      setSnap(snap);
      autosize();                                     // 宽度变了,重算是否换行
      pushHistory();
      panel.focus({ preventScroll: true });           // 抽屉不自动弹键盘,焦点给面板
    } else {
      scrollBottom(true);
      els.input.focus();
    }
    track("assistant_panel_open", env());
  };

  const closePanel = (via) => {
    if (!open) return;
    open = false;
    /* 先撤跟手写下那层 inline opacity 再 syncChrome:否则它会压过 data-level,
       遮罩要顶到 clearDragHeight 那一拍才跳变,而不是跟着面板一起淡出。 */
    els.scrim.classList.remove("is-dragging");
    els.scrim.style.opacity = "";
    syncChrome();
    releaseHistory();
    els.fab.focus();
    track("assistant_panel_close", Object.assign(env(), {
      via: via || "button",
      openMs: openedAtMs ? Date.now() - openedAtMs : undefined,
    }));
  };

  /* ================================================================
     抽屉拖拽(pointer events:触摸 / 鼠标 / 触控笔通吃)
     ================================================================ */
  /* 拖拽与吸附交给 panel-shared.js:批注面板用同一套手势、阈值与吸附曲线,
     免得两份实现各改各的、手感逐渐分叉。几何仍由这边算 —— 助手的 peek
     高度取决于输入条实测高度,共享件只吃 getMetrics() 回调。

     共享件里的 inDragZone 规则与原实现一致:手柄任意位置可拖;头部空白可拖,
     但头部按钮上不拖(按钮要能点)。 */
  const SHARED = window.__aipmPanels || null;
  if (SHARED === null) {
    /* mkdocs.yml 的 extra_javascript 里 panel-shared.js 必须排在本文件之前 */
    console.error("[aipm-chat] panel-shared.js 未加载:抽屉拖拽与面板互斥不可用");
  } else {
    SHARED.attachSheetDrag({
      panel: panel,
      gripSelector: ".aipm-chat__grip",
      headSelector: ".aipm-chat__head",
      order: ORDER,
      snapMs: SNAP_MS,
      minHeight: SHEET_MIN_H,
      closeRatio: CLOSE_RATIO,
      swipeV: SWIPE_V,
      isActive: () => mode === "sheet" && open,
      getMetrics: () => metrics(),
      getSnap: () => snap,
      setSnap: (next, afterDrag) => setSnap(next, afterDrag),
      onCompactChange: (compact) => panel.classList.toggle("is-compact", compact),
      /* 遮罩跟着手指走:与批注面板同一套(值也取自共享件的 SCRIM_AT / snapLerp),
         两个面板占同一块屏幕区域、互相 claim,表现必须一致。 */
      onDragStart: () => {
        cancelAnimationFrame(snapFrame);
        panel.classList.remove("is-snapping");
        els.scrim.classList.add("is-dragging");
      },
      onDragEnd: () => els.scrim.classList.remove("is-dragging"),
      onDragHeight: (h, m) => {
        els.scrim.style.opacity = String(
          SHARED.snapLerp(SHARED.ORDER, m, h, SHARED.SCRIM_AT)
        );
      },
      markSnapping: markSnapping,
      clearDragHeight: clearDragHeight,
      onClose: (via) => closePanel(via)
    });
  }

  /* ================================================================
     复制 / 重新生成(气泡下方常驻操作行)
     ================================================================ */
  const copyText = async (s) => {
    try {
      await navigator.clipboard.writeText(s);
      return true;
    } catch (e) {
      /* 旧环境降级:临时 textarea + execCommand */
      try {
        const ta = document.createElement("textarea");
        ta.value = s;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
      } catch (e2) {
        return false;
      }
    }
  };

  const showActions = (t, rawText) => {
    t.actions.hidden = false;
    t.copy.onclick = async () => {
      const ok = await copyText(rawText || "");
      t.copy.classList.add("is-copied");
      t.copy.title = ok ? "已复制" : "复制失败";
      setTimeout(() => {
        t.copy.classList.remove("is-copied");
        t.copy.title = "复制";
      }, 1600);
    };
    t.regen.onclick = () => regenerate(t.wrap);
  };

  /* 重新生成:截断该回答之后的历史,重发其上方那条用户消息、页面与语境。 */
  const regenerate = (aiWrap) => {
    if (streaming || !aiWrap.isConnected || !conversationActive()) return;
    let prev = aiWrap.previousElementSibling;
    while (prev && !prev.classList.contains("aipm-chat__msg--user"))
      prev = prev.previousElementSibling;
    const idx = prev && prev.getAttribute("data-hidx");
    const rec = idx != null && history[+idx] ? history[+idx] : null;
    if (rec == null) return;
    history.length = +idx + 1;
    persist();
    let n = prev.nextElementSibling;
    while (n) {
      const nx = n.nextElementSibling;
      n.remove();
      n = nx;
    }
    runTurn(rec.content, rec.context || [], rec.page);
  };

  const PROPOSAL_VISIBILITIES = ['local', 'private', 'public'];

  /** 一条建议读不读得出来。线上的东西(SSE 帧 / localStorage 里的历史)都要过这里,
      过不了的不渲染成卡 —— 面板那边还会再校验一遍,两边各自成立。 */
  const isProposalShaped = (p) =>
    !!p && typeof p === "object" &&
    typeof p.id === "string" && p.id !== "" &&
    typeof p.page === "string" &&
    typeof p.quote === "string" &&
    typeof p.body === "string" &&
    (p.scope === "text" || p.scope === "page") &&
    PROPOSAL_VISIBILITIES.includes(p.visibility);

  const addProposalCard = (wrap, proposal, historical = false) => {
    if (typeof proposal.requestId !== 'string' ||
        !/^[A-Za-z0-9_-]{8,128}$/.test(proposal.requestId)) {
      throw new Error('proposal request identity unavailable');
    }
    const protectedCard = document.createElement('div');
    const owner = conversation;
    const activeCard = () => owner === conversation && protectedCard.isConnected && conversationActive();
    protectedCard.className = 'aipm-chat__proposal';
    const previewHost = document.createElement('div');
    previewHost.className = 'aipm-chat__proposal-preview';
    protectedCard.append(previewHost);
    const preview = createConfirmationView(previewHost, null, { preview: true,
      onLocate: () => {
        notice.textContent = '';
        if (!window.__aipmAnno.jumpToQuote(proposal)) {
          notice.textContent = proposal.page !== location.pathname
            ? '请在草稿所属页面定位原文。' : '未找到对应原文，页面内容可能已更新。';
          return;
        }
        if (mode === 'sheet') {
          setSnap('peek');
          els.grip.focus({ preventScroll: true });
        }
        else if (mode === 'overlay') closePanel();
      } });
    preview.update({ title: proposal.scope === 'page' ? '评论草稿' : '批注草稿',
      target: proposal.scope === 'text' ? proposal.quote : '', body: proposal.body,
      color: proposal.color ?? 'yellow', style: proposal.style ?? 'highlight' });
    const choice = proposalEntry.visibilityChoice(proposal);
    let selectedVisibility = choice.visibility;
    let choiceLocked = choice.locked;
    const footer = document.createElement('div');
    footer.className = 'aipm-chat__proposal-foot';
    const choices = document.createElement('select');
    choices.className = 'aipm-chat__proposal-vis';
    choices.setAttribute('aria-label', '批注可见范围');
    choices.disabled = choiceLocked;
    for (const { visibility, label } of [
      { visibility: 'local', label: '仅本机' },
      { visibility: 'private', label: '私有' },
      { visibility: 'public', label: '公开' }
    ]) {
      const option = document.createElement('option');
      option.value = visibility;
      option.textContent = label;
      choices.append(option);
    }
    choices.value = selectedVisibility;
    choices.addEventListener('change', () => {
      if (!activeCard() || open.disabled || choiceLocked) {
        choices.value = selectedVisibility;
        return;
      }
      proposalEntry.chooseVisibility(proposal, choices.value);
      selectedVisibility = choices.value;
    });
    const open = document.createElement('button');
    open.className = 'aipm-chat__proposal-accept';
    open.type = 'button';
    open.textContent = '采纳';
    const notice = document.createElement('span');
    notice.className = 'aipm-chat__proposal-state';
    notice.setAttribute('role', 'status');
    notice.setAttribute('aria-live', 'polite');
    footer.append(choices, open);
    protectedCard.append(footer, notice);
    wrap.appendChild(protectedCard);
    open.addEventListener('click', async (event) => {
      if (!event.isTrusted || open.disabled || !activeCard()) return;
      if (proposal.page !== location.pathname) {
        notice.textContent = '这条建议不在当前页面，请返回原文后采纳。';
        protectedCard.dataset.state = 'warning';
        return;
      }
      selectedVisibility = choices.value;
      proposalEntry.chooseVisibility(proposal, selectedVisibility, { lock: true });
      choiceLocked = true;
      protectedCard.dataset.state = 'loading';
      notice.textContent = '正在打开确认界面…';
      open.disabled = true;
      choices.disabled = true;
      const submittedVisibility = selectedVisibility;
      const chosenProposal = { ...proposal, visibility: submittedVisibility };
      const entry = proposalEntry;
      try {
        const frame = entry.mount({ proposal: chosenProposal, historical, host: protectedCard });
        preview.dispose();
        previewHost.remove();
        footer.hidden = true;
        frame.addEventListener('load', () => frame.focus(), { once: true });
        notice.textContent = '';
      } catch (error) {
        if (['authentication required', 'original identity unavailable'].includes(error.message) &&
            !window.__aipmAnnoAuth.user() &&
            (!historical || entry?.hasPendingProposal(chosenProposal) || entry?.hasLoginDraft(chosenProposal))) {
          const login = document.createElement('button');
          login.className = 'aipm-chat__proposal-accept';
          login.type = 'button';
          login.textContent = '登录后手动恢复';
          login.addEventListener('click', (action) => {
            if (!action.isTrusted || !activeCard()) return;
            if (chosenProposal.page !== location.pathname) {
              notice.textContent = '这条建议不在当前页面，请返回原文后登录。';
              return;
            }
            entry.loginDraft(chosenProposal);
          });
          protectedCard.append(login);
          notice.textContent = '登录回跳后，请在历史建议卡中手动确认。';
          protectedCard.dataset.state = 'warning';
          return;
        }
        if (!['original proposal evidence unavailable', 'unknown request evidence unavailable',
          'original identity unavailable', 'recovery evidence unavailable', 'authentication required',
          'request already recorded'].includes(error.message)) throw error;
        notice.textContent = '原请求依据不足或身份已变化；未提交。';
        protectedCard.dataset.state = 'error';
      }
    });
    scrollBottom(false);
    return protectedCard;
  };

  /* ================================================================
     发送与流式接收
     ================================================================ */
  /* 发送按钮可用性:非流式且无文本且无附件时禁用 */
  const updateSendState = () => {
    els.send.disabled = !conversation || (!streaming && !els.input.value.trim() && !attachments.length);
  };

  const setStreamingUI = (on) => {
    streaming = on ? { ac: new AbortController() } : null;
    els.send.classList.toggle("is-stop", !!on);
    els.send.title = on ? "停止生成" : "发送";
    els.send.setAttribute("aria-label", on ? "停止生成" : "发送");
    els.send.innerHTML = on ? STOP_ICON : SEND_ICON;
    els.send.disabled = false;
  };

  /* 一轮问答:用户消息已入 history(由 postUser / regenerate 负责),
     这里只负责 AI 气泡与流式接收。context 是这一轮随行的语境条目。 */
  const runTurn = async (message, context, page) => {
    if (!conversationActive()) return;
    const owner = conversation;
    const myTurn = ++turnSeq;             // 捕获本 turn 令牌:清空/新 turn 后本 turn 失效
    const t = addAiBubble();
    const ctx = { acc: "", sources: t.sources, sourceList: [], requestId: null, proposals: [], summary: null };
    let finished = false;                 // 收尾只执行一次(done/error/流自然结束)
    setThinking(t.md);
    setStreamingUI(true);
    const requestSignal = streaming.ac.signal;
    clearEmpty();
    track("assistant_message_send", env());
    stickBottom = true;
    scrollBottom(true);

    const body = {
      message,
      // 最近的轮次(不含本条);语境不进 history —— 它是随行的,不是对话内容
      history: history.slice(0, -1).slice(-HISTORY_SEND)
        .filter(m => m.role !== 'assistant' || !m.terminal || m.terminal === 'done')
        .map((m) => ({ role: m.role, content: m.content })),
    };
    if (typeof page === "string") body.page = page;
    const summaryTurn = history.findLast(turn => turn.summary?.page === page);
    /* 显式语境为空时省略 context；本轮页面单独发送。 */
    const wire = CTX && context && context.length ? CTX.toPayload(context) : [];
    if (wire.length) body.context = wire;

    /* 收尾统一出口:失效 turn(清空/新 turn 后)不再写 history/DOM,
       避免"只有回答、没有对应问题"的孤儿历史;但流式状态必须复位,
       否则清空后发送按钮仍卡在"停止生成" */
    let retained = null;
    const retainProposalTurn = (content, terminal, errorCode) => {
      if (myTurn !== turnSeq || owner !== conversation || !conversationActive()) return;
      if (!retained) {
        retained = { role: 'assistant' };
        history.push(retained);
        t.wrap.setAttribute('data-hidx', history.length - 1);
      }
      Object.assign(retained, { content, terminal, errorCode,
        summary: ctx.summary || undefined,
        summaryFingerprint: ctx.summary ? ctx.summaryFingerprint : undefined,
        model: ctx.model,
        sources: ctx.sourceList.length ? ctx.sourceList : undefined,
        proposals: ctx.proposals.length ? ctx.proposals : undefined });
      persist();
    };
    const finish = (assistantText, errorCode = 'network') => {
      if (finished) return;
      finished = true;
      if (myTurn !== turnSeq || owner !== conversation || !conversationActive()) return;
      if (ctx.searching) {
        ctx.webStatus = "联网搜索未完成。";
        renderSources(ctx);
      }
      if (assistantText || ctx.proposals.length || ctx.summary) {
        retainProposalTurn(assistantText ?? ctx.acc, assistantText === null ? 'error' : 'done',
          assistantText === null ? errorCode : undefined);
      }
      setStreamingUI(false);
      updateSendState();
      showActions(t, assistantText || ctx.acc || "");
      track("assistant_message_stream_end", Object.assign(env(), {
        ok: !!assistantText,
        chars: (assistantText || ctx.acc || "").length,
        sources: ctx.sourceList.length,
      }));
    };

    let headers;
    try {
      const assistant = ai.request('assistant');
      headers = { "Content-Type": "application/json", ...assistant.headers };
      const summaries = ai.request('summary', { optional: true });
      const continuing = summaries && summaryTurn?.summaryFingerprint === summaries.fingerprint;
      const askingForSummary = /总结|摘要|精读|概括|思维导图|脑图|内容提要|summari[sz]e|summary|mind ?map/iu.test(message);
      if (continuing) body.summaryRevision = summaryTurn.summary.revision;
      if (summaries && (!summaries.personal || continuing || askingForSummary)) {
        Object.assign(headers, summaries.headers);
        ctx.summaryFingerprint = summaries.fingerprint;
      } else body.allowSummary = false;
      body.webMode = assistant.search;
    } catch (error) {
      t.bubble.classList.add('is-error');
      t.md.textContent = error.message;
      finish(null, 'model_config');
      return;
    }
    try {
      const acceptance = await refreshLocalAcceptance(requestSignal);
      if (myTurn !== turnSeq || owner !== conversation || !conversationActive()) return;
      if (acceptance && (acceptance.halted || (acceptance.limit !== null && acceptance.sent >= acceptance.limit))) {
        t.bubble.classList.add('is-error');
        t.md.textContent = acceptance.halted ? '本机验收模型连接已停止，请联系环境维护者检查。' : ERROR_TEXT.acceptance_limit;
        finish(null, 'acceptance_limit');
        return;
      }
      const annotationToken = owner.token;
      if (typeof annotationToken === "string" && annotationToken.length > 0)
        headers["X-AIPM-Annotation-Token"] = annotationToken;
      const res = await fetch(API_BASE + "/api/chat", {
        method: "POST",
        redirect: "error",
        headers,
        body: JSON.stringify(body),
        signal: requestSignal,
      });
      const ctype = res.headers.get("content-type") || "";
      if (!res.ok || ctype.indexOf("text/event-stream") === -1) {
        // 预校验失败:纯 JSON 响应(400/403/413/429/503)
        let code = "";
        try { const j = await res.json(); code = j.error || j.code || ""; } catch (e) { /* 非 JSON 也兜住 */ }
        const msg = code && ERROR_TEXT[code]
          ? ERROR_TEXT[code] + (code === "rate_limited" && res.headers.get("Retry-After")
              ? `(${res.headers.get("Retry-After")} 秒后可重试)`
              : "")
          : httpErrorText(res.status, res.headers.get("Retry-After"));
        t.bubble.classList.add("is-error");
        t.md.innerHTML = escapeHtml(msg);
        track("assistant_panel_error", Object.assign(env(), { status: res.status, code: code || undefined }));
        finish(null, code);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const feed = parseSse((event, data) => {
        if (myTurn !== turnSeq || finished || owner !== conversation || !conversationActive()) return;
        switch (event) {
          case "ready":
            ctx.requestId = data.requestId || null;
            if (typeof data.model === 'string') ctx.model = data.model.slice(0, 160);
            break;
          case "sources":
            if (data.kind === 'web') {
              ctx.searching = data.state === 'searching';
              ctx.webStatus = ctx.searching ? '正在查询外部资料…'
                : data.state === 'error' ? '联网搜索失败，本次检索没有返回资料。'
                : data.results?.length ? '' : '本次检索未找到相关网页。';
            }
            ctx.sourceList = mergeSources(ctx.sourceList, (data.results || []).map(item => ({
              ...item, kind: data.kind, read: data.state === 'read',
            })));
            renderSources(ctx);
            scrollBottom(false);
            break;
          case "summary":
            if (requestSignal.aborted || !window.__aipmSummary.isSummary(data.summary) ||
                data.summary.page !== page || !['mindmap', 'reading'].includes(data.view)) {
              throw new Error('invalid article summary event');
            }
            ctx.summary = data.summary;
            retainProposalTurn(ctx.acc, 'pending');
            retained.summaryView = data.view;
            persist();
            t.md.innerHTML = ctx.acc ? mdLite(ctx.acc) : '';
            renderSummary(t, retained);
            scrollBottom(false);
            break;
          case "proposal":
            /* 一条待确认的批注建议。形状过不了的直接不渲染 —— 采纳那一步在批注
               面板里还会再校验一遍,两边各自成立。 */
            if (isProposalShaped(data) && data.page === page && !ctx.proposals.some((p) => p.id === data.id)) {
              data.requestId = crypto.randomUUID();
              proposalEntry.rememberProposal(data, page);
              ctx.proposals.push(data);
              retainProposalTurn(ctx.acc, 'pending');
              addProposalCard(t.wrap, data);
            }
            break;
          case "delta":
            if (data.text) {
              ctx.acc += data.text;
              t.md.innerHTML = mdLite(ctx.acc);
              scrollBottom(false);
            }
            break;
          case "done":
            t.md.innerHTML = ctx.acc ? mdLite(ctx.acc) : "";
            t.meta.textContent = fmtUsage(data, ctx.model);
            finish(ctx.acc);
            if (hasLocalAcceptanceStatus()) void refreshLocalAcceptance();
            break;
          case "error":
            track("assistant_panel_error", Object.assign(env(), { code: data.code }));
            t.bubble.classList.add("is-error");
            t.md.innerHTML =
              (ctx.acc ? mdLite(ctx.acc) : "") +
              (ERROR_TEXT[data.code] ? `<p>${escapeHtml(ERROR_TEXT[data.code])}</p>` : "");
            finish(null, data.code);
            if (hasLocalAcceptanceStatus()) void refreshLocalAcceptance().then((status) => {
              if (status && status.limit !== null && status.sent >= status.limit && t.wrap.isConnected) t.md.textContent = ERROR_TEXT.acceptance_limit;
            });
            break;
        }
      });
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        feed(decoder.decode(value, { stream: true }));
      }
      feed(decoder.decode());
      /* 流自然结束但未收到 done/error 帧:补收尾,否则 streaming 永不复位,
         发送按钮永远停在"停止生成";finished 标志保证 done 后的正常收尾
         不重复执行 */
      if (!finished) {
        t.md.innerHTML = ctx.acc ? mdLite(ctx.acc) : "";
        finish(ctx.acc);
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        t.bubble.classList.add("is-error");
        t.md.innerHTML = (ctx.acc ? mdLite(ctx.acc) : "") + "<p>已中断</p>";
      } else {
        t.bubble.classList.add("is-error");
        t.md.innerHTML = (ctx.acc ? mdLite(ctx.acc) : "") +
          `<p>${escapeHtml(ERROR_TEXT.network)}</p>`;
      }
      finish(null);
    }
  };

  /* 从页面优先态(peek)直接发问:自动升到半开,否则回答在面板外不可见 */
  const raiseForSend = () => {
    if (mode === "sheet" && open && snap === "peek") setSnap("half");
  };

  /* 用户消息入 history + 渲染气泡(语境按条列出,附件以 [附件] 文本附注进消息体) */
  const postUser = (text, files, context) => {
    if (!conversationActive()) return;
    let sent = text;
    if (files && files.length) {
      const note = files.map((f) => `${f.name}(${f.size != null ? fmtSize(f.size) : "?"})`).join(", ");
      sent = text ? `${text}\n\n[附件] ${note}` : `[附件] ${note}`;
    }
    const page = CTX ? CTX.normalizePage(location.pathname) : location.pathname;
    const ctxItems = context && context.length ? context.filter((item) => item.page === page) : [];
    history.push({ role: "user", content: sent, context: ctxItems, page });
    const wrap = addUserBubble(text, files, ctxItems);
    wrap.setAttribute("data-hidx", history.length - 1);
    persist();
    raiseForSend();
    runTurn(sent, ctxItems, page);
  };

  const submit = () => {
    if (streaming || !conversationActive()) return;
    pruneCtxForPage();
    const text = els.input.value.trim();
    if (!text && !attachments.length) return;
    els.input.value = "";
    autosize();
    const files = attachments.slice();
    const context = pendingCtx.slice();
    attachments = [];
    pendingCtx = [];
    renderAttach();
    renderCtx();
    postUser(text, files, context);
  };

  /* ================================================================
     附件(纯 UI:文件选择 / 拖拽 / chips,发送时并入消息文本)
     ================================================================ */
  const fmtSize = (n) => {
    if (n == null) return "";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1024 / 1024).toFixed(1) + " MB";
  };

  const addFiles = (list) => {
    if (!conversationActive()) return;
    for (const f of list || []) {
      if (!f || !f.name) continue;
      if (attachments.some((a) => a.name === f.name && a.size === f.size)) continue;
      if (attachments.length >= ATTACH_MAX) break;
      attachments.push({ name: f.name, size: f.size, type: f.type || "" });
    }
    renderAttach();
  };

  const renderAttach = () => {
    els.attachbar.textContent = "";
    for (const a of attachments) {
      const chip = document.createElement("span");
      chip.className = "aipm-chat__attach-chip";
      chip.title = a.name + " (" + fmtSize(a.size) + ")";
      chip.innerHTML = FILE_ICON + '<span class="aipm-chat__attach-name"></span>';
      chip.querySelector(".aipm-chat__attach-name").textContent = a.name;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "aipm-chat__attach-x";
      rm.title = "移除附件";
      rm.setAttribute("aria-label", "移除附件 " + a.name);
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        attachments = attachments.filter((x) => x !== a);
        renderAttach();
      });
      chip.appendChild(rm);
      els.attachbar.appendChild(chip);
    }
    els.attachbar.hidden = attachments.length === 0;
    els.attach.classList.toggle("is-active", attachments.length > 0);
    updateSendState();
  };

  let attachmentOwner = null;
  els.attach.addEventListener("click", () => {
    if (!conversationActive()) return;
    attachmentOwner = conversation;
    els.file.click();
  });
  els.file.addEventListener("change", () => {
    if (attachmentOwner === conversation) addFiles(els.file.files);
    attachmentOwner = null;
    els.file.value = "";
  });
  els.composer.addEventListener("dragover", (e) => {
    e.preventDefault();
    els.composer.classList.add("is-dragover");
  });
  els.composer.addEventListener("dragleave", () => {
    els.composer.classList.remove("is-dragover");
  });
  els.composer.addEventListener("drop", (e) => {
    e.preventDefault();
    els.composer.classList.remove("is-dragover");
    addFiles(e.dataTransfer && e.dataTransfer.files);
  });

  /* ================================================================
     语境(与批注面板互通)
     ----------------------------------------------------------------
     批注面板点「问助手」→ window.__aipmChat.attachContext(item) → 条目落到输入条
     上方这条语境条里,随下一次提问以 body.context 发出去。条目的形状、去重与
     「仅本机不出本机」那道边界都在 context-item.js,这里只负责摆与发。

     语境随本轮消息发送后从输入区清空。历史消息保留本轮语境,供查看与重新生成。
     ================================================================ */
  let pendingCtx = [];
  const expandedCtx = new Set();

  const renderCtx = () => {
    for (const id of expandedCtx) {
      if (!pendingCtx.some((item) => item.id === id)) expandedCtx.delete(id);
    }
    els.ctxbar.textContent = "";
    for (const item of pendingCtx) {
      const expanded = expandedCtx.has(item.id);
      const category = item.kind === "annotation" ? "批注"
        : item.kind === "selection" ? "选中文字"
        : item.kind === "summary" ? "AI 总结主题"
        : { mermaid: "Mermaid 图", svg: "SVG 图", image: "图片" }[item.chart];
      const chip = document.createElement("span");
      chip.className = "aipm-chat__ctx-chip";
      chip.classList.toggle("is-expanded", expanded);
      chip.setAttribute("data-kind", item.kind);
      const label = document.createElement("span");
      label.className = "aipm-chat__ctx-kind";
      label.textContent = expanded ? CTX.labelOf(item) : category;
      const text = document.createElement("span");
      text.className = "aipm-chat__ctx-text";
      const fullText = [item.quote, item.body, item.source].filter(Boolean).join("\n\n");
      text.textContent = fullText;
      text.hidden = !expanded;
      const view = document.createElement("button");
      view.type = "button";
      view.className = "aipm-chat__ctx-view";
      view.title = "展开／收起语境：" + category;
      view.setAttribute("aria-label", view.title);
      view.setAttribute("aria-expanded", String(expanded));
      view.append(label, text);
      view.addEventListener("click", () => {
        const expanded = chip.classList.toggle("is-expanded");
        if (expanded) expandedCtx.add(item.id);
        else expandedCtx.delete(item.id);
        view.setAttribute("aria-expanded", String(expanded));
        label.textContent = expanded ? CTX.labelOf(item) : category;
        text.hidden = !expanded;
        if (expanded && mode === "sheet") setSnap("expanded");
        applyMetrics();
      });
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "aipm-chat__ctx-x";
      rm.title = "移除这条语境";
      rm.setAttribute("aria-label", "移除语境：" + category);
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        const index = pendingCtx.findIndex((entry) => entry.id === item.id);
        pendingCtx = CTX.remove(pendingCtx, item.id);
        renderCtx();
        const next = els.ctxbar.children[Math.min(index, pendingCtx.length - 1)];
        if (next) next.querySelector(".aipm-chat__ctx-x").focus();
        else els.input.focus();
        updateSendState();
        applyMetrics();
      });
      chip.append(view, rm);
      els.ctxbar.appendChild(chip);
    }
    els.ctxbar.hidden = pendingCtx.length === 0;
  };

  /* localStorage 里的语境可能来自旧版本、被手工改坏,或者是从别处恢复出来的
     「仅本机」条目:形状与那道边界都在 context-item.js 的 sanitize 里,这里不
     重写一遍 —— 多一处判断就多一处改漏的机会。 */
  const sanitizeCtx = (list) => (CTX ? CTX.sanitize(list) : []);

  /**
   * 批注面板的入口。返回 {ok} 或 {ok:false, code} —— 语境条满了要让人知道,
   * 不然点下去什么都不发生。话由调用方(批注面板的 toast)去说,这里不弹窗。
   *
   * 语境不参与发送按钮的可用性:提问必须有文字,光有语境发不出去。
   */
  const attachContext = (item) => {
    if (CTX === null || !conversationActive()) return { ok: false, code: "unavailable" };
    const res = CTX.upsert(pendingCtx, item);
    if (!res.ok) return res;
    pendingCtx = res.items;
    renderCtx();
    return res;
  };

  /**
   * 换页时把不属于新页的语境收掉。
   *
   * 条目说的是「正在读的这一页上的一段话」,而面板 append 在 body 上、instant
   * 导航又不换它 —— 不主动收,在页面 A 送进来的那段话会跟着下一次提问发出去,
   * 而用户此刻读的是页面 B。历史消息里已经发出去的那些不动:它们是「当时拿哪段
   * 话问的」的记录,「重新生成」要按原样重发。
   *
   * 逐条比 page 而不是整条清空:页内锚点跳转不算换页,那一页的语境该留着。
   */
  const pruneCtxForPage = () => {
    if (CTX === null || pendingCtx.length === 0) return;
    const page = CTX.normalizePage(location.pathname);
    const left = pendingCtx.filter((it) => it.page === page);
    if (left.length === pendingCtx.length) return;
    pendingCtx = left;
    renderCtx();
    updateSendState();
  };

  /* ================================================================
     视口 / 软键盘
     ================================================================ */
  let kbOpen = false;
  let kbSnap = null;

  /* 软键盘:抽屉形态下按可视区高度收窄面板,至少升到近全屏保证输入框可见;
     键盘收起后回到弹出前的停靠点(期间用户主动切过则以用户为准) */
  const syncKeyboard = () => {
    const vv = window.visualViewport;
    if (!vv || mode !== "sheet") {
      kbOpen = false;
      kbSnap = null;
      panel.style.bottom = "";        // 非抽屉形态/无键盘:高度锚点交回 CSS
      return;
    }
    /* iOS 键盘不改变布局视口(innerHeight 不变),面板贴布局视口底部会被键盘盖住 ——
       键盘抬起时把底边抬到可视区底部(keyboard 高度),高度再按可视区算 */
    const covered = Math.round((window.innerHeight || 0) - vv.height - vv.offsetTop);
    const isOpen = covered > 120;
    panel.style.bottom = isOpen ? covered + "px" : "";
    applyMetrics();
    if (isOpen === kbOpen) return;
    kbOpen = isOpen;
    if (isOpen) {
      kbSnap = snap;
      track("assistant_keyboard_open", env());
      if (snap !== "expanded") setSnap("expanded");
    } else {
      const back = kbSnap;
      kbSnap = null;
      if (back && back !== snap && open) setSnap(back);
    }
  };

  const onViewportChange = () => {
    applyMode();
    syncKeyboard();
    autosize();                                     // 视口/断点变了,输入条换行状态可能变
  };
  panel.addEventListener("transitionend", (event) => {
    if (mode !== "sheet" || event.target !== panel) return;
    if (event.propertyName === "height" || event.propertyName === "transform") applyMetrics();
  });
  /* 输入条高度会随多行输入 / 附件 chips 变化,peek 高度要跟着重算 */
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      if (mode !== "sheet") return;
      if (panel.classList.contains("is-dragging") || panel.classList.contains("is-snapping")) return;
      applyMetrics();
    }).observe(els.composer);
  }
  window.addEventListener("resize", onViewportChange, { passive: true });
  window.addEventListener("orientationchange", onViewportChange, { passive: true });
  MQ_DOCK.addEventListener("change", onViewportChange);
  MQ_SHEET.addEventListener("change", onViewportChange);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncKeyboard, { passive: true });
  }

  /* ================================================================
     FAB 拖拽:按住跟手(越拉越沉),松手弹回原位(issue #72)
     外观/位置一律照旧,这里只加交互。锚点在 CSS(right/bottom),这里只写
     transform —— 于是「回原位」就是清掉 inline transform、把 transform 交回
     CSS,不需要在 JS 里记锚点坐标(锚点还会被别的面板改:批注面板停靠时给 FAB
     让位,见 annotation.css)。位移一律按指针增量算,跟手期间不做布局测量,也不
     量视口:位移被橡皮筋压在 DRAG_RANGE(20px)的渐近线之下,而锚点离视口边至少
     25px。姿态只做「拎起来」(略微放大 + 更深的投影),不做旋转 —— 胶囊始终水平。
     收手不依赖单一事件:pointerup/cancel、捕获被收回、窗口失焦、页面切后台,
     以及「move 时指针已经不按了」都会结算,丢一个事件不会把拖拽黏住。
     ================================================================ */
  const DRAG_SLOP = 4;            // px:超过才算拖拽,之内仍是「点了一下」
  const DRAG_RANGE = 20;          // px:橡皮筋的渐近线 —— 拉得再远也只逼近它,够不到
  const DRAG_LIFT = 1.04;         // 拎起来时略微放大(静息 1 / hover 1.05),不旋转
  const DRAG_BACK_MS = 460;       // 与 CSS --aipm-chat-drag-back 一致

  let drag = null;                // {id, x0, y0, px, py, moved};px/py 是等效拉力,不是位移
  let dragReturn = 0;             // 回弹收尾定时器(清 is-returning)
  let dragSwallow = false;        // 这一段指针序列拖过了 → 随后那次 click 不算数

  /* 橡皮筋阻力:不做硬限位,而是「越往外拉,每多拉 1px 换到的位移越少」。
     位移 = R·pull/(pull+R) —— 在原点导数正好是 1,所以小位移仍然 1:1 跟手、
     不会一上来就发黏;之后逐段变沉,以 DRAG_RANGE 为渐近线:拉到天边也只逼近
     20px,永远越不过去。既飞不出去,也没有「顶住不动」的那一下顿挫。 */
  const dragRubber = (pull) => DRAG_RANGE * pull / (pull + DRAG_RANGE);

  /* 反解:当前位移 → 等效拉力(橡皮筋的逆函数)。
     回弹还没停时被按住,先反解出此刻的等效拉力、再叠加这次的指针增量、重新正解,
     于是接手点是连续的 —— 非线性映射也不会让胶囊跳一下。 */
  const dragUnrubber = (offset) => {
    const o = Math.min(offset, DRAG_RANGE * 0.999);
    return DRAG_RANGE * o / (DRAG_RANGE - o);
  };

  /* 写 inline transform:只有相对锚点的位移(静息 0,0)与「拎起来」的轻微放大
     —— 不旋转:胶囊始终保持水平,拖拽时只是被轻轻提起来一点 */
  const dragPlace = (x, y, scale) => {
    fab.style.transform = "translate3d(" + x + "px," + y + "px,0)" +
      (scale && scale !== 1 ? " scale(" + scale + ")" : "");
  };

  /* 当前实际落在 FAB 上的位移(回弹途中被按住时要用它接着走,不能跳回起点) */
  const dragMatrix = () => {
    const t = getComputedStyle(fab).transform;
    if (!t || t === "none") return null;
    try {
      return new DOMMatrixReadOnly(t);
    } catch (err) {
      return null;
    }
  };

  fab.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;   // 只跟主键
    dragSwallow = false;                                       // 新手势,重新计
    clearTimeout(dragReturn);
    fab.classList.remove("is-returning");
    const m = dragMatrix();
    const ox = m ? m.m41 : 0;
    const oy = m ? m.m42 : 0;
    const off = Math.hypot(ox, oy);
    /* 把此刻的实际位移换算回等效拉力,接着往下拉(位移 0 时拉力也是 0) */
    const pull = off > 0 ? dragUnrubber(off) : 0;
    drag = {
      id: e.pointerId, x0: e.clientX, y0: e.clientY,
      px: off > 0 ? ox / off * pull : 0, py: off > 0 ? oy / off * pull : 0,
      moved: false
    };
    /* 捕获只是为了「拖出元素也还能收到 move」;万一没拿到(指针已不活跃、元素
       不可见),后面的兜底照样能收手,不能因为这一步失败把拖拽卡住 */
    try {
      fab.setPointerCapture(e.pointerId);
    } catch (err) {
      /* 忽略:不影响本次拖拽 */
    }
  });

  /* 收手:一次拖拽只结算一次。下面几个入口(指针抬起 / cancel / 捕获被系统收回 /
     窗口失焦 / 页面切到后台)都走这里,重复调用没有副作用 —— 丢一个事件也不会把
     拖拽状态卡住。e 可以省略(那种情况下按「当前这次拖拽」结算)。 */
  const dragRelease = (e) => {
    const d = drag;
    if (!d) return;                                            // 已经结算过
    const id = e && e.pointerId !== undefined ? e.pointerId : d.id;
    if (id !== d.id) return;                                   // 别的指针,不关它的事
    drag = null;
    if (fab.hasPointerCapture(id)) fab.releasePointerCapture(id);
    if (!d.moved) return;                                      // 只是一下点击:交给 click
    dragSwallow = true;
    fab.classList.remove("is-dragging");
    fab.classList.add("is-returning");
    fab.style.transform = "";                                  // 交回 CSS:回正 + 吸回原位
    dragReturn = setTimeout(() => fab.classList.remove("is-returning"), DRAG_BACK_MS);
  };

  /* 指针还按着吗?鼠标与手写笔看 buttons;触摸的 buttons 各家实现不一致,不能当
     依据(触摸交给 pointerup/cancel 和下面的兜底)。 */
  const dragStillPressed = (e) => e.pointerType === "touch" || e.buttons !== 0;

  fab.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    /* 兜底一:指针已经不在按下了,说明 up 没送到我们这儿(在窗口外松手、松手时
       焦点在别的 App、落在内嵌 iframe 上……)。必须立刻收手 —— 否则胶囊会跟着
       一个没按键的光标一路走,而且永远停不下来:它一直在光标底下,于是永远收得到
       pointermove,自己把自己黏住了。 */
    if (!dragStillPressed(e)) {
      dragRelease(e);
      return;
    }
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.moved) {
      if (Math.abs(dx) < DRAG_SLOP && Math.abs(dy) < DRAG_SLOP) return;
      d.moved = true;
      fab.classList.add("is-dragging");                        // 过渡让位,开始跟手
    }
    /* 橡皮筋:先把「等效拉力」按指针增量累加(方向与大小都留着),
       再换算成胶囊实际该走的位移 —— 拉得越远,每 px 换到的位移越少,
       逼近 DRAG_RANGE 但永远够不到。锚点离视口边至少 1.25rem(25px),
       渐近线比它小,所以胶囊永远整颗留在屏幕内,不必再单独夹视口。 */
    const px = d.px + dx;
    const py = d.py + dy;
    const pull = Math.hypot(px, py);
    const k = pull > 0 ? dragRubber(pull) / pull : 0;
    dragPlace(px * k, py * k, DRAG_LIFT);
  });

  fab.addEventListener("pointerup", dragRelease);
  fab.addEventListener("pointercancel", dragRelease);
  /* 兜底二:up/cancel 未必落在 FAB 身上。window 捕获阶段再听一遍(捕获阶段先到
     window、再回到 FAB,两边都调也只结算一次);再补上三种会让 up 彻底消失的
     情况:系统收回指针捕获、窗口失焦、页面切到后台。 */
  window.addEventListener("pointerup", dragRelease, true);
  window.addEventListener("pointercancel", dragRelease, true);
  fab.addEventListener("lostpointercapture", dragRelease);
  window.addEventListener("blur", dragRelease);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) dragRelease();
  });

  /* ================================================================
     交互(打开 / 关闭 / Escape / 焦点环)
     ================================================================ */
  els.fab.addEventListener("click", (event) => {
    /* 刚拖过的那一下不算数:松手弹回不是「点击」 */
    if (dragSwallow) {
      dragSwallow = false;
      if (event.detail > 0) return;
    }
    /* 走注册表而不是直接 openPanel:批注面板开着时点 FAB 是「切到助手」,
       两个面板占同一块屏幕区域,不能同时存在 */
    if (SHARED) SHARED.claim("chat");
    else openPanel();
  });
  els.close.addEventListener("click", closePanel);
  els.scrim.addEventListener("click", () => {
    track("assistant_drawer_backdrop_close", env());
    closePanel("backdrop");
  });

  function clearConversation() {
    turnSeq++;
    streaming?.ac.abort();
    setStreamingUI(false);
    for (const record of history) summaryViews.get(record)?.dispose();
    history.length = 0;
    els.msgs.querySelectorAll('.aipm-chat__proposal iframe').forEach(frame => frame.remove());
    els.msgs.replaceChildren();
    addDisclaimer();
    updateSendState();
  }
  els.clear.addEventListener("click", () => {
    if (!conversationActive()) return;
    clearConversation();
    persist();
    ensureEmpty();
  });

  els.composer.addEventListener("submit", (e) => {
    e.preventDefault();
    if (streaming) streaming.ac.abort(); // 发送中按钮 = 停止
    else submit();
  });

  /* 输入框自适应高度(高度上限交给 CSS max-height,超出内部滚动)。
     顺带标出"已换行":前两段的输入条靠它决定按钮是垂直居中还是贴最后一行 */
  const autosize = () => {
    const el = els.input;
    const min = el.style.minHeight;
    el.style.minHeight = "0";           // 先压掉 CSS 的 min-height,量到的才是内容真高
    el.style.height = "auto";
    const h = el.scrollHeight;
    el.style.minHeight = min;
    el.style.height = h + "px";
    const cs = getComputedStyle(el);
    const oneLine = parseFloat(cs.lineHeight) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    els.composer.classList.toggle("is-multiline", h > oneLine + 1);
  };
  els.input.addEventListener("input", () => {
    autosize();
    updateSendState();
  });
  els.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault(); // 原生 textarea 对 Material 快捷键豁免,无冲突
      submit();
    }
  });

  document.addEventListener("keydown", (e) => {
    /* Escape 关闭面板(仅面板开时;IME 组字中的 Escape 交给输入法) */
    if (e.key === "Escape" && !e.isComposing && open) {
      closePanel();
      return;
    }
    /* 遮罩态焦点不逸出面板(浮层 / 抽屉半开、近全屏) */
    if (e.key !== "Tab" || !locked()) return;
    const items = panel.querySelectorAll(
      'button:not([disabled]), select:not([disabled]), textarea, input:not([type="hidden"]), a[href], [tabindex]:not([tabindex="-1"])');
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !panel.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  });

  /* ================================================================
     启动:恢复历史、渲染、初始形态
     ================================================================ */
  function renderHistory() {
    history.forEach((m, i) => {
      if (m.role === "user") {
        // 附件形态不持久化:恢复时按存入 history 的完整文本展示
        const wrap = addUserBubble(m.content, [], m.context || []);
        wrap.setAttribute("data-hidx", i);
      } else {
        const t = addAiBubble();
        if (!m.summary || m.terminal) t.md.innerHTML = mdLite(m.content);
        if (m.model) t.meta.textContent = m.model;
        if (m.sources?.length) renderSources({ sources: t.sources, sourceList: m.sources });
        if (m.summary) renderSummary(t, m);
        if (m.terminal === 'error' || m.terminal === 'pending') {
          t.bubble.classList.add('is-error');
          const message = ERROR_TEXT[m.errorCode] || '回答未完成，批注建议仍需手动确认。';
          t.md.innerHTML += `<p>${escapeHtml(message)}</p>`;
        }
        t.wrap.setAttribute("data-hidx", i);
        /* 建议卡在回答下面,与它刚才那一轮里的位置一致 */
        for (const p of (m.proposals || [])) addProposalCard(t.wrap, p, true);
        showActions(t, m.content);
      }
    });
    const draft = proposalEntry.restoreLoginDraft();
    if (isProposalShaped(draft) &&
        !history.some(turn => turn.proposals?.some(p => p.requestId === draft.requestId))) {
      const t = addAiBubble();
      t.md.textContent = '登录前选择的草稿，请核对后手动确认。';
      addProposalCard(t.wrap, draft, true);
    } else if (!history.length) ensureEmpty();
  }

  function syncConversation() {
    const next = currentConversation();
    if (conversation && next?.key === conversation.key && next.token === conversation.token) return;
    conversation = next;
    clearConversation();
    pendingCtx = [];
    expandedCtx.clear();
    attachments = [];
    attachmentOwner = null;
    els.input.value = "";
    els.file.value = "";
    els.composer.classList.remove('is-dragover', 'is-multiline');
    els.input.style.height = '';
    renderCtx();
    renderAttach();
    els.composer.inert = !next;
    els.clear.disabled = !next;
    if (next) {
      restore();
      renderHistory();
    } else {
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      status.textContent = '账号尚未通过验证，暂时无法查看或发送对话。';
      els.msgs.append(status);
    }
  }
  auth.onChange(syncConversation);
  window.addEventListener('storage', event => {
    if (event.key === 'aipm-anno-auth' || event.key === null) syncConversation();
  });
  window.addEventListener('pageshow', syncConversation);
  syncConversation();
  applyMode();
  if (hasLocalAcceptanceStatus()) void refreshLocalAcceptance();

  /* 登记到互斥注册表:批注面板打开时会调用 claim("annotation"),
     由注册表先 close("chat") 再开自己 —— 两个方向共用同一个动作。 */
  if (SHARED) {
    SHARED.attachDockResize(panel);
    SHARED.register("chat", {
      open: openPanel,
      close: closePanel,
      isOpen: () => open
    });
  }

  /**
   * 送语境的入口,调用方只有 annotation.js 的 askAssistant(见那里的注释)。
   *
   * attachContext 成功就已经把面板打开了 —— 走共享注册表的 claim,与点 FAB 是同
   * 一条路(先关掉批注面板再开助手,两个面板互斥);注册表不在时退回直接开。
   * 调用方因此不必、也不该再自己开一次面板:它手上只有这里导出的这几个成员。
   */
  function navigateSummary(page, anchor) {
    if (page === location.pathname) {
      const target = anchor ? document.getElementById(anchor) : document.querySelector('.md-content__inner');
      if (target) {
        if (!MQ_DOCK.matches) closePanel();
        target.scrollIntoView({ block: 'start' });
        target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
        return;
      }
    }
    location.assign(page + (anchor ? '#' + encodeURIComponent(anchor) : ''));
  }

  function renderSummary(turn, record) {
    const owner = conversation;
    summaryViews.get(record)?.dispose();
    const host = document.createElement('div');
    host.className = 'aipm-chat__summary';
    turn.bubble.querySelector('.aipm-chat__summary')?.remove();
    turn.md.after(host);
    const view = window.__aipmSummary.createView({
      host, navigate: navigateSummary, view: record.summaryView,
      onViewChange: selected => {
        if (owner !== conversation || !host.isConnected) return;
        record.summaryView = selected;
        persist();
      },
      continueChat: (summary, selection) => {
        if (owner !== conversation || !host.isConnected) return;
        const result = window.__aipmChat.openSummary(summary, selection);
        if (!result.ok) view.setError(result.message);
      },
    });
    view.setData(record.summary);
    summaryViews.set(record, view);
  }

  window.__aipmChat = {
    openSummary: (summary, selection = { view: 'mindmap' }) => {
      if (!conversationActive()) return { ok: false, message: '请在账号验证完成后继续讨论。' };
      if (!window.__aipmSummary.isSummary(summary) || summary.page !== location.pathname) {
        return { ok: false, message: '总结对应的文章已经变化，请重新打开总结。' };
      }
      if (streaming) return { ok: false, message: '请等待当前回答结束后继续讨论。' };
      if (!selection || !['mindmap', 'reading'].includes(selection.view)) {
        return { ok: false, message: '请选择思维导图或 AI 精读。' };
      }
      if (selection.index !== undefined) {
        const entries = selection.view === 'mindmap' ? summary.mindmap.branches : summary.reading.sections;
        if (!Number.isInteger(selection.index) || !entries[selection.index]) {
          return { ok: false, message: '所选主题不存在，请重新选择。' };
        }
        const entry = entries[selection.index];
        const source = selection.view === 'mindmap'
          ? ['思维导图主题：' + entry.label, '原文章节：#' + entry.anchor, ...entry.points].join('\n')
          : ['AI 精读主题：' + entry.heading, '原文章节：#' + entry.anchor, entry.explanation, ...entry.takeaways].join('\n');
        const topic = CTX.forSummary({ page: summary.page, title: summary.title, source,
          key: summary.revision + ':' + selection.view + ':' + selection.index });
        const result = CTX.upsert(pendingCtx, topic);
        if (!result.ok) return { ok: false, message: '语境数量已达上限，请移除部分语境后重试。' };
        pendingCtx = result.items;
        renderCtx();
      }
      const content = window.__aipmSummary.contextText(summary);
      const summaryFingerprint = ai.request('summary', { optional: true })?.fingerprint;
      let record = history.findLast(turn => turn.summary?.revision === summary.revision &&
        turn.summary.page === summary.page && turn.summaryFingerprint === summaryFingerprint);
      if (!record) {
        clearEmpty();
        const message = '一起阅读《' + summary.title + '》的 AI 总结。';
        const user = addUserBubble(message, [], []);
        user.setAttribute('data-hidx', history.length);
        history.push({ role: 'user', content: message, page: summary.page });
        const t = addAiBubble();
        t.wrap.setAttribute('data-hidx', history.length);
        record = { role: 'assistant', content, summary, summaryFingerprint, summaryView: selection.view };
        history.push(record);
        renderSummary(t, record);
        showActions(t, content);
        persist();
      }
      summaryViews.get(record).selectView(selection.view);
      SHARED.claim('chat');
      raiseForSend();
      els.input.focus();
      return { ok: true };
    },
    attachContext: (item) => {
      const res = attachContext(item);
      if (!res.ok) return res;
      if (SHARED) SHARED.claim("chat");
      else openPanel();
      raiseForSend();          // 抽屉停在页面优先态时升到半开,语境条与输入条才露出来
      els.input.focus();
      return res;
    },
    isOpen: () => open
  };

  /* 换页后把不属于新页的语境收掉。机制与批注面板的条子同一条:mkdocs-material 的
     document$ 在每次页面(含 instant 导航)就绪后发一次。没有它(未开 instant
     导航)时换页是整页重载,语境条本来就从头开始,不需要额外兜底。 */
  if (typeof document$ !== "undefined" && document$.subscribe) {
    document$.subscribe(pruneCtxForPage);
  }
})();
