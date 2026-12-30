import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { openKernel } from './runtime/runtime.mjs';
import { validValue } from './runtime/contract.mjs';
import { desktopViewport, inspectDisplay } from './ui-display.mjs';
import { compareLayouts, comparisonCommands, missingLayout } from './ui-layout-comparison.mjs';
import { checkTargetSwitch } from './ui-target-switch.mjs';

import { prototypeHtml } from './client/page.mjs';
import { queryArgs } from './client/protocol.mjs';
import { checkUiFollowUp } from './gen/route-follow-up.mjs';
export { prototypeHtml, checkResources } from './client/page.mjs';

const clientScript = readFileSync(new URL('./client/aisep-client.js', import.meta.url), 'utf8');

// Keep projections and references consistent, and avoid coincidental matches
// with a default quantity or revision of 1 when the key range allows it.
function sampleKeys({ entities, commands }) {
  return new Map(entities.map(({ id }, index) => {
    const keys = commands.filter(c => c.target?.entity === id).map(c => c.input.find(f => f.id === c.target.by));
    const min = Math.max(1, ...keys.map(key => key.min ?? 1));
    const max = Math.min(Infinity, ...keys.map(key => key.max ?? Infinity));
    return [id, Math.max(min, Math.min(max, index + 2))];
  }));
}

// Give the renderer just the declared projection. No business data or credentials enter the probe.
function sample(contract, query, ids) {
  const entity = contract.entities.find(e => e.id === query.entity);
  const values = { _id: ids.get(entity.id), _createdBy: 'preview', _rev: 1, _createdAt: '2026-01-01T00:00:00.000Z' };
  for (const f of entity.fields) {
    const defaults = { text: '示例', time: values._createdAt, actor: values._createdBy, boolean: false,
      integer: Math.min(f.max ?? Infinity, Math.max(f.min ?? 1, 1)), enum: f.values?.[0] };
    const reference = f.type.startsWith('ref(') ? ids.get(f.type.slice(4, -1)) : undefined;
    values[f.id] = f.default ?? defaults[f.type] ?? reference ?? 1;
  }
  return Object.fromEntries(query.fields.map(key => [key, values[key]]));
}

// Runs in a fresh browser context before the page's first script. Never click or execute a write.
function installProbe({ caps, rows, compare }) {
  const calls = { queries: [], commands: [] };
  const returned = new Set();
  const reads = new Set();
  let comparable = compare;
  let last = performance.now(), external = false;
  const updated = () => { last = performance.now(); };
  new MutationObserver(updated).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  addEventListener('securitypolicyviolation', () => { external = true; });
  const record = (kind, id) => { calls[kind].push(typeof id === 'string' ? id : null); updated(); };
  const simulated = {
    async caps() { updated(); return structuredClone(caps); },
    async query(id, params = {}) {
      record('queries', id);
      if (comparable) {
        const entries = params && [Object.prototype, null].includes(Object.getPrototypeOf(params)) && Object.entries(params);
        if (!entries || entries.some(([, value]) => value !== null &&
          !['string', 'boolean'].includes(typeof value) && !Number.isFinite(value))) comparable = false;
        else {
          const read = JSON.stringify([id, entries.sort(([a], [b]) => a.localeCompare(b))]);
          if (read.length > 2048 || reads.size >= 32) comparable = false;
          else reads.add(read);
        }
      }
      if (!Object.hasOwn(rows, id)) return { status: 'ok', rows: [] };
      const { entity, row } = rows[id];
      if (Object.hasOwn(row, '_id')) returned.add(`${entity}:${row._id}`);
      return { status: 'ok', rows: [structuredClone(row)] };
    },
    async command(id) { record('commands', id); return { status: 'ok', id: 1 }; },
    onChange() { return () => {}; },
  };
  // Keep the pure DOM bindings from the actual client, while the sample pass
  // substitutes responses and forbids page-initiated traffic.
  Object.defineProperty(window, 'aisep', { configurable: true, set(client) {
    Object.defineProperty(window, 'aisep', { value: Object.freeze({ ...client, ...simulated }) });
  } });
  const shown = node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  Object.defineProperty(window, '__uiObservation', { value: () => {
    let records = 0, mismatches = 0;
    const recordKeys = [];
    for (const node of document.querySelectorAll('[data-aisep-entity][data-aisep-id]')) {
      // A display:contents wrapper has no box of its own, but can group visible fields.
      if (!shown(node) && !(getComputedStyle(node).display === 'contents' && [...node.querySelectorAll('*')].some(shown))) continue;
      const key = `${node.dataset.aisepEntity}:${node.dataset.aisepId}`;
      if (returned.has(key)) {
        records++;
        if (comparable) recordKeys.push(key);
      } else mismatches++;
    }
    return { ...calls, external, records, mismatches, quiet: performance.now() - last,
      ...(comparable && { reads: [...reads].sort(), recordKeys: recordKeys.sort() }) };
  } });
}

// Keep a missing read path distinct from a page that ignores or misbinds one.
function checkRecords(contract, caps, { queries, records, mismatches }) {
  if (records && !mismatches) return;
  const available = contract.queries.filter(q => caps.queries.some(c => c.id === q.id));
  const called = available.filter(q => queries.includes(q.id));
  // The probe has all roles. Never suggest another role's read as a repair.
  const keyed = available.filter(q => q.fields.includes('_id') && called.some(read =>
    read.entity === q.entity && read.roles.some(role => q.roles.includes(role))));
  const paths = list => list.map(q => `${q.id}(${q.entity}).fields`).join(', ');
  const fail = (code, reason) => {
    throw Object.assign(new TypeError(`Expected data-aisep-entity and data-aisep-id on the same rendered record. ${reason}`),
      { code, diagnostic: { code, reason } });
  };
  if (!keyed.length) {
    fail('UI_RECORD_PROJECTION', `已调用的 ${paths(called)} 未投影 _id，同实体、同角色没有带编号的候选查询。请核对契约的授权读路径，不能用业务值、常量或能力列表代替。`);
  }
  if (!keyed.some(q => queries.includes(q.id))) {
    fail('UI_RECORD_QUERY', `页面实际调用的查询没有返回 _id。按当前权限和任务选择带 _id 的查询并渲染其结果。可核对 ${paths(keyed)}。`);
  }
  fail('UI_RECORD_BINDING', '实际查询已返回 _id。请在同一可见记录容器上绑定 data-aisep-entity 为该查询的实体、data-aisep-id 为该行的 row._id，逐条核对。');
}

async function buttonNames(page) {
  // Chrome computes the same accessible name the subsequent getByRole click uses, including labels and icons.
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  const names = new Set(nodes.filter(n => !n.ignored && n.role?.value === 'button').map(n => n.name?.value).filter(Boolean));
  const controls = [];
  for (const name of names) {
    for (const button of await page.getByRole('button', { name, exact: true }).all()) {
      if (await button.isVisible()) controls.push(name);
    }
  }
  return controls;
}

function entryBinding({ command, fields }) {
  const marker = '[data-aisep-command]';
  const record = '[data-aisep-entity][data-aisep-id]';
  const shown = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const buttons = [...document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"], input[type="image"]')]
    .filter(el => shown(el) && !el.closest(record) && el.type !== 'reset');
  const marked = buttons.filter(el => el.closest(marker)?.dataset.aisepCommand === command);
  if (!fields.length && marked.length !== 1) return null;
  const candidates = marked.length ? marked : buttons.filter(el => !el.closest(marker));
  const matches = [];
  for (const button of candidates) {
    const area = button.parentElement.closest(marker);
    const form = button.form;
    const scope = area ?? form ?? (marked.length ? button.parentElement : button.closest('section'));
    if (!scope || !scope.contains(button) || scope === document.body || (area && area.dataset.aisepCommand !== command)) continue;
    if (buttons.some(el => {
      if (el === button || !(scope.contains(el) || (form && el.form === form))) return false;
      const owner = el.closest(marker);
      return !owner || owner.dataset.aisepCommand === command ||
        (form && el.form === form && ['submit', 'image'].includes(el.type));
    })) continue;
    const inputs = [...scope.querySelectorAll('input, textarea, select, [contenteditable="true"]')]
      .filter(el => !['button', 'submit', 'image', 'reset', 'hidden'].includes(el.type) && shown(el));
    if (inputs.length !== fields.length || (form && [...form.elements].some(el => !scope.contains(el) && el.willValidate))) continue;
    const controls = fields.map(id => inputs.find(el => {
      const mark = el.dataset.aisepInput;
      const owner = el.closest(marker);
      if ((owner && owner.dataset.aisepCommand !== command) || (mark && el.name && mark !== el.name)) return false;
      // Separate sibling markers can bind an input and a button without a form.
      if (marked.length && !area && !form && !owner) return false;
      return (mark || el.name) === id;
    }));
    if (controls.every(Boolean) && new Set(controls).size === fields.length) {
      matches.push({ button, controls, legacy: !marked.length });
    }
  }
  if (matches.length !== 1 || marked.length > 1) return null;
  const match = matches[0];
  if (!fields.length && match.button.disabled === true) {
    // An enabled affordance anywhere on the page could submit, select or reveal
    // another path. The replay leaves these controls alone.
    const selectors = [
      'button', 'a[href]', 'input:not([type="hidden"])', 'select', 'textarea', 'summary', 'label[for]',
      '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="option"]',
      '[role="combobox"]', '[role="listbox"]', '[role="radio"]', '[role="checkbox"]', '[role="switch"]',
      '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]', '[onclick]', '[aria-controls]',
    ];
    match.otherControl = [...document.querySelectorAll(selectors.join(','))].some(el =>
      el !== match.button && shown(el) && !el.matches(':disabled') && !el.closest('[inert]'));
  }
  return match;
}

// Chrome also reports script-driven click targets that have no control role.
async function hasOtherClickTarget(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { documents, strings } = await cdp.send('DOMSnapshot.captureSnapshot',
      { computedStyles: ['visibility', 'opacity', 'pointer-events'] });
    return documents.some(({ nodes, layout }) => {
      const clickable = new Set(nodes.isClickable?.index);
      return layout.nodeIndex.some((node, i) => {
        if (!clickable.has(node) || nodes.nodeType[node] !== 1) return false;
        const [, , width, height] = layout.bounds[i];
        const [visibility, opacity, pointer] = layout.styles[i].map(index => strings[index]);
        if (!width || !height || visibility === 'hidden' || visibility === 'collapse' || opacity === '0' || pointer === 'none') return false;
        return !nodes.attributes[node].some((attribute, position) =>
          position % 2 === 0 && ['disabled', 'inert'].includes(strings[attribute]));
      });
    });
  } catch {
    return true;
  } finally {
    await cdp.detach();
  }
}

// Older pages can still establish a local binding when the registered click
// listener starts with a literal command call. An unrelated button is not evidence.
async function legacyEntryBinding(page, button, command) {
  const id = await button.getAttribute('id');
  if (!id || !/^[a-z][\w-]*$/iu.test(id) || await page.locator(`[id="${id}"]`).count() !== 1) return false;
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[id="${id}"]` });
    if (!nodeId) return false;
    const { object } = await cdp.send('DOM.resolveNode', { nodeId, objectGroup: 'entry-listeners' });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: object.objectId });
    const clicks = listeners.filter(listener => listener.type === 'click');
    const startsWithCommand = /^\(\s*\)\s*=>\s*(?:[\w$]+\(\s*async\s*\(\s*\)\s*=>\s*)?\{?\s*(?:await\s+)?aisep\.command\(\s*(['"])([A-Za-z][\w]*)\1\s*,/u;
    return clicks.length === 1 && startsWithCommand.exec(clicks[0].handler?.description)?.[2] === command;
  } finally {
    await cdp.detach();
  }
}

function entryValue(field, bounds, control) {
  if (control.disabled || control.readOnly) return;
  if (field.type === 'text' && ['text', 'textarea'].includes(control.type)) {
    const length = Math.max(control.minLength, 1);
    const max = Math.min(field.maxLength ?? Infinity, control.maxLength < 0 ? Infinity : control.maxLength);
    if (length <= Math.min(max, 64)) return 'X'.repeat(length);
  }
  if (field.type === 'integer' && ['number', 'text'].includes(control.type)) {
    const min = Math.max(field.min ?? Number.MIN_SAFE_INTEGER, bounds?.min ?? Number.MIN_SAFE_INTEGER,
      control.min === '' ? Number.MIN_SAFE_INTEGER : Math.ceil(Number(control.min)));
    const max = Math.min(field.max ?? Number.MAX_SAFE_INTEGER, bounds?.max ?? Number.MAX_SAFE_INTEGER,
      control.max === '' ? Number.MAX_SAFE_INTEGER : Math.floor(Number(control.max)));
    if (min <= max) return Math.max(min, Math.min(1, max));
  }
}

// Count delegated and property handlers as possible activation paths. Exclude
// only the bundled client and the browser driver's own injected hit testing.
async function entryActivationListeners(cdp, scripts, anonymousScripts) {
  const groups = await Promise.all(['window', 'document'].map(async expression => {
    const { result } = await cdp.send('Runtime.evaluate', { expression, objectGroup: 'first-action' });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', {
      objectId: result.objectId, depth: expression === 'document' ? -1 : 1, pierce: true,
    });
    return listeners;
  }));
  const activation = /^(?:click|auxclick|dblclick|mouse|pointer|touch|focus|blur|key|input|beforeinput|change|submit|invalid|formdata|toggle|beforetoggle|drag|drop|contextmenu|wheel)/u;
  const types = [];
  for (const { scriptId, type } of groups.flat().filter(listener => activation.test(listener.type))) {
    if (!scripts.has(scriptId)) {
      const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId });
      const driver = anonymousScripts.has(scriptId) && scriptSource.includes('__playwright_global_listeners_check__') &&
        scriptSource.includes('return new (module.exports.InjectedScript())(globalThis,');
      scripts.set(scriptId, driver || scriptSource === clientScript.replaceAll('\r\n', '\n'));
    }
    if (!scripts.get(scriptId)) types.push(type);
  }
  return types;
}

function entryHasOtherControl({ button, commands }) {
  const controls = 'button, a[href], summary, input:not([type="hidden"]), select, textarea, [contenteditable="true"], ' +
    '[tabindex]:not([tabindex="-1"]), [aria-controls], [role="button"], [role="link"], [role="tab"], ' +
    '[role="menuitem"], [role="option"], [role="combobox"], [role="radio"], [role="checkbox"], [role="switch"]';
  return [...document.querySelectorAll(controls)].some(el => {
    const formField = button.form && el.form === button.form && el.matches('input,textarea,select') &&
      !['button', 'submit', 'image', 'reset'].includes(el.type);
    if (el === button || formField) return false;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.matches(':disabled') || el.closest('[inert]')) return false;
    return Boolean(button.form || el.form) || el.localName !== 'button' || el.matches('[is],[popovertarget],[commandfor]') ||
      !commands.includes(el.closest('[data-aisep-command]')?.dataset.aisepCommand);
  });
}

async function observeEntryActivation(page, button, ready, entry, command, mode, commands) {
  const observe = reason => ({ status: 'observed', reason });
  let cdp, stop;
  const action = { command };
  try {
    cdp = await page.context().newCDPSession(page);
    const scripts = new Map(), anonymousScripts = new Set();
    cdp.on('Debugger.scriptParsed', ({ scriptId, url }) => { if (!url) anonymousScripts.add(scriptId); });
    cdp.on('Log.entryAdded', ({ entry: log }) => {
      if (entry.action !== action || log.source !== 'security' || log.url !== `${entry.origin}/`) return;
      if (log.text.startsWith('Blocked form submission to ') &&
          log.text.endsWith("because the form's frame is sandboxed and the 'allow-forms' permission is not set.")) action.formBlocked = true;
    });
    await Promise.all([cdp.send('Log.enable'), cdp.send('Debugger.enable')]);
    const before = await entryActivationListeners(cdp, scripts, anonymousScripts);
    if (!ready()) return observe('page-not-ready');
    stop = await button.evaluateHandle(el => window.__watchEntryClick(el));
    const beforeReads = entry.queries;
    entry.action = action;
    await button.click({ timeout: 700 });
    const quiet = await settled(page);
    const click = await stop.evaluate(finish => finish());
    await stop.dispose();
    stop = undefined;
    if (action.dialog) return observe('dialog-dismissed');
    if (!click.delivered || !ready()) return observe('interaction-unproven');
    if (action.attempted) return { status: 'actionable' };
    if (click.changed) return observe('screen-changed');
    if (!quiet || click.prevented || click.submitted || entry.queries !== beforeReads) {
      return observe('activation-unproven');
    }
    const listeners = [...before, ...await entryActivationListeners(cdp, scripts, anonymousScripts)];
    if (mode === 'submit' && (!action.formBlocked || !before.includes('submit') || listeners.some(type => type !== 'submit'))) {
      return observe('activation-unproven');
    }
    if (mode === 'button' && listeners.length) return observe('activation-unproven');
    if (await page.evaluate(entryHasOtherControl, { button, commands })) return observe('other-entry-unproven');
    if (mode === 'submit') return { status: 'sandbox-submit' };
    return { status: 'unbound' };
  } catch (error) {
    if (error.name === 'TimeoutError' || error.message.includes('Element is not attached')) return observe('interaction-unproven');
    if (!ready() || error.message.includes('Execution context was destroyed')) return observe('interaction-unproven');
    if (error.message.startsWith('cdpSession.send:') || error.message.includes('newCDPSession')) return observe('browser-evidence-unavailable');
    throw error;
  } finally {
    entry.action = undefined;
    await stop?.evaluate(finish => finish()).catch(() => {});
    await stop?.dispose().catch(() => {});
    await cdp?.detach().catch(() => {});
  }
}

// Reuse the browser page. Each navigation gets a fresh document and origin so
// inputs and browser storage cannot carry over to another command or identity.
async function createEntryReplay(browser, prototype, contract) {
  const page = await browser.newPage({ viewport: desktopViewport, acceptDownloads: false, serviceWorkers: 'block' });
  let attempt, sequence = 0;
  page.on('pageerror', error => {
    if (!attempt) return;
    // A handler can leave the deliberately aborted fetch rejection uncaught.
    if (attempt.action?.attempted && error.name === 'TypeError' && error.message === 'Failed to fetch') return;
    attempt.rejected = true;
  });
  page.on('dialog', dialog => {
    if (attempt?.action) attempt.action.dialog = true;
    void dialog.dismiss().catch(() => {});
  });
  await page.addInitScript(() => {
    let last = performance.now(), violation = false, changes = 0;
    new MutationObserver(() => { last = performance.now(); changes++; })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    addEventListener('securitypolicyviolation', () => { violation = true; });
    Object.defineProperty(window, '__entrySettled', { value: () => !violation && performance.now() - last >= 150 });
    Object.defineProperty(window, '__watchEntryClick', { value: button => {
      const before = changes;
      let clicks = 0, click, submitted = false;
      const record = event => {
        if (!event.isTrusted || !event.composedPath().includes(button)) return;
        clicks++;
        click = event;
        last = performance.now();
      };
      const submit = event => { if (event.target === button.form) submitted = true; };
      addEventListener('click', record, true);
      addEventListener('submit', submit, true);
      return () => {
        removeEventListener('click', record, true);
        removeEventListener('submit', submit, true);
        return { delivered: clicks === 1, prevented: click?.defaultPrevented, submitted, changed: changes !== before };
      };
    } });
  });
  await page.context().routeWebSocket('**/*', socket => {
    if (attempt) attempt.rejected = true;
    return socket.close();
  });
  await page.context().route('**/*', async route => {
    const entry = attempt;
    const req = route.request();
    const url = new URL(req.url());
    if (!entry || url.origin !== entry.origin) return route.abort();
    if (!entry.served && req.isNavigationRequest() && url.href === entry.origin + '/') {
      entry.served = true;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: prototype, headers: {
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; sandbox allow-scripts allow-same-origin; form-action 'none'; base-uri 'none'",
      } });
    }
    if (req.method() === 'GET' && url.pathname === '/api/caps') {
      await route.fulfill({ json: { ...entry.kernel.caps(entry.actor), roles: [...entry.actor.roles] } });
      entry.capabilityRead = true;
      return;
    }
    const query = req.method() === 'GET' && contract.queries.find(op => url.pathname === `/api/q/${op.id}`);
    if (query) {
      const { input, id } = queryArgs(query, url.searchParams);
      const result = entry.kernel.query(query.id, entry.actor, input, { id });
      if (result.status !== 'ok' || result.rows.length) entry.rejected = true;
      else if (id === undefined) entry.reads.set(JSON.stringify([query.id, input]), { query, input });
      await route.fulfill({ json: result, status: result.status === 'ok' ? 200 : 403 });
      entry.queries++;
      return;
    }
    // Record a reached endpoint without running or acknowledging the command.
    if (entry.action && req.method() === 'POST' && !req.isNavigationRequest() && url.pathname === `/api/cmd/${entry.action.command}`) {
      entry.action.attempted = true;
      return route.abort();
    }
    entry.rejected = true;
    return route.abort();
  });
  const run = async (kernel, actor, inspect) => {
    const entry = { origin: `https://entry-${++sequence}.invalid`, kernel, actor, queries: 0, reads: new Map() };
    attempt = entry;
    const ready = () => entry.capabilityRead && entry.queries > 0 && !entry.rejected;
    try {
      await page.goto(entry.origin, { waitUntil: 'load', timeout: 3000 });
      if (await settled(page) && ready()) return await inspect(page, ready, entry.reads, (button, command, mode) => {
        const commands = contract.commands.filter(op => !op.target && op.roles.some(role => actor.roles.includes(role))).map(op => op.id);
        return observeEntryActivation(page, button, ready, entry, command, mode, commands);
      });
    } catch (error) {
      if (error.name !== 'TimeoutError' && !entry.rejected) throw error;
    } finally {
      attempt = undefined;
    }
    return { status: 'observed', reason: 'page-not-ready' };
  };
  return Object.assign(run, { close: () => page.close().catch(() => {}) });
}

async function settled(page) {
  try {
    const handle = await page.waitForFunction(() => window.__entrySettled(), undefined, { timeout: 1500 });
    await handle.dispose();
    return true;
  } catch (error) {
    if (error.name === 'TimeoutError') return false;
    throw error;
  }
}

async function inspectEntry(page, ready, op, cap, prove, activate) {
  const observe = reason => ({ status: 'observed', reason });
  const fields = op.input.map(f => f.id);
  const zero = fields.length === 0;
  const args = { command: op.id, fields };
  const binding = await page.evaluateHandle(entryBinding, args);
  if (!await binding.evaluate(value => Boolean(value))) return observe('ambiguous-binding');
  const button = (await binding.getProperty('button')).asElement();
  const legacy = await binding.evaluate(value => value.legacy);
  if (legacy && !await legacyEntryBinding(page, button, op.id)) return observe('ambiguous-binding');
  const controls = await binding.getProperty('controls');
  const descriptions = await controls.evaluate(els => els.map(el => ({
    type: el.type, min: el.min ?? '', max: el.max ?? '', minLength: el.minLength, maxLength: el.maxLength,
    disabled: el.matches(':disabled'), readOnly: el.readOnly,
  })));
  const values = op.input.map((f, i) => entryValue(f, cap.bounds?.[f.id], descriptions[i]));
  if (!op.input.every((f, i) => validValue(f, values[i]))) return observe('invalid-input');

  try {
    const initiallyDisabled = zero && await button.evaluate(el => el.disabled === true);
    for (const [i, value] of values.entries()) {
      const field = (await controls.getProperty(String(i))).asElement();
      await field.fill(String(value), { timeout: 700 });
      if (i === values.length - 1) await field.press('Tab', { timeout: 700 });
    }
    // A native disabled button may be waiting for validation after editing.
    const enabled = await button.waitForElementState('enabled', { timeout: 1200 }).then(() => true, error => {
      if (error.name === 'TimeoutError') return false;
      throw error;
    });
    if (!await settled(page) || !ready()) return observe('page-not-ready');
    const current = await page.evaluateHandle(entryBinding, args);
    const state = await binding.evaluate((original, { current, values, zero }) => {
      if (!current || original.button !== current.button || original.controls.some((el, i) => el !== current.controls[i])) return;
      if (current.button.closest('[inert],[aria-busy="true"]')) return;
      if (zero && current.button.closest('[aria-hidden="true"],details:not([open])')) return;
      const valid = current.controls.every((el, i) => !el.matches(':disabled') && !el.readOnly &&
        !el.closest('[aria-invalid]:not([aria-invalid="false"])') &&
        (el.form ?? null) === (current.button.form ?? null) &&
        el.value === String(values[i]) && el.validity?.valid && !(el.minLength >= 0 && el.value.length < el.minLength));
      const formValid = !current.button.form || [...current.button.form.elements].every(el => !el.willValidate || el.validity.valid);
      const disabled = current.button.matches(':disabled');
      let exposed = false;
      if (zero && disabled) {
        const { x, y, width, height } = current.button.getBoundingClientRect();
        exposed = width > 0 && height > 0 &&
          current.button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }
      return { valid: valid && formValid, disabled, exposed,
        explicitlyDisabled: current.button.disabled === true, otherControl: current.otherControl };
    }, { current, values, zero });
    if (!state) return observe('binding-changed');
    if (!state.valid) return observe('invalid-input');
    const input = Object.fromEntries(fields.map((field, i) => [field, values[i]]));
    const unproven = prove(input);
    if (unproven) return observe(unproven);
    if (zero && state.disabled) {
      if (!initiallyDisabled || enabled || !state.explicitlyDisabled || !state.exposed) return observe('interaction-unproven');
      if (state.otherControl || await hasOtherClickTarget(page)) return observe('other-entry-unproven');
      if (!ready()) return observe('page-not-ready');
    }
    if (state.disabled) return { status: 'disabled' };
    await button.click({ trial: true, timeout: 700 });
    if (!legacy) {
      const mode = await button.evaluate((el, zero) => {
        if (el.closest('summary,label,a[href],[is],[popovertarget],[commandfor],[aria-hidden="true"]')) return;
        if (!['button', 'input'].includes(el.localName)) return;
        if (el.type === 'submit' && el.form && el.form.method !== 'dialog') return 'submit';
        if (zero && !el.form && ['button', 'submit'].includes(el.type)) return 'button';
        if (!zero && (el.type === 'button' || (el.type === 'submit' && !el.form))) return 'trial';
      }, zero);
      if (!mode) return observe('unsupported-activation');
      if (mode !== 'trial') return await activate(button, op.id, mode);
    }
    return { status: 'actionable' };
  } catch (error) {
    if (error.name === 'TimeoutError' || error.message.includes('Element is not attached')) return observe('interaction-unproven');
    throw error;
  }
}

// Use a read the page actually made, with the same actor and input. The
// changed value must also belong to a subsequent authorized update of the
// new record. Writing default values or an audit receipt alone is inconclusive.
function hasFirstResult(contract, op, proof, actor, id, reads) {
  const [effect] = op.effects ?? [];
  if (op.effects?.length !== 1 || effect.op !== 'insert' || !Number.isSafeInteger(id)) return false;
  const capabilities = proof.caps(actor, { ids: [id] }).commands;
  const updates = contract.commands.filter(command => command.target?.entity === effect.entity &&
    command.effects?.some(effect => effect.op === 'update') &&
    capabilities.some(cap => cap.id === command.id && cap.ids?.includes(id)));
  const fields = contract.entities.find(entity => entity.id === effect.entity).fields
    .filter(field => Object.hasOwn(field, 'default') &&
      updates.some(command => command.modifies.includes(`${effect.entity}.${field.id}`)));
  if (!fields.length) return false;
  for (const { query, input } of reads.values()) {
    if (query.entity !== effect.entity || !query.fields.includes('_id')) continue;
    const read = proof.query(query.id, actor, input);
    if (read.rows?.some(row => row._id === id && fields.some(field =>
      Object.hasOwn(row, field.id) && row[field.id] !== null && row[field.id] !== field.default))) return true;
  }
  return false;
}

function disabledEntry(name, reason) {
  const code = 'UI_ENTRY_DISABLED';
  throw Object.assign(new TypeError(reason), { code, diagnostic: { code, ...name, reason } });
}

function failEntryActivation({ command, actor, status }, commands) {
  const [code, reason] = status === 'sandbox-submit'
    ? ['UI_ENTRY_NATIVE_SUBMIT', `${actor} 点击了 ${command} 的按钮，Chrome 沙箱阻止原生表单提交，页面的 submit 处理未触发。请在按钮的 click 处理器中保留表单校验并调用 aisep.command。`]
    : ['UI_ENTRY_UNBOUND', `${actor} 在空库的点击到达了 ${commands.join('、')} 对应的按钮，Chrome 在点击前后均未找到页面操作监听。请把命令绑定到对应按钮的 click，在用户操作时调用 aisep.command。`];
  throw Object.assign(new TypeError(reason), { code, diagnostic: { code, command, actor, reason } });
}

// Keep the sample-record layout pass separate from first actions on empty data.
async function checkEntry(browser, contract, prototype, externDir) {
  const observations = [];
  let replay;
  try {
    for (const op of contract.commands.filter(op => !op.target)) {
      for (const role of op.roles) {
        const actor = { id: `${role}-1`, roles: [role] };
        using kernel = openKernel(contract, { externDir });
        const cap = kernel.caps(actor).commands.find(command => command.id === op.id);
        const name = { command: op.id, actor: actor.id };
        const zero = op.input.length === 0;
        if (!['needs-input', 'available'].includes(cap?.availability)) {
          observations.push({ ...name, status: 'observed', reason: 'unavailable' });
          continue;
        }
        if (!op.input.every(f => ['text', 'integer'].includes(f.type))) {
          observations.push({ ...name, status: 'observed', reason: 'unsupported-input' });
          continue;
        }
        replay ??= await createEntryReplay(browser, prototype, contract);
        const entry = await replay(kernel, actor, (page, ready, reads, activate) =>
          inspectEntry(page, ready, op, cap, input => {
            using proof = openKernel(contract, { externDir });
            const result = proof.command(op.id, actor, input);
            if (result.status !== 'ok') return 'kernel-rejected';
            if (zero && !hasFirstResult(contract, op, proof, actor, result.id, reads)) return 'no-first-result';
          }, activate));
        if (entry.status === 'disabled' && !zero) {
          const fields = op.input.map(f => f.id).join('、');
          disabledEntry(name, `${actor.id} 在独立空库可执行 ${op.id}（${cap.availability}），填写 ${fields} 后对应按钮仍处于 disabled。请在加载能力和表单数据后重新同步该按钮状态，按当前身份、输入和校验启用，保留原授权与业务规则。`);
        }
        if (entry.status === 'sandbox-submit' && !zero) failEntryActivation({ ...name, ...entry }, [op.id]);
        observations.push({ ...name, ...entry });
      }
    }
  } finally {
    await replay?.close?.();
  }
  // Require the same evidence on every possible zero-input entry for this identity.
  return observations.map(entry => {
    if (!['disabled', 'unbound', 'sandbox-submit'].includes(entry.status)) return entry;
    const possible = observations.filter(other => other.actor === entry.actor && other.reason !== 'unavailable');
    if (possible.every(other => other.status === entry.status)) {
      const commands = possible.map(other => other.command);
      if (entry.status !== 'disabled') failEntryActivation(entry, commands);
      disabledEntry({ command: entry.command, actor: entry.actor },
        `${entry.actor} 可在独立空库用 ${commands.join('、')} 的空输入产生可读的首笔业务结果，但页面上对应按钮在就绪后仍持续禁用，也未发现可行的其他入口。请按当前身份、能力与业务校验同步按钮状态，保留原授权与业务规则。`);
    }
    return { ...entry, status: 'observed', reason: 'other-entry-unproven' };
  });
}

function probeData(contract, { externDir, sampleTargets }) {
  let caps;
  {
    using kernel = openKernel(contract, { externDir });
    caps = { ...kernel.caps({ id: 'preview', roles: contract.roles }), roles: [...contract.roles] };
  }
  const ids = sampleKeys(contract);
  if (sampleTargets) {
    for (const op of caps.commands) {
      const { target } = contract.commands.find(c => c.id === op.id);
      if (!target) continue;
      const id = ids.get(target.entity);
      if (!validValue(op.input.find(field => field.id === target.by), id)) continue;
      op.ids = [id];
      const needsInput = op.input.some(field => field.id !== target.by && field.required && !('default' in field));
      op.availability = needsInput ? 'needs-input' : 'select-record';
    }
  }
  const rows = Object.fromEntries(contract.queries.map(q => [q.id, { entity: q.entity, row: sample(contract, q, ids) }]));
  return { contract, caps, rows };
}

async function inspectPrototype(browser, prototype, { contract, caps, rows }, { html, commands }) {
  const page = await browser.newPage({ viewport: desktopViewport, acceptDownloads: false });
  const layoutOnly = html === undefined;
  // A slow or broken archived page can only consume a bounded optional replay.
  const deadline = layoutOnly && setTimeout(() => { void page.close().catch(() => {}); }, 2000);
  try {
    page.setDefaultTimeout(5000);
    const url = 'https://preview.invalid/';
    let served = false, external = false, scriptError = false;
    page.on('pageerror', () => { scriptError = true; });
    await page.context().route('**/*', route => {
      if (!served && route.request().url() === url && route.request().isNavigationRequest()) {
        served = true;
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: prototype, headers: {
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; sandbox allow-scripts; form-action 'none'; base-uri 'none'",
        } });
      }
      external = true;
      return route.abort();
    });
    await page.addInitScript(installProbe, { caps, rows, compare: commands.length > 0 });
    await page.goto(url, { waitUntil: 'load' });
    // Let async startup and DOM rendering settle. Bound the wait even for pages that never query.
    const ready = await page.waitForFunction(() => {
      const state = window.__uiObservation();
      return state.external || (state.queries.length && state.records && !state.mismatches && state.quiet >= 150);
    }, undefined, { timeout: layoutOnly ? 1100 : 3000 }).then(async handle => {
      await handle.dispose();
      return true;
    }, error => {
      if (error.name !== 'TimeoutError') throw error;
      return false;
    });
    const validateCalls = ({ queries, commands }) => {
      for (const [kind, calls, ops] of [['query', queries, contract.queries], ['command', commands, contract.commands]]) {
        for (const id of calls) if (!ops.some(op => op.id === id)) throw new TypeError(`Unknown ${kind} id: ${id}`);
      }
    };
    let state = await page.evaluate(() => window.__uiObservation());
    if (external || state.external) throw new TypeError('Unexpected external resource');
    validateCalls(state);
    if (scriptError) throw new TypeError('Uncaught script error during initialization');
    if (!state.queries.length) throw new TypeError('Expected at least one query during initialization');
    checkRecords(contract, caps, state);
    // Use the static document title. The live page can include a sample row or
    // the selected user in document.title after initialization.
    const title = !layoutOnly && await page.evaluate(source => {
      const titles=new DOMParser().parseFromString(source,'text/html').head.querySelectorAll('title');
      if (titles.length===1) return titles[0].textContent.replace(/\s+/gu,' ').trim();
    },html);
    const controls = !layoutOnly && await buttonNames(page);
    const { display, samples } = await inspectDisplay(page, { commands: ready ? commands : [], layoutOnly });
    state = await page.evaluate(() => window.__uiObservation());
    if (external || state.external) throw new TypeError('Unexpected external resource');
    validateCalls(state);
    if (scriptError) throw new TypeError('Uncaught script error during desktop inspection');
    return { queries: state.queries, commands: state.commands, records: state.records, controls, ...(title && {title}), display, samples };
  } finally {
    if (deadline) clearTimeout(deadline);
    await page.close();
  }
}

function layoutPlan(previous, contract) {
  if (typeof previous.html !== 'string' || !previous.html.trim() || !previous.contract) {
    return missingLayout('缺少上一份成功页面或对应契约。');
  }
  const prior = previous.contract;
  if (!isDeepStrictEqual(prior.roles, contract.roles)) return missingLayout('两稿的合成身份角色不同。');
  // The candidate's extension directory cannot stand in for the old snapshot.
  if ([prior, contract].some(spec => [...spec.commands, ...spec.queries].some(op => op.impl))) {
    return missingLayout('当前对照无法核实两稿各自的扩展环境。');
  }
  const commands = comparisonCommands(prior, contract);
  return commands.length ? { commands } : missingLayout('两稿没有可对应的命令。');
}

export async function validateUi(contract, html, { externDir, checkCreate = false, checkFollowUp, sampleTargets = false, previous } = {}) {
  const prototype = prototypeHtml(html, `<script>${clientScript}</script>`);
  const current = probeData(contract, { externDir, sampleTargets });
  let plan;
  if (previous && previous.html !== html) {
    try { plan = layoutPlan(previous, contract); }
    catch { plan = missingLayout('上一份页面的契约无法用于对照。'); }
  }
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const { samples, ...observed } = await inspectPrototype(browser, prototype, current, { html, commands: plan?.commands ?? [] });
    if (plan?.notes) observed.display.comparison = plan;
    else if (plan) {
      const start = performance.now();
      let comparison;
      if (!samples.some(sample => sample.actions?.length)) comparison = missingLayout('候选稿缺少稳定尺寸或唯一的操作绑定。');
      else {
        try {
          const older = prototypeHtml(previous.html, `<script>${clientScript}</script>`);
          const prior = probeData(previous.contract, { sampleTargets });
          const before = await inspectPrototype(browser, older, prior, plan);
          comparison = compareLayouts(before.samples, samples, prior, current);
        } catch {
          comparison = missingLayout('上一份页面未能在隔离 Chrome 中完成测量。');
        }
      }
      observed.display.comparison = { ...comparison, elapsedMs: Math.round(performance.now() - start) };
    }
    const targets = await checkTargetSwitch(browser, prototype, contract, externDir);
    const entries = checkCreate ? await checkEntry(browser, contract, prototype, externDir) : undefined;
    const shouldCheckFollowUp = (checkFollowUp ?? (checkCreate && !previous)) && Boolean(entries?.length);
    const followUpFailure = shouldCheckFollowUp ? await checkUiFollowUp(contract, html, externDir, { browser }) : undefined;
    return {
      ...observed,
      ...(entries && { entries }),
      ...(targets.length && { targets }),
      ...(shouldCheckFollowUp && { followUpChecked: true, ...(followUpFailure && { followUpFailure }) }),
    };
  } finally { await browser.close(); }
}
