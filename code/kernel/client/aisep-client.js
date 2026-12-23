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
      pending.set(seq, { resolve, reject, query: method === 'query' ? id : undefined });
      window.parent.postMessage({ type: 'aisep:request', seq, method, id, input }, '*');
    });
  }
  window.addEventListener('message', event => {
    const { type, seq, value, code, actorAliases } = event.data ?? {};
    if (event.source !== window.parent || type !== 'aisep:response' || !pending.has(seq)) return;
    const { resolve, reject, query } = pending.get(seq);
    pending.delete(seq);
    if (code) reject(problem(code));
    else {
      resolve(value);
      if (query && value?.status === 'ok' && actorAliases) rememberActorAliases(query, seq, actorAliases);
    }
  });
  const actorField = '[data-aisep-field]';
  const rowMarker = '[data-aisep-entity], [data-aisep-id]';
  const formArea = 'form, input, select, textarea, option, button, label, output, [contenteditable], [data-aisep-input]';
  const actorReads = new Map();
  const shownActors = new WeakMap();
  const actorKey = (entity, id, field) => JSON.stringify([entity, String(id), field]);
  let watchingActors = false;

  function showActor(field) {
    const previous = shownActors.get(field);
    const ours = previous && previous.text.parentNode === field && previous.text.data === previous.name;
    const row = field.closest(rowMarker);
    let alias;
    if (field.isConnected && row?.hasAttribute('data-aisep-entity') && row.hasAttribute('data-aisep-id') &&
        field.matches(actorField) && field.firstChild?.nodeType === 3 && field.firstChild === field.lastChild &&
        !field.closest(formArea)) {
      const key = actorKey(row.dataset.aisepEntity, row.dataset.aisepId, field.dataset.aisepField);
      const raw = ours ? previous.value : field.textContent;
      for (const { entries } of actorReads.values()) {
        const entry = entries.get(key);
        if (entry?.value === raw) { alias = entry; break; }
      }
    }
    if (ours && alias?.name === previous.name) return;
    if (ours) previous.text.data = previous.value;
    shownActors.delete(field);
    if (alias) {
      field.textContent = alias.name;
      shownActors.set(field, { ...alias, text:field.firstChild });
    }
  }

  function watchActorFields() {
    watchingActors = true;
    new MutationObserver(changes => {
      const fields = new Set();
      function collect(el) {
        if (el.nodeType !== 1) return;
        if (el.matches(actorField) || shownActors.has(el)) fields.add(el);
        for (const field of el.querySelectorAll(actorField)) fields.add(field);
      }
      for (const change of changes) {
        if (change.type === 'attributes') {
          collect(change.target);
        } else {
          const target = change.type === 'characterData' ? change.target.parentElement : change.target;
          const field = target?.closest?.(actorField);
          if (field) fields.add(field);
          for (const el of change.addedNodes) collect(el);
          for (const el of change.removedNodes) collect(el);
        }
      }
      for (const field of fields) showActor(field);
    }).observe(document.documentElement, { subtree:true, childList:true, characterData:true, attributes:true,
      attributeFilter:['data-aisep-entity','data-aisep-id','data-aisep-field','data-aisep-input','contenteditable'] });
  }

  function rememberActorAliases(query, seq, { entity, entries }) {
    if (!Array.isArray(entries)) return;
    const previous = actorReads.get(query);
    if (previous?.seq > seq) return;
    const next = new Map(entries.map(entry => [actorKey(entity, entry.id, entry.field), entry]));
    actorReads.set(query, { seq, entries:next });
    const changed = new Set();
    for (const [key, entry] of previous?.entries ?? []) {
      if (next.get(key)?.value !== entry.value || next.get(key)?.name !== entry.name) changed.add(key);
    }
    for (const [key, entry] of next) {
      if (previous?.entries.get(key)?.value !== entry.value || previous?.entries.get(key)?.name !== entry.name) changed.add(key);
    }
    if (!changed.size) return;
    if (!watchingActors) watchActorFields();
    const selectors = [...changed].flatMap(key => {
      const [entity, id, field] = JSON.parse(key).map(value => CSS.escape(value));
      const row = `[data-aisep-entity="${entity}"][data-aisep-id="${id}"]`;
      const leaf = `[data-aisep-field="${field}"]`;
      return [row + leaf, row + ' ' + leaf];
    });
    for (const field of document.querySelectorAll(selectors.join(','))) showActor(field);
  }
  // A host-initiated pick consumes the interaction before generated handlers see it.
  const selector = '[data-aisep-entity][data-aisep-id]';
  const pickHighlight = 'data-aisep-pick-highlight';
  const pickTabStops = new Set();
  let picking = false;
  let pickObserver;
  let highlightedRow;

  function rowFor(target) {
    return target?.closest?.(selector) ?? target?.parentElement?.closest?.(selector);
  }

  function highlightPickRow(row) {
    if (row === highlightedRow) return;
    highlightedRow?.removeAttribute(pickHighlight);
    highlightedRow = row;
    row?.setAttribute(pickHighlight, '');
  }

  function preparePickRow(row) {
    if (!row.hasAttribute('tabindex')) {
      row.tabIndex = 0;
      pickTabStops.add(row);
    }
  }

  function preparePickRows(root) {
    if (root.matches?.(selector)) preparePickRow(root);
    root.querySelectorAll(selector).forEach(preparePickRow);
  }

  function releasePickRow(row) {
    if (row.getAttribute('tabindex') === '0') row.removeAttribute('tabindex');
    pickTabStops.delete(row);
  }

  function updatePickRows(changes) {
    // A read can attach record identifiers to a panel already in the document.
    for (const change of changes) {
      if (change.type === 'attributes' && change.target.matches(selector)) preparePickRow(change.target);
      for (const node of change.addedNodes) {
        if (node.nodeType === 1 && node.isConnected) preparePickRows(node);
      }
    }
    for (const row of pickTabStops) {
      if (!row.isConnected || !row.matches(selector)) releasePickRow(row);
    }
    if (highlightedRow && (!highlightedRow.isConnected || !highlightedRow.matches(selector))) highlightPickRow();
  }

  function pickMode(active) {
    if (active === picking) return;
    picking = active;
    if (active) {
      preparePickRows(document);
      pickObserver = new MutationObserver(updatePickRows);
      pickObserver.observe(document.documentElement, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['data-aisep-entity', 'data-aisep-id'],
      });
      if (document.hasFocus()) highlightPickRow(rowFor(document.activeElement));
    } else {
      pickObserver.disconnect();
      pickObserver = undefined;
      highlightPickRow();
      for (const row of pickTabStops) releasePickRow(row);
    }
  }

  window.addEventListener('message', event => {
    if (event.source === window.parent && event.data?.type === 'aisep:pick') pickMode(event.data.active === true);
  });
  // The last pointer or focus movement identifies a single record. Events still resolve their own target when picking.
  window.addEventListener('pointermove', event => {
    if (picking) highlightPickRow(rowFor(event.target));
  }, true);
  window.addEventListener('pointerout', event => {
    if (picking && highlightedRow === rowFor(event.target)) highlightPickRow(rowFor(event.relatedTarget));
  }, true);
  window.addEventListener('focusin', event => {
    if (picking) highlightPickRow(rowFor(event.target));
  }, true);
  window.addEventListener('focusout', event => {
    if (picking && highlightedRow === rowFor(event.target) && highlightedRow !== rowFor(event.relatedTarget)) highlightPickRow();
  }, true);
  window.addEventListener('blur', () => {
    if (picking) highlightPickRow();
  });
  function capture(event) {
    if (!picking || (event.type === 'keydown' && !['Enter', ' ', 'Escape'].includes(event.key))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const row = rowFor(event.target);
    if (!row && event.key !== 'Escape') return;
    pickMode(false);
    const data = event.key === 'Escape' ? {} : { entity: row.dataset.aisepEntity, id: Number(row.dataset.aisepId) };
    window.parent.postMessage({ type: 'aisep:picked', ...data }, '*');
  }
  window.addEventListener('click', capture, true);
  window.addEventListener('keydown', capture, true);
  // A DOM token can select a row the page actually read. The query supplies the type.
  const hasRecordId = row => Number.isSafeInteger(row?._id) && row._id > 0;
  function recordFromDom(rows, token) {
    return rows.find(row => hasRecordId(row) && (row._id === token || String(row._id) === token));
  }

  function actionRows(command, rows, parent) {
    if (!Array.isArray(command?.ids) || command.availability === 'unavailable' || command.available === false) return [];
    const ids = new Set(command.ids);
    return rows.filter(row => hasRecordId(row) && ids.has(row._id) &&
      (!parent || (Number.isSafeInteger(parent.id) && parent.id > 0 && row[parent.field] === parent.id)));
  }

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
    recordFromDom,
    actionRows,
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
