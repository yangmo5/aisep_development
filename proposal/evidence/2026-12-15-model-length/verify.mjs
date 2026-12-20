// Only read saved evidence. Never open a model client, run a generated snippet or start a service.
import {readFileSync} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const root=import.meta.dirname, name=n=>path.join(root,n), bytes=n=>readFileSync(name(n));
const read=n=>JSON.parse(bytes(n).toString('utf8').replace(/^\uFEFF/,''));
const hash=x=>createHash('sha256').update(x).digest('hex');
const all=[], receipts=new Set();
const timeline=[],intake=[];
const selection={provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'high'};
function entry(group,key,id,script,studio=false){
 const r=read(id+(studio?'.json':'/generation.json'));
 const prompt=bytes(id+(studio?'-request.json':'/request.json')), c=bytes(id+(studio?'-response.txt':'/response.txt'));
 assert.deepEqual(r.selection,selection);assert.equal(r.responseModel,selection.model);assert.equal(r.httpStatus,200);
 assert.equal(r.transportRequests,1);assert.equal(r.builds,0);assert.equal(r.humanApprovals,0);
 assert.equal(hash(prompt),r.bodyHash);assert.equal(hash(c),r.contentHash);assert.equal(c.length,r.contentBytes);
 assert.ok(r.requestId&&!receipts.has(r.requestId));receipts.add(r.requestId);
 assert.equal(hash(bytes(script)),r.scriptHash);assert.equal(c.toString('utf8').length,r.chars);
 const body=JSON.parse(prompt);assert.equal(body.model,selection.model);assert.equal(body.reasoning_effort,'high');
 assert.deepEqual(body.response_format,{type:'json_object'});assert.equal(body.stream,false);
 assert.equal(body.max_tokens,r.maxTokens??undefined);assert.ok(!Object.hasOwn(body,'max_tokens')||Number.isInteger(body.max_tokens));
 assert.deepEqual(body.messages.map(m=>Object.keys(m)),[['role','content'],['role','content']]);
 const u=r.usage;assert.equal(u.prompt_tokens+u.completion_tokens,u.total_tokens);
 assert.equal(u.prompt_cache_hit_tokens+u.prompt_cache_miss_tokens,u.prompt_tokens);
 const reasoning=u.completion_tokens_details.reasoning_tokens;assert.ok(reasoning>=0&&reasoning<=u.completion_tokens);
 const row={group,key,id,cap:r.maxTokens,input:u.prompt_tokens,cached:u.prompt_cache_hit_tokens,output:u.completion_tokens,reasoning,
  otherOutput:u.completion_tokens-reasoning,chars:r.chars,bytes:c.length,total:u.total_tokens,ms:r.elapsedMs,finish:r.finishReason};all.push(row);
 return {row,r,body,content:c.toString('utf8')};
}
const old=read('../2026-12-15-effects/fragments/flash-high/request.json');
const strip=' Limit html and css to 12288 characters each, js to 32768.';
const meaning='For markers, track identifies the recording, at is the position in seconds from the start of that recording, and duration is the full length in seconds of that recording. A marker represents a point in time.';
for(const id of ['r1/control','r2/control','r1/default','r2/default','r1/relaxed','r2/relaxed','semantics/s1','semantics/s2']){
 const sem=id.startsWith('semantics/');const key=sem?'semantics':id.split('/')[1];
 const {row,r,body,content}=entry('timeline',key,id,sem?'semantics-live.mjs':'timeline-live.mjs');timeline.push(row);
 const expected=structuredClone(old);
 if(key!=='control')delete expected.max_tokens;
 if(sem||key==='relaxed')expected.messages[0].content=expected.messages[0].content.replace(strip,'');
 if(sem)expected.messages[0].content+='\n'+meaning;
 assert.deepEqual(body,expected);assert.equal(r.requestTimeoutMs,270000);assert.equal(r.workflowTimeoutMs,300000);assert.equal(r.toolCalls,0);
 assert.equal(r.finishReason,key==='control'?'length':'stop');
 if(key==='control'){assert.equal(content,'');assert.equal(row.reasoning,12000);}
 else{const o=JSON.parse(content);row.lengths=[o.html.length,o.css.length,o.js.length];assert.ok(o.html.length<=12288&&o.css.length<=12288&&o.js.length<=32768);}
 const code=id.replace('/','-');const desktop=read('desktop/'+code+'.json');assert.equal(desktop.contentHash,r.contentHash);assert.equal(desktop.hostHash,r.hostHash);
 assert.equal(desktop.scriptHash,hash(bytes('desktop.mjs')));assert.equal(desktop.fixtureHash,hash(bytes('fixture.mjs')));
 assert.deepEqual(desktop.validation,r.validation);assert.equal(desktop.modelCalls,0);assert.equal(desktop.builds,0);
 assert.deepEqual(desktop.runs.map(t=>[t.width,t.height]),[[1440,900],[1280,800]]);
 for(const t of desktop.runs){
  assert.deepEqual(t.externalRequests,[]);assert.deepEqual(t.errors,[]);
  if(!t.mount.ok){assert.ok(t.fallbackWorking);assert.deepEqual(t.effects.writes,[]);assert.deepEqual(t.effects.plays,[]);continue;}
  assert.equal(t.sandbox,'allow-scripts');assert.ok(t.draftRetained&&t.reloaded);assert.equal(t.empty.buttons,0);
  assert.equal(t.queries,1);assert.equal(t.played.length,2);assert.deepEqual(t.cleanup,{active:0,revoked:2,cleared:true,writes:[]});
  for(const [i,x] of t.played.entries()){
    const track=['a','b'][i];assert.equal(x.track,track);assert.equal(x.sourceHash,desktop.media[track]);
    assert.ok(Math.abs(x.start-[0.5,1.25][i])<0.03);assert.equal(x.duration,2);
  }
  assert.ok(t.played[0].time>0.61&&t.played[1].ended&&t.played[1].endTime===2);
  const ok=[...t.positions,t.moved].every((p,i)=>Math.abs(p.center-[0.25,0.625,0.4375][i])<0.005);
  assert.equal(ok,t.core);assert.equal(ok,id==='semantics/s1');
  if(!ok)assert.ok(t.positions.every(p=>!p.startMatches&&!p.centerMatches));
 }
 Object.assign(row,{validated:r.validation.ok,mount:desktop.runs.every(t=>t.mount.ok),play:desktop.runs.every(t=>t.playbackOK),core:desktop.runs.every(t=>t.core),error:r.validation.error?.code??desktop.runs[0].mount.error?.code??null});
 if(sem){const copy=read('host-copy/'+code+'.json');assert.equal(copy.originalHostHash,r.hostHash);assert.equal(copy.contentHash,r.contentHash);
   assert.equal(copy.scriptHash,hash(bytes('host-copy.mjs')));assert.ok(copy.diagnosticOnly&&copy.runs.length===2&&copy.runs.every(t=>t.core&&t.objectText===(id==='semantics/s2')));}
}
assert.deepEqual(['validated','mount','play','core'].map(k=>timeline.filter(r=>r[k]).length),[5,4,4,1]);
const arms=['control','default'];const bodies=new Map();const cases=read('../2026-12-15-probes/cases.json');
for(const batch of ['studio','q2','q3'])for(const key of (batch==='studio'?'DMQ':'Q'))for(const arm of arms){
 const id=batch+'/'+arm+'-'+key;const {row,r,body,content}=entry('studio',key,id,batch==='studio'?'studio-live.mjs':'price-live.mjs',true);intake.push(row);
 assert.deepEqual(r.errors,[]);assert.equal(r.workflow,'workflow-v3');assert.equal(r.gate,'advisory');assert.equal(r.requestTimeoutMs,75000);
 assert.equal(r.finishReason,'stop');assert.equal(r.input,cases[key]);assert.equal(body.messages[1].content,r.input);
 assert.equal(r.maxTokens,arm==='control'?4096:null);delete body.max_tokens;
 assert.equal(r.commonHash,hash(JSON.stringify(body)));assert.equal(r.commonHash,bodies.get(key)??r.commonHash);bodies.set(key,r.commonHash);
 Object.assign(row,{arm,status:r.status,blocked:r.blocked,responseMs:r.responseMs});
 const base=batch==='studio'?'':batch+'/';
 if(r.status==='prototype'){
  const check=read(base+'check-'+arm+'/check-'+key+'.json');assert.equal(check.id,r.id);assert.equal(check.calls,0);assert.equal(check.flow,'passed');
  row.strict=Boolean(check.ok);row.functional=row.strict;
  if(!row.strict){assert.equal(id,'studio/control-Q');assert.ok(check.errors[0].includes('价格（元）'));
   const follow=read('diagnostic/q.json');assert.equal(follow.id,r.id);assert.equal(follow.modelCalls,0);assert.equal(follow.builds,0);
   for(const file of follow.checks){const payload=bytes('diagnostic/'+file.name);assert.equal(hash(payload),file.sha256);
    assert.equal(payload.toString('utf8'),'\uFEFF作品名,价格（元）\r\n青釉杯,36.50\r\n'+(file.filter?'':'"碗,""春""",0.05\r\n'));}
   row.functional=true;
  }else{assert.equal(check.builds,0);assert.deepEqual(check.errors,[]);}
 }else{
  assert.equal(r.status,'blocked');assert.equal(r.blocked,1);assert.equal(key,'Q');assert.equal(JSON.parse(content).fields[1].min,0.01);
  const diag=read(base+'q-diagnosis.json');assert.equal(diag.modelCalls,0);assert.equal(diag.original.route,'full');
  assert.equal(diag.withoutBound.route,'collection');assert.equal(diag.explicitBound.route,'collection');
 }
}
for(const arm of arms)assert.deepEqual(['functional','strict','blocked'].map(k=>intake.filter(r=>r.arm===arm&&r[k]).length),[4,arm==='control'?3:4,1]);
const agg=rows=>({count:rows.length,...Object.fromEntries(['input','cached','output','reasoning','otherOutput','total','ms'].map(k=>[k,rows.reduce((n,r)=>n+r[k],0)]))});
const report={timeline:agg(timeline),studio:agg(intake),control:agg(intake.filter(r=>r.arm==='control')),omitted:agg(intake.filter(r=>r.arm==='default'))};
assert.equal(report.timeline.total,155085);assert.equal(report.studio.total,10056);
{
 const baseline=read('forum/baseline.json');const {row,r,body}=entry('forum','schema','forum','forum-live.mjs');
 assert.equal(baseline.sequence,28);assert.equal(baseline.maxTokens,32000);assert.equal(baseline.chars,0);assert.equal(baseline.finishReason,'length');
 assert.equal(hash(JSON.stringify(body.messages)),baseline.messagesHash);assert.equal(body.max_tokens,undefined);
 assert.equal(body.temperature,0.1);assert.equal(r.requestTimeoutMs,baseline.requestTimeoutMs);
 const payload=JSON.parse(body.messages[1].content);assert.equal(payload.evidence.sources[0].text,bytes('../2026-12-15-forum-v01/full.md').toString('utf8'));
 const prior=bytes('../2026-12-15-interaction/full-usage.jsonl').toString('utf8').trim().split(/\r?\n/).map(JSON.parse).find(x=>x.type==='model_call_end'&&x.call===28);
 assert.equal(prior.messagesHash,baseline.messagesHash);assert.equal(prior.total,baseline.usage.total_tokens);
 assert.equal(r.withinResponseLimits,r.reasoningChars<=r.limits.maxReasoningChars&&r.chars<=r.limits.maxResponseChars);
 Object.assign(row,{reasoningChars:r.reasoningChars,withinLimits:r.withinResponseLimits,usable:r.usable,error:r.validationError?.code??null});report.forum=agg([row]);
}
report.all=agg(all);
assert.deepEqual(report.all,{count:19,input:42909,cached:38272,output:193866,reasoning:164076,otherOutput:29790,total:236775,ms:912881});
assert.deepEqual([report.control.total,report.omitted.total,report.control.ms,report.omitted.ms],[5135,4921,9774,7862]);
assert.equal(timeline.filter(r=>r.finish==='stop').map(r=>r.ms>75000).filter(Boolean).length,3);
const historical=['trial-A','trial-B','trial-C','trial-D','fixed-E','trial-F','trial-I','trial-K','fast-M','trial-N','trial-O','trial-P','trial-Q','trial-R'];
const previous=historical.flatMap(n=>read('../2026-12-15-effects/'+n+'.json').events.filter(e=>e.type==='model_call_end').map(e=>e.output));
assert.deepEqual([previous.length,Math.min(...previous),Math.max(...previous)],[14,151,458]);
const {runs}=read('diagnostic/s2.json');assert.deepEqual(runs.map(r=>[r.changed,r.mount.ok]),[[false,false],[true,true]]);
assert.deepEqual(runs[0].supports,{camel:false,hyphen:true});assert.ok(runs[1].text.includes('[object Object]'));
const f=read('forum/review.json');assert.deepEqual(f.counterfactualOnly,{first27:362470,ifReplaced28:434104,oldStageLimit:430000});
assert.ok(f.schemaValidated&&f.excerpts.length===12&&f.conflict.holes.length===0);
assert.equal(all.at(-1).usable,true);assert.equal(all.at(-1).output,41055);
{const manifest=read('artifacts.json');for(const [n,digest] of Object.entries(manifest))assert.equal(hash(bytes(n)),digest,n);console.log('Verified files',Object.keys(manifest).length);assert.equal(report.all.count,19);}
console.log(JSON.stringify(report,null,2));if(process.argv.includes('--details'))console.table(all);
