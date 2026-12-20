// Project ownership for a currently certified exact generated application.
// Only the central delivery service establishes adoption and certificate trust.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {canonicalHash,withValidatorSnapshot} from '../requirements/identity.mjs';
import {withRequirementsReleaseReadScope} from '../requirements/space/requirements-release.mjs';
import {bindingHash as semanticBindingHash,DELIVERY_CHECKER_ID,verifyRdlDeliveryFreshness} from '../engine2/rdl-delivery-evidence.mjs';
import {launchGeneratedApplication,runGeneratedApplicationManagement} from './generated-application-process.mjs';
import {applicationModelEligibility} from './application-model-runtime.mjs';
import {readReleasedRequirements} from '../requirements/space/hci/release-workbench.mjs';
import {readSpaceRecord} from '../requirements/space/space-store.mjs';
import {workingIdentity} from '../requirements/space/hci/governance.mjs';
import {desktopArchive,desktopInstall} from './desktop-application-package.mjs';
import {createUpgradeBackup,rehearseUpgrade,upgradeIssue,observeWorkspace} from './application-upgrade-backup.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
const equal=(left,right)=>canonicalHash(left)===canonicalHash(right);
const fault=(code,message)=>Object.assign(new Error(message),{code,status:409});
const requireThat=(condition,code,message)=>{if(!condition)throw fault(code,message);};
const reason=error=>({code:/^[A-Z0-9_]+$/u.test(error?.code??'')?error.code:'DEPLOYMENT_FAILED',message:String(error?.message??'Generated application deployment failed.').slice(0,600)});
const exists=file=>fs.existsSync(file);
const rehearsalFailure={code:'DEPLOYMENT_UPGRADE_PRECHECK_FAILED',message:'The new application could not start on a copy of the existing data. The running version was not replaced.'};
// A rehearsal warning belongs to the exact build and surviving process only.
export function failedUpgradeReason(previous,key){
 return previous&&previous.key!==key&&previous.failedRehearsal===key?(upgradeIssue(previous.failedRehearsalCode)??{...rehearsalFailure}):null;
}
const receiptIdentity=auth=>({profileHash:auth.profileHash,packageManifestHash:auth.packageManifestHash,
 releaseHash:auth.releaseHash,baselineId:auth.baselineId,specHash:auth.specHash,workingHash:auth.workingHash,bindingHash:auth.bindingHash,
 certificateHash:auth.certificateHash,authorizationHash:canonicalHash(auth)});

const packageKeyFor=identity=>canonicalHash({schema:'aisep-generated-application-project-package/1',...identity});
function deploymentIdentity({profile,adoptedIdentity,publication,packageManifestHash,processOptions},semanticBinding){
 const source={...profile.source,inputHash:adoptedIdentity.inputHash,verifiedPinsHash:adoptedIdentity.packageIdentity?.verifiedPinsHash??null,profileHash:profile.profileHash};
 return {source,adoptedIdentity,revision:publication.revision,buildHash:publication.buildHash,packageDirectory:publication.packageDirectory,
  packageManifestHash,authorization:processOptions.authorization,semanticBinding};
}
// A new check of the same revision can issue a different certificate. Rebuild the
// original package identity before choosing a predecessor, then validate its full proof.
export function acceptedPredecessor(ancestors,state){
 return ancestors?.find(item=>item.profile.profileHash===state.source.profileHash
  &&item.publication.revision===state.revision&&item.publication.buildHash===state.buildHash&&item.adoptedIdentity.inputHash===state.inputHash
  &&packageKeyFor(deploymentIdentity(item,state.semanticBinding))===state.packageKey);
}

function inspect(target,{directory=false,missing=false,database=false}={}){
 requireThat(typeof target==='string'&&path.isAbsolute(target),'DEPLOYMENT_PATH_INVALID','An absolute project-owned deployment path is required.');
 const resolved=path.resolve(target),root=path.parse(resolved).root;let cursor=root;
 for(const part of resolved.slice(root.length).split(path.sep).filter(Boolean)){
  cursor=path.join(cursor,part);let info;
  try{info=fs.lstatSync(cursor);}catch(error){if(missing&&error.code==='ENOENT')return resolved;throw error;}
  requireThat(!info.isSymbolicLink(),'DEPLOYMENT_PATH_INVALID','Deployment metadata cannot traverse links or junctions.');
 }
 const info=fs.lstatSync(resolved);
 requireThat(directory?info.isDirectory():info.isFile()&&info.nlink===1&&(database||info.size<=2*1024*1024),'DEPLOYMENT_PATH_INVALID','Deployment metadata must be bounded independent regular files.');
 return resolved;
}
function directory(target){inspect(target,{directory:true,missing:true});fs.mkdirSync(target,{recursive:true});return inspect(target,{directory:true});}
function read(file){inspect(file);return JSON.parse(fs.readFileSync(file,'utf8'));}
function atomic(file,value){
 directory(path.dirname(file));if(exists(file))inspect(file);const temporary=file+'.tmp-'+randomUUID();
 try{fs.writeFileSync(temporary,JSON.stringify(value,null,2)+'\n',{flag:'wx'});fs.renameSync(temporary,file);}
 finally{if(exists(temporary))fs.unlinkSync(temporary);}
}
const expectedKeys=['expectedBuildHash','expectedInputHash','expectedRevision'];
function validateExpected(expected){requireThat(expected&&equal(Object.keys(expected).sort(),expectedKeys)&&hash(expected.expectedInputHash)&&hash(expected.expectedBuildHash)
 &&/^rev_[0-9]+$/u.test(expected.expectedRevision??''),'DEPLOYMENT_EXPECTED_IDENTITY_REQUIRED','Supply the exact current input, revision and build identity.');}

// Construction-time checker injection is a trusted server/test seam, never a
// request option. Production always uses the owning standalone semantic verifier.
const FINGERPRINT_SCHEMA='aisep-generated-application-capture-fingerprint/1';
const FINGERPRINT_MAX_FILES=4000,FINGERPRINT_MAX_BYTES=48*1024*1024;
// A status read and an actual launch must never share mutable intermediate results.
// Health checks call back into current() before and after each request.
const observations=new AsyncLocalStorage();
function observe(task){
 const observation={digests:new Map(),capture:null};
 return observations.run(observation,async()=>{
  try{return await task();}
  finally{observation.closed=true;observation.capture=null;observation.digests.clear();}
 });
}
function observation(){const scope=observations.getStore();return scope?.closed?null:scope;}
function digestOf(file,stat){
 const fingerprintDigests=observation()?.digests;
 if(!fingerprintDigests)return sha(fs.readFileSync(file));
 const key=file+'|'+stat.dev+'|'+stat.ino+'|'+stat.size+'|'+stat.mtimeMs+'|'+stat.ctimeMs;
 const cached=fingerprintDigests.get(key);
 if(cached)return cached;
 const value=sha(fs.readFileSync(file));
 fingerprintDigests.set(key,value);
 return value;
}
function fileBytesDigest(file){
 try{const info=fs.lstatSync(file);requireThat(!info.isSymbolicLink()&&info.isFile()&&info.nlink===1&&info.size<=FINGERPRINT_MAX_BYTES,'DEPLOYMENT_PATH_INVALID','A fingerprint input must be a bounded regular file.');return digestOf(path.resolve(file),info);}
 catch{return null;}
}
// Iterative, bounded, link-free tree digest. The whole tree participates so a single
// changed evidence byte always invalidates the memo.
function treeBytesDigest(root){
 try{
  const info=fs.lstatSync(root);if(info.isSymbolicLink()||!info.isDirectory())return null;
  const entries=[],pending=[root];let budget=FINGERPRINT_MAX_BYTES;
  while(pending.length){
   const current=pending.pop(),names=fs.readdirSync(current,{withFileTypes:true}).sort((left,right)=>left.name<right.name?-1:left.name>right.name?1:0);
   for(const entry of names){
    const target=path.join(current,entry.name),relative=path.relative(root,target).split(path.sep).join('/');
    if(entry.isSymbolicLink())return null;
    if(entry.isDirectory()){pending.push(target);continue;}
    if(!entry.isFile())return null;
    const stat=fs.lstatSync(target);
    if(stat.size>FINGERPRINT_MAX_BYTES||entries.length>=FINGERPRINT_MAX_FILES)return null;
    budget-=stat.size;if(budget<0)return null;
    entries.push(relative+':'+digestOf(target,stat));
   }
  }
  return canonicalHash({schema:FINGERPRINT_SCHEMA+'/tree',entries});
 }catch{return null;}
}
/**
 * The exact immutable inputs of the expensive freshness checks. Everything here is
 * re-read on every capture: a changed project record, evidence archive, development
 * input, published package or runtime epoch can never reuse a previous result.
 */
export function captureFingerprint({projectDir,pins=null,epoch=null}={}){
 if(typeof projectDir!=='string'||!path.isAbsolute(projectDir))return null;
 const project=fileBytesDigest(path.join(projectDir,'project.json'));
 const evidence=treeBytesDigest(path.join(projectDir,'.aisep'));
 const development=fileBytesDigest(path.join(projectDir,'development','development-input.json'));
 if(project===null||evidence===null||development===null)return null;
 const optTree=directory=>exists(directory)?treeBytesDigest(directory):'absent';
 const review=optTree(path.join(projectDir,'dsl','requirement-space'));
 let semantics='absent';
 try{
  const revision=JSON.parse(fs.readFileSync(path.join(projectDir,'project.json'),'utf8')).previewRevision;
  if(revision!=null){
   if(!/^rev_[0-9]+$/u.test(revision))return null;
   semantics=optTree(path.join(projectDir,'revisions',revision,'rdl'));
  }
 }catch{return null;}
 if(review===null||semantics===null)return null;
 let packageDigest=null;
 try{
  const current=JSON.parse(fs.readFileSync(path.join(projectDir,'.aisep','generated-application-delivery','current.json'),'utf8'));
  const recordPath=current?.publicationRecordIdentity?.path;
  if(typeof recordPath==='string'&&path.isAbsolute(recordPath)){
   const record=JSON.parse(fs.readFileSync(recordPath,'utf8'));
   const packageDirectory=record?.packageDirectory??record?.publication?.packageDirectory;
   if(typeof packageDirectory==='string'&&path.isAbsolute(packageDirectory))packageDigest=treeBytesDigest(packageDirectory);
  }
 }catch{packageDigest=null;}
 if(packageDigest===null)return null;
 return canonicalHash({schema:FINGERPRINT_SCHEMA,project,evidence,development,review,semantics,packageDigest,pins:pins??null,epoch:epoch??null});
}

export function createGeneratedApplicationProjectDeploymentService({store,runService,isVerifying=()=>false,applicationDelivery,verifySemanticFreshness=verifyRdlDeliveryFreshness,applicationModelRuntime}={}){
 const stoppedFailures=new Map(),pending=new Map(),managed=new Map(),owned=new Set(),claims=new Map();let closed=false,closing=null;
 const runtimeCaptures=new WeakMap(),runtimeEpochs=new Map();let runtimeEpoch=0;
 const epochFor=projectId=>[runtimeEpoch,runtimeEpochs.get(projectId)??0];
 const sameEpoch=(left,right)=>left[0]===right[0]&&left[1]===right[1];
 function runtimeCurrent(snapshot){
  const value=runtimeCaptures.get(snapshot);if(!value)return !applicationModelRuntime;
  return sameEpoch(value.epoch,epochFor(snapshot.project.id))&&applicationModelRuntime.isCurrent(value.resolution.snapshot)===true;
 }
 function assertRuntimeCurrent(snapshot){requireThat(runtimeCurrent(snapshot),'APPLICATION_MODEL_RUNTIME_CHANGED','The private application model provision changed; start a new application.');}
 function sameRuntime(left,right){
  if(!applicationModelRuntime)return true;
  return runtimeCurrent(left)&&runtimeCurrent(right)&&runtimeCaptures.get(left)?.resolution.snapshot===runtimeCaptures.get(right)?.resolution.snapshot;
 }
 const idle=(projectId,{readOnly=false}={})=>{requireThat(!closed,'DEPLOYMENT_SERVICE_CLOSED','The generated application deployment service is closed.');
  requireThat((readOnly||!runService?.busy)&&!runService?.activeFor?.(projectId)&&!isVerifying(projectId),'DEPLOYMENT_BUSY','Finish active generation or checks before deploying.');};
 const stateFile=snapshot=>path.join(snapshot.directory,'deployment-application-state.json');
 const defaultData=snapshot=>path.join(snapshot.directory,'deployment-application-data',snapshot.profile.profileHash);
 const dataFor=snapshot=>snapshot.dataDirectory??defaultData(snapshot);
 const initializationFile=snapshot=>snapshot.initializationPath??path.join(snapshot.directory,'deployment-application-initializations',snapshot.profile.profileHash+'.json');
 const launchFile=(snapshot,operationId)=>path.join(snapshot.directory,'deployment-application-launches',operationId+'.json');
 const projection=(projectId,snapshot,status,reasons=[],url=null)=>({schema:'aisep-project-deployment/1',projectId,scope:'source_generated_application',
  supported:!!snapshot,current:!!snapshot,status,source:snapshot?.source??null,inputHash:snapshot?.source.inputHash??null,
  revision:snapshot?.revision??null,buildHash:snapshot?.buildHash??null,url,reasons,
  ...(snapshot&&['running','stopped'].includes(status)?{desktop:desktopInstall(snapshot,dataFor(snapshot))}:{})});
 async function capture(projectId,pins={}){
  const capturedEpoch=epochFor(projectId);
  const scope=observation(),captureMemo=scope?.capture;
  // The implicit current selection can answer an explicit check for those exact pins.
  const fingerprint=scope?captureFingerprint({projectDir:store.projectDir(projectId),epoch:capturedEpoch}):null;
  if(fingerprint!==null&&captureMemo?.fingerprint===fingerprint&&captureMemo.snapshot.project.id===projectId&&
     Object.entries(pins).every(([key,value])=>captureMemo.snapshot[key]===value)){

   const cached=structuredClone(captureMemo.snapshot),runtime=runtimeCaptures.get(captureMemo.snapshot);
   if(runtime)runtimeCaptures.set(cached,runtime);
   return cached;
  }
  const project=store.readProject(projectId);requireThat(project,'PROJECT_NOT_FOUND','Project not found.');
  const root=store.projectDir(projectId);inspect(root,{directory:true});
  requireThat(typeof applicationDelivery?.readFreshness==='function','APPLICATION_DELIVERY_UNAVAILABLE','The trusted generated application delivery service is unavailable.');
  const fresh=await applicationDelivery.readFreshness({projectId,...pins});
  requireThat(fresh?.required===true,'APPLICATION_PROFILE_REQUIRED','This project has no adopted generated application profile.');
  if(fresh.ok!==true){const issue=fresh.reasons?.[0];throw fault(issue?.code??'APPLICATION_DELIVERY_STALE',issue?.message??'The generated application certificate is not current.');}
  const value=structuredClone(fresh),options=value.processOptions,publication=value.publication,adopted=value.adoptedIdentity;
  requireThat(options&&options.authorization?.mode==='deployment'&&hash(options.authorization.certificateHash)&&hash(adopted?.inputHash)
   &&/^rev_[0-9]+$/u.test(publication?.revision??'')&&hash(publication?.buildHash)&&hash(value.profile?.profileHash)
   &&value.packageDirectory===options.packageDirectory&&path.isAbsolute(value.packageDirectory)
   &&publication.packageDirectory===value.packageDirectory&&value.packageManifestHash===options.expectedPackageManifestHash
   &&value.bindingHash===options.authorization.bindingHash&&value.binding?.bindingHash===value.bindingHash
   &&equal(value.profile,options.profile)&&equal(value.packageFiles,options.packageFiles)
   &&adopted.profileHash===value.profile.profileHash,'APPLICATION_DELIVERY_INVALID','The trusted delivery result must bind the exact certified application process options.');
  requireThat(typeof verifySemanticFreshness==='function','DEPLOYMENT_SEMANTIC_CHECKS_STALE','The current standalone semantic checker is required.');
  const modelResolution=applicationModelRuntime?.resolve(applicationModelEligibility(projectId,value.profile));
  const semantic=await verifySemanticFreshness({projectDir:root,project:store.readProject(projectId)});
  requireThat(semantic?.ok===true,'DEPLOYMENT_SEMANTIC_CHECKS_STALE','Current standalone generated-contract checks are required: '+(semantic?.reasons?.[0]?.code??'semantic evidence unavailable'));
  const binding=semantic.binding,recorded=semantic.reportBinding,preview={revision:publication.revision,buildHash:publication.buildHash};
  requireThat(semantic.recorded===true&&hash(semantic.bindingHash)&&semantic.bindingHash===semanticBindingHash(binding)
   &&binding?.checker?.id===DELIVERY_CHECKER_ID&&recorded?.checker?.id===DELIVERY_CHECKER_ID
   &&binding.packageIdentity?.specHash===adopted.packageIdentity?.specHash
   &&binding.packageIdentity?.packageId===(adopted.packageIdentity?.packageId??null)
   &&binding.packageIdentity?.packageSchema===(adopted.packageIdentity?.schema??null)
   &&equal(binding.packageIdentity,recorded.packageIdentity)
   &&binding.developmentInput?.path==='development/development-input.json'&&binding.developmentInput.exists===true
   &&binding.developmentInput.inputHash===adopted.inputHash&&binding.developmentInput.sha256===adopted.developmentInputSha256
   &&Number.isSafeInteger(binding.developmentInput.bytes)&&binding.developmentInput.bytes>0
   &&equal(binding.developmentInput,recorded.developmentInput)
   &&hash(binding.generatedManifest?.manifestHash)&&binding.generatedManifest.count>0
   &&equal(binding.generatedManifest,recorded.generatedManifest)
   &&equal(binding.preview,preview)&&equal(recorded.preview,preview),
  'DEPLOYMENT_SEMANTIC_BINDING_CHANGED','The checked standalone semantic input, adopted package, implementation and published preview must match this application exactly.');
  const semanticBinding={bindingHash:semantic.bindingHash,checker:binding.checker,packageIdentity:binding.packageIdentity,
   developmentInput:binding.developmentInput,generatedManifest:binding.generatedManifest,preview:binding.preview};
  const identity=deploymentIdentity(value,semanticBinding),{source}=identity;
  const snapshot={...value,project,directory:root,source,semanticBinding,revision:publication.revision,buildHash:publication.buildHash,identity,key:packageKeyFor(identity)};
  if(modelResolution)runtimeCaptures.set(snapshot,{resolution:modelResolution,epoch:capturedEpoch});
  requireThat(sameEpoch(capturedEpoch,epochFor(projectId)),'APPLICATION_MODEL_RUNTIME_CHANGED','The private application model provision changed during preparation.');
  configureStorage(snapshot);assertRuntimeCurrent(snapshot);
  if(fingerprint!==null&&scope&&!scope.closed)scope.capture={fingerprint,snapshot};
  return snapshot;
 }
 function configureStorage(snapshot){
  try{
   const base=initializationFile(snapshot),exact=base.slice(0,-5)+'-'+snapshot.key+'.json';
   snapshot.initializationPath=exists(exact)?exact:exists(base)&&read(base).packageKey!==snapshot.key?exact:base;
   if(exists(snapshot.initializationPath)){
    const value=read(snapshot.initializationPath);
    if(value.packageKey===snapshot.key&&value.continuation)snapshot.dataDirectory=value.dataDirectory;
   }
  }catch{throw fault('DEPLOYMENT_INITIALIZATION_INVALID','The retained initialization metadata is invalid. Preserve it before retrying.');}
 }
 const pin=file=>{inspect(file);const bytes=fs.readFileSync(file);return {path:file,sha256:sha(bytes),bytes:bytes.length};};
 function pinned(value,expectedPath){
  requireThat(value&&value.path===expectedPath&&hash(value.sha256)&&Number.isSafeInteger(value.bytes)&&value.bytes>0
   &&equal(pin(expectedPath),value),'DEPLOYMENT_CONTINUATION_INVALID','Retained predecessor evidence changed.');return read(expectedPath);
 }
 function storage(profile){
  const database=profile?.contract?.database;
  requireThat(database?.engine==='sqlite'&&typeof database.file==='string'&&database.file.length>0,
   'DEPLOYMENT_STORAGE_TRANSITION_REQUIRED','Storage continuation requires an explicitly adopted database file.');
  return {engine:database.engine,file:database.file,schemaSql:database.schemaSql,migrations:database.migrations};
 }
 function predecessorSnapshot(snapshot,ancestor,identity,key){
  const expected=deploymentIdentity(ancestor,identity.semanticBinding),{source}=expected;
  requireThat(equal(identity,expected)&&key===packageKeyFor(expected),
  'DEPLOYMENT_CONTINUATION_INVALID','The predecessor must match an exact accepted same-project adopted publication.');
  return {...ancestor,project:snapshot.project,directory:snapshot.directory,source,identity,key,
   acceptedPublication:{publicationId:ancestor.publicationId,publicationIdentity:ancestor.publicationIdentity},acceptedAncestors:snapshot.acceptedAncestors,
   packageDirectory:ancestor.publication.packageDirectory,revision:ancestor.publication.revision,buildHash:ancestor.publication.buildHash,semanticBinding:identity.semanticBinding};
 }
 function validateLaunch(snapshot,state){
  const file=launchFile(snapshot,state.operationId),launch=pinned({path:state.launchReceiptPath,sha256:state.launchReceiptSha256,bytes:pin(file).bytes},file);
  const identity=receiptIdentity(snapshot.processOptions.authorization);
  requireThat(launch.schema==='aisep-generated-application-launch/1'&&launch.mode==='deployment'&&equal(launch.identity,identity)
   &&launch.protocol===snapshot.profile.contract.launch.protocol&&launch.packageDirectory===snapshot.packageDirectory
   &&launch.dataDirectory===dataFor(snapshot)&&equal(launch.entry,snapshot.packageFiles.find(item=>item.path===snapshot.profile.contract.launch.entryPoint))
   &&Number.isSafeInteger(launch.pid)&&launch.pid>0&&launch.businessAcceptance===false
   &&launch.health?.statusCode===200&&launch.health.path===snapshot.profile.contract.http.healthPath&&hash(launch.health.bodySha256)
   &&launch.readiness?.schema==='aisep-generated-application-ready/1'
   &&Number.isSafeInteger(launch.readiness.port)&&launch.readiness.port>0&&launch.readiness.port<=65535
   &&launch.baseUrl==='http://127.0.0.1:'+launch.readiness.port,'DEPLOYMENT_STATE_INVALID','The saved launch receipt does not bind the exact certified application.');
  return launch;
 }
 function validatePredecessor(snapshot,proof,seen){
  const ancestor=snapshot.acceptedAncestors?.find(item=>equal(item.publicationIdentity,proof?.acceptedPublication?.publicationIdentity)
   &&item.publicationId===proof.acceptedPublication.publicationId);
  requireThat(ancestor,'DEPLOYMENT_CONTINUATION_REQUIRED','The stopped predecessor needs exact retained accepted-publication ancestry.');
  const previous=predecessorSnapshot(snapshot,ancestor,proof.identity,proof.packageKey);
  const expectedInitRoot=path.join(snapshot.directory,'deployment-application-initializations');
  requireThat(path.dirname(proof.initialization?.path??'')===expectedInitRoot,'DEPLOYMENT_CONTINUATION_INVALID','Predecessor initialization must remain in project-owned storage.');
  previous.initializationPath=proof.initialization.path;
  const initialization=pinned(proof.initialization,proof.initialization.path);previous.dataDirectory=initialization.dataDirectory;
  requireThat(readInitialization(previous,seen)?.status==='ready','DEPLOYMENT_CONTINUATION_INVALID','The stopped predecessor needs a valid completed initialization.');
  const state=proof.state;
  requireThat(state?.schema==='aisep-generated-application-project-deployment-state/1'&&state.projectId===snapshot.project.id&&state.packageKey===previous.key
   &&state.status==='stopped'&&equal(state.source,previous.source)&&state.inputHash===previous.source.inputHash
   &&state.revision===previous.revision&&state.buildHash===previous.buildHash&&equal(state.semanticBinding,previous.semanticBinding)
   &&state.humanReviewSubmitted===false&&state.businessAcceptance===false&&/^[a-f0-9-]{36}$/u.test(state.operationId??''),
  'DEPLOYMENT_CONTINUATION_INVALID','Continuation requires the exact stopped predecessor deployment.');
  const launch=validateLaunch(previous,state),stopFile=path.join(snapshot.directory,'deployment-application-stops',state.operationId+'.json'),stop=pinned(proof.stop,stopFile);
  requireThat(stop.schema==='aisep-generated-application-stop/1'&&stop.mode==='deployment'&&equal(stop.identity,receiptIdentity(previous.processOptions.authorization))
   &&stop.pid===launch.pid&&stop.terminationConfirmed===true&&stop.treeTerminationConfirmed===true,
  'DEPLOYMENT_CONTINUATION_INVALID','The predecessor process tree must have a retained confirmed stop.');
  requireThat(equal(storage(snapshot.profile),storage(previous.profile)),'DEPLOYMENT_STORAGE_TRANSITION_REQUIRED',
   'The successor changed the database file, complete schema or ordered migrations. An explicit storage transition is required.');
  return previous;
 }
 function readInitialization(snapshot,seen=new Set()){
  const file=initializationFile(snapshot);if(!exists(file))return null;
  try{
   requireThat(seen.size<128&&!seen.has(file),'DEPLOYMENT_INITIALIZATION_INVALID','Initialization ancestry must be bounded and acyclic.');seen.add(file);
   const value=read(file);
   // Another controller may have completed the immutable continuation after
   // capture. Validate its full proof before using the retained data path.
   if(value.packageKey===snapshot.key&&value.continuation)snapshot.dataDirectory=value.dataDirectory;
   requireThat(value.schema==='aisep-generated-application-project-initialization/1'&&value.projectId===snapshot.project.id
    &&value.packageKey===snapshot.key&&equal(value.identity,snapshot.identity)&&value.dataDirectory===dataFor(snapshot)
    &&/^[a-f0-9-]{36}$/u.test(value.operationId??'')&&['starting','ready','failed'].includes(value.status)
    &&value.businessAcceptance===false,'DEPLOYMENT_INITIALIZATION_INVALID','The retained migration identity must match the exact current application.');
   if(value.status==='ready'&&value.continuation){
    const transition=value.continuation,accepted=[snapshot.acceptedPublication,...snapshot.acceptedAncestors??[]].filter(Boolean);
    requireThat(transition.schema==='aisep-generated-application-storage-continuation/1'
     &&accepted.some(item=>equal(item.publicationIdentity,transition.successor?.publicationIdentity)&&item.publicationId===transition.successor.publicationId)
     &&transition.storageHash===canonicalHash(storage(snapshot.profile)),'DEPLOYMENT_CONTINUATION_INVALID','The continuation must retain its accepted successor and exact storage contract.');
    const previous=validatePredecessor(snapshot,transition.predecessor,seen);
    requireThat(value.dataDirectory===dataFor(previous),'DEPLOYMENT_CONTINUATION_INVALID','The successor must retain the exact predecessor data directory.');
    inspect(value.dataDirectory,{directory:true});
   }else if(value.status==='ready'){
    requireThat(value.dataDirectory===defaultData(snapshot),'DEPLOYMENT_INITIALIZATION_INVALID','Initial migration data must use its own profile directory.');
    inspect(dataFor(snapshot),{directory:true});
    const receipt=value.receipt,identity=receiptIdentity(snapshot.processOptions.authorization),cleanup=receipt?.cleanup;
    requireThat(receipt?.schema==='aisep-generated-application-management/1'&&receipt.operation==='migrate'&&receipt.mode==='deployment'
     &&equal(receipt.identity,identity)&&receipt.packageDirectory===snapshot.packageDirectory&&receipt.dataDirectory===dataFor(snapshot)
     &&equal(receipt.entry,snapshot.packageFiles.find(item=>item.path===snapshot.profile.contract.launch.managementEntryPoint))
     &&Number.isSafeInteger(receipt.pid)&&receipt.pid>0&&receipt.exitCode===0&&receipt.signal===null&&receipt.terminationConfirmed===true
     &&receipt.businessAcceptance===false&&receipt.backup===null&&cleanup?.schema==='aisep-generated-application-stop/1'
     &&cleanup.mode==='deployment'&&equal(cleanup.identity,identity)&&cleanup.pid===receipt.pid&&cleanup.terminationConfirmed===true
     &&cleanup.treeTerminationConfirmed===true,'DEPLOYMENT_INITIALIZATION_INVALID','A successful retained management migration is required.');
   }
   return value;
  }catch(error){if(error.code?.startsWith('DEPLOYMENT_CONTINUATION')||error.code==='DEPLOYMENT_STORAGE_TRANSITION_REQUIRED')throw error;
   throw fault('DEPLOYMENT_INITIALIZATION_INVALID','The retained migration receipt is invalid or belongs to another application. Preserve it before retrying.');}
 }
 function saved(snapshot){
  const initialization=readInitialization(snapshot);
  if(!exists(stateFile(snapshot)))return null;
  try{
   const state=read(stateFile(snapshot));
   requireThat(state.schema==='aisep-generated-application-project-deployment-state/1'&&state.projectId===snapshot.project.id
    &&hash(state.packageKey)&&hash(state.inputHash)&&state.inputHash===state.source?.inputHash&&hash(state.buildHash)
    &&/^rev_[0-9]+$/u.test(state.revision??'')&&['starting','running','stopped','failed'].includes(state.status)
    &&/^[a-f0-9-]{36}$/u.test(state.operationId??'')&&state.humanReviewSubmitted===false&&state.businessAcceptance===false
    &&Array.isArray(state.reasons)&&state.reasons.every(item=>typeof item?.code==='string'&&typeof item.message==='string'),
   'DEPLOYMENT_STATE_INVALID','The saved generated application deployment state is invalid.');
   if(state.packageKey===snapshot.key){
    requireThat(equal(state.source,snapshot.source)&&state.revision===snapshot.revision&&state.buildHash===snapshot.buildHash&&equal(state.semanticBinding,snapshot.semanticBinding),
     'DEPLOYMENT_STATE_INVALID','The saved application source identity changed.');
    if(['running','stopped'].includes(state.status)){
     requireThat(initialization?.status==='ready','DEPLOYMENT_STATE_INVALID','The saved application needs its successful retained migration receipt.');
     validateLaunch(snapshot,state);
    }
   }
   return state;
  }catch{throw fault('DEPLOYMENT_STATE_INVALID','The saved generated application deployment state is invalid. Preserve it before retrying.');}
 }
 function persist(snapshot,state){const record={...state,schema:'aisep-generated-application-project-deployment-state/1',projectId:snapshot.project.id,
  source:snapshot.source,inputHash:snapshot.source.inputHash,revision:snapshot.revision,buildHash:snapshot.buildHash,semanticBinding:snapshot.semanticBinding,packageKey:snapshot.key,humanReviewSubmitted:false,businessAcceptance:false};atomic(stateFile(snapshot),record);return record;}
 async function current(snapshot,{requireIdle=true}={}){
  if(requireIdle)idle(snapshot.project.id);
  const fresh=await capture(snapshot.project.id,{revision:snapshot.revision,buildHash:snapshot.buildHash});
  if(requireIdle)idle(snapshot.project.id);
  requireThat(equal(fresh.identity,snapshot.identity),'DEPLOYMENT_SOURCE_CHANGED','The adopted source, publication or application certificate changed.');
  requireThat(sameRuntime(fresh,snapshot),'APPLICATION_MODEL_RUNTIME_CHANGED','The private application model provision changed; start a new application.');
  saved(fresh);return fresh;
 }
 async function closeEntry(entry){
  const stop=await entry.app.close();owned.delete(entry);
  // The transport always attempts cleanup, including after authority revocation.
  const stopPath=path.join(entry.snapshot.directory,'deployment-application-stops',entry.operationId+'.json');
  atomic(stopPath,stop);
  if(stop.terminationConfirmed===true&&stop.treeTerminationConfirmed===true){
   if(exists(stateFile(entry.snapshot))){const prior=read(stateFile(entry.snapshot));
    if(prior.packageKey===entry.key&&prior.operationId===entry.operationId&&prior.status==='running')persist(entry.snapshot,{...prior,status:'stopped',url:null,stoppedAt:new Date().toISOString()});}
   releaseClaim(entry.snapshot,entry.operationId);
  }
  return stop;
 }
 async function discard(projectId){
  const entry=managed.get(projectId);if(!entry)return;
  await closeEntry(entry);managed.delete(projectId);
 }
 // A draft can supersede the development input while people continue to use
 // the installed release. Never confer current-development authority on it.
 function retained(entry){
  const {snapshot,operationId}=entry,projectId=snapshot.project.id;
  const claim=claims.get(operationId),state=saved(snapshot);
  requireThat(!closed&&managed.get(projectId)===entry&&owned.has(entry)&&entry.app.baseUrl&&runtimeCurrent(snapshot)&&
    claim&&equal(read(claim.file),claim.value)&&state?.packageKey===entry.key&&state.operationId===operationId&&
    state.status==='running'&&state.url===entry.app.baseUrl,
    'DEPLOYMENT_STATE_INVALID','Only the original, running deployment may continue serving its installed version.');
  const checked=applicationDelivery.verifyRunningPublication(projectId,snapshot.acceptedPublication);
  requireThat(acceptedPredecessor([checked],state),'DEPLOYMENT_STATE_INVALID','The running application no longer matches its verified publication.');
  return snapshot;
 }
 async function previousVersion(entry){
  const snapshot=retained(entry),scope=observation();
  scope.running=entry;
  try{await entry.app.health();}finally{scope.running=null;}
  retained(entry);
  return {schema:'aisep-running-predecessor/1',projectId:snapshot.project.id,current:false,status:'running',
    revision:snapshot.revision,buildHash:snapshot.buildHash,inputHash:snapshot.source.inputHash,url:entry.app.baseUrl};
 }
 function changedWorking(entry){
  if(!entry||closed||pending.has(entry.snapshot.project.id))return false;
  const space=readSpaceRecord(entry.snapshot.directory)?.space;
  return Boolean(space && hash(entry.snapshot.source.workingHash)&&workingIdentity(space).hash!==entry.snapshot.source.workingHash);
 }

 async function healthy(entry,{requireIdle=false}={}){
  await current(entry.snapshot,{requireIdle});
  await entry.app.health();
  await current(entry.snapshot,{requireIdle});
  requireThat(entry.app.baseUrl,'DEPLOYMENT_NOT_RUNNING','The owned generated application stopped.');
 }
 const claimFile=snapshot=>path.join(snapshot.directory,'deployment-application-process-claim.json');
 function acquireClaim(snapshot,operationId){
  // A crash leaves this claim intact. PID guesses or elapsed time cannot prove
  // that an old process tree stopped, so another controller never steals it.
  const file=claimFile(snapshot),value={schema:'aisep-generated-application-process-claim/1',projectId:snapshot.project.id,packageKey:snapshot.key,operationId};
  inspect(file,{missing:true});
  try{fs.writeFileSync(file,JSON.stringify(value)+'\n',{flag:'wx'});}
  catch(error){if(error.code==='EEXIST')throw fault('DEPLOYMENT_PROCESS_OWNED','Another deployment owns this project application process. A confirmed stop is required.');throw error;}
  claims.set(operationId,{file,value});
 }
 function releaseClaim(snapshot,operationId){
  const claim=claims.get(operationId);if(!claim)return;
  requireThat(claim.file===claimFile(snapshot)&&equal(read(claim.file),claim.value),'DEPLOYMENT_PROCESS_CLAIM_INVALID','The exclusive project process claim changed.');
  fs.unlinkSync(claim.file);claims.delete(operationId);
 }
 async function continuation(snapshot,state,operationId,trial){
  if(readInitialization(snapshot))return;
  if(!state){
   const retained=path.join(snapshot.directory,'deployment-application-initializations');
   requireThat(!exists(retained)||fs.readdirSync(inspect(retained,{directory:true})).length===0,
    'DEPLOYMENT_CONTINUATION_REQUIRED','Retained project initialization needs its exact predecessor deployment state.');return;
  }
  if(state.packageKey===snapshot.key)return;
  const ancestor=acceptedPredecessor(snapshot.acceptedAncestors,state);
  requireThat(ancestor,'DEPLOYMENT_CONTINUATION_REQUIRED','Existing project data needs exact retained accepted-publication ancestry.');
  const base=path.join(snapshot.directory,'deployment-application-initializations',ancestor.profile.profileHash+'.json'),exact=base.slice(0,-5)+'-'+state.packageKey+'.json';
  const file=exists(exact)?exact:base,initialization=read(file),proof={packageKey:state.packageKey,identity:initialization.identity,
   acceptedPublication:{publicationId:ancestor.publicationId,publicationIdentity:ancestor.publicationIdentity},initialization:pin(file),state:structuredClone(state),
   stop:pin(path.join(snapshot.directory,'deployment-application-stops',state.operationId+'.json'))};
  const previous=validatePredecessor(snapshot,proof,new Set());
  const database=storage(snapshot.profile),databaseFile=path.resolve(dataFor(previous),database.file);
  requireThat(path.relative(dataFor(previous),databaseFile).split(path.sep).every(part=>part!=='..')&&databaseFile!==dataFor(previous),
   'DEPLOYMENT_CONTINUATION_INVALID','The adopted database must remain inside retained external application data.');
  inspect(databaseFile,{database:true});
  let backup;
  try{
   backup=await createUpgradeBackup({database:databaseFile,schemaSql:database.schemaSql,operationId,
     directory:directory(path.join(snapshot.directory,'deployment-application-backups')),from:previous.revision,to:snapshot.revision});
   // If a writer committed during shutdown the old health check is no longer
   // evidence for these rows. Test the exact final backup under its app name.
   const final=trial?.workspace?observeWorkspace(backup.path,snapshot.profile.contract.http?.operations):null;
   if(!trial||trial.workspace&&final?.digest!==trial.workspace.digest){
    await preflight(snapshot,{snapshot:previous},operationId,{finalCopy:backup.path});
   }
  }catch(error){
   const issue={code:'DEPLOYMENT_STOPPED_RECHECK_FAILED',message:'The previous version has stopped. The final data check failed. Preserve the data and review the backup before retrying.'};
   atomic(path.join(snapshot.directory,'deployment-application-preflight',operationId+'-stopped.json'),
     {from:previous.revision,to:snapshot.revision,operationId,stopped:true,status:'failed',finishedAt:new Date().toISOString(),backupVerified:backup?.restoredCopy===true,reason:upgradeIssue(error.code)??issue});
   stoppedFailures.set(snapshot.project.id,{key:snapshot.key,issue});
   throw fault(issue.code,issue.message);
  }
  snapshot.dataDirectory=dataFor(previous);
  const value={schema:'aisep-generated-application-project-initialization/1',projectId:snapshot.project.id,packageKey:snapshot.key,identity:snapshot.identity,
   dataDirectory:dataFor(snapshot),operationId,status:'ready',startedAt:new Date().toISOString(),completedAt:new Date().toISOString(),businessAcceptance:false,
   continuation:{schema:'aisep-generated-application-storage-continuation/1',storageHash:canonicalHash(database),successor:snapshot.acceptedPublication,predecessor:proof,backup}};
  const target=initializationFile(snapshot);directory(path.dirname(target));
  fs.writeFileSync(target,JSON.stringify(value,null,2)+'\n',{flag:'wx'});readInitialization(snapshot);
 }
 async function initialize(snapshot,processOptions,operationId){
  const existing=readInitialization(snapshot);
  if(existing){
   requireThat(existing.status==='ready','DEPLOYMENT_INITIALIZATION_INCOMPLETE','A previous migration did not complete successfully. Preserve its data and receipt before retrying.');
   return;
  }
  const dataDirectory=dataFor(snapshot),file=initializationFile(snapshot);
  inspect(dataDirectory,{directory:true,missing:true});
  requireThat(!exists(dataDirectory)||fs.readdirSync(dataDirectory).length===0,'DEPLOYMENT_INITIALIZATION_REQUIRED',
   'Existing application data has no retained successful migration receipt. Preserve it before retrying.');
  const starting={schema:'aisep-generated-application-project-initialization/1',projectId:snapshot.project.id,packageKey:snapshot.key,
   identity:snapshot.identity,dataDirectory,operationId,status:'starting',startedAt:new Date().toISOString(),businessAcceptance:false};
  directory(path.dirname(file));
  // Claim initialization before the child can touch data. An interrupted or
  // failed non-idempotent migration is never replayed based on file presence.
  try{fs.writeFileSync(file,JSON.stringify(starting,null,2)+'\n',{flag:'wx'});}
  catch(error){if(error.code!=='EEXIST')throw error;const concurrent=readInitialization(snapshot);
   requireThat(concurrent?.status==='ready','DEPLOYMENT_INITIALIZATION_INCOMPLETE','Another migration owns this application data directory.');return;}
  try{
   const result=await runGeneratedApplicationManagement({...processOptions,operation:'migrate'});
   await current(snapshot);
   requireThat(equal(readInitialization(snapshot),starting),'DEPLOYMENT_INITIALIZATION_INVALID','The migration claim changed while management was running.');
   atomic(file,{...starting,status:'ready',completedAt:new Date().toISOString(),receipt:result.receipt});
   readInitialization(snapshot);
  }catch(error){
   // Keep a foreign or corrupt receipt intact for diagnosis.
   try{if(equal(readInitialization(snapshot),starting))atomic(file,{...starting,status:'failed',failedAt:new Date().toISOString(),reasons:[reason(error)]});}catch{}
   throw error;
  }
 }
 function applicationOptions(snapshot,dataDirectory,getEntry){
  return {...snapshot.processOptions,dataDirectory,verifyAuthorization:async request=>{
   const entry=getEntry(),checkingInstalled=entry && observation()?.running===entry && ['before-health','after-health'].includes(request.phase);
   const fresh=checkingInstalled?retained(entry):await current(snapshot,{requireIdle:!entry&&request.phase!=='after-stop'});
   requireThat(equal(request.authorization,fresh.processOptions.authorization)&&equal(request.profile,fresh.profile)
     &&request.packageDirectory===fresh.packageDirectory&&request.packageManifestHash===fresh.packageManifestHash&&request.dataDirectory===dataDirectory,
    'APPLICATION_AUTHORIZATION_INVALID','The launch must retain the exact current certificate, package and storage identity.');
   return structuredClone(fresh.processOptions.authorization);
  }};
 }
 // The deployment request carries only identity pins. Obtain row extensions
 // from the actual installed and candidate releases, including stopped runs.
 function workspaceModels(before,after){
  const queries=after.profile.contract.http?.operations??[];
  if(!queries.some(q=>q.operationId==='query.work.q0'))return;
  const modelOf=snapshot=>{
   const pin=snapshot.adoptedIdentity?.packageIdentity;
   if(pin?.source!=='confirmed-space-release')return;
   const bundle=readReleasedRequirements(snapshot.directory,pin.baselineId);
   requireThat(bundle?.hash&&bundle.hash===pin.releaseHash&&bundle.confirmation?.id===pin.baselineId&&bundle.confirmation.acceptedBy==='user'&&
     bundle.packageV4?.pins?.specHash===pin.specHash,'DEPLOYMENT_CONTINUATION_INVALID','The confirmed workspace specification is unavailable.');
   return bundle.packageV4.specification.model;
  };
  return {previous:modelOf(before),next:modelOf(after)};
 }
 async function preflight(snapshot,previous,operationId,{finalCopy=null}={}){
  const stopped=Boolean(finalCopy);
  const database=storage(snapshot.profile);
  // A local app without external IO can be started against an isolated SQLite
  // snapshot. A rehearsal may not initialize accounts or call external adapters.
  if(snapshot.profile.contract.ioBindings?.some(item=>item.kind!=='identity-session'))return;
  const file=path.resolve(dataFor(previous.snapshot),database.file);
  requireThat(path.dirname(file)===dataFor(previous.snapshot),'DEPLOYMENT_CONTINUATION_INVALID','Expected a project-local SQLite database.');
  inspect(file,{database:true});
  const root=directory(path.join(snapshot.directory,'deployment-application-preflight'));
  const report={stopped,from:previous.snapshot.revision,to:snapshot.revision,operationId,startedAt:new Date().toISOString()};
  try{
   const trial=await rehearseUpgrade({database:finalCopy??file,liveDatabase:file,filename:database.file,schemaSql:database.schemaSql,directory:root,queries:snapshot.profile.contract.http?.operations,
    models:workspaceModels(previous.snapshot,snapshot)},async work=>{
    const options=applicationOptions(snapshot,work,()=>null);
    const candidate=await launchGeneratedApplication(options);
    try{await candidate.health();}
    finally{
     const stopped=await candidate.close();
     requireThat(stopped.terminationConfirmed&&stopped.treeTerminationConfirmed,'DEPLOYMENT_HEALTH_FAILED','The rehearsal process did not stop.');
    }
   });
   await current(snapshot);if(!stopped)retained(previous);
   atomic(path.join(root,operationId+(stopped?'-final':'')+'.json'),{...report,...trial,status:'passed',finishedAt:new Date().toISOString()});
   return trial;
  }catch(error){
   const issue=upgradeIssue(error.code)??rehearsalFailure;
   atomic(path.join(root,operationId+(stopped?'-final':'')+'.json'),{...report,status:'failed',finishedAt:new Date().toISOString(),reason:issue});
   if(!stopped){previous.failedRehearsal=snapshot.key;previous.failedRehearsalCode=issue.code;}
   throw fault(issue.code,issue.message);
  }
 }
 async function perform(projectId,expected){
  let snapshot,entry,trial,operationStarted=false,usingExisting=false,closingPredecessor=false;const operationId=randomUUID(),startedAt=new Date().toISOString();
  // Repeated current()/healthy() guards inside one transaction share one expensive
  // freshness result; any changed byte changes the fingerprint and forces a re-run.
  try{
   idle(projectId);snapshot=await capture(projectId);idle(projectId);
   requireThat(expected.expectedInputHash===snapshot.source.inputHash&&expected.expectedRevision===snapshot.revision&&expected.expectedBuildHash===snapshot.buildHash,
    'DEPLOYMENT_EXPECTED_IDENTITY_CHANGED','Refresh the current project before deployment.');saved(snapshot);
   const previous=managed.get(projectId);
   if(previous?.key===snapshot.key&&sameRuntime(previous.snapshot,snapshot)){usingExisting=true;await healthy(previous,{requireIdle:true});return projection(projectId,snapshot,'running',[],previous.app.baseUrl);}
   if(previous){
    retained(previous);
    requireThat(acceptedPredecessor(snapshot.acceptedAncestors,saved(previous.snapshot)),
      'DEPLOYMENT_CONTINUATION_REQUIRED','Verify the current installation before upgrading it.');
    requireThat(equal(storage(snapshot.profile),storage(previous.snapshot.profile)),
      'DEPLOYMENT_STORAGE_TRANSITION_REQUIRED','The current database needs an explicit transition. The old version is still running.');
    trial=await preflight(snapshot,previous,operationId);
    closingPredecessor=true;await discard(projectId);closingPredecessor=false;
   }
   acquireClaim(snapshot,operationId);
   await continuation(snapshot,saved(snapshot),operationId,trial);
   stoppedFailures.delete(projectId);
   persist(snapshot,{status:'starting',operationId,startedAt,url:null,reasons:[]});
   operationStarted=true;
   await current(snapshot);
   const model=runtimeCaptures.get(snapshot);
   const processOptions=applicationOptions(snapshot,dataFor(snapshot),()=>entry);
   await initialize(snapshot,processOptions,operationId);
   const app=await launchGeneratedApplication({...processOptions,...(model?{modelRuntime:model.resolution.snapshot,isModelRuntimeCurrent:()=>runtimeCurrent(snapshot)}:{})});
   entry={app,key:snapshot.key,snapshot,operationId};owned.add(entry);
   await healthy(entry,{requireIdle:true});
   const receipt=app.receipt,file=launchFile(snapshot,operationId);atomic(file,receipt);await current(snapshot);
   persist(snapshot,{status:'running',operationId,startedAt,runningAt:new Date().toISOString(),url:app.baseUrl,reasons:[],
    launchReceiptPath:file,launchReceiptSha256:sha(fs.readFileSync(file))});
   managed.set(projectId,entry);return projection(projectId,snapshot,'running',[],app.baseUrl);
  }catch(error){
   if(!entry&&(!operationStarted||usingExisting)&&['DEPLOYMENT_EXPECTED_IDENTITY_CHANGED','DEPLOYMENT_BUSY','DEPLOYMENT_SERVICE_CLOSED'].includes(error.code))throw error;
   const failures=[];
   if(entry){try{await closeEntry(entry);}catch(stopError){failures.push(reason(stopError));}}
   if(!closingPredecessor&&(operationStarted||usingExisting)&&managed.has(projectId)){try{await discard(projectId);}catch(stopError){failures.push(reason(stopError));}}
   if(!entry&&!error.terminationError){try{releaseClaim(snapshot,operationId);}catch(claimError){failures.push(reason(claimError));}}
   if(snapshot){const failure={status:'failed',operationId,startedAt,failedAt:new Date().toISOString(),url:null,reasons:[reason(error),...failures]};
    atomic(path.join(snapshot.directory,'deployment-application-failures',operationId+'.json'),failure);
    if(operationStarted&&error.code!=='DEPLOYMENT_STATE_INVALID')persist(snapshot,failure);
   }
   throw error;
  }
 }
 function deploy(projectId,expected){
  try{
   validateExpected(expected);idle(projectId);const prior=pending.get(projectId);
   if(prior){requireThat(equal(prior.expected,expected),'DEPLOYMENT_BUSY','Another deployment is already running.');return prior.promise;}
   const frozen=structuredClone(expected),promise=observe(()=>withRequirementsReleaseReadScope(()=>perform(projectId,frozen))).finally(()=>pending.delete(projectId));
   pending.set(projectId,{expected:frozen,promise});return promise;
  }catch(error){return Promise.reject(error);}
 }
 async function status(projectId){return withValidatorSnapshot(()=>observe(()=>withRequirementsReleaseReadScope(async()=>{
  let snapshot,prior;
  try{snapshot=await capture(projectId);prior=saved(snapshot);}
  catch(error){
   if(pending.has(projectId))return {...projection(projectId,null,'starting'),current:false};
   const previous=managed.get(projectId);
   try{
    if(changedWorking(previous))return {...projection(projectId,null,'stale',[reason(error)]),current:false,previous:await previousVersion(previous)};
   }catch(failed){error=failed;}
   let cleanupError;try{await discard(projectId);}catch(failed){cleanupError=failed;}
   let historical=false;try{historical=exists(path.join(store.projectDir(projectId),'deployment-application-state.json'));}catch{}
   return {...projection(projectId,null,['DEPLOYMENT_STATE_INVALID','DEPLOYMENT_INITIALIZATION_INVALID'].includes(error.code)?'failed':historical?'stale':'unavailable',[reason(error),...(cleanupError?[reason(cleanupError)]:[])]),current:false};
  }
  if(pending.has(projectId))return projection(projectId,snapshot,'starting');
  const entry=managed.get(projectId);
  if(entry?.key===snapshot.key&&sameRuntime(entry.snapshot,snapshot)&&!closed){
   try{await healthy(entry);return projection(projectId,snapshot,'running',[],entry.app.baseUrl);}
   catch(error){let cleanupError;try{await discard(projectId);}catch(failed){cleanupError=failed;}
    return {...projection(projectId,snapshot,'failed',[reason(error),...(cleanupError?[reason(cleanupError)]:[])]),current:false};}
  }
  const stopped=stoppedFailures.get(projectId);
  if(!entry&&stopped?.key===snapshot.key&&prior?.status==='stopped')return projection(projectId,snapshot,'failed',[stopped.issue]);
  const result=prior?.packageKey===snapshot.key?projection(projectId,snapshot,prior.status==='failed'?'failed':'stopped',prior.reasons):projection(projectId,snapshot,'ready');
  if(entry){
   try{
    if(entry.key!==snapshot.key&&acceptedPredecessor(snapshot.acceptedAncestors,prior)){
     const issue=failedUpgradeReason(entry,snapshot.key);
     return {...(issue?projection(projectId,snapshot,'failed',[issue]):result),previous:await previousVersion(entry)};
    }
   }catch(error){result.reasons=[...result.reasons,reason(error)];}
   await discard(projectId);
  }
  return result;
 })));}
 async function download(projectId,expected){
  validateExpected(expected);
  return withValidatorSnapshot(()=>withRequirementsReleaseReadScope(async()=>{
   // Download reads one pinned immutable revision. A sibling build does
   // not modify this package or hold its publication for writing.
   idle(projectId,{readOnly:true});
   const snapshot=await capture(projectId),state=saved(snapshot);
   requireThat(!pending.has(projectId)&&state?.packageKey===snapshot.key&&['running','stopped'].includes(state.status)&&
     expected.expectedRevision===snapshot.revision&&expected.expectedBuildHash===snapshot.buildHash&&
     expected.expectedInputHash===snapshot.source.inputHash&&desktopInstall(snapshot,dataFor(snapshot)),
     'DEPLOYMENT_EXPECTED_IDENTITY_CHANGED','Refresh the current installation before downloading.');
   idle(projectId,{readOnly:true});return desktopArchive(snapshot);
  }));
 }
 function close(){
  if(closing)return closing;closed=true;
  closing=(async()=>{
   await Promise.allSettled([...pending.values()].map(item=>item.promise));
   const results=await Promise.allSettled([...owned].map(async entry=>{
    await closeEntry(entry);
    try{const prior=saved(entry.snapshot);if(prior?.status==='running'&&prior.operationId===entry.operationId)persist(entry.snapshot,{...prior,status:'stopped',url:null,stoppedAt:new Date().toISOString()});}catch{/* Saved evidence cannot prevent process cleanup. */}
   }));managed.clear();const failures=results.filter(result=>result.status==='rejected').map(result=>result.reason);
   if(failures.length)throw new AggregateError(failures,'Owned generated applications could not all be closed.');
  })();return closing;
 }
 function invalidateModelRuntime(projectId){
  if(projectId===undefined)runtimeEpoch++;else runtimeEpochs.set(projectId,(runtimeEpochs.get(projectId)??0)+1);
  applicationModelRuntime?.invalidate(projectId);
  return (async()=>{
   const entries=[...owned].filter(entry=>projectId===undefined||entry.snapshot.project.id===projectId);
   const results=await Promise.allSettled(entries.map(async entry=>{try{await closeEntry(entry);}finally{if(managed.get(entry.snapshot.project.id)===entry)managed.delete(entry.snapshot.project.id);}}));
   const failures=results.filter(result=>result.status==='rejected').map(result=>result.reason);
   if(failures.length)throw new AggregateError(failures,'Owned model applications could not all be stopped.');
  })();
 }
 return Object.freeze({deploy,status,download,close,invalidateModelRuntime});
}
