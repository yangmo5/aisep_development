// Public fixture with simulated approvals. No user projects or active deployments.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
import {boardFixture} from '../../agent-v1/tests/business-board-fixture.mjs';
import {seedApplicationScaffold} from '../../agent-v1/server/harness/application-scaffold-seeder.mjs';
import {desktopArchive} from '../../agent-v1/server/core/desktop-application-package.mjs';
import {rdlProjectModeMarker} from '../../agent-v1/server/engine2/requirements-package-adapter.mjs';
import {runRdlDevelopmentChecks} from '../../agent-v1/server/engine2/hard-checks.mjs';
import {readReleaseBasis,applicationSubject} from '../../agent-v1/server/engine2/business-release.mjs';
import {buildDevelopmentTaskPlan} from '../../agent-v1/server/engine2/development-task-plan.mjs';
import {dispatchApplicationChecks} from '../../agent-v1/server/engine2/application-check-dispatch.mjs';
import {createApplicationEngineeringVerifierRegistryV3} from '../../agent-v1/server/core/application-web-sqlite-engineering-registry.mjs';
import {registeredPublicationChecker} from '../../agent-v1/server/core/desktop-publication-checks.mjs';
import {createApplicationDeliveryEvidence} from '../../agent-v1/server/engine2/application-delivery-evidence.mjs';
import {verifyBoardArchive} from './observe-board.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const out=path.resolve(process.argv.find(a=>a.startsWith('--out='))?.slice(6)??'application-check-'+Date.now());
fs.mkdirSync(out,{recursive:false});
const root=createTempDir('isolated-business-'),projectId='fixture',dir=path.join(root,'project'),revision='rev_3';
const workspaceDir=path.join(dir,'revisions',revision);
const receipt={simulatedAdoption:true,fixture:'public board with replies',modelCalls:0,userApproved:false,published:false,node:process.version,checks:[],errors:[]};
const save=(name,data)=>fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(data,null,2)+'\n');
const write=(base,relative,bytes)=>{const target=path.resolve(base,relative);assert.ok(target.startsWith(base+path.sep));fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes,{flag:'wx'});};
const read=(base,relative)=>fs.readFileSync(path.join(base,relative));
const run=(cwd,args)=>{const r=spawnSync(process.execPath,args,{cwd,encoding:'utf8',windowsHide:true,timeout:25000});if(r.status!==0)throw Error('Generated command failed: '+r.stderr.slice(0,450));return r.stdout;};
let phase='release',subject;
const step=id=>{phase=id;console.log(id);};
try{
 const {input,bundle,sha256,scaffold}=await boardFixture(dir);assert.ok(scaffold.prefilled);
 const basis=readReleaseBasis(dir,input,sha256);assert.equal(basis.businessVersion.id,'V3');save('basis',basis);
 const profile=input.applicationProfile,specification=bundle.packageV4.specification;
 const projectMeta={id:projectId,rdlMode:rdlProjectModeMarker({packageIdentity:input.packageIdentity,developmentInputHash:sha256})};
 write(dir,'project.json',JSON.stringify(projectMeta));
 seedApplicationScaffold({workspaceDir,scaffold,seedFile:write});
 const packageDirectory=path.join(workspaceDir,'application');
 const plan=buildDevelopmentTaskPlan({developmentInput:input,specification});
 const pins=()=>[...scaffold.files,scaffold.generatedContract].map(({path:file})=>{const data=read(workspaceDir,file);return {path:file,sha256:sha(data),bytes:data.length};});
 const files=pins(),appFiles=files.filter(f=>f.path.startsWith('application/'));
 subject=applicationSubject(basis,projectId,files.filter(f=>f.path.startsWith('application/')||f.path==='rdl/generated/business-service.mjs'));receipt.subject=subject;
 step('self-check');receipt.generatedChecks=run(workspaceDir,['tests/run-checks.mjs']).trim().split('\n');
 step('rdl');const report=runRdlDevelopmentChecks({projectDir:dir,workspaceDir,projectMeta,writeEvidence:false});
 receipt.semantics={ok:report.ok,scenarios:report.metrics.scenarios,queries:report.metrics.queries,failed:report.checks.filter(c=>c.level==='fail').map(c=>[c.id,c.message]).slice(0,6)};
 console.log(receipt.semantics);assert.ok(report.ok);
 step('registered-engineering');const registry=createApplicationEngineeringVerifierRegistryV3();
 const binding={projectId,runId:'isolated',attempt:1,planHash:plan.planHash,inputHash:input.inputHash,developmentInputSha256:sha256,profileHash:profile.profileHash};
 const result=await dispatchApplicationChecks({plan,binding,files:appFiles,currentFiles:pins(),registered:registry.suites,
  businessChecker:registeredPublicationChecker({projectDir:dir,packageDirectory,profile,specification,record:{input,sha256}}),
  policy:receipt.simulatedAdoption,gates:report.ok,resources:fs.existsSync(packageDirectory),save:r=>save('dispatch',r),
  verify:()=>createApplicationDeliveryEvidence({projectDir:dir,packageDirectory,evidenceDirectory:path.join(root,'checks'),
   verifierRegistry:registry,libraryRoot:path.resolve(import.meta.dirname,'../..'),expectedAdoptedIdentity:{packageIdentity:input.packageIdentity,
    inputHash:input.inputHash,developmentInputSha256:sha256,profileHash:profile.profileHash}})});
 receipt.engineering={ok:result.ok,checks:result.certificate.suites.flatMap(s=>s.result.checks)};assert.ok(result.ok);
 step('desktop-zip');const archive=desktopArchive({profile,directory:dir,packageDirectory,revision,buildHash:subject.buildHash,
   publication:{revisionDirectory:workspaceDir,files},packageFiles:appFiles.map(f=>({...f,path:f.path.slice(12)}))});
 const dispatch=JSON.parse(read(out,'dispatch.json')).business;
 const actual=await verifyBoardArchive({archive,basis,projectId,dispatch,out:path.join(out,'installation'),revision,buildHash:subject.buildHash});
 Object.assign(receipt,actual);assert.deepEqual(receipt.subject,subject);
}catch(e){receipt.failedAt=phase;receipt.failure=e.message.slice(0,380);throw e;}
finally{save('receipt',receipt);removeTempDir(root);}
