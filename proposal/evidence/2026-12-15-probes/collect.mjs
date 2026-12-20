// Derive the ledger and the narrow, business-facing portion of work products without copying model prompts or model reasoning.
import fs from 'node:fs';import assert from 'node:assert/strict';import {read,write,f,sha,cases,snapshot} from './inputs.mjs';
import {normalizeCollection} from '../../../code/agent-v1/server/core/collection-draft.mjs';
assert.deepEqual(snapshot(),read('locked.json').data);
const runs=[],models={},screens=read('showcase.json');
const pick=(o,list)=>Object.fromEntries(list.map(k=>[k,o[k]]).filter(a=>a[1]!==undefined));
for(const file of fs.readdirSync(f('.')).filter(x=>/^(first|next)-[A-R]\.json$/.test(x)).sort()){
 const j=read(file),label=file.slice(0,-5),end=j.events.filter(e=>e.type==='model_call_end'),start=j.events.filter(e=>e.type==='model_call_start'),errors=j.events.filter(e=>e.type==='model_call_error');
 assert.equal(j.calls,start.length);assert.equal(end.length+errors.length,j.calls);assert.equal(j.request.text,cases[j.key]);assert.equal(j.engineeringRuns,0);assert.deepEqual(j.errors,[]);
 const sum=key=>end.reduce((total,item)=>total+item[key],0);
 const d=`../../../code/${j.dataDir}/projects/${j.id}/`,dir=d+'.aisep/requirements-workflow/objects/';
 const a={label,...pick(j,['key','id','status','route','calls','cut','error','responseMs','tier']),input:sum('input'),output:sum('output'),reported:sum('total'),cache:sum('cached'),known:end.length,unknown:errors.length,questions:j.questions.length,attempts:0,attemptErrors:[],transportUsage:0,extraAttempts:0};
 assert.equal(a.reported,a.input+a.output);runs.push(a);
 const m=models[label]={};
 if(fs.existsSync(f(dir)))for(const name of fs.readdirSync(f(dir)).sort()){
  const o=read(dir+name);
  if(o.schema==='aisep-requirements-workflow-call/1'&&o.transport){const t=o.transport;a.attempts+=t.attemptsUsed;a.transportUsage+=t.usage.totalTokens??0;a.extraAttempts+=Math.max(t.attemptsUsed-1,0);for(const v of t.attempts??[])if(v.errorCode)a.attemptErrors.push(v.errorCode);}
  if(Array.isArray(o.obligations)&&Array.isArray(o.gaps))m.obligations=o.obligations.map(x=>pick(x,['id','sourceQuote','kind','summary']));
  if(Array.isArray(o.findings)&&Array.isArray(o.suggestions)&&typeof o.ok==='boolean')(m.audits??=[]).push({ok:o.ok,findings:o.findings.map(i=>pick(i,['code','message','sourceQuote','obligationId'])),suggestions:o.suggestions});
 }
 if(j.status==='prototype'){
  const leaf=d+'dsl/requirement-space/space.json',w=read(leaf);m.space=sha(fs.readFileSync(f(leaf)));assert.equal(m.space,screens.find(v=>v.src===label)['space.json']);
  const model=w.base.model;m.actions=model.actions.map(x=>({id:x.id,name:x.name,inputs:x.inputFields.map(i=>[i.name,i.valueType.kind,i.valueType.unit??null]),guard:x.guard??null}));m.queries=model.queries.map(x=>({id:x.id,name:x.name,projection:x.projection?.fields?Object.keys(x.projection.fields):[],result:x.resultType?.kind}));m.presentation=pick(w.presentation??{},['queryLabels']);m.scenarios=w.trajectories.map(t=>({name:t.name,operations:t.steps.map(s=>s.actionId??s.queryId??s.kind)}));
  if(j.key==='J')m.auditionEffects=model.actions.find(x=>x.id==='action.asset.audition').effects;
  if(j.key==='Q'){m.rawQueries=model.queries;const comparable=q=>Object.fromEntries(Object.entries(q).filter(([k])=>!['id','name','sourceRefs'].includes(k)));m.sameQueries=JSON.stringify(comparable(model.queries[0]))===JSON.stringify(comparable(model.queries[1]));}
 }
}
const p=read('first-P.json'),q=read('next-P.json');assert.throws(()=>normalizeCollection(p.extract,p.input));assert.doesNotThrow(()=>normalizeCollection(q.extract,p.input));const copy=structuredClone(p.extract);delete copy.fields[1].min;assert.deepEqual(copy,q.extract);
const sum=rs=>Object.fromEntries(['calls','known','unknown','input','output','reported','cache','attempts','extraAttempts','transportUsage','responseMs'].map(k=>[k,rs.reduce((n,r)=>n+r[k],0)]));
const last=Object.keys(cases).map(k=>runs.findLast(r=>r.key===k));
const groups={all:runs,first:runs.filter(r=>r.label.startsWith('first')),next:runs.filter(r=>r.label.startsWith('next')),natural:last.filter(r=>!r.cut),cut:last.filter(r=>r.cut),prototypes:last.filter(r=>r.status==='prototype'),fast:last.filter(r=>r.status==='prototype'&&r.calls===1),complex:last.filter(r=>r.status==='prototype'&&r.calls>1)};
const totals=Object.fromEntries(Object.entries(groups).map(([key,rows])=>[key,{keys:rows.map(r=>r.key).join(''),...sum(rows)}]));
write('ledger.json',{runs,totals});write('layers.json',models);console.table(totals);for(const a of runs.filter(r=>r.calls>1||r.attempts))console.log(a.label,a.status,a.responseMs,a.calls,a.attempts,a.reported,a.transportUsage,a.attemptErrors,models[a.label].audits?.map(x=>x.ok));console.log('CSV two equal query bodies',models['next-Q'].sameQueries);

