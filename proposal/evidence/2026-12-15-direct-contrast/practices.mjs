// Cross-check actual practice sources against a synthetic one-word variant. No calls to any model.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {selectPractices} from '../../../code/agent-v1/server/knowledge/practices.mjs';
const file=n=>path.join(import.meta.dirname,n),raw=n=>fs.readFileSync(file(n));
const read=n=>JSON.parse(raw(n).toString('utf8').replace(/^\uFEFF/,''));
const probes='../2026-12-15-probes/',layers=read(probes+'layers.json');
const match=t=>selectPractices(t).map(p=>p.id);
const runs={};
for(const key of 'FGHJKLMQ'){
 const src=read(probes+'ledger.json').runs.findLast(v=>v.key===key).label;
 const v=read(probes+src+'.json');
 const s=`../../../code/${v.dataDir}/projects/${v.id}/dsl/requirement-space/space.json`;
 const hash=createHash('sha256').update(raw(s)).digest('hex');assert.equal(hash,layers[src].space);
 const space=read(s);
 runs[key]={src,hash,sourcePracticeIds:space.sources.filter(v=>v.kind==='knowledge').map(v=>v.id),selected:match(v.input),presentationKeys:Object.keys(space.presentation),firstQuery:space.base.model.queries[0]?.name??null};
}
const q=read(probes+'next-Q.json').input;const alt=q.replace('价格','单价');
const result={runs,synthetic:{text:alt,selected:match(alt)}};
assert.deepEqual(runs.Q.sourcePracticeIds,['knowledge.practice.form-errors']);assert.deepEqual(runs.Q.selected,['form-errors']);
assert.ok(result.synthetic.selected.includes('money-boundaries'));
if(process.argv[2]==='--snapshot') fs.writeFileSync(file('practices.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
else assert.deepEqual(read('practices.json'),result);
console.table(runs);console.log(result.synthetic);
