import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {hash,hashBytes} from '../hash.mjs';
import {captureImplementationManifest,verifyImplementationManifest,implementationRoot} from '../snapshot.mjs';

const defaultTemplates=fileURLToPath(new URL('../../../../software_engineering_templates/',import.meta.url));
const json=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
function treeManifest(root){
 const files={};
 function visit(relative=''){for(const entry of fs.readdirSync(path.join(root,relative),{withFileTypes:true})){const child=relative?relative+'/'+entry.name:entry.name;
  if(entry.isDirectory())visit(child);else if(entry.isFile())files[child]=hashBytes(fs.readFileSync(path.join(root,child)));else throw new Error('Snapshot requires ordinary files: '+child);
 }}
 visit();return {schema:'aisep-input-snapshot/1',files,contentHash:hash(files)};
}
export function createRunSnapshot(outputDir,{sourceRoot=implementationRoot,templateRoot=defaultTemplates}={}){
 outputDir=path.resolve(outputDir);fs.mkdirSync(outputDir,{recursive:true});
 const snapshotRoot=path.join(outputDir,'snapshot');if(fs.existsSync(snapshotRoot))throw new Error('Run snapshot already exists');
 const implementation=captureImplementationManifest(sourceRoot,{mode:'immutable_copy'}),templates=treeManifest(templateRoot);
 const copiedImplementation=path.join(snapshotRoot,'agent-v1'),copiedTemplates=path.join(snapshotRoot,'software_engineering_templates');
 fs.mkdirSync(snapshotRoot);
 for(const relative of Object.keys(implementation.files)){
  const destination=path.join(copiedImplementation,relative);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(path.join(sourceRoot,relative),destination,fs.constants.COPYFILE_EXCL);
 }
 fs.cpSync(templateRoot,copiedTemplates,{recursive:true,errorOnExist:true,force:false});
 verifyImplementationManifest(implementation,copiedImplementation);assert.equal(treeManifest(copiedTemplates).contentHash,templates.contentHash);
 const launcher=path.join(sourceRoot,'scripts/run-dsl-prototype.mjs');
 if(fs.existsSync(launcher)){const copied=path.join(copiedImplementation,'scripts/run-dsl-prototype.mjs');fs.mkdirSync(path.dirname(copied),{recursive:true});fs.copyFileSync(launcher,copied);json(path.join(outputDir,'launcher-manifest.json'),{file:'snapshot/agent-v1/scripts/run-dsl-prototype.mjs',contentHash:hashBytes(fs.readFileSync(copied))});}
 const extensionLauncher=path.join(sourceRoot,'scripts/run-dsl-extension.mjs');
 if(fs.existsSync(extensionLauncher)){const copied=path.join(copiedImplementation,'scripts/run-dsl-extension.mjs');fs.mkdirSync(path.dirname(copied),{recursive:true});fs.copyFileSync(extensionLauncher,copied);json(path.join(outputDir,'extension-launcher-manifest.json'),{file:'snapshot/agent-v1/scripts/run-dsl-extension.mjs',contentHash:hashBytes(fs.readFileSync(copied))});}
 json(path.join(outputDir,'implementation-manifest.json'),implementation);json(path.join(outputDir,'template-manifest.json'),templates);
 return {outputDir,snapshotRoot,implementationRoot:copiedImplementation,templateRoot:copiedTemplates,implementation,templates};
}
export function verifyRunSnapshot(snapshot){
 verifyImplementationManifest(snapshot.implementation,snapshot.implementationRoot);assert.equal(treeManifest(snapshot.templateRoot).contentHash,snapshot.templates.contentHash,'Pinned template bytes differ');return true;
}
export async function runPrototype({outputDir,withBrowser=true,withMutations=true}={}){
 const startedAt=new Date().toISOString(),started=Date.now();
 outputDir??=path.resolve(implementationRoot,'../experiments/dsl-prototype/runs',startedAt.replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));
 const snapshot=createRunSnapshot(outputDir);
 const {runQuotationExperiment}=await import(pathToFileURL(path.join(snapshot.implementationRoot,'server/dsl/runners/quotation-runner.mjs')).href);
 let report;
 try{
  report=await runQuotationExperiment({outputDir:snapshot.outputDir,templateRoot:snapshot.templateRoot,snapshotManifest:snapshot.implementation,withBrowser});
  const {runRuntimeValidation}=await import(pathToFileURL(path.join(snapshot.implementationRoot,'server/dsl/runners/runtime-validation-runner.mjs')).href);
  const {evaluateQualityValidation}=await import(pathToFileURL(path.join(snapshot.implementationRoot,'server/dsl/runners/quality-validation.mjs')).href);
  report.runtimeValidation=await runRuntimeValidation({outputDir:path.join(snapshot.outputDir,'runtime-validation'),snapshotManifest:snapshot.implementation});
  const qualityObservation=evaluateQualityValidation(report.runtimeValidation);
  const {fixtureWithActualHashes,runVersions}=await import(pathToFileURL(path.join(snapshot.implementationRoot,'server/dsl/runners/quotation-runner.mjs')).href);
  const {compileAcceptance}=await import(pathToFileURL(path.join(snapshot.implementationRoot,'server/dsl/acceptance.mjs')).href);
  const {recordEvidence}=await import(pathToFileURL(path.join(snapshot.implementationRoot,'server/dsl/evidence.mjs')).href);
  const qualityFixture=fixtureWithActualHashes(),qualityCompilation=compileAcceptance(qualityFixture.candidate.acceptance,qualityFixture.contracts,{observers:qualityFixture.candidate.bindings.observers,sources:qualityFixture.candidate.domain.sources,decisionStore:qualityFixture.decisionStore});
  assert.deepEqual(qualityCompilation.diagnostics,[]);
  const qualityEvidence=qualityCompilation.specs.filter(s=>s.id.startsWith('spec.quality.')).map(s=>recordEvidence(s,qualityObservation,{...runVersions(qualityFixture,snapshot.implementation),runtimeValidationHash:hash(report.runtimeValidation)}));
  report.qualityBindings={status:qualityEvidence.length===2&&qualityEvidence.every(e=>e.outcome==='passed')?'passed':'failed',unbound:[],observation:qualityObservation,evidence:qualityEvidence};
  json(path.join(snapshot.outputDir,'quality-validation.json'),report.qualityBindings);
  if(withMutations){const {runMutationExperiment}=await import(pathToFileURL(path.join(snapshot.implementationRoot,'server/dsl/runners/mutation-runner.mjs')).href);report.mutations=await runMutationExperiment({outputDir:path.join(snapshot.outputDir,'mutations')});}
  verifyImplementationManifest(snapshot.implementation,snapshot.implementationRoot);assert.equal(treeManifest(snapshot.templateRoot).contentHash,snapshot.templates.contentHash);
  report.templateManifestRef='template-manifest.json';
  const checksPassed=report.qualityBindings.status==='passed'&&report.runtimeValidation.sourceIntegrity.unchanged&&report.runtimeValidation.summary.passed===report.runtimeValidation.summary.total&&(!withMutations||report.mutations.summary.killed===report.mutations.summary.total);
  report.execution={command:process.argv,cwd:process.cwd(),node:process.version,platform:process.platform,startedAt,finishedAt:new Date().toISOString(),durationMs:Date.now()-started,exitCode:checksPassed?0:1,status:checksPassed?'completed':'failed',implementationImportedFrom:snapshot.implementationRoot};
  report.validation={browser:withBrowser?'completed':'not_run',mutations:withMutations?'completed':'not_run',runtime:'completed',quality:'completed'};
  json(path.join(snapshot.outputDir,'report.json'),report);
  const {renderResultDashboard}=await import(pathToFileURL(path.join(snapshot.implementationRoot,'server/dsl/runners/result-dashboard.mjs')).href);
  fs.writeFileSync(path.join(snapshot.outputDir,'index.html'),renderResultDashboard(report));
  if(withMutations)assert.equal(report.mutations.summary.killed,report.mutations.summary.total,'A behavior mutant survived; see original observations');
  assert.equal(checksPassed,true,'Runtime or quality validation failed; see fixed assertions and raw traces');
  return {outputDir:snapshot.outputDir,report};
 }catch(error){
  if(report){report.execution={...report.execution,exitCode:1,status:'failed',finishedAt:new Date().toISOString()};json(path.join(snapshot.outputDir,'report.json'),report);}
  json(path.join(snapshot.outputDir,'failure.json'),{startedAt,failedAt:new Date().toISOString(),exitCode:1,error:{name:error.name,message:error.message,stack:error.stack}});throw error;
 }
}
