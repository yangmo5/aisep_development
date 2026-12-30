import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { verifyExpectations } from '../gen/expectation.mjs';
import { equivalentComputedTimes } from '../gen/expectation-time-instant.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

const entered = '2026-12-31T23:59:59Z';
const calculated = '2027-01-01T00:00:00.000Z';
const equivalent = '2027-01-01T00:00:00Z';
const text = 'Keep an input timestamp and calculate a timestamp one second later.';

function contract() {
  const c = example();
  c.sources[0].text = text;
  c.entities[0].fields.push(
    {id:'at',type:'time',required:true}, {id:'later',type:'time',required:true},
    {id:'label',type:'text',required:true},
  );
  const create = c.commands[0];
  create.input.push({id:'at',type:'time',required:true},{id:'label',type:'text',required:true});
  create.effects[0].set.at = ['input','at'];
  create.effects[0].set.later = ['time.add',['input','at'],1000];
  create.effects[0].set.label = ['input','label'];
  create.modifies.push('item.at','item.later','item.label');
  c.queries[0].fields = ['_id','at','later','label'];
  return c;
}

function plan({expectedAt=entered, expectedLater=equivalent, expectedLabel=equivalent}={}) {
  return {actors:{a:{roles:['member']}},scenarios:[{sources:['s1'],actor:'a',steps:[
    {command:'create',input:{qty:1,at:entered,label:equivalent},expect:{id:1}},
    {command:'create',input:{qty:1,at:'2026-02-30T00:00:00Z',label:equivalent},expect:{reject:'TYPE'}},
    {query:'own',expect:{rows:[{_id:1,at:expectedAt,later:expectedLater,label:expectedLabel}]}},
  ]}]};
}

async function verify(t, expected) {
  const dir=dirname(tempFile(t)), c=contract(), calls=[], revisions=[];
  const result=await verifyExpectations({dir,candidate:{contract:c},sources:[{text}],
    ask:async (stage,_prompt,_input,retry)=>{calls.push({stage,retry});return JSON.stringify(expected);},
    revise:async issue=>{revisions.push(issue);return {error:'UNRESOLVED'};},
  });
  return {result,calls,revisions,dir,c};
}

test('independent verification accepts equivalent typed instants without changing stored values', async t => {
  const {result,calls,revisions,dir,c}=await verify(t,plan());
  assert.equal(result.verification.aligned,true);
  assert.equal(revisions.length,0);
  assert.deepEqual(calls,[{stage:'expectation',retry:0}]);
  const observation=JSON.parse(readFileSync(join(dir,'observations-1.json'),'utf8'));
  assert.equal(observation[0].steps[2].actual.rows[0].at,entered);
  assert.equal(observation[0].steps[2].actual.rows[0].later,calculated);
  assert.equal(observation[0].steps[2].computedTimeEquivalent,true);
  assert.deepEqual(result.verification.computedTimeEquivalences,[{scenario:'scenario_1',step:3,
    fields:[{rowId:1,field:'later',expected:equivalent,actual:calculated}]}]);
  assert.equal(result.verification.scenarios[0].steps[2].expect.rows[0].later,calculated);
  assert.equal(result.verification.planBinding,undefined,
    'a normalized proof is not silently reused without its original independent wording');
  const fixed=testContract(c,result.verification);
  assert.equal(replay(fixed,fixed.scenarios,{now:result.verification.now}).passed,true,
    'persisted verification must be replayable by later strict preservation checks');
  using k=openKernel(c);
  assert.equal(k.command('create',alice,{qty:1,at:entered,label:equivalent}).status,'ok');
  assert.deepEqual(k.query('own',alice).rows,[{_id:1,at:entered,later:calculated,label:equivalent}]);
});

test('independent verification still rejects a different instant or ISO-looking ordinary text', async t => {
  for (const options of [
    {expectedLater:'2027-01-01T00:00:00.001Z'},
    {expectedLabel:'2027-01-01T00:00:00.000Z'},
    {expectedAt:'2026-12-31T23:59:59.000Z'},
  ]) {
    const {result,revisions}=await verify(t,plan(options));
    assert.equal(result.verification.aligned,false);
    assert.equal(revisions.length,1);
    assert.equal(revisions[0].disagreements[0].query,'own');
  }
});

test('equivalence requires a valid UTC value from a proven insert and keeps other evidence exact', () => {
  const base=contract();
  const query={query:'own'};
  const inserted={command:'create'};
  const initial={steps:[inserted,query]};
  const good={steps:[{actual:{status:'ok',id:1}}, {
    expected:{status:'ok',rows:[{_id:1,at:entered,later:equivalent,label:'kept'}]},
    actual:{status:'ok',rows:[{_id:1,at:entered,later:calculated,label:'kept'}]},passed:false,
  }]};
  assert.deepEqual(equivalentComputedTimes(base,initial,good,1),{
    expected:good.steps[1].actual,fields:[{rowId:1,field:'later',expected:equivalent,actual:calculated}],
  });
  for (const change of [
    (c,s,r)=>{s.initial={item:[{_id:1}]};},
    (c,s,r)=>{r.steps[0].actual.id=2;},
    (c,s,r)=>{r.steps[1].actual.rows[0].at='2026-12-31T23:59:59.000Z';},
    (c,s,r)=>{r.steps[1].actual.rows[0].label='different';},
    (c,s,r)=>{r.steps[1].actual.rows[0].later='2027-01-01T00:00:00.001Z';},
    (c,s,r)=>{r.steps[1].expected.rows[0].later='2026-02-30T00:00:00Z';r.steps[1].actual.rows[0].later='2026-02-30T00:00:00.000Z';},
    (c,s,r)=>{c.queries[0].impl={extern:'custom'};},
    (c,s,r)=>{c.queries[0].fields=c.queries[0].fields.filter(id=>id!=='_id');},
    (c,s,r)=>{c.commands[0].effects.push(structuredClone(c.commands[0].effects[0]));},
    (c,s,r)=>{s.steps.splice(1,0,{command:'change'});r.steps.splice(1,0,{actual:{status:'ok',id:1}});},
  ]) {
    const c=structuredClone(base), s=structuredClone(initial), r=structuredClone(good);
    change(c,s,r);
    assert.equal(equivalentComputedTimes(c,s,r,s.steps.length-1),false);
  }
  const c=structuredClone(base), s={initial:{item:[{_id:1}]},steps:[query]};
  assert.equal(equivalentComputedTimes(c,s,{steps:[good.steps[1]]},0),false);
});
