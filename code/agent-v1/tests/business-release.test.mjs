import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {boardFixture,allowTeacher} from './business-board-fixture.mjs';
import {readReleaseBasis,applicationSubject,matchesApplicationCase} from '../server/engine2/business-release.mjs';
import {validateDevelopmentInput} from '../server/engine2/requirements-package-adapter.mjs';
import {readBusinessVersion} from '../server/requirements/space/hci/business-versions.mjs';
import {readSpaceDevelopmentSource} from '../server/requirements/space/development-handoff.mjs';
import {spaceDir} from '../server/requirements/space/space-store.mjs';
const start=t=>{const dir=createTempDir('version-check-');t.after(()=>removeTempDir(dir));return dir;};
test('the confirmed V3 is bound to a complete standalone application and separate business evidence',async t=>{
 const dir=start(t),{input,sha256,scaffold,bundle}=await boardFixture(dir);
 assert.equal(scaffold.prefilled,true);assert.equal(input.businessVersion?.id,'V3');
 const basis=readReleaseBasis(dir,input,sha256);assert.deepEqual(basis.businessVersion,input.businessVersion);
 assert.deepEqual(basis.requiredCases,['empty','pending','approved','reviewer-post','restart']);
 const {buildDevelopmentTaskPlan}=await import('../server/engine2/development-task-plan.mjs');
 const {dispatchApplicationChecks}=await import('../server/engine2/application-check-dispatch.mjs');
 const plan=buildDevelopmentTaskPlan({developmentInput:input,specification:bundle.packageV4.specification});
 const app=scaffold.files.filter(f=>f.path.startsWith('application/')).map(f=>({path:f.path,sha256:'a'.repeat(64)}));
 const binding={projectId:'test',runId:'isolated',attempt:1,planHash:plan.planHash,inputHash:input.inputHash,profileHash:input.applicationProfile.profileHash,developmentInputSha256:sha256};
 const attempted=[];
 const dispatch=businessChecker=>dispatchApplicationChecks({binding,plan,files:app,currentFiles:app,registered:basis.suites,
   policy:true,resources:true,gates:true,businessChecker,save:r=>attempted.push(r),verify:()=>assert.fail('Should not certify')});
 await assert.rejects(dispatch(null),{code:'APPLICATION_DISPATCH_BUSINESS_REQUIRED'});
 await assert.rejects(dispatch({run:async()=>({checks:[]})}),{code:'APPLICATION_DISPATCH_BUSINESS_REQUIRED'});
 assert.equal(attempted.length,2);assert.ok(attempted.every(r=>!r.allowed));
 assert.equal(validateDevelopmentInput({...input,businessVersion:{...input.businessVersion,id:'V2'}}).valid,false);
 assert.equal(readReleaseBasis(dir,input,'0'.repeat(64)),null);
 const files=[{path:'application/public/app.js',sha256:'f'.repeat(64)}];
 const subject=applicationSubject(basis,'test',files),receipt={...subject,phase:'app',status:'passed',caseId:'other-reader'};
 const ok=(row,against=subject)=>matchesApplicationCase(against,'other-reader',row);
 assert.ok(ok(receipt));for(const patch of [{phase:'trial'},{projectId:'another'},{inputHash:'a'.repeat(64)},{status:'unmeasured'},
  {oracleHash:'c'.repeat(64)},{caseId:'teacher'},{businessVersion:{...input.businessVersion,id:'V2'}}])assert.equal(ok({...receipt,...patch}),false);
 assert.equal(ok(receipt,applicationSubject(basis,'test',[{...files[0],sha256:'b'.repeat(64)}])),false);
 fs.writeFileSync(path.join(spaceDir(dir),'business-versions',input.businessVersion.digest+'.json'),'{}');
 assert.throws(()=>readSpaceDevelopmentSource(dir,input.packageIdentity),{code:'BUSINESS_VERSION_UNAVAILABLE'});
});
test('a confirmed V2 cannot be silently reinterpreted as V3',async t=>{
 const dir=start(t),{input,sha256}=await boardFixture(dir,{version:2});
 const basis=readReleaseBasis(dir,input,sha256);assert.equal(basis.businessVersion.id,'V2');
 await allowTeacher(dir);
 assert.equal(readBusinessVersion(dir,'V3').publication.direct,true);
 assert.deepEqual(readReleaseBasis(dir,input,sha256),basis);
 assert.throws(()=>readSpaceDevelopmentSource(dir,input.packageIdentity),{code:'REQUIREMENTS_RELEASE_NOT_CURRENT'});
});

import {readCurrentDevelopmentInput} from '../server/core/project-lifecycle.mjs';
import {rdlProjectModeMarker} from '../server/engine2/requirements-package-adapter.mjs';
test('do not start generation if the adopted business basis can no longer be verified',async t=>{
 const dir=start(t),{input,sha256}=await boardFixture(dir);
 const rdlMode=rdlProjectModeMarker({packageIdentity:input.packageIdentity,developmentInputHash:sha256});
 const read=()=>readCurrentDevelopmentInput(dir,{rdlMode});
 assert.equal(read().record.input.inputHash,input.inputHash);
 fs.writeFileSync(path.join(dir,'development','business-releases',input.inputHash+'.json'),'{}');
 assert.throws(read,{code:'BUSINESS_RELEASE_CHANGED'});
});

import {refreshBusinessEvidence,readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
for(const version of [2,3])test('engineering changes preserve read-only business verification for V'+version,async t=>{
 const dir=start(t);await boardFixture(dir,{version});
 const read=()=>readPrototypeTrial(dir,{},{readOnlyChecks:true}).businessCheck;
 const first=read();assert.equal(first.status,'passed');assert.equal(Boolean(first.publication.direct),version===3);
 assert.deepEqual(read(),first);
});

import {boardDraft} from './business-board-fixture.mjs';
import {suggestProcessReview,actStudioReleaseReview} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {readReleaseReview} from '../server/requirements/space/hci/release-workbench.mjs';
for(const stage of ['prepare','acceptance'])test('read-only Studio keeps the actual checks after '+stage+' without approving generation',async t=>{
 const dir=start(t);await boardDraft(dir,{version:2});
 const trial=()=>readPrototypeTrial(dir,{},{readOnlyChecks:true});
 refreshBusinessEvidence(dir);const {working,worldHash}=trial();assert.equal(trial().businessCheck.status,'passed');
 const result=suggestProcessReview(dir,{workingHash:working.hash,workingRevision:working.revision});
 if(stage==='acceptance'){
   const {suggestion,working:w}=readReleaseReview(dir);
   const accepted=actStudioReleaseReview(dir,{action:'set-acceptance',workingRevision:w.revision,workingHash:w.hash,
     acceptance:suggestion.contract.acceptance,reviewedAcceptance:true,suggestionHash:suggestion.hash});
   assert.equal(accepted.ok,true);
 }
 assert.ok(result.working.revision>working.revision);const after=trial();
 assert.equal(after.businessCheck.status,'passed');assert.equal(after.worldHash,worldHash);
 assert.equal(readReleaseReview(dir).versions.length,0);
});
