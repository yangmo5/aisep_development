// Read-only aggregation of prior Studio runs. Keep billing counters, never prompts or reasoning.
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';
import {createHash} from 'node:crypto';
const f=n=>path.resolve(import.meta.dirname,n),raw=n=>fs.readFileSync(f(n));
const read=n=>JSON.parse(raw(n).toString('utf8').replace(/^\uFEFF/,''));
const sha=n=>createHash('sha256').update(raw(n)).digest('hex');
const root='../2026-12-15-probes/',ledger=read(root+'ledger.json');
const group=ledger.totals.complex;
const cases={};
for (const key of group.keys){
 const row=ledger.runs.findLast(r=>r.key===key);
 assert.equal(row.status,'prototype');
 const r=read(root+row.label+'.json');
 const dir=`../../../code/${r.dataDir}/projects/${r.id}/.aisep/requirements-workflow/objects/`;
 const calls=fs.readdirSync(f(dir)).filter(n=>n.endsWith('.json')).flatMap(n=>{
    const o=read(dir+n);if(o.schema!=='aisep-requirements-workflow-call/1')return [];
    const t=o.transport,u=t.usage;
    assert.equal(t.attemptsUsed,1);assert.equal(o.selection.model,'deepseek-flash');assert.equal(o.selection.reasoningEffort,'high');
    assert.equal(u.totalTokens,u.promptTokens+u.completionTokens);
    return [{sourceHash:sha(dir+n),startedAt:o.startedAt,role:o.role,elapsedMs:o.elapsedMs,attempts:t.attemptsUsed,input:u.promptTokens,output:u.completionTokens,total:u.totalTokens,cached:u.cachedTokens,reasoning:u.reasoningTokens,errorCode:o.error?.code??null}];
 }).sort((a,b)=>a.startedAt.localeCompare(b.startedAt));
 assert.equal(calls.length,row.calls);assert.equal(calls.reduce((s,c)=>s+c.total,0),row.reported);
 cases[key]={src:row.label,sourceHash:sha(root+row.label+'.json'),responseMs:row.responseMs,calls};
}
function summarize(rows){
 const summary={calls:rows.length};for(const k of ['attempts','input','output','total','cached','reasoning','elapsedMs'])summary[k]=rows.every(o=>Number.isFinite(o[k]))?rows.reduce((s,o)=>s+o[k],0):null;
 return summary;
}
const all=Object.values(cases).flatMap(v=>v.calls), totals=summarize(all);
const byRole=Object.fromEntries([...new Set(all.map(v=>v.role))].sort().map(role=>[role,summarize(all.filter(v=>v.role===role))]));
assert.equal(totals.total,group.reported);assert.equal(totals.calls,group.calls);assert.equal(totals.cached,group.cache);
const out={ledgerHash:sha(root+'ledger.json'),cases,totals,byRole};
if(process.argv[2]==='--snapshot') fs.writeFileSync(f('roles.json'),JSON.stringify(out,null,2)+'\n',{flag:'wx'});
else assert.deepEqual(read('roles.json'),out);
console.table({all:totals,...byRole});
for(const [key,v] of Object.entries(cases)){
 const c=summarize(v.calls.filter(r=>r.role==='coordinator'));console.log(key,v.src,v.calls.length,summarize(v.calls).total,v.responseMs,c.calls,c.total,c.cached,c.elapsedMs,v.calls.filter(o=>o.errorCode).map(o=>[o.role,o.errorCode]));
}
