import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { exportApplication } from '../export/index.mjs';
import { startTrial } from '../gen/change.mjs';
import { generateCandidate } from '../gen/pipeline.mjs';
import { verifyExpectations } from '../gen/expectation.mjs';
import { reviseContractForAlignment } from '../gen/plan-and-revise.mjs';
import { buildContractPrompt } from '../gen/prompts.mjs';
import { PLATFORM_INVARIANTS } from '../gen/platform-invariants.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice } from './example.mjs';
import { tempFile } from './database.mjs';

const source = 'Use the trusted identity label when supplied; otherwise use the account identifier. Keep existing labels unchanged. Each person sees only their own items.';

function contractWithLabel(expression) {
  const contract = example();
  contract.entities[0].fields.push({ id:'label', type:'text', required:true });
  contract.commands[0].effects[0].set.label = expression;
  contract.commands[0].modifies.push('item.label');
  contract.queries[0].fields = ['_id', 'label'];
  return contract;
}

function independentPlan() {
  return {
    actors:{ withLabel:{roles:['member'],attrs:{label:'Ada'}}, missing:{roles:['member']}, existing:{roles:['member']}, peer:{roles:['member']} },
    scenarios:[
      {id:'provided',sources:['s1'],actor:'withLabel',steps:[
        {command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,label:'Ada'}]}},
        {actor:'peer',query:'own',expect:{rows:[]}},
      ]},
      {id:'absent',sources:['s1'],actor:'missing',steps:[
        {command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,label:'missing'}]}},
      ]},
      {id:'oldValue',sources:['s1'],actor:'existing',initial:{item:[
        {_id:1,_createdBy:'existing',qty:2,active:true,label:'Earlier'},
      ]},steps:[{query:'own',expect:{rows:[{_id:1,label:'Earlier'}]}}]},
    ],
  };
}

async function verify(t, contract) {
  const calls = [];
  const result = await verifyExpectations({
    dir:dirname(tempFile(t)), candidate:{contract}, sources:[{text:source}],
    ask:async (stage,prompt,input) => {
      calls.push({stage,prompt,input});
      assert.equal(calls.length,1, `unexpected mock call: ${prompt.slice(-1200)}`);
      return JSON.stringify(independentPlan());
    },
    revise:async () => ({error:'NOT_FIXED'}),
  });
  return {result,calls};
}

test('identity source guidance reaches the author and independent verifier through actual calls', async t => {
  const rule = PLATFORM_INVARIANTS.hostActorAttributes?.rule;
  assert.ok(rule, 'shared platform guidance is missing');
  assert.match(rule, /id.*roles/u);
  assert.match(rule, /attrs/u);
  assert.match(rule, /缺失.*EXPRESSION/u);
  assert.match(rule, /模拟.*不.*证明/u);
  assert.match(rule, /来源.*未落实/u);
  assert.match(rule, /只有.*原话.*实答.*回退/u);
  assert.match(rule, /已有.*属性|属性.*已有/u);

  const contract = example();
  contract.scenarios = [{id:'first',sources:['request'],steps:[
    {actor:alice,command:'create',input:{qty:3},expect:{status:'ok',id:1}},
  ]}];
  const authorCalls = [];
  await generateCandidate({dir:dirname(tempFile(t)),text:contract.sources[0].text,
    ask:async (stage,prompt) => {authorCalls.push({stage,prompt}); return JSON.stringify(contract);}});
  assert.equal(authorCalls.length,1);
  assert.equal(authorCalls[0].stage,'contract');
  assert.ok(authorCalls[0].prompt.includes(rule));

  const {calls} = await verify(t,contractWithLabel(['actor.attr','label']));
  assert.equal(calls[0].stage,'expectation');
  assert.ok(calls[0].prompt.includes(rule));
  assert.equal(calls[0].input.sources[0].text,source);
  assert.doesNotMatch(JSON.stringify(calls[0].input.commands),/"guard"|"effects"/u);
});

test('a supplied attribute works, while a missing attribute cannot be tested for null as a fallback', () => {
  const expression = ['if',['eq',['actor.attr','label'],null],['actor.id'],['actor.attr','label']];
  using kernel = openKernel(contractWithLabel(expression),{filename:':memory:'});
  const absent = {id:'missing',roles:['member']};
  const supplied = {id:'withLabel',roles:['member'],attrs:{label:'Ada'}};
  assert.deepEqual(kernel.command('create',absent,{qty:2}),{status:'error',code:'EXPRESSION',ruleId:'create'});
  assert.deepEqual(kernel.query('own',absent,{}),{status:'ok',rows:[]});
  assert.deepEqual(kernel.command('create',supplied,{qty:2}),{status:'ok',id:1});
  assert.deepEqual(kernel.query('own',supplied,{}),{status:'ok',rows:[{_id:1,label:'Ada'}]});
});

test('surgical alignment receives the same identity guidance once with the original disagreement', async t => {
  const base = buildContractPrompt({includeClarification:false});
  const failure = {code:'EXPECTATION_MISMATCH',disagreements:[{command:'create',step:1,sources:[source]}]};
  const candidate = example();
  let sent;
  await reviseContractForAlignment({
    failure,
    send:async (stage,prompt,input) => {sent={stage,prompt,input}; return JSON.stringify({ruleEdits:[],reason:'synthetic test'});},
    result:{contract:candidate,extern:{}},state:{},orchestration:{},compact:false,thin:false,
    data:{},fullContext:()=>({}),effectiveFullPrompt:base,drafting:base,
    answered:'',citation:'',guidanceRules:'',planNote:'',dir:dirname(tempFile(t)),
    check:()=>{throw new Error('unexpected candidate check');},
  });
  assert.equal(sent.stage,'contract');
  const rule = PLATFORM_INVARIANTS.hostActorAttributes.rule;
  assert.equal(sent.prompt.split(rule).length - 1,1);
  assert.ok(!sent.prompt.includes(PLATFORM_INVARIANTS.defaultOrderById.rule));
  assert.deepEqual(sent.input.failure,failure);
  assert.deepEqual(sent.input.previous.contract,candidate);
});

test('the real Studio trial identity omits attributes and does not invent them at command time', t => {
  const project = dirname(tempFile(t)), root = join(project,'kernel'), db = join(root,'working.sqlite');
  mkdirSync(root);
  const contract = contractWithLabel(['actor.attr','label']);
  openKernel(contract,{filename:db}).close();
  startTrial(db,{contract,html:'<!doctype html><html><body></body></html>'});
  const trial = createKernelTrial(project,{modelClient:null});
  t.after(() => trial.close());
  const {kernel} = trial.view();
  assert.deepEqual(kernel.actors.find(actor=>actor.id==='member-1'),{id:'member-1',roles:['member']});
  const scope = {session:kernel.session,actor:'member-1'};
  assert.deepEqual(trial.action({...scope,method:'command',id:'create',input:{qty:2}}),
    {status:'error',code:'EXPRESSION',ruleId:'create'});
  assert.deepEqual(trial.action({...scope,method:'query',id:'own'}),{status:'ok',rows:[]});
});

test('the exported default account omits attributes while an explicitly supplied identity retains them', async t => {
  const dir = join(dirname(tempFile(t)),'release'), contract = contractWithLabel(['actor.attr','label']);
  exportApplication({number:1,contract,extern:{},html:'<!doctype html><html><body></body></html>'},dir);
  const password = 'synthetic-only-test-password';
  const result = spawnSync(process.execPath,['app/cli.mjs','add','standard','member'],
    {cwd:dir,input:password+'\n',encoding:'utf8',env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''},timeout:30000});
  assert.equal(result.status,0,result.stderr);
  const {authenticate,addAccount} = await import(pathToFileURL(join(dir,'app','accounts.mjs')));
  const db = join(dir,'data','app.sqlite');
  const defaultActor = await authenticate(db,'standard',password);
  assert.deepEqual(defaultActor,{id:'standard',roles:['member']});
  const explicitActor = {id:'verified',roles:['member'],attrs:{label:'Ada'}};
  await addAccount(db,'verified',password,explicitActor);
  assert.deepEqual(await authenticate(db,'verified',password),explicitActor);
  using kernel = openKernel(contract,{filename:':memory:'});
  assert.equal(kernel.command('create',defaultActor,{qty:2}).code,'EXPRESSION');
  assert.equal(kernel.command('create',explicitActor,{qty:2}).status,'ok');
  assert.deepEqual(kernel.query('own',explicitActor,{}).rows,[{_id:1,label:'Ada'}]);
});

test('source-based expectations keep supplied, absent and existing values independent of candidate implementation', async t => {
  const viaAttribute = await verify(t,contractWithLabel(['actor.attr','label']));
  const attrCheck = viaAttribute.result.verification;
  assert.equal(attrCheck.aligned,false);
  assert.ok(attrCheck.passedIds.includes('provided'));
  assert.ok(attrCheck.passedIds.includes('oldValue'));
  const missing = attrCheck.disagreements.find(x=>x.scenario==='absent' && x.step===1);
  assert.deepEqual(missing.expected,{status:'ok',id:1});
  assert.deepEqual(missing.actual,{status:'error',code:'EXPRESSION',ruleId:'create'});
  assert.deepEqual(missing.sources,[source]);

  const viaId = await verify(t,contractWithLabel(['actor.id']));
  const idCheck = viaId.result.verification;
  assert.equal(idCheck.aligned,false);
  assert.ok(idCheck.passedIds.includes('absent'));
  assert.ok(idCheck.passedIds.includes('oldValue'));
  const supplied = idCheck.disagreements.find(x=>x.scenario==='provided' && x.step===2);
  assert.deepEqual(supplied.expected.rows,[{_id:1,label:'Ada'}]);
  assert.deepEqual(supplied.actual.rows,[{_id:1,label:'withLabel'}]);
  assert.deepEqual(supplied.sources,[source]);
});
