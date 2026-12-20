// Server-owned bridge from independently checked candidates to immutable
// publications. Persisted pins are integrity anchors in trusted controller
// storage, not signatures or attestations from a generated application.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {registeredPublicationChecker} from './desktop-publication-checks.mjs';
import {registeredDesktopChecks} from './desktop-effect-checks.mjs';
import {canonicalHash,withValidatorSnapshot} from '../requirements/identity.mjs';
import {buildDevelopmentTaskPlan} from '../engine2/development-task-plan.mjs';
import {changeFromPublication,readCurrentDevelopmentInput} from './project-lifecycle.mjs';
import {createApplicationDeliveryEvidence,verifyApplicationDeliveryFreshness} from '../engine2/application-delivery-evidence.mjs';
import {withRequirementsReleaseReadScope} from '../requirements/space/requirements-release.mjs';

export const GENERATED_APPLICATION_DELIVERY_SCHEMA='aisep-generated-application-delivery-status/1';
const STATE_ROOT='.aisep/generated-application-delivery';
const ISSUANCE_SCHEMA='aisep-generated-application-issuance/1';
const ISSUANCE_PIN_SCHEMA='aisep-generated-application-issuance-pin/1';
const PUBLICATION_SCHEMA='aisep-generated-application-publication/1';
const CURRENT_SCHEMA='aisep-generated-application-current/1';
const claims=Object.freeze({implementation:'generated_application',businessAcceptance:false,semanticCli:'separate-required-gate',trustedPlatformHistory:'separate'});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value);
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const equal=(a,b)=>canonicalHash(a)===canonicalHash(b);
const clone=value=>structuredClone(value);
const fail=(code,message)=>Object.assign(new Error(message),{code,status:409});
const requireThat=(condition,code,message)=>{if(!condition)throw fail(code,message);};
const inside=(root,file)=>{const rel=path.relative(root,file);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
const absolute=(value,code)=>{requireThat(typeof value==='string'&&path.isAbsolute(value)&&!value.includes('\0'),code,'An explicit absolute application path is required.');return path.resolve(value);};
const portable=value=>typeof value==='string'&&value.length<=240&&/^[A-Za-z0-9_.-][A-Za-z0-9_./-]*$/u.test(value)
  &&value.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!part.endsWith('.')&&!/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(part));
function request(value,required,optional=[]) {
  requireThat(plain(value)&&required.every(key=>Object.hasOwn(value,key))&&Object.keys(value).every(key=>[...required,...optional].includes(key)),
    'APPLICATION_DELIVERY_REQUEST_INVALID','Only the controller operation\'s declared request fields are accepted.');
}
function noLinks(file,code,{missing=false}={}) {
  const resolved=path.resolve(file),root=path.parse(resolved).root;let current=root;
  for(const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current=path.join(current,part);let info;
    try{info=fs.lstatSync(current);}catch(error){if(missing&&error.code==='ENOENT')return resolved;throw fail(code,'A required controller or publication path is unavailable.');}
    requireThat(!info.isSymbolicLink(),code,'Controller and publication paths cannot traverse links or junctions.');
  }
  return resolved;
}
function bytes(file,code) {
  noLinks(file,code);const info=fs.lstatSync(file);
  requireThat(info.isFile()&&info.nlink===1&&info.size<=64*1024*1024,code,'A bounded independent regular file is required.');
  const value=fs.readFileSync(file);requireThat(value.length===info.size,code,'A retained file changed during its read.');return value;
}
const identity=(file,code)=>{const value=bytes(file,code);return {path:path.resolve(file),sha256:sha(value),bytes:value.length};};
const json=(file,code)=>{try{return JSON.parse(bytes(file,code));}catch(error){if(error.code===code)throw error;throw fail(code,'A retained controller or publication record is invalid.');}};
function pinned(expected,code,{expectedPath=null}={}) {
  requireThat(plain(expected)&&typeof expected.path==='string'&&path.isAbsolute(expected.path)&&hash(expected.sha256)&&Number.isSafeInteger(expected.bytes)&&expected.bytes>0,
    code,'A server-owned exact file identity is required.');
  if(expectedPath)requireThat(path.resolve(expected.path)===path.resolve(expectedPath),code,'A retained pin names the wrong controller record.');
  const actual=identity(expected.path,code);requireThat(equal(actual,expected),code,'A retained controller record changed.');return json(actual.path,code);
}
function ensureDirectory(directory) {
  noLinks(directory,'APPLICATION_CONTROLLER_STORAGE_INVALID',{missing:true});fs.mkdirSync(directory,{recursive:true});
  noLinks(directory,'APPLICATION_CONTROLLER_STORAGE_INVALID');requireThat(fs.lstatSync(directory).isDirectory(),'APPLICATION_CONTROLLER_STORAGE_INVALID','Controller storage must be a regular directory.');
}
function immutable(file,value) {
  ensureDirectory(path.dirname(file));fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});return identity(file,'APPLICATION_CONTROLLER_STORAGE_INVALID');
}
function optionalIdentity(file) {
  noLinks(file,'APPLICATION_PUBLICATION_UNTRUSTED',{missing:true});
  return fs.existsSync(file)?identity(file,'APPLICATION_PUBLICATION_UNTRUSTED'):null;
}
function currentWrite(file,value) {
  ensureDirectory(path.dirname(file));if(fs.existsSync(file))identity(file,'APPLICATION_PUBLICATION_UNTRUSTED');
  const temporary=file+'.tmp-'+randomUUID();
  try{fs.writeFileSync(temporary,JSON.stringify(value,null,2)+'\n',{flag:'wx'});fs.renameSync(temporary,file);}
  finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}
function scanPublication(root) {
  noLinks(root,'APPLICATION_PUBLICATION_CHANGED');requireThat(fs.lstatSync(root).isDirectory(),'APPLICATION_PUBLICATION_CHANGED','An immutable revision directory is required.');
  const files=[],directories=[],folded=new Set();let size=0;
  function visit(directory,prefix='') {
    for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
      const name=prefix+entry.name,key=name.toLowerCase();
      requireThat(portable(name)&&!folded.has(key),'APPLICATION_PUBLICATION_CHANGED','Publication paths must be exact portable unique paths.');folded.add(key);
      const full=path.join(directory,entry.name),info=fs.lstatSync(full);
      requireThat(!info.isSymbolicLink(),'APPLICATION_PUBLICATION_CHANGED','Publication links are forbidden.');
      if(info.isDirectory()){directories.push(name);visit(full,name+'/');}
      else{const content=bytes(full,'APPLICATION_PUBLICATION_CHANGED');files.push({path:name,sha256:sha(content),bytes:content.length});size+=content.length;
        requireThat(files.length<=8192&&size<=256*1024*1024,'APPLICATION_PUBLICATION_CHANGED','The publication closure exceeds its bound.');}
    }
  }
  visit(root);files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);directories.sort();return {files,directories};
}

/** Pure conversion only: the caller must establish that binding and certificate
 * are current trusted service results. This function does not grant authority. */
export function generatedApplicationProcessOptions({binding,packageDirectory,mode='deployment',certificateIdentity=null}={}) {
  const {bindingHash,...body}=binding??{};
  requireThat(hash(bindingHash)&&canonicalHash(body)===bindingHash&&binding?.profile?.profileHash===binding.adoptedIdentity?.profileHash
    &&Array.isArray(binding.package?.files)&&canonicalHash(binding.package.files)===binding.package.manifestHash,
  'APPLICATION_PROCESS_IDENTITY_INVALID','A complete checked application binding is required.');
  const source=binding.profile.source;
  requireThat(['verification','deployment'].includes(mode)&&source&&['releaseHash','specHash','workingHash'].every(key=>hash(source[key]))&&typeof source.baselineId==='string',
    'APPLICATION_PROCESS_IDENTITY_INVALID','Exact process mode and adopted source identities are required.');
  requireThat(mode==='verification'?certificateIdentity===null:plain(certificateIdentity)&&hash(certificateIdentity.sha256)
    &&typeof certificateIdentity.path==='string'&&path.isAbsolute(certificateIdentity.path)&&Number.isSafeInteger(certificateIdentity.bytes)&&certificateIdentity.bytes>0,
  'APPLICATION_PROCESS_IDENTITY_INVALID','Deployment requires its trusted issued certificate identity.');
  const authorization={schema:'aisep-generated-application-authorization/1',mode,profileHash:binding.profile.profileHash,packageManifestHash:binding.package.manifestHash,
    releaseHash:source.releaseHash,baselineId:source.baselineId,specHash:source.specHash,workingHash:source.workingHash,bindingHash,certificateHash:certificateIdentity?.sha256??null};
  return {profile:clone(binding.profile),packageDirectory:absolute(packageDirectory,'APPLICATION_PROCESS_IDENTITY_INVALID'),packageFiles:clone(binding.package.files),
    expectedPackageManifestHash:binding.package.manifestHash,authorization};
}

/** Registry and libraryRoot are server construction options. Methods accept no
 * registry, executable callback, certificate pin or publication record override. */
export function createGeneratedApplicationDeliveryService({store,verifierRegistry=null,libraryRoot=null,dependencyRegistry=null}={}) {
  requireThat(typeof store?.projectDir==='function'&&typeof store?.readProject==='function','APPLICATION_DELIVERY_STORE_REQUIRED','A trusted project store is required.');
  const registry=clone(verifierRegistry),configuredLibraryRoot=libraryRoot,configuredDependencyRegistry=clone(dependencyRegistry);
  function capture(projectId) {
    requireThat(typeof projectId==='string'&&store.readProject(projectId),'PROJECT_NOT_FOUND','Project not found.');
    const directory=absolute(store.projectDir(projectId),'APPLICATION_ADOPTED_SOURCE_STALE');noLinks(directory,'APPLICATION_ADOPTED_SOURCE_STALE');
    const project=json(path.join(directory,'project.json'),'APPLICATION_ADOPTED_SOURCE_STALE');
    requireThat(project.id===projectId,'APPLICATION_ADOPTED_SOURCE_STALE','The project identity changed.');
    const {record,source}=readCurrentDevelopmentInput(directory,project),profile=record.input.applicationProfile??null;
    const adoptedIdentity={packageIdentity:clone(record.input.packageIdentity),inputHash:record.input.inputHash,developmentInputSha256:record.sha256,profileHash:profile?.profileHash??null};
    return {directory,project,record,specification:source.package.specification,profile,adoptedIdentity,stateRoot:path.join(directory,...STATE_ROOT.split('/'))};
  }
  const options=(snapshot,packageDirectory)=>({projectDir:snapshot.directory,packageDirectory,expectedAdoptedIdentity:clone(snapshot.adoptedIdentity),libraryRoot:configuredLibraryRoot,verifierRegistry:registry,
    dependencyRegistry:configuredDependencyRegistry});
  function currentSource(snapshot) {
    const latest=capture(snapshot.project.id);requireThat(equal(latest.adoptedIdentity,snapshot.adoptedIdentity),'APPLICATION_ADOPTED_IDENTITY_CHANGED','The current adopted source changed during application verification.');return latest;
  }
  function publication(snapshot,{revision,buildHash,packageDirectory}={}) {
    const project=snapshot.project;
    requireThat((revision===undefined||/^rev_[0-9]+$/u.test(revision??''))&&(buildHash===undefined||hash(buildHash)),
      'APPLICATION_PUBLICATION_CHANGED','Explicit expected publication selectors must be complete valid identities.');
    revision??=project.previewRevision;buildHash??=project.previewBuildHash;
    requireThat(/^rev_[0-9]+$/u.test(revision??'')&&hash(buildHash)&&project.previewRevision===revision&&project.previewBuildHash===buildHash,
      'APPLICATION_PUBLICATION_CHANGED','The exact current published revision and build identity are required.');
    const revisionDirectory=path.join(snapshot.directory,'revisions',revision),expectedPackageDirectory=path.join(revisionDirectory,snapshot.profile.contract.package.root);
    if(packageDirectory!==undefined)requireThat(absolute(packageDirectory,'APPLICATION_PUBLICATION_CHANGED')===expectedPackageDirectory,
      'APPLICATION_PUBLICATION_CHANGED','The application must be the declared subtree of the exact current revision.');
    const closure=scanPublication(revisionDirectory),metaFile=path.join(revisionDirectory,'meta.json'),metadataIdentity=identity(metaFile,'APPLICATION_PUBLICATION_CHANGED'),meta=json(metaFile,'APPLICATION_PUBLICATION_CHANGED');
    const applicationFiles=closure.files.filter(file=>file.path!=='meta.json');
    requireThat(meta.revision===revision&&meta.buildHash===buildHash&&Array.isArray(meta.files)&&equal(meta.files,applicationFiles.map(({path,bytes})=>({path,bytes}))),
      'APPLICATION_PUBLICATION_CHANGED','Published metadata must describe the complete exact file set.');
    const digest=createHash('sha256');
    for(const file of applicationFiles){const content=bytes(path.join(revisionDirectory,...file.path.split('/')),'APPLICATION_PUBLICATION_CHANGED');
      requireThat(sha(content)===file.sha256&&content.length===file.bytes,'APPLICATION_PUBLICATION_CHANGED','Published bytes changed while inspecting the revision.');
      for(const piece of ['file\0',file.path,'\0',String(content.length),'\0',content,'\0'])digest.update(piece);}
    requireThat(digest.digest('hex')===buildHash,'APPLICATION_PUBLICATION_CHANGED','The publication bytes do not match the existing build identity.');
    requireThat(equal(identity(metaFile,'APPLICATION_PUBLICATION_CHANGED'),metadataIdentity),'APPLICATION_PUBLICATION_CHANGED','Publication metadata changed during its read.');
    return {revision,buildHash,revisionDirectory,packageDirectory:expectedPackageDirectory,metadataIdentity,...closure,manifestHash:canonicalHash(closure)};
  }
  function issuance(snapshot,issuanceId,expectedIdentity=null) {
    requireThat(uuid(issuanceId),'APPLICATION_ISSUANCE_UNTRUSTED','An opaque server issuance ID is required.');
    const recordFile=path.join(snapshot.stateRoot,'issuances',issuanceId+'.json'),pinFile=path.join(snapshot.stateRoot,'issuance-pins',issuanceId+'.json');
    const anchor=json(pinFile,'APPLICATION_ISSUANCE_UNTRUSTED');
    requireThat(anchor.schema===ISSUANCE_PIN_SCHEMA&&anchor.projectId===snapshot.project.id&&anchor.issuanceId===issuanceId,
      'APPLICATION_ISSUANCE_UNTRUSTED','The issuance anchor belongs to another project or issuance.');
    if(expectedIdentity)requireThat(equal(anchor.recordIdentity,expectedIdentity),'APPLICATION_ISSUANCE_UNTRUSTED','The accepted issuance anchor changed.');
    const record=pinned(anchor.recordIdentity,'APPLICATION_ISSUANCE_UNTRUSTED',{expectedPath:recordFile});
    requireThat(record.schema===ISSUANCE_SCHEMA&&record.projectId===snapshot.project.id&&record.issuanceId===issuanceId
      &&equal(record.adoptedIdentity,snapshot.adoptedIdentity)&&hash(record.bindingHash)&&Array.isArray(record.package?.files)
      &&canonicalHash(record.package.files)===record.package.manifestHash,'APPLICATION_ISSUANCE_UNTRUSTED','The issuance is not current trusted controller evidence.');
    return {record,recordIdentity:anchor.recordIdentity,anchorIdentity:identity(pinFile,'APPLICATION_ISSUANCE_UNTRUSTED')};
  }
  function checkFresh(freshness,issued) {
    requireThat(freshness.ok,freshness.reasons[0]?.code??'APPLICATION_CERTIFICATE_INVALID',freshness.reasons[0]?.message??'The issued application certificate is not current.');
    requireThat(freshness.bindingHash===issued.record.bindingHash&&equal(freshness.binding.package,issued.record.package),
      'APPLICATION_BINDING_CHANGED','Published application bytes differ from the trusted issued candidate.');
  }
  function readAccepted(snapshot,expected) {
    const currentFile=path.join(snapshot.stateRoot,'current.json'),currentIdentity=identity(currentFile,'APPLICATION_PUBLICATION_UNTRUSTED'),current=json(currentFile,'APPLICATION_PUBLICATION_UNTRUSTED');
    requireThat(current.schema===CURRENT_SCHEMA&&current.projectId===snapshot.project.id&&uuid(current.publicationId)&&uuid(current.issuanceId),
      'APPLICATION_PUBLICATION_UNTRUSTED','A trusted current application publication pin is required.');
    const recordFile=path.join(snapshot.stateRoot,'publications',current.publicationId+'.json');
    const record=pinned(current.publicationRecordIdentity,'APPLICATION_PUBLICATION_UNTRUSTED',{expectedPath:recordFile});
    requireThat(record.schema===PUBLICATION_SCHEMA&&record.projectId===snapshot.project.id&&record.publicationId===current.publicationId&&record.issuanceId===current.issuanceId,
      'APPLICATION_PUBLICATION_UNTRUSTED','The current publication record belongs to another issuance.');
    const actual=publication(snapshot,expected);
    requireThat(equal(actual,record.publication)&&equal(record.adoptedIdentity,snapshot.adoptedIdentity),'APPLICATION_PUBLICATION_CHANGED','The current source or complete publication differs from its accepted record.');
    const issued=issuance(snapshot,record.issuanceId,record.issuanceRecordIdentity);
    requireThat(equal(record.certificateIdentity,issued.record.certificateIdentity)&&record.bindingHash===issued.record.bindingHash,
      'APPLICATION_PUBLICATION_UNTRUSTED','The publication no longer names its exact server-issued certificate.');
    return {current,currentIdentity,record,issued,publication:actual};
  }
  // Historical authority proves only that these exact bytes were previously
  // accepted in this project. It never authorizes running an obsolete source.
  function retainedPublication(snapshot,pointer) {
    requireThat(pointer?.schema===CURRENT_SCHEMA&&pointer.projectId===snapshot.project.id&&uuid(pointer.publicationId)&&uuid(pointer.issuanceId),
      'APPLICATION_PUBLICATION_UNTRUSTED','An ancestor must be an exact retained same-project acceptance.');
    const record=pinned(pointer.publicationRecordIdentity,'APPLICATION_PUBLICATION_UNTRUSTED',{
      expectedPath:path.join(snapshot.stateRoot,'publications',pointer.publicationId+'.json')});
    requireThat(record.schema===PUBLICATION_SCHEMA&&record.projectId===snapshot.project.id&&record.publicationId===pointer.publicationId&&record.issuanceId===pointer.issuanceId,
      'APPLICATION_PUBLICATION_UNTRUSTED','A retained publication belongs to another project or issuance.');
    const historical={...snapshot,adoptedIdentity:record.adoptedIdentity},issued=issuance(historical,record.issuanceId,record.issuanceRecordIdentity);
    requireThat(equal(record.certificateIdentity,issued.record.certificateIdentity)&&record.bindingHash===issued.record.bindingHash,
      'APPLICATION_PUBLICATION_UNTRUSTED','A retained publication must name its originally issued certificate.');
    const certificate=pinned(record.certificateIdentity,'APPLICATION_CERTIFICATE_CHANGED'),binding=certificate?.binding;
    const {bindingHash,...body}=binding??{};
    requireThat(certificate.schema==='aisep-generated-application-certificate/1'&&certificate.claims?.businessAcceptance===false
      &&hash(bindingHash)&&canonicalHash(body)===bindingHash&&bindingHash===record.bindingHash&&certificate.bindingHash===bindingHash
      &&equal(Object.fromEntries(Object.keys(record.adoptedIdentity).map(key=>[key,binding.adoptedIdentity?.[key]])),record.adoptedIdentity)&&binding.profile?.profileHash===record.adoptedIdentity.profileHash
      &&equal(binding.package,issued.record.package),'APPLICATION_PUBLICATION_UNTRUSTED','The retained certificate must bind its exact adopted source, profile and package.');
    const actual=publication({...historical,profile:binding.profile,project:{...snapshot.project,
      previewRevision:record.publication?.revision,previewBuildHash:record.publication?.buildHash}},record.publication);
    requireThat(equal(actual,record.publication),'APPLICATION_PUBLICATION_CHANGED','The complete retained predecessor publication changed.');
    return {record,value:{publicationId:record.publicationId,publicationIdentity:clone(pointer.publicationRecordIdentity),
      adoptedIdentity:clone(binding.adoptedIdentity),profile:clone(binding.profile),publication:clone(actual),
      packageFiles:clone(binding.package.files),packageManifestHash:binding.package.manifestHash,
      processOptions:generatedApplicationProcessOptions({binding,packageDirectory:actual.packageDirectory,certificateIdentity:record.certificateIdentity})}};
  }
  // Only an already owned process may use this check. It neither launches an
  // older build nor treats it as evidence for the next working requirements.
  function verifyRunningPublication(projectId, accepted) {
    const project=store.readProject(projectId);
    requireThat(project?.id===projectId && uuid(accepted?.publicationId),'APPLICATION_PUBLICATION_UNTRUSTED','The running project is no longer available.');
    const directory=absolute(store.projectDir(projectId),'APPLICATION_ADOPTED_SOURCE_STALE');
    const stateRoot=path.join(directory,...STATE_ROOT.split('/'));
    let pointer=json(path.join(stateRoot,'current.json'),'APPLICATION_PUBLICATION_UNTRUSTED');
    const seen=new Set();
    while(pointer && seen.size<128 && !seen.has(pointer.publicationId)){
      const item=retainedPublication({directory,stateRoot,project},pointer);
      if(item.value.publicationId===accepted.publicationId){
        requireThat(equal(item.value.publicationIdentity,accepted.publicationIdentity),'APPLICATION_PUBLICATION_UNTRUSTED','The original publication record changed.');
        return item.value;
      }
      seen.add(pointer.publicationId);pointer=item.record.previousPublication;
    }
    throw fail('APPLICATION_PUBLICATION_UNTRUSTED','The current project no longer retains this running publication.');
  }

  function ancestors(snapshot,record) {
    const values=[],seen=new Set([record.publicationId]);let pointer=record.previousPublication??null;
    while(pointer){
      requireThat(values.length<128&&!seen.has(pointer.publicationId),'APPLICATION_PUBLICATION_UNTRUSTED','Accepted publication ancestry must be bounded and acyclic.');
      const retained=retainedPublication(snapshot,pointer);seen.add(pointer.publicationId);values.push(retained.value);pointer=retained.record.previousPublication??null;
    }
    return values;
  }
  async function verifyCandidate(input={}) {
    return withRequirementsReleaseReadScope(async () => {
    request(input,['projectId','packageDirectory','evidenceDirectory']);const snapshot=capture(input.projectId);
    if(!snapshot.profile)return {required:false,ok:true};
    const packageDirectory=absolute(input.packageDirectory,'APPLICATION_PACKAGE_CLOSURE_INVALID'),evidenceDirectory=absolute(input.evidenceDirectory,'APPLICATION_EVIDENCE_LOCATION_INVALID');
    for(const target of [packageDirectory,evidenceDirectory])requireThat(!inside(snapshot.stateRoot,target)&&!inside(target,snapshot.stateRoot),
      'APPLICATION_CONTROLLER_STORAGE_INVALID','Generated packages and checker archives must stay outside controller authority storage.');
    const result=await createApplicationDeliveryEvidence({...options(snapshot,packageDirectory),evidenceDirectory});
    currentSource(snapshot);
    const issuanceId=randomUUID(),record={schema:ISSUANCE_SCHEMA,projectId:input.projectId,issuanceId,createdAt:new Date().toISOString(),
      adoptedIdentity:clone(snapshot.adoptedIdentity),certificateIdentity:clone(result.certificateIdentity),bindingHash:result.binding.bindingHash,package:clone(result.binding.package)};
    const recordIdentity=immutable(path.join(snapshot.stateRoot,'issuances',issuanceId+'.json'),record);
    immutable(path.join(snapshot.stateRoot,'issuance-pins',issuanceId+'.json'),{schema:ISSUANCE_PIN_SCHEMA,projectId:input.projectId,issuanceId,recordIdentity});
    return {issuanceId};
  
    });}
  // Keep the issuance opaque. The task runner needs only the pinned results
  // of the registered checks, never a new certificate or another test run.
  function candidateEvidence({projectId,candidate}) {
    const snapshot=capture(projectId),issued=issuance(snapshot,candidate?.issuanceId);
    const identity=issued.record.certificateIdentity;
    const certificate=pinned(identity,'APPLICATION_CERTIFICATE_CHANGED');
    return {sha256:identity.sha256,suites:certificate.suites.map(({id,sha256,resultHash})=>({id,sha256,resultHash}))};
  }
  function candidateFiles({projectId,candidate}) {
    const snapshot=capture(projectId);
    const issued=issuance(snapshot,candidate?.issuanceId);
    return clone(issued.record.package.files);
  }
  async function acceptPublished(input={}) {
    return withRequirementsReleaseReadScope(async () => {
    request(input,['projectId','candidate','revision','buildHash'],['packageDirectory']);request(input.candidate,['issuanceId']);
    const snapshot=capture(input.projectId);if(!snapshot.profile)return {required:false,ok:true};
    const issued=issuance(snapshot,input.candidate.issuanceId),published=publication(snapshot,input),currentFile=path.join(snapshot.stateRoot,'current.json'),previous=optionalIdentity(currentFile);
    const previousPublication=previous?json(currentFile,'APPLICATION_PUBLICATION_UNTRUSTED'):null;
    if(previousPublication){const retained=retainedPublication(snapshot,previousPublication);
      requireThat(ancestors(snapshot,retained.record).length<128,'APPLICATION_PUBLICATION_UNTRUSTED',
        'Accepting another publication would exceed the retained ancestry bound.');}
    const freshness=await verifyApplicationDeliveryFreshness({...options(snapshot,published.packageDirectory),certificate:issued.record.certificateIdentity});checkFresh(freshness,issued);
    const latest=currentSource(snapshot),after=publication(latest,input);
    requireThat(equal(after,published),'APPLICATION_PUBLICATION_CHANGED','The publication changed during archived evidence verification.');
    requireThat(equal(issuance(latest,input.candidate.issuanceId),issued)&&equal(optionalIdentity(currentFile),previous),
      'APPLICATION_PUBLICATION_UNTRUSTED','The issuance or current controller pin changed during publication acceptance.');
    const publicationId=randomUUID(),record={schema:PUBLICATION_SCHEMA,projectId:input.projectId,publicationId,issuanceId:input.candidate.issuanceId,
      createdAt:new Date().toISOString(),adoptedIdentity:clone(snapshot.adoptedIdentity),issuanceRecordIdentity:clone(issued.recordIdentity),
      certificateIdentity:clone(issued.record.certificateIdentity),bindingHash:issued.record.bindingHash,publication:published,
      ...(previousPublication?{previousPublication:clone(previousPublication)}:{})};
    const publicationRecordIdentity=immutable(path.join(snapshot.stateRoot,'publications',publicationId+'.json'),record);
    currentWrite(currentFile,{schema:CURRENT_SCHEMA,projectId:input.projectId,publicationId,issuanceId:input.candidate.issuanceId,publicationRecordIdentity});
    return {required:true,ok:true,issuanceId:input.candidate.issuanceId,publicationId,revision:published.revision,buildHash:published.buildHash,certificateIdentity:clone(record.certificateIdentity)};
  
    });}
  /** Read-only: registered retained-evidence verifiers must themselves be pure.
   * This service never invokes runApplicationVerification from status reads. */
  async function readFreshness(input={}) {
    // A single read-only freshness check validates the implementation at its boundaries.
    return withValidatorSnapshot(()=>withRequirementsReleaseReadScope(async () => {
    try {
      request(input,['projectId'],['revision','buildHash']);const snapshot=capture(input.projectId);
      if(!snapshot.profile)return {schema:GENERATED_APPLICATION_DELIVERY_SCHEMA,required:false,ok:true,reasons:[]};
      const expected={revision:input.revision,buildHash:input.buildHash},accepted=readAccepted(snapshot,expected);
      const freshness=await verifyApplicationDeliveryFreshness({...options(snapshot,accepted.publication.packageDirectory),certificate:accepted.issued.record.certificateIdentity});checkFresh(freshness,accepted.issued);
      const latest=currentSource(snapshot),after=readAccepted(latest,expected);
      requireThat(equal(after,accepted),'APPLICATION_PUBLICATION_UNTRUSTED','The publication, issuance or current controller pin changed during freshness verification.');
      const binding=clone(freshness.binding),certificateIdentity=clone(accepted.issued.record.certificateIdentity);
      const acceptedAncestors=ancestors(latest,accepted.record);
      const certificate=pinned(certificateIdentity,'APPLICATION_CERTIFICATE_CHANGED');
      const suiteResults=certificate.suites.map(suite=>({id:suite.id,sha256:suite.sha256,passed:true,resultHash:suite.resultHash}));
      return {schema:GENERATED_APPLICATION_DELIVERY_SCHEMA,required:true,ok:true,reasons:[],profile:clone(binding.profile),binding,bindingHash:binding.bindingHash,
        adoptedIdentity:clone(binding.adoptedIdentity),certificateIdentity,publication:clone(accepted.publication),packageDirectory:accepted.publication.packageDirectory,
        packageFiles:clone(binding.package.files),packageManifestHash:binding.package.manifestHash,suiteResults,claims:clone(claims),
        acceptedPublication:{publicationId:accepted.record.publicationId,publicationIdentity:clone(accepted.current.publicationRecordIdentity)},acceptedAncestors,
        processOptions:generatedApplicationProcessOptions({binding,packageDirectory:accepted.publication.packageDirectory,certificateIdentity})};
    }catch(error){return {schema:GENERATED_APPLICATION_DELIVERY_SCHEMA,required:true,ok:false,reasons:[{code:error.code??'APPLICATION_CERTIFICATE_INVALID',message:error.message??'Current generated-application evidence could not be verified.'}]};}
  
    }));}
  // Expose just the registered capability pins. The controller still checks the
  // actual code and its entire closure immediately before executing each suite.
  const registeredChecks = () => (registry?.suites ?? []).map(({id,sha256})=>({id,sha256}));
  const registeredEffectChecks=({projectId,packageDirectory})=>{
    const {record,profile,specification}=capture(projectId);
    return registeredDesktopChecks({packageDirectory,profile,specification,developmentInput:record.input});
  };
  const registeredBusinessCheck=({projectId,packageDirectory})=>{
    const {record,profile,specification,directory}=capture(projectId);
    // Reconstruct migrations from the exact same verified predecessor as
    // the builder. The proposed application cannot supply its own baseline.
    let priorFixture;
    if(store.listRuns)changeFromPublication({store,projectId,runs:store.listRuns(projectId),inputRecord:record,specification,
      plan:buildDevelopmentTaskPlan({developmentInput:record.input,specification}),onVerifiedPrevious:p=>{priorFixture=p;}});
    return registeredPublicationChecker({projectDir:directory,packageDirectory,profile,specification,record,priorFixture});
  };
  return Object.freeze({registeredBusinessCheck,verifyCandidate,candidateEvidence,candidateFiles,acceptPublished,readFreshness,verifyRunningPublication,registeredChecks,registeredEffectChecks});
}
