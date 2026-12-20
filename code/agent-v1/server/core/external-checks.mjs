// Local, trusted experiment controllers only. Neither HTTP clients nor generated
// workspaces can submit a verdict. The Studio reader verifies the original bytes.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileHash,sha256} from './publication-record.mjs';
import {readJsonFile,writeJsonAtomic} from '../store.mjs';

const schema = 'aisep-external-observations/1';
const hash = value => /^[a-f0-9]{64}$/u.test(value ?? '');
const uuid = value => /^[a-f0-9-]{36}$/u.test(value ?? '');
function matches(binding,published) {
  return ['projectId','runId','attempt','planHash','revision','buildHash'].every(key=>binding[key] && binding[key] === published[key]) &&
    ['baselineId','releaseHash','inputHash'].every(key=>binding[key] && binding[key] === published.source[key]);
}
function receiptPath(store,published,id) {
  return path.join(store.runDir(published.projectId,published.runId),'external-acceptance',id+'.json');
}
function launched(store,published,operationId,expectedHash) {
  if (!uuid(operationId) || !hash(expectedHash)) return false;
  return fileHash(path.join(store.projectDir(published.projectId),'deployment-application-launches',operationId+'.json')) === expectedHash;
}
// Boundary samples are separate from reviewed scenario steps. Recompute counts
// from observations instead of trusting the summary supplied by the controller.
function compareInputs(report,published) {
  if (!report?.binding || !matches(report.binding,published) || !hash(report.caseHash) ||
      typeof report.actor!=='string' || !report.actor || !Array.isArray(report.rows) ||
      !report.rows.length || report.rows.length!==report.total) return null;
  const rows=[], seen=new Set(), passed={prototype:0,generated:0,application:0};
  const status=value=>['allowed','denied'].includes(value);
  const http=value=>Number.isInteger(value) && value>=100 && value<=599;
  for (const row of report.rows) {
    const {id,field,inputHash,clause,expected,prototype,generated,application} = row ?? {};
    const key = JSON.stringify([field,id]);
    if (![id,field,clause].every(value=>typeof value==='string' && value.trim()) || seen.has(key) ||
        ![inputHash,expected?.before,expected?.after,prototype?.after,generated?.after,
          application?.before,application?.after,application?.expected].every(hash) ||
        ![expected.status,prototype.status,generated.status].every(status) || !http(expected.http) || !http(application.http) ||
        ![prototype,generated,application].every(test=>typeof test.ok==='boolean') ||
        (expected.status==='denied' && (expected.before!==expected.after || application.before!==application.expected))) return null;
    seen.add(key);
    const same=test=>test.ok && test.status===expected.status && test.after===expected.after;
    const ok={prototype:same(prototype),generated:same(generated),
      application:application.ok && application.http===expected.http && application.after===application.expected};
    for (const layer of Object.keys(passed)) if (ok[layer]) passed[layer]++;
    rows.push({field,id,clause,expected:expected.status,expectedHttp:expected.http,prototype:prototype.status,
      generated:generated.status,http:application.http,stateChanged:application.before!==application.after,ok});
  }
  return {binding:report.binding,actor:report.actor,caseHash:report.caseHash,rows,passed,total:rows.length};
}

export function archiveExternalChecks({store,published,caseHash,operationId,report,rows,inputComparison=null}) {
  const {projectId,runId} = published;
  const run = store.readRun(projectId,runId);
  const state = readJsonFile(path.join(store.projectDir(projectId),'deployment-application-state.json'));
  if (!published.applicationCertified || published.status !== 'published' || !hash(caseHash) || !report ||
      state?.status !== 'running' || state.operationId !== operationId || state.projectId !== projectId ||
      state.inputHash !== published.source.inputHash || state.revision !== published.revision || state.buildHash !== published.buildHash ||
      !launched(store,published,operationId,state.launchReceiptSha256) || run?.publishedDecision?.attempt !== published.attempt ||
      run.publishedDecision.revision !== published.revision || run.publishedDecision.buildHash !== published.buildHash ||
      (inputComparison!==null && !compareInputs(inputComparison,published)) ||
      !Array.isArray(rows) || !rows.length || rows.some(row => !matches(row.binding,published) || !row.binding.stepId ||
        !row.binding.scenarioId || !row.binding.basisHash || !row.operationId || !row.expected || !row.observation || !Array.isArray(row.actorRoles))) {
    throw Object.assign(new Error('Independent observations require the exact running application, step and frozen case.'),{code:'EXTERNAL_BINDING_INVALID'});
  }
  const id = randomUUID(), file = receiptPath(store,published,id);
  const receipt = {schema,id,caseHash,operationId,launchHash:state.launchReceiptSha256,recordedAt:new Date().toISOString(),report,rows,
    ...(inputComparison ? {inputComparison} : {})};
  writeJsonAtomic(file,receipt);
  const pin = {id,sha256:fileHash(file),caseHash,attempt:published.attempt};
  store.updateRun(projectId,runId,{externalChecks:pin});
  return pin;
}

export function readExternalChecks({store,published}) {
  if (published?.status !== 'published' || !published.applicationCertified) return null;
  try {
    const pin = store.readRun(published.projectId,published.runId)?.externalChecks;
    if (!uuid(pin?.id) || !hash(pin.caseHash) || pin.attempt !== published.attempt) return null;
    const bytes = fs.readFileSync(receiptPath(store,published,pin.id));
    if (sha256(bytes) !== pin.sha256) return null;
    const receipt = JSON.parse(bytes);
    if (receipt.schema !== schema || receipt.id !== pin.id || receipt.caseHash !== pin.caseHash ||
        !launched(store,published,receipt.operationId,receipt.launchHash) || !receipt.rows.every(row=>matches(row.binding,published))) return null;
    const provenance = {reportHash:pin.sha256,recordedAt:receipt.recordedAt};
    const comparison = compareInputs(receipt.inputComparison,published);
    return {rows:receipt.rows.map(row=>({...row,caseHash:pin.caseHash,...provenance})),
      ...(comparison ? {inputComparison:{...comparison,...provenance}} : {})};
  } catch { return null; }
}
