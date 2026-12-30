import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { compileExpression } from '../runtime/expression.mjs';
import { validValue } from '../runtime/contract.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { exportApplication } from '../export/index.mjs';
import { buildContractPrompt } from '../gen/prompts.mjs';
import { sharedPlatformGuidance } from '../gen/platform-invariants.mjs';
import * as timeGuidance from '../gen/contract-time.mjs';
import { generateCandidate } from '../gen/pipeline.mjs';
import { MODULAR_DELTA_PROMPT } from '../dsl/modular-compiler.mjs';
import { previewChange, startTrial } from '../gen/change.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { tempFile } from './database.mjs';

const fields = [
  { id: 'at', type: 'time', required: true },
  { id: 'label', type: 'text', required: true },
  { id: 'offset', type: 'integer', required: true },
];
const scope = { entities: [{ id: 'item', fields }], row: 'item', input: fields, roles: ['member'] };
const ctx = { input: { at: '2031-01-01T00:00:00Z', label: '2031-01-01T00:00:00Z', offset: 1 },
  row: { at: '2030-12-31T23:59:59.999Z' }, now: '2031-01-01T00:00:00Z', actor: { id: 'a', roles: ['member'] } };
const read = (expr, context = ctx) => compileExpression(expr, scope).read(context);
const offset = (value, ms) => ['time.add', value, ms];
const actor = { id: 'a', roles: ['member'] };
const systemNow = '2026-01-01T00:00:00Z';

function timedContract({ deriveEnd = true, unrestricted = false } = {}) {
  const start = ['input', 'start'];
  const end = deriveEnd ? offset(start, 1800000) : ['input', 'end'];
  const rule = { roles: ['member'], sources: ['request'] };
  const timeFields = [
    { id: 'resource', type: 'integer', required: true },
    { id: 'start', type: 'time', required: true },
    { id: 'end', type: 'time', required: true },
  ];
  const clear = ['not', ['exists', 'item', ['and',
    ['eq', ['row', 'resource'], ['input', 'resource']],
    ['not', ['or',
      ['gte', start, offset(['row', 'end'], 600000)],
      ['lte', offset(end, 600000), ['row', 'start']],
    ]],
  ]]];
  return {
    version: 'rdl-k/1', roles: ['member'], sources: [{ id: 'request', text: 'Use a fixed duration and a gap for each resource.' }],
    entities: [{ id: 'item', fields: timeFields }],
    commands: [{ ...rule, id: 'create', input: deriveEnd ? timeFields.slice(0, 2) : timeFields,
      guard: unrestricted ? true : ['and', ['eq', end, offset(start, 1800000)], clear],
      effects: [{ op: 'insert', entity: 'item', set: { resource: ['input', 'resource'], start, end } }],
      modifies: ['item.resource', 'item.start', 'item.end'], ensures: [] }],
    queries: [{ ...rule, id: 'all', entity: 'item', where: true,
      fields: ['_id', '_rev', '_createdAt', '_createdBy', 'resource', 'start', 'end'] }],
    invariants: [], scenarios: [], gaps: [],
  };
}
const query = k => k.query('all', actor).rows;
const attempt = (k, resource, start, end) => k.command('create', actor, { resource, start, ...(end === undefined ? {} : { end }) });

test('time.add uses signed whole milliseconds and returns a typed UTC instant', () => {
  assert.equal(read(offset(['input', 'at'], 1)), '2031-01-01T00:00:00.001Z');
  assert.equal(read(offset(['input', 'at'], -1)), '2030-12-31T23:59:59.999Z');
  assert.equal(read(offset(['row', 'at'], 3600001)), '2031-01-01T01:00:00.000Z');
  assert.equal(read(offset(['now'], ['input', 'offset'])), '2031-01-01T00:00:00.001Z');
  assert.equal(read(offset('2000-02-28T23:59:59.999Z', 1)), '2000-02-29T00:00:00.000Z');
  assert.equal(read(['eq', offset(['input', 'at'], 0), '2031-01-01T00:00:00Z']), true);
  assert.equal(ctx.input.at, '2031-01-01T00:00:00Z');
});

test('time.add requires typed times, integral offsets, valid UTC dates and representable results', () => {
  for (const expr of [offset(['input', 'label'], 1), offset(1, 1), offset(null, 1), offset(['input', 'at'], '1'),
    ['time.add', ['input', 'at']], ['time.add', ['input', 'at'], 1, 2]]) {
    assert.throws(() => compileExpression(expr, scope), { code: 'EXPRESSION' }, JSON.stringify(expr));
  }
  for (const value of ['2031-02-29T00:00:00Z', '2031-01-01T24:00:00Z', '2031-01-01T00:00:00+00:00',
    '2031-01-01T00:00:00.01Z', '', null, 1]) {
    assert.equal(validValue(fields[0], value), false);
    assert.throws(() => read(offset(['input', 'at'], 1), { ...ctx, input: { ...ctx.input, at: value } }),
      { code: 'EXPRESSION' }, String(value));
  }
  for (const expr of [offset(['input', 'at'], ['div', 1, 2]), offset('9999-12-31T23:59:59.999Z', 1),
    offset('0000-01-01T00:00:00.000Z', -1), offset(['input', 'at'], Number.MAX_SAFE_INTEGER)]) {
    assert.throws(() => read(expr), { code: 'EXPRESSION' }, JSON.stringify(expr));
  }
  assert.throws(() => read(offset(['if', false, ['input', 'at'], ['input', 'label']], 1)), { code: 'EXPRESSION' });
  assert.equal(read(offset(['if', true, ['input', 'at'], null], 1)), '2031-01-01T00:00:00.001Z');
});

test('existing records survive unchanged; 09:39 conflicts, 09:40 works and another resource is isolated', t => {
  const filename = tempFile(t);
  {
    using previous = openKernel(timedContract({ deriveEnd: false, unrestricted: true }), { filename, now: systemNow });
    assert.equal(attempt(previous, 1, '2026-03-10T08:30:00Z', '2026-03-10T09:30:00.000Z').status, 'ok');
  }
  const contract = timedContract();
  let historical;
  {
    using k = openKernel(contract, { filename, now: systemNow });
    historical = query(k)[0];
    for (const start of ['2026-03-10T09:39:00Z', '2026-03-10T09:39:59.999Z']) {
      const before = query(k);
      assert.deepEqual(attempt(k, 1, start), { status: 'denied', code: 'GUARD', ruleId: 'create' });
      assert.deepEqual(query(k), before);
    }
    assert.equal(attempt(k, 2, '2026-03-10T09:39:00Z').status, 'ok');
    assert.equal(attempt(k, 1, '2026-03-10T09:40:00Z').status, 'ok');
    assert.deepEqual(query(k)[0], historical);
    assert.equal(query(k)[2].start, '2026-03-10T09:40:00Z');
    assert.equal(query(k)[2].end, '2026-03-10T10:10:00.000Z');
  }
  using reopened = openKernel(contract, { filename, now: systemNow });
  assert.deepEqual(query(reopened)[0], historical);
  assert.equal(query(reopened).length, 3);
});

test('the gap is exact on both sides, including midnight and an hour boundary', () => {
  const contract = timedContract({ deriveEnd: false });
  using k = openKernel(contract, { now: systemNow });
  assert.equal(attempt(k, 1, '2026-03-10T23:30:00Z', '2026-03-11T00:00:00Z').status, 'ok');
  assert.equal(attempt(k, 1, '2026-03-11T00:09:59.999Z', '2026-03-11T00:39:59.999Z').code, 'GUARD');
  assert.equal(attempt(k, 1, '2026-03-11T00:10:00.000Z', '2026-03-11T00:40:00Z').status, 'ok');
  assert.equal(attempt(k, 1, '2026-03-10T22:50:00.001Z', '2026-03-10T23:20:00.001Z').code, 'GUARD');
  assert.equal(attempt(k, 1, '2026-03-10T22:50:00Z', '2026-03-10T23:20:00.000Z').status, 'ok');
});

test('a supplied end must be exactly thirty minutes, without rounding or redundant minute fields', () => {
  using k = openKernel(timedContract({ deriveEnd: false }), { now: systemNow });
  for (const end of ['2026-03-10T14:31:00Z', '2026-03-10T14:29:00Z', '2026-03-10T14:30:00.001Z']) {
    const before = query(k);
    assert.equal(attempt(k, 1, '2026-03-10T14:00:00Z', end).code, 'GUARD');
    assert.deepEqual(query(k), before);
  }
  assert.deepEqual(attempt(k, 1, '2026-03-10T14:00:00Z', '2026-03-10T14:30:00.000Z'), { status: 'ok', id: 1 });
  assert.equal(query(k)[0].end, '2026-03-10T14:30:00.000Z');
  for (const value of ['2026-02-30T14:00:00Z', '2026-03-10T14:00:00+00:00', 1, null]) {
    const before = query(k);
    assert.deepEqual(attempt(k, 2, value, '2026-03-10T14:30:00Z'), { status: 'invalid', code: 'TYPE', ruleId: 'create' });
    assert.deepEqual(query(k), before);
  }
});

test('the standalone export executes the same contract and exact boundary', async t => {
  const contract = timedContract(), dir = join(dirname(tempFile(t)), 'exported');
  exportApplication({ number: 1, contract, html: '<!doctype html><html><body></body></html>' }, dir);
  const { openKernel: exportedKernel } = await import(pathToFileURL(join(dir, 'runtime', 'runtime.mjs')));
  for (const open of [openKernel, exportedKernel]) {
    using k = open(contract, { now: systemNow });
    assert.equal(attempt(k, 1, '2026-03-10T09:00:00Z').status, 'ok');
    assert.equal(attempt(k, 1, '2026-03-10T09:39:59.999Z').code, 'GUARD');
    assert.equal(attempt(k, 1, '2026-03-10T09:40:00Z').status, 'ok');
    assert.equal(query(k)[0].start, '2026-03-10T09:00:00Z');
    assert.equal(query(k)[0].end, '2026-03-10T09:30:00.000Z');
  }
});

test('the Studio trial service applies the same offset rules without a model call', t => {
  const contract = timedContract(), project = dirname(tempFile(t));
  const file = join(project, 'kernel', 'working.sqlite');
  mkdirSync(dirname(file));
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, html: '<html><body></body></html>' });
  const trial = createKernelTrial(project, { modelClient: null });
  t.after(() => trial.close());
  const session = trial.view().kernel.session;
  const action = (method, id, input) => trial.action({ method, id, input, session, actor: 'member-1' });
  assert.equal(action('command', 'create', { resource: 1, start: '2026-03-10T09:00:00Z' }).status, 'ok');
  assert.equal(action('command', 'create', { resource: 1, start: '2026-03-10T09:39:59.999Z' }).code, 'GUARD');
  assert.equal(action('command', 'create', { resource: 1, start: '2026-03-10T09:40:00Z' }).status, 'ok');
  assert.deepEqual(action('query', 'all').rows.map(({ resource, start, end }) => ({ resource, start, end })), [
    { resource: 1, start: '2026-03-10T09:00:00Z', end: '2026-03-10T09:30:00.000Z' },
    { resource: 1, start: '2026-03-10T09:40:00Z', end: '2026-03-10T10:10:00.000Z' },
  ]);
});

test('a change preview enforces the new rule on a copy and leaves historical data intact on discard', t => {
  const filename = tempFile(t);
  const old = timedContract({ deriveEnd: false, unrestricted: true });
  const current = timedContract({ deriveEnd: false });
  {
    using k = openKernel(old, { filename, now: systemNow });
    assert.equal(attempt(k, 1, '2026-03-10T09:00:00Z', '2026-03-10T09:30:00Z').status, 'ok');
  }
  startTrial(filename, { contract: old, html: '<html><body>old</body></html>' });
  const preview = previewChange({ filename, actors: { a: actor }, now: systemNow,
    candidate: { contract: current, html: '<html><body>new</body></html>' } });
  try {
    using candidate = openKernel(current, { filename: preview.filename, now: systemNow });
    assert.equal(attempt(candidate, 1, '2026-03-10T09:39:00Z', '2026-03-10T10:09:00Z').code, 'GUARD');
    assert.equal(attempt(candidate, 1, '2026-03-10T09:40:00Z', '2026-03-10T10:10:00Z').status, 'ok');
    assert.equal(attempt(candidate, 2, '2026-03-10T09:39:00Z', '2026-03-10T10:09:00Z').status, 'ok');
    assert.equal(query(candidate)[0].end, '2026-03-10T09:30:00Z');
    using original = openKernel(old, { filename, now: systemNow });
    assert.equal(query(original).length, 1);
    assert.equal(query(original)[0].end, '2026-03-10T09:30:00Z');
  } finally { preview.discard(); }
  using original = openKernel(old, { filename, now: systemNow });
  assert.equal(query(original).length, 1);
  assert.equal(query(original)[0].start, '2026-03-10T09:00:00Z');
});

test('time arithmetic guidance reaches full and modular contract routes only', () => {
  assert.equal(typeof timeGuidance.utcTimeArithmeticGuidance, 'string');
  assert.ok(timeGuidance.utcTimeArithmeticGuidance.includes('time.add'));
  assert.match(timeGuidance.utcTimeArithmeticGuidance, /固定时长.*不能自行删除.*原有时间输入/);
  assert.match(timeGuidance.utcTimeArithmeticGuidance, /用户明确要求改变输入方式/);
  assert.ok(sharedPlatformGuidance('contract').includes(timeGuidance.utcTimeArithmeticGuidance));
  assert.ok(buildContractPrompt({ includeClarification: false }).includes(timeGuidance.utcTimeArithmeticGuidance));
  for (const agent of ['productDraft', 'productReview', 'expectation']) {
    assert.ok(!sharedPlatformGuidance(agent).includes(timeGuidance.utcTimeArithmeticGuidance));
  }
});

test('a real direct modular turn sends the time guidance to its contract call', async t => {
  const contract = timedContract();
  contract.entities.push({ id: 'other', fields: [{ id: 'name', type: 'text' }] });
  const calls = [], stop = new Error('stop after recording the authoring prompt');
  await assert.rejects(generateCandidate({
    text: '将时长调整为两分钟。',
    previous: { contract, extern: {}, html: '<html><body></body></html>' },
    conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage, prompt) { calls.push({ stage, prompt }); throw stop; },
  }), error => error === stop);
  assert.equal(calls[0].stage, 'contract');
  assert.ok(calls[0].prompt.includes(MODULAR_DELTA_PROMPT));
  assert.ok(calls[0].prompt.includes(timeGuidance.utcTimeArithmeticGuidance));
});
