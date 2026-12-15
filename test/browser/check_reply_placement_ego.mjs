import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { waitForEditorLayout } from './editor_input_trace.mjs';

export async function checkReplyPlacement({ directory, taskSpace, spaceId }) {
  const config = JSON.parse(await readFile(`${directory}/runtime-config.json`, 'utf8'));
  const task = await taskSpace(spaceId);
  const page = task.page('p1');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: await readFile(new URL('./block_external_uploads.js', import.meta.url), 'utf8'),
  });
  const form = 'form[data-editor="reply"]';
  const menu = '.aipm-anno__toolmenu:popover-open';
  const results = [];
  const threads = [];
  async function ready() {
    await page.waitForFunction(() => window.__aipmIntegrityReady === true && window.__aipmAnno);
  }
  async function stable() {
    await page.waitForFunction(() => {
      const panel = document.querySelector('#aipm-annotations');
      return panel.getAttribute('aria-hidden') === 'false' &&
        panel.getAnimations().every(animation => animation.playState !== 'running' && !animation.pending);
    });
  }
  // 浏览器顶层的菜单可以位于抽屉外，直接核对按钮中心的实际点击目标。
  async function clickMenuItem(action) {
    const selector = `${menu} button[data-action="${action}"]`;
    await page.waitForSelector(selector, { state: 'visible' });
    const point = await page.evaluate(selector => {
      const button = document.querySelector(selector);
      const rect = button.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      return { x, y, hit: button.contains(document.elementFromPoint(x, y)) };
    }, selector);
    assert.ok(point.hit, selector);
    await page.mouse.click(point.x, point.y);
  }
  async function openPanel(kind) {
    if (await page.evaluate(() => document.querySelector('.aipm-anno-entry').getAttribute('aria-expanded') === 'false')) {
      await page.click('.aipm-anno-entry');
    }
    await stable();
    const mode = await page.evaluate(() => document.querySelector('.aipm-anno__title-label').textContent);
    if (mode !== (kind === 'comment' ? '评论' : '批注')) await page.click('.aipm-anno__title');
  }
  async function inspect(card, placeholder, blocked) {
    await stable();
    const state = await page.evaluate(card => {
      const root = document.querySelector(card);
      const editor = root.querySelector('form[data-editor="reply"]');
      const bounds = editor.getBoundingClientRect();
      const input = editor.querySelector('textarea');
      const style = getComputedStyle(editor);
      const before = [...root.children].filter(node => node !== editor);
      return {
        count: document.querySelectorAll('form[data-editor="reply"]').length,
        direct: editor.parentElement === root, last: root.lastElementChild === editor,
        unindented: !editor.hasAttribute('data-depth'), placeholder: input.placeholder,
        blocked: Boolean(editor.closest('.rr-block')), body: input.value,
        focused: document.activeElement === input,
        belowContent: before.every(node => node.getBoundingClientRect().bottom <= bounds.top + 1),
        inputLeft: input.getBoundingClientRect().left, inputRight: input.getBoundingClientRect().right,
        left: bounds.left, right: bounds.right, width: bounds.width, viewport: innerWidth,
        background: style.backgroundColor, cardBackground: getComputedStyle(root).backgroundColor,
        radius: parseFloat(style.borderRadius), padding: parseFloat(style.paddingLeft),
        inputBackground: getComputedStyle(input).backgroundColor,
        buttons: [...editor.querySelectorAll('button')].map(button => {
          const rect = button.getBoundingClientRect();
          return { height: rect.height, contained: rect.left >= bounds.left && rect.right <= bounds.right };
        }),
      };
    }, card);
    assert.equal(state.count, 1);
    assert.equal(state.direct, true);
    assert.equal(state.last, true);
    assert.equal(state.unindented, true);
    assert.equal(state.placeholder, placeholder);
    assert.equal(state.blocked, blocked);
    assert.equal(state.belowContent, true);
    assert.ok(state.width > 150 && state.left >= 0 && state.right <= state.viewport);
    assert.ok(state.inputLeft >= state.left && state.inputRight <= state.right + 1);
    assert.notEqual(state.background, state.cardBackground);
    assert.ok(state.radius > 0 && state.padding > 0);
    assert.equal(state.inputBackground, 'rgba(0, 0, 0, 0)');
    assert.ok(state.buttons.every(button => button.height >= 44 && button.contained));
    return state;
  }
  async function checkThread(card, { first, later, nested, deepest, sibling, child, other }, saveReply) {
    const row = reply => `${card} [data-reply-id="${reply.id}"]`;
    const toggle = reply => `${row(reply)} > button.aipm-anno__reply-more[aria-expanded]`;
    const all = [first, nested, sibling, deepest, child, later, other];
    const parents = [first, later];
    async function checkRows(visible, collapsed = []) {
      const rows = await page.evaluate(card => {
        const box = document.querySelector(card + ' .aipm-anno__replies');
        const list = box.closest('.aipm-anno__list');
        const bounds = list.getBoundingClientRect();
        return [...box.querySelectorAll('[data-reply-id]')].filter(node => node.getClientRects().length)
          .map(node => {
            const body = node.querySelector('.aipm-anno__reply-body');
            const rect = node.getBoundingClientRect();
            const bodyRect = body.getBoundingClientRect();
            const button = node.querySelector(':scope > button.aipm-anno__reply-more');
            return {
              id: node.dataset.replyId, direct: node.parentElement === box,
              left: rect.left, bodyLeft: bodyRect.left, bodyHeight: bodyRect.height,
              lineHeight: parseFloat(getComputedStyle(body).lineHeight),
              fits: rect.left >= bounds.left && rect.right <= bounds.right + 1 &&
                [list, node, body].every(el => el.scrollWidth <= el.clientWidth + 1),
              mention: body.querySelector('.aipm-anno__reply-at')?.textContent ?? null,
              controls: node.querySelectorAll('.aipm-anno__reply-more, .aipm-anno__replies-more').length,
              label: button?.textContent ?? null,
              expanded: button?.getAttribute('aria-expanded') ?? null,
            };
          });
      }, card);
      assert.deepEqual(rows.map(r => r.id), visible.map(r => r.id));
      for (const [index, state] of rows.entries()) {
        const reply = visible[index];
        const parent = visible.find(candidate => candidate.id === reply.parentId);
        assert.ok(state.direct && state.fits, JSON.stringify(state));
        assert.ok(Math.abs(state.left - rows[0].left) < 1 && Math.abs(state.bodyLeft - rows[0].bodyLeft) < 1,
          JSON.stringify(rows));
        assert.equal(state.mention, parent ? '@' + parent.author.login : null);
        assert.equal(state.controls, parents.includes(reply) ? 1 : 0);
        assert.equal(state.expanded, parents.includes(reply) ? String(!collapsed.includes(reply)) : null);
      }
      return rows;
    }
    await stable();
    assert.equal(await page.evaluate(() => innerWidth), 320);
    const rows = await checkRows(all);
    const long = rows.find(r => r.id === child.id);
    assert.ok(long.bodyHeight >= 2 * long.lineHeight);
    assert.equal(rows[0].label, '收起 4 条回复');
    await page.press(toggle(first), 'Enter');
    const closed = await checkRows([first, later, other], [first]);
    assert.equal(closed[0].label, '展开 4 条回复');
    await page.click(toggle(later));
    await checkRows([first, later], [first, later]);
    await page.press(toggle(first), 'Space');
    await checkRows([first, nested, sibling, deepest, child, later], [later]);
    await page.click(toggle(later));
    await checkRows(all);
    const added = await saveReply('补充一条检索结果。', deepest);
    const continued = await checkRows([first, nested, sibling, deepest, child, added, later, other]);
    assert.equal(continued[0].label, '收起 5 条回复');
    for (const [reply, parent] of [[nested, first], [deepest, nested], [added, deepest]]) {
      const at = row(reply) + ' .aipm-anno__reply-at';
      if (reply === nested) await page.click(at);
      else await page.press(at, 'Enter');
      await page.waitForSelector(row(parent) + '.is-flash', { state: 'visible' });
      await page.waitForSelector(row(parent) + '.is-flash', { state: 'hidden' });
    }
    await page.click(toggle(later));
    const fresh = await saveReply('另一种查询场景。', later);
    await checkRows([first, nested, sibling, deepest, child, added, later, other, fresh]);
    await page.click(row(sibling) + ' .aipm-anno__reply-tools > button[data-action="options"]');
    await clickMenuItem('delete-reply');
    await page.click('.aipm-anno__delete-confirm');
    await page.waitForSelector(row(sibling), { state: 'hidden' });
    const afterDelete = await checkRows([first, nested, deepest, added, later, other, fresh, child]);
    assert.equal(afterDelete[0].label, '收起 3 条回复');
    await page.click(toggle(first));
    await checkRows([first, later, other, fresh, child], [first]);
    return { rows, continued, afterDelete };
  }
  for (const kind of ['annotation', 'comment']) {
    for (const visibility of ['local', 'public', 'private']) {
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.goto(`${config.site}/ai/rag/`);
      await ready();
      if (visibility !== 'local') {
        await page.evaluate(async annotation => {
          const response = await fetch(`${annotation}/api/auth/dev`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
          });
          if (!response.ok) throw new Error('Isolated development login failed');
          const session = await response.json();
          localStorage.setItem('aipm-anno-auth', JSON.stringify({ token: session.token, user: session.user }));
        }, config.annotation);
        await page.reload();
        await ready();
        await page.waitForFunction(() => window.__aipmAnnoAuth.isLoggedIn());
      }
      await openPanel(kind);
      console.log(await page.snapshot());
      if (kind === 'annotation') {
        await page.evaluate(() => {
          const text = document.createTreeWalker(document.querySelector('.md-content__inner p'), NodeFilter.SHOW_TEXT).nextNode();
          const range = document.createRange();
          range.setStart(text, 0);
          range.setEnd(text, 30);
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        });
        await page.waitForSelector('.aipm-anno__tb-annotate', { state: 'visible' });
        await page.click('.aipm-anno__tb-annotate');
      } else {
        await page.click('.aipm-anno__publish textarea');
      }
      await stable();
      const create = `form[data-editor="${kind === 'annotation' ? 'create' : 'comment'}"]`;
      await page.click(`${create} .aipm-anno__visbtn`);
      await page.click(`${create} button[data-vis="${visibility}"]`);
      const body = `回复位置检查 ${kind} ${visibility}`;
      await page.fill(`${create} textarea`, body);
      await page.click(`${create} button[type="submit"]`);
      await page.waitForSelector(create, { state: 'hidden' });
      async function readRecord() {
        if (visibility === 'local') {
          return page.evaluate(body => window.__aipmAnnoStore.localList(location.pathname).find(record => record.body === body), body);
        }
        if (visibility === 'private') {
          return page.evaluate(async body => {
            const result = await window.__aipmAnnoStore.request(
              '/api/annotations?page=' + encodeURIComponent(location.pathname) + '&scope=mine',
              { token: window.__aipmAnnoAuth.token() });
            if (!result.ok) throw new Error('Private annotation lookup failed: ' + result.status);
            return result.body.annotations.find(item => item.visibility === 'private' && item.body === body);
          }, body);
        }
        const response = await fetch(`${config.annotation}/api/annotations?page=%2Fai%2Frag%2F&scope=public`);
        assert.equal(response.ok, true);
        return (await response.json()).annotations.find(record => record.body === body);
      }
      let record = await readRecord();
      assert.ok(record);
      const card = `article[data-anno-id="${record.id}"]`;
      const rootTrigger = `${card} .aipm-anno__headtools > button[data-action="options"]`;
      async function reply(target) {
        if (target && await page.evaluate(card => Boolean(document.querySelector(`${card} .aipm-anno__replies-foldwrap`)), card)) {
          await page.click(`${card} .aipm-anno__replies-fold`);
        }
        const direct = !target && kind === 'comment';
        const trigger = target ? `${card} [data-reply-id="${target.id}"] .aipm-anno__reply-tools > button[data-action="options"]`
          : direct ? `${card} .aipm-anno__direct-reply` : rootTrigger;
        const layout = await waitForEditorLayout(page, trigger);
        assert.ok(layout.ready, '回复菜单按钮位置未稳定');
        await page.click(trigger);
        if (!direct) await clickMenuItem('reply');
        await page.waitForSelector(`${form} textarea`, { state: 'visible' });
        await stable();
        const who = (target && target.author && target.author.login) || (record.author && record.author.login) || '匿名';
        return inspect(card, `回复 ${who}…`, visibility === 'local');
      }
      async function saveReply(text, parent) {
        await reply(parent);
        await page.fill(`${form} textarea`, text);
        await page.click(`${form} button[type="submit"]`);
        await page.waitForSelector(form, { state: 'hidden' });
        record = await readRecord();
        const saved = record.replies.find(reply => reply.body === text);
        assert.ok(saved);
        assert.equal(saved.parentId || null, parent ? parent.id : null);
        return saved;
      }
      const first = await saveReply(`${body} 第一条`, null);
      const later = await saveReply(`${body} 后续回复`, null);
      const nested = await saveReply(`${body} 嵌套回复`, first);
      for (const width of [1280, 390, 320]) {
        for (const scheme of ['default', 'slate']) {
          await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
          await page.evaluate(scheme => document.body.setAttribute('data-md-color-scheme', scheme), scheme);
          for (const target of [null, first, nested]) {
            const state = await reply(target);
            assert.equal(state.focused, true);
            await page.fill(`${form} textarea`, '保留当前回复内容');
            await page.click(`${card} .aipm-anno__replies-fold`);
            const redraw = await inspect(card, state.placeholder, visibility === 'local');
            assert.equal(redraw.body, '保留当前回复内容');
            assert.equal(await page.evaluate(id => Boolean(document.querySelector(`[data-reply-id="${id}"]`)), later.id), true);
            await page.click(`${form} .aipm-anno__cancel`);
            await page.waitForSelector(form, { state: 'hidden' });
            results.push({ kind, visibility, width, scheme, target: target ? target.id : null, state, draftPreserved: true });
          }
        }
      }
      const sibling = await saveReply(`${body} 同级回复`, first);
      const deepest = await saveReply(`${body} 交叉回复`, nested);
      const child = await saveReply('检索结果的来源标识 ' + 'SearchResultReference'.repeat(4), sibling);
      const other = await saveReply(`${body} 另一组讨论`, later);
      const thread = await checkThread(card, { first, later, nested, deepest, sibling, child, other }, saveReply);
      threads.push({ kind, visibility, width: 320, ...thread });
      if (visibility === 'private') {
        const current = await readRecord();
        const reversed = current.replies.slice().reverse().map(({ id, body }) => ({ id, body }));
        const stored = await page.evaluate(async ({ id, replies }) => {
          const result = await window.__aipmAnnoStore.request('/api/annotations/' + encodeURIComponent(id), {
            method: 'PATCH', token: window.__aipmAnnoAuth.token(), body: { replies },
          });
          if (!result.ok) throw new Error('Reply ordering check failed: ' + result.status);
          return result.body.annotation.replies.map(reply => reply.id);
        }, { id: current.id, replies: reversed });
        assert.deepEqual(stored, reversed.map(reply => reply.id));
      }
      await page.reload();
      await ready();
      await openPanel(kind);
      record = await readRecord();
      assert.equal(record.replies.find(reply => reply.id === deepest.id).parentId, nested.id);
      assert.ok(!record.replies.some(reply => reply.id === sibling.id));
      assert.equal(record.replies.find(reply => reply.id === child.id).body, child.body);
      await reply(first);
      assert.deepEqual(await page.evaluate(card => [...document.querySelectorAll(card + ' [data-reply-id]')]
        .map(row => row.dataset.replyId), card), thread.afterDelete.map(row => row.id));
      await page.click(`${form} .aipm-anno__cancel`);
      await page.click(rootTrigger);
      await clickMenuItem('delete');
      await page.click('.aipm-anno__delete-confirm');
      await page.waitForSelector(card, { state: 'hidden' });
      await writeFile(`${directory}/reply-placement-results.json`, JSON.stringify({ spaceId: task.spaceId, results, threads }, null, 2));
      console.log({ kind, visibility, status: 'passed' });
    }
  }
  return { spaceId: task.spaceId, results, threads };
}
