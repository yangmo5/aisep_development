import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { prototypeHtml } from '../client/page.mjs';
import { openKernel } from '../runtime/runtime.mjs';

const client = readFileSync(new URL('../client/aisep-client.js', import.meta.url), 'utf8');

function failure(code, reason) {
  return Object.assign(new Error(code), { code, diagnostic: { code, reason } });
}

// The opaque Studio frame prevents access to browser storage. Also reject
// direct storage use before the same page can be used in a standalone host.
export function checkFreeStorage(html) {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/giu)].map(match => match[1]).join('\n');
  if (/\b(?:localStorage|sessionStorage|indexedDB|openDatabase)\b/u.test(scripts)) {
    throw failure('UI_LOCAL_STORAGE', '业务数据须经 Kernel 查询和命令处理，页面不能自行使用浏览器持久存储。');
  }
}

function samples(contract, variant, toggle) {
  const ids = new Map((contract.entities || []).map((entity, index) => [entity.id, index + 2]));
  const values = entity => {
    const row = { _id: ids.get(entity.id), _createdBy: 'preview', _rev: 1, _createdAt: '2026-01-01T00:00:00.000Z' };
    for (const field of entity.fields || []) {
      const integer = Math.max(field.min ?? 0, Math.min(field.max ?? 100, variant ? 7 : 3));
      const ref = /^ref\(([^)]+)\)$/u.exec(field.type)?.[1];
      row[field.id] = ref ? ids.get(ref) : field.type === 'integer' ? integer
        : field.type === 'boolean' ? (toggle ? toggle.entity === entity.id && toggle.field === field.id : Boolean(variant))
          : field.type === 'text' ? (variant ? '校验乙' : '校验甲')
          : field.type === 'time' ? row._createdAt : field.type === 'actor' ? row._createdBy
            : field.type === 'enum' ? field.values?.[variant % field.values.length] : field.default ?? 1;
    }
    return row;
  };
  const entityRows = new Map((contract.entities || []).map(entity => [entity.id, values(entity)]));
  const displayValues = entityId => {
    const target = contract.entities.find(item => item.id === entityId);
    const row = entityRows.get(entityId);
    if (!target || !row) return [];
    return (target.fields || [])
      .filter(field => field.type === 'text' || field.type === 'enum')
      .map(field => row[field.id])
      .filter(val => typeof val === 'string' && val.trim());
  };
  return Object.fromEntries((contract.queries || []).map(query => {
    const entity = contract.entities.find(item => item.id === query.entity);
    const row = entityRows.get(entity.id);
    const refDisplays = {};
    for (const fieldName of query.fields) {
      const def = (entity.fields || []).find(item => item.id === fieldName);
      const ref = def && /^ref\(([^)]+)\)$/u.exec(def.type)?.[1];
      if (ref) refDisplays[fieldName] = displayValues(ref);
    }
    return [query.id, { entity: entity.id, row: Object.fromEntries(query.fields.map(field => [field, row[field]])), refDisplays }];
  }));
}

// Runs against synthetic projections, never the project database. It catches
// mismatched visible marked fields; unmarked or non-textual output remains
// unverified and is not evidence that arbitrary page JavaScript is correct.
function install({ caps, rows }) {
  const returned = new Map();
  let queries = 0, commands = 0, last = performance.now();
  new MutationObserver(() => { last = performance.now(); }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  const mock = {
    async caps() { return structuredClone(caps); },
    async query(id) {
      queries++;
      const data = rows[id];
      if (!data) return { status: 'ok', rows: [] };
      if (data.row._id !== undefined) {
        const key = `${data.entity}:${data.row._id}`;
        const previous = returned.get(key) || { row: {}, sources: {}, refDisplays: {} };
        const sources = { ...previous.sources };
        for (const field of Object.keys(data.row)) sources[field] = id;
        const refDisplays = { ...previous.refDisplays, ...(data.refDisplays || {}) };
        returned.set(key, { row: { ...previous.row, ...data.row }, sources, refDisplays });
      }
      return { status: 'ok', rows: [structuredClone(data.row)] };
    },
    async command() { commands++; return { status: 'ok', id: 1 }; },
    onChange() { return () => {}; },
  };
  Object.defineProperty(window, 'aisep', { configurable: true, set(api) {
    Object.defineProperty(window, 'aisep', { value: Object.freeze({ ...api, ...mock }) });
  } });
  Object.defineProperty(window, '__freeUiEvidence', { value: () => {
    const errors = [], checked = [], booleans = [];
    for (const node of document.querySelectorAll('[data-aisep-field]')) {
      if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
          node.closest('input,select,textarea,[contenteditable="true"]')) continue;
      const record = node.closest('[data-aisep-entity][data-aisep-id]');
      if (!record) continue;
      const key = `${record.dataset.aisepEntity}:${record.dataset.aisepId}`;
      const projected = returned.get(key), row = projected?.row, field = node.dataset.aisepField;
      if (!row || !Object.hasOwn(row, field)) { errors.push(field); continue; }
      const value = row[field];
      const text = (node.innerText || '').replace(/\s+/gu, ' ').trim();
      if (!text || value == null) continue;
      let matches;
      if (typeof value === 'number') {
        const tokens = text.split(/[^\d.-]+/u).filter(Boolean);
        const refTexts = projected.refDisplays?.[field] || [];
        matches = tokens.includes(String(value)) || refTexts.some(label => text.includes(label));
      } else if (typeof value === 'boolean') {
        const literal = /^(?:true|false|是|否|有|无|开启|关闭|启用|停用)$/iu.test(text);
        booleans.push({ entity: record.dataset.aisepEntity, id: record.dataset.aisepId, field,
          query: projected.sources[field], text, literal });
        if (literal) matches = value ? /^(?:true|是|有|开启|启用)$/iu.test(text) : /^(?:false|否|无|关闭|停用)$/iu.test(text);
      } else if (typeof value === 'string' && value.startsWith('校验')) matches = text.includes(value);
      if (matches === undefined) continue;
      checked.push({ entity: record.dataset.aisepEntity, field, query: projected.sources[field] });
      if (!matches) errors.push(field);
    }
    return { queries, commands, errors, checked, booleans, quiet: performance.now() - last };
  } });
}

export async function inspectFreeValues(contract, html, { externDir } = {}) {
  let caps;
  { using kernel = openKernel(contract, { externDir }); caps = kernel.caps({ id: 'preview', roles: contract.roles }); }
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  const checked = new Map(), initial = [];
  try {
    async function probe(variant, toggle) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
      try {
        const url = `https://free-ui-${variant}.invalid/`;
        let served = false;
        await page.context().route('**/*', route => {
          if (!served && route.request().url() === url && route.request().isNavigationRequest()) {
            served = true;
            return route.fulfill({ contentType: 'text/html; charset=utf-8', body: prototypeHtml(html, `<script>${client}</script>`),
              headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; sandbox allow-scripts; form-action 'none'; base-uri 'none'" } });
          }
          return route.abort();
        });
        await page.addInitScript(install, { caps, rows: samples(contract, variant, toggle) });
        await page.goto(url, { waitUntil: 'load' });
        await page.waitForFunction(() => { const s = window.__freeUiEvidence(); return s.queries && s.quiet >= 200; }, null, { timeout: 3500 });
        const result = await page.evaluate(() => window.__freeUiEvidence());
        if (result.commands) throw failure('UI_AUTO_COMMAND', '页面加载时不能自动发起业务命令。');
        if (result.errors.length) throw failure('UI_RECORD_VALUE', `标记字段 ${[...new Set(result.errors)].join('、')} 与页面实际查询投影不符。`);
        for (const { entity, field, query } of result.checked) {
          const key = JSON.stringify([entity, field]);
          const entry = checked.get(key) || { entity, field, queries: new Set() };
          entry.queries.add(query);
          checked.set(key, entry);
        }
        return result;
      } finally { await page.close(); }
    }
    for (const variant of [0, 1]) initial.push(await probe(variant));
    // Business labels have no universal vocabulary. Vary only their own
    // projected boolean, holding every other synthetic field fixed. This can
    // detect a constant or another field masquerading as the marked value;
    // it cannot establish that either label has the correct business meaning.
    const candidates = new Map();
    for (const item of initial.flatMap(result => result.booleans)) {
      if (!item.literal) candidates.set(JSON.stringify([item.entity, item.field]), { entity: item.entity, field: item.field });
    }
    const sampledBooleanBindings = [], uncheckedBooleanBindings = [];
    for (const target of candidates.values()) {
      const changed = await probe(0, target);
      const select = result => result.booleans.filter(item => item.entity === target.entity && item.field === target.field);
      const before = select(initial[0]), after = select(changed);
      const sameRecord = before.length && after.length && before.every(item =>
        after.some(next => next.id === item.id && next.query === item.query));
      const queries = [...new Set([...before, ...after].map(item => item.query))].sort();
      if (!sameRecord) { uncheckedBooleanBindings.push({ ...target, queries }); continue; }
      const texts = items => items.map(({ id, query, text }) => JSON.stringify([id, query, text])).sort();
      if (JSON.stringify(texts(before)) === JSON.stringify(texts(after))) {
        throw failure('UI_RECORD_VALUE', `标记字段 ${target.field} 未随其查询投影变化。`);
      }
      sampledBooleanBindings.push({ ...target, queries });
    }
    const checkedBindings = [...checked.values()]
      .filter(({ entity, field }) => !candidates.has(JSON.stringify([entity, field])))
      .map(({ entity, field, queries }) => ({ entity, field, queries: [...queries].sort() }));
    return { status: 'sampled-marked-fields', checkedFields: [...new Set(checkedBindings.map(binding => binding.field))],
      checkedBindings, sampledBooleanBindings, uncheckedBooleanBindings, samples: 2 + candidates.size,
      limitation: '仅抽查多角色合成投影的初始可见标记字段；不证明单一身份授权，布尔业务标签的含义、未标记内容、其他类型、后续操作和任意脚本尚未核验。' };
  } finally { await browser.close(); }
}
