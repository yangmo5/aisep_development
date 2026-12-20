import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {compileDirectReleaseContract} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {readQueryAccessHistory} from '../../../code/agent-v1/server/requirements/space/hci/query-access-review.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {actReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
const dir=createTempDir('review-change-');const project='code/data/studio-engineering-1217m/projects/p_20261216_08b8b7';
try{
 fs.cpSync(project,dir,{recursive:true,filter:p=>!p.includes('deployment-application-')&&!p.endsWith('.sqlite')});
 const {contract,working}=compileDirectReleaseContract(dir),{space}=readSpaceRecord(dir);const previous=readQueryAccessHistory(dir,space);
 const body={workingRevision:working.revision,workingHash:working.hash,...contract};
 const {access}=actReleaseReview(dir,{...body,action:'review-summary'});assert.ok(access.ok);
 const entry=access.entries[0];console.log('query basis',entry.basis.obligationId,'source',entry.basis.sourcePins.map(p=>p.sourceId),'status',entry.status,'past',previous.effective.map(p=>p.obligationId));
 const updated=actReleaseReview(dir,{...body,action:'confirm-query-access',confirmedAccess:true,policyReviewBasisHash:access.basisHash,policyHistoryHash:access.historyHash,policyDecisions:[{operationId:entry.basis.operationId,decision:'replace-policy',reason:'Test role can see the retry policy and the last failure.',supersedes:entry.prior.id}]});
 console.log('explicit simulated confirmation',updated.ok,updated.blockers);assert.equal(updated.ok,true);
 assert.match(entry.basis.sourcePins[0].sourceId,/^source.evolution/);assert.equal(readQueryAccessHistory(dir,space).policies.length,previous.policies.length+1);
 assert.deepEqual(entry.projectionChange,{sameReaders:true,added:['重打次数','最近失败原因','下次已获准']});
}finally{removeTempDir(dir)}
