import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { generateCandidate, generateUi } from '../gen/pipeline.mjs';
import { contractPrompt, uiPrompt } from '../gen/prompts.mjs';
import { thinPrompt } from '../gen/thin-prompt.mjs';
import { createMeter } from '../gen/usage.mjs';
import { validateContract } from '../runtime/contract.mjs';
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
  list();
</script></body></html>`;
const inspect = async () => ({ queries: ['own'], commands: [], controls: [], records: 1 });
function responses(t, ...queue) {
  const calls = [];
  const ask = async (stage, instruction, data, retry = 0) => {
    calls.push({ stage, instruction, data: structuredClone(data), retry });
    assert.ok(queue.length, 'unbudgeted extra call');
    const value = queue.shift();
    return typeof value === 'string' ? value : JSON.stringify(value);
  };
  return { dir: dirname(tempFile(t)), inspect, ask, calls, text, contract: spec };
}

test('UI instructions keep changeable policy out of labels, hints and the example', () => {
  const rules = uiPrompt, sample = readFileSync(new URL('./fixtures/loan-view.html', import.meta.url),'utf8');
  for (const term of ['中性', '字段标签', '状态名称', '动作按钮', 'placeholder', '页头副标题', '状态标签', '权限范围', '审核流程']) {
    assert.ok(rules.includes(term), term);
  }
  assert.match(rules,/首屏直接保留主工作面/u);
  assert.match(rules,/禁止加载时自动写入/u);
  assert.match(rules,/data-aisep-rule/u);
  assert.match(sample, /借阅记录/);
  assert.doesNotMatch(sample.replace('目标不可见或不存在', ''), /我的借阅|仅本人|可见|审核/);
});

test('a changed query projection calls the UI generator and inspects the new HTML', async t => {
  const previous = { contract: structuredClone(spec), html: '<html>old</html>' };
  previous.contract.queries[0].fields.pop();
  const opts = responses(t, html);
  let result;
  try {
    result = await generateUi({ ...opts, previous, inspect: async (c, source) => {
      assert.equal(source, html);
      return inspect(c, source);
    } });
  } catch (error) {
    const failure = join(opts.dir, 'ui-failure-1.json');
    if (existsSync(failure)) console.error('projection UI failure', JSON.stringify(JSON.parse(readFileSync(failure, 'utf8')).failure));
    throw error;
  }
  assert.equal(result.attempts, 1);
  assert.deepEqual(opts.calls.map(call => call.stage), ['ui']);
});

test('the standalone reference contract still compiles and its complete scenarios run', () => {
  const c = JSON.parse(readFileSync(new URL('../gen/library.json', import.meta.url), 'utf8'));
  assert.match(c.sources[0].text, /借阅/);
  assert.ok(c.scenarios.length && replay(c).passed);
});

test('each complete prompt example runs unmodified, with no embedded domain template', async t => {
  const lines = contractPrompt.split('\n');
  const kinds = new Set();
  for (const [i, line] of lines.entries()) {
    if (line.startsWith('Schema ') || (!/^\s*\{\s*"/u.test(line) && !line.startsWith('示例输出 '))) continue;
    assert.match(line, /^示例输出 /, 'pair each complete JSON example with its own input');
    assert.match(lines[i - 1], /^示例原话 /);
    const input = lines[i - 1].slice('示例原话 '.length);
    assert.ok(input.trim());
    const raw = line.slice('示例输出 '.length);
    const value = JSON.parse(raw);
    const opts = responses(t, raw);
    const result = await generateCandidate({ ...opts, text: input });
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
  assert.deepEqual(kinds, new Set(['question']));
  const schema = lines.find(line => line.startsWith('Schema '));
  assert.deepEqual(JSON.parse(schema.slice(7)), JSON.parse(readFileSync(new URL('../runtime/contract.schema.json', import.meta.url))));
  for (const prompt of [contractPrompt,thinPrompt]) assert.doesNotMatch(prompt, /图书借阅|读者借阅|\bloan\b|\bborrow\b|giveBack/u);
  assert.doesNotMatch(contractPrompt, /本轮连续原文/);
});

test('direct contract needs no question, uses a neutral example, and saves independent replay evidence', async t => {
  const opts = responses(t, spec);
  const result = await generateCandidate(opts);
  assert.deepEqual(result.contract, spec);
  assert.deepEqual(result.decisions, []);
  assert.equal(result.attempts, 1);
  assert.doesNotMatch(opts.calls[0].instruction, /图书借阅|读者借阅|\bloan\b|\bborrow\b|giveBack/u);
  assert.ok(JSON.parse(readFileSync(join(opts.dir, 'replay.json'))).passed);
  assert.equal(opts.calls.length, 1);
});

test('authoring only unwraps an unambiguous singleton at a boolean root, then validates and replays all rules', async t => {
  for (const [group, field] of [['commands','guard'],['queries','where'],['invariants','check']]) {
    const input=structuredClone(spec), rule=input[group].at(-1);
    rule[field]=[rule[field]];
    assert.throws(()=>validateContract(input),{code:'CONTRACT'});
    const raw=JSON.stringify({contract:input,extern:{}});
    const opts=responses(t,raw);
    const result=await generateCandidate(opts);
    assert.deepEqual(result.contract,spec);
    assert.equal(result.report.passed,true);
    assert.equal(opts.calls.length,1);
    const evidence=JSON.parse(readFileSync(join(opts.dir,'contract-normalization-1.json'),'utf8'));
    assert.deepEqual(evidence.previousOutput,JSON.parse(raw));
    assert.deepEqual(evidence.paths,['$.'+group+'['+(input[group].length-1)+'].'+field]);
    assert.equal(evidence.failure.path,evidence.paths[0]+'[0]');
    assert.equal(existsSync(join(opts.dir,'contract-failure-1.json')),false);
  }
});

test('separate single predicates can be unwrapped together without touching valid lists or nested operands', async t=>{
  const input=structuredClone(spec);
  input.commands[1].guard=[input.commands[1].guard];
  input.queries[0].where=[input.queries[0].where];
  const opts=responses(t,input);
  assert.deepEqual((await generateCandidate(opts)).contract,spec);
  assert.equal(opts.calls.length,1);
  const evidence=JSON.parse(readFileSync(join(opts.dir,'contract-normalization-1.json'),'utf8'));
  assert.deepEqual(evidence.paths,['$.commands[1].guard','$.queries[0].where']);
  assert.deepEqual(evidence.previousOutput,input);
});

test('a duplicate predicate is never lost during intake or correction', async t=>{
  const ambiguous=JSON.stringify(spec).replace('"guard":true','"guard":false,"guard":true');
  for (const intake of [true,false]) {
    const opts=responses(t,ambiguous,spec);
    const result=await generateCandidate({...opts,intake});
    assert.equal(result.attempts,2);
    assert.equal(opts.calls[1].data.previousOutput,ambiguous);
    assert.match(opts.calls[1].data.failure,/Duplicate JSON key/);
    assert.deepEqual(result.contract,spec);
  }
});

test('singleton normalization cannot invent conjunctions, coerce operands or erase failed assertions', async t => {
  const invalid = [
    c=>{const op=c.commands[1];op.guard=[op.guard,op.guard];},
    c=>{const op=c.commands[1];op.guard=[[op.guard]];},
    c=>{c.commands[1].guard=[['unrecognized',1]];},
    c=>{c.commands[1].guard=[['input','delta']];},
    c=>{c.commands[1].guard=[true];},
    c=>{const op=c.commands[1];op.ensures=[op.ensures];},
    c=>{const op=c.commands[1];op.guard=[op.guard];c.queries[0].where=[c.queries[0].where,false];},
    c=>{const op=c.commands[1];op.guard=[op.guard];c.scenarios[0].steps[0].expect.id=2;},
    c=>{const op=c.commands[1];op.guard=[op.guard];c.sources[0].text='Unrelated';},
  ];
  for (const edit of invalid) {
    const input=structuredClone(spec);edit(input);
    const opts=responses(t,input,input);
    await assert.rejects(generateCandidate(opts),{code:'CONTRACT_INVALID',attempts:2});
    assert.equal(opts.calls.length,2);
    assert.equal(opts.calls[1].data.previousOutput,JSON.stringify(input));
    assert.equal(existsSync(join(opts.dir,'contract.json')),false);
  }
});

test('source is always the complete user text and only verbatim nonblank fragments survive as quotes', async t => {
  const { source, ...plain } = question;
  const input = `  ${text}\n第二行。 `;
  const opts = responses(t, { decisions: [plain, { ...plain, source: '本轮连续原文' },
    { ...plain, source: 'request', quote: 'invented' }, { ...plain, source: '  ' }] });
  const result = await generateCandidate({ ...opts, text: input });
  const expected = Array(4).fill({ ...plain, source: input });
  assert.deepEqual(result.decisions, expected);
  assert.deepEqual(JSON.parse(readFileSync(join(opts.dir, 'questions.json'))), expected);
  assert.equal(result.contract, undefined);
  assert.equal(opts.calls.length, 1);
  const more = responses(t, { decisions: [question, { ...plain, source: null },
    { ...plain, source: 12 }, { ...plain, quote: '第二行' }] });
  const normalized = await generateCandidate({ ...more, text: input });
  assert.deepEqual(normalized.decisions, [{ ...expected[0], quote: source }, expected[0], expected[0],
    { ...expected[0], quote: '第二行' }]);
});

test('a question card keeps the normalized questions on disk and sends only the actual decision', async t => {
  const normalized = [{ ...question, source: text, quote: question.source }];
  const revised = structuredClone(spec);
  revised.sources.push({ id: 'choice', text: 'Only me' });
  const opts = responses(t, { decisions: [question] }, revised);
  const result = await generateCandidate({ ...opts, answer: questions => {
    assert.deepEqual(questions, normalized);
    questions[0].source = 'changed';
    return 'Only me';
  } });
  assert.equal(result.attempts, 1);
  assert.equal(opts.calls.length, 2);
  assert.equal(opts.calls[0].data.answer, undefined);
  assert.equal(opts.calls[1].data.answer, 'Only me');
  assert.deepEqual(opts.calls[1].data.decisions, [{text:question.text,answer:'Only me'}]);
  assert.doesNotMatch(JSON.stringify(opts.calls[1].data), /Everyone|Keep it private/);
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
    await assert.rejects(generateCandidate({ ...opts, answer: () => assert.fail('must not answer an invalid card') }),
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
  const result = await generateCandidate({ ...opts, answer: questions => {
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
  assert.equal((await generateCandidate(opts)).decisions[0].source, text);
  assert.equal(opts.calls[1].stage, 'question');
  assert.match(String(opts.calls[1].data.failure), /SyntaxError/);
  const other = responses(t, { decisions: [] }, spec);
  await assert.rejects(generateCandidate(other), { code: 'QUESTION_INVALID', attempts: 2 });
  assert.equal(other.calls.length, 2);
});

for (const [reason, invalid] of Object.entries({ syntax: '{', fallback: { unsupported: true }, empty: { ...spec, scenarios: [] }, roles: { ...spec, roles: [] },
  expression: { ...spec, commands: [{ ...spec.commands[0], guard: 1 }] },
  replay: { ...spec, scenarios: [{ ...spec.scenarios[0], steps: [{ ...spec.scenarios[0].steps[0], expect: { status: 'ok', id: 2 } }] }] } })) {
  test(`contract gets one diagnostic revision for ${reason}`, async t => {
    const opts = responses(t, invalid, { contract: spec });
    assert.equal((await generateCandidate(opts)).attempts, 2);
    assert.equal(opts.calls[1].retry, 1);
    assert.ok(opts.calls[1].data.failure);
    assert.equal(opts.calls.length, 2);
  });
}

test('a second invalid result stops without publishing a substitute contract', async t => {
  const opts = responses(t, {}, {});
  await assert.rejects(generateCandidate(opts), { code: 'CONTRACT_INVALID', attempts: 2 });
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
  const result = await generateCandidate(opts);
  assert.equal(result.attempts, 2);
  assert.equal(result.contract.gaps[0].text, text);
  assert.equal(readFileSync(join(result.externDir, 'save.mjs'), 'utf8'), save);
  assert.ok(!existsSync(join(opts.dir, 'escape.mjs')));
});

test('a single UI correction may be installed only after validateUi succeeds', async t => {
  const opts = responses(t, html.replace('aisepId', 'other'), html);
  opts.inspect = async (contract, value) => {
    if (value !== html) throw new TypeError('Missing record element');
    return inspect();
  };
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

test('UI allows product-specific styles and layout while demonstrating only real operations', async t => {
  const opts = responses(t, html);
  await generateUi(opts);
  const prompt = opts.calls[0].instruction;
  assert.match(prompt, /语义化(?:结构|HTML)/u);
  assert.match(prompt, /aisep-base\.css/);
  assert.doesNotMatch(prompt, /不超过\s*\d+\s*行|通常无需写 CSS|不写全局重置.{0,8}颜色体系/u);
  assert.match(prompt, /design.*contract.*caps/u);
  assert.match(prompt, /(?:自由写.*CSS|自定义 CSS)/u);
  assert.match(prompt, /data-aisep-field/u);
  assert.doesNotMatch(prompt, /图书借阅|<html>|<ul |<header |borrow|giveBack/);
  assert.match(prompt,/aisep\.caps\(\)/);
  assert.match(prompt,/aisep\.query\('own'/);
  assert.match(prompt,/aisep\.command\('create'/);
  assert.match(prompt,/aisep\.command\('change'/);
  assert.match(prompt,/ids.*_id/);
  assert.match(prompt,/已确认且会改变结果、终局或下一步操作的业务规则/u);
  assert.deepEqual(opts.calls[0].data.contract.sources,spec.sources);
  assert.deepEqual(opts.calls[0].data.contract.commands,spec.commands);
  assert.equal(opts.calls[0].data.contract.scenarios,undefined);
  assert.equal(spec.scenarios.length,1);
});

test('UI instructions await caps and look up query and command ids in arrays', async t => {
  const opts = responses(t, html);
  await generateUi(opts);
  const prompt = opts.calls[0].instruction;
  assert.match(prompt, /\{\s*commands:\s*Array,\s*queries:\s*Array\s*\}/u);
  assert.match(prompt, /禁止[^。]*对象[^。]*下标/u);
  const start = prompt.indexOf('await aisep.caps()');
  assert.ok(start >= 0);
  const bindings = prompt.slice(start);
  assert.match(bindings, /caps\.queries\.(?:some|find)\(\w+\s*=>\s*\w+\.id\s*===/u);
  assert.match(bindings, /caps\.commands\.(?:some|find)\(\w+\s*=>\s*\w+\.id\s*===/u);
  assert.match(bindings, /初始化[^。]*至少[^。]*aisep\.query/u);
});

test('UI accepts bare HTML or extracts exactly one html fence without billing a revision', async t => {
  const doc = '<!DOCTYPE html>\n' + html;
  for (const [raw, expected] of [[html, html], [' \n' + doc + '  ', doc], ['```html\n' + doc + '\n```', doc],
    ['```\r\n' + html + '\r\n```', html], ['Here\n```HTML\r\n' + doc + '\r\n```\nNotes', doc],
    ['```text\nnot a page\n```\n```html\n' + html + '\n```\nDone.', html]]) {
    const opts = responses(t, raw);
    const result = await generateUi(opts);
    assert.equal(result.attempts, 1);
    assert.equal(opts.calls.length, 1);
    assert.equal(readFileSync(result.uiFile, 'utf8'), expected);
    assert.match(opts.calls[0].instruction, /(?:纯 HTML|完整的桌面 HTML)/u);
    assert.match(opts.calls[0].instruction, /(?:样式.{0,6}脚本.{0,8}紧凑|紧凑 CSS 和普通内联 script)/u);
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
  return { dir, calls, inspect, ask: meter.forLevel('L0'), contract: spec, text };
}

test('truncation takes priority over parsing, preserves exact prefixes and uses the existing revision per stage', async t => {
  for (const [stage, prefix, correction] of [['contract', '{"contract":{', JSON.stringify(spec)],
    ['question', '{"decisions":[', JSON.stringify({ decisions: [question] })], ['ui', html, html], ['ui', '', html]]) {
    const opts = clipped(t, prefix, correction);
    await (stage === 'ui' ? generateUi(opts) : generateCandidate(opts));
    assert.equal(opts.calls.length, 2);
    const { previousOutput, failure } = opts.calls[1];
    // Epoch 2 omits truncated previousOutput from the retry request to prevent re-truncation, while archiving exact prefix on disk.
    assert.equal(previousOutput, undefined);
    assert.equal(failure.code, 'OUTPUT_TRUNCATED');
    assert.match(failure.reason, /大幅精简/u);
    assert.deepEqual(JSON.parse(readFileSync(join(opts.dir, `${stage}-failure-1.json`))), { previousOutput: prefix, failure });
  }
  const twice = clipped(t, '<html>\n', '<html><head>', 'length');
  await assert.rejects(generateUi(twice), e => e.code === 'UI_INVALID' && e.attempts === 2 && e.failure.code === 'OUTPUT_TRUNCATED');
  assert.equal(twice.calls.length, 2);
  assert.equal(JSON.parse(readFileSync(join(twice.dir, 'ui-failure-2.json'))).previousOutput, '<html><head>');
  assert.ok(!existsSync(join(twice.dir, 'ui/index.html')));
});

test('gaps are restricted to explicit promises that neither local execution path can fulfill', () => {
  assert.match(contractPrompt, /宿主.{0,12}身份认证、会话切换.{0,3}角色指派/u);
  assert.match(contractPrompt, /gaps 仅.{0,12}用户原话明确要求.{0,12}rdl-k\/1 和 extern 都无法在本地实现/u);
  assert.match(contractPrompt, /未要求.{0,10}账号.{0,6}名单维护.{0,12}常规建模假设.{0,10}不得写入 gaps/u);
});

test('a partial historical seed tells the one revision exactly which columns are missing', async t => {
  const bad = structuredClone(spec);
  bad.scenarios[0].initial = { item: [{ _id:1, _createdBy:'a', qty:2 }] };
  const opts = responses(t, bad, spec);
  await generateCandidate(opts);
  const { failure } = opts.calls[1].data;
  assert.equal(failure.path, 'first.initial.item[0]');
  for (const column of ['_rev','_createdAt']) assert.ok(failure.missing.includes(column));
  assert.match(contractPrompt,/initial.*_id.*_rev.*_createdAt.*_createdBy/);
});

test('user-requested questions come first in either dialect without forcing a fixed questionnaire',()=>{
  for(const prompt of [contractPrompt,thinPrompt]) {
    assert.match(prompt,/先问.{0,65}计算/u);
    assert.doesNotMatch(prompt,/必须先分两题/u);
    assert.match(prompt,/每个核心动作/u);
    assert.match(prompt,/格式示例/u);
  }
  assert.doesNotMatch(uiPrompt,/600–900/u);
});

test('both authors cover unresolved handoffs and reversals without inventing a default questionnaire',()=>{
  for(const prompt of [contractPrompt,thinPrompt]) {
    assert.match(prompt,/发起.{0,30}处理.{0,30}撤销/u);
    assert.match(prompt,/同一题.{0,50}分别/u);
    assert.match(prompt,/并列的动作.{0,70}逐一出现/u);
    assert.match(prompt,/提交、审核、取消、归还/u);
    assert.match(prompt,/未要求.{0,50}不.{0,10}增加/u);
    assert.match(prompt,/已明确.{0,25}不.{0,10}问/u);
  }
  const example=contractPrompt.split('\n').find(line=>line.startsWith('示例输出 {"decisions":'));
  const [action]=JSON.parse(example.slice('示例输出 '.length)).decisions;
  assert.match(action.text,/登记.*处理/);
  assert.ok(action.options.every(option=>/登记/.test(option) && /处理/.test(option)));
});

test('per-question verbatim citations survive compilation without a mandatory merged copy, omissions still fail', async t => {
  const normalized = [{ ...question, source: text },{...question,text:'What is the maximum?',source:text}];
  const replies = ['Only me','Ten units'];
  const resume={decisions:normalized,answer:replies.join('\n'),replies};
  const next=structuredClone(spec);
  next.sources.push({id:'scope',text:replies[0]},{id:'cap',text:replies[1]});
  next.queries[0].sources=['scope']; next.invariants[0].sources=['cap'];
  const opts=responses(t,next);
  const result=await generateCandidate({...opts,resume});
  assert.equal(opts.calls.length,1);
  assert.match(opts.calls[0].instruction,/逐题.*sources/);
  assert.deepEqual(result.contract.queries[0].sources,['scope']);
  const incomplete=structuredClone(next);
  incomplete.sources[2].text='Nine';
  const retry=responses(t,incomplete,next);
  await generateCandidate({...retry,resume});
  assert.equal(retry.calls[1].data.failure,'Error: MISSING_SOURCE');
});

test('a cross-entity insert reports both row scopes in the first correction and replays the parent ID independently of the inserted ID',async t=>{
  const good=structuredClone(spec);
  good.entities.push({id:'line',fields:[{id:'parent',type:'ref(item)',required:true}]});
  const add={id:'append',roles:['member'],sources:['request'],input:[{id:'key',type:'ref(item)',required:true}],
    target:{entity:'item',by:'key'},
    guard:['lt',['count','line',['eq',['row','parent'],['row','_id',1]]],['row','qty']],
    effects:[{op:'insert',entity:'line',set:{parent:['input','key']}}],modifies:['line.parent'],
    ensures:[['exists','line',['eq',['row','parent'],['row','_id',1]]]]};
  good.commands.push(add);
  good.scenarios[0].steps.push(
    {actor:alice,command:'create',input:{qty:1},expect:{status:'ok',id:2}},
    {actor:alice,command:'append',input:{key:2},expect:{status:'ok',id:2}},
    {actor:alice,command:'append',input:{key:2},expect:{status:'denied',code:'GUARD',ruleId:'append'}});
  for (const broken of [{guard:['gt',['row','qty',1],0]},{ensures:[['eq',['row','parent'],['input','key']]]}]) {
    const bad=structuredClone(good);
    Object.assign(bad.commands.at(-1), broken);
    const opts=responses(t,bad,good);
    const result=await generateCandidate(opts);
    assert.equal(result.report.passed,true);
    assert.equal(opts.calls.length,2);
    const failure=opts.calls[1].data.failure;
    assert.match(failure.path,/^append\.(?:guard|ensures)/);
    assert.deepEqual(failure.rowScope,{target:'item',inserted:['line'],resultIdFrom:'key'});
    assert.match(failure.hint,/ensures/);
    assert.match(opts.calls[0].instruction,/目标.*ensures.*目标/);
  }
});

test('a seeded replay cannot hide an impossible first operation on a fresh project',async t=>{
  const seeded=structuredClone(spec);
  seeded.commands.shift();
  seeded.scenarios[0].initial={item:[{_id:1,_rev:1,_createdAt:'2026-12-22T00:00:00.000Z',_createdBy:'a',qty:1,active:true}]};
  seeded.scenarios[0].steps=[{actor:alice,command:'change',input:{id:1,delta:1},expect:{status:'ok',id:1}}];
  assert.equal(replay(seeded).passed,true);
  const opts=responses(t,seeded,spec);
  const result=await generateCandidate(opts);
  assert.equal(result.attempts,2);
  const d=opts.calls[1].data.failure;
  assert.equal(d.code,'NO_CREATION_PATH');
  assert.deepEqual(d.targets,[{entity:'item',commands:['change']}]);
  assert.match(d.hint,/initial.*空库/);
  assert.ok(result.contract.commands.some(c=>c.id==='create'));
  const revision=responses(t,seeded);
  assert.equal((await generateCandidate({...revision,previous:{contract:spec}})).attempts,1);
  for (const prompt of [contractPrompt,thinPrompt,uiPrompt]) assert.match(prompt,/空库/);
});

test('target-dependent insert cycles cannot establish a first row, even with valid empty reads',async t=>{
  const cycle=structuredClone(spec);
  cycle.entities.push({id:'part',fields:[{id:'value',type:'integer',required:true}]});
  const first=cycle.commands[0];
  first.input.push({id:'key',type:'integer',required:true});
  first.target={entity:'part',by:'key'};
  cycle.commands.push({...first,id:'append',target:{entity:'item',by:'key'},effects:[{op:'insert',entity:'part',set:{value:1}}],modifies:['part.value']});
  cycle.queries.push({...cycle.queries[0],id:'parts',entity:'part',fields:['_id','value']});
  cycle.scenarios[0].steps=[{actor:alice,query:'own',input:{},expect:{status:'ok',rows:[]}}];
  assert.equal(replay(cycle).passed,true);
  const opts=responses(t,cycle,cycle);
  await assert.rejects(generateCandidate(opts),{code:'CONTRACT_INVALID'});
  assert.deepEqual(opts.calls[1].data.failure.targets.map(r=>r.entity).sort(),['item','part']);
  assert.equal(existsSync(join(opts.dir,'contract.json')),false);
});

test('a retry for a malformed test actor receives the declared role list and does not add a new role', async t=>{
  for (const roles of [[],['undeclared']]) {
    const bad=structuredClone(spec); bad.scenarios[0].steps[0].actor.roles=roles;
    const opts=responses(t,bad,spec);
    const fixed=await generateCandidate(opts);
    assert.deepEqual(fixed.contract.roles,spec.roles);
    assert.deepEqual(opts.calls[1].data.failure.declaredRoles,spec.roles);
  }
});

test('an omitted TYPE assertion id is mechanically implied by the operation, never by the observed result', async t=>{
  const authored=structuredClone(spec);
  const invalid={actor:alice,command:'create',input:{qty:'no'},expect:{status:'invalid',code:'TYPE'}};
  authored.scenarios[0].steps.push(invalid);
  const opts=responses(t,authored);
  const candidate=await generateCandidate({...opts,conversation:true});
  assert.equal(candidate.report.passed,true);
  assert.equal(candidate.contract.scenarios[0].steps[1].expect.ruleId,'create');
  assert.equal(opts.calls.length,1);
  assert.deepEqual(JSON.parse(readFileSync(join(opts.dir,'assertion-bindings-1.json'),'utf8')),[{path:'scenarios[0].steps[1].expect.ruleId',id:'create'}]);
  for(const wrong of [{...invalid,input:{qty:3}},{...invalid,expect:{...invalid.expect,ruleId:'different'}}]) {
    const edited=structuredClone(authored);edited.scenarios[0].steps[1]=wrong;
    const bad=responses(t,edited,edited);
    await assert.rejects(generateCandidate({...bad,conversation:true}),{code:'CONTRACT_INVALID'});
    assert.equal(bad.calls.length,2);
  }
});
