import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {readApplicationEnvironmentContract,adoptApplicationEnvironmentContract} from '../../../code/agent-v1/server/requirements/space/hci/application-environment-contract.mjs';
import {parseConversationEnvironment,proposeConversationEnvironment} from '../../../code/agent-v1/server/requirements/space/hci/application-environment-conversation.mjs';
import {sealDirectReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readReleaseReview,actReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
const dir=createTempDir('rebind-environment-'),project='code/data/studio-engineering-1217n/projects/p_20261216_08b8b7';
try{
 fs.cpSync(project,dir,{recursive:true,filter:p=>!p.includes('deployment-application-')&&!p.endsWith('.sqlite')});
 if(!readReleaseReview(dir).contract){
   console.log('Review fingerprint changed, renewing test-only decisions on the copy');
   const seal=sealDirectReleaseReview(dir);assert.ok(seal.ok,JSON.stringify(seal.blockers));
 }
 const {working,selected,update}=readApplicationEnvironmentContract(dir),{space}=readSpaceRecord(dir);
 const old=space.events.find(event=>event.changes?.some(c=>c.objectId===selected.sourceId));
 console.log('selected',selected.sourceId,working.revision,'first authored',old?.changes[0].provenance?.rationale?.slice(0,68),'prior commands and queries',selected.contract.http.operations.length,'changes',update);
 assert.ok(readReleaseReview(dir).contract);assert.ok(update?.local);assert.equal(update.added.length,2);
 const replaces={sourceId:selected.sourceId,sourceHash:selected.sourceHash};
 const request={intent:'application-environment',requestId:'rebind-test',environmentContract:{expectedWorking:working,fromPrototype:true,replaces}};
 parseConversationEnvironment(request);
 await assert.rejects(proposeConversationEnvironment(dir,{...request,environmentContract:{...request.environmentContract,replaces:{...replaces,sourceHash:'a'.repeat(64)}}}),{code:'APPLICATION_ENVIRONMENT_REPLACEMENT_STALE'});
 const {result}=await proposeConversationEnvironment(dir,request);
 const {proposal,proposalHash}=result;assert.deepEqual(proposal.replaces,replaces);assert.equal(result.authoring.calls,0);
 for(const k of ['launch','profile','libraries','dependencies','ioBindings'])assert.deepEqual(proposal.contract[k],selected.contract[k]);
 assert.equal(proposal.contract.database.file,selected.contract.database.file);assert.equal(proposal.contract.http.operations.length,selected.contract.http.operations.length+2);
 assert.equal(readApplicationEnvironmentContract(dir).selected.sourceId,selected.sourceId);
 adoptApplicationEnvironmentContract(dir,{candidateId:proposal.candidateId,expectedWorking:working,proposalHash,reviewedChanges:result.changes.map(c=>c.id),requestId:'rebind-test-adopt'},{trustedUser:true});
 const next=readReleaseReview(dir);console.log('continuation',!!next.continuation,'updated operations',proposal.contract.http.operations.length);
 assert.ok(next.continuation);assert.equal(next.contract,null);
 const captured=actReleaseReview(dir,{action:'confirm-environment-review',workingHash:next.working.hash,workingRevision:next.working.revision,reviewHash:next.continuation.hash,confirmed:true});assert.equal(captured.ok,true);
 assert.ok(readReleaseReview(dir).contract);assert.equal(readApplicationEnvironmentContract(dir).update,undefined);
 const final=readSpaceRecord(dir).space;assert.equal(final.scope.sourceIds.includes(selected.sourceId),false);assert.ok(final.sources.find(s=>s.id===selected.sourceId));
 console.log('replacement passed; role decisions explicitly renewed in test copy');
}finally{removeTempDir(dir)}
