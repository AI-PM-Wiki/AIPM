import { createConsentCore } from './annotation-consent-core.js?v=47';
import { mountProposalConfirmation } from './annotation-proposal-confirm.js?v=47';

export function createAgentEntry({ storage = localStorage, site = location.origin } = {}) {
  const core = createConsentCore({ storage, clock: () => Date.now(), site,
    newId: () => crypto.randomUUID() });

  const KEY = 'aipm-agent-login-draft-v1';
  const INTENT = 'aipm-agent-login-intent-v1';
  const RETURN_PARAM = 'aipm_agent_draft';
  const PROPOSALS_KEY = 'aipm-agent-proposals-v1';
  const VISIBILITIES = ['local', 'private', 'public'];
  function visibilityChoice(proposal) {
    if (typeof proposal?.id !== 'string' || !proposal.id ||
        typeof proposal.requestId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(proposal.requestId) ||
        typeof proposal.page !== 'string' || !proposal.page || !VISIBILITIES.includes(proposal.visibility)) {
      throw new TypeError('proposal visibility');
    }
    const raw = storage.getItem(`aipm-agent-visibility:${proposal.requestId}`);
    if (!raw) return { visibility: proposal.visibility, locked: false };
    const choice = JSON.parse(raw);
    if (choice.proposalId !== proposal.id || choice.page !== proposal.page ||
        !VISIBILITIES.includes(choice.visibility)) throw new Error('proposal visibility evidence mismatch');
    return { visibility: choice.visibility, locked: choice.locked === true };
  }
  function chooseVisibility(proposal, visibility, { lock = false } = {}) {
    if (!VISIBILITIES.includes(visibility)) throw new TypeError('visibility');
    const current = visibilityChoice(proposal);
    if (current.locked && current.visibility !== visibility) throw new Error('proposal visibility locked');
    const choice = { proposalId: proposal.id, page: proposal.page,
      visibility, locked: current.locked || lock };
    storage.setItem(`aipm-agent-visibility:${proposal.requestId}`, JSON.stringify(choice));
    return { visibility: choice.visibility, locked: choice.locked };
  }
  function restoreEvidence(requestId, visibility) {
    const auth = window.__aipmAnnoAuth;
    const identity = visibility === 'local' ? 'local' : String(auth.user()?.githubId);
    if (visibility !== 'local' && (!Number.isSafeInteger(auth.user()?.githubId) || !auth.token())) {
      throw new Error('original identity unavailable');
    }
    return core.inspectOwned({ identity, requestId });
  }

  const FIELDS = ['id', 'requestId', 'page', 'scope', 'visibility', 'body',
    'quote', 'prefix', 'suffix', 'color', 'style'];

  function identity() {
    const auth = window.__aipmAnnoAuth;
    const id = auth.user()?.githubId;
    if (auth.token() === null && !auth.user() && !storage.getItem('aipm-anno-auth')) return null;
    if (!Number.isSafeInteger(id) || id <= 0 || !auth.isVerified() ||
        !auth.sameStoredSession(auth.token(), id)) throw new Error('original identity unavailable');
    return String(id);
  }

  function proposalsKey() {
    return PROPOSALS_KEY + ':' + (identity() ?? 'guest');
  }

  function draftKey() {
    const owner = identity();
    return owner ? KEY + ':' + owner : KEY;
  }

  function pendingProposals() {
    const owner = identity();
    const records = JSON.parse(storage.getItem(proposalsKey()) || '[]');
    if (!Array.isArray(records)) throw new Error('proposal evidence invalid');
    return records.filter(record => record.identity === owner && record.site === site && Number.isSafeInteger(record.savedAt) &&
      Date.now() >= record.savedAt && Date.now() - record.savedAt < 30 * 86400000);
  }

  function rememberProposal(proposal, requestPage = location.pathname) {
    if (typeof requestPage !== 'string' || !requestPage.startsWith('/') || proposal.page !== requestPage ||
        typeof proposal.id !== 'string' || !proposal.id ||
        typeof proposal.requestId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(proposal.requestId)) {
      throw new Error('original proposal evidence unavailable');
    }
    const records = pendingProposals();
    if (records.some(record => record.proposal?.requestId === proposal.requestId)) {
      throw new Error('proposal already recorded');
    }
    records.push({ site, identity: identity(), savedAt: Date.now(), proposal });
    storage.setItem(proposalsKey(), JSON.stringify(records));
  }

  function hasPendingProposal(proposal) {
    const record = pendingProposals().find(item => item.proposal?.requestId === proposal?.requestId);
    if (!record || proposal.page !== location.pathname ||
        !FIELDS.filter(field => field !== 'visibility').every(field => record.proposal[field] === proposal[field])) return false;
    if (proposal.visibility !== record.proposal.visibility) {
      const choice = visibilityChoice(proposal);
      if (choice.visibility !== proposal.visibility || !choice.locked) return false;
    }
    return true;
  }

  function loginDraft(proposal) {
    if (typeof proposal?.id !== 'string' || !proposal.id ||
        typeof proposal.requestId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(proposal.requestId) ||
        proposal.page !== location.pathname || !['public', 'private'].includes(proposal.visibility) ||
        !['page', 'text'].includes(proposal.scope) ||
        typeof proposal.body !== 'string' || (proposal.scope === 'page' && !proposal.body.trim()) ||
        (proposal.scope === 'page' && proposal.quote) ||
        (proposal.scope === 'text' && (typeof proposal.quote !== 'string' || !proposal.quote.trim()))) {
      throw new TypeError('proposal');
    }
    if (identity() !== null) throw new Error('already authenticated');
    pruneLoginDraft();
    const previous = storage.getItem(KEY);
    if (previous && !hasLoginDraft(proposal)) throw new Error('another draft exists');
    if (!previous) storage.setItem(KEY, JSON.stringify({ proposal, site, savedAt: Date.now() }));
    if (!hasLoginDraft(proposal)) throw new Error('login draft not saved');
    const intent = { nonce: crypto.randomUUID(), draft: storage.getItem(KEY), expiresAt: Date.now() + 600000 };
    sessionStorage.setItem(INTENT, JSON.stringify(intent));
    const url = new URL(location.href);
    url.searchParams.set(RETURN_PARAM, intent.nonce);
    window.__aipmAnnoAuth.login(url.href);
  }

  function hasLoginDraft(proposal) {
    const raw = storage.getItem(draftKey());
    if (!raw) return false;
    const draft = JSON.parse(raw);

    return draft.site === site && draft.proposal?.page === location.pathname &&
      (draft.identity ?? null) === identity() &&
      Number.isSafeInteger(draft.savedAt) && Date.now() >= draft.savedAt &&
      Date.now() - draft.savedAt < 30 * 86400000 &&
      FIELDS.every((field) => draft.proposal[field] === proposal?.[field]);
  }
  function pruneLoginDraft() {
    const key = draftKey();
    const raw = storage.getItem(key);
    if (!raw) return;
    const savedAt = JSON.parse(raw).savedAt;
    if (!Number.isSafeInteger(savedAt)) throw new Error('login draft evidence invalid');
    if (Date.now() - savedAt >= 30 * 86400000) storage.removeItem(key);
  }

  function restoreLoginDraft() {
    const owner = identity();
    pruneLoginDraft();
    const key = draftKey();
    const url = new URL(location.href);
    const nonce = url.searchParams.get(RETURN_PARAM);
    if (nonce) {
      url.searchParams.delete(RETURN_PARAM);
      history.replaceState(history.state, '', url.href);
      const intent = JSON.parse(sessionStorage.getItem(INTENT) || 'null');
      sessionStorage.removeItem(INTENT);
      if (owner && intent?.nonce === nonce && Date.now() < intent.expiresAt &&
          intent.draft && storage.getItem(KEY) === intent.draft) {
        const draft = JSON.parse(intent.draft);
        if (draft.site === site && draft.proposal?.page === location.pathname &&
            !draft.identity && Number.isSafeInteger(draft.savedAt) && Date.now() >= draft.savedAt &&
            Date.now() - draft.savedAt < 30 * 86400000 &&
            ['private', 'public'].includes(draft.proposal.visibility)) {
          storage.setItem(key, JSON.stringify({ ...draft, identity: owner }));
          if (!hasLoginDraft(draft.proposal)) throw new Error('login draft identity not saved');
          if (storage.getItem(KEY) === intent.draft) storage.removeItem(KEY);
        }
      }
    }
    if (!owner) return null;
    const draft = JSON.parse(storage.getItem(key) || 'null');
    if (!draft || !hasLoginDraft(draft.proposal)) return null;
    const { requestId, visibility } = draft.proposal;
    if (restoreEvidence(requestId, visibility)?.status !== 'succeeded') return draft.proposal;
    storage.removeItem(key);
    return null;
  }
  function mount({ proposal, historical = false, host }) {
    if (proposal?.page !== location.pathname) throw new Error('original proposal evidence unavailable');
    pruneLoginDraft();
    core.prune();
    if (typeof proposal?.id !== 'string' || !proposal.id ||
        typeof proposal?.requestId !== 'string' || !proposal.requestId) {
      throw new Error('original proposal evidence unavailable');
    }
    const pending = storage.getItem(draftKey());
    if (pending && JSON.parse(pending).proposal?.requestId === proposal.requestId &&
        !hasLoginDraft(proposal)) throw new Error('original proposal evidence unavailable');
    const evidence = restoreEvidence(proposal.requestId, proposal.visibility);
    if (historical && !evidence && !hasLoginDraft(proposal) && !hasPendingProposal(proposal)) {
      throw new Error('original proposal evidence unavailable');
    }
    if (proposal.resultUnknown && !evidence) throw new Error('unknown request evidence unavailable');
    const session = evidence?.session ?? crypto.randomUUID();
    const frame = mountProposalConfirmation({ core, proposal: {
      requestId: proposal.requestId, proposalId: proposal.id, page: proposal.page,
      scope: proposal.scope, visibility: proposal.visibility, body: proposal.body,
      quote: proposal.quote, prefix: proposal.prefix, suffix: proposal.suffix,
      color: proposal.color, style: proposal.style
    }, session, host, resumeExisting: Boolean(evidence) });
    if (evidence?.status === 'succeeded' && hasLoginDraft(proposal)) storage.removeItem(draftKey());
    return frame;
  }

  return Object.freeze({ mount, restoreEvidence, loginDraft, hasLoginDraft, restoreLoginDraft, rememberProposal, hasPendingProposal,
    visibilityChoice, chooseVisibility,
    prune: () => { pruneLoginDraft(); core.prune(); } });
}
