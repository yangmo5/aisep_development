import {isDeepStrictEqual} from 'node:util';
import {completeReadback} from '../engine2/business-release.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {writeJsonAtomic} from '../store.mjs';
import {revisionBuildHash} from '../engine2/workspace.mjs';

// Publication receipts are JSON. Optional top-level pins whose values are
// undefined have no serialized key. Null and all business cases remain significant.
export function publicationSourceMatches(recorded,expected){
  return Boolean(recorded&&expected&&isDeepStrictEqual(recorded,
    Object.fromEntries(Object.entries(expected).filter(([,value])=>value!==undefined))));
}
export const decisionSchema = 'aisep-publication-decision/1';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export function fileHash(file) {
  try { return sha256(fs.readFileSync(file)); } catch { return null; }
}
export const attemptDir = (store, projectId, runId, attempt) =>
  path.join(store.runDir(projectId,runId),'publication',`attempt-${attempt}`);

const dispatchFile = (store,projectId,runId,attempt) =>
  path.join(store.runDir(projectId,runId),['deepseek','local','internal'].includes(store.readRun(projectId,runId)?.executor)?'harness':'publication',`attempt-${attempt}`,'application-dispatch.json');

export function saveApplicationDispatch(store,row) {
  const {projectId,runId,attempt} = row;
  const file = dispatchFile(store,projectId,runId,attempt);
  writeJsonAtomic(file,row);
  const pin = {attempt,sha256:fileHash(file)};
  const previous = store.readRun(projectId,runId)?.applicationDispatches ?? [];
  store.updateRun(projectId,runId,{applicationDispatches:[pin,...previous.filter(p=>p.attempt!==attempt)]});
  return pin;
}

export function readApplicationDispatches({store,projectId,runs,plan,inputSha256}) {
  if (!plan?.current) return [];
  const run = runs.find(item=>item.rdl?.developmentInputHash===inputSha256 && (['deepseek','local','internal'].includes(item.executor) || Array.isArray(item.applicationDispatches)));
  if (!Array.isArray(run?.applicationDispatches)) return [];
  return run.applicationDispatches.map(pin=>{
    try {
      if (!Number.isSafeInteger(pin?.attempt) || pin.attempt<1 || run.applicationDispatches.filter(p=>p?.attempt===pin.attempt).length!==1) throw Error();
      const bytes = fs.readFileSync(dispatchFile(store,projectId,run.id,pin.attempt));
      if (sha256(bytes)!==pin.sha256) throw Error();
      const row = JSON.parse(bytes);
      if (row.schema!=='aisep-application-check-dispatch/1' || row.projectId!==projectId || row.runId!==run.id ||
        row.attempt!==pin.attempt || row.planHash!==plan.planHash || row.inputHash!==plan.source.inputHash ||
        row.developmentInputSha256!==inputSha256 || !Array.isArray(row.files) || !Array.isArray(row.reasons) ||
        !Array.isArray(row.taskIds) || typeof row.allowed!=='boolean') throw Error();
      return row;
    } catch {return {attempt:pin?.attempt??null,runId:run.id,unverified:true};}
  });
}

// Publication consumes the decision for its own exact attempt. Other attempts,
// including earlier denials, stay available for inspection only.
export function verifiedDispatchForPublication({store,projectId,runId,attempt,pin,plan,inputSha256}) {
  if (!plan?.current || !pin || pin.attempt!==attempt) return null;
  const run=store.readRun(projectId,runId);
  if (run?.id!==runId || !Array.isArray(run.applicationDispatches) ||
      !run.applicationDispatches.some(p=>p?.attempt===attempt && p.sha256===pin.sha256)) return null;
  const row=readApplicationDispatches({store,projectId,runs:[run],plan,inputSha256}).find(r=>r.attempt===attempt);
  if (!row?.allowed || row.reasons.length || ![row.policy,row.gates,row.capable,row.resources].every(v=>v===true)) return null;
  const expected=plan.nodes.find(node=>node.id==='application.assembly')?.outputs??[];
  const tasks=plan.nodes.filter(node=>node.kind==='application-check');
  const profile=plan.nodes.find(node=>node.id==='development.input')?.outputs.find(item=>item.id==='artifact.application-profile');
  if (!profile || profile.contractHash!==row.profileHash || !expected.length || expected.length!==row.files.length ||
      !tasks.length || tasks.length!==row.taskIds.length || tasks.some(task=>!row.taskIds.includes(task.id))) return null;
  if (!expected.every(item=>row.files.some(file=>file.path===item.path && file.artifactId===item.id && file.accepted===true &&
      /^[a-f0-9]{64}$/u.test(file.sha256) && file.sha256===file.currentSha256))) return null;
  if(!completeReadback(plan.source,row,row.files,row.business))return null;
  if (row.adapter && (!Array.isArray(row.adapter.rows) || row.adapter.passed!==row.adapter.rows.length ||
      row.adapter.rows.some(item=>item.ok!==true))) return null;
  return row;
}

// run.json holds compact pins. The mutable post-publication report can change on
// recheck without changing the original acceptance records.
export function saveDecision(store, decision) {
  const {projectId, runId, attempt, status, revision, buildHash} = decision;
  const file = path.join(attemptDir(store,projectId,runId,attempt),'publication-decision.json');
  writeJsonAtomic(file,decision);
  const pin = {attempt, sha256:fileHash(file), revision, buildHash};
  const previous = store.readRun(projectId,runId)?.publicationAttempts ?? [];
  const publicationAttempts = [pin,...previous.filter(item => item.attempt !== attempt)];
  store.updateRun(projectId,runId,{publicationAttempts, publicationDecision:pin, ...(status === 'published' ? {publishedDecision:pin} : {})});
}

function readDecision(store,projectId,run,pin) {
  if (!Number.isSafeInteger(pin?.attempt) || pin.attempt < 1) return null;
  try {
    const dir = attemptDir(store,projectId,run.id,pin.attempt);
    const bytes = fs.readFileSync(path.join(dir,'publication-decision.json'));
    if (sha256(bytes) !== pin.sha256) return null;
    const row = JSON.parse(bytes);
    if (row.schema !== decisionSchema || row.projectId !== projectId || row.runId !== run.id || row.attempt !== pin.attempt ||
        row.developmentInputSha256 !== run.rdl?.developmentInputHash) return null;
    if (row.reportSha256 && row.reportSha256 !== fileHash(path.join(dir,'rdl-checks.json'))) return null;
    if (row.applicationDispatch && (row.applicationDispatch.attempt!==row.attempt ||
        row.applicationDispatch.sha256!==fileHash(dispatchFile(store,projectId,run.id,row.attempt)) ||
        !run.applicationDispatches?.some(p=>p.attempt===row.attempt && p.sha256===row.applicationDispatch.sha256))) return null;
    if (row.status === 'admitted' && run.status !== 'running') return null;
    return row;
  } catch { return null; }
}

// Projects without a publication attempt predate this gate. Their existing
// delivery rules continue to apply, and no attempt is attributed retroactively.
export function verifyCurrentPublication({store,project}) {
  const pointer = project.publicationAttempt;
  if (!pointer) return true;
  try {
    const {runId,attempt,revision,buildHash,planHash,developmentInputSha256} = pointer;
    if (project.previewRevision !== revision || project.previewBuildHash !== buildHash ||
        project.rdlMode?.developmentInputHash !== developmentInputSha256) return false;
    const run = store.readRun(project.id,runId);
    const row = readDecision(store,project.id,run,run?.publishedDecision);
    return Boolean(row?.status === 'published' && row.allowed && row.attempt === attempt && row.reportSha256 &&
      row.revision === revision && row.expectedBuildHash === buildHash && row.buildHash === buildHash &&
      row.planHash === planHash && row.developmentInputSha256 === developmentInputSha256 &&
      row.predecessors.length && row.predecessors.every(item => item.accepted) &&
      store.readRevisionMeta(project.id,revision)?.buildHash === buildHash &&
      revisionBuildHash(store.projectDir(project.id),revision) === buildHash);
  } catch { return false; }
}

export function readPublication({store, project, runs, plan, verified, inputSha256}) {
  const result = {latest:null,published:null,previous:[]};
  if (!plan.current) return result;
  const read = (run,pin) => {
    const row = readDecision(store,project.id,run,pin);
    if (!row || row.planHash !== plan.planHash || row.developmentInputSha256 !== inputSha256 ||
        !publicationSourceMatches(row.source,plan.source)) return null;
    return row;
  };
  const run = runs.find(item => item.publicationDecision && item.rdl?.developmentInputHash === inputSha256);
  if (run) {
    result.previous = (run.publicationAttempts ?? []).slice(1,6).map(pin => read(run,pin)).filter(Boolean);
    const row = read(run,run.publicationDecision);
    result.latest = row && (row.status !== 'published' || verified && row.revision === project.previewRevision &&
      row.buildHash === project.previewBuildHash) ? row : {status:'unverified',runId:run.id,attempt:run.publicationDecision.attempt,
      reasons:[{code:'PUBLICATION_RECORD_UNVERIFIED',message:'Publication evidence is missing or has changed.'}], predecessors:[]};
  }
  const owner = verified && runs.find(item => item.id === project.publicationAttempt?.runId);
  if (owner) result.published = read(owner,owner.publishedDecision);
  return result;
}

// Only the latest distinct published input is a comparison basis. Never skip
// a broken record to find an older and potentially misleading baseline.
export function previousPublicationRun(runs,inputSha256) {
  return runs.find(item=>item.publishedDecision && item.rdl?.developmentInputHash!==inputSha256);
}

export function previousPublication({store,projectId,runs,inputSha256}) {
  const run = previousPublicationRun(runs,inputSha256);
  if (!run) return null;
  const row = readDecision(store,projectId,run,run.publishedDecision);
  if (!row?.allowed || row.status!=='published' || row.revision!==run.publishedDecision.revision ||
      row.buildHash!==run.publishedDecision.buildHash || row.source?.releaseHash!==run.rdl?.packageIdentity?.releaseHash ||
      row.source?.baselineId!==run.rdl?.packageIdentity?.baselineId || !row.reportSha256 ||
      !row.predecessors?.length || !row.predecessors.every(item=>item.accepted)) {
    throw new Error('The earlier publication record cannot be verified.');
  }
  return row;
}
