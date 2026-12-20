// Owns only listeners launched for a source-verified full-case project.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {canonicalHash} from '../requirements/identity.mjs';
import {withRequirementsReleaseReadScope} from '../requirements/space/requirements-release.mjs';
import {validateMutableDeploymentTarget} from '../cases/phone-inspection/generated-runtime.mjs';
import {FULLCASE_MANIFEST_FILE,fullcaseRequire as requireThat,fullcaseRegular as regular,readFullcaseBytes as bytes,readFullcaseJson as json,fullcaseSha as sha,fullcaseHash as hash} from '../cases/phone-inspection-v2/deployment-package.mjs';
import {launchGeneratedPhoneInspectionV2} from '../../scripts/serve-generated-phone-inspection-v2.mjs';
import {captureFullcasePublication,assembleFullcaseProjectPackage} from './fullcase-project-package.mjs';
const equal=(a,b)=>canonicalHash(a)===canonicalHash(b);
const reason=error=>({code:/^[A-Z0-9_]+$/u.test(error?.code??'')?error.code:'DEPLOYMENT_FAILED',message:String(error?.message??'Deployment failed.').slice(0,600)});
const exists=file=>fs.existsSync(file);
function atomic(file,value){regular(path.dirname(file),'directory');if(exists(file))regular(file);const temp=file+'.tmp-'+randomUUID();try{fs.writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{flag:'wx'});fs.renameSync(temp,file);}finally{if(exists(temp))fs.unlinkSync(temp);}}

export function createFullcaseProjectDeploymentService({store,runService,isVerifying=()=>false}={}){
 const pending=new Map(),managed=new Map(),owned=new Set();let closed=false;
 const idle=projectId=>requireThat(!closed&&!runService?.busy&&!runService?.activeFor?.(projectId)&&!isVerifying(projectId),'DEPLOYMENT_BUSY','Finish active generation or checks before deploying.');
 const capture=projectId=>{requireThat(store.readProject(projectId),'PROJECT_NOT_FOUND','Project not found.');return captureFullcasePublication({projectDir:store.projectDir(projectId)});};
 const stateFile=snapshot=>path.join(snapshot.directory,'deployment-fullcase-state.json');
 function saved(snapshot){
  if(!exists(stateFile(snapshot)))return null;
  try{
   const state=json(stateFile(snapshot));
   requireThat(state.schema==='aisep-fullcase-project-deployment-state/1'&&state.projectId===snapshot.project.id&&hash(state.packageKey)&&hash(state.inputHash)&&hash(state.buildHash)
    &&state.inputHash===state.source?.inputHash&&/^rev_[0-9]+$/u.test(state.revision??'')&&['starting','running','failed','stopped'].includes(state.status)
    &&/^[a-f0-9-]{36}$/u.test(state.operationId??'')&&state.humanReviewSubmitted===false&&state.businessAcceptance===false&&Array.isArray(state.reasons),'DEPLOYMENT_STATE_INVALID','The saved deployment state is invalid.');
   if(state.packageKey===snapshot.key)requireThat(equal(state.source,snapshot.source)&&state.revision===snapshot.revision&&state.buildHash===snapshot.buildHash,'DEPLOYMENT_STATE_INVALID','The saved deployment identity changed.');
   if(['running','stopped'].includes(state.status)){
    const file=path.join(snapshot.directory,'deployment-fullcase-launches',state.operationId+'.json');
    requireThat(state.launchReceiptPath===file&&hash(state.launchReceiptSha256)&&sha(bytes(file))===state.launchReceiptSha256,'DEPLOYMENT_STATE_INVALID','The launch receipt changed.');
    const launch=json(file);
    requireThat(launch.schema==='galaxy-generated-fullcase-local-launch/1'&&launch.identity?.inputHash===state.inputHash&&launch.identity?.revision===state.revision
     &&launch.identity.specHash===state.source?.specHash&&launch.identity.releaseHash===state.source?.releaseHash&&launch.identity.buildHash===state.buildHash
     &&hash(launch.identity.deploymentManifestSha256)
     &&launch.revisionDirectory===path.join(snapshot.directory,'deployments-fullcase',state.packageKey)
     &&launch.dataRoot===path.join(snapshot.directory,'deployment-fullcase-data',state.packageKey)
     &&launch.archiveDirectory===path.join(snapshot.directory,'deployment-fullcase-invocations',state.packageKey)
     &&launch.mandatoryHumanReview===true&&launch.businessAcceptance===false,'DEPLOYMENT_STATE_INVALID','The launch receipt has an invalid source or storage identity.');
    const manifestFile=path.join(launch.revisionDirectory,FULLCASE_MANIFEST_FILE),manifestBytes=bytes(manifestFile),manifest=JSON.parse(manifestBytes);
    requireThat(sha(manifestBytes)===launch.identity.deploymentManifestSha256
     &&equal(manifest.identity,{inputHash:state.inputHash,specHash:state.source.specHash,releaseHash:state.source.releaseHash,buildHash:state.buildHash,revision:state.revision}),
     'DEPLOYMENT_STATE_INVALID','The launch receipt must bind the exact saved source and deployment manifest.');
   }
   return state;
  }catch{throw Object.assign(new Error('The saved deployment state is invalid. Preserve it before retrying.'),{code:'DEPLOYMENT_STATE_INVALID',status:409});}
 }
 const persist=(snapshot,state)=>atomic(stateFile(snapshot),{...state,schema:'aisep-fullcase-project-deployment-state/1',projectId:snapshot.project.id,source:snapshot.source,
  inputHash:snapshot.source.inputHash,revision:snapshot.revision,buildHash:snapshot.buildHash,packageKey:snapshot.key,humanReviewSubmitted:false,businessAcceptance:false});
 const projection=(projectId,snapshot,status,reasons=[],url=null)=>({schema:'aisep-project-deployment/1',projectId,scope:'ecoatm.fullcase',supported:!!snapshot,current:!!snapshot,status,
  source:snapshot?.source??null,inputHash:snapshot?.source.inputHash??null,revision:snapshot?.revision??null,buildHash:snapshot?.buildHash??null,url,reasons});
 async function current(snapshot,{requireIdle=true}={}){if(requireIdle)idle(snapshot.project.id);const fresh=await capture(snapshot.project.id);requireThat(equal(fresh.identity,snapshot.identity),'DEPLOYMENT_SOURCE_CHANGED','The source, checks, publication or trusted runtime changed during deployment.');saved(fresh);return fresh;}
 async function healthy(entry){
  requireThat(entry.app.server.listening,'DEPLOYMENT_NOT_RUNNING','The managed application stopped.');await entry.app.adapter.verify();
  const url=new URL(entry.app.receipt.url),port=entry.app.server.address()?.port;
  requireThat(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&!url.username&&!url.password&&Number(url.port)===port&&!['5185','62077','52652'].includes(url.port)
   &&url.pathname==='/phone-inspection'&&url.search==='?lang=en'&&!url.hash,'DEPLOYMENT_HEALTH_FAILED','The managed application requires its isolated local address.');
  await new Promise((resolve,reject)=>{const req=http.get(new URL('/health',url),{agent:false,timeout:4000},res=>{let body='';res.on('data',part=>{body+=part;if(body.length>32768)req.destroy(new Error('Health response too large.'));});res.once('error',reject);res.once('aborted',()=>reject(new Error('Health response interrupted.')));res.once('end',()=>{try{const parsed=JSON.parse(body);requireThat(res.statusCode===200&&parsed.ok===true,'DEPLOYMENT_HEALTH_FAILED','The generated runtime did not pass its HTTP health check.');resolve();}catch(error){reject(error);}});});req.once('timeout',()=>req.destroy(new Error('Runtime health check timed out.')));req.once('error',reject);});
 }
 async function closeEntry(entry){await entry.app.close();owned.delete(entry);}
 async function perform(projectId,expected){
  idle(projectId);const snapshot=await capture(projectId);
  requireThat(expected.expectedInputHash===snapshot.source.inputHash&&expected.expectedRevision===snapshot.revision&&expected.expectedBuildHash===snapshot.buildHash,'DEPLOYMENT_EXPECTED_IDENTITY_CHANGED','Refresh the current project before deployment.');
  saved(snapshot);const previous=managed.get(projectId);let entry;
  if(previous?.key===snapshot.key){try{await healthy(previous);await current(snapshot);return projection(projectId,snapshot,'running',[],previous.app.receipt.url);}catch(error){if(['DEPLOYMENT_SOURCE_CHANGED','DEPLOYMENT_STATE_INVALID'].includes(error.code))throw error;await closeEntry(previous);managed.delete(projectId);}}
  const operationId=randomUUID(),startedAt=new Date().toISOString();
  try{
   persist(snapshot,{status:'starting',operationId,startedAt,url:null,reasons:[]});
   const packaged=await assembleFullcaseProjectPackage(snapshot);await current(snapshot);
   const receipts=path.join(snapshot.directory,'deployment-fullcase-launches');await fsp.mkdir(receipts,{recursive:true});regular(receipts,'directory');
   const dataRoot=path.join(snapshot.directory,'deployment-fullcase-data',snapshot.key),archiveDirectory=path.join(snapshot.directory,'deployment-fullcase-invocations',snapshot.key),launchReceiptPath=path.join(receipts,operationId+'.json');
   await validateMutableDeploymentTarget({target:dataRoot,revisionDirectory:packaged.revisionDirectory});
   const {inspectImage,createObservationBudget}=await import('../cases/phone-inspection-v2/image-observer.mjs');
   const observeImage=input=>inspectImage({...input,budget:createObservationBudget({maxCalls:1,timeoutMs:60000})});
   const app=await launchGeneratedPhoneInspectionV2({...packaged,archiveDirectory,dataRoot,launchReceiptPath,port:0,observeImage});
   entry={app,key:snapshot.key,snapshot,launchReceiptPath};owned.add(entry);await healthy(entry);await current(snapshot);
   const receiptSha=sha(bytes(launchReceiptPath));
   persist(snapshot,{status:'running',operationId,startedAt,runningAt:new Date().toISOString(),url:app.receipt.url,reasons:[],launchReceiptPath,launchReceiptSha256:receiptSha});
   managed.set(projectId,entry);if(previous&&previous!==entry)await closeEntry(previous);
   return projection(projectId,snapshot,'running',[],app.receipt.url);
  }catch(error){if(entry)await closeEntry(entry).catch(()=>{});if(managed.get(projectId)===entry)managed.delete(projectId);
   const failure={status:'failed',operationId,startedAt,failedAt:new Date().toISOString(),url:null,reasons:[reason(error)]};
   const failures=path.join(snapshot.directory,'deployment-fullcase-failures');await fsp.mkdir(failures,{recursive:true});atomic(path.join(failures,operationId+'.json'),failure);
   if(error.code!=='DEPLOYMENT_STATE_INVALID')persist(snapshot,failure);throw error;
  }
 }
 function deploy(projectId,expected){
  try{requireThat(expected&&equal(Object.keys(expected).sort(),['expectedBuildHash','expectedInputHash','expectedRevision'])&&hash(expected.expectedInputHash)&&hash(expected.expectedBuildHash)&&/^rev_[0-9]+$/u.test(expected.expectedRevision??''),'DEPLOYMENT_EXPECTED_IDENTITY_REQUIRED','Supply the exact current input, revision and build identity.');idle(projectId);
   const prior=pending.get(projectId);if(prior){requireThat(equal(prior.expected,expected),'DEPLOYMENT_BUSY','Another deployment is already running.');return prior.promise;}
   const promise=withRequirementsReleaseReadScope(()=>perform(projectId,expected)).finally(()=>pending.delete(projectId));pending.set(projectId,{expected,promise});return promise;
  }catch(error){return Promise.reject(error);}
 }
 async function status(projectId){return withRequirementsReleaseReadScope(async()=>{
  let snapshot,prior;try{snapshot=await capture(projectId);prior=saved(snapshot);}catch(error){return {...projection(projectId,null,error.code==='DEPLOYMENT_STATE_INVALID'?'failed':exists(path.join(store.projectDir(projectId),'deployment-fullcase-state.json'))?'stale':'unavailable',[reason(error)]),current:false};}
  if(pending.has(projectId))return projection(projectId,snapshot,'starting');const entry=managed.get(projectId);
  if(entry?.key===snapshot.key){try{await healthy(entry);await current(snapshot,{requireIdle:false});return projection(projectId,snapshot,'running',[],entry.app.receipt.url);}catch(error){return {...projection(projectId,snapshot,'failed',[reason(error)]),current:false};}}
  if(prior?.packageKey===snapshot.key)return projection(projectId,snapshot,prior.status==='failed'?'failed':'stopped',prior.reasons);
  return projection(projectId,snapshot,'ready');
 });}
 async function close(){if(closed)return;closed=true;await Promise.allSettled([...pending.values()].map(item=>item.promise));await Promise.all([...owned].map(async entry=>{await closeEntry(entry);try{const prior=saved(entry.snapshot);if(prior?.status==='running')persist(entry.snapshot,{...prior,status:'stopped',url:null,stoppedAt:new Date().toISOString()});}catch{}}));managed.clear();}
 return Object.freeze({deploy,status,close});
}
