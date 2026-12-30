import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { prototypeHtml } from '../client/page.mjs';
import { inspectFreeValues } from '../gen/free-ui-guard.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { example } from './example.mjs';

// Keep the real browser and query-projection probe, but use synthetic data.
function page(expression, extra = '') {
  return `<!doctype html><html><head></head><body><main></main><script>
    (async () => {
      await aisep.caps();
      const { rows } = await aisep.query('own', {});
      for (const row of rows) {
        const record = document.createElement('article');
        record.dataset.aisepEntity = 'item'; record.dataset.aisepId = row._id;
        const value = document.createElement('span'); value.dataset.aisepField = 'active';
        value.textContent = ${expression}; ${extra}
        record.append(value); document.querySelector('main').append(record);
      }
    })();
  </script></body></html>`;
}

test('a returned boolean may have business labels without claiming their semantics are verified', async () => {
  const evidence = await inspectFreeValues(example(), page("row.active ? '已归还' : '待归还'"));
  assert.deepEqual(evidence.sampledBooleanBindings, [{ entity: 'item', field: 'active', queries: ['own'] }]);
  assert.ok(!evidence.checkedBindings.some(binding => binding.field === 'active'));
  assert.match(evidence.limitation, /语义|含义/u);
});

test('an invented constant status is rejected even on an actually returned row', async () => {
  await assert.rejects(inspectFreeValues(example(), page("'已归还'")), { code: 'UI_RECORD_VALUE' });
});

test('a different boolean cannot supply the marked field status', async () => {
  const contract = example();
  contract.entities[0].fields.push({ id: 'other', type: 'boolean', default: false });
  contract.queries[0].fields.push('other');
  await assert.rejects(inspectFreeValues(contract, page("row.other ? '已归还' : '待归还'")), { code: 'UI_RECORD_VALUE' });
});

test('changing text alone never verifies a fabricated authorization claim', async () => {
  const evidence = await inspectFreeValues(example(), page("row.active ? '已批准' : '未批准'"));
  assert.ok(evidence.sampledBooleanBindings.some(binding => binding.field === 'active'));
  assert.ok(!evidence.checkedBindings.some(binding => binding.field === 'active'));
  assert.match(evidence.limitation, /授权.*含义/u);
});

test('a conditionally absent state is reported as unverified, not as a successful comparison', async () => {
  const evidence = await inspectFreeValues(example(), page("row.active ? '已归还' : '待归还'", 'value.hidden = !row.active;'));
  assert.deepEqual(evidence.uncheckedBooleanBindings, [{ entity: 'item', field: 'active', queries: ['own'] }]);
  assert.ok(!evidence.sampledBooleanBindings.some(binding => binding.field === 'active'));
});

test('ordinary boolean text does not establish a field absent from the query projection', async () => {
  const contract = example();
  contract.queries[0].fields = contract.queries[0].fields.filter(field => field !== 'active');
  await assert.rejects(inspectFreeValues(contract, page("'true'")), { code: 'UI_RECORD_VALUE' });
});

test('a reversed literal boolean remains a mismatch', async () => {
  await assert.rejects(inspectFreeValues(example(), page("row.active ? 'false' : 'true'")), { code: 'UI_RECORD_VALUE' });
});

test('the actual archived score page varies the marked state and still rejects a constant invention', async () => {
  const base = new URL('../../../proposal/evidence/2026-12-23-intent-ui/studio/points-r5-live/requests/28772d21-5002-42e1-93c4-8e5c8b9ab832/', import.meta.url);
  const contract = JSON.parse(readFileSync(new URL('snapshot/contract.json', base), 'utf8'));
  const html = readFileSync(new URL('generation/ui/index.html', base), 'utf8');
  const evidence = await inspectFreeValues(contract, html);
  assert.ok(evidence.sampledBooleanBindings.some(binding => binding.entity === 'Game' && binding.field === 'finished'));
  const original = "stateTag.textContent=locked?'已结束':'进行中';";
  assert.ok(html.includes(original));
  await assert.rejects(inspectFreeValues(contract, html.replace(original, "stateTag.textContent='已结束';")),
    { code: 'UI_RECORD_VALUE' });
});

test('a browser displays both real Kernel readbacks only for the authorized identity', async () => {
  const contract = example();
  contract.commands[0].input.push({ id: 'active', type: 'boolean', required: true });
  contract.commands[0].effects[0].set.active = ['input', 'active'];
  const member = { id: 'a', roles: ['member'] }, viewer = { id: 'v', roles: ['viewer'] };
  using kernel = openKernel(contract);
  assert.equal(kernel.command('create', member, { qty: 1, active: true }).status, 'ok');
  assert.equal(kernel.command('create', member, { qty: 2, active: false }).status, 'ok');
  assert.equal(kernel.query('own', viewer).code, 'ROLE');
  const client = readFileSync(new URL('../client/aisep-client.js', import.meta.url), 'utf8');
  const source = prototypeHtml(page("row.active ? '已归还' : '待归还'"), `<script>${client}</script>`);
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    for (const [actor, expected] of [[member, ['已归还', '待归还']], [viewer, []]]) {
      const tab = await browser.newPage();
      try {
        await tab.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: source });
          const result = url.pathname === '/api/caps' ? kernel.caps(actor) : kernel.query('own', actor);
          return route.fulfill({ status: result.code ? 403 : 200, contentType: 'application/json', body: JSON.stringify(result) });
        });
        const read = tab.waitForResponse(response => response.url().includes('/api/q/own'));
        await tab.goto('https://p6.invalid/');
        assert.equal((await read).status(), expected.length ? 200 : 403);
        if (expected.length) await tab.locator('[data-aisep-field="active"]').first().waitFor();
        assert.deepEqual(await tab.locator('[data-aisep-field="active"]').allTextContents(), expected);
      } finally { await tab.close(); }
    }
  } finally { await browser.close(); }
});
