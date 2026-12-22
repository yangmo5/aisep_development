import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { validateUi } from '../http.mjs';
import { uiPrompt } from '../gen/prompts.mjs';
import { generateUi } from '../gen/pipeline.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const contract = example();
const page = `<html><head></head><body>
<button hidden>Invisible</button><button style="display:none">Hidden</button><div id="list"></div>
<script>
async function init() {
  if (typeof aisep === 'undefined' || !aisep || !aisep.caps) return;
  const caps = await window.aisep.caps();
  const {query} = aisep;
  const {rows} = await query(caps.queries[0].id);
  if (!caps.commands.some(c => c.id === 'create') || rows[0].qty === undefined) return;
  const li = document.createElement('li');
  li.dataset.aisepEntity = 'item'; li.dataset.aisepId = String(rows[0]._id);
  document.querySelector('#list').append(li);
  const button = document.createElement('button');
  button.setAttribute('aria-label', 'New item'); button.textContent = '+';
  document.body.append(button);
}
function unused() { aisep.query('neverCalled'); }
addEventListener('load', () => setTimeout(init, 60));
</script></body></html>`;

function available(t) {
  try { createRequire(import.meta.url).resolve('playwright'); } catch { t.skip('Playwright not on NODE_PATH.'); return false; }
  if (process.platform === 'win32' && !existsSync(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe')) {
    t.skip('Set CHROME_PATH to a local desktop Chrome.'); return false;
  }
  return true;
}

test('headless UI validation observes initialization, contract caps, calls and accessible rendered buttons', async t => {
  if (!available(t)) return;
  const dir = dirname(tempFile(t));
  let calls = 0;
  const result = await generateUi({ dir, contract, ask: async () => {
    calls++;
    return 'Introduction\n```html\n' + page + '\n```\nNotes';
  } });
  assert.equal(calls, 1);
  assert.equal(result.attempts, 1);
  assert.equal(readFileSync(result.uiFile, 'utf8'), page);
  const observed = JSON.parse(readFileSync(join(dir, 'ui-check.json')));
  assert.deepEqual(observed.controls, ['New item']);
  assert.deepEqual(observed.queries, ['own']);
  assert.deepEqual(observed.commands, []);
  assert.equal(observed.records, 1);
  assert.deepEqual(result.controls, observed.controls);
  const withWrite = page.replace('const {query}', "await aisep.command('create', {qty:3}); const {query}");
  assert.deepEqual((await validateUi(contract, withWrite)).commands, ['create']);
});

test('runtime validation catches unknown calls, unused queries, split record attributes and external loads', async t => {
  if (!available(t)) return;
  for (const [source, reason] of [
    [page.replace('caps.queries[0].id', "'create'"), /query/i],
    [page.replace('const {query}', "await aisep.command('own'); const {query}"), /command/i],
    [page.replace('await query(caps.queries[0].id)', '{rows:[{_id:1,qty:3}]}'), /query/i],
    [page.replace('li.dataset.aisepId', 'document.body.dataset.aisepId'), /record/i],
    [page.replace('<head>', '<head><link rel="stylesheet" href="https://example.invalid/x">'), /resource|self-contained/i],
    [page.replace('<body>', '<body><img src="https://example.invalid/x">'), /resource|self-contained/i],
    [page.replace('const {query}', "fetch('https://example.invalid/x').catch(()=>{}); const {query}"), /resource|self-contained/i],
    [page.replace('document.body.append(button);', "document.body.append(button); setTimeout(() => aisep.command('bad'), 30);"), /command/i],
  ]) await assert.rejects(async () => validateUi(contract, source), reason);
});

test('a runtime failure uses the same single correction and never publishes a failing UI', async t => {
  if (!available(t)) return;
  const dir = dirname(tempFile(t));
  const bad = page.replace('caps.queries[0].id', "'absent'");
  const requests = [];
  const ask = async (stage, prompt, data, retry) => { requests.push({stage, data, retry}); return bad; };
  await assert.rejects(generateUi({ dir, contract, ask }), { code: 'UI_INVALID', attempts: 2 });
  assert.equal(requests.length, 2);
  assert.match(requests[1].data.failure, /query.*absent/i);
  assert.equal(requests[1].data.previousOutput, bad);
  assert.ok(!existsSync(join(dir, 'ui/index.html')));
});

test('the book loan example in the UI prompt initializes unchanged in Chrome', async t => {
  if (!available(t)) return;
  const sample = uiPrompt.match(/<!doctype html><html[\s\S]*?<\/html>/iu)?.[0];
  assert.ok(sample, 'include one executable book loan example');
  const library = JSON.parse(readFileSync(new URL('../gen/library.json', import.meta.url)));
  const result = await validateUi(library, sample);
  assert.deepEqual(result.queries, ['loans']);
  assert.equal(result.records, 1);
  assert.ok(result.controls.includes('借阅'));
});

test('the initialization probe sees the same primary button style as the hosted prototype', async t => {
  if (!available(t)) return;
  const styled = page.replace('<div id="list">', '<div class="row" hidden><button>Hidden row</button></div><div id="list">')
    .replace('button.textContent', `button.className = 'primary'; button.textContent`)
    .replace('document.body.append(button);', `document.body.append(button);
      if (getComputedStyle(button).backgroundColor !== 'rgb(28, 25, 23)') button.remove();`);
  assert.deepEqual((await validateUi(contract, styled)).controls, ['New item']);
});


test('the prompt example respects empty target ids and distinguishes denial feedback without losing input', async t => {
  if (!available(t)) return;
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  const tab = await browser.newPage();
  await tab.evaluate(() => {
    window.aisep = {
      caps: async () => ({ commands: [{ id: 'borrow' }, { id: 'giveBack', ids: [] }] }),
      query: async () => ({ rows: [{ _id: 1, title: '诗经' }] }),
      command: async () => { throw { code: window.reason }; },
    };
  });
  await tab.setContent(uiPrompt.match(/<!doctype html><html[\s\S]*?<\/html>/iu)[0]);
  await tab.getByText('诗经').waitFor();
  assert.equal(await tab.getByRole('button', { name: '归还' }).count(), 0);
  const input = tab.getByRole('textbox');
  await input.fill('春秋');
  for (const [code, label] of Object.entries({ ROLE:'权限', GUARD:'业务规则', TYPE:'输入有误',
    INVARIANT:'业务规则', TARGET:'不可见或不存在', ENSURES:'业务规则' })) {
    await tab.evaluate(value => { window.reason = value; }, code);
    await tab.getByRole('button', { name:'借阅' }).click();
    assert.ok((await tab.getByRole('status').innerText()).includes(label), code);
    assert.equal(await input.inputValue(), '春秋');
  }
});

test('a page with omitted head uses the same base styles, overflow handling and notice lifecycle in the desktop pane',async t=>{
  if (!available(t)) return;
  const { prototypeHtml } = await import('../client/page.mjs');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({headless:true,executablePath});
  t.after(()=>browser.close());
  const tab=await browser.newPage({viewport:{width:1280,height:800}});
  const html=prototypeHtml(`<!doctype html><html lang="zh"><body><main class="stack" style="width:480px">
    <p class="notice" role="status"></p>
    <ul class="list"><li><div class="item-main"><span class="item-title">${'T'.repeat(140)}</span></div>
    <div class="item-actions"><button>Review</button></div></li></ul>
  </main></body></html>`,'<meta name="trial-marker" content="ready">');
  await tab.setContent(html);
  assert.equal(await tab.locator('head meta[name=trial-marker]').count(),1);
  const status=tab.locator('.notice');
  assert.equal(await status.isVisible(),false);
  await status.evaluate(e=>{e.textContent='A change was saved.';});
  assert.equal(await status.isVisible(),true);
  assert.ok(await tab.locator('main').evaluate(e=>e.scrollWidth<=e.clientWidth));
});


test('the optional project name comes only from a stable authored title, never a sample record or a script change',async t=>{
  if (!available(t)) return;
  const title='<title> Inventory &amp;   orders </title>';
  const named=page.replace('<head>','<head>'+title).replace('const {query}',"document.title='runtime sample'; const {query}");
  assert.equal((await validateUi(contract,named)).title,'Inventory & orders');
  assert.equal((await validateUi(contract,page)).title,undefined);
  assert.equal((await validateUi(contract,page.replace('<head>','<head>'+title+title))).title,undefined);
});
