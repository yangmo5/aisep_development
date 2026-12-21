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
  // Native form controls yield strings. Only the input signature already
  // returned to this page determines the conversion. The kernel checks the
  // resulting request, including unrecognised fields and invalid values.
  let signatures = new Map();
  function formInput(id, input) {
    const fields = signatures.get(id);
    if (!fields || !input || typeof input !== 'object' || Array.isArray(input)) return input;
    const typed = { ...input };
    for (const [key, type] of fields) {
      if (!Object.hasOwn(typed, key) || typeof typed[key] !== 'string') continue;
      const value = typed[key];
      if (type === 'boolean' && (value === 'true' || value === 'false')) typed[key] = value === 'true';
      if ((type === 'integer' || type.startsWith('ref(')) && /^-?\d+$/u.test(value) && Number.isSafeInteger(Number(value))) {
        typed[key] = Number(value);
      }
    }
    return typed;
  }
  // A rule edit can reuse the HTML. Bind limits to the exact operation,
  // including controls mounted by the page after its first read.
  const numbers = 'input[type="number"]';
  const hints = new WeakMap();
  let bounds, observer, serial = 0;
  function rangeText({ min, max }) {
    const en = /^en(?:-|$)/i.test(document.documentElement.lang);
    if (min === undefined) return en ? `At most ${max}` : `最多 ${max}`;
    if (max === undefined) return en ? `At least ${min}` : `至少 ${min}`;
    if (min === max) return en ? `Enter ${min}` : `请输入 ${min}`;
    return en ? `Enter ${min} to ${max}` : `请输入 ${min} 到 ${max}`;
  }
  function bindNumber(field) {
    const op = field.closest('[data-aisep-command]')?.dataset.aisepCommand;
    const range = bounds.get(op)?.get(field.dataset.aisepInput ?? field.name);
    let hint = hints.get(field);
    if (!range && !hint) return;
    for (const key of ['min','max']) {
      const value = range?.[key];
      if (value === undefined) field.removeAttribute(key);
      else if (field[key] !== String(value)) field[key] = value;
    }
    const described = new Set((field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean));
    if (!range || (range.min === undefined && range.max === undefined)) {
      if (!hint) return;
      described.delete(hint.id);
      hint.remove();
      hints.delete(field);
    } else {
      if (!hint) {
        hint = document.createElement('small');
        do { hint.id = `aisep-range-${++serial}`; } while (document.getElementById(hint.id));
        hint.dataset.aisepRange = '';
        hint.setAttribute('aria-hidden','true');
        hints.set(field,hint);
      }
      const text = rangeText(range);
      if (hint.textContent !== text) hint.textContent = text;
      if (field.nextElementSibling !== hint) field.after(hint);
      described.add(hint.id);
    }
    if (described.size) field.setAttribute('aria-describedby',[...described].join(' '));
    else field.removeAttribute('aria-describedby');
  }
  function bindBounds(commands) {
    if (typeof document === 'undefined') return;
    bounds = new Map(commands.filter(c => c.bounds).map(c => [c.id,new Map(Object.entries(c.bounds).map(([key,range]) => [key,{ ...range }]))]));
    if (!bounds.size && !observer) return;
    document.querySelectorAll(numbers).forEach(bindNumber);
    if (observer) return;
    observer = new MutationObserver(changes => {
      for (const change of changes) {
        for (const el of change.addedNodes) {
          if (el.nodeType !== 1) continue;
          if (el.matches(numbers)) bindNumber(el);
          else el.querySelectorAll(numbers).forEach(bindNumber);
        }
      }
    });
    observer.observe(document.documentElement,{childList:true,subtree:true});
  }
  window.aisep = Object.freeze({
    async caps() {
      const caps = await request('caps');
      signatures = new Map(caps.commands.map(op => [op.id, op.input.map(f => [f.id, f.type])]));
      bindBounds(caps.commands);
      return caps;
    },
    query(id, params = {}) {
      // Do not turn an absent optional filter into the literal text "undefined".
      // An invalid record key must still be rejected rather than fetching a list.
      if (params == null || typeof params !== 'object') return request('query', id, params);
      if (Symbol.iterator in params) return request('query', id, [...new URLSearchParams(params)]);
      const entries = Object.entries(params).flatMap(([key,value]) => {
        if (value != null) return [[key,value]];
        return key === 'id' || key === '_id' ? [[key,String(value)]] : [];
      });
      return request('query', id, Object.fromEntries(entries));
    },
    async command(id, input = {}) {
      const value = await request('command', id, formInput(id, input));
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
