// Only called on a newly created, isolated project. The synthetic change stops at task preparation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startServer} from '../../agent-v1/server/index.mjs';
import {WorkspaceService} from '../../agent-v1/server/engine2/workspace.mjs';
import {prepareHarnessTask} from '../../agent-v1/server/harness/task-package.mjs';
import {verifyCurrentPublication} from '../../agent-v1/server/core/publication-record.mjs';
import {readSpaceRecord,mutateSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';

export const changes={
  display(space) {space.title='Tier 0 · Community Forum';},
  behavior(space) {
    const guard=space.base.model.actions.find(action=>action.id==='action.topic.create').guard;
    const upper=guard.args.find(expr=>expr.left?.op==='textLength' && expr.left.arg.id==='create.title');
    assert.equal(upper.right.value,100);
    upper.right.value=90;
  },
  storage(space) {
    const {entities,actions}=space.base.model;
    const field=entities.find(item=>item.id==='entity.topic').fields.find(item=>item.id==='field.topic.rows');
    const list=actions.find(item=>item.id==='action.topic.create').effects[0].value.right;
    for (const record of [field.valueType.elementType,list.elementType,list.items[0].valueType]) {
      assert.equal(record.kind,'record');
      record.fields.push({id:'locked',valueType:{kind:'bool'},nullable:false,nonEmpty:false});
    }
    list.items[0].fields.locked={op:'literal',valueType:{kind:'bool'},value:false};
    for (const scenario of space.trajectories) {
      for (const values of [scenario.initial?.values,...scenario.steps.map(step=>step.expect?.state)]) {
        for (const row of values?.['field.topic.rows']??[]) row.locked=false;
      }
    }
  }
};

export async function exerciseChange({dataRoot,projectId,kind,checkDeployment=false}) {
  const mutate=changes[kind];
  assert.equal(typeof mutate,'function');
  const directory=path.join(dataRoot,'projects',projectId);
  const server=await startServer({host:'127.0.0.1',port:0,env:{},loadEnv:false,dataRoot,engine:'v2',canonicalNarrative:true,
    narrativeGate:'advisory',requirementsWorkflow:false,enableTitleGeneration:false,modelClient:null});
  try {
    const request=async (route,body)=>{
      const response=await fetch(`${server.baseUrl}/api/projects/${projectId}${route}`,body?{method:'POST',
        headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
      const json=await response.json();
      if (!response.ok || json.ok===false) throw Error(`${route} ${response.status} ${JSON.stringify(json).slice(0,1000)}`);
      return json;
    };
    const before=await request('/lifecycle');
    if (checkDeployment) {
      assert.equal(before.deployment.current,true);
      assert.equal(before.permittedActions.deploy,true);
    }
    const published=before.development.publication.published;
    assert.ok(published?.applicationCertified);
    const {store}=server;
    const verify=()=>verifyCurrentPublication({store,project:store.readProject(projectId)});
    assert.equal(verify(),true);
    if (published.applicationDispatch) {
      const file=path.join(store.runDir(projectId,published.runId),'harness',`attempt-${published.attempt}`,'application-dispatch.json');
      const original=fs.readFileSync(file);
      try {
        fs.appendFileSync(file,' ');
        assert.equal(verify(),false);
      } finally { fs.writeFileSync(file,original); }
      assert.equal(verify(),true);
    }
    const {revision}=readSpaceRecord(directory);
    const {space}=mutateSpaceRecord(directory,{expectedRevision:revision},mutate);
    const working=workingIdentity(space);
    const sealed=await request('/requirement-space/releases',{action:'fast-confirm',requestId:`forum.control.${kind}`,
      workingRevision:working.revision,workingHash:working.hash,confirmed:true,includeApplicationEnvironment:false});
    const after=await request('/lifecycle');
    const {changePlan,applicationDispatches,publication,taskPlan}=after.development;
    assert.equal(changePlan?.kind,kind);
    assert.equal(changePlan.previous.runId,before.development.publication.published.runId);
    assert.equal(changePlan.impact.executionAuthorized,false);
    assert.equal(changePlan.added.includes('migration'),kind==='storage');
    assert.equal(applicationDispatches.length,0);
    assert.equal(publication.published,null);
    assert.equal(after.delivery.confirmed,false);
    // Stage a real protected task, without executing or importing anything.
    const run=store.createRun(projectId,{prompt:'Inspect planned work only.',model:'offline-fixture'});
    try {
      const task=prepareHarnessTask({store,projectId,runId:run.id,workspace:new WorkspaceService({store})});
      const attached=JSON.parse(fs.readFileSync(path.join(task.contextDir,'change-plan.json')));
      assert.deepEqual(attached,changePlan);
      assert.ok(task.prompt.includes(attached.instructions));
    } finally {
      store.updateRun(projectId,run.id,{status:'cancelled',endedAt:new Date().toISOString()});
    }
    const prior=store.readRun(projectId,published.runId);
    let lost;
    try {
      store.updateRun(projectId,prior.id,{publishedDecision:{...prior.publishedDecision,sha256:'0'.repeat(64)}});
      lost=(await request('/lifecycle')).development.changePlan;
      assert.equal(lost.kind,'unverified');
      assert.equal(lost.impact,undefined);
    } finally { store.updateRun(projectId,prior.id,{publishedDecision:prior.publishedDecision}); }
    assert.deepEqual((await request('/lifecycle')).development.changePlan,changePlan);
    console.log(JSON.stringify({event:'change-plan',dataRoot,projectId,kind,baseDeployment:before.deployment?.status,revision:working.revision,hash:working.hash,
      releaseHash:sealed.releaseHash,method:taskPlan.planning.methodology.selected.id,changePlan,taskMatches:true,
      changedDispatchInvalidatesPublication:Boolean(published.applicationDispatch),brokenPublication:lost.kind,
      priorDispatches:applicationDispatches.length,confirmed:after.delivery.confirmed,published:publication.published}));
  } finally {await server.close();}
}
