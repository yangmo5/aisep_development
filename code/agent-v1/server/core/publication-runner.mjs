// One owner for the last synchronous check before the v2 snapshot. Only a run
// launched against a confirmed release is wrapped. Legacy previews stay unchanged.
import fs from 'node:fs';
import path from 'node:path';
import {runApplicationTasks,runPublicationTask} from './task-execution.mjs';
import {readJsonFile} from '../store.mjs';
import {readCurrentDevelopmentInput} from './project-lifecycle.mjs';
import {dispatchApplicationChecks} from '../engine2/application-check-dispatch.mjs';
import {saveApplicationDispatch,attemptDir, decisionSchema, fileHash, saveDecision, sha256,verifiedDispatchForPublication} from './publication-record.mjs';
import {buildDevelopmentTaskPlan, validateDevelopmentTaskPlan} from '../engine2/development-task-plan.mjs';
import {publicationInputs, decidePublication} from '../engine2/publication-evidence.mjs';
import {verifyPlanGate} from '../engine2/plan.mjs';
import {runRdlDevelopmentChecks} from '../engine2/hard-checks.mjs';
import {RDL_CHECKS_FILE, verifyRdlDeliveryFreshness} from '../engine2/rdl-delivery-evidence.mjs';

function requireMatch(condition,code,message) {
  if (!condition) throw Object.assign(new Error(message),{code});
}
function verifyAttempt({task, receipt, applicationCandidate}, binding, source, inputSha256,store) {
  const stored = readJsonFile(path.join(task.root,'attempt.json'));
  const plan = readJsonFile(path.join(task.contextDir,'task-plan.json'));
  requireMatch([task,receipt,stored].every(row => row?.projectId === binding.projectId && row.runId === binding.runId &&
    row.attempt === binding.attempt && row.taskPlanHash === binding.planHash && row.sourcePins.inputHash === source.developmentInput.inputHash &&
    row.sourcePins.developmentInputSha256 === inputSha256) && stored.imported && stored.verified && stored.terminationConfirmed &&
    stored.applicationCandidate?.issuanceId === applicationCandidate?.issuanceId && plan?.current && plan.planHash === binding.planHash &&
    validateDevelopmentTaskPlan(plan,{developmentInput:source.developmentInput,specification:source.package.specification}).valid,
    'PUBLICATION_ATTEMPT_STALE','The protected plan, imported attempt and current release do not match.');
  if (!source.developmentInput.applicationProfile) return null;
  const pin=stored.applicationDispatch;
  const dispatch=verifiedDispatchForPublication({...binding,store,pin,plan,inputSha256});
  requireMatch(dispatch && receipt.applicationDispatch?.sha256===pin.sha256 && receipt.applicationDispatch.attempt===pin.attempt,
    'PUBLICATION_DISPATCH_UNVERIFIED','The application checks require a verified dispatch decision for this attempt.');
  return dispatch;
}
function resultFor(decision, checks = []) {
  const failed = checks.filter(check => check.level === 'fail');
  for (const {code,message} of decision.reasons) {
    if (!failed.some(item => item.id === code)) failed.push({id:code,level:'fail',message});
  }
  return {ok:false, blocked:decision.status === 'blocked', revision:decision.revision, buildHash:decision.buildHash,
    checks:failed, failedChecks:failed, attempt:decision.attempt};
}

export function createPublicationRunner({store, runService, projectId, runId, workspace, applicationDelivery, harness, publish}) {
  const projectDir = store.projectDir(projectId), workspaceDir = workspace.dir(projectId);
  const runRoot = store.runDir(projectId,runId);
  let sequence = 0;
  return async (context = {}) => {
    const attempt = harness ? context.task?.attempt : ++sequence;
    requireMatch(Number.isSafeInteger(attempt) && attempt > 0,'PUBLICATION_ATTEMPT_REQUIRED','A valid attempt is required.');
    const dir = attemptDir(store,projectId,runId,attempt);
    fs.mkdirSync(path.join(runRoot,'publication'),{recursive:true});
    // A retried callback may never publish twice under the same attempt.
    try { fs.mkdirSync(dir); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      throw Object.assign(new Error('This publication attempt has already been consumed.'),{code:'PUBLICATION_ATTEMPT_USED'});
    }
    const row = {schema:decisionSchema, projectId, runId, attempt, executor:harness ? (['local','internal'].includes(context.receipt?.executor)?context.receipt.executor:'deepseek') : 'studio',
      status:'blocked', allowed:false, startedAt:new Date().toISOString(), revision:null, buildHash:null,
      policy:null, resources:null, gates:null, predecessors:[], reasons:[]};
    const save = status => {
      row.status = status;
      row.updatedAt = new Date().toISOString();
      saveDecision(store,row);
    };
    let checks = [];
    try {
      const project = store.readProject(projectId);
      const {source,record} = readCurrentDevelopmentInput(projectDir,project);
      const definitions = {developmentInput:record.input, specification:source.package.specification};
      const plan = buildDevelopmentTaskPlan(definitions);
      const binding = {projectId,runId,attempt,planHash:plan.planHash};
      Object.assign(row,{source:plan.source,planHash:plan.planHash,developmentInputSha256:record.sha256});
      requireMatch(validateDevelopmentTaskPlan(plan,definitions).valid,'PUBLICATION_PLAN_INVALID','Rebuild the plan from the current release.');
      if (harness) verifyAttempt(context,binding,source,record.sha256,store);
      const profile = record.input.applicationProfile;
      const authorized = () => {
        const active = runService.activeFor(projectId), run = store.readRun(projectId,runId);
        return active?.runId === runId && run?.status === 'running' && run.rdl?.developmentInputHash === record.sha256 &&
          store.readProject(projectId)?.activeRunId === runId && !active.loop?.abortController?.signal.aborted && !active.loop?.controller?.signal.aborted;
      };
      const adopted=()=>store.readProject(projectId)?.rdlMode?.developmentInputHash===record.sha256;
      const available = () => workspace.exists(projectId) && typeof publish === 'function' && (!profile ||
        ['verifyCandidate','candidateFiles','acceptPublished'].every(key => typeof applicationDelivery?.[key] === 'function'));
      row.policy = authorized();
      row.resources = available();
      requireMatch(row.policy,'PUBLICATION_POLICY_DENIED','Only the active run may publish its adopted input.');
      requireMatch(row.resources,'PUBLICATION_RESOURCE_MISSING','Create index.html and ensure the required publication services are available.');
      row.gates = false;
      const planGate = verifyPlanGate({projectDir,projectMeta:project,required:true});
      requireMatch(planGate.ok,'PUBLICATION_PLAN_REQUIRED',planGate.message);
      row.expectedBuildHash = workspace.workingHash(projectId);
      // Native checks use a private archive so a rejected candidate cannot
      // overwrite the existing preview report. Harness checks were run on import.
      const bytes = harness ? fs.readFileSync(path.join(projectDir,RDL_CHECKS_FILE)) :
        Buffer.from(JSON.stringify(runRdlDevelopmentChecks({projectDir,workspaceDir,projectMeta:project,writeEvidence:false}),null,2)+'\n');
      row.reportSha256 = sha256(bytes);
      const reportFile = path.join(dir,'rdl-checks.json');
      fs.writeFileSync(reportFile,bytes,{flag:'wx'});
      requireMatch(!harness || row.reportSha256 === context.reportSha256,'PUBLICATION_REPORT_CHANGED','The imported check report was replaced.');
      const report = JSON.parse(bytes);
      checks = report.checks;
      let candidate = context.applicationCandidate;
      if (profile && report.ok) {
        if (!harness) {
          const request={projectId,packageDirectory:path.join(workspaceDir,profile.contract.package.root),evidenceDirectory:path.join(dir,'application')};
          const verify=()=>applicationDelivery.verifyCandidate(request);
          const files=plan.nodes.find(n=>n.id==='application.assembly').outputs.map(({path:relative})=>
            ({path:relative,sha256:fileHash(path.join(workspaceDir,relative))}));
          candidate=await dispatchApplicationChecks({plan,files,currentFiles:files,verify,
            schedule:batch=>runApplicationTasks({...batch,store,workspaceDir,current:adopted,authorized,
              inspect:candidate=>applicationDelivery.candidateEvidence({projectId,candidate})}),
            binding:{...binding,inputHash:plan.source.inputHash,profileHash:profile.profileHash,developmentInputSha256:record.sha256},
            businessChecker:plan.source.businessReadback?applicationDelivery.registeredBusinessCheck?.(request):null,
            registered:applicationDelivery.registeredChecks?.()??[],effectCheckers:applicationDelivery.registeredEffectChecks?.(request)??[],
            policy:authorized(),resources:available(),gates:report.metrics?.developmentInput?.sha256===record.sha256 &&
              report.metrics.developmentInput.inputHash===plan.source.inputHash,
            save:result=>{row.applicationDispatch=saveApplicationDispatch(store,result);}});
        }
        requireMatch(Boolean(candidate?.issuanceId),'PUBLICATION_CERTIFICATE_INVALID','The application needs a verified candidate before publication.');
        row.issuanceId = candidate.issuanceId;
      }
      // All reads after the last await. Recheck the run, source, protected
      // attempt and the exact bytes that the checker (or controller) accepted.
      const current = store.readProject(projectId);
      const latest = readCurrentDevelopmentInput(projectDir,current,{expectedDevelopmentInputHash:record.input.inputHash});
      requireMatch(latest.record.sha256 === record.sha256,'PUBLICATION_SOURCE_CHANGED','The adopted source changed during validation.');
      const dispatch = harness ? verifyAttempt(context,binding,latest.source,record.sha256,store) :
        verifiedDispatchForPublication({...binding,store,pin:row.applicationDispatch,plan,inputSha256:record.sha256});
      const freshness = verifyRdlDeliveryFreshness({projectDir,project:current,workspaceDir,report,preflight:true});
      row.policy = authorized();
      row.resources = available();
      requireMatch(workspace.workingHash(projectId) === row.expectedBuildHash,'PUBLICATION_WORKSPACE_CHANGED','The workspace changed during candidate validation.');
      row.gates = freshness.ok && report.ok === true && report.metrics?.developmentInput?.sha256 === record.sha256 &&
        report.metrics.developmentInput.inputHash === plan.source.inputHash && verifyPlanGate({projectDir,projectMeta:current,required:true}).ok &&
        (!harness || fileHash(path.join(projectDir,RDL_CHECKS_FILE)) === row.reportSha256);
      const pins = new Map();
      if (report.ok) {
        for (const item of report.artifacts) if (item.role === 'generated-implementation') pins.set(item.path,item.sha256);
        const contract = report.metrics.generatedContract;
        if (contract) pins.set(contract.path,contract.sha256);
        pins.set(RDL_CHECKS_FILE,row.reportSha256);
        if (profile) for (const file of applicationDelivery.candidateFiles({projectId,candidate})) {
          pins.set(`${profile.contract.package.root}/${file.path}`,file.sha256);
        }
      }
      if(plan.source.businessReadback&&profile&&report.ok){
        requireMatch(dispatch?.business&&dispatch.business.serviceHash===pins.get('rdl/generated/business-service.mjs'),
          'PUBLICATION_BUSINESS_UNVERIFIED','The publication checks must cover this exact business service.');
      }
      if (dispatch) {
        requireMatch(dispatch.files.every(file=>file.sha256===pins.get(file.path)),
          'PUBLICATION_DISPATCH_CHANGED','The verified application files differ from the assembly admitted for checking.');
        if (harness) row.applicationDispatch = context.receipt.applicationDispatch;
      }
      const accepted = publicationInputs(plan).filter(item => pins.has(item.path)).map(item => ({...binding,...item,sha256:pins.get(item.path)}));
      const currentHash=item=>fileHash(item.path===RDL_CHECKS_FILE?reportFile:path.join(workspaceDir,item.path));
      Object.assign(row,decidePublication({plan,binding,accepted,verifiedEffectDispatch:dispatch,policy:row.policy,resources:row.resources,gates:row.gates,currentHash}));
      if (!row.allowed) {
        row.reasons.unshift(...checks.filter(item => item.level === 'fail').slice(0,5).map(item => ({code:item.id,message:item.message})),
          ...freshness.reasons.map(({code,message}) => ({code,message})));
        save('blocked');
        return resultFor(row,checks);
      }
      save('admitted');
      const publication=await runPublicationTask({store,plan,accepted,currentHash,authorized,current:adopted,
        binding:{...binding,inputHash:plan.source.inputHash,developmentInputSha256:record.sha256},
        async publish(){
          const result=await publish({expectedBuildHash:row.expectedBuildHash,
            publicationAttempt:{runId,attempt,planHash:plan.planHash,developmentInputSha256:record.sha256}});
          Object.assign(row,{revision:result.revision,buildHash:result.buildHash});
          return result;
        },
        async confirm(result){
          requireMatch(result.buildHash===row.expectedBuildHash,'PUBLICATION_WORKSPACE_CHANGED','The published snapshot differs from the validated candidate.');
          if(profile){
            const certificate=await applicationDelivery.acceptPublished({projectId,candidate,revision:row.revision,buildHash:row.buildHash});
            requireMatch(certificate?.required&&certificate.ok,'PUBLICATION_CERTIFICATE_INVALID','The exact published application could not be certified.');
            row.applicationCertified=true;
          }
        }});
      if (!publication.ok) {
        row.reasons = publication.failedChecks.map(item => ({code:item.id,message:item.message}));
        save('failed');
        return publication;
      }
      save('published');
      return {...publication,applicationCertified:row.applicationCertified === true};
    } catch (error) {
      row.reasons.unshift({code:error.code ?? 'PUBLICATION_FAILED',message:String(error.message).slice(0,800)});
      save(row.allowed ? 'failed' : 'blocked');
      return resultFor(row,checks);
    }
  };
}
