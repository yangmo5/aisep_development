import { createRequire } from 'node:module';
import { openKernel } from './runtime/runtime.mjs';

import { prototypeHtml } from './client/page.mjs';
export { prototypeHtml, checkResources } from './client/page.mjs';

// Give the renderer just the declared projection. No business data or credentials enter the probe.
function sample(contract, query) {
  const entity = contract.entities.find(e => e.id === query.entity);
  const values = { _id: 1, _createdBy: 'preview', _rev: 1, _createdAt: '2026-01-01T00:00:00.000Z' };
  for (const f of entity.fields) {
    const defaults = { text: '示例', time: values._createdAt, actor: values._createdBy, boolean: false,
      integer: Math.min(f.max ?? Infinity, Math.max(f.min ?? 1, 1)), enum: f.values?.[0] };
    values[f.id] = f.default ?? defaults[f.type] ?? 1;
  }
  return Object.fromEntries(query.fields.map(key => [key, values[key]]));
}

// Runs in a fresh browser context before the page's first script. Never click or execute a write.
function installProbe({ caps, rows }) {
  const calls = { queries: [], commands: [] };
  let last = performance.now(), external = false;
  const updated = () => { last = performance.now(); };
  new MutationObserver(updated).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  addEventListener('securitypolicyviolation', () => { external = true; });
  const record = (kind, id) => { calls[kind].push(typeof id === 'string' ? id : null); updated(); };
  Object.defineProperty(window, 'aisep', { value: Object.freeze({
    async caps() { updated(); return structuredClone(caps); },
    async query(id) {
      record('queries', id);
      return { status: 'ok', rows: Object.hasOwn(rows, id) ? [structuredClone(rows[id])] : [] };
    },
    async command(id) { record('commands', id); return { status: 'ok', id: 1 }; },
    onChange() { return () => {}; },
  }) });
  Object.defineProperty(window, '__uiObservation', { value: () => ({ ...calls, external,
    records: document.querySelectorAll('[data-aisep-entity][data-aisep-id]').length, quiet: performance.now() - last }) });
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

// Optional desktop smoke check for a single text-entry action on an empty list.
async function checkEntry(page, contract, caps) {
  const entries = contract.commands.filter(op => !op.target);
  if (entries.length !== 1 || entries[0].input.length !== 1 || entries[0].input[0].type !== 'text') return;
  const command = caps.commands.find(c => c.id === entries[0].id);
  if (command?.availability !== 'needs-input') return;
  const input = page.getByRole('textbox');
  if (await input.count() !== 1) return;
  await input.fill('示例');
  const buttons = page.getByRole('button');
  if (await buttons.count() === 1 && await buttons.first().isDisabled()) {
    throw new TypeError(`填写后唯一提交按钮仍不可用。${command.id} 无 target，needs-input 只需填写输入，不提供 ids。请按命令是否存在启用，写入后重新获取 caps 和查询结果。`);
  }
}

export async function validateUi(contract, html, { externDir, checkCreate = false, sampleTargets = false } = {}) {
  const prototype = prototypeHtml(html);
  let caps;
  {
    using kernel = openKernel(contract, { externDir });
    caps = kernel.caps({ id: 'preview', roles: contract.roles });
  }
  if (sampleTargets) {
    for (const op of caps.commands) {
      if (contract.commands.find(c => c.id === op.id).target) op.ids = [1];
    }
  }
  const rows = Object.fromEntries(contract.queries.map(q => [q.id, sample(contract, q)]));
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: false });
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
    await page.addInitScript(installProbe, { caps, rows });
    await page.goto(url, { waitUntil: 'load' });
    // Let async startup and DOM rendering settle. Bound the wait even for pages that never query.
    await page.waitForFunction(() => {
      const state = window.__uiObservation();
      return state.external || (state.queries.length && state.records && state.quiet >= 150);
    }, undefined, { timeout: 3000 }).catch(error => { if (error.name !== 'TimeoutError') throw error; });
    const { queries, commands, records, external: blocked } = await page.evaluate(() => window.__uiObservation());
    if (external || blocked) throw new TypeError('Unexpected external resource');
    for (const [kind, calls, ops] of [['query', queries, contract.queries], ['command', commands, contract.commands]]) {
      for (const id of calls) if (!ops.some(op => op.id === id)) throw new TypeError(`Unknown ${kind} id: ${id}`);
    }
    if (scriptError) throw new TypeError('Uncaught script error during initialization');
    if (!queries.length) throw new TypeError('Expected at least one query during initialization');
    if (!records) throw new TypeError('Expected data-aisep-entity and data-aisep-id on the same rendered record');
    if (checkCreate) await checkEntry(page, contract, caps);
    // Use the static document title. The live page can include a sample row or
    // the selected user in document.title after initialization.
    const title = await page.evaluate(source => {
      const titles=new DOMParser().parseFromString(source,'text/html').head.querySelectorAll('title');
      if (titles.length===1) return titles[0].textContent.replace(/\s+/gu,' ').trim();
    },html);
    return { queries, commands, records, controls: await buttonNames(page), ...(title && {title}) };
  } finally { await browser.close(); }
}
