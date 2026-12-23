import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compileSemanticDraft, runSemanticExperiment } from '../gen/semantic-draft.mjs';
import { tempFile } from './database.mjs';
import { strictDenial, winner } from './semantic-check.mjs';
import { mapping, draft, request } from './semantic-experiment.mjs';
import { archivedDraft, examples, plans, liveAsk } from './semantic-live.mjs';

test('standard rules require two clear points at and beyond deuce, with either side eligible to start',()=>{
  assert.equal(examples.score.text,'我想做个自己用的乒乓球记分牌，左右两边都能一键加一分，能把比分清零重新开始。');
  assert.equal(examples.score.answer,'按 11 分制，10 平后必须领先 2 分才获胜。决出胜者后停止双方加分，清零即可重新开始。');
  for (const [seq,expected] of plans) {
    let l=0,r=0;
    for (const [i,side] of [...seq].entries()) {
      if (side==='L') l++; else if (side==='R') r++; else assert.fail(side);
      const done=Math.max(l,r)>=11 && Math.abs(l-r)>=2;
      assert.equal(done,i===seq.length-1,`${seq} ${l}:${r}`);
    }
    assert.deepEqual([l,r],expected);
  }
  for (const [l,r] of [[11,0],[0,11],[11,9],[9,11],[12,10],[10,12],[14,12],[12,14]]) {
    assert.ok(plans.some(([seq,end])=>end[0]===l && end[1]===r && seq[0]===(l>r?'L':'R')));
  }
});

test('a shared live cap includes retries, survives restart and refuses a ninth request before dispatch',async t=>{
  const dir=dirname(tempFile(t));
  let calls=0;
  for (const name of ['score','list']) {
    const ask=liveAsk(dir,name,async()=>++calls);
    for(let i=0;i<4;i++) await ask('semanticMap','',{},i%2);
  }
  await assert.rejects(liveAsk(dir,'score',async()=>++calls)('semanticDraft','',{}),{code:'LIVE_LIMIT'});
  assert.equal(calls,8);
});

test('the prose and mapping prompts distinguish first writes from repeated edits before asking for machine syntax',async()=>{
  const calls=[];
  const result=await runSemanticExperiment({...request,ask:async (stage,prompt,data)=>{
    calls.push({stage,prompt,data});
    return JSON.stringify(stage==='semanticDraft'?{rules:draft}:mapping());
  }});
  assert.ok(result.ok);
  assert.deepEqual(calls.map(c=>c.stage),['semanticDraft','semanticMap']);
  assert.match(calls[0].prompt,/首次/);
  assert.match(calls[0].prompt,/读取/);
  assert.doesNotMatch(calls[0].prompt,/rdl-k|row\.|target|input\./u);
  assert.match(calls[1].prompt,/不存在/);
  assert.match(calls[1].prompt,/读取/);
});

test('standard result is undecided at 11:10 and 13:12, even though the custom variant would stop',async()=>{
  for(const [left,right,want] of [[0,0,null],[10,0,null],[11,9,'L'],[10,11,null],[11,10,null],[12,10,'L'],[12,13,null],[12,14,'R']]) {
    assert.equal(winner(left,right),want);
  }
});

test('independent checking refuses a false success or a changed denial state, even if the model asks for it',async()=>{
  const outcome={status:'denied',code:'GUARD',ruleId:'act'};
  assert.doesNotThrow(()=>strictDenial(outcome,'GUARD','act','same','same'));
  assert.throws(()=>strictDenial({...outcome,code:'TYPE'},'GUARD','act','same','same'));
  assert.throws(()=>strictDenial({...outcome,status:'ok'},'GUARD','act','same','same'));
  assert.throws(()=>strictDenial(outcome,'GUARD','act','before','after'));
});

test('only a declared bare enum token in an assignment is a literal, never a condition or an undeclared value',async()=>{
  const raw=mapping();
  raw.objects.读数.fields.mode={type:'enum',required:true,values:['idle','busy','now']};
  raw.rules.r1.set.mode='idle';
  const accepted=compileSemanticDraft(draft,raw,request);
  assert.equal(accepted.ok,true,JSON.stringify(accepted.diagnostic));
  assert.equal(accepted.contract.commands[0].effects[0].set.mode,'idle');
  assert.deepEqual(accepted.trace[0].enumLiterals,['mode']);
  raw.rules.r1.set.mode='nonexistent';
  assert.equal(compileSemanticDraft(draft,raw,request).diagnostic.category,'expressions');
  raw.rules.r1.set.mode='now';
  assert.equal(compileSemanticDraft(draft,raw,request).ok,false);
  raw.rules.r1.set.mode='idle';
  raw.rules.r1.when=['idle'];
  assert.equal(compileSemanticDraft(draft,raw,request).diagnostic.category,'expressions');
});

test('an empty role array is never filled in or removed, including for a domain with only one legitimate role',async()=>{
  const raw=mapping();
  raw.scenarios.start.steps[2].actor={id:'nobody',roles:[]};
  const result=compileSemanticDraft(draft,raw,request);
  assert.equal(result.ok,false);
  assert.equal(result.diagnostic.category,'permissions');
  assert.match(result.diagnostic.suggestion,/非空/);
  assert.equal(raw.scenarios.start.steps.length,5);
  assert.deepEqual(raw.scenarios.start.steps[2].actor.roles,[]);
});

test('an explicit single pass keeps the failed mapping and never borrows the other task’s request budget',async()=>{
  let calls=0;
  const bad=mapping(); bad.rules.r1.when=['input.value >= 0'];
  const result=await runSemanticExperiment({...request,allowRevision:false,ask:async stage=>{
    calls++;
    return JSON.stringify(stage==='semanticDraft'?{rules:draft}:bad);
  }});
  assert.equal(calls,2);
  assert.equal(result.ok,false);
  assert.equal(result.diagnostic.code,'REPLAY_FAILED');
});

test('only a metered live draft with identical user sources may be reused as the input of a new mapping run',async t=>{
  const dir=dirname(tempFile(t));
  mkdirSync(join(dir,'raw'));
  const value=JSON.stringify({rules:draft});
  writeFileSync(join(dir,'request.json'),JSON.stringify(request));
  writeFileSync(join(dir,'raw','01.txt'),value);
  writeFileSync(join(dir,'usage.jsonl'),JSON.stringify({event:'call',mode:'live',model:'deepseek-flash',stage:'semanticDraft',output:'raw/01.txt',finish:'stop'}));
  assert.equal(archivedDraft(dir,request),value);
  assert.throws(()=>archivedDraft(dir,{...request,answer:'different'}));
  writeFileSync(join(dir,'usage.jsonl'),JSON.stringify({event:'call',mode:'simulated',stage:'semanticDraft',output:'raw/01.txt',finish:'stop'}));
  assert.throws(()=>archivedDraft(dir,request));
});

test('a collection existence test does not filter the projected row; only an explicit owner scope adds that constraint',async()=>{
  const raw=mapping();
  const second={id:'other',roles:['writer']};
  raw.rules.r2.when=['rows.reading.some(r => r._createdBy === actor.id)'];
  raw.scenarios.start.steps.push(
    {actor:second,command:'add',input:{value:7},expect:{status:'ok',id:2}},
    {actor:second,query:'mine',expect:{status:'ok',rows:[{_id:2,value:7}]}},
    {actor:second,query:'mine',id:1,expect:{status:'ok',rows:[]}},
  );
  const bad=compileSemanticDraft(draft,raw,request);
  assert.equal(bad.ok,false);
  assert.equal(bad.diagnostic.code,'REPLAY_FAILED');
  assert.match(bad.diagnostic.suggestion,/逐行/);
  raw.rules.r2.scope='own';
  const result=compileSemanticDraft(draft,raw,request);
  assert.equal(result.ok,true,JSON.stringify(result.diagnostic));
  assert.deepEqual(result.contract.queries[0].where,['and',['eq',['row','_createdBy'],['actor.id']],
    ['exists','reading',['eq',['row','_createdBy'],['actor.id']]]]);
  assert.equal(result.trace[1].scope,'own');
  raw.rules.r2.scope='all';
  assert.equal(compileSemanticDraft(draft,raw,request).ok,false);
});

test('isolated replay evidence can inspect a rejected draft without mutating or accepting it',async()=>{
  const raw=mapping(); raw.rules.r1.when=['input.value >= 0'];
  let snapshot;
  const result=compileSemanticDraft(draft,raw,{...request,observeReplay(data){
    snapshot=data; data.report.passed=true; data.report.scenarios[0].steps[1].actual.id=42;
  }});
  assert.ok(snapshot?.contract);
  assert.equal(result.ok,false);
  assert.equal(result.contract,undefined);
  assert.equal(result.report.passed,false);
  assert.equal(result.diagnostic.actual.id,2);
});

test('a correction cannot discard a previously declared per-owner scope',async()=>{
  const bad=mapping(); bad.rules.r1.when=['input.value >= 0']; bad.rules.r2.scope='own';
  const replies=[{rules:draft},bad,mapping()];
  const result=await runSemanticExperiment({...request,ask:async()=>JSON.stringify(replies.shift())});
  assert.equal(result.ok,false);
  assert.equal(result.diagnostic.category,'permissions');
  assert.equal(result.diagnostic.path,'rules.r2.scope');
});

test('a separate archived-draft check dispatches only the mapping and at most one correction without evaluation input',async t=>{
  const dir=dirname(tempFile(t)), calls=[];
  const bad=mapping(); bad.rules.r1.when=['input.value >= 0'];
  const ask=liveAsk(dir,'fixed',async(stage,prompt,data,retry)=>{
    calls.push({stage,data,retry});
    return JSON.stringify(retry ? mapping() : bad);
  },2);
  const result=await runSemanticExperiment({...request,ask:(stage,...args)=>stage==='semanticDraft'?JSON.stringify({rules:draft}):ask(stage,...args)});
  assert.equal(result.ok,true);
  assert.deepEqual(calls.map(c=>[c.stage,c.retry]),[['semanticMap',0],['semanticMap',1]]);
  assert.deepEqual(calls[0].data,{...request,rules:{r1:draft[0],r2:draft[1]}});
  assert.deepEqual(calls[1].data.rules,calls[0].data.rules);
  assert.deepEqual(JSON.parse(calls[1].data.previousOutput),bad);
  assert.deepEqual(calls[1].data.failure,result.attempts[0].diagnostic);
  await assert.rejects(ask('semanticMap','',{},1),{code:'LIVE_LIMIT'});
  assert.equal(calls.length,2);
});
