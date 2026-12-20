// Validate saved evidence without starting Studio, contacting a provider or opening mutable showcase data.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
const f=n=>path.join(import.meta.dirname,n),read=n=>fs.readFileSync(f(n),'utf8').replace(/^\uFEFF/,''),json=n=>JSON.parse(read(n+'.json'));
const old='../2026-12-15-forum-v01/';const sha=n=>createHash('sha256').update(fs.readFileSync(f(n))).digest('hex');
const sum=(rows,k)=>rows.reduce((n,x)=>n+x[k],0);
const full=sha(old+'full.md'),short=sha(old+'short.txt');const live=[];
for(const [name,status,calls,tokens,ms,cut] of [['full','blocked',28,425049,511319,'token_limit'],['paired','blocked',3,36201,50303,'call_limit'],['paired2','intake-clarification',1,15039,39673]]){
 const t=json(name+'-trace'),r=json(name);assert.equal(r.sha,full);assert.equal(t.sha,full);assert.equal(t.checksSha,sha(old+'checks.md'));assert.equal(r.request.text,read(old+'full.md'));
 assert.equal(t.status,status);assert.equal(t.cut,cut);assert.equal(t.elapsedMs,ms);assert.equal(t.modelAttempts,calls);
 const rows=read(name+'-usage.jsonl').trim().split(/\r?\n/).map(JSON.parse),started=rows.filter(r=>r.type==='model_call_start'),done=rows.filter(r=>r.type==='model_call_end');
 assert.equal(started.length,calls);assert.equal(done.length,calls);assert.equal(t.usage.unknown,0);assert.equal(sum(done,'total'),tokens);
 for(const e of started){assert.equal(e.model,'deepseek-flash');assert.equal(e.reasoningEffort,'high');assert.equal(done.filter(d=>d.messagesHash===e.messagesHash&&d.call===e.call).length,1);}
 for(const k of ['input','output','total'])assert.equal(sum(done,k),t.usage[k]);
 assert.deepEqual(t.userActions,{start:1,answered:0,adopted:0,builds:0});assert.equal(t.visibleQuestions.length,cut?0:1);
 if(!cut){assert.equal(t.observedExtractorClauses,7);assert.equal(t.obligations.length,10);assert.match(t.visibleQuestions[0].text,/管理员.*删除.*日志/);assert.equal(r.trialHttp,404);}
 live.push(...done);
}
assert.equal(live.length,32);assert.equal(sum(live,'total'),476289);assert.equal(json(old+'full-trace').sha,full);assert.equal(json(old+'short-trace').sha,short);
const coverage=json('coverage');assert.deepEqual(coverage.counts,{passed:17,failed:1,unchecked:0});
assert.deepEqual(['scenarios','steps','deniedWithoutWrite','seeded'].map(k=>sum(coverage.entries,k)),[45,116,29,15]);
const example=coverage.entries.find(e=>e.id===json(old+'short').id);const negative=coverage.entries.find(e=>e.status==='failed');
assert.deepEqual([example.scenarios,example.steps,example.deniedWithoutWrite,example.seeded],[4,13,3,2]);
assert.equal(negative.firstFailure.step.expected,'denied');assert.equal(negative.firstFailure.step.status,'allowed');
const replay=json('replay');assert.equal(replay.outboundCalls,0);assert.ok(replay.completed);const [a,b]=replay.cases;
assert.deepEqual([a.sha,a.archiveCount,a.replayed.length,a.working.hash,a.status,a.readiness.status,a.flow,a.steps],[short,18,16,example.hash,'prototype','passed','passed',13]);
assert.deepEqual(a.omitted.map(x=>x.sequence),[16,18]);assert.equal(a.replayed.at(-1).role,'semantic.auditor');
assert.deepEqual([b.sha,b.status,b.questions,b.replayed.length],[full,'intake-clarification',1,1]);
for(const e of [a,b]){assert.deepEqual(e.errors,[]);assert.equal(e.engineeringRuns,0);}
for(const name of ['desktop1440','desktop1280','cross','review']){
 const r=json(name);assert.ok(r.completed);assert.equal(r.modelAttempts,0);assert.equal(r.engineeringRuns,0);assert.deepEqual(r.errors,[]);assert.deepEqual(r.unexpected,[]);
 if(name==='review'){
  assert.equal(r.negative.working,negative.hash);assert.ok(r.negative.unchanged&&r.negative.located&&r.review.draftRestored);
  assert.deepEqual(r.review.steps.map(s=>[s.actor,s.status,s.changed]),[[1,'allowed',true],[1,'denied',false],[2,'allowed',true]]);continue;
 }
 assert.equal(r.overflow,0);assert.ok(r.workingUnchanged);
 if(name==='cross'){assert.deepEqual(r.detail,{stale:409,missing:409,rowsAfterHide:0,noWrites:true});assert.equal(r.previousRuns,1);continue;}
 assert.equal(r.working.hash,example.hash);assert.equal(r.check.status,'passed');assert.equal(r.unfilteredOrphans,1);assert.match(r.unlinkedWarning,/1 条无法归入/);
 const responses=r.steps.filter(s=>s.action==='messages.reply');assert.deepEqual(responses.map(s=>[s.person,s.status,s.changed]),[[1,'denied',false],[2,'allowed',true]]);
 assert.ok(r.steps.some(s=>s.name==='管理员恢复成员'&&s.changed));assert.ok(r.steps.some(s=>s.name==='管理员恢复主题'&&s.changed));
 if(name==='desktop1440')assert.deepEqual(r.firstPage,Array.from({length:20},(_,i)=>'周报 '+(20-i)));
}
const list=json('showcase');assert.equal(list[0].trial.working,example.hash);assert.equal(list[1].id,json('paired2').id);
for(const entry of list){assert.equal(entry.modelCalls,0);assert.equal(entry.engineeringRuns,0);assert.equal(new URL(entry.url).port,'4341');assert.equal(new URL(entry.url).searchParams.get('project'),entry.id);}
const views=json('views');assert.ok(views.ok);assert.equal(views.views.length,4);assert.deepEqual([...views.unexpected,...views.errors,...views.queries],[]);
for(const label of ['short','full'])for(const width of [1280,1440]){
 const v=views.views.find(v=>v.width===width&&v.label===label);assert.ok(v);assert.equal(v.selected,0);assert.ok(fs.statSync(f(`studio-${label}-${width}.png`)).size>15000);
 if(label==='short'){assert.equal(v.person,'role.member#2');assert.equal(v.records,2);assert.ok(v.replyFromDetail);}else{assert.equal(v.card,1);assert.ok(v.visible);}
}
assert.match(read('tokens.log'),/Verified 39/);const log=read('regression-final.log');const count=key=>Number(log.match(new RegExp('ℹ '+key+' (\\d+)'))?.[1]);
assert.deepEqual(['tests','pass','fail','skipped','cancelled'].map(count),[866,865,0,1,0]);assert.match(log,/OS denied creating a synthetic file symlink/);
console.log('Verified archived work. 3 live attempts, 32 calls, 476289 tokens. Offline replay 16 + 1. 18 versions, 45 scenarios, 116 steps, 1 detected failure. 4 Studio views. 865 passed, 1 skipped.');
