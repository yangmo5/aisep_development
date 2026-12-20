// Counterfactual probes of the current compiler only. Inputs with extra fields below are synthetic.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {withCollectionIntake} from '../../../code/agent-v1/server/core/collection-intake.mjs';
import {withActivityIntake} from '../../../code/agent-v1/server/core/activity-intake.mjs';
import {dailyReport} from '../../../code/agent-v1/ui/shared/activity-data.js';
const f=n=>path.join(import.meta.dirname,n),read=n=>JSON.parse(fs.readFileSync(f(n),'utf8').replace(/^\uFEFF/,''));
const data=k=>read('../2026-12-15-probes/'+k+'.json');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function replay(run,reply,wrapper){
 const text=run.input;
 const w=wrapper({modelClient:{chat:async()=>({content:JSON.stringify(reply)})},prepareIntake:async()=>({fallback:true})});
 const packet={text,sourceBundle:{userMessages:[text]}};
 const intake=await w.prepareIntake(packet);if(intake.fallback)return {route:'full-analysis-requested'};
 const {draft}=await w.draft(packet);const review=await w.reviewCandidate({draft});
 return {route:intake.receipt.kind,draftHash:hash(draft),review:review.method,ok:review.ok,semanticAudit:review.semanticAudit,aggregate:draft.presentation?.activity?.measure?.aggregate??null};
}
const b=data('first-B'),c=data('first-C'),d=data('first-D'),q=data('next-Q'),p=data('next-P');
const extraLink={link:{labelField:'标题',urlField:'网址',trigger:'click'}}, extraAggregate={aggregate:'last'};
const rows=[{date:'2026-12-14',amount:21},{date:'2026-12-15',amount:20},{date:'2026-12-15',amount:22}];
const actual={B:await replay(b,b.extract,withCollectionIntake),C:await replay(c,c.extract,withActivityIntake),D:await replay(d,d.extract,withActivityIntake),Q:await replay(q,q.extract,withCollectionIntake)};
const modified={B:await replay(b,{...b.extract,...extraLink},withCollectionIntake),D:await replay(d,{...d.extract,measure:{...d.extract.measure,...extraAggregate}},withActivityIntake),Q:await replay(q,p.extract,withCollectionIntake)};
const report=dailyReport(rows,null,7,new Date(2026,11,15,12));
assert.deepEqual(modified.B,actual.B);assert.equal(actual.B.route,'collection');assert.ok(actual.B.ok);
assert.equal(actual.C.aggregate,'daily-sum');assert.equal(actual.D.aggregate,'daily-sum');assert.equal(modified.D.route,'full-analysis-requested');
assert.equal(actual.Q.route,'full-analysis-requested');assert.ok(modified.Q.ok);assert.equal(report.total,42);
const result={actual,synthetic:{B:extraLink,D:extraAggregate,Q:'next-P extract used with next-Q user text'},modified,rows,report};
if(process.argv[2]==='--snapshot')fs.writeFileSync(f('counterfactual.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
else assert.deepEqual(read('counterfactual.json'),result);
console.log(result);
