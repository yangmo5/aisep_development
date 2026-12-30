import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createApp } from '../../server/index.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { startTrial, previewChange, version } from '../gen/change.mjs';
import { deriveFallbackPresentation } from '../dsl/presentation.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { assembleGuidancePack } from '../../server/knowledge/guidance-pack.mjs';
import { readFileSync } from 'node:fs';
import { example } from './example.mjs';

const json = async (url, body) => {
  const res = await fetch(url, body === undefined ? undefined : {
    method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify(body),
  });
  return { status:res.status, body:await res.json() };
};

async function setup(t, { historical = false, business = false, style = false, script, orchestration } = {}) {
  const calls = [];
  const directory = mkdtempSync(join(tmpdir(), 'aisep-reference-http-'));
  const options = { dataRoot:directory, engine:'v2', loadEnv:false, newTrialBackend:'kernel',
    orchestration:orchestration ?? (business || style || Boolean(script)),
    modelClient:{ async chat(messages) {
      calls.push({ instruction:messages[0].content, data:JSON.parse(messages[1].content) });
      if (script) return script(calls.at(-1), calls);
      if (style) return { content:JSON.stringify({ turn:{ view:{ nativePatch:{ styleOverrides:[{ target:'card_own::title', style:{ color:'blue' } }] } } } }),
        usage:{ total_tokens:12 } };
      if (business) {
        const output = calls.length === 1
          ? { ruleEdits:[{ at:['commands','change','guard',2], from:0, to:1 }] }
          : { actors:{ a:{ roles:['member'] }, v:{ roles:['viewer'] } }, scenarios:[
            { id:'s1', sources:['s1'], steps:[
              { actor:'v', command:'create', input:{ qty:1 }, expect:{ reject:'ROLE' } },
              { actor:'a', command:'create', input:{ qty:1 }, expect:{ id:1 } },
              { actor:'a', query:'own', expect:{ rows:[{ _id:1, qty:1 }] } },
            ] },
          ] };
        return { content:JSON.stringify(output), usage:{ total_tokens:12 } };
      }
      return { content:JSON.stringify({ feedback:'answer', reply:'依据当前版本说明。' }), usage:{ total_tokens:12 } };
    } },
  };
  let app = createApp(options);
  const project = app.store.createProject('引用隔离');
  const projectDir = app.store.projectDir(project.id);
  configureTrialBackend(projectDir, 'kernel');
  const dir = join(projectDir, 'kernel'), file = join(dir, 'working.sqlite');
  mkdirSync(dir, { recursive:true });
  const contract = example();
  if (business) {
    contract.queries[0].fields = ['_id', 'qty'];
    contract.scenarios = [{ id:'created', sources:['request'], steps:[
      { actor:{ id:'a', roles:['member'] }, command:'create', input:{ qty:1 }, expect:{ status:'ok', id:1 } },
    ] }];
  }
  const presentation = deriveFallbackPresentation(contract, {});
  const spec = { contract, presentation, html:renderPresentationHtml({ contract, presentation }),
    ...(business && { verification:{ aligned:true, sources:contract.sources, scenarios:contract.scenarios,
      passedIds:['created'], disagreements:[] } }) };
  openKernel(contract, { filename:file }).close();
  startTrial(file, spec);
  if (historical) {
    const changed = structuredClone(contract);
    if (historical === 'removed') {
      const old = changed.commands.find(command => command.id === 'change');
      changed.commands = changed.commands.filter(command => command.id !== 'change');
      changed.commands.push({ ...old, id:'same_name_new_id' });
    } else changed.commands.find(command => command.id === 'change').guard = true;
    const next = { ...spec, contract:changed };
    const preview = previewChange({ filename:file, candidate:next, actors:[] });
    preview.adopt('version-two');
  }
  await app.listen();
  t.after(async () => {
    await app.close();
    const target = realpathSync(directory), parent = realpathSync(tmpdir());
    assert.equal(dirname(target).toLowerCase(), parent.toLowerCase());
    assert.ok(basename(target).startsWith('aisep-reference-http-'));
    rmSync(target, { recursive:true, force:true });
  });
  const root = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
  const { body:{ kernel } } = await json(`${root}/workbench`);
  const scope = { projectId:project.id, session:kernel.session, actor:'member-1', working:kernel.working,
    previewRequestId:kernel.preview?.request ?? null };
  const ref = ({ source = kernel.current, historical:history = false, targetId = 'change' } = {}) => ({
    id:'reference-1', kind:'blueprint', scope,
    source:{ kind:history ? 'history' : 'current', version:source.number, request:source.request ?? null },
    target:{ kind:'commands', id:targetId },
    quote:'POISONED_CLIENT_QUOTE should never become user text or authority',
  });
  const uiRef = target => ({ id:'element-1', kind:'ui', scope,
    source:{ kind:kernel.preview ? 'preview' : 'current', version:(kernel.preview ?? kernel.current).number,
      request:(kernel.preview ?? kernel.current).request ?? null },
    target:{ kind:'element', id:`dsl:${target}` } });
  const submit = (requestId, text, contextReference, extra = {}) => json(`${root}/conversation`, {
    requestId, text, session:scope.session, actor:scope.actor,
    requestScope:{ session:scope.session, actor:scope.actor, working:scope.working, previewRequestId:scope.previewRequestId },
    contextReference, ...extra,
  });
  return { get app() { return app; }, project, directory, file, kernel, scope, ref, uiRef, submit, calls,
    get root() { return app.baseUrl + '/api/projects/' + project.id + '/requirement-space'; },
    async restart() { await app.close(); app = createApp(options); await app.listen(); } };
}

test('HTTP keeps a current rule reference separate from the exact user utterance', async t => {
  const f = await setup(t);
  const text = '为什么这样算？';
  const result = await f.submit('read-current', text, f.ref());
  assert.equal(result.status, 200);
  assert.equal(result.body.turn.text, text);
  assert.equal(result.body.turn.status, 'answered');
  assert.equal(result.body.turn.contextReference.target.id, 'change');
  assert.equal(f.calls[0].data.text, text);
  assert.equal(f.calls[0].data.referenceContext.source.kind, 'current');
  assert.equal(f.calls[0].data.referenceContext.target.id, 'change');
  assert.doesNotMatch(JSON.stringify(f.calls[0].data), /POISONED_CLIENT_QUOTE/u);
  const log = (await json(`${f.root}/conversation`)).body;
  assert.equal(log.turns[0].text, text);
  assert.equal(log.turns[0].contextReference.target.id, 'change');
});

test('HTTP rejects mismatched project, identity, version, preview and missing target before model work', async t => {
  const f = await setup(t);
  const original = f.ref();
  const bad = [
    { ...original, scope:{ ...original.scope, projectId:'another-project' } },
    { ...original, scope:{ ...original.scope, actor:'member-2' } },
    { ...original, scope:{ ...original.scope, session:'another-session' } },
    { ...original, scope:{ ...original.scope, working:{ ...original.scope.working, revision:99 } } },
    { ...original, scope:{ ...original.scope, previewRequestId:'old-preview' } },
    { ...original, source:{ ...original.source, version:99 } },
    { ...original, target:{ kind:'commands', id:'same-label-but-other-id' } },
  ];
  for (const [i, reference] of bad.entries()) {
    const result = await f.submit(`bad-${i}`, '把这个改成两件', reference);
    assert.equal(result.status, 409, `case ${i}`);
    assert.equal(result.body.error, 'STALE_REFERENCE', `case ${i}`);
  }
  assert.equal(f.calls.length, 0);
  assert.equal((await json(`${f.root}/conversation`)).body.turns.length, 0);
});

test('HTTP labels an older rule as historical context and resolves the matching current stable id', async t => {
  const f = await setup(t, { historical:true });
  const old = f.kernel.history[0];
  assert.notDeepEqual(version(f.file, 1).contract.commands.find(command => command.id === 'change').guard,
    f.kernel.current.contract.commands.find(command => command.id === 'change').guard);
  const result = await f.submit('historical', '以前为什么这样算？', f.ref({ source:old, historical:true }));
  assert.equal(result.status, 200);
  const context = f.calls[0].data.referenceContext;
  assert.equal(context.source.kind, 'history');
  assert.equal(context.source.version, 1);
  assert.equal(context.current.status, 'same-id');
  assert.equal(context.target.id, 'change');
  assert.notDeepEqual(context.historicalRule.guard, context.current.rule.guard);
  assert.doesNotMatch(JSON.stringify(context), /POISONED_CLIENT_QUOTE/u);
  assert.match(f.calls[0].instruction, /历史/u);
});

test('a removed historical target stays removed even if a new rule has the same content', async t => {
  const f = await setup(t, { historical:'removed' });
  const result = await f.submit('historical-removed', '以前的这个动作现在还有吗？', f.ref({ source:f.kernel.history[0], historical:true }));
  assert.equal(result.status, 200);
  assert.equal(f.calls[0].data.referenceContext.current.status, 'removed');
  assert.equal(f.calls[0].data.referenceContext.current.rule, undefined);
  assert.equal(f.calls[0].data.referenceContext.target.id, 'change');
});

test('a quoted current rule can produce an actual business preview and changed behavior', async t => {
  const f = await setup(t, { business:true });
  const result = await f.submit('change-current', '把这个动作改成最少两件。', f.ref());
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.notEqual(result.body.turn.status, 'answered');
  const { kernel } = (await json(`${f.root}/workbench`)).body;
  assert.equal(kernel.preview.request, 'change-current');
  assert.equal(kernel.preview.contract.commands.find(command => command.id === 'change').guard[2], 1);
  assert.equal(f.calls[0].data.text, '把这个动作改成最少两件。');
  assert.equal(f.calls[0].data.referenceContext.target.id, 'change');
  const command = input => json(`${f.root}/kernel`, { method:'command', session:kernel.session, actor:'member-1',
    previewRequestId:kernel.preview.request, id:'change', input });
  const create = await json(`${f.root}/kernel`, { method:'command', session:kernel.session, actor:'member-1',
    previewRequestId:kernel.preview.request, id:'create', input:{ qty:3 } });
  assert.equal(create.body.status, 'ok');
  assert.equal((await command({ id:create.body.id, delta:1 })).body.code, 'GUARD');
  assert.equal((await command({ id:create.body.id, delta:2 })).body.status, 'ok');
});

test('a picked control can produce a business change with the current target and new behavior', async t => {
  const f = await setup(t, { business:true });
  const result = await f.submit('change-picked', '把这个动作改成最少两件。', f.uiRef('btn_own_change'));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const { kernel } = (await json(`${f.root}/workbench`)).body;
  assert.equal(kernel.preview.request, 'change-picked');
  assert.equal(kernel.preview.contract.commands.find(command => command.id === 'change').guard[2], 1);
  assert.equal(f.calls[0].data.selectedTarget.target, 'btn_own_change');
  assert.equal(f.calls[0].data.referenceContext.target.id, 'dsl:btn_own_change');
});

test('a picked native title can still receive a pure appearance edit', async t => {
  const f = await setup(t, { style:true });
  const result = await f.submit('style-picked', '把这个标题改成蓝色。', f.uiRef('card_own::title'));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const { kernel } = (await json(`${f.root}/workbench`)).body;
  const spec = kernel.preview ?? kernel.current;
  assert.equal(spec.presentation.overrides.find(item => item.target === 'card_own::title')?.style?.color, 'blue');
  assert.deepEqual(spec.contract, f.kernel.current.contract);
  assert.ok(f.calls.some(call => call.data.referenceContext?.target.id === 'dsl:card_own::title'));
});

test('a record selection cannot be reused by a different actor or after the record changes', async t => {
  const f = await setup(t);
  const action = body => json(`${f.root}/kernel`, { session:f.scope.session, ...body });
  const created = await action({ method:'command', actor:'member-1', id:'create', input:{ qty:3 } });
  const selected = await action({ method:'select', actor:'member-1', entity:'item', id:created.body.id });
  assert.ok(selected.body.binding);
  const otherScope = { session:f.scope.session, actor:'member-2', working:f.scope.working, previewRequestId:null };
  const wrong = await json(`${f.root}/conversation`, { requestId:'wrong-record-actor', text:'为什么这样？', actor:'member-2',
    session:f.scope.session, requestScope:otherScope, reference:selected.body });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.error, 'STALE_REFERENCE');
  assert.equal((await action({ method:'command', actor:'member-1', id:'change', input:{ id:created.body.id, delta:1 } })).body.status, 'ok');
  const stale = await f.submit('stale-record', '为什么这样？', undefined, { reference:selected.body });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, 'STALE_REFERENCE');
  assert.equal(f.calls.length, 0);
});

test('a historical reference and actual answer survive clarification and a restarted plan without crossing actors', async t => {
  const text = '把这个动作调整为多角色多模块并处理旧记录。';
  const answer = '只对以后新记录生效。';
  let approving = false;
  const f = await setup(t, { historical:true, script:async ({ data }) => {
    if (approving) throw new Error('synthetic model failure after observing approved contract input');
    let content;
    if (data.capabilities?.includes('clarify')) {
      content = { route:data.answer ? 'plan' : 'clarify', plan:true, boost:false, reason:'先核对生效范围' };
    } else if (!data.answer) {
      content = { brief:'调整动作的生效范围。', decisions:[{ text:'POISONED_QUESTION 何时生效？',
        options:['POISONED_RECOMMENDATION', '以后'], reason:'影响不同' }] };
    } else {
      content = { title:'变更方案', summary:'以后生效', modules:[], risks:[], steps:[] };
    }
    return { content:JSON.stringify(content), usage:{ total_tokens:12 } };
  } });
  const first = await f.submit('historical-card', text, f.ref({ source:f.kernel.history[0], historical:true }));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.turn.status, 'clarification');
  const card = first.body.turn.result.clarification;
  const confirmation = { intent:'confirm-feedback', feedbackRequestId:card.requestId, questionnaireHash:card.questionnaireHash,
    answers:[{ questionId:card.questions[0].id, text:answer }] };
  const wrongScope = { session:f.scope.session, actor:'member-2', working:f.scope.working, previewRequestId:null };
  const wrongAnswer = await json(f.root + '/conversation', { ...confirmation, requestId:'other-actor-answer',
    session:f.scope.session, actor:'member-2', requestScope:wrongScope });
  assert.equal(wrongAnswer.status, 409);
  assert.equal(wrongAnswer.body.error, 'STALE_REFERENCE');
  const planned = await f.submit('historical-answer', '', undefined, confirmation);
  assert.equal(planned.status, 200, JSON.stringify(planned.body));
  assert.equal(planned.body.turn.status, 'plan_pending');
  assert.equal(planned.body.turn.contextReference.target.id, 'change');
  const pack = JSON.parse(readFileSync(join(dirname(f.file), 'guidance-pack.json'), 'utf8'));
  const expectedPack = assembleGuidancePack({ text, turns:[{ text, answers:[{ text:answer }] }] });
  assert.equal(pack.sources.retrievalTextHash, expectedPack.sources.retrievalTextHash);
  assert.doesNotMatch(JSON.stringify(pack.slices), /POISONED_(?:QUESTION|RECOMMENDATION|CLIENT_QUOTE)/u);

  await f.restart();
  const { kernel } = (await json(f.root + '/workbench')).body;
  const before = f.calls.length;
  const approvalUrl = f.app.baseUrl + '/api/kernel/' + f.project.id + '/plan';
  const wrongApproval = await json(approvalUrl, { action:'approve', requestId:'wrong-approval', actor:'member-2',
    session:kernel.session, planId:kernel.pendingPlan.planId });
  assert.equal(wrongApproval.status, 409);
  assert.equal(wrongApproval.body.error, 'STALE_REFERENCE');
  assert.equal(f.calls.length, before);

  approving = true;
  const correct = await json(approvalUrl, { action:'approve', requestId:'right-approval', actor:'member-1',
    session:kernel.session, planId:kernel.pendingPlan.planId });
  assert.equal(correct.body.error, 'MODEL_ERROR');
  const resumed = f.calls.at(-1).data;
  assert.equal(resumed.text, text);
  assert.equal(resumed.answer, answer);
  assert.equal(resumed.referenceContext.source.kind, 'history');
  assert.equal(resumed.referenceContext.target.id, 'change');
  assert.notDeepEqual(resumed.referenceContext.historicalRule.guard, resumed.referenceContext.current.rule.guard);
  assert.doesNotMatch(JSON.stringify({ text:resumed.text, answer:resumed.answer }), /POISONED_/u);
  assert.equal((await json(f.root + '/workbench')).body.kernel.pendingPlan.planId, kernel.pendingPlan.planId);
});

test('a selected record binding cannot be transferred to another project with an equivalent record', async t => {
  const a = await setup(t), b = await setup(t);
  const action = (f, body) => json(f.root + '/kernel', { session:f.scope.session, actor:'member-1', ...body });
  const first = await action(a, { method:'command', id:'create', input:{ qty:3 } });
  const second = await action(b, { method:'command', id:'create', input:{ qty:3 } });
  assert.equal(first.body.id, second.body.id);
  const selected = await action(a, { method:'select', entity:'item', id:first.body.id });
  const result = await b.submit('foreign-record', '为什么这条记录是这样？', undefined, {
    reference:{ ...selected.body, session:b.scope.session },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.error, 'STALE_REFERENCE');
  assert.equal(b.calls.length, 0);
});

test('a cited native element survives a page-only retry after service restart without accepting another actor', async t => {
  const f = await setup(t, { business:true, orchestration:false, script:async (_call, calls) => {
    if (calls.length === 1) return { content:JSON.stringify({ feedback:'appearance', cosmetic:true }), usage:{ total_tokens:12 } };
    if (calls.length === 2) throw new Error('synthetic drawing failure');
    return { content:JSON.stringify({ styleOverrides:[
      { target:'card_own::title', style:{ color:'blue' } },
    ] }), usage:{ total_tokens:12 } };
  } });
  const text = '把这个标题改成蓝色。';
  const failed = await f.submit('interrupted-style', text, f.uiRef('card_own::title'));
  assert.equal(failed.body.error, 'UI_INVALID', JSON.stringify(failed.body));
  await f.restart();
  const { kernel } = (await json(f.root + '/workbench')).body;
  assert.equal(kernel.canResumeView, true);
  assert.equal(kernel.resumeInput.contextReference.scope.session, kernel.session);
  assert.equal(kernel.resumeInput.contextReference.scope.actor, 'member-1');
  const scope = actor => ({ session:kernel.session, actor, working:kernel.working, previewRequestId:null });
  const wrong = await json(f.root + '/conversation', { ...kernel.resumeInput, requestId:'wrong-resume', resumeView:true,
    session:kernel.session, actor:'member-2', requestScope:scope('member-2') });
  assert.equal(wrong.status, 409);
  assert.equal(f.calls.length, 2);
  const resumed = await json(f.root + '/conversation', { ...kernel.resumeInput, requestId:'right-resume', resumeView:true,
    session:kernel.session, actor:'member-1', requestScope:scope('member-1') });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  assert.equal(resumed.body.turn.result.resumedView, true);
  assert.equal(f.calls.length, 3);
  const after = (await json(f.root + '/workbench')).body.kernel;
  assert.equal((after.preview ?? after.current).presentation.overrides.find(item => item.target === 'card_own::title').style.color, 'blue');
  assert.deepEqual((after.preview ?? after.current).contract, f.kernel.current.contract);
});

test('an unbound record reference cannot be treated as the old selected record', async t => {
  const f = await setup(t);
  const created = await json(f.root + '/kernel', { method:'command', session:f.scope.session, actor:'member-1',
    id:'create', input:{ qty:3 } });
  const selected = await json(f.root + '/kernel', { method:'select', session:f.scope.session, actor:'member-1',
    entity:'item', id:created.body.id });
  const { binding, ...unbound } = selected.body;
  assert.ok(binding);
  const result = await f.submit('unbound-record', '为什么这条记录是这样？', undefined, { reference:unbound });
  assert.equal(result.status, 409);
  assert.equal(result.body.error, 'STALE_REFERENCE');
  assert.equal(f.calls.length, 0);
});

test('an unverified CSS location may be discussed but cannot authorize a business change', async t => {
  const read = await setup(t);
  const css = f => ({ ...f.uiRef('card_own::title'), target:{ kind:'element', id:'css:#possibly-duplicated' } });
  const answer = await read.submit('css-question', '这个位置为什么这样？', css(read));
  assert.equal(answer.status, 200);
  assert.equal(answer.body.turn.status, 'answered');
  assert.equal(read.calls[0].data.referenceContext.targetStatus, 'page-location-unverified');
  const change = await setup(t, { business:true });
  const result = await change.submit('css-change', '把这个动作改成最少两件。', css(change));
  assert.equal(result.status, 409, JSON.stringify(result.body));
  assert.equal(result.body.error, 'STALE_REFERENCE');
  const after = (await json(change.root + '/workbench')).body.kernel;
  assert.equal(after.preview, undefined);
  assert.deepEqual(after.current.contract, change.kernel.current.contract);
});
