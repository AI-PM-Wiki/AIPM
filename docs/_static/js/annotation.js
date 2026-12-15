/*
  AI-PM 批注面板(annotation.js,2026-09-20)

  取代原来嵌入的 hypothes.is 客户端:选中正文 → 高亮 + 写批注 + 回复/编辑/删除,
  高亮多色,并可选调用智能高亮让模型建议「哪里该高亮、用什么颜色」。

  面板有两个模式,由页头标题切换:
  - **批注**锚在正文的某一段上,列表按该段在正文里的位置排序;
  - **评论**针对整个页面(target.scope = "page"),不锚定任何文字,因此画不出
    高亮、也不会进「未在正文中定位」;列表按「最热 / 最新」排。
  批注与评论各自筛选可见范围，默认展示当前页面的全部记录。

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

  运行方式:
  - 面板、遮罩、选中工具条都 append 到 document.body 顶层(与 .aipm-chat 同理:
    instant 导航换页整体替换内容容器,挂在容器内会被连根拔掉);
  - 高亮 <mark> 在正文里(必须跟着内容走),所以换页后由 document$ 重新应用
    —— 不写 MutationObserver 重建逻辑;
  - 锚定按 W3C Web Annotation 存三类 selector(TextQuote / TextPosition / Range),
    定位失败时在卡片上显示「未定位」;
  - 发表整页评论的输入框位于列表上方，排序时保留光标和草稿。
  - 划词批注、编辑和回复在列表中就地展开。批注可以只划线，评论和回复必须包含正文。
  - 评论正文下方提供点赞和回复。编辑及删除位于更多菜单，删除需要再次确认。
  - 未登录能做的:读公开批注、写「仅本机」批注、用智能高亮。
  - 助手的建议经独立确认控制器处理,本文件只处理批注面板手写操作。
*/
(function () {
  "use strict";

  var store = window.__aipmAnnoStore;
  var auth = window.__aipmAnnoAuth;
  var panels = window.__aipmPanels;
  if (store?.assetVersion !== 47 || auth?.assetVersion !== 47) {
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
  /** 每批请求的传输限制。长文分批发送。 */
  var MAX_BLOCKS = 1308;
  var MAX_BLOCK_CHARS = 8000;
  var MAX_BLOCK_TOTAL_CHARS = 55000;
  var BLOCK_SELECTOR = "p, li, blockquote, td, th, dd, dt";
  var sentences = new Intl.Segmenter("zh", { granularity: "sentence" });
  var words = new Intl.Segmenter("zh", { granularity: "word" });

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
    expandAll:
      '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7 8 5-5 5 5M7 16l5 5 5-5M4 12h16"/></svg>',
    collapseAll:
      '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7 3 5 5 5-5M7 21l5-5 5 5M4 12h16"/></svg>',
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
    globe:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.9 17.39c-.26-.8-1.01-1.39-1.9-1.39h-1v-3a1 1 0 0 0-1-1H8v-2h2a1 1 0 0 0 1-1V7h2a2 2 0 0 0 2-2v-.41a7.984 7.984 0 0 1 2.9 12.8M11 19.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.22.21-1.79L9 15v1a2 2 0 0 0 2 2m1-16A10 10 0 0 0 2 12a10 10 0 0 0 10 10 10 10 0 0 0 10-10A10 10 0 0 0 12 2"/></svg>',
    lock:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17a2 2 0 0 0 2-2 2 2 0 0 0-2-2 2 2 0 0 0-2 2 2 2 0 0 0 2 2m6-9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2h1V6a5 5 0 0 1 5-5 5 5 0 0 1 5 5v2zm-6-5a3 3 0 0 0-3 3v2h6V6a3 3 0 0 0-3-3"/></svg>',
    person:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4a4 4 0 0 1 4 4 4 4 0 0 1-4 4 4 4 0 0 1-4-4 4 4 0 0 1 4-4m0 10c4.42 0 8 1.79 8 4v2H4v-2c0-2.21 3.58-4 8-4"/></svg>',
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
  function findByQuote(nodes, quote, unique) {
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
    var ambiguous = false;
    while (true) {
      var at = full.indexOf(exact, from);
      if (at === -1) break;
      var score = 0;
      if (quote.prefix && full.slice(Math.max(0, at - quote.prefix.length), at) === quote.prefix) score += 2;
      if (quote.suffix && full.slice(at + exact.length, at + exact.length + quote.suffix.length) === quote.suffix) score += 2;
      if (score > bestScore) {
        bestScore = score;
        best = at;
        ambiguous = false;
      } else if (score === bestScore) {
        ambiguous = true;
      }
      if (!unique && bestScore === 4) break;
      from = at + 1;
    }
    if (best === -1 || (unique && ambiguous)) return null;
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
   * 全部失败时返回 null，由卡片显示未定位状态。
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
  function markRange(range, anno, nodes) {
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
      mark.setAttribute("data-color", markColor(anno));
      mark.setAttribute("data-style", styleOf(anno));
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
    '<div class="aipm-anno__filters">' +
    '<label class="aipm-anno__filter">' +
    '<svg viewBox="0 0 20 20" aria-hidden="true" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M2 5h16M5 10h10M8 15h4"/></svg>' +
    '<select aria-label="筛选批注" autocomplete="off"><option value="all">全部</option>' +
    VIS_OPTIONS.map(function (v) {
      return '<option value="' + v.id + '">' + v.label + '</option>';
    }).join("") +
    '</select>' + ICON.chevron + '</label>' +
    '<span class="aipm-anno__smart-tools">' +
    '<button type="button" class="aipm-anno__group-smart">' + ICON.spark + '智能批注</button>' +
    '<button type="button" class="aipm-anno__smart-options" title="智能高亮设置" aria-label="智能高亮设置" ' +
    'aria-expanded="false" aria-controls="aipm-highlight-settings">' +
    '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">' +
    '<path d="M3 6h6m4 0h4M3 14h2m4 0h8"/><circle cx="11" cy="6" r="2"/><circle cx="7" cy="14" r="2"/></svg>' +
    '</button></span>' +
    '<button type="button" class="aipm-anno__all-passages" hidden>查看全篇</button>' +
    '</div>' +
    '<div id="aipm-highlight-settings" role="group" aria-label="智能高亮设置" hidden></div>' +
    '<nav id="aipm-account-menu" class="aipm-anno__acct rr-block" aria-label="账号菜单" hidden>' +
    '<span class="aipm-anno__acct-name"></span>' +
    '<a href="/account/#profile">用户中心</a>' +
    '<a href="/account/#history">阅读记录</a>' +
    '<a href="/account/#saved">我的收藏</a>' +
    '<a href="/account/#ai">AI 设置</a>' +
    '<a href="/account/#admin" hidden>站点管理</a>' +
    '<button type="button" class="aipm-anno__logout">退出登录</button>' +
    "</nav>" +
    '<div class="aipm-anno__smartbar" hidden></div>' +
    '<div class="aipm-anno__list" role="log" aria-live="polite"></div>';
  document.body.appendChild(panel);

  var toolbar = document.createElement("div");
  toolbar.className = "aipm-anno__toolbar";
  toolbar.hidden = true;
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("aria-label", "选中文本操作");
  toolbar.innerHTML =
    '<button type="button" class="aipm-anno__tb-draw" aria-expanded="false" aria-controls="aipm-anno-palette">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17 11 3h2l6 14M7.5 12h9M3 21h18"/><path class="aipm-anno__tb-strike" d="M3 3 21 21"/></svg>划线</button>' +
    '<button type="button" class="aipm-anno__tb-annotate">' + ICON.pen + '写批注</button>' +
    '<button type="button" class="aipm-anno__tb-ask">' + ICON.ask + '问助手</button>' +
    '<button type="button" class="aipm-anno__tb-cancel">' + ICON.close + '取消</button>' +
    '<div id="aipm-anno-palette" class="aipm-anno__tb-palette" hidden>' +
    '<div class="aipm-anno__tb-styles" role="group" aria-label="画法">' + styleHtml() + '</div>' +
    '<div class="aipm-anno__tb-colors" role="group" aria-label="划线颜色">' + swatchHtml() + '</div>' +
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

  var commentBox = null;
  var editorDraft = null;
  var editorPage = null;
  var els = {
    panel: panel,
    scrim: scrim,
    toolbar: toolbar,
    grip: panel.querySelector(".aipm-anno__grip"),
    head: panel.querySelector(".aipm-anno__head"),
    title: panel.querySelector(".aipm-anno__title"),
    titleLabel: panel.querySelector(".aipm-anno__title-label"),
    count: panel.querySelector(".aipm-anno__count"),
    filters: panel.querySelector(".aipm-anno__filters"),
    filter: panel.querySelector(".aipm-anno__filter select"),
    smart: panel.querySelector(".aipm-anno__group-smart"),
    smartOptions: panel.querySelector(".aipm-anno__smart-options"),
    smartSettings: panel.querySelector("#aipm-highlight-settings"),
    allPassages: panel.querySelector(".aipm-anno__all-passages"),
    account: panel.querySelector(".aipm-anno__account"),
    acct: panel.querySelector(".aipm-anno__acct"),
    acctName: panel.querySelector(".aipm-anno__acct-name"),
    siteAdmin: panel.querySelector('a[href="/account/#admin"]'),
    close: panel.querySelector(".aipm-anno__close"),
    smartbar: panel.querySelector(".aipm-anno__smartbar"),
    list: panel.querySelector(".aipm-anno__list"),
    logout: panel.querySelector(".aipm-anno__logout")
  };
  window.AipmAI.mountHighlight(els.smartSettings);
  function showSmartSettings(open) {
    els.smartSettings.hidden = !open;
    els.smartOptions.setAttribute("aria-expanded", String(open));
  }
  els.smartOptions.addEventListener("click", function () {
    showSmartSettings(els.smartSettings.hidden);
    if (!els.smartSettings.hidden && mode === "sheet" && snap === "peek") setSnap("expanded", false);
  });
  els.smartSettings.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    showSmartSettings(false);
    els.smartOptions.focus();
  });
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
      (panelMode === "comments" && commentBox && commentBox.form) ||
      els.composer ||
      els.list.querySelector(".aipm-anno__item") ||
      els.list.querySelector(".aipm-anno__comment") ||
      els.list.querySelector(".aipm-anno__draft");
    var cardH = 72;
    if (c) {
      var mb = parseFloat(getComputedStyle(c).marginBottom) || 0;
      cardH = c.offsetHeight + mb;
    }
    var h = els.grip.offsetHeight + els.head.offsetHeight + els.filters.offsetHeight + cardH + 12;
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
    panel.classList.toggle("is-short", mode === "sheet" && m.expanded < 325);
    var sbw = panels ? panels.scrollbarWidth() : 0;
    var gutter = els.list.offsetWidth - els.list.clientWidth;
    var key = m.peek + "/" + m.half + "/" + m.expanded + "/" + sbw + "/" + gutter;
    if (key === appliedMetrics) return;
    appliedMetrics = key;
    els.list.style.setProperty("--aipm-anno-gutter", gutter + "px");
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
    if (changed && open && mode === "sheet") snap = initialSnap();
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
    if (mode === "sheet") snap = initialSnap();
    applyMetrics();
    syncChrome();
    if (mode === "sheet") {
      setSnap(snap);
      panel.focus({ preventScroll: true });
    }
    if (!cache[pagePath()]) render();
    ensureAnnotationsLoaded();
  }

  function closePanel() {
    if (!open) return;
    passage = null;
    closeDeleteConfirmation(false);
    open = false;
    panel.style.bottom = "";
    /* 先撤跟手写下那层 inline opacity 再 syncChrome:否则它会压过 data-level,
       遮罩要顶到 clearDragHeight 那一拍才跳变,而不是跟着面板一起淡出。 */
    els.scrim.classList.remove("is-dragging");
    els.scrim.style.opacity = "";
    syncChrome();
    hideToolbar();
    closePop();
    closeAccount();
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
  var positions = new Map();
  var pendingSelection = null;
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
    if (location.pathname === "/account/" || document.querySelector("[data-aipm-account]")) return false;
    return document.documentElement.dataset.autoSmart === "on" || manualSmartPage === pagePath();
  }

  function annotationVisible(anno) {
    return !store.generatedSmart(anno) ||
      (!!anno.smartAnchor && anno.smartOwner === currentSmartOwner() && smartVisible());
  }

  /** 面板列表里出现的条目:改为公开或私有之后的本机记录由服务端那份代表。 */
  function listed(anno) {
    if (store.generatedSmart(anno) && !resolved[anno.id]) return false;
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
    if (editorDraft?.page && editorDraft.visibility) return editorDraft.visibility;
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

  function unsentPageComment(saved, draft) {
    return draft?.page && draft.kind === "create" && saved?.scope === "page" &&
      saved.resumeKind === "create" && saved.page === pagePath() && saved.identity === null &&
      saved.requestId === draft.requestId && resumableManualDraft(saved);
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
    if (isReaderMark(anno)) return "underline";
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
    if (document.querySelector("[data-aipm-account]")) {
      if (open) closePanel();
      publicList = [];
      privateList = [];
      localList = [];
      invalidate();
      return Promise.resolve();
    }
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
      /* scope=mine 包含本人全部记录，公开记录已经在 publicList 中。 */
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
      openFromAccount(page);
    });
  }

  function invalidate() {
    loadRevision++;
    cache = {};
    currentPage = null;
  }

  function isReaderMark(anno) {
    return anno.visibility === "public" && !canEdit(anno);
  }

  function markColor(anno) {
    return isReaderMark(anno) ? "reader" : anno.color || store.DEFAULT_COLOR;
  }

  /** 同一处文字优先绘制当前筛选范围内自己的批注。 */
  function markPriority(anno) {
    if (store.generatedSmart(anno)) return 4;
    var hidden = filters.annotations !== "all" && filters.annotations !== groupOf(anno);
    return (hidden ? 2 : 0) + (isReaderMark(anno) ? 1 : 0);
  }

  function applyAll() {
    clearMarks();
    resolved = {};
    orphanIds = {};
    positions = new Map();
    var all = publicList.concat(privateList).concat(localList).filter(annotationVisible);
    var smartBlocks;
    all.sort(function (a, b) { return markPriority(a) - markPriority(b); });
    for (var i = 0; i < all.length; i++) {
      var anno = all[i];
      if (isShadow(anno)) continue;
      if (isPageComment(anno)) continue;
      var range;
      if (anno.smartAnchor && store.generatedSmart(anno)) {
        smartBlocks ||= new Map(extractBlocks(true).map(function (b) { return [b.id, b]; }));
        var fragment = locateFragment(smartBlocks.get(anno.smartAnchor.id), anno.smartAnchor);
        if (!fragment) continue;
        range = fragment.range;
      } else {
        range = resolveRange((anno.target && anno.target.selectors) || []);
      }
      if (range === null) {
        orphanIds[anno.id] = true;
        continue;
      }
      resolved[anno.id] = range;
      var nodes = collectTextNodes(contentRoot());
      var start = offsetOf(nodes, range.startContainer, range.startOffset);
      var end = offsetOf(nodes, range.endContainer, range.endOffset);
      if (start >= 0 && end > start) {
        positions.set(anno.id, { start: start, end: end, context: quoteContext(anno, range) });
      }
      markRange(range, anno, nodes);
    }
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

  function escapeText(s) {
    return String(s === undefined || s === null ? "" : s);
  }

  /* ================================================================
     列表筛选、排序与编辑器
     ================================================================ */

  var panelMode = "annotations"; // "annotations" | "comments"
  var filters = { annotations: "all", comments: "all" };
  var passage = null;

  /** 记录当前文章未能定位的批注。 */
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

  function matchesFilter(anno) {
    return filters[panelMode] === "all" || filters[panelMode] === groupOf(anno);
  }

  function revealVisibility(mode, visibility) {
    if (filters[mode] !== visibility) filters[mode] = "all";
  }

  function inPassage(anno) {
    if (!passage || panelMode === "comments" || anno.id === passage.id) return true;
    var pos = positions.get(anno.id);
    return pos && pos.start < passage.end && pos.end > passage.start;
  }

  /** 优先使用绘制标记前记录的正文位置。 */
  function positionKey(anno) {
    var position = positions.get(anno.id);
    if (position) return position.start;
    var sels = (anno.target && anno.target.selectors) || [];
    for (var i = 0; i < sels.length; i++) {
      if (sels[i].type === "TextPositionSelector" && typeof sels[i].start === "number") {
        return sels[i].start;
      }
    }
    return Infinity;
  }

  function byPosition(a, b) {
    if (!!orphanIds[a.id] !== !!orphanIds[b.id]) return orphanIds[a.id] ? 1 : -1;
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
      if (!isPageComment(anno) || !matchesFilter(anno)) return;
      replyViewOf(anno.id).folded = folded;
    });
    render();
  }

  function sortRow(hasReplies) {
    var prefs = store.prefs();
    var row = document.createElement("div");
    row.className = "aipm-anno__sort";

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
        els.list.scrollTop = 0;
        els.filters.querySelector(".aipm-anno__sort-btn.is-active").focus({ preventScroll: true });
      });
      group.appendChild(b);
    });
    row.appendChild(group);
    if (!hasReplies) return row;

    var all = document.createElement("span");
    all.className = "aipm-anno__foldall";
    [
      { label: "展开全部回复", icon: ICON.expandAll, action: "expand-all", folded: false },
      { label: "收起全部回复", icon: ICON.collapseAll, action: "collapse-all", folded: true }
    ].forEach(function (item) {
      all.appendChild(iconButton(item.icon, item.label, item.action, function () {
        foldAllComments(item.folded);
        els.filters.querySelector('[data-action="' + item.action + '"]').focus({ preventScroll: true });
      }));
    });
    row.appendChild(all);
    return row;
  }

  function emptyState() {
    var empty = document.createElement("p");
    empty.className = "aipm-anno__empty";
    var filter = filters[panelMode];
    var kind = panelMode === "comments" ? "评论" : "批注";
    if (filter === "private" && !auth.isLoggedIn()) {
      var login = document.createElement("button");
      login.type = "button";
      login.textContent = "登录 GitHub";
      login.addEventListener("click", openAccount);
      empty.append(login, " 后查看私有" + kind + "。");
    } else if (panelMode === "annotations" && filter === "all") {
      empty.textContent = "选中正文，点击「写批注」添加笔记。";
    } else if (filter === "all") {
      empty.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">' +
        '<path d="M7 17H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-6l-5 4z" />' +
        '<path d="M7.5 9h9m-9 4H13" stroke-linecap="round" /></svg>还没有评论，来聊聊这篇文章吧';
    } else {
      empty.textContent = "暂无" + visOptionOf(filter).label + kind + "。";
    }
    return empty;
  }

  /** 这张编辑卡是不是「评论」的(而不是批注或回复)。 */
  function isCommentDraft() {
    if (editorDraft === null) return false;
    if (editorDraft.kind === "reply") return false;
    if (editorDraft.kind === "create") return editorDraft.page === true;
    var on = annoById(editorDraft.annoId);
    return on !== null && isPageComment(on);
  }

  /** 新建批注和已保存的批注一起按正文位置排序。 */
  function draftKey() {
    return positionKey({
      id: editorDraft.draftId,
      target: { selectors: composerSelection ? composerSelection.selectors : [] }
    });
  }

  /** 正文标记随批注筛选变化，评论单独筛选。 */
  function syncGroupVisibility() {
    var cl = document.documentElement.classList;
    ["public", "private", "local"].forEach(function (g) {
      var off = filters.annotations !== "all" && filters.annotations !== g;
      cl.toggle("aipm-anno-hide-" + g, off);
      /* 隐藏的标记退出 Tab 顺序，正文继续可读。 */
      var marks = document.querySelectorAll('mark.aipm-anno-mark[data-group="' + g + '"]');
      for (var i = 0; i < marks.length; i++) {
        marks[i].setAttribute("tabindex", off ? "-1" : "0");
      }
    });
  }

  function render() {
    closeDeleteConfirmation(false);
    unmountEditor();
    closePop();
    syncGroupVisibility();
    els.filter.value = filters[panelMode];
    els.filter.disabled = !!editorDraft && editorDraft.kind !== "create";
    els.allPassages.hidden = !passage;
    els.smart.hidden = !!passage || panelMode === "comments";
    els.smart.parentElement.hidden = els.smart.hidden;
    if (els.smart.hidden) showSmartSettings(false);
    els.titleLabel.textContent = passage ? "本句批注" : panelMode === "comments" ? "评论" : "批注";
    var items = publicList.concat(privateList).concat(localList)
      .filter(listed).filter(inMode).filter(matchesFilter).filter(inPassage);
    els.count.textContent = items.length ? String(items.length) : "";
    els.count.hidden = items.length === 0;
    els.list.textContent = "";

    var sorting = els.filters.querySelector(".aipm-anno__sort");
    if (sorting) sorting.remove();
    if (panelMode === "comments" && items.length > 0) {
      els.filters.appendChild(sortRow(items.some(repliesOf)));
    }

    var inComments = panelMode === "comments";
    syncCommentBox();
    items.sort(inComments ? commentComparator(store.prefs().commentSort) : byPosition);
    var pending = !inComments && editorDraft && editorDraft.kind === "create"
      ? materializeEditor() : null;
    var draftRank = pending ? draftKey() : null;
    if (!items.length && !pending) els.list.appendChild(emptyState());
    items.forEach(function (anno) {
      if (pending && (orphanIds[anno.id] || draftRank <= positionKey(anno))) {
        els.list.appendChild(pending);
        pending = null;
      }
      els.list.appendChild(inComments ? renderCommentItem(anno) : renderItem(anno, !!orphanIds[anno.id]));
    });
    if (pending) els.list.appendChild(pending);
    if (open) applyMetrics();
  }

  /* 外观、可见范围和更多操作共用浮层定位。 */

  var openPop = null;

  function closePop() {
    if (openPop !== null) {
      openPop.cleanup();
      openPop.trigger.setAttribute("aria-expanded", "false");
      openPop = null;
    }
  }

  function showCardPopover(wrap, trigger, pop, alignEnd) {
    var mounted = pop.parentNode === wrap;
    var container = els.list.contains(trigger) ? els.list : panel;
    var gap = trigger.closest(".aipm-anno__actions") ? 10 : 4;
    function dismiss() {
      closePop();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    }
    function position() {
      var anchor = trigger.getBoundingClientRect();
      var bounds = container.getBoundingClientRect();
      var viewport = window.visualViewport;
      var top = viewport?.offsetTop || 0;
      var bottom = top + (viewport?.height || window.innerHeight);
      if (anchor.bottom <= Math.max(bounds.top, top) || anchor.top >= Math.min(bounds.bottom, bottom)) {
        dismiss();
        return;
      }
      var left = Math.max(0, bounds.left) + 8;
      var right = Math.min(window.innerWidth, bounds.right) - 8;
      pop.style.maxHeight = Math.max(0, bottom - top - 16) + "px";
      var rect = pop.getBoundingClientRect();
      var x = alignEnd ? anchor.right - rect.width : anchor.left;
      var below = anchor.bottom + gap;
      var y = below + rect.height <= bottom - 8 ? below : anchor.top - rect.height - gap;
      pop.style.left = Math.max(left, Math.min(x, right - rect.width)) + "px";
      pop.style.top = Math.max(top + 8, y) + "px";
    }
    function onFocusOut(e) {
      if (!wrap.contains(e.relatedTarget)) closePop();
    }
    function onKeyDown(e) {
      menuKeys(e, pop, dismiss);
    }
    function onTransitionEnd(e) {
      if (e.target === panel) position();
    }
    pop.setAttribute("popover", "manual");
    if (mounted) pop.hidden = false;
    else wrap.appendChild(pop);
    trigger.setAttribute("aria-expanded", "true");
    openPop = { wrap: wrap, node: pop, trigger: trigger, position: position, cleanup: function () {
      wrap.removeEventListener("focusout", onFocusOut);
      pop.removeEventListener("keydown", onKeyDown);
      panel.removeEventListener("transitionend", onTransitionEnd);
      els.list.removeEventListener("scroll", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.removeEventListener("resize", dismiss);
      if (mounted) {
        pop.hidePopover();
        pop.hidden = true;
      } else pop.remove();
    } };
    pop.showPopover();
    pop.addEventListener("keydown", onKeyDown);
    panel.addEventListener("transitionend", onTransitionEnd);
    wrap.addEventListener("focusout", onFocusOut);
    els.list.addEventListener("scroll", position, { passive: true });
    window.visualViewport?.addEventListener("resize", position, { passive: true });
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

  function markerControl(anno) {
    var wrap = document.createElement("span");
    wrap.className = "aipm-anno__dotwrap";
    var dot = document.createElement("button");
    dot.type = "button";
    dot.className = "aipm-anno__dot";
    dot.dataset.action = "recolor";
    dot.innerHTML = ICON.marker;
    dot.title = "画法与颜色";
    dot.setAttribute("aria-label", dot.title);
    dot.setAttribute("aria-expanded", "false");
    dot.addEventListener("click", function (e) {
      e.stopPropagation();
      togglePop(wrap, anno);
    });
    wrap.appendChild(dot);
    return wrap;
  }

  function syncPalette(root, style, color) {
    root.querySelectorAll("button").forEach(function (button) {
      var isStyle = !!button.dataset.style;
      var active = isStyle ? button.dataset.style === style : button.dataset.color === color;
      button.classList.toggle("is-active", active);
      button.setAttribute(isStyle ? "aria-pressed" : "aria-current", String(active));
    });
  }

  /** 草稿可以在同一个浮层连续调整画法和颜色，保存后才写入批注。 */
  function togglePop(wrapEl, anno) {
    var same = openPop !== null && openPop.wrap === wrapEl;
    closePop();
    var trigger = wrapEl.querySelector("button");
    if (same) {
      trigger.focus({ preventScroll: true });
      return;
    }
    var pop = document.createElement("div");
    pop.className = "aipm-anno__pop";
    pop.setAttribute("role", "group");
    pop.setAttribute("aria-label", "批注外观");
    pop.innerHTML = popRow("样式", styleHtml()) + popRow("颜色", swatchHtml());
    syncPalette(pop, anno ? styleOf(anno) : activeStyle, anno ? markColor(anno) : activeColor);
    var dismiss = showCardPopover(wrapEl, trigger, pop, !!anno);
    pop.addEventListener("click", function (e) {
      var button = e.target.closest("button");
      if (!button) return;
      e.stopPropagation();
      var style = button.dataset.style;
      var color = button.dataset.color;
      if (anno) {
        dismiss();
        if (style && style !== styleOf(anno)) patchAnnotation(anno, { style: style });
        if (color && color !== markColor(anno)) patchAnnotation(anno, { color: color });
      } else if (!uncertainDraft()) {
        if (style) {
          activeStyle = style;
          store.setPrefs({ lastStyle: style });
        } else {
          activeColor = color;
          store.setLastColor(color);
        }
        syncComposer();
      }
    });
    pop.querySelector(".is-active").focus({ preventScroll: true });
  }

  /** 画法和颜色按行切换，其余菜单按选项顺序导航。 */
  function menuKeys(e, list, close) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    var row = e.target.closest(".aipm-anno__pop-row");
    if (row && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      list.querySelector(".aipm-anno__pop-row:not(:focus-within) .is-active").focus();
      return;
    }
    var next = row ? "ArrowRight" : "ArrowDown";
    var prev = row ? "ArrowLeft" : "ArrowUp";
    if (![next, prev, "Home", "End"].includes(e.key)) return;
    var options = Array.from((row || list).querySelectorAll("button:not(:disabled)"));
    if (!options.length) return;
    e.preventDefault();
    var index = options.indexOf(document.activeElement);
    if (e.key === "Home") index = 0;
    else if (e.key === "End") index = options.length - 1;
    else index = (index + (e.key === next ? 1 : -1) + options.length) % options.length;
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

  /* 批注和评论共用回复列表。每条一级回复管理整组讨论。 */
  var REPLY_PREVIEW = 3;
  var REPLY_ROWS_MAX = 20;
  var REPLY_PAGE = 20;
  var replyView = {};

  function replyViewOf(annoId) {
    var v = replyView[annoId];
    if (!v) {
      v = { page: 1, closed: {}, rows: {} };
      replyView[annoId] = v;
    }
    return v;
  }

  /** 按发表顺序归入一级回复所在的讨论。直接回复对象已删除时，另起一组。 */
  function replyThreads(replies) {
    var threads = [];
    var byId = new Map();
    var ordered = replies.slice().sort(function (a, b) {
      return tsMs(a.createdAt) - tsMs(b.createdAt);
    });
    ordered.forEach(function (reply) {
      var parent = byId.get(reply.parentId);
      var thread = parent ? parent.thread : { root: reply, index: threads.length, replies: [] };
      if (parent) thread.replies.push(reply);
      else threads.push(thread);
      byId.set(reply.id, { reply: reply, thread: thread, position: thread.replies.length });
    });
    return { threads: threads, byId: byId };
  }

  /** 成功写入后，按新回复的实际位置展开对话并翻页。 */
  function openReplyTarget(anno, replyId) {
    var view = replyViewOf(anno.id);
    view.folded = false;
    view.revealId = replyId;
  }

  function jumpToReply(target) {
    target.focus({ preventScroll: true });
    target.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
    });
    target.classList.add("is-flash");
    setTimeout(function () {
      target.classList.remove("is-flash");
    }, 900);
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

  /** @ 只用于定位当前卡片里的直接父回复，正文保持原样。 */
  function replyBody(reply, parent) {
    var p = document.createElement("p");
    p.className = "aipm-anno__reply-body";
    if (parent) {
      var at = document.createElement("button");
      at.type = "button";
      at.className = "aipm-anno__reply-at";
      at.textContent = "@" + loginOf(displayAuthor(parent.author));
      at.title = "查看原回复";
      at.setAttribute("aria-label", "查看 " + at.textContent + " 的原回复");
      at.addEventListener("click", function () {
        var box = at.closest(".aipm-anno__replies");
        jumpToReply(box.querySelector('[data-reply-id="' + CSS.escape(parent.id) + '"]'));
      });
      p.append(at, " ");
    }
    p.appendChild(document.createTextNode(reply.body));
    return p;
  }

  function moreButton(className, label, onClick) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = className;
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  /** 批注卡默认收起回复，评论卡默认展开。卡片和每组讨论独立保存开合状态。 */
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
        moreButton("aipm-anno__replies-fold", "展开 " + replies.length + " 条回复", function () {
          card.folded = false;
          render();
        })
      );
      return wrap;
    }
    if (replies.length > 0) {
      var box = document.createElement("div");
      box.className = "aipm-anno__replies";
      var groups = replyThreads(replies);
      var byId = groups.byId;
      var view = replyViewOf(anno.id);
      var saved = byId.get(view.revealId);
      if (saved) {
        var rootId = saved.thread.root.id;
        view.page = Math.max(view.page, Math.floor(saved.thread.index / REPLY_PAGE) + 1);
        delete view.closed[rootId];
        view.rows[rootId] = Math.max(view.rows[rootId] || REPLY_PREVIEW, saved.position);
        delete view.revealId;
      }

      /* 写回复时保持目标可见。取消编辑后恢复原来的开合状态。 */
      var editor = byId.get(replyParent);
      var page = view.page;
      if (editor) page = Math.max(page, Math.floor(editor.thread.index / REPLY_PAGE) + 1);
      var shownThreads = groups.threads.slice(0, page * REPLY_PAGE);

      /* 要翻页才看得全的时候,先报一句总数 —— 「还有多少条没看见」是这一页唯一
         说不清的事。总共没几条时它就是废话,不挂。 */
      if (replies.length > REPLY_PREVIEW) {
        var count = document.createElement("div");
        count.className = "aipm-anno__replies-count";
        count.textContent = "共 " + replies.length + " 条回复";
        box.appendChild(count);
      }

      function appendReply(reply, parent) {
        var line = document.createElement("div");
        line.className = "aipm-anno__reply";
        line.setAttribute("data-reply-id", reply.id);
        line.tabIndex = -1;
        line.appendChild(replyHead(anno, reply));
        line.appendChild(replyBody(reply, parent));
        box.appendChild(line);
        return line;
      }

      shownThreads.forEach(function (thread) {
        var id = thread.root.id;
        var line = appendReply(thread.root, null);
        var total = thread.replies.length;
        if (!total) return;

        var editing = editor && editor.thread === thread && editor.position > 0;
        var expanded = !view.closed[id] || !!editing;
        var limit = view.rows[id] || REPLY_PREVIEW;
        if (editing) limit = Math.max(limit, editor.position);
        var label = (expanded ? "收起 " : "展开 ") + total + " 条回复";
        var toggle = moreButton("aipm-anno__reply-more", label, function () {
          view.closed[id] = expanded;
          if (!expanded) view.rows[id] = Math.max(limit, REPLY_ROWS_MAX);
          render();
          var selector = '[data-anno-id="' + CSS.escape(anno.id) + '"] [data-reply-id="' +
            CSS.escape(id) + '"] > .aipm-anno__reply-more';
          els.list.querySelector(selector).focus({ preventScroll: true });
        });
        toggle.setAttribute("aria-expanded", String(expanded));
        toggle.insertAdjacentHTML("beforeend", ICON.chevron);
        if (editing) {
          toggle.disabled = true;
          toggle.title = "正在回复这组讨论";
        }
        line.appendChild(toggle);
        if (!expanded) return;

        thread.replies.slice(0, limit).forEach(function (reply) {
          appendReply(reply, byId.get(reply.parentId).reply);
        });
        if (total > limit) {
          box.appendChild(
            moreButton("aipm-anno__replies-more", "查看更多回复（剩余 " + (total - limit) + " 条）", function () {
              view.rows[id] = limit + REPLY_ROWS_MAX;
              render();
              var next = thread.replies[limit];
              els.list.querySelector('[data-anno-id="' + CSS.escape(anno.id) +
                '"] [data-reply-id="' + CSS.escape(next.id) + '"]').focus();
            })
          );
        }
      });

      /* 顶层回复翻页。放在最后 —— 它是整段回复的下一页,不是某一个楼层的。 */
      var restThreads = groups.threads.length - shownThreads.length;
      if (restThreads > 0) {
        box.appendChild(
          moreButton("aipm-anno__replies-more", "展开更多回复(" + restThreads + " 条)", function () {
            view.page = page + 1;
            render();
          })
        );
      }
      /* 摊开之后要留一条回去的路 —— 否则「收起」就成了单向门:点开一次,这条
         从此一直摊着,「全部折叠」也就无从收起单张卡。 */
      if (cardFold) {
        box.appendChild(
          moreButton("aipm-anno__replies-fold", "收起全部回复", function () {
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

  /** 批注和评论共用点赞和操作菜单。 */
  function itemActions(anno) {
    var acts = document.createElement("div");
    acts.className = "aipm-anno__item-actions";
    acts.appendChild(likeButton(anno));
    if (isPageComment(anno)) acts.appendChild(cardReplyButton(anno));
    acts.appendChild(headTools(anno));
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

  /** 评论直接显示回复操作，批注通过菜单回复。 */
  function cardReplyButton(anno) {
    var allowed = canReply(anno);
    var button = iconButton(ICON.reply, allowed ? "回复" : "登录后回复",
      allowed ? "reply" : "reply-login", function () {
        if (allowed) startReply(anno);
        else auth.loginForDraft(draftForLogin());
      });
    if (isPageComment(anno)) {
      button.classList.add("aipm-anno__direct-reply");
      button.append("回复");
    }
    return button;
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
      if (!isPageComment(anno)) tools.appendChild(cardReplyButton(anno));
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

  /** 评论按作者、正文、互动操作和回复排列。 */
  function renderCommentItem(anno) {
    /* 编辑就在原位置进行:轮到这条时直接把卡片换成编辑态,而不是另起一张。 */
    if (editorDraft && editorDraft.kind === "edit" && editorDraft.annoId === anno.id) {
      var editing = materializeEditor();
      if (editing) return editing;
    }

    var wrap = document.createElement("article");
    wrap.className = "aipm-anno__comment" + (isLocal(anno) ? " rr-block" : "");
    wrap.setAttribute("data-anno-id", anno.id);
    wrap.setAttribute("data-mine", canEdit(anno) ? "true" : "false");
    wrap.appendChild(commentHead(anno));

    var bodyText = escapeText(anno.body);
    if (bodyText) {
      var body = document.createElement("p");
      body.className = "aipm-anno__cbody";
      body.textContent = bodyText;
      wrap.appendChild(body);
    }

    var actions = itemActions(anno);
    if (anno.createdAt) {
      var time = document.createElement("time");
      time.className = "aipm-anno__ctime";
      time.dateTime = anno.createdAt;
      time.title = absTime(anno.createdAt);
      time.textContent = relTime(anno.createdAt);
      actions.prepend(time);
    }
    wrap.appendChild(actions);
    var box = repliesBox(anno, { cardFold: true });
    if (box) wrap.appendChild(box);
    appendReplyEditor(wrap, anno);
    return wrap;
  }

  function annotationByline(anno) {
    var author = displayAuthor(anno.author);
    var smart = anno.origin === "smart";
    var byline = document.createElement("div");
    byline.className = "aipm-anno__byline";
    var who = nameOf(author, "aipm-anno__iname");
    if (smart) who.textContent = who.textContent.replace(/deepseek/gi, "ds");
    byline.append(smart ? smartAvatar() : avatarOf(author), who);
    return byline;
  }

  function renderItem(anno, isOrphan) {
    /* 编辑就在原位置进行:轮到这条时直接把卡片换成编辑态,而不是另起一张。 */
    if (editorDraft && editorDraft.kind === "edit" && editorDraft.annoId === anno.id) {
      var editing = materializeEditor();
      if (editing) return editing;
    }

    var color = markColor(anno);
    var wrap = document.createElement("article");
    wrap.className = "aipm-anno__item" + (isLocal(anno) ? " rr-block" : "");
    wrap.setAttribute("data-anno-id", anno.id);
    wrap.setAttribute("data-color", color);
    wrap.setAttribute("data-style", styleOf(anno));

    wrap.appendChild(annotationByline(anno));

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
      var context = positions.get(anno.id)?.context;
      if (context?.before) q.appendChild(quoteSurrounding(context.before));
      q.appendChild(quoteInk(styleOf(anno), shownQuote(quoteText)));
      if (context?.after) q.appendChild(quoteSurrounding(context.after));
      wrap.appendChild(q);
    }

    var bodyText = escapeText(anno.body);
    if (bodyText) {
      var body = document.createElement("p");
      body.className = "aipm-anno__item-body";
      body.textContent = bodyText;
      wrap.appendChild(body);
    }

    if (isOrphan) {
      var notice = document.createElement("div");
      notice.className = "aipm-anno__orphan";
      notice.textContent = "未定位";
      notice.appendChild(actionButton("重新锚定", "reanchor", function () {
        reanchor(anno);
      }));
      wrap.appendChild(notice);
    }

    var footer = document.createElement("footer");
    footer.className = "aipm-anno__footer";
    var meta = document.createElement("div");
    meta.className = "aipm-anno__meta";
    meta.appendChild(visChip(anno));
    if (anno.createdAt) {
      var time = document.createElement("time");
      time.className = "aipm-anno__ctime";
      time.dateTime = anno.createdAt;
      time.title = absTime(anno.createdAt);
      time.textContent = relTime(anno.createdAt);
      meta.appendChild(time);
    }
    var acts = itemActions(anno);
    if (canEdit(anno)) acts.prepend(markerControl(anno));
    footer.append(meta, acts);
    wrap.appendChild(footer);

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

  /** 短引文补充同一句中的原文。正文已变化时只显示保存的选区。 */
  function quoteContext(anno, range) {
    var quote = quoteOf(anno);
    if (!quote || quote.length > 10 || range.toString() !== quote) return null;
    var block = range.endContainer.parentElement.closest(BLOCK_SELECTOR);
    if (!block) return null;
    var nodes = collectTextNodes(block);
    var end = offsetOf(nodes, range.endContainer, range.endOffset);
    var start = end - quote.length;
    if (start < 0) return null;
    var text = nodes.map(function (node) { return node.nodeValue; }).join("");
    var sentence = sentences.segment(text).containing(start);
    if (end > sentence.index + sentence.segment.length) return null;
    var line = sentence.segment.trimEnd();
    start -= sentence.index;
    end -= sentence.index;
    var width = 22;
    var from = Math.max(0, Math.min(start - Math.floor((width - quote.length) / 2), line.length - width));
    var to = Math.min(line.length, from + width);
    if (line.length - to <= 3) {
      to = line.length;
      from = Math.max(0, to - width);
    }
    // 省略处优先在标点停顿，其次使用完整词语。
    var tokens = words.segment(line);
    if (from) {
      var pause = line.slice(from, Math.min(from + 5, start)).search(/[，、：；]/);
      var first = tokens.containing(from);
      if (pause >= 0) from += pause + 1;
      else if (first.index < from) from = Math.min(start, first.index + first.segment.length);
    }
    if (to < line.length) {
      var last = tokens.containing(to);
      to = Math.max(end, last.index);
    }
    var before = line.slice(from, start).trimStart();
    var after = line.slice(end, to).trimEnd();
    return {
      before: (from ? "…" : "") + before,
      after: to < line.length ? after.replace(/[，、：；]$/, "") + "…" : after
    };
  }

  function quoteSurrounding(text) {
    var span = document.createElement("span");
    span.className = "aipm-anno__quote-context";
    // 左侧容器从左端省略，原文中的标点和英文仍按原顺序显示。
    var content = document.createElement("bdi");
    content.dir = "ltr";
    content.textContent = text;
    span.appendChild(content);
    return span;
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
    if (document.querySelector("[data-aipm-account]")) return null;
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
    var marked = !!pendingSelection.highlight;
    drawButton.setAttribute("aria-pressed", String(marked));
    drawButton.lastChild.nodeValue = marked ? "删除划线" : "划线";
    syncPalette(palette, activeStyle, activeColor);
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
    var quote = range.toString();
    var selectors = computeSelectors(range);
    var existing = selectedHighlight(range, selectors, quote);
    pendingSelection = { range: range, selectors: selectors, quote: quote,
      highlight: existing ? Promise.resolve(existing.id) : null };
    if (existing) {
      activeColor = existing.color;
      activeStyle = styleOf(existing);
    }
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
    if (existing) setPalette(true, false);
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

  /** 绘制之前清除浏览器选区，工具条通过记录 id 管理后续操作。 */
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
    var selection = window.getSelection();
    if (pendingSelection && pendingSelection.highlight && selection && selection.isCollapsed) return;
    hideToolbar();
    if (locked() || !selection || selection.isCollapsed) return;
    selectionChanged = true;
    scheduleToolbar();
  });

  document.addEventListener("pointerdown", function (e) {
    if (!e.isPrimary || e.button !== 0 || toolbar.contains(e.target)) return;
    hideToolbar();
    if (!contentRoot().contains(e.target)) return;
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
    if (e.target === drawButton && pendingSelection?.highlight && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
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
    if (e.target.closest("button") && !e.target.closest(".aipm-anno__composer")) e.preventDefault();
  });
  toolbar.addEventListener("click", function (e) {
    if (!pendingSelection) return;
    if (drawButton.contains(e.target)) {
      quickHighlight();
      return;
    }
    if (e.target.closest(".aipm-anno__tb-cancel")) {
      hideToolbar();
      clearSelection();
      return;
    }
    var style = e.target.closest(".aipm-anno__tb-style");
    if (style) {
      if (activeStyle === style.dataset.style) return;
      activeStyle = style.getAttribute("data-style");
      store.setPrefs({ lastStyle: activeStyle });
      updateHighlight({ style: activeStyle });
      return;
    }
    var swatch = e.target.closest(".aipm-anno__swatch");
    if (swatch) {
      if (activeColor === swatch.dataset.color) return;
      activeColor = swatch.getAttribute("data-color");
      store.setLastColor(activeColor);
      updateHighlight({ color: activeColor });
      return;
    }
    if (e.target.closest(".aipm-anno__tb-annotate")) {
      if (pendingSelection.highlight) editHighlight(pendingSelection);
      else startCreate();
      return;
    }
    if (e.target.closest(".aipm-anno__tb-ask")) {
      askAboutSelection();
    }
  });

  /* 整页评论框独立于列表，只有当前编辑中的表单会绑定到 els。 */
  var DRAFT_ID = "__draft__";

  function mountEditor(nodes) {
    els.composer = nodes.form;
    els.draft = nodes.card || null;
    els.marker = nodes.marker || null;
    els.ink = nodes.ink || null;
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
    els.composer = els.draft = els.marker = els.ink = null;
    els.visbtn = els.vislist = null;
    els.input = els.hint = els.cancel = els.save = null;
  }

  /** 把当前编辑器物化成 DOM 并挂上事件。由 render() 调用,每轮至多一次。 */
  function materializeEditor() {
    if (editorDraft === null) return null;
    var nodes;
    if (editorDraft.kind === "reply") nodes = buildReplyEditor(editorDraft);
    else nodes = buildEditor(editorDraft, isCommentDraft());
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

  /** 本人进入用户中心，其他作者按数字 ID 查看本篇的公开互动。 */
  function profileUrl(author) {
    var id = author?.githubId;
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    if (auth.isLoggedIn() && auth.user()?.githubId === id) return "/account/#profile";
    return "/account/#user/" + id + pagePath();
  }

  function authorNode(author, tag, className, url = profileUrl(author)) {
    var node = document.createElement(url ? "a" : tag);
    node.className = className;
    if (url) {
      node.href = url;
      node.title = url === "/account/#profile" ? "进入我的用户中心" : "查看 " + loginOf(author) + " 的公开主页";
      node.rel = "noopener";
      node.addEventListener("click", function () {
        if (editorDraft?.body?.trim() || commentBox?.input.value.trim()) node.target = "_blank";
        else node.removeAttribute("target");
      });
    }
    return node;
  }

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

  /** 当前用户的作者信息。 */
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

  /** 作者头像和用户名使用同一站内入口。 */
  function avatarOf(author, url) {
    var login = loginOf(author);
    var wrap = authorNode(author, "span", "aipm-anno__cavatar", url);
    if (wrap.title) wrap.setAttribute("aria-label", wrap.title);
    var fallback = function () {
      wrap.textContent = initialOf(login);
      wrap.classList.add("is-letter");
    };
    if (author && author.avatarUrl) {
      var img = document.createElement("img");
      img.dataset.aipmNoChart = "";
      img.setAttribute("data-mermaid-zoom-ready", "");
      img.alt = "";
      img.loading = "lazy";
      // GitHub 头像走的是第三方域,被墙 / 限流时别在顶栏留一块空白
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () {
        if (img.parentNode) img.parentNode.removeChild(img);
        fallback();
      });
      img.src = author.avatarUrl;
      wrap.appendChild(img);
    } else if (login === "本机" && !profileUrl(author)) {
      wrap.classList.add("is-icon");
      wrap.innerHTML = ICON.person;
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

  /** 未登录时，本机评论合并作者和可见范围入口。 */
  function commentHead(anno) {
    var head = document.createElement("div");
    head.className = "aipm-anno__chead";
    var author = displayAuthor(anno.author);
    head.appendChild(avatarOf(author));
    var who = document.createElement("span");
    who.className = "aipm-anno__cwho";
    head.appendChild(who);
    if (isLocal(anno) && (!author || (!author.githubId && author.login === "本机"))) {
      who.appendChild(visChip(anno, true));
    } else {
      who.appendChild(nameOf(author, "aipm-anno__cname"));
      head.appendChild(visChip(anno));
    }
    return head;
  }

  /** 卡片共用范围图标，可编辑的记录附带菜单箭头。 */
  function visChip(anno, showLabel) {
    var v = visOptionOf(anno.visibility);
    var editable = canEdit(anno);
    var chip = document.createElement(editable ? "button" : "span");
    chip.className = "aipm-anno__vischip is-" + v.id;
    chip.title = "可见范围：" + v.label;
    chip.setAttribute("aria-label", chip.title);
    chip.innerHTML = v.icon + (showLabel ? "<span>" + v.label + "</span>" : "") +
      (editable ? ICON.chevron : "");
    if (!editable) {
      chip.setAttribute("role", "img");
      return chip;
    }
    var wrap = document.createElement("span");
    wrap.className = "aipm-anno__viswrap";
    chip.type = "button";
    chip.setAttribute("data-action", "visibility");
    chip.setAttribute("aria-haspopup", "listbox");
    chip.setAttribute("aria-expanded", "false");
    chip.addEventListener("click", function (e) {
      e.stopPropagation();
      toggleVisPop(wrap, chip, anno);
    });
    wrap.appendChild(chip);
    return wrap;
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
    btn.innerHTML = '<span class="aipm-anno__visicon"></span><span class="aipm-anno__vislabel"></span>' + ICON.chevron;
    root.appendChild(btn);
    var list = document.createElement("div");
    list.className = "aipm-anno__vislist";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "可见范围");
    list.hidden = true;
    list.innerHTML = visOptionsHtml();
    root.appendChild(list);
    return { root: root, btn: btn, list: list };
  }

  /** 批注与评论共用编辑卡，只有批注显示引文和画法。 */
  function buildEditor(opts, comment) {
    var form = document.createElement("form");
    form.className = "aipm-anno__composer";
    form.setAttribute("data-editor", comment ? "comment" : opts.kind);
    form.setAttribute("aria-label", (opts.kind === "edit" ? "编辑" : "新建") + (comment ? "评论" : "批注"));
    form.noValidate = true;

    var card = document.createElement("div");
    card.className = "aipm-anno__draft";
    form.appendChild(card);

    var ink = null;
    if (!comment && opts.quote) {
      var quote = document.createElement("blockquote");
      quote.className = "aipm-anno__quote";
      ink = quoteInk(activeStyle, shownQuote(opts.quote));
      quote.appendChild(ink);
      card.appendChild(quote);
    }

    var input = document.createElement("textarea");
    input.className = "aipm-anno__input";
    if (comment) input.classList.add("aipm-anno__input--comment");
    input.rows = 2;
    input.setAttribute("aria-label", comment ? (opts.kind === "edit" ? "编辑评论正文" : "评论正文") : "批注正文");
    input.placeholder = comment ? "写下你的评论…" : "写下批注（可留空）…";
    input.value = opts.body || "";
    input.addEventListener("input", function () {
      opts.body = input.value;
      if (input.value.trim() && input.hasAttribute("aria-invalid")) {
        input.removeAttribute("aria-invalid");
        setHint("");
      }
    });
    card.appendChild(input);

    var hint = document.createElement("div");
    hint.className = "aipm-anno__hint";
    hint.setAttribute("role", "status");
    hint.setAttribute("aria-live", "polite");
    hint.hidden = true;
    card.appendChild(hint);

    var actions = document.createElement("div");
    actions.className = "aipm-anno__actions";
    var vis = buildVisPicker();
    actions.appendChild(vis.root);
    var marker = null;
    if (!comment) {
      var control = markerControl(null);
      marker = control.querySelector("button");
      actions.appendChild(control);
    }

    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "aipm-anno__cancel";
    cancel.textContent = "取消";
    actions.appendChild(cancel);

    var save = document.createElement("button");
    save.type = "submit";
    save.className = "aipm-anno__save";
    save.textContent = comment && opts.kind === "create" ? "发布" : "保存";
    actions.appendChild(save);
    card.appendChild(actions);

    return {
      form: form, card: card, marker: marker, ink: ink,
      input: input, hint: hint, actions: actions, cancel: cancel, save: save,
      visbtn: vis.btn, vislist: vis.list
    };
  }

  /** 挂事件。编辑器每次重建都要重新挂,所以直接绑在新建出来的节点上。 */
  function wireEditor(nodes) {
    nodes.form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (busy || els.composer !== nodes.form) return;
      submitEditor();
    });
    nodes.cancel.addEventListener("click", function () {
      if (nodes === commentBox) collapseComment();
      else closeEditor();
    });
    if (!nodes.visbtn) return;
    nodes.visbtn.addEventListener("click", function () {
      if (uncertainDraft()) return;
      var expanded = !nodes.vislist.hidden;
      closePop();
      if (expanded) {
        nodes.visbtn.focus({ preventScroll: true });
        return;
      }
      showCardPopover(nodes.visbtn.parentNode, nodes.visbtn, nodes.vislist, false);
      nodes.vislist.querySelector('[aria-selected="true"]').focus({ preventScroll: true });
    });
    nodes.vislist.addEventListener("click", function (e) {
      if (uncertainDraft()) return;
      var b = e.target.closest("button[data-vis]");
      if (!b) return;
      var vis = b.getAttribute("data-vis");
      /* 先记下这次选择,登录往返的草稿才带得上它。 */
      if (editorDraft.kind === "edit" || editorDraft.page) editorDraft.visibility = vis;
      if (editorDraft.kind !== "edit") activeVis = vis;
      closePop();
      if ((vis === "public" || vis === "private") && !(auth && auth.isLoggedIn())) {
        if (nodes === commentBox) {
          syncComposer();
          nodes.input.focus();
          return;
        }
        if (auth) auth.loginForDraft(draftForLogin());
        return;
      }
      syncComposer();
      nodes.visbtn.focus({ preventScroll: true });
    });
  }

  /* ---- 三种进入方式 ---- */

  /** 划词之后落在「批注」列表里 —— 在「评论」视图里划的词也一样。 */
  function showInAnnotations() {
    passage = null;
    if (editorDraft?.page && editorDraft.kind === "create") editorDraft = null;
    if (panelMode !== "comments") return;
    panelMode = "annotations";
    syncMode();
  }

  function startCreate() {
    if (!pendingSelection) return;
    composerSelection = {
      selectors: pendingSelection.selectors,
      quote: pendingSelection.quote
    };
    /* 在「评论」视图里划词加批注:先把视图切回「批注」。否则这条新建的批注落在
       一个只列整页评论的列表里 —— 卡片会被筛掉,用户看到的就是「点了没反应」。 */
    showInAnnotations();
    beginEditor({ kind: "create", quote: composerSelection.quote });
  }

  /** 工具栏只允许直接删除本人没有笔记、回复的手动划线。 */
  function editableHighlight(id) {
    var anno = annoById(id);
    if (!anno || anno.page !== pagePath() || !canEdit(anno) || isShadow(anno) ||
        anno.origin === "smart" || anno.body || repliesOf(anno) || isPageComment(anno)) return null;
    return anno;
  }

  function selectedHighlight(range, selectors, quote) {
    var position = selectors.find(function (s) { return s.type === "TextPositionSelector"; });
    var marks = contentRoot().querySelectorAll('mark.aipm-anno-mark[tabindex="0"]');
    for (var i = 0; i < marks.length; i++) {
      if (!range.intersectsNode(marks[i])) continue;
      var id = marks[i].dataset.annoId;
      var pos = positions.get(id);
      if (position && (!pos || pos.start !== position.start || pos.end !== position.end)) continue;
      if (!position && !range.isPointInRange(marks[i].firstChild, 0)) continue;
      var anno = editableHighlight(id);
      if (anno && quoteOf(anno) === quote) return anno;
    }
    return null;
  }

  function quickHighlight() {
    var selection = pendingSelection;
    clearSelection();
    if (selection.highlight) {
      hideToolbar();
      selection.highlight.then(function (id) {
        var anno = editableHighlight(id);
        if (anno) removeAnnotation(anno);
      });
      return;
    }
    showInAnnotations();
    var visibility = defaultVisibility();
    var requestId;
    if (visibility !== "local") {
      requestId = store.uid();
      /* 服务端确认前先在原文显示本次划线。 */
      markRange(selection.range, {
        id: requestId, visibility: visibility, author: meAuthor(), color: activeColor, style: activeStyle
      }, collectTextNodes(contentRoot())).forEach(function (mark) {
        mark.setAttribute("aria-busy", "true");
        mark.tabIndex = -1;
      });
    }
    selection.highlight = submitAnnotation(selection.selectors, "", visibility, false,
      activeColor, activeStyle, requestId).then(function (result) {
      if (result.ok) return result.id;
      if (selection === pendingSelection) hideToolbar();
      if (visibility !== "local" && currentPage === pagePath()) {
        applyAll();
        syncGroupVisibility();
      }
      return null;
    });
    syncToolbar();
    setPalette(true, false);
  }

  /** 创建、连续修改和删除共用同一条记录，按点击顺序提交。 */
  function updateHighlight(patch) {
    var selection = pendingSelection;
    clearSelection();
    syncToolbar();
    selection.highlight = selection.highlight.then(async function (id) {
      var anno = editableHighlight(id);
      if (!anno) return null;
      var ok = await patchAnnotation(anno, patch);
      if (!ok && selection === pendingSelection) hideToolbar();
      return id;
    });
  }

  async function editHighlight(selection) {
    var anno = editableHighlight(await selection.highlight);
    if (selection !== pendingSelection || !anno) return;
    clearSelection();
    showInAnnotations();
    startEdit(anno);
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
            quote: pendingSelection.quote,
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

  function resetCommentBox() {
    if (!commentBox) return;
    var old = commentBox;
    commentBox = null;
    if (editorDraft === old.draft) {
      editorDraft = null;
      unmountEditor();
    }
    old.form.remove();
  }

  function collapseComment() {
    if (!commentBox || editorDraft !== commentBox.draft || busy || uncertainDraft()) return;
    var box = commentBox;
    if (openPop && box.form.contains(openPop.trigger)) closePop();
    var restoreFocus = box.form.contains(document.activeElement);
    editorDraft = null;
    unmountEditor();
    if (!box.input.value.trim() && !box.draft.requestId) {
      box.input.value = box.draft.body = "";
    }
    syncCommentBox();
    openPop?.position();
    if (restoreFocus) box.form.focus({ preventScroll: true });
  }

  function startPageComment(box) {
    if (box !== commentBox || editorDraft === box.draft) return;
    if (busy || restoringDraft || editorDraft) {
      els.input?.focus();
      return;
    }
    var stored = store.peekDraft();
    if (stored && (!resumableManualDraft(stored) || (stored.resultUnknown && stored.page === pagePath()))) {
      box.input.blur();
      maybeRestoreDraft();
      return;
    }
    closePop();
    hideToolbar();
    composerSelection = null;
    editorDraft = box.draft;
    if (!editorDraft.visibility) editorDraft.visibility = defaultVisibility();
    if (mode === "sheet") setSnap("expanded", false);
    syncCommentBox();
  }

  function buildCommentBox(draft) {
    var box = buildEditor(draft, true);
    box.draft = draft;
    box.form.classList.add("aipm-anno__publish", "rr-block");
    box.form.tabIndex = -1;
    box.form.setAttribute("aria-label", "发表评论");
    box.cancel.textContent = "收起";
    box.input.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");
    box.input.addEventListener("focus", function () { startPageComment(box); });
    box.input.addEventListener("input", function () {
      box.save.disabled = busy || !box.input.value.trim();
    });
    box.form.addEventListener("keydown", function (event) {
      if (event.isComposing || event.keyCode === 229 || editorDraft !== draft) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (busy || uncertainDraft()) box.input.blur();
        else collapseComment();
      } else if (event.target === box.input && event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        if (!box.save.disabled) box.form.requestSubmit(box.save);
      }
    });
    box.form.addEventListener("focusout", function (event) {
      if (box.form.contains(event.relatedTarget)) return;
      requestAnimationFrame(function () {
        if (box === commentBox && !box.input.value.trim() && !box.form.contains(document.activeElement) &&
            !box.form.matches(":active") && !box.draft.requestId) collapseComment();
      });
    });
    wireEditor(box);
    return box;
  }

  function syncCommentBox() {
    if (panelMode !== "comments") {
      commentBox?.form.remove();
      return;
    }
    var active = editorDraft?.kind === "create" && editorDraft.page === true;
    var saved = store.peekDraft();
    if (saved && saved.page === pagePath() && !resumableManualDraft(saved)) {
      resetCommentBox();
      return;
    }
    if (active && commentBox && commentBox.draft !== editorDraft) resetCommentBox();
    if (!commentBox) {
      var draft = active ? editorDraft : { kind: "create", page: true, body: "", annoId: null };
      commentBox = buildCommentBox(draft);
    }
    var box = commentBox;
    var me = meAuthor();
    var identity = JSON.stringify([me.githubId, me.login, me.avatarUrl]);
    if (box.identity !== identity) {
      box.form.querySelector(".aipm-anno__cavatar")?.remove();
      box.form.prepend(avatarOf(me, "/account/#profile"));
      box.identity = identity;
    }
    if (!box.form.isConnected) panel.insertBefore(box.form, els.list);
    box.form.dataset.expanded = String(active);
    box.input.rows = active ? 3 : 1;
    if (active) {
      box.form.dataset.editor = "comment";
      if (!box.actions.isConnected) box.card.append(box.hint, box.actions);
      mountEditor(box);
      box.save.disabled = busy || !box.input.value.trim();
    } else {
      box.form.removeAttribute("data-editor");
      box.hint.remove();
      box.actions.remove();
      box.input.disabled = !!editorDraft || busy;
      box.input.placeholder = editorDraft ? "请先完成当前" + (editorDraft.kind === "reply" ? "回复" : "编辑") : "写下你的评论…";
      box.input.scrollTop = box.input.scrollLeft = 0;
    }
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
    if (busy || restoringDraft) return;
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
    revealPanel();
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

  function closeEditor(savedId) {
    if (uncertainDraft()) {
      setHint("写入结果未知,请保持原内容及可见范围重试。");
      return;
    }
    var publishing = editorDraft === commentBox?.draft;
    if (publishing) resetCommentBox();
    editorDraft = null;
    composerSelection = null;
    unmountEditor();
    render();
    if (publishing && open && savedId) {
      var saved = els.list.querySelector('[data-anno-id="' + CSS.escape(savedId) + '"]');
      if (saved) {
        saved.tabIndex = -1;
        saved.focus({ preventScroll: true });
        saved.scrollIntoView({ block: "nearest", behavior: "instant" });
        saved.classList.add("is-flash");
        setTimeout(function () { saved.classList.remove("is-flash"); }, 900);
      }
    }
  }

  /** 同步引文预览和操作栏，保留输入内容与光标位置。 */
  function syncComposer() {
    syncAccountButton();
    if (!els.draft) return;
    var pending = !!uncertainDraft();
    if (els.marker) {
      els.draft.setAttribute("data-color", activeColor);
      if (els.ink) els.ink.dataset.style = activeStyle;
      els.marker.disabled = pending;
      if (openPop && openPop.trigger === els.marker) {
        syncPalette(openPop.node, activeStyle, activeColor);
      }
    }
    var vis = defaultVisibility();
    var option = visOptionOf(vis);
    if (els.composer === commentBox?.form && !busy) {
      var needsLogin = vis !== "local" && (!auth.isLoggedIn() || unsentPageComment(store.peekDraft(), editorDraft));
      els.save.textContent = pending ? "查询结果" : needsLogin ? "登录后发布" : "发布";
      els.save.title = pending ? "查询原请求结果" : option.hint + " · Ctrl / ⌘ + Enter";
    }
    els.visbtn.querySelector(".aipm-anno__visicon").innerHTML = option.icon;
    els.visbtn.querySelector(".aipm-anno__vislabel").textContent = option.label;
    els.visbtn.setAttribute("aria-label", "可见范围：" + option.label);
    VIS_OPTIONS.forEach(function (v) {
      els.visbtn.classList.toggle("is-" + v.id, v.id === vis);
    });
    if (vis === "local") els.composer.classList.add("rr-block");
    els.visbtn.disabled = pending || busy;
    els.input.readOnly = pending || busy;
    els.cancel.disabled = pending || busy;
    els.vislist.querySelectorAll("button[data-vis]").forEach(function (button) {
      button.disabled = pending;
      button.classList.toggle("is-active", button.dataset.vis === vis);
      button.setAttribute("aria-selected", String(button.dataset.vis === vis));
    });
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
    els.siteAdmin.hidden = !auth?.isAdmin();
    if (me) {
      els.account.setAttribute("aria-controls", els.acct.id);
      els.account.setAttribute("aria-expanded", String(!els.acct.hidden));
    }
    if (!me) {
      closeAccount();
      els.account.removeAttribute("aria-controls");
      els.account.removeAttribute("aria-expanded");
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
    if (commentBox && commentBox.form !== els.composer) commentBox.input.disabled = v || !!editorDraft;
    if (!els.save) return;
    var publishing = els.composer === commentBox?.form;
    els.save.disabled = v || (publishing && !els.input.value.trim());
    if (publishing) {
      var locked = v || !!uncertainDraft();
      els.input.readOnly = els.visbtn.disabled = els.cancel.disabled = locked;
    }
    if (v) {
      if (!els.save.hasAttribute("data-label")) {
        els.save.setAttribute("data-label", els.save.textContent);
      }
      els.save.textContent = "处理中…";
      return;
    }
    els.save.textContent = els.save.getAttribute("data-label") || (publishing ? "发布" : "保存");
    els.save.removeAttribute("data-label");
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
    var resumeComment = unsentPageComment(storedDraft, editorDraft);
    if (storedDraft && storedDraft.identity === null &&
        editorDraft.requestId === storedDraft.requestId && !resumeComment) {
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

    if (isCommentDraft() && !body) {
      els.input.setAttribute("aria-invalid", "true");
      setHint("评论不能是空的。");
      els.input.focus();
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
    if (isPage && visibility !== "local" && (!auth.isLoggedIn() || resumeComment)) {
      auth.loginForDraft(draftForLogin());
      return;
    }
    if (!isPage && selectors.length === 0) {
      setHint("先在正文里选中一段话,或者把标题切到「评论」对整页说话。");
      return;
    }
    if (visibility === "local") {
      setBusy(true);
      submitAnnotation(selectors, body, visibility, isPage)
        .then(function (result) {
          setBusy(false);
          if (result.ok) {
            var savedDraft = store.peekDraft();
            if (savedDraft && editorDraft && savedDraft.page === pagePath() &&
                savedDraft.requestId === editorDraft.requestId) clearMatchingDraft(savedDraft);
            closeEditor(result.id);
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
      selectors, body, visibility, isPage, draft.color, draft.style, draft.requestId
    ).then(function (result) {
      setBusy(false);
      if (result.ok) {
        clearMatchingDraft(draft);
        if (editorDraft && editorDraft.requestId === draft.requestId) closeEditor(result.id);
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
      openReplyTarget(anno, reply.id);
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
        var saved = res.body.annotation.replies;
        openReplyTarget(anno, saved[saved.length - 1].id);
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
  function submitAnnotation(selectors, body, visibility, pageScope, color, style, requestId) {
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
        title: pageTitle(),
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
        return Promise.resolve({ ok: false, code: "write_failed" });
      }
      revealVisibility(pageScope ? "comments" : "annotations", visibility);
      refreshLocal();
      return Promise.resolve({ ok: true, id: anno.id });
    }

    if (!auth || !auth.token()) {
      setHint("登录已过期,请重新登录。");
      return Promise.resolve({ ok: false, code: "write_failed" });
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
          return { ok: false, code: "write_failed" };
        }
        if (res.outcome !== "succeeded") {
          setHint(serverFailText("保存失败", res));
          return { ok: false, code: res.outcome === "unknown" ? "unknown" : "write_failed" };
        }
        revealVisibility(pageScope ? "comments" : "annotations", visibility);
        invalidate();
        return ensureAnnotationsLoaded().then(function () {
          return { ok: true, id: res.body.annotation.id };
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
      title: pageTitle(),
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
  var smartAccount = currentSmartOwner();
  var smartSelection;
  var attemptedAuto = null;
  var cooldownUntil = 0;
  var smartInFlight = null;
  var pendingSmart = null;
  /* 条子当前说的是哪一页。instant 导航只换内容容器,面板与条子都留在原地 ——
     不记这一笔,换页后条子会继续挂上一页的回执(用户验收意见:「通知不会随着
     页面切换而切换」)。 */
  var smartbarPage = null;
  /* 用户亲手关掉条子的那一页。换页时条子要跟着换(见 syncSmartbar),但**用户
     自己关掉的**不能再自作主张弹回来 —— 这两件事都表现为「条子不见了」,得分开记。 */
  var smartbarDismissed = null;

  function currentSmartOwner() {
    return auth.user()?.githubId ?? null;
  }

  /** 块编号只依赖正文顺序，同一块中可以选择多个独立片段。 */
  function extractBlocks(live) {
    var root = contentRoot();
    if (location.pathname === "/account/" || document.querySelector("[data-aipm-account]")) return [];
    var nodes = root.querySelectorAll(BLOCK_SELECTOR);
    var out = [];
    var seq = 0;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.closest(".aipm-anno, .aipm-chat, .md-nav, nav, .md-sidebar")) continue;
      // 只取叶子块:含子块时交给子块,避免同一段文字被判两次
      if (el.querySelector(BLOCK_SELECTOR)) continue;
      var id = "b" + seq++;
      /* 页脚那一段(「发现错误?想一起完善?…本页面的全部内容在…协议下提供」,
         partials/comments.html)是主题模板文字,不是页面正文 —— 站内正文索引按
         page.content 建,里面没有它,送去判分只会被服务端按「不属于该页」退掉。
         判断放在编号之后,理由与上面那条一样:id↔段落的映射不随这次改动漂移,
         否则别人缓存里的建议会落到错的段落上。 */
      if (el.closest(".page-copyright")) continue;
      var text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      var offset = 0;
      while (offset < text.length) {
        var end = Math.min(text.length, offset + MAX_BLOCK_CHARS);
        if (end < text.length) {
          var boundary = sentences.segment(text).containing(end - 1);
          if (boundary.index > offset) end = boundary.index;
          else if (/^[\uDC00-\uDFFF]$/.test(text[end])) end--;
        }
        var block = { id: offset ? id + "_" + offset : id, text: text.slice(offset, end) };
        if (live) {
          block.element = el;
          block.offset = offset;
        }
        out.push(block);
        offset = end;
      }
    }
    return out;
  }

  async function requestSmartBatches(blocks, options, revision) {
    var combined;
    var index = 0;
    while (index < blocks.length) {
      var start = index;
      var size = 0;
      while (index < blocks.length && index - start < MAX_BLOCKS &&
             size + blocks[index].text.length <= MAX_BLOCK_TOTAL_CHARS) {
        size += blocks[index++].text.length;
      }
      if (smartRevision !== revision) return null;
      options.body.blocks = blocks.slice(start, index);
      var result = await store.request("/api/highlight/suggest", options);
      if (!result.ok) return result;
      if (!Array.isArray(result.body?.suggestions) || !result.body.suggestions.every(validFragment) ||
          !Array.isArray(result.body.degraded) || !result.body.degraded.every(d => typeof d?.reason === "string")) {
        return { ok: false, status: 502, body: { message: "服务未返回有效的原文片段。" } };
      }
      if (!combined) combined = result;
      else {
        combined.body.suggestions = combined.body.suggestions.concat(result.body.suggestions);
        combined.body.degraded = combined.body.degraded.concat(result.body.degraded);
        combined.body.cached = !!(combined.body.cached && result.body.cached);
        if (result.body.model) combined.body.model = result.body.model;
      }
    }
    return combined;
  }

  function completeSuggestions(payload) {
    return payload.degraded.every(item => Object.hasOwn(DELIBERATE_SKIP, item.reason.split(":")[0]));
  }

  /** 个人模型的完整引文只在当前标签页复用，切换密度无需重复付费。 */
  async function requestSmartQuotes(blocks, options, revision, config) {
    if (!config.personal) return requestSmartBatches(blocks, options, revision);
    var key = JSON.stringify(["quote-v6", config.modelFingerprint, options.body.page, config.contentDigest]);
    var previous = JSON.parse(sessionStorage.getItem("aipm-ai-quotes"));
    var response;
    if (!options.body.refresh && previous?.key === key) {
      response = { ok: true, status: 200, body: { ...previous.body, cached: true } };
    } else {
      if (previous?.key === key) sessionStorage.removeItem("aipm-ai-quotes");
      options.body.density = "detailed";
      response = await requestSmartBatches(blocks, options, revision);
      if (!response?.ok || smartConfig(true)?.modelFingerprint !== config.modelFingerprint) return response;
      if (completeSuggestions(response.body)) {
        sessionStorage.setItem("aipm-ai-quotes", JSON.stringify({ key, body: response.body }));
      }
    }
    var minimum = { sparse: 3, balanced: 2, detailed: 1 }[config.density];
    response.body.suggestions = response.body.suggestions.filter(item => item.importance >= minimum);
    return response;
  }

  function highlightSettings() {
    var options = window.AipmAI.request("highlight");
    return {
      headers: options.headers,
      personal: options.personal,
      modelFingerprint: options.fingerprint,
      density: options.density
    };
  }

  function smartConfig(auto) {
    try {
      return highlightSettings();
    } catch (err) {
      if (!auto) setSmartbar(err.message, "warn");
      return null;
    }
  }

  function checkSmartCache(page, config) {
    if (suggestCache[page]?.fingerprint !== config.fingerprint) delete suggestCache[page];
  }

  /** 同一次访问只自动尝试一次。读者手动请求时可以重试，管理员可以重新生成。 */
  async function smartHighlight(opts) {
    if (!smartVisible()) return;
    var refresh = !!(opts && opts.refresh);
    var auto = !!(opts && opts.auto);
    var page = pagePath();
    var revision = smartRevision;
    if (!auto) {
      revealPanel();
      clearSelection();
      if (mode === "sheet") setSnap("expanded", false);
    }
    if (smartInFlight !== null) {
      if (smartInFlight.revision === revision) {
        if (auto) return;
        if (!refresh || !smartInFlight.auto) {
          smartInFlight.manual = true;
          setSmartbar("正在分析这篇文章…", "busy");
          return;
        }
      }
      if (auto && pendingSmart) return;
      pendingSmart = { page: page, revision: revision, opts: opts };
      if (!auto) setSmartbar("正在等待上一项高亮请求完成…", "busy");
      return;
    }
    if (!window.AipmAI.ready() || window.__aipmIntegrityReady !== true) {
      if (!auto) setSmartbar("正在读取模型设置…", "busy");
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
    var config = smartConfig(auto);
    if (!config) return;
    var blocks = extractBlocks();
    if (blocks.length === 0) {
      if (auto) return;
      setSmartbar("这一页没有可判定的正文。", "warn");
      return;
    }
    var title = pageTitle();
    var palette = store.PALETTE.map(function (p) {
      return { id: p.id, label: p.label, when: p.when };
    });
    var job = { revision: revision, auto: auto, manual: !auto };
    smartInFlight = job;
    function current() {
      return pagePath() === page && smartRevision === revision && smartVisible();
    }
    function say(text, kind) {
      if (job.manual && current()) setSmartbar(text, kind);
    }
    try {
      config.contentDigest = await store.smartContentDigest(title, palette, blocks);
      if (!current()) return;
      config.fingerprint = JSON.stringify(["quote-v6", config.modelFingerprint, config.density, config.contentDigest]);
      checkSmartCache(page, config);
      if ((auto && !job.manual || opts?.ifNeeded) && store.smartDone(page, config.fingerprint)) {
        if (job.manual) setSmartbar("", "");
        return;
      }
      if (!refresh && suggestCache[page]) {
        applySmart(withLiveBlocks(suggestCache[page]));
        return;
      }
      if (auto && attemptedAuto === config.fingerprint && !job.manual) return;
      attemptedAuto = config.fingerprint;
      if (refresh) delete suggestCache[page];
      say(refresh ? "正在重新生成高亮…" : "正在分析这篇文章…", "busy");
      var res = await requestSmartQuotes(blocks, {
        method: "POST",
        headers: config.headers,
        token: refresh ? auth.token() : null,
        body: {
          page: page,
          title: title,
          palette: palette,
          density: config.density,
          judge: "auto",
          refresh: refresh
        }
      }, revision, config);
      if (!res) return;
      var selected = smartConfig(true);
      if (selected?.modelFingerprint !== config.modelFingerprint || selected.density !== config.density) return;
      if (res.ok) {
        res.body.blocks = blocks;
        res.body.fingerprint = config.fingerprint;
        if (completeSuggestions(res.body)) suggestCache[page] = res.body;
        if (!current() || pendingSmart?.opts?.refresh) return;
        if (auto && !job.manual && store.smartDone(page, config.fingerprint)) return;
        applySmart(withLiveBlocks(res.body), { refreshed: refresh });
        return;
      }
      if (!current()) return;
      if (res.status === 503 && res.body && res.body.error === "highlight_not_configured") {
        say("站点尚未设置高亮模型，批注功能不受影响。", "warn");
        return;
      }
      if (res.status === 429 || res.status === 503) {
        var retry = Number(res.headers?.get("retry-after"));
        cooldownUntil = Date.now() + (retry > 0 ? retry * 1000 : 30000);
      }
      say(res.body?.message || (res.status === 0 ? "无法连接高亮服务，请检查网络。" : "智能高亮失败，请重试。"), "warn");
    } catch (error) {
      if (error.name !== "QuotaExceededError") throw error;
      say("当前标签页的存储空间不足，无法保存个人模型的引文。", "warn");
    } finally {
      smartInFlight = null;
      drainPendingSmart();
    }
  }

  function drainPendingSmart() {
    var pending = pendingSmart;
    pendingSmart = null;
    if (pending === null) return;
    if (pagePath() !== pending.page || smartRevision !== pending.revision || !smartVisible()) return;
    smartHighlight(pending.opts);
  }

  /** 根据站点设置自动获取当前页面的建议，保留已经处理过的页面状态。 */
  function autoSmart() {
    if (!smartVisible()) return;
    if (document.documentElement.dataset.autoSmart !== "on") return;
    if (window.__aipmIntegrityReady !== true || !window.AipmAI.ready()) return;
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
    if (source === "llm") return "语言模型";
    return "规则";
  }

  /** 显示实际生成建议的模型名称。 */
  function judgeLabel(payload) {
    return payload.model ? String(payload.model) : sourceLabel(payload.judge);
  }

  /** 仅复用编号和正文都一致的内容。 */
  function withLiveBlocks(payload) {
    var live = extractBlocks(true);
    var current = live.length === payload.blocks.length && live.every(function (b, index) {
      return b.id === payload.blocks[index].id && b.text === payload.blocks[index].text;
    });
    return Object.assign({}, payload, { blocks: current ? live : [], stale: !current });
  }

  function smartAnnos() {
    return store.localList(pagePath()).filter(anno => store.generatedSmart(anno) && annotationVisible(anno));
  }

  function validFragment(s) {
    return s && typeof s.id === "string" && typeof s.quote === "string" &&
      s.quote.trim().length > 0 && s.quote === s.quote.trim() &&
      typeof s.prefix === "string" && typeof s.suffix === "string";
  }

  /** 用规范化的前后文唯一定位，再还原 DOM 中的空白和跨节点范围。 */
  function locateFragment(block, s) {
    if (!block || !validFragment(s) || block.text === s.quote) return null;
    var at = -1;
    for (var i = block.text.indexOf(s.quote); i >= 0; i = block.text.indexOf(s.quote, i + 1)) {
      var after = i + s.quote.length;
      if (s.prefix ? !block.text.slice(0, i).endsWith(s.prefix) : i !== 0) continue;
      if (s.suffix ? !block.text.startsWith(s.suffix, after) : after !== block.text.length) continue;
      if (at >= 0) return null;
      at = i;
    }
    if (at < 0) return null;
    at += block.offset;
    var nodes = collectTextNodes(block.element);
    var text = nodes.map(function (node) { return node.nodeValue; }).join("");
    var normalized = 0;
    var start;
    var end;
    var limit = at + s.quote.length;
    for (var run of text.matchAll(/\S+/g)) {
      var next = normalized + run[0].length;
      if (at >= normalized && at < next) start = run.index + at - normalized;
      if (limit > normalized && limit <= next) {
        end = run.index + limit - normalized;
        break;
      }
      normalized = next + 1;
    }
    if (start === undefined || end === undefined) return null;
    var range = rangeFromOffsets(nodes, start, end);
    if (!range || range.toString().replace(/\s+/g, " ") !== s.quote) return null;
    var key = JSON.stringify([s.id, s.quote, s.prefix, s.suffix]);
    var anchor = { id: s.id, quote: s.quote, prefix: s.prefix, suffix: s.suffix, key: key };
    return { anchor: anchor, range: range, start: start, end: end, color: s.color };
  }

  function freshSuggestions(payload) {
    var byId = new Map(payload.blocks.map(function (b) { return [b.id, b]; }));
    var excluded = store.smartExclusions(pagePath());
    var replacing = new Set(smartAnnos().map(function (a) { return a.id; }));
    var occupied = new Map();
    var selected = new Set();
    var fresh = [];
    payload.suggestions.forEach(function (s) {
      var block = byId.get(s.id);
      var fragment = locateFragment(block, s);
      if (!fragment || excluded.has(fragment.anchor.key) || selected.has(s.quote)) return;
      var spans = occupied.get(s.id) || [];
      if (spans.some(function (span) {
        return span.start < fragment.end && fragment.start < span.end;
      })) return;
      var offset = 0;
      for (var node of collectTextNodes(block.element)) {
        if (offset >= fragment.end) break;
        offset += node.length;
        if (offset <= fragment.start) continue;
        var mark = node.parentElement.closest("mark.aipm-anno-mark");
        if (mark && !replacing.has(mark.dataset.annoId)) return;
      }
      spans.push(fragment);
      selected.add(s.quote);
      occupied.set(s.id, spans);
      fresh.push(fragment);
    });
    return fresh;
  }

  /** 服务端 degraded 的理由 → 人话。未知理由按「服务暂时不可用」兜底(宁可多说)。 */
  var REASON_TEXT = {
    not_in_page: "不属于本页正文",
    no_answer: "服务没给这一段结论",
    budget_exhausted: "今日预算已用完",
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
    below_threshold: 1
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
    var fresh = applied.length ? [] : freshSuggestions(payload);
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
        ? "没有可添加的片段"
        : "当前密度没有合适片段";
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
      note.textContent = missTotal + " 段没能判定，可重新点击智能批注";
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

  function applySmart(payload, opts) {
    if (!smartVisible()) return;
    var page = pagePath();
    payload = withLiveBlocks(payload);
    if (payload.stale) {
      delete suggestCache[page];
      setSmartbar("正文已更新，请重新生成。", "warn");
      return;
    }
    var now = new Date().toISOString();
    var who = judgeLabel(payload);
    var records = freshSuggestions(payload).map(function (s) {
      return {
        id: store.uid(),
        page: page,
        visibility: "local",
        color: s.color || store.DEFAULT_COLOR,
        body: "",
        origin: "smart",
        smartOwner: currentSmartOwner(),
        smartAnchor: s.anchor,
        author: { githubId: 0, login: who },
        target: { selectors: computeSelectors(s.range) },
        replies: [],
        createdAt: now,
        updatedAt: now
      };
    });
    try {
      store.replaceSmart(page, records);
      if (completeSuggestions(payload)) store.markSmartDone(page, payload.fingerprint);
      else store.markSmartIncomplete(page);
    } catch (err) {
      refreshLocal();
      setSmartbar(err.message, "warn");
      return;
    }
    refreshLocal();
    renderSuggestions(payload, page, opts);
  }

  /** 用户已修改的批注保留，撤销状态独立于模型选择。 */
  function revertSmart(payload) {
    store.replaceSmart(pagePath(), []);
    store.markSmartDone(pagePath(), payload.fingerprint, true);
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

  /** 手机进入评论视图时，同时展示输入框和讨论。 */
  function initialSnap() {
    if (editorDraft) return "expanded";
    if (panelMode !== "comments") return "peek";
    return metrics().half < 265 ? "expanded" : "half";
  }

  function togglePanelMode() {
    if (busy || restoringDraft) return;
    if (uncertainDraft()) {
      setHint("请先查询当前提交结果。");
      return;
    }
    passage = null;
    panelMode = panelMode === "comments" ? "annotations" : "comments";
    editorDraft = null;
    composerSelection = null;
    syncMode();
    render();
    els.list.scrollTop = 0;
    if (mode === "sheet" && snap === "peek" && panelMode === "comments") setSnap(initialSnap());
  }

  /** 同步标题文字、切换提示与当前模式。 */
  function syncMode() {
    var isComments = panelMode === "comments";
    panel.dataset.view = panelMode;
    var label = isComments ? "评论" : "批注";
    var hint = modeSwitchHint();
    els.titleLabel.textContent = label;
    panel.setAttribute("aria-label", isComments ? "文章评论" : "网页批注");
    els.filter.setAttribute("aria-label", "筛选" + label);
    els.title.title = hint;
    els.title.setAttribute("aria-label", hint);
    els.title.setAttribute("aria-pressed", isComments ? "true" : "false");
  }

  els.title.addEventListener("click", togglePanelMode);

  els.smart.addEventListener("click", smartAnnotationAction);
  els.filter.addEventListener("change", function () {
    filters[panelMode] = els.filter.value;
    if (panelMode === "annotations") applyAll();
    render();
    els.list.scrollTop = 0;
  });
  els.allPassages.addEventListener("click", function () {
    passage = null;
    render();
    els.list.scrollTop = 0;
    els.filter.focus({ preventScroll: true });
  });

  /* 账号按钮提供登录与账号管理入口。 */
  function closeAccount() {
    els.acct.hidden = true;
    if (els.account.hasAttribute("aria-controls")) els.account.setAttribute("aria-expanded", "false");
  }

  function openAccount() {
    if (auth && auth.isLoggedIn()) {
      if (!els.acct.hidden) return closeAccount();
      if (mode === "sheet") setSnap("expanded", false);
      els.acct.hidden = false;
      els.account.setAttribute("aria-expanded", "true");
      els.acct.querySelector("a").focus({ preventScroll: true });
      return;
    }
    if (auth) auth.loginForDraft(draftForLogin());
  }
  els.account.addEventListener("click", openAccount);
  els.acct.addEventListener("click", function (event) {
    if (event.target.closest("a")) closePanel();
  });
  function closeOutsideAccount(event) {
    if (!els.acct.hidden && !els.acct.contains(event.target) && !els.account.contains(event.target)) closeAccount();
  }
  document.addEventListener("pointerdown", closeOutsideAccount);
  document.addEventListener("focusin", closeOutsideAccount);
  els.logout.addEventListener("click", function () {
    if (!auth) return;
    closeAccount();
    auth.logout();
  });

  /* 点在别处:收起可见范围菜单与卡片上的浮层。这些都是附在卡片上的小浮层,
     没有自己的遮罩,靠这一处统一收。 */
  document.addEventListener("mousedown", function (e) {
    if (!e.target || !e.target.closest) return;
    if (openPop !== null && !openPop.wrap.contains(e.target)) closePop();
  });

  /**
   * 未登录的人选了「公开 / 私有」→ 引导登录。跳转是一次完整的页面加载,所以
   * 手上这份草稿必须存进 localStorage 才能扛过 OAuth 整轮往返。
   */
  function draftForLogin() {
    var current = store.peekDraft();
    if (current && !resumableManualDraft(current)) return null;
    var paused = panelMode === "comments" && !editorDraft && commentBox?.input.value.trim();
    var draft = paused ? commentBox.draft : editorDraft;
    if (current && current.page === pagePath() && current.sendState === "unsent") {
      if (unsentPageComment(current, draft) && draft.body.trim()) {
        return Object.assign({}, current, { body: draft.body, visibility: draft.visibility });
      }
      return current;
    }
    if (editorDraft?.page && !editorDraft.body.trim()) return null;
    if (!paused && editorDraft === null && composerSelection === null && pendingSelection === null) {
      return null;
    }
    var pageComment = !!paused || isCommentDraft();
    var locked = pageComment ? null :
      composerSelection !== null
        ? composerSelection
        : pendingSelection !== null
          ? { selectors: pendingSelection.selectors, quote: pendingSelection.quote }
          : null;
    var editing = draft && draft.kind === "edit";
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
      body: paused ? commentBox.input.value : els.input ? els.input.value : "",
      visibility: editing || pageComment ? draft.visibility : activeVis === "private" ? "private" : "public",
      /* 正在编辑/回复哪一条:登录回来后要接着编那一条,不能当成新建 ——
         当成新建的话,草稿里没有选区,用户回来只会撞上「先在正文里选中一段话」。 */
      resumeKind: editorDraft ? editorDraft.kind : "create",
      resumeId: editorDraft ? editorDraft.annoId : null,
      scope: pageComment ? "page" : null,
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
        current.requestId
      ).then(function (result) {
        restoringDraft = false;
        setBusy(false);
        if (result.ok) {
          clearMatchingDraft(current);
          if (editorDraft && editorDraft.requestId === current.requestId) closeEditor(result.id);
          flash("已写入：" + visOptionOf(current.visibility).label, "success");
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
      visibility: resumeKind === "edit" || draft.scope === "page" ? draft.visibility : null,
      requestId: draft.requestId,
      page: draft.scope === "page" && resumeKind === "create",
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
      if (unsentPageComment(draft, editorDraft) && draft.visibility === "local") return;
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
    revealVisibility("annotations", "local");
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

  /** 同一句有多条批注时，共用正文中已经绘制的标记。 */
  function passageAnchor(anno) {
    var mark = document.querySelector('mark.aipm-anno-mark[data-anno-id="' + CSS.escape(anno.id) + '"]');
    if (mark) return mark;
    var range = resolved[anno.id];
    if (!range) return null;
    var pos = positions.get(anno.id);
    if (pos) {
      var shared = rangeFromOffsets(collectTextNodes(contentRoot()), pos.start, pos.end);
      var marks = contentRoot().querySelectorAll("mark.aipm-anno-mark");
      for (var i = 0; i < marks.length; i++) {
        if (shared && shared.intersectsNode(marks[i])) return marks[i];
      }
    }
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

  function proposalRange(proposal) {
    if (proposal.page !== pagePath() || document.querySelector("[data-aipm-account]")) return null;
    if (typeof proposal.quote !== 'string' || !proposal.quote.trim() ||
        (proposal.prefix !== undefined && typeof proposal.prefix !== 'string') ||
        (proposal.suffix !== undefined && typeof proposal.suffix !== 'string')) return null;
    return findByQuote(collectTextNodes(contentRoot()), {
      exact: proposal.quote, prefix: proposal.prefix, suffix: proposal.suffix
    }, true);
  }

  function jumpToQuote(proposal) {
    var range = proposalRange(proposal);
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

  window.__aipmAnno = Object.freeze({
    jumpToQuote: jumpToQuote,
    canLocateQuote: function (proposal) { return proposalRange(proposal) !== null; }
  });

  function jumpToPassage(anno) {
    var target = passageAnchor(anno);
    if (!target) {
      flash("这条批注没能在正文里定位到位置,跳不过去。", "warn");
      return;
    }
    if (mode === "sheet" && snap !== "peek") setSnap("peek");
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    var fragments = Array.from(document.querySelectorAll('mark.aipm-anno-mark[data-anno-id="' + CSS.escape(anno.id) + '"]'));
    if (!fragments.length) {
      var pos = positions.get(anno.id);
      var shared = pos && rangeFromOffsets(collectTextNodes(contentRoot()), pos.start, pos.end);
      if (shared) {
        flashPassage([], [shared]);
        return;
      }
      fragments = [target];
    }
    flashPassage(fragments);
  }

  function openFromAccount(page) {
    var key = "aipm-open-annotation";
    var saved = sessionStorage.getItem(key);
    if (!saved) return;
    var target = JSON.parse(saved);
    if (target.page !== page || target.expiresAt < Date.now()) {
      sessionStorage.removeItem(key);
      return;
    }
    var anno = annoById(target.id);
    if (!anno) return;
    sessionStorage.removeItem(key);
    requestAnimationFrame(function () {
      if (pagePath() !== page || !annoById(anno.id) || editorDraft) return;
      if (!isPageComment(anno) && !target.replyId) {
        jumpToPassage(anno);
        return;
      }
      passage = null;
      panelMode = isPageComment(anno) ? "comments" : "annotations";
      if (target.replyId) openReplyTarget(anno, target.replyId);
      syncMode();
      if (panels) panels.claim("annotation");
      else openPanel();
      if (mode === "sheet") setSnap("expanded", false);
      render();
      var item = els.list.querySelector('[data-anno-id="' + CSS.escape(anno.id) + '"]');
      if (item) {
        var reply = target.replyId && item.querySelector('[data-reply-id="' + CSS.escape(target.replyId) + '"]');
        if (reply) return jumpToReply(reply);
        item.scrollIntoView({ block: "center" });
        item.classList.add("is-flash");
        setTimeout(function () { item.classList.remove("is-flash"); }, 900);
      }
    });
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

  /** 在点击位置所在的正文块内分句，相同文字出现在其他位置时独立讨论。 */
  function sentenceAt(mark, event) {
    var id = mark.getAttribute("data-anno-id");
    var block = mark.closest(BLOCK_SELECTOR) || mark.parentElement;
    var nodes = collectTextNodes(block);
    var base = offsetOf(collectTextNodes(contentRoot()), nodes[0], 0);
    var text = nodes.map(function (node) { return node.nodeValue; }).join("");
    var caret = event.type === "click" && document.caretPositionFromPoint
      ? document.caretPositionFromPoint(event.clientX, event.clientY) : null;
    var index = caret && mark.contains(caret.offsetNode) && caret.offsetNode.nodeType === 3
      ? Math.min(caret.offsetOffset, mark.firstChild.length - 1) : 0;
    var at = offsetOf(nodes, mark.firstChild, index);
    var sentence = sentences.segment(text).containing(at);
    var start = base + sentence.index;
    return { id: id, start: start, end: start + sentence.segment.length };
  }

  function openPassage(e) {
    var mark = e.target.closest && e.target.closest("mark.aipm-anno-mark");
    if (!mark || mark.tabIndex < 0 || editorDraft) return;
    if (e.type === "keydown") {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
    } else if (!window.getSelection().isCollapsed) return;
    showInAnnotations();
    passage = sentenceAt(mark, e);
    var id = passage.id;
    if (!open && panels) panels.claim("annotation");
    else if (!open) openPanel();
    else render();
    var item = els.list.querySelector('[data-anno-id="' + id + '"]');
    if (item) {
      item.scrollIntoView({ block: "center", behavior: "smooth" });
      item.classList.add("is-flash");
      setTimeout(function () {
        item.classList.remove("is-flash");
      }, 900);
    }
  }
  document.addEventListener("click", openPassage);
  document.addEventListener("keydown", openPassage);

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
      if (!els.acct.hidden) {
        closeAccount();
        els.account.focus({ preventScroll: true });
        return;
      }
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
    if (panelMode === "annotations" && /^[1-5]$/.test(e.key) && !uncertainDraft()) {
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
      'button:not([disabled]):not([hidden]), select:not([disabled]), textarea, input:not([type="hidden"]), a[href], [tabindex]:not([tabindex="-1"])'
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

  function resetSmartQueue() {
    smartRevision++;
    pendingSmart = null;
    attemptedAuto = null;
  }

  function onPageChange() {
    var page = pagePath();
    if (editorPage !== page) {
      closePop();
      closeLoginConsent();
      resetCommentBox();
      unmountEditor();
      editorDraft = composerSelection = null;
      editorPage = page;
      publicList = privateList = localList = [];
      els.list.replaceChildren();
      els.list.scrollTop = 0;
      activeVis = null;
    }
    filters = { annotations: "all", comments: "all" };
    passage = null;
    manualSmartPage = null;
    resetSmartQueue();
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
    resetSmartQueue();
    refreshLocal();
    syncSmartbar();
    autoSmart();
  });

  function waitingForSmartSettings() {
    return manualSmartPage === pagePath() && !els.smartbar.hidden &&
      els.smartbar.dataset.kind === "busy" && !smartInFlight;
  }

  function resumeSmart() {
    if (waitingForSmartSettings()) {
      smartHighlight({ refresh: auth.isAdmin() });
    } else autoSmart();
  }

  window.addEventListener("aipm-integrity-change", resumeSmart);
  window.addEventListener("aipm-ai-catalog", resumeSmart);
  window.addEventListener("aipm-ai-change", function (event) {
    if (!["highlight", "all"].includes(event.detail?.feature)) return;
    var account = currentSmartOwner();
    var config = smartConfig(true);
    var selection = JSON.stringify([account, config?.modelFingerprint, config?.density]);
    if (smartSelection === selection) return;
    smartSelection = selection;
    if (account !== smartAccount) {
      smartAccount = account;
      manualSmartPage = null;
      if (!document.querySelector("[data-aipm-account]")) refreshLocal();
    }
    var waiting = waitingForSmartSettings();
    resetSmartQueue();
    suggestCache = {};
    cooldownUntil = 0;
    setSmartbar("", "");
    if (waiting) smartHighlight({ refresh: auth.isAdmin() });
    else if (manualSmartPage === pagePath()) smartHighlight({ ifNeeded: true });
    else autoSmart();
  });

  window.addEventListener("pageshow", function (event) {
    if (event.persisted) onPageChange();
  });

  if (typeof document$ !== "undefined" && document$.subscribe) {
    document$.subscribe(onPageChange);
  } else {
    mountEntry();
    editorPage = pagePath();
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
    syncKeyboard();
  };
  function syncKeyboard() {
    var viewport = window.visualViewport;
    if (mode !== "sheet" || !viewport || !open) {
      panel.style.bottom = "";
      return;
    }
    var covered = Math.round(window.innerHeight - viewport.height - viewport.offsetTop);
    panel.style.bottom = covered > 120 ? covered + "px" : "";
    if (covered > 120 && snap !== "expanded" && panel.contains(document.activeElement)) {
      setSnap("expanded", false);
    }
    applyMetrics();
  }
  window.visualViewport?.addEventListener("resize", syncKeyboard, { passive: true });
  window.visualViewport?.addEventListener("scroll", syncKeyboard, { passive: true });
  window.addEventListener("resize", onViewportChange, { passive: true });
  window.addEventListener("orientationchange", onViewportChange, { passive: true });
  MQ_DOCK.addEventListener("change", onViewportChange);
  MQ_SHEET.addEventListener("change", onViewportChange);
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      /* 动画期间列表每帧都在变高变矮,这个回调于是每帧来一次;此时量出来的 peek
         没有任何新信息,却要在动画中间强制一次布局。等吸附落定再对一次账
         (见 markSnapping 的收尾),中间这些直接跳过。 */
      if (panel.classList.contains("is-dragging")) return;
      if (panel.classList.contains("is-snapping")) return;
      if (open) applyMetrics();
    }).observe(els.list);
  }

  function syncLocalAuthor() {
    if (window.__aipmIntegrityReady === true && auth.isLoggedIn() &&
        store.refreshLocalAuthor(auth.user())) refreshLocal();
  }

  window.addEventListener("aipm-integrity-change", syncLocalAuthor);

  if (auth) {
    var accountToken;
    auth.ready().then(function () {
      accountToken = auth.token();
      syncLocalAuthor();
      syncComposer();
      if (auth.isLoggedIn()) invalidate();
      ensureAnnotationsLoaded();
    });
    auth.onChange(function () {
      if (accountToken !== undefined && accountToken !== auth.token()) {
        accountToken = auth.token();
        resetCommentBox();
        unmountEditor();
        editorDraft = composerSelection = null;
        activeVis = null;
        privateList = [];
        publicList = [];
        invalidate();
        if (!document.querySelector("[data-aipm-account]")) {
          refreshLocal();
          ensureAnnotationsLoaded();
        }
      }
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
