import {load,save,temp} from './common.mjs';
import {verify} from './verify.mjs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';
const [snap,prefix=snap+'-replay',tag=snap+'-samples']=process.argv.slice(2);
const revision=verify(snap),records=[];
for(const id of ['N1','N2','N3','N4']){
 const source=prefix+'-'+id,trial=load(source);assert.equal(trial.revision,revision);assert.equal(trial.liveCalls,0);
 const {space}=readSpaceRecord(join(temp,'trials',source,'projects',trial.pid));
 const before=structuredClone(space);const gate=validateCompiledSpace(space);assert.deepEqual(before,space);assert.ok(gate.ok,JSON.stringify(gate.diagnostics));
 const {boundaries,steps}=gate.smoke;assert.ok(Array.isArray(boundaries)&&boundaries.length<=24);assert.ok(boundaries.every(s=>!s.failure));
 const total=space.trajectories.reduce((n,t)=>n+t.steps.length,0);assert.equal(steps.length,total);
 records.push({id,source,archiveCalls:trial.calls.length,declared:total,added:boundaries.length,boundaries});
}
assert.equal(records[0].archiveCalls,2);assert.ok(records[0].boundaries.some(s=>s.inputId.endsWith('system.today')&&s.status==='denied'));
// The original score check is a post-state invariant. No direct input probes
// are emitted for it today. Verify the two independent denials separately.
const n3=records.find(row=>row.id==='N3');
assert.equal(n3.added,0,'Update the audit when the probe learns invariant propagation');
assert.match(load('holdout').items.find(t=>t.key==='N3').first,/1到10整数分/u);
const declared=JSON.parse(load(n3.source).calls[0].content).rules;
const invariant=declared.invariants.find(rule=>rule.key==='inv_score_range');
assert.equal(invariant?.when,'every(evaluations, r => r.score >= 1 && r.score <= 10)');
const http=load(snap+'-N3');
assert.equal(http.productRevision,revision);assert.equal(http.source,n3.source);
assert.equal(http.calls,0);assert.equal(http.ok,true);assert.equal(http.approved,false);
const checks=[0,11].map(value=>{
 const hit=http.steps.find(s=>s.op==='submitScore'&&s.input['rules.submitScore.score']===value);
 assert.equal(hit?.expected,'denied');const {status,before,after,notices}=hit.actual;
 assert.equal(status,'denied');assert.deepEqual(notices,[invariant.label]);
 assert.match(before,/^[a-f0-9]{64}$/);assert.equal(before,after);
 return {value,status,notices,before,after};
});
n3.independent={invariant,source:snap+'-N3',checks};
const counts=records.map(({id,archiveCalls,declared,added})=>({id,archiveCalls,declared,added}));console.log(counts);verify(snap);save(tag,{revision,records,counts,liveCalls:0});
