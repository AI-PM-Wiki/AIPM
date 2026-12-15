(function () {
  'use strict';

  let sequence = 0;
  let mermaidReady;
  function loadMermaid() {
    if (window.mermaid?.render) return Promise.resolve(window.mermaid);
    if (!mermaidReady) mermaidReady = new Promise((resolve, reject) => {
      const src = document.querySelector('meta[name="mermaid-script"]').content;
      const existing = Array.from(document.scripts).find(item => item.src === new URL(src, document.baseURI).href);
      const script = existing || document.createElement('script');
      const ready = () => window.mermaid?.render
        ? resolve(window.mermaid) : reject(new Error('Mermaid unavailable'));
      script.addEventListener('load', ready, { once: true });
      script.addEventListener('error', () => {
        script.remove();
        reject(new Error('Mermaid unavailable'));
      }, { once: true });
      if (!existing) {
        script.src = src;
        document.head.append(script);
      }
    }).catch(error => { mermaidReady = undefined; throw error; });
    return mermaidReady;
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, action) {
    const node = element('button', 'aipm-summary__button', text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  const ICON = {
    spark: '<path d="m12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3L12 3Z"/><path d="M20 2v4m-2-2h4"/>',
    brief: '<path d="M4 5h16M4 12h16M4 19h10"/>',
    globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
    map: '<rect x="3" y="9" width="5" height="6" rx="1"/><rect x="16" y="3" width="5" height="6" rx="1"/><rect x="16" y="15" width="5" height="6" rx="1"/><path d="M8 12h4m4-6h-4v12h4"/>',
    reading: '<path d="M5 4h14v16H5zM9 8h6M9 12h6M9 16h3"/>',
    expandPoints: '<path d="M4 4h16M4 8h10M7 12v6h5m5-5v8m-4-4h8"/>',
    collapsePoints: '<path d="M4 4h16M4 8h10M7 12v6h5m1-1h8"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    fullscreen: '<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',
    fit: '<rect x="9" y="7" width="6" height="10" rx="1"/><path d="M2 4v16m20-16v16M2 12h5m-2-2 2 2-2 2m17-2h-5m2-2-2 2 2 2"/>',
    chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-1 2V11.5a8.5 8.5 0 0 1 17 0Z"/><path d="M7 10h9M7 14h6"/>',
    arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  };

  function icon(name) {
    const holder = element('span', 'aipm-summary__icon');
    holder.setAttribute('aria-hidden', 'true');
    holder.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + ICON[name] + '</svg>';
    return holder;
  }

  function iconButton(name, label, action) {
    const node = button('', action);
    node.classList.add('aipm-summary__icon-button');
    node.setAttribute('aria-label', label);
    node.title = label;
    node.append(icon(name));
    return node;
  }

  function isSummary(data) {
    const string = value => typeof value === 'string';
    const strings = (value, min = 1) => Array.isArray(value) && value.length >= min && value.length <= 5 && value.every(string);
    return !!data && data.version === 1 && string(data.page) && data.page.startsWith('/') &&
      !data.page.startsWith('//') && !/[?#\\]/.test(data.page) && string(data.title) &&
      /^[a-f0-9]{64}$/.test(data.revision) && string(data.generatedAt) && string(data.model) &&
      (data.viewModels === undefined || (data.viewModels && typeof data.viewModels === 'object' &&
        !Array.isArray(data.viewModels) && Object.entries(data.viewModels).every(([key, model]) =>
          ['brief', 'reading', 'mindmap'].includes(key) && string(model) && model.trim().length > 0))) &&
      Array.isArray(data.mindmap?.branches) && data.mindmap.branches.length > 0 &&
      data.mindmap.branches.length <= 32 && data.mindmap.branches.every(branch => branch &&
        string(branch.label) && string(branch.anchor) && strings(branch.points)) &&
      string(data.reading?.overview) && Array.isArray(data.reading.sections) &&
      data.reading.sections.length > 0 && data.reading.sections.length <= 48 &&
      data.reading.sections.every(section => section && string(section.heading) && string(section.anchor) &&
        string(section.explanation) && strings(section.takeaways, 0));
  }

  function label(text) {
    return text.replace(/&/g, '#amp;').replace(/"/g, '#quot;')
      .replace(/</g, '#lt;').replace(/>/g, '#gt;').replace(/\\/g, '#92;')
      .replace(/%/g, '#37;').replace(/`/g, '#96;').replace(/[\r\n]/g, ' ');
  }

  function diagramSource(data, expanded = true) {
    const lines = ['flowchart LR', 'root["' + label(data.title) + '"]'];
    data.mindmap.branches.forEach((branch, index) => {
      lines.push('root --> s' + index + '["' + label(branch.label) + '"]');
      if (expanded) branch.points.forEach((point, child) => {
        lines.push('s' + index + ' --> p' + index + '_' + child + '["' + label(point) + '"]');
      });
      const nodes = ['s' + index, ...(expanded ? branch.points.map((_, child) => 'p' + index + '_' + child) : [])];
      lines.push('class ' + nodes.join(',') + ' aipm-summary-branch-' + index + ';');
    });
    return lines.join('\n');
  }

  function contextText(data) {
    return '《' + data.title + '》AI 总结\n文章：' + data.page + '\n' +
      diagramSource(data) + '\n\n' + data.reading.overview + '\n\n' +
      data.reading.sections.map(section => section.heading + '（#' + section.anchor + '）\n' +
        section.explanation + '\n' + section.takeaways.join('\n')).join('\n\n');
  }

  function createView({ host, navigate, continueChat, view = 'mindmap', onViewChange, related }) {
    const id = 'aipm-summary-view-' + (++sequence);
    const root = element('section', 'aipm-summary-view');
    const tabs = element('div', 'aipm-summary__tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'AI 总结内容');
    const status = element('p', 'aipm-summary__status');
    status.setAttribute('role', 'status');
    const map = element('div', 'aipm-summary__content');
    const reading = element('div', 'aipm-summary__content');
    const brief = element('div', 'aipm-summary__content');
    const views = [
      { name: 'mindmap', title: '思维导图', icon: 'map', content: map },
      { name: 'reading', title: 'AI 精读', icon: 'reading', content: reading },
    ];
    if (related) views.unshift({ name: 'brief', title: '快速摘要', icon: 'brief', content: brief });
    const content = views.map(item => item.content);
    const body = element('div', 'aipm-summary__body');
    body.append(...content);
    const tabButtons = views.map(({ title, icon: symbol }, index) => {
      const tab = button(title, () => select(index));
      tab.prepend(icon(symbol));
      tab.id = id + '-tab-' + index;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', id + '-panel-' + index);
      content[index].id = id + '-panel-' + index;
      content[index].setAttribute('role', 'tabpanel');
      content[index].setAttribute('aria-labelledby', tab.id);
      tabs.append(tab);
      return tab;
    });
    let active = 0;
    const scrollPositions = views.map(() => 0);
    let generation = 0;
    let searchRequest;
    let data = null;
    let disposed = false;
    let expanded = false;
    let stopDrawing = () => {};
    const footer = element('footer', 'aipm-summary__footer');
    body.append(footer);
    const fullscreen = element('dialog', 'aipm-summary-view aipm-summary__fullscreen');
    fullscreen.setAttribute('aria-label', '思维导图全屏显示');
    const fullscreenHead = element('header', 'aipm-summary__head');
    const fullscreenTitle = element('h2');
    const exitButton = iconButton('close', '退出全屏', () => fullscreen.close());
    fullscreenHead.append(fullscreenTitle, exitButton);
    fullscreen.append(fullscreenHead);
    fullscreen.addEventListener('keydown', event => event.stopPropagation());
    fullscreen.addEventListener('cancel', event => {
      event.preventDefault();
      event.stopPropagation();
      fullscreen.close();
    });
    fullscreen.addEventListener('close', () => {
      document.documentElement.classList.remove('aipm-summary-fullscreen-open');
      const graph = fullscreen.querySelector('.aipm-summary__graph');
      if (graph) {
        map.prepend(graph);
        graph.querySelector('[data-summary-fullscreen]')?.focus({ preventScroll: true });
      }
    });
    function exitFullscreen() {
      if (!fullscreen.open) return;
      const graph = fullscreen.querySelector('.aipm-summary__graph');
      if (graph) map.prepend(graph);
      fullscreen.close();
      document.documentElement.classList.remove('aipm-summary-fullscreen-open');
    }
    function goToSource(page, anchor) {
      exitFullscreen();
      navigate(page, anchor);
    }
    function showModel() {
      const model = data.viewModels?.[views[active].name] ?? data.model;
      status.textContent = model + ' · ' + data.mindmap.branches.length + ' 个主题 · ' + data.reading.sections.length + ' 节精读';
    }
    function select(index, notify = true) {
      scrollPositions[active] = body.scrollTop;
      active = index;
      tabButtons.forEach((tab, current) => {
        tab.setAttribute('aria-selected', String(current === index));
        tab.tabIndex = current === index ? 0 : -1;
        content[current].hidden = current !== index;
      });
      const placeholder = body.querySelector('.aipm-summary__loading');
      if (placeholder) content[active].append(placeholder);
      if (data && status.dataset.state === 'ready') showModel();
      body.scrollTop = scrollPositions[index];
      if (notify) onViewChange?.(views[index].name);
    }
    function selectView(view, notify = true) {
      const index = views.findIndex(item => item.name === view);
      if (index < 0) throw new Error('invalid summary view');
      select(index, notify);
    }
    function topicButton(view, index, title) {
      const discuss = button('讨论这个主题', () => continueChat(data, { view, index }));
      discuss.classList.add('aipm-summary__topic-discuss');
      discuss.setAttribute('aria-label', '讨论主题：' + title);
      discuss.prepend(icon('chat'));
      return discuss;
    }
    tabs.addEventListener('keydown', event => {
      let next;
      if (event.key === 'ArrowRight') next = (active + 1) % views.length;
      if (event.key === 'ArrowLeft') next = (active + views.length - 1) % views.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = views.length - 1;
      if (next === undefined) return;
      event.preventDefault();
      select(next);
      tabButtons[next].focus();
    });
    function sourceLink(text, anchor) {
      const link = element('a', 'aipm-summary__source', text);
      link.title = '阅读原文：' + text;
      link.href = data.page + (anchor ? '#' + encodeURIComponent(anchor) : '');
      link.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        goToSource(data.page, anchor);
      });
      return link;
    }
    async function draw(current, restoreFocus = false) {
      const graph = element('section', 'aipm-summary__graph');
      const toolbar = element('div', 'aipm-summary__toolbar');
      const detail = iconButton(expanded ? 'collapsePoints' : 'expandPoints', expanded ? '收起要点' : '展开要点', () => {
        const focused = document.activeElement === detail;
        stopDrawing();
        expanded = !expanded;
        graph.remove();
        void draw(++generation, focused);
      });
      detail.classList.add('aipm-summary__detail-toggle');
      detail.setAttribute('aria-pressed', String(expanded));
      const actions = element('div', 'aipm-summary__graph-actions');
      const fullButton = iconButton('fullscreen', '全屏显示', () => {
        fullscreenTitle.textContent = data.title + ' · 思维导图';
        document.body.append(fullscreen);
        fullscreen.append(graph);
        fullscreen.showModal();
        document.documentElement.classList.add('aipm-summary-fullscreen-open');
        exitButton.focus();
      });
      fullButton.dataset.summaryFullscreen = '';
      actions.append(detail, fullButton);
      toolbar.append(element('span', 'aipm-summary__graph-label', '文章脉络'), actions);
      const diagram = element('div', 'aipm-summary__diagram');
      diagram.setAttribute('aria-label', '文章思维导图');
      const notice = element('p', 'aipm-summary__status', '正在绘制思维导图…');
      graph.append(toolbar, diagram, notice);
      if (fullscreen.open) fullscreen.append(graph);
      else map.prepend(graph);
      if (restoreFocus) detail.focus();
      try {
        const mermaid = await loadMermaid();
        if (disposed || current !== generation) return;
        const dark = document.body.getAttribute('data-md-color-scheme') === 'slate';
        const styles = getComputedStyle(root);
        const source = '%%{init: ' + JSON.stringify({
          theme: dark ? 'dark' : 'neutral', securityLevel: 'strict',
          themeVariables: { fontFamily: styles.fontFamily, fontSize: '15px' },
          flowchart: { htmlLabels: false, useMaxWidth: false, curve: 'basis', nodeSpacing: 6, rankSpacing: 36, padding: 6 },
        }) + '}%%\n' + diagramSource(data, expanded);
        const rendered = await mermaid.render(id + '-graph-' + current, source);
        if (disposed || current !== generation) return;
        diagram.innerHTML = rendered.svg;
        const svg = diagram.querySelector('svg');
        svg.setAttribute('role', 'group');
        svg.setAttribute('aria-label', data.title + '思维导图，点击节点阅读原文');
        svg.querySelectorAll('.node rect').forEach(rect => {
          rect.setAttribute('rx', '8');
          rect.setAttribute('ry', '8');
        });
        svg.querySelector('.node:not([class*="aipm-summary-branch-"])')?.classList.add('aipm-summary__root-node');
        data.mindmap.branches.forEach((branch, index) => {
          const nodes = diagram.querySelectorAll('.aipm-summary-branch-' + index);
          nodes.forEach(node => {
            node.setAttribute('data-summary-branch', String(index));
            node.setAttribute('role', 'link');
            node.setAttribute('tabindex', '0');
            node.setAttribute('aria-label', '阅读原文：' + branch.label);
            const go = () => goToSource(data.page, branch.anchor);
            node.addEventListener('click', go);
            node.addEventListener('keydown', event => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              go();
            });
          });
        });
        const controls = element('div', 'aipm-summary__zoom');
        const scaleLabel = element('output', 'aipm-summary__scale');
        scaleLabel.setAttribute('aria-label', '导图缩放比例');
        const naturalWidth = svg.viewBox.baseVal.width;
        let scale = 1;
        let fitWidth = true;
        const apply = next => {
          scale = Math.max(.1, Math.min(2, next));
          svg.style.width = naturalWidth * scale + 'px';
          scaleLabel.textContent = Math.round(scale * 100) + '%';
        };
        const fit = () => {
          fitWidth = true;
          if (diagram.clientWidth) {
            const widthScale = (diagram.clientWidth - 32) / naturalWidth;
            const heightScale = fullscreen.open ? (diagram.clientHeight - 32) / svg.viewBox.baseVal.height : 1;
            apply(Math.min(1, widthScale, heightScale));
          }
        };
        controls.append(iconButton('minus', '缩小', () => { fitWidth = false; apply(scale / 1.3); }),
          scaleLabel, iconButton('plus', '放大', () => { fitWidth = false; apply(scale * 1.3); }), iconButton('fit', '适应窗口', fit));
        graph.append(element('p', 'aipm-summary__graph-hint', '点击主题节点，阅读对应原文'), controls);
        const resize = new ResizeObserver(() => { if (fitWidth) fit(); });
        resize.observe(diagram);
        stopDrawing = () => resize.disconnect();
        fit();
        notice.remove();
      } catch (error) {
        if (disposed || current !== generation) return;
        notice.textContent = '思维导图绘制失败。';
        notice.append(button('重新绘制', () => { graph.remove(); void draw(current, true); }));
      }
    }
    function setLoading() {
      exitFullscreen();
      stopDrawing();
      searchRequest?.abort();
      generation++;
      data = null;
      expanded = false;
      content.forEach(item => item.replaceChildren());
      body.scrollTop = 0;
      scrollPositions.fill(0);
      footer.replaceChildren();
      root.setAttribute('aria-busy', 'true');
      status.dataset.state = 'loading';
      status.textContent = '正在阅读全文，整理重点…';
      const placeholder = element('div', 'aipm-summary__loading');
      placeholder.setAttribute('aria-hidden', 'true');
      for (let index = 0; index < 3; index++) placeholder.append(element('span'));
      content[active].append(placeholder);
    }
    function setError(message, retry) {
      root.setAttribute('aria-busy', 'false');
      status.dataset.state = 'error';
      status.textContent = message;
      root.querySelector('.aipm-summary__loading')?.remove();
      if (retry) status.append(button('重试', retry));
    }
    function showBrief(autoSearch) {
      const intro = element('section', 'aipm-summary__intro');
      intro.append(element('p', 'aipm-summary__overview', data.reading.overview));
      const recommendations = element('section', 'aipm-summary__related');
      const heading = element('h3', '', '拓展阅读');
      heading.prepend(icon('globe'));
      const message = element('p', 'aipm-summary__status', '根据这篇文章的主题搜索站外资料。');
      message.setAttribute('role', 'status');
      const list = element('ol');
      const search = button('联网查找', async () => {
        const controller = new AbortController();
        searchRequest = controller;
        search.disabled = true;
        recommendations.setAttribute('aria-busy', 'true');
        message.dataset.state = 'loading';
        message.textContent = '正在搜索相关资料…';
        list.replaceChildren();
        try {
          const result = await related(data.page, controller.signal);
          if (controller.signal.aborted) return;
          if (!Array.isArray(result.sources) || typeof result.query !== 'string') throw new Error('搜索结果格式异常。');
          const items = result.sources.map(source => {
            const url = new URL(source.url);
            if (url.protocol !== 'https:' || url.username || url.password ||
                typeof source.title !== 'string' || typeof source.snippet !== 'string') {
              throw new Error('搜索结果格式异常。');
            }
            const item = element('li');
            const link = element('a', 'aipm-summary__source', source.title.trim() || url.hostname);
            link.href = url.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            item.append(element('small', '', url.hostname), link);
            if (source.snippet) item.append(element('p', '', source.snippet));
            return item;
          });
          message.dataset.state = 'ready';
          message.textContent = items.length ? '搜索词 · ' + result.query : '没有找到相关资料。';
          if (Array.isArray(result.unavailable) && result.unavailable.length) {
            message.append(element('span', 'aipm-summary__partial', result.unavailable.join('、') + ' 暂时无法连接。'));
          }
          list.append(...items);
          search.textContent = '重新搜索';
        } catch (error) {
          if (controller.signal.aborted) return;
          message.dataset.state = 'error';
          message.textContent = error instanceof TypeError ? '无法连接搜索服务，请稍后重试。' : error.message;
          search.textContent = '重试';
        } finally {
          search.disabled = false;
          recommendations.setAttribute('aria-busy', 'false');
        }
      });
      const header = element('div');
      header.append(heading, search);
      recommendations.append(header, message, list);
      brief.replaceChildren(intro);
      const topics = element('div', 'aipm-summary__topics');
      const seen = new Set();
      for (const { anchor, heading } of data.reading.sections) {
        if (!anchor || seen.has(anchor)) continue;
        seen.add(anchor);
        topics.append(sourceLink(heading, anchor));
        if (seen.size === 3) break;
      }
      if (topics.childElementCount) brief.append(element('h3', 'aipm-summary__outline-title', '跳到原文'), topics);
      brief.append(recommendations);
      if (autoSearch) search.click();
    }
    function setData(summary, options = {}) {
      if (!isSummary(summary)) throw new Error('invalid article summary');
      exitFullscreen();
      stopDrawing();
      searchRequest?.abort();
      data = summary;
      const current = ++generation;
      root.setAttribute('aria-busy', 'false');
      status.dataset.state = 'ready';
      showModel();
      map.replaceChildren();
      reading.replaceChildren();
      if (related) showBrief(options.autoSearch);
      else {
        const intro = element('section', 'aipm-summary__intro');
        const briefModel = data.viewModels?.brief ?? data.model;
        const label = briefModel === (data.viewModels?.reading ?? data.model) ? '快速摘要' : '快速摘要 · ' + briefModel;
        intro.append(element('span', 'aipm-summary__eyebrow', label), element('p', 'aipm-summary__overview', data.reading.overview));
        reading.append(intro);
      }
      const outline = element('ol', 'aipm-summary__outline');
      data.mindmap.branches.forEach((branch, index) => {
        const item = element('li');
        const heading = element('h3');
        const number = element('span', 'aipm-summary__number', String(index + 1).padStart(2, '0'));
        number.setAttribute('aria-hidden', 'true');
        heading.append(number, sourceLink(branch.label, branch.anchor));
        const points = element('ul');
        branch.points.forEach(point => points.append(element('li', '', point)));
        item.append(heading, points);
        if (continueChat) item.append(topicButton('mindmap', index, branch.label));
        outline.append(item);
      });
      map.append(element('h3', 'aipm-summary__outline-title', '主题要点'), outline);
      data.reading.sections.forEach((section, index) => {
        const card = element('section', 'aipm-summary__section');
        const title = element('h3');
        const number = element('span', 'aipm-summary__number', String(index + 1).padStart(2, '0'));
        number.setAttribute('aria-hidden', 'true');
        title.append(number, sourceLink(section.heading, section.anchor));
        card.append(title, element('p', '', section.explanation));
        if (section.takeaways.length) {
          const points = element('ul');
          section.takeaways.forEach(point => points.append(element('li', '', point)));
          card.append(points);
        }
        if (continueChat) card.append(topicButton('reading', index, section.heading));
        reading.append(card);
      });
      footer.replaceChildren();
      if (continueChat) {
        const discuss = button('与 AI 继续讨论', () => continueChat(data, {
          view: views[active].name === 'mindmap' ? 'mindmap' : 'reading',
        }));
        discuss.classList.add('aipm-summary__discuss');
        discuss.prepend(icon('chat'));
        discuss.append(icon('arrow'));
        footer.append(discuss);
      }
      footer.append(element('small', '', 'AI 生成内容，请结合原文核对。'));
      void draw(current);
    }
    root.append(tabs, status, body);
    host.append(root);
    selectView(view, false);
    const theme = new MutationObserver(() => {
      if (!root.isConnected) { exitFullscreen(); fullscreen.remove(); theme.disconnect(); return; }
      if (data) {
        stopDrawing();
        (fullscreen.open ? fullscreen : map).querySelector('.aipm-summary__graph')?.remove();
        void draw(++generation);
      }
    });
    theme.observe(document.body, { attributes: true, attributeFilter: ['data-md-color-scheme'] });
    return { setLoading, setError, setData, selectView, exitFullscreen, cancelSearch: () => searchRequest?.abort(), dispose: () => {
      searchRequest?.abort();
      exitFullscreen();
      disposed = true; generation++; stopDrawing(); theme.disconnect(); fullscreen.remove(); root.remove();
    } };
  }

  window.__aipmSummary = { createView, isSummary, contextText };
  if (!document.querySelector('.md-header__inner')) return;
  if (/\.netlify\.app$/i.test(location.hostname)) return;
  const panels = window.__aipmPanels;
  if (!panels) throw new Error('summary requires panel-shared.js');
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const api = local && window.__aipmLocalApi?.agent || window.__aipmAnnoStore.ANNO_API_BASE;
  if (local) {
    const endpoint = new URL(api);
    if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' ||
        endpoint.pathname !== '/' || endpoint.search || endpoint.hash || endpoint.username || endpoint.password) {
      throw new Error('invalid local summary endpoint');
    }
  }
  const entry = button('', () => opened ? close() : panels.claim('summary'));
  entry.className = 'md-header__button md-icon aipm-summary-entry';
  entry.title = 'AI 总结';
  entry.setAttribute('aria-label', 'AI 总结');
  entry.setAttribute('aria-expanded', 'false');
  entry.setAttribute('aria-controls', 'aipm-summary');
  entry.append(icon('spark'));
  const panel = element('aside', 'aipm-summary');
  panel.id = 'aipm-summary';
  panel.inert = true;
  panel.setAttribute('aria-hidden', 'true');
  panel.setAttribute('aria-labelledby', 'aipm-summary-title');
  const grip = button('', () => {});
  grip.className = 'aipm-summary__grip';
  grip.setAttribute('aria-label', '调整 AI 总结抽屉高度');
  grip.append(element('span'));
  const head = element('header', 'aipm-summary__head');
  const title = element('h2', '', 'AI 总结');
  title.prepend(icon('spark'));
  title.id = 'aipm-summary-title';
  const closeButton = iconButton('close', '关闭 AI 总结', () => close());
  const picker = element('div', 'aipm-summary__picker');
  picker.addEventListener('pointerdown', event => event.stopPropagation());
  window.AipmAI.mount(picker, 'summary');
  head.append(title, picker, closeButton);
  const articleTitle = element('p', 'aipm-summary__article');
  const host = element('div', 'aipm-summary__host');
  const backdrop = button('', () => close());
  backdrop.className = 'aipm-summary__backdrop';
  backdrop.setAttribute('aria-label', '关闭 AI 总结');
  backdrop.tabIndex = -1;
  backdrop.dataset.level = 'none';
  backdrop.setAttribute('aria-hidden', 'true');
  panel.append(grip, head, articleTitle, host);
  document.body.append(backdrop, panel);
  let opened = false;
  let request;
  let currentPage = '';
  let currentSettings;
  let loaded = false;
  let previousFocus;
  const dock = window.matchMedia('(min-width: 75em)');
  const sheet = window.matchMedia('(max-width: 47.9875em)');
  let mode = 'dock';
  let snap = 'half';
  const view = createView({
    host,
    view: 'brief',
    navigate,
    async related(page, signal) {
      const response = await fetch(api + '/api/related?page=' + encodeURIComponent(page), {
        signal, redirect: 'error', credentials: 'omit',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '拓展阅读暂时不可用，请稍后重试。');
      return data;
    },
    continueChat: (data, selection) => {
      const result = window.__aipmChat?.openSummary(data, selection);
      if (!result?.ok) view.setError(result?.message || 'AI 助手尚未就绪，请稍后重试。');
    },
  });

  function navigate(page, anchor) {
    if (page !== location.pathname) {
      location.assign(page + (anchor ? '#' + encodeURIComponent(anchor) : ''));
      return;
    }
    const target = anchor ? document.getElementById(anchor) : document.querySelector('.md-content__inner');
    if (!target) {
      view.setError('该章节已更新，请刷新文章后重新打开总结。');
      return;
    }
    if (mode !== 'dock') close(false);
    target.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    const url = new URL(location.href);
    url.hash = anchor;
    history.replaceState(history.state, '', url);
  }

  function metrics() {
    const viewport = panels.viewportHeights();
    const height = Math.min(viewport.vh, viewport.visible);
    return panels.computeMetrics({ vh: height, visible: height,
      peek: Math.min(220, height * .4), peekMin: 136, halfVh: .55, topGap: 16 });
  }

  function locked() {
    return opened && mode !== 'dock' && (mode !== 'sheet' || snap !== 'peek');
  }

  function syncChrome() {
    document.documentElement.classList.toggle('aipm-summary-open', opened);
    document.documentElement.classList.toggle('aipm-summary-locked', locked());
    panel.inert = !opened;
    panel.setAttribute('aria-hidden', String(!opened));
    panel.setAttribute('role', mode === 'dock' ? 'complementary' : 'dialog');
    if (locked()) panel.setAttribute('aria-modal', 'true');
    else panel.removeAttribute('aria-modal');
    backdrop.dataset.level = !locked() ? 'none' : mode === 'sheet' && snap === 'half' ? 'half' : 'full';
    backdrop.setAttribute('aria-hidden', String(!locked()));
  }

  function clearDragHeight() {
    panel.style.height = '';
    panel.style.minHeight = '';
    panel.classList.remove('is-dragging');
    backdrop.classList.remove('is-dragging');
    backdrop.style.opacity = '';
  }

  function setSnap(next, afterDrag) {
    snap = next;
    panel.dataset.snap = next;
    if (afterDrag) requestAnimationFrame(clearDragHeight);
    else clearDragHeight();
    syncChrome();
  }

  function syncMode() {
    const next = sheet.matches ? 'sheet' : dock.matches ? 'dock' : 'overlay';
    if (next !== mode) clearDragHeight();
    mode = next;
    panel.dataset.mode = mode;
    panel.dataset.snap = snap;
    const dimensions = metrics();
    for (const key of panels.ORDER) panel.style.setProperty('--aipm-summary-sheet-' + key, dimensions[key] + 'px');
    if (!document.documentElement.classList.contains('aipm-summary-locked')) {
      document.documentElement.style.setProperty('--aipm-summary-sbw', panels.scrollbarWidth() + 'px');
    }
    syncChrome();
  }

  async function load() {
    request?.abort();
    const page = location.pathname;
    currentPage = page;
    loaded = false;
    articleTitle.textContent = document.querySelector('.md-content__inner h1')?.textContent.replace(/¶/g, '').trim() || document.title;
    view.setLoading();
    if (!window.AipmAI.ready()) return;
    const controller = new AbortController();
    request = controller;
    try {
      const { headers, fingerprint, related } = window.AipmAI.request('summary');
      currentSettings = { fingerprint, related };
      const response = await fetch(api + '/api/summary?page=' + encodeURIComponent(page), {
        headers, signal: controller.signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      });
      const data = await response.json();
      if (controller.signal.aborted || location.pathname !== page) return;
      if (!response.ok) {
        const retry = Number(response.headers.get('Retry-After'));
        const wait = retry > 0 ? '请在 ' + Math.ceil(retry / 60) + ' 分钟后重试。' : '';
        throw new Error((data.message || 'AI 总结暂时不可用。') + wait);
      }
      if (!isSummary(data) || data.page !== page) throw new Error('AI 总结内容校验失败，请重试。');
      view.setData(data, { autoSearch: related });
      loaded = true;
    } catch (error) {
      if (controller.signal.aborted || location.pathname !== page) return;
      view.setError(error instanceof TypeError ? '网络连接失败，请检查网络后重试。' : error.message, () => void load());
    } finally {
      if (request === controller) request = null;
    }
  }

  function open() {
    if (accountPage()) return;
    previousFocus = document.activeElement;
    opened = true;
    snap = 'half';
    entry.setAttribute('aria-expanded', 'true');
    syncMode();
    closeButton.focus({ preventScroll: true });
    if (!loaded || currentPage !== location.pathname) void load();
  }

  function close(restoreFocus = true) {
    view.exitFullscreen();
    opened = false;
    entry.setAttribute('aria-expanded', 'false');
    clearDragHeight();
    syncChrome();
    if (restoreFocus !== false) (previousFocus?.isConnected ? previousFocus : entry).focus();
  }

  function accountPage() {
    return location.pathname === '/account/' || !!document.querySelector('[data-aipm-account]');
  }

  function mount() {
    const header = document.querySelector('.md-header__inner');
    if (accountPage()) {
      entry.remove();
      if (opened) close(false);
    } else if (header && entry.parentElement !== header) header.append(entry);
    if (currentPage !== location.pathname) {
      request?.abort();
      view.cancelSearch();
      loaded = false;
      currentPage = '';
      if (opened) void load();
    }
  }

  window.addEventListener('aipm-ai-change', ({ detail }) => {
    if (!['summary', 'all'].includes(detail?.feature)) return;
    if (currentSettings) {
      try {
        const { fingerprint, related } = window.AipmAI.request('summary');
        if (currentSettings.fingerprint === fingerprint && currentSettings.related === related) return;
      } catch (error) {
        request?.abort();
        loaded = false;
        currentSettings = null;
        view.setLoading();
        view.setError(error.message, () => void load());
        return;
      }
    }
    request?.abort();
    view.cancelSearch();
    loaded = false;
    if (opened) void load();
  });

  panels.register('summary', { open, close: () => close(false), isOpen: () => opened });
  panels.attachDockResize(panel);
  panels.attachSheetDrag({
    panel, gripSelector: '.aipm-summary__grip', headSelector: '.aipm-summary__head',
    isActive: () => opened && mode === 'sheet', getMetrics: metrics, getSnap: () => snap,
    setSnap, clearDragHeight, markSnapping: () => {}, onClose: () => close(),
    onDragHeight: (height, dimensions) => {
      backdrop.classList.add('is-dragging');
      backdrop.style.opacity = String(panels.snapLerp(panels.ORDER, dimensions, height, panels.SCRIM_AT));
    },
  });
  document.addEventListener('keydown', event => {
    if (!opened || event.isComposing) return;
    if (document.querySelector('.aipm-summary__fullscreen[open]')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
    if (event.key !== 'Tab' || !locked()) return;
    const nodes = [...panel.querySelectorAll('button, select, a, [tabindex="0"]')]
      .filter(node => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length);
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  });
  dock.addEventListener('change', syncMode);
  sheet.addEventListener('change', syncMode);
  window.addEventListener('resize', syncMode);
  window.visualViewport?.addEventListener('resize', syncMode);
  syncMode();
  mount();
  if (typeof document$ !== 'undefined' && document$.subscribe) document$.subscribe(mount);
})();
