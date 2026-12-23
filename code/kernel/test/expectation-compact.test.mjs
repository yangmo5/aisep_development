import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { verifyExpectations } from '../gen/expectation.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const fixedTime = '2026-01-01T00:00:00.000Z';
const sources = [
  { text:'Keep each person’s quantities private.' },
  { text:'Existing quantities remain in their original state.' },
];
const firstRow = {
  _id:1, _rev:1, _createdAt:fixedTime, _createdBy:'a', qty:2, active:true,
};
const oldRow = {
  ...firstRow, _id:2, _rev:4, _createdAt:'2025-12-31T00:00:00.000Z', _createdBy:'b',
};

function compact() {
  return structuredClone({
    actors:{a:{roles:['member'],attrs:{group:'one'}}, b:{roles:['member']}},
    scenarios:[
      {sources:['s1','s2'], actor:'a', initial:{item:[
        {_id:1,_createdBy:'a',qty:2,active:true}, oldRow,
      ]}, steps:[
        {query:'own',expect:{rows:[firstRow],hiddenIds:[2]}},
        {actor:'b',query:'own',id:1,expect:{rows:[]}},
        {actor:'b',query:'own',id:2,input:{},expect:{rows:[oldRow]}},
      ]},
      {sources:['s1'],actor:'a',steps:[
        {command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[firstRow]}},
      ]},
      {id:'Scenario_1',sources:['s1'],steps:[{actor:'a',query:'own',expect:{rows:[]}}]},
    ],
  });
}

function run(t, first, second, contract = example()) {
  const dir = dirname(tempFile(t));
  const outputs = second === undefined ? [first] : [first,second];
  contract.sources[0].text = 'PRIVATE_CANDIDATE';
  const calls = [], revisions = [];
  const result = verifyExpectations({
    dir, candidate:{contract}, sources,
    ask:async (stage, instruction, input, retry) => {
      calls.push({stage,instruction,input,retry});
      assert.ok(outputs.length, 'unexpected expectation call');
      return JSON.stringify(outputs.shift());
    },
    revise:async issue => {
      revisions.push(issue);
      return {error:'UNRESOLVED'};
    },
  });
  return {result,calls,revisions,dir};
}

test('compact setup expands into exact replay, with explicit metadata and actor overrides intact', async t => {
  const {result,calls,revisions,dir} = run(t, compact());
  const {verification} = await result;
  const {scenarios} = JSON.parse(readFileSync(join(dir,'expectations.json'),'utf8'));
  assert.equal(verification.aligned,true);
  assert.equal(calls.length,1);
  assert.equal(revisions.length,0);
  assert.deepEqual(scenarios,verification.scenarios);
  assert.deepEqual(scenarios.map(s=>s.id),['scenario_2','scenario_3','Scenario_1']);
  assert.deepEqual(scenarios[0].sources,['s1','s2']);
  assert.deepEqual(scenarios[0].initial.item,[firstRow,oldRow]);
  const [list, visible, hidden, otherHidden, otherVisible] = scenarios[0].steps;
  assert.equal(Object.hasOwn(scenarios[0],'actor'),false);
  assert.deepEqual(list.actor,{id:'a',roles:['member'],attrs:{group:'one'}});
  assert.deepEqual(visible,{...list,id:1});
  assert.deepEqual(hidden,{...list,id:2,expect:{status:'ok',rows:[]}});
  assert.deepEqual(otherHidden.actor,{id:'b',roles:['member']});
  assert.deepEqual(otherVisible.expect,{status:'ok',rows:[oldRow]});
  assert.deepEqual(otherVisible.input,{});
  assert.equal(Object.hasOwn(list,'input'),false);
});

test('a compact direct seed array replays identically to keyed rows for a single public entity', async t => {
  const keyed = compact(), direct = compact();
  direct.scenarios[0].initial = direct.scenarios[0].initial.item;
  const before = run(t,keyed), after = run(t,direct);
  const {verification} = await after.result;
  assert.deepEqual(verification,(await before.result).verification);
  assert.equal(verification.aligned,true);
  assert.equal(after.calls.length,1);
  assert.equal(after.revisions.length,0);
});

test('a direct seed array is rejected for multiple public entities even if only one has matching fields', async t => {
  const contract = example(), plan = compact();
  contract.entities.push({id:'other',fields:[{id:'note',type:'text'}]});
  plan.scenarios[0].initial = plan.scenarios[0].initial.item;
  const {result,revisions} = run(t,plan,plan,contract);
  await assert.rejects(result,error=>error.code==='EXPECTATION_INVALID' &&
    error.diagnostics.some(issue=>issue.path==='$.scenarios[0].initial'));
  assert.equal(revisions.length,0);
});

test('a direct seed array still requires entity keys in the legacy protocol', async t => {
  const plan = {scenarios:[{id:'seed',sources:['s1'],initial:[firstRow],steps:[
    {actor:{id:'a',roles:['member']},query:'own',expect:{status:'ok',rows:[firstRow]}},
    {actor:{id:'b',roles:['member']},query:'own',expect:{status:'ok',rows:[]}},
  ]}]};
  const {result,revisions} = run(t,plan,plan);
  await assert.rejects(result,error=>error.code==='EXPECTATION_INVALID' &&
    error.diagnostics.some(issue=>issue.path==='$.scenarios[0].initial'));
  assert.equal(revisions.length,0);
});

test('a blind retry cannot drop rows submitted as a direct seed array', async t => {
  const first = compact(), retry = compact();
  first.scenarios[0].initial = first.scenarios[0].initial.item;
  first.scenarios[0].id = 'bad-id';
  delete retry.scenarios[0].initial;
  const {result,revisions} = run(t,first,retry);
  await assert.rejects(result,error=>error.code==='EXPECTATION_INVALID' && /不能减少.*初始行/.test(error.failure));
  assert.equal(revisions.length,0);
});

test('setup omissions cannot hide malformed values, missing sources, or business fields', async t => {
  const cases = [
    ['unknown scenario actor', p=>{p.scenarios[2].actor='absent';}, /\.actor$/],
    ['invalid explicit step actor', p=>{p.scenarios[0].steps[0].actor=null;}, /\.actor$/],
    ['missing actor with multiple people', p=>{delete p.scenarios[0].actor;}, /\.actor$/],
    ['no inferred actor from a one-person table', p=>{
      delete p.scenarios[2].steps[0].actor;
      p.scenarios[0].steps.length=1;
      p.actors={a:p.actors.a};
    }, /scenarios\[2\]\.steps\[0\]\.actor$/],
    ['invalid explicit id', p=>{p.scenarios[0].id=null;}, /\.id$/],
    ['duplicate explicit ids ignoring case', p=>{p.scenarios[0].id='scenario_1';}, /\.id$/],
    ['missing source', p=>{delete p.scenarios[0].sources;}, /\.sources$/],
    ['unknown source', p=>{p.scenarios[0].sources=['s999'];}, /\.sources$/],
    ['extra scenario key', p=>{p.scenarios[0].owners=['a'];}, /\.owners$/],
    ['extra step key', p=>{p.scenarios[0].steps[0].inputs={};}, /\.inputs$/],
    ['extra initial field', p=>{p.scenarios[0].initial.item[0]._createdAT=fixedTime;}, /\.initial\.item\[0\]$/],
    ['invalid explicit time', p=>{p.scenarios[0].initial.item[0]._createdAt='yesterday';}, /\._createdAt$/],
    ['invalid explicit revision', p=>{p.scenarios[0].initial.item[0]._rev=0;}, /\._rev$/],
    ['missing creator', p=>{delete p.scenarios[0].initial.item[0]._createdBy;}, /\.initial\.item\[0\]$/],
    ['missing defaulted business field', p=>{delete p.scenarios[0].initial.item[0].active;}, /\.initial\.item\[0\]$/],
    ['missing id in a direct seed row', p=>{
      p.scenarios[0].initial = p.scenarios[0].initial.item;
      delete p.scenarios[0].initial[0]._id;
    }, /\.initial\.item\[0\]$/],
    ['extra field in a direct seed row', p=>{
      p.scenarios[0].initial = p.scenarios[0].initial.item;
      p.scenarios[0].initial[1].extra = true;
    }, /\.initial\.item\[1\]$/],
    ['missing system values in an expected row', p=>{
      delete p.scenarios[0].steps[0].expect.rows[0]._rev;
      delete p.scenarios[0].steps[0].expect.rows[0]._createdAt;
    }, /\.expect\.rows\[0\]$/],
    ['invalid explicit input', p=>{p.scenarios[0].steps[0].input=null;}, /\.input$/],
  ];
  for (const [name,change,path] of cases) await t.test(name, async t => {
    const plan = compact();
    change(plan);
    const {result,calls,revisions,dir} = run(t,plan,plan);
    await assert.rejects(result,error=>error.code==='EXPECTATION_INVALID' &&
      error.diagnostics.some(issue=>path.test(issue.path)));
    assert.equal(calls.length,2);
    assert.equal(revisions.length,0);
    assert.equal(existsSync(join(dir,'observations-1.json')),false);
  });
});

test('omitted inputs and extra input fields reach strict rejection checks unchanged', async t => {
  const plan = compact();
  plan.scenarios[1].steps.unshift(
    {command:'create',expect:{reject:'TYPE'}},
    {command:'create',input:{qty:2,unexpected:1},expect:{reject:'TYPE'}},
  );
  const {result} = run(t,plan);
  const {verification} = await result;
  assert.equal(verification.aligned,true);
  const [missing,extra] = verification.scenarios[1].steps;
  assert.equal(Object.hasOwn(missing,'input'),false);
  assert.deepEqual(extra.input,{qty:2,unexpected:1});
  assert.deepEqual(missing.expect,{status:'invalid',code:'TYPE',ruleId:'create'});
  assert.deepEqual(extra.expect,missing.expect);
});

test('different expected values still disagree with replay and retain their original source', async t => {
  const plan = compact();
  plan.scenarios[0].steps[0].expect.rows[0] = {...firstRow, _rev:2, qty:7};
  const {result,calls,revisions,dir} = run(t,plan);
  const {verification} = await result;
  assert.equal(verification.aligned,false);
  assert.equal(revisions.length,1);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].input.sources,sources.map(({text},i)=>({id:`s${i+1}`,text})));
  assert.doesNotMatch(JSON.stringify(calls[0].input),/PRIVATE_CANDIDATE|"guard"|"where"|"scenarios"/);
  const [difference] = verification.disagreements;
  assert.deepEqual(difference.sources,sources.map(s=>s.text));
  assert.deepEqual(difference.expected.rows,[{...firstRow,_rev:2,qty:7}]);
  assert.deepEqual(difference.actual.rows,[firstRow]);
  const saved = JSON.parse(readFileSync(join(dir,'expectations.json'),'utf8'));
  assert.deepEqual(saved.scenarios[0].steps[0].expect,difference.expected);
});

test('a blind format retry retains the reader inherited from the scenario', async t => {
  const first = compact();
  first.scenarios[0].id = 'bad-id';
  const substitute = compact();
  substitute.scenarios[0].actor = 'b';
  const rejected = run(t,first,substitute);
  await assert.rejects(rejected.result,error=>error.code==='EXPECTATION_INVALID' && /不能减少/.test(error.failure));
  assert.deepEqual(rejected.calls[0].input,rejected.calls[1].input);
  assert.equal(rejected.revisions.length,0);
  assert.equal(existsSync(join(rejected.dir,'observations-1.json')),false);

  const corrected = run(t,first,compact());
  assert.equal((await corrected.result).verification.aligned,true);
  assert.equal(corrected.calls.length,2);
});

const peerReadActor = '$.scenarios[0].steps[2].actor';
const ownerReadActor = '$.scenarios[0].steps[3].actor';

function missingReaders() {
  const plan = compact();
  const steps = plan.scenarios[0].steps;
  delete steps[2].actor;
  steps.push({query:'own',id:1,expect:{rows:[firstRow]}});
  return plan;
}

test('the independent author can complete only the missing readers after an override', async t => {
  const original = missingReaders();
  const assignments = {[peerReadActor]:'b',[ownerReadActor]:'a'};
  const {result,calls,revisions,dir} = run(t,original,{assignments});
  const {verification} = await result;
  assert.equal(verification.aligned,true);
  assert.deepEqual(verification.scenarios[0].steps.map(step=>step.actor.id),['a','a','a','b','b','a']);
  assert.deepEqual(calls.map(call=>call.retry),[0,1]);
  const {correction,...publicData} = calls[1].input;
  assert.deepEqual(publicData,calls[0].input);
  assert.deepEqual(correction.actorFields,Object.keys(assignments));
  assert.deepEqual(JSON.parse(correction.previousOutput),original);
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'expectation-actor-retry.json'),'utf8')).assignments,assignments);
  assert.equal(revisions.length,0);
});

test('an actor retry refuses incomplete, undeclared or non-actor edits before replay', async t => {
  const assignments = {[peerReadActor]:'b',[ownerReadActor]:'a'};
  for (const reply of [
    {assignments:{[peerReadActor]:'b'}},
    {assignments:{...assignments,[peerReadActor]:'unknown'}},
    {assignments:{...assignments,'$.scenarios[0].steps[1].actor':'a'}},
    {assignments:{...assignments,'$.scenarios[0].steps[1].expect.rows':'b'}},
    {assignments:{...assignments,'$.scenarios[0].sources[0]':'b'}},
    {assignments,scenarios:[]},
  ]) {
    const {result,calls,revisions,dir} = run(t,missingReaders(),reply);
    await assert.rejects(result,error=>error.code==='EXPECTATION_INVALID' && error.attempts===2);
    assert.equal(calls.length,2);
    assert.equal(revisions.length,0);
    assert.equal(existsSync(join(dir,'observations-1.json')),false);
  }
});

test('an explicit return to the default person restores unambiguous legacy shorthand', async t => {
  const plan = compact();
  plan.scenarios[0].steps.push({actor:'a',query:'own',id:1,expect:{rows:[firstRow]}},
    {query:'own',id:2,expect:{rows:[]}});
  const {result,calls} = run(t,plan);
  const {verification} = await result;
  assert.equal(verification.aligned,true);
  assert.deepEqual(verification.scenarios[0].steps.slice(-2).map(step=>step.actor.id),['a','a']);
  assert.equal(calls.length,1);
});

const recordedAt = '2026-05-02T09:00:00Z';
const fromTime = '2026-05-02T09:00:00.000Z';

function timedFixture() {
  const contract = example();
  const at = {id:'at',type:'time',required:true};
  const create = contract.commands[0];
  create.guard = ['gt',['input','qty'],0];
  create.input.push(at);
  create.modifies.push('item.at');
  create.effects[0].set.at = ['input','at'];
  contract.entities[0].fields.push(at);
  const own = contract.queries[0];
  own.input = [{id:'from',type:'time',required:true,default:fromTime}];
  own.where = ['and',own.where,['gte',['row','at'],['input','from']]];
  own.fields.push('at');
  const plan = {actors:{a:{roles:['member']},b:{roles:['member']}},scenarios:[
    {id:'dated',sources:['s1'],actor:'a',steps:[
      {command:'create',input:{qty:2,at:recordedAt},expect:{id:1}},
      {query:'own',expect:{rows:[{...firstRow,at:recordedAt}]}},
      {command:'create',input:{qty:0,at:recordedAt},expect:{reject:'GUARD'}},
      {query:'own',actor:'b',input:{from:fromTime},expect:{rows:[]}},
    ]},
  ]};
  return {contract,plan,steps:plan.scenarios[0].steps};
}

function strictDocument({scenarios,actors}) {
  return {scenarios:scenarios.map(({actor,...scenario})=>({...scenario,steps:scenario.steps.map(step=>{
    const person = step.actor ?? actor;
    const code = step.expect.reject;
    return {...step,actor:{id:person,...actors[person]},expect:code ? {
      status:code==='TYPE' ? 'invalid' : 'denied',code,ruleId:step.command ?? step.query,
    } : {status:'ok',...step.expect}};
  })}))};
}

test('compact public time contradictions go to the expectation author before any contract revision', async t => {
  const {contract,plan,steps} = timedFixture();
  steps.push(
    {actor:'a',command:'create',input:{qty:2,at:'09:00'},expect:{reject:'TYPE'}},
    {query:'own',expect:{rows:[{...firstRow,at:recordedAt}]}},
  );
  plan.scenarios.push({id:'separate',sources:['s2'],actor:'b',
    steps:[{query:'own',expect:{rows:[]}}]});
  const original = structuredClone(plan);
  const [write,read,boundary] = original.scenarios[0].steps;
  write.input.at = '09:00';
  read.input = {from:'09:00'};
  read.expect.rows[0].at = '09:00';
  boundary.input.at = '09:00';
  const {result,calls,revisions,dir} = run(t,original,plan,contract);
  assert.equal((await result).verification.aligned,true);
  assert.deepEqual(calls.map(c=>[c.stage,c.retry]),[['expectation',0],['expectation',1]]);
  const {correction,...publicData} = calls[1].input;
  assert.deepEqual(publicData,calls[0].input);
  assert.deepEqual(JSON.parse(correction.previousOutput),original);
  assert.deepEqual([...correction.fields].sort(),[
    '$.scenarios[0].steps[0].input.at',
    '$.scenarios[0].steps[1].expect.rows[0].at',
    '$.scenarios[0].steps[1].input.from',
    '$.scenarios[0].steps[2].input.at',
  ]);
  assert.match(calls[0].instruction,/YYYY-MM-DDTHH:mm:ss(?:\.SSS)?Z/);
  assert.match(calls[1].instruction,/input\.at.*TYPE/);
  assert.match(calls[1].instruction,/input\.at.*GUARD/);
  assert.match(calls[1].instruction,/只修改 correction\.fields 列出的时间字段/);
  assert.match(calls[1].instruction,/场景.*人员编号、角色.*来源.*断言.*业务先后/);
  assert.match(calls[1].instruction,/故意断言 TYPE 的反例.*原样保留/);
  assert.doesNotMatch(JSON.stringify(calls[1]),/PRIVATE_CANDIDATE/);
  assert.equal(revisions.length,0);
  assert.equal(existsSync(join(dir,'comparison-1.json')),false);
  const {diagnostics,previousOutput} = JSON.parse(readFileSync(join(dir,'expectation-failure-1.json'),'utf8'));
  assert.deepEqual(JSON.parse(previousOutput),original);
  assert.deepEqual(diagnostics.map(d=>d.path).sort(),[
    '$.scenarios[0].steps[0].input.at',
    '$.scenarios[0].steps[1].expect.rows[0].at',
    '$.scenarios[0].steps[1].input.from',
    '$.scenarios[0].steps[2].input.at',
  ]);
});

test('time correction points to the original fields after setup and list expansion', async t => {
  const {contract,plan,steps} = timedFixture();
  steps[1].expect.hiddenIds = [];
  delete plan.scenarios[0].actor;
  for (const step of steps) step.actor ??= 'a';
  steps.unshift({initial:{item:[]}});
  const original = structuredClone(plan);
  original.scenarios[0].steps[1].input.at = '09:00';
  original.scenarios[0].steps[2].expect.rows[0].at = '09:00';
  original.scenarios[0].steps[4].input.from = '09:00';
  const {result,calls,revisions} = run(t,original,plan,contract);
  assert.equal((await result).verification.aligned,true);
  const {correction} = calls[1].input;
  assert.deepEqual(JSON.parse(correction.previousOutput),original);
  assert.deepEqual([...correction.fields].sort(),[
    '$.scenarios[0].steps[1].input.at',
    '$.scenarios[0].steps[2].expect.rows[0].at',
    '$.scenarios[0].steps[4].input.from',
  ]);
  assert.equal(revisions.length,0);
});

test('a time-only correction cannot rewrite the original suite with the same step count', async t => {
  const path = '$.scenarios[0].steps';
  for (const [name, change, expectedPath] of [
    ['actor', ({steps})=>{steps[2].actor='b';}, `${path}[2].actor`],
    ['source', ({plan})=>{plan.scenarios[0].sources=['s2'];}, '$.scenarios[0].sources[0]'],
    ['input and assertion', ({steps})=>{steps[0].input.qty=3;steps[1].expect.rows[0].qty=3;}, `${path}[0].input.qty`],
    ['assertion value', ({steps})=>{steps[1].expect.rows[0].active=false;}, `${path}[1].expect.rows[0].active`],
    ['moved hidden-record assertion', ({steps})=>{
      steps[5].expect.hiddenIds=steps[1].expect.hiddenIds;
      delete steps[1].expect.hiddenIds;
    }, `${path}[1].expect.hiddenIds`],
    ['intentional TYPE input', ({steps})=>{steps[4].input.at='10:00';}, `${path}[4].input.at`],
    ['step order', ({steps})=>{[steps[2],steps[3]]=[steps[3],steps[2]];}, `${path}[2].command`],
    ['scenario order', ({plan})=>{plan.scenarios.reverse();}, '$.scenarios[0].id'],
    ['merged scenes', ({plan,steps})=>{steps.push({...plan.scenarios.pop().steps[0],actor:'b'});}, '$.scenarios'],
  ]) await t.test(name, async t => {
    const fixture = timedFixture();
    const {contract,plan,steps} = fixture;
    steps.push({actor:'a',command:'create',input:{qty:2,at:'09:00'},expect:{reject:'TYPE'}},
      {query:'own',expect:{rows:[{...firstRow,at:recordedAt}]}});
    steps[1].expect.hiddenIds=[2];
    plan.scenarios.push({id:'separate',sources:['s2'],actor:'b',steps:[{query:'own',expect:{rows:[]}}]});
    const original = structuredClone(plan);
    original.scenarios[0].steps[0].input.at='09:00';
    change(fixture);
    const {result,calls,revisions,dir} = run(t,original,plan,contract);
    await assert.rejects(result,error=>error.code==='EXPECTATION_INVALID' && error.attempts===2 &&
      error.diagnostics.some(issue=>issue.path===expectedPath));
    assert.equal(calls.length,2);
    assert.deepEqual(calls[1].input.correction.fields,[`${path}[0].input.at`]);
    assert.equal(revisions.length,0);
    assert.equal(existsSync(join(dir,'observations-1.json')),false);
    const failure = JSON.parse(readFileSync(join(dir,'expectation-failure-2.json'),'utf8'));
    assert(failure.diagnostics.some(issue=>issue.path===expectedPath));
    assert.deepEqual(JSON.parse(failure.previousOutput),plan);
  });
});

test('omitting a diagnosed time input requires an explicit public time default', async t => {
  const {contract,plan,steps} = timedFixture();
  const query = contract.queries[0];
  query.input[0] = {id:'from',type:'time'};
  query.where = example().queries[0].where;
  const original = structuredClone(plan);
  original.scenarios[0].steps[3].input.from = '09:00';
  delete steps[3].input;
  const {result,calls,revisions,dir} = run(t,original,plan,contract);
  await assert.rejects(result,error=>error.code==='EXPECTATION_INVALID' &&
    error.diagnostics.some(issue=>issue.path==='$.scenarios[0].steps[3].input'));
  assert.equal(calls.length,2);
  assert.equal(revisions.length,0);
  assert.equal(existsSync(join(dir,'observations-1.json')),false);
});

test('a time error alongside another public error uses the ordinary correction', async t => {
  const {contract,plan} = timedFixture();
  const original = structuredClone(plan);
  original.scenarios[0].steps[0].input.at = '09:00';
  original.scenarios[0].steps[1].expect.rows[0].active = 'true';
  const {result,calls} = run(t,original,plan,contract);
  assert.equal((await result).verification.aligned,true);
  assert.deepEqual(calls[1].input,calls[0].input);
  assert.doesNotMatch(calls[1].instruction,/correction\.fields/);
});

const authoredSteps = '$.scenarios[0].steps';
const combinedAssignments = {[`${authoredSteps}[5].actor`]:'a',[`${authoredSteps}[6].actor`]:'b'};
const combinedTimes = {
  [`${authoredSteps}[1].input.at`]:recordedAt,
  [`${authoredSteps}[5].input.from`]:fromTime,
  [`${authoredSteps}[5].expect.rows[0].at`]:recordedAt,
};

function combinedFixture() {
  const {contract,plan,steps} = timedFixture();
  delete plan.scenarios[0].actor;
  for (const step of steps) step.actor ??= 'a';
  steps.push(
    {query:'own',input:{from:'2026-05-02T11:00:00+02:00'},expect:{rows:[{...firstRow,at:'09:00'}],hiddenIds:[2]}},
    {query:'own',id:1,expect:{rows:[]}},
    {actor:'a',command:'create',input:{qty:2,at:'09:00'},expect:{reject:'TYPE'}},
    {actor:'a',query:'own',id:1,expect:{rows:[{...firstRow,at:recordedAt}]}},
  );
  steps[0].input.at = '09:00';
  steps.unshift({initial:{item:[]}});
  // Both omitted readers come after the explicit switch to b.
  return {contract,plan};
}

test('time and absent identities on the same draft use one exact correction before strict replay', async t => {
  const {contract,plan} = combinedFixture();
  const reply = {assignments:combinedAssignments,times:combinedTimes};
  const {result,calls,revisions,dir} = run(t,plan,reply,contract);
  const {verification} = await result;
  assert.equal(verification.aligned,true);
  assert.equal(revisions.length,0);
  assert.deepEqual(calls.map(call=>call.retry),[0,1]);
  const {correction,...publicData} = calls[1].input;
  assert.deepEqual(publicData,calls[0].input);
  assert.equal(correction.previousOutput,JSON.stringify(plan));
  assert.deepEqual(correction.actorFields,Object.keys(reply.assignments));
  assert.deepEqual(new Set(correction.fields),new Set(Object.keys(reply.times)));
  const firstFailure = JSON.parse(readFileSync(join(dir,'expectation-failure-1.json'),'utf8'));
  assert.equal(firstFailure.previousOutput,correction.previousOutput);
  assert.deepEqual(new Set(firstFailure.diagnostics.flatMap(issue=>issue.timeField ?? [])),new Set(correction.fields));
  const saved = JSON.parse(readFileSync(join(dir,'expectation-actor-retry.json'),'utf8'));
  assert.deepEqual(JSON.parse(saved.raw),reply);
  const readback = verification.scenarios[0].steps.slice(-6);
  assert.deepEqual(readback.map(step=>step.actor.id),['a','a','a','b','a','a']);
  assert.deepEqual(readback[4].expect,{status:'invalid',code:'TYPE',ruleId:'create'});
  assert.equal(readback[4].input.at,'09:00');
  const [observation] = JSON.parse(readFileSync(join(dir,'observations-1.json'),'utf8'));
  assert.equal(observation.steps.at(-2).unchanged,true);
  assert.deepEqual(observation.steps.at(-1).actual.rows,[{...firstRow,at:recordedAt}]);
});

test('the combined correction rejects incomplete paths, unrelated edits and a changed explicit instant', async t => {
  const {contract,plan} = combinedFixture();
  const explicitRead = `${authoredSteps}[4].actor`;
  const zonedTime = `${authoredSteps}[5].input.from`;
  for (const [name,change] of [
    ['missing second reader', reply=>{delete reply.assignments[`${authoredSteps}[6].actor`];}],
    ['undeclared reader', reply=>{reply.assignments[`${authoredSteps}[5].actor`]='unknown';}],
    ['overwritten reader', reply=>{reply.assignments[explicitRead]='a';}],
    ['removed scenarios', reply=>{reply.scenarios=[];}],
    ['non-time edit', reply=>{reply.times[`${authoredSteps}[1].input.qty`]=1;}],
    ['intentional TYPE edit', reply=>{reply.times[`${authoredSteps}[7].input.at`]=recordedAt;}],
    ['missing timestamp', reply=>{delete reply.times[zonedTime];}],
    ['changed explicit instant', reply=>{reply.times[zonedTime]='2026-05-02T11:00:00Z';}],
  ]) await t.test(name,async t=>{
    const reply=structuredClone({assignments:combinedAssignments,times:combinedTimes});
    change(reply);
    const {result,calls,revisions,dir} = run(t,plan,reply,structuredClone(contract));
    await assert.rejects(result,error=>error.code==='EXPECTATION_INVALID' && error.attempts===2);
    assert.deepEqual(new Set(calls[1].input.correction.fields),new Set(Object.keys(combinedTimes)));
    assert.equal(calls.length,2);
    assert.equal(revisions.length,0);
    assert.equal(existsSync(join(dir,'observations-1.json')),false);
  });
});

test('strict replay keeps the supplied reader even when the visible rows disagree', async t => {
  const {contract,plan} = combinedFixture();
  const assignments={...combinedAssignments,[`${authoredSteps}[5].actor`]:'b'};
  const {result,calls,revisions} = run(t,plan,{assignments,times:combinedTimes},contract);
  const {verification} = await result;
  assert.equal(verification.aligned,false);
  assert.equal(calls.length,2);
  assert.equal(revisions.length,1);
  const disagreement=verification.disagreements.find(item=>item.query==='own' && item.expected.rows?.length);
  assert.equal(disagreement.actor.id,'b');
  assert.deepEqual(disagreement.actual.rows,[]);
});

test('compact command and query signatures distinguish missing, null, unknown and typed fields', async t => {
  for (const [name,change,path] of [
    ['missing required input',steps=>{delete steps[0].input.at;},/input\.at$/],
    ['unknown input field',steps=>{steps[1].input={other:1};},/input\.other$/],
    ['explicit null with a valid default',steps=>{steps[1].input={from:null};},/input\.from$/],
    ['non-UTC spelling',steps=>{steps[1].input={from:'2026-05-02T09:00:00+00:00'};},/input\.from$/],
    ['invalid calendar timestamp',steps=>{steps[0].input.at='2026-02-30T09:00:00Z';},/input\.at$/],
    ['a declared minimum masks the business guard',(_steps,contract)=>{contract.commands[0].input[0].min=1;},/input\.qty$/],
    ['malformed input masks ROLE even with a role the contract allows',steps=>{
      steps[3].input.from='09:00';steps[3].expect={reject:'ROLE'};
    },/input\.from$/],
    ['boolean projection cannot be display text',steps=>{steps[1].expect.rows[0].active='true';},/rows\[0\]\.active$/],
    ['system timestamp is required',steps=>{steps[1].expect.rows[0]._createdAt=null;},/rows\[0\]\._createdAt$/],
  ]) await t.test(name, async t => {
    const {contract,plan,steps} = timedFixture();
    change(steps,contract);
    const {result,calls,revisions,dir} = run(t,plan,plan,contract);
    await assert.rejects(result,e=>e.code==='EXPECTATION_INVALID' && e.attempts===2 &&
      e.diagnostics.some(d=>path.test(d.path)));
    assert.equal(calls.length,2);
    assert.equal(revisions.length,0);
    assert.equal(existsSync(join(dir,'observations-1.json')),false);
  });
});

test('the same clock spelling passes unchanged when it is a text label', async t => {
  const {contract,plan,steps} = timedFixture();
  const [write,read,boundary,peer] = steps;
  const label = '09:00';
  const field = contract.commands[0].input[1];
  field.type = 'text';
  contract.queries[0].input[0] = {id:'from',type:'text',required:true,default:label};
  write.input.at = label;
  read.expect.rows[0].at = label;
  boundary.input.at = label;
  peer.input.from = label;
  const {result,calls,revisions} = run(t,plan,undefined,contract);
  const {verification} = await result;
  assert.equal(verification.aligned,true);
  assert.deepEqual(verification.scenarios,strictDocument(plan).scenarios);
  assert.equal(calls.length,1);
  assert.equal(revisions.length,0);
});

test('an expectation format retry cannot relabel a business rejection or bypass public field validation', async t => {
  const {contract,plan,steps} = timedFixture();
  steps[2].input.at = '09:00';
  const relabelled = structuredClone(plan);
  relabelled.scenarios[0].steps[2].expect.reject = 'TYPE';
  for (const [retry,pattern] of [[relabelled,/steps\[2\]\.expect\.reject/],[strictDocument(plan),/input\.at/]]) {
    const {result,calls,revisions,dir} = run(t,plan,retry,contract);
    await assert.rejects(result,e=>e.code==='EXPECTATION_INVALID' && pattern.test(e.failure));
    assert.equal(calls.length,2);
    assert.equal(revisions.length,0);
    assert.equal(existsSync(join(dir,'observations-1.json')),false);
  }
});

test('explicit TYPE probes and exact typed values still reach replay', async t => {
  const {contract,plan,steps} = timedFixture();
  steps.push(
    {actor:'a',command:'create',input:{at:'09:00',qty:2},expect:{reject:'TYPE'}},
    {query:'own',input:{from:'09:00'},expect:{reject:'TYPE'}},
    {command:'create',input:{at:recordedAt,qty:21},expect:{reject:'TYPE'}},
    {query:'own',expect:{rows:[{...firstRow,at:recordedAt}]}},
  );
  const {result,calls,revisions,dir} = run(t,plan,undefined,contract);
  assert.equal((await result).verification.aligned,true);
  assert.equal(calls.length,1);
  assert.equal(revisions.length,0);
  const saved = JSON.parse(readFileSync(join(dir,'expectations.json'),'utf8'));
  assert.deepEqual(saved.scenarios,strictDocument(plan).scenarios);
  const [observation] = JSON.parse(readFileSync(join(dir,'observations-1.json'),'utf8'));
  assert.deepEqual(observation.steps.slice(4,7).map(s=>s.actual.code),['TYPE','TYPE','TYPE']);
  assert.equal(observation.steps[4].unchanged,true);
  assert.equal(observation.steps[6].unchanged,true);
});

test('legacy type mismatches and well-typed compact disagreements retain their exact expectations', async t => {
  const legacy = timedFixture();
  legacy.steps[0].input.at = '09:00';
  const strict = strictDocument(legacy.plan);
  const before = run(t,strict,undefined,legacy.contract);
  const a = (await before.result).verification;
  assert.equal(before.calls.length,1);
  assert.equal(before.revisions.length,1);
  assert.equal(a.disagreements[0].actual.code,'TYPE');
  assert.deepEqual(a.scenarios,strict.scenarios);

  const {contract,plan,steps} = timedFixture();
  steps[1].expect.rows[0].at = fromTime;
  const after = run(t,plan,undefined,contract);
  const b = (await after.result).verification;
  assert.equal(after.calls.length,1);
  assert.equal(after.revisions.length,1);
  assert.deepEqual(b.disagreements.map(d=>[d.expected.rows[0].at,d.actual.rows[0].at]),[[fromTime,recordedAt]]);
  assert.deepEqual(b.scenarios,strictDocument(plan).scenarios);
});
