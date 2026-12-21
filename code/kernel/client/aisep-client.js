(() => {
  const pending = new Map();
  const listeners = new Set();
  let next = 1;
  const problem = code => Object.assign(new Error(code), { code });
  async function direct(method, id, input) {
    const post = method === 'command';
    let path = '/api/caps';
    if (post) path = `/api/cmd/${id}`;
    if (method === 'query') path = `/api/q/${id}?${new URLSearchParams(input)}`;
    const response = await fetch(path, post ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    } : {});
    const value = await response.json();
    if (!response.ok) throw problem(value.error?.code ?? value.code ?? 'REQUEST_FAILED');
    return value;
  }
  function request(method, id, input) {
    if (method !== 'caps' && (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(id))) {
      return Promise.reject(problem('INVALID_ID'));
    }
    if (window.parent === window) return direct(method, id, input);
    const seq = next++;
    return new Promise((resolve, reject) => {
      pending.set(seq, { resolve, reject });
      window.parent.postMessage({ type: 'aisep:request', seq, method, id, input }, '*');
    });
  }
  window.addEventListener('message', event => {
    const { type, seq, value, code } = event.data ?? {};
    if (event.source !== window.parent || type !== 'aisep:response' || !pending.has(seq)) return;
    const { resolve, reject } = pending.get(seq);
    pending.delete(seq);
    if (code) reject(problem(code));
    else resolve(value);
  });
  // Drafts are presentation state only. They let a user switch trial identities or reload
  // the Studio without losing unsubmitted input. Sensitive controls are never captured.
  const draftSelector = 'input,textarea,select,[contenteditable="true"]';
  const draftControls = () => [...document.querySelectorAll(draftSelector)].filter(element => {
    const type = (element.type || '').toLowerCase();
    return !['hidden', 'password', 'file', 'submit', 'button', 'reset', 'image'].includes(type) &&
      !element.disabled && !element.readOnly;
  });
  function draftKey(element, index, seen) {
    const tag = element.tagName.toLowerCase();
    const type = (element.type || '').toLowerCase();
    const seed = element.dataset.aisepDraftKey || element.name || element.id || `${tag}:${type}`;
    const count = seen.get(seed) || 0;
    seen.set(seed, count + 1);
    return `${seed}#${count}`;
  }
  function snapshotDraft() {
    const controls = {};
    const seen = new Map();
    draftControls().forEach((element, index) => {
      const type = (element.type || '').toLowerCase();
      const key = draftKey(element, index, seen);
      const item = { tag: element.tagName.toLowerCase(), type };
      if (element.matches('[contenteditable="true"]')) item.value = element.textContent || '';
      else if (element.tagName === 'SELECT' && element.multiple) item.value = [...element.selectedOptions].map(option => option.value);
      else item.value = element.value ?? '';
      if (type === 'checkbox' || type === 'radio') item.checked = element.checked;
      controls[key] = item;
    });
    return { version: 1, controls };
  }
  function applyDraft(draft) {
    const saved = draft?.version === 1 && draft.controls && typeof draft.controls === 'object' ? draft.controls : null;
    if (!saved) return;
    const seen = new Map();
    draftControls().forEach((element, index) => {
      const key = draftKey(element, index, seen);
      const item = saved[key];
      if (!item || item.tag !== element.tagName.toLowerCase() || item.type !== (element.type || '').toLowerCase()) return;
      if (element.matches('[contenteditable="true"]')) {
        const value = typeof item.value === 'string' ? item.value : '';
        if (element.textContent !== value) element.textContent = value;
      }
      else if (element.tagName === 'SELECT' && element.multiple && Array.isArray(item.value)) {
        const selected = new Set(item.value);
        for (const option of element.options) option.selected = selected.has(option.value);
      } else if (element.type === 'checkbox' || element.type === 'radio') element.checked = item.checked === true;
      else element.value = typeof item.value === 'string' ? item.value : '';
    });
  }
  let restoredDraft = null;
  function notifyDraft() {
    restoredDraft = snapshotDraft();
    if (window.parent !== window) window.parent.postMessage({ type: 'aisep:draft', draft: restoredDraft }, '*');
  }
  function notifyDraftReady() {
    if (window.parent !== window) window.parent.postMessage({ type: 'aisep:draft:ready' }, '*');
  }
  window.addEventListener('input', notifyDraft, true);
  window.addEventListener('change', notifyDraft, true);
  window.addEventListener('message', event => {
    if (event.source !== window.parent) return;
    const type = event.data?.type;
    if (type === 'aisep:draft:restore') {
      restoredDraft = event.data.draft || null;
      applyDraft(restoredDraft);
    } else if (type === 'aisep:draft:clear') restoredDraft = null;
  });
  if (window.parent !== window) {
    const observer = new MutationObserver(() => { if (restoredDraft) queueMicrotask(() => applyDraft(restoredDraft)); });
    const observe = () => { if (document.body) observer.observe(document.body, { childList: true, subtree: true }); notifyDraftReady(); };
    if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', observe, { once: true });
    else observe();
  }

  // A host-initiated pick consumes the interaction before generated handlers see it.
  const selector = '[data-aisep-entity][data-aisep-id]';
  let picking = false;
  function pickMode(active) {
    picking = active;
    for (const row of document.querySelectorAll(selector)) {
      if (active && !row.hasAttribute('tabindex')) {
        row.tabIndex = 0;
        row.dataset.aisepFocus = '';
      } else if (!active && row.hasAttribute('data-aisep-focus')) {
        row.removeAttribute('tabindex');
        delete row.dataset.aisepFocus;
      }
    }
  }
  window.addEventListener('message', event => {
    if (event.source === window.parent && event.data?.type === 'aisep:pick') pickMode(event.data.active === true);
  });
  function capture(event) {
    if (!picking || (event.type === 'keydown' && !['Enter', ' ', 'Escape'].includes(event.key))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const row = event.target.closest?.(selector);
    if (!row && event.key !== 'Escape') return;
    pickMode(false);
    const data = event.key === 'Escape' ? {} : { entity: row.dataset.aisepEntity, id: Number(row.dataset.aisepId) };
    window.parent.postMessage({ type: 'aisep:picked', ...data }, '*');
  }
  window.addEventListener('click', capture, true);
  window.addEventListener('keydown', capture, true);
  window.aisep = Object.freeze({
    caps: () => request('caps'),
    query: (id, params = {}) => request('query', id, params),
    async command(id, input = {}) {
      const value = await request('command', id, input);
      for (const fn of listeners) queueMicrotask(() => fn());
      return value;
    },
    onChange(fn) {
      if (typeof fn !== 'function') throw new TypeError('listener');
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  });
})();
