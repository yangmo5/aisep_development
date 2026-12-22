import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';
import { createApp } from '../../agent-v1/server/index.mjs';
import { phaseLabel, studioReply, turnSummary } from '../../agent-v1/ui/shared/conversation-content.js';
import { publicInput } from '../gen/expectation.mjs';
import { exampleExpectations } from './expectation-simulation.mjs';
import { tempFile } from './database.mjs';

const question={decisions:[{text:'哪些人可以登记？',options:['本人','工作人员'],reason:'便于核对。'}]};
const spec=JSON.parse(readFileSync(new URL('fixtures/board/L0.json',import.meta.url)));
const answer=value=>({content:typeof value==='string'?value:JSON.stringify(value),usage:{total_tokens:20}});
const request='turn.progress';
const keys=steps=>steps.map(s=>s.key);

test('kernel progress over HTTP is bound to one running request and never returns conversation text',async t=>{
  const started=Promise.withResolvers(), finish=Promise.withResolvers();
  const dataRoot=dirname(tempFile(t));
  const app=createApp({dataRoot,engine:'v2',loadEnv:false,newTrialBackend:'kernel',port:0,
    modelClient:{async chat(){started.resolve();await finish.promise;return answer(question);}}});
  await app.listen();
  t.after(()=>{finish.resolve();return app.close();});
  const post=(path,body)=>fetch(app.baseUrl+path,{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}}).then(r=>r.json());
  const {project}=await post('/api/projects',{title:'progress'});
  const path=`/api/projects/${project.id}/requirement-space/conversation`;
  const progress=id=>fetch(app.baseUrl+path+'?progress='+id).then(r=>r.json());
  const pending=post(path,{requestId:request,text:'Never include raw text in progress.'});
  try {
    await started.promise;
    const live=await progress(request);
    assert.equal(live.running,true);
    assert.deepEqual(Object.keys(live).sort(),['running','steps']);
    assert.deepEqual(keys(live.steps),['received','intake']);
    for (const step of live.steps) {
      assert.deepEqual(Object.keys(step).sort(),['at','key']);
      assert.ok(Number.isFinite(Date.parse(step.at)));
    }
    assert.deepEqual(await progress('different'),{running:false});
  } finally {finish.resolve();await pending;}
  const {turn}=await pending;
  assert.deepEqual(keys(turn.workSteps),['received','intake']);
  assert.deepEqual(await progress(request),{running:false});
  assert.deepEqual((await (await fetch(app.baseUrl+path)).json()).turns[0].workSteps,turn.workSteps);
});

test('a completed trial shows only actual stages, including corrections, recorded independently of locale',async t=>{
  const dir=dirname(tempFile(t)),seen=[];
  const replies=[answer('{'),answer(spec),answer(exampleExpectations(publicInput(spec,spec.sources))),answer('<html><head></head><body></body></html>')];
  let app;
  const stage=()=>app.progress(request).steps.at(-1).key;
  app=createKernelTrial(dir,{modelClient:{async chat(){seen.push(stage());return replies.shift();}},
    inspect:async()=>{seen.push(stage());return {controls:[]};}});
  t.after(()=>app.close());
  const turn=await app.submit({requestId:request,text:spec.sources[0].text});
  assert.deepEqual(turn.result.trialWork,{mode:'simulated',calls:4,retries:1,knownTokens:80,unknown:0});
  assert.deepEqual(seen,['intake','reviseRules','independent','drawing','inspectView']);
  assert.deepEqual(keys(turn.workSteps),['received',...seen,'install']);
  assert.deepEqual(app.progress(request),{running:false});
  const restored=createKernelTrial(dir);
  t.after(()=>restored.close());
  assert.deepEqual(restored.turns()[0].workSteps,turn.workSteps);
  for(const locale of ['zh-CN','en']) {
    const lines=turnSummary(turn,locale);
    assert.ok(lines.some(line=>line.includes('80 tokens')));
    assert.ok(lines.some(line=>line.includes('1/1')));
    for(const key of seen) assert.notEqual(phaseLabel(key,locale),phaseLabel('received',locale));
    assert.ok(!lines.join(' ').includes('undefined'));
  }
});

test('a failed request clears active progress without publishing a draft or retaining a live timer',async t=>{
  const service=createKernelTrial(dirname(tempFile(t)),{modelClient:{async chat(){throw new Error('offline');}}});
  t.after(()=>service.close());
  await assert.rejects(service.submit({requestId:request,text:'new item'}),{code:'MODEL_ERROR'});
  assert.deepEqual(service.progress(request),{running:false});
  assert.deepEqual(service.turns(),[]);
});

test('a cold intake sees only the request, and a ready decision adds one metered drafting step without inventing a confirmation',async t=>{
  const dir=dirname(tempFile(t));
  const text=spec.sources[0].text;
  const calls=[];
  const replies=[answer({ready:true,evidence:[text,'invented condition',text],answer:'invented user acceptance'}),answer(spec),
    answer(exampleExpectations(publicInput(spec,spec.sources))),answer('<html><head></head><body></body></html>')];
  const app=createKernelTrial(dir,{modelClient:{async chat(turns){
    calls.push({instruction:turns[0].content,input:JSON.parse(turns[1].content),phase:app.progress(request).steps.at(-1).key});
    return replies.shift();
  }},inspect:async()=>({controls:[]})});
  t.after(()=>app.close());
  const turn=await app.submit({requestId:request,text});
  assert.equal(calls.length,4);
  assert.deepEqual(calls.map(c=>c.phase),['intake','draft','independent','drawing']);
  assert.deepEqual(calls[0].input,{text});
  assert.doesNotMatch(calls[0].instruction,/rdl-k|schema|借阅|\.effects|impl|modifies/i);
  assert.deepEqual(calls[1].input,{text,evidence:[text]});
  assert.match(calls[1].instruction,/rdl-k/);
  assert.deepEqual(calls[2].input.sources,[{id:'s1',text}]);
  assert.equal(turn.result.trialWork.calls,4);
  assert.equal(turn.result.trialWork.retries,0);
  assert.equal(turn.result.trialWork.knownTokens,80);
  assert.equal(app.view().kernel.current.number,1);
  assert.equal(app.turns().length,1);
  assert.equal(calls.length,4);
});


test('a work receipt distinguishes a failed check, a refusal difference and a strict pass in both languages',()=>{
  const result={trialWork:{mode:'simulated',calls:4,knownTokens:80,retries:1}};
  for (const locale of ['zh-CN','en']) {
    const zh=locale==='zh-CN';
    const summary=(verification,presentationOnly=false)=>turnSummary({result:{...result,verification,presentationOnly}},locale).join(' ');
    const ok={aligned:true,passed:2,total:2,disagreements:[]};
    const pass=zh?/独立检查全部通过/:/All independent checks passed/;
    const warning=zh?/规则未对齐/:/Unresolved rules/;
    const reason=zh?/拒绝原因.*差异/:/rejection reasons differ/i;
    const partial={...ok,aligned:false,passed:0};
    for(const v of [partial,{...ok,passed:1},{...ok,disagreements:[{}]}]) {
      assert.match(summary(v),warning);
      assert.doesNotMatch(summary(v),/独立检查通过|independent scenarios passed|全部通过/i);
    }
    assert.match(summary(partial),/0\/2/);
    assert.match(studioReply({status:'prototype',result:{...result,verification:partial}},locale),zh?/未对齐/:/unresolved/i);
    for(const v of [{...ok,strictAligned:false},{...ok,denialDifferences:[{}]}]) {
      assert.match(summary(v),reason);
      assert.doesNotMatch(summary(v),pass);
    }
    assert.match(summary(ok),pass);
    assert.match(summary(ok),/2\/2/);
    assert.match(summary(ok,true),zh?/沿用/:/reused/i);
    for (const check of [summary(ok,true),summary({aligned:true,total:0,passed:0}),summary({aligned:true}),summary(undefined)]) {
      assert.doesNotMatch(check,/0\/0|undefined|独立检查通过|全部通过|checks passed/i);
      assert.match(check,/80 tokens/);
    }
  }
});
