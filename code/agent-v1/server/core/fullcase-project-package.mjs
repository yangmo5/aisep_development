// Build immutable full-case packages only from the current adopted release and checked publication.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {canonicalHash} from '../requirements/identity.mjs';
import {readSpaceRecord} from '../requirements/space/space-store.mjs';
import {materializeCandidate} from '../requirements/space/materialize.mjs';
import {buildInitialState} from '../requirements/space/projectors.mjs';
import {readFullcaseRequirements} from '../cases/phone-inspection/fullcase-requirements/conversation.mjs';
import {nativeObjects} from '../cases/phone-inspection/fullcase-requirements/native-patch.mjs';
import {buildFullcaseRuntimeContract} from '../cases/phone-inspection/fullcase-requirements/source.mjs';
import {readCurrentDevelopmentInput} from './project-lifecycle.mjs';
import {verifyRdlDeliveryFreshness} from '../engine2/rdl-delivery-evidence.mjs';
import {developmentTaskGraphSource} from '../engine2/development-task-graph.mjs';
import {buildFullcasePlatformContract,inspectFullcasePackage,FULLCASE_MANIFEST_FILE,FULLCASE_DEPLOYMENT_SCHEMA,
 fullcaseRegular as regular,fullcaseWalk as walk,fullcaseRelative as relative,readFullcaseBytes as bytes,
 readFullcaseJson as json,fullcaseSha as sha,fullcaseRequire as requireThat} from '../cases/phone-inspection-v2/deployment-package.mjs';

const encode=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const equal=(a,b)=>canonicalHash(a)===canonicalHash(b);
export const FULLCASE_RUNTIME_FILE='fullcase-runtime.json';
export {isFullcaseProject} from './case-artifacts.mjs';

export async function captureFullcasePublication({projectDir,project}={}){
 const directory=regular(path.resolve(projectDir),'directory');
 project??=json(path.join(directory,'project.json'));
 const {source,record}=readCurrentDevelopmentInput(directory,project),registered=readFullcaseRequirements(directory,{recover:false});
 requireThat(registered?.schema==='aisep-fullcase-requirements-source/1','FULLCASE_SOURCE_REQUIRED','Register the full-case DSL before deploying its generated implementation.');
 const {hash:contractHash,...contractBody}=registered.contract;
 requireThat(contractHash===canonicalHash(contractBody),'FULLCASE_SOURCE_CHANGED','The registered full-case contract changed.');
 const objects=nativeObjects(readSpaceRecord(directory).space);
 requireThat(registered.nativeHashes.every(item=>objects.has(item.kind+':'+item.id)&&canonicalHash(objects.get(item.kind+':'+item.id).value)===item.hash),
 'FULLCASE_SOURCE_CHANGED','The full-case registration no longer matches the current native DSL.');
 const revision=project.previewRevision,buildHash=project.previewBuildHash;
 requireThat(/^rev_[0-9]+$/u.test(revision??'')&&/^[a-f0-9]{64}$/u.test(buildHash??''),'DEPLOYMENT_PUBLICATION_REQUIRED','Publish the current generated implementation first.');
 const freshness=verifyRdlDeliveryFreshness({projectDir:directory,project});
 requireThat(freshness.ok,'DEPLOYMENT_CHECKS_STALE','Current independent generated-contract checks are required.');
 const publication=regular(path.join(directory,'revisions',revision),'directory'),meta=json(path.join(publication,'meta.json'));
 const names=walk(publication).filter(name=>name!=='meta.json');
 requireThat(equal(names,meta.files.map(item=>item.path).sort()),'FULLCASE_PUBLICATION_CHANGED','The published file set changed.');
 const digest=createHash('sha256');
 for(const name of names){const body=bytes(relative(publication,name));
  requireThat(meta.files.find(item=>item.path===name)?.bytes===body.length,'FULLCASE_PUBLICATION_CHANGED','Published artifact sizes changed.');
  for(const part of ['file\0',name,'\0',String(body.length),'\0',body,'\0'])digest.update(part);
 }
 requireThat(meta.revision===revision&&meta.buildHash===buildHash&&digest.digest('hex')===buildHash,'FULLCASE_PUBLICATION_CHANGED','The publication no longer matches its build identity.');
 const runtimeContract=buildFullcaseRuntimeContract({draft:registered.draft,contract:registered.contract,provenance:Object.fromEntries(Object.entries(registered.contract.originals).map(([key,value])=>[key,value.provenance]))});
 for(const item of Object.values(runtimeContract.components)){
  const binding=record.input.contractBindings.find(entry=>entry.kind==='action'&&entry.requirementObjectId===item.contract.actionId);
  requireThat(binding?.objectHash===item.ruleSetHash,'FULLCASE_RULESET_CHANGED','The runtime interface must bind the exact adopted action definition.');
 }
 const checksBytes=bytes(path.join(directory,'rdl/checks/rdl-checks.json')),checks=JSON.parse(checksBytes);
 requireThat(checks.deliveryBinding?.preview?.revision===revision&&checks.deliveryBinding?.preview?.buildHash===buildHash,
 'DEPLOYMENT_CHECKS_STALE','Checks must describe the exact published revision.');
 const platform=await buildFullcasePlatformContract();
 const sourceIdentity=developmentTaskGraphSource(record.input),registrationBytes=bytes(path.join(directory,'.aisep/fullcase-requirements/source.json'));
 const identity={source:sourceIdentity,revision,buildHash,inputSha256:record.sha256,bindingHash:freshness.bindingHash,
  registrationSha256:sha(registrationBytes),checksSha256:sha(checksBytes),platformHash:canonicalHash(platform)};
 return {directory,project,record,release:source.bundle,registered,runtimeContract,platform,publication,meta,checksBytes,
  registrationBytes,source:sourceIdentity,revision,buildHash,identity,key:canonicalHash({schema:'aisep-fullcase-project-deployment-package/1',...identity})};
}

export async function assembleFullcaseProjectPackage(snapshot){
 const parent=path.join(snapshot.directory,'deployments-fullcase');await fsp.mkdir(parent,{recursive:true});regular(parent,'directory');
 const target=path.join(parent,snapshot.key),artifacts={service:'rdl/generated/business-service.mjs',generatedContract:'rdl/generated/generated-contract.json',
  developmentInput:'pins/development-input.json',release:'pins/release.json',checks:'pins/rdl-checks.json',fullcaseContract:'pins/fullcase-runtime-contract.json',runtimeContract:'pins/platform-contract.json'};
 const copies=new Map(walk(snapshot.publication).map(name=>[name,bytes(relative(snapshot.publication,name))]));
 requireThat(![...copies.keys()].some(name=>name.startsWith('pins/')),'FULLCASE_RESERVED_PATH','The publication cannot own trusted platform pin paths.');
 const candidate=materializeCandidate(snapshot.release.space,{});
 requireThat(candidate.valid,'FULLCASE_SOURCE_INVALID','The adopted source cannot form an initial world.');
 const initialWorld=buildInitialState(snapshot.release.space,candidate);
 copies.set(artifacts.developmentInput,bytes(path.join(snapshot.directory,'development/development-input.json')));
 copies.set(artifacts.release,encode(snapshot.release));copies.set(artifacts.checks,snapshot.checksBytes);
 copies.set(artifacts.fullcaseContract,encode(snapshot.runtimeContract));copies.set(artifacts.runtimeContract,encode(snapshot.platform));
 copies.set('pins/requirements-source.json',snapshot.registrationBytes);
 copies.set('pins/publication.json',encode({schema:'galaxy-fullcase-publication/1',projectId:snapshot.project.id,revision:snapshot.revision,buildHash:snapshot.buildHash,metadata:snapshot.meta}));
 const files=[...copies].map(([name,body])=>({path:name,sha256:sha(body),bytes:body.length})).sort((a,b)=>a.path.localeCompare(b.path));
 const manifest={schema:FULLCASE_DEPLOYMENT_SCHEMA,identity:{inputHash:snapshot.record.input.inputHash,specHash:snapshot.record.input.packageIdentity.specHash,
  releaseHash:snapshot.release.hash,revision:snapshot.revision,buildHash:snapshot.buildHash},artifacts,files,initialWorld};
 const manifestBytes=encode(manifest),pin=sha(manifestBytes),options={revisionDirectory:target,expectedManifestSha256:pin,trustedPlatformContract:snapshot.platform};
 if(fs.existsSync(target)){
  requireThat(bytes(path.join(target,FULLCASE_MANIFEST_FILE)).equals(manifestBytes),'FULLCASE_PACKAGE_CHANGED','The content-addressed package changed.');
  inspectFullcasePackage(options);
 }else{
  const temporary=path.join(parent,'.staging-'+randomUUID());await fsp.mkdir(temporary);
  try{
   for(const [name,body]of copies){const file=relative(temporary,name);await fsp.mkdir(path.dirname(file),{recursive:true});await fsp.writeFile(file,body,{flag:'wx'});}
   await fsp.writeFile(path.join(temporary,FULLCASE_MANIFEST_FILE),manifestBytes,{flag:'wx'});
   inspectFullcasePackage({...options,revisionDirectory:temporary});
   const current=await captureFullcasePublication({projectDir:snapshot.directory});
   requireThat(equal(current.identity,snapshot.identity),'DEPLOYMENT_SOURCE_CHANGED','Source changed while packaging the implementation.');
   await fsp.rename(temporary,target);
  }finally{if(fs.existsSync(temporary)){requireThat(path.dirname(temporary)===parent&&path.basename(temporary).startsWith('.staging-'),'FULLCASE_PATH_INVALID','Refuse cleanup outside the package staging directory.');await fsp.rm(temporary,{recursive:true,force:true});}}
 }
 return {schema:'aisep-fullcase-project-deployment-package/1',packageKey:snapshot.key,source:snapshot.source,revision:snapshot.revision,
  buildHash:snapshot.buildHash,revisionDirectory:target,expectedManifestSha256:pin,manifestPath:path.join(target,FULLCASE_MANIFEST_FILE)};
}
