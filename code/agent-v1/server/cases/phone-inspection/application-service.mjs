// Runtime inspection orchestration, deliberately separate from requirements chat.
// Review snapshots remain authoritative; UI projections never grant permission.
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,open,readFile,readdir,rename,rm,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {normalizeConversationImages} from '../../requirements/space/hci/image-evidence.mjs';
import {createInspectionReview,buildFinalReport} from './human-review.mjs';
import {initializeReviewSession,readReviewSession,reviewJudgment,invalidateReviewEvidence,recordReplacementJudgment,exportFinalReport} from './review-service.mjs';
import {loadEnvFile} from '../../model.mjs';
import {loadModelProviders,resolveSelection,modelSupportsImages} from '../../model-providers.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const CHECK='ecoatm.mechanical';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=(code,message)=>Object.assign(new Error(message),{code});
const idValid=value=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(value);
const textValid=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\u0000-\u001f]/u.test(value);
const readJson=async file=>JSON.parse(await readFile(file,'utf8'));
async function exclusiveJson(file,value){await writeFile(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});}
async function optionalJson(file){try{return await readJson(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
function requireRevision(state,revision){if(!Number.isSafeInteger(revision)||revision!==state.revision)throw fail('STALE_REVIEW_REVISION','Reload the current inspection before applying this action.');}
function modelConfiguration(){
 const env={...process.env};loadEnvFile(path.resolve(here,'../../../.env'),env);
 const registry=loadModelProviders(env),selected=resolveSelection(null,registry);
 const provider=registry.providers.find(item=>item.id===selected.provider),model=provider?.models.find(item=>item.id===selected.model);
 const selection={provider:selected.provider,model:selected.model,reasoningEffort:model?.reasoning?.efforts?.some(item=>item.id==='off')?'off':selected.reasoningEffort};
 return {selection,available:Boolean(provider?.configured&&model&&modelSupportsImages(selection,registry))};
}

export async function createPhoneInspectionService({dataRoot,observeImage,assessCandidate}={}){
 if(!textValid(dataRoot,4096))throw fail('CASE_DATA_ROOT_REQUIRED','An explicit case data root is required.');
 const root=path.resolve(dataRoot);await mkdir(root,{recursive:true});
 const configured=modelConfiguration();
 const capabilities=Object.freeze({checkIds:[CHECK],modelAvailable:observeImage?true:configured.available,evidenceMode:'single_image_reassessment',authentication:'local_operator'});
 const observe=observeImage??(async args=>{
  const {inspectImageV2,createObservationBudget}=await import('../../../../experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer-v2.mjs');
  return inspectImageV2({...args,selection:configured.selection,budget:createObservationBudget({maxCalls:1,timeoutMs:60000})});
 });
 const assess=assessCandidate??(async({inspectionId,deviceId,observation})=>{
  const [{assessMechanicalCandidate},{toMechanicalInput}]=await Promise.all([
   import('../../../../experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/pipeline.mjs'),
   import('../../../../experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer.mjs')]);
  return assessMechanicalCandidate({inspectionId,input:toMechanicalInput(observation,{deviceId}),observation});
 });
 function directory(inspectionId){if(!idValid(inspectionId))throw fail('INSPECTION_NOT_FOUND','The inspection does not exist.');return path.join(root,inspectionId);}
 async function metadata(inspectionId){try{return await readJson(path.join(directory(inspectionId),'inspection.json'));}catch(error){if(error.code==='ENOENT')throw fail('INSPECTION_NOT_FOUND','The inspection does not exist.');throw error;}}
 const reviewDirectory=inspectionId=>path.join(directory(inspectionId),'review');
 async function locked(inspectionId,operation){
  await metadata(inspectionId);const file=path.join(directory(inspectionId),'.application.lock');let handle;
  try{handle=await open(file,'wx');}catch(error){if(error.code==='EEXIST')throw fail('INSPECTION_BUSY','Another action is running for this inspection.');throw error;}
  try{await handle.writeFile(JSON.stringify({pid:process.pid,at:new Date().toISOString()}));return await operation();}
    catch(error){
     if(/STALE|BUSY|FINAL_REPORT_BLOCKED|JUDGMENT_INVALIDATED|REVIEW_ALREADY_SETTLED/.test(error.code??'')){
      try{error.projection=await getInspection({inspectionId});}catch{/* Preserve the owning error when recovery cannot be read. */}
     }
     throw error;
    }
    finally{await handle.close();await rm(file);}
 }
 async function imageRecords(inspectionId){
  const imagesRoot=path.join(directory(inspectionId),'images');let entries;
  try{entries=await readdir(imagesRoot,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return [];throw error;}
  const items=await Promise.all(entries.filter(entry=>entry.isDirectory()&&idValid(entry.name)).map(async entry=>{
   const image=await readJson(path.join(imagesRoot,entry.name,'metadata.json'));
   const outcome=await optionalJson(path.join(imagesRoot,entry.name,'outcome.json'));
   return {...image,...(outcome??{status:'processing'}),url:`/api/phone-inspection/${inspectionId}/images/${image.id}`};
  }));
  return items.sort((a,b)=>a.receivedAt.localeCompare(b.receivedAt)||a.id.localeCompare(b.id));
 }
 async function reportRecords(inspectionId){
  const reportsRoot=path.join(reviewDirectory(inspectionId),'final-reports');let entries;
  try{entries=await readdir(reportsRoot);}catch(error){if(error.code==='ENOENT')return [];throw error;}
  return Promise.all(entries.filter(name=>/^revision-\d+-[a-f0-9-]+\.json$/u.test(name)).map(async filename=>{
   const file=path.join(reportsRoot,filename),report=await readJson(file),info=await stat(file);
   return {id:'report.'+filename,type:'report_exported',at:info.birthtime.toISOString(),revision:report.revision,downloadUrl:`/api/phone-inspection/${inspectionId}/reports/${filename}`};
  }));
 }
 async function getInspection({inspectionId}={},attempt=0){
  const meta=await metadata(inspectionId),state=await readReviewSession({directory:reviewDirectory(inspectionId)});
  const images=await imageRecords(inspectionId),reports=await reportRecords(inspectionId);
  const checks=state.requiredCheckIds.map(checkId=>{
   const check=state.checks[checkId],current=check.judgments.find(item=>item.judgmentId===check.currentJudgmentId);
   return {checkId,currentJudgmentId:check.currentJudgmentId,status:current?.status??'missing',...(current??{})};
  });
  const history=state.history.map(entry=>{
   const original=state.checks[entry.checkId]?.judgments.find(item=>item.judgmentId===entry.judgmentId);
   return {...entry,id:`review.${entry.revision}`,type:entry.type,...(entry.type==='agent_judgment_recorded'?{judgment:original.judgment,evidenceRefs:original.evidenceRefs}:{} )};
  });
  const imageEvents=images.flatMap(image=>[
   {id:'upload.'+image.id,type:'image_uploaded',at:image.receivedAt,imageId:image.id,note:image.note,evidenceMode:image.evidenceMode},
   ...(image.status==='failed'?[{id:'failure.'+image.id,type:'observation_failed',at:image.finishedAt,imageId:image.id,failure:image.failure}]:[])
  ]);
  let busy=false;try{await stat(path.join(directory(inspectionId),'.application.lock'));busy=true;}catch(error){if(error.code!=='ENOENT')throw error;}
  const latest=await readReviewSession({directory:reviewDirectory(inspectionId)});
  if(latest.revision!==state.revision){
   if(attempt>=3)throw fail('INSPECTION_BUSY','The inspection is changing; reload its current state.');
   return getInspection({inspectionId},attempt+1);
  }
  return {...meta,revision:state.revision,busy,checks,report:buildFinalReport(state),images,events:[...imageEvents,...history,...reports].sort((a,b)=>a.at.localeCompare(b.at)||a.id.localeCompare(b.id)),capabilities};
 }
 async function createInspection({deviceId}={}){
  if(!textValid(deviceId,180))throw fail('INVALID_DEVICE_ID','A nonempty device identifier of at most 180 characters is required.');
  const inspectionId='GAL-'+randomUUID(),createdAt=new Date().toISOString(),dir=directory(inspectionId);
  await mkdir(dir);const meta={schema:'galaxy-runtime-inspection/1',inspectionId,deviceId:deviceId.trim(),createdAt,requiredCheckIds:[CHECK]};
  await initializeReviewSession({directory:reviewDirectory(inspectionId),state:createInspectionReview(meta)});
  await exclusiveJson(path.join(dir,'inspection.json'),meta);return getInspection({inspectionId});
 }
 async function listInspections(){
  const entries=await readdir(root,{withFileTypes:true}),items=[];
  for(const entry of entries){if(!entry.isDirectory()||!idValid(entry.name))continue;const value=await optionalJson(path.join(root,entry.name,'inspection.json'));if(value)items.push(value);}
  return items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 }
 async function addImage({inspectionId,expectedRevision,name,type,dataUrl,note='',annotations=[],evidenceMode}={}){
  if(evidenceMode!=='replace')throw fail('EVIDENCE_MODE_REQUIRED','Explicit single-image reassessment is required; multiple-image merging is not implemented.');
  const imageId='image-'+randomUUID();
  const [normalized]=normalizeConversationImages([{id:imageId,name,type,dataUrl,note,annotations}]);
  return locked(inspectionId,async()=>{
   const meta=await metadata(inspectionId),reviewDir=reviewDirectory(inspectionId);let state=await readReviewSession({directory:reviewDir});requireRevision(state,expectedRevision);
   const imageDir=path.join(directory(inspectionId),'images',imageId);await mkdir(imageDir,{recursive:true});
   const extension=({'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/gif':'.gif'})[type];
   const bytes=Buffer.from(normalized.dataUrl.slice(normalized.dataUrl.indexOf(',')+1),'base64'),filename='original'+extension;
   await writeFile(path.join(imageDir,filename),bytes,{flag:'wx'});
   const image={id:imageId,name:normalized.name,type,filename,sha256:sha(bytes),byteLength:bytes.length,width:normalized.width,height:normalized.height,note:normalized.note,annotations:normalized.annotations,evidenceHash:normalized.evidenceHash,evidenceMode,receivedAt:new Date().toISOString()};
   await exclusiveJson(path.join(imageDir,'metadata.json'),image);
   const current=state.checks[CHECK].judgments.find(item=>item.judgmentId===state.checks[CHECK].currentJudgmentId);
   try{
    if(current&&current.status!=='invalidated')state=await invalidateReviewEvidence({directory:reviewDir,expectedRevision:state.revision,evidenceRefs:current.evidenceRefs,reason:'A new image was explicitly submitted to replace the current Mechanical evidence basis.'});
    const archiveRoot=path.join(directory(inspectionId),'observations');await mkdir(archiveRoot,{recursive:true});
    const observation=await observe({imagePath:path.join(imageDir,filename),imageId,outDir:path.join(archiveRoot,imageId),archiveRoot});
    if(observation?.image?.imageId!==imageId||observation?.image?.sha256!==image.sha256)throw fail('OBSERVATION_IMAGE_BINDING_INVALID','The observation must bind the exact uploaded original bytes and image identity.');
    await exclusiveJson(path.join(imageDir,'observation.json'),observation);
    const candidate=await assess({inspectionId,deviceId:meta.deviceId,observation});
    if(candidate.inspectionId!==inspectionId||candidate.deviceId!==meta.deviceId||candidate.reviewState?.deviceId!==meta.deviceId||candidate.reviewState?.inspectionId!==inspectionId)throw fail('CANDIDATE_BINDING_INVALID','The assessment belongs to a different inspection or device.');
    const check=candidate.reviewState.checks?.[CHECK],judgment=check?.judgments.find(item=>item.judgmentId===check.currentJudgmentId);
    if(!judgment||judgment.status!=='pending'||judgment.reviews.length||!judgment.evidenceRefs.includes(observation.evidenceRef))throw fail('CANDIDATE_REVIEW_INVALID','Only a fresh, evidence-bound unreviewed candidate can enter the current session.');
    await exclusiveJson(path.join(imageDir,'candidate.json'),candidate);
    const {judgmentId,standardId,standardVersion,ruleSetHash,evidenceRefs,observations,observationRefs,sourceRefs,judgment:classification}=judgment;
    state=await recordReplacementJudgment({directory:reviewDir,expectedRevision:state.revision,judgment:{checkId:CHECK,judgmentId,standardId,standardVersion,ruleSetHash,evidenceRefs,observations,observationRefs,sourceRefs,judgment:classification}});
    await exclusiveJson(path.join(imageDir,'outcome.json'),{status:'pending_human_review',finishedAt:new Date().toISOString(),evidenceRef:observation.evidenceRef,judgmentId,revision:state.revision});
   }catch(error){
    const code=typeof error.code==='string'&&/^[A-Z][A-Z0-9_]{1,100}$/.test(error.code)?error.code:'IMAGE_ASSESSMENT_FAILED';
    await exclusiveJson(path.join(imageDir,'outcome.json'),{status:'failed',finishedAt:new Date().toISOString(),failure:{code,message:'The image could not be evaluated. Original evidence and available model artifacts were retained.'}});
   }
   return getInspection({inspectionId});
  });
 }
 async function review(input={},context={}){
  if(!context.reviewer||context.reviewer.role!=='human'||!textValid(context.reviewer.id,180))throw fail('HUMAN_REVIEWER_REQUIRED','Server-established human reviewer context is required.');
  return locked(input.inspectionId,async()=>{
   const {inspectionId,expectedRevision,checkId,expectedJudgmentId,decision,reason,amendedJudgment}=input;
   await reviewJudgment({directory:reviewDirectory(inspectionId),expectedRevision,checkId,expectedJudgmentId,decision,reason,...(amendedJudgment?{amendedJudgment}:{})},context);
   return getInspection({inspectionId});
  });
 }
 async function exportReport({inspectionId,expectedRevision}={}){
  return locked(inspectionId,async()=>{
   const {report,file}=await exportFinalReport({directory:reviewDirectory(inspectionId),expectedRevision});
   return {report,downloadUrl:`/api/phone-inspection/${inspectionId}/reports/${path.basename(file)}`,projection:await getInspection({inspectionId})};
  });
 }
 async function readImage({inspectionId,imageId}={}){
  await metadata(inspectionId);if(!idValid(imageId))throw fail('IMAGE_NOT_FOUND','The image does not exist.');
  const image=(await imageRecords(inspectionId)).find(item=>item.id===imageId);if(!image)throw fail('IMAGE_NOT_FOUND','The image does not exist.');
  const bytes=await readFile(path.join(directory(inspectionId),'images',imageId,image.filename));if(sha(bytes)!==image.sha256)throw fail('EVIDENCE_CORRUPT','The image no longer matches the saved evidence hash.');
  return {bytes,type:image.type,name:image.name};
 }
 async function readReport({inspectionId,filename}={}){
  await metadata(inspectionId);if(typeof filename!=='string'||!/^revision-\d+-[a-f0-9-]+\.json$/u.test(filename))throw fail('REPORT_NOT_FOUND','The report does not exist.');
  try{const bytes=await readFile(path.join(reviewDirectory(inspectionId),'final-reports',filename));return {bytes,type:'application/json',name:filename};}
  catch(error){if(error.code==='ENOENT')throw fail('REPORT_NOT_FOUND','The report does not exist.');throw error;}
 }
 return {capabilities,dataRoot:root,listInspections,createInspection,getInspection,addImage,review,exportReport,readImage,readReport};
}
