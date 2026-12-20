import {load,temp} from './common.mjs';import {join} from 'node:path';
import {requireDirectReleaseWork,buildDirectReleaseScenarios} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
for(const source of process.argv.slice(2)){
 const r=load(source),projectDir=join(temp,'trials',source,'projects',r.pid),working=load(source+'-trial').working;
 const {space,candidate}=requireDirectReleaseWork(projectDir,{workingRevision:working.revision,workingHash:working.hash});
 const queries=candidate.queryModule.queries,acceptanceOf=new Map([...candidate.model.actions,...queries].map(a=>[a.id,'acceptance.direct.'+a.id]));
 const run=trajectory=>buildDirectReleaseScenarios({space,candidate,trajectory,queries,acceptanceOf});
 const base=space.trajectories.flatMap(run);console.log(source,JSON.stringify(queries.map(q=>[q.id,q.allowedRoles,q.permission?.roles,JSON.stringify(q).includes('actorId')])));
 for(const c of base.slice(0,2))console.log(JSON.stringify(c.steps.map(s=>[s.actionId??s.queryId,s.actorId,s.actorRoles,s.expect.status,s.expect.rows?.length])));
}
