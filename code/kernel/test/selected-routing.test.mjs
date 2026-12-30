import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { previewBasis } from '../../server/core/kernel-preview.mjs';
import { assembleGuidancePack } from '../../server/knowledge/guidance-pack.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { createApp } from '../../server/index.mjs';
import { readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { generateCandidate, generateTurn } from '../gen/pipeline.mjs';
import { startTrial, version } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { assessTurnStrategy } from '../gen/thinking-mode.mjs';
import { splitTurn } from '../gen/route-turn.mjs';
import { createCoordLedger } from '../gen/coord-ledger.mjs';
import { deriveFallbackPresentation } from '../dsl/index.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { example } from './example.mjs';
import { tempFile } from './database.mjs';

for (const text of ['这个最少 2', '把它改成蓝色，同时这个最少 2']) {
  test(`a selected control does not discard a business change: ${text}`, async t => {
    const contract = example();
    contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
      { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
    ] }];
    const presentation = deriveFallbackPresentation(contract, {});
    const previous = { contract, presentation, html: renderPresentationHtml({ contract, presentation }), extern: {} };
    const selectedTarget = { target: 'change::delta', viewId: 'item' };
    const calls = [];
    const result = await generateCandidate({
      text, previous, selectedTarget, conversation: true, orchestration: {},
      historyScope: { existingRecords: 0, source: 'sqlite' },
      dir: dirname(tempFile(t)),
      async ask(stage, prompt, data) {
        calls.push({ stage, data });
        return JSON.stringify({ ruleEdits: [{ at: ['commands', 'change', 'guard', 2], from: 0, to: 1 }] });
      },
    });
    assert.equal(result.presentationOnly, undefined);
    assert.equal(result.contract.commands.find(command => command.id === 'change').guard[2], 1);
    assert.equal(calls[0].stage, 'contract');
    assert.deepEqual(calls[0].data.selectedTarget, selectedTarget);
  });
}

test('the scope seen by business drafting includes the selected target and actual answer', async t => {
  const contract = example();
  const presentation = deriveFallbackPresentation(contract, {});
  let button;
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.command === 'change') button = node.id;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  presentation.views.forEach(view => visit(view.root));
  assert.ok(button);
  const selectedTarget = { target: `${button}::button` };
  let scope;
  await assert.rejects(generateCandidate({
    text: '让这个最少两件', previous: { contract, presentation }, selectedTarget,
    resume: { decisions: [{ text: '适用哪种数量？', options: ['数量', '其他'], reason: '适用范围不同' }],
      replies: ['修改 item 的数量下限'], answer: '修改 item 的数量下限' },
    orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage, _prompt, data) {
      assert.equal(stage, 'contract');
      scope = data.impactScope;
      throw Object.assign(new Error('observed scope'), { code: 'OBSERVED' });
    },
  }), { code: 'OBSERVED' });
  assert.ok(scope?.basis.some(item => item.kind === 'selected-target' && item.target === selectedTarget.target));
  assert.ok(scope.inScopeEntities.includes('item'));
});

test('unknown trial history remains unknown to the routing decision', () => {
  const decision = assessTurnStrategy({
    text: '调整数量上限', previous: { contract: example() },
    historyScope: { existingRecords: 'unknown', totalRecords: null, source: 'unknown' },
  });
  assert.equal(decision.signals.existingRecordCount, null);
});

test('unrelated trial records do not become affected in-flight records', () => {
  const decision = assessTurnStrategy({
    text: '调整数量上限', previous: { contract: example() },
    historyScope: { existingRecords: 14, totalRecords: 14, entityCounts: { item: 0, other: 14 }, source: 'sqlite' },
  });
  assert.equal(decision.signals.existingRecordCount, 14);
  assert.equal(decision.triggerGrillMe, false);
  assert.ok(decision.reasons.every(reason => !reason.includes('在途记录')));
});

test('an unrelated outstanding failure does not add a triage call to an ordinary change', async t => {
  const stages = [];
  await assert.rejects(generateCandidate({
    text: '把数量上限调整为 2', previous: { contract: example() }, conversation: true,
    orchestration: {}, enablePreTriage: true, priorFailure: { count: 1, code: 'UNVERIFIED_CHANGE' },
    dir: dirname(tempFile(t)),
    async ask(stage) {
      stages.push(stage);
      throw Object.assign(new Error('observed next stage'), { code: 'OBSERVED' });
    },
  }), { code: 'OBSERVED' });
  assert.deepEqual(stages, ['contract']);
});

test('guidance retrieval uses this turn and its real answers only across clarification and plan review', async t => {
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'conversation.json'), JSON.stringify({ turns: [
    { requestId: 'old-version', text: 'POISONED_OLD_VERSION', status: 'answered', result: {} },
    { requestId: 'discarded', text: 'POISONED_DISCARDED', status: 'note', result: { preview: {} } },
  ] }));
  const text = '帮我做一个多角色多模块系统，看着办';
  const answer = 'Schedule telescope observation time slots for each instrument.';
  const trial = createKernelTrial(project, { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: true } },
    modelClient: { async chat(turns) {
      const prompt = turns[0].content;
      const content = prompt.includes('grill-me')
        ? { brief: '新系统', decisions: [{ text: 'POISONED_QUESTION 何时生效？', options: ['POISONED_OPTION', '以后'], reason: '结果不同' }] }
        : { title: '变更方案', summary: '以后生效', modules: [], risks: [], steps: [] };
      return { content: JSON.stringify(content), usage: { total_tokens: 9 } };
    } },
  });
  t.after(() => trial.close());
  const cardTurn = await trial.submit({ requestId: 'guidance-card', text, session: trial.view().kernel.session });
  const card = cardTurn.result.intake;
  const planned = await trial.submit({ requestId: 'guidance-answer', intent: 'confirm-intake', intakeRequestId: card.requestId,
    intakeHash: card.hash, answers: [{ questionId: card.questions[0].id, text: answer }], session: trial.view().kernel.session });
  assert.equal(planned.status, 'plan_pending');
  const pack = JSON.parse(readFileSync(join(root, 'guidance-pack.json'), 'utf8'));
  const expected = assembleGuidancePack({ text, turns: [{ text, answers: [{ text: answer }] }] });
  assert.equal(pack.sources.retrievalTextHash, expected.sources.retrievalTextHash);
  assert.ok(pack.layers.L2.matchedPractices.some(practice => practice.id === 'interval-policy'));
  assert.doesNotMatch(JSON.stringify(pack.slices), /POISONED_(?:QUESTION|OPTION|OLD_VERSION|DISCARDED)/u);
});

test('successive clarification cards keep the original request and both user answers', async t => {
  const project = dirname(tempFile(t));
  const text = '帮我做一个多角色多模块系统，看着办';
  const replies = ['只允许本人修改', '以后生效'];
  const planInputs = [];
  const trial = createKernelTrial(project, { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: true } },
    modelClient: { async chat(turns) {
      const prompt = turns[0].content;
      const input = JSON.parse(turns.at(-1).content);
      let content;
      if (prompt.includes('grill-me')) {
        content = { brief: '新系统', decisions: [{ text: '谁能修改？', options: ['本人', '所有人'], reason: '权限范围不同' }] };
      } else {
        planInputs.push(input);
        content = { title: '方案', summary: '按实答执行', modules: [], risks: [], steps: [],
          ...(planInputs.length === 1 && { decisions: [{ text: '何时生效？', options: ['现在', '以后'], reason: '影响范围不同' }] }) };
      }
      return { content: JSON.stringify(content), usage: { total_tokens: 7 } };
    } },
  });
  t.after(() => trial.close());
  const first = await trial.submit({ requestId: 'first-card', text, session: trial.view().kernel.session });
  const answerCard = async (id, card, answer) => trial.submit({ requestId: id, intent: 'confirm-intake',
    intakeRequestId: card.requestId, intakeHash: card.hash, answers: [{ questionId: card.questions[0].id, text: answer }],
    session: trial.view().kernel.session });
  const second = await answerCard('first-answer', first.result.intake, replies[0]);
  assert.equal(second.status, 'clarification');
  const third = await answerCard('second-answer', second.result.intake, replies[1]);
  assert.equal(third.status, 'plan_pending');
  assert.equal(planInputs.at(-1).text, text);
  assert.deepEqual(planInputs.at(-1).priorAnswers, [{ text: replies[0] }]);
  assert.equal(planInputs.at(-1).answer, replies[1]);
  const pack = JSON.parse(readFileSync(join(project, 'kernel', 'guidance-pack.json'), 'utf8'));
  const expected = assembleGuidancePack({ text, turns: [{ text, answers: replies.map(reply => ({ text: reply })) }] });
  assert.equal(pack.sources.retrievalTextHash, expected.sources.retrievalTextHash);
});

test('guidance completion retains the submitted answer when a prototype is created', async t => {
  const project = dirname(tempFile(t));
  const text = 'Track item quantities.';
  const answer = 'Schedule telescope observation time slots for each instrument.';
  const contract = example();
  contract.sources = [{ id: 'request', text }, { id: 'answer', text: answer }];
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const trial = createKernelTrial(project, { orchestration: false, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    modelClient: { async chat(turns) {
      const input = JSON.parse(turns.at(-1).content);
      let content;
      if (input.sources) content = { actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } }, scenarios: [
        { id: 's1', sources: ['s1'], steps: [
          { actor: 'v', command: 'create', input: { qty: 1 }, expect: { reject: 'ROLE' } },
          { actor: 'a', command: 'create', input: { qty: 1 }, expect: { id: 1 } },
          { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 1 }] } },
        ] },
      ] };
      else if (input.answer) content = { contract };
      else if (input.basePresentation) content = {};
      else content = { decisions: [{ text: 'What else?', options: ['First', 'Second'], reason: 'Different outcomes' }] };
      return { content: JSON.stringify(content), usage: { total_tokens: 7 } };
    } },
  });
  t.after(() => trial.close());
  const first = await trial.submit({ requestId: 'new-card', text, session: trial.view().kernel.session });
  const card = first.result.intake;
  const finished = await trial.submit({ requestId: 'new-answer', intent: 'confirm-intake', intakeRequestId: card.requestId,
    intakeHash: card.hash, answers: [{ questionId: card.questions[0].id, text: answer }], session: trial.view().kernel.session });
  assert.equal(finished.status, 'prototype');
  const pack = JSON.parse(readFileSync(join(project, 'kernel', 'guidance-pack.json'), 'utf8'));
  const expected = assembleGuidancePack({ text, turns: [{ text, answers: [{ text: answer }] }] });
  assert.equal(pack.sources.retrievalTextHash, expected.sources.retrievalTextHash);
  assert.ok(pack.layers.L2.matchedPractices.some(practice => practice.id === 'interval-policy'));
});

test('review outcomes reach a no-question contract request as model interpretation', async t => {
  const text = '提交记录后更新当月累计时长。';
  const outcome = { quote: text, kind: 'cumulative', effect: '更新累计时长', when: '提交后' };
  let request;
  await assert.rejects(generateCandidate({
    text, intake: true, designReview: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage, prompt, data) {
      if (stage === 'productDraft') return JSON.stringify({ designDraft: '记录时长。\n@ 时长' });
      if (stage === 'productReview') return JSON.stringify({ brief: '提交时记录时长。', decisions: [], choices: [], outcomes: [outcome] });
      assert.equal(stage, 'contract');
      request = { prompt, data };
      throw Object.assign(new Error('observed contract request'), { code: 'OBSERVED' });
    },
  }), { code: 'OBSERVED' });
  assert.deepEqual(request.data.outcomes, [{ ...outcome, basis: 'model-interpretation' }]);
  assert.equal(request.data.text, text);
  assert.equal(request.data.answer, undefined);
  assert.match(request.prompt, /outcomes.*模型.*解释/u);
  assert.match(request.prompt, /不能.*原话.*实答/u);
  assert.match(request.prompt, /独立.*预期/u);
});

test('only the current reviewed outcomes survive a validated clarification into contract drafting', async t => {
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'conversation.json'), JSON.stringify({ turns: [{
    requestId: 'old-unrelated', text: 'Old work.', status: 'answered',
    result: { understanding: { outcomes: [{ quote: 'Old work.', basis: 'model-interpretation', kind: 'other', effect: 'STALE_OUTCOME' }] } },
  }] }));
  const text = '提交记录后更新当月累计时长。';
  const outcome = { quote: text, kind: 'cumulative', effect: '更新累计时长', when: '提交后' };
  const answer = '只对本人可见。';
  let request;
  const tasks = [];
  const trial = createKernelTrial(project, { orchestration: true, designReview: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    modelClient: { async chat(turns) {
      const prompt = turns[0].content;
      const data = JSON.parse(turns.at(-1).content);
      if (data.text === text && Object.keys(data).length === 1) {
        tasks.push('draft');
        return { content: JSON.stringify({ designDraft: '记录时长。\n@ 时长' }), usage: { total_tokens: 7 } };
      }
      if (data.text === text && typeof data.draft === 'string') {
        tasks.push('review');
        return { content: JSON.stringify({
          brief: '提交时记录时长。', decisions: [{ text: '谁可以查看？', options: ['本人', '所有人'], reason: '查看范围不同' }],
          choices: [], outcomes: [outcome],
        }), usage: { total_tokens: 7 } };
      }
      tasks.push('contract');
      request = { prompt, data };
      throw Object.assign(new Error('observed contract request'), { code: 'OBSERVED' });
    } },
  });
  t.after(() => trial.close());
  const first = await trial.submit({ requestId: 'outcome-card', text, session: trial.view().kernel.session });
  assert.equal(first.status, 'clarification');
  const card = first.result.intake;
  await assert.rejects(trial.submit({ requestId: 'outcome-answer', intent: 'confirm-intake',
    intakeRequestId: card.requestId, intakeHash: card.hash,
    answers: [{ questionId: card.questions[0].id, text: answer }], session: trial.view().kernel.session }), { code: 'MODEL_ERROR' });
  assert.deepEqual(tasks, ['draft', 'review', 'contract']);
  assert.deepEqual(request.data.outcomes, [{ ...outcome, basis: 'model-interpretation' }]);
  assert.equal(request.data.text, text);
  assert.equal(request.data.answer, answer);
  assert.equal(request.data.decisions[0].answer, answer);
  assert.doesNotMatch(JSON.stringify(request.data), /STALE_OUTCOME/u);
  assert.match(request.prompt, /outcomes.*模型.*解释/u);
});

test('review outcomes do not become independent expectation input', async t => {
  const project = dirname(tempFile(t));
  const text = '提交记录后更新当月累计时长。';
  const outcome = { quote: text, kind: 'cumulative', effect: 'MODEL_INTERPRETATION_ONLY', when: '提交后' };
  const contract = example();
  contract.sources = [{ id: 'request', text }];
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  let authorInput, verifierInput;
  const trial = createKernelTrial(project, { orchestration: false, designReview: true, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    modelClient: { async chat(turns) {
      const prompt = turns[0].content;
      const data = JSON.parse(turns.at(-1).content);
      let content;
      if (prompt.includes('你是负责把一句话')) content = '记录时长。\n@ 时长';
      else if (prompt.includes('outcomes 数组')) content = JSON.stringify({
        brief: '提交时记录时长。', decisions: [], choices: [], outcomes: [outcome],
      });
      else if (data.sources) {
        verifierInput = data;
        content = JSON.stringify({ actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } }, scenarios: [
          { id: 's1', sources: ['s1'], steps: [
            { actor: 'v', command: 'create', input: { qty: 1 }, expect: { reject: 'ROLE' } },
            { actor: 'a', command: 'create', input: { qty: 1 }, expect: { id: 1 } },
            { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 1 }] } },
          ] },
        ] });
      } else if (data.basePresentation) content = '{}';
      else { authorInput = data; content = JSON.stringify({ contract }); }
      return { content, usage: { total_tokens: 7 } };
    } },
  });
  t.after(() => trial.close());
  const result = await trial.submit({ requestId: 'outcome-independent', text, session: trial.view().kernel.session });
  assert.equal(result.status, 'prototype');
  assert.equal(authorInput.outcomes[0].basis, 'model-interpretation');
  assert.ok(verifierInput);
  assert.doesNotMatch(JSON.stringify(verifierInput), /MODEL_INTERPRETATION_ONLY/u);
  assert.equal(Object.hasOwn(verifierInput, 'outcomes'), false);
});

test('a staged cold-start contract request receives the same scoped model outcomes', async t => {
  const quote = '提交记录后更新当月累计时长。';
  const text = [quote, ...['alpha', 'bravo', 'charlie', 'delta', 'echoo', 'foxtrot']
    .map((id, index) => `${index + 1}）对象 ${index + 1}（${id}）：记录名称及其关联信息，保留原有输入与可见结果。`)].join('\n');
  const outcome = { quote, kind: 'cumulative', effect: '更新累计时长', when: '提交后' };
  let request;
  await assert.rejects(generateCandidate({
    text, intake: true, designReview: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage, prompt, data) {
      if (stage === 'productDraft') return JSON.stringify({ designDraft: '记录时长。\n@ 时长' });
      if (stage === 'productReview') return JSON.stringify({ brief: '提交时记录时长。', decisions: [], choices: [], outcomes: [outcome] });
      assert.equal(stage, 'contract');
      request = { prompt, data };
      throw Object.assign(new Error('observed staged request'), { code: 'OBSERVED' });
    },
  }), { code: 'OBSERVED' });
  assert.match(request.prompt, /波次/u);
  assert.deepEqual(request.data.outcomes, [{ ...outcome, basis: 'model-interpretation' }]);
  assert.match(request.prompt, /outcomes.*模型.*解释/u);
});

test('a resumed outcome with a quote from another request is rejected before drafting', async t => {
  let calls = 0;
  const resume = { decisions: [{ text: '谁可以查看？', options: ['本人', '所有人'], reason: '查看范围不同' }],
    replies: ['本人'], answer: '本人', outcomes: [
      { quote: '另一轮的原话。', basis: 'model-interpretation', kind: 'other', effect: '错误的解释' },
    ] };
  await assert.rejects(generateCandidate({ text: '提交后计算结果。', resume, orchestration: {},
    dir: dirname(tempFile(t)), async ask() { calls++; throw new Error('unexpected'); },
  }), { code: 'OUTCOME_REVIEW_INVALID' });
  assert.equal(calls, 0);
});

test('answering a question is not approval of a high-impact plan', () => {
  const decision = assessTurnStrategy({
    text: '新增实体', previous: { contract: example() }, enablePlanGate: true,
    resume: { decisions: [{ text: '何时生效？', options: ['现在', '以后'] }], replies: ['以后'], answer: '以后' },
  });
  assert.equal(decision.triggerPlanGate, true);
});

test('a plan proposed after clarification receives the actual answer and still waits for approval', async t => {
  const text = '新增实体';
  const resume = { decisions: [{ text: '何时生效？', options: ['现在', '以后'], reason: '生效范围不同' }], replies: ['以后'], answer: '以后' };
  let planInput;
  const result = await generateCandidate({
    text, resume, previous: { contract: example() }, enablePlanGate: true,
    orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage, _prompt, data) {
      assert.equal(stage, 'productReview');
      planInput = data;
      return JSON.stringify({ title: '变更方案', summary: '以后生效', modules: [], risks: [], steps: [] });
    },
  });
  assert.ok(result.planProposal);
  assert.equal(planInput.answer, '以后');
  assert.equal(planInput.decisions[0].answer, '以后');
  assert.equal(result.contract, undefined);
});

test('selected business change renders bindings from the new contract', async t => {
  const old = example();
  old.queries[0].fields = ['_id', 'qty'];
  old.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const presentation = deriveFallbackPresentation(old, {});
  const previous = { contract: old, presentation, html: renderPresentationHtml({ contract: old, presentation }), extern: {} };
  const contract = structuredClone(old);
  contract.sources.push({ id: 'change_request', text: '这个可以归零，并显示历史列表' });
  contract.commands.push({ ...structuredClone(contract.commands[1]), id: 'clear', input: [{ id: 'id', type: 'integer', required: true }],
    guard: true, effects: [{ op: 'update', entity: 'item', set: { qty: 0 } }], ensures: [] });
  contract.queries.push({ ...structuredClone(contract.queries[0]), id: 'history' });
  const stages = [];
  const result = await generateTurn({
    text: '这个可以归零，并显示历史列表', previous, selectedTarget: { target: 'btn_own_change::button', viewId: 'view_item' },
    native: true, conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage, _prompt, data) {
      stages.push({ stage, data });
      if (stage === 'contract') return JSON.stringify({ contract });
      if (stage === 'expectation' && Object.keys(data).length === 1 && Array.isArray(data.sources)) {
        const source = data.sources.find(item => item.text.includes('这个可以归零'));
        assert.ok(source);
        return JSON.stringify({ obligations:[{ sources:[{ id:source.id, quote:'这个可以归零' }],
          outcome:'所选对象可以归零' }, { sources:[{ id:source.id, quote:'显示历史列表' }],
          outcome:'显示历史列表' }], unresolved:[] });
      }
      if (stage === 'expectation') return JSON.stringify({ actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } }, scenarios: [
        { id: 's1', sources: ['s1'], steps: [
          { actor: 'v', command: 'create', input: { qty: 1 }, expect: { reject: 'ROLE' } },
          { actor: 'a', command: 'create', input: { qty: 1 }, expect: { id: 1 } },
          { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 1 }] } },
        ] },
      ] });
      if (stage === 'ui') return JSON.stringify({});
      throw new Error(`Unexpected stage: ${stage}`);
    },
  });
  assert.ok(result.page, result.pageError?.message);
  const page = JSON.stringify(result.page.presentation);
  assert.match(page, /"command":"clear"/u);
  assert.match(page, /"query":"history"/u);
  assert.notEqual(result.page.mode, 'patch');
});

test('an approved saved plan resumes the actual answers and selected reference after restart', async t => {
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  const contract = example();
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const file = join(root, 'working.sqlite');
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, html: '<!doctype html><html><body><main>Trial</main></body></html>',
    verification: { aligned: true, sources: contract.sources, scenarios: contract.scenarios, passedIds: ['created'], disagreements: [] } });
  const selectedTarget = { target: 'change::delta', viewId: 'item' };
  const outcome = { quote: '新增实体', basis: 'model-interpretation', kind: 'other', effect: '新增一个对象' };
  const resume = { decisions: [{ text: '何时生效？', options: ['现在', '以后'], reason: '生效范围不同' }],
    priorReplies: ['仅本人可修改'], replies: ['以后'], answer: '以后', outcomes: [outcome] };
  writeFileSync(join(root, 'conversation.json'), JSON.stringify({ turns: [], pendingPlan: {
    planId: 'saved-plan', requestId: 'plan-request', text: '新增实体', createdAt: '2026-12-30T00:00:00.000Z',
    planBasis: { version: 1, working: previewBasis(version(file)), preview: null, reset: null },
    proposal: { title: '变更方案', summary: '以后生效', modules: [], risks: [], steps: [] }, resume, selectedTarget,
  } }));
  let observed;
  const trial = createKernelTrial(project, { orchestration: true, runtimePolicy: { routing: { enablePreTriage: false } }, modelClient: {
    async chat(turns) { observed = JSON.parse(turns.at(-1).content); throw Object.assign(new Error('synthetic network failure'), { code: 'network' }); },
  } });
  t.after(() => trial.close());
  await assert.rejects(trial.approvePlan({ planId: 'saved-plan', session: trial.view().kernel.session }), { code: 'MODEL_ERROR' });
  assert.equal(observed.answer, '以后');
  assert.deepEqual(observed.priorAnswers, [{ text: '仅本人可修改' }]);
  assert.deepEqual(observed.outcomes, [outcome]);
  assert.equal(observed.decisions[0].answer, '以后');
  assert.deepEqual(observed.selectedTarget, selectedTarget);
  assert.equal(trial.view().kernel.pendingPlan.planId, 'saved-plan');
});

test('a pending plan cannot be approved after a working version appears', async t => {
  const project = dirname(tempFile(t));
  const calls = [];
  const trial = createKernelTrial(project, { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: true, enablePlanGate: true } },
    modelClient: { async chat(turns) {
      calls.push(turns[0].content);
      const content = calls.length === 1
        ? { route: 'plan', plan: true, boost: false, reason: '先审阅方案' }
        : { title: '方案', summary: '新增对象', modules: [], risks: [], steps: [] };
      return { content: JSON.stringify(content), usage: { total_tokens: 5 } };
    } },
  });
  t.after(() => trial.close());
  const planned = await trial.submit({ requestId: 'before-version', text: '新增实体', session: trial.view().kernel.session });
  assert.equal(planned.status, 'plan_pending');
  const plan = trial.view().kernel.pendingPlan;
  const contract = example();
  const file = join(project, 'kernel', 'working.sqlite');
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, html: '<!doctype html><html><body><main>Trial</main></body></html>' });
  const callsBeforeApproval = calls.length;
  await assert.rejects(trial.approvePlan({ planId: plan.planId, session: trial.view().kernel.session }), { code: 'STALE_BASE' });
  assert.equal(calls.length, callsBeforeApproval);
  assert.equal(trial.view().kernel.pendingPlan.planId, plan.planId);
  trial.discardPlan({ planId: plan.planId, session: trial.view().kernel.session });
  assert.equal(trial.view().kernel.pendingPlan, undefined);
});

test('an unchanged generated plan resumes after a service restart', async t => {
  const project = dirname(tempFile(t));
  let resumedInput, resuming = false, trial;
  const options = { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: true, enablePlanGate: true } },
    modelClient: { async chat(turns) {
      const prompt = turns[0].content;
      if (resuming) {
        resumedInput = JSON.parse(turns.at(-1).content);
        throw Object.assign(new Error('synthetic network failure'), { code: 'network' });
      }
      const content = prompt.includes('判断本轮需求应怎样继续')
        ? { route: 'plan', plan: true, boost: false, reason: '先审阅方案' }
        : { title: '方案', summary: '新增对象', modules: [], risks: [], steps: [] };
      return { content: JSON.stringify(content), usage: { total_tokens: 5 } };
    } },
  };
  t.after(() => trial?.close());
  trial = createKernelTrial(project, options);
  const planned = await trial.submit({ requestId: 'persist-plan', text: '新增实体', session: trial.view().kernel.session });
  assert.equal(planned.status, 'plan_pending');
  const pending = trial.view().kernel.pendingPlan;
  assert.equal(pending.planBasis, undefined);
  trial.close();
  trial = createKernelTrial(project, options);
  resuming = true;
  await assert.rejects(trial.approvePlan({ planId: pending.planId, session: trial.view().kernel.session }), { code: 'MODEL_ERROR' });
  assert.equal(resumedInput.text, '新增实体');
  assert.equal(trial.view().kernel.pendingPlan.planId, pending.planId);
});

test('a plan without a verifiable saved basis stays recoverable but cannot be approved', async t => {
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'conversation.json'), JSON.stringify({ turns: [], pendingPlan: {
    planId: 'legacy-plan', requestId: 'legacy-request', text: '新增实体',
    proposal: { title: '旧方案', summary: '新增对象', modules: [], risks: [], steps: [] },
  } }));
  let calls = 0;
  const trial = createKernelTrial(project, { modelClient: { async chat() { calls++; throw new Error('unexpected model call'); } } });
  t.after(() => trial.close());
  await assert.rejects(trial.approvePlan({ planId: 'legacy-plan', session: trial.view().kernel.session }), { code: 'STALE_BASE' });
  assert.equal(calls, 0);
  assert.equal(trial.view().kernel.pendingPlan.planId, 'legacy-plan');
  trial.discardPlan({ planId: 'legacy-plan', session: trial.view().kernel.session });
  assert.equal(trial.view().kernel.pendingPlan, undefined);
});

test('a plan cannot cross a discarded and reopened preview with the same request id', async t => {
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  const contract = example();
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const page = '<!doctype html><html><head><title>App</title></head><body><main>App</main></body></html>';
  const file = join(root, 'working.sqlite');
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, html: page,
    verification: { aligned: true, sources: contract.sources, scenarios: contract.scenarios, passedIds: ['created'], disagreements: [] } });
  const queue = [{ feedback: 'appearance' }, page.replace('App</main>', 'Styled</main>'),
    { route: 'plan', plan: true, boost: false, reason: '先审阅方案' },
    { title: '方案', summary: '新增对象', modules: [], risks: [], steps: [] }];
  const policy = { routing: { enablePreTriage: false, enablePlanGate: true } };
  let calls = 0;
  const trial = createKernelTrial(project, { orchestration: true, designReview: false, nativePresentation: false,
    runtimePolicy: policy, inspect: async () => ({ controls: [] }),
    modelClient: { async chat() {
      calls++;
      assert.ok(queue.length, 'unexpected model call');
      const next = queue.shift();
      return { content: typeof next === 'string' ? next : JSON.stringify(next), usage: { total_tokens: 5 } };
    } },
  });
  t.after(() => trial.close());
  await trial.submit({ requestId: 'style-preview', text: '调色', session: trial.view().kernel.session });
  assert.equal(trial.view().kernel.preview.request, 'style-preview');
  policy.routing.enablePreTriage = true;
  const planned = await trial.submit({ requestId: 'plan-in-preview', text: '新增实体',
    session: trial.view().kernel.session, previewRequestId: 'style-preview' });
  assert.equal(planned.status, 'plan_pending');
  const plan = trial.view().kernel.pendingPlan;
  trial.action({ method: 'discard', session: trial.view().kernel.session, previewRequestId: 'style-preview' });
  trial.action({ method: 'preview', session: trial.view().kernel.session });
  assert.equal(trial.view().kernel.preview.request, 'style-preview');
  const callsBeforeApproval = calls;
  await assert.rejects(trial.approvePlan({ planId: plan.planId, session: trial.view().kernel.session }), { code: 'STALE_BASE' });
  assert.equal(calls, callsBeforeApproval);
  assert.equal(trial.view().kernel.pendingPlan.planId, plan.planId);
  trial.close();
});

test('enabled pre-triage can reorder a risky change into clarification and records its actual usage', async t => {
  const calls = [];
  const selectedTarget = { target: 'change::delta', viewId: 'item' };
  const result = await generateCandidate({ text: '新增实体', previous: { contract: example() }, selectedTarget,
    enablePlanGate: true, enablePreTriage: true, triageEffort: 'high', orchestration: {},
    historyScope: { existingRecords: 'unknown', source: 'unknown' }, dir: dirname(tempFile(t)),
    async ask(stage, _prompt, data, _retry, options) {
      calls.push({ stage, data, effort: options?.effort });
      if (stage === 'triage') {
        options.onCallEnd?.({ tokens: 17, ms: 5 });
        return JSON.stringify({ route: 'clarify', plan: true, boost: false, reason: '生效范围尚未明确' });
      }
      assert.equal(stage, 'productReview');
      return JSON.stringify({ brief: '调整工作版', decisions: [{ text: '何时生效？', options: ['现在', '以后'], reason: '结果不同' }] });
    },
  });
  assert.deepEqual(calls.map(call => call.stage), ['triage', 'productReview']);
  assert.equal(calls[0].effort, 'high');
  assert.deepEqual(calls[0].data.selectedTarget, selectedTarget);
  assert.equal(calls[0].data.historyScope.existingRecords, 'unknown');
  assert.ok(result.decisions.length);
  assert.equal(result.planProposal, undefined);
  assert.equal(result.strategyDecision.source, 'model');
  assert.equal(result.strategyDecision.shape, 'clarify-gate');
  const triage = result.ledger.snapshot().find(entry => entry.kind === 'route' && entry.edgeType === 'replan');
  assert.equal(triage.tokens, 17);
  assert.equal(triage.replanInserted, true);
});

test('conflicting instructions and an unresolved actual answer reach triage and stop for clarification', async t => {
  const text = '新增审批对象，发布后任何成员都可删除，但发布后任何成员都不能删除。';
  const resume = { decisions: [{ text: '冲突时如何处理？', options: ['允许删除', '禁止删除'], reason: '结果互斥' }],
    replies: ['两个规则都必须执行'], answer: '两个规则都必须执行' };
  const calls = [];
  const result = await generateCandidate({ text, resume, previous: { contract: example() },
    enablePlanGate: true, enablePreTriage: true, triageEffort: 'high', orchestration: {},
    dir: dirname(tempFile(t)), async ask(stage, _prompt, data) {
      calls.push({ stage, data });
      if (stage === 'triage') return JSON.stringify({ route: 'clarify', plan: false, boost: false, reason: '删除规则互相冲突' });
      assert.equal(stage, 'productReview');
      return JSON.stringify({ brief: '处理删除规则', decisions: [
        { text: '发布后究竟允许删除还是禁止删除？', options: ['允许', '禁止'], reason: '两项规则不能同时成立' },
      ] });
    },
  });
  assert.deepEqual(calls.map(call => call.stage), ['triage', 'productReview']);
  assert.equal(calls[0].data.text, text);
  assert.equal(calls[0].data.answer, '两个规则都必须执行');
  assert.equal(calls[0].data.decisions[0].answer, '两个规则都必须执行');
  assert.ok(calls[0].data.previous);
  assert.ok(result.decisions.length);
  assert.equal(result.contract, undefined);
  assert.equal(result.strategyDecision.source, 'model');
});

test('model triage of a structural change actually supplies the complete base and records that route', async t => {
  const contract = example();
  contract.scenarios = [{ id: 'seeded', sources: ['request'],
    initial: { item: [{ _id: 1, _rev: 1, _createdAt: '2026-01-01T00:00:00.000Z', _createdBy: 'a', qty: 1, active: true }] },
    steps: [{ actor: { id: 'a', roles: ['member'] }, query: 'own', expect: { status: 'ok', rows: [{ _id: 1,
      _rev: 1, _createdAt: '2026-01-01T00:00:00.000Z', _createdBy: 'a', qty: 1, active: true }] } }] }];
  const ledger = createCoordLedger();
  let draftInput;
  await assert.rejects(generateCandidate({ text: '新增实体', previous: { contract }, orchestration: {}, ledger,
    enablePreTriage: true, enablePlanGate: false, dir: dirname(tempFile(t)),
    async ask(stage, _prompt, data) {
      if (stage === 'triage') return JSON.stringify({ route: 'structure', plan: false, boost: false, reason: '需要完整基版' });
      assert.equal(stage, 'contract');
      draftInput = data;
      throw Object.assign(new Error('observed drafting basis'), { code: 'OBSERVED' });
    },
  }), { code: 'OBSERVED' });
  assert.deepEqual(draftInput.previous.contract.scenarios[0].initial, contract.scenarios[0].initial);
  assert.ok(ledger.snapshot().some(event => event.strategyDecision?.semanticRoute === 'structure'));
});

test('disabled pre-triage and ordinary read-only questions do not incur a triage call', async t => {
  const planCalls = [];
  const plan = await generateCandidate({ text: '新增实体', previous: { contract: example() },
    enablePlanGate: true, enablePreTriage: false, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage) { planCalls.push(stage); return JSON.stringify({ title: '方案', summary: '新增实体', modules: [], risks: [], steps: [] }); },
  });
  assert.ok(plan.planProposal);
  assert.deepEqual(planCalls, ['productReview']);
  const questionCalls = [];
  const reply = await generateCandidate({ text: '谁可以修改？', previous: { contract: example() },
    enablePreTriage: true, triageEffort: 'max', orchestration: {}, conversation: true, dir: dirname(tempFile(t)),
    async ask(stage) { questionCalls.push(stage); return JSON.stringify({ turn: { reply: '成员可以修改。' } }); },
  });
  assert.equal(reply.reply, '成员可以修改。');
  assert.deepEqual(questionCalls, ['contract']);
});

test('invalid triage output falls back to the existing plan gate without claiming a model decision', async t => {
  const stages = [];
  const result = await generateCandidate({ text: '新增实体', previous: { contract: example() },
    enablePlanGate: true, enablePreTriage: true, triageEffort: 'low', orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage) { stages.push(stage); return stage === 'triage' ? '{invalid' : JSON.stringify({ title: '方案', summary: '新增', modules: [], risks: [], steps: [] }); },
  });
  assert.deepEqual(stages, ['triage', 'productReview']);
  assert.ok(result.planProposal);
  assert.notEqual(result.strategyDecision.source, 'model');
});

test('isolated trial service consumes triage policy and records model effort, usage and reordering', async t => {
  const project = dirname(tempFile(t));
  const requests = [];
  const trial = createKernelTrial(project, { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: true, triageEffort: 'high', enablePlanGate: true } },
    modelClient: { model: 'synthetic', async chat(turns, _tools, options) {
      const prompt = turns[0].content;
      requests.push({ prompt, options, data: JSON.parse(turns.at(-1).content) });
      const content = prompt.includes('判断本轮需求应怎样继续')
        ? { route: 'clarify', plan: true, boost: false, reason: '生效范围尚未明确' }
        : { brief: '调整工作版', decisions: [{ text: '何时生效？', options: ['现在', '以后'], reason: '结果不同' }] };
      return { content: JSON.stringify(content), usage: { total_tokens: 17 } };
    } },
  });
  t.after(() => trial.close());
  const turn = await trial.submit({ requestId: 'triage-test', text: '新增实体', session: trial.view().kernel.session });
  assert.equal(turn.status, 'clarification');
  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.reasoningEffort, 'high');
  assert.equal(requests[0].data.historyScope.workingVersion, 'none');
  assert.equal(requests[0].data.historyScope.existingRecords, 'unknown');
  assert.equal(requests[0].data.historyScope.totalRecords, null);
  assert.equal(requests[0].data.historyScope.businessRecordsFromStore, 'unknown');
  assert.equal(turn.result.strategyDecision.source, 'model');
  const run = readKernelRuns(project).find(item => item.requestId === 'triage-test');
  assert.equal(run.strategyDecision.source, 'model');
  assert.equal(run.strategyDecision.semanticRoute, 'clarify');
  assert.ok(run.nodes.some(node => node.stage === 'triage' && node.effort === 'high' && node.tokens === 17));
  assert.ok(run.ledger.some(entry => entry.edgeType === 'replan' && entry.tokens === 17 && entry.strategyDecision?.semanticRoute === 'clarify'));
  const root = join(project, 'kernel');
  const usageFiles = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
    .map(entry => join(root, entry.name, 'usage.jsonl'));
  const records = usageFiles.flatMap(file => { try { return readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } });
  assert.ok(records.some(row => row.stage === 'triage' && row.event === 'call' && row.tokens === 17 && row.reasoningEffort === 'high'));
});

test('real trial counts stay labeled as trial data while business stock remains unknown', async t => {
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  const contract = example();
  const file = join(root, 'working.sqlite');
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, html: '<!doctype html><html><body><main>Trial</main></body></html>' });
  let triageInput, triagePrompt;
  const trial = createKernelTrial(project, { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: true, enablePlanGate: true } },
    modelClient: { async chat(turns) {
      const prompt = turns[0].content;
      if (prompt.includes('判断本轮需求应怎样继续')) {
        triageInput = JSON.parse(turns.at(-1).content);
        triagePrompt = prompt;
        return { content: JSON.stringify({ route: 'clarify', plan: false, boost: false, reason: '范围待确认' }), usage: { total_tokens: 5 } };
      }
      return { content: JSON.stringify({ brief: '调整规则', decisions: [
        { text: '适用于谁？', options: ['本人', '所有人'], reason: '范围不同' },
      ] }), usage: { total_tokens: 5 } };
    } },
  });
  t.after(() => trial.close());
  assert.equal(trial.action({ method: 'command', session: trial.view().kernel.session,
    actor: 'member-1', id: 'create', input: { qty: 2 } }).status, 'ok');
  const turn = await trial.submit({ requestId: 'scope-source', text: '新增实体', session: trial.view().kernel.session });
  assert.equal(turn.status, 'clarification');
  assert.equal(triageInput.historyScope.existingRecords, 1);
  assert.equal(triageInput.historyScope.recordScope, 'trial');
  assert.equal(triageInput.historyScope.businessRecordsFromStore, 'unknown');
  assert.match(triagePrompt, /不代表真实业务存量/u);
  assert.match(triagePrompt, /不等于受影响或在途/u);
});

test('a semantically confirmed selected style edit uses one model call and preserves the contract', async t => {
  const contract = example();
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const presentation = deriveFallbackPresentation(contract, {});
  const previous = { contract, presentation, html: renderPresentationHtml({ contract, presentation }), extern: {} };
  const selectedTarget = { target: 'btn_own_change::button', viewId: 'view_item' };
  const calls = [];
  const result = await generateTurn({ text: '把这个按钮改成蓝色', previous, selectedTarget,
    native: true, conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage) {
      calls.push(stage);
      return JSON.stringify({ turn: { view: { nativePatch: { styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }] } } } });
    },
  });
  assert.deepEqual(calls, ['contract']);
  assert.equal(result.presentationOnly, true);
  assert.deepEqual(previous.contract, contract);
  assert.equal(result.page.presentation.overrides[0].target, selectedTarget.target);
  assert.equal(result.page.presentation.overrides[0].style.color, 'blue');
});

test('a simultaneous rule and style change preserves both outcomes', async t => {
  const contract = example();
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const presentation = deriveFallbackPresentation(contract, {});
  const previous = { contract, presentation, html: renderPresentationHtml({ contract, presentation }), extern: {} };
  const selectedTarget = { target: 'btn_own_change::button', viewId: 'view_item' };
  const result = await generateTurn({ text: '把按钮改成蓝色，同时这个最少 2', previous, selectedTarget,
    native: true, conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage) {
      if (stage === 'contract') return JSON.stringify({ ruleEdits: [{ at: ['commands', 'change', 'guard', 2], from: 0, to: 1 }],
        turn: { view: { nativePatch: { styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }] } } } });
      if (stage === 'expectation') return JSON.stringify({ actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } }, scenarios: [
        { id: 's1', sources: ['s1'], steps: [
          { actor: 'v', command: 'create', input: { qty: 1 }, expect: { reject: 'ROLE' } },
          { actor: 'a', command: 'create', input: { qty: 1 }, expect: { id: 1 } },
          { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 1 }] } },
        ] },
      ] });
      throw new Error(`Unexpected stage: ${stage}`);
    },
  });
  assert.equal(result.contract.commands.find(command => command.id === 'change').guard[2], 1);
  assert.equal(result.page.presentation.overrides[0].target, selectedTarget.target);
  assert.equal(result.page.presentation.overrides[0].style.color, 'blue');
});

test('a mixed change gets an impact scope even when its wording resembles a style-only request', async t => {
  const contract = example();
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const presentation = deriveFallbackPresentation(contract, {});
  const previous = { contract, presentation, html: renderPresentationHtml({ contract, presentation }), extern: {} };
  const selectedTarget = { target: 'btn_own_change::button', viewId: 'view_item' };
  const calls = [];
  const result = await generateCandidate({ text: '把它改成蓝色，同时每人最多两条', previous, selectedTarget,
    conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage) {
      calls.push(stage);
      assert.equal(stage, 'contract');
      return JSON.stringify({ ruleEdits: [{ at: ['commands', 'change', 'guard', 2], from: 0, to: 1 }],
        turn: { view: { nativePatch: { styleOverrides: [{ target: selectedTarget.target, style: { color: 'blue' } }] } } } });
    },
  });
  assert.equal(result.contract.commands.find(command => command.id === 'change').guard[2], 1);
  assert.equal(result.impactScope?.status, 'known');
  assert.ok(result.impactScope.basis.some(item => item.kind === 'selected-target' && item.target === selectedTarget.target));
  assert.deepEqual(calls, ['contract']);
  assert.equal(result.strategyDecision.source, 'kernel');
  assert.equal(result.strategyDecision.signals.isStyleLike, false);
  assert.ok(result.ledger.snapshot().some(entry => entry.edgeType === 'replan' && entry.strategyDecision?.source === 'kernel'));
});

test('a native style patch cannot smuggle a different target or a binding change', async t => {
  const contract = example();
  const presentation = deriveFallbackPresentation(contract, {});
  const previous = { contract, presentation, html: renderPresentationHtml({ contract, presentation }), extern: {} };
  for (const patch of [
    { styleOverrides: [{ target: 'elsewhere::value', style: { color: 'blue' } }] },
    { styleOverrides: [{ target: 'chosen::value', style: { command: 'clear' } }] },
    { styleOverrides: [{ target: 'chosen::value', style: { color: 'blue' } }], ops: [{ op: 'remove', id: 'chosen' }] },
  ]) {
    await assert.rejects(generateTurn({ text: '把这个改成蓝色', previous, selectedTarget: { target: 'chosen::value' },
      native: true, conversation: true, orchestration: {}, dir: dirname(tempFile(t)),
      async ask() { return JSON.stringify({ turn: { view: { nativePatch: patch } } }); },
    }), { code: 'UI_EDIT_SCOPE' });
  }
});

test('service retains a selected reference through clarification and plan review', async t => {
  const project = dirname(tempFile(t));
  const seen = [];
  const trial = createKernelTrial(project, { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: true } },
    modelClient: { model: 'synthetic', async chat(turns) {
      const prompt = turns[0].content, data = JSON.parse(turns.at(-1).content);
      seen.push({ prompt, data });
      const content = prompt.includes('grill-me')
        ? { brief: '新系统', decisions: [{ text: '何时生效？', options: ['现在', '以后'], reason: '结果不同' }] }
        : { title: '变更方案', summary: '以后生效', modules: [], risks: [], steps: [] };
      return { content: JSON.stringify(content), usage: { total_tokens: 9 } };
    } },
  });
  t.after(() => trial.close());
  const selectedTarget = { target: 'control::value', viewId: 'view' };
  const cardTurn = await trial.submit({ requestId: 'need-answer', text: '帮我做一个多角色多模块系统，看着办',
    selectedTarget, session: trial.view().kernel.session });
  assert.equal(cardTurn.status, 'clarification');
  const card = cardTurn.result.intake;
  const planTurn = await trial.submit({ requestId: 'answer-card', intent: 'confirm-intake', intakeRequestId: card.requestId,
    intakeHash: card.hash, answers: [{ questionId: card.questions[0].id, text: '以后' }], session: trial.view().kernel.session });
  assert.equal(planTurn.status, 'plan_pending');
  assert.equal(seen.at(-1).data.answer, '以后');
  assert.deepEqual(seen.at(-1).data.selectedTarget, selectedTarget);
  const pending = trial.view().kernel.pendingPlan;
  assert.equal(pending.resume.answer, '以后');
  assert.deepEqual(pending.selectedTarget, selectedTarget);
});

test('configured off effort reaches the model client for pre-triage', async t => {
  const project = dirname(tempFile(t));
  let observed;
  const trial = createKernelTrial(project, { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: true, triageEffort: 'off', enablePlanGate: true } },
    modelClient: { model: 'deepseek-flash', async chat(turns, _tools, options) {
      if (turns[0].content.includes('判断本轮需求应怎样继续')) {
        observed = options.reasoningEffort;
        return { content: JSON.stringify({ route: 'plan', plan: true, boost: false, reason: '先审阅范围' }), usage: { total_tokens: 5 } };
      }
      return { content: JSON.stringify({ title: '方案', summary: '新增', modules: [], risks: [], steps: [] }), usage: { total_tokens: 5 } };
    } },
  });
  t.after(() => trial.close());
  const turn = await trial.submit({ requestId: 'triage-off', text: '新增实体', session: trial.view().kernel.session });
  assert.equal(turn.status, 'plan_pending');
  assert.equal(observed, 'off');
});

test('real HTTP and trial service keep reads and trial actions model-free', async t => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'aisep-routing-http-'));
  let calls = 0;
  const contract = example();
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
    { actor: { id: 'a', roles: ['member'] }, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 1 }] } },
  ] }];
  const app = createApp({ dataRoot, newTrialBackend: 'kernel', engine: 'v2', loadEnv: false,
    modelClient: { async chat() { calls++; throw new Error('unexpected model call'); } },
  });
  let trial;
  t.after(async () => { trial?.close(); await app.close(); rmSync(dataRoot, { recursive: true, force: true }); });
  const project = app.store.createProject('routing isolation');
  const projectDir = app.store.projectDir(project.id);
  configureTrialBackend(projectDir, 'kernel');
  const root = join(projectDir, 'kernel');
  mkdirSync(root, { recursive: true });
  const file = join(root, 'working.sqlite');
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, html: '<!doctype html><html><body><main>Trial</main></body></html>',
    verification: { aligned: true, sources: contract.sources, scenarios: contract.scenarios, passedIds: ['created'], disagreements: [] } });
  trial = createKernelTrial(projectDir, { modelClient: { async chat() { calls++; throw new Error('unexpected model call'); } } });
  const session = trial.view().kernel.session;
  const created = trial.action({ method: 'command', session, actor: 'member-1', id: 'create', input: { qty: 2 } });
  assert.equal(created.status, 'ok');
  const list = trial.action({ method: 'query', session, actor: 'member-1', id: 'own' });
  assert.equal(list.status, 'ok');
  await app.listen();
  const response = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/workbench`);
  assert.equal(response.status, 200);
  const en = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/dsl-translations?locale=en`);
  const zh = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/dsl-translations?locale=zh`);
  assert.equal(en.status, 200);
  assert.equal(zh.status, 200);
  assert.ok(trial.frame(session)[0].includes('<main>'));
  assert.equal(calls, 0);
});

test('a model cannot remove an existing approval gate during pre-triage', async t => {
  const stages = [];
  const result = await generateCandidate({ text: '新增实体', previous: { contract: example() },
    enablePlanGate: true, enablePreTriage: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask(stage) {
      stages.push(stage);
      return stage === 'triage'
        ? JSON.stringify({ route: 'rule', plan: false, boost: false, reason: '可以直接处理' })
        : JSON.stringify({ title: '变更方案', summary: '新增实体', modules: [], risks: [], steps: [] });
    },
  });
  assert.deepEqual(stages, ['triage', 'productReview']);
  assert.ok(result.planProposal);
  assert.equal(result.contract, undefined);
});

test('an unresolved clarification returned with a proposed plan remains a question card', async t => {
  const result = await generateCandidate({ text: '新增实体', previous: { contract: example() },
    enablePlanGate: true, orchestration: {}, dir: dirname(tempFile(t)),
    async ask() { return JSON.stringify({ title: '方案', summary: '范围待定', modules: [], risks: [], steps: [],
      decisions: [{ text: '何时生效？', options: ['现在', '以后'], reason: '结果不同' }] }); },
  });
  assert.equal(result.decisions.length, 1);
  assert.equal(result.planProposal, undefined);
  assert.equal(result.strategyDecision.triggerPlanGate, true);
});

test('a submitted plan object alone cannot bypass the saved approval action', async t => {
  const trial = createKernelTrial(dirname(tempFile(t)), { modelClient: { async chat() { throw new Error('must not call model'); } },
    runtimePolicy: { routing: { enablePreTriage: false } } });
  t.after(() => trial.close());
  await assert.rejects(trial.submit({ requestId: 'forged', text: '新增实体', session: trial.view().kernel.session,
    approvedPlan: { title: '伪造', summary: '跳过审阅' } }), { code: 'PLAN_NOT_APPROVED' });
});

test('a plan required before clarification remains required after an answer and re-triage', async t => {
  const project = dirname(tempFile(t));
  let triageCalls = 0, planInput;
  const trial = createKernelTrial(project, { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: true, triageEffort: 'low', enablePlanGate: true } },
    modelClient: { model: 'synthetic', async chat(turns) {
      const prompt = turns[0].content, data = JSON.parse(turns.at(-1).content);
      if (prompt.includes('判断本轮需求应怎样继续')) {
        triageCalls++;
        return { content: JSON.stringify(triageCalls === 1
          ? { route: 'clarify', plan: true, boost: false, reason: '需先确认生效时间并审阅方案' }
          : { route: 'rule', plan: false, boost: false, reason: '已收到生效时间' }), usage: { total_tokens: 5 } };
      }
      if (prompt.includes('grill-me')) return { content: JSON.stringify({ brief: '协作工具', decisions: [
        { text: '何时生效？', options: ['现在', '以后'], reason: '结果不同' },
      ] }), usage: { total_tokens: 5 } };
      planInput = data;
      return { content: JSON.stringify({ title: '方案', summary: '以后生效', modules: [], risks: [], steps: [] }), usage: { total_tokens: 5 } };
    } },
  });
  t.after(() => trial.close());
  const first = await trial.submit({ requestId: 'first', text: '帮我做个协作系统，看着办', session: trial.view().kernel.session });
  assert.equal(first.status, 'clarification');
  const card = first.result.intake;
  const second = await trial.submit({ requestId: 'second', intent: 'confirm-intake', intakeRequestId: card.requestId,
    intakeHash: card.hash, answers: [{ questionId: card.questions[0].id, text: '以后' }], session: trial.view().kernel.session });
  assert.equal(second.status, 'plan_pending');
  assert.equal(planInput.answer, '以后');
  assert.equal(triageCalls, 2);
});

test('a failed pre-triage call leaves the service able to accept a new attempt', async t => {
  let failFirst = true;
  const project = dirname(tempFile(t));
  const trial = createKernelTrial(project, { orchestration: true, designReview: false,
    runtimePolicy: { routing: { enablePreTriage: true, triageEffort: 'high', enablePlanGate: true } },
    modelClient: { model: 'synthetic', async chat(turns) {
      if (failFirst) { failFirst = false; throw Object.assign(new Error('network'), { code: 'network' }); }
      const content = turns[0].content.includes('判断本轮需求应怎样继续')
        ? { route: 'plan', plan: true, boost: false, reason: '先审阅范围' }
        : { title: '方案', summary: '新增', modules: [], risks: [], steps: [] };
      return { content: JSON.stringify(content), usage: { total_tokens: 6 } };
    } },
  });
  t.after(() => trial.close());
  await assert.rejects(trial.submit({ requestId: 'failed', text: '新增实体', session: trial.view().kernel.session }), { code: 'MODEL_ERROR' });
  const next = await trial.submit({ requestId: 'retry', text: '新增实体', session: trial.view().kernel.session });
  assert.equal(next.status, 'plan_pending');
  const runs = readKernelRuns(project);
  assert.equal(runs.find(run => run.requestId === 'failed').status, 'failed');
  assert.equal(runs.find(run => run.requestId === 'retry').status, 'waiting');
});

test('a mixed turn keeps rule edits when the model nests them in its turn envelope', () => {
  const ruleEdits = [{ at: ['commands', 'change', 'guard'], from: ['gt', ['input', 'delta'], 0], to: ['gt', ['input', 'delta'], 1] }];
  const view = { nativePatch: { styleOverrides: [{ target: 'button::root', style: { bg: '#2563eb' } }] } };
  const parsed = splitTurn({ turn: { ruleEdits, view, reply: '已调整。' } });
  assert.deepEqual(parsed.output.ruleEdits, ruleEdits);
  assert.deepEqual(parsed.route.view, view);
  assert.throws(() => splitTurn({ ruleEdits, turn: { ruleEdits, view } }), { code: 'TURN_INVALID' });
});

test('the first mixed response with nested rule edits is applied without a correction call', async t => {
  const contract = example();
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const presentation = deriveFallbackPresentation(contract, {});
  const previous = { contract, presentation, html: renderPresentationHtml({ contract, presentation }), extern: {} };
  let calls = 0;
  const result = await generateCandidate({ text: '增加至少两件，同时按钮变蓝', previous, selectedTarget: { target: 'btn_own_change::button' },
    orchestration: {}, conversation: true, dir: dirname(tempFile(t)),
    async ask() {
      assert.equal(++calls, 1);
      return JSON.stringify({ turn: { ruleEdits: [{ at: ['commands', 'change', 'guard'], from: ['gt', ['input', 'delta'], 0], to: ['gt', ['input', 'delta'], 1] }],
        view: { nativePatch: { styleOverrides: [{ target: 'btn_own_change::button', style: { bg: '#2563eb' } }] } } } });
    },
  });
  assert.equal(result.contract.commands.find(item => item.id === 'change').guard[2], 1);
  assert.equal(result.localRuleEdit, true);
  assert.equal(result.route.view.nativePatch.styleOverrides[0].style.bg, '#2563eb');
});

test('a nested structural patch escalates using the full prior basis', async t => {
  const contract = example();
  contract.roles = ['member'];
  contract.scenarios = [{ id: 'existing', sources: ['request'],
    initial: { item: [{ _id: 1, _rev: 1, _createdAt: '2026-01-01T00:00:00.000Z', _createdBy: 'a', qty: 1, active: true }] },
    steps: [{ actor: { id: 'a', roles: ['member'] }, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, _rev: 1,
      _createdAt: '2026-01-01T00:00:00.000Z', _createdBy: 'a', qty: 1, active: true }] } }] }];
  const presentation = deriveFallbackPresentation(contract, {});
  const previous = { contract, presentation, html: renderPresentationHtml({ contract, presentation }), extern: {} };
  let calls = 0;
  const ledger = createCoordLedger();
  await assert.rejects(generateCandidate({ text: '增加一个备注字段', previous, orchestration: {}, ledger, dir: dirname(tempFile(t)),
    async ask(_stage, _prompt, data) {
      if (++calls === 1) return JSON.stringify({ turn: { ruleEdits: [{ at: ['entities', 'item', 'fields', 'note'], from: null,
        to: { id: 'note', type: 'text', required: false } }] } });
      assert.deepEqual(data.previous.contract.scenarios[0].initial, contract.scenarios[0].initial);
      assert.ok(ledger.snapshot().some(entry => entry.kind === 'escalation' && entry.replanInserted));
      throw Object.assign(new Error('observed escalation'), { code: 'OBSERVED' });
    },
  }), { code: 'OBSERVED' });
  assert.equal(calls, 2);
});
