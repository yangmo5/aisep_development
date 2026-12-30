import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { generateCandidate } from '../gen/pipeline.mjs';
import { verifyExpectations } from '../gen/expectation.mjs';
import { example } from './example.mjs';
import { tempFile } from './database.mjs';

const assigned = 'Only the custodian supplies an employee’s locker number. Employees may view it but cannot choose or change it.';
const selfChosen = 'Employees choose their own locker number once, and cannot change it afterwards.';

function lockers({ allowInitialChoice }) {
  const contract = example();
  contract.roles.push('custodian');
  contract.sources[0].text = allowInitialChoice ? selfChosen : assigned;
  contract.invariants = [];
  contract.commands[0].guard = allowInitialChoice
    ? ['not',['exists','item',['eq',['row','_createdBy'],['actor.id']]]] : false;
  contract.commands[1].guard = false;
  contract.commands[1].ensures = [];
  const alternate = structuredClone(contract.commands[0]);
  alternate.id = 'register';
  contract.commands.push(alternate);
  const assign = structuredClone(contract.commands[0]);
  assign.id = 'assign';
  assign.roles = ['custodian'];
  assign.guard = true;
  contract.commands.push(assign);
  contract.queries[0].where = true;
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{id:'assignment',sources:['request'],steps:[
    {actor:{id:'keeper',roles:['custodian']},command:'assign',input:{qty:3},expect:{status:'ok',id:1}},
  ]}];
  return contract;
}

function independent({ allowInitialChoice }) {
  const first = allowInitialChoice
    ? [
      { actor:'employee', command:'create', input:{qty:5}, expect:{id:1} },
      { actor:'employee', command:'register', input:{qty:8}, expect:{reject:'GUARD'} },
    ]
    : [
      { actor:'employee', command:'create', input:{qty:5}, expect:{reject:'GUARD'} },
      { actor:'employee', command:'register', input:{qty:8}, expect:{reject:'GUARD'} },
      { actor:'employee', query:'own', expect:{rows:[]} },
      { actor:'custodian', command:'assign', input:{qty:3}, expect:{id:1} },
    ];
  const qty = allowInitialChoice ? 5 : 3;
  return {actors:{employee:{roles:['member']},custodian:{roles:['custodian']}},scenarios:[{
    id:'locker',sources:['s1'],steps:[...first,
      {actor:'employee',query:'own',expect:{rows:[{_id:1,qty}]}},
      {actor:'employee',command:'change',input:{id:1,delta:2},expect:{reject:'GUARD'}},
      {actor:'employee',query:'own',expect:{rows:[{_id:1,qty}]}},
    ],
  }]};
}

function checkGuidance(prompt) {
  assert.match(prompt,/首次(?:创建|赋值|设置)/u);
  assert.match(prompt,/后续修改/u);
  assert.match(prompt,/其他入口/u);
  assert.match(prompt,/保留旧值/u);
  assert.match(prompt,/首次自选[^。]*锁定/u);
  assert.match(prompt,/始终由指定[^。]*提供/u);
}

test('field-value authority reaches author and independent verifier; cross-domain first-write bypass is detected', async t => {
  const broken = lockers({allowInitialChoice:false});
  broken.commands[0].guard = true;
  let authorCalls=0;
  await generateCandidate({text:assigned,dir:dirname(tempFile(t)),ask:async(stage,prompt)=>{
    authorCalls++;
    assert.equal(stage,'contract');
    checkGuidance(prompt);
    return JSON.stringify({contract:broken});
  }});
  assert.equal(authorCalls,1);

  let verifierCalls=0;
  const verify=async contract=>verifyExpectations({dir:dirname(tempFile(t)),candidate:{contract},sources:[{text:assigned}],
    ask:async(stage,prompt)=>{verifierCalls++;assert.equal(stage,'expectation');checkGuidance(prompt);return JSON.stringify(independent({allowInitialChoice:false}));},
    revise:async()=>({error:'UNCHANGED'}),
  });
  const failed=await verify(broken);
  assert.equal(failed.verification.aligned,false);
  assert.equal(failed.verification.disagreements[0].scenario,'locker');
  const alternateBypass=lockers({allowInitialChoice:false});
  alternateBypass.commands.find(command=>command.id==='register').guard=true;
  const otherEntry=await verify(alternateBypass);
  assert.equal(otherEntry.verification.aligned,false);
  assert.equal(otherEntry.verification.disagreements[0].command,'register');
  assert.equal((await verify(lockers({allowInitialChoice:false}))).verification.aligned,true);
  assert.equal(verifierCalls,3);
});

test('first self-selection followed by locking remains an allowed, separately sourced policy', async t => {
  const result=await verifyExpectations({dir:dirname(tempFile(t)),candidate:{contract:lockers({allowInitialChoice:true})},
    sources:[{text:selfChosen}],ask:async(_stage,prompt)=>{checkGuidance(prompt);return JSON.stringify(independent({allowInitialChoice:true}));},
    revise:async()=>{throw new Error('the explicitly permitted first choice must remain usable');},
  });
  assert.equal(result.verification.aligned,true);
});
