import {compileWorkspace} from '../../../code/agent-v1/server/core/workspace-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {deriveClaims,bindClaims} from '../../../code/agent-v1/server/requirements/space/hci/business-claims.mjs';
import {createSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
const examples=[
 ['作品征评，选手提交作品，评委给作品评分，每位评委对每件作品只能评分一次。',['选手','评委'],['选手'],['评委'],'作品','评分'],
 ['建议箱，学生和老师都可以提交建议和投票，每人对每条建议限投一次，不能给自己投票。',['学生','老师'],['学生','老师'],['学生','老师'],'建议','投票'],
 ['建议箱，成员可以提交建议和投票，每人对每条建议限投一次，不能给自己投票。',['成员'],['成员'],['成员'],'建议','投票'],
];
const results=[];
for(const [text,roles,writers,reactors,name,verb] of examples){
 const dir=createTempDir('review-actors-');
 try{
  const {draft}=compileWorkspace(text,{title:name,summary:text,roles,trackAuthor:true,records:[
   {name,read:roles,add:{label:'提交'+name,roles:writers},fields:[{label:'内容',kind:'text',required:true}]},
   {name:verb,parent:name,read:roles,fields:[],add:{label:verb,roles:reactors},forbidSelfParent:verb==='投票',uniquePerAuthor:true}]});
  const {space}=compileDraft(draft);createSpaceRecord(dir,space);const trial=readPrototypeTrial(dir);
  const claims=deriveClaims({messages:[text]});const bindings=bindClaims({claims,candidate:space.base});
  results.push({text,writers,reactors,bindings,checks:trial.businessCheck?.checks.map(({path,status,reason})=>({path,status,reason}))??null});
 }catch(e){results.push({text,error:e.message});}finally{removeTempDir(dir);}
}
console.log(JSON.stringify(results,null,2));
