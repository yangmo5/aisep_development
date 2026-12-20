// An isolated, local replay. Only the three retained model-authored files are
// reused. The server owns the release, staging, checks, snapshot and deployment.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {archiveExternalChecks} from '../../agent-v1/server/core/external-checks.mjs';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readSpaceRecord,createSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {MODEL_AUTHORED_FILES} from '../../agent-v1/server/harness/application-scaffold-seeder.mjs';
import {createHttp,seedV1Application,V1_SEED} from '../route-b-v1-to-v2-2026-12-13/lib/v1-host.mjs';
import {readDevelopmentInput,createAppClient} from '../route-b-v1-to-v2-2026-12-13/lib/app-client.mjs';
import {createAisepAdapter} from '../route-b-v1-to-v2-2026-12-13/lib/blackbox.mjs';

const source = path.resolve(import.meta.dirname,'../../data/route-b-v1-to-v2-20261213/group-a');
const mode = process.argv.find(arg=>arg.startsWith('--bounds='))?.slice('--bounds='.length);
if (mode !== undefined && !['legacy','aligned'].includes(mode)) throw Error('Use --bounds=legacy or --bounds=aligned');
const bounds = mode ? await import('./forum-length.mjs') : null;
const checkDispatch = process.argv.includes('--check-dispatch');
const includeMismatch = checkDispatch && mode==='aligned';
const attempts = 1 + Number(checkDispatch) + Number(includeMismatch);
const studio = process.argv.includes('--studio');
const compare = process.argv.includes('--compare-changes');
if ((studio || compare) && (!includeMismatch || (studio && compare))) {
  throw Error('Use --studio or --compare-changes with --bounds=aligned --check-dispatch');
}
// Launch receipts are bound to the controller's own paths. Build in the final directory.
const dataRoot = fs.mkdtempSync(studio ? path.resolve(import.meta.dirname,'../../data/studio-verified-')
  : path.join(os.tmpdir(),'aisep-forum-check-'));
async function replay(title) {
  let submissions = 0;
  const noModel = {defaultSelection:{},async chat() {throw new Error('No model calls in fixture replay.');}};
  const harnessAdapter = {async run({workspaceDir}) {
    submissions++;
    for (const file of MODEL_AUTHORED_FILES) {
      if (checkDispatch && submissions===1 && file==='application/public/app.js') continue;
      fs.mkdirSync(path.dirname(path.join(workspaceDir,file)),{recursive:true});
      fs.copyFileSync(path.join(source,'revisions','rev_001',file),path.join(workspaceDir,file));
      if (mode==='aligned' && submissions===attempts && file==='application/lib/validation.mjs') bounds.adaptCopiedValidator(path.join(workspaceDir,file));
    }
    return {sessionId:'retained-business-files',terminationConfirmed:true,finishReason:'completed'};
  }};
  const server = await startServer({host:'127.0.0.1',port:0,env:{},loadEnv:false,dataRoot,engine:'v2',canonicalNarrative:true,
    narrativeGate:'advisory',requirementsWorkflow:false,enableTitleGeneration:false,modelClient:noModel,
    harnessConfig:{enabled:true,configured:true,available:true,model:'retained-files',maxRepairs:attempts-1},harnessAdapter});
  const http = createHttp(server.baseUrl);
  const record = (event,fields={}) => console.log(JSON.stringify({event,...fields}));
  let directory, expectedStop=false;
  try {
    const created = await http('/api/projects',{method:'POST',body:{title}});
    const projectId = created.json.project.id, base = `/api/projects/${projectId}`;
    directory = server.store.projectDir(projectId);
    record('isolated-project',{dataRoot,projectId});
    const space = structuredClone(readSpaceRecord(source).space);
    if (bounds) bounds.addLengthGuards(space);
    const step = space.trajectories.find(t=>t.id==='scenario.forum.member-hide-denied').steps.find(s=>s.id==='step.member.hide');
    if (step.actorRolesByAction !== 'auto' || step.expect.status !== 'denied' || step.expect.worldUnchanged !== true) throw Error('Fixture changed.');
    delete step.actorRolesByAction;
    step.actorRoles = ['role.member'];
    createSpaceRecord(directory,{...space,events:[]});
    const working = workingIdentity(readSpaceRecord(directory).space);
    const post = async (route,body) => {
      const response = await http(base + route,{method:'POST',body,timeoutMs:300000});
      if (response.status >= 300 || response.json?.ok === false) throw Error(`${route}: ${response.status} ${response.text.slice(0,800)}`);
      return response.json;
    };
    const sealed = await post('/requirement-space/releases',{action:'fast-confirm',requestId:'forum.control',workingRevision:working.revision,
      workingHash:working.hash,confirmed:true,includeApplicationEnvironment:false});
    const {input,profile} = readDevelopmentInput(directory);
    record('scripted-control',{baselineId:sealed.baselineId,releaseHash:sealed.releaseHash,explicitRole:step.actorRoles,profile:profile.schema});
    const {runId} = await post('/messages',{text:'Build the confirmed forum contract.',expectedDevelopmentInputHash:input.inputHash});
    const until = Date.now()+600000;
    while (server.store.readRun(projectId,runId).status === 'running' && Date.now()<until) await delay(500);
    const run = server.store.readRun(projectId,runId);
    const view = (await http(base+'/lifecycle')).json;
    if (checkDispatch || bounds) {
      const decisions = view.development.applicationDispatches ?? [];
      const first = decisions.at(-1), latest = decisions[0];
      const checked = attempt=>fs.existsSync(path.join(server.store.runDir(projectId,runId),'harness',`attempt-${attempt}`,'application-verification'));
      record('dispatch-control',{submissions,dispatches:decisions,verificationDirectories:Array.from({length:submissions},(_,i)=>checked(i+1))});
      if (submissions!==attempts || decisions.length!==attempts) throw Error('Unexpected attempt count');
      if (checkDispatch && (first?.attempt!==1 || first.allowed!==false || checked(1) || first.adapter ||
          !first.reasons.some(reason=>reason.code==='APPLICATION_DISPATCH_INPUT' && reason.message.includes('application/public/app.js')))) throw Error('Missing input was not stopped');
      if (mode==='legacy' || includeMismatch) {
        const mismatch=decisions[includeMismatch?1:0];
        const failed=mismatch.adapter?.rows.filter(row=>!row.ok);
        if (mismatch.allowed || checked(mismatch.attempt) || mismatch.reasons[0]?.code!=='APPLICATION_DISPATCH_VALIDATION' ||
            failed?.length!==6 || failed.some(row=>!['padded','astral'].includes(row.sample))) throw Error('Legacy adapter disagreement was not stopped');
      }
      if (mode==='aligned' && (latest.adapter?.passed!==12 || latest.adapter?.uncovered.length || latest.adapter.rows.length!==12)) throw Error('Aligned adapter preflight failed');
      if (mode!=='legacy' && (!latest.allowed || !checked(attempts))) throw Error('Application checks were not started');
    }
    const published = view.development.publication?.published;
    if (mode==='legacy') {
      if (published || view.delivery.confirmed || run.status!=='failed' || view.preview?.revision) throw Error('An incompatible adapter reached publication');
      expectedStop=true;
      record('blocked-before-publication',{runId,status:run.status,published:false,delivered:false});
    } else {
      if (!published?.applicationCertified || published.runId !== runId || !published.applicationDispatch?.sha256 ||
          published.applicationDispatch.sha256!==run.applicationDispatches[0].sha256 || published.applicationDispatch.attempt!==published.attempt)
        throw Error(JSON.stringify({status:run.status,error:run.error,latest:view.development.publication?.latest?.reasons}).slice(0,1200));
      const binding = {projectId,runId,attempt:published.attempt,planHash:published.planHash,revision:published.revision,
        buildHash:published.buildHash,...published.source};
      record('published',{binding,dispatch:published.applicationDispatch,inputs:published.predecessors.length,certified:published.applicationCertified,delivered:view.delivery.confirmed});
      const deployment = await post('/deployment',{expectedInputHash:input.inputHash,expectedRevision:published.revision,expectedBuildHash:published.buildHash});
      if (deployment.status !== 'running' || !deployment.url || deployment.buildHash !== published.buildHash) throw Error('Deployment identity mismatch.');
      const state = JSON.parse(fs.readFileSync(path.join(directory,'deployment-application-state.json')));
      const dataDirectory = state.dataDirectory ?? path.join(directory,'deployment-application-data',profile.profileHash);
      const app = {baseUrl:deployment.url,contract:profile.contract,profile,dataDirectory,
        packageDirectory:path.join(directory,'revisions',published.revision),dbPath:path.join(dataDirectory,profile.contract.database.file)};
      await seedV1Application(app,record);
      const client = createAppClient(app);
      const adapter = createAisepAdapter({getClient:()=>client,dbPath:app.dbPath,roles:{member:{...V1_SEED.member,role:'role.member'},
        moderator:{...V1_SEED.moderator,role:'role.moderator'}}});
      const matches = view.development.requirementEvidence.filter(row=>row.basis.stepId === step.id &&
        row.basis.operationId === step.actionId && row.basis.trajectoryId === 'scenario.forum.member-hide-denied');
      if (matches.length !== 1 || matches[0].binding.runId !== runId || !matches[0].binding.basisHash) throw Error('No unique step binding.');
      const {runForumChecks,memberObservation} = await import('./forum-hide.mjs');
      const result = await runForumChecks({adapter,binding});
      record('external-checks',result);
      if (!result.ok) process.exitCode=1;
      const member = memberObservation(result,matches[0].binding);
      if (member) {
        const inputComparison = bounds ? await bounds.checkLengthBoundaries({mode,app,adapter,binding,
          getTrial:async()=>(await http(base+'/requirement-space/trials')).json,
          postTrial:body=>post('/requirement-space/trials',body)}) : null;
        if (inputComparison) {
          record('text-limits',inputComparison);
          if (inputComparison.total!==24 || Object.values(inputComparison.passed).some(count=>count!==24)) process.exitCode=1;
        }
        const pin = archiveExternalChecks({store:server.store,published,caseHash:result.caseHash,operationId:state.operationId,
          report:result,rows:[member],inputComparison});
        const after = (await http(base+'/lifecycle')).json;
        const displayed = after.development.inputComparison;
        if (inputComparison && (displayed?.reportHash!==pin.sha256 || displayed.caseHash!==inputComparison.caseHash ||
            displayed.rows.length!==24 || ['prototype','generated','application'].some(k=>displayed.passed[k]!==inputComparison.passed[k]))) {
          throw Error('The current Studio comparison disagrees with the recorded samples');
        }
        const linked = after.development.requirementEvidence.find(row=>row.stepId === member.binding.stepId);
        record('studio',{stepId:linked.stepId,review:linked.basis.origin,external:linked.external,
          deliveryConfirmed:after.delivery.confirmed,canOpen:after.permittedActions.openSystem});
        if (linked.external.status !== 'passed' || linked.external.reportHash !== pin.sha256 ||
            after.delivery.confirmed || !after.permittedActions.openSystem) throw Error('Studio evidence projection failed.');
      } else throw Error('No complete member observation.');
    }
    return projectId;
  } finally {
    await server.close();
    const stops = directory && path.join(directory,'deployment-application-stops');
    const confirmed = stops && fs.existsSync(stops) && fs.readdirSync(stops).some(file=>JSON.parse(fs.readFileSync(path.join(stops,file))).terminationConfirmed === true);
    record('closed',{confirmed:Boolean(confirmed),neverDeployed:expectedStop});
    if (!confirmed && !expectedStop) process.exitCode=1;
  }
}

if (compare) {
  // Use three fresh builds. Copying a stopped deployment preserves the publication
  // files, but the original controller's path-bound launch receipts cannot move.
  const {changes,exerciseChange} = await import('./forum-changes.mjs');
  for (const kind of Object.keys(changes)) {
    const projectId = await replay(`Forum · ${kind} change`);
    if (process.exitCode) throw Error('Change baseline failed');
    await exerciseChange({dataRoot,projectId,kind,checkDeployment:true});
  }
} else if (studio) {
  const publishedId = await replay('论坛 · 规格与应用实测');
  if (process.exitCode) throw Error('Studio baseline failed');
  const {exerciseChange} = await import('./forum-changes.mjs');
  const changeId = await replay('论坛 · 增加锁定字段的影响');
  if (process.exitCode) throw Error('Storage baseline failed');
  await exerciseChange({dataRoot,projectId:changeId,kind:'storage',checkDeployment:true});
  const server = await startServer({host:'127.0.0.1',port:0,env:{},loadEnv:false,dataRoot,engine:'v2',canonicalNarrative:true,
    narrativeGate:'advisory',requirementsWorkflow:false,enableTitleGeneration:false,modelClient:null});
  try {
    const http = createHttp(server.baseUrl);
    const created = await http('/api/projects',{method:'POST',body:{title:'论坛 · 未编译长度限制的草稿'}});
    const draftId = created.json.project.id;
    createSpaceRecord(server.store.projectDir(draftId),{...structuredClone(readSpaceRecord(source).space),events:[]});
    const published = (await http('/api/projects/'+publishedId+'/lifecycle')).json;
    const changed = (await http('/api/projects/'+changeId+'/lifecycle')).json;
    if (!published.deployment?.current || !published.permittedActions?.deploy || published.delivery.confirmed ||
        changed.development?.changePlan?.kind!=='storage' || changed.permittedActions?.deploy) throw Error('Studio restart check failed');
    console.log(JSON.stringify({event:'studio-projects',dataRoot,publishedId,changeId,draftId,
      canDeploy:published.permittedActions.deploy,status:published.deployment.status,delivered:published.delivery.confirmed}));
  } finally { await server.close(); }
} else await replay('Forum · isolated publication replay');
