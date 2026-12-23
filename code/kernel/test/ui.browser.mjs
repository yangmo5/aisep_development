import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { validateUi } from '../http.mjs';
const sample = readFileSync(new URL('./fixtures/loan-view.html', import.meta.url), 'utf8');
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

test('the standalone book loan reference initializes unchanged in Chrome', async t => {
  if (!available(t)) return;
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


test('the standalone reference respects empty target ids and distinguishes denial feedback without losing input', async t => {
  if (!available(t)) return;
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  const tab = await browser.newPage();
  await tab.evaluate(() => {
    window.aisep = {
      caps: async () => ({ queries: [{ id: 'loans' }], commands: [{ id: 'borrow' }, { id: 'giveBack', ids: [] }] }),
      query: async () => ({ rows: [{ _id: 1, title: '诗经' }] }),
      command: async () => { throw { code: window.reason }; },
    };
  });
  await tab.setContent(sample);
  await tab.getByText('诗经').waitFor();
  assert.equal(await tab.locator('[data-aisep-command=borrow] [data-aisep-input=title]').count(), 1);
  assert.equal(await tab.locator('[data-aisep-entity=loan][data-aisep-id="1"] [data-aisep-field=title]').textContent(), '诗经');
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

test('the shared desktop styles fit a Studio pane and let each product choose an accent', async t => {
  if (!available(t)) return;
  const { prototypeHtml } = await import('../client/page.mjs');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  const tab = await browser.newPage();
  await tab.setContent(prototypeHtml(`<!doctype html><html lang="zh"><head><style>:root{--primary:#126554}</style></head>
    <body><main class="stack"><div class="split"><section><h2>处理进度</h2><p>${'X'.repeat(120)}</p></section>
    <aside><div class="row"><input type="datetime-local"><button class="primary">开始</button></div></aside></div>
    <div class="row-between"><nav class="tabs">${'<button>需要处理的项目</button>'.repeat(5)}</nav><button>切换视图</button></div></main></body></html>`));
  for (const width of [460, 620, 1280]) {
    await tab.setViewportSize({ width, height: 750 });
    const result = await tab.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth,
      sideBySide: document.querySelector('aside').offsetTop === document.querySelector('section').offsetTop,
      color: getComputedStyle(document.querySelector('.primary')).backgroundColor,
    }));
    assert.deepEqual(result, {overflow:false, sideBySide:width===1280, color:'rgb(18, 101, 84)'}, `pane ${width}`);
  }
});

test('shared buttons keep single-line heights and fit wrapped labels and card content', async t => {
  if (!available(t)) return;
  const { prototypeHtml } = await import('../client/page.mjs');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  const tab = await browser.newPage();
  await tab.setContent(prototypeHtml(`<!doctype html><html><head><style>
    .limited { width: 120px; overflow: hidden; }
    .content-card { flex-direction: column; padding: 16px 20px; overflow: hidden; }
    .content-card strong { font-size: 80px; line-height: 1; }
    </style></head><body><main class="stack">
      <div class="row"><button id="standard">Save</button><button id="compact" class="compact">Edit</button>
        <button id="text-link" class="link">View details</button></div>
      <div class="row"><button id="wrapped" class="limited">Review the current selection before continuing</button>
        <button id="wrapped-compact" class="compact limited">Review the current selection before continuing</button></div>
      <nav class="tabs"><button id="tab">Summary</button>
        <button id="wrapped-tab" class="limited">View the details of the current selection</button></nav>
      <div><button id="card" class="content-card"><span>Current total</span><strong>42</strong><span>View details</span></button></div>
    </main></body></html>`));
  const measure = id => tab.locator(`#${id}`).evaluate(button => {
    const bounds = button.getBoundingClientRect();
    const content = document.createRange();
    content.selectNodeContents(button);
    const rects = [...content.getClientRects()].filter(rect => rect.width > 0);
    const fits = rects.every(rect => rect.top >= bounds.top && rect.bottom <= bounds.bottom &&
      rect.left >= bounds.left && rect.right <= bounds.right);
    return { height: bounds.height, fits, rectCount: rects.length };
  });
  for (const viewport of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
    await tab.setViewportSize(viewport);
    assert.equal((await measure('standard')).height, 36);
    assert.equal((await measure('compact')).height, 30);
    assert.equal((await measure('tab')).height, 32);
    assert.ok((await measure('text-link')).height < 30);
    for (const [id, minimum] of [['card', 80], ['wrapped', 36], ['wrapped-compact', 30], ['wrapped-tab', 32]]) {
      const { height, fits, rectCount } = await measure(id);
      assert.ok(height > minimum && fits && rectCount > 1,
        `${id} at ${viewport.width}px should fit its content (height ${height}, fits ${fits}, rects ${rectCount})`);
    }
  }
});

test('button hover and disabled styles provide defaults that authored styles can override', async t => {
  if (!available(t)) return;
  const { prototypeHtml } = await import('../client/page.mjs');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  const tab = await browser.newPage({ reducedMotion: 'reduce' });
  await tab.setContent(prototypeHtml(`<!doctype html><html><head><style>
    .accented { background: #123456; color: #fff; border-color: #123456; }
    .accented:hover { background: #234567; border-color: #345678; }
    .resolved { opacity: 1; cursor: default; }
    </style></head><body><main class="stack">
      <div class="row"><button id="plain">Edit</button><button id="muted" disabled>Unavailable</button>
        <button id="danger" class="danger">Remove</button><button id="authored-danger" class="danger accented">Archive</button>
        <button id="authored-disabled" class="accented resolved" disabled>Completed</button></div>
      <nav class="tabs"><button id="authored-tab" class="accented">Details</button></nav>
    </main></body></html>`));
  const appearance = id => tab.locator(`#${id}`).evaluate(button => {
    const { backgroundColor, borderColor, opacity, cursor } = getComputedStyle(button);
    return { backgroundColor, borderColor, opacity, cursor };
  });
  await tab.locator('#plain').hover();
  assert.equal((await appearance('plain')).backgroundColor, 'rgb(241, 240, 238)');
  await tab.locator('#danger').hover();
  assert.equal((await appearance('danger')).backgroundColor, 'rgb(253, 240, 238)');
  await tab.locator('#muted').hover();
  assert.deepEqual(await appearance('muted'), {
    backgroundColor: 'rgb(255, 255, 255)', borderColor: 'rgb(214, 211, 209)', opacity: '0.45', cursor: 'not-allowed',
  });
  for (const id of ['authored-danger', 'authored-tab']) {
    await tab.locator(`#${id}`).hover();
    const { backgroundColor, borderColor } = await appearance(id);
    assert.deepEqual({ backgroundColor, borderColor }, { backgroundColor: 'rgb(35, 69, 103)', borderColor: 'rgb(52, 86, 120)' }, id);
  }
  assert.deepEqual(await appearance('authored-disabled'), {
    backgroundColor: 'rgb(18, 52, 86)', borderColor: 'rgb(18, 52, 86)', opacity: '1', cursor: 'default',
  });
});

test('locking a button keeps its displayed business value readable without enabling activation', async t => {
  if (!available(t)) return;
  const { prototypeHtml } = await import('../client/page.mjs');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  const tab = await browser.newPage({ reducedMotion: 'reduce' });
  await tab.setContent(prototypeHtml(`<!doctype html><html><head><style>
    .value-card { color: #fff; background: #123456; flex-direction: column; }
    :where(button.faded:disabled) { opacity: 0.8; cursor: default; }
    </style></head><body>
      <button type="button" class="value-card">Update total
        <span><strong data-aisep-field="total">42</strong></span>
        <input type="hidden" data-aisep-field="key" value="a1">
      </button>
    </body></html>`));
  const button = tab.getByRole('button', { name: /Update total/ });
  const field = button.locator('[data-aisep-field="total"]');
  const appearance = () => button.evaluate(element => {
    const { backgroundColor, opacity, cursor } = getComputedStyle(element);
    const { color } = getComputedStyle(element.querySelector('strong'));
    return { backgroundColor, opacity, cursor, color };
  });
  await button.evaluate(element => {
    element.addEventListener('click', () => { element.dataset.activated = 'true'; });
  });
  await button.click();
  assert.equal(await button.getAttribute('data-activated'), 'true');
  await button.evaluate(element => {
    delete element.dataset.activated;
    element.disabled = true;
  });
  await button.hover();
  const locked = await appearance();
  assert.deepEqual(locked, {
    backgroundColor: 'rgb(18, 52, 86)', opacity: '1', cursor: 'not-allowed', color: 'rgb(255, 255, 255)',
  });
  assert.ok(await field.isVisible());
  assert.equal(await field.textContent(), '42');
  assert.ok(await button.isDisabled());
  await button.click({ force: true });
  assert.equal(await button.getAttribute('data-activated'), null);

  await field.evaluate(element => { element.parentElement.hidden = true; });
  assert.equal((await appearance()).opacity, '0.45', 'a field inside a hidden wrapper does not make the result visible');
  await field.evaluate(element => {
    element.parentElement.hidden = false;
    element.hidden = true;
  });
  assert.equal((await appearance()).opacity, '0.45', 'a hidden field does not make the result visible');

  await field.evaluate(element => { element.hidden = false; });
  await button.evaluate(element => element.classList.add('faded'));
  assert.deepEqual(await appearance(), { ...locked, opacity: '0.8', cursor: 'default' });
});
