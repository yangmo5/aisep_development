import {pathToFileURL} from 'node:url';import path from 'node:path';import fs from 'node:fs';import assert from 'node:assert/strict';
const [suffix,tag,...versions]=process.argv.slice(2);assert.ok([suffix,tag,...versions].every(n=>/^[a-z]+$/.test(n)));const out=[];
const root=path.resolve('code/data/studio-engineering-1217'+suffix+'/projects/p_20261216_9c0f43');
const id=JSON.parse(fs.readFileSync(path.join(root,'development/development-input.json'))).packageIdentity;
for(const v of versions){
 const dir=path.resolve(v==='current'?'code':'tmp/eng-frozen-'+v+'/code','agent-v1/server/requirements');
 const module=rel=>import(pathToFileURL(path.join(dir,rel)));
 const {readReleasedRequirements,readReleaseReview}=await module('space/hci/release-workbench.mjs');
 const {readAdoptedSpaceDevelopmentSource}=await module('space/development-handoff.mjs');
 const {canonicalHash}=await module('identity.mjs');
 const {readSpaceRecord}=await module('space/space-store.mjs'),{buildCandidates}=await module('space/materialize.mjs'),{chooseWorkingCandidate}=await module('space/hci/projection.mjs');
 const {readQueryAccessHistory}=await module('space/hci/query-access-review.mjs'),{readScenarioBindingReceipt}=await module('space/hci/scenario-binding-review.mjs');
 const row={v};out.push(row);
 try{const b=readReleasedRequirements(root,id.baselineId),r=readReleaseReview(root);
 Object.assign(row,{revision:b.confirmation.workingRevision===r.working.revision,work:b.confirmation.workingHash===r.working.hash,contract:!!r.contract,evidence:b.evidence.hash===r.contract?.evidence?.hash,caps:!!r.contract&&canonicalHash(b.handoff.capabilityIds)===canonicalHash(r.contract.capabilityIds)});
 const {space}=readSpaceRecord(root),c=chooseWorkingCandidate(buildCandidates(space),space),{working}=r;
 const stored=JSON.parse(fs.readFileSync(path.join(root,'dsl/requirement-space/requirements-release/contracts',working.revision+'.'+working.hash+'.json')));
 row.matches={candidate:stored.candidateId===c.id,spec:stored.specHash===c.specHash,access:stored.permissionHistoryHash===readQueryAccessHistory(root,space).historyHash,scenario:(stored.scenarioBindingHash??null)===(readScenarioBindingReceipt(root,working)?.hash??null)};
 row.content={model:canonicalHash(c.model),queries:canonicalHash(c.queryModule),specHash:c.specHash};
 if(r.contract?.evidence)row.diff=Object.keys(b.evidence).filter(k=>canonicalHash(b.evidence[k]??null)!==canonicalHash(r.contract.evidence?.[k]??null));
 readAdoptedSpaceDevelopmentSource(root,id);row.adopted=true;}catch(e){row.error=e.code||e.name}console.log(row);
}
fs.writeFileSync(path.join(import.meta.dirname,'drift-'+tag+'.json'),JSON.stringify(out,null,2),{flag:'wx'});
