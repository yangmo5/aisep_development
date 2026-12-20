import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,readdir,rm,symlink,realpath} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {createPhoneInspectionService} from '../server/cases/phone-inspection/application-service.mjs';
import {launchGeneratedPhoneInspection} from '../scripts/serve-generated-phone-inspection.mjs';

const repositoryRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const hash=value=>createHash('sha256').update(value).digest('hex');
const stable=value=>Array.isArray(value)?`[${value.map(stable).join(',')}]`:value&&typeof value==='object'?`{${Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')}}`:JSON.stringify(value);
const h='a'.repeat(64),inputHash='b'.repeat(64),releaseHash='c'.repeat(64);
async function api(){
 const value=await import('../server/cases/phone-inspection/generated-runtime.mjs').catch(()=>null);
 assert.ok(value?.createGeneratedMechanicalAdapter,'The generated runtime adapter is not implemented.');return value;
}
const contract=JSON.parse(readFileSync(path.join(repositoryRoot,'experiments/yinhe-phone-inspection/2026-11-23-component-model-probe/mechanical/contract.json'),'utf8'));
const cli=`import fs from 'node:fs';
const args=process.argv.slice(2),kind=args[0],input=JSON.parse(fs.readFileSync(args[args.indexOf('--input')+1],'utf8'));
if(args[args.indexOf('--id')+1]!==input.id||input.kind!==kind||input.schema!=='aisep-rdl-generated-invocation/1')throw Error('Invalid CLI invocation.');
if(!input.actorRoles.includes(kind==='command'?'role.inspector':'role.viewer'))throw Error('Invalid actor roles.');
const rows=input.world['field.inspection.mechanicalReports'];let result;
if(kind==='command')result={status:'allowed',state:{...input.world,'field.inspection.mechanicalReports':[...rows,{deviceId:input.input['assess.deviceId'],evidenceRef:input.input['assess.evidenceRef'],mechanical:input.input['assess.front_glass']==='cracked'?'N':'unknown',reason:'Synthetic generated CLI result.'}]},reasonCodes:[],notices:[]};
else result={status:'allowed',rows,reasonCodes:[]};
fs.writeFileSync(args[args.indexOf('--output')+1],JSON.stringify(result));
`;
function observation(status='cracked'){
 const fields=contract.inputNames.filter(key=>!['deviceId','evidenceRef'].includes(key));
 const core={schema:'galaxy-mechanical-observation-record/1',origin:'model_inference',humanConfirmed:false,reviewStatus:'required',image:{imageId:'image.synthetic',sha256:'d'.repeat(64)},observations:Object.fromEntries(fields.map(key=>[key,{status:key==='front_glass'?status:'unknown',coverage:key==='front_glass'?'partial':'not_visible',region:key==='front_glass'?{x:0,y:0,width:1,height:1}:null,explanation:'Synthetic observation for adapter verification.'}]))};
 const recordHash=hash(stable(core));return {...core,recordHash,evidenceRef:'sha256:'+recordHash};
}
async function fixture(t,{source=cli,change,revision='rev_1'}={}){
 const module=await api(),root=await mkdtemp(path.join(os.tmpdir(),'galaxy-generated-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const revisionDirectory=path.join(root,revision),archiveDirectory=path.join(root,'calls');await mkdir(revisionDirectory);
 const artifacts={service:'rdl/generated/business-service.mjs',generatedContract:'rdl/generated/generated-contract.json',developmentInput:'pins/development-input.json',release:'pins/release.json',checks:'pins/rdl-checks.json',gradingDraft:'pins/grading-draft.json',gradingContract:'pins/grading-contract.json',sourceBundle:'pins/source-bundle.json',runtimeContract:'pins/runtime-contract.json'};
 const contents=new Map();const json=value=>JSON.stringify(value,null,2)+'\n';
 contents.set(artifacts.service,source);
 const serviceBytes=Buffer.from(source),serviceFile={path:artifacts.service,sha256:hash(serviceBytes),bytes:serviceBytes.length};
 const bindings=[['action',contract.actionId,'command'],['query',contract.queryId,'query']].map(([kind,id,entry])=>({id:'contract.'+kind+'.'+id,kind,requirementObjectId:id,specHash:h,artifactPath:artifacts.service,entryPoint:entry+':'+id,bindingHash:hash(id),checkIds:[entry+':'+id]}));
 const generatedContract={schema:'aisep-rdl-generated-contract/1',packageIdentity:{specHash:h},files:[serviceFile],bindings:bindings.map(binding=>({...binding,bindingId:binding.id}))};
 const development={schema:'aisep-rdl-development-input/1',inputHash,packageIdentity:{specHash:h,releaseHash,source:'confirmed-space-release'},contractBindings:bindings};
 contents.set(artifacts.generatedContract,json(generatedContract));contents.set(artifacts.developmentInput,json(development));
 contents.set(artifacts.release,json({schema:'aisep-space-requirements-release/3',hash:releaseHash}));
 contents.set(artifacts.checks,json({schema:'aisep-rdl-checks/1',ok:true,checker:{id:'aisep-rdl-generated-contract-checker/2'},checks:[{id:'rdl-scenario:synthetic',level:'info'}],metrics:{generatedContract:{sha256:hash(contents.get(artifacts.generatedContract))},scenarios:{passed:1,failed:0}},deliveryBinding:{packageIdentity:{specHash:h},developmentInput:{inputHash,sha256:hash(contents.get(artifacts.developmentInput))},generatedManifest:{files:[serviceFile],count:1}}}));
 contents.set(artifacts.gradingDraft,json({schema:'synthetic-mechanical-draft/1',origin:'synthetic test only'}));contents.set(artifacts.gradingContract,json(contract));
 contents.set(artifacts.sourceBundle,json({schema:'aisep-conversation-source-bundle/1',knowledge:[{id:'ecoatm.mechanical.p8',version:'Synthetic test version',applicability:{fileSha256:'e'.repeat(64),pdfPage:8}}]}));
 contents.set(artifacts.runtimeContract,json(await module.buildPhoneInspectionRuntimeContract({runtimeRoot:repositoryRoot})));
 const manifest={schema:'galaxy-mechanical-deployment/1',identity:{revision,specHash:h,inputHash,releaseHash},artifacts,files:[],initialWorld:{[contract.rowsId]:[]}};
 if(change)await change({contents,manifest,json});
 for(const [relative,content]of contents){const absolute=path.join(revisionDirectory,relative);await mkdir(path.dirname(absolute),{recursive:true});await writeFile(absolute,content);manifest.files.push({path:relative,sha256:hash(content),bytes:Buffer.byteLength(content)});}
 const manifestFile=path.join(revisionDirectory,'galaxy-deployment.json');await writeFile(manifestFile,json(manifest));
 const options={revisionDirectory,archiveDirectory,expectedManifestSha256:hash(await readFile(manifestFile))};
 return {module,root,revisionDirectory,archiveDirectory,manifestFile,manifest,options,artifacts};
}

test('executes the pinned generated command and query and keeps every result pending human review',async t=>{
 const f=await fixture(t),adapter=await f.module.createGeneratedMechanicalAdapter(f.options),record=observation();
 const result=await adapter.assessCandidate({inspectionId:'GAL-SYNTHETIC',deviceId:'GAL-DEVICE-001',observation:record});
 assert.deepEqual(result.candidateRow,{deviceId:'GAL-DEVICE-001',evidenceRef:record.evidenceRef,mechanical:'N',reason:'Synthetic generated CLI result.'});
 const judgment=result.reviewState.checks['ecoatm.mechanical'].judgments[0];assert.equal(judgment.status,'pending');assert.deepEqual(judgment.reviews,[]);assert.deepEqual(judgment.observations,record.observations);assert.equal(result.finalReport.ok,false);assert.deepEqual(result.finalReport.pendingCheckIds,['ecoatm.mechanical']);
 const calls=await readdir(f.archiveDirectory);assert.equal(calls.length,1);const files=await readdir(path.join(f.archiveDirectory,calls[0]));assert.ok(files.includes('command.input.json'));assert.ok(files.includes('query.output.json'));assert.ok(files.includes('receipt.json'));
 const command=JSON.parse(await readFile(path.join(f.archiveDirectory,calls[0],'command.input.json'),'utf8'));assert.equal(command.input['assess.front_glass'],'cracked');assert.equal(command.input['assess.powers_on'],'unknown');
});
test('unknown judgments also remain pending and a changed working tree is never consumed',async t=>{
 const f=await fixture(t),adapter=await f.module.createGeneratedMechanicalAdapter(f.options);await mkdir(path.join(f.root,'workspace'));await writeFile(path.join(f.root,'workspace','business-service.mjs'),'throw Error("Wrong working tree");');
 const result=await adapter.assessCandidate({inspectionId:'GAL-UNKNOWN',deviceId:'GAL-002',observation:observation('unknown')});assert.equal(result.candidateRow.mechanical,'unknown');assert.equal(result.finalReport.ok,false);
});
test('tampered generated bytes are rejected before invocation and leave no candidate',async t=>{
 const f=await fixture(t),adapter=await f.module.createGeneratedMechanicalAdapter(f.options);await writeFile(path.join(f.revisionDirectory,f.artifacts.service),cli+'\n// changed');
 await assert.rejects(adapter.assessCandidate({inspectionId:'GAL-TAMPER',deviceId:'GAL-003',observation:observation()}),{code:'DEPLOYMENT_FILE_CHANGED'});await assert.rejects(readdir(f.archiveDirectory),{code:'ENOENT'});
});
test('the manifest must match an external exact hash',async t=>{
 const f=await fixture(t);await assert.rejects(f.module.createGeneratedMechanicalAdapter({...f.options,expectedManifestSha256:'f'.repeat(64)}),{code:'DEPLOYMENT_MANIFEST_CHANGED'});
});
test('unlisted revision files are rejected',async t=>{
 const f=await fixture(t);await writeFile(path.join(f.revisionDirectory,'hidden.mjs'),'export default true;');await assert.rejects(f.module.createGeneratedMechanicalAdapter(f.options),{code:'DEPLOYMENT_FILE_SET_MISMATCH'});
});
for(const mutation of ['missing-hash','missing-bytes','empty-files','traversal'])test('rejects an incomplete or unsafe manifest: '+mutation,async t=>{
 const f=await fixture(t);if(mutation==='missing-hash')delete f.manifest.files[0].sha256;if(mutation==='missing-bytes')delete f.manifest.files[0].bytes;if(mutation==='empty-files')f.manifest.files=[];if(mutation==='traversal')f.manifest.artifacts.service='../outside.mjs';
 await writeFile(f.manifestFile,JSON.stringify(f.manifest));f.options.expectedManifestSha256=hash(await readFile(f.manifestFile));await assert.rejects(f.module.createGeneratedMechanicalAdapter(f.options),error=>['DEPLOYMENT_MANIFEST_INVALID','DEPLOYMENT_PATH_INVALID'].includes(error.code));
});
test('rejects symlink artifacts even when their bytes have the expected hash',async t=>{
 const f=await fixture(t),target=path.join(f.revisionDirectory,f.artifacts.service),outside=path.join(f.root,'outside.mjs');await writeFile(outside,cli);await rm(target);
 try{await symlink(outside,target,'file');}catch(error){if(error.code==='EPERM'){t.skip('The OS denied creating a synthetic file symlink.');return;}throw error;}
 await assert.rejects(f.module.createGeneratedMechanicalAdapter(f.options),{code:'DEPLOYMENT_SYMLINK_REJECTED'});
});
for(const alteration of ['checks','release','binding'])test('rejects inconsistent pinned '+alteration+' identities',async t=>{
 const f=await fixture(t,{change:({contents,manifest,json})=>{const name=alteration==='checks'?'checks':alteration==='release'?'release':'generatedContract',file=manifest.artifacts[name],value=JSON.parse(contents.get(file));if(alteration==='checks')value.deliveryBinding.developmentInput.inputHash='0'.repeat(64);if(alteration==='release')value.hash='0'.repeat(64);if(alteration==='binding')value.bindings[0].entryPoint='command:other';contents.set(file,json(value));}});
 await assert.rejects(f.module.createGeneratedMechanicalAdapter(f.options),{code:'DEPLOYMENT_IDENTITY_INVALID'});
});
for(const source of ['throw Error("Synthetic CLI crash");',cli.replace("mechanical:input.input['assess.front_glass']==='cracked'?'N':'unknown'","mechanical:'approved'"),cli.replace("deviceId:input.input['assess.deviceId']","deviceId:'other-device'"),cli.replace("reason:'Synthetic generated CLI result.'","reason:''")])test('a failed or identity-invalid generated program cannot produce a candidate',async t=>{
 const f=await fixture(t,{source}),adapter=await f.module.createGeneratedMechanicalAdapter(f.options);await assert.rejects(adapter.assessCandidate({inspectionId:'GAL-FAILED',deviceId:'GAL-004',observation:observation()}),error=>['GENERATED_CLI_FAILED','GENERATED_RESULT_INVALID'].includes(error.code));
 const folders=await readdir(f.archiveDirectory),receipt=JSON.parse(await readFile(path.join(f.archiveDirectory,folders[0],'receipt.json'),'utf8'));assert.equal(receipt.ok,false);
});
test('generated CLI import escapes are rejected by the actual module loader',async t=>{
 const f=await fixture(t,{source:"import '../outside.mjs';\n"+cli}),adapter=await f.module.createGeneratedMechanicalAdapter(f.options);await writeFile(path.join(f.root,'outside.mjs'),'throw Error("This must never load");');
 await assert.rejects(adapter.assessCandidate({inspectionId:'GAL-IMPORT',deviceId:'GAL-005',observation:observation()}),{code:'GENERATED_CLI_FAILED'});
});
test('timeout terminates and archives an unfinished generated program',async t=>{
 const f=await fixture(t,{source:'while(true){}'}),adapter=await f.module.createGeneratedMechanicalAdapter({...f.options,timeoutMs:100});await assert.rejects(adapter.assessCandidate({inspectionId:'GAL-TIMEOUT',deviceId:'GAL-006',observation:observation()}),{code:'GENERATED_CLI_FAILED'});
 const folders=await readdir(f.archiveDirectory);assert.equal(JSON.parse(await readFile(path.join(f.archiveDirectory,folders[0],'receipt.json'),'utf8')).ok,false);
});
test('tampered observation evidence cannot reach a generated program',async t=>{
 const f=await fixture(t),adapter=await f.module.createGeneratedMechanicalAdapter(f.options),record=observation();record.observations.front_glass.status='intact';await assert.rejects(adapter.assessCandidate({inspectionId:'GAL-OBS',deviceId:'GAL-007',observation:record}),{code:'OBSERVATION_RECORD_INVALID'});await assert.rejects(readdir(f.archiveDirectory),{code:'ENOENT'});
});
test('directory junctions are rejected without treating Windows short names as links',async t=>{
 const f=await fixture(t),alias=path.join(f.root,'junction');await symlink(f.revisionDirectory,alias,process.platform==='win32'?'junction':'dir');
 await assert.rejects(f.module.createGeneratedMechanicalAdapter({...f.options,revisionDirectory:alias}),{code:'DEPLOYMENT_SYMLINK_REJECTED'});
});
test('changed trusted runtime pins are rejected before the generated code can run',async t=>{
 const f=await fixture(t,{change:({contents,manifest,json})=>{const file=manifest.artifacts.runtimeContract,value=JSON.parse(contents.get(file));value.files[0].sha256='0'.repeat(64);contents.set(file,json(value));}});
 await assert.rejects(f.module.createGeneratedMechanicalAdapter(f.options),{code:'DEPLOYMENT_FILE_CHANGED'});
});
test('a partial trusted runtime contract cannot omit a transitive dependency',async t=>{
 const f=await fixture(t,{change:({contents,manifest,json})=>{const file=manifest.artifacts.runtimeContract,value=JSON.parse(contents.get(file));value.files=value.files.filter(item=>!item.path.endsWith('/safety.mjs'));contents.set(file,json(value));}});
 await assert.rejects(f.module.createGeneratedMechanicalAdapter(f.options),{code:'DEPLOYMENT_RUNTIME_INVALID'});
});
test('oversized generated output is rejected and archived as a failed call',async t=>{
 const f=await fixture(t,{source:"import fs from 'node:fs';fs.writeFileSync(process.argv[process.argv.indexOf('--output')+1],'x'.repeat(2097153));"}),adapter=await f.module.createGeneratedMechanicalAdapter(f.options);
 await assert.rejects(adapter.assessCandidate({inspectionId:'GAL-LARGE',deviceId:'GAL-008',observation:observation()}),{code:'GENERATED_RESULT_INVALID'});
});
test('a read-only query that changes the persisted result cannot produce a review candidate',async t=>{
 const f=await fixture(t,{source:cli.replace("else result={status:'allowed',rows,reasonCodes:[]}","else result={status:'allowed',rows:rows.map(row=>({...row,evidenceRef:'wrong-evidence'})),reasonCodes:[]}")}),adapter=await f.module.createGeneratedMechanicalAdapter(f.options);
 await assert.rejects(adapter.assessCandidate({inspectionId:'GAL-QUERY',deviceId:'GAL-009',observation:observation()}),{code:'GENERATED_RESULT_INVALID'});
});
test('the reused application blocks real generated results and invalidates a prior review before failed replacement',async t=>{
 const f=await fixture(t),adapter=await f.module.createGeneratedMechanicalAdapter(f.options),png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=','base64');
 const service=await createPhoneInspectionService({dataRoot:path.join(f.root,'inspections'),assessCandidate:adapter.assessCandidate,observeImage:async({imageId,imagePath})=>{const {recordHash,evidenceRef,...core}=observation();core.image={imageId,sha256:hash(await readFile(imagePath))};const actualHash=hash(stable(core));return {...core,recordHash:actualHash,evidenceRef:'sha256:'+actualHash};}});
 let current=await service.createInspection({deviceId:'GAL-APP-001'});const image={name:'test.png',type:'image/png',dataUrl:'data:image/png;base64,'+png.toString('base64'),evidenceMode:'replace'};
 current=await service.addImage({inspectionId:current.inspectionId,expectedRevision:current.revision,...image});assert.equal(current.checks[0].judgment.result,'N');assert.equal(current.checks[0].status,'pending');assert.equal(current.report.ok,false);
 await assert.rejects(service.exportReport({inspectionId:current.inspectionId,expectedRevision:current.revision}),{code:'FINAL_REPORT_BLOCKED'});
 current=await service.review({inspectionId:current.inspectionId,expectedRevision:current.revision,checkId:'ecoatm.mechanical',expectedJudgmentId:current.checks[0].currentJudgmentId,decision:'confirm',reason:'Synthetic reviewer validates this integration fixture.'},{reviewer:{id:'synthetic.integration',role:'human'}});assert.equal(current.report.ok,true);
 await writeFile(path.join(f.revisionDirectory,f.artifacts.service),cli+'\n// tampered');
 current=await service.addImage({inspectionId:current.inspectionId,expectedRevision:current.revision,...image});assert.equal(current.checks[0].status,'invalidated');assert.equal(current.report.ok,false);assert.equal(current.images[1].failure.code,'DEPLOYMENT_FILE_CHANGED');
});
test('the launch receipt binds the actual HTTP runtime and changed revision bytes block static requests',async t=>{
 const f=await fixture(t),launchReceiptPath=path.join(f.root,'launch.json');
 const app=await launchGeneratedPhoneInspection({...f.options,dataRoot:path.join(f.root,'http-data'),launchReceiptPath});t.after(()=>app.close());
 const response=await fetch(app.baseUrl+'/phone-inspection?lang=en');assert.equal(response.status,200);assert.match(await response.text(), /<title>Galaxy Phone Inspection<\/title>/u);
 const receipt=JSON.parse(await readFile(launchReceiptPath,'utf8'));assert.equal(receipt.schema,'galaxy-generated-local-launch/1');assert.equal(receipt.status,'launched');assert.equal(receipt.identity.deploymentManifestSha256,f.options.expectedManifestSha256);assert.match(receipt.identity.runtimeContractSha256,/^[a-f0-9]{64}$/);assert.equal(receipt.baseUrl,app.baseUrl);assert.equal(receipt.mandatoryHumanReview,true);
 await writeFile(path.join(f.revisionDirectory,f.artifacts.service),cli+'\n// changed');const stale=await fetch(app.baseUrl+'/phone-inspection?lang=en');assert.equal(stale.status,503);assert.equal((await stale.json()).error.code,'DEPLOYMENT_FILE_CHANGED');
});

for(const target of ['data','archive','receipt'])test('mutable '+target+' target rejects a junction before writing into the immutable revision',async t=>{
 const f=await fixture(t),link=path.join(f.root,'outside-alias');await symlink(await realpath(f.revisionDirectory),link,process.platform==='win32'?'junction':'dir');
 assert.equal(await realpath(link),await realpath(f.revisionDirectory));
 const before=(await readdir(f.revisionDirectory)).sort();let unexpected;
 t.after(async()=>{if(unexpected)await unexpected.close();});
 if(target==='archive'){
  await assert.rejects(f.module.createGeneratedMechanicalAdapter({...f.options,archiveDirectory:path.join(link,'new-parent','calls')}),{code:'DEPLOYMENT_SYMLINK_REJECTED'});
 }else{
  await assert.rejects(async()=>{unexpected=await launchGeneratedPhoneInspection({...f.options,
   dataRoot:target==='data'?link:path.join(f.root,'http-data'),
   launchReceiptPath:target==='receipt'?path.join(link,'launch.json'):path.join(f.root,'launch.json')});},{code:'DEPLOYMENT_SYMLINK_REJECTED'});
 }
 assert.deepEqual((await readdir(f.revisionDirectory)).sort(),before,'No ancestor or target may be created inside the immutable revision.');
});

test('normal fresh nested mutable targets keep their canonical paths outside the immutable revision',async t=>{
 const f=await fixture(t),dataRoot=path.join(f.root,'fresh','data'),archiveDirectory=path.join(f.root,'fresh','archive'),launchReceiptPath=path.join(f.root,'fresh','receipts','launch.json');
 const app=await launchGeneratedPhoneInspection({...f.options,dataRoot,archiveDirectory,launchReceiptPath});t.after(()=>app.close());
 assert.equal(app.receipt.dataRoot,await realpath(dataRoot));assert.equal(app.receipt.archiveDirectory,path.join(await realpath(f.root),'fresh','archive'));assert.equal((await fetch(app.baseUrl+'/phone-inspection?lang=en')).status,200);
});

test('the native zero-padded AISEP revision identity rev_001 launches the pinned implementation',async t=>{
 const f=await fixture(t,{revision:'rev_001'}),adapter=await f.module.createGeneratedMechanicalAdapter(f.options);
 assert.equal(adapter.identity.revision,'rev_001');assert.equal((await adapter.verify()).ok,true);
});
