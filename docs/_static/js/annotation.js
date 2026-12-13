/*
  AI-PM 批注面板(annotation.js,2026-09-20)

  取代原来嵌入的 hypothes.is 客户端:选中正文 → 高亮 + 写批注 + 回复/编辑/删除,
  高亮多色,并可选调用智能高亮让模型建议「哪里该高亮、用什么颜色」。

  面板有两个模式,由页头标题切换:
  - **批注**锚在正文的某一段上,列表按该段在正文里的位置排序;
  - **评论**针对整个页面(target.scope = "page"),不锚定任何文字,因此画不出
    高亮、也不会进「未在正文中定位」;列表按「最热 / 最新」排。
  两者共用同一份列表、同一套「公开 / 私有 / 仅本机」分栏;分栏可折叠,也可整栏
  不显示(两种状态都记在 prefs 里)。

  形态与 AI 助手面板(chat-widget.js)共用一套语言:
  - 同一块屏幕区域(桌面右侧停靠 / 平板浮层 / 移动三段抽屉),改用共享件
    panel-shared.js 的拖拽与吸附,阈值与助手一致;
  - 两者**互斥**:同一时刻最多一个,靠 window.__aipmPanels 注册表串起来 ——
    批注面板开着时点 FAB「询问助手」→ claim("chat") 先关批注再开助手;
    助手开着时点页头批注按钮 → claim("annotation")。关与开在同一个同步任务里,
    浏览器只画一帧,桌面停靠下页面宽度不跳;
  - 页头入口是**开关**:面板开着时再点一次即收起。两个状态用一对方向箭头表示
    (收起态 ‹ / 展开态 ›),箭头指面板将要移动的方向 —— 面板停靠在右侧,所以收起
    时向左(拉出来)、展开时向右(推回去);不用叉,是因为页头那个叉会和面板头部
    自己的关闭叉在同一屏里打架。助手的 FAB 开着时整个隐藏,所以它没有这个来回,
    而批注入口一直可见,收起的动作只能由它自己承担。

  工程契约:
  - 面板、遮罩、选中工具条都 append 到 document.body 顶层(与 .aipm-chat 同理:
    instant 导航换页整体替换内容容器,挂在容器内会被连根拔掉);
  - 高亮 <mark> 在正文里(必须跟着内容走),所以换页后由 document$ 重新应用
    —— 不写 MutationObserver 重建逻辑;
  - 锚定按 W3C Web Annotation 存三类 selector(TextQuote / TextPosition / Range),
    三级回退;全失败进「未能定位」分组,绝不静默丢;
  - 列表每次 render 整体重建,所以**编辑器由 render 现场产出**,它落在列表里该在
    的位置上,而不是钉在面板底部 —— 写的时候看到的排版就是发出去之后的排版;
  - 两套卡片,两套编辑器:批注锚在正文某一段上,所以它有引文、色点、画法,空正文
    就等于「只划线不写字」;**评论不锚正文**,所以卡片是另一套(头像 + GitHub 登录 ID +
    发布时间),新评论的编辑卡就长在「写一条评论」那颗按钮的位置上,正文不能为空。
    回复框、回复区、底部操作链三者两套卡片共用 —— 那几件事两边长得一样;
  - 「回复 / 编辑 / 删除」只出图标不出字。这几个动作在所有评论系统里长着同一张
    脸(回勾箭头 / 铅笔 / 垃圾桶),写字只会把一行按钮撑成一行字;名字挂在 title
    与 aria-label 上 —— 那是图标唯一的可读副本。删除另加一道「再点一次」的确认:
    图标按钮比文字链好点错,而删掉的东西回不来。样式见 .aipm-anno__ibtn。
  - 未登录能做的:读公开批注、写「仅本机」批注、用智能高亮。
  - 助手的建议经独立确认控制器处理,本文件只处理批注面板手写操作。
*/
(function () {
  "use strict";

  var store = window.__aipmAnnoStore;
  var auth = window.__aipmAnnoAuth;
  var panels = window.__aipmPanels;
  if (store?.assetVersion !== 46 || auth?.assetVersion !== 46) {
    throw new Error('annotation asset version mismatch');
  }

  /* 预览站(Netlify)不挂载:后端在线上,预览站打过去会 403 且没有意义 */
  if (/\.netlify\.app$/i.test(location.hostname)) return;

  /* ================================================================
     常量
     ================================================================ */
  var MQ_DOCK = window.matchMedia("(min-width: 75em)");
  var MQ_SHEET = window.matchMedia("(max-width: 47.9875em)");
  var SHEET_HALF_VH = 0.55;
  var SHEET_PEEK_MIN = 148;
  var SHEET_PEEK_MAX_VH = 0.5;
  var SHEET_TOP_GAP = 16;
  var SNAP_MS = 240;
  var SWIPE_V = 0.45;
  var CLOSE_RATIO = 0.6;
  var SHEET_MIN_H = 56;
  /** 服务端每请求块数上限(与 HIGHLIGHT_MAX_BLOCKS 对齐);超出部分不下发。
      取值:2026-09 实测全站 601 页,最长的一页 654 块,按两倍留冗余。 */
  var MAX_BLOCKS = 1308;
  /** 单块送去判分的字符上限:过长会把预算花在一条上,截断即可(锚定仍用整块)。 */
  var MAX_BLOCK_CHARS = 1000;
  /** 送去判分的总字符闸,与服务端 HIGHLIGHT_MAX_CHARS(60000)对齐并留余量。
      没有它,块数上限一抬,字符密的页面就会撞服务端 400 too_many_chars。 */
  var MAX_BLOCK_TOTAL_CHARS = 55000;
  var BLOCK_SELECTOR = "p, li, blockquote, td, th, dd, dt";
  var ORPHAN_GROUP = "orphan";

  /* 画法与颜色正交。图标照阅读器的惯例画成小图示:两条文字条 + 一条下划线 /
     一块浅底 / 两者叠加 —— 比「U」之类的字形更好认,也不必依赖字体。 */
  var STYLES = [
    {
      id: "underline",
      label: "划线",
      icon:
        '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3.5" width="16" height="3" rx="1"/><rect x="4" y="9" width="16" height="3" rx="1"/><rect x="3" y="15.5" width="18" height="2.6" rx="1"/></svg>'
    },
    {
      id: "highlight",
      label: "高亮",
      icon:
        '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="1.6" fill-opacity=".3"/><rect x="5.5" y="8.4" width="13" height="3" rx="1"/><rect x="5.5" y="13" width="9" height="3" rx="1"/></svg>'
    },
    {
      id: "both",
      label: "高亮划线",
      icon:
        '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3.5" width="18" height="11" rx="1.6" fill-opacity=".3"/><rect x="5.5" y="5.8" width="13" height="3" rx="1"/><rect x="5.5" y="10.2" width="9" height="3" rx="1"/><rect x="3" y="17" width="18" height="2.6" rx="1"/></svg>'
    }
  ];

  /* 评论排序:两颗芯片。批注不参与 —— 它们按正文位置排,那是唯一的合理顺序;
     「最多回复」并进「最热」(热度 = 点赞 + 回复),两颗比三颗好认。 */
  var COMMENT_SORTS = [
    { id: "hot", label: "最热" },
    { id: "newest", label: "最新" }
  ];

  var ICON = {
    marker:
      '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m14 4 2-2 6 6-9 9-6-6 7-7ZM8 12l-4 4 2 2 2-1 2 1 2-2"/><path d="M3 21h16" stroke="var(--aipm-mark-ink)" stroke-width="3"/></svg>',
    chevron:
      '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg>',
    dockRight:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4A2 2 0 0 0 2 6V18A2 2 0 0 0 4 20H20A2 2 0 0 0 22 18V6A2 2 0 0 0 20 4M15 18H4V6H15Z"/></svg>',
    pen:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3,17.25V21h3.75L17.81,9.94l-3.75,-3.75L3,17.25zM20.71,7.04c0.39,-0.39 0.39,-1.02 0,-1.41l-2.34,-2.34c-0.39,-0.39 -1.02,-0.39 -1.41,0l-1.83,1.83 3.75,3.75 1.83,-1.83z"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19,6.4L17.6,5L12,10.6L6.4,5L5,6.4L10.6,12L5,17.6L6.4,19L12,13.4L17.6,19L19,17.6L13.4,12L19,6.4z"/></svg>',
    spark:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19,9l1.25,-2.75L23,5l-2.75,-1.25L19,1l-1.25,2.75L15,5l2.75,1.25L19,9z M11.5,9.5L9,4L6.5,9.5L1,12l5.5,2.5L9,20l2.5,-5.5L17,12L11.5,9.5z M19,15l-1.25,2.75L15,19l2.75,1.25L19,23l1.25,-2.75L23,19l-2.75,-1.25L19,15z"/></svg>',
    /* 送进对话用的是助手那颗四角星(与 chat-widget 的 FAB 同一张脸):点它不会
       落下任何批注,只是把这段文字摆到对话框上方 —— 用「发送」的图形会让人以为
       点完就发出去了。 */
    ask:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19,9l1.25,-2.75L23,5l-2.75,-1.25L19,1l-1.25,2.75L15,5l2.75,1.25L19,9z M11.5,9.5L9,4L6.5,9.5L1,12l5.5,2.5L9,20l2.5,-5.5L17,12L11.5,9.5z M19,15l-1.25,2.75L15,19l2.75,1.25L19,23l1.25,-2.75L23,19l-2.75,-1.25L19,15z"/></svg>',
    check:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9,16.2L4.8,12l-1.4,1.4L9,19L21,7l-1.4,-1.4L9,16.2z"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6,19c0,1.1 0.9,2 2,2h8c1.1,0 2,-0.9 2,-2V7H6v12zM19,4h-3.5l-1,-1h-5l-1,1H5v2h14V4z"/></svg>',
    reply:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10,9V5l-7,7 7,7v-4.1c5,0 8.5,1.6 11,5.1 -1,-5 -4,-10 -11,-11z"/></svg>',
    caret:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7,10l5,5 5,-5z"/></svg>',
    more:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    /* 标题按钮尾巴上那对反向箭头:点一下换到另一份列表(批注 ↔ 评论)。
       用方向对立的两个箭头,而不是下拉的三角 —— 它不是菜单,是开关。 */
    swap:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.99,11L3,15l3.99,4v-3H14v-2H6.99V11zM21,9l-3.99,-4v3H10v2h7.01v3L21,9z"/></svg>',
    edit:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.06,9.02l0.92,0.92L5.92,19H5v-0.92l9.06,-9.06M17.66,3c-0.25,0 -0.51,0.1 -0.7,0.29l-1.83,1.83 3.75,3.75 1.83,-1.83c0.39,-0.39 0.39,-1.02 0,-1.41l-2.34,-2.34C18.17,3.1 17.91,3 17.66,3zM14.06,6.19L3,17.25V21h3.75L17.81,9.94l-3.75,-3.75z"/></svg>',
    heart:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12,21.35l-1.45,-1.32C5.4,15.36 2,12.28 2,8.5 2,5.42 4.42,3 7.5,3c1.74,0 3.41,0.81 4.5,2.09C13.09,3.81 14.76,3 16.5,3 19.58,3 22,5.42 22,8.5c0,3.78 -3.4,6.86 -8.55,11.54L12,21.35z"/></svg>',
    heartOutline:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5,3c-1.74,0 -3.41,0.81 -4.5,2.09C10.91,3.81 9.24,3 7.5,3 4.42,3 2,5.42 2,8.5c0,3.78 3.4,6.86 8.55,11.54L12,21.35l1.45,-1.32C18.6,15.36 22,12.28 22,8.5 22,5.42 19.58,3 16.5,3zM12.1,18.55l-0.1,0.1 -0.1,-0.1C7.14,14.24 4,11.39 4,8.5 4,6.5 5.5,5 7.5,5c1.54,0 3.04,0.99 3.57,2.36h1.87C13.46,5.99 14.96,5 16.5,5c2,0 3.5,1.5 3.5,3.5 0,2.89 -3.14,5.74 -7.9,10.05z"/></svg>',
    eye:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12,4.5C7,4.5 2.73,7.61 1,12c1.73,4.39 6,7.5 11,7.5s9.27,-3.11 11,-7.5c-1.73,-4.39 -6,-7.5 -11,-7.5zM12,17c-2.76,0 -5,-2.24 -5,-5s2.24,-5 5,-5 5,2.24 5,5 -2.24,5 -5,5zM12,9c-1.66,0 -3,1.34 -3,3s1.34,3 3,3 3,-1.34 3,-3 -1.34,-3 -3,-3z"/></svg>',
    eyeOff:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12,7c2.76,0 5,2.24 5,5 0,0.65 -0.13,1.26 -0.36,1.83l2.92,2.92c1.51,-1.26 2.7,-2.89 3.43,-4.75 -1.73,-4.39 -6,-7.5 -11,-7.5 -1.4,0 -2.74,0.25 -3.98,0.7l2.16,2.16C10.74,7.13 11.35,7 12,7zM2,4.27l2.28,2.28 0.46,0.46C3.08,8.3 1.78,10.02 1,12c1.73,4.39 6,7.5 11,7.5 1.55,0 3.03,-0.3 4.38,-0.84l0.42,0.42L19.73,22 21,20.73 3.27,3 2,4.27zM7.53,9.8l1.55,1.55c-0.05,0.21 -0.08,0.43 -0.08,0.65 0,1.66 1.34,3 3,3 0.22,0 0.44,-0.03 0.65,-0.08l1.55,1.55c-0.67,0.33 -1.41,0.53 -2.2,0.53 -2.76,0 -5,-2.24 -5,-5 0,-0.79 0.2,-1.53 0.53,-2.2zM11.84,9.02l3.15,3.15 0.02,-0.16c0,-1.66 -1.34,-3 -3,-3l-0.17,0.01z"/></svg>',
    globe:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.9 17.39c-.26-.8-1.01-1.39-1.9-1.39h-1v-3a1 1 0 0 0-1-1H8v-2h2a1 1 0 0 0 1-1V7h2a2 2 0 0 0 2-2v-.41a7.984 7.984 0 0 1 2.9 12.8M11 19.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.22.21-1.79L9 15v1a2 2 0 0 0 2 2m1-16A10 10 0 0 0 2 12a10 10 0 0 0 10 10 10 10 0 0 0 10-10A10 10 0 0 0 12 2"/></svg>',
    lock:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17a2 2 0 0 0 2-2 2 2 0 0 0-2-2 2 2 0 0 0-2 2 2 2 0 0 0 2 2m6-9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2h1V6a5 5 0 0 1 5-5 5 5 0 0 1 5 5v2zm-6-5a3 3 0 0 0-3 3v2h6V6a3 3 0 0 0-3-3"/></svg>',
    device:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v10H4m16 2a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2H4c-1.11 0-2 .89-2 2v10a2 2 0 0 0 2 2H0v2h24v-2z"/></svg>',
    login:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12,2C6.48,2 2,6.48 2,12c0,4.42 2.87,8.17 6.84,9.5 0.5,0.09 0.68,-0.22 0.68,-0.48 0,-0.24 -0.01,-0.87 -0.01,-1.71 -2.78,0.6 -3.37,-1.34 -3.37,-1.34 -0.45,-1.16 -1.11,-1.47 -1.11,-1.47 -0.91,-0.62 0.07,-0.61 0.07,-0.61 1,0.07 1.53,1.03 1.53,1.03 0.89,1.53 2.34,1.09 2.91,0.83 0.09,-0.65 0.35,-1.09 0.63,-1.34 -2.22,-0.25 -4.56,-1.11 -4.56,-4.94 0,-1.09 0.39,-1.99 1.03,-2.69 -0.1,-0.25 -0.45,-1.27 0.1,-2.65 0,0 0.84,-0.27 2.75,1.03 0.8,-0.22 1.65,-0.33 2.5,-0.34 0.85,0 1.7,0.12 2.5,0.34 1.91,-1.3 2.75,-1.03 2.75,-1.03 0.55,1.38 0.2,2.4 0.1,2.65 0.64,0.7 1.03,1.6 1.03,2.69 0,3.84 -2.34,4.69 -4.57,4.94 0.36,0.31 0.68,0.92 0.68,1.85 0,1.34 -0.01,2.42 -0.01,2.75 0,0.27 0.18,0.58 0.69,0.48C19.13,20.17 22,16.42 22,12c0,-5.52 -4.48,-10 -10,-10z"/></svg>'
  };

  /* 编辑器和记录共用可见范围选项。 */
  var VIS_OPTIONS = [
    { id: "public", label: "公开", hint: "所有访客可见", icon: ICON.globe },
    { id: "private", label: "私有", hint: "只有你自己可见", icon: ICON.lock },
    { id: "local", label: "仅本机", hint: "只保存在这台设备上", icon: ICON.device }
  ];

  function visOptionOf(id) {
    for (var i = 0; i < VIS_OPTIONS.length; i++) if (VIS_OPTIONS[i].id === id) return VIS_OPTIONS[i];
    throw new Error("unknown visibility: " + id);
  }

  function visOptionsHtml() {
    return VIS_OPTIONS.map(function (v) {
      return (
        '<button type="button" role="option" data-vis="' + v.id + '" title="' + v.hint + '">' +
        v.icon + "<span>" + v.label + "</span>" + ICON.check + "</button>"
      );
    }).join("");
  }

  /* ================================================================
     锚定:三类 selector 的生成、应用与三级回退
     ================================================================ */

  function contentRoot() {
    return (
      document.querySelector(".md-content__inner") ||
      document.querySelector("article") ||
      document.body
    );
  }

  /** 内容根之下的纯文本(用于字符偏移),跨元素按文档序拼接。 */
  function collectTextNodes(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var parent = node.parentNode;
        if (parent && parent.nodeName === "SCRIPT") return NodeFilter.FILTER_REJECT;
        if (parent && parent.nodeName === "STYLE") return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var out = [];
    var node;
    while ((node = walker.nextNode())) out.push(node);
    return out;
  }

  function offsetOf(rootNodes, node, offset) {
    var total = 0;
    for (var i = 0; i < rootNodes.length; i++) {
      if (rootNodes[i] === node) return total + offset;
      total += rootNodes[i].nodeValue.length;
    }
    return -1;
  }

  function rangeFromOffsets(rootNodes, start, end) {
    if (start < 0 || end <= start) return null;
    var total = 0;
    var range = document.createRange();
    var startSet = false;
    for (var i = 0; i < rootNodes.length; i++) {
      var len = rootNodes[i].nodeValue.length;
      if (!startSet && start <= total + len) {
        range.setStart(rootNodes[i], Math.max(0, start - total));
        startSet = true;
      }
      if (startSet && end <= total + len) {
        range.setEnd(rootNodes[i], Math.max(0, end - total));
        return range;
      }
      total += len;
    }
    return startSet ? null : null;
  }

  function xpathFor(node) {
    var parts = [];
    var cur = node;
    var root = contentRoot();
    while (cur && cur !== root && cur.nodeType === 1) {
      var index = 1;
      var sib = cur.previousSibling;
      while (sib) {
        if (sib.nodeType === 1 && sib.nodeName === cur.nodeName) index++;
        sib = sib.previousSibling;
      }
      parts.unshift(cur.nodeName.toLowerCase() + "[" + index + "]");
      cur = cur.parentNode;
    }
    return parts.length ? "./" + parts.join("/") : null;
  }

  function nodeForXpath(xpath) {
    if (!xpath) return null;
    try {
      var result = document.evaluate(
        xpath,
        contentRoot(),
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
        null
      );
      return result.singleNodeValue;
    } catch (e) {
      return null;
    }
  }

  /** 生成三类 selector —— 顺序即回退顺序,别打乱。 */
  function computeSelectors(range) {
    var root = contentRoot();
    var nodes = collectTextNodes(root);
    var start = offsetOf(nodes, range.startContainer, range.startOffset);
    var end = offsetOf(nodes, range.endContainer, range.endOffset);
    var exact = range.toString();
    var selectors = [];

    if (exact) {
      var selector = { type: "TextQuoteSelector", exact: exact };
      if (start >= 0) {
        var full = nodes
          .map(function (n) {
            return n.nodeValue;
          })
          .join("");
        selector.prefix = full.slice(Math.max(0, start - 32), start);
        selector.suffix = full.slice(end, end + 32);
      }
      selectors.push(selector);
    }
    if (start >= 0 && end > start) {
      selectors.push({ type: "TextPositionSelector", start: start, end: end });
    }
    var startXpath = xpathFor(range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentNode);
    var endXpath = xpathFor(range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentNode);
    if (startXpath) {
      selectors.push({
        type: "RangeSelector",
        startXpath: startXpath,
        startOffset: range.startOffset,
        endXpath: endXpath || startXpath,
        endOffset: range.endOffset
      });
    }
    return selectors;
  }

  /** 在给定范围内按 quote 找最贴合的一段(prefix/suffix 命中优先)。 */
  function findByQuote(nodes, quote) {
    var full = nodes
      .map(function (n) {
        return n.nodeValue;
      })
      .join("");
    var exact = quote.exact;
    if (!exact) return null;
    var from = 0;
    var best = -1;
    var bestScore = -1;
    while (true) {
      var at = full.indexOf(exact, from);
      if (at === -1) break;
      var score = 0;
      if (quote.prefix && full.slice(Math.max(0, at - quote.prefix.length), at) === quote.prefix) score += 2;
      if (quote.suffix && full.slice(at + exact.length, at + exact.length + quote.suffix.length) === quote.suffix) score += 2;
      if (score > bestScore) {
        bestScore = score;
        best = at;
      }
      if (bestScore === 4) break;
      from = at + 1;
    }
    if (best === -1) return null;
    return rangeFromOffsets(nodes, best, best + exact.length);
  }

  /** 第二级回退:按记录的字符位置,在 ±window 里模糊匹配 quote 的前缀。 */
  function findByPositionFuzzy(nodes, position, quote) {
    var full = nodes
      .map(function (n) {
        return n.nodeValue;
      })
      .join("");
    var needle = (quote && quote.exact ? quote.exact : "").slice(0, 64);
    if (needle.length < 8) return null;
    var window = 2000;
    var from = Math.max(0, position.start - window);
    var to = Math.min(full.length, position.end + window);
    var slice = full.slice(from, to);
    for (var len = needle.length; len >= 8; len -= 4) {
      var probe = needle.slice(0, len);
      var at = slice.indexOf(probe);
      if (at !== -1) {
        var abs = from + at;
        return rangeFromOffsets(
          nodes,
          abs,
          abs + Math.min(quote.exact.length, len)
        );
      }
    }
    return null;
  }

  /** 第三级回退:RangeSelector(xpath + offset)。 */
  function findByXpath(rangeSelector) {
    var startNode = nodeForXpath(rangeSelector.startXpath);
    if (!startNode) return null;
    var start = startNode.firstChild || startNode;
    var range = document.createRange();
    try {
      range.setStart(
        start.nodeType === 3 ? start : startNode,
        Math.min(rangeSelector.startOffset || 0, (start.nodeType === 3 ? start : startNode).nodeValue ? (start.nodeType === 3 ? start : startNode).nodeValue.length : startNode.childNodes.length)
      );
      var endNode = nodeForXpath(rangeSelector.endXpath) || startNode;
      var endTarget = endNode.lastChild || endNode;
      range.setEnd(
        endTarget.nodeType === 3 ? endTarget : endNode,
        Math.min(rangeSelector.endOffset || 0, (endTarget.nodeType === 3 ? endTarget : endNode).nodeValue ? (endTarget.nodeType === 3 ? endTarget : endNode).nodeValue.length : endNode.childNodes.length)
      );
    } catch (e) {
      return null;
    }
    return range.collapsed ? null : range;
  }

  /**
   * 三级回退解析出可渲染的 Range。
   * 全都失败返回 null —— 调用方把它放进「未能定位」分组,不静默丢。
   */
  function resolveRange(selectors) {
    var nodes = collectTextNodes(contentRoot());
    if (nodes.length === 0) return null;
    var quote = null;
    var position = null;
    var rangeSelector = null;
    for (var i = 0; i < selectors.length; i++) {
      var s = selectors[i];
      if (s.type === "TextQuoteSelector" && quote === null) quote = s;
      else if (s.type === "TextPositionSelector" && position === null) position = s;
      else if (s.type === "RangeSelector" && rangeSelector === null) rangeSelector = s;
    }
    var range = quote ? findByQuote(nodes, quote) : null;
    if (!range && position) {
      range = rangeFromOffsets(nodes, position.start, position.end);
      if (!range) range = findByPositionFuzzy(nodes, position, quote);
    }
    if (!range && rangeSelector) range = findByXpath(rangeSelector);
    return range;
  }

  /* ================================================================
     高亮渲染
     ================================================================ */

  /** 一个 Range 可能跨多个元素:拆成多个 <mark>,共享同一个 data-anno-id。 */
  function markRange(range, anno) {
    var nodes = collectTextNodes(contentRoot());
    var targets = [];
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (!range.intersectsNode(node)) continue;
      if (!node.nodeValue || node.nodeValue.trim().length === 0) continue;
      // 跳过已有高亮(避免嵌套)与代码里的 svg 文本
      if (node.parentNode && node.parentNode.closest && node.parentNode.closest("mark.aipm-anno-mark")) continue;
      if (node.parentNode && node.parentNode.closest && node.parentNode.closest("svg")) continue;
      var start = node === range.startContainer ? range.startOffset : 0;
      var end = node === range.endContainer ? range.endOffset : node.nodeValue.length;
      if (end <= start) continue;
      targets.push({ node: node, start: start, end: end });
    }
    var made = [];
    for (var j = 0; j < targets.length; j++) {
      var t = targets[j];
      var original = t.node;
      if (!original.parentNode) continue;
      var tail = original.splitText(t.end);
      var mid = original.splitText(t.start);
      var mark = document.createElement("mark");
      mark.className = "aipm-anno-mark" + (isLocal(anno) ? " rr-block" : "");
      mark.setAttribute("data-anno-id", anno.id);
      mark.setAttribute("data-color", anno.color || store.DEFAULT_COLOR);
      mark.setAttribute("data-style", styleOf(anno));
      /* 这条属于哪一栏写在 mark 上:眼睛收走一栏时,正文里对应的那几笔也要跟着
         收(见 syncGroupVisibility),CSS 得认得出它是公开、私有还是仅本机。 */
      mark.setAttribute("data-group", groupOf(anno));
      mark.setAttribute("role", "button");
      mark.setAttribute("tabindex", "0");
      mark.setAttribute("aria-label", "批注:" + (anno.body ? anno.body.slice(0, 60) : "高亮"));
      mid.parentNode.insertBefore(mark, mid);
      mark.appendChild(mid);
      made.push(mark);
      void tail;
    }
    return made;
  }

  function clearMarks() {
    stopPassageFlash();
    var marks = document.querySelectorAll("mark.aipm-anno-mark");
    for (var i = 0; i < marks.length; i++) {
      var mark = marks[i];
      var parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    }
  }

  /* ================================================================
     DOM 构造
     ================================================================ */

  function styleHtml() {
    return STYLES.map(function (st) {
      return (
        '<button type="button" class="aipm-anno__tb-style" data-style="' +
        st.id +
        '" title="' +
        st.label +
        '" aria-label="' +
        st.label +
        '">' +
        st.icon +
        "</button>"
      );
    }).join("");
  }

  function swatchHtml() {
    return store.PALETTE.map(function (p) {
      return (
        '<button type="button" class="aipm-anno__swatch" data-color="' +
        p.id +
        '" title="' +
        p.label +
        "(" +
        p.key +
        ')" aria-label="' +
        p.label +
        '"><span class="aipm-anno__swatch-dot" data-color="' +
        p.id +
        '"></span></button>'
      );
    }).join("");
  }

  var scrim = document.createElement("div");
  scrim.className = "aipm-anno__scrim";
  scrim.setAttribute("data-level", "none");
  scrim.setAttribute("aria-hidden", "true");
  document.body.appendChild(scrim);

  var panel = document.createElement("div");
  panel.className = "aipm-anno";
  panel.id = "aipm-annotations";
  panel.tabIndex = -1;
  panel.setAttribute("role", "complementary");
  panel.setAttribute("aria-label", "网页批注");
  panel.setAttribute("aria-hidden", "true");
  panel.innerHTML =
    '<button type="button" class="aipm-anno__grip" aria-label="调整批注面板高度">' +
    '<span class="aipm-anno__grip-bar"></span></button>' +
    '<header class="aipm-anno__head">' +
    /* 标题按钮显示当前模式，双向箭头表示切换批注与评论。 */
    '<button type="button" class="aipm-anno__title" aria-label="切换批注与评论">' +
    '<span class="aipm-anno__title-label">批注</span>' +
    ICON.swap +
    "</button>" +
    '<span class="aipm-anno__count" hidden></span>' +
    /* 账号按钮提供登录入口。 */
    '<button type="button" class="aipm-anno__iconbtn aipm-anno__account" title="用 GitHub 登录" aria-label="账号">' +
    ICON.login +
    "</button>" +
    '<button type="button" class="aipm-anno__iconbtn aipm-anno__close" title="关闭(Esc)" aria-label="关闭">' +
    ICON.close +
    "</button>" +
    "</header>" +
    '<div class="aipm-anno__acct" hidden>' +
    '<span class="aipm-anno__acct-name"></span>' +
    '<button type="button" class="aipm-anno__logout">退出登录</button>' +
    "</div>" +
    '<div class="aipm-anno__smartbar" hidden></div>' +
    /* 列表是面板里唯一的滚动区,编辑卡也长在里面 —— 新建/编辑/回复三种编辑器都由
       render() 按当前状态现场产出,不再有固定在底部的编辑条。 */
    '<div class="aipm-anno__list" role="log" aria-live="polite"></div>';
  document.body.appendChild(panel);

  var toolbar = document.createElement("div");
  toolbar.className = "aipm-anno__toolbar";
  toolbar.hidden = true;
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("aria-label", "选中文本操作");
  toolbar.innerHTML =
    '<button type="button" class="aipm-anno__tb-draw" aria-expanded="false" aria-controls="aipm-anno-palette">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17 11 3h2l6 14M7.5 12h9M3 21h18"/></svg>划线</button>' +
    '<button type="button" class="aipm-anno__tb-annotate">' + ICON.pen + '写批注</button>' +
    '<button type="button" class="aipm-anno__tb-ask">' + ICON.ask + '问助手</button>' +
    '<button type="button" class="aipm-anno__tb-cancel">' + ICON.close + '取消</button>' +
    '<div id="aipm-anno-palette" class="aipm-anno__tb-palette" hidden>' +
    '<div class="aipm-anno__tb-styles" role="group" aria-label="画法">' + styleHtml() + '</div>' +
    '<div class="aipm-anno__tb-colors" role="group" aria-label="选择颜色完成划线">' + swatchHtml() + '</div>' +
    '</div>';
  document.body.appendChild(toolbar);
  var drawButton = toolbar.querySelector(".aipm-anno__tb-draw");
  var palette = toolbar.querySelector(".aipm-anno__tb-palette");

  /* 快速高亮不开面板 —— 面板里的 hint / smartbar 这时都够不着,回执得落在页面上。
     一条自己会消失的小提示,挂在 body 上,不进面板。 */
  var toast = document.createElement("div");
  toast.className = "aipm-anno__toast";
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  toast.hidden = true;
  document.body.appendChild(toast);
  var toastTimer = 0;

  function flash(text, kind) {
    if (!text) return;
    toast.textContent = text;
    toast.setAttribute("data-kind", kind || "");
    toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.hidden = true;
      toastTimer = 0;
    }, 2400);
  }

  /* 只留静态外壳上的引用。编辑卡的节点每次 render 现建现取,不进这张表 ——
     它们随列表一起被重建,存下来必然过期。 */
  var els = {
    panel: panel,
    scrim: scrim,
    toolbar: toolbar,
    grip: panel.querySelector(".aipm-anno__grip"),
    head: panel.querySelector(".aipm-anno__head"),
    title: panel.querySelector(".aipm-anno__title"),
    titleLabel: panel.querySelector(".aipm-anno__title-label"),
    count: panel.querySelector(".aipm-anno__count"),
    account: panel.querySelector(".aipm-anno__account"),
    acct: panel.querySelector(".aipm-anno__acct"),
    acctName: panel.querySelector(".aipm-anno__acct-name"),
    close: panel.querySelector(".aipm-anno__close"),
    smartbar: panel.querySelector(".aipm-anno__smartbar"),
    list: panel.querySelector(".aipm-anno__list"),
    logout: panel.querySelector(".aipm-anno__logout")
  };
  /* 通知条右端那颗「关掉它」。它**不进 panel.innerHTML** —— 通知的正文是用
     textContent 整段重写的,写在壳子里的节点下一次就被抹掉了。所以它是一个常驻
     节点:每次重画(setSmartbar / renderSuggestions)再 appendChild 回来。
     appendChild 一个已在树上的节点只是把它挪到队尾,不克隆,也就不会重复。 */
  var smartClose = document.createElement("button");
  smartClose.type = "button";
  smartClose.className = "aipm-anno__smart-close";
  smartClose.title = "关闭通知";
  smartClose.setAttribute("aria-label", "关闭通知");
  smartClose.innerHTML = ICON.close;
  smartClose.addEventListener("click", function () {
    /* 关闭通知后保留本页缓存，并记录用户的关闭状态。 */
    smartbarDismissed = pagePath();
    setSmartbar("", "");
  });

  /* 页头入口按钮(位置与样式沿用 issue #67:页头右上角、贴浏览器右边缘) */
  var entry = document.createElement("button");
  entry.type = "button";
  entry.className = "md-header__button md-icon aipm-anno-entry";
  entry.title = "打开批注面板";
  entry.setAttribute("aria-label", "打开批注面板");
  entry.setAttribute("aria-expanded", "false");
  entry.setAttribute("aria-controls", panel.id);
  entry.setAttribute("data-state", "closed");
  entry.innerHTML = ICON.dockRight;

  /* 页头入口切换面板开合，并同步提示与无障碍状态。 */
  function syncEntry() {
    var state = open ? "open" : "closed";
    if (entry.getAttribute("data-state") === state) return;
    entry.setAttribute("data-state", state);
    entry.setAttribute("aria-expanded", open ? "true" : "false");
    var label = open ? "收起批注面板" : "打开批注面板";
    entry.title = label;
    entry.setAttribute("aria-label", label);
  }

  function mountEntry() {
    var inner = document.querySelector(".md-header__inner");
    if (!inner || entry.parentNode === inner) return;
    inner.appendChild(entry);
  }

  /* ================================================================
     形态状态机(状态写在 <html> 上,几何交给 CSS)
     ================================================================ */
  var mode = "dock";
  var open = false;
  var snap = "peek";
  var peekH = SHEET_PEEK_MIN;
  var snapTimer = 0;

  function refreshPeek() {
    if (mode !== "sheet" || !els.grip || !els.head) {
      peekH = SHEET_PEEK_MIN;
      return;
    }
    /* peek 高度 = 把手 + 页头 + 一张卡。编辑卡搬进列表之后这里量不到「底部那条
       固定输入区」了 —— 有编辑卡就量它,否则量列表里的第一张,再没有就用占位
       高度,免得 peek 掉到下限、把手也一起沉下去。

       **量之前不把面板切到 peek**。列表是滚动容器,卡片在里面始终按自然高度排版
       (溢出的是列表,不是卡片),所以量得到的东西跟面板当前多高无关;而早先那版
       先 data-snap="peek" 再切回来,中间要读 offsetHeight / getComputedStyle,
       那是一次强制样式与布局 —— 浏览器因此真的提交了 peek 这个中间态,于是吸附
       动画每帧都被「切到 peek、再切回来」重置一次过渡时钟:高度只能一帧蹭一点,
       240ms 的过渡永远走不完(实测每帧 currentTime 都回到 ~17ms)。 */
    var c =
      els.composer ||
      els.list.querySelector(".aipm-anno__item") ||
      els.list.querySelector(".aipm-anno__comment") ||
      els.list.querySelector(".aipm-anno__draft");
    var cardH = 72;
    if (c) {
      var mb = parseFloat(getComputedStyle(c).marginBottom) || 0;
      cardH = c.offsetHeight + mb;
    }
    var h = els.grip.offsetHeight + els.head.offsetHeight + cardH + 1;
    var cap = Math.round((window.innerHeight || 800) * SHEET_PEEK_MAX_VH);
    peekH = Math.max(SHEET_PEEK_MIN, Math.min(Math.round(h), cap));
  }

  function metrics() {
    var vp = panels
      ? panels.viewportHeights()
      : { vh: window.innerHeight, visible: window.innerHeight };
    return panels
      ? panels.computeMetrics({
          vh: vp.vh,
          visible: vp.visible,
          peek: peekH,
          peekMin: SHEET_PEEK_MIN,
          halfVh: SHEET_HALF_VH,
          topGap: SHEET_TOP_GAP
        })
      : { peek: peekH, half: vp.vh * SHEET_HALF_VH, expanded: vp.visible - SHEET_TOP_GAP };
  }

  /* 上一次真正写进 CSS 变量的那组值。ResizeObserver 在面板做吸附动画时会每帧
     回调一次(列表跟着面板长高),改 CSS 变量要作废整棵文档树的样式计算 ——
     值没变就一个字节都别写。 */
  var appliedMetrics = "";

  function applyMetrics() {
    refreshPeek();
    var m = metrics();
    var sbw = panels ? panels.scrollbarWidth() : 0;
    var key = m.peek + "/" + m.half + "/" + m.expanded + "/" + sbw;
    if (key === appliedMetrics) return;
    appliedMetrics = key;
    var st = document.documentElement.style;
    st.setProperty("--aipm-anno-sheet-peek", m.peek + "px");
    st.setProperty("--aipm-anno-sheet-half", m.half + "px");
    st.setProperty("--aipm-anno-sheet-expanded", m.expanded + "px");
    st.setProperty("--aipm-anno-sbw", sbw + "px");
  }

  function computeMode() {
    return MQ_SHEET.matches ? "sheet" : MQ_DOCK.matches ? "dock" : "overlay";
  }

  function scrimLevel() {
    if (!open) return "none";
    if (mode === "dock") return "none";
    if (mode === "sheet") return snap === "peek" ? "none" : snap === "half" ? "half" : "full";
    return "full";
  }

  function locked() {
    return open && mode !== "dock" && !(mode === "sheet" && snap === "peek");
  }

  function syncChrome() {
    var cl = document.documentElement.classList;
    cl.toggle("aipm-anno-open", open);
    cl.toggle("aipm-anno-mode--dock", mode === "dock");
    cl.toggle("aipm-anno-mode--overlay", mode === "overlay");
    cl.toggle("aipm-anno-mode--sheet", mode === "sheet");
    cl.toggle("aipm-anno-locked", locked());
    els.scrim.setAttribute("data-level", scrimLevel());
    syncEntry();
    var modal = open && (mode === "overlay" || (mode === "sheet" && snap !== "peek"));
    panel.setAttribute("role", mode === "dock" ? "complementary" : "dialog");
    if (mode === "dock") panel.removeAttribute("aria-modal");
    else panel.setAttribute("aria-modal", modal ? "true" : "false");
    panel.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function clearDragHeight() {
    panel.style.minHeight = "";
    panel.classList.remove("is-dragging");
    panel.style.height = "";
    /* 遮罩的跟手明暗也一起撤掉:inline opacity 会压过 data-level,
       撤掉的那一帧过渡从头接管,接着吸附动画走。 */
    els.scrim.classList.remove("is-dragging");
    els.scrim.style.opacity = "";
  }

  function markSnapping() {
    clearTimeout(snapTimer);
    panel.classList.add("is-snapping");
    snapTimer = setTimeout(function () {
      panel.classList.remove("is-snapping");
      /* 动画期间跳过的那些 ResizeObserver 回调,在这里补一次:内容若真在动画
         中间变过(卡片增减、编辑卡长高),peek 到这一刻才对得上。 */
      if (mode === "sheet") applyMetrics();
    }, SNAP_MS + 90);
  }

  function setSnap(next, afterDrag) {
    if (panels && panels.ORDER.indexOf(next) === -1) return;
    snap = next;
    panel.setAttribute("data-snap", next);
    syncChrome();
    if (afterDrag) {
      requestAnimationFrame(function () {
        clearDragHeight();
        markSnapping();
      });
    } else {
      clearDragHeight();
    }
  }

  function applyMode() {
    var next = computeMode();
    var changed = next !== mode;
    mode = next;
    if (changed && open && mode === "sheet") snap = "peek";
    if (mode === "sheet" && deleteConfirmation) snap = "expanded";
    if (mode === "sheet") panel.setAttribute("data-snap", snap);
    else panel.removeAttribute("data-snap");
    applyMetrics();
    syncChrome();
  }

  /* ================================================================
     打开 / 关闭(经互斥注册表)
     ================================================================ */
  var openedAt = 0;

  function openPanel() {
    if (open) return;
    open = true;
    openedAt = Date.now();
    /* 面板一开,划词悬浮窗就让位 —— 它 position: fixed、z-index 在面板之上,留着的
       话是叠在面板前面的一层浮窗,而此刻用户要办的事已经在面板里了。点页头那颗
       入口按钮并不保证把正文选区收掉(实测 headless Chromium 下就不收),所以不能
       指望 selectionchange 顺手把它清掉,这里得自己清。

       顺序无碍:startCreate() 是先把选区存进 composerSelection 再开面板的,这里清
       的是 pendingSelection。 */
    hideToolbar();
    clearDragHeight();
    clearTimeout(snapTimer);
    panel.classList.remove("is-compact", "is-snapping");
    if (mode === "sheet") snap = "peek";
    applyMetrics();
    syncChrome();
    if (mode === "sheet") {
      setSnap(snap);
      panel.focus({ preventScroll: true });
    }
    ensureAnnotationsLoaded();
  }

  function closePanel() {
    if (!open) return;
    closeDeleteConfirmation(false);
    open = false;
    /* 先撤跟手写下那层 inline opacity 再 syncChrome:否则它会压过 data-level,
       遮罩要顶到 clearDragHeight 那一拍才跳变,而不是跟着面板一起淡出。 */
    els.scrim.classList.remove("is-dragging");
    els.scrim.style.opacity = "";
    syncChrome();
    hideToolbar();
    closeVisMenu();
    closePop();
    els.acct.hidden = true;
    entry.focus();
    void openedAt;
  }

  if (panels) {
    panels.attachSheetDrag({
      panel: panel,
      gripSelector: ".aipm-anno__grip",
      headSelector: ".aipm-anno__head",
      order: panels.ORDER,
      snapMs: SNAP_MS,
      minHeight: SHEET_MIN_H,
      closeRatio: CLOSE_RATIO,
      swipeV: SWIPE_V,
      isActive: function () {
        return mode === "sheet" && open;
      },
      getMetrics: metrics,
      getSnap: function () {
        return snap;
      },
      setSnap: setSnap,
      onCompactChange: function (compact) {
        panel.classList.toggle("is-compact", compact);
      },
      /* 遮罩跟着手指走:拖动中按跟手高度在 peek/half/expanded 三档之间插值,
         松手后交回 data-level(见 panel-shared 的 SCRIM_AT / snapLerp)。
         拖动中面板还没「提交」停靠点,所以明暗只能由高度推 —— 不能让用户拖到
         二段高度了背景还停在页面优先态。 */
      onDragStart: function () {
        els.scrim.classList.add("is-dragging");
      },
      onDragEnd: function () {
        els.scrim.classList.remove("is-dragging");
      },
      onDragHeight: function (h, m) {
        els.scrim.style.opacity = String(
          panels.snapLerp(panels.ORDER, m, h, panels.SCRIM_AT)
        );
      },
      markSnapping: markSnapping,
      clearDragHeight: clearDragHeight,
      onClose: closePanel
    });
    panels.attachDockResize(panel);
    panels.register("annotation", {
      open: openPanel,
      close: closePanel,
      isOpen: function () {
        return open;
      }
    });
  }

  /** 从面板外面把面板叫出来。助手开着时走 claim:注册表先关助手再开批注,两步在
      同一个同步任务里,所以那是「切到批注」而不是「什么都没发生」。

      悬浮窗在这里也一并收:这叫的是**面板**,而面板和悬浮窗占的是同一块视线。
      已经开着时尤其不能漏 —— 那条路会从 openPanel 的 `if (open) return` 上早退
      (点 ✨ 时面板常常已经开着),收不着。 */
  function revealPanel() {
    hideToolbar();
    if (open) return;
    if (panels) panels.claim("annotation");
    else openPanel();
  }

  entry.addEventListener("click", function () {
    /* 开着 → 收起;没开 → 打开。 */
    if (open) {
      if (panels) panels.close("annotation");
      else closePanel();
    } else {
      revealPanel();
    }
  });
  els.close.addEventListener("click", closePanel);
  els.scrim.addEventListener("click", function () {
    closePanel();
  });

  /* ================================================================
     状态
     ================================================================ */
  var currentPage = null;
  var publicList = [];
  var privateList = [];
  var localList = [];
  var resolved = {}; // annoId → Range
  var orphans = []; // 锚不到的批注
  var pendingSelection = null; // 工具条当前对应的选区 {range, selectors}
  /* 开始写批注时把选区**锁定**一份到这里。工具条一收起(点「批注」就会收起,
     而且收起的同一步会把 pendingSelection 置空),待提交的这条批注就再没有
     选区可用了 —— 之前因此永远走到「先在正文里选中一段话」这句提示上,
     即从前端根本建不出批注。它一直留到编辑器关闭才清。 */
  var composerSelection = null; // {selectors, quote}
  var activeColor = store.lastColor();
  var activeStyle = store.prefs().lastStyle;
  var activeVis = null;
  var busy = false;
  var cache = {};
  var loadRevision = 0;
  /* 手动显示仅用于当前访问，导航与设置变更时清除。 */
  var manualSmartPage = null;
  var smartRevision = 0;

  function pagePath() {
    var p = location.pathname;
    if (p.length > 1 && p.charAt(p.length - 1) !== "/") p += "/";
    return p;
  }

  function smartVisible() {
    return document.documentElement.dataset.autoSmart === "on" || manualSmartPage === pagePath();
  }

  function annotationVisible(anno) {
    return anno.origin !== "smart" || smartVisible();
  }

  /** 面板列表里出现的条目:改为公开或私有之后的本机记录由服务端那份代表。 */
  function listed(anno) {
    return annotationVisible(anno) && !isShadow(anno);
  }

  /* 页面标题:送智能高亮判分时当页面的名字用。主页的页首 h1 是 AI-PM-WIKI
     字标(整块 SVG,没有文字节点),取不到文字就回落到 document.title,
     否则会把空标题丢给模型。 */
  function pageTitle() {
    var h = document.querySelector(".md-content h1") || document.querySelector("h1");
    var text = (h && h.textContent ? h.textContent : "").trim();
    return text || (document.title || "").trim();
  }

  /* 新建时:未登录只能保存在本机(服务端那两条路都要 token);登录后按用户在菜单里选的
     那个走,「仅本机」仍然可选 —— 登录了也想把某些东西留在自己机器上是合理诉求。
     编辑时:从这条批注原来的可见范围开始,只在用户改了菜单时才变。 */
  function defaultVisibility() {
    var pending = uncertainDraft();
    if (pending) return pending.visibility;
    if (editorDraft && editorDraft.kind === "edit") return editorDraft.visibility;
    if (!auth || !auth.isLoggedIn()) return "local";
    if (activeVis === "private") return "private";
    if (activeVis === "local") return "local";
    return "public";
  }

  function resumableManualDraft(draft) {
    if (!draft || draft.source !== "manual-v1" || draft.site !== location.origin ||
        !Number.isSafeInteger(Date.parse(draft.createdAt)) ||
        Date.now() - Date.parse(draft.createdAt) >= 30 * 86400000 ||
        Date.now() < Date.parse(draft.createdAt)) return false;
    if (draft.identity === null) {
      return draft.loginStarted === true && draft.sendState === "unsent" &&
        draft.resultUnknown === false && typeof draft.requestId === "string" &&
        draft.requestId.length > 0;
    }
    var user = auth && auth.user();
    return !!user && Number.isSafeInteger(user.githubId) &&
      draft.identity === String(user.githubId);
  }

  function prunePendingContent(draft, legacy) {
    if (!draft) return;
    var originalTime = draft.retentionSavedAt || draft.createdAt || draft.savedAt;
    var savedTime = Date.parse(originalTime);
    if (Number.isSafeInteger(savedTime) && Date.now() >= savedTime &&
        Date.now() - savedTime < 30 * 86400000) return;
    if (!draft.body && !draft.quote && !draft.selectors) return;
    (legacy ? store.saveLegacyDraft : store.saveDraft)(Object.assign({}, draft, {
      retentionSavedAt: originalTime || null,
      body: "", quote: "", selectors: null
    }));
    var saved = legacy ? store.peekLegacyDraft() : store.peekDraft();
    if (!saved || saved.requestId !== draft.requestId || saved.body ||
        saved.quote || saved.selectors) throw new Error("draft retention failed");
  }


  function uncertainDraft() {
    var draft = store.peekDraft();
    if (!resumableManualDraft(draft)) return null;
    return draft && draft.resultUnknown && draft.page === pagePath() &&
      editorDraft && editorDraft.kind === "create" &&
      editorDraft.requestId === draft.requestId ? draft : null;
  }

  function clearMatchingDraft(draft) {
    var current = store.peekDraft();
    if (resumableManualDraft(current) && current.page === draft.page &&
        current.requestId === draft.requestId) {
      store.clearDraft();
    }
  }

  /** 画法归一:不认识的 id 一律按高亮(与 store 的默认一致)。 */
  function styleOf(anno) {
    var st = anno && anno.style;
    return store.ANNO_STYLES.indexOf(st) >= 0 ? st : store.DEFAULT_STYLE;
  }

  function styleLabel(id) {
    for (var i = 0; i < STYLES.length; i++) if (STYLES[i].id === id) return STYLES[i].label;
    return "高亮";
  }

  /* ================================================================
     加载与渲染
     ================================================================ */

  function ensureAnnotationsLoaded() {
    var page = pagePath();
    if (currentPage === page && cache[page]) {
      render();
      return Promise.resolve();
    }
    currentPage = page;
    var revision = ++loadRevision;
    var token = auth ? auth.token() : null;
    var requests = [
      store.request("/api/annotations?page=" + encodeURIComponent(page) + "&scope=public", { token: token })
    ];
    if (token) {
      requests.push(
        store.request("/api/annotations?page=" + encodeURIComponent(page) + "&scope=mine", {
          token: token
        })
      );
    }
    return Promise.all(requests).then(function (results) {
      if (currentPage !== page || revision !== loadRevision ||
          token !== (auth ? auth.token() : null)) return;
      publicList = results[0].ok && results[0].body ? results[0].body.annotations || [] : [];
      var mine =
        results[1] && results[1].ok && results[1].body ? results[1].body.annotations || [] : [];
      /* scope=mine 回的是**本人全部**(公开 + 私有),公开的那些已经在 publicList 里了;
         直接 concat 会让登录用户看到自己的每条公开批注各出现两次(一次还挂在
         「私有」分栏里)。这里只留私有的,去重靠这一道。 */
      privateList = mine.filter(function (a) {
        return a && a.visibility === "private";
      });
      localList = store.localList(page);
      if (results[1] && results[1].ok) {
        localList.forEach(function (anno) {
          if (anno.pendingLocal !== auth.user()?.githubId) return;
          var serverId = store.serverIdOf(anno.id);
          if (!serverId || mine.some(function (item) { return item.id === serverId; })) return;
          store.localUpdate(page, anno.id, { pendingLocal: undefined });
          store.forgetServerId(anno.id);
        });
        localList = store.localList(page);
      }
      cache[page] = true;
      applyAll();
      render();
      maybeRestoreDraft();
    });
  }

  function invalidate() {
    loadRevision++;
    cache = {};
    currentPage = null;
  }

  /** 把三类批注都尝试锚定并渲染高亮;锚不到的进 orphans。 */
  function applyAll() {
    clearMarks();
    resolved = {};
    orphans = [];
    var all = publicList.concat(privateList).concat(localList).filter(annotationVisible);
    for (var i = 0; i < all.length; i++) {
      var anno = all[i];
      if (isShadow(anno)) {
        /* 已改为公开/私有:本机那份不再重复渲染,由服务端那份负责。
           这里必须 continue —— 只是留个空 if 的话,本机那条会继续往下走去锚定,
           而那段文字已经被服务端那份占住了,于是它既画不出高亮、又被打成
           「未在正文中定位」,列表里凭空多出一条没位置的条目。 */
        continue;
      }
      if (isPageComment(anno)) {
        /* 全页评论不锚定正文任何一段文字:不画高亮,也不该被打成「未在正文中
           定位」——它本来就没有位置。 */
        continue;
      }
      var range = resolveRange((anno.target && anno.target.selectors) || []);
      if (range === null) {
        orphans.push(anno);
        continue;
      }
      resolved[anno.id] = range;
      if (markRange(range, anno).length === 0) {
        /* 位置找得到,但那段文字已经被另一条批注的 <mark> 占住了 —— 同一句话
           被两个人划线是常见情况,而这里画不出第二个高亮。别让它在页面上无声
           消失:与「根本找不到位置」一样进未定位分组,给出重新锚定/删除的出口。 */
        orphans.push(anno);
      }
    }
    orphanIds = {};
    orphans.forEach(function (a) {
      orphanIds[a.id] = true;
    });
  }

  function annoById(id) {
    var all = publicList.concat(privateList).concat(localList);
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    return null;
  }

  function isLocal(anno) {
    return anno.visibility === "local";
  }

  /** 已改为公开或私有的本机记录。服务端那份负责显示,本机这份只保留两者的对应关系。 */
  function isShadow(anno) {
    return isLocal(anno) && !!store.serverIdOf(anno.id);
  }

  function shadowOf(serverId) {
    for (var i = 0; i < localList.length; i++) {
      if (store.serverIdOf(localList[i].id) === serverId) return localList[i];
    }
    return null;
  }

  function visLabel(anno) {
    var v = visOptionOf(anno.visibility);
    return { text: v.label, cls: "is-" + v.id };
  }

  function escapeText(s) {
    return String(s === undefined || s === null ? "" : s);
  }

  /* ================================================================
     列表:分组 / 排序 / 折叠 / 当前编辑器
     ================================================================ */

  /* 面板有两个模式:「批注」锚在正文的某一段上,「评论」针对整个页面。
     两者共用同一个列表、同一套分组,只是筛的东西不同。 */
  var panelMode = "annotations"; // "annotations" | "comments"

  /** annoId → true,由 applyAll() 维护;positionKey() 也读它。 */
  var orphanIds = {};

  function isPageComment(anno) {
    return !!(anno.target && anno.target.scope === "page");
  }

  function inMode(anno) {
    return panelMode === "comments" ? isPageComment(anno) : !isPageComment(anno);
  }

  function groupOf(anno) {
    if (isLocal(anno)) return "local";
    return anno.visibility === "private" ? "private" : "public";
  }

  function groupTitle(key) {
    return visOptionOf(key).label;
  }

  function prefKey(prefix, key) {
    return prefix + key.charAt(0).toUpperCase() + key.slice(1);
  }

  /**
   * 「这一栏显不显示」的 prefs 键,批注与评论**各存一份**。
   *
   * 两边的栏目同名,收走的却是两样东西:批注那一栏还连着正文里的高亮(见
   * syncGroupVisibility),评论压根不锚正文。共用一份键的话,在评论面板里把「公开」
   * 收掉,回到文章里会发现公开那几条的划线也没了 —— 一次「这栏评论先不看了」的
   * 过滤,顺手改了另一件不相关的事。
   *
   * 折叠态不跟着分家:折叠两处都是同一件事(把这一栏的条目收起来、标题还留着),
   * 没有第二层含义要分开。
   */
  function groupShownKey(key) {
    return prefKey(panelMode === "comments" ? "showComments" : "show", key);
  }

  /**
   * 排序键:这条批注在正文里的位置(文档序字符偏移)。三级回退 ——
   *
   *  1. 活 Range 最准,但只有「锚得上」的时候才有:resolved 里可能同时躺着孤儿
   *     (applyAll 先写 resolved 再 markRange,那句话已被别人的 mark 占住的那条
   *     两处都在),所以第一级必须先排除 orphanIds;
   *  2. 退回落库时的 TextPositionSelector;
   *  3. 都没有 → Infinity,稳定排序下按插入序沉到最后。智能高亮落下的那些是整段
   *     选中(startContainer 是元素节点,offsetOf 认不出来),它们本来就覆盖整段,
   *     排在哪儿都不影响阅读。
   *
   * collectTextNodes 不能改成过滤 <mark> 内部的文本 —— 那会让所有偏移整体错位。
   */
  function positionKey(anno) {
    if (!orphanIds[anno.id]) {
      var range = resolved[anno.id];
      if (range) {
        var off = offsetOf(
          collectTextNodes(contentRoot()),
          range.startContainer,
          range.startOffset
        );
        if (off >= 0) return off;
      }
    }
    var sels = (anno.target && anno.target.selectors) || [];
    for (var i = 0; i < sels.length; i++) {
      if (sels[i].type === "TextPositionSelector" && typeof sels[i].start === "number") {
        return sels[i].start;
      }
    }
    return Infinity;
  }

  function byPosition(a, b) {
    return positionKey(a) - positionKey(b);
  }

  function tsMs(iso) {
    var t = Date.parse(iso || "");
    return Number.isFinite(t) ? t : 0;
  }

  function repliesOf(anno) {
    return (anno.replies && anno.replies.length) || 0;
  }

  /** 热度 = 点赞数 + 回复数。两者都是「别人对这条的反应」,直接相加即可。 */
  function hotOf(anno) {
    return (anno.likeCount || 0) + repliesOf(anno);
  }

  /**
   * 评论排序,两档:最热 / 最新。批注**不参与** —— 它们按正文位置排,那是唯一的
   * 合理顺序;给批注排「热度」只会让人找不到刚才看到的那句话。
   * 同分一律按发布时间倒序兜底,免得顺序在两次渲染之间跳。
   */
  function commentComparator(sort) {
    return function (a, b) {
      if (sort === "newest") return tsMs(b.createdAt) - tsMs(a.createdAt);
      return hotOf(b) - hotOf(a) || tsMs(b.createdAt) - tsMs(a.createdAt);
    };
  }

  /* 排序开关:两颗芯片,没有「排序」二字 —— 芯片自己写着「最热 / 最新」,
     再挂一个提示语只是占地方。语义由 radiogroup 的 aria-label 承担。 */
  /**
   * 一次收放所有**原始评论**的回复区。
   *
   * 原始评论一多,一条条点开回复区太慢:想通读讨论要全展开,想只看大家说了什么
   * 要全收起来。它抄的是同一份状态(view.folded),所以单张卡随后自己再点一次,
   * 以那一次为准 —— 两颗按钮不是另一套开关。
   *
   * 只认全页评论:批注卡不归评论面板这一行管(它们有自己的默认收起)。
   */
  function foldAllComments(folded) {
    publicList.concat(privateList).concat(localList).forEach(function (anno) {
      if (!isPageComment(anno)) return;
      replyViewOf(anno.id).folded = folded;
    });
    render();
  }

  function sortRow() {
    var prefs = store.prefs();
    var row = document.createElement("div");
    row.className = "aipm-anno__sort";

    /* 排序是一个单选组,「全部展开 / 全部折叠」不是它的选项 —— 所以后者摆在
       radiogroup 外面,免得读屏软件把那两颗念成第三、第四种排序。 */
    var group = document.createElement("div");
    group.className = "aipm-anno__sort-group";
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", "评论排序");
    COMMENT_SORTS.forEach(function (s, index) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "aipm-anno__sort-btn";
      b.setAttribute("data-sort", s.id);
      b.textContent = s.label;
      var checked = prefs.commentSort === s.id;
      b.classList.toggle("is-active", checked);
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(checked));
      b.tabIndex = checked ? 0 : -1;
      b.addEventListener("keydown", function (e) {
        var next = e.key === "ArrowRight" || e.key === "ArrowDown";
        if (!next && e.key !== "ArrowLeft" && e.key !== "ArrowUp") return;
        e.preventDefault();
        var count = COMMENT_SORTS.length;
        group.children[(index + (next ? 1 : -1) + count) % count].click();
      });
      b.addEventListener("click", function () {
        store.setPrefs({ commentSort: s.id });
        render();
        els.list.querySelector(".aipm-anno__sort-btn.is-active").focus({ preventScroll: true });
      });
      group.appendChild(b);
    });
    row.appendChild(group);

    row.appendChild(spacerNode());

    var all = document.createElement("span");
    all.className = "aipm-anno__foldall";
    [
      { label: "全部展开", folded: false },
      { label: "全部折叠", folded: true }
    ].forEach(function (item) {
      all.appendChild(
        moreButton("aipm-anno__replies-fold", item.label, 0, function () {
          foldAllComments(item.folded);
        })
      );
    });
    row.appendChild(all);
    return row;
  }

  /** 分组头:左侧箭头折叠(收起条目、标题还留着),右侧眼睛整栏不显示。 */
  function groupHead(key, count, prefs) {
    var collapsed = prefs[prefKey("collapsed", key)] === true;
    var shown = prefs[groupShownKey(key)] !== false;
    var head = document.createElement("div");
    head.className = "aipm-anno__group-head";
    head.setAttribute("data-group", key);
    head.classList.toggle("is-collapsed", collapsed);
    head.classList.toggle("is-off", !shown);

    var fold = document.createElement("button");
    fold.type = "button";
    fold.className = "aipm-anno__group-fold";
    fold.setAttribute("data-action", "fold-group");
    fold.setAttribute("data-group", key);
    fold.setAttribute("aria-expanded", collapsed ? "false" : "true");
    fold.title = collapsed ? "展开这一栏" : "折叠这一栏";
    var caret = document.createElement("span");
    caret.className = "aipm-anno__group-caret";
    caret.innerHTML = ICON.chevron;
    fold.appendChild(caret);
    var label = document.createElement("span");
    label.className = "aipm-anno__group-title";
    label.textContent = groupTitle(key);
    fold.appendChild(label);
    var num = document.createElement("span");
    num.className = "aipm-anno__group-count";
    num.textContent = String(count);
    fold.appendChild(num);
    head.appendChild(fold);

    var spacer = document.createElement("span");
    spacer.className = "aipm-anno__spacer";
    head.appendChild(spacer);

    if (panelMode === "annotations" && key === "local") {
      var smart = document.createElement("button");
      smart.type = "button";
      smart.className = "aipm-anno__group-smart";
      smart.title = "智能批注";
      smart.innerHTML = ICON.spark + "<span>智能批注</span>";
      smart.addEventListener("click", smartAnnotationAction);
      head.appendChild(smart);
    }

    var eye = document.createElement("button");
    eye.type = "button";
    eye.className = "aipm-anno__group-eye";
    eye.setAttribute("data-action", "toggle-group");
    eye.setAttribute("data-group", key);
    eye.setAttribute("aria-pressed", shown ? "true" : "false");
    eye.setAttribute("aria-label", "显示" + groupTitle(key) + (panelMode === "comments" ? "评论" : "批注"));
    eye.title = shown ? "这一栏先不显示" : "重新显示这一栏";
    eye.innerHTML = shown ? ICON.eye : ICON.eyeOff;
    head.appendChild(eye);

    return head;
  }

  /** 这张编辑卡是不是「评论」的(而不是批注或回复)。 */
  function isCommentDraft() {
    if (editorDraft === null) return false;
    if (editorDraft.kind === "reply") return false;
    if (editorDraft.kind === "create") return editorDraft.page === true;
    var on = annoById(editorDraft.annoId);
    return on !== null && isPageComment(on);
  }

  /**
   * 当前编辑卡该落在哪一组、组内哪个位置。没有编辑器时返回 null。
   *
   * 评论不走这里:新评论的编辑卡落在「写一条评论」那颗按钮的位置上(见 render),
   * 改已有评论的编辑卡落在那条自己的位置上(见 renderCommentItem)—— 反正不该
   * 按正文位置插进某个分栏,它压根没有正文位置。
   */
  function draftSlot() {
    if (!editorDraft) return null;
    if (panelMode === "comments") return null;
    if (editorDraft.kind === "create") {
      return { group: defaultVisibility(), inline: false, at: null };
    }
    var on = annoById(editorDraft.annoId);
    if (on === null) return null;
    return { group: groupOf(on), inline: true, at: on.id };
  }

  /** 新建卡在组内的位置:就是它选中那段话在正文里的位置,和普通卡片一起排。 */
  function draftKey() {
    if (!editorDraft) return Infinity;
    if (editorDraft.kind !== "create") {
      var on = annoById(editorDraft.annoId);
      return on === null ? Infinity : positionKey(on);
    }
    return positionKey({
      id: editorDraft.draftId,
      target: { selectors: composerSelection ? composerSelection.selectors : [] }
    });
  }

  /**
   * 眼睛收走后,正文里对应的高亮也跟着收。
   *
   * 收走的是「画上去的那一笔」,不是那段文字:`<mark>` 仍旧裹着原文,只把底色与
   * 下划线撤掉,所以收走一栏不会把正文挖出几个洞、行高也不动。
   *
   * 隐藏态挂在 <html> 上而不是面板上 —— `<mark>` 在正文里、眼睛在面板里,两棵
   * 子树没有公共祖先,只有根节点同时罩得住两边(与 syncChrome 那组状态类同处)。
   */
  function syncGroupVisibility() {
    var prefs = store.prefs();
    var cl = document.documentElement.classList;
    ["public", "private", "local"].forEach(function (g) {
      /* 读的**始终是批注那一份**(不是 groupShownKey):正文里的 mark 属于批注,
         评论那一栏的眼睛管不着它。在评论面板里收掉一栏,文章该怎么画还怎么画。 */
      var off = prefs[prefKey("show", g)] === false;
      cl.toggle("aipm-anno-hide-" + g, off);
      /* 收走的那几条也别再留在 Tab 序列里:看不见的东西被键盘停在上面,焦点环
         会凭空画在一段没有任何标记的文字上。(aria-label 留着 —— 文字本身还要
         能被读出来,把整个 mark 打成 aria-hidden 会把那段正文一起读没了。) */
      var marks = document.querySelectorAll('mark.aipm-anno-mark[data-group="' + g + '"]');
      for (var i = 0; i < marks.length; i++) {
        marks[i].setAttribute("tabindex", off ? "-1" : "0");
      }
    });
  }

  function render() {
    closeDeleteConfirmation(false);
    /* 列表整体重建,上一轮物化出来的编辑卡已经随之消失 —— 先把 els 里那组
       指针清掉,免得后面读到已经脱开的节点。 */
    unmountEditor();
    closePop();
    /* 面板与正文是两棵子树,一栏的显隐得同时在两边落地:列表这边按 prefs 少排
       几栏的内容,正文那边换一根根节点上的 class。 */
    syncGroupVisibility();

    var all = publicList.concat(privateList).concat(localList).filter(listed);
    var items = all.filter(inMode);
    els.count.textContent = items.length ? String(items.length) : "";
    els.count.hidden = items.length === 0;
    els.list.textContent = "";

    if (panelMode === "comments" && items.length > 0) {
      var sorting = sortRow();
      if (!items.some(repliesOf)) sorting.querySelector(".aipm-anno__foldall").remove();
      els.list.appendChild(sorting);
    }

    var draft = draftSlot();
    var prefs = store.prefs();
    var commentSort = prefs.commentSort;
    /* 新批注按正文位置排序，整页评论的编辑器位于评论列表末尾。 */
    var draftRank = draft === null || draft.inline ? null : draftKey();

    var groups = [
      { key: "public", list: publicList },
      { key: "private", list: privateList },
      { key: "local", list: localList }
    ];
    groups.forEach(function (g) {
      // 未定位的批注在列表末尾单独展示。
      var visible = g.list.filter(listed).filter(function (anno) {
        return !orphanIds[anno.id];
      }).filter(inMode);
      visible.sort(panelMode === "comments" ? commentComparator(commentSort) : byPosition);

      var draftHere = draft !== null && !draft.inline && draft.group === g.key;
      var hidden = prefs[groupShownKey(g.key)] === false;
      var header = els.list.appendChild(groupHead(g.key, visible.length + (draftHere ? 1 : 0), prefs));

      /* 编辑器由 render 现场产出(列表每轮整体重建),而且要落在它该在的位置上:
         新批注按它选中那段文字的位置插进排序好的列表,不再钉在分组最前面。 */
      var pending = draftHere ? materializeEditor() : null;
      /* 收走的那一栏不排内容;正在写的那张卡除外 —— 编辑器还在内存里、屏幕上
         却什么都没有,是说不过去的。 */
      if (hidden || prefs[prefKey("collapsed", g.key)] === true) {
        if (pending !== null) {
          els.list.appendChild(pending);
        }
        return;
      }
      if (visible.length === 0 && pending === null) {
        var empty = document.createElement("p");
        empty.className = "aipm-anno__empty";
        empty.setAttribute("data-group", g.key);
        var kind = panelMode === "comments" ? "评论" : "批注";
        if (g.key === "private" && !auth.isLoggedIn()) {
          var login = document.createElement("button");
          login.type = "button";
          login.textContent = "登录 GitHub";
          login.addEventListener("click", openAccount);
          empty.append(login, " 后查看私有" + kind + "。");
        } else if (g.key === "local" && panelMode === "annotations") {
          empty.textContent = "选中正文，点击铅笔即可添加批注。";
        } else {
          empty.textContent = "暂无" + groupTitle(g.key) + kind + "。";
        }
        if (g.key === "local" && panelMode === "annotations") els.list.appendChild(empty);
        else header.insertBefore(empty, header.querySelector(".aipm-anno__group-eye"));
      }
      var inComments = panelMode === "comments";
      visible.forEach(function (anno) {
        if (pending !== null && (inComments || draftRank <= positionKey(anno))) {
          els.list.appendChild(pending);
          pending = null;
        }
        els.list.appendChild(inComments ? renderCommentItem(anno) : renderItem(anno));
      });
      if (pending !== null) {
        els.list.appendChild(pending);
      }
    });

    /* 未定位组不进「评论」模式:评论本来就没有位置,列在这里毫无意义。
       被眼睛收走的那些也不进来:眼睛说的是「这一栏先不显示」,未定位的条目仍旧
       属于它原来那一栏,不该从这里漏回来。收走的那一条画不出高亮,也没进
       orphanIds 之外的任何地方,这里不滤就是一条藏不住的漏网之鱼。 */
    var shownOrphans = orphans.filter(function (anno) {
      return prefs[groupShownKey(groupOf(anno))] !== false;
    });
    if (shownOrphans.length > 0 && panelMode === "annotations") {
      var oh = document.createElement("div");
      oh.className = "aipm-anno__group-head is-orphan";
      var ohLabel = document.createElement("span");
      ohLabel.className = "aipm-anno__group-title";
      ohLabel.textContent = "未在正文中定位";
      oh.appendChild(ohLabel);
      var ohNum = document.createElement("span");
      ohNum.className = "aipm-anno__group-count";
      ohNum.textContent = String(shownOrphans.length);
      oh.appendChild(ohNum);
      oh.title = "页面改过之后这些批注找不到原来的位置了;它们没有被删掉";
      els.list.appendChild(oh);
      shownOrphans.forEach(function (anno) {
        els.list.appendChild(renderItem(anno, true));
      });
    }

    /* 评论入口与新建编辑器共用列表末尾的位置。 */
    if (panelMode === "comments") {
      var composer = editorDraft !== null && editorDraft.page === true ? materializeEditor() : null;
      if (composer !== null) {
        els.list.appendChild(composer);
      } else if (editorDraft === null) {
        var newbtn = document.createElement("button");
        newbtn.type = "button";
        newbtn.className = "aipm-anno__newbtn";
        newbtn.setAttribute("data-action", "new-comment");
        newbtn.innerHTML = ICON.edit + "<span>写一条评论</span>";
        newbtn.addEventListener("click", function () {
          startPageComment();
        });
        els.list.appendChild(newbtn);
      }
    }

    /* 手机上 peek 的高度按「一张卡」算,而卡片是这里刚建出来的 —— 重建完顺手
       重算一次,否则 peek 会停在上一轮的数值上。refreshPeek 内部对 data-snap 的
       存取在同一个任务里完成,浏览器只画一帧,不会闪。 */
    if (mode === "sheet") applyMetrics();

    /* 「回复 @某人」点下去的那一下落在这儿:节点要等整棵列表建完才在文档里,
       在上面边建边滚是滚不动的。与正文高亮点击走同一套「滚过去 + 闪一下」。 */
    if (pendingFocus !== null) {
      var target = els.list.querySelector('[data-reply-id="' + pendingFocus + '"]');
      pendingFocus = null;
      if (target) {
        target.scrollIntoView({ block: "center", behavior: "smooth" });
        target.classList.add("is-flash");
        setTimeout(function () {
          target.classList.remove("is-flash");
        }, 900);
      }
    }
  }

  /* 外观、可见范围和更多操作共用浮层定位。 */

  var openPop = null;

  function closePop() {
    if (openPop !== null) {
      if (openPop.cleanup) openPop.cleanup();
      if (openPop.node.parentNode) openPop.node.parentNode.removeChild(openPop.node);
      if (openPop.trigger) openPop.trigger.setAttribute("aria-expanded", "false");
      openPop = null;
    }
  }

  function showCardPopover(wrap, trigger, pop, alignEnd) {
    function dismiss() {
      closePop();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    }
    function position() {
      var anchor = trigger.getBoundingClientRect();
      var bounds = els.list.getBoundingClientRect();
      if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) {
        dismiss();
        return;
      }
      var left = Math.max(0, bounds.left) + 8;
      var right = Math.min(window.innerWidth, bounds.right) - 8;
      var rect = pop.getBoundingClientRect();
      var x = alignEnd ? anchor.right - rect.width : anchor.left;
      var below = anchor.bottom + 4;
      var y = below + rect.height <= window.innerHeight - 8 ? below : anchor.top - rect.height - 4;
      pop.style.left = Math.max(left, Math.min(x, right - rect.width)) + "px";
      pop.style.top = Math.max(8, y) + "px";
    }
    function onFocusOut(e) {
      if (!wrap.contains(e.relatedTarget)) closePop();
    }
    pop.setAttribute("popover", "manual");
    wrap.appendChild(pop);
    trigger.setAttribute("aria-expanded", "true");
    openPop = { wrap: wrap, node: pop, trigger: trigger, cleanup: function () {
      wrap.removeEventListener("focusout", onFocusOut);
      els.list.removeEventListener("scroll", position);
      window.removeEventListener("resize", dismiss);
    } };
    pop.showPopover();
    pop.addEventListener("keydown", function (e) {
      menuKeys(e, pop, dismiss);
    });
    wrap.addEventListener("focusout", onFocusOut);
    els.list.addEventListener("scroll", position, { passive: true });
    window.addEventListener("resize", dismiss);
    position();
    return dismiss;
  }

  function popRow(label, html) {
    return (
      '<div class="aipm-anno__pop-row"><span class="aipm-anno__pop-label">' +
      label +
      "</span>" +
      html +
      "</div>"
    );
  }

  /**
   * 开/关「外观」浮层。`current` 是这条(或这张草稿卡)现在的 {style, color},
   * `apply` 收到 {style?} 或 {color?} 后负责落地 —— 已存的批注走 patchAnnotation,
   * 草稿卡只改内存态。这样同一个浮层两边都能用。
   */
  function togglePop(wrapEl, current, apply) {
    var same = openPop !== null && openPop.wrap === wrapEl;
    closePop();
    if (same) return;
    var pop = document.createElement("div");
    pop.className = "aipm-anno__pop";
    pop.setAttribute("role", "group");
    pop.setAttribute("aria-label", "批注外观");
    pop.innerHTML = popRow("样式", styleHtml()) + popRow("颜色", swatchHtml());
    // styleHtml/swatchHtml 产出的是 .aipm-anno__tb-style 与 .aipm-anno__swatch,
    // 选中态与悬浮窗共用一套 is-active。
    var st = pop.querySelector('[data-style="' + styleOf(current) + '"]');
    if (st) st.classList.add("is-active");
    var sw = pop.querySelector('[data-color="' + (current.color || store.DEFAULT_COLOR) + '"]');
    if (sw) sw.classList.add("is-active");
    pop.addEventListener("click", function (e) {
      var styleBtn = e.target.closest(".aipm-anno__tb-style");
      if (styleBtn) {
        e.stopPropagation();
        var nextStyle = styleBtn.getAttribute("data-style");
        closePop();
        if (nextStyle !== styleOf(current)) apply({ style: nextStyle });
        return;
      }
      var swatch = e.target.closest(".aipm-anno__swatch");
      if (!swatch) return;
      e.stopPropagation();
      var color = swatch.getAttribute("data-color");
      closePop();
      if (color !== (current.color || store.DEFAULT_COLOR)) apply({ color: color });
    });
    showCardPopover(wrapEl, wrapEl.querySelector("button"), pop, !!wrapEl.closest(".aipm-anno__item"));
    pop.querySelector(".is-active").focus({ preventScroll: true });
  }

  /** 可见范围菜单的键盘操作:方向键与 Home / End 移动焦点,Escape 收起。 */
  function menuKeys(e, list, close) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    var options = Array.from(list.querySelectorAll("button:not(:disabled)"));
    if (!options.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    var index = options.indexOf(document.activeElement);
    if (e.key === "Home") index = 0;
    else if (e.key === "End") index = options.length - 1;
    else index = (index + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
    options[index].focus();
  }

  /** 选择可见范围后调用 changeVisibility。 */
  function toggleVisPop(wrapEl, trigger, anno) {
    var same = openPop !== null && openPop.wrap === wrapEl;
    closePop();
    if (same) return;
    var pop = document.createElement("div");
    pop.className = "aipm-anno__vispop";
    pop.setAttribute("role", "listbox");
    pop.setAttribute("aria-label", "可见范围");
    pop.innerHTML = visOptionsHtml();
    var current = null;
    pop.querySelectorAll("button[data-vis]").forEach(function (b) {
      var on = b.getAttribute("data-vis") === anno.visibility;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", String(on));
      if (on) current = b;
    });
    var dismiss = showCardPopover(wrapEl, trigger, pop, false);
    pop.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-vis]");
      if (!b) return;
      e.stopPropagation();
      dismiss();
      changeVisibility(anno, b.getAttribute("data-vis"));
    });
    current.focus({ preventScroll: true });
  }

  /* ---------------------------------------------------------------
     回复的账号信息、折叠与翻页
     ---------------------------------------------------------------
     一条热评底下挂着几十条回复时,列表不该被它一条占满 —— B 站与 YouTube 用的
     是同一个办法:先露几条,剩下的折在一颗「展开」下面;顶层回复本身也翻页。
     缩进只留一档(原始评论 → 回复 → 回复回复),再往里的那条改口称「回复 @某人」,
     层次由文字说清,而不是由左边的空白说清(400px 宽的面板里,第二档缩进之后
     正文只剩一条竖线)。

     这一整套是**批注卡与评论卡共用**的:「收起回复」、逐层折叠、@ 拍平、翻页、
     计数都长在 repliesBox 里,两边的层级不可能各漂一套。

     **折叠是逐层独立的**:每个节点只管自己那几条直接子回复,一个楼层底下挂了
     几十条、其中某一条底下又挂了几十条,两处各收各的 —— 一刀切在楼层上的话,
     「这一层很多」与「那一层很多」只能一起收,想看其中一个就得把整层铺开。
     开合态因此按 **节点 id** 记(楼层也就是个节点),不是按楼层记。

     逐层折叠治的是「某一层特别宽」;**治不了「每一层都不少」** —— 每层露 3 条,
     三层下去就是 1 + 3 + 9,再深一层又翻三倍。所以每个楼层另有一道总行数
     上限(REPLY_ROWS_MAX),铺满了就折成一颗「本层还有 N 条回复」。两道各管一头:
     前者管读起来顺不顺,后者管画出来的行数有没有底。

     展开态存在 replyView 里,**不属于任何一次渲染** —— 面板每敲一个字就整个重建
     一遍,状态要是记在节点上,刚展开的那几条会当场收回去。
     */
  var REPLY_PREVIEW = 3;
  /* 一个楼层一次最多铺多少行。取 20 是因为逐层折叠之后,一棵「每层都满 3 条」的树
     到第二层是 1+3 = 4 行,到第三层是 13,再深一层就是 40 —— 上限正好卡在开始
     不像话的那一档之前。 */
  var REPLY_ROWS_MAX = 20;
  var REPLY_PAGE = 20;
  /**
   * annoId -> { page: 1, open: { <replyId>: true }, closed: { <replyId>: true },
   *             rows: { <floorId>: n }, unfolded: bool }
   *
   * open / closed 是一层的两个方向:open = 这一层全铺开(越过「先露三条」的预览),
   * closed = 这一层一条不露。两个都没有 = 按默认来(先露 REPLY_PREVIEW 条)。
   */
  var replyView = {};
  /** 「回复 @某人」点下去要跳的那一条。跳转发生在 render 末尾 —— 节点那时才在文档里。 */
  var pendingFocus = null;

  function replyViewOf(annoId) {
    var v = replyView[annoId];
    if (!v) {
      v = { page: 1, open: {}, closed: {}, rows: {} };
      replyView[annoId] = v;
    }
    return v;
  }

  /** 顶层的祖先 —— 这条回复挂在哪个楼层下。父级悬空时就是它自己。 */
  function floorIdOf(byId, reply) {
    var cur = reply;
    var guard = 0;
    while (cur && cur.parentId && byId[cur.parentId] && guard < 1000) {
      cur = byId[cur.parentId];
      guard++;
    }
    return cur ? cur.id : null;
  }

  /**
   * 按当前的开合态,这个节点连它自己在内**本该**铺几行。与真实铺开的那一轮
   * (paintReply)走的是同一条规则,只是不设上限 —— 两个数一减,就是被楼层总行数
   * 上限截掉的那些,楼层末尾那颗「本层还有 N 条回复」据此报数。
   *
   * 只看真实存在的节点,所以这里是 O(这棵子树里真正有几条回复),不是按每层
   * 乘 3 指数展开的。
   */
  function plannedRows(childrenOf, openSet, closedSet, node) {
    var kids = childrenOf[node.id] || [];
    var n = 1;
    for (var i = 0; i < limitOf(node, kids, openSet, closedSet); i++) {
      n += plannedRows(childrenOf, openSet, closedSet, kids[i]);
    }
    return n;
  }

  /**
   * 这一层铺几条。三态:
   *   closed        → 一条不露
   *   open          → 全铺
   *   都没有(默认) → 先露 REPLY_PREVIEW 条
   *
   * 默认态只对**第一层**(原始批注/评论 → 回复)有意义 —— 那一层是「这条下面有些
   * 什么人在说话」,先露三条让人扫得动。再往里(回复 → 回复回复)那一层本来常常
   * 只有一两条,「先露三条」在那儿等于没有折叠,所以它靠 closed 明确收放。
   */
  function limitOf(node, kids, openSet, closedSet) {
    if (closedSet[node.id] === true) return 0;
    if (openSet[node.id] === true) return kids.length;
    return Math.min(REPLY_PREVIEW, kids.length);
  }

  /**
   * 从某个节点一路往上到楼层,把沿途每个节点都记进来(含它自己)。回复框与刚发出
   * 的那条回复都要靠它:它们落在最里面,沿途任何一层收着都看不见。
   */
  function ancestorChain(byId, reply) {
    var chain = [];
    var cur = reply;
    var guard = 0;
    while (cur && guard < 1000) {
      chain.push(cur.id);
      cur = cur.parentId ? byId[cur.parentId] : null;
      guard++;
    }
    return chain;
  }

  /**
   * 自己刚发的回复一定要看得见 —— 它要是落进一个收着的楼层、或落到还没翻到的那一页
   * 里,发完就像没发出去。所以发之前先把落点放开。
   *
   * 落点拿**当前**数据算:父回复一定已经在本地(服务端只收已经存在的楼层),新回复
   * 本身还没回来,但它在哪一层完全由父级决定。
   */
  function openReplyTarget(anno, parentId) {
    var byId = {};
    (anno.replies || []).forEach(function (r) {
      byId[r.id] = r;
    });
    var view = replyViewOf(anno.id);
    /* 发回复同理:发完那次重渲染不能把新回复连同整块回复区一起折回去。 */
    view.folded = false;
    if (parentId && byId[parentId]) {
      /* 新回复恒挂在父级的**最后**,而父级那一层要是正收着(只露前几条),它正好
         落在折叠外面 —— 所以沿途每一层都得放开,不只是楼层那一层。 */
      ancestorChain(byId, byId[parentId]).forEach(function (id) {
        view.open[id] = true;
      });
      return;
    }
    /* 回的是这条批注自己 → 新回复是一条新的顶层楼层,排在最后一条之后。它落在
       第几页现在就能算出来:现有的顶层楼层数就是它的下标。 */
    var floors = 0;
    (anno.replies || []).forEach(function (r) {
      if (!(r.parentId && byId[r.parentId])) floors++;
    });
    view.page = Math.max(view.page, Math.floor(floors / REPLY_PAGE) + 1);
  }

  /**
   * 跳到被回复的那一条。滚动落在 render 的末尾 —— 这儿建出来的节点那时才在文档里。
   *
   * 放开楼层、翻到它那一页这两步其实**够不着**:@ 那一行与它指的那一条在同一个
   * 楼层里,而父级在 DFS 里恒排在子级之前,所以父级露得出来时子级一定也露着 ——
   * 能点到那颗 @,就说明目标已经画在屏幕上了。留着是因为这两条是从「折叠规则」
   * 推出来的,规则哪天改了(比如折叠改成按热度挑几条),跳转不该跟着坏在一处
   * 没人会想到的地方。
   */
  function jumpToReply(anno, replyId) {
    var view = replyViewOf(anno.id);
    var byId = {};
    var floorless = [];
    (anno.replies || []).forEach(function (r) {
      byId[r.id] = r;
    });
    (anno.replies || []).forEach(function (r) {
      /* 顶层 = 没有父级,或父级已经找不到(悬空 parentId)。与 repliesBox 同一套判定。 */
      if (!(r.parentId && byId[r.parentId])) floorless.push(r);
    });
    var target = byId[replyId];
    if (!target) return;
    var floor = floorIdOf(byId, target);
    if (floor) {
      view.open[floor] = true;
      floorless.forEach(function (f, i) {
        if (f.id !== floor) return;
        view.page = Math.max(view.page, Math.floor(i / REPLY_PAGE) + 1);
      });
    }
    pendingFocus = replyId;
    render();
  }

  /** 回复标题：头像、GitHub 登录 ID、作者标识和时间。 */
  function replyHead(anno, reply) {
    var head = document.createElement("div");
    head.className = "aipm-anno__reply-head";

    var author = displayAuthor(reply.author);
    var av = avatarOf(author);
    av.classList.add("is-sm");
    head.appendChild(av);

    head.appendChild(nameOf(author, "aipm-anno__reply-who"));
    /* 「这条是楼主的」—— B 站叫 UP 主、YouTube 叫创作者。几十层的高楼里,作者
       本人的一句话比别人的重,而这个信息只有 githubId 说得清;不标出来,读者
       只能拿名字去猜,而名字可以重。 */
    if (isFloorOwner(anno, reply)) {
      var badge = document.createElement("span");
      badge.className = "aipm-anno__badge is-author";
      badge.textContent = "作者";
      head.appendChild(badge);
    }

    var when = relTime(reply.createdAt);
    if (when) {
      var time = document.createElement("time");
      time.className = "aipm-anno__reply-time";
      time.dateTime = reply.createdAt;
      time.textContent = when;
      time.title = absTime(reply.createdAt);
      head.appendChild(time);
    }
    head.appendChild(spacerNode());

    if (canReply(anno) || canDeleteReply(anno, reply)) {
      head.appendChild(actionMenu("aipm-anno__reply-tools", "回复选项", function () {
        var tools = document.createDocumentFragment();
        if (canReply(anno)) {
          tools.appendChild(
            iconButton(ICON.reply, "回复这条", "reply", function () {
              startReply(anno, reply);
            })
          );
        }
        if (canDeleteReply(anno, reply)) {
          var del = ibtn(ICON.trash, "删除这条回复", "delete-reply");
          del.classList.add("is-danger");
          confirmDelete(del, "回复", function () {
            removeReply(anno, reply);
          });
          tools.appendChild(del);
        }
        return tools;
      }));
    }
    return head;
  }

  /**
   * 回复的正文。缩进到顶之后(`parent` 非空)在最前面补一句「回复 @某人」——
   * B 站与 YouTube 都是这个写法:层次说在正文里,不再往右缩。那颗 @ 可点,
   * 点了跳到被回复的那一条;高楼里「他到底在回谁」因此不用靠猜。
   */
  function replyBody(anno, reply, parent) {
    var p = document.createElement("p");
    p.className = "aipm-anno__reply-body";
    if (parent) {
      var at = document.createElement("button");
      at.type = "button";
      at.className = "aipm-anno__reply-at";
      at.textContent = "回复 @" + loginOf(displayAuthor(parent.author));
      at.title = "跳到这条回复";
      at.addEventListener("click", function () {
        jumpToReply(anno, reply.parentId);
      });
      p.appendChild(at);
      /* 登录 ID 与正文用全角冒号分隔。 */
      p.appendChild(document.createTextNode("："));
    }
    p.appendChild(document.createTextNode(reply.body));
    return p;
  }

  /**
   * 各处「还能展开」共用的那颗按钮。`depth` 是它将要展开的那一层 —— 按钮自己缩进
   * 到那一层的宽度上,读者才知道按下去多出来的是谁的回复(逐层折叠之后,同一屏上
   * 可能有好几颗,不缩进就分不清哪颗管哪条)。
   */
  function moreButton(className, label, depth, onClick) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = className;
    b.textContent = label;
    /* 缩进由调用方按 repliesBox 的 MAX_DEPTH 计算。 */
    if (depth > 0) b.setAttribute("data-depth", String(depth));
    b.addEventListener("click", onClick);
    return b;
  }

  /**
   * 回复区。批注卡与评论卡共用 —— 「回复」这件事两边长得一样,没理由两套。
   * 没有回复时返回 null。
   *
   * 卡片级开合由两个开关决定:
   *   `opts.cardFold` = 这张卡**能**把整块回复区收起来(两张卡都传);
   *   `opts.folded`   = 默认就收着(只有批注卡传)。
   *
   * 批注卡默认收起:批注模式是拿来扫读正文里那些标记的,一屏十几条,每条都摊开
   * 几十行回复就没法扫了。评论卡默认展开 —— 去评论面板就是来看对话的,再折一道
   * 只是多一次点击;但「全部折叠」那颗全局按钮要靠它才收得动。
   *
   * 收起来那一版只挂一颗「展开 N 条回复」;摊开之后仍旧走下面那整套(逐层折叠、
   * @ 拍平、楼层上限、翻页),末尾再留一条回去的路。
   */
  function repliesBox(anno, opts) {
    var replies = anno.replies || [];
    var replyingHere =
      editorDraft !== null && editorDraft.kind === "reply" && editorDraft.annoId === anno.id;
    var replyParent = replyingHere ? editorDraft.parentId || null : null;
    /* 卡片级开合。状态记三态:view.folded 为 undefined = 还没人点过,按默认来 ——
       这样「全部展开 / 全部折叠」与单张卡自己的开合能共用同一个字段,谁后点谁说了算。 */
    var cardFold = !!(opts && opts.cardFold) && replies.length > 0;
    var card = cardFold ? replyViewOf(anno.id) : null;
    var cardFolded =
      cardFold && (card.folded === undefined ? !!(opts && opts.folded) : card.folded === true);
    /* 回复期间保持对话展开。 */
    if (cardFolded && !replyingHere) {
      var wrap = document.createElement("div");
      wrap.className = "aipm-anno__replies-foldwrap";
      wrap.appendChild(
        moreButton("aipm-anno__replies-fold", "展开 " + replies.length + " 条回复", 0, function () {
          card.folded = false;
          render();
        })
      );
      return wrap;
    }
    if (replies.length > 0) {
      var box = document.createElement("div");
      box.className = "aipm-anno__replies";
      var byId = {};
      replies.forEach(function (r) {
        byId[r.id] = r;
      });
      /* 楼层先按「谁回了谁」挂成一棵树,再顺着树铺开 —— 不是照收到的顺序平铺。
         平铺时后写的那条总排在最后:回第一层的那条会落在「顶层第二条」底下、
         缩进还是一层,读起来就是「回的是顶层第二条」—— 回复挂到了不是它回的那条
         名下。回复挨着它回的那条站,缩进才说明得了问题。
         父回复被删之后 parentId 会悬空,那种按顶层渲染(缩进到看不见的层级里更糟)。
         父级恒在子级之前(服务端只收已经存在的楼层),所以这棵树不会有环。 */
      var childrenOf = {};
      replies.forEach(function (r) {
        var parent = r.parentId && byId[r.parentId] ? r.parentId : "";
        if (!childrenOf[parent]) childrenOf[parent] = [];
        childrenOf[parent].push(r);
      });
      /* 缩进只留**一档**:原始评论 → 回复 → 回复回复。再深的那一层不再往右缩,
         改由正文开头那句「回复 @某人」说清层次 —— 400px 宽的面板里,第二档缩进
         之后正文就只剩一条竖线,而楼中楼之间的回复本来也不该再开一层。 */
      var MAX_DEPTH = 1;

      var view = replyViewOf(anno.id);
      var floors = childrenOf[""] || [];
      /* 正在回复的那一条必须看得见:它在哪一页就翻到哪一页,缩在哪个收着的楼层里
         就把它展开。写的时候看不见自己回的是谁,这个输入框就没有出口。 */
      var openSet = {};
      Object.keys(view.open).forEach(function (id) {
        if (view.open[id]) openSet[id] = true;
      });
      var closedSet = {};
      Object.keys(view.closed).forEach(function (id) {
        if (view.closed[id]) closedSet[id] = true;
      });
      /* 逐层折叠之后,要让某一条看得见就得把它**沿途每一层**都放开 —— 只放开楼层
         不够,中间任何一层收着,它就还是画不出来。编辑器与 @ 跳转都走这一条。 */
      var editorChain = replyingHere && replyParent ? ancestorChain(byId, byId[replyParent]) : [];
      editorChain.forEach(function (id) {
        openSet[id] = true;
        delete closedSet[id]; // 收着的层要放开,不能同时又收着
      });
      var editorFloor = editorChain.length > 0 ? editorChain[editorChain.length - 1] : null;
      var page = view.page;
      if (editorFloor) {
        floors.forEach(function (f, i) {
          if (f.id === editorFloor) page = Math.max(page, Math.floor(i / REPLY_PAGE) + 1);
        });
      }
      var shownFloors = floors.slice(0, page * REPLY_PAGE);

      /* 要翻页才看得全的时候,先报一句总数 —— 「还有多少条没看见」是这一页唯一
         说不清的事。总共没几条时它就是废话,不挂。 */
      if (replies.length > REPLY_PREVIEW) {
        var count = document.createElement("div");
        count.className = "aipm-anno__replies-count";
        count.textContent = "共 " + replies.length + " 条回复";
        box.appendChild(count);
      }

      /* budget = 这个楼层还剩几行可铺(见 REPLY_ROWS_MAX)。返回这一趟真正铺了几行
         —— 含它自己,楼层末尾拿它跟 plannedRows 一比就知道被截掉了多少。 */
      var paintReply = function (r, depth, budget) {
        /* 一行都铺不出来了就回头,调用方据此停手 —— 检查放在入口而不是循环里,
           这样「还剩几行」与实际铺出来的行数永远对得上。 */
        if (budget.left <= 0) return 0;
        budget.left--;
        var rows = 1;

        var line = document.createElement("div");
        line.className = "aipm-anno__reply";
        line.setAttribute("data-reply-id", r.id);
        if (depth > 0) line.setAttribute("data-depth", String(Math.min(depth, MAX_DEPTH)));

        /* 回复排成「头一行 + 正文」两段,而不是**作者**正文一串连排:操作按钮
           挂在这条回复自己的头一行右端,位置就固定了 —— 连排时它们跟在正文尾巴
           后面,每条回复的按钮都落在不同的横坐标上,越读越散。这也正是批注卡
           自己的排法(左边是谁、右边是能对它做的事)。 */
        line.appendChild(replyHead(anno, r));
        /* 缩进已经到顶、这条却又是在回某一条 —— 层次改由正文里那句「回复 @某人」
           说清。父级悬空时 parent 取不到,那就不说(它按顶层渲染)。 */
        var over = depth > MAX_DEPTH && r.parentId ? byId[r.parentId] : null;
        line.appendChild(replyBody(anno, r, over || null));

        box.appendChild(line);
        /* 这一层自己收自己的(三态见 limitOf)。它与楼层那道总行数上限是两回事
           —— 前者说不清「还有几条」的时候,后者兜底。

           「收起」只挂在缩进的最深一档(`MAX_DEPTH`)上,也就是槽位里那一层
           「回复」:它收的是自己那串「回复回复」。更深的不挂 —— 缩进到顶之后
           它们的子回复跟它们铺在同一个档位上,每层各挂一颗,读者看到的就是三四颗
           一模一样的「收起回复」摞在一起,而且收的深度各不相同,点哪颗全靠猜。
           一档一颗还保证了相邻两颗之间必定隔着别的行,不会再连成一片。 */
        var kids = childrenOf[r.id] || [];
        var open = openSet[r.id] === true;
        var closed = closedSet[r.id] === true;
        var limit = limitOf(r, kids, openSet, closedSet);
        var sweepable = depth === MAX_DEPTH && kids.length > 0;
        var painted = 0;
        for (var i = 0; i < kids.length && painted < limit; i++) {
          var got = paintReply(kids[i], depth + 1, budget);
          if (got === 0) break;
          painted++;
          rows += got;
        }
        /* 「还剩几条」只有把这一层数完了才敢报。被楼层总额截断时这一层的开合不挂:
           那一刻「还剩几条」是总额说了算,挂在这儿会报一个只数了本层的数,点下去
           也补不齐(补得齐的那颗在楼层末尾)。 */
        if (painted >= limit) {
          var rest = closed || open ? 0 : kids.length - painted;
          var label = null;
          var foldTo = null;
          if (closed) {
            label = "展开 " + kids.length + " 条回复";
            foldTo = "open";
          } else if (rest > 0) {
            label = "展开剩余 " + rest + " 条回复";
            foldTo = "open";
          } else if (sweepable) {
            /* 全铺着、还有子回复可收 —— 挂一颗「收起」。最深那一档里常常只有一
               两条,「先露三条」的预览在那儿等于没有折叠,不挂这颗就根本收不掉。
               槽位里那一层自己不挂 —— 它那三条预览是有用的,不该再多一颗按钮。

               上面「还剩几条」那一支不看 depth:铺不下的回复再不给颗按钮,它们就
               永远露不出来了,那一支必须到处都能挂。 */
            label = "收起回复";
            foldTo = "closed";
          }
          if (label !== null) {
            box.appendChild(
              moreButton(
                "aipm-anno__reply-more",
                label,
                /* 缩进到它将要开合的那一层的**实际**档位上 —— 深过封顶的那几层
                   是平铺的,按钮要是还按 depth + 1 缩,就会飘在它露出的那几条右边。 */
                Math.min(depth + 1, MAX_DEPTH),
                (function (node, how) {
                  return function () {
                    view.open[node.id] = how === "open";
                    view.closed[node.id] = how === "closed";
                    render();
                  };
                })(r, foldTo)
              )
            );
          }
        }
        return rows;
      };

      shownFloors.forEach(function (floor) {
        /* 逐层折叠之后「本该铺几行」与「真的铺了几行」一比,差出来的就是被楼层总
           行数截掉的那些。这道上限自己是可以顶开的:点一次多给一页。 */
        var cap = view.rows[floor.id] || REPLY_ROWS_MAX;
        var paintedRows = paintReply(floor, 0, { left: cap });
        var cut = plannedRows(childrenOf, openSet, closedSet, floor) - paintedRows;
        if (cut > 0) {
          box.appendChild(
            moreButton("aipm-anno__replies-more", "本层还有 " + cut + " 条回复", 0, function () {
              view.rows[floor.id] = cap + REPLY_ROWS_MAX;
              render();
            })
          );
        }
      });

      /* 顶层回复翻页。放在最后 —— 它是整段回复的下一页,不是某一个楼层的。 */
      var restFloors = floors.length - shownFloors.length;
      if (restFloors > 0) {
        box.appendChild(
          moreButton("aipm-anno__replies-more", "展开更多回复(" + restFloors + " 条)", 0, function () {
            view.page = page + 1;
            render();
          })
        );
      }
      /* 摊开之后要留一条回去的路 —— 否则「收起」就成了单向门:点开一次,这条
         从此一直摊着,「全部折叠」也就无从收起单张卡。 */
      if (cardFold) {
        box.appendChild(
          moreButton("aipm-anno__replies-fold", "收起全部回复", 0, function () {
            card.folded = true;
            render();
          })
        );
      }
      return box;
    }
    return null;
  }

  function appendReplyEditor(card, anno) {
    if (!editorDraft || editorDraft.kind !== "reply" || editorDraft.annoId !== anno.id) return;
    var form = materializeEditor();
    if (form) card.appendChild(form);
  }

  /** 批注和评论共用点赞操作，未定位的批注还可重新锚定。 */
  function itemActions(anno, isOrphan) {
    var acts = document.createElement("div");
    acts.className = "aipm-anno__item-actions";
    acts.appendChild(likeButton(anno));
    if (isOrphan) {
      acts.appendChild(
        actionButton("重新锚定", "reanchor", function () {
          reanchor(anno);
        })
      );
    }
    return acts;
  }

  /**
   * 「问助手」:把这条批注送进对话。
   *
   * 仅本机的批注上这颗按钮**按不动**,悬停里说明理由 —— 它的承诺是「只在那台
   * 设备上」,而语境会随提问发到问答后端、再进入模型上下文。按钮留着比整颗消失
   * 更容易理解:可见范围改成公开或私有后即可使用。
   */
  function askButton(anno) {
    if (!isLocal(anno)) {
      return iconButton(ICON.ask, "问助手", "ask", function () {
        askAssistant(annotationContext(anno));
      });
    }
    var b = ibtn(ICON.ask, "问助手", "ask-local");
    b.disabled = true;
    b.title = "仅本机的批注不会离开这台设备;改为公开或私有后可以问助手。";
    return b;
  }

  /** 回复菜单项根据当前会话提供回复或登录入口。 */
  function cardReplyButton(anno) {
    var frag = document.createDocumentFragment();
    if (canReply(anno)) {
      frag.appendChild(
        iconButton(ICON.reply, "回复", "reply", function () {
          startReply(anno);
        })
      );
    } else {
      // 未登录看别人的批注:回复要在服务端落库,得先登录
      frag.appendChild(
        iconButton(ICON.reply, "登录后回复", "reply-login", function () {
          if (auth) auth.loginForDraft(draftForLogin());
        })
      );
    }
    return frag;
  }

  /** 作者的编辑与删除菜单项。编辑直接打开当前卡片的编辑器。 */
  function cardTools(anno) {
    var frag = document.createDocumentFragment();
    if (!canEdit(anno)) return frag;
    var what = isPageComment(anno) ? "评论" : "批注";

    frag.appendChild(
      iconButton(ICON.edit, "编辑这条" + what, "edit", function () {
        startEdit(anno);
      })
    );

    var del = ibtn(ICON.trash, "删除这条" + what, "delete");
    del.classList.add("is-danger");
    confirmDelete(del, what, function () {
      removeAnnotation(anno);
    });
    frag.appendChild(del);
    return frag;
  }

  /** 批注与评论共用右侧操作菜单。 */
  function headTools(anno) {
    return actionMenu("aipm-anno__headtools", isPageComment(anno) ? "评论选项" : "批注选项", function () {
      var tools = document.createDocumentFragment();
      tools.appendChild(askButton(anno));
      tools.appendChild(cardReplyButton(anno));
      tools.appendChild(cardTools(anno));
      return tools;
    });
  }

  function actionMenu(className, label, build) {
    var wrap = document.createElement("span");
    wrap.className = className;
    var trigger = ibtn(ICON.more, label, "options");
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    wrap.appendChild(trigger);

    function show(last) {
      var same = openPop !== null && openPop.wrap === wrap;
      closePop();
      if (same) {
        trigger.focus({ preventScroll: true });
        return;
      }
      var menu = document.createElement("div");
      menu.className = "aipm-anno__toolmenu";
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", label);
      menu.appendChild(build());
      var labels = { edit: "编辑", delete: "删除", "delete-reply": "删除回复" };
      menu.querySelectorAll("button").forEach(function (b) {
        b.setAttribute("role", "menuitem");
        b.tabIndex = -1;
        var text = document.createElement("span");
        text.className = "aipm-anno__tool-label";
        text.textContent = labels[b.dataset.action] || b.getAttribute("aria-label");
        b.appendChild(text);
      });
      var dismiss = showCardPopover(wrap, trigger, menu, true);
      menu.addEventListener("click", function (e) {
        var b = e.target.closest("button");
        if (b && !b.disabled && !b.classList.contains("is-danger")) dismiss();
      }, true);
      var options = menu.querySelectorAll("button:not(:disabled)");
      options[last ? options.length - 1 : 0].focus({ preventScroll: true });
    }
    trigger.addEventListener("click", function (e) {
      e.stopPropagation();
      show(false);
    });
    trigger.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      show(e.key === "ArrowUp");
    });
    return wrap;
  }

  /**
   * 评论卡。**不复用批注卡的骨架** —— 评论不锚正文,那张卡的顶栏(色点、引文、
   * 可见范围、角标)在这里全是空的,正文也没有高亮可画。评论要的是另一套:
   * 谁、什么时候、说了什么。头像是它的锚点,时间戳是它的顺序感。
   */
  function renderCommentItem(anno) {
    /* 编辑就在原位置进行:轮到这条时直接把卡片换成编辑态,而不是另起一张。 */
    if (editorDraft && editorDraft.kind === "edit" && editorDraft.annoId === anno.id) {
      var editing = materializeEditor();
      if (editing) return editing;
    }

    var wrap = document.createElement("article");
    wrap.className = "aipm-anno__comment" + (isLocal(anno) ? " rr-block" : "");
    wrap.setAttribute("data-anno-id", anno.id);
    /* 自己发的留一条左边线,那是卡片自己要说的。 */
    wrap.setAttribute("data-mine", canEdit(anno) ? "true" : "false");

    var head = commentHead(displayAuthor(anno.author), anno.createdAt);
    head.querySelector(".aipm-anno__cline").appendChild(visChip(anno));
    head.appendChild(headTools(anno));
    wrap.appendChild(head);

    var bodyText = escapeText(anno.body);
    if (bodyText) {
      var body = document.createElement("p");
      body.className = "aipm-anno__cbody";
      body.textContent = bodyText;
      wrap.appendChild(body);
    }

    var box = repliesBox(anno, { cardFold: true });
    if (box) wrap.appendChild(box);

    var acts = itemActions(anno, false);
    if (acts.childNodes.length > 0) wrap.appendChild(acts);
    appendReplyEditor(wrap, anno);
    return wrap;
  }

  function renderItem(anno, isOrphan) {
    /* 编辑就在原位置进行:轮到这条时直接把卡片换成编辑态,而不是另起一张。 */
    if (editorDraft && editorDraft.kind === "edit" && editorDraft.annoId === anno.id) {
      var editing = materializeEditor();
      if (editing) return editing;
    }

    var color = anno.color || store.DEFAULT_COLOR;
    var wrap = document.createElement("article");
    wrap.className = "aipm-anno__item" + (isLocal(anno) ? " rr-block" : "");
    wrap.setAttribute("data-anno-id", anno.id);
    wrap.setAttribute("data-color", color);
    wrap.setAttribute("data-style", styleOf(anno));

    var dotWrap = document.createElement("span");
    dotWrap.className = "aipm-anno__dotwrap";
    var dot = document.createElement("button");
    dot.type = "button";
    dot.className = "aipm-anno__dot";
    dot.setAttribute("data-action", "recolor");
    dot.setAttribute("data-color", color);
    dot.innerHTML = ICON.marker;
    dot.title = "画法与颜色";
    dot.setAttribute("aria-label", dot.title);
    if (canEdit(anno)) {
      dot.addEventListener("click", function (e) {
        e.stopPropagation();
        togglePop(dotWrap, anno, function (patch) {
          patchAnnotation(anno, patch);
        });
      });
    } else {
      dot.disabled = true;
      dot.classList.add("is-readonly");
    }
    dotWrap.appendChild(dot);

    var quoteText = quoteOf(anno);
    if (quoteText) {
      var q = document.createElement("blockquote");
      q.className = "aipm-anno__item-quote";
      /* 引文是正文里那一笔的副本 —— 点它就是回到正主那儿(见 jumpToPassage)。
         它得是「按钮」那一套的无障碍写法(role + tabindex + 键盘),但不能真做成
         <button>:引文是可以被选中、被复制的一段话,mousedown 被按钮拦下就选不
         动了(面板那条 preventDefault 只对 button 生效,见下面的 mousedown)。 */
      q.setAttribute("role", "button");
      q.setAttribute("tabindex", "0");
      q.title = "跳到正文中的位置";
      q.setAttribute("aria-label", "跳到正文:" + quoteText.slice(0, 60));
      q.appendChild(quoteInk(styleOf(anno), shownQuote(quoteText)));
      wrap.appendChild(q);
    }

    var bodyText = escapeText(anno.body);
    if (bodyText) {
      var body = document.createElement("p");
      body.className = "aipm-anno__item-body";
      body.textContent = bodyText;
      wrap.appendChild(body);
    }

    var meta = document.createElement("div");
    meta.className = "aipm-anno__meta";
    var author = displayAuthor(anno.author);
    var smart = anno.origin === "smart";
    if (smart || (author && (author.githubId > 0 || author.login !== "本机"))) {
      var who = nameOf(author, "aipm-anno__iname");
      if (smart) who.textContent = who.textContent.replace(/deepseek/gi, "ds");
      meta.append(smart ? smartAvatar() : avatarOf(author), who);
    }
    if (anno.createdAt) {
      var time = document.createElement("time");
      time.dateTime = anno.createdAt;
      time.title = absTime(anno.createdAt);
      time.textContent = relTime(anno.createdAt);
      meta.appendChild(time);
    }
    if (isOrphan) {
      var badge = document.createElement("span");
      badge.className = "aipm-anno__badge";
      badge.textContent = "未定位";
      meta.appendChild(badge);
    }
    var acts = itemActions(anno, isOrphan);
    acts.prepend(visChip(anno), meta, dotWrap);
    acts.appendChild(headTools(anno));
    wrap.appendChild(acts);

    var box = repliesBox(anno, { cardFold: true, folded: true });
    if (box) wrap.appendChild(box);
    appendReplyEditor(wrap, anno);
    return wrap;
  }

  function actionButton(label, action, handler) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "aipm-anno__link";
    b.setAttribute("data-action", action);
    b.textContent = label;
    b.addEventListener("click", handler);
    return b;
  }

  /** 引文最多铺这么长,再长的截断 —— 卡片是列表里的一条,不是阅读器。 */
  var QUOTE_MAX = 140;

  function shownQuote(text) {
    return text.length > QUOTE_MAX ? text.slice(0, QUOTE_MAX) + "…" : text;
  }

  /**
   * 引文行里那层「画上去的一笔」。
   *
   * 面板里的引文是正文里 <mark> 的副本,所以要长得跟正文里那段话一模一样:高亮 /
   * 划线 / 两者叠加,颜色跟着这条批注走(色值与画法那张表在 CSS 的 9. 正文里的
   * 高亮,两边共用)。
   *
   * 底色与下划线必须落在**行内**的这一层上,不能落在块级的 <blockquote> 上 ——
   * 块级会把它拉成一条通栏色带,只划线那种画法更明显:整行底下一条直线,连字与
   * 字之间的空档也划过去。而正文里那一笔是贴着字的,引文一旦折行就露馅。
   */
  function quoteInk(style, text) {
    var ink = document.createElement("span");
    ink.className = "aipm-anno__quote-ink";
    ink.setAttribute("data-style", style);
    ink.textContent = text;
    return ink;
  }

  function quoteOf(anno) {
    var sels = (anno.target && anno.target.selectors) || [];
    for (var i = 0; i < sels.length; i++) {
      if (sels[i].type === "TextQuoteSelector" && sels[i].exact) return sels[i].exact;
    }
    for (var j = 0; j < sels.length; j++) {
      if (sels[j].type === "TextPositionSelector") return "字符 " + sels[j].start + "–" + sels[j].end;
    }
    return "";
  }

  function canEdit(anno) {
    if (isLocal(anno)) return true;
    var me = auth ? auth.user() : null;
    return me !== null && anno.author && anno.author.githubId === me.githubId;
  }

  /**
   * 能不能回这条。**未登录只能在本机折腾**:本机批注的回复也落本机,服务端批注的
   * 回复要记名,匿名在服务端没有归属可言 —— 这条路只能引导登录。
   */
  function canReply(anno) {
    if (isLocal(anno)) return true;
    return !!(auth && auth.isLoggedIn());
  }

  /** 删回复:回复作者本人,或这条批注的作者(楼主清理自己的楼)。 */
  function canDeleteReply(anno, reply) {
    if (isLocal(anno)) return true;
    if (!auth || !auth.isLoggedIn()) return false;
    var me = auth.user();
    if (me && reply.author && reply.author.githubId === me.githubId) return true;
    return canEdit(anno);
  }

  /* ---- 菜单入口与菜单项共用的基础按钮 ---- */

  /** 创建带名称的图标按钮,由调用方连接操作。 */
  function ibtn(icon, label, action) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "aipm-anno__ibtn";
    b.setAttribute("data-action", action);
    b.title = label;
    b.setAttribute("aria-label", label);
    b.innerHTML = icon;
    return b;
  }

  /** 点一下就走的那种。 */
  function iconButton(icon, label, action, handler) {
    var b = ibtn(icon, label, action);
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      handler();
    });
    return b;
  }

  var deleteConfirmation = null;

  function closeDeleteConfirmation(restoreFocus) {
    if (!deleteConfirmation) return;
    var current = deleteConfirmation;
    deleteConfirmation = null;
    current.observer.disconnect();
    window.removeEventListener("resize", current.position);
    current.dialog.close();
    current.dialog.remove();
    var target = restoreFocus && current.trigger.isConnected ? current.trigger : panel;
    if (open) target.focus({ preventScroll: true });
  }

  /** 删除确认框随批注面板定位,由原生 dialog 管理模态状态与焦点。 */
  function openDeleteConfirmation(kind, onConfirm) {
    var trigger = openPop && openPop.trigger ? openPop.trigger : panel;
    closePop();
    closeDeleteConfirmation(false);
    if (mode === "sheet" && snap === "peek") setSnap("expanded");

    var dialog = document.createElement("dialog");
    dialog.className = "aipm-anno__delete-overlay";
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "aipm-anno-delete-title");
    dialog.setAttribute("aria-describedby", "aipm-anno-delete-description");
    dialog.innerHTML =
      '<section class="aipm-anno__delete-card">' +
      '<header class="aipm-anno__delete-head">' +
      '<h2 id="aipm-anno-delete-title"></h2>' +
      '<button type="button" class="aipm-anno__ibtn" data-action="cancel-delete" aria-label="关闭删除确认" title="关闭">' + ICON.close + '</button>' +
      '</header>' +
      '<p id="aipm-anno-delete-description"></p>' +
      '<div class="aipm-anno__delete-actions">' +
      '<button type="button" class="aipm-anno__delete-cancel" data-action="cancel-delete" autofocus>取消</button>' +
      '<button type="button" class="aipm-anno__delete-confirm" data-action="confirm-delete"></button>' +
      '</div></section>';
    dialog.querySelector("h2").textContent = "删除" + kind;
    dialog.querySelector("p").textContent = "确定要删除这条" + kind + "吗？删除后将无法恢复。";
    dialog.querySelector('[data-action="confirm-delete"]').textContent = "删除" + kind;
    dialog.querySelectorAll('[data-action="cancel-delete"]').forEach(function (button) {
      button.addEventListener("click", function () { closeDeleteConfirmation(true); });
    });
    dialog.querySelector('[data-action="confirm-delete"]').addEventListener("click", function () {
      closeDeleteConfirmation(false);
      onConfirm();
    });
    dialog.addEventListener("cancel", function (e) {
      e.preventDefault();
      closeDeleteConfirmation(true);
    });
    dialog.addEventListener("keydown", function (e) {
      e.stopPropagation();
      if (e.key !== "Tab") return;
      var buttons = dialog.querySelectorAll("button:not(:disabled)");
      var first = buttons[0];
      var last = buttons[buttons.length - 1];
      var active = document.activeElement;
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    });
    dialog.addEventListener("click", function (e) {
      if (e.target === dialog) closeDeleteConfirmation(true);
    });
    var position = function () {
      var rect = panel.getBoundingClientRect();
      var left = Math.max(0, rect.left);
      var top = Math.max(0, rect.top);
      dialog.style.left = left + "px";
      dialog.style.top = top + "px";
      dialog.style.width = Math.max(0, Math.min(window.innerWidth, rect.right) - left) + "px";
      dialog.style.height = Math.max(0, Math.min(window.innerHeight, rect.bottom) - top) + "px";
    };
    var observer = new ResizeObserver(position);
    deleteConfirmation = { dialog: dialog, trigger: trigger, observer: observer, position: position };
    panel.appendChild(dialog);
    position();
    dialog.showModal();
    observer.observe(panel);
    window.addEventListener("resize", position);
    dialog.querySelector(".aipm-anno__delete-cancel").focus({ preventScroll: true });
  }

  function confirmDelete(btn, kind, onConfirm) {
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      openDeleteConfirmation(kind, onConfirm);
    });
    return btn;
  }

  function likeButton(anno) {
    var liked = anno.likedByMe === true;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "aipm-anno__like";
    b.setAttribute("data-action", "like");
    b.setAttribute("aria-pressed", liked ? "true" : "false");
    b.classList.toggle("is-on", liked);
    b.title = liked ? "取消点赞" : "点赞";
    b.setAttribute("aria-label", b.title);
    b.innerHTML = liked ? ICON.heart : ICON.heartOutline;
    /* 没人点过赞时只留一颗心,「0」不提供任何信息。 */
    if (anno.likeCount > 0) {
      var num = document.createElement("span");
      num.textContent = String(anno.likeCount);
      b.appendChild(num);
    }
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      toggleLike(anno);
    });
    return b;
  }

  /** 本机点赞随记录保存，服务端点赞按账号记名。 */
  function toggleLike(anno) {
    if (!isLocal(anno) && (!auth || !auth.isLoggedIn())) {
      if (auth) auth.login(location.href);
      return;
    }
    var liked = anno.likedByMe === true;
    store.setLike(anno, !liked, auth ? auth.token() : null)
      .then(function (res) {
        if (res.status === 401) {
          auth.forget();
          return;
        }
        if (!res.ok) {
          setSmartbar("点赞失败:" + ((res.body && res.body.message) || res.status), "warn");
          return;
        }
        /* 就地改这一条,不整页重拉 —— 点个赞把列表滚回顶部很烦 */
        anno.likeCount = res.body.annotation.likeCount;
        anno.likedByMe = res.body.annotation.likedByMe;
        render();
      })
      .catch(function (err) {
        setSmartbar(err.message, "warn");
      });
  }

  /** 删一条回复。服务端有专门的 DELETE(走 PATCH 需要作者权限,回的人不一定是作者)。 */
  function removeReply(anno, reply) {
    if (isLocal(anno)) {
      patchAnnotation(anno, {
        replies: (anno.replies || []).filter(function (r) {
          return r.id !== reply.id;
        })
      });
      return;
    }
    if (!auth || !auth.token()) return;
    store
      .request(
        "/api/annotations/" +
          encodeURIComponent(anno.id) +
          "/replies/" +
          encodeURIComponent(reply.id),
        { method: "DELETE", token: auth.token() }
      )
      .then(function (res) {
        if (res.status === 401) {
          auth.forget();
          return;
        }
        if (!res.ok) {
          setSmartbar("删除回复失败:" + ((res.body && res.body.message) || res.status), "warn");
          return;
        }
        invalidate();
        return ensureAnnotationsLoaded();
      });
  }

  /* ================================================================
     选中 → 工具条 → 新建批注
     ================================================================ */

  function selectionInContent() {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    var range = sel.getRangeAt(0);
    var root = contentRoot();
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
    if (!range.toString().trim()) return null;
    return range;
  }

  /** 悬浮窗上的选中态:画法、颜色各一组。 */
  function syncToolbar() {
    palette.querySelectorAll("button").forEach(function (button) {
      var style = button.getAttribute("data-style");
      var active = style ? style === activeStyle : button.getAttribute("data-color") === activeColor;
      button.classList.toggle("is-active", active);
      button.setAttribute(style ? "aria-pressed" : "aria-current", String(active));
    });
  }

  function setPalette(expanded, focus) {
    drawButton.setAttribute("aria-expanded", String(expanded));
    palette.hidden = !expanded;
    if (expanded) {
      var left = toolbar.offsetLeft;
      var centered = left + (toolbar.offsetWidth - palette.offsetWidth) / 2;
      palette.style.left = Math.max(8, Math.min(centered, window.innerWidth - palette.offsetWidth - 8)) - left + "px";
    }
    if (focus) {
      var target = expanded ? palette.querySelector(".aipm-anno__tb-style.is-active") : drawButton;
      target.focus({ preventScroll: true });
    }
  }

  function showToolbar(range) {
    var rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    pendingSelection = { range: range, selectors: computeSelectors(range) };
    syncToolbar();
    toolbar.hidden = false;
    var tw = toolbar.offsetWidth;
    var th = toolbar.offsetHeight;
    var center = rect.left + rect.width / 2;
    var left = Math.max(8, Math.min(center - tw / 2, window.innerWidth - tw - 8));
    /* 为固定页头、指示箭头、画法与颜色预留空间，展开时保持首行按钮位置。 */
    var header = document.querySelector(".md-header");
    var minTop = 8 + (header ? Math.max(0, header.getBoundingClientRect().bottom) : 0);
    var extra = palette.offsetHeight + 10;
    var aboveSpace = rect.top - minTop;
    var below = aboveSpace < th + extra + 14 && window.innerHeight - rect.bottom - 8 > aboveSpace;
    var top = below ? rect.bottom + 14 : rect.top - th - 14;
    var maxTop = window.innerHeight - th - 8 - (below ? extra : 0);
    top = Math.max(minTop + (below ? 0 : extra), Math.min(top, maxTop));
    toolbar.classList.toggle("is-below", below);
    toolbar.style.setProperty("--aipm-anno-tip", center - left + "px");
    toolbar.style.left = left + "px";
    toolbar.style.top = top + "px";
  }

  var selectionPointer = null;
  var selectingWithKeyboard = false;
  var selectionChanged = false;
  var toolbarTimer = 0;

  function hideToolbar() {
    clearTimeout(toolbarTimer);
    toolbarTimer = 0;
    selectionChanged = false;
    toolbar.hidden = true;
    if (!palette.hidden) setPalette(false, false);
    pendingSelection = null;
  }

  /**
   * 收工具条的**同时**把正文选区撤掉。
   *
   * 光 hideToolbar() 挡不住它在原地弹回来:划词那一步的收尾是往正文里插一层
   * 高亮 <mark>,而选区就在被插的那几个节点之间 —— DOM 一变,浏览器会再报一次
   * selectionchange,选中范围还在正文里,handler 于是又把工具条摆回同一个位置。
   * 用户看到的「挑完颜色它还赖着不走」就是这条回路。
   *
   * 只在动作**已经落地**的地方用(落高亮、开面板);滚页面收工具条时绝不能撤选区,
   * 「重新锚定」靠的就是手里那份还活着的正文选区。
   */
  function clearSelection() {
    var sel = window.getSelection();
    if (sel && sel.removeAllRanges) sel.removeAllRanges();
  }

  /* 松开后等待浏览器提交末次选区变化。触屏调整选区手柄时也可能只收到
     selectionchange，连续事件共用一次计时。 */
  function scheduleToolbar() {
    if (!selectionChanged || selectionPointer !== null || selectingWithKeyboard) return;
    selectionChanged = false;
    toolbarTimer = setTimeout(function () {
      toolbarTimer = 0;
      if (locked()) return;
      var range = selectionInContent();
      if (range) showToolbar(range);
    }, 60);
  }

  document.addEventListener("selectionchange", function () {
    hideToolbar();
    var selection = window.getSelection();
    if (locked() || !selection || selection.isCollapsed) return;
    selectionChanged = true;
    scheduleToolbar();
  });

  document.addEventListener("pointerdown", function (e) {
    if (!e.isPrimary || e.button !== 0 || toolbar.contains(e.target)) return;
    if (!contentRoot().contains(e.target)) return;
    hideToolbar();
    selectionPointer = e.pointerId;
  }, true);

  function endSelectionPointer(e) {
    if (selectionPointer !== e.pointerId) return;
    selectionPointer = null;
    if (e.type === "pointercancel") hideToolbar();
    else scheduleToolbar();
  }
  window.addEventListener("pointerup", endSelectionPointer, true);
  window.addEventListener("pointercancel", endSelectionPointer, true);

  document.addEventListener("keydown", function (e) {
    if (e.shiftKey && /^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(e.key)) {
      selectingWithKeyboard = true;
    }
  });
  document.addEventListener("keyup", function (e) {
    if (!selectingWithKeyboard || e.shiftKey) return;
    selectingWithKeyboard = false;
    scheduleToolbar();
  });
  window.addEventListener("blur", function () {
    selectionPointer = null;
    selectingWithKeyboard = false;
    hideToolbar();
  });

  toolbar.addEventListener("mousedown", function (e) {
    // 别让点击工具条清掉选区
    e.preventDefault();
  });

  toolbar.addEventListener("keydown", function (e) {
    if (e.target === drawButton && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setPalette(true, true);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    var buttons = palette.contains(e.target)
      ? palette.querySelectorAll("button") : toolbar.querySelectorAll(":scope > button");
    var index = Array.prototype.indexOf.call(buttons, e.target);
    if (e.key === "Home") index = 0;
    else if (e.key === "End") index = buttons.length - 1;
    else index = (index + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index].focus({ preventScroll: true });
  });

  toolbar.addEventListener("focusout", function (e) {
    if (e.relatedTarget && !toolbar.contains(e.relatedTarget)) hideToolbar();
  });

  /* 面板里的按钮同理:「重新锚定」的流程就是「先在正文里选好一段话,再回面板点
     这个按钮」,而 mousedown 的默认行为会把正文选区收掉 —— 等 click 跑到时
     selectionInContent() 已经是空的,用户只会看到「先在正文里选中一段话」。
     只对按钮 preventDefault:输入框与列表里的正文仍要能正常落下光标、拖选文字。 */
  panel.addEventListener("mousedown", function (e) {
    if (e.target && e.target.closest && e.target.closest("button")) e.preventDefault();
  });
  toolbar.addEventListener("click", function (e) {
    if (drawButton.contains(e.target)) {
      setPalette(palette.hidden, e.detail === 0);
      return;
    }
    if (e.target.closest(".aipm-anno__tb-cancel")) {
      hideToolbar();
      clearSelection();
      return;
    }
    var style = e.target.closest(".aipm-anno__tb-style");
    if (style) {
      activeStyle = style.getAttribute("data-style");
      store.setPrefs({ lastStyle: activeStyle });
      syncToolbar();
      return;
    }
    var swatch = e.target.closest(".aipm-anno__swatch");
    if (swatch) {
      activeColor = swatch.getAttribute("data-color");
      store.setLastColor(activeColor);
      quickHighlight();
      return;
    }
    if (e.target.closest(".aipm-anno__tb-annotate")) {
      startCreate();
      return;
    }
    if (e.target.closest(".aipm-anno__tb-ask")) {
      askAboutSelection();
    }
  });

  /* ================================================================
     编辑卡
     ----------------------------------------------------------------
     新建 / 编辑 / 回复 三种编辑器共用一套控件,并且都长在列表里 —— render()
     每次整体重建列表,所以编辑器只能由它现场产出,不能像从前那样在面板底部放
     一个常驻表单(一重建就被清掉)。

     els 里那组 composer/draft/input/... 是「当前编辑卡」的指针,由 mountEditor()
     在每次重建时刷新,没有编辑器时一律为 null。这样其余读 els.* 的地方(提示、
     草稿、OAuth 回来后恢复)不必跟着改成参数传递。
     ================================================================ */

  /* 编辑器的唯一真相是 editorDraft({kind, annoId, quote, body, page, draftId})。 */

  /* 新建卡的假 id:它不是任何一条真批注,但仍然要参与排序(落点就是刚选中那段
     文字的位置,见 draftKey)。 */
  var DRAFT_ID = "__draft__";

  function mountEditor(nodes) {
    // 回复框没有卡片那套控件,缺的一律落成 null —— syncComposer 见 els.draft 为
    // 空就整体跳过,其余读 els.input/hint/save 的地方照常工作。
    els.composer = nodes.form;
    els.draft = nodes.card || null;
    els.draftDot = nodes.dot || null;
    els.draftMeta = nodes.meta || null;
    els.quote = nodes.quote || null;
    els.swatches = nodes.swatches || null;
    els.visbtn = nodes.visbtn || null;
    els.vislist = nodes.vislist || null;
    els.input = nodes.input;
    els.hint = nodes.hint;
    els.cancel = nodes.cancel;
    els.save = nodes.save;
    syncComposer();
  }

  /* 只清节点指针,不清 editorDraft —— 列表每重建一次就调一遍,状态得留着。 */
  function unmountEditor() {
    els.composer = els.draft = els.draftDot = els.draftMeta = null;
    els.quote = els.swatches = els.visbtn = els.vislist = null;
    els.input = els.hint = els.cancel = els.save = null;
  }

  /** 把当前编辑器物化成 DOM 并挂上事件。由 render() 调用,每轮至多一次。 */
  function materializeEditor() {
    if (editorDraft === null) return null;
    var nodes;
    if (editorDraft.kind === "reply") nodes = buildReplyEditor(editorDraft);
    else if (isCommentDraft()) nodes = buildCommentEditor(editorDraft);
    else nodes = buildEditor(editorDraft);
    var on = annoById(editorDraft.annoId);
    if (defaultVisibility() === "local" || (on && isLocal(on))) nodes.form.classList.add("rr-block");
    mountEditor(nodes);
    wireEditor(nodes);
    return nodes.form;
  }

  /**
   * 回复框。与新批注卡**故意不同形**:颜色、画法、可见范围都是「这条批注自己」
   * 的属性,回复继承所在批注的,不该在回复框里再问一遍。所以它就是个朴素的小输入框
   * —— 一眼能看出「这是在回话」,而不是「这是在新建一条批注」。
   */
  function buildReplyEditor(opts) {
    var form = document.createElement("form");
    form.className = "aipm-anno__replybox";
    form.setAttribute("data-editor", "reply");
    form.noValidate = true;

    var input = document.createElement("textarea");
    input.className = "aipm-anno__input aipm-anno__input--reply";
    input.rows = 2;
    input.setAttribute("aria-label", "回复正文");
    input.placeholder = opts.placeholder || "写下回复…";
    input.value = opts.body || "";
    input.addEventListener("input", function () {
      opts.body = input.value;
    });
    form.appendChild(input);

    var hint = document.createElement("div");
    hint.className = "aipm-anno__hint";
    hint.setAttribute("role", "status");
    hint.setAttribute("aria-live", "polite");
    hint.hidden = true;
    form.appendChild(hint);

    var actions = document.createElement("div");
    actions.className = "aipm-anno__replybox-actions";
    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "aipm-anno__cancel";
    cancel.textContent = "取消";
    actions.appendChild(cancel);
    var save = document.createElement("button");
    save.type = "submit";
    save.className = "aipm-anno__save";
    save.textContent = "回复";
    actions.appendChild(save);
    form.appendChild(actions);

    return { form: form, card: null, input: input, hint: hint, cancel: cancel, save: save };
  }

  /* 评论和批注共用作者、时间与可见范围。 */

  /** 撑开一条 flex 行的尾巴,把后面的东西推到右边。 */
  function spacerNode() {
    var sp = document.createElement("span");
    sp.className = "aipm-anno__spacer";
    return sp;
  }

  function loginOf(author) {
    return (author && author.login) || "匿名";
  }

  var GITHUB_LOGIN = /^[A-Za-z0-9-]{1,39}$/;

  /** 有 GitHub 身份的作者使用登录 ID 原有大小写构造主页地址。 */
  function profileUrl(author) {
    if (!author || !(author.githubId > 0) || !GITHUB_LOGIN.test(author.login || "")) return null;
    return "https://github.com/" + author.login;
  }

  /** 头像或名字的外壳:作者有 GitHub 账号时是在新标签页打开主页的链接。 */
  function authorNode(author, tag, className) {
    var url = profileUrl(author);
    var node = document.createElement(url ? "a" : tag);
    node.className = className;
    if (url) {
      node.href = url;
      node.target = "_blank";
      node.rel = "noopener noreferrer";
      node.title = loginOf(author) + " 的 GitHub 主页";
    }
    return node;
  }

  /** 作者名。有 GitHub 账号时点击进入主页。 */
  function nameOf(author, className) {
    var name = authorNode(author, "b", className);
    name.textContent = loginOf(author);
    return name;
  }

  /**
   * 这条回复的作者是不是批注(楼层)的作者本人。githubId 为 0 的是「本机」那份
   * 本地落款,不是任何人的账号 —— 拿它去比对会把所有本机留言判成楼主。
   */
  function isFloorOwner(anno, reply) {
    var owner = anno && anno.author;
    var who = reply && reply.author;
    if (!owner || !who) return false;
    if (!(owner.githubId > 0)) return false;
    return owner.githubId === who.githubId;
  }

  /** 当前用户的作者形状。未登录就是「本机」那份 —— 与 syncComposer 里的落款一致。 */
  function meAuthor() {
    var me = auth && auth.isLoggedIn() ? auth.user() : null;
    return me || { githubId: 0, login: "本机" };
  }

  function initialOf(login) {
    return String(login || "?").charAt(0);
  }

  /** 2026-09-21 14:03。悬停时给的完整时间,精确到分钟。 */
  function absTime(iso) {
    var t = tsMs(iso);
    if (!t) return "";
    var pad = function (n) {
      return (n < 10 ? "0" : "") + n;
    };
    var d = new Date(t);
    return (
      d.getFullYear() +
      "-" + pad(d.getMonth() + 1) +
      "-" + pad(d.getDate()) +
      " " + pad(d.getHours()) +
      ":" + pad(d.getMinutes())
    );
  }

  /**
   * 相对时间。评论带时间戳,但它该是「3 小时前」而不是一串 ISO ——
   * 超过一周才回落成日期,那时「几天前」已经没什么信息量了。
   */
  function relTime(iso) {
    var t = tsMs(iso);
    if (!t) return "";
    var diff = Date.now() - t;
    if (diff < 0) diff = 0;
    var min = Math.floor(diff / 60000);
    if (min < 1) return "刚刚";
    if (min < 60) return min + " 分钟前";
    var hour = Math.floor(min / 60);
    if (hour < 24) return hour + " 小时前";
    var day = Math.floor(hour / 24);
    if (day < 7) return day + " 天前";
    return absTime(iso).slice(0, 10);
  }

  /** 作者头像。服务端不保证给 avatarUrl,退回首字母圆片;头像挂了也退回去。
      没有账号的「本机」作者画一台电脑;有 GitHub 账号的作者,点头像进入主页。 */
  function avatarOf(author) {
    var login = loginOf(author);
    var wrap = authorNode(author, "span", "aipm-anno__cavatar");
    if (wrap.title) wrap.setAttribute("aria-label", wrap.title);
    var fallback = function () {
      wrap.textContent = initialOf(login);
      wrap.classList.add("is-letter");
    };
    if (author && author.avatarUrl) {
      var img = document.createElement("img");
      img.src = author.avatarUrl;
      img.alt = "";
      img.loading = "lazy";
      // GitHub 头像走的是第三方域,被墙 / 限流时别在顶栏留一块空白
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () {
        if (img.parentNode) img.parentNode.removeChild(img);
        fallback();
      });
      wrap.appendChild(img);
    } else if (login === "本机" && !profileUrl(author)) {
      wrap.classList.add("is-icon");
      wrap.innerHTML = ICON.device;
    } else {
      fallback();
    }
    return wrap;
  }

  /** 智能高亮的作者名是模型名,头像用助手那颗星。 */
  function smartAvatar() {
    var wrap = document.createElement("span");
    wrap.className = "aipm-anno__cavatar is-icon is-smart";
    wrap.innerHTML = ICON.spark;
    return wrap;
  }

  /** 按 GitHub ID 使用当前账号资料展示自己的历史内容。 */
  function displayAuthor(author) {
    var me = auth.isLoggedIn() ? auth.user() : null;
    if (me && author && author.githubId > 0 && author.githubId === me.githubId) return me;
    return author;
  }

  /**
   * 评论顶栏：头像、GitHub 登录 ID 和发布时间。草稿省略发布时间。
   * 名字那一行留给调用方追加可见范围(见 visChip)。
   */
  function commentHead(author, iso) {
    var head = document.createElement("div");
    head.className = "aipm-anno__chead";
    head.appendChild(avatarOf(author));
    var who = document.createElement("span");
    who.className = "aipm-anno__cwho";
    var line = document.createElement("span");
    line.className = "aipm-anno__cline";
    line.appendChild(nameOf(author, "aipm-anno__cname"));
    who.appendChild(line);
    if (iso) {
      var t = document.createElement("time");
      t.className = "aipm-anno__ctime";
      t.dateTime = iso;
      t.textContent = relTime(iso);
      t.title = absTime(iso);
      who.appendChild(t);
    }
    head.appendChild(who);
    return head;
  }

  /** 可编辑记录提供可见范围菜单，其他记录只显示标签。 */
  function visChip(anno) {
    var v = visOptionOf(anno.visibility);
    if (!canEdit(anno)) {
      var tag = document.createElement("span");
      tag.className = "aipm-anno__vischip is-" + v.id;
      tag.title = v.hint;
      tag.textContent = v.label;
      return tag;
    }
    var wrap = document.createElement("span");
    wrap.className = "aipm-anno__viswrap";
    var chip = document.createElement("button");
    chip.type = "button";
    chip.className = "aipm-anno__vischip is-" + v.id;
    chip.setAttribute("data-action", "visibility");
    chip.setAttribute("aria-haspopup", "listbox");
    chip.setAttribute("aria-expanded", "false");
    chip.setAttribute("aria-label", "可见范围：" + v.label);
    chip.title = "可见范围：" + v.label;
    chip.insertAdjacentHTML("beforeend", v.icon);
    var label = document.createElement("span");
    label.textContent = v.label;
    chip.appendChild(label);
    chip.insertAdjacentHTML("beforeend", ICON.caret);
    chip.addEventListener("click", function (e) {
      e.stopPropagation();
      toggleVisPop(wrap, chip, anno);
    });
    wrap.appendChild(chip);
    return wrap;
  }

  /**
   * 评论编辑卡。它落在「写一条评论」那颗按钮的位置上,骨架与评论卡同形
   * (.aipm-anno__comment)—— 写的时候看到的排版,就是发出去之后的排版。
   *
   * 与批注编辑卡的差别同样是「评论不锚正文」:没有引文、没有色板、没有画法,
   * 只留一颗可见范围按钮(评论一样能只存本机)。
   */
  function buildCommentEditor(opts) {
    var form = document.createElement("form");
    form.className = "aipm-anno__composer";
    form.setAttribute("data-editor", "comment");
    form.noValidate = true;

    var card = document.createElement("article");
    card.className = "aipm-anno__comment is-draft";
    form.appendChild(card);

    var head = commentHead(meAuthor(), null);
    /* 名字那一行只写名字,可见范围由底部那颗菜单按钮说明。 */
    var meta = head.querySelector(".aipm-anno__cname");
    head.appendChild(spacerNode());
    var badge = document.createElement("span");
    badge.className = "aipm-anno__badge";
    badge.textContent = opts.kind === "edit" ? "编辑中" : "新评论";
    head.appendChild(badge);
    card.appendChild(head);

    var input = document.createElement("textarea");
    input.className = "aipm-anno__input aipm-anno__input--comment";
    input.rows = 3;
    input.setAttribute("aria-label", "评论正文");
    input.placeholder = "写下你的评论…";
    input.value = opts.body || "";
    card.appendChild(input);

    var hint = document.createElement("div");
    hint.className = "aipm-anno__hint";
    hint.setAttribute("role", "status");
    hint.setAttribute("aria-live", "polite");
    hint.hidden = true;
    card.appendChild(hint);

    var actions = document.createElement("div");
    actions.className = "aipm-anno__actions";
    actions.appendChild(spacerNode());

    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "aipm-anno__cancel";
    cancel.textContent = "取消";
    actions.appendChild(cancel);

    var save = document.createElement("button");
    save.type = "submit";
    save.className = "aipm-anno__save";
    save.textContent = opts.kind === "edit" ? "保存" : "发表";
    actions.appendChild(save);

    var vis = buildVisPicker();
    actions.insertBefore(vis.root, cancel);
    card.appendChild(actions);

    return {
      form: form, card: card, dot: null, meta: meta, quote: null,
      input: input, hint: hint, actions: actions,
      swatches: null, cancel: cancel, save: save,
      visbtn: vis.btn, vislist: vis.list
    };
  }

  /** 可见范围选择器。 */
  function buildVisPicker() {
    var root = document.createElement("div");
    root.className = "aipm-anno__vismenu";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "aipm-anno__visbtn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-label", "可见范围");
    btn.title = "可见范围";
    btn.innerHTML = '<span class="aipm-anno__visicon"></span><span class="aipm-anno__vislabel"></span>' + ICON.caret;
    root.appendChild(btn);
    var list = document.createElement("div");
    list.className = "aipm-anno__vislist";
    list.setAttribute("role", "listbox");
    list.hidden = true;
    list.innerHTML = visOptionsHtml();
    root.appendChild(list);
    return { root: root, btn: btn, list: list };
  }

  /**
   * 造一张编辑卡。与列表项共用 .aipm-anno__item 的骨架(见 CSS),所以「新批注」
   * 与「已有批注」的高度与排版一致。
   */
  function buildEditor(opts) {
    var kind = opts.kind;
    var form = document.createElement("form");
    form.className = "aipm-anno__composer";
    form.setAttribute("data-editor", kind);
    form.noValidate = true;

    var card = document.createElement("article");
    card.className = "aipm-anno__draft";
    card.setAttribute("data-color", activeColor);
    card.setAttribute("data-style", activeStyle);
    form.appendChild(card);

    var top = document.createElement("div");
    top.className = "aipm-anno__item-top";
    /* 外面这层 wrap 只负责给浮层当定位锚(与已存卡片同构) */
    var dotWrap = document.createElement("span");
    dotWrap.className = "aipm-anno__dotwrap";
    var dot = document.createElement("button");
    dot.type = "button";
    dot.className = "aipm-anno__dot";
    dot.setAttribute("data-color", activeColor);
    dot.setAttribute("aria-haspopup", "group");
    dot.setAttribute("aria-label", "画法与颜色");
    dot.title = "画法与颜色";
    dot.addEventListener("click", function (e) {
      e.stopPropagation();
      togglePop(dotWrap, { style: activeStyle, color: activeColor }, function (patch) {
        if (patch.style) {
          activeStyle = patch.style;
          store.setPrefs({ lastStyle: activeStyle });
        }
        if (patch.color) {
          activeColor = patch.color;
          store.setLastColor(activeColor);
        }
        syncComposer();
      });
    });
    dotWrap.appendChild(dot);
    top.appendChild(dotWrap);
    top.appendChild(avatarOf(meAuthor()));
    var meta = nameOf(meAuthor(), "aipm-anno__iname");
    top.appendChild(meta);
    var spacer = document.createElement("span");
    spacer.className = "aipm-anno__spacer";
    top.appendChild(spacer);
    var badge = document.createElement("span");
    badge.className = "aipm-anno__badge";
    badge.textContent = kind === "edit" ? "编辑中" : "新批注";
    top.appendChild(badge);
    card.appendChild(top);

    var quote = null;
    if (opts.quote) {
      quote = document.createElement("blockquote");
      quote.className = "aipm-anno__quote";
      quote.appendChild(quoteInk(activeStyle, String(opts.quote).slice(0, 200)));
      card.appendChild(quote);
    }

    var input = document.createElement("textarea");
    input.className = "aipm-anno__input";
    input.rows = 2;
    input.setAttribute("aria-label", "批注正文");
    /* 「可留空」是批注独有的:空正文 = 只划线不写字。评论编辑卡不再走这里,
       它有自己的占位语(见 buildCommentEditor)。 */
    input.placeholder = "写点什么(可留空,只做高亮)…";
    input.value = opts.body || "";
    card.appendChild(input);

    var hint = document.createElement("div");
    hint.className = "aipm-anno__hint";
    hint.setAttribute("role", "status");
    hint.setAttribute("aria-live", "polite");
    hint.hidden = true;
    card.appendChild(hint);

    var actions = document.createElement("div");
    actions.className = "aipm-anno__actions";

    var swatches = document.createElement("div");
    swatches.className = "aipm-anno__swatches";
    swatches.setAttribute("role", "radiogroup");
    swatches.setAttribute("aria-label", "高亮颜色");
    swatches.innerHTML = swatchHtml();
    actions.appendChild(swatches);

    var gap = document.createElement("span");
    gap.className = "aipm-anno__spacer";
    actions.appendChild(gap);

    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "aipm-anno__cancel";
    cancel.textContent = "取消";
    actions.appendChild(cancel);

    var save = document.createElement("button");
    save.type = "submit";
    save.className = "aipm-anno__save";
    save.textContent = "保存";
    actions.appendChild(save);

    var vis = buildVisPicker();
    actions.insertBefore(vis.root, cancel);
    card.appendChild(actions);

    return {
      form: form, card: card, dot: dot, meta: meta, quote: quote,
      input: input, hint: hint, actions: actions,
      swatches: swatches, cancel: cancel, save: save,
      visbtn: vis.btn, vislist: vis.list
    };
  }

  /** 挂事件。编辑器每次重建都要重新挂,所以直接绑在新建出来的节点上。 */
  function wireEditor(nodes) {
    nodes.form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (busy) return;
      submitEditor();
    });
    nodes.cancel.addEventListener("click", function () {
      closeEditor();
    });
    if (nodes.swatches) {
      nodes.swatches.addEventListener("click", function (e) {
        var swatch = e.target.closest(".aipm-anno__swatch");
        if (!swatch) return;
        activeColor = swatch.getAttribute("data-color");
        store.setLastColor(activeColor);
        setHint("");
        syncComposer();
      });
    }
    if (nodes.visbtn) {
      nodes.visbtn.addEventListener("click", function () {
        if (uncertainDraft()) return;
        if (nodes.vislist.hidden) openVisMenu(nodes);
        else closeVisMenu(nodes);
      });
    }
    if (!els.vislist) return;
    els.vislist.addEventListener("click", function (e) {
      if (uncertainDraft()) return;
      var b = e.target.closest("button[data-vis]");
      if (!b) return;
      var vis = b.getAttribute("data-vis");
      /* 先记下这次选择,登录往返的草稿才带得上它。 */
      if (editorDraft.kind === "edit") editorDraft.visibility = vis;
      else activeVis = vis;
      closeVisMenu(nodes);
      if ((vis === "public" || vis === "private") && !(auth && auth.isLoggedIn())) {
        if (auth) auth.loginForDraft(draftForLogin());
        return;
      }
      syncComposer();
      nodes.visbtn.focus();
    });
    nodes.vislist.addEventListener("keydown", function (e) {
      menuKeys(e, nodes.vislist, function () {
        closeVisMenu(nodes);
        nodes.visbtn.focus();
      });
    });
  }

  function openVisMenu(nodes) {
    var list = nodes ? nodes.vislist : els.vislist;
    var btn = nodes ? nodes.visbtn : els.visbtn;
    if (!list || !btn) return;
    list.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    var selected = list.querySelector('button[aria-selected="true"]');
    if (selected) selected.focus();
  }
  function closeVisMenu(nodes) {
    var list = nodes ? nodes.vislist : els.vislist;
    var btn = nodes ? nodes.visbtn : els.visbtn;
    if (!list || !btn) return;
    list.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  }

  /* ---- 三种进入方式 ---- */

  /** 划词之后落在「批注」列表里 —— 在「评论」视图里划的词也一样。 */
  function showInAnnotations() {
    if (panelMode !== "comments") return;
    panelMode = "annotations";
    syncMode();
  }

  function startCreate() {
    if (!pendingSelection) return;
    composerSelection = {
      selectors: pendingSelection.selectors,
      quote: pendingSelection.range.toString()
    };
    /* 在「评论」视图里划词加批注:先把视图切回「批注」。否则这条新建的批注落在
       一个只列整页评论的列表里 —— 卡片会被筛掉,用户看到的就是「点了没反应」。 */
    showInAnnotations();
    beginEditor({ kind: "create", quote: composerSelection.quote });
  }

  /**
   * 划词之后直接挑了个颜色:当场落一条**只有高亮、没有文字**的批注。不开面板,
   * 也不要用户输一个字 —— 「把这段划出来」本身就是完整的动作。
   *
   * 正文为空是服务端明确允许的(见 annotations.ts 的 normalizeBody:智能高亮落的
   * 就是这种批注),所以这条路没有绕开任何校验。想给这段配文字的人走笔那条路
   * (startCreate → 编辑卡),落库前还能改颜色、改范围。
   */
  function quickHighlight() {
    if (!pendingSelection) return;
    var selectors = pendingSelection.selectors;
    var visibility = defaultVisibility();
    hideToolbar();
    /* 这一条是**已经完成**的动作,选区留着只会把工具条再招回来(见 clearSelection),
       顺手点第二下的人还会在同一段上叠出第二条。 */
    clearSelection();
    showInAnnotations();
    /* 落上了就落上了,不再弹一条「已高亮 · 仅本机」的道贺:高亮当场画在正文里,
       看得见,那句话只是把视线从被划的那段拉到屏幕底下去。 */
    submitAnnotation(selectors, "", visibility, false);
  }

  /* ================================================================
     送进对话(与 AI 助手面板互通)
     ----------------------------------------------------------------
     两条入口:划选后悬浮窗上的星、批注卡上的「问助手」。两条路都只做一件事 ——
     把「正在读的东西」交给助手面板,由它摆进语境条,用户随后在对话框里提问。
     面板自己不构造语境的形状:那件事在 context-item.js,连同去重与「仅本机不出
     本机」那道边界。这里是唯一的调用点,也就没有第二条能绕开边界的路。
     ================================================================ */

  /** 语境条目模块(与助手面板共用;缺失时这条路整条不可用,不做降级)。 */
  var ctxItem = window.__aipmContext || null;

  /**
   * 把一条语境交给助手面板。
   *
   * 开面板是 attachContext 自己做的(内部走共享注册表的 claim,与点 FAB 同一条
   * 路),这里不再开第二次 —— window.__aipmChat 上也只有 attachContext 与 isOpen。
   *
   * 失败要说出来:语境条满了(最多 CONTEXT_MAX_ITEMS 条)、条目过不了那道边界,
   * 或助手面板没加载时,按钮点下去什么都不发生,用户只会以为坏了。
   */
  function askAssistant(item) {
    if (item === null) return;
    var chat = window.__aipmChat;
    if (ctxItem === null || !chat || typeof chat.attachContext !== "function") {
      flash("问答助手未加载,这段内容送不进对话。", "warn");
      return;
    }
    var res = chat.attachContext(item);
    if (res && res.ok) return;
    flash(
      res && res.code === "context_full"
        ? "对话里最多放 " + ctxItem.MAX_ITEMS + " 条语境,先去对话框上方去掉一条。"
        : "这段内容送不进对话。",
      "warn"
    );
  }

  /** 悬浮窗那条路:刚划的这段原文。 */
  function askAboutSelection() {
    if (!pendingSelection) return;
    var item =
      ctxItem === null
        ? null
        : ctxItem.forSelection({
            page: pagePath(),
            title: pageTitle(),
            quote: pendingSelection.range.toString(),
            selectors: pendingSelection.selectors
          });
    hideToolbar();
    /* 这里与「写批注」一样是**已经落地**的动作(视线要转到对话框去),
       选区留着只会把悬浮窗再招回来(见 clearSelection)。 */
    clearSelection();
    askAssistant(item);
  }

  /**
   * 这条批注划的是哪段话。优先取正文里已经锚好的那一段 —— quoteOf 在没有
   * TextQuoteSelector 时会回落成「字符 12–40」这种位置描述,那是给卡片看的标签,
   * 不是原文;把它当引文送进对话,模型会把它当成一句真说过的话去理解。
   */
  function annotatedText(anno) {
    var range = resolved[anno.id];
    if (range) {
      var text = range.toString().trim();
      if (text) return text;
    }
    var fallback = quoteOf(anno);
    return /^字符 \d+–\d+$/.test(fallback) ? "" : fallback;
  }

  /** 卡片那条路:这一条批注的引文与正文。仅本机的批注在这里拿不到语境(见 forAnnotation)。 */
  function annotationContext(anno) {
    if (ctxItem === null) return null;
    return ctxItem.forAnnotation({
      page: anno.page || pagePath(),
      title: pageTitle(),
      id: anno.id,
      quote: annotatedText(anno),
      body: anno.body || "",
      color: anno.color,
      visibility: anno.visibility
    });
  }

  /** 全页评论:不需要选区,整条针对这一页。 */
  function startPageComment() {    composerSelection = null;
    beginEditor({ kind: "create", page: true });
  }

  function startEdit(anno) {
    composerSelection = null;
    beginEditor({ kind: "edit", annoId: anno.id, quote: quoteOf(anno) });
  }

  /** reply 非空 = 回复某一条回复;为空 = 回复这条批注。 */
  function startReply(anno, reply) {
    composerSelection = null;
    /* 在折起来的卡上点「回复」,等于说要看这块回复区 —— 把它摊开,不然输入框
       落在一块没有任何出处的空白里。 */
    replyViewOf(anno.id).folded = false;
    var who = loginOf(displayAuthor(reply ? reply.author : anno.author));
    beginEditor({
      kind: "reply",
      annoId: anno.id,
      parentId: reply ? reply.id : null,
      placeholder: "回复 " + who + "…"
    });
  }

  function beginEditor(opts) {
    var stored = store.peekDraft();
    if (stored && !resumableManualDraft(stored)) {
      maybeRestoreDraft();
      setHint("旧草稿的来源或原身份无法确认，请保留记录等待处理。");
      return;
    }
    if (store.peekDraft() && store.peekDraft().resultUnknown &&
        store.peekDraft().page === pagePath()) {
      maybeRestoreDraft();
      return;
    }
    var kind = opts.kind;
    var annoId = opts.annoId || null;
    var body = opts.body || "";
    var visibility = null;
    if (kind === "edit") {
      var target = annoById(annoId);
      body = target ? target.body || "" : "";
      visibility = target ? target.visibility : "local";
      activeColor = (target && target.color) || activeColor;
      activeStyle = target ? styleOf(target) : activeStyle;
    }
    hideToolbar();
    if (panels) panels.claim("annotation");
    else openPanel();
    // 移动端:划词之后是要写字的,抽屉停在 peek 那一条上没法写 —— 直接展开到第三段。
    if (mode === "sheet") setSnap("expanded", false);
    if (kind === "edit" || kind === "reply") {
      closePop();
    }
    editorDraft = {
      kind: kind,
      annoId: annoId,
      parentId: opts.parentId || null,
      quote: opts.quote || "",
      body: body,
      visibility: visibility,
      placeholder: opts.placeholder || "",
      page: opts.page === true,
      draftId: DRAFT_ID
    };
    render();
    if (els.input) els.input.focus();
  }

  /** 编辑器还没被 render() 物化之前的暂存态。 */
  var editorDraft = null;

  function closeEditor() {
    if (uncertainDraft()) {
      setHint("写入结果未知,请保持原内容及可见范围重试。");
      return;
    }
    editorDraft = null;
    composerSelection = null;
    unmountEditor();
    render();
  }

  /**
   * 同步当前编辑卡的外观。色板与可见范围改了就调它 —— 只动这张卡,不重建列表,
   * 否则每点一次颜色输入框都会失焦。
   */
  function syncComposer() {
    syncAccountButton();
    if (!els.draft) return;
    /* 色板与色点是「批注怎么画」那一套,评论编辑卡没有 —— 两边各自缺什么就跳什么。 */
    if (els.swatches) {
      var swatches = els.swatches.querySelectorAll(".aipm-anno__swatch");
      for (var i = 0; i < swatches.length; i++) {
        swatches[i].classList.toggle(
          "is-active",
          swatches[i].getAttribute("data-color") === activeColor
        );
      }
    }
    if (els.draftDot) {
      els.draft.setAttribute("data-color", activeColor);
      els.draft.setAttribute("data-style", activeStyle);
      els.draftDot.setAttribute("data-color", activeColor);
    }
    var vis = defaultVisibility();
    var label = visLabel({ visibility: vis });
    if (els.visbtn) {
      els.visbtn.querySelector(".aipm-anno__visicon").innerHTML = visOptionOf(vis).icon;
      els.visbtn.querySelector(".aipm-anno__vislabel").textContent = label.text;
      els.visbtn.setAttribute("aria-label", "可见范围：" + label.text);
      VIS_OPTIONS.forEach(function (v) {
        els.visbtn.classList.toggle("is-" + v.id, v.id === vis);
      });
    }
    if (vis === "local") els.composer.classList.add("rr-block");
    var loggedIn = auth ? auth.isLoggedIn() : false;
    var me = loggedIn && auth.user() ? auth.user().login : "";
    els.draftMeta.textContent = me || "本机";
    var opts = els.vislist.querySelectorAll("button[data-vis]");
    var pending = uncertainDraft();
    if (els.visbtn) els.visbtn.disabled = !!pending;
    if (els.input) els.input.readOnly = !!pending;
    if (els.cancel) els.cancel.disabled = !!pending;
    if (els.swatches) {
      var colors = els.swatches.querySelectorAll("button");
      for (var k = 0; k < colors.length; k++) colors[k].disabled = !!pending;
    }
    for (var j = 0; j < opts.length; j++) {
      opts[j].disabled = !!pending;
      opts[j].classList.toggle("is-active", opts[j].getAttribute("data-vis") === vis);
      opts[j].setAttribute("aria-selected", String(opts[j].getAttribute("data-vis") === vis));
    }
  }

  /** 账号按钮:未登录是登录图标,登录后是圆形头像。 */
  function syncAccountButton() {
    if (!els.account) return;
    var loggedIn = auth ? auth.isLoggedIn() : false;
    var me = loggedIn && auth.user() ? auth.user() : null;
    els.account.classList.toggle("is-logged-in", loggedIn);
    els.account.title = me ? me.login + "(已登录)" : "用 GitHub 登录";
    els.account.setAttribute("aria-label", me ? "账号:" + me.login : "用 GitHub 登录");
    els.acctName.textContent = me ? me.login : "";
    if (!me) {
      els.account.innerHTML = ICON.login;
      els.account.classList.remove("has-avatar");
      return;
    }
    els.account.classList.add("has-avatar");
    els.account.innerHTML = "";
    if (me.avatarUrl) {
      var img = document.createElement("img");
      img.className = "aipm-anno__avatar";
      img.src = me.avatarUrl;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      els.account.appendChild(img);
    } else {
      // 服务端不保证给头像(author 里的 avatarUrl 是可选的),退回首字母。
      var initial = document.createElement("span");
      initial.className = "aipm-anno__avatar aipm-anno__avatar--letter";
      initial.textContent = initialOf(me.login);
      els.account.appendChild(initial);
    }
  }

  /**
   * 服务端出错时给一句人话。status 0 是 store.request 对「根本没连上」的约定值
   * (见它的 catch)—— 把 0 直接拼进「保存失败:0」等于什么都没说,而快速高亮这条路
   * 只剩这一句话能解释「为什么没划上」。
   */
  function serverFailText(prefix, res) {
    if (res.status === 0) return "连不上批注服务,请稍后再试。";
    return prefix + ":" + ((res.body && res.body.message) || res.status);
  }

  function setHint(text) {
    /* 没有编辑卡时 els.hint 是空的 —— 快速高亮、上传、重新锚定这几条路都可能在
       面板里没开着编辑卡的时候失败,原来那些话因此一句都没人看见。改落到 toast 上。 */
    if (!els.hint) {
      flash(text, "warn");
      return;
    }
    if (!text) {
      els.hint.hidden = true;
      els.hint.textContent = "";
      return;
    }
    els.hint.hidden = false;
    els.hint.textContent = text;
  }

  /* 按钮上的字随编辑器而不同:新批注卡是「保存」,回复框是「回复」—— 忙碌时统一
     换成「处理中…」,回落后恢复它自己那个词,别把回复框写成「保存」。 */
  function setBusy(v) {
    if (els.composer) els.composer.setAttribute("aria-busy", String(v));
    busy = v;
    if (!els.save) return;
    els.save.disabled = v;
    if (v) {
      if (!els.save.hasAttribute("data-label")) {
        els.save.setAttribute("data-label", els.save.textContent);
      }
      els.save.textContent = "处理中…";
      return;
    }
    els.save.textContent = els.save.getAttribute("data-label") || "保存";
  }

  /**
   * 落库。三态的落点是三套不同的路径 —— 这是整个文件里唯一做选择的地方,
   * 面板其余部分只认「一条批注」。看不到任何把「仅本机」POST 出去的旁路。
   */
  /**
   * 提交当前编辑器。三种形态在这里分流 ——
   * 新建(含全页评论)/ 编辑 / 回复,各自只碰自己该碰的东西。
   */
  function submitEditor() {
    if (editorDraft === null || busy || restoringDraft) return;
    var storedDraft = store.peekDraft();
    if (storedDraft && storedDraft.identity === null &&
        editorDraft.requestId === storedDraft.requestId) {
      setHint("请在登录返回后的确认界面查看账号和请求，再决定是否提交。");
      return;
    }
    if (storedDraft && editorDraft && storedDraft.requestId === editorDraft.requestId &&
        !resumableManualDraft(storedDraft)) {
      setHint("旧草稿的来源或原身份无法确认，请保留记录等待处理。");
      return;
    }
    var pending = uncertainDraft();
    if (pending) {
      setBusy(true);
      store.request("/api/annotation-requests/" + encodeURIComponent(pending.requestId), {
        token: auth.token()
      }).then(function (result) {
        setBusy(false);
        if (!result.ok || !result.body || !result.body.operation ||
            result.body.operation.status !== "succeeded") {
          setHint("原请求结果尚未确认，请保留草稿与请求标识。");
          return;
        }
        clearMatchingDraft(pending);
        if (editorDraft && editorDraft.requestId === pending.requestId) closeEditor();
        invalidate();
        return ensureAnnotationsLoaded();
      });
      return;
    }
    var kind = editorDraft.kind;
    var body = els.input ? els.input.value.trim() : "";

    if (kind === "reply") {
      var on = annoById(editorDraft.annoId);
      if (on === null) {
        closeEditor();
        return;
      }
      if (!body) {
        setHint("回复不能是空的。");
        return;
      }
      setBusy(true);
      postReply(on, body, editorDraft.parentId).then(function (ok) {
        setBusy(false);
        if (ok) closeEditor();
      });
      return;
    }

    if (kind === "edit") {
      var target = annoById(editorDraft.annoId);
      if (target === null) {
        closeEditor();
        return;
      }
      var vis = defaultVisibility();
      var patch = { body: body, color: activeColor, style: activeStyle };
      /* 本机批注改成公开/私有,意思就是「连这次编辑一起上传」。先写入这次编辑,
         再走已有的上传通路 —— 直接上传会把刚改的内容丢掉。 */
      if (isLocal(target) && vis !== "local") {
        var updated = store.localUpdate(target.page, target.id, patch);
        closeEditor();
        uploadLocal(updated, vis);
        return;
      }
      /* 服务端批注改为仅本机:连这次编辑一起写进本机记录,再删除服务端那份。 */
      if (!isLocal(target) && vis === "local") {
        closeEditor();
        moveToLocal(Object.assign({}, target, patch));
        return;
      }
      /* 服务端批注可以直接改可见性(公开 ↔ 私有)。 */
      if (!isLocal(target) && vis !== target.visibility) patch.visibility = vis;
      setBusy(true);
      patchAnnotation(target, patch).then(function (ok) {
        setBusy(false);
        if (ok) closeEditor();
      });
      return;
    }

    var isPage = editorDraft.page === true;
    var visibility = defaultVisibility();
    var selectors = composerSelection ? composerSelection.selectors : [];
    if (!isPage && selectors.length === 0) {
      setHint("先在正文里选中一段话,或者把标题切到「评论」对整页说话。");
      return;
    }
    /* 批注可以「只有高亮、没有文字」,评论不行 —— 一条没有正文的评论在列表里
       是一块空白。回复同理(见上)。 */
    if (isPage && !body) {
      setHint("评论不能是空的。");
      return;
    }
    if (visibility === "local") {
      setBusy(true);
      submitAnnotation(selectors, body, visibility, isPage, undefined, undefined, undefined, true)
        .then(function (result) {
          setBusy(false);
          if (result.ok) {
            var savedDraft = store.peekDraft();
            if (savedDraft && editorDraft && savedDraft.page === pagePath() &&
                savedDraft.requestId === editorDraft.requestId) clearMatchingDraft(savedDraft);
            closeEditor();
          }
        });
      return;
    }
    var previous = store.peekDraft();
    if (previous && !resumableManualDraft(previous)) {
      setHint("旧草稿的来源或原身份无法确认，请保留记录等待处理。");
      return;
    }
    editorDraft.body = body;
    editorDraft.requestId = editorDraft.requestId || store.uid();
    var draft = {
      requestId: editorDraft.requestId,
      page: pagePath(),
      color: activeColor,
      style: activeStyle,
      body: body,
      visibility: visibility,
      resumeKind: "create",
      resumeId: null,
      scope: isPage ? "page" : null,
      selectors: isPage ? null : selectors,
      quote: composerSelection ? composerSelection.quote || "" : "",
      source: "manual-v1",
      site: location.origin,
      identity: auth && auth.user() ? String(auth.user().githubId) : null,
      loginStarted: false,
      createdAt: new Date().toISOString(),
      resultUnknown: true
    };
    store.saveDraft(draft);
    var saved = store.peekDraft();
    if (!saved || saved.requestId !== draft.requestId ||
        saved.identity !== draft.identity || saved.source !== "manual-v1" ||
        !saved.resultUnknown) {
      setHint("草稿未能保存,请检查浏览器存储后重试。");
      return;
    }
    render();
    setBusy(true);
    submitAnnotation(
      selectors, body, visibility, isPage, draft.color, draft.style, draft.requestId, true
    ).then(function (result) {
      setBusy(false);
      if (result.ok) {
        clearMatchingDraft(draft);
        if (editorDraft && editorDraft.requestId === draft.requestId) closeEditor();
        return;
      }
      var current = store.peekDraft();
      if (!current || current.page !== draft.page || current.requestId !== draft.requestId) return;
      if (result.code === "unknown" || (previous && previous.page === draft.page &&
          previous.requestId === draft.requestId && previous.resultUnknown)) {
        render();
        setHint("写入结果未知,请保持原内容及可见范围重试。");
        return;
      }
      draft.resultUnknown = false;
      store.saveDraft(draft);
      render();
      setHint("保存失败，请检查后重试。");
    });
  }

  /**
   * 落一条回复。
   *
   * 服务端走 `POST /api/annotations/:id/replies` —— **不是** PATCH 的 replies:
   * 那条是「改内容仅作者」,回的人不一定是作者(而回复的定义就是别人回你)。
   * 本机批注的回复只落 localStorage。
   */
  function postReply(anno, body, parentId) {
    /* 先放开落点再发:发完的那次重渲染才不会把新回复自己藏起来。 */
    openReplyTarget(anno, parentId);
    if (isLocal(anno)) {
      var replies = (anno.replies || []).slice();
      var now = new Date().toISOString();
      var reply = {
        id: store.uid(),
        body: body,
        author: meAuthor(),
        createdAt: now,
        updatedAt: now
      };
      if (parentId) reply.parentId = parentId;
      replies.push(reply);
      store.localUpdate(anno.page, anno.id, { replies: replies });
      refreshLocal();
      return Promise.resolve(true);
    }
    if (!auth || !auth.token()) {
      setHint("登录后才能回复别人的批注。");
      return Promise.resolve(false);
    }
    var token = auth.token();
    var payload = { body: body, parentId: parentId || undefined };
    return store.request("/api/reply-permits", {
      method: "POST", token: token, body: { annotationId: anno.id, body: body,
        parentId: parentId || undefined }
    }).then(function (issued) {
      if (issued.status !== 201 || !issued.body || !issued.body.permit || auth.token() !== token)
        return { ok: false, status: issued.status, body: issued.body };
      return store.request("/api/annotations/" + encodeURIComponent(anno.id) + "/replies", {
        method: "POST", token: token, permit: issued.body.permit, body: payload
      });
    })
      .then(function (res) {
        if (res.status === 401) {
          auth.forget();
          setHint("登录已过期,请重新登录。");
          return false;
        }
        if (!res.ok) {
          setHint("回复失败:" + ((res.body && res.body.message) || res.status));
          return false;
        }
        invalidate();
        return ensureAnnotationsLoaded().then(function () {
          return true;
        });
      });
  }

  /** 色板 id 归一:认不出的(或没给的)按当前选中的颜色走。 */
  function colorOf(id) {
    for (var i = 0; i < store.PALETTE.length; i++) {
      if (store.PALETTE[i].id === id) return id;
    }
    return activeColor;
  }

  /** 画法 id 归一:认不出的(或没给的)按当前选中的画法走。 */
  function styleIdOf(id) {
    return store.ANNO_STYLES.indexOf(id) >= 0 ? id : activeStyle;
  }

  /**
   * 新建一条(本机或服务端)。pageScope 为真 = 全页评论,此时 selectors 为空数组,
   * target 上带 scope:'page' 供服务端辨认。
   *
   * color / style 不给时用面板当前选中的那一对(手写批注走的就是这条路);
   * Agent 建议那条路把它们显式带进来 —— 颜色是那条建议的一部分。
   */
  function submitAnnotation(selectors, body, visibility, pageScope, color, style, requestId, detailed) {
    var page = pagePath();
    var now = new Date().toISOString();
    var annoColor = colorOf(color);
    var annoStyle = styleIdOf(style);
    var target = pageScope
      ? { selectors: selectors, scope: "page" }
      : { selectors: selectors };

    if (visibility === "local") {
      var anno = {
        id: store.uid(),
        page: page,
        visibility: "local",
        color: annoColor,
        style: annoStyle,
        body: body,
        author: meAuthor(),
        target: target,
        replies: [],
        createdAt: now,
        updatedAt: now
      };
      try {
        store.localAdd(anno);
      } catch (err) {
        setHint(err.message);
        return Promise.resolve(detailed ? { ok: false, code: "write_failed" } : false);
      }
      refreshLocal();
      return Promise.resolve(detailed ? { ok: true } : true);
    }

    if (!auth || !auth.token()) {
      setHint("登录已过期,请重新登录。");
      return Promise.resolve(detailed ? { ok: false, code: "write_failed" } : false);
    }
    var token = auth.token();
    var payload = {
          requestId: requestId || store.uid(),
          page: page,
          body: body,
          color: annoColor,
          style: annoStyle,
          visibility: visibility,
          target: target
        };
    return store.createAnnotation(payload, {
      token: token,
      isCurrent: function () { return auth.token() === token && pagePath() === page; }
    })
      .then(function (res) {
        if (res.status === 401) {
          setHint("登录已过期,请重新登录。");
          return detailed ? { ok: false, code: "write_failed" } : false;
        }
        if (res.outcome !== "succeeded") {
          setHint(serverFailText("保存失败", res));
          if (detailed) return { ok: false, code: res.outcome === "unknown" ? "unknown" : "write_failed" };
          return false;
        }
        invalidate();
        return ensureAnnotationsLoaded().then(function () {
          return detailed ? { ok: true } : true;
        });
      });
  }

  function patchAnnotation(anno, patch) {
    var token = auth ? auth.token() : null;
    var isLocalAnno = isLocal(anno);
    if (isLocalAnno) {
      store.localUpdate(anno.page, anno.id, patch);
      refreshLocal();
      return Promise.resolve(true);
    }
    if (!token) {
      setHint("需要登录才能修改。");
      return Promise.resolve(false);
    }
    return store
      .request("/api/annotations/" + encodeURIComponent(anno.id), {
        method: "PATCH",
        token: token,
        body: patch
      })
      .then(function (res) {
        if (res.status === 401) {
          auth.forget();
          setHint("登录已过期,请重新登录。");
          return false;
        }
        if (!res.ok) {
          setHint(serverFailText("修改失败", res));
          return false;
        }
        invalidate();
        return ensureAnnotationsLoaded().then(function () {
          return true;
        });
      });
  }

  function refreshLocal() {
    localList = store.localList(pagePath());
    applyAll();
    render();
  }

  window.addEventListener("aipm-annotation-local-change", function (event) {
    if (event.detail && event.detail.page === pagePath()) refreshLocal();
  });

  window.addEventListener("aipm-annotation-remote-change", function (event) {
    if (!event.detail || event.detail.page !== pagePath()) return;
    delete cache[event.detail.page];
    ensureAnnotationsLoaded();
  });

  function removeAnnotation(anno) {
    if (isLocal(anno)) {
      store.localRemove(anno.page, anno.id);
      refreshLocal();
      return;
    }
    var token = auth ? auth.token() : null;
    if (!token) return;
    store
      .request("/api/annotations/" + encodeURIComponent(anno.id), { method: "DELETE", token: token })
      .then(function (res) {
        if (res.ok || res.status === 404) {
          /* 从本机上传来的那条:本机留着的对应记录一起删掉。 */
          var shadow = shadowOf(anno.id);
          if (shadow) store.localRemove(shadow.page, shadow.id);
          invalidate();
          return ensureAnnotationsLoaded();
        }
        if (res.status === 401) auth.forget();
        setHint("删除失败:" + ((res.body && res.body.message) || res.status));
      });
  }

  function cycleColor(anno) {
    var index = 0;
    for (var i = 0; i < store.PALETTE.length; i++) {
      if (store.PALETTE[i].id === (anno.color || store.DEFAULT_COLOR)) index = i;
    }
    var next = store.PALETTE[(index + 1) % store.PALETTE.length].id;
    patchAnnotation(anno, { color: next });
  }

  function reanchor(anno) {
    var sel = selectionInContent();
    if (sel === null) {
      setHint("先在正文里选中一段话,再点「重新锚定」。");
      return;
    }
    var selectors = computeSelectors(sel);
    patchAnnotation(anno, {}).then(function () {
      /* PATCH 不接受 selector 变更(那是新锚点,不是编辑),所以重新锚定走
         「删掉旧的服务端记录 + 用新锚点建一条」——只对本机批注直接改。 */
      if (isLocal(anno)) {
        store.localUpdate(anno.page, anno.id, { target: { selectors: selectors } });
        invalidate();
        ensureAnnotationsLoaded();
      } else {
        setHint("服务端批注的锚点不能就地改;请删掉后在新位置重新添加。");
      }
    });
    void selectors;
  }

  function uploadLocal(anno, visibility) {
    var token = auth ? auth.token() : null;
    if (!token) return;
    setBusy(true);
    var payload = {
          requestId: store.uid(),
          page: anno.page,
          body: anno.body,
          color: anno.color,
          style: anno.style,
          visibility: visibility,
          target: anno.target
        };
    if (anno.likeId) payload.likeId = anno.likeId;
    if (typeof anno.likedByMe === "boolean") payload.likedByMe = anno.likedByMe;
    store.createAnnotation(payload, {
      token: token,
      isCurrent: function () { return auth.token() === token; }
      })
      .then(function (res) {
        setBusy(false);
        if (res.outcome !== "succeeded") {
          setHint("上传失败:" + ((res.body && res.body.message) || res.status));
          return;
        }
        store.rememberServerId(anno.id, res.body.annotation.id);
        store.localUpdate(anno.page, anno.id, { uploadedAt: new Date().toISOString() });
        invalidate();
        return ensureAnnotationsLoaded();
      });
  }

  /**
   * 卡片上改可见范围。本机改为公开或私有走上传;服务端的两档之间直接修改;
   * 服务端改为仅本机见 moveToLocal。公开与私有都要记名,未登录先去登录。
   */
  function changeVisibility(anno, vis) {
    if (vis === anno.visibility) return;
    if (!auth.isLoggedIn()) {
      auth.login(location.href);
      return;
    }
    if (isLocal(anno)) uploadLocal(anno, vis);
    else if (vis === "local") moveToLocal(anno);
    else patchAnnotation(anno, { visibility: vis });
  }

  /**
   * 本机保存内容与点赞快照后，服务端移除内容并保留独立点赞记录。
   */
  function moveToLocal(anno) {
    var token = auth.token();
    var shadow = shadowOf(anno.id);
    var replies = (anno.replies || []).slice();
    if (shadow) {
      (shadow.replies || []).forEach(function (r) {
        if (!replies.some(function (x) { return x.id === r.id; })) replies.push(r);
      });
      replies.sort(function (a, b) {
        return tsMs(a.createdAt) - tsMs(b.createdAt);
      });
    }
    var record = {
      author: displayAuthor(anno.author),
      body: anno.body || "",
      color: anno.color || store.DEFAULT_COLOR,
      style: styleOf(anno),
      target: anno.target,
      replies: replies,
      likeId: anno.id,
      likeCount: anno.likeCount || 0,
      likedByMe: anno.likedByMe === true,
      pendingLocal: auth.user().githubId
    };
    var localId = shadow ? shadow.id : store.uid();
    try {
      if (shadow) {
        store.localUpdate(shadow.page, shadow.id, record);
      } else {
        store.localAdd(Object.assign({
          id: localId,
          page: anno.page,
          visibility: "local",
          createdAt: anno.createdAt,
          updatedAt: new Date().toISOString()
        }, record));
        store.rememberServerId(localId, anno.id);
      }
    } catch (err) {
      setHint(err.message);
      return;
    }
    setBusy(true);
    store
      .request("/api/annotations/" + encodeURIComponent(anno.id) + "/local", { method: "POST", token: token })
      .then(function (res) {
        setBusy(false);
        if (res.ok) {
          store.localUpdate(anno.page, localId, {
            likeId: res.body.likeId, likeCount: res.body.likeCount, likedByMe: res.body.likedByMe,
            pendingLocal: undefined
          });
          store.forgetServerId(localId);
          invalidate();
          return ensureAnnotationsLoaded();
        }
        if (!shadow && res.status >= 400 && res.status < 500) store.localRemove(anno.page, localId);
        if (res.status === 401) auth.forget();
        setHint(serverFailText("改为仅本机失败", res));
      })
      .catch(function (err) {
        setBusy(false);
        setHint(err.message);
      });
  }

  /* ================================================================
     智能高亮
     ================================================================ */
  var suggestCache = {};
  var cooldownUntil = 0;
  /* 当前判分来源：自动生成、管理员重新生成，或者手动判分。 */
  var smartInFlight = null;
  /* 自动判分在飞的时候用户点的那一下重新生成:排在这里,等手上那一笔收尾再发
     (见 drainPendingRefresh)。存的是他点的时候看的是哪一页。 */
  var pendingRefresh = null;
  /* 条子当前说的是哪一页。instant 导航只换内容容器,面板与条子都留在原地 ——
     不记这一笔,换页后条子会继续挂上一页的回执(用户验收意见:「通知不会随着
     页面切换而切换」)。 */
  var smartbarPage = null;
  /* 用户亲手关掉条子的那一页。换页时条子要跟着换(见 syncSmartbar),但**用户
     自己关掉的**不能再自作主张弹回来 —— 这两件事都表现为「条子不见了」,得分开记。 */
  var smartbarDismissed = null;

  /**
   * 抽本页的候选块。
   *
   * `includeMarked` 为真时连已经划过高亮的块也一并返回 —— 换页回来重建建议条时
   * 要按块 id 把 Range 重绑到当前 DOM 上(见 withLiveBlocks),落过高亮的块若被
   * 跳过,它在建议里就「不存在」,一条已落过一半的页面会被显示成「本页没有值得
   * 高亮的地方」。判分那一整条路(自动、✨、重新生成)同样带着它:判完的结论要
   * 写回服务端那一页的缓存格,缺了已高亮的那几块就是一份缺段的整页结果(见
   * smartHighlight)。不带它的只剩 autoSmart 那一道闸 —— 那是在问「这一页还有
   * 没有没划过的地方要判」。
   */
  function extractBlocks(includeMarked) {
    var root = contentRoot();
    var nodes = root.querySelectorAll(BLOCK_SELECTOR);
    var out = [];
    var seq = 0;
    var totalChars = 0;
    for (var i = 0; i < nodes.length && out.length < MAX_BLOCKS; i++) {
      var el = nodes[i];
      if (el.closest(".aipm-anno, .aipm-chat, .md-nav, nav, .md-sidebar")) continue;
      // 只取叶子块:含子块时交给子块,避免同一段文字被判两次
      if (el.querySelector(BLOCK_SELECTOR)) continue;
      // 块 id 取「文档里的位置序号」而不是「入选块的序号」:已高亮的块会被下面跳过,
      // 若用入选项计数,同一页在不同客户端(批注多少不同)就会算出不同的 id↔段落
      // 映射,而服务端同页缓存是按页面内容哈希共享的 —— 那样 id 会错配到别的段落。
      // 位置序号只依赖 DOM 顺序,各客户端一致。
      var id = "b" + seq++;
      if (!includeMarked && el.querySelector("mark.aipm-anno-mark")) continue;
      /* 页脚那一段(「发现错误?想一起完善?…本页面的全部内容在…协议下提供」,
         partials/comments.html)是主题模板文字,不是页面正文 —— 站内正文索引按
         page.content 建,里面没有它,送去判分只会被服务端按「不属于该页」退掉。
         判断放在编号之后,理由与上面那条一样:id↔段落的映射不随这次改动漂移,
         否则别人缓存里的建议会落到错的段落上。 */
      if (el.closest(".page-copyright")) continue;
      var text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      var clipped = text.length > MAX_BLOCK_CHARS ? text.slice(0, MAX_BLOCK_CHARS) : text;
      // 到顶就停(而不是跳过该块继续找短的):块的 id 是位置序号,继续找会让
      // 「哪些块被送出去」依赖文本长短,反而更难解释。停在整页靠前的位置更可预期。
      if (totalChars + clipped.length > MAX_BLOCK_TOTAL_CHARS) break;
      totalChars += clipped.length;
      var range = document.createRange();
      range.selectNodeContents(el);
      out.push({ id: id, text: clipped, range: range });
    }
    return out;
  }

  /** 记录当前判分请求；null 表示请求结束。 */
  function setSmartBusy(kind) {
    smartInFlight = kind;
  }

  /**
   * 判这一页的正文。
   *
   * 默认先读缓存:页内已有的那份结果(本次会话点过一次)直接摆回来,服务端那层
   * 同页缓存也照样命中 —— 一次判分的结果不该因为第二次点而被重算一遍。
   *
   * `opts.refresh` 由管理员的智能批注操作传入，重新判分并更新服务端缓存。
   *
   * `opts.auto` 是进页面时自己跑的那一条(见 autoSmart):不动界面、失败不出声、
   * 拿到的建议直接写成「仅本机」高亮。
   */
  function smartHighlight(opts) {
    var refresh = !!(opts && opts.refresh);
    var auto = !!(opts && opts.auto);
    if (!auto) {
      /* 智能批注的请求状态与建议显示在面板通知区。 */
      /* 回执落在面板里的智能高亮条上,面板关着的话点了等于没反应 —— 先把它叫出来。
         移动端还得多一步:抽屉停在 peek 那一条上时,智能高亮条是被 .is-compact
         压成 opacity:0 的,得展开到第三段才看得见(与写批注那条路一致)。 */
      revealPanel();
      /* 选区也一并撤掉:这一条判的是整页正文,跟用户手上选中的那一段无关,而它接下来
         要往正文里插一整批 <mark> —— DOM 一动,浏览器再报一次 selectionchange,选区
         还在正文里的话,刚收起的悬浮窗又会被摆回面板前面(见 clearSelection)。 */
      clearSelection();
      if (mode === "sheet") setSnap("expanded", false);
    }
    if (smartInFlight !== null) {
      /* 自动判分期间的管理员重新生成请求合并为一次，等待当前请求结束。 */
      if (!refresh || smartInFlight !== "auto") return;
      pendingRefresh = { page: pagePath(), revision: smartRevision };
      setSmartbar("正在重新生成…(等这一页当前的判分跑完)", "busy");
      return;
    }
    var now = Date.now();
    if (now < cooldownUntil) {
      if (auto) return;
      setSmartbar(
        "刚请求过,请等 " + Math.ceil((cooldownUntil - now) / 1000) + " 秒后再试。",
        "warn"
      );
      return;
    }
    var page = pagePath();
    var revision = smartRevision;
    if (!refresh && suggestCache[page]) {
      if (!auto) applySmart(withLiveBlocks(suggestCache[page]));
      return;
    }
    /* 判分始终发送本页全部可判定内容，所有请求来源使用相同内容。
       跳过已落过高亮的块会送出一份**子集**,而服务端那份同页缓存只有页面粒度
       (它的 key 是页面 + 内容哈希 + judge + 色板,不含这一次送了哪些块),判完照
       原样覆盖整页那一格:漏掉的那几段在缓存里从此没有结论,后面进这一页的人身上
       没有标记、送来的是整页,命中的却是这份缺段的结果。已经划过的那几块照送不误
       —— 结论回来时按块挡着,已有的那几笔不再添(见 freshSuggestions)。全部块都已
       高亮时也要发,「点下去什么都不会发生」的按钮比一次重判更糟。 */
    var blocks = extractBlocks(true);
    if (blocks.length === 0) {
      if (auto) return;
      setSmartbar("这一页没有可判定的正文。", "warn");
      return;
    }
    if (!auto) {
      setSmartbar(
        refresh
          ? "正在重新生成…(共 " + blocks.length + " 段)"
          : "正在分析这一页…(共 " + blocks.length + " 段)",
        "busy"
      );
    }
    setSmartBusy(auto ? "auto" : refresh ? "refresh" : "judge");
    store
      .request("/api/highlight/suggest", {
        method: "POST",
        /* 重新生成要认人:服务端只放站长过,所以这一条得带上会话。普通判分匿名即可,
           未登录时 token() 为 null,请求头里不带 Authorization —— 与今天一样。 */
        token: auth && auth.token ? auth.token() : null,
        body: {
          page: page,
          title: pageTitle(),
          palette: store.PALETTE.map(function (p) {
            return { id: p.id, label: p.label, when: p.when };
          }),
          blocks: blocks.map(function (b) {
            return { id: b.id, text: b.text };
          }),
          judge: "auto",
          refresh: refresh
        }
      })
      .then(function (res) {
        setSmartBusy(null);
        /* 自动判分在后台执行；站长手动重新生成时显示请求结果。 */
        var say = function (text, kind) {
          if (!auto && pagePath() === page && smartRevision === revision && smartVisible()) {
            setSmartbar(text, kind);
          }
        };
        /* 服务端那两道路闸(未登录 / 不是站长)。界面上这颗笔只对站长可点,所以走到
           这里通常意味着会话在这中间过期了 —— 如实说一句,别把 403 念成「失败」。 */
        if (res.status === 401 || res.status === 403) {
          say("重新生成仅限站长使用,请重新登录后再试。", "warn");
          return;
        }
        if (res.status === 429) {
          var retry = res.headers && res.headers.get ? Number(res.headers.get("retry-after")) : 0;
          cooldownUntil = Date.now() + (retry > 0 ? retry * 1000 : 30000);
          say(
            (res.body && res.body.message) || "请求过于频繁,请稍后再试。",
            "warn"
          );
          return;
        }
        if (res.status === 503) {
          /* 缺少判分密钥时显示配置提示，临时故障按照 Retry-After 设置冷却时间。 */
          if (res.body && res.body.error === "highlight_not_configured") {
            say("智能高亮未启用(服务端缺少判分密钥),批注功能不受影响。", "warn");
            return;
          }
          var retry503 =
            res.headers && res.headers.get ? Number(res.headers.get("retry-after")) : 0;
          cooldownUntil = Date.now() + (retry503 > 0 ? retry503 * 1000 : 30000);
          say(
            (res.body && res.body.message) || "智能高亮暂时不可用,请稍后再试。",
            "warn"
          );
          return;
        }
        if (!res.ok) {
          // status 0 = 请求根本没发出去(断网/被拦截),别把 0 当状态码念给用户听
          if (res.status === 0) {
            say("网络异常,连不上智能高亮服务,请检查网络后重试。", "warn");
            return;
          }
          say("智能高亮失败:" + ((res.body && res.body.message) || res.status), "warn");
          return;
        }
        res.body.blocks = blocks;
        suggestCache[page] = res.body;
        /* 判完时人可能已经换到别的页了。结果留在缓存里(回到那一页时按块 id 重绑即可),
           绝不能往手上这一页的 DOM 上画 —— 块 id 是位置序号,两页的 b0 是两段文字。
           这一页还没人管过的话,在这里补一次自动判分。 */
        if (pagePath() !== page) {
          autoSmart();
          return;
        }
        if (smartVisible()) applySmart(withLiveBlocks(res.body), { refreshed: refresh });
      })
      /* 排队等着的那一笔重新生成在**这一笔收尾之后**才发:两笔串起来,旧那一份结果
         先落地、新的后落地 —— 并着发才会有旧结论盖在新的上面。失败也照样放行:
         store.request 把网络不可达收成 status 0,不会 reject。 */
      .then(drainPendingRefresh);
  }

  /**
   * 排队等着的那一笔重新生成:手上那一笔判分收尾之后接着发。
   *
   * 排的是哪一页就冲哪一页发。等的过程里人可能已经翻到别的页 —— 那一页的重新生成
   * 不是他此刻点的,替他花掉一次判分是错的;新页自己那条自动判分照常跑。
   */
  function drainPendingRefresh() {
    var pending = pendingRefresh;
    pendingRefresh = null;
    if (pending === null) return;
    if (pagePath() !== pending.page || smartRevision !== pending.revision || !smartVisible()) return;
    smartHighlight({ refresh: true });
  }

  /** 根据站点设置自动获取当前页面的建议，保留已经处理过的页面状态。 */
  function autoSmart() {
    if (document.documentElement.dataset.autoSmart !== "on") return;
    if (smartInFlight !== null) return;
    if (Date.now() < cooldownUntil) return;
    var page = pagePath();
    if (store.smartDone(page)) return;
    if (suggestCache[page]) {
      applySmart(withLiveBlocks(suggestCache[page]));
      return;
    }
    /* 已有智能批注的页面保留用户选择，并记录自动处理状态。 */
    if (smartAnnos().length > 0) {
      store.markSmartDone(page);
      return;
    }
    /* 这一页的每一块都已经有高亮了(手写的、别人公开的、本机剩下的):判一遍
       也添不上什么,不必花这笔钱。这里问的是「还有没有没划过的地方」,所以不带
       已高亮的块 —— 与送出去的那一份(整页,见 smartHighlight)是两个问题。 */
    if (extractBlocks().length === 0) return;
    smartHighlight({ auto: true });
  }

  function setSmartbar(text, kind) {
    if (!text) {
      els.smartbar.hidden = true;
      els.smartbar.textContent = "";
      smartbarPage = null;
      return;
    }
    smartbarPage = pagePath();
    smartbarDismissed = null;
    els.smartbar.hidden = false;
    els.smartbar.setAttribute("data-kind", kind || "");
    /* 正文得单独包一层:直接写 textContent 的话,它是一个**匿名 flex 项**,
       最小宽度绑在内容上 —— 长通知会把自己撑到内容宽,把右端那颗关闭按钮顶出
       条子外面,点不着(见 CSS 里 .aipm-anno__smart-text 的 min-width:0)。 */
    els.smartbar.textContent = "";
    var line = document.createElement("span");
    line.className = "aipm-anno__smart-text";
    line.textContent = text;
    els.smartbar.appendChild(line);
    els.smartbar.appendChild(smartClose);
  }

  function sourceLabel(source) {
    if (source === "jev") return "Jev";
    if (source === "llm") return "备用模型";
    return "规则";
  }

  /** 显示服务端返回的模型名称，DeepSeek 缩写为 ds。 */
  function judgeLabel(payload) {
    return payload.model ? String(payload.model).replace(/deepseek/gi, "ds") : sourceLabel(payload.judge);
  }

  /**
   * 把 payload 里的块 Range 重绑到**当前**这份 DOM 上。
   *
   * payload 可能来自缓存(甚至是上一页的缓存),里面的 Range 指向早已脱离文档的
   * 旧节点 —— 拿它去落高亮会落到虚空中。块 id 是文档里的位置序号,同页同内容时
   * 稳定(见 extractBlocks),所以按 id 重绑即可。绑不上的块(页面改了、块被删了)
   * 直接丢掉:宁可不给这条建议,也不要落在错段落上。
   */
  function withLiveBlocks(payload) {
    var live = {};
    extractBlocks(true).forEach(function (b) {
      live[b.id] = b.range;
    });
    var blocks = [];
    (payload.blocks || []).forEach(function (b) {
      if (live[b.id]) blocks.push({ id: b.id, text: b.text, range: live[b.id] });
    });
    var out = {};
    for (var k in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, k)) out[k] = payload[k];
    }
    out.blocks = blocks;
    return out;
  }

  /** 本页由智能高亮落下的「仅本机」批注(带 origin 标记,刷新后仍认得出)。 */
  function smartAnnos() {
    return store.localList(pagePath()).filter(function (a) {
      return a && a.visibility === "local" && a.origin === "smart";
    });
  }

  /**
   * 块内是否已有高亮。用它挡住重复落库 —— 之前 extractBlocks 里那句
   * `el.closest("mark...")` 是往上找,块不可能在 mark 里,从未命中过,于是
   * 已高亮的段落会被反复送去判分、再次点击就重复落库。
   */
  function blockMarked(block) {
    if (!block || !block.range) return true;
    var el = block.range.startContainer;
    if (el && el.nodeType !== 1) el = el.parentNode;
    return !!(el && el.querySelector && el.querySelector("mark.aipm-anno-mark"));
  }

  /** 还没有落过高亮的那部分建议(已高亮的不再重复出现)。 */
  function freshSuggestions(payload) {
    var byId = {};
    (payload.blocks || []).forEach(function (b) {
      byId[b.id] = b;
    });
    return (payload.suggestions || []).filter(function (s) {
      var block = byId[s.id];
      return block && !blockMarked(block);
    });
  }

  /** 服务端 degraded 的理由 → 人话。未知理由按「服务暂时不可用」兜底(宁可多说)。 */
  var REASON_TEXT = {
    not_in_page: "不属于本页正文",
    no_answer: "服务没给这一段结论",
    budget_exhausted: "今日预算已用完",
    over_page_limit: "超出每页建议上限",
    not_worth: "不值得高亮",
    below_threshold: "不值得高亮",
    too_short: "过短",
    unreadable: "纯符号或数字",
    code: "代码块",
    navigation: "导航与目录",
    duplicate: "与本页其他段落重复",
    rate_limited: "服务被限流",
    timeout: "服务超时",
    shape: "服务返回的格式读不懂",
    unavailable: "服务暂时不可用"
  };

  /* 上面这些里,「本来就不该给建议」的那几种:不计进「没能判定」。 */
  var DELIBERATE_SKIP = {
    too_short: 1,
    unreadable: 1,
    code: 1,
    navigation: 1,
    duplicate: 1,
    not_worth: 1,
    below_threshold: 1,
    over_page_limit: 1
  };

  function reasonLabel(reason) {
    var code = String(reason || "").split(":")[0];
    return REASON_TEXT[code] || "服务暂时不可用";
  }

  /** 通知提供「启用」与「撤销」操作，批注保存在「仅本机」列表。 */
  function renderSuggestions(payload, page, opts) {
    payload = withLiveBlocks(payload);
    var refreshed = !!(opts && opts.refreshed);
    smartbarPage = page || pagePath();
    smartbarDismissed = null;
    els.smartbar.hidden = false;
    els.smartbar.setAttribute("data-kind", "result");
    els.smartbar.textContent = "";

    var head = document.createElement("div");
    head.className = "aipm-anno__smart-head";
    head.appendChild(document.createTextNode("智能高亮 · " + judgeLabel(payload)));
    if (payload.cached) head.appendChild(document.createTextNode(" 缓存"));
    head.title = head.textContent;
    els.smartbar.appendChild(head);

    var applied = smartAnnos();
    var fresh = freshSuggestions(payload);
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "aipm-anno__smart-toggle";

    if (applied.length > 0) {
      btn.textContent = "撤销(" + applied.length + ")";
      btn.addEventListener("click", function () {
        revertSmart(payload);
      });
    } else if (fresh.length > 0) {
      btn.textContent = "启用(" + fresh.length + ")";
      btn.addEventListener("click", function () {
        applySmart(payload);
      });
    } else {
      btn.disabled = true;
      btn.textContent = (payload.suggestions || []).length
        ? "本页已全部高亮"
        : "本页没有值得高亮的地方";
    }
    els.smartbar.appendChild(btn);

    /* 重新生成要的是「跳过缓存重判」。服务端不认 refresh 时——比站点旧的版本会把这个
       字段整个丢掉——它照旧读缓存,回包里于是带 cached:true,而真判过的那一份从不带
       这个标记。把这份旧结论当成新一轮结果摆出来是撒谎,所以在这里说明白。 */
    if (refreshed && payload.cached) {
      var stale = document.createElement("span");
      stale.className = "aipm-anno__smart-note";
      stale.textContent = "服务端没有重新判分";
      stale.title = "取回的仍是缓存里那一份结论。批注服务重新部署后,重新生成才会真的跳过缓存。";
      els.smartbar.appendChild(stale);
    }

    /* 「N 段未判定」只在**真出了问题**时才说。过短、纯符号、代码块、导航目录、
       与本页其他段落重复、「不值得高亮」、超出每页上限 —— 这些都是刻意不给建议的
       段落,数量还随页面结构浮动(首页随手一判就有十来个)。把它们计成一个
       「10 段未判定」摆出来,只会让人以为功能坏了(用户验收意见:「10 段未判定
       又是什么鬼」)。真正的失败才提示,原因摊在 tooltip 里。 */
    var misses = {};
    var missTotal = 0;
    (payload.degraded || []).forEach(function (d) {
      var code = String(d.reason || "").split(":")[0];
      if (!code || DELIBERATE_SKIP[code]) return;
      misses[code] = (misses[code] || 0) + 1;
      missTotal++;
    });
    var missCodes = Object.keys(misses);
    if (missCodes.length > 0) {
      var note = document.createElement("span");
      note.className = "aipm-anno__smart-note";
      note.textContent = missTotal + " 段没能判定";
      note.title =
        "这些段落没拿到结论:" +
        missCodes
          .map(function (c) {
            return reasonLabel(c) + (misses[c] > 1 ? " ×" + misses[c] : "");
          })
          .join("、") +
        "。";
      els.smartbar.appendChild(note);
    }
    els.smartbar.appendChild(smartClose);
  }

  /**
   * 全开:一次性把余下的建议落成「仅本机」。已高亮的块跳过,不重复落。
   *
   * 署名写**判分用的那个模型型号**(服务端回的 model id,jev-1.13.0 / deepseek-flash…):
   * 这些批注说的是模型的判断,署名要指出是哪一次判断给的。
   */
  function applySmart(payload, opts) {
    if (!smartVisible()) return;
    var byId = {};
    (payload.blocks || []).forEach(function (b) {
      byId[b.id] = b;
    });
    var fresh = freshSuggestions(payload);
    var page = pagePath();
    var now = new Date().toISOString();
    var who = judgeLabel(payload);
    var added = 0;
    fresh.forEach(function (s) {
      var block = byId[s.id];
      if (!block || !block.range || blockMarked(block)) return;
      try {
        store.localAdd({
          id: store.uid(),
          page: page,
          visibility: "local",
          color: s.color || store.DEFAULT_COLOR,
          body: "",
          origin: "smart",
          author: { githubId: 0, login: who },
          target: { selectors: computeSelectors(block.range) },
          replies: [],
          createdAt: now,
          updatedAt: now
        });
        added++;
      } catch (err) {
        setHint(err.message);
      }
    });
    /* 这一页的自动判分就此用掉(见 autoSmart):往后增加、改色、删除都归用户,
       自动那条不再插手。 */
    store.markSmartDone(page);
    refreshLocal();
    renderSuggestions(payload, page, opts);
  }

  /** 全关:把本页由智能高亮落下的批注全部撤掉。手写的批注不受影响。 */
  function revertSmart(payload) {
    smartAnnos().forEach(function (a) {
      store.localRemove(a.page, a.id);
    });
    /* 记录当前页面的撤销操作，后续访问保持用户选择。 */
    store.markSmartDone(pagePath());
    refreshLocal();
    renderSuggestions(payload);
  }

  /* ================================================================
     面板外壳:模式切换 / 账号 / 分组折叠与显示
     ================================================================ */

  /** 标题按钮切换到另一种模式的提示。 */
  function modeSwitchHint() {
    return panelMode === "comments" ? "切回批注(锚在正文某一段上)" : "切到评论(对整页说话)";
  }

  /** 切换批注与评论列表。 */
  function togglePanelMode() {
    panelMode = panelMode === "comments" ? "annotations" : "comments";
    // 换模式等于换了一份列表,正在写的那张卡不该跨模式跟过去
    editorDraft = null;
    composerSelection = null;
    syncMode();
    render();
  }

  /** 同步标题文字、切换提示与当前模式。 */
  function syncMode() {
    var isComments = panelMode === "comments";
    var label = isComments ? "评论" : "批注";
    var hint = modeSwitchHint();
    els.titleLabel.textContent = label;
    els.title.title = hint;
    els.title.setAttribute("aria-label", hint);
    els.title.setAttribute("aria-pressed", isComments ? "true" : "false");
  }

  els.title.addEventListener("click", togglePanelMode);

  /* 分组头:箭头折叠、眼睛整栏不显示。两件事都写进 prefs,刷新后保持。 */
  els.list.addEventListener("click", function (e) {
    var btn = e.target.closest ? e.target.closest("button[data-action]") : null;
    if (!btn) return;
    var action = btn.getAttribute("data-action");
    var group = btn.getAttribute("data-group");
    if (!group || (action !== "fold-group" && action !== "toggle-group")) return;
    var prefs = store.prefs();
    if (action === "fold-group") {
      var foldPatch = {};
      foldPatch[prefKey("collapsed", group)] = !prefs[prefKey("collapsed", group)];
      store.setPrefs(foldPatch);
    } else {
      var showPatch = {};
      showPatch[groupShownKey(group)] = prefs[groupShownKey(group)] === false;
      /* 随意显隐,不做「至少留一栏」的拦截:眼睛收走的是栏的**内容**而不是栏本身,
         三个标题与眼睛一直留在那儿(见 render 的分组循环),点哪只都能回来。 */
      store.setPrefs(showPatch);
    }
    render();
    els.list.querySelector('[data-action="' + action + '"][data-group="' + group + '"]').focus({ preventScroll: true });
  });

  /* 账号按钮提供登录与账号管理入口。 */
  function openAccount() {
    if (auth && auth.isLoggedIn()) {
      els.acct.hidden = !els.acct.hidden;
      return;
    }
    if (auth) auth.loginForDraft(draftForLogin());
  }
  els.account.addEventListener("click", openAccount);
  els.logout.addEventListener("click", function () {
    if (!auth) return;
    els.acct.hidden = true;
    auth.logout().then(function () {
      invalidate();
      return ensureAnnotationsLoaded();
    });
  });

  /* 点在别处:收起可见范围菜单与卡片上的浮层。这些都是附在卡片上的小浮层,
     没有自己的遮罩,靠这一处统一收。 */
  document.addEventListener("mousedown", function (e) {
    if (!e.target || !e.target.closest) return;
    if (els.vislist && !els.vislist.hidden && !e.target.closest(".aipm-anno__vismenu")) {
      closeVisMenu();
    }
    if (openPop !== null && !openPop.wrap.contains(e.target)) closePop();
  });

  /**
   * 未登录的人选了「公开 / 私有」→ 引导登录。跳转是一次完整的页面加载,所以
   * 手上这份草稿必须存进 localStorage 才能扛过 OAuth 整轮往返。
   */
  function draftForLogin() {
    var current = store.peekDraft();
    if (current && !resumableManualDraft(current)) return null;
    if (current && current.page === pagePath() && current.sendState === "unsent") {
      return current;
    }
    if (editorDraft === null && composerSelection === null && pendingSelection === null) {
      return null;
    }
    var locked =
      composerSelection !== null
        ? composerSelection
        : pendingSelection !== null
          ? { selectors: pendingSelection.selectors, quote: pendingSelection.range.toString() }
          : null;
    var editing = editorDraft && editorDraft.kind === "edit";
    return {
      source: "manual-v1",
      site: location.origin,
      identity: auth && auth.user() ? String(auth.user().githubId) : null,
      loginStarted: true,
      sendState: "unsent",
      resultUnknown: false,
      createdAt: new Date().toISOString(),
      requestId: editorDraft && editorDraft.requestId || store.uid(),
      page: pagePath(),
      color: activeColor,
      style: activeStyle,
      body: els.input ? els.input.value : "",
      /* 编辑中的那条原样带上用户选的可见范围(含仅本机);新建的草稿登录回来是要发往
         服务端的,只在公开与私有之间取。 */
      visibility: editing ? editorDraft.visibility : activeVis === "private" ? "private" : "public",
      /* 正在编辑/回复哪一条:登录回来后要接着编那一条,不能当成新建 ——
         当成新建的话,草稿里没有选区,用户回来只会撞上「先在正文里选中一段话」。 */
      resumeKind: editorDraft ? editorDraft.kind : "create",
      resumeId: editorDraft ? editorDraft.annoId : null,
      /* 全页评论与划词批注的恢复路径不同(前者没有选区,得回到「写一条评论」那颗
         按钮的位置上),往返一趟不能把这件事忘掉。 */
      scope: isCommentDraft() ? "page" : null,
      selectors: locked === null ? null : locked.selectors,
      quote: locked === null ? "" : locked.quote
    };
  }

  var restoringDraft = false;
  var pendingLoginConsent = null;
  var loginConsentDialog = null;

  function closeLoginConsent() {
    pendingLoginConsent = null;
    if (loginConsentDialog) loginConsentDialog.remove();
    loginConsentDialog = null;
  }

  function showLoginConsent(draft, ticket) {
    if (loginConsentDialog) return;
    var user = auth.user();
    var request = {
      requestId: draft.requestId, page: draft.page, body: draft.body,
      color: colorOf(draft.color), style: styleIdOf(draft.style),
      visibility: draft.visibility,
      target: { selectors: draft.selectors || [],
        scope: draft.scope === "page" ? "page" : undefined }
    };
    pendingLoginConsent = { ticket: ticket, request: JSON.stringify(request) };
    var dialog = document.createElement("section");
    dialog.className = "aipm-anno__login-consent";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "确认批注提交");
    var heading = document.createElement("h2");
    heading.textContent = "确认提交账号与请求";
    dialog.appendChild(heading);
    var account = document.createElement("p");
    account.textContent = "当前账号：" + user.login;
    dialog.appendChild(account);
    var payload = document.createElement("pre");
    payload.textContent = pendingLoginConsent.request;
    dialog.appendChild(payload);
    var confirm = document.createElement("button");
    confirm.type = "button";
    confirm.textContent = "确认以此账号提交";
    dialog.appendChild(confirm);
    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "取消提交";
    dialog.appendChild(cancel);
    cancel.addEventListener("click", function (event) {
      if (!event.isTrusted) return;
      closeLoginConsent();
      setHint("已取消提交，草稿保留。");
    });
    confirm.addEventListener("click", function (event) {
      if (!event.isTrusted || !pendingLoginConsent || busy || restoringDraft) return;
      var current = store.peekDraft();
      var proof = pendingLoginConsent;
      if (!current || !resumableManualDraft(current) ||
          current.identity !== null || current.sendState !== "unsent" ||
          current.resultUnknown !== false || current.page !== pagePath() ||
          auth.draftSnapshot(current) !== proof.ticket.snapshot ||
          Date.now() >= proof.ticket.expiresAt ||
          !auth.sameStoredSession(proof.ticket.token, proof.ticket.githubId)) {
        closeLoginConsent();
        setHint("登录账号、会话或草稿已变化，请保留草稿重新登录。");
        return;
      }
      current.identity = String(proof.ticket.githubId);
      current.sendState = "attempted";
      current.resultUnknown = true;
      store.saveDraft(current);
      var saved = store.peekDraft();
      if (!saved || saved.requestId !== current.requestId ||
          saved.identity !== current.identity || saved.sendState !== "attempted" ||
          !saved.resultUnknown) throw new Error("draft submission persistence failed");
      closeLoginConsent();
      restoringDraft = true;
      setBusy(true);
      submitAnnotation(
        current.selectors || [], current.body, current.visibility,
        current.scope === "page", current.color, current.style,
        current.requestId, true
      ).then(function (result) {
        restoringDraft = false;
        setBusy(false);
        if (result.ok) {
          clearMatchingDraft(current);
          if (editorDraft && editorDraft.requestId === current.requestId) closeEditor();
          flash("已写入：" + groupTitle(current.visibility), "success");
          return;
        }
        var latest = store.peekDraft();
        if (!latest || latest.requestId !== current.requestId) return;
        if (result.code === "unknown") {
          render();
          setHint("写入结果未知，请保持原内容及可见范围重试。");
          return;
        }
        latest.resultUnknown = false;
        store.saveDraft(latest);
        render();
        setHint("保存失败，请检查后重试。");
      });
    });
    document.body.appendChild(dialog);
    loginConsentDialog = dialog;
    confirm.focus();
  }

  /** OAuth 往返回来恢复草稿；首次身份绑定需要独立确认。 */
  function maybeRestoreDraft() {
    var draft = store.peekDraft();
    var legacy = store.peekLegacyDraft();
    prunePendingContent(legacy, true);
    prunePendingContent(draft, false);
    draft = store.peekDraft();
    if (!draft) {
      if (legacy && legacy.page === pagePath()) {
        if (!open && panels) panels.claim("annotation");
        else if (!open) openPanel();
        setHint("旧草稿的来源或原身份无法确认，请保留记录等待处理。");
      }
      return;
    }
    if (draft.page !== pagePath()) return;
    if (!resumableManualDraft(draft)) {
      if (!open && panels) panels.claim("annotation");
      else if (!open) openPanel();
      setHint("旧草稿的来源或原身份无法确认，请保留记录等待处理。");
      return;
    }
    if (restoringDraft || busy) return;
    if (draft.scope === "page" && panelMode !== "comments") {
      panelMode = "comments";
      syncMode();
    }
    if (!open && panels) panels.claim("annotation");
    else if (!open) openPanel();
    if (mode === "sheet") setSnap("expanded", false);
    var resume = null;
    if (draft.resumeId) {
      resume = annoById(draft.resumeId);
      if (resume === null) {
        // 那一条已经不在列表里了(换页 / 被删),草稿无从接续
        clearMatchingDraft(draft);
        return;
      }
    }
    var resumeKind = resume === null ? "create" : draft.resumeKind || "edit";
    editorDraft = {
      kind: resumeKind,
      annoId: resume === null ? null : resume.id,
      parentId: null,
      placeholder: "",
      quote: draft.quote || "",
      body: draft.body || "",
      visibility: resumeKind === "edit" ? draft.visibility : null,
      requestId: draft.requestId,
      page: draft.scope === "page",
      draftId: DRAFT_ID
    };
    composerSelection = draft.selectors
      ? { selectors: draft.selectors, quote: draft.quote || "" }
      : null;
    activeColor = draft.color || activeColor;
    activeStyle = store.ANNO_STYLES.indexOf(draft.style) >= 0 ? draft.style : activeStyle;
    if (resumeKind !== "edit") activeVis = draft.visibility || null;
    render();
    if (els.input) els.input.focus();
    if (draft.identity === null) {
      var ticket = auth && auth.takeDraftLogin(draft);
      if (ticket && auth.isLoggedIn() &&
          (draft.selectors || draft.scope === "page") && editorDraft.kind === "create") {
        showLoginConsent(draft, ticket);
      } else {
        setHint("草稿尚未提交，请重新登录并确认账号和请求。");
      }
      return;
    }
    if (draft.resultUnknown) {
      setHint("写入结果未知，请保持原内容及可见范围重试。");
    }
  }

  /** 手动显示当前页面的智能批注；管理员同时重新生成建议。 */
  function smartAnnotationAction() {
    manualSmartPage = pagePath();
    refreshLocal();
    syncSmartbar();
    if (auth && auth.isAdmin && auth.isAdmin()) {
      smartHighlight({ refresh: true });
      return;
    }
    smartHighlight();
  }

  /* ================================================================
     面板 ↔ 正文:两头的定位
     ----------------------------------------------------------------
     一条批注同时出现在两处:正文里那一笔,和面板里的那张卡(引文是它的副本)。
     两边都点得回去 —— 点正文里那一笔落到卡上,点卡上的引文落回正文。
     ================================================================ */

  /**
   * 这条批注在正文里的落点。
   *
   * 两级:先是它自己那一笔 <mark>;没有的话退到文字所在的那个块。后一档对应
   * 「锚到了、但那段文字已被别人的高亮占住」—— 同一句话被两个人划线是常见情况,
   * markRange 画不出第二笔,于是这条进了「未在正文中定位」。可文字明明就在页面
   * 上,跳过去仍然是对的,只是那一笔不在它名下。两样都没有才是真没定位到。
   */
  function passageAnchor(anno) {
    var mark = document.querySelector('mark.aipm-anno-mark[data-anno-id="' + CSS.escape(anno.id) + '"]');
    if (mark) return mark;
    var range = resolved[anno.id];
    if (!range) return null;
    var node = range.startContainer;
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    return el && el.closest ? el.closest(BLOCK_SELECTOR) : null;
  }

  /**
   * 点引文 → 跳回正文里那一段。
   *
   * 手机上面板是一张抽屉:半开或近全屏时正文正压在它底下,直接滚过去会「跳了
   * 等于没跳」。所以先把抽屉收回头一档(peek),落点才在面板外面。桌面停靠是
   * 并排的(页面让开一条,见 CSS 的 3.1),不必动。
   */
  var passageFlash = null;

  function stopPassageFlash() {
    if (!passageFlash) return;
    cancelAnimationFrame(passageFlash.frame);
    passageFlash.fragments.forEach(function (fragment) { fragment.classList.remove("aipm-anno-flash"); });
    passageFlash.layer.remove();
    passageFlash = null;
  }

  function flashPassage(fragments, ranges) {
    stopPassageFlash();
    var parts = ranges ? ranges.map(function (range) {
      return { geometry: range, element: range.startContainer.parentElement };
    }) : fragments.map(function (fragment) { return { geometry: fragment, element: fragment }; });
    var layer = document.createElement("div");
    layer.className = "aipm-anno-flash-layer rr-block";
    layer.setAttribute("aria-hidden", "true");
    var style = getComputedStyle(parts[0].element);
    layer.style.color = style.getPropertyValue("--aipm-mark-ink").trim() || style.getPropertyValue("--md-accent-fg-color").trim();
    document.body.appendChild(layer);
    fragments.forEach(function (fragment) { fragment.classList.add("aipm-anno-flash"); });
    var state = { fragments: fragments, layer: layer, frame: 0, until: performance.now() + 900,
      scrollX: window.scrollX, scrollY: window.scrollY };
    passageFlash = state;
    function paint(now) {
      if (passageFlash !== state) return;
      if (state.scrollX !== window.scrollX || state.scrollY !== window.scrollY) {
        state.scrollX = window.scrollX;
        state.scrollY = window.scrollY;
        state.until = now + 900;
      }
      if (now >= state.until || parts.some(function (part) { return !part.element.isConnected; })) {
        stopPassageFlash();
        return;
      }
      var lines = [];
      parts.forEach(function (part) {
        var block = part.element.closest(BLOCK_SELECTOR);
        Array.from(part.geometry.getClientRects()).forEach(function (rect) {
          if (!rect.width || !rect.height) return;
          var line = lines.find(function (entry) {
            return entry.block === block && Math.min(entry.bottom, rect.bottom) - Math.max(entry.top, rect.top) >
              Math.min(entry.bottom - entry.top, rect.height) / 2;
          });
          if (line) {
            line.left = Math.min(line.left, rect.left);
            line.top = Math.min(line.top, rect.top);
            line.right = Math.max(line.right, rect.right);
            line.bottom = Math.max(line.bottom, rect.bottom);
          } else {
            lines.push({ block: block, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
          }
        });
      });
      while (layer.children.length > lines.length) layer.lastElementChild.remove();
      lines.forEach(function (line, index) {
        var box = layer.children[index];
        if (!box) {
          box = document.createElement("span");
          box.className = "aipm-anno-flash-outline";
          layer.appendChild(box);
        }
        box.style.left = line.left + "px";
        box.style.top = line.top + "px";
        box.style.width = (line.right - line.left) + "px";
        box.style.height = (line.bottom - line.top) + "px";
      });
      state.frame = requestAnimationFrame(paint);
    }
    paint(performance.now());
  }

  function jumpToQuote(proposal) {
    if (proposal.page !== pagePath()) return false;
    if (typeof proposal.quote !== 'string' || !proposal.quote.trim() ||
        (proposal.prefix !== undefined && typeof proposal.prefix !== 'string') ||
        (proposal.suffix !== undefined && typeof proposal.suffix !== 'string')) return false;
    var range = resolveRange([{ type: 'TextQuoteSelector', exact: proposal.quote,
      prefix: proposal.prefix, suffix: proposal.suffix }]);
    if (!range) return false;
    var ranges = [];
    collectTextNodes(contentRoot()).forEach(function (node) {
      if (!range.intersectsNode(node)) return;
      var start = node === range.startContainer ? range.startOffset : 0;
      var end = node === range.endContainer ? range.endOffset : node.length;
      if (end <= start || !node.nodeValue.slice(start, end).trim()) return;
      var fragment = document.createRange();
      fragment.setStart(node, start);
      fragment.setEnd(node, end);
      ranges.push(fragment);
    });
    if (!ranges.length) return false;
    var rect = ranges[0].getBoundingClientRect();
    window.scrollBy({ top: rect.top + rect.height / 2 - window.innerHeight / 2,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    flashPassage([], ranges);
    return true;
  }

  window.__aipmAnno = Object.freeze({ jumpToQuote: jumpToQuote });

  function jumpToPassage(anno) {
    var target = passageAnchor(anno);
    if (!target) {
      flash("这条批注没能在正文里定位到位置,跳不过去。", "warn");
      return;
    }
    if (mode === "sheet" && snap !== "peek") setSnap("peek");
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    var fragments = Array.from(document.querySelectorAll('mark.aipm-anno-mark[data-anno-id="' + CSS.escape(anno.id) + '"]'));
    if (!fragments.length) fragments = [target];
    flashPassage(fragments);
  }

  /** 从引文元素找回它那条批注,再跳。 */
  function jumpFromQuote(q) {
    var card = q.closest("[data-anno-id]");
    var anno = card ? annoById(card.getAttribute("data-anno-id")) : null;
    if (anno !== null) jumpToPassage(anno);
  }

  /* 引文整块是「回去」的入口。事件挂在列表上而不是逐张卡上:列表每一轮 render
     都整个重建,逐卡挂事件会在重建时漏掉。

     两道闸门拦的都是同一件事:引文是可以被选中、复制走的一段话,拖选完松手不该
     跳走 ——
       · 指针挪过窝的(按下与松开之间超过 4px)不算点击。手滑到文字末尾之外松手时
         浏览器会把选区收回去(实测:同一个拖拽落在字符上会选中、落在那行文字的
         空白处会收成光标),光看选区拦不住,所以还得看指针。4px 与抽屉拖拽同一档;
       · 选区落在引文里的也不算 —— 双击选词时指针根本没动,只有这条拦得住。 */
  var quotePress = null;
  els.list.addEventListener("pointerdown", function (e) {
    quotePress =
      e.target.closest && e.target.closest(".aipm-anno__item-quote")
        ? { x: e.clientX, y: e.clientY }
        : null;
  });
  els.list.addEventListener("click", function (e) {
    var q = e.target.closest ? e.target.closest(".aipm-anno__item-quote") : null;
    if (!q) return;
    var dragged =
      quotePress !== null &&
      (Math.abs(e.clientX - quotePress.x) > 4 || Math.abs(e.clientY - quotePress.y) > 4);
    quotePress = null;
    if (dragged) return;
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.anchorNode && q.contains(sel.anchorNode)) return;
    jumpFromQuote(q);
  });
  /* 键盘走同一条路:引文是 role="button",回车与空格都得算数。 */
  els.list.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    var q = e.target.closest ? e.target.closest(".aipm-anno__item-quote") : null;
    if (!q) return;
    e.preventDefault();
    jumpFromQuote(q);
  });

  /* ---- 反方向:正文里那一笔 → 面板里那张卡 ---- */
  document.addEventListener("click", function (e) {
    var mark = e.target.closest && e.target.closest("mark.aipm-anno-mark");
    if (!mark) return;
    var id = mark.getAttribute("data-anno-id");
    if (!open && panels) panels.claim("annotation");
    else if (!open) openPanel();
    var item = els.list.querySelector('[data-anno-id="' + id + '"]');
    if (item) {
      item.scrollIntoView({ block: "center", behavior: "smooth" });
      item.classList.add("is-flash");
      setTimeout(function () {
        item.classList.remove("is-flash");
      }, 900);
    }
  });

  /* ================================================================
     Escape 与焦点环
     ================================================================ */
  document.addEventListener("keydown", function (e) {
    var escape = e.key === "Escape" && !e.isComposing;
    if (escape && !palette.hidden) {
      setPalette(false, toolbar.contains(document.activeElement));
      return;
    }
    if (!toolbar.hidden && e.key === "Tab" && !e.shiftKey && !toolbar.contains(e.target) &&
        (e.target === document.body || contentRoot().contains(e.target))) {
      e.preventDefault();
      drawButton.focus({ preventScroll: true });
      return;
    }
    if (escape && (!toolbar.hidden || toolbarTimer || selectionChanged)) {
      hideToolbar();
      return;
    }
    if (!open) return;
    if (escape) {
      if (document.activeElement && panel.contains(document.activeElement) &&
          document.activeElement.tagName === "TEXTAREA") {
        document.activeElement.blur();
        return;
      }
      closePanel();
      return;
    }
    /* 色板快捷键 1–5:只在面板开着、且没在输入框里打字时生效 */
    if (document.activeElement === els.input) return;
    if (/^[1-5]$/.test(e.key)) {
      var idx = Number(e.key) - 1;
      if (idx < store.PALETTE.length) {
        activeColor = store.PALETTE[idx].id;
        store.setLastColor(activeColor);
        syncComposer();
        e.preventDefault();
      }
      return;
    }
    if (e.key !== "Tab" || !locked()) return;
    var items = panel.querySelectorAll(
      'button:not([disabled]), textarea, input:not([type="hidden"]), a[href], [tabindex]:not([tabindex="-1"])'
    );
    if (!items.length) return;
    var first = items[0];
    var last = items[items.length - 1];
    var active = document.activeElement;
    if (e.shiftKey && (active === first || !panel.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  });

  /* ================================================================
     换页 / 视口 / 启动
     ================================================================ */
  /** 按当前访问的智能批注显示状态同步通知。 */
  function syncSmartbar() {
    if (!smartVisible()) {
      setSmartbar("", "");
      return;
    }
    var page = pagePath();
    if (smartbarPage === page && !els.smartbar.hidden) return;
    /* 这一页上用户亲手关过:收着,别弹回来。换到没关过的页面则照常处理 ——
       「关掉」是对那一页说的,不是对整站说的。 */
    if (smartbarDismissed === page) return;
    var cached = suggestCache[page];
    if (cached) {
      renderSuggestions(cached, page);
    } else if (!els.smartbar.hidden) {
      setSmartbar("", "");
    }
  }

  function onPageChange() {
    manualSmartPage = null;
    smartRevision++;
    pendingRefresh = null;
    mountEntry();
    hideToolbar();
    syncSmartbar();
    invalidate();
    /* 高亮要在页面打开的那一刻就看得见(hypothes.is 也是这样):不依赖面板是否
       打开。面板只是列表的容器,不是高亮的前置条件 —— 之前只在 open 时加载,
       结果是刷新后页面上光秃秃的,别人的公开批注要等用户先点开面板才浮现。 */
    ensureAnnotationsLoaded();
    autoSmart();
  }

  window.addEventListener("aipm:auto-smart-change", function () {
    manualSmartPage = null;
    smartRevision++;
    pendingRefresh = null;
    refreshLocal();
    syncSmartbar();
    autoSmart();
  });

  window.addEventListener("pageshow", function (event) {
    if (event.persisted) onPageChange();
  });

  if (typeof document$ !== "undefined" && document$.subscribe) {
    document$.subscribe(onPageChange);
  } else {
    mountEntry();
  }

  /* 正文一滚,工具条就该收 —— 它是 position: fixed 的,锚点(被划的那段话)却跟着
     页面走了,留着就是一扇钉在屏幕上、跟当前正文已经无关的浮窗,还压在页头与面板
     上面(用户报的「一直悬浮在那里」)。选区本身不动:要「重新锚定」的人手里还是
     那段话,只是画法/颜色那几颗按钮先收起来。

     判据是「这个滚动容器里有没有锚点」,不是「有没有发生滚动」:侧栏、目录、面板
     自己的列表滚起来,锚点纹丝不动,工具条收掉才是错的。scroll 不冒泡,所以挂在
     window 的捕获相上,一次收齐所有滚动容器。 */
  window.addEventListener(
    "scroll",
    function (e) {
      if (!toolbarTimer && !pendingSelection) return;
      var target = e.target;
      if (target === document || target === window) {
        hideToolbar();
        return;
      }
      if (!target || target.nodeType !== 1) return;
      var anchor = pendingSelection ? pendingSelection.range.startContainer : window.getSelection().anchorNode;
      if (target === anchor || target.contains(anchor)) hideToolbar();
    },
    { capture: true, passive: true }
  );

  var onViewportChange = function () {
    /* 视口一变(窗口缩放、转屏、停靠↔抽屉换形态),正文跟着重排,工具条钉住的那个
       坐标就跟它要标的那句话对不上了 —— 与滚动同一条道理,一并收掉。 */
    hideToolbar();
    applyMode();
  };
  window.addEventListener("resize", onViewportChange, { passive: true });
  window.addEventListener("orientationchange", onViewportChange, { passive: true });
  MQ_DOCK.addEventListener("change", onViewportChange);
  MQ_SHEET.addEventListener("change", onViewportChange);
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      if (mode !== "sheet") return;
      /* 动画期间列表每帧都在变高变矮,这个回调于是每帧来一次;此时量出来的 peek
         没有任何新信息,却要在动画中间强制一次布局。等吸附落定再对一次账
         (见 markSnapping 的收尾),中间这些直接跳过。 */
      if (panel.classList.contains("is-dragging")) return;
      if (panel.classList.contains("is-snapping")) return;
      applyMetrics();
    }).observe(els.list);
  }

  function syncLocalAuthor() {
    if (window.__aipmIntegrityReady === true && auth.isLoggedIn() &&
        store.refreshLocalAuthor(auth.user())) refreshLocal();
  }

  window.addEventListener("aipm-integrity-change", syncLocalAuthor);

  if (auth) {
    auth.ready().then(function () {
      syncLocalAuthor();
      syncComposer();
      if (auth.isLoggedIn()) invalidate();
      ensureAnnotationsLoaded();
    });
    auth.onChange(function () {
      syncLocalAuthor();
      if (pendingLoginConsent && !auth.sameStoredSession(
        pendingLoginConsent.ticket.token, pendingLoginConsent.ticket.githubId
      )) closeLoginConsent();
      syncComposer();
    });
  }

  mountEntry();
  syncMode();
  syncComposer();
  applyMode();

})();
