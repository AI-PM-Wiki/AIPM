import assert from 'node:assert/strict';
import { waitForEditorLayout } from './editor_input_trace.mjs';

export async function checkSelectionToolbar({ page, site }) {
  const toolbar = '.aipm-anno__toolbar';
  const draw = '.aipm-anno__tb-draw';
  const palette = '.aipm-anno__tb-palette';
  const local = () => page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname));
  async function checkDrawn(quote) {
    const records = await local();
    assert.equal(records.length, 1);
    const [record] = records;
    assert.equal(record.body, '');
    assert.equal(record.visibility, 'local');
    const state = await page.evaluate(draw => {
      const marks = [...document.querySelectorAll('mark.aipm-anno-mark[data-group="local"]')];
      const button = document.querySelector(draw);
      return {
        text: marks.map(mark => mark.textContent).join(''),
        ids: [...new Set(marks.map(mark => mark.dataset.annoId))],
        color: marks[0].dataset.color, style: marks[0].dataset.style,
        label: button.innerText.trim(), pressed: button.getAttribute('aria-pressed'),
        panel: document.querySelector('.aipm-anno').getAttribute('aria-hidden'),
        collapsed: getSelection().isCollapsed,
      };
    }, draw);
    assert.deepEqual(state, { text: quote, ids: [record.id], color: record.color, style: record.style,
      label: '删除划线', pressed: 'true', panel: 'true', collapsed: true });
    return record;
  }
  async function checkRemoved() {
    await page.waitForSelector('mark.aipm-anno-mark[data-group="local"]', { state: 'detached' });
    assert.deepEqual(await local(), []);
    assert.equal(await hidden(), true);
  }
  async function checkPalette(expanded) {
    const state = await page.evaluate(({ draw, palette }) => {
      const picker = document.querySelector(palette);
      return [document.querySelector(draw).getAttribute('aria-expanded'),
        picker.hidden, getComputedStyle(picker).visibility];
    }, { draw, palette });
    assert.deepEqual(state, [String(expanded), !expanded, expanded ? 'visible' : 'hidden']);
  }
  async function checkBounds(below) {
    await page.waitForFunction(selector => document.querySelector(selector)
      .getAnimations({ subtree: true }).length === 0, toolbar);
    const fits = await page.evaluate(({ toolbar, palette, below }) => {
      const bar = document.querySelector(toolbar);
      const tools = document.querySelector(palette);
      const top = document.querySelector('.md-header').getBoundingClientRect().bottom;
      const row = bar.getBoundingClientRect();
      const menu = tools.getBoundingClientRect();
      const buttons = [...bar.querySelectorAll('button')];
      return buttons.length === 12 && buttons.every(button => {
        const box = button.getBoundingClientRect();
        if (button.parentElement === bar && (box.width < 44 || box.height < 44)) return false;
        return box.left >= 8 && box.right <= innerWidth - 8 && box.top >= top &&
          box.bottom <= innerHeight - 8 && button.contains(document.elementFromPoint(
            box.left + box.width / 2, box.top + box.height / 2));
      }) && (below ? menu.top > row.bottom : menu.bottom < row.top);
    }, { toolbar, palette, below });
    assert.ok(fits, 'The toolbar and all palette controls must be reachable');
  }
  const visible = () => page.waitForSelector(toolbar, { state: 'visible', timeout: 3000 });
  const hidden = () => page.evaluate(selector => document.querySelector(selector).hidden, toolbar);
  const width = value => page.cdp('Emulation.setDeviceMetricsOverride',
    { width: value, height: 900, deviceScaleFactor: 1, mobile: false });
  const motion = value => page.cdp('Emulation.setEmulatedMedia',
    { features: [{ name: 'prefers-reduced-motion', value }] });
  await width(1280);
  await motion('no-preference');
  await page.goto(site + '/ai/rag/');
  await page.waitForFunction(() => window.__aipmAnno && window.__aipmIntegrityReady);
  const { x, y } = await page.evaluate(selector => {
    const bar = document.querySelector(selector);
    window.toolbarAnimations = [];
    bar.addEventListener('animationend', event => window.toolbarAnimations.push(event.elapsedTime));
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('.md-content__inner p').firstChild);
    const line = range.getClientRects()[0];
    return { x: line.left + 2, y: line.top + line.height / 2 };
  }, toolbar);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 100, y);
  await page.waitForFunction(() => !getSelection().isCollapsed);
  const first = await page.evaluate(() => getSelection().toString());
  await page.waitForTimeout(250);
  assert.equal(await hidden(), true);
  await page.mouse.move(x + 210, y);
  await page.waitForFunction(value => getSelection().toString() !== value, first);
  assert.equal(await hidden(), true);
  await page.mouse.up();
  await visible();
  await page.waitForFunction(() => window.toolbarAnimations.length > 0);
  assert.deepEqual(await page.evaluate(() => window.toolbarAnimations), [.15]);
  const quote = await page.evaluate(() => getSelection().toString());
  assert.deepEqual(await page.evaluate(selector => [...document.querySelector(selector)
    .querySelectorAll(':scope > button')].map(button => button.innerText.trim()), toolbar),
  ['划线', '写批注', '问助手', '取消']);
  await checkPalette(false);
  await page.click(draw);
  const firstMark = await checkDrawn(quote);
  await checkPalette(true);
  await checkBounds(false);
  await page.click(palette + ' button[data-style="both"]');
  await page.click(palette + ' button[data-color="blue"]');
  const changed = await checkDrawn(quote);
  assert.deepEqual([changed.id, changed.style, changed.color], [firstMark.id, 'both', 'blue']);
  await page.click(draw);
  await checkRemoved();
  await checkPalette(false);
  await page.evaluate(() => {
    const node = document.querySelector('.md-content__inner p').firstChild;
    getSelection().setBaseAndExtent(node, 2, node, 14);
  });
  await visible();
  const keyboardQuote = await page.evaluate(() => getSelection().toString());
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(selector => document.activeElement.matches(selector), draw), true);
  await page.keyboard.press('Enter');
  await checkPalette(true);
  const keyboardMark = await checkDrawn(keyboardQuote);
  assert.deepEqual([keyboardMark.style, keyboardMark.color], ['both', 'blue']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  assert.ok(await page.evaluate(() => document.activeElement.matches('.aipm-anno__swatch:last-child')));
  await page.keyboard.press('Escape');
  await checkPalette(false);
  assert.equal(await page.evaluate(selector => document.activeElement.matches(selector), draw), true);
  assert.equal(await hidden(), false);
  await page.keyboard.press('Enter');
  await checkRemoved();

  await page.evaluate(() => {
    const node = document.querySelector('.md-content__inner p').firstChild;
    getSelection().setBaseAndExtent(node, 2, node, 12);
  });
  await visible();
  await page.keyboard.press('Escape');
  assert.equal(await hidden(), true);
  const before = await page.evaluate(() => getSelection().toString());
  await page.keyboard.down('Shift');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(value => getSelection().toString() !== value, before);
  await page.waitForTimeout(250);
  assert.equal(await hidden(), true);
  await page.keyboard.up('Shift');
  await visible();
  await page.click('.aipm-anno__tb-cancel');
  assert.equal(await hidden(), true);
  assert.equal(await page.evaluate(() => getSelection().isCollapsed), true);

  await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('.md-content__inner p strong')));
  await visible();
  await page.click(draw);
  const saved = await local();
  await page.click('.aipm-anno__tb-annotate');
  const editor = 'form[data-editor="edit"]';
  await page.waitForSelector(editor, { state: 'visible' });
  await page.fill(editor + ' textarea', '给划线添加笔记');
  assert.ok((await waitForEditorLayout(page, editor + ' button[type="submit"]')).ready);
  await page.click(editor + ' button[type="submit"]');
  await page.waitForSelector(editor, { state: 'detached' });
  const updated = await local();
  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, saved[0].id);
  assert.equal(updated[0].body, '给划线添加笔记');
  await page.waitForFunction(() => !document.querySelector('.aipm-anno').getAnimations().length);
  await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('mark.aipm-anno-mark')));
  await visible();
  assert.equal(await page.evaluate(selector => document.querySelector(selector).innerText.trim(), draw), '划线');
  await page.click('.aipm-anno__tb-cancel');
  await page.click('.aipm-anno__item button[data-action="options"]');
  await page.click('.aipm-anno__toolmenu:popover-open button[data-action="delete"]');
  await page.click('.aipm-anno__delete-confirm');
  await checkRemoved();
  await page.click('.aipm-anno__close');
  await page.waitForFunction(() => !document.querySelector('.aipm-anno').getAnimations().length);

  await motion('reduce');
  await width(320);
  await page.waitForFunction(() => innerWidth === 320);
  await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  const contact = await page.evaluate(() => {
    const rect = document.querySelector('.md-content__inner p').getBoundingClientRect();
    return { x: rect.left + 56, y: rect.top + 12 };
  });
  await page.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [contact] });
  await page.evaluate(() => {
    const node = document.querySelector('.md-content__inner p').firstChild;
    getSelection().setBaseAndExtent(node, 2, node, 12);
  });
  await page.waitForTimeout(180);
  assert.equal(await hidden(), true);
  await page.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await visible();
  await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
  const result = await page.evaluate(selector => {
    const bar = document.querySelector(selector);
    const rect = bar.getBoundingClientRect();
    return { width: rect.width, inside: rect.left >= 8 && rect.right <= innerWidth - 8,
      animation: getComputedStyle(bar).animationName };
  }, toolbar);
  assert.equal(result.inside, true);
  assert.equal(result.animation, 'none');
  const touchQuote = await page.evaluate(() => getSelection().toString());
  await page.click(draw);
  await checkDrawn(touchQuote);
  await checkPalette(true);
  await checkBounds(false);
  await page.click(draw);
  await checkRemoved();
  await checkPalette(false);
  await page.evaluate(() => new Promise(resolve => {
    const rect = document.querySelector('.md-content__inner p').getBoundingClientRect();
    document.addEventListener('scrollend', () => resolve(true), { once: true });
    scrollBy({ top: rect.top - 105, behavior: 'instant' });
  }));
  assert.ok(await page.evaluate(() =>
    Math.abs(document.querySelector('.md-content__inner p').getBoundingClientRect().top - 105) < 2));
  await page.evaluate(() => {
    const node = document.querySelector('.md-content__inner p').firstChild;
    getSelection().setBaseAndExtent(node, 0, node, 15);
  });
  await visible();
  await page.click(draw);
  await checkBounds(true);
  await page.click('.aipm-anno__tb-cancel');
  assert.equal((await local()).length, 1);
  await page.evaluate(() => {
    const mark = document.querySelector('mark.aipm-anno-mark');
    getSelection().selectAllChildren(mark);
  });
  await visible();
  await checkPalette(true);
  await page.click(draw);
  await checkRemoved();
  const initialScroll = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => {
    const node = document.querySelector('.md-content__inner p').firstChild;
    getSelection().setBaseAndExtent(node, 1, node, 20);
    document.addEventListener('selectionchange', () => window.scrollBy(0, 60), { once: true });
  });
  await page.waitForFunction(initial => window.scrollY > initial, initialScroll);
  await page.waitForTimeout(250);
  assert.equal(await hidden(), true);
  assert.equal(await page.evaluate(() => getSelection().isCollapsed), false);
  await page.cdp('Emulation.setEmulatedMedia', { features: [] });
  await page.cdp('Emulation.clearDeviceMetricsOverride', {});
  return result;
}
