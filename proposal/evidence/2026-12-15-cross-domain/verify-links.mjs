import {file,read,put,hash,now} from './shared.mjs';import {revisionBuildHash} from '../../../code/agent-v1/server/engine2/workspace.mjs';import path from 'node:path';import fs from 'node:fs';import assert from 'node:assert/strict';
const checkOnly=process.argv[2]==='--check';const out=checkOnly?'links2.json':process.argv[2]+'.json';assert.match(out,/^links[0-9]+\.json$/);if(!checkOnly)assert.ok(!fs.existsSync(file(out)));
const result={asOf:now(),scope:'Read-only check of actual seven generated revisions, Studio simulated approvals, engineering files and historical managed deployment receipts. No live approval.',runs:[]};
const accepted=(a)=>a.length>0&&a.every(r=>r.accepted===true&&r.sha256===r.currentSha256);
for(const [id,tag]of [['price1','price-restart-c'],['price4','price-next-restart'],['expense2','expense-restart-d'],['expense5','expense-next-restart'],['grid1','grid-restart'],['chain1','chain-restart'],['chain2','chain-next-restart']]){
 const run='build-'+id,b=read(run+'.json'),a=read(b.source+'.json');assert.equal(b.status,'completed');assert.ok(a.simulated&&a.humanApproval===false&&a.intercepted===1&&a.attemptedModelCalls===0&&a.ok);
 const root=file('../../../code/data/'+b.dataDir+'/projects/'+b.project),work=path.join(root,'runs',b.runId),f=rel=>path.join(work,'harness/attempt-1',rel),g=rel=>path.join(work,'publication/attempt-1',rel);
 const d=read(f('inputs/development-input.json')),p=read(f('inputs/task-plan.json')),dispatch=read(f('application-dispatch.json')),attempt=read(f('attempt.json')),decision=read(g('publication-decision.json')),checked=read(g('rdl-checks.json')),changes=read(f('imported-changes.json')),app=read('app-'+tag+'.json'),dep=read('deployment-'+tag+'.json'),rev=path.join(root,'revisions',decision.revision),client=path.join(rev,'application/public/app.js');
 assert.equal(p.executionScheduled,false);assert.equal(p.current,true);assert.equal(p.executionAuthority,'existing_engine2_run');assert.ok(p.edges.every(e=>p.nodes.some(n=>n.id===e.source)&&p.nodes.some(n=>n.id===e.target)));
 for(const input of [a.developmentInputHash,d.inputHash,p.source.inputHash,dispatch.inputHash,decision.source.inputHash,dep.inputHash])assert.equal(input,b.inputHash,id+' input');
 for(const plan of [attempt.taskPlanHash,dispatch.planHash,decision.planHash])assert.equal(plan,p.planHash,id+' task plan');
 for(const key of ['specHash','verifiedPinsHash','releaseHash','baselineId'])assert.equal(decision.source[key],p.source[key],key);
 assert.equal(attempt.executor,'deepseek');assert.equal(attempt.status,'completed');assert.ok(attempt.verified);assert.ok(checked.ok&&decision.allowed&&decision.applicationCertified&&decision.status==='published');
 assert.ok(accepted(dispatch.files)&&dispatch.allowed&&accepted(decision.predecessors));assert.ok(dispatch.taskIds.every(k=>p.nodes.some(n=>n.id===k)));
 assert.equal(hash(f('application-dispatch.json')),decision.applicationDispatch.sha256);assert.equal(hash(g('rdl-checks.json')),decision.reportSha256);assert.equal(hash(f('inputs/development-input.json')),decision.developmentInputSha256);
 for(const e of [...dispatch.files,...changes.files])assert.equal(hash(path.join(rev,e.path)),e.sha256,id+' '+e.path);
 const actual=revisionBuildHash(root,decision.revision);assert.equal(actual,decision.buildHash);assert.equal(actual,dep.buildHash);assert.equal(hash(client),app.application);assert.equal(decision.revision,b.receipt.revision);assert.equal(dep.revision,decision.revision);assert.ok(app.ok&&dep.browser&&dep.after==='running'&&!dep.humanAcceptance&&app.run===run&&dep.run===run);
 const delta=fs.existsSync(f('inputs/change-plan.json'))?read(f('inputs/change-plan.json')):null;const counts=delta?.impact?Object.fromEntries(Object.entries(delta.impact).filter(([k])=>k.endsWith('TaskIds')).map(([k,v])=>[k,v.length])):null;
 const row={id,run,review:b.source,reviewRelease:a.release,engineering:b.release,simulated:true,intercepted:a.intercepted,source:b.inputHash,taskPlan:p.planHash,methodology:p.planning.methodology.selected.id,nodes:p.nodes.length,edges:p.edges.length,executionScheduled:p.executionScheduled,executionAuthority:p.executionAuthority,bindings:d.contractBindings.length,acceptance:d.acceptanceBindings.length,quality:d.qualityContracts.length,checks:checked.checks.length,observedSteps:checked.stepObservations.length,dispatched:dispatch.taskIds,matchedFiles:dispatch.files.length,predecessors:decision.predecessors.length,effects:decision.effectChecks?.map(v=>[v.taskId,v.status]),changes:changes.files.map(f=>f.path),plannedChange:counts,revision:decision.revision,client:app.application,verifiedBuild:actual,deployment:'deployment-'+tag+'.json',browser:'app-'+tag+'.json',dataDirectory:dep.dataDirectory,restarted:dep.after};
 if(decision.revision==='rev_002'){
  const folder=path.join(root,'deployment-application-initializations');
  const records=fs.readdirSync(folder).filter(n=>n.endsWith('.json')).map(n=>read(path.join(folder,n)));
  const cur=records.filter(v=>v.identity.revision===decision.revision&&v.identity.buildHash===actual);assert.equal(cur.length,1);
  const proof=cur[0].continuation.predecessor;const prior=records.find(v=>v.packageKey===proof.packageKey);
  assert.ok(prior);assert.deepEqual(prior.identity,proof.identity);assert.equal(prior.dataDirectory,cur[0].dataDirectory);assert.equal(path.relative(root,prior.dataDirectory),dep.dataDirectory);
  const earlier=result.runs.find(v=>v.verifiedBuild===prior.identity.buildHash&&v.revision===prior.identity.revision);
  assert.ok(earlier);if(dep.originalDeployment)assert.equal(dep.originalDeployment,earlier.run);
  row.priorBuild=prior.identity.buildHash;row.upgradeBackup=!!cur[0].continuation.backup;
  assert.equal(earlier.dataDirectory,dep.dataDirectory);assert.equal(dep.continuedFrom,earlier.revision);row.sameStoreFrom=earlier.id;}
 result.runs.push(row);if(!checkOnly)console.log(id,row.methodology,row.nodes,row.edges,row.bindings,row.acceptance,row.checks,row.observedSteps,row.matchedFiles,row.predecessors,row.changes.length,row.plannedChange??'');
}if(checkOnly)assert.deepEqual(JSON.parse(JSON.stringify(result.runs)),read(out).runs);else put(out,result);

