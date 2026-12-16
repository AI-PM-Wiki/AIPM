import assert from 'node:assert/strict';
import { waitForEditorLayout } from './editor_input_trace.mjs';

const publicPath = user => '/account/#user/' + user.githubId + '/ai/rag/';

async function checkPublicContent(page, user) {
  await page.waitForSelector('.uc-public .uc-note', { state: 'visible' });
  const state = await page.evaluate(() => ({
    author: document.querySelector('.uc-profile .uc-name').innerText,
    content: [...document.querySelectorAll('.uc-note .uc-body')].map(item => item.innerText).sort(),
    personal: document.querySelectorAll('.uc-nav, .uc-growth, .uc-library, .uc-actions, .uc-profile button, .uc-note button').length,
    article: document.querySelector('.uc-profile .uc-source').pathname,
  }));
  assert.deepEqual(state, {
    author: user.login, content: ['Reply public', 'Username UI public'], personal: 0, article: '/ai/rag/',
  });
}

async function checkPersonalLists(page, config, user, resize) {
  const nav = route => '.uc-nav-link[href="#' + route + '"]';
  const search = '.uc-tools input[type="search"]';
  const scope = '.uc-tools select';
  const bodies = () => page.evaluate(() => [...document.querySelectorAll('.uc-note .uc-body')]
    .map(node => node.innerText).sort());
  for (const route of ['annotations', 'comments', 'replies']) {
    await page.click(nav(route));
    await page.waitForSelector(nav(route) + '[aria-current="page"]', { state: 'visible' });
    await page.waitForSelector(search, { state: 'visible' });
    await page.fill(search, 'RAG 基础');
    if (route === 'annotations') {
      assert.deepEqual(await bodies(), []);
      continue;
    }
    const prefix = route === 'comments' ? 'Username UI ' : 'Reply ';
    const extra = route === 'replies' ? ['Reply after recased', 'Reply after renamed'] : [];
    const labels = ['public', 'private', 'local'];
    assert.deepEqual(await bodies(), [...labels.map(label => prefix + label), ...extra].sort());
    for (const label of labels) {
      const name = { public: '公开', private: '私有', local: '仅本机' }[label];
      await page.click(scope);
      await page.click(`.aipm-select-list:popover-open [role="option"]:text-is("${name}")`);
      assert.deepEqual(await bodies(), [prefix + label, ...(label === 'local' ? extra : [])].sort());
    }
    await page.selectOption(scope, 'all');
    for (const width of [1280, 390, 320]) {
      await resize(width);
      await page.evaluate(width => document.body.setAttribute('data-md-color-scheme', width === 390 ? 'slate' : 'default'), width);
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('.uc-nav, .uc-nav-link, .uc-tools, .uc-note, .uc-context')]
        .every(node => node.scrollWidth <= node.clientWidth + 1 && node.getBoundingClientRect().right <= innerWidth + 1)));
      await page.screenshot({ path: config.directory + '/personal-' + route + '-' + width + '.png' });
    }
    await resize(1280);
  }
  await page.selectOption(scope, 'private');
  assert.equal(await page.evaluate(() => document.querySelector('.uc-context .uc-muted').innerText),
    '回复 ' + user.login + ' 的评论');
  assert.equal(await page.evaluate(() => document.querySelector('.uc-excerpt').innerText), 'Username UI private');
  await page.click('.uc-note .uc-source');
  await page.waitForURL(config.site + '/ai/rag/');
  await page.waitForFunction(() => document.activeElement.matches('[data-reply-id]') &&
    document.activeElement.querySelector('.aipm-anno__reply-body').innerText === 'Reply private');
}

export async function checkOwnProfile(page, config, user, resize) {
  const { site } = config;
  await page.click('.aipm-anno__publish .aipm-anno__cavatar');
  await page.waitForURL(site + '/account/#profile');
  await page.waitForSelector('.uc-profile .uc-name', { state: 'visible' });
  assert.equal(await page.evaluate(() => document.querySelector('.uc-profile .uc-name').innerText), user.login);
  await checkPersonalLists(page, config, user, resize);
  await page.goto(site + publicPath(user));
  await checkPublicContent(page, user);
  await page.click('.uc-home');
  await page.waitForURL(site + '/ai/rag/');
}

export async function checkPublicProfile(page, config, user, publicCard, resize) {
  const path = publicPath(user);
  const links = await page.evaluate(selector => [...document.querySelectorAll(selector +
    ' :is(.aipm-anno__cavatar, .aipm-anno__cname, .aipm-anno__reply-who)')].map(a => a.getAttribute('href')), publicCard);
  assert.deepEqual(links, Array(4).fill(path));
  await page.press(publicCard + ' .aipm-anno__reply-head .aipm-anno__cavatar', 'Enter');
  await page.waitForURL(config.site + path);
  await checkPublicContent(page, user);
  for (const width of [1280, 390, 320]) {
    await resize(width);
    await page.evaluate(width => document.body.setAttribute('data-md-color-scheme', width === 390 ? 'slate' : 'default'), width);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.uc-public, .uc-profile, .uc-note')]
      .every(node => node.scrollWidth <= node.clientWidth + 1 && node.getBoundingClientRect().right <= innerWidth + 1)));
    await page.waitForFunction(() => document.querySelector('.uc-public').getAnimations({subtree: true})
      .every(animation => animation.playState !== 'running'));
    await page.screenshot({path: config.directory + '/public-profile-' + width + '.png'});
  }
  await page.click('.uc-note .uc-source:text-is("查看原回复")');
  await page.waitForURL(config.site + '/ai/rag/');
  await page.waitForFunction(() => document.activeElement.matches('[data-reply-id]') &&
    document.activeElement.querySelector('.aipm-anno__reply-body').innerText === 'Reply public');
  const avatar = publicCard + ' .aipm-anno__chead .aipm-anno__cavatar';
  assert.ok((await waitForEditorLayout(page, avatar)).ready);
  await page.click(avatar);
  await page.waitForURL(config.site + path);
  await checkPublicContent(page, user);
  await page.goto(config.site + '/account/#user/0/ai/rag/');
  await page.waitForSelector('.uc-public .uc-empty:text-is("公开主页地址无效。")', { state: 'visible' });
  await page.goto(config.site + '/account/#user/' + user.githubId + '/ai/evaluation/');
  await page.waitForSelector('.uc-public .uc-empty:text-is("这位用户在本文中暂无公开互动。")', { state: 'visible' });
  assert.equal(await page.evaluate(() => document.querySelectorAll('.uc-note, .uc-profile, .uc-library').length), 0);
  await page.click('.uc-public a[href="#profile"]');
  await page.waitForSelector('.uc-layout:not(.uc-public) .uc-profile', { state: 'visible' });
  assert.equal(await page.evaluate(() => document.querySelector('.uc-name').innerText), '访客');
}
