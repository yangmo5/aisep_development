import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { generateCandidate, generateContract } from '../gen/pipeline.mjs';
import * as expectation from '../gen/expectation.mjs';
import { startTrial } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { deriveFallbackPresentation } from '../dsl/presentation.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

function existing(t, output) {
  const contract = example();
  contract.entities.push({ id: 'other', fields: [{ id: 'name', type: 'text' }] });
  contract.scenarios = [{ id: 'createItem', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const calls = [];
  return {
    calls,
    options: {
      dir: dirname(tempFile(t)),
      previous: { contract, extern: {}, html: '<main>Existing page</main>', presentation: deriveFallbackPresentation(contract) },
      conversation: true,
      orchestration: {},
      async ask(stage, prompt, data) {
        calls.push({ stage, prompt, data });
        if (stage === 'decisionReview') return JSON.stringify({ status: 'absent', reviewedRefs: data.operationRefs, viewReviewed: true });
        return JSON.stringify(output);
      },
    },
  };
}

test('a multi-entity follow-up can delegate a view in its first model response', async t => {
  const { calls, options } = existing(t, { turn: { view: true } });
  const result = await generateCandidate({ ...options, text: '把资料区整理一下' });
  assert.equal(result.presentationOnly, true);
  assert.equal(result.route.view, true);
  assert.match(calls[0].prompt, /roleContinuity/u);
  assert.deepEqual(calls.map(call => call.stage), ['contract']);
});

test('a missing additive-role classification does not trigger a hard-required retry', async t => {
  const { calls, options } = existing(t, {});
  const candidate = structuredClone(options.previous.contract);
  candidate.roles.push('observer');
  candidate.sources.push({ id: 's2', text: '增加一个观察员角色。' });
  options.ask = async (stage, prompt, data) => {
    calls.push({ stage, prompt, data });
    return JSON.stringify({ contract: candidate });
  };
  const result = await generateCandidate({ ...options, text: '增加一个观察员角色。' });
  assert.ok(!result.roleContinuity?.some(item => item.role === 'observer' && item.relation !== 'unknown'));
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /roleContinuity/u);
});

test('an alignment correction receives the role-continuity guidance too', async t => {
  const { calls, options } = existing(t, {});
  options.previous.verification = { roleContinuity: [{ role: 'member', relation: 'unknown', citations: [], exceptions: [] }] };
  const candidate = structuredClone(options.previous.contract);
  candidate.sources.push({ id: 's2', text: '让数量下限为一。' });
  candidate.commands[0].guard = ['gte', ['input', 'qty'], 1];
  candidate.commands[0].sources = ['s2'];
  options.ask = async (stage, prompt, data, retry) => {
    calls.push({ stage, prompt, data, retry });
    return retry ? JSON.stringify({ ruleEdits: [], reason: '已有规则符合原话。' }) : JSON.stringify({ contract: candidate });
  };
  const result = await generateCandidate({ ...options, text: '让数量下限为一。' });
  await result.revise({ disagreements: [] }, options.ask, result);
  assert.match(calls.at(-1).prompt, /roleContinuity/u);
  assert.deepEqual(calls[0].data.roleContinuityHistory, options.previous.verification.roleContinuity);
  assert.deepEqual(calls.at(-1).data.roleContinuityHistory, options.previous.verification.roleContinuity);
});

test('an unchanged modular response retains an explicit feature veto without claiming a business edit', async t => {
  const { calls, options } = existing(t, { contractDelta: {}, labels: {}, design: {} });
  const result = await generateCandidate({ ...options, text: '不要收藏功能。' });
  assert.equal(result.contract, undefined);
  assert.match(result.reply, /收藏/u);
  assert.match(result.reply, /未提供/u);
  assert.equal(result.recordedDecisions?.[0]?.kind, 'reject');
  assert.equal(result.recordedDecisions[0].quote, '不要收藏功能。');
  assert.deepEqual(calls.map(call => call.stage), ['contract', 'decisionReview']);
});

test('an unchanged response to a visual request delegates actual redraw instead of claiming success', async t => {
  const { calls, options } = existing(t, { contractDelta: {}, labels: {}, design: {} });
  const result = await generateCandidate({ ...options, text: '把资料区整理一下' });
  assert.equal(result.contract, undefined);
  assert.equal(result.reply, undefined);
  assert.equal(result.presentationOnly, true);
  assert.equal(result.route.view, true);
  assert.deepEqual(calls.map(call => call.stage), ['contract']);
});

test('a single-entity unchanged contract still retains an explicit veto before independent generation', async t => {
  const { calls, options } = existing(t, {});
  options.previous.contract.entities.pop();
  options.ask = async (stage, prompt, data) => {
    calls.push({ stage, prompt, data });
    if (stage === 'decisionReview') return JSON.stringify({ status: 'absent', reviewedRefs: data.operationRefs, viewReviewed: true });
    return JSON.stringify({ contract: options.previous.contract });
  };
  const result = await generateCandidate({ ...options, text: '不要收藏功能。' });
  assert.equal(result.recordedDecisions?.[0]?.quote, '不要收藏功能。');
  assert.deepEqual(calls.map(call => call.stage), ['contract', 'decisionReview']);
});

test('an explicit absent-feature veto cannot be silently converted into a view edit', async t => {
  const { options } = existing(t, { turn: { view: true } });
  const result = await generateCandidate({ ...options, text: '不要收藏功能。' });
  assert.equal(result.recordedDecisions?.[0]?.quote, '不要收藏功能。');
  assert.notEqual(result.presentationOnly, true);
});

test('English short veto is independently checked and a style instruction delegates a redraw', async t => {
  const { calls, options } = existing(t, { contractDelta: {}, labels: {}, design: {} });
  const veto = await generateCandidate({ ...options, text: 'No likes.' });
  assert.equal(veto.recordedDecisions?.[0]?.quote, 'No likes.');
  assert.match(veto.reply, /does not provide this feature/iu);
  assert.deepEqual(calls.map(call => call.stage), ['contract', 'decisionReview']);
  calls.length = 0;
  const view = await generateCandidate({ ...options, text: 'Make the interface cleaner.' });
  assert.equal(view.presentationOnly, true);
  assert.deepEqual(calls.map(call => call.stage), ['contract']);
});

test('a short natural Chinese veto remains an explicit decision', async t => {
  const { calls, options } = existing(t, { contractDelta: {}, labels: {}, design: {} });
  const result = await generateCandidate({ ...options, text: '不需要收藏。' });
  assert.equal(result.recordedDecisions?.[0]?.quote, '不需要收藏。');
  assert.deepEqual(calls.map(call => call.stage), ['contract', 'decisionReview']);
});

test('a different identifier is not proof that a rejected feature is absent', async t => {
  const { options } = existing(t, {});
  const candidate = structuredClone(options.previous.contract);
  candidate.commands.push({ ...structuredClone(candidate.commands[0]), id: 'react', sources: ['request'] });
  options.previous.contract = candidate;
  options.previous.labels = { commands: { react: 'Give a thumbs-up' } };
  options.previous.presentation = deriveFallbackPresentation(candidate, options.previous.labels);
  options.ask = async (stage, prompt, data) => {
    if (stage !== 'decisionReview') return JSON.stringify({ contractDelta: {}, labels: {}, design: {} });
    assert.equal(data.operations.find(item => item.ref === 'commands.react').label, 'Give a thumbs-up');
    assert.ok(!JSON.stringify({ ...data, text: '' }).includes('点赞'));
    return JSON.stringify({ status: 'present', refs: ['commands.react'], reviewedRefs: data.operationRefs, viewReviewed: true });
  };
  const result = await generateCandidate({ ...options, text: '不要点赞功能。' });
  assert.equal(result.reply, undefined);
  assert.equal(result.unimplementedNoop, true);
  assert.equal(result.recordedDecisions?.[0]?.quote, '不要点赞功能。');
});

test('veto review receives public bindings instead of page, runtime, records or arbitrary contract data', async t => {
  const { calls, options } = existing(t, { contractDelta: {}, labels: {}, design: {} });
  options.previous.html = '<style>PRIVATE_CSS</style><script>PRIVATE_RUNTIME</script>PRIVATE_HTML_RECORD';
  options.previous.extern = { custom: 'PRIVATE_EXTERN' };
  options.previous.contract.sources.push({ id: 'private', text: 'PRIVATE_SOURCE' });
  options.previous.contract.scenarios[0].steps[0].input.private = 'PRIVATE_SCENARIO_ROW';
  options.previous.contract.entities[0].fields[0].default = 'PRIVATE_DEFAULT';
  options.previous.presentation.privateRecords = ['PRIVATE_P_RECORD'];
  options.previous.presentation.views[0].root.body = 'PRIVATE_P_BODY';
  const result = await generateCandidate({ ...options, text: '不要收藏功能。' });
  assert.ok(result.reply);
  const review = calls.find(call => call.stage === 'decisionReview');
  assert.ok(review.data.presentation?.views?.length);
  assert.ok(review.data.operations.some(item => item.ref === 'commands.create'));
  assert.ok(review.data.operations.some(item => item.ref === 'queries.own'));
  assert.ok(review.data.presentation.views.some(view => view.nodes.some(node => node.command || node.query)));
  const serialized = JSON.stringify(review.data);
  for (const secret of ['PRIVATE_CSS', 'PRIVATE_RUNTIME', 'PRIVATE_HTML_RECORD', 'PRIVATE_EXTERN', 'PRIVATE_SOURCE',
    'PRIVATE_SCENARIO_ROW', 'PRIVATE_DEFAULT', 'PRIVATE_P_RECORD', 'PRIVATE_P_BODY']) assert.ok(!serialized.includes(secret), secret);
});

test('a free HTML view cannot be declared absent from contract words alone', async t => {
  const { calls, options } = existing(t, { contractDelta: {}, labels: {}, design: {} });
  delete options.previous.presentation;
  options.previous.html = '<button>Unmapped action</button>';
  const result = await generateCandidate({ ...options, text: '不要收藏功能。' });
  assert.equal(result.reply, undefined);
  assert.equal(result.unimplementedNoop, true);
  assert.equal(result.recordedDecisions[0].review, 'unknown');
  assert.deepEqual(calls.map(call => call.stage), ['contract']);
});

test('an incomplete veto review is attempted once and remains unverified', async t => {
  const { calls, options } = existing(t, {});
  options.ask = async (stage, prompt, data) => {
    calls.push({ stage, prompt, data });
    return stage === 'decisionReview' ? '{"status":"absent","reviewedRefs":[]}'
      : JSON.stringify({ contractDelta: {}, labels: {}, design: {} });
  };
  const result = await generateCandidate({ ...options, text: '不要收藏功能。' });
  assert.equal(result.unimplementedNoop, true);
  assert.equal(result.recordedDecisions[0].review, 'unknown');
  assert.deepEqual(calls.map(call => call.stage), ['contract', 'decisionReview']);
});

test('an unchanged mixed request cannot be reduced to a standalone veto', async t => {
  const { calls, options } = existing(t, { contractDelta: {}, labels: {}, design: {} });
  const result = await generateCandidate({ ...options, text: '不要收藏功能，同时增加审批。' });
  assert.equal(result.unimplementedNoop, true);
  assert.deepEqual(calls.map(call => call.stage), ['contract']);
});

test('a mixed business and visual instruction cannot be satisfied by a view-only route', async t => {
  const { calls, options } = existing(t, {});
  options.ask = async (stage, prompt, data) => {
    calls.push({ stage, prompt, data });
    if (calls.length === 1) return JSON.stringify({ turn: { view: true } });
    return JSON.stringify({ contractDelta: {}, labels: {}, design: {} });
  };
  const result = await generateCandidate({ ...options, text: '界面简洁一点，同时增加审批功能。' });
  assert.notEqual(result.presentationOnly, true);
  assert.equal(result.unimplementedNoop, true);
});

test('an English mixed visual and business request cannot be satisfied by a view-only route', async t => {
  const { calls, options } = existing(t, {});
  options.ask = async (stage, prompt, data) => {
    calls.push({ stage, prompt, data });
    return calls.length === 1 ? JSON.stringify({ turn: { view: true } })
      : JSON.stringify({ contractDelta: {}, labels: {}, design: {} });
  };
  const result = await generateCandidate({ ...options, text: 'Make the interface cleaner and add an approval workflow.' });
  assert.notEqual(result.presentationOnly, true);
  assert.equal(result.unimplementedNoop, true);
  assert.equal(calls.length, 2);
});

test('a single-clause mixed request cannot disguise a business addition as layout work', async t => {
  const { calls, options } = existing(t, {});
  options.ask = async (stage, prompt, data) => {
    calls.push({ stage, prompt, data });
    return calls.length === 1 ? JSON.stringify({ turn: { view: true } })
      : JSON.stringify({ contractDelta: {}, labels: {}, design: {} });
  };
  const result = await generateCandidate({ ...options, text: 'Add a workflow to the cleaner interface.' });
  assert.notEqual(result.presentationOnly, true);
  assert.equal(result.unimplementedNoop, true);
});

test('a direct reply to an absent-feature veto also records the user decision', async t => {
  const { options } = existing(t, { turn: { reply: '当前没有这个功能。' } });
  const result = await generateCandidate({ ...options, text: '不要收藏功能。' });
  assert.equal(result.recordedDecisions?.[0]?.quote, '不要收藏功能。');
});

test('a natural reversal authorizes only the named rejected decision in the production merge', async t => {
  const { options } = existing(t, {});
  const first = { id: 'first', subject: '收藏', label: '收藏功能', summary: '不要收藏功能。', ruleRefs: [], active: false, decisionStatus: 'rejected' };
  const second = { id: 'second', subject: '提醒', label: '提醒功能', summary: '不要提醒功能。', ruleRefs: [], active: false, decisionStatus: 'rejected' };
  options.previous.aiDefaults = [first, second];
  const candidate = structuredClone(options.previous.contract);
  candidate.sources.push({ id: 's2', text: '现在恢复收藏功能。' });
  candidate.commands.push({ ...structuredClone(candidate.commands[0]), id: 'bookmark', sources: ['s2'] });
  options.ask = async () => JSON.stringify({ contract: candidate, labels: { commands: { bookmark: '收藏' } } });
  const result = await generateCandidate({ ...options, text: '现在恢复收藏功能。' });
  assert.deepEqual(result.reacceptedDefaults, ['first']);
  assert.equal(result.aiDefaults.find(item => item.id === 'first').decisionStatus, 'accepted');
  assert.equal(result.aiDefaults.find(item => item.id === 'second').decisionStatus, 'rejected');
});

test('a reversal cannot be marked accepted if the candidate changes only an unrelated rule', async t => {
  const { options } = existing(t, {});
  options.previous.aiDefaults = [{ id: 'veto', subject: '收藏', label: '收藏功能', summary: '不要收藏功能。',
    ruleRefs: [], active: false, decisionStatus: 'rejected' }];
  const candidate = structuredClone(options.previous.contract);
  candidate.sources.push({ id: 's2', text: '现在恢复收藏功能。' });
  candidate.commands[0].guard = ['gte', ['input', 'qty'], 1];
  candidate.commands[0].sources = ['s2'];
  options.ask = async () => JSON.stringify({ contract: candidate });
  const result = await generateCandidate({ ...options, text: '现在恢复收藏功能。' });
  assert.equal(result.unimplementedNoop, true);
  assert.equal(result.reacceptedDefaults, undefined);
});

test('adding a matching data entity alone does not count as restoring a rejected capability', async t => {
  const { options } = existing(t, {});
  options.previous.aiDefaults = [{ id: 'veto', subject: '收藏', label: '收藏功能', summary: '不要收藏功能。',
    ruleRefs: [], active: false, decisionStatus: 'rejected' }];
  const candidate = structuredClone(options.previous.contract);
  candidate.sources.push({ id: 's2', text: '现在恢复收藏功能。' });
  candidate.entities.push({ id: 'bookmark', fields: [{ id: 'name', type: 'text' }] });
  options.ask = async () => JSON.stringify({ contract: candidate, labels: { entities: { bookmark: '收藏' } } });
  const result = await generateCandidate({ ...options, text: '现在恢复收藏功能。' });
  assert.equal(result.unimplementedNoop, true);
  assert.equal(result.reacceptedDefaults, undefined);
});

test('a later candidate cannot add an expressly rejected feature by changing its identifier', async t => {
  const { options } = existing(t, {});
  options.previous.aiDefaults = [{ id: 'veto', subject: '收藏', label: '收藏功能', summary: '不要收藏功能。',
    ruleRefs: [], active: false, decisionStatus: 'rejected' }];
  const candidate = structuredClone(options.previous.contract);
  candidate.sources.push({ id: 's2', text: '把其他功能丰富一下。' });
  candidate.commands.push({ ...structuredClone(candidate.commands[0]), id: 'bookmark', sources: ['s2'] });
  options.ask = async () => JSON.stringify({ contract: candidate, labels: { commands: { bookmark: '收藏' } } });
  const result = await generateCandidate({ ...options, text: '把其他功能丰富一下。' });
  assert.equal(result.unimplementedNoop, true);
});

test('independent review blocks a rejected capability reintroduced under an unrelated identifier and no label', async t => {
  const { calls, options } = existing(t, {});
  options.previous.contract.queries[0].fields = ['_id', 'qty'];
  options.previous.aiDefaults = [{ id: 'user-veto', origin: 'user', subject: '收藏', label: '收藏功能',
    summary: '不要收藏功能。', ruleRefs: [], active: false, decisionStatus: 'rejected' }];
  const candidate = structuredClone(options.previous.contract);
  candidate.sources.push({ id: 's2', text: '增加一个互动操作。' });
  candidate.commands.push({ ...structuredClone(candidate.commands[0]), id: 'bookmark', sources: ['s2'] });
  candidate.scenarios.push({ id: 'bookmarked', sources: ['s2'], steps: [
    { actor: alice, command: 'bookmark', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  ] });
  options.sources = [{ text: '不要收藏功能。' }];
  options.ask = async (stage, prompt, data) => {
    calls.push({ stage, data });
    if (stage === 'contract') return JSON.stringify({ contract: candidate });
    if (stage === 'ui') return '<html><body>Changed</body></html>';
    if (stage === 'expectation') {
      assert.ok(data.vetoReview?.pairs?.length);
      const source = data.sources.find(item => item.text === '增加一个互动操作。');
      return JSON.stringify({ scenarios: [{ id: 'independent', sources: [source.id], steps: [
        { actor: alice, command: 'bookmark', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
        { actor: alice, command: 'bookmark', input: { qty: 11 }, expect: { status: 'denied', code: 'INVARIANT', ruleId: 'bound' } },
        { actor: alice, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 3 }] } },
      ] }], vetoChecks: data.vetoReview.pairs.map(pair => ({ ...pair, verdict: 'conflict' })) });
    }
    throw new Error(`unexpected stage: ${stage}`);
  };
  const result = await generateContract({ ...options, text: '增加一个互动操作。' });
  assert.equal(result.unimplementedNoop, true);
  assert.equal(calls.filter(call => call.stage === 'expectation').length, 1);
});

test('a no-change user veto survives reopening and reaches the next production turn', async t => {
  const root = dirname(tempFile(t));
  const file = join(root, 'kernel', 'working.sqlite');
  const seen = [], requests = [];
  const chat = async (turns, _tools, request) => {
    const data = JSON.parse(turns.at(-1).content);
    seen.push(data);
    requests.push(request);
    if (data.operationRefs) return { content: JSON.stringify({ status: 'absent', reviewedRefs: data.operationRefs, viewReviewed: true }), usage: { total_tokens: 15 } };
    if (data.previousPresentation) {
      const presentation = structuredClone(data.previousPresentation);
      presentation.views[0].root.children.reverse();
      return { content: JSON.stringify(presentation), usage: { total_tokens: 15 } };
    }
    const value = { contractDelta: {}, labels: {}, design: {} };
    return { content: JSON.stringify(value), usage: { total_tokens: 15 } };
  };
  const open = () => createKernelTrial(root, { orchestration: true, modelClient: { chat }, inspect: async () => ({ controls: [] }) });
  let trial = open();
  t.after(() => trial.close());
  const contract = example();
  contract.entities.push({ id: 'other', fields: [{ id: 'name', type: 'text' }] });
  contract.scenarios = [{ id: 'createItem', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  ] }];
  openKernel(contract, { filename: file }).close();
  const presentation = deriveFallbackPresentation(contract);
  startTrial(file, { contract, presentation, html: renderPresentationHtml({ contract, presentation }), verification: {
    aligned: true, disagreements: [], scenarios: contract.scenarios, passedIds: ['createItem'], sources: contract.sources,
  } });
  const first = await trial.submit({ requestId: 'veto', text: '不要收藏功能。' });
  assert.equal(first.status, 'answered');
  assert.equal(first.result.trialWork.calls, 2);
  assert.equal(first.result.trialWork.knownTokens, 30);
  assert.equal(requests[1].responseFormat, 'json_object');
  const usage = readdirSync(root, { recursive: true }).filter(name => name.endsWith('usage.jsonl'))
    .flatMap(name => readFileSync(join(root, name), 'utf8').trim().split('\n').map(JSON.parse));
  const decisionCalls = usage.filter(row => row.event === 'call' && row.stage === 'decisionReview');
  assert.equal(decisionCalls.length, 1);
  assert.equal(decisionCalls[0].group, 'product');
  assert.equal(decisionCalls[0].retry, 0);
  assert.equal(decisionCalls[0].tokens, 15);
  assert.equal(first.result.recordedDecisions[0].quote, '不要收藏功能。');
  assert.equal(trial.view().kernel.current.number, 1);
  assert.equal(trial.view().kernel.current.userDecisions.find(item => item.subject === '收藏')?.decisionStatus, 'rejected');
  assert.ok(!trial.view().kernel.current.aiDefaults.some(item => item.subject === '收藏'));
  trial.close();
  trial = open();
  assert.equal(trial.view().kernel.current.userDecisions.find(item => item.subject === '收藏')?.decisionStatus, 'rejected');
  const viewTurn = await trial.submit({ requestId: 'view', text: '把资料区整理一下' });
  assert.equal(viewTurn.result.presentationOnly, true);
  assert.equal(trial.view().kernel.preview.presentationOnly, true);
  assert.notDeepEqual(trial.view().kernel.preview.presentation, presentation);
  assert.equal(trial.view().kernel.current.number, 1);
  const followup = seen.find(data => data.text === '把资料区整理一下');
  assert.ok(followup.recordedDecisions.some(item => item.subject === '收藏' && item.decisionStatus === 'rejected'));
  trial.close();
});

test('a failed native redraw cannot turn a fallback page into a successful style change', async t => {
  const root = dirname(tempFile(t));
  const file = join(root, 'kernel', 'working.sqlite');
  const contract = example();
  contract.entities.push({ id: 'other', fields: [{ id: 'name', type: 'text' }] });
  contract.scenarios = [{ id: 'createItem', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const presentation = deriveFallbackPresentation(contract);
  const chat = async turns => {
    const data = JSON.parse(turns.at(-1).content);
    return { content: data.previousPresentation ? '<html>invalid native output</html>'
      : JSON.stringify({ contractDelta: {}, labels: {}, design: {} }), usage: { total_tokens: 15 } };
  };
  const trial = createKernelTrial(root, { orchestration: true, modelClient: { chat } });
  t.after(() => trial.close());
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, presentation, html: renderPresentationHtml({ contract, presentation }), verification: {
    aligned: true, disagreements: [], scenarios: contract.scenarios, passedIds: ['createItem'], sources: contract.sources,
  } });
  await assert.rejects(trial.submit({ requestId: 'view', text: '把资料区整理一下' }), { code: 'UI_INVALID' });
  assert.equal(trial.view().kernel.preview, undefined);
  assert.deepEqual(trial.view().kernel.current.presentation, presentation);
});

for (const failure of ['invalid-response', 'transport']) test(`veto ${failure} is not retried and the decision remains blocked after reopening`, async t => {
  const root = dirname(tempFile(t));
  const file = join(root, 'kernel', 'working.sqlite');
  const calls = [];
  const contract = example();
  contract.entities.push({ id: 'other', fields: [{ id: 'name', type: 'text' }] });
  contract.scenarios = [{ id: 'createItem', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const chat = async turns => {
    const data = JSON.parse(turns.at(-1).content);
    calls.push(data);
    if (data.operationRefs) {
      if (failure === 'transport') throw Object.assign(new Error('offline'), { code: 'network' });
      return { content: 'not JSON', usage: { total_tokens: 15 } };
    }
    return { content: JSON.stringify({ contractDelta: {}, labels: {}, design: {} }), usage: { total_tokens: 15 } };
  };
  const open = () => createKernelTrial(root, { orchestration: true, modelClient: { chat }, inspect: async () => ({ controls: [] }) });
  let trial = open();
  t.after(() => trial.close());
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, presentation: deriveFallbackPresentation(contract), html: '<html><body></body></html>', verification: {
    aligned: true, disagreements: [], scenarios: contract.scenarios, passedIds: ['createItem'], sources: contract.sources,
  } });
  await assert.rejects(trial.submit({ requestId: 'veto', text: '不要收藏功能。' }), { code: 'UNVERIFIED_CHANGE' });
  assert.equal(calls.length, 2);
  assert.equal(calls.filter(item => item.operationRefs).length, 1);
  const usage = readdirSync(root, { recursive: true }).filter(name => name.endsWith('usage.jsonl'))
    .flatMap(name => readFileSync(join(root, name), 'utf8').trim().split('\n').map(JSON.parse));
  assert.equal(usage.filter(row => row.event === 'call' && row.stage === 'decisionReview').length, 1);
  assert.equal(usage.filter(row => row.event === 'call').length, 2);
  trial.close();
  trial = open();
  assert.equal(trial.turns().at(-1).status, 'blocked');
  assert.equal(trial.view().kernel.current.userDecisions.find(item => item.subject === '收藏')?.decisionStatus, 'rejected');
  assert.equal(trial.view().kernel.current.number, 1);
});

test('only an explicitly named reversal is previewed, discarded or adopted, with user sources independently supplied', async t => {
  const root = dirname(tempFile(t));
  const file = join(root, 'kernel', 'working.sqlite');
  const contract = example();
  contract.queries[0].fields = ['_id', 'qty'];
  mkdirSync(dirname(file), { recursive: true });
  contract.entities.push({ id: 'other', fields: [{ id: 'name', type: 'text' }] });
  contract.scenarios = [{ id: 'createItem', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  ] }];
  const candidate = structuredClone(contract);
  candidate.sources.push({ id: 'restore', text: '现在恢复收藏功能。' });
  candidate.commands.push({ ...structuredClone(contract.commands[0]), id: 'bookmark', sources: ['restore'] });
  candidate.scenarios.push({ id: 'bookmarkItem', sources: ['restore'], steps: [
    { actor: alice, command: 'bookmark', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  ] });
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, presentation: deriveFallbackPresentation(contract), html: '<html><body><h1>Existing page</h1></body></html>', verification: {
    aligned: true, disagreements: [], scenarios: contract.scenarios, passedIds: ['createItem'], sources: contract.sources,
  } });
  const reviews = [];
  const chat = async turns => {
    const data = JSON.parse(turns.at(-1).content);
    if (data.operationRefs) return { content: JSON.stringify({ status: 'absent', reviewedRefs: data.operationRefs, viewReviewed: true }), usage: { total_tokens: 15 } };
    if (data.text === '当前有哪些功能？') return { content: JSON.stringify({ turn: { reply: '当前已有记录功能。' } }), usage: { total_tokens: 15 } };
    if (data.sources) {
      reviews.push(data.sources.map(source => source.text));
      const source = data.sources.find(source => source.text === '现在恢复收藏功能。');
      return { content: JSON.stringify({ scenarios: [{ id: 'independentBookmark', sources: [source.id], steps: [
        { actor: alice, command: 'bookmark', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
        { actor: alice, command: 'bookmark', input: { qty: 11 }, expect: { status: 'denied', code: 'INVARIANT', ruleId: 'bound' } },
        { actor: alice, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 3 }] } },
      ] }], ...(data.vetoReview && { vetoChecks: data.vetoReview.pairs.map(pair => ({ ...pair, verdict: 'unrelated' })) }) }), usage: { total_tokens: 15 } };
    }
    if (data.contract) return { content: '<html><body><h1>Updated page</h1></body></html>', usage: { total_tokens: 15 } };
    if (data.text?.startsWith('不要')) return { content: JSON.stringify({ contractDelta: {}, labels: {}, design: {} }), usage: { total_tokens: 15 } };
    return { content: JSON.stringify({ contract: candidate, labels: { commands: { bookmark: '收藏' } } }), usage: { total_tokens: 15 } };
  };
  const open = () => createKernelTrial(root, { orchestration: true, modelClient: { chat }, inspect: async () => ({ controls: [] }),
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } } });
  let trial = open();
  t.after(() => trial.close());
  await trial.submit({ requestId: 'before-veto', text: '当前有哪些功能？', intent: 'question' });
  await trial.submit({ requestId: 'reject-bookmark', text: '不要收藏功能。' });
  await trial.submit({ requestId: 'reject-reminder', text: '不要提醒功能。' });
  const status = spec => Object.fromEntries(spec.userDecisions.map(item => [item.subject, item.decisionStatus]));
  const historyStatus = id => status(trial.turns().find(turn => turn.requestId === id).understanding);
  assert.deepEqual(historyStatus('before-veto'), {});
  assert.deepEqual(historyStatus('reject-bookmark'), { 收藏: 'rejected' });
  assert.deepEqual(historyStatus('reject-reminder'), { 收藏: 'rejected', 提醒: 'rejected' });
  assert.deepEqual(status(trial.view().kernel.current), { 收藏: 'rejected', 提醒: 'rejected' });
  const first = await trial.submit({ requestId: 'restore-discarded', text: '现在恢复收藏功能。' });
  assert.equal(first.result.reacceptedDefaults.length, 1);
  assert.deepEqual(status(trial.view().kernel.current), { 收藏: 'rejected', 提醒: 'rejected' });
  assert.deepEqual(status(trial.view().kernel.preview), { 收藏: 'accepted', 提醒: 'rejected' });
  assert.deepEqual(historyStatus('restore-discarded'), { 收藏: 'accepted', 提醒: 'rejected' });
  assert.ok(reviews[0].includes('不要收藏功能。'));
  assert.ok(reviews[0].includes('不要提醒功能。'));
  trial.action({ method: 'discard', session: trial.view().kernel.session, previewRequestId: 'restore-discarded' });
  assert.deepEqual(status(trial.view().kernel.current), { 收藏: 'rejected', 提醒: 'rejected' });
  assert.deepEqual(historyStatus('reject-bookmark'), { 收藏: 'rejected' });
  const second = await trial.submit({ requestId: 'restore-adopted', text: '现在恢复收藏功能。' });
  assert.equal(second.result.reacceptedDefaults.length, 1);
  trial.action({ method: 'adopt', session: trial.view().kernel.session, previewRequestId: 'restore-adopted' });
  assert.deepEqual(status(trial.view().kernel.current), { 收藏: 'accepted', 提醒: 'rejected' });
  assert.deepEqual(historyStatus('before-veto'), {});
  assert.deepEqual(historyStatus('reject-bookmark'), { 收藏: 'rejected' });
  assert.deepEqual(historyStatus('reject-reminder'), { 收藏: 'rejected', 提醒: 'rejected' });
  assert.deepEqual(historyStatus('restore-discarded'), { 收藏: 'accepted', 提醒: 'rejected' });
  assert.deepEqual(historyStatus('restore-adopted'), { 收藏: 'accepted', 提醒: 'rejected' });
  trial.close();
  trial = open();
  assert.deepEqual(status(trial.view().kernel.current), { 收藏: 'accepted', 提醒: 'rejected' });
  assert.deepEqual(historyStatus('before-veto'), {});
  assert.deepEqual(historyStatus('reject-bookmark'), { 收藏: 'rejected' });
  assert.deepEqual(historyStatus('reject-reminder'), { 收藏: 'rejected', 提醒: 'rejected' });
  assert.deepEqual(historyStatus('restore-discarded'), { 收藏: 'accepted', 提醒: 'rejected' });
  assert.deepEqual(historyStatus('restore-adopted'), { 收藏: 'accepted', 提醒: 'rejected' });
});

test('guarded production role review receives chronological user statements and actual answers, never generated questions', {
  skip: typeof expectation.reviewCandidateRoleContinuity !== 'function' && 'requires the role colleague’s independent review',
}, async t => {
  const root = dirname(tempFile(t));
  const file = join(root, 'kernel', 'working.sqlite');
  const contract = example();
  contract.entities.push({ id: 'other', fields: [{ id: 'name', type: 'text' }] });
  const original = contract.sources[0].text;
  const answer = 'A member may change only their own record.';
  const question = 'Should everyone edit every record?';
  // The old contract may omit an actual answer that independent verification
  // did retain; the generated question itself is not a user statement.
  contract.sources.push({ id: 'question', text: question });
  contract.scenarios = [{ id: 'createItem', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  ] }];
  mkdirSync(dirname(file), { recursive: true });
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, presentation: deriveFallbackPresentation(contract), html: '<html><body>Existing</body></html>', verification: {
    aligned: true, disagreements: [], scenarios: contract.scenarios, passedIds: ['createItem'], sources: [
      { id: 'request', text: original }, { id: 'answer', text: answer }, { id: 'question', text: question, kind: 'question' },
    ],
  } });
  writeFileSync(join(root, 'kernel', 'conversation.json'), JSON.stringify({ authoring: 'rdl', turns: [
    { requestId: 'initial', initial: true, status: 'prototype', text: original, result: { intake: { questions: [{ text: question }] } } },
    { requestId: 'answer', status: 'answered', text: '', answers: [{ text: answer }], result: {} },
    { requestId: 'repeat', status: 'answered', text: original, result: {} },
  ] }));
  const addition = 'Add a separate external auditor.';
  const candidate = structuredClone(contract);
  candidate.roles.push('auditor');
  candidate.sources.push({ id: 'addition', text: addition });
  const roleContinuity = [{ role: 'auditor', relation: 'independent', citations: [{ source: 'addition', quote: addition }], exceptions: [] }];
  let reviewInput;
  const chat = async turns => {
    const data = JSON.parse(turns.at(-1).content);
    if (data.previousRoles && data.roles) {
      reviewInput = data;
      return { content: JSON.stringify({ roleContinuity }), usage: { total_tokens: 15 } };
    }
    if (data.sources) return { content: JSON.stringify({ scenarios: [{ id: 'independent', sources: ['request'], steps: contract.scenarios[0].steps }] }), usage: { total_tokens: 15 } };
    if (data.contract) return { content: '<html><body>Updated</body></html>', usage: { total_tokens: 15 } };
    return { content: JSON.stringify({ contract: candidate, roleContinuity }), usage: { total_tokens: 15 } };
  };
  const trial = createKernelTrial(root, { orchestration: true, modelClient: { chat }, inspect: async () => ({ controls: [] }),
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } } });
  t.after(() => trial.close());
  await trial.submit({ requestId: 'add-role', text: addition, session: trial.view().kernel.session }).catch(() => {});
  assert.ok(reviewInput, 'the actual service must invoke the independent role review');
  assert.deepEqual(reviewInput.sources.map(source => source.text), [original, answer, original, addition]);
  assert.ok(!reviewInput.sources.some(source => source.text === question));
});

test('an unresolved empty mixed edit persists as blocked across reopening', async t => {
  const root = dirname(tempFile(t));
  const file = join(root, 'kernel', 'working.sqlite');
  mkdirSync(dirname(file), { recursive: true });
  const contract = example();
  contract.entities.push({ id: 'other', fields: [{ id: 'name', type: 'text' }] });
  contract.scenarios = [{ id: 'createItem', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
  ] }];
  openKernel(contract, { filename: file }).close();
  startTrial(file, { contract, html: '<html><body>Existing</body></html>', verification: {
    aligned: true, disagreements: [], scenarios: contract.scenarios, passedIds: ['createItem'], sources: contract.sources,
  } });
  const chat = async () => ({ content: JSON.stringify({ contractDelta: {}, labels: {}, design: {} }), usage: { total_tokens: 15 } });
  const open = () => createKernelTrial(root, { orchestration: true, modelClient: { chat },
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } } });
  let trial = open();
  t.after(() => trial.close());
  const text = '不要收藏功能，同时增加审批。';
  const outcome = await trial.submit({ requestId: 'unimplemented', text }).catch(error => error);
  assert.equal(outcome.code, 'UNVERIFIED_CHANGE', JSON.stringify(outcome));
  assert.equal(trial.turns().at(-1).status, 'blocked');
  assert.equal(trial.view().kernel.unimplemented.at(-1).quotes[0], text);
  assert.equal(trial.view().kernel.preview, undefined);
  trial.close();
  trial = open();
  assert.equal(trial.turns().at(-1).status, 'blocked');
  assert.equal(trial.view().kernel.unimplemented.at(-1).quotes[0], text);
});
