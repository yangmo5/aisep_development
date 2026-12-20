// Trusted acquisition/review orchestration. All business classification calls
// go through the injected checked generated adapter; there is no native grader.
import {mkdir,readFile,writeFile,readdir,lstat,realpath,open,unlink,link,rename} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {canonicalHash} from '../../requirements/identity.mjs';
import {normalizeConversationImages} from '../../requirements/space/hci/image-evidence.mjs';
import {createInspectionReview,buildFinalReport} from '../phone-inspection/human-review.mjs';
import * as reviewStore from '../phone-inspection/review-service.mjs';
import {ECOATM_STANDARD,ECOATM_SOURCE_DESCRIPTORS,ECOATM_POLICIES,COMPONENTS,CHECK_IDS,ALPHA_SOURCE_TABLE,sourceRefsFor} from './standard-contract.mjs';
import {plain,text,safeId,fail,jsonData,validateAcquisition,validateObservations,assessEvidenceCompatibility} from './evidence-contract.mjs';
import {createInspectionBatchService} from './batch-service.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
const english=value=>text(value)&&/[A-Za-z]/u.test(value)&&!/[^\p{Script=Latin}\p{Mark}\P{Letter}]/u.test(value);
const apiRoot='/api/phone-inspection-v2';
const current=check=>check.judgments.find(item=>item.judgmentId===check.currentJudgmentId)??null;
const effective=item=>['confirmed','amended'].includes(item?.status)?item.effectiveJudgment??item.judgment:null;
const checkedRevision=(state,revision)=>{if(!Number.isSafeInteger(revision)||revision!==state.revision)throw fail('STALE_REVIEW_REVISION','The inspection changed; reload before applying this operation.');};
const failure=error=>({code:/^[A-Z][A-Z0-9_]{1,100}$/u.test(error?.code??'')?error.code:'ASSESSMENT_FAILED',message:'The operation failed. Original evidence and available assessment artifacts were retained.'});
// Windows may deny replacing head.json while another read handle is open.
// Serialize the existing store calls, while allowing reads during model work.
const reviewAccess=new Map();
async function reviewOperation(method,input,context){const key=path.resolve(input.directory),previous=reviewAccess.get(key)??Promise.resolve(),pending=previous.catch(()=>{}).then(()=>reviewStore[method](input,context));reviewAccess.set(key,pending);try{return await pending;}finally{if(reviewAccess.get(key)===pending)reviewAccess.delete(key);}}
const initializeReviewSession=input=>reviewOperation('initializeReviewSession',input);
const readReviewSession=input=>reviewOperation('readReviewSession',input);
const recordReplacementJudgment=input=>reviewOperation('recordReplacementJudgment',input);
const invalidateReviewEvidence=input=>reviewOperation('invalidateReviewEvidence',input);
const reviewJudgment=(input,context)=>reviewOperation('reviewJudgment',input,context);

export async function createPhoneInspectionV2Service({dataRoot,adapter,assessor,observeImage}={}){
 if(typeof dataRoot!=='string'||!dataRoot.trim())throw fail('DATA_ROOT_REQUIRED','An explicit isolated data directory is required.');
 if(adapter&&assessor&&adapter!==assessor)throw fail('CLASSIFIER_ADAPTER_INVALID','Supply one classifier adapter.');
 const classifier=adapter??assessor;
 if(classifier!==undefined&&(!plain(classifier)||typeof classifier.assessComponent!=='function'||typeof classifier.assembleGrade!=='function'))throw fail('CLASSIFIER_ADAPTER_INVALID','A classifier adapter must assess components and assemble grades.');
 if(observeImage!==undefined&&typeof observeImage!=='function')throw fail('OBSERVER_INVALID','The image observer must be a function.');
 const requested=path.resolve(dataRoot);await mkdir(requested,{recursive:true});
 if((await lstat(requested)).isSymbolicLink())throw fail('DATA_ROOT_INVALID','The data root cannot be a symbolic link.');
 const root=await realpath(requested),adapterIdentity=jsonData(classifier?.identity??{}),adapterIdentityHash=canonicalHash(adapterIdentity);
 const capabilities=Object.freeze({schema:'galaxy-phone-inspection-capabilities/2',checkIds:[...CHECK_IDS],standardIds:['ecoatm'],classifierAvailable:!!classifier,imageObserverAvailable:!!observeImage,evidenceMode:'typed_physical_records_and_retained_images',authentication:'local_operator',adapterIdentity});

 async function fileJson(file,{optional=false}={}){
  try{const info=await lstat(file);if(info.isSymbolicLink()||!info.isFile()||info.size>12*1024*1024)throw fail('EVIDENCE_CORRUPT','A saved record is not a bounded regular JSON file.');return jsonData(JSON.parse(await readFile(file,'utf8')));}
  catch(error){if(optional&&error.code==='ENOENT')return null;if(error instanceof SyntaxError)throw fail('EVIDENCE_CORRUPT','A saved record is not valid JSON.');throw error;}
 }
 async function save(file,value){
  const temporary=path.join(path.dirname(file),'.pending-'+randomUUID());
  try{await writeFile(temporary,JSON.stringify(jsonData(value),null,2)+'\n',{flag:'wx'});await link(temporary,file);}finally{await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
 }
 async function inspectionDirectory(inspectionId){
  if(!safeId(inspectionId))throw fail('INSPECTION_NOT_FOUND','The inspection does not exist.');
  const directory=path.join(root,inspectionId);
  try{const info=await lstat(directory),actual=await realpath(directory);if(info.isSymbolicLink()||!info.isDirectory()||!actual.startsWith(root+path.sep))throw fail('EVIDENCE_CORRUPT','The saved inspection directory is invalid.');return directory;}
  catch(error){if(error.code==='ENOENT')throw fail('INSPECTION_NOT_FOUND','The inspection does not exist.');throw error;}
 }
 async function metadata(inspectionId){const directory=await inspectionDirectory(inspectionId),meta=await fileJson(path.join(directory,'inspection.json'));if(meta.schema!=='galaxy-runtime-inspection/2'||meta.inspectionId!==inspectionId||!text(meta.deviceId,180)||canonicalHash(meta.requiredCheckIds)!==canonicalHash(CHECK_IDS))throw fail('EVIDENCE_CORRUPT','The saved inspection metadata is invalid.');return meta;}
 const reviewDir=inspectionId=>path.join(root,inspectionId,'review');
 async function locked(inspectionId,operation){
  const directory=await inspectionDirectory(inspectionId),lockPath=path.join(directory,'.application-v2.lock');let handle;
  try{handle=await open(lockPath,'wx');}catch(error){if(error.code==='EEXIST')throw fail('INSPECTION_BUSY','Another inspection operation is in progress.');throw error;}
  try{return await operation(directory);}finally{await handle.close();await unlink(lockPath);}
 }
 async function listSaved(inspectionId,name){
  const parent=path.join(await inspectionDirectory(inspectionId),name);let entries;
  try{const info=await lstat(parent);if(info.isSymbolicLink()||!info.isDirectory())throw fail('EVIDENCE_CORRUPT','A saved evidence collection is invalid.');entries=await readdir(parent,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return [];throw error;}
  return {parent,entries};
 }
 async function imagesFor(inspectionId){
  const collection=await listSaved(inspectionId,'images');if(Array.isArray(collection))return [];
  const images=[];
  for(const entry of collection.entries){if(!entry.isDirectory()||!safeId(entry.name))continue;const image=await fileJson(path.join(collection.parent,entry.name,'metadata.json'));const {recordHash,...core}=image;if(image.id!==entry.name||image.inspectionId!==inspectionId||recordHash!==canonicalHash(core)||!hash(image.sha256)||!/^original\.(?:png|jpg|webp|gif)$/u.test(image.filename))throw fail('EVIDENCE_CORRUPT','Saved image metadata no longer matches its original identity.');images.push({...image,url:`${apiRoot}/${inspectionId}/images/${image.id}`,...((await fileJson(path.join(collection.parent,entry.name,'outcome.json'),{optional:true}))??{})});}
  return images.sort((a,b)=>a.sequence-b.sequence);
 }
 async function evidenceFor(inspectionId,{withOutcome=true}={}){
  const collection=await listSaved(inspectionId,'evidence');if(Array.isArray(collection))return [];
  const records=[];
  for(const entry of collection.entries){if(!entry.isDirectory()||!safeId(entry.name))continue;const record=await fileJson(path.join(collection.parent,entry.name,'record.json')), {recordHash,evidenceRef,...core}=record;
   if(record.recordId!==entry.name||record.inspectionId!==inspectionId||recordHash!==canonicalHash(core)||evidenceRef!==`sha256:${recordHash}`||!COMPONENTS.includes(record.component))throw fail('EVIDENCE_CORRUPT','Saved acquisition evidence no longer matches its hash or inspection.');
   records.push(withOutcome?{...record,outcome:(await fileJson(path.join(collection.parent,entry.name,'outcome.json'),{optional:true}))??{status:'processing'}}:record);
  }
  return records.sort((a,b)=>a.sequence-b.sequence);
 }
 async function reportsFor(inspectionId){
  const collection=await listSaved(inspectionId,'reports');if(Array.isArray(collection))return [];
  const reports=[];
  for(const entry of collection.entries){if(!entry.isFile()||!/^revision-\d+-[a-f0-9-]+\.json$/u.test(entry.name))continue;const record=await fileJson(path.join(collection.parent,entry.name)),{recordHash,...core}=record;if(recordHash!==canonicalHash(core)||record.inspectionId!==inspectionId)throw fail('REPORT_CORRUPT','A saved report no longer matches its immutable content.');reports.push({filename:entry.name,revision:record.revision,createdAt:record.createdAt,downloadUrl:`${apiRoot}/${inspectionId}/reports/${entry.name}`});}
  return reports.sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
 }
 async function flatRecords(inspectionId,name){
  const collection=await listSaved(inspectionId,name);if(Array.isArray(collection))return [];
  const records=[];for(const entry of collection.entries){if(!entry.isFile()||!entry.name.endsWith('.json'))continue;const record=await fileJson(path.join(collection.parent,entry.name)),{recordHash,...core}=record;if(recordHash!==canonicalHash(core))throw fail('EVIDENCE_CORRUPT','A saved feedback or assessment receipt no longer matches its content.');records.push(record);}
  return records.sort((a,b)=>(a.createdAt??a.outcome?.finishedAt??'').localeCompare(b.createdAt??b.outcome?.finishedAt??''));
 }
 async function verifyImages(inspectionId,ids){
  const all=await imagesFor(inspectionId),images=[];
  for(const id of ids){const image=all.find(item=>item.id===id);if(!image)throw fail('IMAGE_NOT_FOUND','An acquisition refers to an image outside this inspection.');await readImage({inspectionId,imageId:id});images.push({id,sha256:image.sha256,evidenceHash:image.evidenceHash,recordHash:image.recordHash,note:image.note,annotations:image.annotations});}
  return images;
 }
 function eligibility(state,records){
  const reviewed=buildFinalReport(state),reasons=[];
  if(!reviewed.ok)reasons.push('component_review_incomplete');
  const components=[],basis=[];
  for(const component of COMPONENTS){const checkId='ecoatm.'+component,item=current(state.checks[checkId]),judgment=effective(item);if(!judgment||!['Y','N'].includes(judgment.result)){reasons.push('component_result_unavailable:'+component);continue;}
   const record=records.find(record=>record.recordId===item.observations.recordId);
   if(!record||record.recordHash!==item.observations.recordHash||!item.evidenceRefs.includes(record.evidenceRef))throw fail('EVIDENCE_CORRUPT','A component judgment lost its acquisition evidence binding.');
   if(item.observations.classifier?.adapterIdentityHash!==adapterIdentityHash)reasons.push('classifier_identity_changed:'+component);
   basis.push(record);components.push({checkId,judgmentId:item.judgmentId,result:judgment.result,reviewRevision:item.reviews[0]?.basedOnRevision??null,evidenceRefs:[...item.evidenceRefs],recordHash:record.recordHash});
  }
  const compatibility=assessEvidenceCompatibility(basis);if(!compatibility.ok)reasons.push('evidence_incompatible');
  return {ok:reasons.length===0,reasons:[...new Set(reasons)],components,tuple:components.length===3?components.map(item=>item.result).join(''):null,compatibility,reviewed};
 }
 async function gradeFor(inspectionId,state,records){
  const ready=eligibility(state,records);if(!ready.ok)return {schema:'galaxy-derived-alpha/2',status:'unavailable',alpha:null,tuple:null,reasons:ready.reasons,reviewRevision:state.revision};
  const saved=await fileJson(path.join(root,inspectionId,'grades',`revision-${state.revision}.json`),{optional:true});
  if(saved){const {recordHash,...core}=saved;if(recordHash!==canonicalHash(core)||saved.inspectionId!==inspectionId||saved.reviewRevision!==state.revision||saved.inputHash!==canonicalHash({tuple:ready.tuple,components:ready.components})||saved.alpha!==ALPHA_SOURCE_TABLE[ready.tuple]||saved.adapterIdentityHash!==adapterIdentityHash)throw fail('GRADE_CORRUPT','The saved generated alpha no longer matches its reviewed component dependencies.');return saved;}
  const failed=await fileJson(path.join(root,inspectionId,'grades',`failure-${state.revision}.json`),{optional:true});
  return {schema:'galaxy-derived-alpha/2',status:'unavailable',alpha:null,tuple:null,reasons:['generated_grade_unavailable'],reviewRevision:state.revision,...(failed?{failure:failed.failure}:{})};
 }
 async function maybeAssemble(inspectionId){
  const state=await readReviewSession({directory:reviewDir(inspectionId)}),records=await evidenceFor(inspectionId),ready=eligibility(state,records);if(!ready.ok)return;
  const dir=path.join(root,inspectionId,'grades');await mkdir(dir,{recursive:true});
  if(await fileJson(path.join(dir,`revision-${state.revision}.json`),{optional:true}))return;
  try{
   if(!classifier)throw fail('CLASSIFIER_UNAVAILABLE','The checked generated classifier is unavailable.');
   const meta=await metadata(inspectionId),input={inspectionId,deviceId:meta.deviceId,tuple:ready.tuple,components:ready.components,reviewRevision:state.revision,evidenceCompatibility:ready.compatibility},result=jsonData(await classifier.assembleGrade(jsonData(input)));
   if(!plain(result)||result.tuple!==ready.tuple||result.alpha!==ALPHA_SOURCE_TABLE[ready.tuple]||result.inputHash!==canonicalHash({tuple:ready.tuple,components:ready.components})||!hash(result.ruleSetHash)||!english(result.rationale)||!plain(result.pins))throw fail('GRADE_BINDING_INVALID','The generated alpha must match the exact reviewed tuple, source lookup and invocation hash.');
   const latest=await readReviewSession({directory:reviewDir(inspectionId)});checkedRevision(latest,state.revision);
   const core={schema:'galaxy-derived-alpha/2',status:'available',inspectionId,deviceId:meta.deviceId,tuple:result.tuple,alpha:result.alpha,rationale:result.rationale,ruleSetHash:result.ruleSetHash,pins:result.pins,inputHash:result.inputHash,reviewRevision:state.revision,components:ready.components,evidenceCompatibility:ready.compatibility,sourceRefs:sourceRefsFor('alpha'),adapterIdentityHash,createdAt:new Date().toISOString(),origin:'generated_derivation_of_human_reviewed_components'};
   await save(path.join(dir,`revision-${state.revision}.json`),{...core,recordHash:canonicalHash(core)});
  }catch(error){const target=path.join(dir,`failure-${state.revision}.json`);if(!await fileJson(target,{optional:true}))await save(target,{schema:'galaxy-derived-alpha-failure/2',inspectionId,reviewRevision:state.revision,failure:failure(error),createdAt:new Date().toISOString()});}
 }
 async function invalidateDependent(inspectionId,state,component,reason){
  if(!['power','lcd'].includes(component))return state;
  const mechanical=current(state.checks['ecoatm.mechanical']);if(!mechanical||mechanical.status==='invalidated')return state;
  const refs=(mechanical.observations.dependencyBasis??[]).filter(item=>item.checkId==='ecoatm.'+component).map(item=>item.reference);
  return refs.length?invalidateReviewEvidence({directory:reviewDir(inspectionId),expectedRevision:state.revision,evidenceRefs:refs,reason}):state;
 }
 function assessmentInput(state,record){
  const observations={...record.observations},dependencyBasis=[];
  if(record.component==='mechanical'&&observations.visible_bend!=='absent'){
   for(const component of ['power','lcd']){const checkId='ecoatm.'+component,item=current(state.checks[checkId]),judgment=effective(item),reference=item?`basis:${item.judgmentId}:review-${item.reviews.length}`:`basis:${checkId}:missing-at-${state.revision}`;
    dependencyBasis.push({checkId,judgmentId:item?.judgmentId??null,result:judgment?.result??'unknown',status:item?.status??'missing',reference,evidenceRefs:item?.evidenceRefs??[]});
    if(component==='lcd'){const supplied=observations.lcd_category,reviewed=judgment?.result??'unknown';observations.lcd_category=supplied==='contradictory'||supplied!=='unknown'&&reviewed!=='unknown'&&supplied!==reviewed?'contradictory':reviewed;}
   }
  }else if(record.component==='mechanical')observations.lcd_category='unknown';
  return {input:Object.fromEntries(Object.entries({deviceId:record.deviceId,evidenceRef:record.evidenceRef,...observations}).map(([key,value])=>['assess.'+key,value])),dependencyBasis};
 }
 async function assessRecord(inspectionId,record,state,{replaceEvidence=false}={}){
  const checkId='ecoatm.'+record.component,old=current(state.checks[checkId]);
  if(old){const refs=replaceEvidence?[old.observations.evidenceRef]:[`assessment:${old.judgmentId}`];state=await invalidateReviewEvidence({directory:reviewDir(inspectionId),expectedRevision:state.revision,evidenceRefs:refs,reason:replaceEvidence?'New physical evidence replaces this component acquisition.':'The component is being reassessed against its retained current evidence.'});}
  state=await invalidateDependent(inspectionId,state,record.component,'An upstream component assessment changed the Mechanical bend evidence basis.');
  const {input,dependencyBasis}=assessmentInput(state,record),attemptId='attempt-'+randomUUID(),attemptDir=path.join(root,inspectionId,'attempts');await mkdir(attemptDir,{recursive:true});
  const request={inspectionId,deviceId:record.deviceId,component:record.component,checkId,input,evidenceRecord:record,dependencyBasis};let outcome;
  try{
   if(!classifier)throw fail('CLASSIFIER_UNAVAILABLE','The checked generated component classifier is unavailable.');
   const candidate=jsonData(await classifier.assessComponent(jsonData(request)));
   if(!plain(candidate)||!['Y','N','unknown'].includes(candidate.result)||!english(candidate.rationale)||!hash(candidate.ruleSetHash)||candidate.inputHash!==canonicalHash(input)||!plain(candidate.pins))throw fail('CANDIDATE_BINDING_INVALID','The generated candidate must bind the exact invocation, supported result, English rationale and immutable ruleset.');
   const latest=await readReviewSession({directory:reviewDir(inspectionId)});checkedRevision(latest,state.revision);
   const judgmentId='judgment.'+randomUUID(),evidenceRefs=[record.evidenceRef,`assessment:${judgmentId}`,...record.images.map(image=>`image:${image.id}@sha256:${image.sha256}`),...dependencyBasis.flatMap(item=>[item.reference,...item.evidenceRefs])];
   const judgment={checkId,judgmentId,standardId:'ecoatm',standardVersion:ECOATM_STANDARD.standardVersion,ruleSetHash:candidate.ruleSetHash,evidenceRefs:[...new Set(evidenceRefs)],sourceRefs:sourceRefsFor(record.component),observationRefs:[record.recordHash],observations:{recordId:record.recordId,recordHash:record.recordHash,evidenceRef:record.evidenceRef,acquisition:record.observations,provenance:record.provenance,note:record.note,images:record.images,dependencyBasis,effectiveInput:input,classifier:{adapterIdentityHash,inputHash:candidate.inputHash,pins:candidate.pins}},judgment:{result:candidate.result,rationale:candidate.rationale}};
   const updated=await recordReplacementJudgment({directory:reviewDir(inspectionId),expectedRevision:state.revision,judgment});
   outcome={status:'pending_human_review',attemptId,judgmentId,revision:updated.revision,finishedAt:new Date().toISOString()};
   const receipt={schema:'galaxy-assessment-attempt/2',request,candidate,judgment,outcome};await save(path.join(attemptDir,attemptId+'.json'),{...receipt,recordHash:canonicalHash(receipt)});
  }catch(error){outcome={status:'failed',attemptId,failure:failure(error),finishedAt:new Date().toISOString()};const receipt={schema:'galaxy-assessment-attempt/2',request,outcome};await save(path.join(attemptDir,attemptId+'.json'),{...receipt,recordHash:canonicalHash(receipt)});}
  return outcome;
 }
 async function persistRecord(inspectionId,acquisition,images,extras={}){
  const meta=await metadata(inspectionId),prior=await evidenceFor(inspectionId),recordId='evidence-'+randomUUID(),parent=path.join(root,inspectionId,'evidence'),dir=path.join(parent,'.pending-'+recordId);await mkdir(dir,{recursive:true});
  const core={schema:'galaxy-component-evidence/2',recordId,inspectionId,deviceId:meta.deviceId,sequence:prior.length,createdAt:new Date().toISOString(),component:acquisition.component,observations:acquisition.observations,provenance:acquisition.provenance,note:acquisition.note,images,...extras},recordHash=canonicalHash(core),record={...core,recordHash,evidenceRef:`sha256:${recordHash}`};
  await save(path.join(dir,'record.json'),record);await rename(dir,path.join(parent,recordId));return record;
 }
 async function getInspection({inspectionId}={},attempt=0){
  const meta=await metadata(inspectionId),state=await readReviewSession({directory:reviewDir(inspectionId)}),records=await evidenceFor(inspectionId),images=await imagesFor(inspectionId),reports=await reportsFor(inspectionId),notes=await flatRecords(inspectionId,'notes'),attempts=await flatRecords(inspectionId,'attempts'),grade=await gradeFor(inspectionId,state,records),ready=eligibility(state,records);
  const checks=CHECK_IDS.map(checkId=>{const check=state.checks[checkId],item=current(check);return {checkId,currentJudgmentId:check.currentJudgmentId,status:item?.status??'missing',...(item??{}),history:check.judgments};});
  const events=[...records.map(record=>({id:record.recordId,type:'evidence_submitted',at:record.createdAt,component:record.component,recordId:record.recordId,note:record.note,status:record.outcome.status})),...images.map(image=>({id:image.id,type:'image_uploaded',at:image.receivedAt,imageId:image.id,note:image.note})),...notes.map(note=>({id:note.id,type:'note_added',at:note.createdAt,note:note.note,operator:note.operator})),...attempts.filter(attempt=>attempt.outcome.status==='failed').map(attempt=>({id:attempt.outcome.attemptId,type:'assessment_failed',at:attempt.outcome.finishedAt,component:attempt.request.component,failure:attempt.outcome.failure})),...state.history.map(item=>({...item,id:'review-'+item.revision})),...reports.map(report=>({id:report.filename,type:'report_exported',at:report.createdAt,...report}))].sort((a,b)=>a.at.localeCompare(b.at)||a.id.localeCompare(b.id));
  const latest=await readReviewSession({directory:reviewDir(inspectionId)});if(latest.revision!==state.revision){if(attempt>=3)throw fail('INSPECTION_BUSY','The inspection changed while its state was being read.');return getInspection({inspectionId},attempt+1);}
  let busy=false;try{await lstat(path.join(root,inspectionId,'.application-v2.lock'));busy=true;}catch(error){if(error.code!=='ENOENT')throw error;}
  return {...meta,revision:state.revision,busy,checks,evidence:records,images,reports,notes,attempts,events,grade,compatibility:ready.compatibility,report:{...ready.reviewed,ok:ready.ok&&grade.status==='available',status:ready.ok&&grade.status==='available'?'ready':'blocked',blockers:[...ready.reasons,...(grade.status==='available'?[]:grade.reasons??[])]},capabilities};
 }
 async function createInspection({deviceId}={}){
  if(!text(deviceId,180))throw fail('DEVICE_ID_INVALID','A device identifier of at most 180 characters is required.');
  const inspectionId='GAL2-'+randomUUID(),dir=path.join(root,'.pending-'+inspectionId),meta={schema:'galaxy-runtime-inspection/2',inspectionId,deviceId,createdAt:new Date().toISOString(),acquisitionSessionId:'session-'+randomUUID(),requiredCheckIds:[...CHECK_IDS],standardIds:['ecoatm']};await mkdir(dir);
  await initializeReviewSession({directory:path.join(dir,'review'),state:createInspectionReview(meta)});await save(path.join(dir,'inspection.json'),meta);await rename(dir,path.join(root,inspectionId));return getInspection({inspectionId});
 }
 async function listInspections(){const entries=await readdir(root,{withFileTypes:true}),items=[];for(const entry of entries){if(entry.isDirectory()&&entry.name.startsWith('GAL2-')&&safeId(entry.name))items.push(await metadata(entry.name));}return items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));}
 async function submitEvidence(input={},context={}){
  const acquisition=validateAcquisition({component:input.component,observations:input.observations,provenance:input.provenance,...(input.imageIds===undefined?{}:{imageIds:input.imageIds}),...(input.note===undefined?{}:{note:input.note})},{operator:context.operator});
  await locked(input.inspectionId,async()=>{let state=await readReviewSession({directory:reviewDir(input.inspectionId)});checkedRevision(state,input.expectedRevision);const images=await verifyImages(input.inspectionId,acquisition.imageIds),record=await persistRecord(input.inspectionId,acquisition,images),outcome=await assessRecord(input.inspectionId,record,state,{replaceEvidence:true});await save(path.join(root,input.inspectionId,'evidence',record.recordId,'outcome.json'),outcome);await maybeAssemble(input.inspectionId);});
  return getInspection({inspectionId:input.inspectionId});
 }
 async function reassess({inspectionId,expectedRevision,component}={}){
  if(!COMPONENTS.includes(component))throw fail('COMPONENT_INVALID','Choose power, lcd or mechanical.');
  // Classifier requests use the exact validated record, without UI-only outcomes.
  await locked(inspectionId,async()=>{const state=await readReviewSession({directory:reviewDir(inspectionId)});checkedRevision(state,expectedRevision);const record=(await evidenceFor(inspectionId,{withOutcome:false})).findLast(item=>item.component===component);if(!record)throw fail('EVIDENCE_REQUIRED','Save component evidence before requesting assessment.');await verifyImages(inspectionId,record.images.map(image=>image.id));await assessRecord(inspectionId,record,state);await maybeAssemble(inspectionId);});return getInspection({inspectionId});
 }
 async function review(input={},context={}){
  if(!context.reviewer||context.reviewer.role!=='human'||!text(context.reviewer.id,180))throw fail('HUMAN_REVIEWER_REQUIRED','The server must establish an actual human reviewer identity.');
  await locked(input.inspectionId,async()=>{let state=await reviewJudgment({directory:reviewDir(input.inspectionId),expectedRevision:input.expectedRevision,checkId:input.checkId,expectedJudgmentId:input.expectedJudgmentId,decision:input.decision,reason:input.reason,...(input.amendedJudgment===undefined?{}:{amendedJudgment:input.amendedJudgment})},{reviewer:context.reviewer});state=await invalidateDependent(input.inspectionId,state,input.checkId?.replace(/^ecoatm\./u,''),'Human review changed an upstream Mechanical bend evidence basis.');await maybeAssemble(input.inspectionId);});return getInspection({inspectionId:input.inspectionId});
 }
 async function addImage(input={}){
  if(!safeId(input.sessionId))throw fail('PROVENANCE_INVALID','Supply the acquisition session for this image.');
  const imageId='image-'+randomUUID(),[normalized]=normalizeConversationImages([{id:imageId,name:input.name,type:input.type,dataUrl:input.dataUrl,note:input.note??'',annotations:input.annotations??[]}]);
  await locked(input.inspectionId,async()=>{
   let state=await readReviewSession({directory:reviewDir(input.inspectionId)});checkedRevision(state,input.expectedRevision);const sequence=(await imagesFor(input.inspectionId)).length,imageParent=path.join(root,input.inspectionId,'images'),temporary=path.join(imageParent,'.pending-'+imageId),dir=path.join(imageParent,imageId);await mkdir(temporary,{recursive:true});
   const extension=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'})[normalized.type],bytes=Buffer.from(normalized.dataUrl.split(',')[1],'base64'),filename='original.'+extension;
   await writeFile(path.join(temporary,filename),bytes,{flag:'wx'});const core={schema:'galaxy-original-image/2',id:imageId,inspectionId:input.inspectionId,sequence,name:normalized.name,type:normalized.type,filename,sha256:sha(bytes),byteLength:bytes.length,width:normalized.width,height:normalized.height,note:normalized.note,annotations:normalized.annotations,evidenceHash:normalized.evidenceHash,sessionId:input.sessionId,receivedAt:new Date().toISOString()};await save(path.join(temporary,'metadata.json'),{...core,recordHash:canonicalHash(core)});await rename(temporary,dir);
   let outcome={status:'retained'};
   if(input.observe===true){
    try{
     if(!observeImage)throw fail('IMAGE_OBSERVER_UNAVAILABLE','A checked image observer is unavailable.');
     const archiveRoot=path.join(root,input.inspectionId,'observations');await mkdir(archiveRoot,{recursive:true});const outDir=path.join(archiveRoot,imageId),observation=jsonData(await observeImage({imagePath:path.join(dir,filename),imageId,outDir,archiveRoot}));
     if(observation.image?.imageId!==imageId||observation.image?.sha256!==core.sha256)throw fail('OBSERVATION_IMAGE_BINDING_INVALID','The observer must bind the exact retained original image bytes.');
     const {toMechanicalInput}=await import('../../../../experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer.mjs'),meta=await metadata(input.inspectionId),parameters=toMechanicalInput(observation,{deviceId:meta.deviceId}),observations=Object.fromEntries(Object.entries(parameters).filter(([key])=>!['assess.deviceId','assess.evidenceRef'].includes(key)).map(([key,value])=>[key.slice(7),value]));validateObservations('mechanical',observations);
     const acquisition={component:'mechanical',observations,provenance:{method:'image_observation',observedAt:new Date().toISOString(),sessionId:input.sessionId,operator:{id:'image-observer',role:'agent'}},note:normalized.note},record=await persistRecord(input.inspectionId,acquisition,await verifyImages(input.inspectionId,[imageId]),{observerRecord:observation});
     const assessed=await assessRecord(input.inspectionId,record,state,{replaceEvidence:true});await save(path.join(root,input.inspectionId,'evidence',record.recordId,'outcome.json'),assessed);outcome={...assessed,recordId:record.recordId};
    }catch(error){outcome={status:'failed',failure:failure(error)};}
   }
   await save(path.join(dir,'outcome.json'),outcome);
  });return getInspection({inspectionId:input.inspectionId});
 }
 async function addNote({inspectionId,expectedRevision,note}={},context={}){
  if(!context.operator||context.operator.role!=='human'||!text(context.operator.id,180))throw fail('HUMAN_OPERATOR_REQUIRED','An authenticated human operator is required.');
  if(!text(note,4000))throw fail('NOTE_INVALID','A nonempty note of at most 4000 characters is required.');
  await locked(inspectionId,async()=>{const state=await readReviewSession({directory:reviewDir(inspectionId)});checkedRevision(state,expectedRevision);const dir=path.join(root,inspectionId,'notes');await mkdir(dir,{recursive:true});const id='note-'+randomUUID(),core={schema:'galaxy-inspection-note/2',id,inspectionId,note,operator:{id:context.operator.id,role:'human'},createdAt:new Date().toISOString(),reviewRevision:state.revision};await save(path.join(dir,id+'.json'),{...core,recordHash:canonicalHash(core)});});return getInspection({inspectionId});
 }
 async function readImage({inspectionId,imageId}={}){
  if(!safeId(imageId))throw fail('IMAGE_NOT_FOUND','The saved image does not exist.');
  const image=(await imagesFor(inspectionId)).find(item=>item.id===imageId);if(!image)throw fail('IMAGE_NOT_FOUND','The saved image does not exist.');const filename=path.join(root,inspectionId,'images',imageId,image.filename),info=await lstat(filename);if(info.isSymbolicLink()||!info.isFile())throw fail('EVIDENCE_CORRUPT','The saved original image is invalid.');const bytes=await readFile(filename);if(bytes.length!==image.byteLength||sha(bytes)!==image.sha256)throw fail('EVIDENCE_CORRUPT','The saved original image bytes changed.');return {bytes,type:image.type,name:image.name};
 }
 async function exportReport({inspectionId,expectedRevision}={}){
  let report,filename;
  await locked(inspectionId,async()=>{
   const state=await readReviewSession({directory:reviewDir(inspectionId)});checkedRevision(state,expectedRevision);const records=await evidenceFor(inspectionId),ready=eligibility(state,records),grade=await gradeFor(inspectionId,state,records);
   if(!ready.ok||grade.status!=='available')throw fail('FINAL_REPORT_BLOCKED','Every current component must have a known human-reviewed result, compatible evidence and a valid generated alpha before export.');
   if(typeof classifier?.verify==='function')await classifier.verify();
   for(const record of records.filter(record=>ready.components.some(component=>component.recordHash===record.recordHash)))await verifyImages(inspectionId,record.images.map(image=>image.id));
   const latest=await readReviewSession({directory:reviewDir(inspectionId)});checkedRevision(latest,state.revision);const meta=await metadata(inspectionId),core={schema:'galaxy-reviewed-inspection-report/2',inspectionId,deviceId:meta.deviceId,revision:state.revision,createdAt:new Date().toISOString(),standard:ECOATM_STANDARD,components:ready.reviewed.results,grade,evidence:records.filter(record=>ready.components.some(component=>component.recordHash===record.recordHash)),sources:ECOATM_SOURCE_DESCRIPTORS,policies:ECOATM_POLICIES,boundary:'Human-reviewed ecoATM classifications from recorded evidence. No CTIA mapping, business acceptance or autonomous physical test claim.'};
   report={...core,recordHash:canonicalHash(core)};filename=`revision-${state.revision}-${randomUUID()}.json`;const dir=path.join(root,inspectionId,'reports');await mkdir(dir,{recursive:true});await save(path.join(dir,filename),report);
  });return {report,filename,downloadUrl:`${apiRoot}/${inspectionId}/reports/${filename}`,projection:await getInspection({inspectionId})};
 }
 async function readReport({inspectionId,filename}={}){if(!/^revision-\d+-[a-f0-9-]+\.json$/u.test(filename??''))throw fail('REPORT_NOT_FOUND','The saved report does not exist.');const reports=await reportsFor(inspectionId);if(!reports.some(item=>item.filename===filename))throw fail('REPORT_NOT_FOUND','The saved report does not exist.');const file=path.join(root,inspectionId,'reports',filename);return {bytes:await readFile(file),type:'application/json',name:filename};}
 const batches=await createInspectionBatchService({dataRoot:root,getInspection});
 return Object.freeze({dataRoot:root,capabilities,listInspections,createInspection,getInspection,submitEvidence,reassess,addImage,addNote,review,exportReport,readImage,readReport,...batches});
}
