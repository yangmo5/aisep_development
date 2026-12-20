import {compileWorkspace} from '../../../code/agent-v1/server/core/workspace-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {publicationRule} from '../../../code/agent-v1/server/core/publication-change.mjs';
import {proposeWorkspaceEvolution} from '../../../code/agent-v1/server/core/workspace-change.mjs';
import {deriveClaims,chooseQuestions} from '../../../code/agent-v1/server/requirements/space/hci/business-claims.mjs';
const workspace={title:'班级留言板',summary:'学生发布留言，老师审核。',roles:['学生','老师'],trackAuthor:true,records:[
 {name:'留言',fields:[{label:'正文',kind:'text',required:true}],read:['学生','老师'],add:{label:'发布留言',roles:['学生']},flags:[{label:'已通过',set:'审核通过',roles:['老师']}]}]};
const base='学生发的留言要老师审核通过，其他同学才能看到。';
const testInputs=[[base],[base,'老师自己也能发。'],[base+'老师自己也能发。'],[base,'学生发的不用审核了，直接可见。'],
 ['请按附件做。',{text:base,kind:'imported'}],['请按附件做，不需要导出。',{text:base,kind:'imported'}],
 [base,'老师自己发的留言直接发布。','学生提交的作品要老师审核通过，其他学生才能看到。'],
 ['给班级用，老师能管理留言。',{id:'source.user.intakeAnswers',text:'老师审核通过后可见'},'老师自己也能发。']];
const extraction=testInputs.map(messages=>{const claims=deriveClaims({messages});return {messages,
 claims:claims.map(({kind,item,quote,origin})=>({kind,item,quote,origin})),questions:chooseQuestions(claims).map(q=>q.text)};});
// Reproduce the first-turn audience assignment in unified-intake.mjs lines 181 to 185.
const {draft}=compileWorkspace(base,workspace);
draft.queries[0].audience={actorFields:['author'],wholeRoles:[draft.roles[1].id],whenTrue:'flag1'};
const {space}=compileDraft(draft);
const changes=['老师自己也能发。\n发出后立即可见','老师自己发的留言直接发布。','老师自己也能发。\n同样要老师审核，允许本人审核'].map(text=>{
 const rule=publicationRule(text,space);
 try{const next=proposeWorkspaceEvolution(space,{text,rule,candidateId:'linked-display-7ca1409a25c69bf1474efec7'});return {text,impact:next.impact};}
 catch(e){return {text,error:e.message,code:e.code,diagnostics:e.diagnostics};}
});
console.log(JSON.stringify({changes,extraction},null,2));
