// User confirmation owns consent state; the store owns remote creation.
import { createAnnotationRequestStatus } from './annotation-request-status.js?v=47';
import { createConfirmationView } from './annotation-confirm-view.js?v=47';

const LABELS = { local: '仅本机', private: '仅自己可见', public: '公开' };

export function mountProposalConfirmation({ core, proposal, session, host = document.body, resumeExisting = false }) {
  const auth = window.__aipmAnnoAuth;
  const store = window.__aipmAnnoStore;
  if (!core || !auth || !store || !host || typeof session !== 'string' || !session) {
    throw new TypeError('confirmation dependencies');
  }
  if (!proposal || typeof proposal !== 'object' || !['page', 'text'].includes(proposal.scope) ||
      !Object.hasOwn(LABELS, proposal.visibility) ||
      typeof proposal.requestId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(proposal.requestId) ||
      typeof proposal.proposalId !== 'string' || !proposal.proposalId ||
      typeof proposal.page !== 'string' || proposal.page !== location.pathname ||
      typeof proposal.body !== 'string' || (proposal.scope === 'page' && !proposal.body.trim()) ||
      (proposal.scope === 'text' && (typeof proposal.quote !== 'string' || !proposal.quote.trim())) ||
      (proposal.scope === 'page' && proposal.quote)) throw new TypeError('proposal');

  const request = Object.freeze({ requestId: proposal.requestId, proposalId: proposal.proposalId,
    page: proposal.page, scope: proposal.scope, visibility: proposal.visibility,
    body: proposal.body, ...(proposal.scope === 'text' ? {
      quote: proposal.quote, prefix: proposal.prefix ?? '', suffix: proposal.suffix ?? ''
    } : {}), color: proposal.color ?? store.DEFAULT_COLOR, style: proposal.style ?? 'highlight' });
  const initialUser = auth.user();
  const initialToken = auth.token();
  const identity = request.visibility === 'local' ? 'local' : String(initialUser?.githubId);
  if (request.visibility !== 'local' &&
      (!Number.isSafeInteger(initialUser?.githubId) || initialUser.githubId <= 0 || !initialToken)) {
    throw new Error('authentication required');
  }
  const existing = core.inspectOwned({ identity, requestId: request.requestId });
  if (existing && !resumeExisting) {
    throw new Error('request already recorded');
  }
  if (resumeExisting && (!existing || existing.session !== session ||
      JSON.stringify(existing.request) !== JSON.stringify(request) ||
      existing.site !== location.origin)) throw new Error('recovery evidence unavailable');
  const actions = {};
  const view = createConfirmationView(host, (action, trusted) => {
    if (trusted && actions[action]) actions[action]({ isTrusted: true });
  });
  view.update({
    title: request.scope === 'page' ? '保存评论' : '保存批注',
    target: request.scope === 'text' ? request.quote : '', body: request.body,
    visibility: LABELS[request.visibility], color: request.color, style: request.style
  });
  function setState(state, status = 'pending') {
    view.update({ state, status, notice: status === 'loading'
      ? '取消只能停止后续发送；已经到达服务的请求无法撤回。' : '' });
  }
  function announceChange() {
    window.dispatchEvent(new CustomEvent(request.visibility === 'local'
      ? 'aipm-annotation-local-change' : 'aipm-annotation-remote-change', {
      detail: { page: request.page }
    }));
  }
  const agree = { set disabled(value) { view.update({ agreeDisabled: value }); },
    addEventListener(type, handler) { actions.agree = handler; } };
  const retry = { set disabled(value) { view.update({ retryDisabled: value }); },
    set hidden(value) { view.update({ retryHidden: value }); },
    addEventListener(type, handler) { actions.retry = handler; } };
  const cancel = { set disabled(value) { view.update({ cancelDisabled: value }); },
    addEventListener(type, handler) { actions.cancel = handler; } };
  const check = { set hidden(value) { view.update({ checkHidden: value }); },
    addEventListener(type, handler) { actions.check = handler; } };

  let started = false;
  let cancelled = false;
  let claimed = false;
  let sent = false;
  function integrityReady() {
    return window.__aipmIntegrityReady === true && !window.__aipmIntegrityFailed;
  }
  function refreshIntegrity() {
    const record = core.inspect({ identity, session, requestId: request.requestId });
    const ready = integrityReady();
    const confirmable = !record || ['awaiting_confirmation', 'failed'].includes(record.status);
    agree.disabled = !ready || started || cancelled || !confirmable;
    retry.disabled = true;
    if (!started && !cancelled && confirmable) {
      setState(ready ? (record?.status === 'failed' ? '上次请求未保存，请再次确认。' : '等待同意') :
        (window.__aipmIntegrityFailed ? '资源校验失败，未提交。' : '资源校验中，未提交。'),
        ready ? 'pending' : (window.__aipmIntegrityFailed ? 'error' : 'loading'));
    }
  }
  window.addEventListener('aipm-integrity-change', refreshIntegrity);
  if (existing) {
    agree.disabled = true;
    if (existing.status === 'unknown' || existing.status === 'executing') {
      setState('结果未知；只能查询原请求，不能再次提交。', 'warning');
      check.hidden = false;
    } else if (existing.status === 'succeeded') {
      setState(`已写入：${LABELS[request.visibility]}`, 'success');
      cancel.disabled = true;
    } else if (existing.status === 'awaiting_confirmation') {
      agree.disabled = false;
      setState('等待再次同意原请求。');
    } else {
      setState('原请求已有记录；只能查询原请求。', 'warning');
      check.hidden = false;
    }
  }
  refreshIntegrity();
  function sameContext() {
    return location.pathname === request.page &&
      auth.token() === initialToken && auth.user()?.githubId === initialUser?.githubId &&
      (request.visibility === 'local' || String(auth.user()?.githubId) === identity);
  }
  function targetExists() {
    return request.scope === 'page' || window.__aipmAnno.canLocateQuote(request);
  }
  function unknown() {
    const record = core.inspect({ identity, session, requestId: request.requestId });
    if (record?.status === 'executing') {
      try {
        core.settle({ identity, session, requestId: request.requestId, status: 'unknown' });
      } catch (error) {
        if (error.name !== 'QuotaExceededError') throw error;
      }
    }
    setState('结果未知；只能查询原请求，不能再次提交。', 'warning');
    check.hidden = false;
    started = false;
  }

  cancel.addEventListener('click', () => {
    cancelled = true;
    agree.disabled = true;
    retry.disabled = true;
    cancel.disabled = true;
    const record = core.inspect({ identity, session, requestId: request.requestId });
    if (record) {
      try {
        if (record.status === 'executing' && !sent) {
          core.abortUnsent({ identity, session, requestId: request.requestId });
        }
        else core.revoke({ identity, session, requestId: request.requestId });
      } catch (error) {
        if (error.name !== 'QuotaExceededError') throw error;
        unknown();
        return;
      }
    }

    if (claimed && sent) unknown();
    else setState('已取消，未写入。', 'cancelled');
  });
  async function submit(event) {
    if (!event.isTrusted) return;
    if (started || cancelled) return;
    if (!integrityReady()) { refreshIntegrity(); return; }
    started = true;
    sent = false;
    claimed = false;
    agree.disabled = true;
    retry.disabled = true;
    if (!sameContext()) {
      setState('页面或身份已变化，未写入。', 'error');
      return;
    }
    if (!targetExists()) {
      setState('引文不在本页正文里，或存在多处相同内容，未写入。', 'error');
      return;
    }
    let grantId;
    try {
      if (resumeExisting &&
          core.inspect({ identity, session, requestId: request.requestId })?.status === 'awaiting_confirmation') {
        core.revoke({ identity, session, requestId: request.requestId });
      }
      grantId = await core.confirm({ identity, session, request });
      if (!sameContext() || cancelled || !integrityReady()) {
        core.revoke({ identity, session, requestId: request.requestId });
        started = false;
        refreshIntegrity();
        return;
      }
      const claimedRequest = await core.claim({ identity, session, request, grantId });
      claimed = true;
      if (!sameContext() || cancelled || !integrityReady() || !targetExists()) throw new Error('unsent request blocked');
      setState('写入中…', 'loading');
      const selectors = claimedRequest.scope === 'page' ? [] : [{ type: 'TextQuoteSelector',
        exact: claimedRequest.quote, prefix: claimedRequest.prefix, suffix: claimedRequest.suffix }];
      const target = claimedRequest.scope === 'page' ? { scope: 'page', selectors } : { selectors };
      if (claimedRequest.visibility === 'local') {
        const id = store.uid();
        store.localAdd({ id, requestId: claimedRequest.requestId, page: claimedRequest.page, visibility: 'local',
          color: claimedRequest.color, style: claimedRequest.style, body: claimedRequest.body, target,
          author: auth.user() ?? { githubId: 0, login: '本机' },
          replies: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        sent = true;
        const saved = store.localList(claimedRequest.page).find((item) => item.id === id);
        if (!saved) throw new Error('local write missing');
        core.settle({ identity, session, requestId: claimedRequest.requestId,
          status: 'succeeded', annotationId: saved.id });
        announceChange();
        setState('已写入：仅本机', 'success');
        cancel.disabled = true;
        return;
      }
      if (!integrityReady()) throw new Error('unsent request blocked');
      const payload = { requestId: claimedRequest.requestId, page: claimedRequest.page,
        body: claimedRequest.body, color: claimedRequest.color, style: claimedRequest.style,
        visibility: claimedRequest.visibility, target };
      const response = await store.createAnnotation(payload, {
        token: initialToken, isCurrent: () => sameContext() && !cancelled && integrityReady() && targetExists(),
        onSend: () => { sent = true; }
      });
      if (response.outcome === 'unsent' || response.outcome === 'rejected') {
        if (response.outcome === 'unsent') {
          if (core.inspect({ identity, session, requestId: request.requestId })?.status === 'executing') {
            core.abortUnsent({ identity, session, requestId: request.requestId });
          }
        }
        else core.settle({ identity, session, requestId: request.requestId, status: 'failed' });
        sent = false;
        claimed = false;
        started = false;
        refreshIntegrity();
        if (cancelled) { setState('已取消，未写入。', 'cancelled'); return; }
        const wait = response.headers?.get('Retry-After');
        setState(response.status === 429
          ? `写入过于频繁，未保存。${wait ? `请在 ${wait} 秒后再次确认。` : '请稍后再次确认。'}`
          : '请求未保存，请检查页面与登录状态后再次确认。', 'error');
        return;
      }
      if (!sameContext() || cancelled) {
        unknown();
        return;
      }
      if (response.outcome !== 'succeeded') {
        unknown();
        return;
      }
      core.settle({ identity, session, requestId: claimedRequest.requestId,
        status: 'succeeded', annotationId: response.body.annotation.id });
      announceChange();
      setState(`已写入：${LABELS[claimedRequest.visibility]}`, 'success');
      cancel.disabled = true;
    } catch (error) {
      if (!sent) {
        const record = core.inspect({ identity, session, requestId: request.requestId });
        if (record?.status === 'executing') core.abortUnsent({ identity, session, requestId: request.requestId });
        started = false;
        claimed = false;
        refreshIntegrity();
        if (integrityReady()) setState('请求未提交，请检查后再次确认。', 'error');
        return;
      }
      unknown();
    }
  }
  agree.addEventListener('click', submit);
  check.addEventListener('click', async () => {
    try {
      const result = await createAnnotationRequestStatus({ core }).query(request.requestId);
      if (result?.status === 'succeeded') {
        announceChange();
        setState(`已写入：${LABELS[request.visibility]}`, 'success');
        check.hidden = true;
        retry.hidden = true;
      } else setState('结果仍未知；请稍后查询。', 'warning');
    } catch (error) {
      if (error.name !== 'QuotaExceededError') throw error;
      unknown();
    }
  });
  return view.frame;
}
