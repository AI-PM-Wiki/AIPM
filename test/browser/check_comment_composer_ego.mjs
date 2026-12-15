import assert from 'node:assert/strict';
import { waitForEditorLayout } from './editor_input_trace.mjs';

const form = '.aipm-anno__publish';
const field = form + ' textarea';
const submit = form + ' button[type="submit"]';
const compact = form + '[data-expanded="false"]';
const expanded = form + '[data-expanded="true"]';

async function layout(page, isOpen) {
  await page.waitForSelector(isOpen ? expanded : compact, { state: 'visible' });
  assert.ok((await waitForEditorLayout(page, field)).ready);
  const state = await page.evaluate(selector => {
    const editor = document.querySelector(selector);
    const panel = editor.closest('#aipm-annotations');
    const list = panel.querySelector('.aipm-anno__list');
    const avatar = editor.querySelector('.aipm-anno__cavatar');
    const input = editor.querySelector('textarea');
    const controls = [...editor.querySelectorAll('.aipm-anno__visbtn,.aipm-anno__cancel,.aipm-anno__save')];
    const position = node => node.getBoundingClientRect();
    return {
      count: panel.querySelectorAll(selector).length,
      inputHeight: position(input).height,
      focused: document.activeElement === input,
      aligned: position(avatar).right < position(input).left &&
        Math.abs(position(avatar).top + position(avatar).height / 2 - position(input).top - 22) <= 2,
      above: editor.nextElementSibling === list && position(editor).bottom <= position(list).top + 1,
      fits: [input, ...controls].every(node => {
        const rect = position(node);
        return rect.width >= 44 && rect.height >= 44 && rect.top >= 0 && rect.bottom <= innerHeight + 1 &&
          rect.left >= position(panel).left && rect.right <= position(panel).right + 1;
      }),
      scrollable: list.scrollHeight > list.clientHeight,
      controls: controls.length,
      disabled: editor.querySelector('[type=submit]')?.disabled,
      text: input.value,
      snap: panel.dataset.snap,
      width: innerWidth,
      height: innerHeight,
    };
  }, form);
  assert.equal(state.count, 1);
  assert.ok(state.aligned && state.above && state.fits, JSON.stringify(state));
  assert.equal(state.controls, isOpen ? 3 : 0);
  if (!isOpen) assert.ok(state.inputHeight <= 50, JSON.stringify(state));
  if (isOpen && state.width < 768) assert.equal(state.snap, 'expanded');
  return state;
}

export async function checkCommentComposer(page, site) {
  await page.goto(site + '/ai/evaluation/');
  await page.waitForFunction(() => window.__aipmIntegrityReady === true && window.__aipmAnno);
  assert.equal(await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname).length), 0);
  await page.click('.aipm-anno-entry');
  assert.ok((await waitForEditorLayout(page, '.aipm-anno__title')).ready);
  await page.click('.aipm-anno__title');
  assert.equal((await layout(page, false)).focused, false);
  await page.focus('.aipm-anno__filter select');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '/account/#profile');
  await page.keyboard.press('Tab');
  const editor = await layout(page, true);
  assert.ok(editor.focused && editor.disabled && editor.inputHeight > 44);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(s => document.querySelector(s).value, field), '\n');
  await page.click('.aipm-anno__empty');
  assert.equal((await layout(page, false)).text, '');
  await page.click(field);
  await page.click(form + ' .aipm-anno__visbtn');
  await page.waitForSelector(form + ' [role=listbox]:popover-open', { state: 'visible' });
  await page.keyboard.press('Escape');
  assert.equal((await layout(page, true)).disabled, true);
  await page.focus(field);
  const text = '评测时可以分别统计检索命中率和答案准确率。';
  await page.keyboard.insertText(text);
  await page.keyboard.press('Escape');
  assert.equal((await layout(page, false)).text, text);
  await page.click(field);
  await page.keyboard.press('Control+Enter');
  await page.waitForSelector('.aipm-anno__comment', { state: 'visible' });
  assert.equal((await layout(page, false)).text, '');
  assert.deepEqual(await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname)
    .map(item => [item.target.scope, item.body, item.visibility])), [['page', text, 'local']]);

  await page.click(field);
  await page.click('.aipm-anno__comment [data-action="options"]');
  await layout(page, false);
  assert.ok(await page.evaluate(() => {
    const menu = document.querySelector('.aipm-anno__toolmenu:popover-open');
    if (!menu?.contains(document.activeElement)) return false;
    const trigger = document.querySelector('.aipm-anno__comment [data-action="options"]');
    const rect = menu.getBoundingClientRect();
    const anchor = trigger.getBoundingClientRect();
    return Math.min(Math.abs(rect.top - anchor.bottom), Math.abs(rect.bottom - anchor.top)) <= 6;
  }), 'comment options stay open at the trigger after the empty field contracts');
  await page.keyboard.press('Escape');
  await page.click(field);
  const draft = '样本是否覆盖了低频需求？';
  await page.fill(field, draft);
  const opening = page.waitForEvent('popup');
  await page.click(form + ' .aipm-anno__cavatar');
  const profile = await opening;
  await profile.waitForURL(site + '/account/#profile');
  await profile.waitForSelector('.uc-profile .uc-name', { state: 'visible' });
  assert.equal(await profile.evaluate(() => document.querySelector('.uc-name').innerText), '访客');
  await page.cdp('Page.bringToFront');
  await page.waitForFunction(() => document.visibilityState === 'visible');
  assert.equal((await layout(page, true)).text, draft);
  await page.click('.aipm-anno__sort-btn:not(.is-active)');
  assert.equal((await layout(page, true)).text, draft);
  await page.selectOption('.aipm-anno__filter select', 'local');
  assert.equal((await layout(page, true)).text, draft);
  await page.click('.aipm-anno__direct-reply');
  await page.fill('form[data-editor=reply] textarea', '需要按用户分组检查。');
  assert.equal((await layout(page, false)).text, draft);
  await page.click('form[data-editor=reply] .aipm-anno__cancel');
  await page.click(field);
  await page.click('.aipm-anno__title');
  assert.equal(await page.evaluate(s => !!document.querySelector(s), form), false);
  await page.click('.aipm-anno__title');
  assert.equal((await layout(page, false)).text, draft);
  await page.click(field);
  await page.click(form + ' .aipm-anno__cancel');
  assert.equal((await layout(page, false)).text, draft);

  const sizes = [[1280, 800], [960, 720], [390, 844], [320, 568], [320, 260]];
  const long = Array.from({length: 24}, (_, index) => (index + 1) + '. ' + text).join('\n');
  for (const [width, height] of sizes) {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await layout(page, false);
    await page.click(field);
    await page.fill(field, long);
    const state = await layout(page, true);
    assert.ok(state.focused && !state.disabled && state.text === long);
    await page.click(form + ' .aipm-anno__cancel');
  }
  await page.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 700, deviceScaleFactor: 1, mobile: false });
  await layout(page, false);
  await page.click(field);
  assert.equal((await layout(page, true)).text, long);
  await page.click(submit);
  await page.waitForFunction(() => document.querySelectorAll('.aipm-anno__comment').length === 2);
  assert.ok((await layout(page, false)).scrollable);
  const top = await page.evaluate(selector => document.querySelector(selector).getBoundingClientRect().top, field);
  await page.evaluate(() => {
    const list = document.querySelector('.aipm-anno__list');
    list.scrollTop = list.scrollHeight;
  });
  assert.ok(await page.evaluate(() => document.querySelector('.aipm-anno__list').scrollTop > 0));
  assert.equal(await page.evaluate(selector => document.querySelector(selector).getBoundingClientRect().top, field), top);
  await page.click(field);
  await page.fill(field, draft);
  await page.click('.aipm-anno__close');
  await page.waitForSelector('#aipm-annotations', { state: 'hidden' });
  await page.click('.aipm-anno-entry');
  assert.equal((await layout(page, true)).text, draft);
  return sizes;
}
