import assert from 'node:assert/strict';
import { mkdtempDisposableSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../../server/index.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { defaultsReviewAccepted, prepareStudioDelivery } from '../../server/core/kernel-delivery-evidence.mjs';
import { fileHash } from '../export/release-record.mjs';
import { journal, original, answer, postJson, seedLibrary } from './kernel-library-fixture.mjs';

async function studio(directory) {
  let calls = 0;
  const app = createApp({ dataRoot: directory, engine: 'v2', newTrialBackend: 'kernel', loadEnv: false,
    orchestration: true, modelClient: { chat: async () => { calls++; throw Error('unexpected model call'); } } });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const project = (await (await postJson(app.baseUrl + '/api/projects', { title: '合成的交付测试' })).json()).project;
  const fixture = seedLibrary(app.store.projectDir(project.id));
  const endpoint = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  return { app, project, fixture, endpoint, calls: () => calls, [Symbol.asyncDispose]: () => app.close() };
}

async function snapshot(endpoint) { return (await (await fetch(endpoint + '/workbench')).json()).kernel; }
const exportBody = snap => ({ method: 'export', session: snap.session, number: snap.current.number,
  hash: snap.working.hash, confirmed: true });
function changeVerification(fixture, edit) {
  using db = new DatabaseSync(fixture.database);
  const spec = JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec);
  edit(spec.verification);
  db.prepare('UPDATE _versions SET spec=? WHERE number=1').run(JSON.stringify(spec));
}

test('an empty defaults review accepts an omitted or matching approval only', () => {
  const current = { number: 1, contract: { commands: [], queries: [], scenarios: [], sources: [] } };
  const review = prepareStudioDelivery({ current, versions: [current], turns: [] }).review;
  const approval = { confirmed: true, version: review.version, hash: review.hash, reviewDigest: review.digest, reviewedIds: [] };
  assert.equal(review.status, 'none');
  assert.equal(defaultsReviewAccepted(review, undefined), true);
  assert.equal(defaultsReviewAccepted(review, approval), true);
  for (const invalid of [null, {}, { ...approval, confirmed: false }, { ...approval, version: review.version + 1 },
    { ...approval, hash: 'stale' }, { ...approval, reviewDigest: 'stale' },
    { ...approval, reviewedIds: ['removed'] }, { ...approval, reviewedIds: null }]) {
    assert.equal(defaultsReviewAccepted(review, invalid), false, JSON.stringify(invalid));
  }
  const withItem = { ...review, items: [{ id: 'd' }] };
  assert.equal(defaultsReviewAccepted(withItem, undefined), false);
  assert.equal(defaultsReviewAccepted(withItem, { ...approval, reviewedIds: ['d'] }), true);
  assert.equal(defaultsReviewAccepted(withItem, { ...approval, reviewedIds: ['d', 'd'] }), false);
});

test('a linked answered question is context, not a substitute for an adopted business source', () => {
  const original = '采购员下单，主管批准入库';
  const answer = '仓库建立物料，采购员选择已有物料';
  const question = '谁建立物料？';
  const contract = { commands: [], queries: [{ id: 'list' }], scenarios: [],
    sources: [{ id: 's1', text: original }, { id: 's2', text: answer }] };
  const scenario = { id: 'scenario', sources: ['origin', 'question', 'answer'], steps: [
    { actor: { id: 'a', roles: ['member'] }, query: 'list', expect: { status: 'ok', rows: [] } },
  ] };
  const current = { number: 1, contract, extern: {}, verification: { passedIds: ['scenario'], scenarios: [scenario],
    sources: [{ id: 'origin', text: original }, { id: 'question', kind: 'question', text: question }, { id: 'answer', text: answer }] } };
  const clarification = { requestId: 'intake', status: 'clarification', text: original,
    result: { intake: { confirmedByRequestId: 'adopted', questions: [{ id: 'q0', text: question }] } } };
  const adopted = { requestId: 'adopted', status: 'prototype', initial: true, intakeRequestId: 'intake',
    answers: [{ questionId: 'q0', text: answer }], result: {} };
  const prepare = () => prepareStudioDelivery({ current, versions: [current], turns: [clarification, adopted] });
  assert.equal(prepare().basis, 'traceable_expectations');
  assert.equal(prepare().canRunNative, true);
  adopted.answers[0].questionId = 'other';
  assert.equal(prepare().canRunNative, false);
  adopted.answers[0].questionId = 'q0';
  clarification.result.intake.confirmedByRequestId = 'other';
  assert.equal(prepare().canRunNative, false);
  clarification.result.intake.confirmedByRequestId = 'adopted';
  scenario.sources = ['question'];
  assert.equal(prepare().canRunNative, false);
  scenario.sources = ['origin', 'question', 'answer'];
  contract.sources.pop();
  assert.equal(prepare().canRunNative, false);
});

test('legacy adopted snapshots retain copy and untraceable identities without authorizing new sources or actions', () => {
  const source = { id: 'old', text: '旧版本中的业务描述' };
  const action = { actor: { id: 'a', roles: ['member'] }, query: 'list', expect: { status: 'ok', rows: [] } };
  const priorScenario = { id: 'old-case', sources: ['old'], steps: [action] };
  const prior = { number: 1, request: null, contract: { sources: [source], scenarios: [priorScenario] },
    verification: { sources: [source], scenarios: [priorScenario], passedIds: ['old-case'] } };
  const current = { number: 2, request: 'adopted', extern: {},
    contract: { sources: [source, { id: 'change', text: '已采用的变更' }], scenarios: [], commands: [], queries: [{ id: 'list' }] },
    verification: { sources: [{ id: 'renumbered', text: source.text }], passedIds: ['old-case'],
      scenarios: [{ ...structuredClone(priorScenario), sources: ['renumbered'] }] } };
  const turns = [{ requestId: 'adopted', status: 'prototype', text: '已采用的变更' }];
  const prepare = () => prepareStudioDelivery({ current, versions: [prior, current], turns });
  assert.equal(prepare().basis, 'same_source');
  assert.equal(prepare().canRunNative, true);
  current.verification.scenarios[0].steps[0].expect.rows = [{ id: 1 }];
  const adapted = prepare();
  assert.equal(adapted.basis, 'unverified_expectations');
  assert.equal(adapted.canRunNative, true);
  assert.equal(adapted.nativeAcceptance.includeLegacyUntraceable, true);
  current.verification.sources[0].text = '不相关的预期';
  assert.equal(prepare().canRunNative, false);
  current.verification.sources[0].text = source.text;
  current.verification.scenarios[0].steps[0].actor.id = 'other';
  assert.equal(prepare().canRunNative, false);
  current.verification.scenarios[0].steps[0].actor.id = 'a';
  prior.verification.passedIds = [];
  assert.equal(prepare().canRunNative, false);
  prior.verification.passedIds = ['old-case'];
  turns[0].result = { aiDefaults: [{ id: 'temporary', label: source.text }] };
  assert.equal(prepare().canRunNative, false);
  turns[0].result = {};
  current.aiDefaults = [{ id: 'current-temporary', summary: source.text }];
  assert.equal(prepare().canRunNative, false);
  delete current.aiDefaults;
  prior.request = 'linked-old';
  turns.unshift({ requestId: 'linked-old', initial: true, status: 'prototype', text: source.text });
  assert.equal(prepare().canRunNative, true);
  assert.equal(prepare().basis, 'traceable_expectations');
});

test('only adopted user wording is a traceable source; inactive defaults are not approval', () => {
  const contract = { commands: [], queries: [], scenarios: [], sources: [{ id: 'request', text: 'adopted wording' }] };
  const verification = { passedIds: ['s'], sources: [{ id: 'source', text: 'adopted wording' }],
    scenarios: [{ id: 's', sources: ['source'], steps: [{ actor: { id: 'a', roles: ['member'] }, query: 'list', expect: { status: 'ok' } }] }] };
  contract.queries.push({ id: 'list' });
  const current = { number: 1, contract, verification, extern: {} };
  const turns = [{ requestId: 'one', initial: true, status: 'prototype', text: 'adopted wording', result: {
    aiDefaults: [{ id: 'd', label: '暂定', summary: '仍需审阅', active: false, ruleRefs: ['queries.list'] }] } },
  { requestId: 'unadopted', status: 'prototype', text: 'preview wording', result: {
    aiDefaults: [{ id: 'preview', label: '预览', active: true }] } }];
  const prepared = prepareStudioDelivery({ current, versions: [current], turns });
  assert.deepEqual(prepared.nativeAcceptance.scenarioIds, ['s']);
  assert.deepEqual(prepared.review.items.map(item => item.id), ['d']);
  assert.equal(prepared.review.items[0].active, false);
  assert.equal(prepared.review.items[0].applicability, 'unknown');
  assert.equal(prepared.review.status, 'review_required');
  turns[0].result.aiDefaults[0].summary = 'adopted wording';
  assert.equal(prepareStudioDelivery({ current, versions: [current], turns }).nativeAcceptance, undefined);
  turns[0].result.aiDefaults[0].summary = '仍需审阅';
  verification.sources[0].text = 'preview wording';
  assert.equal(prepareStudioDelivery({ current, versions: [current], turns }).nativeAcceptance, undefined);
  verification.sources[0].text = 'adopted wording';
  const missingLink = prepareStudioDelivery({ current, versions: [{ ...current, request: 'missing' }], turns });
  assert.equal(missingLink.review.items.find(item => item.id === 'preview').attribution, 'unknown');
  assert.equal(missingLink.nativeAcceptance, undefined);
  const updated = { ...current, number: 2, request: 'changed', contract: { ...contract, queries: [{ id: 'list', limit: 1 }] } };
  const afterChange = prepareStudioDelivery({ current: updated, versions: [current, updated],
    turns: [...turns, { requestId: 'changed', status: 'prototype', result: {} }] });
  assert.equal(afterChange.review.items.find(item => item.id === 'd').applicability, 'unknown');
});

test('real isolated Studio delivery performs one traced local check and the package survives restart with isolated identities', { timeout: 90000 }, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h3-studio-'));
  await using s = await studio(temp.path);
  changeVerification(s.fixture, verification => {
    verification.sources.push({ id: 's2', text: answer });
    verification.scenarios = [{ id: 'ownershipAndLimit', sources: ['s1', 's2'], steps: [
      { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 4 }, expect: { status: 'ok', id: 1 } },
      { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 11 }, expect: { status: 'denied', code: 'INVARIANT', ruleId: 'bound' } },
      { actor: { id: 'b', roles: ['member'] }, query: 'own', expect: { status: 'ok', rows: [] } },
      { actor: { id: 'a', roles: ['member'] }, query: 'own', expect: { status: 'ok', rows: [
        { _id: 1, _rev: 1, _createdAt: verification.now, _createdBy: 'a', qty: 4, active: true } ] } },
    ] }];
    verification.passedIds = ['ownershipAndLimit'];
  });
  const snap = await snapshot(s.endpoint), body = exportBody(snap);
  const denied = await postJson(s.endpoint + '/kernel', { ...body, confirmed: false });
  assert.equal(denied.status, 409);
  assert.equal(existsSync(join(s.fixture.directory, 'exports')), false);
  const pending = postJson(s.endpoint + '/kernel', { ...body, requestId: 'synthetic-h3' });
  let sawRunning = false;
  for (let i = 0; i < 100; i++) {
    const runs = (await (await fetch(s.endpoint + '/conversation?orchestration=1')).json()).runs;
    if (runs.some(run => run.requestId === 'synthetic-h3' && run.status === 'running' &&
      run.nodes.some(node => node.taskId === 'acceptance.native' && node.status === 'running'))) { sawRunning = true; break; }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  const response = await pending;
  if (response.status !== 200) {
    const runs = (await (await fetch(s.endpoint + '/conversation?orchestration=1')).json()).runs;
    const failed = runs.find(run => run.requestId === 'synthetic-h3');
    assert.fail(JSON.stringify({ response: await response.json(), evidence: failed?.deliveryEvidence }));
  }
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json();
  assert.equal(sawRunning, true);
  assert.equal(result.deliveryEvidence.acceptance.status, 'passed');
  assert.equal(result.deliveryEvidence.acceptance.basis, 'traceable_expectations');
  assert.equal(result.deliveryEvidence.acceptance.independence, 'unknown');
  assert.deepEqual(result.executionEvidence.nativeAcceptance.scenarioIds, ['ownershipAndLimit']);
  assert.equal(result.executionEvidence.nativeAcceptance.report.independentScenarios, undefined);
  assert.equal(result.executionEvidence.nativeAcceptance.report.expectationSteps, 4);
  assert.equal(result.deliveryEvidence.acceptance.expectationSteps, 4);
  assert.ok(result.deliveryEvidence.acceptance.quality.total >= 1);
  assert.equal(result.deliveryEvidence.acceptance.executions, 1);
  assert.equal(result.executionEvidence.tasks.find(item => item.taskId === 'deliver').status, 'completed');
  const finishedRuns = (await (await fetch(s.endpoint + '/conversation?orchestration=1')).json()).runs;
  const finishedRun = finishedRuns.find(run => run.requestId === 'synthetic-h3');
  assert.equal(finishedRun.deliveryEvidence.acceptance.quality.source, 'baseline-default');
  assert.equal(finishedRun.events.filter(event => event.type === 'acceptance/start').length, 1);
  assert.equal(finishedRun.events.filter(event => event.type === 'acceptance/end' && event.passed === true).length, 1);
  assert.equal(result.acceptance.report.independentScenarios, undefined);
  const listedRelease = (await (await fetch(s.endpoint + '/kernel?view=sources')).json()).releases.find(item => item.id === result.releaseId);
  assert.equal(listedRelease.checks.acceptance.passed, true);
  assert.equal(listedRelease.checks.acceptance.independentScenarios, undefined);
  assert.ok(existsSync(join(result.directory, 'checks', 'acceptance.json')));
  assert.ok(existsSync(join(result.directory, 'checks', 'native-acceptance.json')));
  assert.ok(existsSync(join(result.directory, 'handoff', 'harness-receipt.json')));
  const tracedHandoff = readFileSync(join(result.directory, 'handoff', 'ACCEPTANCE.md'), 'utf8');
  assert.match(tracedHandoff, /Additional expectation scenarios\*\*: 1/u);
  assert.match(tracedHandoff, /Independence\*\*: Not established/u);
  assert.ok(new URL(s.app.baseUrl).port !== '4318' && new URL(s.app.baseUrl).port !== '4761');
  assert.ok(!existsSync(join(result.directory, 'data')));
  const pw = 'synthetic-local-test-password';
  const deliveryAction = async (action, extra = {}) => {
    const reply = await postJson(s.endpoint + '/delivery', { action, releaseId: result.releaseId, ...extra });
    assert.equal(reply.status, 200, await reply.clone().text());
    return reply.json();
  };
  for (const name of ['alpha', 'beta']) {
    await deliveryAction('createAccount', { login: name, password: pw, roles: ['member'] });
  }
  const login = async (address, name) => {
    const reply = await postJson(address + '/api/login', { login: name, password: pw });
    assert.equal(reply.status, 200);
    return { cookie: reply.headers.get('set-cookie').split(';')[0], 'content-type': 'application/json' };
  };
  {
    const app = await deliveryAction('start', { port: 0 });
    assert.equal(app.running, true);
    assert.ok(new URL(app.url).port !== '4318' && new URL(app.url).port !== '4761');
    assert.equal((await fetch(app.url + '/api/q/own')).status, 401);
    assert.equal((await postJson(app.url + '/api/login', { login: 'private-trial-actor', password: pw })).status, 401);
    const a = await login(app.url, 'alpha'), b = await login(app.url, 'beta');
    assert.deepEqual((await (await fetch(app.url + '/api/q/own', { headers: a })).json()).rows, []);
    assert.equal((await fetch(app.url + '/api/cmd/create', { method: 'POST', headers: a, body: JSON.stringify({ qty: 4 }) })).status, 200);
    assert.deepEqual((await (await fetch(app.url + '/api/q/own', { headers: b })).json()).rows, []);
    assert.equal((await deliveryAction('stop')).stopped, true);
  }
  {
    const app = await deliveryAction('start', { port: 0 });
    assert.equal(app.running, true);
    assert.ok(new URL(app.url).port !== '4318' && new URL(app.url).port !== '4761');
    const a = await login(app.url, 'alpha'), b = await login(app.url, 'beta');
    assert.deepEqual((await (await fetch(app.url + '/api/q/own', { headers: a })).json()).rows.map(row => row.qty), [4]);
    assert.deepEqual((await (await fetch(app.url + '/api/q/own', { headers: b })).json()).rows, []);
    assert.equal((await deliveryAction('stop')).stopped, true);
  }
  assert.equal(s.calls(), 0);
});

test('a changed project basis during local verification blocks delivery', { timeout: 30000 }, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h3-race-'));
  await using s = await studio(temp.path);
  {
    using db = new DatabaseSync(s.fixture.database);
    const spec = JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec);
    spec.contract.qualityContracts = [{ id: 'authIsolation', sources: ['original'], metric: 'auth_isolation_pass_rate',
      operator: 'eq', target: 100, unit: 'pct' }];
    db.prepare('UPDATE _versions SET spec=? WHERE number=1').run(JSON.stringify(spec));
  }
  const snap = await snapshot(s.endpoint);
  const pending = postJson(s.endpoint + '/kernel', { ...exportBody(snap), requestId: 'stale-during-check' });
  let observed = false;
  for (let i = 0; i < 100; i++) {
    const runs = (await (await fetch(s.endpoint + '/conversation?orchestration=1')).json()).runs;
    if (runs.some(run => run.requestId === 'stale-during-check' &&
      run.nodes.some(node => node.taskId === 'acceptance.native' && node.status === 'running'))) { observed = true; break; }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(observed, true);
  const releasesDuringCheck = (await (await fetch(s.endpoint + '/kernel?view=sources')).json()).releases;
  s.fixture.turns[1].result.aiDefaults = [{ id: 'later', label: '新暂定项', summary: '需要重新审阅' }];
  journal(s.fixture);
  const response = await pending;
  assert.deepEqual(releasesDuringCheck, []);
  if (response.status !== 409) assert.fail(await response.clone().text());
  assert.equal(response.status, 409);
  const runs = (await (await fetch(s.endpoint + '/conversation?orchestration=1')).json()).runs;
  const run = runs.find(item => item.requestId === 'stale-during-check');
  const authorization = run.nodes.find(node => node.taskId === 'authorization');
  assert.equal(run.nodes.find(node => node.taskId === 'deliver').status, 'blocked');
  assert.deepEqual((await (await fetch(s.endpoint + '/kernel?view=sources')).json()).releases, []);
  assert.equal(authorization.status, 'failed');
  assert.equal(run.deliveryEvidence.acceptance.status, 'passed');
  assert.equal(run.status, 'blocked');
  assert.equal(run.deliveryEvidence.blockedReason, 'STALE_BASE');
  assert.equal(run.deliveryEvidence.acceptance.executions, 1);
  assert.equal((await (await postJson(s.endpoint + '/kernel', { ...exportBody(await snapshot(s.endpoint)), reviewOnly: true })).json())
    .deliveryReview.status, 'review_required');
});

test('missing trace, disabled checking, and actual failure remain distinct', { timeout: 90000 }, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h3-outcomes-'));
  await using s = await studio(temp.path);
  changeVerification(s.fixture, verification => { verification.sources[0].text = 'unrelated model wording'; });
  let snap = await snapshot(s.endpoint);
  let response = await postJson(s.endpoint + '/kernel', { ...exportBody(snap), requestId: 'no-source' });
  assert.equal(response.status, 409, await response.clone().text());
  let runs = (await (await fetch(s.endpoint + '/conversation?orchestration=1')).json()).runs;
  assert.equal(runs.find(run => run.requestId === 'no-source').deliveryEvidence.acceptance.status, 'blocked');
  assert.equal(runs.find(run => run.requestId === 'no-source').deliveryEvidence.acceptance.basis, 'unverified_expectations');
  snap = await snapshot(s.endpoint);
  response = await postJson(s.endpoint + '/kernel', { ...exportBody(snap), runAcceptance: false, requestId: 'not-checked' });
  let result = await response.json();
  assert.equal(result.deliveryEvidence.acceptance.status, 'not_checked');
  assert.notEqual(result.acceptance.passed, true);
  const uncheckedHandoff = readFileSync(join(result.directory, 'handoff', 'ACCEPTANCE.md'), 'utf8');
  assert.match(uncheckedHandoff, /Expectation basis\*\*: unverified_expectations/u);
  assert.match(uncheckedHandoff, /not a record that the checks were run/u);
  assert.doesNotMatch(uncheckedHandoff, /Independent Black-Box Scenarios/u);
  changeVerification(s.fixture, verification => { verification.scenarios = []; verification.passedIds = []; verification.sources = []; });
  snap = await snapshot(s.endpoint);
  response = await postJson(s.endpoint + '/kernel', { ...exportBody(snap), requestId: 'same-source' });
  assert.equal(response.status, 200, await response.clone().text());
  result = await response.json();
  assert.equal(result.deliveryEvidence.acceptance.status, 'passed');
  assert.equal(result.deliveryEvidence.acceptance.basis, 'no_business_scenarios');
  assert.equal(result.deliveryEvidence.acceptance.expectationScenarios, 0);
  {
    using db = new DatabaseSync(s.fixture.database);
    const spec = JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec);
    const copied = { id: 'authored', sources: ['original'], steps: [
      { actor: { id: 'a', roles: ['member'] }, query: 'own', expect: { status: 'ok', rows: [] } },
    ] };
    spec.contract.scenarios = [copied];
    spec.verification.sources = [{ id: 's1', text: original }];
    spec.verification.scenarios = [{ ...copied, id: 'copied', sources: ['s1'] }];
    spec.verification.passedIds = ['copied'];
    db.prepare('UPDATE _versions SET spec=? WHERE number=1').run(JSON.stringify(spec));
  }
  snap = await snapshot(s.endpoint);
  const sourceBefore = await (await fetch(s.endpoint + '/kernel?view=sources')).json();
  response = await postJson(s.endpoint + '/kernel', { ...exportBody(snap), requestId: 'copied-source' });
  assert.equal(response.status, 200, await response.clone().text());
  result = await response.json();
  assert.equal(result.deliveryEvidence.acceptance.basis, 'same_source');
  assert.equal(result.deliveryEvidence.acceptance.expectationScenarios, 0);
  assert.equal(result.releaseHash, sourceBefore.manifest.releaseHash);
  assert.equal(result.deliveryEvidence.acceptance.sameSourceScenarios, 1);
  assert.equal(result.deliveryEvidence.acceptance.sameSourceSteps, 1);
  assert.equal(result.deliveryEvidence.acceptance.executions, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(result.directory, 'tests', 'expectations.json'))).scenarios.map(item => item.id), ['copied']);
  const sourceAfter = await (await fetch(s.endpoint + '/kernel?view=sources')).json();
  const listed = sourceAfter.releases.find(item => item.id === result.releaseId);
  assert.equal(listed.matches, true);
  assert.equal(listed.checks.acceptance.passed, true);
  assert.equal(listed.checks.acceptance.independentScenarios, undefined);
  assert.equal(result.acceptance.report.sameSourceScenarios, 1);
  const savedNative = JSON.parse(readFileSync(join(result.directory, 'checks', 'native-acceptance.json')));
  assert.equal(savedNative.sameSourceOnly, true);
  assert.equal(savedNative.report.sameSourceScenarios, 1);
  assert.equal(savedNative.report.independentScenarios, undefined);
  const handoffText = readFileSync(join(result.directory, 'handoff', 'ACCEPTANCE.md'), 'utf8');
  assert.match(handoffText, /Additional expectation scenarios\*\*: 0/u);
  assert.match(handoffText, /Same-source copied scenarios\*\*: 1/u);
  assert.doesNotMatch(handoffText, /Independent Black-Box Scenarios/u);
  const handoffEntry = result.handoff.files.find(item => item.path === 'handoff/ACCEPTANCE.md');
  assert.equal(handoffEntry.hash, fileHash(Buffer.from(handoffText)));
  const savedHandoff = JSON.parse(readFileSync(join(result.directory, 'handoff', 'handoff-manifest.json')));
  assert.equal(savedHandoff.files.find(item => item.path === handoffEntry.path).hash, handoffEntry.hash);
  changeVerification(s.fixture, verification => { verification.sources[0].text = 'untraceable copy provenance'; });
  snap = await snapshot(s.endpoint);
  response = await postJson(s.endpoint + '/kernel', { ...exportBody(snap), requestId: 'untraceable-copy' });
  assert.equal(response.status, 200, await response.clone().text());
  result = await response.json();
  assert.equal(result.deliveryEvidence.acceptance.basis, 'same_source');
  assert.equal(result.deliveryEvidence.acceptance.sameSourceScenarios, 1);
  assert.equal(result.deliveryEvidence.acceptance.expectationScenarios, 0);
  changeVerification(s.fixture, verification => {
    verification.sources = [{ id: 's1', text: original }];
    verification.scenarios = [{ id: 'badExpectation', sources: ['s1'], steps: [
      { actor: { id: 'a', roles: ['member'] }, query: 'own', expect: { status: 'ok', rows: [{ qty: 99 }] } },
    ] }];
    verification.passedIds = ['badExpectation'];
  });
  snap = await snapshot(s.endpoint);
  const releasesBeforeFailure = (await (await fetch(s.endpoint + '/kernel?view=sources')).json()).releases.map(item => item.id).sort();
  response = await postJson(s.endpoint + '/kernel', { ...exportBody(snap), requestId: 'actual-failure' });
  assert.equal(response.status, 409);
  assert.deepEqual((await (await fetch(s.endpoint + '/kernel?view=sources')).json()).releases.map(item => item.id).sort(), releasesBeforeFailure);
  runs = (await (await fetch(s.endpoint + '/conversation?orchestration=1')).json()).runs;
  const failed = runs.find(run => run.requestId === 'actual-failure');
  assert.equal(failed.deliveryEvidence.acceptance.status, 'failed', JSON.stringify({
    evidence: failed.deliveryEvidence, nodes: failed.nodes.filter(node => ['acceptance.native', 'deliver'].includes(node.taskId)) }));
  assert.equal(failed.nodes.find(node => node.taskId === 'deliver').status, 'blocked');
  assert.equal(failed.deliveryEvidence.acceptance.failureScenario, 'badExpectation');
  assert.equal(failed.deliveryEvidence.acceptance.failureStep, 1);
  const nativeNode = failed.nodes.find(node => node.taskId === 'acceptance.native');
  const blockedNode = failed.nodes.find(node => node.taskId === 'deliver');
  assert.equal(nativeNode.status, 'failed');
  assert.equal(blockedNode.startedAt, undefined);
});

test('generic checks without business scenarios are not reported as business acceptance', { timeout: 30000 }, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h3-generic-'));
  await using s = await studio(temp.path);
  {
    using db = new DatabaseSync(s.fixture.database);
    const spec = JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec);
    spec.contract.scenarios = [];
    delete spec.verification;
    db.prepare('UPDATE _versions SET spec=? WHERE number=1').run(JSON.stringify(spec));
  }
  const snap = await snapshot(s.endpoint);
  const sourceBefore = await (await fetch(s.endpoint + '/kernel?view=sources')).json();
  const response = await postJson(s.endpoint + '/kernel', { ...exportBody(snap), requestId: 'generic-only' });
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json();
  assert.equal(result.deliveryEvidence.acceptance.status, 'passed');
  assert.equal(result.deliveryEvidence.acceptance.basis, 'no_business_scenarios');
  assert.equal(result.deliveryEvidence.acceptance.expectationScenarios, 0);
  assert.equal(result.deliveryEvidence.acceptance.executions, 1);
  assert.equal(result.releaseHash, sourceBefore.manifest.releaseHash);
  assert.equal(s.calls(), 0);
});

test('Studio checks traced expectations alongside same-source copies without counting copies as new evidence', { timeout: 30000 }, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h4-mixed-evidence-'));
  await using s = await studio(temp.path);
  {
    using db = new DatabaseSync(s.fixture.database);
    const spec = JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec);
    const own = actor => ({ actor: { id: actor, roles: ['member'] }, query: 'own', expect: { status: 'ok', rows: [] } });
    const authored = { id: 'authored', sources: ['original'], steps: [own('a')] };
    spec.contract.scenarios = [authored];
    spec.verification.sources = [{ id: 's1', text: original }];
    spec.verification.scenarios = [{ ...authored, id: 'copied', sources: ['s1'] },
      { id: 'traced', sources: ['s1'], steps: [own('a'), own('b')] }];
    spec.verification.passedIds = ['copied', 'traced'];
    db.prepare('UPDATE _versions SET spec=? WHERE number=1').run(JSON.stringify(spec));
  }
  const body = exportBody(await snapshot(s.endpoint));
  const response = await postJson(s.endpoint + '/kernel', body);
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json();
  assert.equal(result.deliveryEvidence.acceptance.basis, 'traceable_expectations');
  assert.equal(result.deliveryEvidence.acceptance.expectationScenarios, 1);
  assert.equal(result.deliveryEvidence.acceptance.expectationSteps, 2);
  assert.equal(result.deliveryEvidence.acceptance.sameSourceScenarios, 1);
  assert.equal(result.deliveryEvidence.acceptance.sameSourceSteps, 1);
  assert.equal(result.deliveryEvidence.acceptance.executions, 1);
  assert.equal(result.deliveryEvidence.acceptance.independence, 'unknown');
  const handoff = readFileSync(join(result.directory, 'handoff', 'ACCEPTANCE.md'), 'utf8');
  assert.match(handoff, /Additional expectation scenarios\*\*: 1/u);
  assert.match(handoff, /Same-source copied scenarios\*\*: 1/u);
  changeVerification(s.fixture, verification => { verification.sources[0].text = 'untraceable'; });
  const rejected = await postJson(s.endpoint + '/kernel', exportBody(await snapshot(s.endpoint)));
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json()).error, 'DELIVERY_NATIVE_EXPECTATIONS_UNTRUSTED');
});

test('default review is version and content bound and ordinary confirmation alone does not approve it', { timeout: 30000 }, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h3-default-'));
  await using s = await studio(temp.path);
  s.fixture.turns[1].result.aiDefaults = [{ id: 'temporary', label: '暂定规则', summary: '合成值', active: false, ruleRefs: ['commands.create'] }];
  journal(s.fixture);
  const snap = await snapshot(s.endpoint), body = exportBody(snap);
  let response = await postJson(s.endpoint + '/kernel', { ...body, reviewOnly: true });
  const review = (await response.json()).deliveryReview;
  assert.equal(review.status, 'review_required');
  assert.deepEqual(review.items.map(item => item.id), ['temporary']);
  response = await postJson(s.endpoint + '/kernel', body);
  assert.equal(response.status, 409);
  assert.equal(existsSync(join(s.fixture.directory, 'exports')), false);
  const approval = { confirmed: true, version: body.number, hash: body.hash, reviewDigest: review.digest, reviewedIds: ['temporary'] };
  response = await postJson(s.endpoint + '/kernel', { ...body, defaultsApproval: { ...approval, reviewDigest: 'stale' } });
  assert.equal(response.status, 409);
  s.fixture.turns[1].result.aiDefaults[0].summary = '改变后的合成值';
  journal(s.fixture);
  const changedSnap = await snapshot(s.endpoint), changedBody = exportBody(changedSnap);
  response = await postJson(s.endpoint + '/kernel', { ...changedBody, defaultsApproval: approval, runAcceptance: false });
  assert.equal(response.status, 409);
  response = await postJson(s.endpoint + '/kernel', { ...changedBody, reviewOnly: true });
  const revisedReview = (await response.json()).deliveryReview;
  const revisedApproval = { ...approval, reviewDigest: revisedReview.digest };
  response = await postJson(s.endpoint + '/kernel', { ...changedBody, defaultsApproval: revisedApproval, runAcceptance: false });
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json();
  assert.equal(result.deliveryEvidence.defaultsReview.status, 'confirmed');
});

test('empty reviews reject stale submissions and still allow ordinary first delivery', { timeout: 30000 }, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h3-empty-review-'));
  await using s = await studio(temp.path);
  const body = { ...exportBody(await snapshot(s.endpoint)), runAcceptance: false };
  const reviewResponse = await postJson(s.endpoint + '/kernel', { ...body, reviewOnly: true });
  const review = (await reviewResponse.json()).deliveryReview;
  assert.equal(review.status, 'none');
  assert.deepEqual(review.items, []);
  const approval = { confirmed: true, version: review.version, hash: review.hash, reviewDigest: review.digest, reviewedIds: [] };
  for (const invalid of [null, { ...approval, reviewDigest: 'stale' }, { ...approval, reviewedIds: ['removed'] }]) {
    const response = await postJson(s.endpoint + '/kernel', { ...body, defaultsApproval: invalid });
    assert.equal(response.status, 409, JSON.stringify(invalid));
    assert.equal((await response.json()).error, 'EXPORT_DEFAULT_REVIEW_REQUIRED');
    assert.equal(existsSync(join(s.fixture.directory, 'exports')), false);
  }
  const first = await postJson(s.endpoint + '/kernel', body);
  assert.equal(first.status, 200, await first.clone().text());
  assert.equal((await first.json()).deliveryEvidence.defaultsReview.status, 'none');
  const reviewed = await postJson(s.endpoint + '/kernel', { ...body, defaultsApproval: approval });
  assert.equal(reviewed.status, 200, await reviewed.clone().text());
  assert.equal((await reviewed.json()).deliveryEvidence.defaultsReview.status, 'none');
  assert.equal(s.calls(), 0);
});

test('unsupported extern and absent required executor are blocked without claiming verification', async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h3-unavailable-'));
  const fixture = seedLibrary(join(temp.path, 'project'));
  {
    using db = new DatabaseSync(fixture.database);
    const spec = JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec);
    spec.extern = { unavailable: 'not executed' };
    db.prepare('UPDATE _versions SET spec=? WHERE number=1').run(JSON.stringify(spec));
  }
  let trial = createKernelTrial(fixture.directory, { modelClient: null, orchestration: true });
  let snap = trial.view().kernel;
  await assert.rejects(trial.action({ ...exportBody(snap), requestId: 'extern' }), { code: 'DELIVERY_NATIVE_EXTERN_UNAVAILABLE' });
  assert.equal(existsSync(join(fixture.directory, 'exports')), false);
  let run = readKernelRuns(fixture.directory).find(item => item.requestId === 'extern');
  assert.equal(run.status, 'blocked');
  assert.equal(run.deliveryEvidence.acceptance.code, 'DELIVERY_NATIVE_EXTERN_UNAVAILABLE');
  trial.close();
  {
    using db = new DatabaseSync(fixture.database);
    const spec = JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec);
    spec.extern = {};
    spec.verification.sources[0].text = 'untraceable';
    db.prepare('UPDATE _versions SET spec=? WHERE number=1').run(JSON.stringify(spec));
  }
  trial = createKernelTrial(fixture.directory, { modelClient: null, orchestration: true });
  snap = trial.view().kernel;
  await assert.rejects(trial.action({ ...exportBody(snap), requestId: 'missing-executor' }), { code: 'DELIVERY_NATIVE_EXPECTATIONS_UNTRUSTED' });
  run = readKernelRuns(fixture.directory).find(item => item.requestId === 'missing-executor');
  assert.equal(run.deliveryEvidence.acceptance.status, 'blocked');
  assert.equal(run.deliveryEvidence.acceptance.executions, 0);
  trial.close();
  trial = createKernelTrial(fixture.directory, { modelClient: null, orchestration: true });
  snap = trial.view().kernel;
  await assert.rejects(trial.action({ ...exportBody(snap), requestId: 'missing-external-executor', harnessId: 'synthetic-harness' }),
    { code: 'HARNESS_NOT_AVAILABLE' });
  run = readKernelRuns(fixture.directory).find(item => item.requestId === 'missing-external-executor');
  assert.equal(run.deliveryEvidence.acceptance.status, 'blocked');
  trial.close();
});

test('a summary without live task events never manufactures timed execution nodes', async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h3-summary-'));
  const fixture = seedLibrary(join(temp.path, 'project'));
  const trial = createKernelTrial(fixture.directory, { modelClient: null, orchestration: true,
    harnessRegistry: { async execute() { return { ok: false, taskExecutions: [
      { taskId: 'unobserved', status: 'blocked', executionStatus: 'not_started', reason: { code: 'TASK_EXECUTOR_UNAVAILABLE' } },
    ] }; } } });
  try {
    const snap = trial.view().kernel;
    await trial.action({ ...exportBody(snap), harnessId: 'injected-test', requestId: 'summary' });
    const run = readKernelRuns(fixture.directory).find(item => item.requestId === 'summary');
    assert.equal(run.nodes.some(node => node.taskId === 'unobserved'), false);
    assert.equal(run.deliveryEvidence.tasks[0].status, 'blocked');
    assert.equal(run.deliveryEvidence.tasks[0].startedAt, undefined);
  } finally { trial.close(); }
});

test('adapter task events are observable while running and blocked successors are never failed or backdated', { timeout: 30000 }, async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'h3-events-'));
  const fixture = seedLibrary(join(temp.path, 'project'));
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  let dispatched;
  const started = new Promise(resolve => { dispatched = resolve; });
  const mockRegistry = { async execute(_id, _task, options) {
    options.onEvent({ type: 'task/dispatch', taskId: 'producer' });
    options.onEvent({ type: 'task/wait', taskId: 'consumer', reason: { code: 'TASK_CONSTRAINT_WAIT', dependencies: ['producer'] } });
    dispatched();
    await wait;
    options.onEvent({ type: 'task/end', taskId: 'producer', status: 'failed', reason: { code: 'TASK_ARTIFACT_MISSING' } });
    options.onEvent({ type: 'task/blocked', taskId: 'consumer', reason: { code: 'TASK_DEPENDENCY_FAILED', dependencies: ['producer'] } });
    return { ok: false, track: 'B', taskExecutions: [{ taskId: 'producer', status: 'failed' }, { taskId: 'consumer', status: 'blocked' }] };
  } };
  const trial = createKernelTrial(fixture.directory, { modelClient: null, orchestration: true, harnessRegistry: mockRegistry });
  try {
    const snap = trial.view().kernel;
    const call = trial.action({ ...exportBody(snap), harnessId: 'injected-test', executionMode: 'workflow-dag', requestId: 'events' });
    await started;
    let run = readKernelRuns(fixture.directory).find(item => item.requestId === 'events');
    assert.equal(run.status, 'running');
    assert.equal(run.nodes.find(node => node.taskId === 'producer').status, 'running');
    assert.ok(run.events.some(event => event.type === 'task/wait' && event.taskId === 'consumer'));
    assert.equal(existsSync(join(fixture.directory, 'exports')), false);
    release();
    const result = await call;
    assert.equal(result.directory, undefined);
    assert.equal(existsSync(join(fixture.directory, 'exports')), false);
    run = readKernelRuns(fixture.directory).find(item => item.requestId === 'events');
    const blocked = run.nodes.find(node => node.taskId === 'consumer');
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.startedAt, undefined);
    assert.equal(blocked.reason.code, 'TASK_DEPENDENCY_FAILED');
    assert.equal(run.nodes.find(node => node.taskId === 'deliver').status, 'blocked');
    assert.equal(run.nodes.find(node => node.taskId === 'deliver').startedAt, undefined);
    assert.equal(run.nodes.filter(node => node.taskId === 'producer').length, 1);
  } finally { release(); trial.close(); }
});

test('prepareStudioDelivery traces answered feedback-round clarification questions while still blocking unanswered questions', async () => {
  const { prepareStudioDelivery } = await import('../../server/core/kernel-delivery-evidence.mjs');
  const contract = {
    version: 'rdl-k/1',
    roles: ['member'],
    sources: [
      { id: 's1', text: 'Track items.' },
      { id: 's2', text: 'Apply new rule to existing records too.' },
    ],
    entities: [{ id: 'item', fields: [{ id: 'qty', type: 'integer', required: true }] }],
    commands: [{
      id: 'add', roles: ['member'], sources: ['s1'],
      input: [{ id: 'qty', type: 'integer', required: true }],
      guard: ['gt', ['input', 'qty'], 0],
      effects: [{ op: 'insert', entity: 'item', set: { qty: ['input', 'qty'] } }],
      modifies: ['item.qty'], ensures: [],
    }],
    queries: [{ id: 'list', roles: ['member'], sources: ['s1'], entity: 'item', input: [], where: true, fields: ['_id', 'qty'] }],
    invariants: [], gaps: [], scenarios: [],
  };
  const makeCurrent = (questionText) => ({
    number: 2,
    request: 'fb-ans-1',
    contract,
    verification: {
      now: '2026-01-01T00:00:00.000Z',
      sources: [
        { id: 's1', text: 'Track items.' },
        { id: 's2', text: questionText, kind: 'question' },
        { id: 's3', text: 'Apply new rule to existing records too.' },
      ],
      scenarios: [{
        id: 'sc1',
        sources: ['s1', 's2', 's3'],
        steps: [
          { actor: { id: 'a', roles: ['member'] }, command: 'add', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'a', roles: ['member'] }, query: 'list', input: {}, expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } },
        ],
      }],
      passedIds: ['sc1'],
      aligned: true,
    },
  });
  const turns = [
    { requestId: 'init-1', initial: true, status: 'prototype', text: 'Track items.' },
    {
      requestId: 'fb-q-1',
      status: 'clarification',
      text: 'Update existing records.',
      result: {
        clarification: {
          questions: [
            { id: 'q0', text: 'Should existing records follow the new rule?' },
            { id: 'q1', text: 'Unanswered question?' },
          ],
        },
      },
    },
    {
      requestId: 'fb-ans-1',
      status: 'note',
      feedbackRequestId: 'fb-q-1',
      text: '',
      answers: [{ questionId: 'q0', text: 'Apply new rule to existing records too.' }],
    },
  ];
  const v1 = { number: 1, request: 'init-1', contract };

  const ok = prepareStudioDelivery({ current: makeCurrent('Should existing records follow the new rule?'), versions: [v1, makeCurrent('Should existing records follow the new rule?')], turns });
  assert.equal(ok.basis, 'traceable_expectations');
  assert.equal(ok.canRunNative, true);

  const unanswered = prepareStudioDelivery({ current: makeCurrent('Unanswered question?'), versions: [v1, makeCurrent('Unanswered question?')], turns });
  assert.equal(unanswered.basis, 'unverified_expectations');
  assert.equal(unanswered.canRunNative, false);
});
