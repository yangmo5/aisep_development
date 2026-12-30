import { broadenRemoval, exampleExpectations } from './expectation-simulation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tempFile } from './database.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';

const spec = n => JSON.parse(readFileSync(new URL(`fixtures/board/L${n}.json`, import.meta.url)));
const source = n => spec(n).sources.at(-1).text;
const html = '<html><body></body></html>';
const questions = { decisions: [{ text: '谁能操作？', options: ['任何人都能发，所有人立即可见。', '仅成员'], reason: '方便试用' }] };
function setup(t, outputs, expectations = []) {
  const root = dirname(tempFile(t)), calls = [];
  const modelClient = { async chat(turns) {
    calls.push(JSON.parse(turns.at(-1).content));
    const data = calls.at(-1);
    const expected = data.sources ? expectations.shift() : undefined;
    const next = data.sources ? (typeof expected === 'function' ? expected(data) : expected ?? exampleExpectations(data)) : outputs.shift();
    if (next instanceof Error) throw next;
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

test('only the answers the person submitted travel with their questions, including custom answers containing newlines',async t=>{
  const first=spec(0), text=source(0);
  const card={decisions:[
    {text:'谁可以发？',options:['指定人先核准','任何人都可以发'],reason:'第一项便于统一把关'},
    {text:'何时可以查看？',options:['三天后可看','立即显示'],reason:'第一项便于提前准备'},
  ]};
  const picked=['任何人都可以发','发布后立即显示\n不做延时'];
  first.sources.push({id:'answer',text:picked.join('\n')});
  const {open,calls}=setup(t,[card,first,html]);
  const k=open();const {result:{intake}}=await k.submit({requestId:'pick',text});
  const answers=picked.map((text,i)=>({questionId:intake.questions[i].id,text}));
  await k.submit({requestId:'send',intakeRequestId:'pick',intakeHash:intake.hash,answers});
  assert.deepEqual(calls[1].decisions,card.decisions.map((q,i)=>({text:q.text,answer:picked[i]})));
  assert.deepEqual(calls[2].sources.map(s=>s.text),[text,card.decisions[0].text,picked[0],card.decisions[1].text,picked[1]]);
  assert.doesNotMatch(JSON.stringify(calls.slice(1)),/先核准|统一把关|三天后可看|提前准备/);
  assert.equal(k.turns()[0].result.intake.questions[1].options[0].text,'三天后可看');
  assert.deepEqual(k.turns()[1].answers,answers);
});

test('reviewed choices survive restart and a non-recommended answer wins without a second advice call',async t=>{
  const text='准备调价，旧单已经收了定金。', first='已有订单按原价结算', answer='全部按新的价格计算';
  const question={text:'调价前的订单如何处理？',options:[first,answer],reason:'维持已确认的价格',tradeoff:'是否追溯已经约定的价格'};
  const review={recommendations:[{question:'q0',option:first,practice:'change-history',basis:'preserve-existing',reason:'已确认的价格不会改变。'}]};
  const {open,calls}=setup(t,[{decisions:[question]},review,{},{ }]);
  const trial=open();const {result:{intake}}=await trial.submit({requestId:'first',text});trial.close();
  assert.equal(intake.questions[0].options[0].text,first);
  assert.equal(intake.questions[0].recommendation.practice.id,'knowledge.practice.change-history');
  const next=open();
  await assert.rejects(next.submit({requestId:'choose',intakeRequestId:'first',intakeHash:intake.hash,
    answers:[{questionId:'q0',text:answer}]}),{code:'CONTRACT_INVALID'});
  assert.equal(calls.length,4);assert.equal(calls[2].answer,answer);
  assert.equal(calls[2].decisions[0].answer,answer);
  assert.doesNotMatch(JSON.stringify(calls.slice(2)),/原价结算|维持已确认|change-history|追溯已经/);
  assert.equal(next.turns().length,1);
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
  const { createApp } = await import('../../server/index.mjs');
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
  const { trialBackend } = await import('../../server/core/trial-backend-storage.mjs');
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
  const result = await trial.action({...review(),confirmed:true});
  assert.equal(dirname(result.directory),path);
  assert.equal(result.hash,review().hash);
  assert.equal(result.number,2);
  assert.equal(result.start,'node app/server.mjs');
  assert.equal(result.acceptanceCommand,'node tests/acceptance.mjs');
  assert.equal(result.acceptance.status,'passed');
  assert.equal(result.acceptance.passed,true);
  assert.equal(result.deliveryEvidence.acceptance.executions,1);
  assert.deepEqual(JSON.parse(readFileSync(join(result.directory,'contract.json'))), spec(1));
  assert.equal(existsSync(join(result.directory,'data')),false);
  assert.equal(calls.length,6);
  assert.equal(usage().length,6);
});

test('preview shows action changes even if all reads stay identical and never tries the operation on the original rows',async t=>{
  const before=spec(1), after=broadenRemoval(before);
  const {open,calls}=setup(t,[before,html,after]);
  const trial=open(), view=()=>trial.view().kernel;
  const act=(method,args={})=>trial.action({method,session:view().session,actor:'student-2',...args});
  await trial.submit({requestId:'before',text:source(1)});
  for(const body of ['one','two']) assert.equal(act('command',{actor:'student-1',id:'post',input:{body}}).status,'ok');
  await trial.submit({requestId:'after',text:after.sources.at(-1).text});
  const {preview}=view(), callCount=calls.length;
  assert.ok(preview.visibility.every(v=>!v.added.length && !v.removed.length));
  assert.deepEqual(preview.actionImpact,['student-2','teacher-1','teacher-2'].map(actor=>({
    actor,entity:'message',command:'remove',added:2,removed:0,needsInput:false
  })));
  assert.equal(act('command',{id:'remove',input:{id:1}}).status,'ok');
  act('discard');
  assert.equal(act('command',{id:'remove',input:{id:1}}).status,'denied');
  assert.deepEqual(act('query',{id:'feed'}).rows.map(row=>row.body),['one','two']);
  act('preview');assert.deepEqual(view().preview.actionImpact,preview.actionImpact);
  act('adopt');assert.equal(act('query',{id:'feed'}).rows.length,2);
  assert.equal(act('command',{id:'remove',input:{id:1}}).status,'ok');
  assert.deepEqual(act('query',{id:'feed'}).rows.map(row=>row.body),['two']);
  assert.equal(calls.length,callCount);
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

test('a conversational question and an appearance request preserve business version, records, verification and delivery',async t=>{
  const next='<html><body><h2>New heading</h2></body></html>';
  const {open,calls}=setup(t,[spec(0),html,{feedback:'answer',reply:'按当前约定可直接发布。'},{feedback:'appearance'},next,spec(1),html]);
  let k=open();const view=()=>k.view().kernel;
  const step=(method,args={})=>k.action({method,session:view().session,...args});
  const submit=(requestId,text)=>k.submit({requestId,text});
  await submit('base',source(0));
  const original=view();
  const workReceipt=crypto.randomUUID(), previewReceipt=crypto.randomUUID();
  const write=(body,requestId)=>step('command',{actor:'guest-1',id:'post',input:{body},requestId,formDraftScope:view().formDraftScope});
  const receipts=(actor='guest-1',formDraftScope=view().formDraftScope)=>
    step('draftReceipts',{actor,input:[workReceipt,previewReceipt],formDraftScope}).committed;
  assert.equal(write('work',workReceipt).status,'ok');
  const info=await submit('question','现在可以直接发布吗？');
  assert.equal(info.result.message,'按当前约定可直接发布。');
  assert.equal(info.result.trialWork.calls,1);
  // contextUsage updates to meter the Q&A turn while all business state stays identical
  const { contextUsage: _afterQ, ...afterQView } = view();
  const { contextUsage: _origQ, ...origView } = original;
  assert.deepEqual(afterQView, origView);
  const design=await submit('layout','把标题放大一些');
  assert.equal(design.result.trialWork.calls,2);
  assert.equal(calls.at(-1).previousHtml,html);
  assert.equal(calls.at(-1).request,'把标题放大一些');
  assert.equal(view().preview.presentationOnly,true);assert.equal(view().preview.number,1);
  assert.deepEqual(view().preview.changes,[]);assert.deepEqual(view().preview.verification,original.current.verification);
  assert.match(k.frame(view().session)[0],/New heading/);
  const copy=view().formDraftScope;
  assert.notEqual(copy,original.formDraftScope);
  assert.throws(()=>receipts('guest-1',original.formDraftScope),{code:'STALE_BASE'});
  assert.equal(write('throwaway',previewReceipt).status,'ok');
  assert.deepEqual(receipts(),[previewReceipt]);
  step('discard');
  assert.doesNotMatch(k.frame(view().session)[0],/New heading/);
  assert.equal(view().formDraftScope,original.formDraftScope);
  step('preview');
  assert.notEqual(view().formDraftScope,copy);
  assert.deepEqual(receipts(),[]);
  step('adopt');k.close();k=open();
  assert.deepEqual(view().current.appearances,['layout']);
  assert.equal(view().current.number,1);assert.equal(view().current.request,'base');assert.equal(view().history.length,0);
  assert.deepEqual(view().working,original.working);assert.deepEqual(view().current.verification,original.current.verification);
  assert.equal(view().formDraftScope,original.formDraftScope);
  assert.deepEqual(receipts(),[workReceipt]);
  assert.deepEqual(receipts('guest-2'),[]);
  assert.throws(()=>receipts('guest-1',copy),{code:'STALE_BASE'});
  assert.deepEqual(step('query',{actor:'guest-1',id:'feed'}).rows.map(r=>r.body),['work']);
  const app=await step('export',{number:1,hash:original.working.hash,confirmed:true});
  assert.equal(readFileSync(join(app.directory,'ui/index.html'),'utf8'),next);
  assert.equal(calls.length,6);
  await submit('change',source(1));
  assert.deepEqual(calls.filter(c=>c.sources).at(-1).sources.map(s=>s.text),[source(0),source(1)]);
  step('adopt');assert.equal(view().current.number,2);assert.equal(view().history.length,1);
  assert.deepEqual(view().history[0].appearances,['layout']);
});

test('mixed design and business requests keep both changes, and a reply cannot contain a discarded rule',async t=>{
  const next='<html><body>Review</body></html>';
  const {open,calls}=setup(t,[spec(0),html,{feedback:'answer',reply:'已修改',contract:spec(1)},
    {contract:spec(1),refreshUi:true},next]);
  const trial=open();
  await trial.submit({requestId:'first',text:source(0)});
  await assert.rejects(trial.submit({requestId:'malformed',text:source(1)}),{code:'INVALID_FEEDBACK'});
  assert.ok(!trial.view().kernel.preview);
  const update=await trial.submit({requestId:'both',text:source(1)});
  assert.equal(update.result.trialWork.calls,3);
  assert.equal(calls.at(-1).previousHtml,html);
  assert.equal(calls.at(-1).request,source(1));
  const {session,preview}=trial.view().kernel;
  assert.ok(!preview.presentationOnly && preview.changes.length);
  trial.action({method:'adopt',session});
  assert.equal(trial.view().kernel.current.number,2);
  assert.match(trial.frame(trial.view().kernel.session)[0],/>Review</);
});

test('standard authoring preserves records on an additive change, including after a prior appearance edit',async t=>{
  // Explicit disposition wording ('旧记录默认为不置顶') bypasses grill-me clarify-gate under Epoch 2/3 routing
  const v1=spec(0), v2=spec(0), change='每条记录增加一个是否置顶的标记，旧记录默认为不置顶。';
  v2.sources.push({id:'extra',text:change});
  v2.entities[0].fields.push({id:'featured',type:'boolean',required:true,default:false});
  v2.commands[0].modifies.push(v2.entities[0].id+'.featured');
  v2.queries[0].fields.push('featured');
  for(const scenario of v2.scenarios)for(const step of scenario.steps)for(const row of step.expect.rows ?? [])row.featured=false;
  const revised=exampleExpectations({...v2,sources:[{id:'s1'},{id:'s2'}]});
  revised.scenarios[0].steps[1].expect.rows[0].featured=false;
  const {open}=setup(t,[v1,html,{feedback:'appearance'},'<html><body>Larger</body></html>',v2,html],[undefined,revised]);
  const k=open(), view=()=>k.view().kernel;
  const action=(method,props={})=>k.action({method,session:view().session,actor:'guest-1',...props});
  await k.submit({requestId:'init',text:source(0)});
  assert.equal(action('command',{id:'post',input:{body:'existing'}}).id,1);
  const initialScope=view().formDraftScope;
  await k.submit({requestId:'ui',text:'字再大一点'});action('adopt');
  await k.submit({requestId:'column',text:change});
  assert.equal(view().preview.preservedRows,1);
  const read=()=>action('query',{id:'feed'}).rows;
  assert.deepEqual(read().map(r=>[r.body,r.featured]),[['existing',false]]);
  action('adopt');assert.equal(view().current.number,2);
  assert.deepEqual(read().map(r=>[r.body,r.featured]),[['existing',false]]);
  assert.deepEqual(view().history[0].appearances,['ui']);
  assert.notEqual(view().formDraftScope,initialScope);
  assert.throws(()=>action('draftReceipts',{input:[],formDraftScope:initialScope}),{code:'STALE_BASE'});
  const newScope=view().formDraftScope;
  action('reset',{confirmed:true});
  assert.notEqual(view().formDraftScope,newScope);
});


test('adding a required input to an empty secondary entity never resets unrelated Studio records',async t=>{
  const initial=spec(0);
  initial.entities.push({id:'detail',fields:[{id:'title',type:'text',required:true}]});
  initial.commands.push({id:'writeDetail',roles:['guest'],sources:['public'],input:[{id:'title',type:'text',required:true}],
    guard:true,effects:[{op:'insert',entity:'detail',set:{title:['input','title']}}],modifies:['detail.title'],ensures:[]});
  initial.queries.push({id:'details',roles:['guest'],sources:['public'],entity:'detail',where:true,fields:['_id','title']});
  // Explicit forward-only disposition wording bypasses grill-me clarify-gate under Epoch 2/3 routing
  const next=structuredClone(initial),text='For new records only, details must include a quantity.';
  next.sources.push({id:'extra',text});
  const quantity={id:'quantity',type:'integer',required:true};
  next.entities[1].fields.push(quantity);
  next.commands[1].input.push(quantity);next.commands[1].effects[0].set.quantity=['input','quantity'];
  next.commands[1].modifies.push('detail.quantity');next.commands[1].sources.push('extra');
  next.queries[1].fields.push('quantity');
  const {open,calls}=setup(t,[initial,html,next,html]);
  let app=open();
  const view=()=>app.view().kernel;
  const action=(method,id,input)=>app.action({method,session:view().session,actor:'guest-1',id,input});
  const rows=id=>action('query',id).rows;
  await app.submit({requestId:'initial',text:source(0)});
  assert.equal(action('command','post',{body:'保留这条'}).id,1);
  await app.submit({requestId:'extra',text});
  assert.equal(view().preview.preservedRows,1);assert.equal(view().preview.clearedRows,0);
  assert.equal(rows('feed')[0].body,'保留这条');
  assert.equal(action('command','writeDetail',{title:'preview',quantity:1}).id,1);
  action('discard');action('preview');
  assert.deepEqual(rows('details'),[]);
  action('adopt');app.close();app=open();
  assert.equal(view().current.number,2);assert.equal(rows('feed')[0].body,'保留这条');
  assert.equal(action('command','writeDetail',{title:'missing'}).code,'TYPE');
  assert.deepEqual(rows('details'),[]);
  assert.equal(action('command','writeDetail',{title:'saved',quantity:4}).id,1);
  assert.deepEqual(rows('details'),[{_id:1,title:'saved',quantity:4}]);
  assert.equal(calls.length,6);
});

test('Studio distinguishes a cosmetic adjustment from a redesign within the current conversation', async t=>{
  const {open,usage}=setup(t,[spec(0),html,{feedback:'appearance',cosmetic:true},'<html><h1>Tint</h1></html>',
    {feedback:'appearance'},'<html><main>New</main></html>',{feedback:'appearance',cosmetic:true,contract:spec(1)}]);
  const trial=open();
  await trial.submit({requestId:'first',text:source(0)});
  for(const [requestId,text] of [['tint','把标题颜色改成深蓝色'],['structure','按状态分栏展示，重做信息层级']]) {
    await trial.submit({requestId,text});
    assert.equal(trial.view().kernel.preview.presentationOnly,true);
    const render=trial.turns().at(-1).workSteps.find(s=>s.key==='drawing');
    assert.equal(render.reasoningEffort,requestId==='tint'?'low':'high');
    trial.action({method:'discard',session:trial.view().kernel.session});
  }
  assert.deepEqual(usage().filter(c=>c.stage==='ui').map(c=>c.reasoningEffort),['high','low','high']);
  await assert.rejects(trial.submit({requestId:'mixed',text:source(1)}),{code:'INVALID_FEEDBACK'});
});

test('an explicit retry after UI transport interruption reuses only the checked work for that input across restart',async t=>{
  const {open,calls,usage}=setup(t,[spec(0),new Error('offline'),html]);
  const trial=open();
  const text=source(0);
  await assert.rejects(trial.submit({requestId:'first',text}),{code:'VIEW_INTERRUPTED'});
  assert.equal(trial.turns().length,0);
  assert.equal(trial.view().kernel.current,undefined);
  assert.equal(trial.view().kernel.canResumeView,true);
  assert.deepEqual(trial.view().kernel.viewError,{code:'VIEW_INTERRUPTED'});
  assert.equal(calls.length,3);
  trial.close();
  const again=open();
  const result=await again.submit({requestId:'again',text});
  assert.equal(result.result.resumedView,true);
  assert.equal(result.result.trialWork.calls,1);
  assert.equal(result.result.viewFailures[0].trialWork.unknown,1);
  assert.deepEqual(result.workSteps.map(x=>x.key),['received','resumeView','drawing','inspectView','install']);
  assert.deepEqual(calls[3],calls[2]);
  assert.equal(result.workSteps.find(step=>step.key==='drawing').reasoningEffort,'low');
  assert.deepEqual(Object.fromEntries(usage().filter(r=>r.event==='call' && r.stage==='ui').map(r=>[r.level,r.reasoningEffort])),{first:'high',again:'low'});
  assert.equal(usage().filter(r=>r.event==='call').length,4);
  assert.equal(again.view().kernel.current.number,1);
  assert.equal(again.view().kernel.current.verification.aligned,true);
  assert.ok(!again.view().kernel.canResumeView);
});

test('changing an answer after interrupted UI creation invalidates the checked draft and preserves the open card',async t=>{
  const first=questions.decisions[0].options[0], text='我想做一个轻量的留言板软件。';
  const {open,calls}=setup(t,[questions,spec(0),new Error('offline'),new Error('offline')]);
  const trial=open();
  const {result:{intake}}=await trial.submit({requestId:'ask',text});
  const reply={intent:'confirm-intake',intakeRequestId:'ask',intakeHash:intake.hash,
    answers:[{questionId:intake.questions[0].id,text:first}]};
  await assert.rejects(trial.submit({...reply,requestId:'original'}),{code:'VIEW_INTERRUPTED'});
  assert.equal(trial.turns().length,1);
  const stale=structuredClone(trial.view().kernel.resumeInput);
  reply.answers[0].text='仅成员';
  await assert.rejects(trial.submit({...reply,requestId:'other'}),{code:'MODEL_ERROR'});
  assert.equal(calls.at(-1).answer,'仅成员');
  const count=calls.length;
  assert.equal(trial.view().kernel.canResumeView,undefined);
  await assert.rejects(trial.submit({...stale,requestId:'stale',resumeView:true}),{code:'STALE_VIEW'});
  assert.equal(calls.length,count);
  assert.equal(trial.turns()[0].result.intake.confirmedByRequestId,undefined);
  assert.equal(trial.view().kernel.current,undefined);
});

test('a resumed feedback answer rechecks its scoped selection and opens only an unadopted preview',async t=>{
  const base=spec(0), next='<html><body>New drawing</body></html>';
  base.queries[0].input=[{id:'term',type:'text'}];
  const text='在这个留言中新增删除功能。', answer='作者可以删除自己的留言，不能删除别人的。';
  const candidate=structuredClone(base);
  candidate.sources.push({id:'owner',text:text+answer});
  candidate.commands.push({...structuredClone(spec(1).commands.find(command=>command.id==='remove')),
    roles:['guest'],sources:['owner']});
  const ownScenario=structuredClone(spec(1).scenarios.find(scenario=>scenario.id==='ownership'));
  ownScenario.sources=['owner'];
  ownScenario.steps=ownScenario.steps.filter(step=>!step.actor.roles.includes('outside'))
    .map(step=>({...step,actor:{...step.actor,roles:['guest']}}));
  candidate.scenarios.push(ownScenario);
  let independentCalls=0;
  const independent=({sources})=>{ independentCalls++; return {scenarios:[{id:'independentOwner',sources:[sources.at(-1).id],steps:[
    {actor:{id:'a',roles:['guest']},command:'post',input:{body:'one'},expect:{status:'ok',id:1}},
    {actor:{id:'b',roles:['guest']},query:'feed',expect:{status:'ok',rows:[{_id:1,body:'one'}]}},
    {actor:{id:'b',roles:['guest']},command:'post',input:{body:''},expect:{status:'denied',code:'GUARD',ruleId:'post'}},
    {actor:{id:'b',roles:['guest']},command:'remove',input:{id:1},expect:{status:'denied',code:'GUARD',ruleId:'remove'}},
    {actor:{id:'b',roles:['guest']},query:'feed',id:1,expect:{status:'ok',rows:[{_id:1,body:'one'}]}},
    {actor:{id:'a',roles:['guest']},command:'remove',input:{id:1},expect:{status:'ok',id:1}},
    {actor:{id:'b',roles:['guest']},query:'feed',id:1,expect:{status:'ok',rows:[]}},
  ]}]}; };
  const {open,calls,usage,root}=setup(t,[base,html,questions,{contract:candidate,refreshUi:true},'invalid','invalid',next],
    [undefined,independent]);
  let app=open();
  const view=()=>app.view().kernel;
  const act=(method,fields={})=>app.action({method,actor:'guest-1',session:view().session,...fields});
  await app.submit({requestId:'base',text:source(0)});
  const original=view().current;
  assert.equal(act('command',{id:'post',input:{body:'original'}}).status,'ok');
  const reference=act('select',{entity:'message',id:1,read:{query:'feed',input:{term:'private filter'}}});
  const database=()=>readFileSync(join(root,'kernel','working.sqlite'));
  const untouched=database();
  const {result:{clarification}}=await app.submit({requestId:'card',text,reference});
  const reply={intent:'confirm-feedback',feedbackRequestId:'card',questionnaireHash:clarification.questionnaireHash,
    answers:[{questionId:'q0',text:answer}]};
  await assert.rejects(app.submit({...reply,requestId:'answer'}),{code:'UI_INVALID',attempts:2});
  const before=calls.length;
  assert.deepEqual(view().current,original);
  assert.equal(view().preview,undefined);
  assert.deepEqual(database(),untouched);
  app.close();app=open();
  const input=view().resumeInput;
  const {read,...selected}=reference;
  assert.deepEqual(input,{...reply,text,reference:{...selected,session:view().session}});
  assert.notEqual(input.reference.session,reference.session);
  assert.doesNotMatch(JSON.stringify([input,app.turns(),calls]),/private filter/);
  const retry={...input,resumeView:true,requestId:'retry'};
  for(const change of [{feedbackRequestId:'old'},{questionnaireHash:'wrong'},
    {reference:{...input.reference,actor:'guest-2'}},{reference:{...input.reference,id:2}},
    {reference:{...input.reference,binding:'stale'}},{reference}]) {
    await assert.rejects(app.submit({...retry,...change}),{code:'STALE_VIEW'});
  }
  assert.equal(calls.length,before);
  const turn=await app.submit(retry);
  assert.deepEqual(turn.answers,reply.answers);
  assert.equal(turn.feedbackRequestId,'card');
  assert.equal(turn.result.trialWork.calls,1);
  assert.equal(calls.length,before+1);
  assert.equal(calls.at(-1).request,text+'\n'+answer);
  assert.equal(calls.at(-1).previousHtml,html);
  assert.equal(usage().filter(c=>c.event==='call').length,calls.length);
  assert.deepEqual(view().current,original);
  assert.equal(view().preview.request,'retry');
  assert.deepEqual(view().preview.contract,candidate);
  assert.deepEqual(candidate.queries[0],base.queries[0]);
  assert.deepEqual(candidate.commands.find(command=>command.id==='post'),base.commands.find(command=>command.id==='post'));
  assert.deepEqual(candidate.roles,base.roles);
  assert.deepEqual(candidate.scenarios.find(scenario=>scenario.id==='immediate'),base.scenarios[0]);
  assert.equal(turn.result.stabilityReceipt.verdict,'UNKNOWN_SCOPE');
  assert.ok(turn.result.stabilityReceipt.scenarioReplays.some(item=>item.scenarioId==='immediate' && item.baselinePass && item.candidatePass));
  assert.equal(turn.result.verification.aligned,true);
  assert.equal(turn.result.verification.passed,1);
  assert.equal(turn.result.verification.total,1);
  assert.equal(independentCalls,1);
  assert.deepEqual(await app.submit(retry),turn);
  assert.equal(calls.length,before+1);
  await assert.rejects(app.submit({...retry,requestId:'retry-again'}),{code:'STALE_VIEW'});
  assert.equal(calls.length,before+1);
  assert.deepEqual(database(),untouched);
  assert.match(app.frame(view().session)[0],/New drawing/);
  app.close();app=open();
  assert.equal(view().preview.request,'retry');
  assert.equal(view().preview.stabilityReceipt.verdict,'UNKNOWN_SCOPE');
  assert.deepEqual(view().preview.contract,candidate);
  assert.match(app.frame(view().session)[0],/New drawing/);
  assert.deepEqual(database(),untouched);
  act('discard');
  assert.equal(view().canResumeView,undefined);
  assert.deepEqual(view().current,original);
  assert.doesNotMatch(app.frame(view().session)[0],/New drawing/);
  assert.deepEqual(act('query',{id:'feed'}).rows,[{_id:1,body:'original'}]);
  assert.deepEqual(act('query',{id:'feed',actor:'guest-2'}).rows,[{_id:1,body:'original'}]);
  assert.deepEqual(database(),untouched);
});

for (const interrupted of [false,true]) test(`a ${interrupted?'resumed':'direct'} feedback preview blocks the same unverified role and scenario removal`,async t=>{
  const base=spec(0), candidate=spec(1), revised='<html><body>New drawing</body></html>';
  base.queries[0].input=[{id:'term',type:'text'}];
  const pages=interrupted ? ['invalid','invalid',revised] : [revised];
  const {open,calls,root}=setup(t,[base,html,questions,{contract:candidate,refreshUi:true},...pages]);
  let app=open();
  const view=()=>app.view().kernel;
  const act=(method,fields={})=>app.action({method,actor:'guest-1',session:view().session,...fields});
  await app.submit({requestId:'base',text:source(0)});
  const original=view().current;
  assert.equal(act('command',{id:'post',input:{body:'original'}}).status,'ok');
  const reference=act('select',{entity:'message',id:1,read:{query:'feed',input:{term:'private filter'}}});
  const database=()=>readFileSync(join(root,'kernel','working.sqlite'));
  const untouched=database();
  const cut=source(1).indexOf('。')+1;
  const text=source(1).slice(0,cut), answer=source(1).slice(cut);
  const {result:{clarification}}=await app.submit({requestId:'card',text,reference});
  const reply={intent:'confirm-feedback',feedbackRequestId:'card',questionnaireHash:clarification.questionnaireHash,
    answers:[{questionId:'q0',text:answer}]};
  let submission={...reply,requestId:'answer'};
  if (interrupted) {
    await assert.rejects(app.submit(submission),{code:'UI_INVALID',attempts:2});
    app.close(); app=open();
    submission={...view().resumeInput,resumeView:true,requestId:'retry'};
  }
  let failure;
  await assert.rejects(app.submit(submission),error=>{
    failure=error.failure;
    return error.code==='UI_INVALID' && failure?.code==='UI_CHANGE_SCOPE';
  });
  const receipt=failure.receipt;
  assert.equal(receipt.verdict,'BLOCKED_SCOPE_VIOLATION');
  assert.ok(receipt.violations.some(item=>item.key==='role:guest'));
  assert.ok(receipt.violations.some(item=>item.key==='scenario:immediate'));
  assert.ok(receipt.violations.some(item=>item.code==='CONTROL_REGRESSION' && item.key==='scenario:immediate'));
  assert.ok(receipt.actualChanges.some(item=>item.key==='query:feed' && item.change==='modified'));
  assert.deepEqual(base.queries[0].input,[{id:'term',type:'text'}]);
  assert.equal(candidate.queries[0].input,undefined);
  assert.ok(base.queries[0].roles.includes('guest'));
  assert.ok(!candidate.queries[0].roles.includes('guest'));
  assert.deepEqual(view().current,original);
  assert.equal(view().preview,undefined);
  assert.deepEqual(database(),untouched);
  assert.doesNotMatch(JSON.stringify([app.turns(),calls]),/private filter/);
});

for(const appearance of [true,false]) test('adopting an earlier '+(appearance?'appearance':'version')+' invalidates a later redraw',async t=>{
  const {open,calls}=setup(t,[spec(0),html,appearance?{feedback:'appearance'}:spec(1),'<html><body>Earlier preview</body></html>',
    {feedback:'appearance'},'invalid','invalid']);
  const app=open();
  const view=()=>app.view().kernel;
  const act=method=>app.action({method,session:view().session});
  await app.submit({requestId:'base',text:source(0)});
  await app.submit({requestId:'one',text:appearance?'Change title':source(1)});
  act('discard');
  await assert.rejects(app.submit({requestId:'two',text:'Adjust spacing'}),{code:'UI_INVALID'});
  assert.equal(view().canResumeView,true);
  const retry={...view().resumeInput,requestId:'retry',resumeView:true}, before=calls.length;
  act('preview');
  assert.equal(view().canResumeView,undefined);
  await assert.rejects(app.submit(retry),{code:'STALE_VIEW'});
  act('adopt');
  assert.equal(view().current.number,appearance?1:2);
  assert.equal(view().canResumeView,undefined);
  await assert.rejects(app.submit(retry),{code:'STALE_VIEW'});
  assert.equal(calls.length,before);
});

test('a reference lost on reset cannot be restored from the same row number',async t=>{
  const {open,calls}=setup(t,[spec(0),html,{feedback:'appearance'},'invalid','invalid']);
  const app=open();
  const view=()=>app.view().kernel;
  const act=(method,fields={})=>app.action({method,session:view().session,actor:'guest-1',...fields});
  await app.submit({requestId:'base',text:source(0)});
  const write=()=>act('command',{id:'post',input:{body:'same'}});
  assert.equal(write().id,1);
  const reference=act('select',{entity:'message',id:1});
  await assert.rejects(app.submit({requestId:'change',text:'Adjust spacing',reference}),{code:'UI_INVALID'});
  const retry={...view().resumeInput,requestId:'retry',resumeView:true}, before=calls.length;
  assert.equal(view().canResumeView,true);
  act('reset',{confirmed:true});
  assert.equal(write().id,1);
  assert.equal(view().canResumeView,undefined);
  await assert.rejects(app.submit(retry),{code:'STALE_VIEW'});
  assert.equal(calls.length,before);
});


test('changing the selected record without a version change invalidates the redraw across restart',async t=>{
  const {open,calls}=setup(t,[spec(1),html,{feedback:'appearance'},'invalid','invalid']);
  let app=open();
  const view=()=>app.view().kernel;
  const act=(method,fields)=>app.action({method,session:view().session,actor:'student-1',...fields});
  await app.submit({requestId:'base',text:source(1)});
  assert.equal(act('command',{id:'post',input:{body:'sample'}}).id,1);
  const reference=act('select',{entity:'message',id:1});
  await assert.rejects(app.submit({requestId:'change',text:'Adjust spacing',reference}),{code:'UI_INVALID'});
  app.close();app=open();
  const retry={...view().resumeInput,requestId:'retry',resumeView:true}, before=calls.length;
  assert.equal(retry.reference.session,view().session);
  assert.equal(act('command',{id:'remove',input:{id:1}}).status,'ok');
  assert.equal(view().canResumeView,undefined);
  assert.equal(view().resumeInput,undefined);
  assert.equal(view().current.number,1);
  await assert.rejects(app.submit(retry),{code:'STALE_VIEW'});
  app.close();app=open();
  assert.equal(view().canResumeView,undefined);
  assert.equal(calls.length,before);
});
