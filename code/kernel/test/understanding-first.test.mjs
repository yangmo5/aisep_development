import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { generateTurn, generateUi } from '../gen/pipeline.mjs';
import * as prompts from '../gen/prompts.mjs';
import { editableDraft } from '../gen/thin.mjs';
import { tempFile } from './database.mjs';
import { alice, bob, example } from './example.mjs';

const text='I want to record quantities. No approvals.';
const brief='Show the new quantity immediately. A compact counter could sit beside the input.';
const first={text:'Who can see a new entry?',options:['The whole team','Only its creator'],reason:'A shared list is easy to check.'};
const extra={text:'What is the limit?',options:['Ten','No limit'],reason:'Keep the total small.'};
const response={brief,decisions:[first]};
const answer='Only the creator can read it. Limit each quantity to ten.';
const html='<html><body>Quantities</body></html>';
const inspect=async()=>({controls:[]});
const independent={scenarios:[{id:'separate',sources:['s1'],steps:[
  {actor:alice,command:'create',input:{qty:4},expect:{status:'ok',id:1}},
  {actor:bob,query:'own',expect:{status:'ok',rows:[]}},
]}]};
function candidate(...answers) {
  const contract=example();
  contract.sources=[text,...answers].map((value,i)=>({id:i?'answer'+i:'request',text:value}));
  contract.scenarios=[{id:'add',sources:['request'],steps:[{actor:alice,command:'create',input:{qty:3},expect:{status:'ok',id:1}}]}];
  return contract;
}
function simulation(t,...values) {
  const dir=dirname(tempFile(t)),calls=[];
  const ask=async(stage,prompt,data,retry=0)=>{
    calls.push({stage,prompt,data:structuredClone(data),retry});
    assert.ok(values.length,'unexpected call to '+stage);
    const value=values.shift();
    if (value instanceof Error) throw value;
    return typeof value==='string' ? value : JSON.stringify(value);
  };
  return {dir,ask,calls,stages:()=>calls.map(c=>c.stage),run:(options={})=>generateTurn({dir,ask,text,...options})};
}

test('the two exploration arms share the product task but only C asks for a retained brief',()=>{
  const {intakePrompt,exploreIntakePrompt}=prompts;
  for (const prompt of [intakePrompt,exploreIntakePrompt]) {
    assert.match(prompt,/真实使用/);
    assert.match(prompt,/变体/);
    assert.match(prompt,/反例/);
    assert.doesNotMatch(prompt,/rdl-k|schema|借阅|\bguard\b/iu);
  }
  assert.match(intakePrompt,/brief.*decisions/s);
  assert.doesNotMatch(intakePrompt,/"ready"/);
  assert.match(exploreIntakePrompt,/"ready":true/);
  assert.doesNotMatch(exploreIntakePrompt,/brief/);
});

for (const authoring of ['rdl','thin']) test(`${authoring} zero-question intake reaches the rules and UI, without another planning call or blind evidence`,async t=>{
  const contract=candidate();
  const draft=authoring==='rdl'?{contract}:editableDraft({contract});
  const s=simulation(t,{brief,decisions:[],evidence:['approvals.','No approvals.',brief],answer:'made up'},draft,independent,html);
  const reviewed=[];
  const result=await s.run({authoring,reviewReady:(...args)=>{reviewed.push(args);}});
  assert.deepEqual(reviewed,[[text,{brief,decisions:[]}]]);
  assert.deepEqual(s.calls[0].data,{text});
  assert.equal(s.calls[0].prompt,prompts.intakePrompt);
  assert.deepEqual(s.calls[1].data,{text,brief,evidence:['No approvals.']});
  assert.match(s.calls[1].prompt,/brief.*建议/u);
  assert.equal(result.brief,brief);
  assert.equal(result.verification.aligned,true);
  assert.deepEqual(s.calls[2].data.sources,[{id:'s1',text}]);
  assert.doesNotMatch(JSON.stringify([s.calls[2].data,result.contract,result.verification]),/compact counter|made up/);
  await generateUi({...result,dir:s.dir,ask:s.ask,inspect});
  assert.equal(s.calls[3].data.brief,brief);
  assert.match(s.calls[3].prompt,/brief.*建议/u);
  assert.deepEqual(s.stages(),['intake','contract','expectation','ui']);
});

test('optional review preserves the initial card and its order, adds missing decisions at most once and never answers them',async t=>{
  const s=simulation(t,response,{brief:'discard me',decisions:[extra,{...first,options:['A','B']}],answer:'A'});
  const seen=[];
  const turn=await s.run({reviewReady:(...args)=>{seen.push(structuredClone(args));return {review:'Consider limits.'};}});
  const savedFirst={...first,source:text};
  assert.deepEqual(seen,[[text,{brief,decisions:[savedFirst]}]]);
  assert.deepEqual(s.stages(),['intake','advice']);
  assert.equal(s.calls[1].data.text,text);
  assert.equal(s.calls[1].data.brief,brief);
  assert.equal(s.calls[1].data.decisions[0].text,first.text);
  const { strategyDecision, ...turnRest } = turn;
  assert.ok(strategyDecision?.shape);
  assert.deepEqual(turnRest,{brief,decisions:[savedFirst,{...extra,source:text}]});
  const saved=name=>JSON.parse(readFileSync(join(s.dir,name+'.json')));
  assert.deepEqual(saved('intake').decisions,[savedFirst]);
  assert.deepEqual(saved('questions'),turn.decisions);
});

test('review can reopen a zero-question C intake, while legacy ready and cards keep their previous callback contract',async t=>{
  for(const legacy of [false,true]) {
    const calls=[];
    const s=simulation(t,legacy?{ready:true}:{brief,decisions:[]},{decisions:[first]});
    const result=await s.run({reviewReady:(...args)=>{calls.push(args);return {review:'Check access.'};}});
    assert.deepEqual(calls,[legacy?[text]:[text,{brief,decisions:[]}]]);
    assert.deepEqual(s.stages(),['intake','advice']);
    assert.equal(result.brief,legacy?undefined:brief);
    assert.deepEqual(result.decisions,[{source:text,...first}]);
  }
  const s=simulation(t,{decisions:[first]});
  await s.run({reviewReady:()=>assert.fail('no new review step for an archived card')});
  assert.deepEqual(s.stages(),['intake']);
});

test('no-op, malformed or unavailable optional advice retains the original question, without retries or swallowing a budget stop',async t=>{
  for(const reply of [{ready:true},{decisions:[]},'{',{decisions:[{text:'broken'}]},Object.assign(new Error(),{code:'MODEL_ERROR'})]) {
    const s=simulation(t,response,reply);
    const pending=await s.run({reviewReady:()=>({review:'Check limits.'})});
    assert.deepEqual(s.stages(),['intake','advice']);
    const { strategyDecision, ...pendingRest } = pending;
    assert.ok(strategyDecision?.shape);
    assert.deepEqual(pendingRest,{brief,decisions:[{...first,source:text}]});
  }
  const stopped=simulation(t,response,Object.assign(new Error(),{code:'CALL_LIMIT'}));
  await assert.rejects(stopped.run({reviewReady:()=>({review:'Check limits.'})}),{code:'CALL_LIMIT'});
  for (const cause of [new Error('reference unavailable'),Object.assign(new Error(),{code:'ENOENT'})]) {
    const failed=simulation(t,response);
    const pending=await failed.run({reviewReady:()=>{throw cause;}});
    assert.equal(pending.decisions[0].text,first.text);
    assert.deepEqual(failed.stages(),['intake']);
  }
});

test('a malformed C intake uses the existing single question revision, never silently dropping the brief or bypassing a question',async t=>{
  for (const invalid of [{brief:'  ',decisions:[first]},{brief,decisions:[{...first,options:[]}]},{brief,decisions:Array(5).fill(first)}]) {
    const s=simulation(t,invalid,response);
    const { strategyDecision, ...resRest } = await s.run();
    assert.ok(strategyDecision?.shape);
    assert.deepEqual(resRest,{brief,decisions:[{...first,source:text}]});
    assert.deepEqual(s.calls.map(c=>[c.stage,c.retry]),[['intake',0],['question',1]]);
    assert.match(s.calls[1].prompt,/brief/);
    assert.ok(s.calls[1].data.failure.path);
  }
});

test('one submitted answer wins through source repair and independent alignment, without leaking the brief or alternative',async t=>{
  const forged=candidate(answer,brief),open=candidate(answer),fixed=candidate(answer);
  open.queries[0].where=true;
  const s=simulation(t,{...response,answer:'invented'},forged,open,independent,fixed,html);
  const result=await s.run({answer:questions=>{assert.equal(questions[0].text,first.text);return answer;}});
  assert.deepEqual(s.stages(),['intake','contract','contract','expectation','contract']);
  for (const i of [1,2,4]) {
    const {prompt,data}=s.calls[i];
    assert.equal(data.brief,brief);
    assert.deepEqual(data.decisions,[{text:first.text,answer}]);
    assert.equal(data.answer,answer);
    assert.match(prompt,/回答.*优先/u);
  }
  assert.equal(s.calls[2].data.failure.path,'sources[2].text');
  assert.equal(s.calls[4].data.failure.code,'EXPECTATION_MISMATCH');
  assert.deepEqual(s.calls[3].data.sources.map(s=>s.text),[text,first.text,answer]);
  assert.doesNotMatch(JSON.stringify(s.calls[3].data),/compact counter|whole team|invented|shared list/);
  assert.equal(result.verification.aligned,true);
  assert.equal(result.brief,brief);
  await generateUi({...result,dir:s.dir,ask:s.ask,inspect});
  assert.equal(s.calls.at(-1).data.brief,brief);
  assert.equal(s.calls.at(-1).data.contract.queries[0].where[0],'eq');
});

function studio(t,...replies) {
  const dir=dirname(tempFile(t)),calls=[];
  function open() {
    const app=createKernelTrial(dir,{inspect,modelClient:{model:'deepseek-flash',async chat(turns,tools,options){
      calls.push({data:JSON.parse(turns.at(-1).content),options});
      assert.ok(replies.length,'unexpected call');
      const value=replies.shift();
      if (value instanceof Error) throw value;
      return {content:typeof value==='string'?value:JSON.stringify(value),usage:{total_tokens:5}};
    }}});
    t.after(()=>app.close());
    return app;
  }
  return {open,calls};
}

test('Studio binds the brief to the saved question after restart, trusts the actual replies, and resumes only the interrupted UI',async t=>{
  const original={...first,tradeoff:'It may reveal private quantities.'};
  const replies=['Only its creator','Ten, with no exceptions.'];
  const {open,calls}=studio(t,{brief,decisions:[original,extra]},candidate(...replies),independent,new Error('offline'),html);
  let app=open();
  const initial=await app.submit({requestId:'ask',text});
  assert.equal(initial.result.brief,brief);
  assert.equal(initial.result.trialWork.calls,1);
  // Flash first-pass effort policy uses 'low' on initial call
  assert.equal(calls[0].options.reasoningEffort,'low');
  assert.deepEqual(calls[0].data,{text});
  assert.equal(initial.result.intake.questions.length,2);
  const post={requestId:'send',intakeRequestId:'ask',intakeHash:initial.result.intake.hash,brief:'forged by client',
    answers:replies.map((value,i)=>({questionId:`q${i}`,text:value}))};
  app.close(); app=open();
  assert.equal(app.turns()[0].result.brief,brief);
  await assert.rejects(app.submit({...post,intakeHash:'wrong'}),{code:'STALE_CARD'});
  assert.equal(calls.length,1);
  await assert.rejects(app.submit(post),{code:'VIEW_INTERRUPTED'});
  assert.equal(app.turns().length,1);
  assert.equal(calls.length,4);
  assert.equal(calls[1].data.brief,brief);
  assert.deepEqual(calls[1].data.decisions,[first,extra].map((q,i)=>({text:q.text,answer:replies[i]})));
  assert.deepEqual(calls[2].data.sources.map(s=>s.text),[text,first.text,replies[0],extra.text,replies[1]]);
  assert.equal(calls[3].data.brief,brief);
  app.close(); app=open();
  const recovered=await app.submit({...post,requestId:'retry'});
  assert.equal(recovered.result.resumedView,true);
  assert.equal(recovered.result.trialWork.calls,1);
  assert.equal(recovered.result.brief,brief);
  assert.deepEqual(calls[4].data,calls[3].data);
  assert.equal(calls.length,5);
  assert.equal(app.turns()[0].result.intake.confirmedByRequestId,'retry');
  assert.doesNotMatch(JSON.stringify(calls.slice(1)),/forged by client|whole team|No limit|shared list|reveal private/);
  assert.doesNotMatch(JSON.stringify([app.view(),calls[2].data]),/compact counter|"brief"/);
});

test('an initial brief stays in the transcript but does not follow a question, a cosmetic edit or a later business change',async t=>{
  const change='Limit a quantity to nine.';
  const next=candidate(change);
  next.invariants[0].check=['not',['exists','item',['gt',['row','qty'],9]]];
  const {open,calls}=studio(t,{brief,decisions:[]},candidate(),independent,html,{feedback:'answer',reply:'Ten.'},
    {feedback:'appearance',cosmetic:true},'<html><body><h1 style="color:blue">Quantities</h1></body></html>',next,independent);
  const app=open();
  const initial=await app.submit({requestId:'base',text});
  assert.equal(initial.result.brief,brief);
  assert.equal(initial.result.trialWork.calls,4);
  assert.deepEqual(initial.workSteps.map(s=>s.key),['received','intake','draft','independent','drawing','inspectView','install']);
  assert.equal(calls[3].data.brief,brief);
  const question=await app.submit({requestId:'followup',text:'What is the limit?'});
  assert.equal(question.status,'answered');
  const tint=await app.submit({requestId:'tint',text:'Change the title color.'});
  assert.equal(tint.result.presentationOnly,true);
  assert.equal(calls.at(-1).options.reasoningEffort,'low');
  app.action({method:'discard',session:app.view().kernel.session});
  const feedback=await app.submit({requestId:'edit',text:change});
  app.action({method:'discard',session:app.view().kernel.session});
  assert.equal(feedback.status,'note');
  assert.equal(calls.length,9);
  assert.deepEqual(calls.at(-1).data.sources.map(s=>s.text),[text,change]);
  assert.doesNotMatch(JSON.stringify([calls.slice(4),app.view(),question,tint,feedback]),/compact counter|"brief"/);
  assert.equal(app.turns()[0].result.brief,brief);
});

test('a replacement card supersedes the first one without inheriting its brief, even when the next card uses the old protocol',async t=>{
  const {open,calls}=studio(t,response,{decisions:[extra]},candidate(answer),independent,html);
  const app=open();
  const before=await app.submit({requestId:'one',text});
  const after=await app.submit({requestId:'two',text});
  const submit=({requestId,result})=>app.submit({requestId:'choose',intakeRequestId:requestId,intakeHash:result.intake.hash,
    answers:[{questionId:'q0',text:answer}]});
  await assert.rejects(submit(before),{code:'STALE_CARD'});
  const result=await submit(after);
  assert.equal(before.result.brief,brief);
  assert.doesNotMatch(JSON.stringify([after,result,calls.slice(1)]),/compact counter|"brief"/);
});

test('a positional reply carries only the referenced visible choice into authoring and verification',async t=>{
  for(const [reply,position] of [['选第二项，仍保留数量上限。',1],['Use option B.',1],['按推荐。',0]]) {
    const options=['A private entry','The entire team'];
    const s=simulation(t,candidate(reply),independent);
    const result=await s.run({resume:{brief,decisions:[{...first,options}],answer:reply,replies:[reply]}});
    const [author,verifier]=s.calls;
    assert.equal(author.data.decisions[0].answer,reply);
    assert.equal(author.data.decisions[0].options[position],options[position]);
    assert.equal(verifier.data.sources[1].options[position],options[position]);
    assert.equal(verifier.data.sources.at(-1).text,reply);
    assert.deepEqual(result.contract.sources.map(s=>s.text),[text,reply]);
    assert.ok(!JSON.stringify([author.data,verifier.data,result.verification]).includes(options[1-position]));
  }
});

test('a failed draft never attributes a generated assumption to the user, including inside an otherwise exact quote',async t=>{
  const c=candidate();
  c.sources[0].text+=' '+brief;
  const s=simulation(t,{brief,decisions:[]},c,c);
  await assert.rejects(s.run(),e=>e.code==='CONTRACT_INVALID' && e.failure.path==='sources[0].text');
  assert.deepEqual(s.stages(),['intake','contract','contract']);
});

test('a whole multi-question answer never assigns the same positional reference to every question',async t=>{
  const combined='第一问选第二项。上限另定为十。';
  const s=simulation(t,{brief,decisions:[first,extra]},candidate(combined),independent);
  const result=await s.run({answer:()=>combined});
  assert.deepEqual(result.verification.sources.map(s=>s.text),[text,first.text,extra.text,combined]);
  assert.doesNotMatch(JSON.stringify([s.calls[1].data,s.calls[2].data]),/No limit|whole team/);
});

test('a blocked turn keeps its draft in the transcript without adopting it or presenting the draft as a gap',async t=>{
  const contract=candidate();
  contract.gaps=[{sources:['request'],text:brief}];
  const {open,calls}=studio(t,{brief,decisions:[]},contract);
  const app=open();
  const turn=await app.submit({requestId:'blocked',text});
  assert.equal(turn.status,'blocked');
  assert.equal(turn.result.brief,brief);
  assert.deepEqual(turn.result.unimplemented,{quotes:[],unlocated:1});
  assert.equal(app.view().kernel.current,undefined);
  assert.equal(calls.length,2);
});

test('passing a whole earlier turn into feedback cannot reintroduce its private brief, alternatives or checks',async t=>{
  const previous={contract:candidate(answer),extern:{},brief,decisions:[first],verification:independent};
  const s=simulation(t,{feedback:'answer',reply:'Ten.'});
  const result=await s.run({text:'What is the limit?',previous,conversation:true});
  const { strategyDecision, ...resultRest } = result;
  assert.equal(strategyDecision?.shape,'direct');
  assert.deepEqual(resultRest,{reply:'Ten.'});
  assert.deepEqual(s.calls[0].data.previous,{contract:previous.contract,extern:{}});
  assert.equal(previous.brief,brief);
});
