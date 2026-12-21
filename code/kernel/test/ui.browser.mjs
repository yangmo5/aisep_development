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
