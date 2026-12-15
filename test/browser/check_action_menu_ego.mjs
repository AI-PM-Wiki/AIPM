import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

export async function checkVisibilityIcon(page, selector, visibility, editable) {
  const labels = { public: '公开', private: '私有', local: '仅本机' };
  const state = await page.evaluate(({ selector, visibility }) => {
    const chip = document.querySelector(selector + ' .aipm-anno__vischip.is-' + visibility);
    const icons = [...chip.querySelectorAll('svg')];
    const rect = chip.getBoundingClientRect();
    return {
      label: chip.ariaLabel, title: chip.title, text: chip.textContent.trim(),
      button: chip.matches('button[data-action="visibility"][aria-haspopup="listbox"]'),
      image: chip.matches('span[role="img"]'), icons: icons.length,
      visible: icons.every(svg => svg.getBoundingClientRect().width >= 12 && svg.ariaHidden === 'true'),
      mobile: innerWidth <= 768, width: rect.width, height: rect.height,
    };
  }, { selector, visibility });
  assert.equal(state.label, '可见范围：' + labels[visibility]);
  assert.equal(state.title, state.label);
  assert.equal(state.text, '');
  assert.equal(state.button, editable);
  assert.equal(state.image, !editable);
  assert.equal(state.icons, editable ? 2 : 1);
  assert.ok(state.visible);
  if (editable && state.mobile) assert.ok(state.width >= 44 && state.height >= 44);
}

async function waitForPanel(page) {
  await page.waitForFunction(() => {
    const panel = document.querySelector('#aipm-annotations');
    return panel.getAttribute('aria-hidden') === 'false' &&
      panel.getAnimations().every(animation => animation.playState !== 'running' && !animation.pending);
  }, undefined, { timeout: 5000 });
}

async function checkLocalCommentCard(page) {
  const layout = await page.evaluate(() => {
    const card = document.querySelector('.aipm-anno__comment');
    const list = card.parentElement.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    const head = card.querySelector('.aipm-anno__chead');
    const scope = head.querySelector('[data-action="visibility"]');
    const controls = card.querySelector('.aipm-anno__item-actions');
    const buttons = [...controls.querySelectorAll('button')];
    const style = getComputedStyle(card);
    const time = controls.querySelector('time');
    return {
      height: bounds.height,
      centered: Math.abs((bounds.left - list.left) - (list.right - bounds.right)) <= 1,
      evenBorder: style.borderLeft === style.borderRight,
      compact: card.lastElementChild === controls && !!head.querySelector('.aipm-anno__cavatar') &&
        controls.getBoundingClientRect().top >= card.querySelector('.aipm-anno__cbody').getBoundingClientRect().bottom,
      scope: [scope.textContent, scope.querySelectorAll('svg').length],
      time: Boolean(time.dateTime && time.title && time.innerText),
      actions: buttons.map(button => button.dataset.action),
      aligned: buttons.every(button => {
        const box = button.getBoundingClientRect();
        const size = innerWidth <= 768 ? 44 : 32;
        return box.width >= size && box.height >= size &&
          Math.abs(box.top + box.height / 2 - (controls.getBoundingClientRect().top + controls.offsetHeight / 2)) <= 1;
      }),
    };
  });
  assert.ok(layout.compact && layout.centered && layout.evenBorder && layout.height <= 155, JSON.stringify(layout));
  assert.ok(layout.aligned && layout.time);
  assert.deepEqual(layout.actions, ['like', 'reply', 'options']);
  assert.deepEqual(layout.scope, ['仅本机', 2]);
  const like = '.aipm-anno__comment [data-action="like"]';
  await page.click(like);
  await page.waitForSelector(like + '[aria-pressed="true"] span', { state: 'visible' });
  await page.click(like);
  await page.waitForSelector(like + '[aria-pressed="false"]', { state: 'visible' });
  return layout;
}

export async function checkActionMenu({ directory, taskSpace, spaceId }) {
  const config = JSON.parse(await readFile(`${directory}/runtime-config.json`, 'utf8'));
  const task = await taskSpace(spaceId);
  const page = task.page('p1');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: await readFile(new URL('./block_external_uploads.js', import.meta.url), 'utf8'),
  });
  const results = [];
  const card = '.aipm-anno__comment';
  const trigger = `${card} .aipm-anno__headtools > button[data-action="options"]`;
  const menu = '.aipm-anno__toolmenu:popover-open';
  const dialog = '.aipm-anno__delete-overlay[open]';
  async function ready() {
    await page.waitForFunction(() => window.__aipmIntegrityReady === true && window.__aipmAnno, undefined, { timeout: 20000 });
  }
  async function openComments() {
    if (await page.evaluate(() => document.querySelector('.aipm-anno-entry').getAttribute('aria-expanded') === 'false')) {
      await page.click('.aipm-anno-entry');
    }
    await waitForPanel(page);
    if (await page.evaluate(() => document.querySelector('.aipm-anno__title').getAttribute('aria-pressed') === 'false')) {
      await page.click('.aipm-anno__title');
    }
    await page.waitForFunction(() => document.querySelector('.aipm-anno__title-label').textContent === '评论');
    await waitForPanel(page);
  }
  async function closed() {
    assert.equal(await page.evaluate(() => document.querySelectorAll('.aipm-anno__toolmenu:popover-open').length), 0);
  }
  async function inspectDialog(kind) {
    await page.waitForSelector(dialog, { state: 'visible' });
    const state = await page.evaluate(() => {
      const overlay = document.querySelector('.aipm-anno__delete-overlay');
      const card = overlay.querySelector('.aipm-anno__delete-card');
      return { modal: overlay.matches(':modal'), role: overlay.getAttribute('role'),
        title: overlay.querySelector('h2').textContent, blur: getComputedStyle(overlay).backdropFilter,
        panel: document.querySelector('#aipm-annotations').getBoundingClientRect().toJSON(),
        overlay: overlay.getBoundingClientRect().toJSON(), card: card.getBoundingClientRect().toJSON(),
        confirmBottom: overlay.querySelector('.aipm-anno__delete-confirm').getBoundingClientRect().bottom,
        cancelFocused: document.activeElement.classList.contains('aipm-anno__delete-cancel'),
        buttons: [...overlay.querySelectorAll('button')].map(button => button.getBoundingClientRect().height) };
    });
    assert.equal(state.modal, true);
    assert.equal(state.role, 'alertdialog');
    assert.equal(state.title, `删除${kind}`);
    assert.equal(state.blur, 'blur(4px)');
    assert.equal(state.cancelFocused, true);
    assert.ok(state.buttons.every(height => height >= 44));
    assert.ok(Math.abs(state.overlay.left - state.panel.left) <= 1);
    assert.ok(Math.abs(state.overlay.top - state.panel.top) <= 1);
    assert.ok(Math.abs(state.card.x + state.card.width / 2 - state.panel.x - state.panel.width / 2) <= 1);
    assert.ok(Math.abs(state.card.y + state.card.height / 2 - state.panel.y - state.panel.height / 2) <= 1);
    assert.ok(state.card.left >= state.overlay.left && state.card.right <= state.overlay.right);
    assert.ok(state.confirmBottom <= state.overlay.bottom);
    return state;
  }
  async function inspect(width) {
    const state = await page.evaluate(() => {
      const node = document.querySelector('.aipm-anno__toolmenu:popover-open');
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        blocked: Boolean(node.closest('.rr-block')), background: getComputedStyle(node).backgroundColor,
        active: document.activeElement.getAttribute('data-action'),
        items: [...node.querySelectorAll('button')].map(button => ({
          action: button.dataset.action, disabled: button.disabled, role: button.getAttribute('role'),
          label: button.textContent, height: button.getBoundingClientRect().height,
        })) };
    });
    assert.ok(state.left >= 0 && state.right <= width && state.top >= 0 && state.bottom <= 900);
    assert.ok(state.right - state.left <= 160);
    assert.ok(state.items.every(item => item.role === 'menuitem' && item.height >= (width <= 768 ? 44 : 36)));
    assert.deepEqual(state.items.map(item => item.label), ['问助手', '编辑', '删除']);
    assert.equal(state.blocked, true);
    assert.equal(state.active, 'edit');
    assert.deepEqual(state.items.map(item => item.action), ['ask-local', 'edit', 'delete']);
    assert.equal(state.items[0].disabled, true);
    return state;
  }
  for (const width of [1280, 390, 320]) {
    for (const scheme of ['default', 'slate']) {
      const name = `${width}-${scheme}`;
      const body = `操作菜单检查 ${name}`;
      await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.goto(`${config.site}/ai/rag/`);
      await ready();
      assert.equal(await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname).length), 0);
      await page.evaluate(scheme => document.body.setAttribute('data-md-color-scheme', scheme), scheme);
      await openComments();
      await page.click('.aipm-anno__publish textarea');
      await waitForPanel(page);
      await page.click('form[data-editor="comment"] .aipm-anno__visbtn');
      await page.click('form[data-editor="comment"] button[data-vis="local"]');
      await page.fill('form[data-editor="comment"] textarea', body);
      await page.click('form[data-editor="comment"] button[type="submit"]');
      await page.waitForSelector(trigger, { state: 'visible' });
      const cardLayout = await checkLocalCommentCard(page);
      assert.equal(await page.evaluate(() => document.querySelector('.aipm-anno__headtools').querySelectorAll('button').length), 1);
      await page.click(trigger);
      const state = await inspect(width);
      if (width === 1280 || scheme === 'slate') {
        await page.screenshot({ path: `${directory}/action-menu-${name}.png` });
      }
      await page.keyboard.press('ArrowUp');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'delete');
      await page.keyboard.press('Home');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'edit');
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await closed();
      const confirmation = await inspectDialog('评论');
      if (width === 1280 && scheme === 'default') {
        await page.cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 260, deviceScaleFactor: 1, mobile: false });
        await waitForPanel(page);
        await inspectDialog('评论');
        await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await waitForPanel(page);
        await inspectDialog('评论');
      }
      await page.screenshot({ path: `${directory}/delete-confirmation-${name}.png` });
      assert.equal(await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname).length), 1);
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'confirm-delete');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '关闭删除确认');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.classList.contains('aipm-anno__delete-cancel')), true);
      await page.keyboard.press('Escape');
      await closed();
      assert.equal(await page.evaluate(() => document.querySelector('dialog.aipm-anno__delete-overlay')), null);
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-expanded')), 'false');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'options');
      await page.keyboard.press('ArrowUp');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'delete');
      await page.keyboard.press('Enter');
      await page.click(`${dialog} button[aria-label="关闭删除确认"]`);
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Enter');
      await page.click(`${dialog} .aipm-anno__delete-cancel`);
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Enter');
      const bounds = await page.evaluate(() => document.querySelector('.aipm-anno__delete-overlay').getBoundingClientRect().toJSON());
      await page.mouse.click(bounds.left + 4, bounds.top + 4, { label: 'cancel delete outside dialog' });
      assert.equal(await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname).length), 1);
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await closed();
      await page.click(trigger);
      await page.click('.aipm-anno__head');
      await closed();
      await waitForPanel(page);
      await page.click(`${card} .aipm-anno__direct-reply`);
      await closed();
      await page.waitForSelector('form[data-editor="reply"] textarea', { state: 'visible' });
      await waitForPanel(page);
      await page.fill('form[data-editor="reply"] textarea', `${body} 回复`);
      await page.click('form[data-editor="reply"] button[type="submit"]');
      const replyTrigger = `${card} .aipm-anno__reply-tools > button[data-action="options"]`;
      await page.waitForSelector(replyTrigger, { state: 'visible' });
      await page.click('.aipm-anno__filters [data-action="collapse-all"]');
      await page.waitForSelector(replyTrigger, { state: 'detached' });
      await page.click('.aipm-anno__filters [data-action="expand-all"]');
      await page.waitForSelector(replyTrigger, { state: 'visible' });
      await page.click(trigger);
      await page.keyboard.press('Escape');
      await page.click(replyTrigger);
      assert.equal(await page.evaluate(() => document.querySelectorAll('.aipm-anno__toolmenu:popover-open').length), 1);
      assert.equal(await page.evaluate(() => document.querySelector('.aipm-anno__headtools > button').getAttribute('aria-expanded')), 'false');
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.aipm-anno__toolmenu button')].map(button => button.dataset.action)), ['reply', 'delete-reply']);
      await page.click(`${menu} button[data-action="delete-reply"]`);
      await inspectDialog('回复');
      assert.equal(await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname)[0].replies.length), 1);
      await page.click(`${dialog} button[data-action="confirm-delete"]`);
      await page.waitForFunction(() => window.__aipmAnnoStore.localList(location.pathname)[0].replies.length === 0);
      await closed();
      await page.click(trigger);
      await page.click(`${menu} button[data-action="edit"]`);
      await page.waitForSelector('form[data-editor="comment"] textarea', { state: 'visible' });
      await waitForPanel(page);
      await page.fill('form[data-editor="comment"] textarea', `${body} 编辑`);
      await page.click('form[data-editor="comment"] button[type="submit"]');
      await page.reload();
      await ready();
      await openComments();
      await page.waitForSelector(trigger, { state: 'visible' });
      assert.equal(await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname)[0].body), `${body} 编辑`);
      await page.click(trigger);
      await page.click(`${menu} button[data-action="delete"]`);
      await inspectDialog('评论');
      await page.click(`${dialog} button[data-action="confirm-delete"]`);
      await page.waitForFunction(() => window.__aipmAnnoStore.localList(location.pathname).length === 0);
      await closed();
      results.push({ name, cardLayout, state, confirmation, keyboard: true, outsideDismiss: true, singleMenu: true,
        replyDelete: true, commentEditRefresh: true, commentDelete: true });
      await writeFile(`${directory}/action-menu-results.json`, JSON.stringify({ spaceId: task.spaceId, results }, null, 2));
      console.log({ name, status: 'passed' });
    }
  }
  return { spaceId: task.spaceId, results };
}

export async function checkAnnotationByline(page, login, publicId) {
  const state = await page.evaluate(() => {
    const card = document.querySelector('.aipm-anno__item');
    const row = card.querySelector('.aipm-anno__byline');
    const avatar = row.querySelector('.aipm-anno__cavatar');
    const name = row.querySelector('.aipm-anno__iname');
    const bounds = row.getBoundingClientRect();
    const icon = avatar.getBoundingClientRect();
    const text = name.getBoundingClientRect();
    return {
      login: name.innerText,
      avatar: avatar.querySelector('svg') ? 'person' : avatar.querySelector('img') ? 'image' : avatar.innerText,
      links: [avatar, name].map(node => node.getAttribute('href')),
      aligned: icon.width > 0 && text.width > 0 && icon.right < text.left &&
        Math.abs(icon.top + icon.height / 2 - text.top - text.height / 2) <= 1,
      compact: bounds.height <= icon.height + 1 && row.scrollWidth <= row.clientWidth + 1 &&
        bounds.bottom < card.querySelector('.aipm-anno__item-quote').getBoundingClientRect().top,
    };
  });
  const profile = login === '本机' ? null : publicId
    ? '/account/#user/' + publicId + new URL(await page.url()).pathname : '/account/#profile';
  assert.equal(state.login, login);
  assert.deepEqual(state.links, [profile, profile]);
  if (profile) assert.ok(state.avatar === login[0] || state.avatar === 'image');
  else assert.equal(state.avatar, 'person');
  assert.ok(state.aligned && state.compact, JSON.stringify(state));
  return state;
}

async function checkAnnotationFooter(page) {
  const state = await page.evaluate(() => {
    const card = document.querySelector('.aipm-anno__item');
    const list = card.parentElement.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    const footer = card.querySelector('.aipm-anno__footer');
    const buttons = [...footer.querySelectorAll('button')];
    const time = footer.querySelector('time');
    const date = time.getBoundingClientRect();
    const controls = footer.querySelector('.aipm-anno__item-actions').getBoundingClientRect();
    const context = document.createElement('canvas').getContext('2d');
    context.font = getComputedStyle(time).font;
    const dateWidth = context.measureText(time.title.slice(0, 10)).width;
    return {
      centered: Math.abs(bounds.left - list.left - (list.right - bounds.right)) <= 1,
      dateFits: date.left + dateWidth <= controls.left,
      fits: card.scrollWidth <= card.clientWidth && controls.right <= bounds.right,
      actions: buttons.map(button => button.dataset.action),
      aligned: buttons.every(button => {
        const rect = button.getBoundingClientRect();
        const size = innerWidth <= 768 ? 44 : 32;
        return rect.width >= size && rect.height >= size &&
          Math.abs(rect.top + rect.height / 2 - date.top - date.height / 2) <= 1;
      }),
    };
  });
  assert.deepEqual(state.actions, ['visibility', 'recolor', 'like', 'options']);
  assert.ok(state.centered && state.dateFits && state.fits && state.aligned, JSON.stringify(state));
  return state;
}

export async function checkAnnotationActionMenu({ directory, taskSpace, spaceId }) {
  const config = JSON.parse(await readFile(`${directory}/runtime-config.json`, 'utf8'));
  const task = await taskSpace(spaceId);
  const page = task.page('p1');
  await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.goto(`${config.site}/ai/rag/`);
  await page.waitForFunction(() => window.__aipmIntegrityReady === true && window.__aipmAnno);
  await page.evaluate(() => {
    const node = document.createTreeWalker(document.querySelector('.md-content__inner p'), NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 30);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.waitForSelector('.aipm-anno__tb-annotate', { state: 'visible' });
  await page.click('.aipm-anno__tb-annotate');
  await page.waitForSelector('form[data-editor="create"] textarea', { state: 'visible' });
  await waitForPanel(page);
  await page.click('form[data-editor="create"] .aipm-anno__visbtn');
  await page.click('form[data-editor="create"] button[data-vis="local"]');
  await page.fill('form[data-editor="create"] textarea', '批注菜单与权限检查');
  await page.click('form[data-editor="create"] button[type="submit"]');
  const trigger = '.aipm-anno__item .aipm-anno__headtools > button[data-action="options"]';
  const menu = '.aipm-anno__toolmenu:popover-open';
  await page.waitForSelector(trigger, { state: 'visible' });
  const layout = await page.evaluate(() => {
    const card = document.querySelector('.aipm-anno__item');
    const quote = card.querySelector('.aipm-anno__item-quote');
    const body = card.querySelector('.aipm-anno__item-body');
    const actions = card.querySelector('.aipm-anno__footer');
    return {
      first: card.firstElementChild.matches('.aipm-anno__byline') && quote === card.children[1],
      order: quote.getBoundingClientRect().bottom <= body.getBoundingClientRect().top &&
        body.getBoundingClientRect().bottom <= actions.getBoundingClientRect().top,
      time: actions.querySelector('time').dateTime,
    };
  });
  assert.ok(layout.first && layout.order && layout.time);
  const filter = '.aipm-anno__filter select';
  await page.selectOption(filter, 'public');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.aipm-anno__item').length), 0);
  assert.equal(await page.evaluate(() => document.querySelector('mark.aipm-anno-mark').tabIndex), -1);
  await page.selectOption(filter, 'all');
  assert.equal(await page.evaluate(() => document.querySelector('mark.aipm-anno-mark').tabIndex), 0);
  const layouts = [];
  for (const width of [320, 390, 1280, 1464]) {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitForPanel(page);
    await checkVisibilityIcon(page, '.aipm-anno__item', 'local', true);
    const footer = '.aipm-anno__item .aipm-anno__footer';
    const like = footer + ' [data-action="like"]';
    const marker = footer + ' [data-action="recolor"]';
    layouts.push({ width, author: await checkAnnotationByline(page, '本机'), local: await checkAnnotationFooter(page) });
    await page.focus(footer + ' [data-action="visibility"]');
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(selector => document.activeElement.matches(selector) &&
      getComputedStyle(document.activeElement).opacity === '1', marker));
    await page.click(like);
    await page.waitForSelector(like + '[aria-pressed="true"] span', { state: 'visible' });
    await page.hover('.aipm-anno__title');
    assert.equal(await page.evaluate(selector => getComputedStyle(document.querySelector(selector)).opacity, like), '1');
    await checkAnnotationFooter(page);
    await page.hover('.aipm-anno__item');
    await page.click(like);
    await page.waitForSelector(like + '[aria-pressed="false"]', { state: 'visible' });
    for (const action of ['recolor', 'visibility', 'options']) {
      const selector = `.aipm-anno__item button[data-action="${action}"]`;
      await page.click(selector);
      const box = await page.evaluate(selector => {
        const button = document.querySelector(selector);
        const popup = button.parentNode.querySelector(':popover-open');
        const rect = popup.getBoundingClientRect();
        const anchor = button.getBoundingClientRect();
        return { fits: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
          separate: rect.bottom <= anchor.top || rect.top >= anchor.bottom };
      }, selector);
      assert.ok(box.fits && box.separate, `${width} ${action}`);
      if (action === 'visibility') {
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.aipm-anno__vispop [data-vis]')]
          .map(option => option.innerText.trim())), ['公开', '私有', '仅本机']);
      }
      await page.keyboard.press('Escape');
      assert.ok(await page.evaluate(selector => document.activeElement.matches(selector), selector));
    }
  }
  for (const [attribute, value] of [['style', 'both'], ['color', 'green']]) {
    await page.hover('.aipm-anno__item');
    await page.click('.aipm-anno__item [data-action="recolor"]');
    await page.click(`.aipm-anno__pop:popover-open button[data-${attribute}="${value}"]`);
    await page.waitForFunction(([key, expected]) =>
      document.querySelector('.aipm-anno__item').dataset[key] === expected &&
      document.querySelector('mark.aipm-anno-mark').dataset[key] === expected, [attribute, value]);
  }
  await page.click(trigger);
  assert.equal(await page.evaluate(() => document.querySelector('.aipm-anno__toolmenu').getAttribute('aria-label')), '批注选项');
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('.aipm-anno__toolmenu').closest('.rr-block'))), true);
  await page.click(`${menu} button[data-action="edit"]`);
  await page.fill('form[data-editor="edit"] textarea', '批注菜单编辑完成');
  await page.click('form[data-editor="edit"] button[type="submit"]');
  await page.waitForFunction(() => window.__aipmAnnoStore.localList(location.pathname)[0].body === '批注菜单编辑完成');
  await page.click(trigger);
  await page.click(trigger);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'options');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.aipm-anno__toolmenu:popover-open').length), 0);
  await page.click(trigger);
  await page.click('.aipm-anno__item button[data-action="visibility"]');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.aipm-anno__toolmenu:popover-open').length), 0);
  await page.keyboard.press('Escape');
  await page.click('.aipm-anno__close');
  await page.evaluate(async annotation => {
    const response = await fetch(`${annotation}/api/auth/dev`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error('isolated development login failed');
    const session = await response.json();
    localStorage.setItem('aipm-anno-auth', JSON.stringify({ token: session.token, user: session.user }));
  }, config.annotation);
  await page.reload();
  await page.waitForFunction(() => window.__aipmIntegrityReady === true && window.__aipmAnnoAuth.isLoggedIn());
  await page.click('.aipm-anno-entry');
  await waitForPanel(page);
  const { login, githubId } = await page.evaluate(() => window.__aipmAnnoAuth.user());
  await checkAnnotationByline(page, '本机');
  await page.click('.aipm-anno__item button[data-action="visibility"]');
  await page.click('.aipm-anno__vispop button[data-vis="private"]');
  await page.waitForSelector('.aipm-anno__item .aipm-anno__vischip.is-private', { state: 'visible' });
  await checkVisibilityIcon(page, '.aipm-anno__item', 'private', true);
  await checkAnnotationByline(page, login);
  await checkAnnotationFooter(page);
  await page.click(trigger);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.aipm-anno__toolmenu button')].map(button => button.dataset.action)), ['ask', 'reply', 'edit', 'delete']);
  assert.equal(await page.evaluate(() => document.querySelector('.aipm-anno__toolmenu button[data-action="ask"]').disabled), false);
  await page.keyboard.press('Escape');
  await page.click('.aipm-anno__item button[data-action="visibility"]');
  await page.click('.aipm-anno__vispop button[data-vis="public"]');
  await page.waitForSelector('.aipm-anno__item .aipm-anno__vischip.is-public', { state: 'visible' });
  await checkVisibilityIcon(page, '.aipm-anno__item', 'public', true);
  await checkAnnotationByline(page, login);
  await checkAnnotationFooter(page);
  const own = await page.evaluate(() => {
    const mark = document.querySelector('mark.aipm-anno-mark');
    return [mark.dataset.style, mark.dataset.color];
  });
  assert.deepEqual(own, ['both', 'green']);
  await page.click('.aipm-anno__account');
  await page.click('.aipm-anno__logout');
  await page.waitForFunction(() => !window.__aipmAnnoAuth.isLoggedIn());
  await page.waitForSelector('.aipm-anno__item span.aipm-anno__vischip.is-public', { state: 'visible' });
  await checkVisibilityIcon(page, '.aipm-anno__item', 'public', false);
  const byline = await checkAnnotationByline(page, login, githubId);
  await page.waitForSelector('mark.aipm-anno-mark[data-color="reader"]');
  const reader = await page.evaluate(() => {
    const mark = document.querySelector('mark.aipm-anno-mark');
    const style = getComputedStyle(mark);
    return [mark.dataset.style, style.borderBottomStyle, style.borderBottomWidth,
      style.backgroundColor, !!document.querySelector('.aipm-anno__item [data-action="recolor"]')];
  });
  assert.deepEqual(reader, ['underline', 'dashed', '1px', 'rgba(0, 0, 0, 0)', false]);
  await page.click(trigger);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.aipm-anno__toolmenu button')].map(button => button.dataset.action)), ['ask', 'reply-login']);
  assert.equal(await page.evaluate(() => document.querySelector('.aipm-anno__toolmenu button[data-action="reply-login"]').textContent.trim()), '登录后回复');
  await page.keyboard.press('Escape');
  await checkSentenceDiscussion(page, directory);
  await page.evaluate(async annotation => {
    const response = await fetch(`${annotation}/api/auth/dev`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error('isolated development login failed');
    const session = await response.json();
    localStorage.setItem('aipm-anno-auth', JSON.stringify({ token: session.token, user: session.user }));
  }, config.annotation);
  await page.reload();
  await page.waitForFunction(() => window.__aipmIntegrityReady === true && window.__aipmAnnoAuth.isLoggedIn());
  await page.click('.aipm-anno-entry');
  await waitForPanel(page);
  await page.waitForSelector(trigger, { state: 'visible' });
  await page.click(trigger);
  await page.click(`${menu} button[data-action="delete"]`);
  await page.waitForSelector('.aipm-anno__delete-overlay[open]', { state: 'visible' });
  assert.equal(await page.evaluate(() => document.querySelector('.aipm-anno__delete-overlay h2').textContent), '删除批注');
  let deletionRequests = (await (await fetch(config.control)).json()).requests.filter(row => row.method === 'DELETE');
  assert.equal(deletionRequests.length, 0);
  await page.click('.aipm-anno__delete-cancel');
  deletionRequests = (await (await fetch(config.control)).json()).requests.filter(row => row.method === 'DELETE');
  assert.equal(deletionRequests.length, 0);
  await page.click(trigger);
  await page.click(`${menu} button[data-action="delete"]`);
  await page.click('.aipm-anno__delete-confirm');
  await page.waitForSelector('.aipm-anno__item', { state: 'hidden' });
  assert.equal(await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname).length), 0);
  const service = await (await fetch(config.control)).json();
  assert.equal(service.writes, 1);
  assert.equal(service.requests.filter(row => row.method === 'DELETE' && row.status === 200).length, 1);
  const result = { layouts, byline, annotationEdit: true, triggerToggleFocus: true, visibilityMenuExclusion: true,
    privateActions: true, publicAnonymousActions: true, remoteDeleteConfirmation: true, service };
  await writeFile(`${directory}/annotation-action-menu-results.json`, JSON.stringify(result, null, 2));
  console.log(result);
  return result;
}

async function checkSentenceDiscussion(page, directory) {
  const item = '.aipm-anno__item';
  const filter = '.aipm-anno__filter select';
  const count = () => page.evaluate(selector => document.querySelectorAll(selector).length, item);
  for (const [target, body] of [
    ['.md-content__inner > p:nth-of-type(2) strong', '检索和生成可以分别评估。'],
    ['mark.aipm-anno-mark[data-color="reader"]', '先查资料，再组织答案。'],
  ]) {
    await page.evaluate(selector => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(selector));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, target);
    await page.waitForSelector('.aipm-anno__tb-annotate', { state: 'visible' });
    await page.click('.aipm-anno__tb-annotate');
    await page.fill('form[data-editor="create"] textarea', body);
    await page.click('form[data-editor="create"] button[type="submit"]');
    await page.waitForFunction(text => [...document.querySelectorAll('.aipm-anno__item-body')]
      .some(node => node.textContent === text), body);
  }
  assert.equal(await count(), 3);
  const layout = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.aipm-anno__item')];
    const boxes = cards.map(node => node.getBoundingClientRect());
    const quote = cards[2].querySelector('.aipm-anno__item-quote');
    const ink = quote.querySelector('.aipm-anno__quote-ink');
    const source = document.querySelector('.md-content__inner > p:nth-of-type(2) strong');
    return {
      shared: cards[0].querySelector('.aipm-anno__item-quote').innerText ===
        cards[1].querySelector('.aipm-anno__item-quote').innerText,
      longQuote: !cards[0].querySelector('.aipm-anno__quote-context'),
      exact: ink.textContent === source.textContent && quote.ariaLabel === '跳到正文:' + ink.textContent,
      context: quote.textContent.length > ink.textContent.length &&
        source.parentElement.textContent.includes(quote.textContent.replace(/^…|…$/g, '')) &&
        [...quote.querySelectorAll('.aipm-anno__quote-context')].every(node =>
          getComputedStyle(node).color !== getComputedStyle(ink).color),
      separate: boxes.slice(1).every((rect, index) => rect.top - boxes[index].bottom >= 8),
      borders: cards.every(card => parseFloat(getComputedStyle(card).borderTopWidth) > 0),
      unlocated: cards.some(card => card.innerText.includes('未定位')),
    };
  });
  assert.deepEqual(layout, { shared: true, longQuote: true, exact: true, context: true,
    separate: true, borders: true, unlocated: false });
  for (const width of [320, 390, 1280]) {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitForPanel(page);
    const line = await page.evaluate(() => {
      const quote = document.querySelector('.aipm-anno__quote-context').parentElement;
      const ink = quote.querySelector('.aipm-anno__quote-ink');
      const box = quote.getBoundingClientRect();
      const highlight = ink.getBoundingClientRect();
      return {
        singleLine: box.height <= parseFloat(getComputedStyle(quote).lineHeight) + 1,
        fits: quote.scrollWidth <= quote.clientWidth + 1,
        complete: highlight.left >= box.left - 1 && highlight.right <= box.right + 1 &&
          ink.scrollWidth <= ink.clientWidth + 1,
      };
    });
    assert.deepEqual(line, { singleLine: true, fits: true, complete: true }, String(width));
  }
  await page.screenshot({ path: directory + '/annotation-list.png' });
  await page.click('mark.aipm-anno-mark[data-group="local"] >> nth=0');
  assert.equal(await count(), 2);
  await page.selectOption(filter, 'public');
  assert.equal(await count(), 1);
  assert.equal(await page.evaluate(() => document.querySelector('mark.aipm-anno-mark').dataset.color), 'reader');
  await page.selectOption(filter, 'all');
  await page.click('.aipm-anno__all-passages');
  assert.equal(await count(), 3);
  await page.press('mark.aipm-anno-mark[data-group="local"] >> nth=1', 'Enter');
  assert.equal(await count(), 1);
  await page.click('.aipm-anno__all-passages');
  await page.selectOption(filter, 'local');
  for (const remaining of [1, 0]) {
    await page.click('.aipm-anno__item button[data-action="options"] >> nth=0');
    await page.click('.aipm-anno__toolmenu:popover-open button[data-action="delete"]');
    await page.click('.aipm-anno__delete-confirm');
    await page.waitForFunction(n => document.querySelectorAll('.aipm-anno__item').length === n, remaining);
  }
  await page.selectOption(filter, 'all');
}
