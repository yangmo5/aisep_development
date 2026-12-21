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
