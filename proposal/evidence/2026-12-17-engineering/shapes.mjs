import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {describeProcessApplication} from '../../../code/agent-v1/server/harness/process-application.mjs';
import {planLinkedRecords} from '../../../code/agent-v1/server/requirements/space/hci/linked-records.mjs';
import path from 'node:path';import fs from 'node:fs';import assert from 'node:assert/strict';
const rows=JSON.parse(fs.readFileSync(new URL('baseline.json',import.meta.url))).snapshot;
for(const {project}of rows){
 const {space}=readSpaceRecord(path.resolve('code/data/studio-roles-1216/projects',project));const {model,queryModule}=chooseWorkingCandidate(buildCandidates(space),space);
 const operations=[...model.actions.map(a=>({operationId:a.id,path:'/cmd/'+a.id,method:'POST'})),...queryModule.queries.map(q=>({operationId:q.id,path:'/query/'+q.id,method:'GET'}))];
 const draft=describeProcessApplication({model,queryModule,operations,title:model.title});
 console.log(project,model.id,model.presentation?.surface?.kind,Boolean(draft),model.roles.map(r=>r.id).join(', '));
 if(process.argv.includes(project.slice(-6))){
 console.log('presentation:',Object.keys(model.presentation??{}));for(const o of [...model.actions,...queryModule.queries])console.log(o.id,o.name,o.allowedRoles,o.inputFields.map(f=>f.id).join(','),o.businessKey?.columns?.join(',')??'');
 const links=planLinkedRecords({model,queryModule},{});console.log('valid joins',links.map(p=>[p.id,!!p.actorColumn,!!p.parent,p.related?.length]));
 console.log('surface:',Object.keys(model.presentation?.surface??{}));}
}
