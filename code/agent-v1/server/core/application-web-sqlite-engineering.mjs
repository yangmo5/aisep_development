// Maintained engineering observations only. No browser automation, business
// semantic certification or human acceptance is implied by this suite.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {canonicalHash} from '../requirements/identity.mjs';
import {APPLICATION_PROFILE_SCHEMA_V2,APPLICATION_PROFILE_SCHEMA_V3,validateApplicationProfile} from '../engine2/application-profile.mjs';
import {launchGeneratedApplication,runGeneratedApplicationManagement} from './generated-application-process.mjs';
import {expectedApplicationSchema,observeApplicationSchemaDatabase} from './application-web-sqlite-schema.mjs';
import {APPLICATION_ENGINEERING_SUITE_ID,APPLICATION_ENGINEERING_SUITE_ID_V3,APPLICATION_ENGINEERING_CONFIG_PATH,readApplicationEngineeringConfiguration} from './application-web-sqlite-engineering-registry.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const claims=Object.freeze({engineering:true,businessAcceptance:false,browser:false,businessSemantics:false});
const observedProfile=profile=>[APPLICATION_PROFILE_SCHEMA_V2,APPLICATION_PROFILE_SCHEMA_V3].includes(profile.schema);
const suiteIdFor=profile=>profile.schema===APPLICATION_PROFILE_SCHEMA_V3?APPLICATION_ENGINEERING_SUITE_ID_V3:APPLICATION_ENGINEERING_SUITE_ID;
const checkIdsFor=profile=>['managed-migration','managed-launch','static-web-http','managed-restart','sqlite-integrity',observedProfile(profile)?'sqlite-schema':'sqlite-probes','sqlite-backup'];
const artifactRoles={'migrate.json':'check-receipt','launch-1.json':'launch-receipt','stop-1.json':'check-receipt','launch-2.json':'launch-receipt',
  'stop-2.json':'check-receipt','backup.json':'check-receipt','engineering-checks.json':'check-receipt','application-backup.sqlite':'observation'};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const equal=(a,b)=>canonicalHash(a)===canonicalHash(b);
const fault=(code,message)=>Object.assign(new Error(message),{code});
const requireThat=(value,message)=>{if(!value)throw fault('APPLICATION_ENGINEERING_CHECK_FAILED',message);};
function config(profile){
  if(!observedProfile(profile))return readApplicationEngineeringConfiguration({root,configurationPath:path.join(root,...APPLICATION_ENGINEERING_CONFIG_PATH.split('/')),profileHash:profile.profileHash});
  requireThat(validateApplicationProfile(profile).valid,'A current valid adopted versioned profile is required for schema-derived observations.');
  const database=profile.contract.database,web=profile.contract.http.publicWeb;
  return {selected:{database:{file:database.file,expectedSchema:expectedApplicationSchema(database.schemaSql)},web},
    observationVersion:profile.schema===APPLICATION_PROFILE_SCHEMA_V3?'3':'2',
    observationContractHash:canonicalHash({schema:profile.schema===APPLICATION_PROFILE_SCHEMA_V3?'aisep-application-engineering-contract/3':'aisep-application-engineering-contract/2',profileHash:profile.profileHash,database:{file:database.file,schemaSqlSha256:sha(database.schemaSql)},publicWeb:web})};
}
const reportContract=maintained=>maintained.observationContractHash?
  {schema:'aisep-application-web-sqlite-engineering-observations/'+maintained.observationVersion,observationContractHash:maintained.observationContractHash}:
  {schema:'aisep-application-web-sqlite-engineering-observations/1',configurationSha256:maintained.sha256};
function fileBytes(file){
  const resolved=path.resolve(file);let current=path.parse(resolved).root;
  for(const part of resolved.slice(current.length).split(path.sep).filter(Boolean)){current=path.join(current,part);requireThat(!fs.lstatSync(current).isSymbolicLink(),'Engineering artifacts cannot traverse links.');}
  const info=fs.lstatSync(resolved);requireThat(info.isFile()&&info.nlink===1&&info.size>0&&info.size<=64*1024*1024,'A bounded independent engineering artifact is required.');return fs.readFileSync(resolved);
}
function save(directory,name,value,role){const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n');fs.writeFileSync(path.join(directory,name),bytes,{flag:'wx'});return {path:name,sha256:sha(bytes),bytes:bytes.length,role};}
function probeDatabase(file,configuration){
  fileBytes(file);if(configuration.expectedSchema)return observeApplicationSchemaDatabase(file,configuration.expectedSchema);
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
  try{
    db.exec('PRAGMA query_only = ON');const integrity=db.prepare('PRAGMA integrity_check').all().map(row=>({...row}));
    requireThat(equal(integrity,[{integrity_check:'ok'}]),'SQLite integrity did not pass.');
    const probes=configuration.probes.map(probe=>{
      const rows=db.prepare(probe.sql).all(...probe.parameters).map(row=>({...row}));
      requireThat(rows.length<=512&&Buffer.byteLength(JSON.stringify(rows))<=65536&&equal(rows,probe.expectedRows),'SQLite probe differs from maintained expected rows.');
      return {id:probe.id,sqlSha256:sha(probe.sql),rows};
    });return {integrity,probes};
  }finally{db.close();}
}
// Opening a WAL database read-only materializes transient -wal/-shm (or -journal)
// sidecars next to it. They are SQLite bookkeeping, never engineering evidence, so a
// bounded archive is observed through a private copy: the exact evidence archive must
// still contain only its bound artifacts, and the observed rows are unchanged.
function probeArchivedDatabase(file,configuration){
  const bytes=fileBytes(file);
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-engineering-probe-'));
  const copy=path.join(directory,'archived.sqlite');
  try{
    fs.writeFileSync(copy,bytes,{flag:'wx'});
    for(const suffix of ['-wal','-shm','-journal']){try{fs.copyFileSync(file+suffix,copy+suffix);}catch{/* absent */}}
    return probeDatabase(copy,configuration);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
}
function webObservation(baseUrl,expectation){return new Promise((resolve,reject)=>{
  let size=0;const parts=[];const req=http.get(baseUrl+expectation.path,{headers:{connection:'close'}},res=>{
    res.on('data',chunk=>{size+=chunk.length;if(size>2*1024*1024)req.destroy(fault('APPLICATION_ENGINEERING_CHECK_FAILED','Static Web response exceeds its bound.'));else parts.push(chunk);});
    res.on('end',()=>{const body=Buffer.concat(parts),contentType=String(res.headers['content-type']??'');
      if(res.statusCode!==expectation.statusCode||!contentType.startsWith(expectation.contentType)||!body.toString('utf8').includes(expectation.bodyIncludes)){
        reject(fault('APPLICATION_ENGINEERING_CHECK_FAILED','Static Web response differs from maintained expectation.'));return;}
      resolve({path:expectation.path,statusCode:res.statusCode,contentType,bodySha256:sha(body),bytes:body.length,bodyText:body.toString('utf8')});});
  });req.setTimeout(3000,()=>req.destroy(fault('APPLICATION_ENGINEERING_CHECK_FAILED','Static Web response timed out.')));req.on('error',reject);
});}
const authorization=binding=>({schema:'aisep-generated-application-authorization/1',mode:'verification',profileHash:binding.profile.profileHash,
  packageManifestHash:binding.package.manifestHash,releaseHash:binding.profile.source.releaseHash,baselineId:binding.profile.source.baselineId,
  specHash:binding.profile.source.specHash,workingHash:binding.profile.source.workingHash,bindingHash:binding.bindingHash,certificateHash:null});
const receiptIdentity=auth=>({profileHash:auth.profileHash,packageManifestHash:auth.packageManifestHash,releaseHash:auth.releaseHash,baselineId:auth.baselineId,
  specHash:auth.specHash,workingHash:auth.workingHash,bindingHash:auth.bindingHash,certificateHash:auth.certificateHash,authorizationHash:canonicalHash(auth)});
function validateLaunch(receipt,binding,auth){return receipt?.schema==='aisep-generated-application-launch/1'&&receipt.mode==='verification'&&equal(receipt.identity,receiptIdentity(auth))
  &&receipt.protocol===binding.profile.contract.launch.protocol&&equal(receipt.entry,binding.package.files.find(file=>file.path===binding.profile.contract.launch.entryPoint))
  &&Number.isSafeInteger(receipt.pid)&&receipt.pid>0&&receipt.businessAcceptance===false
  &&receipt.readiness?.schema==='aisep-generated-application-ready/1'&&Number.isInteger(receipt.readiness.port)&&receipt.readiness.port>0&&receipt.readiness.port<=65535
  &&receipt.baseUrl==='http://127.0.0.1:'+receipt.readiness.port&&receipt.health?.path===binding.profile.contract.http.healthPath&&receipt.health?.statusCode===200;}
function validateStop(receipt,launch){return receipt?.schema==='aisep-generated-application-stop/1'&&receipt.mode===launch.mode&&equal(receipt.identity,launch.identity)&&receipt.pid===launch.pid
  &&receipt.terminationConfirmed===true&&receipt.treeTerminationConfirmed===true&&receipt.packageUnchanged===true&&receipt.authorizationCurrent===true&&receipt.launchReceiptHash===canonicalHash(launch);}
function validateManagement(receipt,operation,binding,auth){return receipt?.schema==='aisep-generated-application-management/1'&&receipt.operation===operation&&receipt.mode==='verification'
  &&equal(receipt.identity,receiptIdentity(auth))&&equal(receipt.entry,binding.package.files.find(file=>file.path===binding.profile.contract.launch.managementEntryPoint))
  &&Number.isSafeInteger(receipt.pid)&&receipt.pid>0&&receipt.exitCode===0&&receipt.signal===null&&receipt.terminationConfirmed===true&&receipt.businessAcceptance===false
  &&receipt.cleanup?.schema==='aisep-generated-application-stop/1'&&receipt.cleanup.mode==='verification'&&equal(receipt.cleanup.identity,receipt.identity)
  &&receipt.cleanup.pid===receipt.pid&&receipt.cleanup.terminationConfirmed===true&&receipt.cleanup.treeTerminationConfirmed===true;}

export async function runApplicationVerification(options){
  const {profile,packageDirectory,evidenceDirectory,binding,bindingHash,verifyExecutionBinding}=options;
  requireThat(!Object.hasOwn(options,'configuration')&&typeof verifyExecutionBinding==='function'&&binding.bindingHash===bindingHash,'Only the maintained run context can authorize engineering execution.');
  const maintained=config(profile),selected=maintained.selected,checkIds=checkIdsFor(profile),auth=authorization(binding),dataDirectory=path.join(evidenceDirectory,'runtime-data'),backupPath=path.join(evidenceDirectory,'application-backup.sqlite');
  requireThat(!fs.existsSync(dataDirectory)&&!fs.existsSync(backupPath),'Engineering verification requires a fresh archive.');
  const processOptions={profile,packageDirectory,packageFiles:binding.package.files,expectedPackageManifestHash:binding.package.manifestHash,dataDirectory,authorization:auth,verifyAuthorization:verifyExecutionBinding};
  const evidence=[];let first=null,second=null;
  try{
    const migration=await runGeneratedApplicationManagement({...processOptions,operation:'migrate'});evidence.push(save(evidenceDirectory,'migrate.json',migration.receipt,'check-receipt'));
    const before=probeDatabase(path.join(dataDirectory,...selected.database.file.split('/')),selected.database);
    first=await launchGeneratedApplication(processOptions);const launch1=first.receipt,web1=await webObservation(first.baseUrl,selected.web),stop1=await first.close();
    requireThat(validateStop(stop1,launch1),'The first managed application did not confirm termination.');
    evidence.push(save(evidenceDirectory,'launch-1.json',launch1,'launch-receipt'),save(evidenceDirectory,'stop-1.json',stop1,'check-receipt'));
    const afterFirst=probeDatabase(path.join(dataDirectory,...selected.database.file.split('/')),selected.database);
    second=await launchGeneratedApplication(processOptions);const launch2=second.receipt,web2=await webObservation(second.baseUrl,selected.web),stop2=await second.close();
    requireThat(validateStop(stop2,launch2),'The restarted managed application did not confirm termination.');
    evidence.push(save(evidenceDirectory,'launch-2.json',launch2,'launch-receipt'),save(evidenceDirectory,'stop-2.json',stop2,'check-receipt'));
    const afterRestart=probeDatabase(path.join(dataDirectory,...selected.database.file.split('/')),selected.database);
    const backup=await runGeneratedApplicationManagement({...processOptions,operation:'backup',outputPath:backupPath});evidence.push(save(evidenceDirectory,'backup.json',backup.receipt,'check-receipt'));
    const backupObserved=probeArchivedDatabase(backupPath,selected.database),backupBytes=fileBytes(backupPath);
    requireThat(equal(before,afterFirst)&&equal(before,afterRestart)&&equal(before,backupObserved),'SQLite observations changed across restart or backup.');
    const report={...reportContract(maintained),bindingHash,profileHash:profile.profileHash,
      web:[web1,web2],database:{before,afterFirst,afterRestart,backup:backupObserved},claims};
    evidence.push(save(evidenceDirectory,'engineering-checks.json',report,'check-receipt'),{path:'application-backup.sqlite',sha256:sha(backupBytes),bytes:backupBytes.length,role:'observation'});
    return {schema:'aisep-application-suite-result/1',suiteId:suiteIdFor(profile),bindingHash,passed:true,checks:checkIds.map(id=>({id,passed:true})),evidence,claims:structuredClone(claims)};
  }finally{if(first)await first.close();if(second)await second.close();fs.rmSync(dataDirectory,{recursive:true,force:true});}
}

/** Retained artifacts only: no process launch, model, network or mutable app. */
export async function verifyApplicationVerificationEvidence(options){
  try{
    const {profile,evidenceDirectory,binding,bindingHash,result}=options;
    requireThat(!Object.hasOwn(options,'configuration')&&!Object.hasOwn(options,'verifyExecutionBinding'),'Retained verification cannot receive runtime/configuration authority.');
    const maintained=config(profile),selected=maintained.selected,checkIds=checkIdsFor(profile),auth=authorization(binding);
    requireThat(result?.schema==='aisep-application-suite-result/1'&&result.suiteId===suiteIdFor(profile)&&binding.bindingHash===bindingHash&&result.bindingHash===bindingHash&&result.passed===true&&equal(result.claims,claims)
      &&equal(result.checks,checkIds.map(id=>({id,passed:true}))),'The engineering result is incomplete.');
    requireThat(Array.isArray(result.evidence)&&result.evidence.length===Object.keys(artifactRoles).length
      &&new Set(result.evidence.map(item=>item?.path)).size===result.evidence.length
      &&result.evidence.every(item=>item&&Object.keys(item).length===4&&Object.hasOwn(artifactRoles,item.path)&&item.role===artifactRoles[item.path]
        &&Number.isSafeInteger(item.bytes)&&item.bytes>0&&item.bytes<=64*1024*1024&&/^[a-f0-9]{64}$/u.test(item.sha256??''))
      &&equal(fs.readdirSync(evidenceDirectory).sort(),Object.keys(artifactRoles).sort()),'The engineering archive must bind every maintained artifact with its exact role.');
    for(const item of result.evidence){const body=fileBytes(path.join(evidenceDirectory,item.path));requireThat(body.length===item.bytes&&sha(body)===item.sha256,'Retained engineering artifact bytes changed.');}
    const read=name=>JSON.parse(fileBytes(path.join(evidenceDirectory,name))),report=read('engineering-checks.json');
    requireThat(report.bindingHash===bindingHash&&report.profileHash===profile.profileHash&&Object.entries(reportContract(maintained)).every(([key,value])=>report[key]===value)&&equal(report.claims,claims),'Engineering report adopted observations, configuration or identity changed.');
    requireThat(report.web.length===2&&report.web.every(web=>web.path===selected.web.path&&web.statusCode===selected.web.statusCode&&web.contentType.startsWith(selected.web.contentType)
      &&sha(web.bodyText)===web.bodySha256&&Buffer.byteLength(web.bodyText)===web.bytes&&web.bodyText.includes(selected.web.bodyIncludes)),'Retained static Web observations are invalid.');
    const launch1=read('launch-1.json'),launch2=read('launch-2.json');requireThat(validateLaunch(launch1,binding,auth)&&validateLaunch(launch2,binding,auth)
      &&validateStop(read('stop-1.json'),launch1)&&validateStop(read('stop-2.json'),launch2),'Retained managed launch/termination receipts are invalid.');
    const migrated=read('migrate.json'),backup=read('backup.json');requireThat(validateManagement(migrated,'migrate',binding,auth)&&validateManagement(backup,'backup',binding,auth),'Retained management receipts are invalid.');
    const backupFile=path.join(evidenceDirectory,'application-backup.sqlite'),backupBytes=fileBytes(backupFile),observed=probeArchivedDatabase(backupFile,selected.database);
    requireThat(backup.backup?.sha256===sha(backupBytes)&&backup.backup?.bytes===backupBytes.length&&equal(observed,report.database.backup)
      &&['before','afterFirst','afterRestart','backup'].every(key=>equal(report.database[key],observed)),'Retained backup or independent SQLite observations are invalid.');
    return {ok:true,claims:structuredClone(claims),checks:checkIds.map(id=>({id,passed:true}))};
  }catch(error){return {ok:false,reasons:[{code:error.code??'APPLICATION_ENGINEERING_CHECK_FAILED',message:error.message}]};}
}
