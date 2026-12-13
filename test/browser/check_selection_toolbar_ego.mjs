import assert from 'node:assert/strict';

export async function checkSelectionToolbar({ page, site }) {
  const toolbar = '.aipm-anno__toolbar';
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
  await page.click('.aipm-anno__tb-style.is-active');
  assert.equal(await hidden(), false);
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
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.waitForSelector(toolbar, { state: 'hidden' });
  await page.evaluate(() => {
    const node = document.querySelector('.md-content__inner p').firstChild;
    getSelection().setBaseAndExtent(node, 1, node, 20);
    document.addEventListener('selectionchange', () => window.scrollBy(0, 60), { once: true });
  });
  await page.waitForFunction(() => window.scrollY > 0);
  await page.waitForTimeout(250);
  assert.equal(await hidden(), true);
  assert.equal(await page.evaluate(() => getSelection().isCollapsed), false);
  await page.cdp('Emulation.setEmulatedMedia', { features: [] });
  await page.cdp('Emulation.clearDeviceMetricsOverride', {});
  return result;
}
