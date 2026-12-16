import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { checkSelectionToolbar } from './check_selection_toolbar_ego.mjs';
import { checkCommentComposer } from './check_comment_composer_ego.mjs';
import { checkOwnProfile, checkPublicProfile } from './check_author_profile_ego.mjs';
import { checkAnnotationByline, checkVisibilityIcon } from './check_action_menu_ego.mjs';

export async function checkAnnotationUi(configPath, phase, spaceId) {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const resultPath = `${config.directory}/results.json`;
  const result = phase === 'empty' ? { emptyViews: 0 } : JSON.parse(await readFile(resultPath, 'utf8'));
  const task = await taskSpace(result.spaceId ?? spaceId ?? `Annotation filters and profiles ${new URL(config.site).port}`);
  result.spaceId = task.spaceId;
  console.log({ phase, spaceId: task.spaceId });
  const page = task.page('p1');
  if (phase === 'empty') {
    result.selectionToolbar = await checkSelectionToolbar({ page, site: config.site });
  }

  async function ready() {
    await page.waitForFunction(() => window.__aipmIntegrityReady === true && window.__aipmAnnoAuth);
    await page.evaluate(() => window.__aipmAnnoAuth.ready());
  }
  async function open(mode) {
    if (await page.evaluate(() => document.querySelector('.aipm-anno-entry').getAttribute('aria-expanded') === 'false')) {
      await page.click('.aipm-anno-entry');
    }
    await page.waitForFunction(() => !document.querySelector('.aipm-anno').getAnimations()
      .some(animation => animation.playState === 'running'));
    const current = await page.evaluate(() => document.querySelector('.aipm-anno__title-label').textContent);
    if (current !== mode) await page.click('.aipm-anno__title');
  }
  const filter = '.aipm-anno__filter select';
  const options = [['all', '全部'], ['public', '公开'], ['private', '私有'], ['local', '仅本机']];
  async function checkFilterDivider() {
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForFunction(() => !document.querySelector('.md-container').getAnimations()
      .some(animation => animation.playState === 'running'));
    const lines = await page.evaluate(() => {
      const nav = document.querySelector('.md-header__line');
      const filters = document.querySelector('.aipm-anno__filters');
      const left = nav.getBoundingClientRect();
      const right = filters.getBoundingClientRect();
      const panel = document.querySelector('.aipm-anno').getBoundingClientRect();
      const border = getComputedStyle(filters);
      return {
        gap: panel.left - left.right,
        nav: [left.top, left.bottom, getComputedStyle(nav).borderTopColor],
        filters: [right.bottom - parseFloat(border.borderBottomWidth), right.bottom, border.borderBottomColor],
      };
    });
    assert.ok(Math.abs(lines.gap) < 0.5, JSON.stringify(lines));
    assert.deepEqual(lines.filters, lines.nav);
  }
  async function checkList(mode, visibility, comments = []) {
    const state = await page.evaluate(selector => {
      const panel = document.querySelector('.aipm-anno');
      const list = panel.querySelector('.aipm-anno__list');
      const selects = panel.querySelectorAll(selector);
      const select = selects[0];
      const bounds = list.getBoundingClientRect();
      const smart = panel.querySelector('.aipm-anno__group-smart');
      const empty = [...list.querySelectorAll('.aipm-anno__empty')];
      const cards = [...list.querySelectorAll('article[data-anno-id]')];
      const boxes = cards.map(card => card.getBoundingClientRect());
      return {
        filters: selects.length, label: select.getAttribute('aria-label'), value: select.value,
        options: [...select.options].map(option => [option.value, option.label]),
        smart: !!smart?.getClientRects().length,
        fits: [panel, panel.querySelector('.aipm-anno__filters'), list, ...cards]
          .every(node => node.scrollWidth <= node.clientWidth + 1),
        inViewport: bounds.left >= 0 && bounds.right <= innerWidth + 1 && select.offsetWidth > 0,
        empty: empty.map(node => node.innerText.trim()),
        login: empty[0]?.querySelector('button')?.innerText.trim(),
        sort: !!panel.querySelector('.aipm-anno__filters .aipm-anno__sort'),
        cardHeaders: cards.every(card => {
          const head = card.querySelector('.aipm-anno__chead');
          const actions = card.querySelector('.aipm-anno__item-actions');
          const body = card.querySelector('.aipm-anno__cbody').getBoundingClientRect();
          return head.querySelector('.aipm-anno__cavatar') && actions.querySelector('time') &&
            head.querySelector('.aipm-anno__vischip') && actions.querySelector('[data-action="like"]') &&
            actions.querySelector('.aipm-anno__direct-reply') && actions.querySelector('[data-action="options"]') &&
            head.scrollWidth <= head.clientWidth + 1 && head.getBoundingClientRect().bottom <= body.top &&
            actions.getBoundingClientRect().top >= body.bottom;
        }),
        comments: cards.map(card => card.querySelector('.aipm-anno__cbody').innerText),
        contained: boxes.every(box => box.width > 0 && box.left > bounds.left && box.right < bounds.right),
        divided: cards.slice(0, -1).every(card => parseFloat(getComputedStyle(card).borderBottomWidth) > 0),
        gaps: cards.slice(1).map((card, i) => card.querySelector('.aipm-anno__chead').getBoundingClientRect().top -
          cards[i].lastElementChild.getBoundingClientRect().bottom),
      };
    }, filter);
    assert.equal(state.filters, 1);
    assert.equal(state.label, '筛选' + mode);
    assert.deepEqual(state.options, options);
    assert.equal(state.value, visibility);
    assert.equal(state.smart, mode === '批注');
    assert.ok(state.fits && state.inViewport, JSON.stringify(state));
    assert.deepEqual(state.comments.sort(), comments.map(value => 'Username UI ' + value).sort());
    assert.equal(state.sort, comments.length > 0);
    assert.equal(state.cardHeaders, true);
    if (comments.length === 0) {
      assert.equal(state.empty.length, 1);
      assert.ok(state.empty[0].length > 0);
      if (visibility === 'private') assert.equal(state.login, '登录 GitHub');
    } else {
      assert.equal(state.empty.length, 0);
      assert.ok(state.contained && state.divided && state.gaps.every(gap => gap >= 8), JSON.stringify(state));
    }
  }
  async function resize(width) {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.waitForFunction(width => innerWidth === width && document.documentElement.classList
      .contains(width === 1280 ? 'aipm-anno-mode--dock' : 'aipm-anno-mode--sheet'), width);
  }
  async function card(body) {
    const id = await page.evaluate(body => [...document.querySelectorAll('article[data-anno-id]')]
      .find(item => item.textContent.includes(body))?.dataset.annoId, body);
    assert.ok(id, body);
    return `article[data-anno-id="${id}"]`;
  }
  async function reply(body, text) {
    const selector = await card(body);
    await page.click(`${selector} .aipm-anno__direct-reply`);
    await page.fill('form[data-editor="reply"] textarea', text);
    await page.click('form[data-editor="reply"] button[type="submit"]');
    await page.waitForFunction(text => [...document.querySelectorAll('.aipm-anno__reply-body')]
      .some(node => node.textContent.includes(text)), text);
  }
  async function checkQuickHighlight(visibility, login) {
    const draw = '.aipm-anno__tb-draw';
    const mark = 'mark.aipm-anno-mark[data-group="' + visibility + '"]:not([aria-busy])';
    const quote = await page.evaluate(() => {
      const node = document.querySelector('.md-content__inner p strong');
      getSelection().selectAllChildren(node);
      return node.textContent;
    });
    await page.waitForSelector(draw, { state: 'visible' });
    await page.click(draw);
    await page.waitForSelector(mark, { state: 'visible' });
    assert.equal(await page.evaluate(selector => document.querySelector(selector).textContent, mark), quote);
    const id = await page.evaluate(selector => document.querySelector(selector).dataset.annoId, mark);
    const palette = '.aipm-anno__tb-palette';
    const color = visibility === 'private' ? 'green' : 'pink';
    const style = visibility === 'private' ? 'highlight' : 'underline';
    await page.click(palette + ' button[data-style="' + style + '"]');
    await page.click(palette + ' button[data-color="' + color + '"]');
    await page.waitForFunction(({ mark, color, style }) => {
      const node = document.querySelector(mark);
      return node && node.dataset.color === color && node.dataset.style === style;
    }, { mark, color, style });
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.aipm-anno__item')]
      .map(card => card.dataset.annoId)), [id]);
    await checkAnnotationByline(page, login);
    await page.click(draw);
    await page.waitForSelector(mark, { state: 'detached' });
    assert.equal(await page.evaluate(() => document.querySelectorAll('.aipm-anno__item').length), 0);
    await open('评论');
  }
  async function verifyUsernames(login) {
    const names = await page.evaluate(() => [...document.querySelectorAll(
      '.aipm-anno__cname, .aipm-anno__iname, .aipm-anno__reply-who')]
      .map(node => ({ text: node.textContent, href: node.getAttribute('href'),
        transform: getComputedStyle(node).textTransform })));
    assert.ok(names.length >= 2);
    assert.ok(names.every(name => name.text === login));
    assert.ok(names.every(name => name.href === '/account/#profile'));
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.aipm-anno__cavatar')].every(avatar =>
      avatar.getAttribute('href') === '/account/#profile' && avatar.getAttribute('aria-label') === '进入我的用户中心')));
    assert.ok(names.every(name => name.transform === 'none'));
    const account = await page.evaluate(() => ({
      label: document.querySelector('.aipm-anno__account').getAttribute('aria-label'),
      initial: document.querySelector('.aipm-anno__avatar--letter')?.textContent,
      authorInitials: [...document.querySelectorAll('.aipm-anno__cavatar.is-letter')]
        .map(node => node.textContent),
    }));
    assert.equal(account.label, `账号:${login}`);
    assert.equal(account.initial, login.charAt(0));
    assert.ok(account.authorInitials.every(initial => initial === login.charAt(0)));
    return names;
  }

  await page.goto(config.site + '/ai/rag/');
  await ready();
  /* 每个阶段都从桌面宽度开始。 */
  await resize(1280);
  console.log(await page.snapshot());

  if (phase === 'empty') {
    for (const width of [1280, 390, 320]) {
      await resize(width);
      for (const scheme of ['default', 'slate']) {
        await page.evaluate(scheme => document.body.setAttribute('data-md-color-scheme', scheme), scheme);
        for (const mode of ['批注', '评论']) {
          await open(mode);
          if (width === 1280) await checkFilterDivider();
          await checkList(mode, 'all');
          for (const value of ['public', 'private', 'local', 'all']) {
            await page.click(filter);
            const menu = '.aipm-select-list:popover-open';
            await page.waitForSelector(menu, { state: 'visible' });
            const label = options.find(([key]) => key === value)[1];
            await page.click(`${menu} [role="option"]:text-is("${label}")`);
            await checkList(mode, value);
          }
          result.emptyViews++;
          console.log({ width, scheme, mode, emptyViews: result.emptyViews });
        }
      }
    }
    await resize(1280);
    await open('评论');
    await page.selectOption(filter, 'public');
    await open('批注');
    await checkList('批注', 'all');
    await page.selectOption(filter, 'local');
    await open('评论');
    await checkList('评论', 'public');
    await open('批注');
    await checkList('批注', 'local');
    await page.reload();
    await ready();
    for (const mode of ['批注', '评论']) {
      await open(mode);
      await checkList(mode, 'all');
    }
    result.emptyControls = true;
    result.composerSizes = await checkCommentComposer(page, config.site);
  } else if (phase === 'content') {
    const loginResponse = await fetch(config.api + '/api/auth/dev', { method: 'POST' });
    assert.equal(loginResponse.status, 200);
    const session = await loginResponse.json();
    await page.evaluate(session => localStorage.setItem('aipm-anno-auth', JSON.stringify(session)), session);
    await page.reload();
    await ready();
    await open('评论');
    result.originalToken = session.token;
    result.remoteIds = [];
    const scopes = ['local', 'public', 'private'];
    for (const visibility of scopes) {
      const body = `Username UI ${visibility}`;
      await page.click('.aipm-anno__publish textarea');
      await page.click('form[data-editor="comment"] .aipm-anno__visbtn');
      await page.click(`form[data-editor="comment"] [data-vis="${visibility}"]`);
      await page.fill('form[data-editor="comment"] textarea', body);
      await page.click('form[data-editor="comment"] button[type="submit"]');
      await page.waitForFunction(body => [...document.querySelectorAll('.aipm-anno__cbody')]
        .some(node => node.textContent === body), body);
      if (visibility === 'local') {
        assert.equal(await page.evaluate(() => !!document.querySelector('.aipm-anno__foldall')), false);
        const sort = '.aipm-anno__sort-btn[aria-checked="true"]';
        const previous = await page.evaluate(selector => document.querySelector(selector).dataset.sort, sort);
        await page.press(sort, 'ArrowRight');
        assert.notEqual(await page.evaluate(selector => document.querySelector(selector).dataset.sort, sort), previous);
        assert.ok(await page.evaluate(selector => document.activeElement.matches(selector), sort));
        await page.keyboard.press('ArrowLeft');
        assert.equal(await page.evaluate(selector => document.querySelector(selector).dataset.sort, sort), previous);
      }
      await reply(body, `Reply ${visibility}`);
      assert.equal(await page.evaluate(() => document.querySelectorAll('.aipm-anno__foldall button').length), 2);
      await verifyUsernames(session.user.login);
      await checkQuickHighlight(visibility, session.user.login);
      if (visibility !== 'local') {
        const records = await page.evaluate(async api => {
          const response = await fetch(api + '/api/annotations?page=/ai/rag/&scope=mine', {
            headers: { Authorization: 'Bearer ' + window.__aipmAnnoAuth.token() },
          });
          return (await response.json()).annotations;
        }, config.api);
        result.remoteIds = records.map(record => record.id).sort();
      }
    }
    result.commentViews = 0;
    for (const width of [1280, 390, 320]) {
      await resize(width);
      await open('评论');
      for (const scheme of ['default', 'slate']) {
        await page.evaluate(scheme => document.body.setAttribute('data-md-color-scheme', scheme), scheme);
        await checkList('评论', 'all', scopes);
        for (const scope of scopes) {
          await page.selectOption(filter, scope);
          await checkList('评论', scope, [scope]);
          await checkVisibilityIcon(page, '.aipm-anno__comment', scope, true);
          await verifyUsernames(session.user.login);
          assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.aipm-anno__reply-body')]
            .map(reply => reply.textContent)), ['Reply ' + scope]);
        }
        await page.selectOption(filter, 'all');
        await checkList('评论', 'all', scopes);
        result.commentViews++;
      }
    }
    const local = await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname));
    assert.equal(local[0].author.githubId, session.user.githubId);
    assert.equal(local[0].replies[0].author.githubId, session.user.githubId);
    result.beforeRename = local;
  } else if (phase === 'renamed' || phase === 'recased') {
    const response = await fetch(config.api + '/api/auth/dev', { method: 'POST' });
    assert.equal(response.status, 200);
    const renamed = await response.json();
    assert.equal(renamed.user.login, phase === 'renamed' ? 'Browser-Renamed' : 'bROWSER-rENAMED');
    const oldSession = await fetch(config.api + '/api/auth/me', {
      headers: { Authorization: 'Bearer ' + result.originalToken },
    });
    assert.equal(oldSession.status, 200);
    assert.equal((await oldSession.json()).user.login, renamed.user.login);
    await page.reload();
    await ready();
    await open('评论');
    await page.waitForFunction(() => document.querySelectorAll('.aipm-anno__comment').length === 3);
    await verifyUsernames(renamed.user.login);
    await checkList('评论', 'all', ['local', 'public', 'private']);
    const after = await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname));
    assert.deepEqual(after, result.beforeRename.map(annotation => ({ ...annotation,
      author: renamed.user, replies: annotation.replies.map(reply => ({ ...reply, author: renamed.user })),
    })));
    const mine = await fetch(config.api + '/api/annotations?page=/ai/rag/&scope=mine', {
      headers: { Authorization: 'Bearer ' + result.originalToken },
    });
    assert.equal(mine.status, 200);
    const records = (await mine.json()).annotations;
    assert.deepEqual(records.map(record => record.id).sort(), result.remoteIds);
    assert.ok(records.every(record => record.author.login === renamed.user.login &&
      record.replies[0].author.login === renamed.user.login));
    await reply('Username UI local', `Reply after ${phase}`);
    await verifyUsernames(renamed.user.login);
    result.beforeRename = await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname));
    result.renamedExistingSession = true;
    if (phase === 'recased') {
      await checkOwnProfile(page, config, renamed.user, resize);
      await ready();
      await open('评论');
      await page.click('.aipm-anno__account');
      await checkFilterDivider();
      assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none');
      for (const [scheme, color] of [['default', 'rgb(179, 40, 52)'], ['slate', 'rgb(255, 158, 166)']]) {
        await page.evaluate(scheme => document.body.setAttribute('data-md-color-scheme', scheme), scheme);
        await page.hover('#aipm-account-menu a[href="/account/#profile"]');
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.aipm-anno__logout')).color), color);
        await page.hover('.aipm-anno__logout');
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.aipm-anno__logout')).color), color);
      }
      await page.click('.aipm-anno__logout');
      await page.waitForSelector('.aipm-anno__comment span.aipm-anno__vischip.is-public', { state: 'visible' });
      await checkVisibilityIcon(page, '.aipm-anno__comment', 'public', false);
      await checkPublicProfile(page, config, renamed.user, await card('Username UI public'), resize);
      result.authorProfiles = true;
      result.casePreserved = true;
      result.passed = true;
      delete result.originalToken;
      delete result.beforeRename;
      if (spaceId == null) await task.finish({ keep: [] });
    }
  } else {
    throw new Error('unknown annotation UI phase');
  }
  await writeFile(resultPath, JSON.stringify(result, null, 2));
  console.log({ phase, emptyViews: result.emptyViews, passed: result.passed ?? false });
}
