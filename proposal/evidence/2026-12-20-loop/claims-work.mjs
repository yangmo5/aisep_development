import {requireDirectReleaseWork} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {outcomeClaims} from '../../../code/agent-v1/server/requirements/space/hci/outcome-claims.mjs';
import {planLinkedRecords} from '../../../code/agent-v1/server/requirements/space/hci/linked-records.mjs';
import {load,temp} from './common.mjs';import {join} from 'node:path';
for(const source of process.argv.slice(2)){
 const r=load(source),projectDir=join(temp,'trials',source,'projects',r.pid),working=load(source+'-trial').working;
 const {space,candidate}=requireDirectReleaseWork(projectDir,{workingRevision:working.revision,workingHash:working.hash});
 const plans=planLinkedRecords(candidate,space);console.log(source,space.id,JSON.stringify(plans.map(q=>[q.queryId,...q.create.map(l=>l.actionId+' '+l.auto),...q.links.map(l=>l.actionId+'@'+l.inputId)])));
 console.log('claims',JSON.stringify(outcomeClaims(space.sources).map(({kind,id,condition,uncertain,quote,sourceId})=>[kind,condition,!!uncertain,quote,sourceId])).slice(0,930));
 console.log('actions',JSON.stringify(candidate.model.actions.map(a=>[a.id,a.name,a.sourceRefs])).slice(0,460));
}
