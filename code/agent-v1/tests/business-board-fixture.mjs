// Public, synthetic example only. This helper never opens a user workspace.
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
const members=['成员'];
function initial(children=[]){
 const records=[{name:'留言',read:members,add:{label:'发布留言',roles:members},fields:[{label:'内容',kind:'text',required:true}]},...children.map(name=>({name,parent:'留言',read:members,add:{label:name,roles:members},fields:[{label:'正文',kind:'text',required:true}]}))];
 return compileDraft(compileWorkspace('我想做一个轻量的留言板软件。',{title:'留言板',summary:'发布留言',roles:members,records,trackAuthor:true}).draft).space;
}
const review='学生发的留言要老师审核通过，其他同学才能看到。';
async function propose(dir,text,requestId){
 const {revision,hash}=readPrototypeTrial(dir).working,working={revision,hash};const cfg={projectId:'fixture'};
 const preview=await changeLinkedDisplay(dir,{mode:'preview',working,text},cfg);
 return ()=>changeLinkedDisplay(dir,{mode:'adopt',working,text,requestId,receipt:preview.receipt},cfg);
}
import {actDirectReleaseConfirm} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {readReleasedRequirements} from '../server/requirements/space/hci/release-workbench.mjs';
import {readDevelopmentInput} from '../server/engine2/requirements-package-adapter.mjs';
import {buildApplicationScaffold} from '../server/harness/application-scaffold-seeder.mjs';
async function release(dir){
 const {revision,hash}=readPrototypeTrial(dir).working;
 const result=await actDirectReleaseConfirm(dir,{action:'fast-confirm',requestId:'fixture.unit.'+revision,workingRevision:revision,workingHash:hash,confirmed:true,includeApplicationEnvironment:true});
 const {input,sha256}=readDevelopmentInput(dir);
 const bundle=readReleasedRequirements(dir,result.baselineId);
 const specification=bundle.packageV4.specification;
 const scaffold=buildApplicationScaffold({profile:input.applicationProfile,specification,developmentInput:input});
 return {input,sha256,scaffold,bundle};
}
export async function boardDraft(dir,{version=3}={}){
 createSpaceRecord(dir,initial(['回复']));
 await(await propose(dir,review,'apply.a'))();
 if(version===3)await allowTeacher(dir);
}
export async function boardFixture(dir,options){
 await boardDraft(dir,options);
 return release(dir);
}
export async function allowTeacher(dir){await(await propose(dir,'老师自己发的留言直接发布。','apply.b'))();}
