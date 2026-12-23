import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';
import { productReviewContext } from '../../agent-v1/server/knowledge/decision-guidance.mjs';
import { generateCandidate, generateTurn, generateUi } from '../gen/pipeline.mjs';
import { productDraftPrompt, productReviewPrompt } from '../gen/product-review.mjs';
import { tempFile } from './database.mjs';
import { alice, bob, example } from './example.mjs';

const text = 'Record quantities and let each person read only their own entries.';
const draft = '# Design sketch\nTry a speculative shared dashboard.\n';
const brief = 'An entry appears immediately in its creator’s private list.';
const removed = ['The speculative shared dashboard.'];
const reviewed = { brief, decisions: [], removed, evidence: [text, 'invented rule'] };
const question = { text: 'Which maximum should apply?', options: ['At most ten', 'At most nine'],
  reason: 'Ten allows one more unit.', tradeoff: 'Ten requires more room.' };
const answer = 'At most nine.';
const html = '<html><body>Private quantity list</body></html>';
const earlyHtml = '<html><body>Obsolete shared view</body></html>';

function candidate(replies = [], { open = false } = {}) {
  const spec = example();
  spec.sources = [text, ...replies].map((value, index) => ({ id: index ? `answer${index}` : 'request', text: value }));
  spec.scenarios = [{ id: 'add', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 4 }, expect: { status: 'ok', id: 1 } },
  ] }];
  if (open) spec.queries[0].where = true;
  return spec;
}

const checks = { scenarios: [{ id: 'privateRead', sources: ['s1'], steps: [
  { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  { actor: bob, query: 'own', expect: { status: 'ok', rows: [] } },
] }] };

const raw = value => typeof value === 'string' ? value : JSON.stringify(value);

function offline(t, ...responses) {
  const dir = dirname(tempFile(t)), calls = [];
  async function ask(stage, prompt, data, retry = 0) {
    calls.push({ stage, prompt, data: structuredClone(data), retry });
    assert.ok(responses.length, `unexpected ${stage}`);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return raw(next);
  }
  return { dir, ask, calls };
}

// A singleton can have a stable key other than 1. The similarly named business value is not its key.
function targetProjection(keyed) {
  const c = candidate();
  c.commands[1].target.by = c.commands[1].input[0].id = 'qty';
  c.queries[0].fields = keyed ? ['_id', 'qty'] : ['qty'];
  c.queries.push({ ...c.queries[0], id: 'summary', roles: ['viewer'], fields: ['_id', 'qty'] });
  c.scenarios.push({ id: 'later', sources: ['request'], initial: { item: [
    { _id: 37, _rev: 1, _createdBy: alice.id, _createdAt: '2026-01-01T00:00:00.000Z', qty: 4, active: true },
  ] }, steps: [
    { actor: alice, query: 'own', expect: { status: 'ok', rows: [keyed ? { _id: 37, qty: 4 } : { qty: 4 }] } },
    { actor: alice, command: 'change', input: { qty: 37, delta: 2 }, expect: { status: 'ok', id: 37 } },
    { actor: alice, query: 'own', id: 37, expect: { status: 'ok', rows: [keyed ? { _id: 37, qty: 6 } : { qty: 6 }] } },
  ] });
  return c;
}

test('target projection correction precedes independent checks even for a passing singleton with a namesake input', async t => {
  const broken = targetProjection(false), fixed = targetProjection(true);
  const source = offline(t, broken, fixed, checks);
  const result = await generateTurn({ ...source, text });
  assert.deepEqual(source.calls.map(({ stage, retry }) => [stage, retry]), [['intake', 0], ['contract', 1], ['expectation', 0]]);
  const { failure, previousOutput } = source.calls[1].data;
  assert.deepEqual(JSON.parse(previousOutput), broken);
  assert.equal(failure.code, 'NO_TARGET_PROJECTION');
  assert.deepEqual(failure.targets, [{ command: 'change', entity: 'item', by: 'qty', queries: ['own'] }]);
  for (const term of ['target.by', 'query.fields', '_id', 'expect.rows', '授权']) assert.ok(failure.hint.includes(term), term);
  assert.deepEqual(source.calls[2].data.queries[0].fields, ['_id', 'qty']);
  assert.deepEqual(result.contract, fixed);
  assert.deepEqual(result.report.scenarios[1].steps.map(s => s.actual), [
    { status: 'ok', rows: [{ _id: 37, qty: 4 }] }, { status: 'ok', id: 37 }, { status: 'ok', rows: [{ _id: 37, qty: 6 }] },
  ]);
});

test('a target projection failure is bounded and cannot be fixed by changing access or dropping assertions', async t => {
  for (const edit of [null, c => { c.queries[0].where = true; }, c => c.queries[0].roles.push('viewer'),
    c => { c.commands[1].guard = true; }, c => c.scenarios.pop(), c => c.queries[1].fields.push('active')]) {
    const broken = targetProjection(false), revision = targetProjection(Boolean(edit));
    edit?.(revision);
    const source = offline(t, broken, revision);
    await assert.rejects(generateCandidate({ ...source, text }), { code: 'CONTRACT_INVALID', attempts: 2 });
    assert.equal(source.calls.length, 2);
    assert.equal(existsSync(join(source.dir, 'contract.json')), false);
    assert.equal(existsSync(join(source.dir, 'contract-failure-2.json')), true);
  }
});

test('a missing target projection with a correct row assertion gets a targeted repair, not a weaker expectation', async t => {
  const broken = targetProjection(true);
  broken.queries[0].fields = ['qty'];
  broken.queries.push({ ...broken.queries[0], id: 'disabled', fields: ['_id'], where: false });
  const fixed = structuredClone(broken);
  fixed.queries[0].fields = ['_id', 'qty'];
  const source = offline(t, broken, fixed);
  const result = await generateCandidate({ ...source, text });
  assert.equal(source.calls[1].data.failure.code, 'NO_TARGET_PROJECTION');
  assert.deepEqual(source.calls[1].data.failure.targets[0].queries, ['own']);
  assert.deepEqual(result.contract.scenarios, broken.scenarios);
  assert.equal(result.report.passed, true);
});

test('one applicable target projection suffices across roles and extern queries, leaving other reads alone', async t => {
  const c = targetProjection(false);
  c.commands[1].roles.push('viewer');
  c.queries[1].impl = { extern: 'selection' };
  const extern = { selection: 'export default function(ctx) { return ctx.queries.summary.map(row => row._id); }' };
  const source = offline(t, { contract: c, extern });
  assert.deepEqual((await generateCandidate({ ...source, text })).contract, c);
  assert.equal(source.calls.length, 1);
  const readOnly = candidate();
  readOnly.commands.pop();
  readOnly.queries[0].fields = ['qty'];
  assert.deepEqual((await generateCandidate({ ...offline(t, readOnly), text })).contract, readOnly);
});

test('product review is mandatory after a free draft, and only reviewed guidance reaches authoring', async t => {
  const source = offline(t, draft, reviewed, { contract: candidate() }, checks);
  const context = { practices: [{ id: 'state-entry' }], checks: ['Look for the starting state.'] };
  const requested = [];
  const result = await generateTurn({ ...source, text, designReview: true,
    reviewReady: () => assert.fail('legacy optional review cannot run here'),
    reviewContext: async original => { requested.push(original); return context; },
  });
  assert.deepEqual(requested, [text]);
  assert.deepEqual(source.calls.map(call => call.stage), ['productDraft', 'productReview', 'contract', 'expectation']);
  assert.equal(source.calls[0].prompt, productDraftPrompt);
  assert.equal(source.calls[1].prompt, productReviewPrompt);
  assert.deepEqual(source.calls[0].data, { text });
  assert.deepEqual(source.calls[1].data, { text, draft, ...context });
  assert.deepEqual(source.calls[2].data, { text, brief, evidence: [text] });
  assert.deepEqual(source.calls[3].data.sources, [{ id: 's1', text }]);
  assert.doesNotMatch(JSON.stringify(source.calls.slice(2)), /speculative|starting state|state-entry|invented rule/);
  assert.equal(result.productDraft, draft);
  assert.equal(result.brief, brief);
  assert.deepEqual(result.removed, removed);
  assert.equal(result.verification.aligned, true);
  assert.equal(readFileSync(join(source.dir, 'product-draft.md'), 'utf8'), draft);
  assert.deepEqual(JSON.parse(readFileSync(join(source.dir, 'intake.json'), 'utf8')), { brief, decisions: [], removed, evidence: [text] });
});

test('retrieved decision guidance reaches only product review and preserves the user answer', async t => {
  const request = '我想做一个乒乓球记分器，左右各点一下就加一分，可以清零。';
  const sketch = '在同一页面给两边加分，显示比分，支持清零。';
  const review = { brief: sketch, decisions: [{
    text: '如何判定本局结束？',
    options: ['先到 11 分获胜，10 平后须领先 2 分', '手动结束本局'],
    reason: '标准记分适合普通比赛。',
  }] };
  const reply = '先到 7 分就结束，平分时也不加赛。';
  const contract = candidate([reply]);
  contract.sources[0].text = request;
  const source = offline(t, sketch, review, { contract }, checks);
  const { decisionGuidance } = productReviewContext(request);
  assert.ok(decisionGuidance?.length, 'the real knowledge lookup must produce decision guidance');

  const result = await generateTurn({ ...source, text: request, designReview: true, reviewContext: productReviewContext,
    answer(decisions) {
      assert.deepEqual(decisions, [{ source: request, ...review.decisions[0] }]);
      return reply;
    },
  });
  assert.deepEqual(source.calls.map(({ stage }) => stage), ['productDraft', 'productReview', 'contract', 'expectation']);
  const [draftCall, reviewCall, contractCall, expectationCall] = source.calls;
  assert.deepEqual(draftCall.data, { text: request });
  assert.deepEqual(reviewCall.data.decisionGuidance, decisionGuidance);
  assert.deepEqual(contractCall.data, { text: request, brief: sketch, answer: reply,
    decisions: [{ text: review.decisions[0].text, answer: reply }] });
  assert.equal(Object.hasOwn(contractCall.data, 'decisionGuidance'), false);
  assert.deepEqual(expectationCall.data.sources.map(({ text }) => text), [request, review.decisions[0].text, reply]);
  assert.equal(Object.hasOwn(expectationCall.data, 'decisionGuidance'), false);
  const independentInput = JSON.stringify(expectationCall.data);
  assert.ok(!independentInput.includes('decisionGuidance'));
  for (const { basis, instruction } of decisionGuidance) {
    assert.ok(!independentInput.includes(basis));
    assert.ok(!independentInput.includes(instruction));
  }
  assert.equal(result.verification.aligned, true);

  const zero = offline(t, sketch, { brief: sketch, decisions: [] }, { contract: { ...candidate(), sources: [{ id: 'request', text: request }] } }, checks);
  const zeroResult = await generateTurn({ ...zero, text: request, designReview: true, reviewContext: productReviewContext });
  assert.deepEqual(zeroResult.decisions, []);
  assert.deepEqual(zero.calls.map(({ stage }) => stage), ['productDraft', 'productReview', 'contract', 'expectation']);
  assert.deepEqual(zero.calls[1].data.decisionGuidance, decisionGuidance);
  assert.equal(Object.hasOwn(zero.calls[2].data, 'decisionGuidance'), false);
});

test('the first suggestion stays display-only across neutral scenarios', async t => {
  for (const [index, scenario] of [
    { text: '记录一项内容，并在保留或替换之间选择。', question: '如何处理这项内容？', first: '保留原内容', second: '替换原内容' },
    { text: '安排一项事项，并在保留或改期之间选择。', question: '如何处理这项事项？', first: '保留原安排', second: '改期后替换' },
  ].entries()) {
    const reviewed = { brief: '先记录事项，再由用户选择一种处理方式。', decisions: [{
      text: scenario.question, options: [scenario.first, scenario.second], reason: '第一项保留现有结果。',
    }] };
    const { open, calls } = studio(t, ({ kind }) => kind === 'productDraft' ? '一份待核对的简短草案。' : reviewed);
    const trial = open();
    const turn = await trial.submit({ requestId: `neutral-${index}`, text: scenario.text });
    const question = turn.result.intake.questions[0];
    assert.equal(question.options[0].text, scenario.first);
    assert.equal(question.options[1].text, scenario.second);
    assert.deepEqual(question.recommendation, {
      kind: 'ai', optionId: question.options[0].id, reason: '第一项保留现有结果。',
    });
    assert.equal(Object.hasOwn(question, 'answer'), false);
    assert.deepEqual(calls.map(call => call.kind), ['productDraft', 'productReview']);
  }
});

test('product review corrects an invalid response once and cannot bypass review with an old ready response', async t => {
  const invalid = { ready: true };
  const repaired = offline(t, draft, invalid, { ...reviewed, decisions: [question] });
  const result = await generateCandidate({ ...repaired, text, designReview: true });
  assert.equal(result.contract, undefined);
  assert.deepEqual(result.decisions, [{ source: text, ...question }]);
  assert.deepEqual(repaired.calls.map(call => [call.stage, call.retry]), [['productDraft', 0], ['productReview', 0], ['productReview', 1]]);
  assert.equal(repaired.calls[2].data.previousOutput, JSON.stringify(invalid));
  assert.equal(repaired.calls[2].data.failure.path, 'brief');
  assert.equal(repaired.calls[2].data.draft, draft);
  assert.match(repaired.calls[2].prompt, /failure.*previousOutput/u);
  const rejected = offline(t, draft, invalid, invalid);
  await assert.rejects(generateTurn({ ...rejected, text, designReview: true }), { code: 'PRODUCT_REVIEW_INVALID', attempts: 2 });
  assert.equal(rejected.calls.length, 3);
  const blank = offline(t, '   ');
  await assert.rejects(generateTurn({ ...blank, text, designReview: true }), { code: 'PRODUCT_DRAFT_INVALID' });
  assert.deepEqual(blank.calls.map(call => call.stage), ['productDraft']);
});

test('explicitly disabled design review preserves the legacy intake and source protocol', async t => {
  const source = offline(t, { ready: true }, { contract: candidate() }, checks);
  const result = await generateTurn({ ...source, text, designReview: false,
    reviewContext: () => assert.fail('legacy intake never requests design-review context') });
  assert.deepEqual(source.calls.map(call => call.stage), ['intake', 'contract', 'expectation']);
  assert.equal(result.productDraft, undefined);
  assert.equal(result.verification.aligned, true);
});

function requestKind(data) {
  if (data.draft !== undefined) return 'productReview';
  if (data.sources) return 'expectation';
  if (data.contract) return 'ui';
  if (data.brief || data.previous) return 'contract';
  return 'productDraft';
}

function studio(t, respond, inspect = async () => ({ controls: [] })) {
  const root = dirname(tempFile(t)), calls = [];
  function open() {
    const app = createKernelTrial(root, { designReview: true, inspect,
      modelClient: { model: 'deepseek-flash', async chat(turns, _tools, options) {
        const data = JSON.parse(turns.at(-1).content);
        const kind = requestKind(data);
        const call = { kind, data, options };
        calls.push(call);
        const value = await respond(call);
        return { content: raw(value), reasoning_content: 'private deliberation', usage: { total_tokens: 10 } };
      } },
    });
    t.after(() => app.close());
    return app;
  }
  return { open, calls, kernelDir: join(root, 'kernel') };
}

const begin = { requestId: 'first', text };

function archiveFor(kernelDir) {
  return readdirSync(kernelDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => join(kernelDir, entry.name))
    .find(dir => existsSync(join(dir, 'expectation-input.json')));
}

test('Studio preserves the reviewed card on restart and sends only the actual answer and reviewed brief', async t => {
  const responses = { productDraft: draft, productReview: { ...reviewed, decisions: [question] },
    contract: { contract: candidate([answer]) }, expectation: checks, ui: html };
  const { open, calls } = studio(t, ({ kind }) => responses[kind]);
  let app = open();
  const turn = await app.submit(begin);
  assert.equal(turn.status, 'clarification');
  assert.equal(turn.result.productDraft, draft);
  assert.equal(turn.result.brief, brief);
  assert.deepEqual(turn.result.removed, removed);
  assert.deepEqual(turn.workSteps.map(step => step.key), ['received', 'productDraft', 'productReview']);
  assert.doesNotMatch(JSON.stringify(turn), /private deliberation/);
  assert.deepEqual(calls.map(call => call.kind), ['productDraft', 'productReview']);
  assert.equal(calls[0].options.responseFormat, undefined);
  assert.equal(calls[1].options.responseFormat, 'json_object');
  assert.ok(Array.isArray(calls[1].data.practices) && Array.isArray(calls[1].data.checks));
  app.close();
  app = open();
  const card = app.turns()[0].result.intake;
  const next = await app.submit({ requestId: 'answer', intent: 'confirm-intake', intakeRequestId: 'first',
    intakeHash: card.hash, answers: [{ questionId: card.questions[0].id, text: answer }] });
  assert.equal(next.status, 'prototype');
  assert.equal(next.result.brief, brief);
  assert.equal(next.result.productDraft, undefined);
  assert.equal(app.turns()[0].result.productDraft, draft);
  assert.equal(app.turns()[0].result.intake.confirmedByRequestId, 'answer');
  assert.deepEqual(calls.slice(2).map(call => call.kind).sort(), ['contract', 'expectation', 'ui']);
  assert.equal(calls.find(call => call.kind === 'contract').data.answer, answer);
  assert.deepEqual(calls.find(call => call.kind === 'expectation').data.sources.map(item => item.text), [text, question.text, answer]);
  assert.doesNotMatch(JSON.stringify(calls.slice(2)), /speculative|At most ten|Ten allows|Ten requires|private deliberation/);
});

test('expectation and provisional UI overlap, including contract alignment, and only the final page is installed', { timeout: 5000 }, async t => {
  const initialPage = Promise.withResolvers();
  t.after(() => initialPage.resolve(earlyHtml));
  let sawUi = false, correctedWhileUiPending = false, pageFinished = false;
  const { open, calls, kernelDir } = studio(t, async ({ kind, data }) => {
    if (kind === 'productDraft') return draft;
    if (kind === 'productReview') return reviewed;
    if (kind === 'expectation') return checks;
    if (kind === 'contract') {
      if (!data.failure) return { contract: candidate([], { open: true }) };
      correctedWhileUiPending = sawUi && !pageFinished;
      initialPage.resolve(earlyHtml);
      return { contract: candidate() };
    }
    if (data.contract.queries[0].where === true) {
      sawUi = true;
      const result = await initialPage.promise;
      pageFinished = true;
      return result;
    }
    return html;
  });
  const app = open();
  const turn = await app.submit(begin);
  assert.equal(correctedWhileUiPending, true);
  assert.equal(turn.status, 'prototype');
  assert.equal(turn.result.verification.aligned, true);
  assert.equal(turn.result.trialWork.calls, 7);
  assert.equal(turn.result.trialWork.retries, 1);
  assert.equal(turn.result.trialWork.knownTokens, 70);
  assert.equal(turn.result.stageSummary.uiAttempts, 1);
  assert.equal(calls.filter(call => call.kind === 'ui').length, 2);
  assert.equal(calls.at(-1).data.brief, brief);
  assert.match(app.frame(app.view().kernel.session)[0], /Private quantity list/);
  assert.doesNotMatch(app.frame(app.view().kernel.session)[0], /Obsolete shared view/);
  const archive = archiveFor(kernelDir);
  assert.equal(readFileSync(join(archive, 'ui', 'index.html'), 'utf8'), html);
  assert.equal(readFileSync(join(archive, 'ui-before-alignment', 'ui', 'index.html'), 'utf8'), earlyHtml);
  const stages = ['productDraft', 'productReview', 'draft', 'independent', 'drawing', 'reviseRules', 'drawing'];
  assert.deepEqual(turn.workSteps.filter(step => step.reasoningEffort).map(step => [step.key, step.reasoningEffort]),
    calls.map((call, index) => [stages[index], call.options.reasoningEffort]));
});

test('a broken final page cannot fall back to the prior checked page after the contract changes', async t => {
  let recover = false;
  const { open, calls, kernelDir } = studio(t, ({ kind, data }) => {
    if (kind === 'productDraft') return draft;
    if (kind === 'productReview') return reviewed;
    if (kind === 'expectation') return checks;
    if (kind === 'contract') return { contract: candidate([], { open: !data.failure }) };
    return data.contract.queries[0].where === true ? earlyHtml : recover ? html : 'Incomplete page';
  });
  const app = open();
  await assert.rejects(app.submit(begin), { code: 'UI_INVALID', attempts: 2 });
  assert.equal(calls.filter(call => call.kind === 'ui').length, 3);
  assert.equal(app.view().kernel.current, undefined);
  const archive = archiveFor(kernelDir);
  assert.equal(readFileSync(join(archive, 'ui-before-alignment', 'ui', 'index.html'), 'utf8'), earlyHtml);
  assert.equal(existsSync(join(archive, 'ui', 'index.html')), false);
  const { interruptedView } = JSON.parse(readFileSync(join(kernelDir, 'conversation.json'), 'utf8'));
  assert.deepEqual(interruptedView.candidate.contract.queries, candidate().queries);
  assert.doesNotMatch(JSON.stringify(interruptedView), /Obsolete shared view|Incomplete page|ui-before-alignment/);
  app.close();
  const next = open(), before = calls.length;
  recover = true;
  const turn = await next.submit({ ...begin, requestId: 'repaint', resumeView: true });
  assert.equal(turn.result.resumedView, true);
  assert.equal(turn.result.stageSummary.alignment.passed, 0);
  assert.deepEqual(calls.slice(before).map(c => c.kind), ['ui']);
  assert.deepEqual(calls.at(-1).data.contract.queries, candidate().queries);
  assert.match(next.frame(next.view().kernel.session)[0], /Private quantity list/);
  assert.doesNotMatch(next.frame(next.view().kernel.session)[0], /Obsolete shared view/);
});

test('a verified answered candidate is retained after UI_INVALID for explicit resume', async t => {
  let ready = false;
  const reviewedWithQuestion = { ...reviewed, decisions: [question] };
  const { open, calls, kernelDir } = studio(t, ({ kind }) => {
    if (kind === 'productDraft') return draft;
    if (kind === 'productReview') return reviewedWithQuestion;
    if (kind === 'contract') return { contract: candidate([answer]) };
    if (kind === 'expectation') return checks;
    if (kind === 'ui') return ready ? html : 'Incomplete page';
    throw new Error(`unexpected ${kind}`);
  });
  const app = open();
  const cardTurn = await app.submit(begin);
  const card = cardTurn.result.intake;
  const answered = { requestId: 'answer', intent: 'confirm-intake', intakeRequestId: 'first',
    intakeHash: card.hash, answers: [{ questionId: card.questions[0].id, text: answer }] };
  await assert.rejects(app.submit(answered), error => error.code === 'UI_INVALID' && error.attempts === 2);
  assert.equal(calls.filter(call => call.kind === 'expectation').length, 1);
  assert.equal(calls.filter(call => call.kind === 'ui').length, 2);
  assert.equal(app.view().kernel.current, undefined);
  assert.equal(app.view().kernel.canResumeView, true);
  assert.deepEqual(app.view().kernel.viewError, { code: 'UI_INVALID', attempts: 2 });
  const journal = JSON.parse(readFileSync(join(kernelDir, 'conversation.json'), 'utf8'));
  assert.equal(journal.interruptedView.error.code, 'UI_INVALID');
  assert.equal(journal.interruptedView.candidate.verification.aligned, true);
  assert.deepEqual(journal.interruptedView.input.answers, answered.answers);
  assert.equal(existsSync(join(archiveFor(kernelDir), 'ui', 'index.html')), false);
  app.close();
  const next = open(), recovered = next.view().kernel, before = calls.length;
  const { requestId, ...reply } = answered;
  assert.deepEqual(recovered.resumeInput, { ...reply, text });
  assert.equal(next.turns().length, 1);
  assert.equal(next.turns()[0].result.intake.confirmedByRequestId, undefined);
  assert.doesNotMatch(JSON.stringify(recovered), /Incomplete page|private deliberation|previousOutput|expectation-input/);
  const retry = { ...recovered.resumeInput, resumeView: true, requestId: 'retry' };
  for (const mismatch of [{ requestId: 'first' }, { intakeRequestId: 'old' }, { intakeHash: 'old' }, { text: 'different' },
    { answers: [{ questionId: 'q0', text: 'At most seven.' }] }, { answers: [] }, { intent: 'requirements' }]) {
    await assert.rejects(next.submit({ ...retry, ...mismatch }), { code: 'STALE_VIEW' });
  }
  assert.equal(calls.length, before);
  await assert.rejects(next.submit(retry), { code: 'UI_INVALID', attempts: 2 });
  assert.deepEqual(calls.slice(before).map(c => c.kind), ['ui', 'ui']);
  assert.equal(next.view().kernel.current, undefined);
  assert.equal(next.turns()[0].result.intake.confirmedByRequestId, undefined);
  next.close();
  ready = true;
  const last = open();
  const finish = { ...last.view().kernel.resumeInput, resumeView: true, requestId: 'finish' };
  const done = await last.submit(finish);
  assert.equal(done.result.resumedView, true);
  assert.equal(done.result.trialWork.calls, 1);
  assert.equal(done.result.trialWork.knownTokens, 10);
  assert.deepEqual(done.result.viewFailures.map(f => [f.requestId, f.error.code, f.trialWork.calls, f.trialWork.knownTokens]),
    [['answer', 'UI_INVALID', 4, 40], ['retry', 'UI_INVALID', 2, 20]]);
  assert.deepEqual(last.turns().map(t => t.text), [text, '']);
  assert.deepEqual(done.answers, answered.answers);
  assert.equal(done.intakeRequestId, 'first');
  assert.equal(last.turns()[0].result.intake.confirmedByRequestId, 'finish');
  assert.equal(last.view().kernel.canResumeView, undefined);
  assert.equal(last.view().kernel.current.number, 1);
  assert.deepEqual(await last.submit(finish), done);
  await assert.rejects(last.submit({ ...finish, requestId: 'spent' }), { code: 'STALE_VIEW' });
  assert.deepEqual(calls.slice(before).map(c => c.kind), ['ui', 'ui', 'ui']);
});

for (const code of ['UI_RECORD_PROJECTION', 'UI_RECORD_QUERY', 'UI_RECORD_BINDING']) {
  test('page recovery classifies ' + code + ' and preserves the actual diagnostic', async t => {
    const responses = { productDraft: draft, productReview: reviewed, contract: candidate(), expectation: checks, ui: html };
    const { open, calls, kernelDir } = studio(t, ({ kind }) => responses[kind], async () => {
      throw Object.assign(new TypeError(code), { code, diagnostic: { code, reason: 'private diagnostic' } });
    });
    const app = open(), projection = code === 'UI_RECORD_PROJECTION', attempts = projection ? 1 : 2;
    await assert.rejects(app.submit(begin), { code: 'UI_INVALID', attempts, failure: { code, reason: 'private diagnostic' } });
    assert.equal(calls.filter(c => c.kind === 'ui').length, attempts);
    const failure = join(archiveFor(kernelDir), 'ui-before-alignment', 'ui-failure-' + attempts + '.json');
    assert.equal(JSON.parse(readFileSync(failure, 'utf8')).failure.code, code);
    const { kernel } = app.view();
    assert.equal(kernel.current, undefined);
    assert.doesNotMatch(JSON.stringify(kernel), /private diagnostic/);
    if (projection) {
      assert.equal(kernel.canResumeView, undefined);
      await assert.rejects(app.submit({ ...begin, resumeView: true }), { code: 'STALE_VIEW' });
      assert.equal(calls.filter(c => c.kind === 'ui').length, 1);
    } else {
      assert.deepEqual(kernel.viewError, { code: 'UI_INVALID', attempts, cause: code });
      assert.equal(kernel.canResumeView, true);
    }
  });
}

test('invalid rules and recorded gaps never qualify for a redraw', async t => {
  for (const gaps of [true, false]) {
    const rules = candidate();
    if (gaps) rules.gaps = [{ sources: ['request'], text }];
    else rules.scenarios[0].steps[0].expect.id = 37;
    const responses = { productDraft: draft, productReview: reviewed, contract: rules };
    const { open, calls } = studio(t, ({ kind }) => responses[kind]);
    const app = open();
    if (gaps) assert.equal((await app.submit(begin)).status, 'blocked');
    else await assert.rejects(app.submit(begin), { code: 'CONTRACT_INVALID' });
    const before = calls.length;
    assert.equal(app.view().kernel.canResumeView, undefined);
    await assert.rejects(app.submit({ ...begin, requestId: 'later', resumeView: true }), { code: 'STALE_VIEW' });
    assert.equal(calls.length, before);
    assert.ok(!calls.some(c => ['expectation', 'ui'].includes(c.kind)));
  }
});

test('a query projection failure during redraw invalidates even a previously valid checkpoint', async t => {
  let projection = false;
  const responses = { productDraft: draft, productReview: reviewed, contract: candidate(), expectation: checks, ui: html };
  const { open, calls } = studio(t, ({ kind }) => responses[kind], async () => {
    if (projection) throw Object.assign(new TypeError(), { code: 'UI_RECORD_PROJECTION' });
    throw new TypeError('page syntax');
  });
  const app = open();
  await assert.rejects(app.submit(begin), { code: 'UI_INVALID', attempts: 2 });
  const retry = { ...app.view().kernel.resumeInput, requestId: 'retry', resumeView: true };
  projection = true;
  await assert.rejects(app.submit(retry), { code: 'UI_INVALID', attempts: 1, failure: { code: 'UI_RECORD_PROJECTION' } });
  assert.equal(open().view().kernel.canResumeView, undefined);
  await assert.rejects(app.submit(retry), { code: 'STALE_VIEW' });
  assert.equal(calls.filter(c => c.kind === 'ui').length, 3);
});

test('a selected row changed during redraw cannot become a stale preview', { timeout: 5000 }, async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  t.after(() => release.resolve(earlyHtml));
  const responses = { productDraft: draft, productReview: reviewed, contract: candidate(), expectation: checks, ui: html };
  let recovering = false;
  const { open, calls } = studio(t, ({ kind, data }) => {
    if (kind === 'contract' && data.previous) return { feedback: 'appearance' };
    if (kind === 'ui' && data.request) {
      if (!recovering) return 'incomplete';
      entered.resolve();
      return release.promise;
    }
    return responses[kind];
  });
  const app = open();
  await app.submit(begin);
  const act = (method, args) => app.action({ method, actor: 'member-1', session: app.view().kernel.session, ...args });
  assert.equal(act('command', { id: 'create', input: { qty: 4 } }).status, 'ok');
  const reference = act('select', { entity: 'item', id: 1 });
  await assert.rejects(app.submit({ text: 'Change the display', requestId: 'style', reference }), { code: 'UI_INVALID' });
  const input = app.view().kernel.resumeInput, before = calls.length;
  recovering = true;
  const pending = app.submit({ ...input, requestId: 'retry', resumeView: true });
  await Promise.race([entered.promise, pending]);
  assert.equal(act('command', { id: 'change', input: { id: 1, delta: 2 } }).status, 'ok');
  release.resolve(earlyHtml);
  await assert.rejects(pending, { code: 'STALE_VIEW' });
  assert.equal(calls.length, before + 1);
  assert.equal(app.view().kernel.canResumeView, undefined);
  assert.equal(app.view().kernel.preview, undefined);
  assert.equal(app.turns().length, 1);
  assert.equal(act('query', { id: 'own' }).rows[0].qty, 6);
});

test('disputed checks with failed revision never qualify for a redraw', async t => {
  const responses = { productDraft: draft, productReview: reviewed, contract: candidate([], { open: true }),
    expectation: checks, ui: 'Bad HTML' };
  const { open, calls } = studio(t, ({ kind, data }) => kind === 'contract' && data.failure ? {} : responses[kind]);
  const app = open();
  await assert.rejects(app.submit(begin), { code: 'UI_INVALID' });
  assert.equal(app.view().kernel.canResumeView, undefined);
  const before = calls.length;
  await assert.rejects(app.submit({ ...begin, resumeView: true }), { code: 'STALE_VIEW' });
  assert.equal(calls.length, before);
});
test('a UI transport failure drains the running expectation and preserves only the verified candidate for explicit resume', { timeout: 5000 }, async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  t.after(() => release.resolve(checks));
  let uiCalls = 0;
  const { open, calls } = studio(t, ({ kind, data }) => {
    if (kind === 'productDraft') return draft;
    if (kind === 'productReview') return reviewed;
    if (kind === 'contract') return { contract: candidate() };
    if (kind === 'expectation') return release.promise;
    if (++uiCalls > 1) return html;
    entered.resolve();
    throw new Error('simulated page interruption');
  });
  let app = open();
  const pending = app.submit(begin);
  const failed = assert.rejects(pending, { code: 'VIEW_INTERRUPTED' });
  failed.catch(() => {});
  await Promise.race([entered.promise, pending]);
  await setImmediate();
  assert.equal(app.progress('first').running, true);
  assert.equal(app.view().kernel.current, undefined);
  await assert.rejects(app.submit({ ...begin, requestId: 'while-running' }), { code: 'BUSY' });
  release.resolve(checks);
  await failed;
  assert.equal(app.progress('first').running, false);
  assert.equal(app.view().kernel.canResumeView, true);
  app.close();
  app = open();
  const next = await app.submit({ ...begin, requestId: 'retry' });
  assert.equal(next.result.resumedView, true);
  assert.equal(next.result.productDraft, draft);
  assert.equal(next.result.trialWork.calls, 1);
  assert.equal(next.result.verification.aligned, true);
  assert.deepEqual(calls.map(call => call.kind), ['productDraft', 'productReview', 'contract', 'expectation', 'ui', 'ui']);
});

test('a valid provisional page cannot publish when independent verification fails', { timeout: 5000 }, async t => {
  const retried = Promise.withResolvers(), release = Promise.withResolvers();
  t.after(() => release.resolve(html));
  const responses = { productDraft: draft, productReview: reviewed,
    contract: { contract: candidate() }, expectation: '{', ui: release.promise };
  let expectationCalls = 0;
  const { open, calls, kernelDir } = studio(t, ({ kind }) => {
    if (kind === 'expectation' && ++expectationCalls === 2) retried.resolve();
    return responses[kind];
  });
  const app = open();
  const pending = app.submit(begin);
  const failed = assert.rejects(pending, { code: 'EXPECTATION_INVALID' });
  failed.catch(() => {});
  await Promise.race([retried.promise, pending]);
  await setImmediate();
  assert.equal(app.progress('first').running, true);
  assert.equal(app.view().kernel.current, undefined);
  release.resolve(html);
  await failed;
  assert.equal(app.progress('first').running, false);
  assert.equal(calls.filter(call => call.kind === 'expectation').length, 2);
  assert.equal(calls.filter(call => call.kind === 'ui').length, 1);
  assert.equal(app.view().kernel.current, undefined);
  assert.equal(app.view().kernel.canResumeView, undefined);
  const count = calls.length;
  await assert.rejects(app.submit({ ...begin, resumeView: true }), { code: 'STALE_VIEW' });
  assert.equal(calls.length, count);
  const archive = archiveFor(kernelDir);
  assert.equal(readFileSync(join(archive, 'ui-before-alignment', 'ui', 'index.html'), 'utf8'), html);
  assert.equal(existsSync(join(archive, 'ui', 'index.html')), false);
});

const annotatedDraft = `${draft}\n? May an entry belong to a different person?\n@ Record ownership`;
const reviewedMetadata = {
  ...reviewed,
  choices: [{ n: 1, disposition: 'outside', reason: 'Delegated entry would add a separate workflow.' }],
  suggestions: ['Offer a compact list after saving.'],
};

test('verified corrections preserve local review metadata without exposing it to either model stage', async t => {
  const source = offline(t, annotatedDraft, reviewedMetadata, { contract: candidate([], { open: true }) }, checks, { contract: candidate() });
  const trace = [{ id: 'local-reference', reason: 'Excluded from the review prompt' }];
  const reviewContext = (original, notes) => {
    assert.equal(original, text);
    assert.deepEqual(notes, { concepts: ['Record ownership'] });
    return { trace, practices: [], checks: ['Check the original read boundary.'] };
  };
  const result = await generateTurn({ ...source, text, designReview: true, reviewContext });
  assert.equal(result.verification.aligned, true);
  assert.equal(result.contract.queries[0].where === true, false);
  assert.deepEqual(result.understanding, { facts: [text], inferences: [], suggestions: ['Offer a compact list after saving.'],
    concepts: ['Record ownership'], choices: [{ text: 'May an entry belong to a different person?', disposition: 'outside',
      reason: 'Delegated entry would add a separate workflow.' }] });
  assert.deepEqual(result.knowledge, trace);
  const intake = JSON.parse(readFileSync(join(source.dir, 'intake.json'), 'utf8'));
  assert.deepEqual(intake.knowledge, trace);
  assert.deepEqual(source.calls[1].data, { text, draft: annotatedDraft, open: [{ n: 1, text: 'May an entry belong to a different person?' }],
    practices: [], checks: ['Check the original read boundary.'] });
  assert.deepEqual(source.calls.slice(2).map(({ stage, retry }) => [stage, retry]), [['contract', 0], ['expectation', 0], ['contract', 1]]);
  assert.doesNotMatch(JSON.stringify(source.calls.slice(2)), /knowledge|understanding|local-reference|Delegated entry|compact list/u);
  assert.deepEqual(source.calls[3].data.sources, [{ id: 's1', text }]);
});

test('an old review recording with no annotations or review trace gains no metadata', async t => {
  const source = offline(t, draft, reviewed, { contract: candidate() }, checks);
  const result = await generateTurn({ ...source, text, designReview: true });
  assert.deepEqual(source.calls[1].data, { text, draft });
  assert.equal(Object.hasOwn(result, 'understanding'), false);
  assert.equal(Object.hasOwn(result, 'knowledge'), false);
});

test('Studio restores the exact review metadata with an interrupted page after restart', async t => {
  const responses = { productDraft: annotatedDraft, productReview: reviewedMetadata,
    contract: { contract: candidate() }, expectation: checks, ui: html };
  let failed = false;
  const { open, calls, kernelDir } = studio(t, ({ kind }) => {
    if (kind === 'ui' && !failed) {
      failed = true;
      throw new Error('simulated page interruption');
    }
    return responses[kind];
  });
  let app = open();
  await assert.rejects(app.submit(begin), { code: 'VIEW_INTERRUPTED' });
  const recorded = JSON.parse(readFileSync(join(archiveFor(kernelDir), 'intake.json'), 'utf8'));
  const journal = JSON.parse(readFileSync(join(kernelDir, 'conversation.json'), 'utf8'));
  assert.deepEqual(recorded.understanding.facts, [text]);
  assert.ok(Array.isArray(recorded.knowledge));
  assert.deepEqual(journal.interruptedView.candidate.understanding, recorded.understanding);
  assert.deepEqual(journal.interruptedView.candidate.knowledge, recorded.knowledge);
  app.close();
  app = open();
  const result = await app.submit({ ...begin, requestId: 'retry' });
  assert.equal(result.status, 'prototype');
  assert.equal(result.result.resumedView, true);
  assert.deepEqual(result.result.understanding, recorded.understanding);
  assert.deepEqual(result.result.knowledge, recorded.knowledge);
  assert.equal(calls.filter(({ kind }) => kind === 'productReview').length, 1);
  assert.equal(calls.at(-1).kind, 'ui');
  assert.equal(Object.hasOwn(calls.at(-1).data, 'knowledge'), false);
  assert.equal(Object.hasOwn(calls.at(-1).data, 'understanding'), false);
});

test('review requires every alternative to respect explicit constraints without filler functionality', async t => {
  const source = offline(t, draft, { ...reviewed, decisions: [question] });
  await generateCandidate({ ...source, text, designReview: true });
  assert.match(source.calls[1].prompt, /逐一核对所有选项[^。]*已明确的硬性业务条件[^。]*不能[^。]*放宽/u);
  assert.match(source.calls[1].prompt, /不要为凑数[^。]*外围功能/u);
});

const pageDirection = { focus: 'My quantities', action: 'Add a quantity', result: 'See the updated total', tone: 'Compact and quiet' };
const pageEvidence = { focus: pageDirection.focus, action: pageDirection.action, feedback: pageDirection.result, mood: pageDirection.tone };
const pageDesign = direction => ({ goal: 'Track quantities', layout: 'Amount form above the list', visual: 'Aligned numeric values',
  tasks: [{ role: 'member', task: 'Manage quantities', commands: ['create'], queries: ['own'] }],
  flow: [{ role: 'member', step: 'Add an entry', command: 'create' }, { role: 'member', step: 'Read the list', query: 'own' }], direction });

function viewport(width, height, issues = []) {
  return { width, height, mode: 'embedded', observations: {
    documentWidth: width, scrollWidth: width, horizontalOverflowPx: 0, controlsChecked: 3,
    pointerControlsChecked: 2, scrollRegions: [],
  }, issues };
}

test('a generated page records the visual direction and only verifiable viewport findings', async t => {
  const source = offline(t, html);
  const limitation = '760×720 达到检查数量上限，结果仅包含部分元素或问题。';
  const unavailable = '1280×800 未能完成布局测量。';
  const issue = { code: 'control-clipped', recommendation: '让控件随宽度换行。', location: 'private row contents' };
  const { visualReview } = await generateUi({ ...source, contract: candidate(), design: pageDesign(pageDirection),
    inspect: async () => ({ controls: [], display: { limitations: [limitation, unavailable], viewports: [
      viewport(1440, 900), viewport(480, 720, [issue, issue]), viewport(760, 720),
      { ...viewport(1280, 800), observations: null }, { ...viewport(1100, 800), observations: {} },
    ] } }),
  });
  const { direction } = source.calls[0].data;
  assert.deepEqual(direction.business, pageDirection);
  const { direction: omit, ...briefOnly } = pageDesign(pageDirection);
  assert.deepEqual(source.calls[0].data.design, briefOnly);
  assert.ok(direction.checks.length > 0);
  const initialPractice = direction.practices.find(({ id }) => id === 'first-entry');
  assert.ok(initialPractice);
  const { practices, ...summary } = visualReview;
  assert.ok(practices.includes(initialPractice.use ?? initialPractice.apply));
  assert.ok(practices.every(value => typeof value === 'string'));
  assert.deepEqual(summary, { ...pageEvidence, sizes: [
    { width: 1440, height: 900, issues: [] },
    { width: 480, height: 720, issues: ['control-clipped · 让控件随宽度换行。'] },
  ], limitations: [limitation, unavailable] });
  assert.doesNotMatch(JSON.stringify(visualReview), /private row contents/u);
});

test('a direction-only design appears exactly once on the UI request, including retries', async t => {
  const source = offline(t, 'invalid', html);
  const design = { direction: pageDirection };
  const labels = { roles: { member: 'Person' } };
  await generateUi({ ...source, contract: candidate(), design, labels, inspect: async () => ({ controls: [] }) });
  assert.equal(source.calls.length, 2);
  for (const { data } of source.calls) {
    assert.equal(Object.hasOwn(data, 'design'), false);
    assert.deepEqual(data.direction.business, pageDirection);
    assert.deepEqual(data.labels, labels);
  }
  assert.deepEqual(design, { direction: pageDirection });
});

test('a complete design replaces a duplicate brief, while incomplete designs keep the brief fallback', async t => {
  const cases = [
    { name: 'complete', design: pageDesign(pageDirection), includeBrief: false },
    { name: 'complete-without-sources', contract: { ...candidate(), sources: [] }, design: pageDesign(pageDirection), includeBrief: true },
    { name: 'missing', design: undefined, includeBrief: true },
    { name: 'invalid', design: { ...pageDesign(pageDirection), flow: [] }, includeBrief: true },
    { name: 'direction-only', design: { direction: pageDirection }, includeBrief: true },
  ];
  for (const item of cases) {
    const source = offline(t, html);
    await generateUi({ ...source, contract: item.contract ?? candidate(), design: item.design, brief,
      inspect: async () => ({ controls: [] }) });
    const call = source.calls[0];
    assert.equal(Object.hasOwn(call.data, 'brief'), item.includeBrief, item.name);
    assert.equal(call.prompt.includes('brief 仅为首轮模型建议'), item.includeBrief, item.name);
    assert.ok(Array.isArray(call.data.contract.sources), item.name);
  }
});

test('reusing a page attaches only measurements from the new inspection', async t => {
  const { dir } = offline(t);
  const contract = candidate();
  const previous = { contract, html, visualReview: { focus: 'Earlier focus', sizes: [{ width: 111, height: 222, issues: [] }] } };
  const result = await generateUi({ contract, design: pageDesign(pageDirection), previous, dir,
    ask: () => assert.fail('page reuse must not request a new design'),
    inspect: async (_contract, source) => {
      assert.equal(source, html);
      return { controls: [], display: { viewports: [viewport(480, 720)] } };
    },
  });
  assert.equal(result.attempts, 0);
  assert.deepEqual(result.visualReview, { sizes: [{ width: 480, height: 720, issues: [] }] });
});

test('an incomplete viewport report keeps its limits and does not retry valid HTML', async t => {
  const source = offline(t, html);
  const limitation = '未提供完整的桌面测量。';
  const result = await generateUi({ ...source, contract: candidate(),
    inspect: async () => ({ controls: [], display: { viewports: {}, limitations: [limitation] } }),
  });
  assert.equal(result.attempts, 1);
  assert.deepEqual(result.visualReview.limitations, [limitation]);
  assert.equal(Object.hasOwn(result.visualReview, 'sizes'), false);
});

test('Studio persists the direction and inspection only for the final page after contract alignment', async t => {
  const finalDir = { ...pageDirection, focus: 'Private quantities' };
  const provisionalDir = { ...pageDirection, focus: 'Shared quantities' };
  const { open, calls } = studio(t, ({ kind, data }) => {
    if (kind === 'productDraft') return draft;
    if (kind === 'productReview') return reviewed;
    if (kind === 'expectation') return checks;
    if (kind === 'contract') return { contract: candidate([], { open: !data.failure }), design: pageDesign(data.failure ? finalDir : provisionalDir) };
    return data.contract.queries[0].where === true ? earlyHtml : html;
  }, async (_contract, page) => ({ controls: [], display: { viewports: [viewport(page === earlyHtml ? 760 : 480, 720)] } }));
  let app = open();
  const turn = await app.submit(begin);
  assert.equal(turn.status, 'prototype');
  assert.deepEqual(calls.filter(({ kind }) => kind === 'ui').map(({ data }) => data.direction.business.focus), ['Shared quantities', 'Private quantities']);
  assert.ok(calls.filter(({ kind }) => kind === 'contract' || kind === 'expectation').every(({ data }) => !Object.hasOwn(data, 'direction')));
  assert.equal(turn.result.visualReview.focus, 'Private quantities');
  assert.deepEqual(turn.result.visualReview.sizes, [{ width: 480, height: 720, issues: [] }]);
  app.close();
  app = open();
  assert.deepEqual(app.turns()[0].result.visualReview, turn.result.visualReview);
});

const changeChecks = { scenarios: [{ id: 'privateRead', sources: ['s1'], steps: [
  { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  { actor: alice, command: 'change', input: { id: 1, delta: 1 }, expect: { status: 'ok', id: 1 } },
  { actor: alice, query: 'own', expect: { status: 'ok', rows: [{
    _id: 1, _rev: 2, _createdAt: '2026-01-01T00:00:00.000Z', _createdBy: 'a', qty: 4, active: true,
  }] } },
  { actor: bob, command: 'change', input: { id: 1, delta: 1 }, expect: { status: 'denied', code: 'TARGET', ruleId: 'change' } },
] }] };
const mismatchedChecks = structuredClone(changeChecks);
mismatchedChecks.scenarios[0].steps[0].expect.id = 2;

function revisedScenarios(contract) {
  const revised = structuredClone(contract);
  revised.scenarios[0].steps[0].input.qty = 7;
  return revised;
}

test('expectation-only alignment reuses a verified provisional page when the UI-facing contract is unchanged', async t => {
  const base = candidate();
  const revised = revisedScenarios(base);
  const { open, calls, kernelDir } = studio(t, ({ kind, data }) => {
    if (kind === 'productDraft') return draft;
    if (kind === 'productReview') return reviewed;
    if (kind === 'expectation') return mismatchedChecks;
    if (kind === 'contract') return { contract: data.failure ? revised : base };
    return html;
  }, async () => ({ controls: ['Add quantity'] }));
  const app = open();
  const turn = await app.submit(begin);
  assert.equal(turn.status, 'prototype');
  assert.equal(turn.result.verification.aligned, false);
  const archive = archiveFor(kernelDir);
  const read = name => JSON.parse(readFileSync(join(archive, name), 'utf8'));
  assert.deepEqual(read('contract-before-alignment.json'), base);
  assert.deepEqual(read('contract.json'), revised);
  for (const file of ['comparison-1.json', 'comparison.json']) {
    const { disagreements } = read(file);
    assert.equal(disagreements.length, 1);
    assert.deepEqual(disagreements[0].expected, { status: 'ok', id: 2 });
    assert.deepEqual(disagreements[0].actual, { status: 'ok', id: 1 });
  }
  assert.equal(calls.filter(({ kind }) => kind === 'ui').length, 1);
  assert.equal(readFileSync(join(archive, 'ui', 'index.html'), 'utf8'), html);
  assert.deepEqual(read('ui-check.json').controls, ['Add quantity']);
});

test('alignment that changes the UI-facing design still requests a new page', async t => {
  const base = candidate();
  const revised = { contract: revisedScenarios(base), design: pageDesign({ ...pageDirection, focus: 'Changed quantities' }) };
  const { open, calls } = studio(t, ({ kind, data }) => {
    if (kind === 'productDraft') return draft;
    if (kind === 'productReview') return reviewed;
    if (kind === 'expectation') return mismatchedChecks;
    if (kind === 'contract') return data.failure ? revised : { contract: base, design: pageDesign(pageDirection) };
    return data.direction.business.focus === pageDirection.focus ? earlyHtml : html;
  });
  const app = open();
  const turn = await app.submit(begin);
  assert.equal(turn.status, 'prototype');
  assert.deepEqual(calls.filter(({ kind }) => kind === 'ui').map(({ data }) => data.direction.business.focus),
    [pageDirection.focus, 'Changed quantities']);
  assert.match(app.frame(app.view().kernel.session)[0], /Private quantity list/);
});

test('a newly usable command replaces the checked page that omits its operation', async t => {
  const base = candidate();
  const blocked = structuredClone(base);
  blocked.commands[1].guard = ['eq', ['input', 'delta'], 0];
  const finalHtml = '<html><body><button data-aisep-command="change">Change quantity</button></body></html>';
  const { open, calls } = studio(t, ({ kind, data }) => {
    if (kind === 'productDraft') return draft;
    if (kind === 'productReview') return reviewed;
    if (kind === 'expectation') return changeChecks;
    if (kind === 'contract') return { contract: data.failure ? base : blocked };
    return data.contract.commands[1].guard[0] === 'eq' ? html : finalHtml;
  });
  const app = open();
  const turn = await app.submit(begin);
  assert.equal(turn.result.verification.aligned, true);
  assert.equal(calls.filter(({ kind }) => kind === 'ui').length, 2);
  assert.match(app.frame(app.view().kernel.session)[0], /data-aisep-command="change"/);
});

test('a failed provisional page cannot be reused after expectation-only alignment', async t => {
  const base = candidate();
  const revised = revisedScenarios(base);
  let inspections = 0;
  const { open, calls, kernelDir } = studio(t, ({ kind, data }) => {
    if (kind === 'productDraft') return draft;
    if (kind === 'productReview') return reviewed;
    if (kind === 'expectation') return mismatchedChecks;
    if (kind === 'contract') return { contract: data.failure ? revised : base };
    return html;
  }, async () => {
    if (++inspections <= 2) throw Object.assign(new Error('Unbound record'), { diagnostic: { code: 'UI_RECORD_BINDING' } });
    return { controls: [] };
  });
  const app = open();
  await assert.rejects(app.submit(begin), { code: 'UI_INVALID', attempts: 2 });
  assert.equal(calls.filter(({ kind }) => kind === 'ui').length, 2);
  assert.equal(app.view().kernel.current, undefined);
  assert.equal(existsSync(join(archiveFor(kernelDir), 'ui', 'index.html')), false);
});
