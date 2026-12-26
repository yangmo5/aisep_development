import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { composeFirstView, firstViewInput, firstViewPrompt, firstViewStarter, viewSupport } from './first-view.mjs';
import { generateUi } from '../../../../../code/kernel/gen/pipeline.mjs';
import { tempFile } from '../../../../../code/kernel/test/database.mjs';
import { example } from '../../../../../code/kernel/test/example.mjs';

test('the first-view composer accepts a full page or four authored sections only', () => {
  const full = '<!doctype html><html lang="en"><head><title>Example</title></head><body><main>Work</main></body></html>';
  assert.deepEqual(composeFirstView(full, 'en'), { html:full, format:'full' });
  assert.throws(() => composeFirstView(full.slice(0, -7), 'en'), /closed HTML/u);

  const parts = '<title>Work</title><style>main{max-width:70ch}</style><main><h1>Work</h1></main><script>const view = aisepView(() => {});</script>';
  const result = composeFirstView(parts, 'en');
  assert.equal(result.format, 'parts');
  assert.match(result.html, /^<!doctype html>\n<html lang="en">/u);
  assert.match(result.html, /<h1>Work<\/h1>/u);
  assert.match(result.html, /function viewSupport/u);
  const fenced = `\`\`\`html\n${parts}\n\`\`\``;
  assert.deepEqual(composeFirstView(`Here is the page.\n${fenced}\nA short explanation.`, 'en'), result);
  assert.throws(() => composeFirstView(`${fenced}\n${fenced}`, 'en'), /single HTML candidate/u);
  assert.throws(() => composeFirstView(parts.replace('aisepView(() => {});', ''), 'en'), /authored/u);
  assert.throws(() => composeFirstView(firstViewStarter, 'zh-CN'), /authored/u);
});

test('first-view model input contains public operations and sources without test scenarios or hidden fields', () => {
  const commands = [{ id:'change', roles:['editor'], input:[{ id:'x', type:'integer' }], guard:['frozen'], target:{ entity:'item', by:'x' } }];
  const queries = [{ id:'list', entity:'item', roles:['editor'], fields:['_id','publicValue'], input:[] }];
  const contract = { roles:['editor'], entities:[{ id:'item', fields:[
    { id:'secret', type:'text' }, { id:'publicValue', type:'text' },
  ] }], commands, queries, sources:[{ id:'u', text:'任务原话' }], scenarios:[{ id:'fixture' }] };
  const input = firstViewInput({ contract, labels:{ fields:{ 'item.secret':'Hint', 'item.publicValue':'Value' } } });
  assert.deepEqual(input.operations.commands, [{ id:'change', roles:['editor'], input:commands[0].input, target:commands[0].target }]);
  assert.deepEqual(input.operations.queries, queries);
  assert.equal(input.lang, 'zh-CN');
  assert.match(JSON.stringify(input), /任务原话/u);
  assert.doesNotMatch(JSON.stringify(input), /fixture|frozen|secret/u);
});

function harness() {
  const events = [];
  const caps = {
    commands:[
      { id:'write', availability:'needs-input', input:[] },
      { id:'target', availability:'select-record', ids:[2] },
    ],
    queries:[{ id:'mine' }],
  };
  let failure;
  let readFailure = false;
  let release;
  const api = {
    async caps() {
      events.push('caps');
      if (readFailure) throw new Error('read error');
      return structuredClone(caps);
    },
    async query(id) {
      events.push(id);
      return { status:'ok', rows:[{ _id:2 }] };
    },
    async command(id) {
      events.push(id);
      if (release) await release;
      if (failure) throw Object.assign(new Error(failure), { code:failure });
      return { status:'ok' };
    },
  };
  const notice = { textContent:'', dataset:{} };
  const button = {
    busy:false,
    setAttribute(name, value) { this.busy = name === 'aria-busy' && value === 'true'; },
    removeAttribute() { this.busy = false; },
  };
  const paint = async view => { await view.rows('mine'); await view.rows('ungranted'); };
  return {
    api, button, events, notice, paint,
    fail(code) { failure = code; },
    failRead() { readFailure = true; },
    wait(promise) { release = promise; },
  };
}

test('the support helper scopes reads to capabilities, repaints accepted writes, and prevents duplicate actions', async () => {
  const h = harness();
  const view = viewSupport(h.api, h.paint, { notice:h.notice, lang:'en' });
  await view.reload();
  assert.deepEqual(h.events, ['caps','mine']);
  assert.equal(view.can('target'), false);
  assert.equal(view.can('target', { _id:1 }), false);
  assert.equal(view.can('target', { _id:2 }), true);
  assert.equal(view.can('write'), true);

  const pending = Promise.withResolvers();
  h.wait(pending.promise);
  const first = view.run(h.button, 'write', {}, { success:'Recorded' });
  assert.equal(h.button.busy, true);
  assert.equal(await view.run(h.button, 'write'), false);
  pending.resolve();
  assert.equal(await first, true);
  assert.deepEqual(h.events, ['caps','mine','write','caps','mine']);
  assert.equal(h.notice.textContent, 'Recorded');
  assert.equal(h.button.busy, false);
});

test('a rejected write restores controls and a saved write with read failure directs a retry', async () => {
  const h = harness();
  const view = viewSupport(h.api, h.paint, { notice:h.notice, lang:'en' });
  await view.reload();
  let saved = 0;
  h.fail('TARGET');
  assert.equal(await view.run(h.button, 'target', { id:2 }, { saved:() => saved++ }), false);
  assert.equal(saved, 0);
  assert.match(h.notice.textContent, /no longer available/u);
  assert.deepEqual(h.events, ['caps','mine','target','caps','mine']);

  h.fail(undefined);
  h.failRead();
  assert.equal(await view.run(h.button, 'write', {}, { saved:() => saved++ }), true);
  assert.match(h.notice.textContent, /Saved.*Retry reading/u);
  assert.equal(saved, 1);
  assert.equal(h.button.busy, false);
});

test('the opt-in experiment composes the response before ordinary UI inspection', async t => {
  const contract = example();
  const dir = dirname(tempFile(t));
  const result = await generateUi({
    contract,
    dir,
    ask(stage, _ordinary, ordinary, retry) {
      const { instruction, data } = firstViewPrompt(ordinary);
      assert.equal(stage, 'ui');
      assert.equal(retry, 0);
      assert.match(instruction, /starter.*四段/u);
      assert.equal(data.operations.commands[0].id, 'create');
      const raw = '<title>数量</title><style>main{max-width:42rem}</style><main><form data-aisep-command="create"><label for="qty">数量</label><input id="qty" name="qty" data-aisep-input="qty"><button type="button">保存</button></form></main><script>const view = aisepView(async current => { await current.rows(\'own\'); });</script>';
      return composeFirstView(raw, data.lang).html;
    },
    inspect:async (_contract, html) => {
      assert.match(html, /function viewSupport/u);
      return { controls:['保存'] };
    },
  });
  assert.equal(result.attempts, 1);
  assert.match(result.html, /^<!doctype html>/u);
});
