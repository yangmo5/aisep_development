// Verify saved files only, without access to a running Studio or a model provider.
import fs from 'node:fs';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
const f=n=>new URL(n,import.meta.url),read=n=>fs.readFileSync(f(n),'utf8'),json=name=>JSON.parse(read(name+'.json'));
const sha=s=>createHash('sha256').update(s).digest('hex');
const inputs={short:read('short.txt'),full:read('full.md')};
assert.equal(inputs.short.length,87);assert.equal(inputs.full.length,2920);
assert.equal(inputs.short,'需求名称：'+inputs.full.match(/《(.+?)》/)[1]+'\n\n背景：'+inputs.full.split('### 1.1 背景\n')[1].split('\n')[0]);
assert.deepEqual([...inputs.full.matchAll(/\*\*F(\d+) /gu)].map(m=>+m[1]),Array.from({length:17},(_,n)=>n+1));
assert.equal(inputs.full.split('## 7. 验收标准')[1].split('---')[0].match(/^\d+\. /gm).length,9);
const totals={attempts:0,input:0,output:0,total:0};
for(const [label,input] of Object.entries(inputs)){
 const row=json(label),t=json(label+'-trace');
 assert.equal(sha(input),row.sha);assert.equal(row.sha,t.sha);assert.equal(row.checksSha,sha(read('checks.md')));assert.equal(row.request.text,input);
 assert.equal(row.id,t.id);assert.equal(row.http,200);assert.equal(row.workflow,'workflow-v3');assert.equal(row.request.quickPrototype,true);assert.equal(row.request.materials,0);assert.equal(row.request.images,0);
 const uri=`/api/projects/${row.id}/requirement-space/`;assert.deepEqual(row.posts,['/api/projects',uri+'conversation',...(label==='short'?[uri+'trials']:[])]);assert.equal(row.engineeringRuns,0);assert.deepEqual(row.errors,[]);assert.ok(!row.cut);
 const ledger=read(label+'-usage.jsonl').trim().split(/\r?\n/).map(JSON.parse),ends=ledger.filter(e=>e.type==='model_call_end');
 assert.equal(row.calls,label==='short'?18:8);assert.equal(ends.length,row.calls);assert.equal(ledger.length,ends.length*2);assert.equal(t.modelAttempts,ends.length);
 assert.equal(t.errorCount,0);assert.equal(t.usage.unknown,0);assert.deepEqual(t.models,['deepseek-official/deepseek-flash/high']);
 assert.equal(t.usage.total,row.accountedTokens);assert.equal(t.usage.input+t.usage.output,t.usage.total);
 totals.attempts+=row.calls;
 for(const key of ['input','output','total']){const n=ends.reduce((s,r)=>s+r[key],0);assert.equal(n,t.usage[key]);totals[key]+=n;}
 assert.equal(t.obligations.length,label==='short'?8:48);assert.ok(t.obligations.every(x=>input.includes(x.sourceQuote)));
 if(label==='short'){
  assert.equal(row.status,'prototype');assert.equal(row.trialHttp,200);assert.equal(row.responseMs,386206);assert.equal(row.questions.length,0);
  assert.equal(row.trial.commands.length,6);assert.equal(row.trial.queries.length,3);assert.equal(t.gaps.length,5);assert.ok(t.gaps.every(g=>g.required===false));
 }else{
  assert.equal(row.status,'intake-clarification');assert.equal(row.trial.error,'TRIAL_SPACE_MISSING');assert.equal(row.responseMs,215888);assert.equal(row.questions.length,1);assert.match(t.visibleQuestions[0].text,/管理员.*删除.*日志/);assert.equal(t.gaps.filter(g=>g.required).length,1);
 }
}
assert.deepEqual(totals,{attempts:26,input:236002,output:127896,total:363898});
const a=json('trial'),b=json('members'),c=json('list'),v=json('views'),samples=json('showcase');assert.equal(samples.length,2);
for(const s of samples){assert.equal(s.id,json(s.label).id);assert.equal(new URL(s.url).searchParams.get('project'),s.id);assert.equal(new URL(s.url).port,'4340')}
for(const x of [a,c]){assert.ok(x.completed&&x.workingUnchanged);assert.deepEqual([...x.errors,...x.unexpected],[]);assert.equal(x.modelAttempts,0);assert.equal(x.engineeringRuns,0);assert.equal(x.working.hash,b.working.hash);}
const get=s=>a.steps.find(x=>x.name===s);assert.equal(a.mode,'role');assert.equal(a.personaCount,0);
for(const s of ['register A','sign in A','publish topic','disable member','enable member','mark topic removed'])assert.equal(get(s).status,'allowed');
for(const s of ['register B using the same member role','try to reply from available member identity']){assert.equal(get(s).status,'denied');assert.equal(get(s).changed,false);}
assert.equal(get('visitor sees topic').rows[0].messageId,'T01');assert.equal(get('admin sees removed record').rows[0].removed,true);assert.deepEqual(get('after refresh').rows,[]);
assert.equal(b.steps.length,7);assert.ok(b.steps.every(s=>s.status==='allowed'));assert.equal(b.beforeDelete.length,2);assert.deepEqual(b.afterDelete,[['R01','T01','member-b']]);
assert.deepEqual(b.probes.filter(x=>!x.meetsFullRequirement).map(x=>x.name),['nested reply','title 101','body 2001','reply 1001']);
assert.deepEqual(c.firstPage,Array.from({length:21},(_,i)=>'M'+String(i+1).padStart(2,'0')));assert.deepEqual(c.bodySearch,['M07']);assert.deepEqual(c.titleSearch,['M19']);assert.deepEqual(c.noHit,[]);
assert.equal(v.views.length,4);assert.ok(v.ok);assert.deepEqual([...v.errors,...v.unexpected,...v.queries],[]);
for(const row of v.views){assert.equal(row.card,row.label==='short'?0:1);assert.equal(row.selected,0);assert.ok(fs.statSync(f(`studio-${row.label}-${row.width}.png`)).size>0);}
console.log('Verified paired first turns, including reproduced failures.',totals,'Views',v.views.length);

