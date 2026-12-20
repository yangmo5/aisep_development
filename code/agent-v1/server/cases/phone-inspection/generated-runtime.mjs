// Trusted application adapter. Business classifications come exclusively from
// the checked generated CLI; this module never executes the grading DSL.
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,writeFile,mkdir,lstat,readdir,realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {canonicalHash} from '../../requirements/identity.mjs';
import {createInspectionReview,recordAgentJudgment,buildFinalReport} from './human-review.mjs';
import {toMechanicalInput} from '../../../../experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot=path.resolve(here,'../../../..');
const guardPath=path.join(here,'generated-runtime-guard.mjs');
const execute=promisify(execFile),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const text=value=>typeof value==='string'&&value.trim().length>0&&!/\p{Cc}/u.test(value);
const equal=(a,b)=>canonicalHash(a)===canonicalHash(b);
const error=(code,message)=>Object.assign(new Error(message),{code});
const reject=(code,message)=>{throw error(code,message);};
const artifactNames=['service','generatedContract','developmentInput','release','checks','gradingDraft','gradingContract','sourceBundle','runtimeContract'];
const runtimeFiles=[
 'agent-v1/server/cases/phone-inspection/generated-runtime.mjs',
 'agent-v1/server/cases/phone-inspection/generated-runtime-guard.mjs',
 'agent-v1/server/cases/phone-inspection/application-service.mjs',
 'agent-v1/server/cases/phone-inspection/human-review.mjs',
 'agent-v1/server/cases/phone-inspection/review-service.mjs',
 'agent-v1/server/cases/phone-inspection/http.mjs',
 'agent-v1/server/requirements/identity.mjs',
 'agent-v1/server/requirements/space/hci/image-evidence.mjs',
 'agent-v1/server/model.mjs',
 'agent-v1/server/model-providers.mjs',
 'agent-v1/scripts/serve-generated-phone-inspection.mjs',
 'agent-v1/ui/phone-inspection/index.html',
 'agent-v1/ui/phone-inspection/app.js',
 'agent-v1/ui/phone-inspection/app.css',
 'agent-v1/ui/phone-inspection/i18n.js',
 'agent-v1/ui/shared/design-tokens.css',
 'agent-v1/ui/shared/design-tokens.json',
 'agent-v1/ui/shared/components/pilot.css',
 'agent-v1/ui/shared/conversation-drafts.js',
 'experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer.mjs',
 'experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer-v2.mjs',
 'experiments/yinhe-phone-inspection/2026-11-23-component-model-probe/mechanical/contract.json',
 'agent-v1/tests/phone-inspection-generated-runtime.test.mjs',
 'agent-v1/tests/phone-inspection-human-review.test.mjs',
 'agent-v1/tests/phone-inspection-review-service.test.mjs',
 'agent-v1/tests/phone-inspection-application.test.mjs',
 'agent-v1/tests/phone-inspection-http.test.mjs',
];

function safeRelative(value){
 if(typeof value!=='string'||!value||value.includes('\\')||value.includes('\0')||value.startsWith('/')||/[:<>"|?*]/.test(value)
  ||value.split('/').some(segment=>!segment||segment==='.'||segment==='..'||/[. ]$/.test(segment)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment)))reject('DEPLOYMENT_PATH_INVALID','Deployment paths must be confined normalized relative paths.');
 return value;
}
const contained=(root,target)=>target===root||target.startsWith(root+path.sep);
async function confinedFile(root,relative){
 const normalized=safeRelative(relative),absolute=path.resolve(root,...normalized.split('/'));
 if(!contained(root,absolute))reject('DEPLOYMENT_PATH_INVALID','An artifact escaped its deployment directory.');
 let current=root;
 for(const segment of normalized.split('/')){
  current=path.join(current,segment);const info=await lstat(current).catch(()=>reject('DEPLOYMENT_FILE_CHANGED','A pinned deployment file is missing.'));
  if(info.isSymbolicLink())reject('DEPLOYMENT_SYMLINK_REJECTED','Deployment artifacts cannot contain symbolic links.');
 }
 const info=await lstat(absolute);if(!info.isFile())reject('DEPLOYMENT_PATH_INVALID','A declared artifact must be a regular file.');
 return {absolute,info};
}
async function directoryRoot(value){
 if(typeof value!=='string'||!path.isAbsolute(value))reject('DEPLOYMENT_PATH_INVALID','An explicit absolute directory is required.');
 const root=path.resolve(value),resolved=await realpath(root).catch(()=>reject('DEPLOYMENT_PATH_INVALID','The deployment directory does not exist.'));
 // Windows realpath expands legitimate 8.3 directory names. Inspect every
 // ancestor rather than confusing that spelling change with a junction.
 const prefix=path.parse(root).root;let current=prefix;
 for(const segment of root.slice(prefix.length).split(path.sep).filter(Boolean)){
  current=path.join(current,segment);const info=await lstat(current);
  if(info.isSymbolicLink())reject('DEPLOYMENT_SYMLINK_REJECTED','The deployment root must not contain symbolic links or junctions.');
 }
 if(!(await lstat(root)).isDirectory())reject('DEPLOYMENT_PATH_INVALID','The deployment root must be a directory.');
 return resolved;
}

/** Resolve a mutable target without creating anything or following a junction. */
export async function validateMutableDeploymentTarget({target,revisionDirectory,kind='directory'}={}){
 if(typeof target!=='string'||!path.isAbsolute(target)||!['directory','file'].includes(kind))reject('DEPLOYMENT_PATH_INVALID','Mutable deployment targets must be explicit absolute paths.');
 const revisionRoot=await directoryRoot(revisionDirectory),absolute=path.resolve(target);
 const inspect=async value=>{
  try{return await lstat(value);}catch(failure){if(failure.code==='ENOENT')return null;reject('DEPLOYMENT_PATH_INVALID','A mutable deployment ancestor cannot be inspected.');}
 };
 const targetInfo=await inspect(absolute);
 if(targetInfo?.isSymbolicLink())reject('DEPLOYMENT_SYMLINK_REJECTED','Mutable deployment targets cannot contain symbolic links or junctions.');
 const suffix=[path.basename(absolute)];let ancestor=path.dirname(absolute),ancestorInfo=await inspect(ancestor);
 while(!ancestorInfo){
  suffix.unshift(path.basename(ancestor));const parent=path.dirname(ancestor);
  if(parent===ancestor)reject('DEPLOYMENT_PATH_INVALID','A mutable deployment target needs an existing directory ancestor.');
  ancestor=parent;ancestorInfo=await inspect(ancestor);
 }
 // directoryRoot checks every existing ancestor and expands legitimate Windows
 // short names. Missing path components are appended only after that check.
 const canonicalAncestor=await directoryRoot(ancestor);
 const canonicalTarget=targetInfo?await realpath(absolute):path.join(canonicalAncestor,...suffix);
 if(contained(revisionRoot,canonicalTarget))reject('DEPLOYMENT_PATH_INVALID','Mutable deployment targets must stay outside the canonical immutable revision.');
 if(targetInfo&&((kind==='directory'&&!targetInfo.isDirectory())||(kind==='file'&&!targetInfo.isFile())))reject('DEPLOYMENT_PATH_INVALID','The mutable target has an incompatible file type.');
 if(kind==='file'&&targetInfo)reject('DEPLOYMENT_OUTPUT_EXISTS','The launch receipt already exists and cannot be overwritten.');
 return canonicalTarget;
}
async function walkFiles(root,relative=''){
 const result=[];
 for(const entry of await readdir(path.join(root,relative),{withFileTypes:true})){
  const item=relative?relative+'/'+entry.name:entry.name;safeRelative(item);
  if(entry.isSymbolicLink())reject('DEPLOYMENT_SYMLINK_REJECTED','Deployment directories cannot contain symbolic links.');
  if(entry.isDirectory())result.push(...await walkFiles(root,item));else if(entry.isFile())result.push(item);else reject('DEPLOYMENT_PATH_INVALID','Deployment directories may contain only regular files and directories.');
 }
 return result.sort();
}
function fileDeclarations(files){
 if(!Array.isArray(files)||files.length===0)reject('DEPLOYMENT_MANIFEST_INVALID','A nonempty complete file manifest is required.');
 const seen=new Set();
 for(const file of files){
  if(!plain(file)||!hash(file.sha256)||!Number.isSafeInteger(file.bytes)||file.bytes<=0)reject('DEPLOYMENT_MANIFEST_INVALID','Every file needs its exact nonempty SHA-256 and positive byte length.');
  const relative=safeRelative(file.path),key=process.platform==='win32'?relative.toLowerCase():relative;
  if(seen.has(key))reject('DEPLOYMENT_MANIFEST_INVALID','Deployment files cannot have duplicate or aliased paths.');seen.add(key);
 }
 return files;
}
async function verifyFiles(root,files,maxBytes){
 const contents=new Map();
 for(const file of fileDeclarations(files)){
  const {absolute,info}=await confinedFile(root,file.path);
  if(info.size!==file.bytes||info.size>maxBytes)reject('DEPLOYMENT_FILE_CHANGED','A pinned file has changed or exceeds the file size bound.');
  const bytes=await readFile(absolute);if(sha(bytes)!==file.sha256)reject('DEPLOYMENT_FILE_CHANGED','A pinned file no longer matches its SHA-256.');contents.set(file.path,bytes);
 }
 return contents;
}
function parse(bytes){try{return JSON.parse(bytes.toString('utf8'));}catch{reject('DEPLOYMENT_MANIFEST_INVALID','A pinned JSON artifact cannot be parsed.');}}

async function runtimeClosure(root){
 const result=new Set(runtimeFiles),queue=runtimeFiles.filter(name=>!name.startsWith('agent-v1/tests/'));
 while(queue.length){
  const relative=queue.pop();if(!/\.(?:mjs|js)$/.test(relative))continue;
  const {absolute}=await confinedFile(root,relative),source=await readFile(absolute,'utf8');
  const references=[...source.matchAll(/(?:^|[;\n])\s*(?:import|export)\s+(?:[^'";]*?\s+from\s*)?['"]([^'"]+)['"]/g),...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)];
  for(const reference of references){
   if(!reference[1].startsWith('.'))continue;
   const dependency=path.resolve(path.dirname(absolute),reference[1]);
   if(!contained(root,dependency))reject('DEPLOYMENT_PATH_INVALID','A trusted runtime import escaped its platform root.');
   const name=path.relative(root,dependency).split(path.sep).join('/');safeRelative(name);
   if(!result.has(name)){result.add(name);queue.push(name);}
  }
 }
 return [...result].sort();
}

/** Describe the reused platform separately from model-generated business code. */
export async function buildPhoneInspectionRuntimeContract({runtimeRoot=repositoryRoot}={}){
 const root=await directoryRoot(runtimeRoot),files=[];
 for(const relative of await runtimeClosure(root)){const {absolute}=await confinedFile(root,relative),bytes=await readFile(absolute);files.push({path:relative,sha256:sha(bytes),bytes:bytes.length});}
 return {schema:'galaxy-phone-inspection-runtime-contract/1',scope:'ecoatm.mechanical',implementation:'trusted_platform',
  capabilities:['original_image_storage','observer_v2','explicit_image_replacement','mandatory_human_review','reviewed_report_export'],
  generatedCapability:'Mechanical assessment and read-only report CLI',nodeVersion:process.versions.node,files};
}

function requireIdentity(manifest,contents){
 const {identity,artifacts}=manifest,get=name=>parse(contents.get(artifacts[name]));
 const development=get('developmentInput'),release=get('release'),generated=get('generatedContract'),checks=get('checks'),contract=get('gradingContract'),sourceBundle=get('sourceBundle'),draft=get('gradingDraft');
 const invalid=()=>reject('DEPLOYMENT_IDENTITY_INVALID','The generated program, adopted source, checks and deployment identities must agree.');
 if(development.schema!=='aisep-rdl-development-input/1'||development.inputHash!==identity.inputHash||development.packageIdentity?.specHash!==identity.specHash
  ||development.packageIdentity?.releaseHash!==identity.releaseHash||development.packageIdentity?.source!=='confirmed-space-release'
  ||!['aisep-space-requirements-release/2','aisep-space-requirements-release/3'].includes(release.schema)||release.hash!==identity.releaseHash
  ||generated.schema!=='aisep-rdl-generated-contract/1'||generated.packageIdentity?.specHash!==identity.specHash||generated.unimplemented?.length
  ||checks.schema!=='aisep-rdl-checks/1'||checks.ok!==true||checks.checker?.id!=='aisep-rdl-generated-contract-checker/2'
  ||!Array.isArray(checks.checks)||checks.checks.length===0||checks.checks.some(check=>check.level==='fail')
  ||!(checks.metrics?.scenarios?.passed>0)||checks.metrics?.scenarios?.failed!==0
  ||checks.deliveryBinding?.packageIdentity?.specHash!==identity.specHash||checks.deliveryBinding?.developmentInput?.inputHash!==identity.inputHash
  ||checks.deliveryBinding?.developmentInput?.sha256!==sha(contents.get(artifacts.developmentInput))
  ||checks.metrics?.generatedContract?.sha256!==sha(contents.get(artifacts.generatedContract)))invalid();
 const declarations=fileDeclarations(generated.files);
 if(!declarations.some(file=>file.path===artifacts.service))invalid();
 for(const file of declarations){const actual=contents.get(file.path);if(!actual||actual.length!==file.bytes||sha(actual)!==file.sha256)invalid();}
 if(!equal(checks.deliveryBinding?.generatedManifest?.files?.map(({path,sha256,bytes})=>({path,sha256,bytes})).sort((a,b)=>a.path.localeCompare(b.path))??[],declarations.map(({path,sha256,bytes})=>({path,sha256,bytes})).sort((a,b)=>a.path.localeCompare(b.path))))invalid();
 if(contract.schema!=='galaxy-component-contract/1'||contract.component!=='mechanical'||contract.actionId!=='action.inspection.assess-mechanical'
  ||contract.queryId!=='query.inspection.mechanical-reports'||contract.rowsId!=='field.inspection.mechanicalReports'
  ||contract.inputPrefix!=='assess.'||contract.writerRole!=='role.inspector'||!contract.readerRoles?.includes('role.viewer')
  ||contract.resultColumn!=='mechanical'||!equal(contract.requiredColumns,['deviceId','evidenceRef','mechanical','reason'])
  ||!Array.isArray(manifest.initialWorld[contract.rowsId])||manifest.initialWorld[contract.rowsId].length!==0)invalid();
 for(const [id,entry]of [[contract.actionId,'command'],[contract.queryId,'query']]){
  const binding=development.contractBindings?.find(value=>value.requirementObjectId===id),record=generated.bindings?.find(value=>(value.bindingId??value.id)===binding?.id);
  if(!binding||!record||binding.artifactPath!==artifacts.service||binding.entryPoint!==entry+':'+id
   ||['requirementObjectId','specHash','artifactPath','entryPoint','bindingHash'].some(key=>record[key]!==binding[key])||!equal(record.checkIds,binding.checkIds))invalid();
 }
 const sources=sourceBundle.knowledge?.filter(source=>hash(source.applicability?.fileSha256)&&Number.isInteger(source.applicability?.pdfPage)&&text(source.version));
 if(sourceBundle.schema!=='aisep-conversation-source-bundle/1'||!sources?.length)invalid();
 return {development,release,generated,checks,contract,draft,sources};
}

/** Build an assessor pinned to one immutable revision and one external manifest hash. */
export async function createGeneratedMechanicalAdapter({revisionDirectory,expectedManifestSha256,archiveDirectory,manifestPath='galaxy-deployment.json',runtimeRoot=repositoryRoot,timeoutMs=20000,maxBytes=2097152}={}){
 if(!hash(expectedManifestSha256)||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000||!Number.isSafeInteger(maxBytes)||maxBytes<1024||maxBytes>16777216)reject('DEPLOYMENT_MANIFEST_INVALID','Explicit valid deployment hash, timeout and byte bounds are required.');
 const revisionRoot=await directoryRoot(revisionDirectory),platformRoot=await directoryRoot(runtimeRoot);safeRelative(manifestPath);
 if(platformRoot!==await directoryRoot(repositoryRoot))reject('DEPLOYMENT_RUNTIME_INVALID','The runtime contract must describe the platform actually executing this adapter.');
 const archiveRoot=await validateMutableDeploymentTarget({target:archiveDirectory,revisionDirectory:revisionRoot});
 async function verify(){
  await directoryRoot(revisionRoot);const {absolute,info}=await confinedFile(revisionRoot,manifestPath);
  if(info.size>maxBytes)reject('DEPLOYMENT_MANIFEST_INVALID','The deployment manifest exceeds its byte bound.');
  const bytes=await readFile(absolute);if(sha(bytes)!==expectedManifestSha256)reject('DEPLOYMENT_MANIFEST_CHANGED','The deployment manifest does not match its external startup pin.');
  const manifest=parse(bytes);
  if(manifest.schema!=='galaxy-mechanical-deployment/1'||!plain(manifest.identity)||!/^rev_0*[1-9][0-9]*$/.test(manifest.identity.revision??'')
   ||!['specHash','inputHash','releaseHash'].every(key=>hash(manifest.identity[key]))||!plain(manifest.artifacts)||!artifactNames.every(key=>typeof manifest.artifacts[key]==='string')||!plain(manifest.initialWorld))reject('DEPLOYMENT_MANIFEST_INVALID','A complete versioned Mechanical deployment manifest is required.');
  for(const name of artifactNames)safeRelative(manifest.artifacts[name]);
  const contents=await verifyFiles(revisionRoot,manifest.files,maxBytes),actual=await walkFiles(revisionRoot);
  if(!equal(actual,[manifestPath,...manifest.files.map(file=>file.path)].sort()))reject('DEPLOYMENT_FILE_SET_MISMATCH','Every immutable revision file must appear exactly once in the deployment manifest.');
  if(artifactNames.some(name=>!contents.has(manifest.artifacts[name])))reject('DEPLOYMENT_MANIFEST_INVALID','Every declared artifact must be hash-bound in the file manifest.');
  const pinned=requireIdentity(manifest,contents),runtime=parse(contents.get(manifest.artifacts.runtimeContract));
  if(runtime.schema!=='galaxy-phone-inspection-runtime-contract/1'||runtime.implementation!=='trusted_platform'||runtime.scope!=='ecoatm.mechanical'||runtime.nodeVersion!==process.versions.node
   ||!Array.isArray(runtime.files)||(await runtimeClosure(platformRoot)).some(name=>!runtime.files.some(file=>file.path===name)))reject('DEPLOYMENT_RUNTIME_INVALID','The trusted runtime contract is incomplete or uses another runtime version.');
  await verifyFiles(platformRoot,runtime.files,maxBytes);
  const originalContract=await readFile(path.join(platformRoot,'experiments/yinhe-phone-inspection/2026-11-23-component-model-probe/mechanical/contract.json'));
  if(!equal(pinned.contract,parse(originalContract)))reject('DEPLOYMENT_IDENTITY_INVALID','The grading interface must preserve the pinned original Mechanical contract.');
  return {manifest,manifestBytes:bytes,contents,...pinned};
 }
 const startup=await verify(),identity=Object.freeze({...startup.manifest.identity,deploymentManifestSha256:expectedManifestSha256,
  runtimeContractSha256:sha(startup.contents.get(startup.manifest.artifacts.runtimeContract)),generatedContractSha256:sha(startup.contents.get(startup.manifest.artifacts.generatedContract)),
  checksSha256:sha(startup.contents.get(startup.manifest.artifacts.checks))});
 async function assessCandidate({inspectionId,deviceId,observation}={}){
  if(typeof inspectionId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(inspectionId))reject('INSPECTION_ID_REQUIRED','An explicit safe inspection identity is required.');
  const input=toMechanicalInput(observation,{deviceId}),verified=await verify();
  const {manifest,manifestBytes,contents,contract,sources,draft}=verified;
  await validateMutableDeploymentTarget({target:archiveRoot,revisionDirectory:revisionRoot});
  await mkdir(archiveRoot,{recursive:true});await directoryRoot(archiveRoot);
  const directory=path.join(archiveRoot,'call-'+randomUUID());await mkdir(directory);
  const entry=path.join(directory,'business-service.mjs'),entryBytes=contents.get(manifest.artifacts.service);
  await writeFile(entry,entryBytes,{flag:'wx'});await writeFile(path.join(directory,'deployment-manifest.json'),manifestBytes,{flag:'wx'});
  const calls=[],startedAt=new Date().toISOString();
  async function invoke(kind,id,world,parameters,actorRoles){
   await verify();
   if(sha(await readFile(entry))!==sha(entryBytes))reject('DEPLOYMENT_FILE_CHANGED','The archived generated entry changed between invocations.');
   const inputPath=path.join(directory,kind+'.input.json'),outputPath=path.join(directory,kind+'.output.json');
   const payload={schema:'aisep-rdl-generated-invocation/1',kind,id,world,input:parameters,actorRoles,actorId:null},inputBytes=JSON.stringify(payload);
   if(Buffer.byteLength(inputBytes)>maxBytes)reject('GENERATED_INVOCATION_TOO_LARGE','The generated invocation exceeds its byte bound.');
   await writeFile(inputPath,inputBytes,{flag:'wx'});const started=Date.now();let execution;
   try{
    execution=await execute(process.execPath,['--permission',`--allow-fs-read=${directory}`,`--allow-fs-read=${guardPath}`,`--allow-fs-write=${outputPath}`,'--disable-proto=throw','--import',pathToFileURL(guardPath).href,entry,kind,'--id',id,'--input',inputPath,'--output',outputPath],{
     cwd:directory,windowsHide:true,timeout:timeoutMs,maxBuffer:maxBytes,env:{...(process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{}),AISEP_RDL_GENERATED_ENTRY:'1',AISEP_GENERATED_ENTRY_URL:pathToFileURL(entry).href},encoding:'utf8'});
   }catch(failure){
    await writeFile(path.join(directory,kind+'.stderr.txt'),String(failure.stderr??failure.message).slice(0,maxBytes),{flag:'wx'});
    calls.push({kind,id,ok:false,durationMs:Date.now()-started,killed:failure.killed===true,exitCode:failure.code??null});throw error('GENERATED_CLI_FAILED','The generated CLI failed or exceeded its execution bound.');
   }
   await writeFile(path.join(directory,kind+'.stdout.txt'),execution.stdout,{flag:'wx'});await writeFile(path.join(directory,kind+'.stderr.txt'),execution.stderr,{flag:'wx'});
   const savedInput=await readFile(inputPath);if(!savedInput.equals(Buffer.from(inputBytes)))reject('GENERATED_RESULT_INVALID','The generated program changed its archived input.');
   const outputInfo=await lstat(outputPath).catch(()=>reject('GENERATED_RESULT_INVALID','The generated program did not write its result.'));
   if(outputInfo.isSymbolicLink()||!outputInfo.isFile()||outputInfo.size===0||outputInfo.size>maxBytes)reject('GENERATED_RESULT_INVALID','The generated result is not a bounded regular JSON file.');
   const outputBytes=await readFile(outputPath);let result;try{result=JSON.parse(outputBytes);}catch{reject('GENERATED_RESULT_INVALID','The generated result is invalid JSON.');}
   await verify();calls.push({kind,id,ok:true,durationMs:Date.now()-started,inputSha256:sha(savedInput),outputSha256:sha(outputBytes)});return result;
  }
  try{
   const command=await invoke('command',contract.actionId,manifest.initialWorld,input,[contract.writerRole]);
   if(!plain(command)||command.status!=='allowed'||!plain(command.state)||!equal(Object.keys(command.state).sort(),Object.keys(manifest.initialWorld).sort())
    ||Object.hasOwn(command,'__entryError')||(command.reasonCodes!==undefined&&!equal(command.reasonCodes,[])))reject('GENERATED_RESULT_INVALID','The generated assessment must allow the bound input and return its complete expected state.');
   for(const key of Object.keys(manifest.initialWorld))if(key!==contract.rowsId&&!equal(command.state[key],manifest.initialWorld[key]))reject('GENERATED_RESULT_INVALID','The generated assessment changed unrelated state.');
   const rows=command.state[contract.rowsId],candidateRow=rows?.[0];
   if(!Array.isArray(rows)||rows.length!==1||!plain(candidateRow)||!equal(Object.keys(candidateRow).sort(),[...contract.requiredColumns].sort())
    ||candidateRow.deviceId!==deviceId||candidateRow.evidenceRef!==observation.evidenceRef||!['Y','N','unknown'].includes(candidateRow.mechanical)
    ||!text(candidateRow.reason)||candidateRow.reason.length>4000||!/[A-Za-z]/.test(candidateRow.reason)||/[^\p{Script=Latin}\p{Mark}\P{Letter}]/u.test(candidateRow.reason))reject('GENERATED_RESULT_INVALID','The generated judgment must preserve the exact device/evidence identity and bounded English result/rationale.');
   const query=await invoke('query',contract.queryId,command.state,{},['role.viewer']);
   if(!plain(query)||query.status!=='allowed'||Object.hasOwn(query,'state')||!equal(query.rows??null,rows)||(query.reasonCodes!==undefined&&!equal(query.reasonCodes,[])))reject('GENERATED_RESULT_INVALID','The generated read-only query must return the same persisted judgment rows.');
   const pins={deploymentManifestSha256:expectedManifestSha256,generatedImplementationSha256:sha(entryBytes),generatedContractSha256:sha(contents.get(manifest.artifacts.generatedContract)),developmentInputSha256:sha(contents.get(manifest.artifacts.developmentInput)),checksSha256:sha(contents.get(manifest.artifacts.checks)),generatedDraftCanonicalHash:canonicalHash(draft),generatedDraftFileSha256:sha(contents.get(manifest.artifacts.gradingDraft)),observationRecordHash:observation.recordHash,contractSha256:sha(contents.get(manifest.artifacts.gradingContract)),sourcePdfSha256:sources[0].applicability.fileSha256,...manifest.identity};
   const judgmentId='judgment.'+canonicalHash({inspectionId,deviceId,candidateRow,pins});
   let reviewState=createInspectionReview({inspectionId,deviceId,requiredCheckIds:['ecoatm.mechanical']});
   reviewState=recordAgentJudgment(reviewState,{checkId:'ecoatm.mechanical',judgmentId,standardId:'ecoATM',standardVersion:sources[0].version,ruleSetHash:pins.generatedDraftCanonicalHash,evidenceRefs:[observation.evidenceRef],observations:observation.observations,observationRefs:[observation.recordHash],sourceRefs:sources.map(source=>`${source.id}@sha256:${source.applicability.fileSha256}#pdf-page=${source.applicability.pdfPage}`),judgment:{result:candidateRow.mechanical,rationale:candidateRow.reason}});
   const result={schema:'galaxy-image-candidate-review/1',inspectionId,deviceId,imageId:observation.image.imageId,artifactRole:'Generated implementation judgment; pending mandatory human review.',pins,candidateRow,reviewState,finalReport:buildFinalReport(reviewState)};
   await writeFile(path.join(directory,'candidate.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});await writeFile(path.join(directory,'receipt.json'),JSON.stringify({schema:'galaxy-generated-runtime-invocation/1',ok:true,startedAt,finishedAt:new Date().toISOString(),identity,pins,calls},null,2)+'\n',{flag:'wx'});return result;
  }catch(failure){
   await writeFile(path.join(directory,'receipt.json'),JSON.stringify({schema:'galaxy-generated-runtime-invocation/1',ok:false,startedAt,finishedAt:new Date().toISOString(),identity,calls,error:{code:failure.code??'GENERATED_RESULT_INVALID',message:failure.message}},null,2)+'\n',{flag:'wx'});throw failure;
  }
 }
 return Object.freeze({assessCandidate,verify:async()=>{await verify();return {ok:true,identity};},identity});
}
