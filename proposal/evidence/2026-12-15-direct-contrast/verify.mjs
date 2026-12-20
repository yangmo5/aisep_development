// Check only immutable artifacts. No project, browser, model or network is needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
const raw=n=>fs.readFileSync(path.join(import.meta.dirname,n));
const read=n=>JSON.parse(raw(n).toString('utf8').replace(/^\uFEFF/,''));
const digest=b=>createHash('sha256').update(b).digest('hex');
const sha=n=>digest(raw(n));
const old='../2026-12-15-probes/',users=read(old+'cases.json');
const base=read('plan.json'),ext=read('extended.json');
assert.equal(base.plan.checks,sha(old+'checks.md'));assert.equal(base.plan.sourceHash,sha(old+'cases.json'));
assert.equal(sha('plan.json'),ext.plan.originalHash);assert.equal(base.plan.checks,ext.plan.checks);
assert.equal(base.plan.keys,'ABCDPQM');assert.equal(ext.plan.keys,'BDQM');
assert.equal(base.plan.limits.maxTokens,6144);assert.equal(ext.plan.limits.maxTokens,24576);
assert.deepEqual(ext.plan.selection,base.plan.selection);
const sum=(list,k)=>list.reduce((a,r)=>a+r[k],0);
const trials={};
for (const [prefix,entry] of [['',base],['ext-',ext]]) {
 const calls=[];
 for(const k of entry.plan.keys){
  const name=prefix+k,r=read(name+'.json'),b=raw(name+'.html.txt');calls.push(r);
  assert.equal(r.key,k);assert.equal(r.model,'deepseek-flash');assert.equal(r.provider,'deepseek-official');assert.equal(r.reasoningEffort,'high');
  assert.equal(r.attempts,1);assert.ok(r.started>=entry.when&&r.finished>=r.started);assert.equal(r.output+r.input,r.total);
  assert.deepEqual(r.messages,[{role:'system',content:base.plan.system},{role:'user',content:users[k]}]);
  assert.equal(digest(JSON.stringify(r.messages)),r.inputHash);assert.equal(digest(b),r.contentHash);assert.equal(b.length,r.bytes);
  if(!prefix){assert.ok(r.finished<=ext.when);assert.equal(r.stop,'length');assert.equal(r.output,6144);assert.equal(r.bytes,0);continue;}
  assert.equal(read(k+'.json').inputHash,r.inputHash);assert.equal(r.stop,'stop');assert.ok(r.complete&&!r.wrapped);
  assert.match(b.toString(),/```html\s*<!doctype html>/i);
  const result=read('direct-'+k+'.json');trials[k]=result;
  assert.ok(result.completed&&result.started>=r.finished&&result.finished>=result.started);assert.equal(result.contentHash,r.contentHash);assert.equal(result.checks,base.plan.checks);
  assert.deepEqual(result.errors,[]);assert.deepEqual(result.blocked,[]);assert.ok(result.requests.every(u=>['http://127.0.0.1:49091/','http://127.0.0.1:49091/bookmark-sample'].includes(u)));
  const src=read(old+('BD'.includes(k)?'first-':'next-')+k+'.json');assert.deepEqual(result.viewport,src.viewport);assert.equal(src.input,r.messages[1].content);
  assert.match(result.steps[0].text,/```html/);assert.ok(Object.keys(result.images).length>0);
  for (const [pic,hash] of Object.entries(result.images)) {assert.equal(sha(pic),hash);assert.equal(raw(pic).toString('hex',0,8),'89504e470d0a1a0a');}
 }
 const actual=['attempts','input','output','total','elapsedMs'].map(k=>sum(calls,k));
 assert.deepEqual(actual,prefix?[4,362,63909,64271,214039]:[7,626,43008,43634,195817]);
 if(prefix)assert.equal(sum(calls,'reasoningTokens'),38563);
}
const step=(k,name)=>trials[k].steps.find(s=>s.name===name);
const b=step('B','click');assert.equal(b.newTab,true);assert.equal(b.destination,'AISEP local sample');assert.equal(b.url,step('B','reload').url);assert.ok(b.url.endsWith('/bookmark-sample'));
const d=step('D','reload');assert.equal(d.current,'22.0');assert.equal(step('D','saved20').current,'20.0');assert.equal(d.mean,'21.5 °C');assert.equal(d.days.length,7);assert.equal(d.count,'2/7');assert.match(d.days[0],/22\.0 °C/);assert.match(d.days[1],/21\.0 °C/);assert.ok(d.days.slice(2).every(x=>x.includes('未记录')));
const q=trials.Q.download;assert.match(step('Q','reload').list,/青釉杯\s+¥36\.50/);assert.match(q.filename,/\.csv$/i);assert.equal(q.sha,digest(q.text));assert.equal(q.bytes,Buffer.byteLength(q.text));assert.deepEqual(q.text.trim().split(/\r?\n/),['作品名称,价格（元）','青釉杯,36.50']);
for(const [name,capacity,enrolled,wait] of [['empty',1,'',''],['first',1,'甲',''],['wait',1,'甲','乙'],['promoted',1,'乙',''],['reload',1,'乙',''],['expanded',2,'乙丙',''],['reduced',1,'乙','丙']]){
 const v=step('M',name);assert.equal(+v.capacity,capacity);assert.equal(v.enrolled.map(s=>s.split('\n')[1]).join(''),enrolled);assert.equal(v.waitlisted.map(s=>s.split('\n')[1]).join(''),wait);
}
const cf=read('counterfactual.json');assert.deepEqual(cf.actual.B,cf.modified.B);assert.ok(cf.actual.B.ok&&!cf.actual.B.semanticAudit);assert.equal(cf.actual.D.aggregate,'daily-sum');assert.equal(cf.modified.D.route,'full-analysis-requested');assert.equal(cf.report.total,42);assert.equal(cf.actual.Q.route,'full-analysis-requested');assert.ok(cf.modified.Q.ok);
const practices=read('practices.json'),layers=read(old+'layers.json');
assert.deepEqual(Object.keys(practices.runs),[...'FGHJKLMQ']);
for(const [k,v] of Object.entries(practices.runs)){
 assert.equal(v.hash,layers[v.src].space);assert.deepEqual(v.sourcePracticeIds,k==='H'?[]:['knowledge.practice.form-errors']);
 assert.deepEqual(v.presentationKeys,['historyColumns','queryLabels']);assert.equal(v.firstQuery,layers[v.src].queries[0].name);assert.match(v.firstQuery,/^[a-z -]+$/i);
}
assert.equal(practices.synthetic.text,users.Q.replace('价格','单价'));assert.deepEqual(practices.synthetic.selected,['form-errors','money-boundaries']);
assert.equal(raw('water-comparison.png').toString('hex',0,8),'89504e470d0a1a0a');
const roles=read('roles.json'),ledger=read(old+'ledger.json');assert.equal(roles.ledgerHash,sha(old+'ledger.json'));
const all=Object.values(roles.cases).flatMap(v=>v.calls);
const check=(calls,m)=>{assert.equal(calls.length,m.calls);for(const k of ['attempts','input','output','total','elapsedMs','cached','reasoning'])assert.equal(sum(calls,k),m[k]);};
for(const [k,v] of Object.entries(roles.cases)){
 const src=read(old+v.src+'.json');assert.equal(src.key,k);assert.equal(v.sourceHash,sha(old+v.src+'.json'));
 const row=ledger.runs.findLast(r=>r.key===k);assert.equal(row.label,v.src);assert.equal(v.calls.length,row.calls);assert.equal(sum(v.calls,'total'),row.reported);
}
check(all,roles.totals);for(const [role,m] of Object.entries(roles.byRole))check(all.filter(r=>r.role===role),m);
assert.equal(roles.totals.total,656384);assert.equal(roles.totals.elapsedMs,699225);
const coord=roles.byRole.coordinator;assert.deepEqual([coord.calls,coord.total,coord.cached,coord.elapsedMs],[40,252223,176128,34667]);
const modeling=all.filter(r=>['domain.schema','domain.unit','property.unit'].includes(r.role));assert.deepEqual([modeling.length,sum(modeling,'total'),sum(modeling,'elapsedMs')],[28,312055,485034]);
const invalid=all.filter(r=>r.errorCode);assert.deepEqual([invalid.length,sum(invalid,'total'),sum(invalid,'elapsedMs')],[4,52966,107309]);
const paired=ledger.runs.filter(r=>ext.plan.keys.includes(r.key)),latest=[...ext.plan.keys].map(k=>paired.findLast(r=>r.key===k));
assert.deepEqual([sum(paired,'calls'),sum(paired,'reported'),sum(latest,'calls'),sum(latest,'reported')],[29,220812,27,219494]);
console.log('Verified 7 capped calls, 4 extended calls, four browser results, 7 screenshots, CSV payload, synthetic probes, 8 practice records and 91 Studio call records.');
