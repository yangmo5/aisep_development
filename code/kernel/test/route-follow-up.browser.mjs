import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { generateUi } from '../gen/pipeline.mjs';
import { checkUiFollowUp } from '../gen/route-follow-up.mjs';
import { validateUi } from '../ui-check.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

function contract() {
  const spec = example();
  const [create, change] = spec.commands;
  create.input = [];
  create.effects[0].set.qty = 1;
  change.input = change.input.slice(0, 1);
  change.guard = true;
  change.effects[0].set.qty = ['add', ['row', 'qty'], 1];
  spec.scenarios = [{ id:'increase', sources:['request'], steps:[
    { actor:alice, command:'create', expect:{status:'ok', id:1} },
    { actor:alice, command:'change', input:{id:1}, expect:{status:'ok', id:1} },
  ] }];
  return spec;
}

function view({ usable = false, alternate = false } = {}) {
  return `<!doctype html><html><head><title>Quantities</title></head><body>
    <button id="start" type="button" data-aisep-command="create">Start</button>
    <section id="item" hidden>
      <output id="qty" data-aisep-field="qty"></output>
      <button id="change" type="button" data-aisep-command="change" disabled>Increase</button>
      ${alternate ? '<button id="other" type="button" hidden>Increase amount</button>' : ''}
    </section>
    <script>
      const q = id => document.getElementById(id);
      let row;
      async function refresh(){
        const caps = await aisep.caps();
        const {rows} = await aisep.query('own');
        row = rows[0];
        if(!row) return;
        q('start').hidden = true;
        q('item').dataset.aisepEntity = 'item';
        q('item').dataset.aisepId = row._id;
        q('qty').textContent = row.qty;
        q('item').hidden = false;
        const cap = caps.commands.find(op => op.id === 'change');
        q('change').disabled = !(${usable ? '' : 'cap?.target && '}cap?.ids?.includes(row._id));
        if(q('other')) q('other').hidden = !cap?.ids?.includes(row._id);
      }
      async function increase(){ await aisep.command('change', {id:row._id}); await refresh(); }
      q('change').addEventListener('click', increase);
      q('other')?.addEventListener('click', increase);
      q('start').addEventListener('click', async () => { await aisep.command('create', {}); await refresh(); });
      refresh();
    </script></body></html>`;
}

test('real first-write readback and eligibility reach the existing UI correction', async t => {
  const spec = contract(), dir = dirname(tempFile(t));
  const first = view(), revised = view({usable:true});
  const inspect = (c, html, options) => validateUi(c, html, { ...options, checkCreate:true });
  const calls = [];
  const result = await generateUi({ contract:spec, dir, inspect, async ask(stage, prompt, data, retry) {
    calls.push(retry);
    assert.equal(stage, 'ui');
    assert.match(prompt, /aisep\.caps\(\).*没有 target/u);
    if (!retry) return first;
    assert.equal(data.previousOutput, first);
    assert.equal(data.failure.code, 'UI_FOLLOW_UP_DISABLED');
    assert.equal(data.failure.command, 'change');
    assert.equal(data.failure.query, 'own');
    assert.deepEqual(data.failure.capabilityIds, [1]);
    return revised;
  } });
  assert.deepEqual(calls, [0, 1]);
  assert.equal(result.attempts, 2);
  assert.equal(JSON.parse(readFileSync(join(dir, 'ui-failure-1.json'), 'utf8')).failure.recordId, 1);
});

test('an alternate action or unavailable target is inconclusive', async () => {
  const denied = contract();
  denied.commands[1].guard = false;
  assert.equal(await checkUiFollowUp(denied, view()), undefined);
  assert.equal(await checkUiFollowUp(contract(), view({alternate:true})), undefined);
});
