import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { validateUi } from '../http.mjs';
import { generateContract, generateUi } from '../gen/pipeline.mjs';
import { contractPrompt } from '../gen/prompts.mjs';
import { createMeter } from '../gen/usage.mjs';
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

test('every question and contract example in the actual prompt passes unchanged for its own input', async t => {
  const kinds = new Set();
  const lines = contractPrompt.split('\n');
  for (const [i, line] of lines.entries()) {
    if (line.startsWith('Schema ') || (!/\{\s*"/u.test(line) && !line.startsWith('示例输出 '))) continue;
    assert.match(line, /^示例输出 /, 'pair each complete JSON example with its own input');
    assert.match(lines[i - 1], /^示例原话 /);
    const input = lines[i - 1].slice('示例原话 '.length);
    assert.ok(input.trim());
    const raw = line.slice('示例输出 '.length);
    const value = JSON.parse(raw);
    const opts = responses(t, raw);
    const result = await generateContract({ ...opts, text: input });
    assert.equal(opts.calls.length, 1, 'no example may need a revision');
    if (Object.hasOwn(value, 'decisions')) {
      kinds.add('question');
      assert.ok(value.decisions.length);
      assert.deepEqual(result.decisions, value.decisions.map(q => ({ ...q, source: input })));
      for (const q of value.decisions) assert.ok(!Object.hasOwn(q, 'source') && !Object.hasOwn(q, 'quote'));
    } else {
      kinds.add('contract');
      assert.deepEqual(result.contract, value.contract ?? value);
      assert.equal(result.report.passed, true);
    }
  }
  assert.deepEqual(kinds, new Set(['question', 'contract']));
  assert.doesNotMatch(contractPrompt, /本轮连续原文/);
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

test('source is always the complete user text and only verbatim nonblank fragments survive as quotes', async t => {
  const { source, ...plain } = question;
  const input = `  ${text}\n第二行。 `;
  const opts = responses(t, { decisions: [plain, { ...plain, source: '本轮连续原文' },
    { ...plain, source: 'request', quote: 'invented' }, { ...plain, source: '  ' }] });
  const result = await generateContract({ ...opts, text: input });
  const expected = Array(4).fill({ ...plain, source: input });
  assert.deepEqual(result.decisions, expected);
  assert.deepEqual(JSON.parse(readFileSync(join(opts.dir, 'questions.json'))), expected);
  assert.equal(result.contract, undefined);
  assert.equal(opts.calls.length, 1);
  const more = responses(t, { decisions: [question, { ...plain, source: null },
    { ...plain, source: 12 }, { ...plain, quote: '第二行' }] });
  const normalized = await generateContract({ ...more, text: input });
  assert.deepEqual(normalized.decisions, [{ ...expected[0], quote: source }, expected[0], expected[0],
    { ...expected[0], quote: '第二行' }]);
});

test('a question card waits for the answer and saves and sends only the normalized questions', async t => {
  const normalized = [{ ...question, source: text, quote: question.source }];
  const revised = structuredClone(spec);
  revised.sources.push({ id: 'choice', text: 'Only me' });
  const opts = responses(t, { decisions: [question] }, revised);
  const result = await generateContract({ ...opts, answer: questions => {
    assert.deepEqual(questions, normalized);
    questions[0].source = 'changed';
    return 'Only me';
  } });
  assert.equal(result.attempts, 1);
  assert.equal(opts.calls.length, 2);
  assert.equal(opts.calls[0].data.answer, undefined);
  assert.equal(opts.calls[1].data.answer, 'Only me');
  assert.deepEqual(opts.calls[1].data.decisions, normalized);
  assert.deepEqual(result.decisions, normalized);
  assert.deepEqual(JSON.parse(readFileSync(join(opts.dir, 'request.json'))).decisions, normalized);
});

for (const [decisions, path] of [
  [[], 'decisions'], [Array(5).fill(question), 'decisions'], [null, 'decisions'],
  [[{ ...question, options: ['Yes'] }], 'decisions[0].options'],
  [[{ ...question, reason: '' }], 'decisions[0].reason'],
  [[question, { ...question, text: '  ' }], 'decisions[1].text'],
  [[{ ...question, options: ['A', ' A '] }], 'decisions[0].options[1]'],
  [[{ ...question, options: [null, 'B'] }], 'decisions[0].options[0]'],
]) {
  test(`two invalid cards stop at ${path} (size ${decisions?.length}) without answering`, async t => {
    const raw = JSON.stringify({ decisions });
    const opts = responses(t, raw, raw);
    await assert.rejects(generateContract({ ...opts, answer: () => assert.fail('must not answer an invalid card') }),
      { code: 'QUESTION_INVALID', attempts: 2 });
    assert.equal(opts.calls.length, 2);
    const revision = opts.calls[1];
    assert.equal(revision.stage, 'question');
    assert.equal(revision.retry, 1);
    assert.equal(revision.data.previousOutput, raw);
    assert.equal(revision.data.failure.path, path);
    assert.ok(revision.data.failure.reason.trim());
    for (const n of [1, 2]) assert.deepEqual(JSON.parse(readFileSync(join(opts.dir, `question-failure-${n}.json`))),
      { failure: revision.data.failure, previousOutput: raw });
    assert.equal(existsSync(join(opts.dir, 'questions.json')), false);
    assert.equal(existsSync(join(opts.dir, 'contract.json')), false);
  });
}

test('a corrected card gets one answer and leaves the single contract revision available', async t => {
  const fixed = structuredClone(spec);
  fixed.sources.push({ id: 'choice', text: 'Only me' });
  const opts = responses(t, { decisions: [{ ...question, reason: '' }] }, { decisions: [question] }, {}, fixed);
  let answers = 0;
  const result = await generateContract({ ...opts, answer: questions => {
    answers++;
    assert.equal(questions[0].source, text);
    assert.equal(questions[0].reason, question.reason);
    return 'Only me';
  } });
  assert.equal(answers, 1);
  assert.deepEqual(opts.calls.map(c => [c.stage, c.retry]), [['contract', 0], ['question', 1], ['contract', 0], ['contract', 1]]);
  assert.equal(opts.calls[1].data.failure.path, 'decisions[0].reason');
  assert.equal(opts.calls[2].data.failure, undefined);
  assert.equal(opts.calls[2].data.previousOutput, undefined);
  assert.equal(result.attempts, 2);
  assert.deepEqual(result.contract, fixed);
});

test('a truncated decisions object can be corrected once, but a revision cannot silently skip the card', async t => {
  const truncated = '{"decisions":[';
  const opts = responses(t, truncated, { decisions: [question] });
  assert.equal((await generateContract(opts)).decisions[0].source, text);
  assert.equal(opts.calls[1].stage, 'question');
  assert.match(String(opts.calls[1].data.failure), /SyntaxError/);
  const other = responses(t, { decisions: [] }, spec);
  await assert.rejects(generateContract(other), { code: 'QUESTION_INVALID', attempts: 2 });
  assert.equal(other.calls.length, 2);
});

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
  const opts = responses(t, html.replace('aisepId', 'other'), html);
  const result = await generateUi(opts);
  assert.equal(result.attempts, 2);
  assert.equal(readFileSync(result.uiFile, 'utf8'), html);
  assert.match(opts.calls[1].data.failure, /record/i);
  assert.equal(opts.calls[1].retry, 1);
  assert.match(opts.calls[0].instruction, /data-aisep-entity/);
  assert.match(opts.calls[0].instruction, /data-aisep-id/);
  const twice = responses(t, '', '<script>aisep.query(id)</script>');
  await assert.rejects(generateUi(twice), { code: 'UI_INVALID', attempts: 2 });
  assert.equal(twice.calls.length, 2);
  assert.ok(!existsSync(join(twice.dir, 'ui/index.html')));
});

test('a broad request with no participants prompts for write eligibility before conditional read access', () => {
  assert.match(contractPrompt, /宽泛.{0,24}未说明参与主体.{0,35}谁有资格.{0,20}核心写入.{0,35}对谁.{0,15}条件下可见/u);
  assert.match(contractPrompt, /不要.{0,26}未提及的衍生/u);
  const example = contractPrompt.split('\n').find(line => line.startsWith('示例输出 {"decisions":'));
  const [write, read] = JSON.parse(example.slice('示例输出 '.length)).decisions;
  assert.match(write.text, /谁.{0,10}登记/u);
  assert.match(read.text, /谁.{0,12}条件.{0,8}查看/u);
});

test('validateUi accepts read-only presence checks including the observed typeof guard and direct window calls', () => {
  const page = html.replaceAll('aisep.', 'window.aisep.').replace('async function list() {', `async function list() {
    if (typeof aisep === 'undefined') { return; }
    if (!aisep) return;
    if (typeof (window.aisep) === 'undefined' || !Boolean(aisep)) return;
    if (typeof window.aisep !== 'undefined' && window.aisep) await window.aisep.caps();
    if (window.aisep && !window.aisep) return;
    if (window.aisep == null || aisep === undefined) return;
    if (aisep) window.aisep.onChange(list);
  `);
  assert.doesNotThrow(() => validateUi(spec, page));
  assert.throws(() => validateUi(spec, html.replace("aisep.query('own')", 'typeof aisep')), /operation/i);
});

test('presence checks cannot disguise writes, aliasing, destructuring, computed or nonliteral calls', () => {
  for (const target of ['aisep', 'window.aisep']) {
    for (const statement of [`${target} = {};`, `if (${target} = {}) {}`, `const api = ${target};`,
      `const api = ${target} || {};`, `const api = ${target}.command;`, `const {query} = ${target};`,
      `typeof ${target}['query'];`, `if (!${target}[key]) {}`, `f(${target});`, `if (f(${target})) {}`,
      `if (typeof (${target}).query(name)) {}`, `if (typeof ${target}.query(name)) {}`, `if (!${target}.command('create' + id)) {}`,
      `if (${target}.query(id)) {}`, `${target}.query = () => {};`, `if (${target}?.caps()) {}`]) {
      assert.throws(() => validateUi(spec, html.replace('<script>', `<script>${statement}`)), /operation/i, statement);
    }
  }
  for (const statement of ["window['aisep'].caps()", "other.aisep.query('own')", "const {aisep} = window"]) {
    assert.throws(() => validateUi(spec, html.replace('<script>', `<script>${statement};`)), /operation/i, statement);
  }
});

test('UI accepts a bare HTML document or one complete surrounding code fence and rejects JSON or prose', async t => {
  const doc = '<!DOCTYPE html>\n' + html;
  for (const [raw, expected] of [[html, html], [' \n' + doc + '  ', doc], ['```html\n' + doc + '\n```', doc],
    ['```\r\n' + html + '\r\n```', html]]) {
    const opts = responses(t, raw);
    const result = await generateUi(opts);
    assert.equal(result.attempts, 1);
    assert.equal(readFileSync(result.uiFile, 'utf8'), expected);
    assert.match(opts.calls[0].instruction, /纯 HTML/);
    assert.match(opts.calls[0].instruction, /样式.{0,6}脚本.{0,8}紧凑/);
    assert.doesNotMatch(opts.calls[0].instruction, /JSON/);
  }
  for (const raw of [JSON.stringify({ html }), 'here\n' + html, '```html\n' + html, html + '\n```',
    '```html\n' + html + '\n```\n```html\n' + html + '\n```', html.replace('<html>', '<htmlish>')]) {
    const opts = responses(t, raw, raw);
    await assert.rejects(generateUi(opts), { code: 'UI_INVALID', attempts: 2 });
    assert.ok(!existsSync(join(opts.dir, 'ui/index.html')));
  }
});

function clipped(t, prefix, correction, finishReason = 'stop') {
  const dir = dirname(tempFile(t));
  const calls = [];
  const meter = createMeter(dir, { async chat(turns) {
    calls.push(JSON.parse(turns[1].content));
    return { content: calls.length === 1 ? prefix : correction, finishReason: calls.length === 1 ? 'length' : finishReason,
      usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 } };
  } });
  return { dir, calls, ask: meter.forLevel('L0'), contract: spec, text };
}

test('truncation takes priority over parsing, preserves exact prefixes and uses the existing revision per stage', async t => {
  for (const [stage, prefix, correction] of [['contract', '{"contract":{', JSON.stringify(spec)],
    ['question', '{"decisions":[', JSON.stringify({ decisions: [question] })], ['ui', html, html], ['ui', '', html]]) {
    const opts = clipped(t, prefix, correction);
    await (stage === 'ui' ? generateUi(opts) : generateContract(opts));
    assert.equal(opts.calls.length, 2);
    const { previousOutput, failure } = opts.calls[1];
    assert.equal(previousOutput, prefix);
    assert.equal(failure.code, 'OUTPUT_TRUNCATED');
    assert.match(failure.reason, /大幅精简/u);
    assert.deepEqual(JSON.parse(readFileSync(join(opts.dir, `${stage}-failure-1.json`))), { previousOutput, failure });
  }
  const twice = clipped(t, '<html>\n', '<html><head>', 'length');
  await assert.rejects(generateUi(twice), e => e.code === 'UI_INVALID' && e.attempts === 2 && e.failure.code === 'OUTPUT_TRUNCATED');
  assert.equal(twice.calls.length, 2);
  assert.equal(JSON.parse(readFileSync(join(twice.dir, 'ui-failure-2.json'))).previousOutput, '<html><head>');
  assert.ok(!existsSync(join(twice.dir, 'ui/index.html')));
});
