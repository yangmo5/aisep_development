import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { verifyExpectations } from '../gen/expectation.mjs';
import { example } from './example.mjs';
import { tempFile } from './database.mjs';

const json = value => JSON.stringify(value);

async function run(t, { contract, scenarios, patches }) {
  const calls=[];
  const result=await verifyExpectations({
    dir:dirname(tempFile(t)), candidate:{contract}, sources:contract.sources, orchestration:{}, maxFixRounds:1,
    ask:async (_stage,_prompt,input)=>{
      calls.push(structuredClone(input));
      if (calls.length===1) return json({actors:{a:{roles:['member']},b:{roles:['member']},v:{roles:['viewer']}},scenarios});
      assert.ok(input.disagreements);
      assert.doesNotMatch(json(input.disagreements),/"(?:actual|expected)"/u);
      return json({verdict:'expectation_bug',reason:'independent review',patchedSteps:patches});
    },
    revise:async()=>({contract,defended:true}),
  });
  assert.equal(calls.length,2);
  return result.verification;
}

function base() {
  const contract=example();
  contract.queries[0].fields=['_id','qty'];
  contract.sources[0].text='Members can create their own records and read only their own. Viewers cannot create records.';
  return contract;
}

test('blind audit can correct a scalar while preserving the independently asserted refusal',async t=>{
  const contract=base();
  const scenarios=[{id:'caseA',sources:['s1'],steps:[
    {actor:'a',command:'create',input:{qty:5},expect:{id:1}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:4}]}},
    {actor:'v',command:'create',input:{qty:7},expect:{reject:'ROLE'}},
  ]}];
  const v=await run(t,{contract,scenarios,patches:[{scenario:'caseA',step:2,
    expect:{status:'ok',rows:[{_id:1,qty:5}]}}]});
  assert.equal(v.aligned,true);
  assert.equal(v.scenarios[0].steps[2].expect.code,'ROLE');
});

test('blind audit cannot turn a disputed refusal into permission',async t=>{
  const contract=base(); contract.commands[0].roles.push('viewer');
  const scenarios=[{id:'caseA',sources:['s1'],steps:[
    {actor:'a',command:'create',input:{qty:5},expect:{id:1}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:4}]}},
    {actor:'v',command:'create',input:{qty:7},expect:{reject:'ROLE'}},
  ]}];
  const v=await run(t,{contract,scenarios,patches:[
    {scenario:'caseA',step:2,expect:{status:'ok',rows:[{_id:1,qty:5}]}},
    {scenario:'caseA',step:3,expect:{status:'ok',id:2}},
  ]});
  assert.equal(v.aligned,false);
  assert.equal(v.scenarios[0].steps[2].expect.code,'ROLE');
});

test('blind audit cannot erase an independently asserted query visibility boundary',async t=>{
  const contract=base(); contract.queries[0].where=true;
  const scenarios=[{id:'visibility',sources:['s1'],steps:[
    {actor:'a',command:'create',input:{qty:5},expect:{id:1}},
    {actor:'b',command:'create',input:{qty:7},expect:{id:2}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:5}]}},
    {actor:'v',command:'create',input:{qty:7},expect:{reject:'ROLE'}},
  ]}];
  const v=await run(t,{contract,scenarios,patches:[{scenario:'visibility',step:3,
    expect:{status:'ok',rows:[{_id:1,qty:5},{_id:2,qty:7}]}}]});
  assert.equal(v.aligned,false);
  assert.deepEqual(v.scenarios[0].steps[2].expect.rows,[{_id:1,qty:5}]);
});

test('blind audit cannot replace an immediately entered value with a different result',async t=>{
  const contract=base();
  contract.sources[0].text+=' The recorded quantity is the amount entered.';
  contract.commands[0].effects[0].set.qty=0;
  const scenarios=[{id:'entered',sources:['s1'],steps:[
    {actor:'a',command:'create',input:{qty:5},expect:{id:1}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:5}]}},
    {actor:'v',command:'create',input:{qty:7},expect:{reject:'ROLE'}},
  ]}];
  const v=await run(t,{contract,scenarios,patches:[{scenario:'entered',step:2,
    expect:{status:'ok',rows:[{_id:1,qty:0}]}}]});
  assert.equal(v.aligned,false);
  assert.equal(v.scenarios[0].steps[1].expect.rows[0].qty,5);
});

test('an intervening rejected call cannot hide a previously entered value from blind audit',async t=>{
  const contract=base();
  contract.sources[0].text+=' The recorded quantity is the amount entered.';
  contract.commands[0].effects[0].set.qty=0;
  const scenarios=[{id:'enteredAfterDenial',sources:['s1'],steps:[
    {actor:'a',command:'create',input:{qty:5},expect:{id:1}},
    {actor:'v',command:'create',input:{qty:7},expect:{reject:'ROLE'}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:5}]}},
  ]}];
  const v=await run(t,{contract,scenarios,patches:[{scenario:'enteredAfterDenial',step:3,
    expect:{status:'ok',rows:[{_id:1,qty:0}]}}]});
  assert.equal(v.aligned,false);
  assert.equal(v.scenarios[0].steps[2].expect.rows[0].qty,5);
  assert.equal(v.scenarios[0].steps[1].expect.code,'ROLE');
});

test('blind audit cannot bless an unrelated edit clearing an explicitly entered field',async t=>{
  const contract=base();
  contract.sources[0].text+=' A note is saved and changing the quantity keeps the note.';
  contract.entities[0].fields.push({id:'note',type:'text'});
  contract.commands[0].input.push({id:'note',type:'text'});
  contract.commands[0].effects[0].set.note=['input','note'];
  contract.commands[0].modifies.push('item.note');
  contract.commands[1].effects[0].set.note=null;
  contract.commands[1].modifies.push('item.note');
  contract.queries[0].fields.push('note');
  const scenarios=[{id:'edit',sources:['s1'],steps:[
    {actor:'a',command:'create',input:{qty:5,note:'keep this'},expect:{id:1}},
    {actor:'a',command:'change',input:{id:1,delta:2},expect:{id:1}},
    {actor:'a',query:'own',expect:{rows:[{_id:1,qty:7,note:'keep this'}]}},
    {actor:'v',command:'create',input:{qty:7},expect:{reject:'ROLE'}},
  ]}];
  const v=await run(t,{contract,scenarios,patches:[{scenario:'edit',step:3,
    expect:{status:'ok',rows:[{_id:1,qty:7,note:null}]}}]});
  assert.equal(v.aligned,false);
  assert.equal(v.scenarios[0].steps[2].expect.rows[0].note,'keep this');
});
