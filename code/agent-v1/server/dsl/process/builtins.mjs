import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hash,hashBytes} from '../hash.mjs';
import {createQuotationFixture} from '../fixtures.mjs';
import {createCommerceFixture,commerceImplementationHash} from '../commerce/fixture.mjs';
import {compileRequirements} from '../compile.mjs';
import {deriveContracts} from '../contracts.mjs';
import {compileAcceptance} from '../acceptance.mjs';
import {consumeCandidateTemplates} from '../template-projection.mjs';
import {runRuntimeValidation} from '../runners/runtime-validation-runner.mjs';
import {evaluateQualityValidation} from '../runners/quality-validation.mjs';
import {runCommerceExperiment} from '../runners/commerce-runner.mjs';
import {fixtureUiHtml} from '../ui/quotation-ui.mjs';
import {captureImplementationManifest} from '../snapshot.mjs';
import {compileProcess} from './compile.mjs';
import {runProcess,processRunDigest} from './runtime.mjs';
import {hashArtifactContent} from './schema.mjs';

const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});};
const bytes=relative=>fs.readFileSync(new URL(relative,import.meta.url));
const artifact=(id,type,content)=>({id,type,content,contentHash:hashArtifactContent(content)});
const recordOutput=(id,type,content)=>({[id]:{type,content,contentHash:hashArtifactContent(content)}});
const profilePath=kind=>fileURLToPath(new URL(`../../../../software_engineering_templates/profiles/${kind}-fixture-v1.json`,import.meta.url));
/** A controlled slice is complete only when every required compiled spec has current passing evidence. */
export function evaluateCandidateAcceptanceCompletion({specs=[],evidence=[],requiredSpecIds,requiredLayers=['semantic','command']}={}){
 const byId=new Map(specs.map(spec=>[spec.id,spec]));
 const evidenceById=new Map(evidence.map(item=>[item.specRef?.id,item]));
 const required=Array.isArray(requiredSpecIds)?requiredSpecIds:[...byId.values()].filter(spec=>spec.layer!=='ui'&&spec.automation==='automatic').map(spec=>spec.id);
 const missingLayers=requiredLayers.filter(layer=>!required.some(id=>byId.get(id)?.layer===layer));
 const incomplete=required.filter(id=>{
  const spec=byId.get(id),item=evidenceById.get(id);
  return !spec||spec.automation!=='automatic'||spec.layer==='ui'||!item||item.execution!=='completed'||item.outcome!=='passed'||item.freshness!=='current'||item.observationRef?.actorMismatch===true;
 });
 return{passed:required.length>0&&missingLayers.length===0&&incomplete.length===0,requiredSpecIds:required,missingLayers,incompleteSpecIds:incomplete};
}
function checkerHash(kind,stage){
 return hash({content:{kind,stage,implementationBuildHash:captureImplementationManifest().buildHash,commerce:kind==='inventory'?commerceImplementationHash():null}});
}
function priorEvidence(previousRun,kind){
 if(!previousRun)return{status:'not_requested',reasonCodes:[]};
 try{
  if(previousRun.reportHash!==processRunDigest(previousRun))throw new Error('Previous process report integrity differs');
  if(previousRun.storage?.reportPath){const persisted=JSON.parse(fs.readFileSync(previousRun.storage.reportPath,'utf8'));if(persisted.reportHash!==previousRun.reportHash||processRunDigest(persisted)!==previousRun.reportHash)throw new Error('Persisted process report differs');}
  const verified=previousRun.tasks?.find(task=>task.taskId===`task.${kind}.execute-verify`),content=verified?.outputArtifacts?.find(output=>output.id==='verified')?.content;
  if(verified?.execution!=='completed'||!content)throw new Error('Previous verification task is incomplete');
  // P2b：项目运行使用候选绑定验收证据；复用前校验候选报告与原始观察的完整性。
  if(content.candidateReportPath){
   if(!content.sourceIntegrity||content.sourceIntegrity.unchanged!==true)throw new Error('Candidate acceptance source integrity differs');
   const reportFile=content.candidateReportPath,reportBytes=fs.readFileSync(reportFile);
   if(hashBytes(reportBytes)!==content.candidateReportHash)throw new Error('Candidate acceptance report pin differs');
   const candidateReport=JSON.parse(reportBytes.toString('utf8'));
   if(candidateReport.schema!=='aisep-candidate-acceptance-report/1'||!candidateReport.cases?.length)throw new Error('Candidate acceptance catalog is empty');
   if(candidateReport.candidateRevision!==content.candidateRevision||candidateReport.compilationId!==content.compilationId)throw new Error('Candidate acceptance report identity differs');
   const reportRoot=path.dirname(reportFile);
   for(const caseRow of candidateReport.cases)for(const step of caseRow.steps??[]){if(step.execution!=='completed')continue;const relative=step.rawRef?.path;if(typeof relative!=='string'||path.isAbsolute(relative))throw new Error('Candidate raw observation reference is missing');const rawFile=path.resolve(reportRoot,relative);if(!rawFile.startsWith(reportRoot+path.sep))throw new Error('Candidate raw observation escapes its evidence directory');if(hashBytes(fs.readFileSync(rawFile))!==step.rawRef.contentHash)throw new Error('Candidate raw observation content differs');}
   return{status:'eligible',reasonCodes:[]};
  }
  const readChecked=(file,expected,commerce=false)=>{const value=JSON.parse(fs.readFileSync(file,'utf8'));let digest;if(commerce){const{reportHash,...body}=value;digest=hashArtifactContent(body);if(reportHash!==expected)throw new Error('Commerce report pin differs');}else digest=hashArtifactContent(value);if(digest!==expected)throw new Error('External evidence report content differs');return value;};
  const reportFile=kind==='inventory'?content.commerceReportPath:content.runtimeReportPath,report=readChecked(reportFile,kind==='inventory'?content.commerceReportHash:content.runtimeReportHash,kind==='inventory');
  if(kind==='quotation')readChecked(content.qualityReportPath,content.qualityReportHash);
  const root=path.dirname(reportFile);
  for(const item of report.cases??[]){const relative=item.rawRef?.path;if(typeof relative!=='string'||path.isAbsolute(relative))throw new Error('Raw observation reference is missing');const file=path.resolve(root,relative);if(!file.startsWith(root+path.sep))throw new Error('Raw observation reference escapes its evidence directory');const raw=JSON.parse(fs.readFileSync(file,'utf8')),digest=kind==='inventory'?hashArtifactContent(raw):hash(raw);if(digest!==item.rawRef.contentHash||!isSame(raw,item.rawObservation))throw new Error('Raw transaction evidence content differs');}
  if(!report.cases?.length)throw new Error('External evidence catalog is empty');return{status:'eligible',reasonCodes:[]};
 }catch(error){return{status:'invalidated',reasonCodes:['PRIOR_EVIDENCE_UNAVAILABLE_OR_CHANGED'],message:error.message};}
}
const isSame=(a,b)=>hashArtifactContent(a)===hashArtifactContent(b);
function defaultFixture(kind){
 if(kind==='inventory')return createCommerceFixture();
 const observedHash=hashBytes(bytes('../runners/observers.mjs'));
 return createQuotationFixture({handlerHash:hashBytes(bytes('../runtime/quotation-handler.mjs')),uiHash:hashBytes(fixtureUiHtml),observerHashes:{semantic:observedHash,command:observedHash,ui:observedHash,quality:hashBytes(bytes('../runners/quality-validation.mjs'))}});
}
function contextData(context){
 return structuredClone({candidate:context.candidate,scope:context.scope,baseline:context.baseline,decisions:[...(context.decisionStore??new Map()).values()],capabilities:[...(context.capabilities??context.registry?.capabilities??new Map()).entries()],versions:context.versions,protocols:[...(context.registry?.protocols??new Map()).entries()],contextHash:context.contextHash??hash({content:{candidate:context.candidate,scope:context.scope,baseline:context.baseline}}),candidateRevision:context.candidateRevision??context.candidate.domain.revision,compilationId:context.compilationId??'compilation.builtin.fixture'});
}
function materializeCompilation(project){
 const capabilities=new Map(project.capabilities),decisionStore=new Map(project.decisions.map(item=>[item.id,item])),options={scope:project.scope,baseline:project.baseline,decisionStore,capabilities,versions:project.versions,bundle:project.candidate.bundle,protocols:new Map(project.protocols)};
 const requirements=compileRequirements(project.candidate,options),contracts=deriveContracts(project.candidate.domain,project.candidate.bindings,options),acceptance=compileAcceptance(project.candidate.acceptance,contracts.commandContracts,{observers:project.candidate.bindings.observers,sources:project.candidate.domain.sources,decisionStore});
 const diagnostics=[...requirements.documentDiagnostics,...requirements.slices.flatMap(slice=>slice.diagnostics),...contracts.diagnostics,...acceptance.diagnostics];
 const readiness=requirements.slices.length>0&&requirements.slices.every(slice=>slice.readiness==='ready')&&!diagnostics.some(d=>d.severity==='error')?'ready':'blocked';
 return{schema:'aisep-architecture-compilation/1',mode:'fixture_only',formalPolicyAdopted:false,readiness,domainHash:hash(project.candidate.domain),candidateHash:hash(project.candidate),contextHash:project.contextHash,requirements,contracts,acceptance,contractCount:contracts.commandContracts.length,acceptanceSpecCount:acceptance.specs.length,diagnostics};
}
function templatePins(consumption){
 const refs=[...consumption.bindings,...consumption.suggestions,...consumption.gaps].map(row=>row.clauseRef).filter(Boolean),pins=new Map();
 for(const ref of refs){const id=`clause.${ref.packId}.${ref.clauseId}`;pins.set(id,{id,templateId:ref.packId,version:ref.version,releaseHash:ref.bundleHash,clauseId:ref.clauseId,clauseHash:ref.excerptHash,artifactRef:ref.artifactRef});}return[...pins.values()];
}

/** Fixed trusted adapters join template consumption, compilers and actual evidence runners. */
export async function runArchitectureProcess({kind='quotation',outputDir,previousRun,projectContext}={}){
 if(!['quotation','inventory'].includes(kind))throw new TypeError('Unknown architecture process kind');
 if(projectContext&&kind!=='quotation')throw new TypeError('Inventory project context requires an explicit commerce bridge; use the inventory fixture profile');
 const trustedContext=projectContext??defaultFixture(kind),project=contextData(trustedContext),profileConfig=structuredClone(projectContext?.profileConfig??JSON.parse(fs.readFileSync(profilePath(kind),'utf8')));
 const templateConsumption=consumeCandidateTemplates(project.candidate.domain,{baseline:project.baseline,profileConfig}),clauses=templatePins(templateConsumption);
 const directory=outputDir===undefined?fs.mkdtempSync(path.join(os.tmpdir(),'aisep-architecture-process-')):path.resolve(outputDir);
 if(outputDir!==undefined){fs.mkdirSync(path.dirname(directory),{recursive:true});fs.mkdirSync(directory);}
 const reportPath=path.join(directory,'report.json'),implementationManifest=captureImplementationManifest(),types={project:`architecture.${kind}.project/1`,templates:`architecture.${kind}.templates/1`,compiled:`architecture.${kind}.compilation/1`,verified:`architecture.${kind}.verification/1`};
 const inputArtifacts=new Map([['project',artifact('project',types.project,project)],['templates',artifact('templates',types.templates,{profileConfig,consumption:templateConsumption})]]);
 const sourcePins=project.candidate.domain.sources.map(source=>({id:source.id,revision:project.candidate.domain.revision,contentHash:source.contentHash,artifactRef:source.artifactRef}));
 sourcePins.push({id:'source.architecture.template-profile',revision:1,contentHash:hashArtifactContent(profileConfig),artifactRef:projectContext?.profileConfig?`project:${project.contextHash}/template-profile`:profilePath(kind)});
 const stages=['compile','execute-verify'],capabilities=new Map(stages.map(stage=>[`cap.architecture.${kind}.${stage}`,{version:'1'}])),checkers=new Map();
 const assertCurrent=stage=>{if(hashArtifactContent(contextData(trustedContext))!==inputArtifacts.get('project').contentHash)throw new Error('PROCESS_CONTEXT_STALE: Trusted project context or capability registry changed');if(checkerHash(kind,stage)!==checkers.get(`checker.architecture.${kind}.${stage}`).implementationHash)throw new Error('PROCESS_CHECKER_STALE: Actual adapter sources changed');};
 const compile=async({inputs})=>{
  assertCurrent('compile');const content=materializeCompilation(inputs.project.content);write(path.join(directory,'compilation-details.json'),content);
  const templateErrors=inputs.templates.content.consumption.diagnostics.filter(d=>d.severity==='error'),ready=content.readiness==='ready'&&!templateErrors.length;
  return{status:ready?'completed':'failed',outputs:ready?recordOutput('compiled',types.compiled,content):{},observation:{compiler:'compileRequirements + deriveContracts + compileAcceptance',contextHash:content.contextHash,domainHash:content.domainHash,readiness:content.readiness,contractCount:content.contractCount,acceptanceSpecCount:content.acceptanceSpecCount,diagnostics:[...content.diagnostics,...templateErrors],detailsPath:path.join(directory,'compilation-details.json')}};
 };
 const verify=async({inputs})=>{
  assertCurrent('execute-verify');if(inputs.compiled.content.contextHash!==project.contextHash||inputs.compiled.content.candidateHash!==hash(inputs.project.content.candidate))return{status:'blocked',outputs:{},observation:{reasonCode:'PROCESS_CONTEXT_STALE'}};
  if(kind==='quotation'){
   if(projectContext){
    // P2b：项目运行使用该候选自己的 acceptance specs 执行（候选绑定），而不是固定 runtime catalog。
    const {runCandidateAcceptance}=await import('../runners/candidate-acceptance-runner.mjs');
    const candidateRun=await runCandidateAcceptance({outputDir:path.join(directory,'candidate-evidence'),candidate:inputs.project.content.candidate,compiledSpecs:inputs.compiled.content.acceptance.specs,scope:project.scope,baseline:project.baseline,decisions:project.decisions,capabilities:new Map(project.capabilities),versions:project.versions,contextHash:project.contextHash,compilationId:project.compilationId,candidateRevision:project.candidateRevision});
    assertCurrent('execute-verify');
    const summary=candidateRun.summary;
    const commitment=project.candidate.domain.annotations?.projection?.commitment;
    const completion=evaluateCandidateAcceptanceCompletion({specs:inputs.compiled.content.acceptance.specs,evidence:candidateRun.evidence,requiredSpecIds:commitment?.requiredSpecIds,requiredLayers:commitment?.requiredLayers});
    const passed=completion.passed&&candidateRun.sourceIntegrity?.unchanged===true&&summary.notRunLayers.every(layer=>layer==='ui');
    const content={kind,mode:'fixture_only',formalPolicyAdopted:false,coverage:'candidate-bound acceptance specs (semantic/command/quality automatic; ui marked not_run)',candidateRevision:project.candidateRevision,compilationId:project.compilationId,projectContextHash:project.contextHash,candidateAcceptanceSummary:summary,candidateAcceptanceCompletion:completion,candidateReportPath:candidateRun.reportPath,candidateReportHash:candidateRun.reportHash,sourceIntegrity:candidateRun.sourceIntegrity,limitations:['Candidate-bound specs execute against trusted local fixture actors and one seed; ui-layer specs are explicitly not_run.','This is technical evidence only; it is not formal business policy adoption or acceptance.']};
    return{status:passed?'completed':'failed',outputs:passed?recordOutput('verified',types.verified,content):{},observation:content};
   }
   const runtimeDirectory=path.join(directory,'runtime-evidence'),runtime=await runRuntimeValidation({outputDir:runtimeDirectory}),quality=evaluateQualityValidation(runtime);assertCurrent('execute-verify');write(path.join(directory,'quality-evidence.json'),quality);
   const passed=runtime.summary.failed===0&&runtime.summary.inconclusive===0&&runtime.sourceIntegrity?.unchanged===true&&quality.quality.atomic.passed&&quality.quality.repeat.passed;
   const content={kind,mode:'fixture_only',formalPolicyAdopted:false,coverage:'independent-fixed-quotation-runtime-catalog',projectContextHash:project.contextHash,runtimeSummary:runtime.summary,quality:quality.quality,runtimeReportPath:path.join(runtimeDirectory,'report.json'),runtimeReportHash:hash({content:runtime}),qualityReportPath:path.join(directory,'quality-evidence.json'),qualityReportHash:hash({content:quality}),limitations:['Runtime catalog verifies fixed quotation fixtures; it does not claim acceptance coverage of every project rule or template suggestion.']};
   return{status:passed?'completed':'failed',outputs:passed?recordOutput('verified',types.verified,content):{},observation:content};
  }
  const commerce=await runCommerceExperiment({outputDir:path.join(directory,'commerce-evidence')});assertCurrent('execute-verify');const content={kind,mode:'fixture_only',formalPolicyAdopted:false,coverage:'fixed-local-sales-stock-invoice-and-standalone-catalog',projectContextHash:project.contextHash,commerceSummary:commerce.summary,commerceReportPath:commerce.reportPath,commerceReportHash:commerce.reportHash,policyHash:commerce.policyHash,limitations:commerce.limitations};
  return{status:commerce.execution==='completed'&&commerce.outcome==='passed'?'completed':'failed',outputs:commerce.outcome==='passed'?recordOutput('verified',types.verified,content):{},observation:content};
 };
 for(const [stage,run] of [['compile',compile],['execute-verify',verify]])checkers.set(`checker.architecture.${kind}.${stage}`,{version:'1',implementationHash:checkerHash(kind,stage),inputs:stage==='compile'?{project:types.project,templates:types.templates}:{project:types.project,compiled:types.compiled},outputs:stage==='compile'?{compiled:types.compiled}:{verified:types.verified},capabilityRef:{id:`cap.architecture.${kind}.${stage}`,version:'1'},run});
 const task=(stage,dependsOn,inputs,outputs)=>{const id=`checker.architecture.${kind}.${stage}`,checker=checkers.get(id);return{id:`task.${kind}.${stage}`,label:stage==='compile'?'Compile actual requirements, command contracts and acceptance bindings':'Execute actual fixture transactions and independently verify observed results',automation:'automatic',dependsOn,inputs,outputs,checkerRef:{id,version:checker.version,implementationHash:checker.implementationHash},capabilityRef:checker.capabilityRef,templateClauseRefs:clauses.map(ref=>ref.id),sourceRefs:sourcePins.map(ref=>ref.id)};};
 const external=(name,type)=>({name,type,source:{kind:'external',artifactId:name}}),process={schema:'aisep-process-ir/1',id:`process.architecture.${kind}`,revision:1,executionPolicy:'fixture_only',projectProfile:{id:`profile.architecture.${kind}`,kind,parameters:{mode:'fixture_only',formalPolicyAdopted:false,contextHash:project.contextHash,candidateRevision:project.candidateRevision,compilationId:project.compilationId,templateProfileId:profileConfig.profile.id},sourcePins},templateClauseRefs:clauses,inputs:[{id:'project',type:types.project},{id:'templates',type:types.templates}],tasks:[task('compile',[],[external('project',types.project),external('templates',types.templates)],[{id:'compiled',type:types.compiled}]),task('execute-verify',[`task.${kind}.compile`],[external('project',types.project),{name:'compiled',type:types.compiled,source:{kind:'task',taskId:`task.${kind}.compile`,outputId:'compiled'}}],[{id:'verified',type:types.verified}])]};
 const compilation=compileProcess(process,{checkers,capabilities,availableInputs:inputArtifacts});
 write(path.join(directory,'process.json'),process);write(path.join(directory,'process-compilation.json'),compilation);write(path.join(directory,'template-consumption.json'),templateConsumption);write(path.join(directory,'implementation-manifest.json'),implementationManifest);
 const reuseEvaluation=priorEvidence(previousRun,kind),run=await runProcess(compilation,{checkers,capabilities,inputArtifacts,outputDir:path.join(directory,'process-evidence'),runId:'run.architecture.'+kind,previousRun:reuseEvaluation.status==='eligible'?previousRun:undefined});
 const versions={contextHash:project.contextHash,candidateHash:hash(project.candidate),processHash:compilation.processHash,compilationHash:compilation.compilationHash,templateConsumptionHash:hashArtifactContent(templateConsumption)};
 const runnerReceipt={schema:'aisep-architecture-run-receipt/1',kind,mode:'fixture_only',formalPolicyAdopted:false,execution:run.execution,outcome:run.execution==='completed'?'passed':'failed',versions,processReportRef:run.storage?.reportPath??null,processReportHash:run.reportHash};
 const result={schema:'aisep-architecture-experiment/1',kind,mode:'fixture_only',formalPolicyAdopted:false,process,compilation,run,templateConsumption,versions,runnerReceipt,reuseEvaluation,implementationManifestRef:path.join(directory,'implementation-manifest.json'),reportPath};write(reportPath,result);return result;
}
