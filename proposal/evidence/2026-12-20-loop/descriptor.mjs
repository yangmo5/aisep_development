// Check the optional linked application *descriptor* only. No application
// build, user confirmation or persistent mutation. Routes are placeholders.
import {load,save,temp} from './common.mjs';import {join} from 'node:path';
import {requireDirectReleaseWork} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {describeLinkedApplication} from '../../../code/agent-v1/server/harness/linked-application.mjs';
const [tag,...sources]=process.argv.slice(2),result=[];
for(const source of sources){
 const r=load(source),projectDir=join(temp,'trials',source,'projects',r.pid),trial=load(source+'-trial'),working=trial.working;
 const {space,candidate}=requireDirectReleaseWork(projectDir,{workingRevision:working.revision,workingHash:working.hash});
 const operations=[...candidate.model.actions.map(a=>({operationId:a.id,method:'POST',path:'/fixture/'+a.id})),...candidate.queryModule.queries.map(q=>({operationId:q.id,method:'GET',path:'/fixture/'+q.id}))];
 const view=describeLinkedApplication({model:candidate.model,queryModule:candidate.queryModule,operations,title:trial.title});
 const data={source,working,mode:'shape-only',generated:false,operations,form:trial.commands.map(c=>[c.name,c.inputs.map(f=>[f.name,f.managed??false])]),view};result.push(data);
 console.log(source,view?'linked':'different path',view?.commands?.map(c=>c.name+': '+c.fields.map(f=>f.name+(f.bound?'(bound)':f.auto?'(auto)':f.reference?'(ref)':f.display?'('+f.display+')':'')).join(' / ')));
}
save(tag,result);
