import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { waitForEditorLayout } from './editor_input_trace.mjs';

const COMMENT = '这条本机评论用于检查编辑器、回复、可见范围和键盘操作。';
const REPLY = '这条本机回复用于检查保存与刷新。';
const NOTE = '先检索资料，再组织回答。';

async function checkComposer(page, kind) {
  const form = `form[data-editor="${kind}"]`;
  assert.ok((await waitForEditorLayout(page, form + ' .aipm-anno__visbtn')).ready);
  const state = await page.evaluate(selector => {
    const editor = document.querySelector(selector);
    const actions = editor.querySelector('.aipm-anno__actions');
    const row = actions.getBoundingClientRect();
    const buttons = [...actions.querySelectorAll('button')].filter(button => button.offsetWidth);
    return {
      height: editor.getBoundingClientRect().height,
      fits: editor.scrollWidth <= editor.clientWidth + 1 &&
        buttons.every(button => {
          const rect = button.getBoundingClientRect();
          return rect.width >= 44 && rect.height >= 44 &&
            rect.left >= row.left - 6 && rect.right <= row.right + 1 &&
            Math.abs(rect.top - buttons[0].getBoundingClientRect().top) < 1;
        }),
      marker: !!actions.querySelector('button[data-action="recolor"] svg'),
      scope: !!actions.querySelector('.aipm-anno__visicon svg'),
      quote: editor.querySelector('.aipm-anno__quote-ink')?.textContent,
      blocked: editor.classList.contains('rr-block'),
      extras: editor.querySelectorAll('.aipm-anno__swatch, .aipm-anno__badge').length,
      avatar: editor.querySelectorAll(':scope > .aipm-anno__cavatar').length,
    };
  }, form);
  assert.ok(state.fits && state.scope && state.blocked, JSON.stringify(state));
  assert.equal(state.extras, 0);
  assert.equal(state.avatar, kind === 'comment' ? 1 : 0);
  assert.equal(state.marker, kind !== 'comment');
  assert.equal(Boolean(state.quote), kind !== 'comment');
  return state;
}

async function checkAnnotationEditor(page, name, capture) {
  const create = 'form[data-editor="create"]';
  const marker = create + ' .aipm-anno__dot';
  const menu = create + ' .aipm-anno__pop:popover-open';
  const text = await page.evaluate(() => {
    const target = document.querySelector('.md-content__inner > p:nth-of-type(2) strong');
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
  await page.waitForSelector('.aipm-anno__tb-annotate', {state: 'visible'});
  await page.click('.aipm-anno__tb-annotate');
  await page.waitForSelector(create + ' textarea', {state: 'visible'});
  const layout = await checkComposer(page, 'create');
  assert.equal(layout.quote, text);
  await capture(name + '-annotation');
  await page.fill(create + ' textarea', NOTE.repeat(10));
  assert.ok(await page.evaluate(height => document.querySelector('.aipm-anno__draft').offsetHeight > height, layout.height));
  await page.fill(create + ' textarea', NOTE);
  await page.click(marker);
  await page.waitForSelector(menu, {state: 'visible'});
  assert.ok(await page.evaluate(selector => {
    const pop = document.querySelector(selector);
    const rect = pop.getBoundingClientRect();
    const panel = document.querySelector('.aipm-anno').getBoundingClientRect();
    const card = pop.closest('.aipm-anno__draft').getBoundingClientRect();
    return rect.left >= panel.left && rect.right <= panel.right && rect.top >= 0 && rect.bottom <= innerHeight &&
      rect.top >= card.bottom + 4 &&
      pop.querySelectorAll('button').length === 8 && pop.scrollWidth <= pop.clientWidth + 1;
  }, menu));
  await page.keyboard.press('ArrowDown');
  assert.ok(await page.evaluate(() => document.activeElement.matches('.aipm-anno__swatch.is-active')));
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.color), 'green');
  await page.keyboard.press('ArrowUp');
  assert.ok(await page.evaluate(() => document.activeElement.matches('.aipm-anno__tb-style.is-active')));
  for (const [style, color] of [['underline', 'blue'], ['both', 'green']]) {
    await page.click(menu + ` button[data-style="${style}"]`);
    await page.click(menu + ` button[data-color="${color}"]`);
    const preview = await page.evaluate(() => {
      const card = document.querySelector('.aipm-anno__draft');
      const ink = card.querySelector('.aipm-anno__quote-ink');
      const css = getComputedStyle(ink);
      return [ink.dataset.style, card.dataset.color, card.querySelector('textarea').value,
        card.querySelector('button[aria-pressed="true"]').dataset.style,
        card.querySelector('button[aria-current="true"]').dataset.color,
        css.borderBottomColor !== 'rgba(0, 0, 0, 0)', css.backgroundColor !== 'rgba(0, 0, 0, 0)',
        window.__aipmAnnoStore.localList(location.pathname).length];
    });
    assert.deepEqual(preview, [style, color, NOTE, style, color, true, style === 'both', 0]);
  }
  await capture(name + '-appearance');
  await page.keyboard.press('Escape');
  assert.ok(await page.evaluate(selector => document.activeElement.matches(selector), marker));
  await page.click(create + ' button[type="submit"]');
  await page.waitForSelector('.aipm-anno__item .aipm-anno__item-body', {state: 'visible'});
  await page.click('.aipm-anno__item .aipm-anno__headtools > button[data-action="options"]');
  await page.click('.aipm-anno__item button[data-action="edit"]');
  await checkComposer(page, 'edit');
  await page.click('form[data-editor="edit"] .aipm-anno__visbtn');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.vis), 'local');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.vis), 'private');
  await page.keyboard.press('Escape');
  assert.ok(await page.evaluate(() => document.activeElement.matches('.aipm-anno__visbtn[aria-expanded="false"]')));
  await page.click('form[data-editor="edit"] .aipm-anno__dot');
  await page.click('.aipm-anno__pop button[data-color="pink"]');
  await page.click('form[data-editor="edit"] .aipm-anno__cancel');
  await page.reload();
  await page.waitForFunction(() => window.__aipmIntegrityReady && document.querySelector('mark.aipm-anno-mark'));
  const [saved] = await page.evaluate(() => window.__aipmAnnoStore.localList(location.pathname));
  assert.deepEqual([saved.body, saved.style, saved.color], [NOTE, 'both', 'green']);
  await page.evaluate(id => window.__aipmAnnoStore.localRemove(location.pathname, id), saved.id);
  return layout;
}

export async function checkEditorUi({ directory, taskSpace, spaceId, phase = 'after' }) {
  const config = JSON.parse(await readFile(`${directory}/runtime-config.json`, 'utf8'));
  const task = await taskSpace(spaceId);
  const page = task.page('p1');
  await page.cdp('Network.enable', {});
  await page.cdp('Network.setBlockedURLs', { urls: ['*://*/api/chat*', 'http://127.0.0.1:8786/*',
    'http://127.0.0.1:8787/*', 'http://127.0.0.1:8788/*', 'https://annotations.aipm.ac/*',
    'https://agent.aipm.ac/*', 'https://umami.nvc.ac/api/record*', 'https://umami.nvc.ac/api/send*'] });
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: await readFile(new URL('./block_external_uploads.js', import.meta.url), 'utf8'),
  });
  async function capture(name) {
    const image = await page.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(`${directory}/${name}.png`, Buffer.from(image.data, 'base64'));
  }
  async function editorState(selector) {
    return page.evaluate(selector => {
      const form=document.querySelector(selector);const rect=form.getBoundingClientRect();
      return {width:form.clientWidth,scrollWidth:form.scrollWidth,left:rect.left,right:rect.right,
        blocked:!!form.closest('.rr-block'),scope:form.querySelector('.aipm-anno__vislabel')?.textContent,
        hintRole:form.querySelector('.aipm-anno__hint')?.getAttribute('role'),
        buttons:[...form.querySelectorAll('.aipm-anno__cancel,.aipm-anno__save,.aipm-anno__visbtn')].map(button=>({height:button.getBoundingClientRect().height}))};
    }, selector);
  }
  const cases = [];
  for (const width of [1280, 390, 320]) {
    for (const scheme of ['slate', 'default']) {
      const name = `${phase}-${width}-${scheme}`;
      await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.goto(`${config.site}/ai/rag/`);
      await page.waitForFunction(() => window.__aipmIntegrityReady === true && window.__aipmAnnoStore, undefined, { timeout: 20000 });
      await page.evaluate(({ scheme, body }) => {
        for(const item of window.__aipmAnnoStore.localList(location.pathname)) {
          if(!item.body.startsWith(body)) throw new Error('unexpected data in isolated editor origin');
          window.__aipmAnnoStore.localRemove(location.pathname,item.id);
        }
        window.dispatchEvent(new CustomEvent('aipm-annotation-local-change',{detail:{page:location.pathname}}));
        document.body.setAttribute('data-md-color-scheme',scheme);
      }, {scheme,body:COMMENT});
      await page.click('.aipm-anno-entry');
      assert.ok((await waitForEditorLayout(page, '.aipm-anno__title')).ready);
      await page.click('.aipm-anno__title');
      assert.ok((await waitForEditorLayout(page, '.aipm-anno__publish textarea')).ready);
      await page.click('.aipm-anno__publish textarea');
      await page.waitForSelector('form[data-editor="comment"] textarea', {state:'visible'});
      if (phase === 'after') await checkComposer(page, 'comment');
      await page.click('form[data-editor="comment"] .aipm-anno__visbtn');
      await page.click('form[data-editor="comment"] button[data-vis="local"]');
      if(phase==='after') {
        await page.fill('form[data-editor="comment"] textarea', '  ');
        await page.press('form[data-editor="comment"] textarea', 'Control+Enter');
        assert.ok(await page.evaluate(() => document.querySelector('.aipm-anno__publish button[type="submit"]').disabled));
        assert.equal(await page.evaluate(()=>window.__aipmAnnoStore.localList(location.pathname).length),0);
        assert.equal(await page.evaluate(()=>document.querySelector('.aipm-anno__hint').getAttribute('aria-live')),'polite');
        await capture(`${name}-comment-empty`);
      }
      await page.fill('form[data-editor="comment"] textarea', COMMENT);
      if (phase === 'after') assert.ok(await page.evaluate(() => document.querySelector('.aipm-anno__hint').hidden));
      await capture(`${name}-comment`);
      const comment=await editorState('form[data-editor="comment"]');
      if(phase==='after') {
        assert.ok(comment.scrollWidth<=comment.width+1);
        assert.ok(comment.left>=0&&comment.right<=width);
        assert.ok(comment.buttons.every(button=>button.height>=44));
        assert.equal(comment.scope,'仅本机');
        assert.equal(comment.blocked,true);
        await page.focus('form[data-editor="comment"] button[type="submit"]');
        await page.keyboard.press('Enter');
        await page.waitForFunction(body=>window.__aipmAnnoStore.localList(location.pathname).some(item=>item.body===body),COMMENT,{timeout:5000});
        assert.equal(await page.evaluate(()=>window.__aipmAnnoStore.localList(location.pathname).length),1);
        await page.click('.aipm-anno__comment .aipm-anno__direct-reply');
        await page.waitForSelector('form[data-editor="reply"] textarea',{state:'visible'});
        await page.fill('form[data-editor="reply"] textarea',REPLY);
        await capture(`${name}-reply`);
        const reply=await editorState('form[data-editor="reply"]');
        assert.ok(reply.scrollWidth<=reply.width+1);
        assert.ok(reply.buttons.every(button=>button.height>=44));
        assert.equal(reply.blocked,true);
        await page.click('form[data-editor="reply"] button[type="submit"]');
        await page.waitForFunction(body=>window.__aipmAnnoStore.localList(location.pathname).some(item=>item.replies?.some(reply=>reply.body===body)),REPLY,{timeout:5000});
        await page.click('.aipm-anno__comment .aipm-anno__headtools > button[data-action="options"]');
        await page.click('.aipm-anno__comment button[data-action="edit"]');
        await page.fill('form[data-editor="comment"] textarea',' ');
        await page.click('form[data-editor="comment"] button[type="submit"]');
        await page.waitForSelector('form[data-editor="comment"] textarea[aria-invalid="true"]',{state:'visible'});
        assert.equal(await page.evaluate(()=>window.__aipmAnnoStore.localList(location.pathname)[0].body),COMMENT);
        await page.fill('form[data-editor="comment"] textarea',COMMENT+'已完成编辑。');
        await page.click('form[data-editor="comment"] button[type="submit"]');
        await page.waitForFunction(body=>window.__aipmAnnoStore.localList(location.pathname).some(item=>item.body===body),COMMENT+'已完成编辑。',{timeout:5000});
        await page.reload();
        await page.waitForFunction(()=>window.__aipmIntegrityReady===true&&window.__aipmAnnoStore,undefined,{timeout:20000});
        const saved=await page.evaluate(()=>window.__aipmAnnoStore.localList(location.pathname));
        assert.equal(saved.length,1);
        assert.equal(saved[0].body,COMMENT+'已完成编辑。');
        assert.equal(saved[0].replies.length,1);
        assert.equal(saved[0].replies[0].body,REPLY);
        await page.evaluate(id=>window.__aipmAnnoStore.localRemove(location.pathname,id),saved[0].id);
        await page.evaluate(scheme => document.body.setAttribute('data-md-color-scheme', scheme), scheme);
        const annotation = await checkAnnotationEditor(page, name, capture);
        cases.push({name,status:'pass',comment,reply,annotation,emptyRejected:true,keyboardSave:true,commentEditSaveRefresh:true,replySaveRefresh:true});
      } else cases.push({name,status:'observed',comment});
    }
  }
  const service=await(await fetch(config.control)).json();
  assert.equal(service.writes,0);
  assert.equal(service.annotationMutations,0);
  assert.equal(service.permitRequests,0);
  const result={phase,spaceId,cases,service,externalModelRequests:0,externalJevRequests:0,oauth:'not_run'};
  await writeFile(`${directory}/editor-results.json`,JSON.stringify(result,null,2));
  console.log({phase,cases:cases.map(item=>({name:item.name,status:item.status}))});
  return result;
}
