import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { validateUi } from '../http.mjs';
import { generateContract, generateUi } from '../gen/pipeline.mjs';
import { replay } from '../runtime/replay.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

const spec = example();
spec.scenarios = [{ id: 'first', sources: ['request'], steps: [
  { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
] }];
const text = spec.sources[0].text;
const question = { source: 'quantity', text: 'Who may see the quantity?', options: ['Owner', 'Everyone'], reason: 'Keep it private.' };
const html = `<html><head></head><body><script>
  async function create() { await aisep.command('create', {qty:1}); }
  async function list() { const {rows}=await aisep.query('own'); for(const row of rows){
    const li=document.createElement('li'); li.dataset.aisepEntity='item'; li.dataset.aisepId=String(row._id);
    document.body.append(li);
  } }
</script></body></html>`;
function responses(t, ...queue) {
  const calls = [];
  const ask = async (stage, instruction, data, retry = 0) => {
    calls.push({ stage, instruction, data: structuredClone(data), retry });
    assert.ok(queue.length, 'unbudgeted extra call');
    const value = queue.shift();
    return typeof value === 'string' ? value : JSON.stringify(value);
  };
  return { dir: dirname(tempFile(t)), ask, calls, text, contract: spec };
}

test('the unrelated prompt example compiles and its complete scenarios run', () => {
  const c = JSON.parse(readFileSync(new URL('../gen/library.json', import.meta.url), 'utf8'));
  assert.match(c.sources[0].text, /借阅/);
  assert.ok(c.scenarios.length && replay(c).passed);
});

test('direct contract needs no question, uses a neutral example, and saves independent replay evidence', async t => {
  const opts = responses(t, spec);
  const result = await generateContract(opts);
  assert.deepEqual(result.contract, spec);
  assert.deepEqual(result.decisions, []);
  assert.equal(result.attempts, 1);
  assert.match(opts.calls[0].instruction, /借阅/);
  assert.ok(JSON.parse(readFileSync(join(opts.dir, 'replay.json'))).passed);
  assert.equal(opts.calls.length, 1);
});

test('a question card waits for an answer, supports custom input, and sends it only on the follow-up', async t => {
  const waiting = responses(t, { decisions: [question] });
  const pending = await generateContract(waiting);
  assert.deepEqual(pending.decisions, [question]);
  assert.equal(pending.contract, undefined);
  const revised = structuredClone(spec);
  revised.sources.push({ id: 'choice', text: 'Only me' });
  const opts = responses(t, { decisions: [question] }, revised);
  const result = await generateContract({ ...opts, answer: questions => {
    assert.deepEqual(questions, [question]);
    return 'Only me';
  } });
  assert.equal(result.attempts, 1);
  assert.equal(opts.calls.length, 2);
  assert.equal(opts.calls[0].data.answer, undefined);
  assert.equal(opts.calls[1].data.answer, 'Only me');
});

for (const decisions of [[], Array(5).fill(question), [{ ...question, options: ['Yes'] }], [{ ...question, reason: '' }]]) {
  test(`reject malformed card of size ${decisions.length} without submitting an invented choice`, async t => {
    const opts = responses(t, { decisions });
    await assert.rejects(generateContract(opts), { code: 'QUESTION_INVALID' });
    assert.equal(opts.calls.length, 1);
  });
}

for (const [reason, invalid] of Object.entries({ syntax: '{', fallback: { unsupported: true }, empty: { ...spec, scenarios: [] }, roles: { ...spec, roles: [] },
  expression: { ...spec, commands: [{ ...spec.commands[0], guard: 1 }] },
  replay: { ...spec, scenarios: [{ ...spec.scenarios[0], steps: [{ ...spec.scenarios[0].steps[0], expect: { status: 'ok', id: 2 } }] }] } })) {
  test(`contract gets one diagnostic revision for ${reason}`, async t => {
    const opts = responses(t, invalid, { contract: spec });
    assert.equal((await generateContract(opts)).attempts, 2);
    assert.equal(opts.calls[1].retry, 1);
    assert.ok(opts.calls[1].data.failure);
    assert.equal(opts.calls.length, 2);
  });
}

test('a second invalid result stops without publishing a substitute contract', async t => {
  const opts = responses(t, {}, {});
  await assert.rejects(generateContract(opts), { code: 'CONTRACT_INVALID', attempts: 2 });
  assert.equal(opts.calls.length, 2);
  assert.equal(existsSync(join(opts.dir, 'contract.json')), false);
});

test('declared extern source runs on replay, unbound file names never become paths, gaps retain the quote', async t => {
  const contract = structuredClone(spec);
  delete contract.commands[0].effects;
  contract.commands[0].impl = { extern: 'save' };
  contract.gaps.push({ text, sources: ['request'] });
  const save = `export default function(ctx){return {op:'insert',entity:'item',set:{qty:ctx.input.qty}}}`;
  const opts = responses(t, { contract, extern: { '../escape': save } }, { contract, extern: { save } });
  const result = await generateContract(opts);
  assert.equal(result.attempts, 2);
  assert.equal(result.contract.gaps[0].text, text);
  assert.equal(readFileSync(join(result.externDir, 'save.mjs'), 'utf8'), save);
  assert.ok(!existsSync(join(opts.dir, 'escape.mjs')));
});

test('validateUi requires actual direct literal calls, an inline document and record attributes', () => {
  assert.doesNotThrow(() => validateUi(spec, html));
  for (const wrong of ['<head></head>', html.replace('aisepId', 'other'), html.replace('aisepEntity', 'other'),
    html.replace('li.dataset.aisepId', 'other.dataset.aisepId'),
    html.replace('<body>', '<body onload="list()">'), html.replace('<body>', '<body><img src="//example.org/x">'),
    html.replace('async function list', `window['aisep'].command(id); async function list`),
    html.replace('aisep.query', 'alias.query'), html.replace("'create'", 'id'), html.replace('async function create', 'function create'),
    html.replace('aisep.command', '((a)=>a)(aisep).command'), html.replace('<head>', '<head><link rel="stylesheet" href="https://example.org">')]) {
    assert.throws(() => validateUi(spec, wrong));
  }
});

test('a single UI correction may be installed only after validateUi succeeds', async t => {
  const opts = responses(t, { html: html.replace('aisepId', 'other') }, { html });
  const result = await generateUi(opts);
  assert.equal(result.attempts, 2);
  assert.equal(readFileSync(result.uiFile, 'utf8'), html);
  assert.match(opts.calls[1].data.failure, /record/i);
  assert.equal(opts.calls[1].retry, 1);
  assert.match(opts.calls[0].instruction, /data-aisep-entity/);
  assert.match(opts.calls[0].instruction, /data-aisep-id/);
  const twice = responses(t, { html: '' }, { html: '<script>aisep.query(id)</script>' });
  await assert.rejects(generateUi(twice), { code: 'UI_INVALID', attempts: 2 });
  assert.equal(twice.calls.length, 2);
  assert.ok(!existsSync(join(twice.dir, 'ui/index.html')));
});
