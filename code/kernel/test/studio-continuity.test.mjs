import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';
import { startTrial } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

const card={decisions:[{text:'由谁提交？',options:['本人','代办人'],reason:'可直接核对。'}]};
function subject(t,queue) {
  const dir=dirname(tempFile(t)), calls=[];
  const modelClient={async chat(turns){
    calls.push(JSON.parse(turns[1].content));
    const reply=queue.shift();
    if (reply instanceof Error) throw reply;
    return {content:JSON.stringify(reply),usage:{total_tokens:8}};
  }};
  const open=()=>{
    const service=createKernelTrial(dir,{modelClient});
    t.after(()=>service.close());
    return service;
  };
  const usage=()=>readdirSync(dir,{recursive:true}).filter(f=>f.endsWith('usage.jsonl')).map(f=>
    readFileSync(join(dir,f),'utf8').trim().split('\n').map(JSON.parse));
  return {open,calls,usage,dir};
}
const offline=()=>Object.assign(new Error('offline'),{code:'network'});

test('a transport failure is billed once, preserves the prior state and permits a later explicit submission',async t=>{
  const {open,calls,usage}=subject(t,[offline(),card]);
  const app=open();
  await assert.rejects(app.submit({requestId:'first',text:'record'}),{code:'MODEL_ERROR'});
  assert.equal(calls.length,1);
  assert.equal(app.view().kernel.current,undefined);
  assert.equal(usage()[0][0].error,'MODEL_ERROR');
  assert.equal(usage()[0][1].event,'stop');
  const request={requestId:'later',text:'record'};
  const turn=await app.submit(request);
  assert.equal(turn.status,'clarification');
  assert.deepEqual(await app.submit(request),turn);
  assert.equal(calls.length,2);
  assert.equal(usage().length,2);
  assert.equal(usage().flat().filter(r=>r.event==='call' && r.tokens==null).length,1);
});

async function pending(t){
  const setup=subject(t,[card,offline()]);
  const app=setup.open();
  const filename=join(setup.dir,'kernel','working.sqlite');
  const contract=example();
  contract.entities[0].fields.push({id:'title',type:'text',default:'First entry'});
  contract.commands[0].modifies.push('item.title');
  contract.queries[0].fields.push('title');
  openKernel(contract,{filename}).close();
  startTrial(filename,{contract,html:'<html><head></head><body></body></html>'});
  function action(method,details={}) {return app.action({method,session:app.view().kernel.session,actor:`${alice.roles[0]}-1`,...details});}
  const create=()=>action('command',{id:'create',input:{qty:3}});
  assert.equal(create().id,1);
  const reference=action('select',{entity:'item',id:1});
  const {result:{clarification:c}}=await app.submit({requestId:'ask',text:'change this item',reference});
  const reply={requestId:'answer',intent:'confirm-feedback',feedbackRequestId:'ask',questionnaireHash:c.questionnaireHash,
    answers:[{questionId:'q0',text:'本人'}]};
  return {...setup,app,reference,reply,action,create};
}
test('selection quotes a projected business value instead of a timestamp, actor or revision',async t=>{
  const {reference}=await pending(t);
  assert.equal(reference.quote,'item #1 · First entry');
});
test('a persisted question can resume across a restart, while new requests cannot reuse the old session',async t=>{
  const {app,open,calls,reply,reference}=await pending(t);
  app.close();
  const restarted=open();
  await assert.rejects(restarted.submit({requestId:'stale',text:'other',reference}),{code:'STALE_BASE'});
  assert.equal(calls.length,1);
  await assert.rejects(restarted.submit(reply),{code:'MODEL_ERROR'});
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].selection,{entity:'item',id:1});
  assert.equal(calls[1].answer,'本人');
});
for(const reason of ['reset','edited']) test(`a question on a record that was ${reason} does not silently attach to the same number`,async t=>{
  const {app,open,calls,reply,action,create}=await pending(t);
  if(reason==='reset') {
    action('reset',{confirmed:true});
    assert.equal(create().id,1);
  } else assert.equal(action('command',{id:'change',input:{id:1,delta:1}}).status,'ok');
  app.close();
  await assert.rejects(open().submit(reply),{code:'STALE_REFERENCE'});
  assert.equal(calls.length,1);
});

test('a non-transport stop still blocks the next request and is not cleared by a normal read',async t=>{
  const dir=dirname(tempFile(t));
  let calls=0;
  const trial=createKernelTrial(dir,{modelClient:{async chat(){calls++;return {content:JSON.stringify(card)};}}});
  t.after(()=>trial.close());
  for (const requestId of ['one','two']) {
    await assert.rejects(trial.submit({requestId,text:'record'}),{code:'USAGE_UNKNOWN'});
    trial.view();
  }
  assert.equal(calls,1);
});
