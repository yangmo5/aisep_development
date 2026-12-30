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
  const skipTags = new Set(['HTML', 'BODY', 'HEAD', 'SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'NOSCRIPT']);
  const svgShapes = new Set(['PATH', 'CIRCLE', 'RECT', 'LINE', 'POLYLINE', 'POLYGON', 'ELLIPSE', 'G', 'USE']);
  const controlSelector = 'button, a, [role="button"], [role="tab"], [role="link"]';
  const pickTabStops = new Set();
  let picking = false;
  let pickObserver;
  let highlightedRow;
  let highlightedTarget;
  let pickedNode, pickedToken;

  function newPickToken() {
    const source = globalThis.crypto;
    try {
      if (typeof source?.randomUUID === 'function') return source.randomUUID();
    } catch { /* Try the standard random-byte source below. */ }
    try {
      if (typeof source?.getRandomValues === 'function') {
        return Array.from(source.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
      }
    } catch { /* No safe token can be issued. */ }
    return undefined;
  }

  function rowFor(target) {
    return target?.closest?.(selector) ?? target?.parentElement?.closest?.(selector);
  }

  function postHover(el, row) {
    if (window.parent === window) return;
    if (!picking || !el || !isVisibleElement(el)) {
      window.parent.postMessage({ type: 'aisep:pick-hover', rect: null, label: '' }, '*');
      return;
    }
    const r = el.getBoundingClientRect();
    window.parent.postMessage({
      type: 'aisep:pick-hover',
      rect: {
        left: Math.round(r.left),
        top: Math.round(r.top),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
        width: Math.max(2, Math.round(r.width)),
        height: Math.max(2, Math.round(r.height)),
      },
      label: formatTip(el, row),
      hasRecord: Boolean(row),
    }, '*');
  }

  function cleanText(raw, max) {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    return max && text.length > max ? text.slice(0, max - 1) + '…' : text;
  }

  function labelForElement(el) {
    if (!el || el.nodeType !== 1) return '';
    const aria = cleanText(el.getAttribute('aria-label'), 40);
    if (aria) return aria;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (el.id) {
        const linked = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        const linkedText = cleanText(linked?.textContent, 40);
        if (linkedText) return linkedText;
      }
      const wrapping = el.closest?.('label');
      if (wrapping) {
        const wrappingText = cleanText(wrapping.textContent, 40);
        if (wrappingText) return wrappingText;
      }
      const placeholder = cleanText(el.getAttribute('placeholder'), 40);
      if (placeholder) return placeholder;
      const title = cleanText(el.getAttribute('title'), 40);
      if (title) return title;
      if (tag === 'SELECT') {
        const opt = el.selectedOptions?.[0];
        const optText = cleanText(opt?.textContent, 40);
        if (optText) return optText;
      }
      if (tag === 'INPUT' && el.type !== 'password' && !['hidden', 'file'].includes((el.type || '').toLowerCase())) {
        const val = cleanText(el.value, 32);
        if (val) return val;
      }
      return cleanText(el.getAttribute('name') || el.getAttribute('data-aisep-input'), 40);
    }
    const title = cleanText(el.getAttribute('title'), 40);
    if (title) return title;
    const alt = cleanText(el.getAttribute('alt'), 40);
    if (alt) return alt;
    const text = cleanText(el.innerText || el.textContent, 40);
    return text;
  }

  function snippetForElement(el) {
    if (!el || el.nodeType !== 1) return '';
    const tag = el.tagName;
    if (tag === 'INPUT' && (el.type || '').toLowerCase() === 'password') {
      return cleanText(el.getAttribute('placeholder') || el.getAttribute('aria-label'), 120);
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      return cleanText(el.value || el.getAttribute('placeholder') || labelForElement(el), 120);
    }
    if (tag === 'SELECT') {
      return cleanText(el.selectedOptions?.[0]?.textContent || labelForElement(el), 120);
    }
    return cleanText(el.innerText || el.textContent, 120);
  }

  function cssPathFor(el) {
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && !skipTags.has(cur.tagName) && parts.length < 5) {
      let seg = cur.tagName.toLowerCase();
      if (cur.id && /^[A-Za-z_][\w-]*$/.test(cur.id)) {
        parts.unshift(`#${CSS.escape(cur.id)}`);
        break;
      }
      const fieldAttr = cur.getAttribute('data-aisep-field');
      const cmdAttr = cur.getAttribute('data-aisep-command');
      const nameAttr = cur.getAttribute('name');
      if (fieldAttr) seg += `[data-aisep-field="${CSS.escape(fieldAttr)}"]`;
      else if (cmdAttr) seg += `[data-aisep-command="${CSS.escape(cmdAttr)}"]`;
      else if (nameAttr) seg += `[name="${CSS.escape(nameAttr)}"]`;
      else {
        const cls = [...(cur.classList || [])].filter(c => c && c.length <= 24 && /^[A-Za-z_][\w-]*$/.test(c)).slice(0, 2);
        if (cls.length) seg += '.' + cls.map(c => CSS.escape(c)).join('.');
      }
      const parent = cur.parentElement;
      if (parent && !fieldAttr && !nameAttr) {
        const sameTag = [...parent.children].filter(sib => sib.tagName === cur.tagName);
        if (sameTag.length > 1) {
          seg += `:nth-of-type(${sameTag.indexOf(cur) + 1})`;
        }
      }
      parts.unshift(seg);
      cur = parent;
    }
    return parts.join(' > ');
  }

  function describeElement(el) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const dslNode = el.closest?.('[data-dsl-target]');
    let dslAnchor = null;
    if (dslNode?.dataset?.dslAnchor) {
      try { dslAnchor = JSON.parse(dslNode.dataset.dslAnchor); } catch {}
    }
    return {
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || '',
      label: dslNode?.dataset?.dslLabel || labelForElement(el),
      textSnippet: snippetForElement(el),
      cssPath: cssPathFor(el),
      field: el.getAttribute('data-aisep-field') || el.getAttribute('data-aisep-input') || el.getAttribute('name') || '',
      ...(dslNode?.dataset?.dslTarget ? {
        dslTarget: dslNode.dataset.dslTarget,
        dslLabel: dslNode.dataset.dslLabel || dslNode.dataset.dslTarget,
        ...(dslAnchor ? { dslAnchor } : {}),
      } : {}),
      rect: {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.max(2, Math.round(r.width)),
        height: Math.max(2, Math.round(r.height)),
      },
      styles: {
        fontSize: cs.fontSize,
        color: cs.color,
        backgroundColor: cs.backgroundColor,
        borderRadius: cs.borderRadius,
        padding: cs.padding,
      },
    };
  }

  function isVisibleElement(el) {
    if (!el || el.nodeType !== 1 || !el.isConnected) return false;
    if (skipTags.has(el.tagName)) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width >= 1 && r.height >= 1;
  }

  function pickTargetFor(raw) {
    let el = raw?.nodeType === 1 ? raw : raw?.parentElement;
    if (!el) return null;
    const dslHit = el.closest?.('[data-dsl-target]');
    if (dslHit && isVisibleElement(dslHit)) return dslHit;
    if (svgShapes.has(el.tagName.toUpperCase())) {
      const ctrl = el.closest?.(controlSelector) ?? el.closest?.('svg');
      if (ctrl && isVisibleElement(ctrl)) return ctrl;
    }
    while (el && el.nodeType === 1 && !skipTags.has(el.tagName)) {
      if (isVisibleElement(el)) return el;
      el = el.parentElement;
    }
    return null;
  }

  function formatTip(el, row) {
    if (el?.dataset?.dslTarget) {
      const suffix = row ? ` (#${row.dataset.aisepId})` : '';
      return `${el.dataset.dslTarget} · ${el.dataset.dslLabel || el.dataset.dslTarget}${suffix}`;
    }
    const tag = el.tagName.toLowerCase();
    const label = cleanText(labelForElement(el), 24);
    const en = /^en(?:-|$)/i.test(document.documentElement.lang);
    const suffix = row ? ` (#${row.dataset.aisepId})` : '';
    if (label) {
      return en ? `${tag} · "${label}"${suffix}` : `${tag} · 「${label}」${suffix}`;
    }
    if (row) return `#${row.dataset.aisepId}`;
    const field = el.getAttribute('data-aisep-field') || el.getAttribute('name');
    return field ? `${tag}[${field}]` : tag;
  }

  function highlightPickTarget(target) {
    const el = target ? pickTargetFor(target) : null;
    const row = target ? rowFor(target) : null;
    highlightedTarget = el;
    highlightPickRow(row);
    postHover(el, row);
  }

  function refreshOverlay() {
    if (!picking || !highlightedTarget) return;
    postHover(highlightedTarget, highlightedRow);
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
    if (highlightedTarget && !highlightedTarget.isConnected) {
      highlightedTarget = undefined;
      postHover(null, null);
    }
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
      if (document.hasFocus()) highlightPickTarget(document.activeElement);
    } else {
      pickObserver.disconnect();
      pickObserver = undefined;
      highlightedTarget = undefined;
      highlightPickRow();
      postHover(null, null);
      for (const row of pickTabStops) releasePickRow(row);
    }
  }

  function collectStylesheetText() {
    const chunks = [];
    try {
      for (const sheet of document.styleSheets || []) {
        try {
          const rules = sheet.cssRules;
          if (!rules) continue;
          for (const rule of rules) chunks.push(rule.cssText);
        } catch {
          const owner = sheet.ownerNode;
          if (owner && owner.tagName === 'STYLE' && owner.textContent) chunks.push(owner.textContent);
        }
      }
    } catch {
      for (const style of document.querySelectorAll('style')) {
        if (style.textContent) chunks.push(style.textContent);
      }
    }
    return chunks.join('\n');
  }

  function snapshotDocument(seq, rect) {
    try {
      const cloneBody = document.body.cloneNode(true);
      const liveControls = document.body.querySelectorAll('input, textarea, select');
      const cloneControls = cloneBody.querySelectorAll('input, textarea, select');
      const count = Math.min(liveControls.length, cloneControls.length);
      for (let i = 0; i < count; i++) {
        const live = liveControls[i];
        const copy = cloneControls[i];
        if (live.tagName === 'INPUT') {
          const kind = (live.type || '').toLowerCase();
          if (kind === 'checkbox' || kind === 'radio') {
            if (live.checked) copy.setAttribute('checked', '');
            else copy.removeAttribute('checked');
          } else if (kind === 'password') {
            copy.setAttribute('value', live.value ? '•'.repeat(Math.min(12, live.value.length)) : '');
          } else if (kind !== 'file') {
            copy.setAttribute('value', live.value ?? '');
          }
        } else if (live.tagName === 'TEXTAREA') {
          copy.textContent = live.value ?? '';
        } else if (live.tagName === 'SELECT') {
          const liveOpts = live.options || [];
          const copyOpts = copy.options || [];
          for (let j = 0; j < Math.min(liveOpts.length, copyOpts.length); j++) {
            if (liveOpts[j].selected) copyOpts[j].setAttribute('selected', '');
            else copyOpts[j].removeAttribute('selected');
          }
        }
      }
      for (const stray of cloneBody.querySelectorAll('script, noscript, iframe, object, embed, link[rel="stylesheet"]')) {
        stray.remove();
      }
      for (const marked of cloneBody.querySelectorAll(`[${pickHighlight}]`)) {
        marked.removeAttribute(pickHighlight);
      }
      cloneBody.removeAttribute(pickHighlight);
      const html = new XMLSerializer().serializeToString(cloneBody);
      const css = collectStylesheetText();
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const rootBg = getComputedStyle(document.documentElement).backgroundColor;
      const background = bodyBg && bodyBg !== 'rgba(0, 0, 0, 0)' && bodyBg !== 'transparent'
        ? bodyBg
        : rootBg && rootBg !== 'rgba(0, 0, 0, 0)' && rootBg !== 'transparent'
          ? rootBg
          : '#ffffff';
      const width = Math.max(1, Math.round(window.innerWidth || document.documentElement.clientWidth || 800));
      const height = Math.max(1, Math.round(window.innerHeight || document.documentElement.clientHeight || 600));
      const scrollX = Math.round(window.scrollX || 0);
      const scrollY = Math.round(window.scrollY || 0);
      window.parent.postMessage({ type: 'aisep:captured', seq, html, css, width, height, scrollX, scrollY, background, rect: rect ?? null }, '*');
    } catch (err) {
      window.parent.postMessage({ type: 'aisep:captured', seq, error: String(err?.name || 'CAPTURE_FAILED') }, '*');
    }
  }

  window.addEventListener('message', event => {
    if (event.source !== window.parent) return;
    if (event.data?.type === 'aisep:pick') pickMode(event.data.active === true);
    if (event.data?.type === 'aisep:pick-check' && Number.isSafeInteger(event.data.seq)) {
      const id = pickedNode?.id;
      const matches = id && document.querySelectorAll(`#${CSS.escape(id)}`);
      const valid = event.data.token === pickedToken && pickedNode?.isConnected &&
        /^[A-Za-z_][\w-]*$/.test(id || '') && matches?.length === 1 && matches[0] === pickedNode &&
        isVisibleElement(pickedNode);
      window.parent.postMessage({ type:'aisep:pick-check-result', seq:event.data.seq, valid:!!valid }, '*');
    }
    if (event.data?.type === 'aisep:capture' && Number.isSafeInteger(event.data.seq)) {
      snapshotDocument(event.data.seq, event.data.rect);
    }
  });
  // Track pointer and focus across any visible element while keeping record highlights synced.
  window.addEventListener('pointermove', event => {
    if (picking) highlightPickTarget(event.target);
  }, true);
  window.addEventListener('pointerout', event => {
    if (!picking) return;
    if (!event.relatedTarget) {
      highlightedTarget = undefined;
      highlightPickRow();
      postHover(null, null);
    } else if (highlightedRow === rowFor(event.target)) {
      highlightPickTarget(event.relatedTarget);
    }
  }, true);
  window.addEventListener('focusin', event => {
    if (picking) highlightPickTarget(event.target);
  }, true);
  window.addEventListener('focusout', event => {
    if (picking && highlightedRow === rowFor(event.target) && highlightedRow !== rowFor(event.relatedTarget)) {
      if (event.relatedTarget) highlightPickTarget(event.relatedTarget);
      else {
        highlightedTarget = undefined;
        highlightPickRow();
        postHover(null, null);
      }
    }
  }, true);
  window.addEventListener('scroll', refreshOverlay, true);
  window.addEventListener('resize', refreshOverlay);
  window.addEventListener('blur', () => {
    if (picking) {
      highlightedTarget = undefined;
      highlightPickRow();
      postHover(null, null);
    }
  });
  function capture(event) {
    if (!picking || (event.type === 'keydown' && !['Enter', ' ', 'Escape'].includes(event.key))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'Escape') {
      pickMode(false);
      window.parent.postMessage({ type: 'aisep:picked' }, '*');
      return;
    }
    const row = rowFor(event.target);
    const target = pickTargetFor(event.target) || row;
    if (!target) return;
    const uiElement = describeElement(target);
    const token = newPickToken();
    if (!token) {
      pickedNode = undefined;
      pickedToken = undefined;
      pickMode(false);
      window.parent.postMessage({ type: 'aisep:picked', error: 'RANDOM_UNAVAILABLE' }, '*');
      return;
    }
    pickedNode = target;
    pickedToken = token;
    uiElement.pickToken = pickedToken;
    pickMode(false);
    const data = row
      ? { entity: row.dataset.aisepEntity, id: Number(row.dataset.aisepId), uiElement }
      : { uiElement };
    window.parent.postMessage({ type: 'aisep:picked', ...data }, '*');
  }
  window.addEventListener('click', capture, true);
  window.addEventListener('keydown', capture, true);
  // Sandbox frames without allow-forms suppress native form submit events.
  // Track observed submits per form and synthesize exactly one when blocked.
  if (typeof document !== 'undefined') {
    const submitCounts = new WeakMap();
    const isSubmitControl = el => {
      if (!el || typeof el !== 'object') return false;
      const tag = el.tagName;
      if (tag === 'BUTTON') {
        const raw = el.getAttribute?.('type');
        return !raw || /^submit$/i.test(raw) || el.type === 'submit';
      }
      if (tag === 'INPUT') {
        const kind = (el.type || '').toLowerCase();
        return kind === 'submit' || kind === 'image';
      }
      return false;
    };
    const isDisabledControl = el => {
      if (!el || el.disabled) return true;
      try { return Boolean(el.matches?.(':disabled')); } catch { return false; }
    };
    const formOf = el => {
      if (!el) return null;
      if (el.form) return el.form;
      return el.closest?.('form') ?? null;
    };
    const findDefaultSubmitter = form => {
      if (!form?.elements) return null;
      for (const el of form.elements) {
        if (isSubmitControl(el)) return el;
      }
      return null;
    };
    const implicitSubmitType = el => {
      if (!el || el.tagName !== 'INPUT') return false;
      const kind = (el.type || 'text').toLowerCase();
      return ['text', 'search', 'url', 'tel', 'email', 'password', 'date', 'month', 'week', 'time', 'datetime-local', 'number'].includes(kind);
    };
    const countImplicitInputs = form => {
      if (!form?.elements) return 0;
      let count = 0;
      for (const el of form.elements) {
        if (implicitSubmitType(el) && ['text', 'search', 'url', 'tel', 'email', 'password', 'number'].includes((el.type || 'text').toLowerCase())) {
          count++;
        }
      }
      return count;
    };
    const emitSyntheticSubmit = (form, submitter) => {
      if (!form?.isConnected || typeof form.dispatchEvent !== 'function') return;
      if (submitter && isDisabledControl(submitter)) return;
      const bypassValidation = Boolean(form.noValidate || submitter?.formNoValidate);
      if (!bypassValidation && typeof form.reportValidity === 'function' && !form.reportValidity()) return;
      let submitEvent;
      if (typeof SubmitEvent === 'function') {
        submitEvent = new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: submitter ?? null });
      } else {
        submitEvent = new Event('submit', { bubbles: true, cancelable: true });
        try { Object.defineProperty(submitEvent, 'submitter', { value: submitter ?? null }); } catch {}
      }
      form.dispatchEvent(submitEvent);
    };
    const scheduleFallback = (event, form, submitter) => {
      if (!form || event.defaultPrevented) return;
      const before = submitCounts.get(form) ?? 0;
      setTimeout(() => {
        if (picking || event.defaultPrevented) return;
        if ((submitCounts.get(form) ?? 0) !== before) return;
        emitSyntheticSubmit(form, submitter);
      }, 0);
    };
    window.addEventListener('submit', event => {
      const form = event.target;
      if (form && typeof form === 'object') {
        submitCounts.set(form, (submitCounts.get(form) ?? 0) + 1);
      }
    }, true);
    window.addEventListener('click', event => {
      if (picking || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const control = event.target?.closest?.('button, input');
      if (!isSubmitControl(control) || isDisabledControl(control)) return;
      const form = formOf(control);
      if (!form) return;
      scheduleFallback(event, form, control);
    }, true);
    window.addEventListener('keydown', event => {
      if (picking || event.key !== 'Enter' || event.isComposing || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!implicitSubmitType(target) || isDisabledControl(target)) return;
      const form = formOf(target);
      if (!form) return;
      const submitter = findDefaultSubmitter(form);
      // When a default submitter exists, browsers dispatch a click on it for Enter,
      // which the click listener above handles once without double-firing.
      if (!submitter && countImplicitInputs(form) === 1) {
        scheduleFallback(event, form, null);
      }
    }, true);
  }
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
