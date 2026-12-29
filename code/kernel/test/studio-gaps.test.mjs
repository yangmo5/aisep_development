import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname,join } from 'node:path';
import { existsSync,readFileSync } from 'node:fs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { kernelReply } from '../../shared/studio/kernel-understanding.js';
import { receiptFor } from '../../shared/conversation-content.js';
import { currentCard } from '../../studio-prototype/src/kernel-client.mjs';
import { exampleExpectations } from './expectation-simulation.mjs';
import { tempFile } from './database.mjs';

const base=JSON.parse(readFileSync(new URL('fixtures/board/L0.json',import.meta.url)));
const initial=base.sources[0].text;
const notice='发布后必须向手机发送短信。';
const card={decisions:[{text:'怎样告知大家？',options:[notice,'只在页面显示最近 20 条。'],reason:'不用频繁刷新。'}]};
const page='<html><head></head><body></body></html>';
function candidate(text,gaps=[]) {
  const c=structuredClone(base);
  c.sources.push({id:'requested',text});
  c.gaps=gaps.map(text=>({text,sources:['requested']}));
  return c;
}
function setup(t,outputs) {
  const root=dirname(tempFile(t)),calls=[];
  function open(){
    const trial=createKernelTrial(root,{modelClient:{async chat(turns){
      const data=JSON.parse(turns[1].content);calls.push(data);
      const next=data.sources?exampleExpectations(data):outputs.shift();
      assert.ok(next,'unexpected call');
      return {content:typeof next==='string'?next:JSON.stringify(next),usage:{total_tokens:10}};
    }},inspect:async()=>({controls:[]})});
    t.after(()=>trial.close());return trial;
  }
  return {root,open,calls};
}
const zh=(cn,en)=>cn,en=(cn,en)=>en;
test('an unimplemented request leaves a durable, metered reply with attributed full clauses and no partial prototype',async t=>{
  const text=initial+'不要发送邮件。'+notice+'不超过 1,200.50 元。';
  const spec=candidate(text,[notice,notice,'要发送邮件','200.50 元','a made-up explanation']);
  spec.gaps.push({text:notice,sources:['public']});
  const {root,open,calls}=setup(t,[{ready:true},spec]);
  const trial=open(),request={requestId:'first',text};
  const turn=await trial.submit(request);
  assert.equal(turn.status,'blocked');
  assert.deepEqual(turn.result.unimplemented,{quotes:[notice],unlocated:4});
  assert.equal(turn.result.trialWork.calls,2);
  assert.deepEqual(turn.workSteps.map(s=>s.key),['received','intake','draft']);
  assert.equal(trial.view().kernel.current,undefined);
  assert.equal(existsSync(join(root,'kernel','working.sqlite')),false);
  assert.ok(turn.finishedAt);
  trial.close();
  const restored=open();assert.deepEqual(await restored.submit(request),turn);
  assert.deepEqual(restored.turns(),[turn]);
  assert.equal(calls.length,2);
  const reply=kernelReply(turn,restored.view().kernel,zh);
  assert.match(reply,/短信/);assert.match(reply,/未能定位|无法定位/);
  assert.doesNotMatch(reply,/要发送邮件|200.50|made-up|V1|GAPS/);
  assert.match(kernelReply(turn,restored.view().kernel,en),/couldn.t|could not|couldn’t/i);
  assert.ok(!JSON.stringify(turn).includes('made-up'));
});

test('an ungrounded gap reports uncertainty without presenting inferred text as a user requirement',async t=>{
  const {open}=setup(t,[candidate(initial,['偷偷发邮件'])]);const trial=open();
  const turn=await trial.submit({requestId:'one',text:initial});
  assert.deepEqual(turn.result.unimplemented,{quotes:[],unlocated:1});
  assert.match(kernelReply(turn,trial.view().kernel,zh),/未能定位|无法定位/);
  assert.ok(!JSON.stringify(turn).includes('偷偷发邮件'));
});

for(const existing of [false,true])test(`an unresolved ${existing?'feedback':'intake'} answer stays editable after restart and is excluded from the accepted version`,async t=>{
  const text='我希望增加通知方式。';
  const answer=card.decisions[0].options[1];
  const accepted=candidate(text+answer);
  accepted.queries[0].limit=20;
  const {open,calls}=setup(t,[...(existing?[base,page]:[]),card,candidate(text+notice,[notice]),accepted,page]);
  const trial=open();
  if(existing){
    await trial.submit({requestId:'start',text:initial});
    trial.action({method:'command',id:'post',actor:'guest-1',session:trial.view().kernel.session,input:{body:'原来的一条'}});
  }
  const ask=await trial.submit({requestId:'ask',text});
  const before=trial.view();
  const identity=existing ? {intent:'confirm-feedback',feedbackRequestId:'ask',questionnaireHash:ask.result.clarification.questionnaireHash} :
    {intent:'confirm-intake',intakeRequestId:'ask',intakeHash:ask.result.intake.hash};
  const reply={...identity,requestId:'blocked',answers:[{questionId:'q0',text:notice}]};
  const failed=await trial.submit(reply);
  assert.deepEqual(failed.result.unimplemented,{quotes:[notice],unlocated:0,...(existing&&{revision:1})});
  assert.equal(failed.result.trialWork.calls,1);
  const {kernel:{unimplemented,contextUsage:afterCtx,...visible},workingDraft}=trial.view();
  const {kernel:{contextUsage:beforeCtx,...beforeKernel},workingDraft:beforeDraft}=before;
  // contextUsage updates to meter the recorded blocked turn; all business state stays identical
  assert.ok(afterCtx && beforeCtx);
  assert.deepEqual({kernel:{...visible,unimplemented:beforeKernel.unimplemented},workingDraft},{kernel:beforeKernel,workingDraft:beforeDraft});
  assert.deepEqual(unimplemented,existing ? [{requestId:'blocked',...failed.result.unimplemented}] : []);
  assert.equal(receiptFor(ask,trial.turns()),undefined);
  assert.deepEqual(currentCard(trial.turns(),before.kernel),ask.result.intake||ask.result.clarification);
  if(existing){
    assert.match(kernelReply(failed,before.kernel,zh),/V1/);
    const read=trial.action({method:'query',session:before.kernel.session,actor:'guest-1',id:'feed',input:{}});
    assert.equal(read.rows[0].body,'原来的一条');
  } else assert.equal(ask.result.intake.confirmedByRequestId,undefined);
  trial.close();
  const resumed=open();assert.deepEqual(await resumed.submit(reply),failed);
  await assert.rejects(resumed.submit({...reply,requestId:'stale',intakeHash:'bad',questionnaireHash:'bad'}),{code:'STALE_CARD'});
  const prior=calls.length;
  const done=await resumed.submit({...identity,requestId:'corrected',answers:[{questionId:'q0',text:answer}]});
  assert.equal(calls[prior].text,text);assert.equal(calls[prior].answer,answer);
  assert.doesNotMatch(JSON.stringify(calls.slice(prior)),/短信/);
  assert.equal(done.status,existing?'note':'prototype');
  assert.equal(resumed.view().kernel.current.number,1);
  assert.equal(Boolean(resumed.view().kernel.preview),existing);
  const owner=resumed.turns().find(t=>t.requestId==='ask');
  assert.equal(receiptFor(owner,resumed.turns()).requestId,'corrected');
  assert.equal(currentCard(resumed.turns(),resumed.view().kernel),null);
  if(existing) resumed.action({method:'discard',session:resumed.view().kernel.session});
  await assert.rejects(resumed.submit({...reply,requestId:'after'}),{code:'STALE_CARD'});
});


test('the cited sentence keeps the condition before a comma and uses the exact contributing answer, even if sources were split',async t=>{
  const condition='仅在交接完成后，'+notice;
  const text=initial+condition+'现在不用做其他功能。';
  const c=candidate(text,[notice]);
  c.sources.push({id:'part',text:condition});
  c.gaps[0].sources=['part'];
  const {open}=setup(t,[c]);
  const turn=await open().submit({requestId:'conditional',text});
  assert.deepEqual(turn.result.unimplemented,{quotes:[condition],unlocated:0});
});

test('a clause that matches multiple conditions is never attributed to just the first occurrence',async t=>{
  const text=initial+'仅在退回后，'+notice+'撤销时不要这样做，'+notice;
  const {open}=setup(t,[candidate(text,[notice])]);
  const turn=await open().submit({requestId:'multiple',text});
  assert.deepEqual(turn.result.unimplemented,{quotes:[],unlocated:1});
});
