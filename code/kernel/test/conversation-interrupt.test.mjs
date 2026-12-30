import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { createApp } from '../../server/index.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { createPreviewFiles, netPreview } from '../../server/core/kernel-preview.mjs';
import { startTrial, version } from '../gen/change.mjs';
import { deriveFallbackPresentation } from '../dsl/presentation.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const response = value => ({ content: JSON.stringify(value), usage: { total_tokens: 12 } });
const question = { decisions: [{ text: '什么时候生效？', options: ['现在', '以后'], reason: '生效时间会影响结果。' }] };
const removeTemp = (directory, prefix) => {
  const target = realpathSync(directory), parent = realpathSync(tmpdir());
  assert.equal(dirname(target).toLowerCase(), parent.toLowerCase());
  assert.ok(basename(target).startsWith(prefix));
  rmSync(target, { recursive:true, force:true });
};
const json = async (url, body) => {
  const res = await fetch(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const waitFor = async (get, expected) => {
  for (let n = 0; n < 100; n++) {
    const value = await get();
    if (value.body.status === expected) return value.body;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail(`request did not reach ${expected}`);
};

test('HTTP stop isolates a late model result and the next user submission', { timeout: 15000 }, async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const app = createApp({ dataRoot: dirname(tempFile(t)), engine: 'v2', loadEnv: false, newTrialBackend: 'kernel',
    modelClient: { async chat() {
      if (++calls === 1) { started.resolve(); await release.promise; }
      return response(question);
    } },
  });
  await app.listen();
  t.after(async () => { release.resolve(); await app.close(); });
  const { body: { project } } = await json(`${app.baseUrl}/api/projects`, { title: '隔离请求' });
  const root = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  const { body: { kernel } } = await json(`${root}/workbench`);
  const scope = { session: kernel.session, actor: 'start', working: null, previewRequestId: null };
  const state = (id, key = scope) => json(`${root}/conversation?requestStatus=${encodeURIComponent(id)}&scope=${encodeURIComponent(JSON.stringify(key))}`);
  const stop = (id, key = scope) => json(`${root}/conversation`, { method: 'stop', requestId: id, requestScope: key });
  const pending = json(`${root}/conversation`, { requestId: 'A', text: '做一个排班工具。', session: scope.session,
    actor: scope.actor, requestScope: scope });
  await started.promise;
  assert.equal((await state('A')).body.status, 'running');
  for (const wrong of [ { ...scope, actor: 'other' }, { ...scope, session: 'other' },
    { ...scope, working: { revision: 7 } }, { ...scope, previewRequestId: 'other' } ]) {
    assert.notEqual((await stop('A', wrong)).status, 200);
  }
  assert.notEqual((await stop('other')).status, 200);
  assert.equal((await state('A')).body.status, 'running');
  assert.equal((await stop('A')).status, 200);
  const stopped = await waitFor(() => state('A'), 'stopped');
  assert.ok(Date.parse(stopped.startedAt) <= Date.parse(stopped.stopRequestedAt));
  assert.ok(Date.parse(stopped.stopRequestedAt) <= Date.parse(stopped.stoppedAt));
  assert.equal(stopped.trialWork.calls, 1);
  assert.equal(stopped.trialWork.complete, false);
  assert.notEqual((await pending).status, 200);
  const next = await json(`${root}/conversation`, { requestId: 'B', text: '补充：结果只在次日生效。',
    session: scope.session, actor: scope.actor, requestScope: scope });
  assert.equal(next.status, 200);
  assert.equal(next.body.turn.requestId, 'B');
  assert.equal(next.body.turn.status, 'clarification');
  assert.equal((await state('B')).body.status, 'committed');
  release.resolve();
  await new Promise(resolve => setTimeout(resolve, 50));
  const late = (await state('A')).body;
  assert.ok(Date.parse(late.lateSettledAt) >= Date.parse(late.stoppedAt));
  assert.equal(late.trialWork.calls, 1);
  assert.equal(late.trialWork.knownTokens, 12);
  assert.equal(late.trialWork.complete, true);
  const { body: history } = await json(`${root}/conversation`);
  assert.deepEqual(history.turns.map(turn => turn.requestId), ['B']);
  assert.equal(history.turns[0].result.intake.requestId, 'B');
  assert.equal(calls, 2);
  assert.equal((await stop('B')).body.status, 'committed');
  assert.notEqual((await json(`${root}/conversation`, { requestId: 'A', text: '重复发送', session: scope.session,
    actor: scope.actor, requestScope: scope })).status, 200);
  assert.notEqual((await json(`${root}/conversation`, { requestId: 'A', text: '绕开范围重发' })).status, 200);
  assert.notEqual((await json(`${root}/conversation`, { requestId: 'B', text: '错误身份读取', requestScope:{ ...scope, actor:'other' } })).status, 200);
  assert.equal(calls, 2);
  t.diagnostic(`A started ${stopped.startedAt}; stop requested ${stopped.stopRequestedAt}; stopped ${stopped.stoppedAt}; late model settled ${late.lateSettledAt}; simulated dispatches A=1 B=1`);
});

test('a lost HTTP response is read back as committed without submitting twice', { timeout:15000 }, async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const dataRoot = dirname(tempFile(t));
  const options = { dataRoot, engine:'v2', loadEnv:false, newTrialBackend:'kernel', modelClient:{ async chat() {
    calls++; started.resolve(); await release.promise; return response(question);
  } } };
  const app = createApp(options);
  await app.listen();
  t.after(async () => { release.resolve(); await app.close(); });
  const { body:{ project } } = await json(`${app.baseUrl}/api/projects`, { title:'断线恢复' });
  const root = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  const { body:{ kernel } } = await json(`${root}/workbench`);
  const scope = { session:kernel.session, actor:'start', working:null, previewRequestId:null };
  const body = { requestId:'lost', text:'安排一个工作时间。', session:scope.session, actor:scope.actor, requestScope:scope };
  const disconnected = new AbortController();
  const pending = fetch(`${root}/conversation`, { method:'POST', headers:{ 'content-type':'application/json' },
    body:JSON.stringify(body), signal:disconnected.signal });
  await started.promise;
  disconnected.abort();
  await assert.rejects(pending, { name:'AbortError' });
  const status = () => json(`${root}/conversation?requestStatus=lost&scope=${encodeURIComponent(JSON.stringify(scope))}`);
  assert.equal((await status()).body.status, 'running');
  release.resolve();
  await waitFor(status, 'committed');
  assert.equal((await json(`${root}/conversation`, { method:'stop', requestId:'lost', requestScope:scope })).body.status, 'committed');
  const duplicate = await json(`${root}/conversation`, body);
  assert.equal(duplicate.body.turn.requestId, 'lost');
  assert.equal(calls, 1);
  await app.close();
  const restored = createApp(options);
  await restored.listen();
  t.after(() => restored.close());
  const recovered = await json(`${restored.baseUrl}/api/projects/${project.id}/requirement-space/conversation?requestStatus=lost&scope=${encodeURIComponent(JSON.stringify(scope))}`);
  assert.equal(recovered.body.status, 'committed');
  assert.equal(calls, 1);
});

test('server restart leaves interrupted work unknown and its late result cannot erase a newer receipt', { timeout:15000 }, async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const dataRoot = dirname(tempFile(t));
  const app = createApp({ dataRoot, engine:'v2', loadEnv:false, newTrialBackend:'kernel', modelClient:{ async chat() {
    calls++; started.resolve(); await release.promise; return response(question);
  } } });
  await app.listen();
  t.after(async () => { release.resolve(); await app.close(); });
  const { body:{ project } } = await json(`${app.baseUrl}/api/projects`, { title:'重启恢复' });
  const root = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  const { body:{ kernel } } = await json(`${root}/workbench`);
  const scopeA = { session:kernel.session, actor:'start', working:null, previewRequestId:null };
  const pending = json(`${root}/conversation`, { requestId:'before-restart', text:'先安排时间。',
    session:scopeA.session, actor:scopeA.actor, requestScope:scopeA }).catch(() => null);
  await started.promise;
  await app.close();
  const restored = createApp({ dataRoot, engine:'v2', loadEnv:false, newTrialBackend:'kernel', modelClient:{ async chat() {
    calls++; return response(question);
  } } });
  await restored.listen();
  t.after(() => restored.close());
  const nextRoot = `${restored.baseUrl}/api/projects/${project.id}/requirement-space`;
  const status = (id, scope) => json(`${nextRoot}/conversation?requestStatus=${id}&scope=${encodeURIComponent(JSON.stringify(scope))}`);
  const uncertain = (await status('before-restart', scopeA)).body;
  assert.equal(uncertain.status, 'unknown');
  assert.equal(uncertain.localClosed, true);
  const stop = key => json(`${nextRoot}/conversation`, { method:'stop', requestId:'before-restart', requestScope:key });
  assert.notEqual((await stop({ ...scopeA, actor:'other' })).status, 200);
  assert.equal((await stop(scopeA)).body.status, 'stopped');
  const { body:{ kernel:nextKernel } } = await json(`${nextRoot}/workbench`);
  const scopeB = { session:nextKernel.session, actor:'start', working:null, previewRequestId:null };
  assert.equal((await json(`${nextRoot}/conversation`, { requestId:'after-restart', text:'以后再安排。',
    session:scopeB.session, actor:scopeB.actor, requestScope:scopeB })).status, 200);
  release.resolve();
  await pending;
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal((await status('before-restart', scopeA)).body.status, 'stopped');
  assert.equal((await status('after-restart', scopeB)).body.status, 'committed');
  assert.deepEqual((await json(`${nextRoot}/conversation`)).body.turns.map(turn => turn.requestId), ['after-restart']);
  assert.equal(calls, 2);
  await restored.close();
  const reread = createApp({ dataRoot, engine:'v2', loadEnv:false, newTrialBackend:'kernel', modelClient:null });
  await reread.listen();
  t.after(() => reread.close());
  const rereadRoot = `${reread.baseUrl}/api/projects/${project.id}/requirement-space/conversation`;
  assert.equal((await json(`${rereadRoot}?requestStatus=before-restart&scope=${encodeURIComponent(JSON.stringify(scopeA))}`)).body.status, 'stopped');
  assert.equal((await json(`${rereadRoot}?requestStatus=after-restart&scope=${encodeURIComponent(JSON.stringify(scopeB))}`)).body.status, 'committed');
});

test('an unknown request without evidence of local shutdown is not falsely stopped', { timeout:15000 }, async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const dataRoot = dirname(tempFile(t));
  let calls = 0;
  const app = createApp({ dataRoot, engine:'v2', loadEnv:false, newTrialBackend:'kernel', modelClient:{ async chat() {
    calls++; started.resolve(); await release.promise; return response(question);
  } } });
  await app.listen();
  let other;
  t.after(async () => { release.resolve(); await other?.close(); await app.close(); });
  const { body:{ project } } = await json(`${app.baseUrl}/api/projects`, { title:'未知不能当停止' });
  const root = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  const { body:{ kernel } } = await json(`${root}/workbench`);
  const scope = { session:kernel.session, actor:'start', working:null, previewRequestId:null };
  const pending = json(`${root}/conversation`, { requestId:'live-elsewhere', text:'安排一次轮班。',
    session:scope.session, actor:scope.actor, requestScope:scope });
  await started.promise;
  other = createApp({ dataRoot, engine:'v2', loadEnv:false, newTrialBackend:'kernel', modelClient:null });
  await other.listen();
  const otherRoot = `${other.baseUrl}/api/projects/${project.id}/requirement-space`;
  const status = () => json(`${otherRoot}/conversation?requestStatus=live-elsewhere&scope=${encodeURIComponent(JSON.stringify(scope))}`);
  const unknown = (await status()).body;
  assert.equal(unknown.status, 'unknown');
  assert.notEqual(unknown.localClosed, true);
  assert.equal((await json(`${otherRoot}/conversation`, { method:'stop', requestId:'live-elsewhere', requestScope:scope })).body.status, 'unknown');
  release.resolve();
  assert.equal((await pending).body.turn.requestId, 'live-elsewhere');
  assert.equal((await status()).body.status, 'committed');
  assert.equal(calls, 1);
});

test('stopping the second clarification keeps the actual first answer across restart', { timeout:15000 }, async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const project = dirname(tempFile(t));
  let slow = false, calls = 0;
  const trial = createKernelTrial(project, { orchestration:true, designReview:false,
    runtimePolicy:{ routing:{ enablePreTriage:false, enablePlanGate:true } },
    modelClient:{ async chat(turns) {
      calls++;
      if (slow) { started.resolve(); await release.promise; }
      return response(turns[0].content.includes('grill-me')
        ? { brief:'新系统', decisions:[{ text:'谁能修改？', options:['本人','所有人'], reason:'权限范围不同' }] }
        : { title:'方案', summary:'按实答执行', modules:[], risks:[], steps:[],
          decisions:[{ text:'何时生效？', options:['现在','以后'], reason:'影响范围不同' }] });
    } },
  });
  let restored;
  t.after(() => { release.resolve(); restored?.close(); trial.close(); });
  const session = trial.view().kernel.session;
  const scope = { session, actor:'start', working:null, previewRequestId:null };
  const first = await trial.submit({ requestId:'first-card', text:'帮我做一个多角色多模块系统，看着办',
    session, actor:scope.actor, requestScope:scope });
  const firstCard = first.result.intake;
  const firstReply = [{ questionId:firstCard.questions[0].id, text:'只允许本人修改' }];
  const second = await trial.submit({ requestId:'first-answer', intent:'confirm-intake', intakeRequestId:firstCard.requestId,
    intakeHash:firstCard.hash, answers:firstReply, session, actor:scope.actor, requestScope:scope });
  assert.equal(second.status, 'clarification');
  assert.deepEqual(second.answers, firstReply);
  const secondCard = second.result.intake;
  const persisted = turns => JSON.parse(JSON.stringify(turns));
  const before = persisted(trial.turns());
  const completeCalls = calls;
  slow = true;
  const pending = trial.submit({ requestId:'second-answer', intent:'confirm-intake', intakeRequestId:secondCard.requestId,
    intakeHash:secondCard.hash, answers:[{ questionId:secondCard.questions[0].id, text:'以后生效' }],
    session, actor:scope.actor, requestScope:scope });
  await Promise.race([started.promise, pending.then(() => { throw new Error('expected a pending model call'); })]);
  trial.stopRequest('second-answer', scope);
  await assert.rejects(pending, { code:'REQUEST_STOPPED' });
  assert.deepEqual(persisted(trial.turns()), before);
  trial.close();
  restored = createKernelTrial(project, { modelClient:null });
  assert.deepEqual(restored.turns(), before);
  assert.equal(restored.requestStatus('second-answer', scope).status, 'stopped');
  release.resolve();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(restored.turns(), before);
  assert.equal(calls, completeCalls + 1);
});

test('a corrected business change after stop creates only the new rule and preserves the trial record', { timeout:15000 }, async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const nextStarted = Promise.withResolvers(), releaseNext = Promise.withResolvers();
  const project = mkdtempSync(join(tmpdir(), 'aisep-interrupt-business-'));
  const root = join(project, 'kernel'), file = join(root, 'working.sqlite');
  mkdirSync(root, { recursive:true });
  const contract = example();
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id:'created', sources:['request'], steps:[
    { actor:{ id:'a', roles:['member'] }, command:'create', input:{ qty:1 }, expect:{ status:'ok', id:1 } },
  ] }];
  const db = openKernel(contract, { filename:file });
  assert.equal(db.command('create', { id:'member-1', roles:['member'] }, { qty:3 }).status, 'ok');
  db.close();
  const presentation = deriveFallbackPresentation(contract, {});
  startTrial(file, { contract, presentation, html:renderPresentationHtml({ contract, presentation }),
    verification:{ aligned:true, sources:contract.sources, scenarios:contract.scenarios, passedIds:['created'], disagreements:[] } });
  let activeId = 'A', trial;
  const calls = [];
  trial = createKernelTrial(project, { orchestration:true, runtimePolicy:{ routing:{ enablePreTriage:false } },
    modelClient:{ async chat() {
      const request = activeId, stage = trial.progress(request).steps.at(-1).key;
      calls.push({ request, stage });
      if (request === 'A') {
        started.resolve();
        await release.promise;
        return response({ ruleEdits:[{ at:['commands','change','guard',2], from:0, to:9 }] });
      }
      if (stage === 'feedback') return response({ ruleEdits:[{ at:['commands','change','guard',2], from:0, to:1 }] });
      if (stage === 'independent') {
        nextStarted.resolve();
        await releaseNext.promise;
        return response({ actors:{ a:{ roles:['member'] }, v:{ roles:['viewer'] } }, scenarios:[
          { id:'s1', sources:['s1'], steps:[
            { actor:'v', command:'create', input:{ qty:1 }, expect:{ reject:'ROLE' } },
            { actor:'a', command:'create', input:{ qty:1 }, expect:{ id:1 } },
            { actor:'a', query:'own', expect:{ rows:[{ _id:1, qty:1 }] } },
          ] },
        ] });
      }
      if (stage === 'drawing') return response({});
      throw new Error(`Unexpected simulated stage: ${stage}`);
    } },
  });
  t.after(() => { release.resolve(); releaseNext.resolve(); trial.close(); removeTemp(project, 'aisep-interrupt-business-'); });
  const { kernel } = trial.view();
  const scope = { session:kernel.session, actor:'member-1', working:kernel.working, previewRequestId:null };
  const common = { session:scope.session, actor:scope.actor, working:scope.working, requestScope:scope,
    selectedTarget:{ target:'btn_own_change::button', viewId:'view_item' } };
  const pending = trial.submit({ ...common, requestId:'A', text:'把这个数量变化改为最少十件。' });
  await Promise.race([started.promise, pending.then(() => { throw new Error('expected a pending model call'); })]);
  trial.stopRequest('A', scope);
  await assert.rejects(pending, { code:'REQUEST_STOPPED' });
  activeId = 'B';
  const next = trial.submit({ ...common, requestId:'B', text:'改口：这个数量变化最少两件。' });
  await Promise.race([nextStarted.promise, next.then(() => { throw new Error('expected the new check to remain pending'); })]);
  release.resolve();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(trial.progress('B').running, true);
  releaseNext.resolve();
  const corrected = await next;
  assert.equal(corrected.status, 'note');
  const { kernel:after } = trial.view();
  assert.equal(after.preview.request, 'B');
  assert.equal(after.preview.contract.commands.find(item => item.id === 'change').guard[2], 1);
  assert.deepEqual(after.preview.contract.commands.find(item => item.id === 'create'), contract.commands[0]);
  assert.deepEqual(after.preview.contract.invariants, contract.invariants);
  assert.equal(trial.view().kernel.preview.request, 'B');
  assert.deepEqual(trial.turns().map(turn => turn.requestId), ['B']);
  const request = { session:after.session, actor:scope.actor, previewRequestId:'B' };
  assert.equal(trial.action({ ...request, method:'query', id:'own' }).rows[0].qty, 3);
  assert.equal(trial.action({ ...request, method:'command', id:'change', input:{ id:1, delta:1 } }).code, 'GUARD');
  assert.equal(trial.action({ ...request, method:'command', id:'change', input:{ id:1, delta:2 } }).status, 'ok');
  assert.equal(trial.action({ ...request, method:'query', id:'own' }).rows[0].qty, 5);
  assert.equal(calls.filter(call => call.request === 'A').length, 1);
  t.diagnostic(`simulated business dispatches A=1 B=${calls.filter(call => call.request === 'B').length}; B stages=${calls.filter(call => call.request === 'B').map(call => call.stage).join(',')}`);
});

test('stopping a submitted answer preserves earlier answers, preview, trial record and open card', { timeout:15000 }, async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const dataRoot = mkdtempSync(join(tmpdir(), 'aisep-interrupt-preview-'));
  let restored;
  const app = createApp({ dataRoot, engine:'v2', loadEnv:false, newTrialBackend:'kernel',
    modelClient:{ async chat() {
      if (++calls === 2) { started.resolve(); await release.promise; }
      return response(question);
    } },
  });
  await app.listen();
  t.after(async () => { release.resolve(); await restored?.close(); await app.close(); removeTemp(dataRoot, 'aisep-interrupt-preview-'); });
  const { body:{ project } } = await json(`${app.baseUrl}/api/projects`, { title:'保留预览' });
  const projectRoot = app.store.projectDir(project.id), kernelRoot = join(projectRoot, 'kernel');
  const file = join(kernelRoot, 'working.sqlite');
  mkdirSync(kernelRoot, { recursive:true });
  const contract = example(), db = openKernel(contract, { filename:file });
  assert.equal(db.command('create', { id:'member-1', roles:['member'] }, { qty:3 }).status, 'ok');
  db.close();
  startTrial(file, { contract, html:'<!doctype html><html><body>原版</body></html>' });
  const current = version(file);
  const actors = spec => Object.fromEntries(spec.contract.roles.flatMap(role => [1,2].map(i => {
    const id = `${role}-${i}`; return [id, { id, roles:[role] }];
  })));
  const files = createPreviewFiles(kernelRoot, file, actors, () => join(kernelRoot, 'empty-extern'));
  const candidate = { ...current, html:'<!doctype html><html><body>保留的预览</body></html>' };
  const preview = files.open(current, { ...netPreview(current, candidate), base:current.number, requestId:'existing-preview' });
  preview.change.close();
  const earlier = [
    { requestId:'previous-card', status:'clarification', text:'设置更新时点。', result:{
      clarification:{ requestId:'previous-card', questions:[{ id:'q0', text:'什么时候更新？' }] },
    } },
    { requestId:'previous-answer', status:'answered', feedbackRequestId:'previous-card',
      answers:[{ questionId:'q0', text:'只在之后更新。' }], result:{ message:'已记录。' } },
    { requestId:'existing-preview', status:'note', text:'调整显示。', result:{} },
  ];
  writeFileSync(join(kernelRoot, 'conversation.json'), JSON.stringify({ turns:earlier, preview:[preview.entry] }));
  const root = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  const { body:{ kernel } } = await json(`${root}/workbench`);
  assert.equal(kernel.preview.request, 'existing-preview');
  const scope = { session:kernel.session, actor:'member-1', working:kernel.working, previewRequestId:'existing-preview' };
  const common = { session:scope.session, actor:scope.actor, working:scope.working,
    previewRequestId:scope.previewRequestId, requestScope:scope };
  const first = await json(`${root}/conversation`, { ...common, requestId:'card', text:'什么时候生效？' });
  assert.equal(first.status, 200);
  const card = first.body.turn.result.clarification;
  assert.equal(card.previewRequestId, 'existing-preview');
  const pending = json(`${root}/conversation`, { ...common, requestId:'answer', intent:'confirm-feedback',
    feedbackRequestId:card.requestId, questionnaireHash:card.questionnaireHash,
    answers:[{ questionId:card.questions[0].id, text:'以后生效。' }] });
  await started.promise;
  assert.equal((await json(`${root}/conversation`, { method:'stop', requestId:'answer', requestScope:scope })).status, 200);
  const status = () => json(`${root}/conversation?requestStatus=answer&scope=${encodeURIComponent(JSON.stringify(scope))}`);
  await waitFor(status, 'stopped');
  await pending;
  const { body:{ kernel:after } } = await json(`${root}/workbench`);
  assert.deepEqual(after.working, kernel.working);
  assert.equal(after.preview.request, 'existing-preview');
  const { body:history } = await json(`${root}/conversation`);
  assert.deepEqual(history.turns.slice(0, 3), earlier);
  assert.deepEqual(history.turns.map(turn => turn.requestId), ['previous-card','previous-answer','existing-preview','card']);
  assert.deepEqual(history.turns[3].result.clarification, card);
  const query = await json(`${root}/kernel`, { method:'query', session:scope.session, actor:scope.actor,
    previewRequestId:scope.previewRequestId, id:'own' });
  assert.equal(query.body.status, 'ok');
  assert.equal(query.body.rows[0].qty, 3);
  await app.close();
  restored = createApp({ dataRoot, engine:'v2', loadEnv:false, newTrialBackend:'kernel', modelClient:null });
  await restored.listen();
  const restoredRoot = `${restored.baseUrl}/api/projects/${project.id}/requirement-space`;
  assert.equal((await json(`${restoredRoot}/workbench`)).body.kernel.preview.request, 'existing-preview');
  const restoredTurns = (await json(`${restoredRoot}/conversation`)).body.turns;
  assert.deepEqual(restoredTurns.slice(0, 3), earlier);
  assert.deepEqual(restoredTurns[3].result.clarification, card);
  assert.equal((await json(`${restoredRoot}/conversation?requestStatus=answer&scope=${encodeURIComponent(JSON.stringify(scope))}`)).body.status, 'stopped');
  release.resolve();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal((await json(`${restoredRoot}/workbench`)).body.kernel.preview.request, 'existing-preview');
  assert.equal(calls, 2);
});

test('concurrent duplicate submit with the same requestId executes the model at most once and reports ordered progress steps', { timeout: 15000 }, async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const app = createApp({ dataRoot: dirname(tempFile(t)), engine: 'v2', loadEnv: false, newTrialBackend: 'kernel',
    modelClient: { async chat() {
      calls++;
      if (calls === 1) { started.resolve(); await release.promise; }
      return response(question);
    } },
  });
  await app.listen();
  t.after(async () => { release.resolve(); await app.close(); });
  const { body: { project } } = await json(`${app.baseUrl}/api/projects`, { title: '防重复提交' });
  const root = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  const { body: { kernel } } = await json(`${root}/workbench`);
  const scope = { session: kernel.session, actor: 'start', working: null, previewRequestId: null };
  const payload = { requestId: 'dup-once', text: '记录设备使用情况。', session: scope.session, actor: scope.actor, requestScope: scope };

  const first = json(`${root}/conversation`, payload);
  await started.promise;

  // Verify live progress reports real ordered steps while running
  const liveStatus = (await json(`${root}/conversation?requestStatus=dup-once&scope=${encodeURIComponent(JSON.stringify(scope))}`)).body;
  assert.equal(liveStatus.status, 'running');
  assert.ok(Array.isArray(liveStatus.steps) && liveStatus.steps.length >= 1);
  assert.equal(liveStatus.steps[0].key, 'received');

  // Second concurrent submission with the exact same requestId MUST NOT dispatch a second model call
  const duplicate = await json(`${root}/conversation`, payload);
  assert.notEqual(duplicate.status, 200);
  assert.equal(calls, 1);

  release.resolve();
  const committed = await first;
  assert.equal(committed.status, 200);
  assert.equal(committed.body.turn.requestId, 'dup-once');
  assert.equal(calls, 1);

  // Re-submitting after completion returns committed turn without dispatching a second model call
  const replaySubmit = await json(`${root}/conversation`, payload);
  assert.equal(replaySubmit.status, 200);
  assert.equal(replaySubmit.body.turn.requestId, 'dup-once');
  assert.equal(calls, 1);
});
