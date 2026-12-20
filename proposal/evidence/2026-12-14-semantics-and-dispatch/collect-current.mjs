// Capture the retained Studio and separately built change baselines on the original host.
// This reads existing results. It cannot trigger a generation or change a project.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const bytes=n=>fs.readFileSync(path.join(process.env.TEMP,`aisep-v4-${n}.log`));
const jsonl=n=>bytes(n).toString().trim().split(/\r?\n/).filter(x=>x.startsWith('{')).map(JSON.parse);
const keys=(obj,fields)=>Object.fromEntries(fields.map(k=>[k,obj[k]]));
const sha=n=>createHash('sha256').update(bytes(n)).digest('hex');
const clean=({dataRoot,...rest})=>rest;
const retained=jsonl('studio-visible'), projects=clean(retained.at(-1));
assert.equal(projects.event,'studio-projects');
const get=async (id,endpoint)=>{
  const response=await fetch(`http://127.0.0.1:4329/api/projects/${id}/${endpoint}`,{signal:AbortSignal.timeout(180000)});
  assert(response.ok);return response.json();
};
const current=await get(projects.publishedId,'lifecycle');
const changed=await get(projects.changeId,'lifecycle');
const ranges=async id=>(await get(id,'requirement-space/workbench')).textRangeReview;
const ids=retained.filter(e=>e.event==='isolated-project').map(x=>x.projectId);
assert.deepEqual(ids,[projects.publishedId,projects.changeId]);
const baseline=retained.slice(0,retained.findLastIndex(e=>e.event==='isolated-project'));
const run=Object.fromEntries(baseline.filter(row=>['published','dispatch-control','external-checks','studio','text-limits','closed'].includes(row.event)).map(row=>[row.event,row]));
const runtime={deployment:keys(current.deployment,['current','status','inputHash','revision','buildHash']),
  canOpen:current.permittedActions.openSystem,delivered:current.delivery.confirmed,
  verifiedInputs:current.development.publication.published.predecessors.filter(x=>x.accepted).length,
  comparison:current.development.inputComparison,
  linked:current.development.requirementEvidence.filter(x=>x.external?.status==='passed').map(x=>({stepId:x.stepId,status:x.external.status,origin:x.basis.origin,reportHash:x.external.reportHash})),
  change:keys(changed.development.changePlan,['kind','added','retained','omitted','previous']),
  changeHasOldComparison:Boolean(changed.development.inputComparison),changeCanDeploy:changed.permittedActions.deploy,
  missing:await ranges(projects.draftId),matched:await ranges(projects.publishedId)};
assert.equal(runtime.deployment.status,'running');assert.equal(runtime.comparison.rows.length,24);
const comparisons=jsonl('fresh-change');
const changes=comparisons.filter(row=>row.event==='change-plan').map(change=>{
  const published=comparisons.find(row=>row.event==='published' && row.binding.projectId===change.projectId);
  const report=comparisons.find(row=>row.event==='text-limits' && row.binding.projectId===change.projectId);
  return {published,control:keys(report,['working','caseHash','serviceHash','validatorHash','passed']),change:clean(change)};
});
assert.equal(changes.length,3);
const result={projects,run,runtime,changes,logs:Object.fromEntries(['studio-visible','fresh-change'].map(name=>[name,sha(name)]))};
const output=JSON.stringify(result,null,2)+'\n';
assert(!/[a-z]:\\\\/i.test(output));
fs.writeFileSync(new URL('retained.json',import.meta.url),output,{flag:'wx'});
