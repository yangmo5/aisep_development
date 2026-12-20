import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createInspectionReview,recordAgentJudgment} from '../server/cases/phone-inspection/human-review.mjs';
import {createPhoneInspectionService} from '../server/cases/phone-inspection/application-service.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=','base64');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const reviewer={id:'synthetic-test-reviewer',role:'human'};
const upload=(revision,extra={})=>({expectedRevision:revision,name:'device.png',type:'image/png',dataUrl:'data:image/png;base64,'+png.toString('base64'),note:'Original inspection note',annotations:[{x:.4,y:.5,r:.1}],evidenceMode:'replace',...extra});
async function setup(t,overrides={}){
 const dataRoot=await mkdtemp(path.join(os.tmpdir(),'galaxy-app-test-'));t.after(()=>rm(dataRoot,{recursive:true,force:true}));
 let sequence=0;
 const observeImage=async({imagePath,imageId,outDir})=>({image:{imageId,sha256:sha(await readFile(imagePath))},evidenceRef:'sha256:'+sha(imageId),recordHash:sha(imageId),observations:{front_glass:{status:'unknown',coverage:'partial',region:{x:0,y:0,width:1,height:1},explanation:'Synthetic test observation.'}},testSequence:++sequence});
 const assessCandidate=async({inspectionId,deviceId,observation})=>{
  let reviewState=createInspectionReview({inspectionId,deviceId,requiredCheckIds:['ecoatm.mechanical']});
  reviewState=recordAgentJudgment(reviewState,{checkId:'ecoatm.mechanical',judgmentId:'judgment.'+observation.recordHash,standardId:'ecoATM',standardVersion:'test-version',ruleSetHash:'a'.repeat(64),evidenceRefs:[observation.evidenceRef],observations:observation.observations,observationRefs:[observation.recordHash],sourceRefs:['test-source'],judgment:{result:'unknown',rationale:'Synthetic test candidate.'}});
  return {inspectionId,deviceId,reviewState,pins:{test:true}};
 };
 const service=await createPhoneInspectionService({dataRoot,observeImage,assessCandidate,...overrides});
 return {service,dataRoot,observeImage,assessCandidate};
}

test('persistent case flow preserves originals, requires review and exports the reviewed revision',async t=>{
 const {service,dataRoot,observeImage,assessCandidate}=await setup(t);
 const initial=await service.createInspection({deviceId:'GAL-TEST-001'});
 assert.equal(initial.revision,0);assert.equal(initial.report.ok,false);assert.deepEqual(initial.report.missingCheckIds,['ecoatm.mechanical']);
 const pending=await service.addImage({inspectionId:initial.inspectionId,...upload(0)});
 assert.equal(pending.checks[0].status,'pending');assert.equal(pending.report.ok,false);assert.equal(pending.images.length,1);
 const original=await service.readImage({inspectionId:initial.inspectionId,imageId:pending.images[0].id});assert.deepEqual(original.bytes,png);
 assert.equal(pending.images[0].note,'Original inspection note');assert.deepEqual(pending.images[0].annotations,[{x:.4,y:.5,r:.1}]);
 await assert.rejects(service.exportReport({inspectionId:initial.inspectionId,expectedRevision:pending.revision}),{code:'FINAL_REPORT_BLOCKED'});
 const current=pending.checks[0];
 const reviewed=await service.review({inspectionId:initial.inspectionId,expectedRevision:pending.revision,checkId:current.checkId,expectedJudgmentId:current.currentJudgmentId,decision:'amend',reason:'Synthetic human sees a defect.',amendedJudgment:{result:'N',rationale:'Synthetic correction.'}},{reviewer});
 assert.equal(reviewed.checks[0].judgment.result,'unknown');assert.equal(reviewed.checks[0].effectiveJudgment.result,'N');assert.equal(reviewed.report.ok,true);
 const exported=await service.exportReport({inspectionId:initial.inspectionId,expectedRevision:reviewed.revision});
 assert.equal(exported.report.results[0].originalJudgment.result,'unknown');assert.equal(exported.report.results[0].judgment.result,'N');
 const reportName=exported.downloadUrl.split('/').at(-1);
 assert.equal(JSON.parse((await service.readReport({inspectionId:initial.inspectionId,filename:reportName})).bytes).revision,reviewed.revision);
 const reopened=await createPhoneInspectionService({dataRoot,observeImage,assessCandidate});
 const projection=await reopened.getInspection({inspectionId:initial.inspectionId});
 assert.equal(projection.report.ok,true);assert.equal(projection.events.filter(e=>e.type==='human_review_applied').length,1);assert.equal(projection.events.filter(e=>e.type==='report_exported').length,1);
 assert.equal((await reopened.listInspections()).length,1);
});

test('replacement invalidates before observation and failed observation cannot retain a finalized current report',async t=>{
 const setupResult=await setup(t);const {service,dataRoot,assessCandidate}=setupResult;
 let projection=await service.createInspection({deviceId:'GAL-TEST-002'});projection=await service.addImage({inspectionId:projection.inspectionId,...upload(0)});
 const id=projection.inspectionId;const check=projection.checks[0];
 projection=await service.review({inspectionId:id,expectedRevision:projection.revision,checkId:check.checkId,expectedJudgmentId:check.currentJudgmentId,decision:'confirm',reason:'Synthetic confirmation.'},{reviewer});
 const oldRevision=projection.revision;
 const failing=await createPhoneInspectionService({dataRoot,assessCandidate,observeImage:async()=>{
  const during=await service.getInspection({inspectionId:id});assert.equal(during.report.ok,false);assert.equal(during.checks[0].status,'invalidated');
  throw Object.assign(new Error('Synthetic provider timeout.'),{code:'OBSERVATION_DEADLINE_EXCEEDED'});
 }});
 const failed=await failing.addImage({inspectionId:id,...upload(oldRevision)});
 assert.equal(failed.report.ok,false);assert.equal(failed.images.length,2);assert.equal(failed.images[1].status,'failed');assert.equal(failed.images[1].failure.code,'OBSERVATION_DEADLINE_EXCEEDED');
 assert.equal(failed.checks[0].status,'invalidated');assert.equal(failed.events.filter(e=>e.type==='human_review_applied').length,1);
 await assert.rejects(failing.exportReport({inspectionId:id,expectedRevision:failed.revision}),{code:'FINAL_REPORT_BLOCKED'});
});

test('request evidence then successful reassessment preserves history and needs a new human review',async t=>{
 const {service}=await setup(t);let p=await service.createInspection({deviceId:'GAL-TEST-003'});p=await service.addImage({inspectionId:p.inspectionId,...upload(0)});
 const oldId=p.checks[0].currentJudgmentId;
 p=await service.review({inspectionId:p.inspectionId,expectedRevision:p.revision,checkId:'ecoatm.mechanical',expectedJudgmentId:oldId,decision:'request_evidence',reason:'Need another view.'},{reviewer});assert.equal(p.checks[0].status,'request_evidence');
 p=await service.addImage({inspectionId:p.inspectionId,...upload(p.revision)});assert.equal(p.checks[0].status,'pending');assert.notEqual(p.checks[0].currentJudgmentId,oldId);assert.equal(p.images.length,2);assert.equal(p.report.ok,false);
 assert.equal(p.events.filter(e=>e.type==='agent_judgment_recorded').length,2);assert.equal(p.events.filter(e=>e.type==='human_review_applied').length,1);
 await assert.rejects(service.review({inspectionId:p.inspectionId,expectedRevision:p.revision,checkId:'ecoatm.mechanical',expectedJudgmentId:oldId,decision:'confirm',reason:'Stale.'},{reviewer}),{code:'STALE_JUDGMENT'});
});

test('stale uploads and implicit evidence merging are rejected without a model call',async t=>{
 let calls=0;const {service}=await setup(t,{observeImage:async()=>{calls++;throw Error('Should not run.');}});
 const p=await service.createInspection({deviceId:'GAL-TEST-004'});
 await assert.rejects(service.addImage({inspectionId:p.inspectionId,...upload(3)}),{code:'STALE_REVIEW_REVISION'});
 await assert.rejects(service.addImage({inspectionId:p.inspectionId,...upload(0,{evidenceMode:'append'})}),{code:'EVIDENCE_MODE_REQUIRED'});
 assert.equal(calls,0);assert.equal((await service.getInspection({inspectionId:p.inspectionId})).images.length,0);
 await assert.rejects(service.getInspection({inspectionId:'../outside'}),{code:'INSPECTION_NOT_FOUND'});
 await assert.rejects(service.readReport({inspectionId:p.inspectionId,filename:'../head.json'}),{code:'REPORT_NOT_FOUND'});
});

test('bound original bytes and server reviewer context cannot be supplied by the model',async t=>{
 const {service}=await setup(t,{observeImage:async({imageId})=>({image:{imageId,sha256:'0'.repeat(64)},evidenceRef:'sha256:bad'})});
 let p=await service.createInspection({deviceId:'GAL-TEST-005'});p=await service.addImage({inspectionId:p.inspectionId,...upload(0)});
 assert.equal(p.images[0].status,'failed');assert.equal(p.images[0].failure.code,'OBSERVATION_IMAGE_BINDING_INVALID');assert.equal(p.report.ok,false);
 await assert.rejects(service.review({inspectionId:p.inspectionId,expectedRevision:p.revision,reviewer,checkId:'ecoatm.mechanical',decision:'confirm',reason:'Spoof.'}),{code:'HUMAN_REVIEWER_REQUIRED'});
});

test('a concurrent report or review cannot race an in-flight reassessment',async t=>{
 let release,entered;const started=new Promise(resolve=>{entered=resolve;});const resume=new Promise(resolve=>{release=resolve;});
 const baseline=await setup(t);const {service,dataRoot,observeImage,assessCandidate}=baseline;
 let p=await service.createInspection({deviceId:'GAL-TEST-006'});p=await service.addImage({inspectionId:p.inspectionId,...upload(0)});
 const id=p.inspectionId;
 p=await service.review({inspectionId:id,expectedRevision:p.revision,checkId:'ecoatm.mechanical',expectedJudgmentId:p.checks[0].currentJudgmentId,decision:'confirm',reason:'Synthetic confirmation.'},{reviewer});
 const slow=await createPhoneInspectionService({dataRoot,assessCandidate,observeImage:async args=>{entered();await resume;return observeImage(args);}});
 const pending=slow.addImage({inspectionId:id,...upload(p.revision)});
 await started;
 const during=await service.getInspection({inspectionId:id});assert.equal(during.busy,true);assert.equal(during.report.ok,false);
 await assert.rejects(service.exportReport({inspectionId:id,expectedRevision:during.revision}),{code:'INSPECTION_BUSY'});
 await assert.rejects(service.review({inspectionId:id,expectedRevision:during.revision,checkId:'ecoatm.mechanical',expectedJudgmentId:p.checks[0].currentJudgmentId,decision:'confirm',reason:'Racing.'},{reviewer}),{code:'INSPECTION_BUSY'});
 release();const complete=await pending;assert.equal(complete.checks[0].status,'pending');assert.equal((await service.getInspection({inspectionId:id})).busy,false);
});
