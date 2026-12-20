import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createProjectWorkspace} from './workspace.mjs';
import {readDomainCandidate} from '../candidate-store.mjs';
import {hashBytes} from '../hash.mjs';
import {captureImplementationManifest} from '../snapshot.mjs';
import {exact,safeInteger,fail} from '../commerce/math.mjs';

/** Only the registered quotation backend is public; caller supplies no checker or trust. */
export async function runProjectArchitecture(projectDir,request){
 exact(request,['expectedRevision','compilationId']);safeInteger(request.expectedRevision);
 const workspace=createProjectWorkspace({projectDir}),view=workspace.view(),context=workspace.context(),implementationHash=captureImplementationManifest().buildHash;
 if(view.revision!==request.expectedRevision)fail('REVISION_CONFLICT','Project changed before execution');
 const compilation=view.compilations.find(c=>c.id===request.compilationId);
 if(!compilation?.current||compilation.readiness!=='ready'||context.currentCompilationId!==compilation.id)fail('COMPILATION_STALE','A current ready compilation is required');
 const saved=readDomainCandidate(projectDir,compilation.candidateRevision),candidate=JSON.parse(saved.raw);
 const runId='project.'+randomUUID(),directory=path.join(projectDir,'dsl','runs',runId);
 const {runArchitectureProcess}=await import('../process/builtins.mjs');
 const actual=await runArchitectureProcess({kind:'quotation',outputDir:directory,projectContext:{...context,candidate,decisionStore:new Map(context.decisions.map(x=>[x.id,x])),capabilities:new Map(context.capabilities),candidateRevision:compilation.candidateRevision,compilationId:compilation.id}});
 const execution=actual.run.execution==='completed'?'completed':'failed';
 const processReportPath=actual.run.storage.reportPath,processBytes=fs.readFileSync(processReportPath);
 // Candidate-bound evidence summary (P2b): the verified task carries its own spec/evidence summary.
 let candidateAcceptance=null;
 try{const processReport=JSON.parse(processBytes.toString('utf8'));const verifiedTask=(processReport.tasks??[]).find(task=>task.taskId==='task.quotation.execute-verify');const verifiedContent=verifiedTask?.outputArtifacts?.find(output=>output.id==='verified')?.content;if(verifiedContent?.candidateReportPath){candidateAcceptance={summary:verifiedContent.candidateAcceptanceSummary??null,reportRef:path.relative(projectDir,verifiedContent.candidateReportPath),reportHash:verifiedContent.candidateReportHash??null,candidateRevision:verifiedContent.candidateRevision??compilation.candidateRevision};}}catch{candidateAcceptance=null;}
 if(captureImplementationManifest().buildHash!==implementationHash)fail('IMPLEMENTATION_CHANGED','Implementation changed during project execution');
 const evidenceManifest=[];function collect(root){for(const entry of fs.readdirSync(root,{withFileTypes:true})){const target=path.join(root,entry.name);if(entry.isSymbolicLink())fail('RUN_ARTIFACT_CHANGED');if(entry.isDirectory())collect(target);else if(entry.isFile())evidenceManifest.push({artifactRef:path.relative(projectDir,target),contentHash:hashBytes(fs.readFileSync(target))});}}collect(directory);
 const formalPolicyAdopted=Boolean(compilation.scope?.mode==='controlled'&&compilation.baseline?.mode==='project');
 const receipt={schema:'aisep-project-run-receipt/1',runId,execution,outcome:execution==='completed'?'passed':'failed',versions:{...actual.versions,contextHash:compilation.contextHash,implementationHash,...(compilation.adoptionId?{adoptionId:compilation.adoptionId}:{})},coverage:'Candidate-bound acceptance specs are executed for this exact adopted candidate (semantic/command/quality automatic; ui explicitly not_run); this receipt is technical fixture evidence only.',...(candidateAcceptance?{candidateAcceptance}:{}),processReportRef:path.relative(projectDir,processReportPath),processReportHash:hashBytes(processBytes),evidenceManifest,templateConsumption:actual.templateConsumption,formalPolicyAdopted,verifiedAcceptance:false,limitations:[...(formalPolicyAdopted?['Policy adoption is a recorded user_event confirmation for the exact controlled candidate; this receipt does not claim business acceptance of the running system.']:['Fixture-policy technical verification only; no user_event business-policy adoption is claimed.']),'Candidate-bound specs run against the trusted local fixture runtime (single seed/actor); ui-layer specs are explicitly not_run.']};
 const receiptPath=path.join(directory,'receipt.json');fs.writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
 const recorded=await workspace.recordRun({candidateRevision:compilation.candidateRevision,compilationId:compilation.id,runId,artifactRef:path.relative(projectDir,receiptPath),execution,evidenceRefs:[receipt.processReportRef],evidenceManifest,versions:receipt.versions},{expectedRevision:request.expectedRevision});
 return {revision:recorded.revision,run:recorded.run,receipt};
}
export function readProjectRun(projectDir,runId){
 const workspace=createProjectWorkspace({projectDir}),run=workspace.view().runs.find(r=>r.runId===runId);
 if(!run)fail('RUN_NOT_FOUND');if(run.artifactIntegrity!=='current')fail('RUN_ARTIFACT_CHANGED');
 const receipt=JSON.parse(fs.readFileSync(path.join(projectDir,run.artifactRef),'utf8'));
 for(const item of receipt.evidenceManifest??[]){let file;try{file=fs.realpathSync(path.resolve(projectDir,item.artifactRef));if(!file.startsWith(fs.realpathSync(projectDir)+path.sep)||hashBytes(fs.readFileSync(file))!==item.contentHash)fail('RUN_ARTIFACT_CHANGED');}catch{fail('RUN_ARTIFACT_CHANGED');}}
 const target=path.resolve(projectDir,receipt.processReportRef);if(!target.startsWith(path.resolve(projectDir)+path.sep))fail('RUN_ARTIFACT_CHANGED');
 const bytes=fs.readFileSync(target);if(hashBytes(bytes)!==receipt.processReportHash)fail('RUN_ARTIFACT_CHANGED');
 return {run,receipt,process:JSON.parse(bytes)};
}
