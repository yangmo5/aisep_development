import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { verifyExpectations } from '../gen/expectation.mjs';
import { healPreservationRegression, reviseContractForAlignment } from '../gen/plan-and-revise.mjs';
import { createCoordLedger } from '../gen/coord-ledger.mjs';
import { createMeter } from '../gen/usage.mjs';
import { startTrial, version } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { digest } from '../runtime/storage.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { example, alice, now } from './example.mjs';
import { tempFile } from './database.mjs';

const first = 'Members can create and change their own records.';
const addition = 'Add a separate external auditor.';
const question = 'Should auditors be allowed to change every record?';

function independentReply() {
  return {actors:{a:{roles:['member']},b:{roles:['viewer']}},scenarios:[{
    id:'independent',sources:['s1'],actor:'a',steps:[
      {command:'create',input:{qty:2},expect:{id:1}},
      {query:'own',expect:{rows:[{_id:1,qty:2}]}},
      {actor:'b',command:'create',input:{qty:2},expect:{reject:'ROLE'}},
    ],
  }]};
}

function fixture(t) {
  const before = example();
  before.sources = [{ id:'request', text:first }, { id:'question', text:question }];
  before.queries[0].fields = ['_id','qty'];
  before.scenarios = [{ id:'baseline', sources:['request'], steps:[
    { command:'create', actor:alice, input:{qty:2}, expect:{status:'ok',id:1} },
    { query:'own', actor:alice, expect:{status:'ok',rows:[{_id:1,qty:2}]} },
  ] }];
  const previous = { contract:before, verification:{ sources:[
    {id:'h1',text:first}, {id:'h2',text:question,kind:'question'},
  ], scenarios:before.scenarios, passedIds:['baseline'], now } };
  const contract = structuredClone(before);
  contract.roles.push('auditor');
  contract.sources.push({id:'new',text:addition});
  const independent = [{role:'auditor',relation:'independent',citations:[{source:'new',quote:addition}],exceptions:[]}];
  const candidate = {contract,extern:{},roleContinuity:structuredClone(independent)};
  const sources = [...previous.verification.sources, {text:addition}];
  const existingPlan = {now,sources:[{id:'s1',text:first},{id:'s2',text:addition}],scenarios:[{
    id:'independent',sources:['s1'],steps:structuredClone(before.scenarios[0].steps),
  }]};
  const orchestration = {preserve(){},roleContinuitySources:{history:[first],current:[addition]}};
  return {previous,candidate,independent,sources,existingPlan,orchestration,dir:dirname(tempFile(t))};
}

test('a new role gets a blind source review before replaying independent expectations', async t => {
  const data = fixture(t), calls=[];
  const result = await verifyExpectations({...data,ask:async(stage,prompt,input)=>{
    calls.push({stage,prompt,input:structuredClone(input)});
    return JSON.stringify(input.previousRoles ? {roleContinuity:data.independent} : independentReply());
  }});
  assert.equal(calls.length,2,'a new role needs a source review and a fresh independent expectation');
  assert.equal(calls[0].stage,'expectation');
  assert.deepEqual(calls[0].input.sources.map(item=>item.text),[first,addition]);
  assert.deepEqual(calls[0].input.roles,['auditor']);
  assert.equal(JSON.stringify(calls[0].input).includes(question),false);
  assert.equal(Object.hasOwn(calls[0].input,'contract'),false);
  assert.equal(Object.hasOwn(calls[0].input,'roleContinuity'),false);
  assert.equal(result.verification.aligned,true);
  assert.equal(result.verification.roleContinuityReview.status,'reviewed');
  assert.deepEqual(result.roleContinuity,data.independent);
});

test('a reviewer cannot cite a question that was not sent as a user answer', async t => {
  const data = fixture(t);
  await assert.rejects(verifyExpectations({...data,ask:async()=>JSON.stringify({roleContinuity:[{
    role:'auditor',relation:'independent',citations:[{source:'question',quote:question}],exceptions:[],
  }]})}),error=>error.code==='ROLE_CONTINUITY_REVIEW_REQUIRED');
});

test('an author and independent reviewer disagreement cannot be silently accepted', async t => {
  const data = fixture(t);
  data.candidate.roleContinuity[0].relation='subset';
  data.candidate.roleContinuity[0].parent='member';
  const calls=[];
  await assert.rejects(verifyExpectations({...data,ask:async(stage,prompt,input)=>{
    calls.push({stage,input});
    return JSON.stringify({roleContinuity:data.independent});
  }}),error=>error.code==='ROLE_CONTINUITY_REVIEW_REQUIRED' && error.diagnostic?.reason==='ROLE_CONTINUITY_CONFLICT');
  assert.equal(calls.length,1);
});

test('a later repeated user statement remains in chronological source order', async t => {
  const data=fixture(t), middle='A previous decision was later changed.';
  data.previous.contract.sources.push({id:'middle',text:middle});
  data.candidate.contract.sources.push({id:'middle',text:middle});
  data.orchestration.roleContinuitySources.history=[first,middle,first];
  let seen;
  await verifyExpectations({...data,ask:async(_stage,_prompt,input)=>{
    if (input.previousRoles) {
      seen=input.sources.map(item=>item.text);
      return JSON.stringify({roleContinuity:data.independent});
    }
    return JSON.stringify(independentReply());
  }});
  assert.deepEqual(seen,[first,middle,first,addition]);
});

test('metadata-only repair is independently rechecked and passed through preservation', async t => {
  const data=fixture(t);
  const bad=structuredClone(data.candidate);
  bad.roleContinuity[0].relation='subset';
  bad.roleContinuity[0].parent='member';
  const preservation={status:'rejected',reason:Object.assign(new Error('ROLE_CONTINUITY_REVIEW_REQUIRED'),{
    code:'ROLE_CONTINUITY_REVIEW_REQUIRED',diagnostic:{reason:'ROLE_CONTINUITY_CONFLICT',role:'auditor',roles:['auditor']},
  })};
  let reviews=0, revisions=0, preserved;
  const result=await healPreservationRegression({preservation,ledger:createCoordLedger(),lane:'lane-3-local-rule',
    totalPeerFixes:0,maxFixRounds:1,execution:{ask:()=>async(_stage,_prompt,input)=>{
      if (input.previousRoles) { reviews++; return JSON.stringify({roleContinuity:data.independent}); }
      return JSON.stringify(independentReply());
    }},checked:{...bad,verification:data.existingPlan},initial:bad,previous:data.previous,
    sources:data.sources,dir:data.dir,orchestration:{...data.orchestration,preserve(candidate){
      preserved=candidate; return {verification:candidate.verification,preservation:{held:1},demonstrated:[]};
    }},async revise(failure,_send,candidate){
      revisions++; assert.equal(failure.diagnostic.reason,'ROLE_CONTINUITY_CONFLICT');
      return {...candidate,roleContinuity:structuredClone(data.independent)};
    }});
  assert.equal(result.healed,true);
  assert.equal(result.totalPeerFixes,1);
  assert.equal(revisions,1);
  assert.equal(reviews,1);
  assert.deepEqual(result.checked.contract,bad.contract);
  assert.equal(preserved.verification.aligned,true);
  assert.equal(preserved.verification.roleContinuityReview.status,'reviewed');
});

test('a revised contract is reviewed again before its independently passing replay is returned', async t => {
  const data=fixture(t);
  delete data.existingPlan;
  data.candidate.contract.commands[0].guard=['lte',['input','qty'],1];
  const fixed=structuredClone(data.candidate);
  fixed.contract.commands[0].guard=true;
  let reviews=0, revisions=0;
  const result=await verifyExpectations({...data,async ask(_stage,_prompt,input) {
    if (input.previousRoles) { reviews++; return JSON.stringify({roleContinuity:data.independent}); }
    return JSON.stringify({actors:{a:{roles:['member']},b:{roles:['viewer']}},scenarios:[{id:'expect',sources:['s1'],actor:'a',steps:[
      {command:'create',input:{qty:2},expect:{id:1}},
      {query:'own',expect:{rows:[{_id:1,qty:2}]}},
      {actor:'b',command:'create',input:{qty:2},expect:{reject:'ROLE'}},
    ]}]});
  },async revise(failure) {
    revisions++; assert.equal(failure.code,'EXPECTATION_MISMATCH'); return fixed;
  }});
  assert.equal(revisions,1);
  assert.equal(reviews,2,'a verdict for the old candidate cannot authorize the revised contract');
  assert.equal(result.verification.aligned,true);
});

test('only the same candidate and ordered sources may reuse a host-supplied review', async t => {
  const data=fixture(t);
  let reviews=0;
  const ask=async(_stage,_prompt,input)=>{
    if (input.previousRoles) { reviews++; return JSON.stringify({roleContinuity:data.independent}); }
    return JSON.stringify(independentReply());
  };
  const firstResult=await verifyExpectations({...data,ask});
  const proof=firstResult.verification.roleContinuityReview;
  const resumed={contract:structuredClone(data.candidate.contract),extern:{},verification:firstResult.verification};
  await verifyExpectations({...data,candidate:resumed,ask,orchestration:{...data.orchestration,trustedRoleContinuityReview:proof}});
  assert.equal(reviews,1,'an unchanged interrupted candidate can reuse its own review');
  resumed.contract.commands[0].guard=['lte',['input','qty'],5];
  await verifyExpectations({...data,candidate:resumed,ask,orchestration:{...data.orchestration,trustedRoleContinuityReview:proof}});
  assert.equal(reviews,2,'a changed contract invalidates the old review');
});

test('a cached unknown classification cannot be promoted to an independent authorization', async t => {
  const data=fixture(t);
  let reviews=0;
  const ask=async(_stage,_prompt,input)=>{
    if (input.previousRoles) { reviews++; return JSON.stringify({roleContinuity:data.independent}); }
    return JSON.stringify(independentReply());
  };
  const verified=await verifyExpectations({...data,ask});
  const proof=structuredClone(verified.verification.roleContinuityReview);
  proof.roleContinuity=[{role:'auditor',relation:'unknown',citations:[],exceptions:[]}];
  const cached={contract:structuredClone(data.candidate.contract),extern:{},verification:verified.verification};
  const result=await verifyExpectations({...data,candidate:cached,ask,
    orchestration:{...data.orchestration,trustedRoleContinuityReview:proof}});
  assert.equal(reviews,2,'an incomplete proof requires a fresh independent review');
  assert.equal(result.roleContinuity[0].relation,'independent');
});

test('a previously unreviewed role is reviewed only when this turn changes its operation', async t => {
  const data=fixture(t);
  data.previous.contract.roles.push('auditor');
  data.previous.contract.commands[0].roles.push('auditor');
  data.previous.verification.roleContinuityUnreviewed=['auditor'];
  data.candidate.contract=structuredClone(data.previous.contract);
  data.candidate.contract.sources.push({id:'new',text:addition});
  delete data.candidate.roleContinuity;
  let reviews=0;
  const ask=async(_stage,_prompt,input)=>{
    if (input.previousRoles) { reviews++; return JSON.stringify({roleContinuity:data.independent}); }
    return JSON.stringify(independentReply());
  };
  await verifyExpectations({...data,ask});
  assert.equal(reviews,0,'an unrelated change must not revisit all historical roles');
  data.candidate.contract.commands[0].guard=['lte',['input','qty'],5];
  await verifyExpectations({...data,ask});
  assert.equal(reviews,1,'changing an operation involving this unreviewed role requires a review');
});

test('a metered semantic role conflict can be corrected while one UI request is active', async t => {
  const data=fixture(t), uiStarted=Promise.withResolvers(), releaseUi=Promise.withResolvers();
  const repairStarted=Promise.withResolvers(), releaseRepair=Promise.withResolvers();
  data.candidate.roleContinuity[0].relation='subset';
  data.candidate.roleContinuity[0].parent='member';
  const frames=[];
  const meter=createMeter(dirname(tempFile(t)),{model:'fixed-role-review',async chat(turns){
    const input=JSON.parse(turns.at(-1).content);
    frames.push(input);
    if (input.viewPending) {
      uiStarted.resolve();
      await releaseUi.promise;
      return {content:'<html></html>',usage:{total_tokens:10}};
    }
    if (input.previousRoles) return {content:JSON.stringify({roleContinuity:data.independent}),usage:{total_tokens:10}};
    if (input.failure) {
      repairStarted.resolve();
      await releaseRepair.promise;
      return {content:JSON.stringify({roleContinuity:data.independent}),usage:{total_tokens:10}};
    }
    if (input.commands && input.entities) return {content:JSON.stringify(independentReply()),usage:{total_tokens:10}};
    throw new Error('unexpected model call');
  }});
  const ask=meter.forLevel('role-meter');
  const view=ask('ui','view',{viewPending:true},0,{parallel:true});
  await uiStarted.promise;
  let verifying;
  try {
    await assert.rejects(ask('contract','revision',{failure:{code:'ROLE_CONTINUITY_REVIEW_REQUIRED'}},0,{parallel:true}),{code:'CONCURRENT_CALL'});
    await assert.rejects(ask('contract','revision',{failure:{code:'BUSINESS_REGRESSION'}},1,{parallel:true}),{code:'CONCURRENT_CALL'});
    verifying=verifyExpectations({...data,
      ask:(...args)=>{args[4]={...args[4],parallel:true}; return ask(...args);},
      revise:async(failure,current)=>{
        assert.equal(failure.code,'ROLE_CONTINUITY_REVIEW_REQUIRED');
        assert.equal(failure.diagnostic.reason,'ROLE_CONTINUITY_CONFLICT');
        const reply=JSON.parse(await ask('contract','repair',{failure},1,{parallel:true}));
        return {...current,roleContinuity:reply.roleContinuity};
      }});
    await Promise.race([repairStarted.promise,verifying.then(()=>{throw Error('repair did not start');})]);
    await assert.rejects(ask('expectation','third',{extra:true},0,{parallel:true}),{code:'CONCURRENT_CALL'});
    releaseRepair.resolve();
    const result=await verifying;
    assert.equal(result.verification.aligned,true);
    assert.deepEqual(result.roleContinuity,data.independent);
    assert.equal(meter.summary().calls,5);
    assert.equal(meter.summary().limits.calls,20);
    assert.equal(meter.summary().limits.tokens,400000);
  } finally {
    releaseRepair.resolve();
    releaseUi.resolve();
    await view;
  }
  assert.equal(meter.summary().tokens,50);
  assert.equal(frames.filter(input=>input.previousRoles).length,2);
});

for (const patch of [false,true]) test(`two-entity role review uses the production metadata repair prompt${patch ? ' after a local patch' : ''}`, async t => {
  const data=fixture(t), active=structuredClone(data.candidate);
  active.contract.entities.push({...structuredClone(active.contract.entities[0]),id:'archive'});
  active.roleContinuity[0].relation='subset';
  active.roleContinuity[0].parent='member';
  const failure={code:'ROLE_CONTINUITY_REVIEW_REQUIRED',diagnostic:{reason:'ROLE_CONTINUITY_CONFLICT',role:'auditor'}};
  const calls=[];
  const result=await reviseContractForAlignment({failure,current:active,result:active,
    state:{submitted:patch ? {ruleEdits:[]} : {}},orchestration:{},compact:false,thin:false,
    data:{text:addition},fullContext:()=>({}),drafting:'Draft instructions.',ready:false,answered:'',citation:'',
    guidanceRules:'',planNote:'',dir:data.dir,
    send:async(stage,prompt,input,retry)=>{
      calls.push({stage,prompt,input,retry});
      return JSON.stringify({contract:active.contract,roleContinuity:data.independent});
    },
    check:(output,_mode,current)=>({...current,roleContinuity:output.roleContinuity}),
  });
  assert.equal(calls.length,1);
  assert.equal(calls[0].stage,'contract');
  assert.equal(calls[0].retry,1);
  assert.equal(calls[0].input.failure.code,'ROLE_CONTINUITY_REVIEW_REQUIRED');
  assert.match(calls[0].prompt,/主体关系的独立来源复核未对齐/u);
  assert.match(calls[0].prompt,/只改这些元数据/u);
  assert.doesNotMatch(calls[0].prompt,/只返回精简 JSON/u);
  assert.deepEqual(JSON.parse(calls[0].input.previousOutput).roleContinuity,active.roleContinuity);
  assert.deepEqual(result.roleContinuity,data.independent);
});

test('coordinated Studio repairs a role conflict through the real meter while UI generation is pending', async t => {
  let trial;
  t.after(()=>trial?.close());
  const data=fixture(t), projectDir=dirname(tempFile(t)), root=join(projectDir,'kernel');
  mkdirSync(root);
  const file=join(root,'working.sqlite');
  openKernel(data.previous.contract,{filename:file}).close();
  const html='<html><body><button type="button">Add</button></body></html>';
  startTrial(file,{...data.previous,extern:{},html});
  writeFileSync(join(root,'conversation.json'),JSON.stringify({turns:[{
    requestId:'old',initial:true,intent:'requirements',text:first,status:'answered',result:{},
  }]}));
  const uiStarted=Promise.withResolvers(), releaseUi=Promise.withResolvers(), repaired=Promise.withResolvers();
  const authored=structuredClone(data.independent);
  authored[0].relation='subset';
  authored[0].parent='member';
  let reviews=0, repairs=0;
  const modelClient={model:'fixed-role-review',async chat(turns){
    const input=JSON.parse(turns.at(-1).content);
    if (input.previousRoles) {
      reviews++;
      await uiStarted.promise;
      return {content:JSON.stringify({roleContinuity:data.independent}),usage:{total_tokens:10}};
    }
    if (input.failure?.code==='ROLE_CONTINUITY_REVIEW_REQUIRED') {
      repairs++;
      assert.equal(input.failure.diagnostic.reason,'ROLE_CONTINUITY_CONFLICT');
      repaired.resolve();
      return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:data.independent}),usage:{total_tokens:10}};
    }
    if (input.commands && input.entities) return {content:JSON.stringify({actors:{a:{roles:['member']},b:{roles:['viewer']}},scenarios:[{
      id:'independent',sources:['s1'],actor:'a',steps:[{command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,qty:2}]}},{actor:'b',command:'create',input:{qty:2},expect:{reject:'ROLE'}}],
    }]}),usage:{total_tokens:10}};
    if (input.contract && input.direction) {
      uiStarted.resolve();
      await releaseUi.promise;
      return {content:html,usage:{total_tokens:10}};
    }
    return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:authored,refreshUi:true,
      turn:{plan:{tasks:[{use:'verify'},{use:'preserve',after:['verify']},{use:'render',after:[]}]}}}),usage:{total_tokens:10}};
  }};
  trial=createKernelTrial(projectDir,{modelClient,orchestration:true,inspect:async()=>({controls:[]})});
  const submitting=trial.submit({requestId:'new',text:addition,base:1});
  submitting.catch(()=>{});
  let timer;
  try {
    await Promise.race([repaired.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('role repair did not start while UI was pending')),3000);})]);
    assert.equal(repairs,1);
  } finally {
    clearTimeout(timer);
    releaseUi.resolve();
  }
  const result=await submitting;
  assert.equal(result.status,'note');
  assert.equal(reviews,2);
  assert.deepEqual(JSON.parse(readFileSync(join(root,'conversation.json'),'utf8')).preview.at(-1).spec.verification.roleContinuity,data.independent);
  assert.equal(version(file).contract.roles.includes('auditor'),false);
});

test('guarded coordinated Studio reviews a new role using real journal statements, not question text', async t => {
  let trial;
  t.after(()=>trial?.close());
  const data=fixture(t), projectDir=dirname(tempFile(t)), root=join(projectDir,'kernel');
  const priorAnswers=['Only their own items.','Keep the quantities visible.'];
  const joined=priorAnswers.join('\n');
  data.previous.contract.sources.push({id:'answer',text:joined});
  data.previous.verification.sources.push({id:'h3',text:joined});
  data.candidate.contract.sources.push({id:'answer',text:joined});
  mkdirSync(root);
  const file=join(root,'working.sqlite');
  const kernel=openKernel(data.previous.contract,{filename:file});
  kernel.close();
  const html='<html><head><style>button{color:#223344;}</style></head><body><button type="button">Add</button><script>const label="Add";</script></body></html>';
  startTrial(file,{...data.previous,extern:{},html});
  writeFileSync(join(root,'conversation.json'),JSON.stringify({turns:[{
    requestId:'old',initial:true,intent:'requirements',text:first,status:'answered',
    answers:priorAnswers.map((text,index)=>({questionId:`q${index}`,text})),result:{
      clarification:{questions:[{id:'q',text:question}]},
    },
  }]}));
  const frames=[];
  const modelClient={model:'fixed-role-review',async chat(turns){
    const input=JSON.parse(turns.at(-1).content);
    frames.push(structuredClone(input));
    if (input.previousRoles) return {content:JSON.stringify({roleContinuity:data.independent}),usage:{total_tokens:10}};
    if (input.commands && input.entities) return {content:JSON.stringify({actors:{a:{roles:['member']},b:{roles:['viewer']}},scenarios:[{
      id:'independent',sources:['s1'],actor:'a',steps:[
        {command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,qty:2}]}},
        {actor:'b',command:'create',input:{qty:2},expect:{reject:'ROLE'}},
      ],
    }]}),usage:{total_tokens:10}};
    return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:data.independent,
      turn:{plan:{tasks:[{use:'verify'},{use:'preserve',after:['verify']},{use:'inspectView',after:['verify']}]}}}),usage:{total_tokens:10}};
  }};
  trial=createKernelTrial(projectDir,{modelClient,orchestration:true,inspect:async()=>({controls:[]})});
  const result=await trial.submit({requestId:'new',text:addition,base:1});
  assert.equal(result.status,'note');
  const reviewed=frames.filter(frame=>frame.previousRoles);
  assert.equal(reviewed.length,1);
  assert.deepEqual(reviewed[0].sources.map(source=>source.text),[first,joined,addition]);
  assert.equal(JSON.stringify(reviewed[0]).includes(question),false);
  assert.equal(version(file).contract.roles.includes('auditor'),false,'a preview must not adopt a version');
});

test('Studio can cite the exact joined answers of a real two-question response', async t => {
  let trial;
  t.after(()=>trial?.close());
  const data=fixture(t), projectDir=dirname(tempFile(t)), root=join(projectDir,'kernel');
  mkdirSync(root);
  const file=join(root,'working.sqlite');
  openKernel(data.previous.contract,{filename:file}).close();
  const html='<html><head><style>button{color:#223344;}</style></head><body><button type="button">Add</button><script>const label="Add";</script></body></html>';
  startTrial(file,{...data.previous,extern:{},html});
  writeFileSync(join(root,'conversation.json'),JSON.stringify({turns:[{
    requestId:'old',initial:true,intent:'requirements',text:first,status:'answered',result:{},
  }]}));
  const answers=['The auditor is an independent external person.','They cannot change items.'];
  const joined=answers.join('\n');
  data.candidate.contract.sources.push({id:'answer',text:joined});
  const audited=[{role:'auditor',relation:'independent',citations:[{source:'answer',quote:answers[0]}],exceptions:[]}];
  const card={decisions:[
    {text:'Who is the auditor?',options:['A separate external person','An existing member'],reason:'Clarifies identity'},
    {text:'Can they change items?',options:['No changes','Changes permitted'],reason:'Clarifies access'},
  ]};
  const frames=[];
  const modelClient={model:'fixed-role-review',async chat(turns){
    const input=JSON.parse(turns.at(-1).content);
    frames.push(structuredClone(input));
    if (input.previousRoles) return {content:JSON.stringify({roleContinuity:audited}),usage:{total_tokens:10}};
    if (input.commands && input.entities) return {content:JSON.stringify({actors:{a:{roles:['member']},b:{roles:['viewer']}},scenarios:[{
      id:'independent',sources:['s1'],actor:'a',steps:[{command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,qty:2}]}},{actor:'b',command:'create',input:{qty:2},expect:{reject:'ROLE'}}],
    }]}),usage:{total_tokens:10}};
    if (!input.answer) return {content:JSON.stringify(card),usage:{total_tokens:10}};
    return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:audited,
      turn:{plan:{tasks:[{use:'verify'},{use:'preserve',after:['verify']},{use:'inspectView',after:['verify']}]}}}),usage:{total_tokens:10}};
  }};
  trial=createKernelTrial(projectDir,{modelClient,orchestration:true,inspect:async()=>({controls:[]})});
  const asked=await trial.submit({requestId:'ask',text:addition,base:1});
  const clarification=asked.result.clarification;
  assert.equal(clarification.questions.length,2);
  let result;
  try {
    result=await trial.submit({requestId:'reply',intent:'confirm-feedback',base:1,
      feedbackRequestId:'ask',questionnaireHash:clarification.questionnaireHash,
      answers:answers.map((text,index)=>({questionId:clarification.questions[index].id,text}))});
  } catch (error) {
    const review=frames.find(input=>input.previousRoles);
    assert.ok(review?.sources.some(source=>source.text===joined),
      `joined user answers missing from review: ${JSON.stringify(review?.sources)}`);
    throw error;
  }
  assert.equal(result.status,'note');
  const review=frames.find(input=>input.previousRoles);
  assert.ok(review.sources.some(source=>source.text===joined));
  assert.equal(JSON.stringify(review).includes(card.decisions[0].text),false);
});

test('a guarded Studio page retry reuses only the interrupted candidate role review', async t => {
  let trial;
  t.after(()=>trial?.close());
  const data=fixture(t), projectDir=dirname(tempFile(t)), root=join(projectDir,'kernel');
  mkdirSync(root);
  const file=join(root,'working.sqlite');
  openKernel(data.previous.contract,{filename:file}).close();
  const html='<html><head><style>button{color:#223344;}</style></head><body><button type="button">Add</button><script>const label="Add";</script></body></html>';
  startTrial(file,{...data.previous,extern:{},html});
  writeFileSync(join(root,'conversation.json'),JSON.stringify({turns:[{
    requestId:'old',initial:true,intent:'requirements',text:first,status:'answered',result:{},
  }]}));
  const frames=[];
  let available=false;
  const modelClient={model:'fixed-role-review',async chat(turns){
    const input=JSON.parse(turns.at(-1).content);
    frames.push(structuredClone(input));
    if (input.previousRoles) return {content:JSON.stringify({roleContinuity:data.independent}),usage:{total_tokens:10}};
    if (input.commands && input.entities) return {content:JSON.stringify({actors:{a:{roles:['member']},b:{roles:['viewer']}},scenarios:[{
      id:'independent',sources:['s1'],actor:'a',steps:[{command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,qty:2}]}},{actor:'b',command:'create',input:{qty:2},expect:{reject:'ROLE'}}],
    }]}),usage:{total_tokens:10}};
    if (input.contract && input.direction) {
      if (!available) throw Object.assign(new Error('offline'),{code:'network'});
      return {content:html,usage:{total_tokens:10}};
    }
    return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:data.independent,refreshUi:true,
      turn:{plan:{tasks:[{use:'verify'},{use:'preserve',after:['verify']},{use:'render',after:['verify']}]}}}),usage:{total_tokens:10}};
  }};
  trial=createKernelTrial(projectDir,{modelClient,orchestration:true,inspect:async()=>({controls:[]})});
  await assert.rejects(trial.submit({requestId:'first',text:addition,base:1}),{code:'VIEW_INTERRUPTED'});
  const cached=JSON.parse(readFileSync(join(root,'conversation.json'),'utf8')).interruptedView.candidate;
  assert.ok(cached.verification.roleContinuityReview);
  assert.equal(Object.hasOwn(cached,'roleContinuity'),false);
  assert.equal(frames.filter(input=>input.previousRoles).length,1);
  const resume=trial.view().kernel.resumeInput;
  available=true;
  const resumed=await trial.submit({...resume,requestId:'retry',resumeView:true,base:1});
  assert.equal(resumed.result.resumedView,true);
  assert.equal(frames.filter(input=>input.previousRoles).length,1,'the identical cached candidate reuses its own review');
  const saved=JSON.parse(readFileSync(join(root,'conversation.json'),'utf8'));
  assert.deepEqual(saved.preview.at(-1).spec.verification.roleContinuity,data.independent,
    'the preservation gate must receive the reviewed relationship after cache restore');
});

test('a guarded Studio page retry rechecks a role proof bound to another candidate', async t => {
  let trial;
  t.after(()=>trial?.close());
  const data=fixture(t), projectDir=dirname(tempFile(t)), root=join(projectDir,'kernel');
  mkdirSync(root);
  const file=join(root,'working.sqlite');
  openKernel(data.previous.contract,{filename:file}).close();
  const html='<html><body><button type="button">Add</button></body></html>';
  startTrial(file,{...data.previous,extern:{},html});
  const journal=join(root,'conversation.json');
  writeFileSync(journal,JSON.stringify({turns:[{
    requestId:'old',initial:true,intent:'requirements',text:first,status:'answered',result:{},
  }]}));
  let available=false, reviews=0;
  const modelClient={model:'fixed-role-review',async chat(turns){
    const input=JSON.parse(turns.at(-1).content);
    if (input.previousRoles) {
      reviews++;
      return {content:JSON.stringify({roleContinuity:reviews===1 ? data.independent : [{
        role:'auditor',relation:'unknown',citations:[],exceptions:[],
      }]}),usage:{total_tokens:10}};
    }
    if (input.commands && input.entities) return {content:JSON.stringify({actors:{a:{roles:['member']},b:{roles:['viewer']}},scenarios:[{
      id:'independent',sources:['s1'],actor:'a',steps:[{command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,qty:2}]}},{actor:'b',command:'create',input:{qty:2},expect:{reject:'ROLE'}}],
    }]}),usage:{total_tokens:10}};
    if (input.contract && input.direction) {
      if (!available) throw Object.assign(new Error('offline'),{code:'network'});
      return {content:html,usage:{total_tokens:10}};
    }
    return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:data.independent,refreshUi:true,
      turn:{plan:{tasks:[{use:'verify'},{use:'preserve',after:['verify']},{use:'render',after:['verify']}]}}}),usage:{total_tokens:10}};
  }};
  const create=()=>createKernelTrial(projectDir,{modelClient,orchestration:true,inspect:async()=>({controls:[]})});
  trial=create();
  await assert.rejects(trial.submit({requestId:'first',text:addition,base:1}),{code:'VIEW_INTERRUPTED'});
  trial.close();
  const state=JSON.parse(readFileSync(journal,'utf8'));
  const current=version(file);
  const {key,...point}=state.interruptedView;
  const keyFor=p=>digest({mode:state.authoring ?? 'rdl',base:{revision:current.number,hash:digest(current.contract)},
    preview:undefined,appearance:current.appearances?.at(-1),reset:state.resetId,
    last:state.turns.findLast(turn=>turn.status!=='answered')?.requestId,card:state.decisions && state.turns.findLast(turn=>turn.status!=='answered'),
    decisions:state.decisions,read:state.pendingRead,point:p});
  assert.equal(keyFor(point),key,'the fixture retains the ordinary checkpoint binding');
  point.candidate.verification.roleContinuityReview.binding='different-candidate';
  state.interruptedView={key:keyFor(point),...point};
  writeFileSync(journal,JSON.stringify(state));
  trial=create();
  const resume=trial.view().kernel.resumeInput;
  assert.ok(resume);
  available=true;
  let failure;
  try { await trial.submit({...resume,requestId:'retry',resumeView:true,base:1}); }
  catch (error) { failure=error; }
  assert.equal(failure?.code,'BUSINESS_REGRESSION');
  assert.equal(trial.recovery(failure).diagnostic.reason,'ROLE_RELATION_UNKNOWN');
  assert.equal(reviews,2,'a proof for a different candidate requires a new blind review');
  assert.equal(version(file).contract.roles.includes('auditor'),false);
});

test('guarded Studio keeps a safe role-source diagnostic when independent review is unresolved', async t => {
  let trial;
  t.after(()=>trial?.close());
  const data=fixture(t), projectDir=dirname(tempFile(t)), root=join(projectDir,'kernel');
  mkdirSync(root);
  const file=join(root,'working.sqlite');
  openKernel(data.previous.contract,{filename:file}).close();
  const html='<html><body><button type="button">Add</button></body></html>';
  startTrial(file,{...data.previous,extern:{},html});
  writeFileSync(join(root,'conversation.json'),JSON.stringify({turns:[{
    requestId:'old',initial:true,intent:'requirements',text:first,status:'answered',result:{},
  }]}));
  const modelClient={model:'fixed-role-review',async chat(turns){
    const input=JSON.parse(turns.at(-1).content);
    if (input.previousRoles) return {content:JSON.stringify({roleContinuity:[{
      role:'auditor',relation:'unknown',citations:[],exceptions:[],
    }]}),usage:{total_tokens:10}};
    return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:data.independent,
      turn:{plan:{tasks:[{use:'verify'},{use:'preserve',after:['verify']},{use:'inspectView',after:['verify']}]}}}),usage:{total_tokens:10}};
  }};
  trial=createKernelTrial(projectDir,{modelClient,orchestration:true,inspect:async()=>({controls:[]})});
  let failure;
  try { await trial.submit({requestId:'unknown',text:addition,base:1}); }
  catch (error) { failure=error; }
  assert.equal(failure?.code,'BUSINESS_REGRESSION');
  assert.deepEqual(trial.recovery(failure),{
    workingPreserved:true,cardOpen:false,canResumeView:false,
    diagnostic:{rule:'roles',reason:'ROLE_RELATION_UNKNOWN'},
  });
  assert.equal(Object.hasOwn(failure,'candidate'),false);
  assert.equal(JSON.stringify(trial.recovery(failure)).includes(addition),false);
  assert.deepEqual(version(file).contract,data.previous.contract);
});

test('non-coordinated guarded Studio independently reviews a new role', async t => {
  let trial;
  t.after(()=>trial?.close());
  const data=fixture(t), projectDir=dirname(tempFile(t)), root=join(projectDir,'kernel');
  mkdirSync(root);
  const file=join(root,'working.sqlite');
  openKernel(data.previous.contract,{filename:file}).close();
  const html='<html><body><button type="button">Add</button></body></html>';
  startTrial(file,{...data.previous,extern:{},html});
  writeFileSync(join(root,'conversation.json'),JSON.stringify({turns:[{
    requestId:'old',initial:true,intent:'requirements',text:first,status:'answered',result:{},
  }]}));
  let reviews=0;
  const modelClient={model:'fixed-role-review',async chat(turns){
    const input=JSON.parse(turns.at(-1).content);
    if (input.previousRoles) {
      reviews++;
      assert.deepEqual(input.sources.map(source=>source.text),[first,addition]);
      return {content:JSON.stringify({roleContinuity:data.independent}),usage:{total_tokens:10}};
    }
    if (input.commands && input.entities) return {content:JSON.stringify({actors:{a:{roles:['member']},b:{roles:['viewer']}},scenarios:[{
      id:'independent',sources:['s1'],actor:'a',steps:[{command:'create',input:{qty:2},expect:{id:1}},
        {query:'own',expect:{rows:[{_id:1,qty:2}]}},{actor:'b',command:'create',input:{qty:2},expect:{reject:'ROLE'}}],
    }]}),usage:{total_tokens:10}};
    return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:data.candidate.roleContinuity}),usage:{total_tokens:10}};
  }};
  trial=createKernelTrial(projectDir,{modelClient,orchestration:false,inspect:async()=>({controls:[]})});
  const result=await trial.submit({requestId:'new',text:addition,base:1});
  assert.equal(result.status,'note');
  const saved=JSON.parse(readFileSync(join(root,'conversation.json'),'utf8'));
  assert.deepEqual(saved.preview.at(-1).spec.verification.roleContinuity,data.independent);
  assert.equal(saved.preview.at(-1).spec.verification.roleContinuityReview.status,'reviewed');
  assert.equal(reviews,1);
  assert.equal(version(file).contract.roles.includes('auditor'),false);
});

test('non-coordinated guarded Studio repairs one independently reviewed role conflict before preview', async t => {
  let trial;
  t.after(()=>trial?.close());
  const data=fixture(t), projectDir=dirname(tempFile(t)), root=join(projectDir,'kernel');
  mkdirSync(root);
  const file=join(root,'working.sqlite');
  const kernel=openKernel(data.previous.contract,{filename:file});
  assert.equal(kernel.command('create',alice,{qty:3}).status,'ok');
  kernel.close();
  const html='<html><body><button type="button">Add</button></body></html>';
  startTrial(file,{...data.previous,extern:{},html});
  writeFileSync(join(root,'conversation.json'),JSON.stringify({turns:[{
    requestId:'old',initial:true,intent:'requirements',text:first,status:'answered',result:{},
  }]}));
  const authored=structuredClone(data.independent);
  authored[0].relation='subset';
  authored[0].parent='member';
  const events=[];
  const modelClient={model:'fixed-role-review',async chat(turns){
    const input=JSON.parse(turns.at(-1).content);
    if (input.previousRoles) {
      events.push('review');
      assert.deepEqual(input.sources.map(source=>source.text),[first,addition]);
      return {content:JSON.stringify({roleContinuity:data.independent}),usage:{total_tokens:10}};
    }
    if (input.failure?.code==='ROLE_CONTINUITY_REVIEW_REQUIRED') {
      events.push('repair');
      assert.equal(input.failure.diagnostic.reason,'ROLE_CONTINUITY_CONFLICT');
      return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:data.independent}),usage:{total_tokens:10}};
    }
    if (input.commands && input.entities) {
      events.push('expectation');
      return {content:JSON.stringify({actors:{a:{roles:['member']},b:{roles:['viewer']}},scenarios:[{
        id:'independent',sources:['s1'],actor:'a',steps:[{command:'create',input:{qty:2},expect:{id:1}},
          {query:'own',expect:{rows:[{_id:1,qty:2}]}},{actor:'b',command:'create',input:{qty:2},expect:{reject:'ROLE'}}],
      }]}),usage:{total_tokens:10}};
    }
    events.push('author');
    return {content:JSON.stringify({contract:data.candidate.contract,roleContinuity:authored}),usage:{total_tokens:10}};
  }};
  trial=createKernelTrial(projectDir,{modelClient,orchestration:false,inspect:async()=>({controls:[]})});
  let result, failure;
  try { result=await trial.submit({requestId:'repair',text:addition,base:1}); }
  catch (error) { failure=error; }
  assert.equal(failure?.code,undefined,`expected a bounded repair, observed ${failure?.code} ${failure?.diagnostic?.reason ?? ''}; calls: ${events.join(' -> ')}`);
  assert.equal(result.status,'note');
  assert.equal(events.filter(event=>event==='repair').length,1);
  assert.equal(events.filter(event=>event==='review').length,2);
  assert.equal(events.filter(event=>event==='expectation').length,1);
  assert.ok(events.lastIndexOf('review') < events.indexOf('expectation'));
  const saved=JSON.parse(readFileSync(join(root,'conversation.json'),'utf8'));
  const preview=saved.preview.at(-1).spec;
  assert.deepEqual(preview.verification.roleContinuity,data.independent);
  assert.equal(preview.verification.roleContinuityReview.status,'reviewed');
  assert.equal(preview.verification.aligned,true);
  assert.ok(preview.verification.passedIds.includes('independent'));
  assert.equal(result.result.trialWork.mode,'simulated');
  assert.equal(result.result.trialWork.calls,events.length);
  assert.equal(result.result.trialWork.knownTokens,events.length*10);
  assert.equal(result.result.trialWork.unknown,0);
  assert.ok(result.result.trialWork.calls<=20 && result.result.trialWork.knownTokens<=400000);
  assert.deepEqual(version(file).contract,data.previous.contract);
  trial.close();
  trial=undefined;
  const reopened=openKernel(data.previous.contract,{filename:file});
  assert.deepEqual(reopened.query('own',alice,{}).rows,[{_id:1,qty:3}]);
  reopened.close();
});
