import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { computeImpactScope, createCandidateChecker } from '../gen/contract-helpers.mjs';
import { readRoleContinuity } from '../gen/role-continuity.mjs';
import { reconcileRoleContinuity, reviewRoleContinuity } from '../gen/role-continuity-review.mjs';
import { generateCandidate } from '../gen/pipeline.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { alice, example } from './example.mjs';
import { tempFile } from './database.mjs';

const first = 'Staff can create and change their own records. Reviewers are staff.';
const change = 'Add a reviewer who can inspect the records.';
const r = { id:'reviewer-1', roles:['reviewer'] };
const b = { id:'member-2', roles:['member'] };
const own = ['eq', ['row','_createdBy'], ['actor.id']];

function fixture() {
  const before = example();
  before.sources = [{ id:'s1', text:first }];
  before.queries[0].fields = ['_id','qty'];
  before.queries[0].where = own;
  before.commands[1].guard = ['and', own, ['gt',['input','delta'],0]];
  before.commands[1].ensures = [];
  for (const rule of [...before.commands, ...before.queries, ...before.invariants]) rule.sources = ['s1'];
  before.scenarios = [{ id:'prior', sources:['s1'], steps:[
    { command:'create', actor:alice, input:{qty:-1}, expect:{status:'invalid',code:'TYPE',ruleId:'create'} },
    { command:'create', actor:alice, input:{qty:2}, expect:{status:'ok',id:1} },
    { query:'own', actor:alice, expect:{status:'ok',rows:[{_id:1,qty:2}]} },
    { query:'own', actor:b, expect:{status:'ok',rows:[]} },
    { command:'change', actor:b, input:{id:1,delta:1}, expect:{status:'denied',code:'TARGET',ruleId:'change'} },
    { query:'own', actor:alice, expect:{status:'ok',rows:[{_id:1,qty:2}]} },
    { command:'change', actor:alice, input:{id:1,delta:1}, expect:{status:'ok',id:1} },
    { query:'own', actor:alice, expect:{status:'ok',rows:[{_id:1,qty:3}]} },
  ] }];
  const after = structuredClone(before);
  after.sources.push({id:'s2',text:change});
  after.roles.push('reviewer');
  after.commands[0].roles = ['member','reviewer'];
  after.queries[0].roles = ['member','reviewer'];
  const verification = { now:'2026-01-01T00:00:00.000Z', sources:[{id:'e1',text:change}],
    passedIds:['newRole'], scenarios:[{id:'newRole',sources:['e1'],steps:[
      {command:'create',actor:r,input:{qty:2},expect:{status:'ok',id:1}},
      {query:'own',actor:r,expect:{status:'ok',rows:[{_id:1,qty:2}]}},
    ]}] };
  const roleContinuity = [{role:'reviewer', relation:'subset', parent:'member',
    citations:[{source:'s1',quote:'Reviewers are staff.'}], exceptions:[]}];
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  return { before:{contract:before}, after:{contract:after,verification,roleContinuity}, options:{originals:[change]} };
}

function addRevocationProof(after, revoked) {
  after.verification.sources.push({id:'e2',text:revoked});
  after.verification.passedIds.push('revokeProof');
  after.verification.scenarios.push({id:'revokeProof',sources:['e2'],steps:[
    {command:'change',actor:r,input:{id:1,delta:1},expect:{status:'denied',code:'ROLE',ruleId:'change'}},
  ]});
}

function keepLiteralIdentityPolicy(before, after) {
  // A named identity in policy prevents treating an invented ID as an
  // interchangeable same-role person, even when this particular guard is true.
  const guard=['or',['eq',['actor.id'],'named-person'],['ne',['actor.id'],'named-person']];
  for (const spec of [before,after]) {
    const command=spec.contract.commands.find(item=>item.id==='change');
    command.guard=['and',command.guard,structuredClone(guard)];
  }
}

test('a newly specialized role cannot silently lose an unchanged personal capability', () => {
  const {before,after,options} = fixture();
  assert.throws(() => preserveBusiness(before,after,options), error => {
    assert.equal(error.code,'BUSINESS_REGRESSION');
    assert.equal(error.diagnostic.reason,'ROLE_CONTINUITY_MISSING');
    assert.equal(error.diagnostic.rule,'commands.change');
    assert.equal(error.diagnostic.role,'reviewer');
    return true;
  });
});

test('the production candidate checker requires a sourced classification and passes it to preservation', t => {
  const {before,after,options}=fixture();
  const checker=createCandidateChecker({previous:before,text:change,data:{},state:{},dir:dirname(tempFile(t)),
    now:'2026-01-01T00:00:00.000Z'});
  assert.throws(()=>checker({contract:after.contract,extern:{}},1),error=>error.code==='ROLE_CONTINUITY_INVALID');
  const checked=checker({contract:after.contract,extern:{},roleContinuity:after.roleContinuity},1);
  assert.deepEqual(checked.roleContinuity,after.roleContinuity);
  assert.throws(()=>preserveBusiness(before,{...checked,verification:after.verification},options),
    error=>error.diagnostic?.reason==='ROLE_CONTINUITY_MISSING');
});

test('alignment keeps the checked relationship when a revised contract omits metadata', t => {
  const {before,after}=fixture();
  const checker=createCandidateChecker({previous:before,text:change,data:{},state:{},dir:dirname(tempFile(t)),
    now:'2026-01-01T00:00:00.000Z'});
  const checked=checker({contract:after.contract,extern:{},roleContinuity:after.roleContinuity},1);
  const aligned=checker({contract:after.contract,extern:{}},'alignment',checked);
  assert.deepEqual(aligned.roleContinuity,checked.roleContinuity);
});

test('direct modular authoring receives role guidance and can classify an independent external role', async t => {
  const {before}=fixture();
  const prior=structuredClone(before.contract);
  prior.entities.push({id:'other',fields:[{id:'name',type:'text',required:true}]});
  const words='Add a separate external auditor with a read-only activity log.';
  const calls=[];
  const delta={addRoles:['auditor'],addSources:[{id:'s2',text:words}],addQueries:[
    {id:'activity',sources:['s2'],roles:['auditor'],entity:'other',where:true,fields:['_id','name']}],
    addScenarios:[{id:'auditorRead',sources:['s2'],steps:[
      {query:'activity',actor:{id:'audit-1',roles:['auditor']},expect:{status:'ok',rows:[]}}]}]};
  const result=await generateCandidate({previous:{contract:prior},text:words,dir:dirname(tempFile(t)),
    now:'2026-01-01T00:00:00.000Z',orchestration:{},ask:async (stage,prompt)=>{
      calls.push({stage,prompt});
      return JSON.stringify({contractDelta:delta,roleContinuity:[{role:'auditor',relation:'independent',
        citations:[{source:'s2',quote:'separate external auditor'}],exceptions:[]}]});
    }});
  assert.equal(calls.length,1);
  assert.match(calls[0].prompt,/roleContinuity/u);
  assert.match(calls[0].prompt,/首次创建[^。]*后续修改[^。]*其他入口/u);
  assert.equal(result.roleContinuity[0].relation,'independent');
  assert.equal(result.contract.commands.some(item=>item.roles.includes('auditor')),false);
  assert.equal(result.contract.queries.find(item=>item.id==='own').roles.includes('auditor'),false);
});

test('a partial relationship record does not make another additive role invalid', t => {
  const {before,after}=fixture();
  after.contract.commands.find(item=>item.id==='change').roles.push('reviewer');
  after.contract.roles.push('auditor');
  const checker=createCandidateChecker({previous:before,text:change,data:{},state:{},dir:dirname(tempFile(t)),
    now:'2026-01-01T00:00:00.000Z'});
  const checked=checker({contract:after.contract,extern:{},roleContinuity:after.roleContinuity},1);
  assert.deepEqual(checked.roleContinuityUnreviewed,['auditor']);
  after.verification.scenarios[0].steps.push({command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}});
  assert.doesNotThrow(()=>preserveBusiness(before,{...checked,verification:after.verification},{originals:[change]}));
});

test('an unclassified legacy role is retained as unreviewed in a later candidate', t => {
  const {after}=fixture();
  const previous={contract:after.contract,verification:{roleContinuityUnreviewed:['reviewer']}};
  const checker=createCandidateChecker({previous,text:'Change the heading.',data:{},state:{},dir:dirname(tempFile(t)),
    now:'2026-01-01T00:00:00.000Z'});
  const contract=structuredClone(after.contract);
  contract.sources.push({id:'s3',text:'Change the heading.'});
  const checked=checker({contract,extern:{}},1);
  assert.deepEqual(checked.roleContinuityUnreviewed,['reviewer']);
});

test('independent subject review uses original sources without seeing the author classification', async () => {
  const {before,after}=fixture();
  let request;
  const reviewed=await reviewRoleContinuity({previous:before,contract:after.contract,currentTexts:[change],
    ask:async (stage,prompt,input)=>{
      request={stage,prompt,input};
      return JSON.stringify({roleContinuity:after.roleContinuity});
    }});
  assert.equal(reviewed.status,'reviewed');
  assert.deepEqual(reviewed.roleContinuity,after.roleContinuity);
  assert.equal(request.stage,'expectation');
  assert.match(request.prompt,/原话/u);
  assert.equal(JSON.stringify(request.input).includes('citations'),false);
  assert.deepEqual(request.input.roles,['reviewer']);
  const unknown=await reviewRoleContinuity({previous:before,contract:after.contract,currentTexts:[change],
    ask:async()=>JSON.stringify({roleContinuity:[{role:'reviewer',relation:'unknown',citations:[],exceptions:[]}]})});
  assert.equal(unknown.status,'unresolved');
  const forged=structuredClone(after.roleContinuity);
  forged[0].citations[0].quote='fabricated';
  assert.equal((await reviewRoleContinuity({previous:before,contract:after.contract,currentTexts:[change],
    ask:async()=>JSON.stringify({roleContinuity:forged})})).status,'unresolved');
  assert.equal((await reviewRoleContinuity({previous:before,contract:after.contract,currentTexts:[change],
    ask:async()=>'{"roleContinuity":[],"roleContinuity":[]}'})).status,'unresolved');
  const authorSaysIndependent=[{role:'reviewer',relation:'independent',citations:[{source:'s2',quote:change}],exceptions:[]}];
  assert.equal(reconcileRoleContinuity({authored:authorSaysIndependent,review:reviewed}).status,'conflict');
  assert.equal(reconcileRoleContinuity({authored:after.roleContinuity,review:reviewed}).status,'agreed');
  assert.equal(reconcileRoleContinuity({review:reviewed}).status,'agreed');
  assert.equal(reconcileRoleContinuity({authored:after.roleContinuity,review:unknown}).status,'unresolved');
});

test('subject review accepts a sourced independent external identity without assigning old operations', async () => {
  const {before}=fixture();
  const contract=structuredClone(before.contract);
  const words='Add a separate external auditor for the new activity log.';
  contract.roles.push('auditor');
  contract.sources.push({id:'s2',text:words});
  const relation=[{role:'auditor',relation:'independent',citations:[{source:'s2',quote:'separate external auditor'}],exceptions:[]}];
  const result=await reviewRoleContinuity({previous:before,contract,currentTexts:[words],
    ask:async()=>JSON.stringify({roleContinuity:relation})});
  assert.equal(result.status,'reviewed');
  assert.deepEqual(result.roleContinuity,relation);
  assert.equal([...contract.commands,...contract.queries].some(rule=>rule.roles.includes('auditor')),false);
});

test('legacy candidate flows through independent review, correction and next-round preservation', async t => {
  const {before,after,options}=fixture();
  const checker=createCandidateChecker({previous:before,text:change,data:{},state:{},dir:dirname(tempFile(t)),
    now:'2026-01-01T00:00:00.000Z'});
  const legacy=checker(structuredClone(after.contract),1);
  assert.deepEqual(legacy.roleContinuityUnreviewed,['reviewer']);
  const review=await reviewRoleContinuity({previous:before,contract:legacy.contract,currentTexts:[change],
    ask:async()=>JSON.stringify({roleContinuity:after.roleContinuity})});
  const agreement=reconcileRoleContinuity({authored:legacy.roleContinuity,review});
  assert.equal(agreement.status,'agreed');
  assert.throws(()=>preserveBusiness(before,{...legacy,roleContinuity:agreement.roleContinuity,
    verification:after.verification},options),error=>error.diagnostic?.reason==='ROLE_CONTINUITY_MISSING');
  const fixed=structuredClone(after.contract);
  fixed.commands.find(command=>command.id==='change').roles.push('reviewer');
  const checked=checker({contract:fixed,extern:{},roleContinuity:agreement.roleContinuity},'alignment',legacy);
  after.verification.scenarios[0].steps.push({command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}});
  const preserved=preserveBusiness(before,{...checked,verification:after.verification},options);
  const previous={contract:fixed,verification:preserved.verification};
  const next=structuredClone(fixed);
  next.sources.push({id:'s3',text:'A later change.'});
  next.commands.find(command=>command.id==='change').roles=['member'];
  const nextChecker=createCandidateChecker({previous,text:'A later change.',data:{},state:{},dir:dirname(tempFile(t)),
    now:'2026-01-01T00:00:00.000Z'});
  const nextChecked=nextChecker({contract:next,extern:{}},1);
  assert.deepEqual(nextChecked.roleContinuity,preserved.verification.roleContinuity);
  assert.throws(()=>preserveBusiness(previous,{...nextChecked,verification:after.verification},
    {originals:['A later change.']}),error=>error.diagnostic?.reason==='ROLE_CONTINUITY_MISSING');
});

test('a real earlier answer can ground a relation even when only verification kept it', () => {
  const {before,after}=fixture();
  const answer='Reviewers belong to the staff group.';
  before.verification={sources:[{id:'old-answer',text:answer},{id:'old-question',text:'Are reviewers staff?',kind:'question'}]};
  after.contract.sources.push({id:'s3',text:answer});
  const relation=[{role:'reviewer',relation:'subset',parent:'member',
    citations:[{source:'s3',quote:answer}],exceptions:[]}];
  assert.deepEqual(readRoleContinuity({previous:before,contract:after.contract,value:relation,currentTexts:[change]}),relation);
  after.contract.sources.push({id:'s4',text:'Are reviewers staff?'});
  relation[0].citations=[{source:'s4',quote:'Are reviewers staff?'}];
  assert.throws(()=>readRoleContinuity({previous:before,contract:after.contract,value:relation,currentTexts:[change]}),
    {code:'ROLE_CONTINUITY_INVALID'});
});

test('successful old calls can supply isolated peer and readback controls when the archive omitted them', () => {
  const {before,after,options}=fixture();
  before.contract.scenarios[0].steps=before.contract.scenarios[0].steps.filter(step =>
    step.expect.status==='ok' && !(step.query && !step.expect.rows.length));
  // The prior query exists before the successful mutation but no read follows it.
  before.contract.scenarios[0].steps.pop();
  after.contract.commands.find(item=>item.id==='change').roles.push('reviewer');
  after.verification.scenarios[0].steps.push({command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}});
  assert.doesNotThrow(()=>preserveBusiness(before,after,options));
  // A widened peer guard must fail the same derived control.
  after.contract.queries[0].where=['or',own,['actor.hasRole','reviewer']];
  after.contract.commands.find(item=>item.id==='change').guard=['gt',['input','delta'],0];
  assert.throws(()=>preserveBusiness(before,after,options),error=>
    error.diagnostic?.reason==='ROLE_CONTINUITY_BEHAVIOR' && error.diagnostic.rule==='commands.change');
});

test('a sourced local exception can change a focal readback without erasing peer restrictions', () => {
  const {before,after,options}=fixture();
  const words='Reviewers receive one extra unit when creating their own record.';
  after.contract.sources.push({id:'s3',text:words});
  after.contract.commands.find(item=>item.id==='change').roles.push('reviewer');
  after.contract.commands.find(item=>item.id==='create').effects[0].set.qty=
    ['if',['and',['actor.hasRole','reviewer'],['gte',['input','qty'],0]],['add',['input','qty'],1],['input','qty']];
  after.roleContinuity[0].exceptions=[{rule:'commands.create',kind:'scope',source:'s3',quote:words}];
  const scenario=structuredClone(before.contract.scenarios[0]);
  scenario.id='scopedChange';
  scenario.sources=['e1','e2'];
  for (const step of scenario.steps) {
    if (step.actor.id===alice.id && step.actor.roles[0]==='member') step.actor.roles=['reviewer'];
    if (step.query && step.expect.rows?.length) step.expect.rows[0].qty++;
  }
  after.verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'e1',text:change},{id:'e2',text:words}],
    scenarios:[scenario],passedIds:[scenario.id]};
  options.originals.push(words);
  const observed=replay(testContract(after.contract,after.verification));
  assert.equal(observed.passed,true,JSON.stringify(observed.scenarios[0].steps.filter(step=>!step.passed)));
  assert.doesNotThrow(()=>preserveBusiness(before,after,options));
  after.contract.commands.find(item=>item.id==='create').effects[0].set.qty[2][2]=2;
  assert.throws(()=>preserveBusiness(before,after,options));
});

test('an older recorded modular candidate receives a correction instead of an opaque failure', async t => {
  const {before}=fixture();
  const prior=structuredClone(before.contract);
  prior.entities.push({id:'other',fields:[{id:'name',type:'text',required:true}]});
  const words='Add a separate external auditor with a read-only activity log.';
  const delta={addRoles:['auditor'],addSources:[{id:'s2',text:words}],addQueries:[
    {id:'activity',sources:['s2'],roles:['auditor'],entity:'other',where:true,fields:['_id','name']}],
    replaceQueries:[{...prior.queries[0],roles:[...prior.queries[0].roles,'auditor']}],
    addScenarios:[{id:'auditorRead',sources:['s2'],steps:[
      {query:'activity',actor:{id:'audit-1',roles:['auditor']},expect:{status:'ok',rows:[]}}]}]};
  const calls=[];
  const result=await generateCandidate({previous:{contract:prior},text:words,dir:dirname(tempFile(t)),
    now:'2026-01-01T00:00:00.000Z',orchestration:{},ask:async (stage,prompt,data)=>{
      calls.push({stage,prompt,data});
      return JSON.stringify({contractDelta:delta,...(calls.length>1 && {roleContinuity:[{role:'auditor',
        relation:'independent',citations:[{source:'s2',quote:'separate external auditor'}],exceptions:[]}]})});
    }});
  assert.equal(result.contract.queries.find(item=>item.id==='own').roles.includes('auditor'),true);
  assert.equal(calls.length,2,JSON.stringify({roles:result.contract.roles,roleContinuity:result.roleContinuity,
    unreviewed:result.roleContinuityUnreviewed,calls:calls.map(call=>call.stage)}));
  assert.equal(calls[1].data.failure.code,'ROLE_CONTINUITY_INVALID');
  assert.equal(result.roleContinuity[0].relation,'independent');
  assert.equal(result.contract.commands.some(item=>item.roles.includes('auditor')),false);
});

test('archived teacher-only role loses the earlier personal operations', { skip:!existsSync('E:/AISEP_New/tmp/live-20261231-main/studio/projects/p_20261230_3d2179/kernel/233f4d86-09a9-4834-9ff4-8ac58ee4b226/contract.json') }, () => {
  const root = 'E:/AISEP_New/tmp/live-20261231-main/studio/projects/p_20261230_3d2179/kernel';
  const read = path => JSON.parse(readFileSync(path,'utf8'));
  const before = read(join(root,'233f4d86-09a9-4834-9ff4-8ac58ee4b226','contract.json'));
  const after = read(join(root,'1cd79908-0a88-40f9-b76e-09c15d7109c6','contract.json'));
  const words = '学生新发的留言要老师审核，通过前只有自己和老师能看。';
  const relation = [{role:'teacher',relation:'subset',parent:'member',citations:[
    {source:'s4',quote:'member 就是本班师生'}, {source:'s_new_1',quote:'老师'}],exceptions:[]}];
  const verification = {sources:[{id:'e1',text:words}],scenarios:[],passedIds:[],now:'2026-01-01T00:00:00.000Z'};
  assert.throws(() => preserveBusiness({contract:before},{contract:after,verification,roleContinuity:relation},
    {originals:[words]}), error => {
    assert.equal(error.diagnostic.reason,'ROLE_CONTINUITY_MISSING');
    assert.deepEqual(error.diagnostic.gaps.map(item=>item.rule).sort(),
      ['commands.changeAvatar','commands.deleteMessage','commands.setupProfile','queries.listProfiles'].sort());
    assert.ok(error.diagnostic.gaps.every(item=>item.role==='teacher'));
    return true;
  });
});

test('archived V3 to V4 keeps personal controls while student review changes visibility',
  { skip:!existsSync('E:/AISEP_New/tmp/live-20261231-main/studio/projects/p_20261230_3d2179/kernel/233f4d86-09a9-4834-9ff4-8ac58ee4b226/contract.json') }, () => {
    const root='E:/AISEP_New/tmp/live-20261231-main/studio/projects/p_20261230_3d2179/kernel';
    const load=(dir,file)=>JSON.parse(readFileSync(join(root,dir,file),'utf8'));
    const v3='233f4d86-09a9-4834-9ff4-8ac58ee4b226', v4='1cd79908-0a88-40f9-b76e-09c15d7109c6';
    const before={contract:load(v3,'contract.json'),verification:{...load(v3,'expectations.json'),...load(v3,'comparison.json')}};
    // In-memory simulation only: the archived files and original candidate are untouched.
    const contract=load(v4,'contract.json');
    for (const rule of [...contract.commands,...contract.queries]) {
      if (['deleteMessage','setupProfile','changeAvatar','listProfiles'].includes(rule.id)) rule.roles.push('teacher');
    }
    const plan=load(v4,'expectations.json');
    // The archived fourth independent scenario asserts ROLE for the teacher's
    // attempted delete; that is the very erroneous expectation under test.
    plan.scenarios=plan.scenarios.slice(0,3);
    const teacher={id:'sim-teacher',roles:['teacher']}, member={id:'sim-member',roles:['member']};
    plan.scenarios.push({id:'simTeacherOwn',sources:['s2','s6','s9','s10'],steps:[
      {command:'setupProfile',actor:teacher,input:{name:'A',avatar:'a'},expect:{status:'ok',id:1}},
      {query:'listProfiles',actor:teacher,expect:{status:'ok',rows:[{_id:1,owner:'sim-teacher',name:'A',avatar:'a'}]}},
      {command:'setupProfile',actor:teacher,input:{name:'B',avatar:'b'},expect:{status:'denied',code:'GUARD',ruleId:'setupProfile'}},
      {command:'changeAvatar',actor:teacher,input:{id:1,avatar:'b'},expect:{status:'ok',id:1}},
      {query:'listProfiles',actor:teacher,expect:{status:'ok',rows:[{_id:1,owner:'sim-teacher',name:'A',avatar:'b'}]}},
      {command:'setupProfile',actor:member,input:{name:'C',avatar:'c'},expect:{status:'ok',id:2}},
      {command:'changeAvatar',actor:teacher,input:{id:2,avatar:'x'},expect:{status:'denied',code:'GUARD',ruleId:'changeAvatar'}},
      {query:'listProfiles',actor:teacher,expect:{status:'ok',rows:[
        {_id:1,owner:'sim-teacher',name:'A',avatar:'b'},{_id:2,owner:'sim-member',name:'C',avatar:'c'}]}},
      {command:'postMessage',actor:teacher,input:{content:'own'},expect:{status:'ok',id:1}},
      {command:'postMessage',actor:member,input:{content:'other'},expect:{status:'ok',id:2}},
      {command:'deleteMessage',actor:teacher,input:{id:2},expect:{status:'denied',code:'GUARD',ruleId:'deleteMessage'}},
      {query:'listMessages',actor:teacher,expect:{status:'ok',rows:[
        {_id:1,content:'own',_createdBy:'sim-teacher'},{_id:2,content:'other',_createdBy:'sim-member'}]}},
      {command:'deleteMessage',actor:teacher,input:{id:1},expect:{status:'ok',id:1}},
      {query:'listMessages',actor:teacher,expect:{status:'ok',rows:[{_id:2,content:'other',_createdBy:'sim-member'}]}},
    ]});
    assert.equal(replay(testContract(contract,plan)).passed,true);
    const words='学生新发的留言要老师审核，通过前只有自己和老师能看。';
    const roleContinuity=[{role:'teacher',relation:'subset',parent:'member',citations:[
      {source:'s4',quote:'member 就是本班师生'},{source:'s_new_1',quote:'老师'}],exceptions:[
      {rule:'commands.postMessage',kind:'scope',source:'s_new_1',quote:'学生新发的留言要老师审核'},
      {rule:'queries.listMessages',kind:'scope',source:'s_new_1',quote:'通过前只有自己和老师能看'},
    ]}];
    const after={contract,verification:{...plan,aligned:true,passedIds:plan.scenarios.map(scene=>scene.id)},roleContinuity};
    assert.doesNotThrow(()=>preserveBusiness(before,after,{originals:[words]}));
    const widened=structuredClone(after);
    widened.contract.commands.find(rule=>rule.id==='deleteMessage').guard=true;
    assert.throws(()=>preserveBusiness(before,widened,{originals:[words]}),error=>
      error.diagnostic?.reason==='ROLE_CONTINUITY_BEHAVIOR' && error.diagnostic.rule==='commands.deleteMessage');
  });

test('original V5 actually refuses a teacher’s own record and profile, with no mutation',
  { skip:!existsSync('C:/Users/MoreYoung/aisep-live-20261231-app/contract.json') }, () => {
    const contract = JSON.parse(readFileSync('C:/Users/MoreYoung/aisep-live-20261231-app/contract.json','utf8'));
    const teacher = {id:'teacher-1',roles:['teacher']}, member = {id:'member-1',roles:['member']};
    using kernel = openKernel(contract, {scenarioId:contract.scenarios[0].id,now:'2026-01-01T00:00:00.000Z'});
    assert.equal(kernel.command('postMessage',teacher,{content:'test'}).status,'ok');
    const before = kernel.stateDigest();
    assert.equal(kernel.command('deleteMessage',teacher,{id:1}).code,'ROLE');
    assert.equal(kernel.command('setupProfile',teacher,{name:'T',avatar:'a'}).code,'ROLE');
    assert.equal(kernel.query('listProfiles',teacher,{}).code,'ROLE');
    assert.equal(kernel.stateDigest(),before);
    assert.equal(kernel.command('deleteMessage',member,{id:1}).code,'GUARD');
    assert.equal(kernel.stateDigest(),before);
  });

test('explicitly independent or unknown newcomers do not inherit existing permissions', () => {
  for (const relation of ['independent','unknown']) {
    const {before,after,options} = fixture();
    after.roleContinuity = [{role:'reviewer',relation,citations:relation==='independent'
      ? [{source:'s2',quote:change}] : [],exceptions:[]}];
    if (relation === 'unknown') {
      assert.throws(() => preserveBusiness(before,after,options),error=>
        error.diagnostic?.reason==='ROLE_CONTINUITY_UNVERIFIED' && error.diagnostic.missing.includes('subjectRelation'));
    } else assert.doesNotThrow(() => preserveBusiness(before,after,options));
    assert.deepEqual(after.contract.commands.find(item=>item.id==='change').roles,['member']);
    assert.equal(after.contract.commands.some(item=>item.roles.includes('viewer')),false);
  }
});

test('a specialized role keeps its own action and still cannot change another person’s record', () => {
  const {before,after,options} = fixture();
  after.contract.commands.find(item=>item.id==='change').roles = ['member','reviewer'];
  after.verification.scenarios[0].steps.push(
    {command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}},
    {query:'own',actor:r,expect:{status:'ok',rows:[{_id:1,qty:3}]}},
  );
  const result = preserveBusiness(before,after,options);
  assert.deepEqual(result.verification.roleContinuity,after.roleContinuity);
  using kernel = openKernel(after.contract, { now:'2026-01-01T00:00:00.000Z', scenarioId:'prior' });
  assert.equal(kernel.command('create',r,{qty:2}).status,'ok');
  assert.equal(kernel.command('create',alice,{qty:4}).status,'ok');
  const beforeDenial = kernel.stateDigest();
  assert.equal(kernel.command('change',r,{id:2,delta:1}).code,'TARGET');
  assert.equal(kernel.stateDigest(),beforeDenial);
  assert.equal(kernel.command('change',{id:'v',roles:['viewer']},{id:1,delta:1}).code,'ROLE');
  assert.equal(kernel.stateDigest(),beforeDenial);
  assert.equal(kernel.command('change',r,{id:1,delta:1}).status,'ok');
  assert.deepEqual(kernel.query('own',r,{}).rows,[{_id:1,qty:3}]);
  assert.deepEqual(kernel.query('own',alice,{}).rows,[{_id:2,qty:4}]);
});

test('the new role cannot use a successful own action to excuse changing a peer record', () => {
  const {before,after,options} = fixture();
  after.contract.commands.find(item=>item.id==='change').roles = ['member','reviewer'];
  after.contract.queries[0].where = ['or',own,['actor.hasRole','reviewer']];
  after.contract.commands.find(item=>item.id==='change').guard = ['and',
    ['or',own,['actor.hasRole','reviewer']], ['gt',['input','delta'],0]];
  after.verification.scenarios[0].steps.push(
    {command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}},
    {query:'own',actor:r,expect:{status:'ok',rows:[{_id:1,qty:3}]}},
  );
  assert.throws(() => preserveBusiness(before,after,options), error =>
    error.diagnostic?.reason==='ROLE_CONTINUITY_BEHAVIOR' && error.diagnostic.rule==='commands.change');
});

test('a new current success cannot replace missing historical rejection evidence', () => {
  const {before,after,options} = fixture();
  keepLiteralIdentityPolicy(before,after);
  before.contract.scenarios[0].steps = before.contract.scenarios[0].steps.filter(step =>
    step.expect.status === 'ok' && !(step.query && step.expect.rows.length === 0));
  after.contract.commands.find(item=>item.id==='change').roles = ['member','reviewer'];
  after.verification.scenarios[0].steps.push(
    {command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}},
    {query:'own',actor:r,expect:{status:'ok',rows:[{_id:1,qty:3}]}},
  );
  assert.throws(() => preserveBusiness(before,after,options), error =>
    error.diagnostic?.reason==='ROLE_CONTINUITY_UNVERIFIED' && error.diagnostic.missing.includes('rejection'));
});

test('an empty query without a visible peer record is not isolation evidence', () => {
  const {before,after,options} = fixture();
  keepLiteralIdentityPolicy(before,after);
  after.contract.commands.find(item=>item.id==='change').roles = ['member','reviewer'];
  after.verification.scenarios[0].steps.push({command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}});
  before.contract.scenarios[0].steps = before.contract.scenarios[0].steps.filter(step => step.query !== 'own' || step.actor.id === alice.id);
  before.contract.scenarios.push({id:'empty',sources:['s1'],steps:[
    {query:'own',actor:b,expect:{status:'ok',rows:[]}},
  ]});
  assert.throws(() => preserveBusiness(before,after,options),error=> {
    assert.equal(error.diagnostic?.reason,'ROLE_CONTINUITY_UNVERIFIED');
    assert.equal(error.diagnostic.rule,'queries.own');
    assert.ok(error.diagnostic.missing.includes('rejection'));
    return true;
  });
});

test('carried role relationships survive renumbered sources and still protect later changes', () => {
  const {before,after,options} = fixture();
  after.contract.commands.find(item=>item.id==='change').roles = ['member','reviewer'];
  after.verification.scenarios[0].steps.push({command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}});
  const result = preserveBusiness(before,after,options);
  const next = structuredClone(after.contract);
  next.sources[0].id = 'renumbered';
  const carried = readRoleContinuity({previous:{contract:after.contract,verification:result.verification},contract:next,
    currentTexts:['A later change.']});
  assert.equal(carried[0].citations[0].source,'renumbered');
  next.commands.find(item=>item.id==='change').roles = ['member'];
  assert.throws(() => preserveBusiness({contract:after.contract,verification:result.verification},
    {contract:next,verification:after.verification,roleContinuity:carried},{originals:['A later change.']}),
    error => error.diagnostic?.reason==='ROLE_CONTINUITY_MISSING' && error.diagnostic.rule==='commands.change');
});

test('an established independent role remains independent across later omissions', () => {
  const {after}=fixture();
  const independent=[{role:'reviewer',relation:'independent',citations:[{source:'s2',quote:change}],exceptions:[]}];
  const previous={contract:after.contract,verification:{roleContinuity:independent}};
  const carried=readRoleContinuity({previous,contract:after.contract,currentTexts:['A later change.']});
  assert.deepEqual(carried,independent);
  const invented=[{role:'reviewer',relation:'subset',parent:'member',citations:[{source:'s2',quote:change}],exceptions:[]}];
  assert.throws(()=>readRoleContinuity({previous,contract:after.contract,value:invented,currentTexts:['A later change.']}),
    {code:'ROLE_CONTINUITY_INVALID'});
});

test('a recorded relation continues to protect the role after its old parent is removed', () => {
  const {before,after,options} = fixture();
  after.contract.commands.find(item=>item.id==='change').roles = ['member','reviewer'];
  after.verification.scenarios[0].steps.push({command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}});
  const result = preserveBusiness(before,after,options);
  const standalone = structuredClone(after.contract);
  standalone.roles = standalone.roles.filter(role=>role!=='member');
  for (const rule of [...standalone.commands,...standalone.queries]) rule.roles=rule.roles.filter(role=>role!=='member');
  const previous = {contract:standalone,verification:result.verification};
  const next = structuredClone(standalone);
  next.commands.find(item=>item.id==='change').roles = [];
  const carried = readRoleContinuity({previous,contract:next,currentTexts:['Change the heading.']});
  assert.equal(carried[0]?.parent,'member');
  assert.throws(() => preserveBusiness(previous,{contract:next,verification:after.verification,roleContinuity:carried},
    {originals:['Change the heading.']}),error=>error.diagnostic?.reason==='ROLE_CONTINUITY_MISSING' &&
      error.diagnostic.rule==='commands.change');
});

test('a changed operation for an existing specialized role replays its earlier behavior', () => {
  const {before,after,options} = fixture();
  after.contract.commands.find(item=>item.id==='change').roles = ['member','reviewer'];
  after.verification.scenarios[0].steps.push({command:'change',actor:r,input:{id:1,delta:1},expect:{status:'ok',id:1}});
  const result = preserveBusiness(before,after,options);
  const revised = structuredClone(after.contract);
  revised.commands.find(item=>item.id==='change').effects[0].set.qty = ['add',['row','qty'],2];
  assert.throws(() => preserveBusiness({contract:after.contract,verification:result.verification},
    {contract:revised,verification:after.verification},{originals:['A later change.']}),
    error => error.diagnostic?.reason==='ROLE_CONTINUITY_BEHAVIOR' && error.diagnostic.rule==='commands.change');
});

test('a scoped revocation survives later turns until a current decision restores it', () => {
  const {before,after,options} = fixture();
  const revoked='Reviewers cannot change their own records.';
  after.contract.sources.push({id:'s3',text:revoked});
  after.roleContinuity[0].exceptions=[{rule:'commands.change',kind:'revoke',source:'s3',quote:revoked}];
  addRevocationProof(after,revoked);
  options.originals.push(revoked);
  const result=preserveBusiness(before,after,options);
  const previous={contract:after.contract,verification:result.verification};
  const impact=computeImpactScope({previous,text:'Change the heading.',answers:[],strategyDecision:{signals:{}}});
  assert.equal(impact.roleContinuityHistory[0].exceptions[0].rule,'commands.change');
  const next=structuredClone(after.contract);
  const carried=readRoleContinuity({previous,contract:next,currentTexts:['Change the heading.']});
  assert.equal(carried[0].exceptions[0].rule,'commands.change');
  const omitted=structuredClone(carried);
  omitted[0].exceptions=[];
  assert.equal(readRoleContinuity({previous,contract:next,value:omitted,currentTexts:['Change the heading.']})[0].exceptions.length,1);
  const restored='Reviewers can change their own records again.';
  next.sources.push({id:'s4',text:restored});
  omitted[0].restorations=[{rule:'commands.change',source:'s4',quote:restored}];
  const cleared=readRoleContinuity({previous,contract:next,value:omitted,currentTexts:[restored],keepRestorations:true});
  assert.equal(cleared[0].exceptions.length,0);
  assert.throws(()=>preserveBusiness(previous,{contract:next,verification:after.verification,roleContinuity:cleared},
    {originals:[restored]}),error=>error.diagnostic?.reason==='ROLE_CONTINUITY_MISSING');
  omitted[0].restorations[0].source='s3';
  assert.throws(()=>readRoleContinuity({previous,contract:next,value:omitted,currentTexts:[restored]}),
    {code:'ROLE_CONTINUITY_INVALID'});
});

test('only an exception grounded in a current exact answer suppresses its own operation', () => {
  const {before,after,options} = fixture();
  const revoked = 'Reviewers cannot change their own records.';
  after.contract.sources.push({id:'s3',text:revoked});
  after.roleContinuity[0].exceptions = [{rule:'commands.change',kind:'revoke',source:'s3',quote:revoked}];
  assert.throws(()=>preserveBusiness(before,after,{originals:[change,revoked]}),
    error=>error.diagnostic?.reason==='ROLE_CONTINUITY_REVOKE_UNVERIFIED');
  addRevocationProof(after,revoked);
  options.originals.push(revoked);
  assert.doesNotThrow(() => preserveBusiness(before,after,options));
  after.roleContinuity[0].exceptions[0].rule = 'commands.create';
  assert.throws(() => preserveBusiness(before,after,options), error => error.diagnostic?.reason==='ROLE_CONTINUITY_REVOKE_UNVERIFIED');
  after.roleContinuity[0].exceptions[0] = {rule:'commands.change',kind:'revoke',source:'s1',quote:first};
  assert.throws(() => preserveBusiness(before,after,options), error => error.diagnostic?.reason==='ROLE_CONTINUITY_INVALID');
});

test('a scoped exception cannot erase the entire inherited operation', () => {
  const {before,after,options}=fixture();
  const limited='Reviewers can change their own records only during the working day.';
  after.contract.sources.push({id:'s3',text:limited});
  after.roleContinuity[0].exceptions=[{rule:'commands.change',kind:'scope',source:'s3',quote:limited}];
  options.originals.push(limited);
  assert.throws(()=>preserveBusiness(before,after,options),error=>
    error.diagnostic?.reason==='ROLE_CONTINUITY_MISSING' && error.diagnostic.rule==='commands.change');
});

test('fabricated sources, missing classifications and existing unrelated roles do not establish inheritance', () => {
  const {before,after} = fixture();
  assert.throws(() => readRoleContinuity({previous:before,contract:after.contract,value:[],currentTexts:[change],required:true}),
    {code:'ROLE_CONTINUITY_INVALID'});
  const bad = structuredClone(after.roleContinuity);
  bad[0].citations[0].quote = 'fabricated';
  assert.throws(() => readRoleContinuity({previous:before,contract:after.contract,value:bad,currentTexts:[change],required:true}),
    {code:'ROLE_CONTINUITY_INVALID'});
  bad[0].citations[0].quote = 'Reviewers are staff.';
  bad[0].parent = 'viewer';
  assert.deepEqual(readRoleContinuity({previous:before,contract:after.contract,value:bad,currentTexts:[change],required:true})[0].parent,'viewer');
  assert.equal(after.contract.commands.some(item=>item.roles.includes('viewer')),false);
});
