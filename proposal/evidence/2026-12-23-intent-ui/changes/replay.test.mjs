import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { createApp } from '../../../../code/agent-v1/server/index.mjs';
import { base, currentCard, answerBody } from '../../../../code/studio-prototype/src/kernel-client.mjs';
import { inspectKernel } from '../../../../code/studio-prototype/src/kernel-inspector.mjs';

const question = (text, first, second) => ({ text, options: [first, second], reason: '便于不同人员协作。' });
const repairQuestions = [
  question('待结单工单由谁查看？', '仅报修人可看待结单', '处理人员可看待结单，报修人只看本人提交'),
  question('哪些人提交与结单？', '所有人都可提交及结单', '仅报修人提交，由处理人员结单'),
];
const signupQuestions = [
  question('报名明细谁可查？', '所有成员都可以查全部报名明细', '成员只查看本人的报名明细'),
  question('谁能开活动，谁能报名？', '成员也能开活动', '主持人开活动，成员报名'),
];
const repairReplies = [repairQuestions[0].options[1], '报修同事提交工单。\n处理人员可以结单，不替同事报修。'];
const signupReplies = [signupQuestions[0].options[1], '主持人输入名额并开放活动。\n成员自行提交本人的报名人数。'];
const styling = '只把报修页标题改成蓝色，字号、流程和规则都保留。';
const feedback = '另外限制一笔报名的人数，活动总名额和明细可见范围保持不变。';
const feedbackQuestions = [question('一笔报名最多几人？', '一笔最多 1 人', '一笔最多 4 人')];
const limitReply = '每笔报名最多 2 人。\n原有的活动总名额仍适用。';

function workVersion(name, replies, read, actions) {
  const fixture = new URL('../../../../code/kernel/test/fixtures/' + name + '/contract.json', import.meta.url);
  const contract = JSON.parse(readFileSync(fixture, 'utf8'));
  contract.sources.push({ id: 'visible', text: replies[0] }, { id: 'operators', text: replies[1] });
  contract.queries.find(q => q.id === read).sources.push('visible');
  for (const command of contract.commands.filter(c => actions.includes(c.id))) command.sources.push('operators');
  return contract;
}

// Fixed page for the production page checker. Business commands below use the real trial API.
function page(title, query, entity) {
  return '<html><head><title>' + title + '</title><style>h1{color:#222222}</style></head>' +
    '<body><h1>' + title + '</h1><ul></ul><script>' +
    'async function render(){const {rows=[]}=await aisep.query(' + JSON.stringify(query) + ');' +
    'document.querySelector("ul").replaceChildren(...rows.map(row=>{' +
    'const li=document.createElement("li");li.dataset.aisepEntity=' + JSON.stringify(entity) + ';' +
    'li.dataset.aisepId=row._id;li.textContent=Object.values(row).join(" / ");return li}))}' +
    'aisep.onChange(render);render();</script></body></html>';
}

function limitChecks() {
  const host = { id: 'h', roles: ['host'] }, a = { id: 'a', roles: ['member'] }, b = { id: 'b', roles: ['member'] };
  const signup = (actor, people, code) => ({ actor, command: 'join', input: { id: 1, people },
    expect: code ? { status: 'denied', code, ruleId: 'join' } : { status: 'ok', id: 1 } });
  return { id: 'perSubmission', steps: [
    { actor: host, command: 'open', input: { capacity: 3 }, expect: { status: 'ok', id: 1 } },
    signup(a, 3, 'GUARD'), signup(a, 2), signup(b, 2, 'GUARD'), signup(b, 1),
    { actor: b, query: 'events', expect: { status: 'ok', rows: [{ _id: 1, capacity: 3, used: 3 }] } },
    { actor: b, query: 'entries', expect: { status: 'ok', rows: [{ eventId: 1, people: 1 }] } },
  ] };
}

const zh = (cn, en) => cn;
const opening = contract => contract.sources[0].text;
const sourceTexts = contract => contract.sources.map(source => source.text);
const decisionTexts = (questions, replies) => questions.map((q, i) => ({ text: q.text, answer: replies[i] }));

function assertRound(state, round, request, replies, expected) {
  const result = inspectKernel({ ...state, round }, zh);
  assert.equal(result.journey.state, expected);
  assert.equal(result.origin.text, request);
  assert.deepEqual(result.journey.questions.map(q => q.answer), replies);
  if (expected === 'inactive') assert.equal(result.livePage, false);
  return result;
}

test('two synthetic Studio projects keep submitted answers, trial rows and V1 through preview, discard and restart', { timeout: 90000 }, async t => {
  const repair = workVersion('repair', repairReplies, 'tickets', ['report', 'close']);
  const signup = workVersion('signup', signupReplies, 'entries', ['open', 'join']);
  const repairPage = page('报修工单', 'tickets', 'ticket');
  const signupPage = page('活动报名', 'events', 'event');
  const restyled = repairPage.replace('#222222', '#124adb');
  const next = structuredClone(signup);
  next.sources.push({ id: 'change', text: feedback }, { id: 'limit', text: limitReply });
  const joinOp = next.commands.find(c => c.id === 'join');
  joinOp.guard = ['and', joinOp.guard, ['lte', ['input', 'people'], 2]];
  joinOp.sources.push('limit');
  next.scenarios = [{ ...limitChecks(), sources: ['quota', 'limit'] }];
  const independent = contract => ({ scenarios: contract.scenarios.map(s => ({ ...s, sources: ['s1'] })) });
  const scheduled = [
    ['repair intake', { decisions: repairQuestions }], ['signup intake', { decisions: signupQuestions }],
    ['repair contract', repair], ['repair expectations', independent(repair)], ['repair page', repairPage],
    ['signup contract', signup], ['signup expectations', independent(signup)], ['signup page', signupPage],
    ['style intent', { feedback: 'appearance', cosmetic: true }], ['style page', restyled],
    ['feedback card', { decisions: feedbackQuestions }], ['signup change', next],
    ['signup change expectations', { scenarios: [{ ...limitChecks(), sources: ['s1', 's8'] }] }],
  ];
  const seen = [], unexpected = [], outcome = [];
  const temp = resolve(tmpdir());
  const dataRoot = await mkdtemp(join(temp, 'aisep-change-evidence-'));
  assert.equal(dirname(dataRoot), temp);
  let app, url;
  const modelClient = {
    async chat(turns) {
      const input = JSON.parse(turns.at(-1).content);
      const stub = scheduled[seen.length];
      if (!stub || input.failure) {
        unexpected.push({ stage: stub?.[0], text: input.text ?? input.request, failure: input.failure });
        throw new Error('No fixed correction or extra reply is authorized');
      }
      seen.push({ label: stub[0], input });
      return { content: typeof stub[1] === 'string' ? stub[1] : JSON.stringify(stub[1]), usage: { total_tokens: 12 } };
    },
  };
  async function start() {
    app = createApp({ dataRoot, loadEnv: false, localWorkspaceConfig: false, newTrialBackend: 'kernel',
      requirementsWorkflow: false, modelClient });
    const port = await app.listen({ host: '127.0.0.1', port: 0 });
    assert.ok(![4383, 4385].includes(port));
    url = 'http://127.0.0.1:' + port;
  }
  t.after(async () => {
    t.diagnostic(JSON.stringify({ replies: seen.map(r => r.label), unexpected, outcome }));
    await app?.close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  await start();

  async function send(path, body, error) {
    const response = await fetch(url + path, {
      redirect: 'error', signal: AbortSignal.timeout(15000),
      ...(body && { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(body) }),
    });
    const result = path.includes('/kernel-frame?') && response.ok ? await response.text() : await response.json();
    const step = [path.split('/').at(-1).split('?')[0], body?.requestId ?? body?.method, body?.actor].filter(Boolean).join(' ');
    assert.equal(response.status, error ? 409 : 200, step + ' ' + (result.error ?? '') + ' ' + (result.message ?? ''));
    if (error) assert.equal(result.error, error, step);
    return result;
  }
  const create = async title => {
    const { project } = await send('/api/projects', { title });
    assert.equal(project.trialBackend, 'kernel');
    return project.id;
  };
  const snapshot = async id => ({
    ...await send(base(id) + '/workbench'), ...await send(base(id) + '/conversation'),
  });
  const conversation = (id, requestId, body, error) => send(base(id) + '/conversation', { requestId, ...body }, error);
  const action = (id, view, method, body, error) => send(base(id) + '/kernel', { method, session: view.session, ...body }, error);
  const command = (id, view, actor, name, input) => action(id, view, 'command', { actor, id: name, input });
  const query = (id, view, actor, name) => action(id, view, 'query', { actor, id: name });
  const frame = (id, view, error) => send(base(id) + '/kernel-frame?session=' + view.session, undefined, error);
  const review = (id, view, error) => action(id, view, 'export', { number: view.current.number, hash: view.working.hash }, error);
  const db = id => readFileSync(join(app.store.projectDir(id), 'kernel', 'working.sqlite'));

  assert.deepEqual((await send('/api/projects')).projects, []);
  const a = await create('报修回放'), b = await create('报名回放');
  const cases = [[a, repair, repairReplies, repairQuestions], [b, signup, signupReplies, signupQuestions]];
  const cards = [];
  for (const [id, contract] of cases) {
    const { turn } = await conversation(id, 'first-card', { text: opening(contract) });
    cards.push(turn.result.intake);
    assert.equal(turn.status, 'clarification');
  }
  assert.notEqual(cards[0].hash, cards[1].hash);
  await app.close();
  await start();
  const answer = (card, replies) => answerBody(card, Object.fromEntries(card.questions.map((q, i) => [q.id, replies[i]])));
  await conversation(b, 'wrong-card', answer(cards[0], repairReplies), 'STALE_CARD');
  assert.equal(seen.length, 2);
  for (const [[id, contract, replies, questions], card] of cases.map((entry, i) => [entry, cards[i]])) {
    assert.deepEqual(currentCard((await snapshot(id)).turns), card);
    const body = answer(card, replies);
    const { turn } = await conversation(id, 'initial-answer', body);
    assert.equal(turn.status, 'prototype');
    assert.deepEqual(turn.answers, body.answers);
    const state = await snapshot(id);
    assert.equal(state.kernel.current.verification.aligned, true);
    assert.deepEqual(sourceTexts(state.kernel.current.contract), [opening(contract), ...replies]);
    assert.deepEqual(state.turns[0].result.intake.questions.map(q => q.options[0].text), questions.map(q => q.options[0]));
    assert.equal(assertRound(state, 0, opening(contract), replies, 'current').version, 1);
  }

  const beforeA = await snapshot(a), beforeB = await snapshot(b);
  const originalA = beforeA.kernel, originalB = beforeB.kernel;
  for (const [actor, title] of [['employee-1', '滴漏'], ['employee-2', '门灯']])
    assert.equal((await command(a, originalA, actor, 'report', { title })).status, 'ok');
  assert.equal((await command(a, originalA, 'repairer-1', 'close', { id: 2 })).status, 'ok');
  const repairReads = async view => ({
    own: (await query(a, view, 'employee-2', 'tickets')).rows,
    closer: (await query(a, view, 'repairer-1', 'tickets')).rows,
    other: (await query(a, view, 'repairer-2', 'tickets')).rows,
  });
  const tickets = await repairReads(originalA);
  assert.deepEqual(tickets.own, [{ _id: 2, title: '门灯', closedBy: 'repairer-1' }]);
  assert.deepEqual(tickets.closer.map(r => r._id), [1, 2]);
  assert.deepEqual(tickets.other.map(r => r._id), [1]);
  assert.equal((await command(a, originalA, 'repairer-2', 'close', { id: 2 })).code, 'TARGET');
  for (const capacity of [8, 6]) assert.equal((await command(b, originalB, 'host-1', 'open', { capacity })).status, 'ok');
  assert.equal((await command(b, originalB, 'member-1', 'join', { id: 1, people: 3 })).status, 'ok');
  const signupReads = async view => ({
    events: (await query(b, view, 'host-1', 'events')).rows,
    own: (await query(b, view, 'member-1', 'entries')).rows,
    other: (await query(b, view, 'member-2', 'entries')).rows,
  });
  const events = await signupReads(originalB);
  assert.deepEqual(events, { events: [{ _id: 1, capacity: 8, used: 3 }, { _id: 2, capacity: 6, used: 0 }],
    own: [{ eventId: 1, people: 3 }], other: [] });
  assert.equal((await query(b, originalB, 'host-1', 'entries')).code, 'ROLE');
  const originals = [db(a), db(b)];
  const frames = [await frame(a, originalA), await frame(b, originalB)];
  assert.equal(seen.length, 8, 'ordinary writes, reads, frames and checks cost zero replies');

  await conversation(a, 'style', { text: styling });
  const draftA = await snapshot(a);
  assert.equal(draftA.kernel.preview.presentationOnly, true);
  assert.equal(draftA.kernel.preview.number, 1);
  assert.deepEqual(draftA.kernel.preview.changes, []);
  assert.deepEqual(draftA.kernel.preview.contract, originalA.current.contract);
  assert.deepEqual(draftA.kernel.preview.verification, originalA.current.verification);
  assert.equal(await frame(a, draftA.kernel), frames[0].replace('#222222', '#124adb'));
  assert.deepEqual(await repairReads(draftA.kernel), tickets);
  assert.equal((await command(a, draftA.kernel, 'employee-2', 'report', { title: '仅样式预览' })).status, 'ok');
  assert.deepEqual((await repairReads(draftA.kernel)).own.map(r => r._id), [2, 3]);
  assertRound(draftA, 1, styling, [], 'preview');
  await review(a, draftA.kernel, 'PREVIEW_ACTIVE');

  const { turn } = await conversation(b, 'edit-card', { text: feedback });
  assert.equal(turn.status, 'clarification');
  const editCard = currentCard((await snapshot(b)).turns);
  assert.deepEqual(editCard.working, originalB.working);
  await review(b, originalB, 'EXPORT_CONFIRMATION');
  const edit = answer(editCard, [limitReply]);
  const changed = (await conversation(b, 'edit-answer', edit)).turn;
  assert.deepEqual(changed.answers, edit.answers);
  assert.equal(changed.result.stageSummary.uiAttempts, 0);
  const draftB = await snapshot(b);
  assert.deepEqual(draftB.kernel.preview.changes, [{ group: 'commands', id: 'join', kind: 'changed' }]);
  assert.equal(draftB.kernel.preview.verification.aligned, true);
  assert.equal(await frame(b, draftB.kernel), frames[1]);
  assertRound(draftB, 1, feedback, [limitReply], 'preview');
  const joinTrial = people => command(b, draftB.kernel, 'member-2', 'join', { id: 1, people });
  assert.equal((await joinTrial(3)).code, 'GUARD');
  assert.deepEqual(await signupReads(draftB.kernel), events);
  assert.equal((await joinTrial(2)).status, 'ok');
  assert.equal((await joinTrial(2)).status, 'ok');
  assert.equal((await joinTrial(2)).code, 'GUARD');
  assert.equal((await joinTrial(1)).status, 'ok');
  const filled = await signupReads(draftB.kernel);
  assert.deepEqual(filled.events.map(row => row.used), [8, 0]);
  assert.deepEqual(filled.own, events.own);
  assert.deepEqual(filled.other.map(row => row.people), [2, 2, 1]);
  await review(b, draftB.kernel, 'PREVIEW_ACTIVE');

  // Both projects have an active preview. Reusing the other's session must fail before any application or discard.
  await action(b, draftA.kernel, 'adopt', {}, 'STALE_BASE');
  await action(a, draftB.kernel, 'discard', {}, 'STALE_BASE');
  assert.equal((await snapshot(a)).kernel.preview.request, 'style');
  assert.equal((await snapshot(b)).kernel.preview.request, 'edit-answer');
  assert.deepEqual(db(a), originals[0]);
  assert.deepEqual(db(b), originals[1]);
  assert.equal(seen.length, 13);
  outcome.push({ repair: { closed: tickets.own[0], otherCanRead: tickets.other.map(r => r._id) },
    signup: { baseUsed: [3, 0], previewUsed: [8, 0], previewEntries: [2, 2, 1], denial: 'GUARD' },
    wrongCard: 'STALE_CARD', wrongProject: 'STALE_BASE', reviewWithPreview: 'PREVIEW_ACTIVE' });

  for (const [id, draft] of [[a, draftA], [b, draftB]]) {
    await action(id, draft.kernel, 'discard');
    await frame(id, draft.kernel, 'STALE_BASE');
  }
  const afterDiscard = [await snapshot(a), await snapshot(b)];
  await app.close();
  await start();
  for (const [i, [id, contract, replies]] of cases.entries()) {
    const original = [originalA, originalB][i], state = await snapshot(id);
    assert.equal(state.kernel.preview, undefined);
    assert.equal(state.kernel.canPreview, true);
    assert.notEqual(state.kernel.session, afterDiscard[i].kernel.session);
    assert.deepEqual(state.kernel.working, original.working);
    assert.deepEqual(state.kernel.current, original.current);
    assert.deepEqual(state.kernel.history, original.history);
    assert.equal(state.kernel.current.number, 1);
    assert.deepEqual(state.turns, afterDiscard[i].turns);
    assert.equal(currentCard(state.turns), null);
    assert.equal(await frame(id, state.kernel), frames[i]);
    assert.deepEqual(db(id), originals[i]);
    assertRound(state, 0, opening(contract), replies, 'current');
    assertRound(state, 1, i ? feedback : styling, i ? [limitReply] : [], 'inactive');
    await review(id, state.kernel, 'EXPORT_CONFIRMATION');
    await action(id, afterDiscard[i].kernel, 'export', { number: 1, hash: original.working.hash }, 'STALE_BASE');
    assert.equal(existsSync(join(app.store.projectDir(id), 'exports')), false);
    const usage = readdirSync(join(app.store.projectDir(id), 'kernel'), { recursive: true })
      .filter(name => name.endsWith('usage.jsonl'))
      .flatMap(name => readFileSync(join(app.store.projectDir(id), 'kernel', name), 'utf8').trim().split('\n').map(JSON.parse));
    assert.equal(usage.length, i ? 7 : 6);
    assert.ok(usage.every(row => row.mode === 'simulated' && row.event === 'call' && row.retry === 0 && row.tokens === 12));
    outcome.push({ project: i ? 'signup' : 'repair', stages: usage.map(r => r.stage), simulatedTokens: usage.length * 12,
      restart: { version: 1, history: state.kernel.history.length, attempts: state.turns.length, preview: 'inactive' } });
  }
  assert.deepEqual(await repairReads((await snapshot(a)).kernel), tickets);
  assert.deepEqual(await signupReads((await snapshot(b)).kernel), events);
  const reopened = (await action(b, (await snapshot(b)).kernel, 'preview')).kernel;
  assert.equal(reopened.preview.request, 'edit-answer');
  assert.deepEqual(await signupReads(reopened), events);
  await action(b, reopened, 'discard');
  assert.deepEqual(db(b), originals[1]);

  const inputs = Object.fromEntries(seen.map(({ label, input }) => [label, input]));
  for (const [label, contract, replies, questions] of [
    ['repair', repair, repairReplies, repairQuestions], ['signup', signup, signupReplies, signupQuestions],
  ]) {
    assert.deepEqual(inputs[label + ' contract'].decisions, decisionTexts(questions, replies));
    assert.equal(inputs[label + ' contract'].text, opening(contract));
    assert.deepEqual(inputs[label + ' expectations'].sources.map(s => s.text),
      [opening(contract), ...questions.flatMap((q, i) => [q.text, replies[i]])]);
  }
  assert.deepEqual(inputs['signup change'].decisions, decisionTexts(feedbackQuestions, [limitReply]));
  assert.equal(inputs['signup change'].text, feedback);
  assert.deepEqual(inputs['signup change expectations'].sources.map(s => s.text),
    [opening(signup), ...signupQuestions.flatMap((q, i) => [q.text, signupReplies[i]]),
      feedback, feedbackQuestions[0].text, limitReply]);
  const downstream = JSON.stringify(seen.filter(r => !/intake|feedback card/.test(r.label)));
  for (const option of [...repairQuestions, ...signupQuestions, ...feedbackQuestions].map(q => q.options[0]))
    assert.ok(!downstream.includes(option), 'unselected option leaked: ' + option);
  assert.equal(seen.length, scheduled.length, 'restart, reads, review, discard and explicit re-preview cost zero replies');
  assert.deepEqual(unexpected, []);
});
