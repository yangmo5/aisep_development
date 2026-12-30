import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { reviewCandidateRoleContinuity, verifyExpectations } from '../gen/expectation.mjs';
import { reviseContractForAlignment } from '../gen/plan-and-revise.mjs';
import { createCandidateChecker } from '../gen/contract-helpers.mjs';
import { alice, example, now } from './example.mjs';
import { tempFile } from './database.mjs';

const original='Members may create and change their own records. Reviewers are members.';
const revoke='Reviewers can no longer change any records.';
const relation=[{role:'reviewer',relation:'subset',parent:'member',
  citations:[{source:'old',quote:'Reviewers are members.'}],exceptions:[]}];

function baseline() {
  const contract=example();
  contract.roles.push('reviewer');
  contract.sources=[{id:'old',text:original}];
  for (const rule of [...contract.commands,...contract.queries,...contract.invariants]) rule.sources=['old'];
  for (const rule of [...contract.commands,...contract.queries]) rule.roles=[...rule.roles,'reviewer'];
  contract.queries[0].fields=['_id','qty'];
  contract.scenarios=[{id:'base',sources:['old'],steps:[
    {actor:alice,command:'create',input:{qty:2},expect:{status:'ok',id:1}},
    {actor:alice,query:'own',expect:{status:'ok',rows:[{_id:1,qty:2}]}},
  ]}];
  const previous={contract,verification:{roleContinuity:structuredClone(relation),sources:[{id:'s1',text:original}]}};
  const next=structuredClone(contract);
  next.sources.push({id:'new',text:revoke});
  next.commands.find(item=>item.id==='change').roles=['member'];
  const exception={rule:'commands.change',kind:'revoke',source:'new',quote:revoke};
  const corrected=structuredClone(relation);
  corrected[0].exceptions=[exception];
  return {previous,candidate:{contract:next,extern:{},roleContinuity:structuredClone(relation)},corrected};
}

test('a changed established role is independently reviewed and a missing revocation gets one correction', async t => {
  const {previous,candidate,corrected}=baseline();
  const calls=[], fixes=[];
  let expectationCalls=0;
  const existingPlan={now,sources:[{id:'s1',text:original}],scenarios:[{
    id:'base',sources:['s1'],steps:structuredClone(previous.contract.scenarios[0].steps),
  }]};
  const result=await verifyExpectations({previous,candidate,existingPlan,dir:dirname(tempFile(t)),
    sources:[{text:original},{text:revoke}],
    orchestration:{preserve(){},roleContinuitySources:{history:[original],current:[revoke]}},
    ask:async(stage,_prompt,input)=>{
      if (input.previousRoles) {
        calls.push({stage,input:structuredClone(input)});
        return JSON.stringify({roleContinuity:corrected});
      }
      expectationCalls++;
      return JSON.stringify({actors:{a:{roles:['member']},v:{roles:['viewer']}},scenarios:[{id:'base',sources:['s1'],actor:'a',steps:[
        {command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,qty:2}]}},
        {actor:'v',command:'create',input:{qty:2},expect:{reject:'ROLE'}},
      ]}]});
    },
    revise:async(failure,current)=>{
      fixes.push(failure);
      assert.equal(failure.diagnostic.reason,'ROLE_CONTINUITY_CONFLICT');
      return {...current,roleContinuity:structuredClone(corrected)};
    }});
  assert.equal(fixes.length,1);
  assert.equal(expectationCalls,1,'an unbound historical plan requires a new independent expectation');
  assert.equal(calls.length,2,'the corrected classification is independently reviewed again');
  assert.deepEqual(calls.map(call=>call.input.roles),[['reviewer'],['reviewer']]);
  assert.equal(result.verification.aligned,true);
  assert.deepEqual(result.roleContinuity,corrected);
  assert.equal(result.verification.roleContinuityReview.status,'reviewed');
});

test('a non-coordinated guarded host can review and correct an established role using trusted sources', async t => {
  const {previous,candidate,corrected}=baseline();
  let reviews=0,fixes=0;
  const result=await verifyExpectations({previous,candidate,dir:dirname(tempFile(t)),
    sources:[{text:original},{text:revoke}],roleContinuitySources:{history:[original],current:[revoke]},
    async ask(_stage,_prompt,input) {
      if (input.previousRoles) { reviews++; return JSON.stringify({roleContinuity:corrected}); }
      return JSON.stringify({actors:{a:{roles:['member']},v:{roles:['viewer']}},scenarios:[{id:'base',sources:['s1'],actor:'a',steps:[
        {command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,qty:2}]}},
        {actor:'v',command:'create',input:{qty:2},expect:{reject:'ROLE'}},
      ]}]});
    },
    async revise(failure,current) {
      fixes++;
      assert.equal(failure.diagnostic.reason,'ROLE_CONTINUITY_CONFLICT');
      return {...current,roleContinuity:structuredClone(corrected)};
    },
  });
  assert.equal(fixes,1);
  assert.equal(reviews,2);
  assert.equal(result.verification.aligned,true);
  assert.deepEqual(result.roleContinuity,corrected);
  assert.equal(result.verification.roleContinuityReview.status,'reviewed');
});

test('a persistent role conflict stays blocked and reports the consumed revision', async t => {
  const {previous,candidate,corrected}=baseline();
  const stillWrong=structuredClone(candidate);
  stillWrong.roleContinuity[0].citations.push({source:'new',quote:revoke});
  let reviews=0,fixes=0;
  await assert.rejects(verifyExpectations({previous,candidate,dir:dirname(tempFile(t)),
    sources:[{text:original},{text:revoke}],orchestration:{preserve(){},roleContinuitySources:{history:[original],current:[revoke]}},
    async ask(){reviews++;return JSON.stringify({roleContinuity:corrected});},
    async revise(){fixes++;return stillWrong;},
  }),error=>error.code==='ROLE_CONTINUITY_REVIEW_REQUIRED' &&
    error.diagnostic.reason==='ROLE_CONTINUITY_CONFLICT' && error.peerFixes===1 &&
    error.candidate===stillWrong);
  assert.equal(reviews,2);
  assert.equal(fixes,1);
});

test('a previously unclassified role is reviewed when its own access changes, without rechecking unrelated roles', async () => {
  const {previous,candidate}=baseline();
  delete previous.verification.roleContinuity;
  previous.verification.roleContinuityUnreviewed=['reviewer'];
  delete candidate.roleContinuity;
  let requested;
  const reviewed=await reviewCandidateRoleContinuity({previous,candidate,
    trustedSources:{history:[original],current:[revoke]},
    ask:async(_stage,_prompt,input)=>{
      requested=input.roles;
      return JSON.stringify({roleContinuity:[{...relation[0],exceptions:[
        {rule:'commands.change',kind:'revoke',source:'new',quote:revoke},
      ]}]});
    }});
  assert.deepEqual(requested,['reviewer']);
  assert.equal(reviewed.review.status,'reviewed');

  const unrelated=structuredClone(previous.contract);
  unrelated.sources.push({id:'new',text:'Change the member-only create action.'});
  unrelated.commands[0].roles=['member'];
  const unchangedReviewer=structuredClone(previous.contract);
  unchangedReviewer.commands[0].roles=['member'];
  const prev={contract:unchangedReviewer,verification:previous.verification};
  unrelated.commands[0].guard=['gte',['input','qty'],1];
  let called=false;
  const result=await reviewCandidateRoleContinuity({previous:prev,candidate:{contract:unrelated},
    trustedSources:{history:[original],current:['Change the member-only create action.']},
    ask:async()=>{called=true;throw new Error('unrelated role review');}});
  assert.equal(called,false);
  assert.equal(result.review,undefined);

  const reordered=structuredClone(previous.contract);
  for (const rule of [...reordered.commands,...reordered.queries]) rule.roles.reverse();
  reordered.commands.reverse();
  reordered.sources.push({id:'new',text:'Change an unrelated label.'});
  await reviewCandidateRoleContinuity({previous,candidate:{contract:reordered},
    trustedSources:{history:[original],current:['Change an unrelated label.']},
    ask:async()=>{throw new Error('reordering must not trigger subject review');}});
});

test('a role repair consumes its budget before a later interface-changing repair is rejected', async t => {
  const {previous,candidate,corrected}=baseline();
  candidate.contract.commands.find(item=>item.id==='create').guard=['lte',['input','qty'],1];
  let fixes=0;
  const result=await verifyExpectations({previous,candidate,dir:dirname(tempFile(t)),
    sources:[{text:original},{text:revoke}],maxFixRounds:2,
    orchestration:{preserve(){},roleContinuitySources:{history:[original],current:[revoke]}},
    async ask(_stage,_prompt,input) {
      if (input.previousRoles) return JSON.stringify({roleContinuity:corrected});
      if (input.disagreements) return JSON.stringify({verdict:'contract_wrong',reason:'The allowed create failed.'});
      return JSON.stringify({actors:{a:{roles:['member']},v:{roles:['viewer']}},scenarios:[{id:'base',sources:['s1'],actor:'a',steps:[
        {command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,qty:2}]}},
        {actor:'v',command:'create',input:{qty:2},expect:{reject:'ROLE'}},
      ]}]});
    },
    async revise(_failure,current) {
      fixes++;
      if (fixes===1) return {...current,roleContinuity:structuredClone(corrected)};
      const contract=structuredClone(current.contract);
      contract.commands.find(item=>item.id==='create').input.push({id:'extra',type:'text',required:false});
      return {...current,contract};
    },
  });
  assert.equal(fixes,2);
  assert.equal(result.peerFixes,2);
  assert.equal(result.verification.aligned,false);
  assert.equal(result.verification.revisionError,'INTERFACE_CHANGED');
});

test('the first role conflict reaches the real multi-entity alignment prompt and permits metadata-only correction', async t => {
  const {previous,candidate,corrected}=baseline();
  const extra={id:'department',fields:[{id:'name',type:'text',required:true}]};
  previous.contract.entities.push(structuredClone(extra));
  candidate.contract.entities.push(structuredClone(extra));
  const dir=dirname(tempFile(t));
  const state={};
  const check=createCandidateChecker({previous,text:revoke,data:{},state,dir,now});
  let reviews=0, authorCalls=0;
  const ask=async(stage,prompt,input)=>{
    if (input.previousRoles) { reviews++; return JSON.stringify({roleContinuity:corrected}); }
    if (stage==='contract') {
      authorCalls++;
      assert.equal(input.failure.code,'ROLE_CONTINUITY_REVIEW_REQUIRED');
      assert.equal(input.failure.diagnostic.reason,'ROLE_CONTINUITY_CONFLICT');
      assert.match(prompt,/主体关系的独立来源复核未对齐/u);
      assert.doesNotMatch(prompt,/契约定向对齐修订器/u);
      return JSON.stringify({contract:candidate.contract,roleContinuity:corrected});
    }
    return JSON.stringify({actors:{a:{roles:['member']},v:{roles:['viewer']}},scenarios:[{id:'base',sources:['s1'],actor:'a',steps:[
      {command:'create',input:{qty:2},expect:{id:1}},
      {query:'own',expect:{rows:[{_id:1,qty:2}]}},
      {actor:'v',command:'create',input:{qty:2},expect:{reject:'ROLE'}},
    ]}]});
  };
  const result=await verifyExpectations({previous,candidate,dir,sources:[{text:original},{text:revoke}],
    orchestration:{preserve(){},roleContinuitySources:{history:[original],current:[revoke]}},ask,
    revise:(failure,current)=>reviseContractForAlignment({failure,send:ask,current,result:candidate,state,orchestration:{},
      compact:false,thin:false,data:{},fullContext:()=>({}),effectiveFullPrompt:'',ready:false,answered:'',citation:'',
      guidanceRules:'',planNote:'',drafting:'Draft the candidate.',dir,
      check:(parsed,attempt,active)=>{
        assert.equal(attempt,'alignment');
        assert.deepEqual(parsed.contract,active.contract);
        return check(parsed,attempt,active);
      },
    }),
  });
  assert.equal(authorCalls,1);
  assert.equal(reviews,2);
  assert.equal(result.verification.aligned,true);
  assert.deepEqual(result.roleContinuity,corrected);
});
