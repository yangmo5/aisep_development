import { exampleExpectations } from './expectation-simulation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tempFile } from './database.mjs';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';

const spec = n => JSON.parse(readFileSync(new URL(`fixtures/board/L${n}.json`, import.meta.url)));
const source = n => spec(n).sources.at(-1).text;
const html = '<html><body></body></html>';
const questions = { decisions: [{ text: '谁能操作？', options: ['任何人都能发，所有人立即可见。', '仅成员'], reason: '方便试用' }] };
function setup(t, outputs, expectations = []) {
  const root = dirname(tempFile(t)), calls = [];
  const modelClient = { async chat(turns) {
    calls.push(JSON.parse(turns.at(-1).content));
    const data = calls.at(-1);
    const next = data.sources ? expectations.shift() ?? exampleExpectations(data) : outputs.shift();
    return { content: typeof next === 'string' ? next : JSON.stringify(next), usage: { total_tokens: 12 } };
  } };
  const open = () => {
    const trial = createKernelTrial(root, { modelClient, inspect: async () => ({ controls: [] }) });
    t.after(() => trial.close());
    return trial;
  };
  const usage = () => readdirSync(root, { recursive: true }).filter(name => name.endsWith('usage.jsonl'))
    .flatMap(name => readFileSync(join(root, name), 'utf8').trim().split('\n').map(JSON.parse));
  return { open, calls, usage, root };
}

test('Studio resumes an exact card after reload without repeating intake, rejects stale answers and replays requests once', async t => {
  const { open, calls, usage } = setup(t, [questions, spec(0), html]);
  const trial = open();
  const text = '我想做一个轻量的留言板软件。';
  const { result: { intake } } = await trial.submit({ requestId: 'ask', text });
  assert.equal(intake.questions[0].text, questions.decisions[0].text);
  trial.close();
  const resumed = open();
  const reply = { requestId: 'answer', intent: 'confirm-intake', intakeRequestId: 'ask', intakeHash: intake.hash,
    answers: [{ questionId: intake.questions[0].id, text: questions.decisions[0].options[0] }] };
  await assert.rejects(resumed.submit({ ...reply, intakeHash: 'old' }), { code: 'STALE_CARD' });
  const turn = await resumed.submit(reply);
  assert.deepEqual(await resumed.submit(reply), turn);
  assert.equal(calls[1].text, text);
  assert.equal(calls[1].answer, reply.answers[0].text);
  assert.equal(resumed.turns()[0].result.intake.confirmedByRequestId, 'answer');
  assert.equal(resumed.view().workingDraft.revision, 1);
  assert.equal(usage().length, 4);
  assert.deepEqual(calls[2].sources.map(s=>s.text),[text,questions.decisions[0].text,reply.answers[0].text]);
});

test('Studio keeps one project from V1 to V4, isolates drafts, verifies visible references and logs no trial model calls', async t => {
  const { open, calls, usage } = setup(t, [spec(0), html, spec(1), html, spec(2), html, spec(3)]);
  const trial = open(), view = () => trial.view().kernel;
  const submit = (n, reference) => trial.submit({ requestId: 'turn.' + n, text: source(n), reference });
  const action = (method, args = {}) => trial.action({ method, session: view().session, ...args });
  const post = (actor, body) => action('command', { actor, id: 'post', input: { body } });
  const rows = actor => action('query', { actor, id: 'feed' }).rows;
  await submit(0);
  const original = view().session;
  assert.equal(post('guest-1', '旧记录').status, 'ok');
  await submit(1);
  assert.equal(view().preview.layoutChanged, false);
  assert.equal(rows('student-1').length, 1);
  action('adopt');
  assert.throws(() => action('reset', { session: original, confirmed: true }), { code: 'STALE_BASE' });
  await submit(2);
  assert.equal(view().preview.clearedRows, 1);
  assert.deepEqual(rows('student-1'), []);
  assert.throws(() => action('adopt'), { code: 'CLEAR_CONFIRMATION' });
  post('student-1', '仅预览');
  action('discard');
  assert.equal(rows('student-1')[0].body, '旧记录');
  action('preview');
  action('adopt', { confirmed: true });
  assert.deepEqual(rows('teacher-1'), []);
  post('teacher-1', '原待审');
  const record = { entity: 'message', id: 1 };
  assert.throws(() => action('select', { actor: 'student-1', ...record }), { code: 'TARGET' });
  const reference = action('select', { actor: 'teacher-1', ...record });
  await submit(3, reference);
  assert.deepEqual(calls.at(-2).selection, record);
  assert.equal(view().preview.layoutChanged, false);
  assert.ok(view().preview.visibility.every(r => !r.added.length && !r.removed.length));
  post('teacher-1', '试填');
  assert.deepEqual(rows('student-1').map(r => r.body), ['试填']);
  action('discard');
  assert.equal(view().current.number, 3);
  action('preview');
  action('adopt');
  assert.deepEqual(rows('teacher-1').map(r => r.status), ['pending']);
  post('teacher-1', '新记录');
  assert.deepEqual(rows('student-1').map(r => r.body), ['新记录']);
  const detail = input => action('query', { actor:'student-1', id:'feed', input });
  assert.deepEqual(detail({ id:1 }).rows, []);
  assert.deepEqual(detail({ _id:2 }).rows, rows('student-1'));
  assert.equal(detail({ id:1, _id:2 }).code, 'TYPE');
  assert.throws(() => action('reset'), { code: 'CLEAR_CONFIRMATION' });
  action('reset', { confirmed: true });
  assert.equal(rows('teacher-1').length, 0);
  assert.throws(() => action('caps', { actor: 'made-up' }), { code: 'ROLE' });
  trial.close();
  const restored = open().view().kernel;
  assert.equal(restored.current.number, 4);
  assert.deepEqual(restored.history.map(v => v.number), [1,2,3]);
  assert.ok(restored.current.changes.some(c => c.id === 'post'));
  assert.equal(usage().length, 11);
  assert.deepEqual(calls.at(-1).sources.map(s=>s.text),[0,1,2,3].map(source));
  assert.ok([restored.current,...restored.history].every(v=>v.verification.aligned));
  assert.equal(calls.length, 11);
});

test('Studio HTTP selects kernel only on creation, preserves backend on restart and isolates legacy projects', async t => {
  const { createApp } = await import('../../agent-v1/server/index.mjs');
  const dataRoot = dirname(tempFile(t));
  const options = { dataRoot, engine: 'v2', loadEnv: false, modelClient: { chat: async () => ({
    content: JSON.stringify(questions), usage: { total_tokens: 20 } }) } };
  let app;
  const start = async newTrialBackend => {
    app = createApp({ ...options, newTrialBackend });
    await app.listen();
  };
  t.after(() => app.close());
  const api = (suffix, data) => fetch(`${app.baseUrl}/api/projects${suffix}`, data && {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const create = async () => (await (await api('', { title: '试用' })).json()).project;
  await start('kernel');
  const first = await create();
  const { trialBackend } = await import('../../agent-v1/server/core/rdl-v2/storage.mjs');
  assert.equal(first.trialBackend, 'kernel');
  assert.equal(trialBackend(app.store.projectDir(first.id)), 'kernel');
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const command = fileURLToPath(new URL('../../trial-backend.mjs', import.meta.url));
  const info = JSON.parse(execFileSync(process.execPath, [command, '--project', first.id, '--data-dir', dataRoot]));
  assert.equal(info.backend, 'kernel');
  assert.equal(info.executor, 'pending');
  const base = `/${first.id}/requirement-space`;
  const response = await api(base + '/conversation', { requestId: 'ask', text: '需要借阅服务' });
  assert.equal((await response.json()).turn.status, 'clarification');
  await app.close();
  await start('legacy');
  assert.equal((await (await api(base + '/conversation')).json()).turns.length, 1);
  assert.ok((await (await api(base + '/workbench')).json()).kernel);
  const old = await create();
  assert.equal(old.trialBackend, undefined);
  assert.equal(trialBackend(app.store.projectDir(old.id)), 'legacy');
  assert.equal((await api(`/${old.id}/requirement-space/kernel`, { method: 'reset' })).status, 404);
  assert.equal((await (await api('')).json()).projects.find(p => p.id === first.id).trialBackend, 'kernel');
  await app.close();
  await start('rdl-v2');
  const linked = await create();
  assert.equal(trialBackend(app.store.projectDir(linked.id)), 'rdl-v2');
  assert.equal((await api(`/${linked.id}/requirement-space/kernel`, { method:'reset' })).status, 404);
  assert.ok((await (await api(base + '/workbench')).json()).kernel);
});

test('only explicit confirmation for the current adopted version exports and trial rows stay behind', async t => {
  const { open, calls, usage, root } = setup(t, [spec(0), html, spec(1), html]);
  const trial = open();
  const review = () => {
    const {kernel,workingDraft} = trial.view();
    return {method:'export', session:kernel.session, number:workingDraft?.revision, hash:workingDraft?.hash};
  };
  const path = join(root,'exports');
  assert.throws(()=>trial.action({...review(),confirmed:true}),{code:'NO_TRIAL'});
  await trial.submit({requestId:'r1',text:source(0)});
  const approval={...review(),confirmed:true};
  assert.equal(trial.action({session:approval.session,method:'command',id:'post',actor:'guest-1',input:{body:'只在试用库'}}).status,'ok');
  assert.throws(()=>trial.action(review()),{code:'EXPORT_CONFIRMATION'});
  assert.throws(()=>trial.action({...approval,hash:'stale'}),{code:'STALE_BASE'});
  assert.throws(()=>trial.action({...approval,number:2}),{code:'STALE_BASE'});
  await trial.submit({requestId:'r2',text:source(1)});
  assert.throws(()=>trial.action({...review(),confirmed:true}),{code:'PREVIEW_ACTIVE'});
  trial.action({method:'adopt',session:review().session});
  assert.throws(()=>trial.action(approval),{code:'STALE_BASE'});
  assert.ok(!existsSync(path));
  const result = trial.action({...review(),confirmed:true});
  assert.equal(dirname(result.directory),path);
  assert.equal(result.hash,review().hash);
  assert.equal(result.number,2);
  assert.equal(result.start,'node app/server.mjs');
  assert.equal(result.acceptance,'node tests/acceptance.mjs');
  assert.deepEqual(JSON.parse(readFileSync(join(result.directory,'contract.json'))), spec(1));
  assert.equal(existsSync(join(result.directory,'data')),false);
  assert.equal(calls.length,6);
  assert.equal(usage().length,6);
});

test('unresolved rules follow preview, discard, adoption, restart and history, independent of trial rows', async t => {
  const wrong = exampleExpectations(spec(1));
  wrong.scenarios[0].id='blindRead';
  wrong.scenarios[0].sources=['s2'];
  wrong.scenarios[0].steps[1].expect.rows[0].body='未对齐';
  const { open, usage } = setup(t, [spec(0),html,spec(1),spec(1),html,spec(2),html], [null,wrong]);
  let trial=open();
  const view=()=>trial.view().kernel;
  const act=method=>trial.action({method,session:view().session,confirmed:true});
  await trial.submit({requestId:'init',text:source(0)});
  const turn=await trial.submit({requestId:'next',text:source(1)});
  const warning=view().preview.verification;
  assert.equal(warning.aligned,false);
  assert.deepEqual(warning.disagreements[0].sources,[source(1)]);
  assert.deepEqual(turn.result.verification,warning);
  act('discard');
  assert.equal(view().current.verification.aligned,true);
  act('preview');
  act('adopt');
  trial.close();
  trial=open();
  assert.deepEqual(view().current.verification,warning);
  await trial.submit({requestId:'last',text:source(2)});
  act('adopt');
  assert.deepEqual(view().history[1].verification,warning);
  assert.equal(view().current.verification.aligned,true);
  assert.equal(usage().filter(r=>r.stage==='expectation').length,3);
});
