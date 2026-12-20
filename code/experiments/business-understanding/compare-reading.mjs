// Offline scoring never calls a model. Only --live with a fresh output directory reads new replies.
import fs from 'node:fs';
import path from 'node:path';
import {readStudioConfig} from '../../studio-config.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {createModelRouter,loadModelProviders} from '../../agent-v1/server/model-providers.mjs';
import {deriveClaims,bindClaims} from '../../agent-v1/server/requirements/space/hci/business-claims.mjs';
import {compileWorkspace} from '../../agent-v1/server/core/workspace-draft.mjs';
import {compileDraft} from '../../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../../agent-v1/server/requirements/space/materialize.mjs';
import {buildInitialState,candidateSpecification} from '../../agent-v1/server/requirements/space/projectors.mjs';
import {chooseWorkingCandidate} from '../../agent-v1/server/requirements/space/hci/projection.mjs';
import {planTrialPeople} from '../../agent-v1/server/requirements/space/hci/trial-flow.mjs';
import {planBusinessChecks,runBusinessChecks} from '../../agent-v1/server/requirements/space/hci/business-checks.mjs';
// Public development examples. Each pair differs in one behavior. No held-out evaluation data.
const transfer=process.argv.includes('--transfer');
// Policy classification only. These examples do not have a hand-written execution binding.
const fixtures=transfer?[
 ['组员的换班申请需要组长批准，批准前其他组员看不到。','hidden'],
 ['社团成员提交的活动简报，负责人审核期间其他成员也可以读到。','visible'],
 ['所有实验员可以看设备清单。设备使用须导师批准。','open'],
 ['每位员工每月最多预订一次会议室。','open'],
 ['每位社员对每次活动只能报名一次，可以参加不同活动。','open'],
 ['每个志愿者在每轮评选中有一票，下一轮可以继续投。','open'],
 ['建议箱的投稿要经理审核。让标题醒目些。','open'],
 ['同事不能修改待审核的周报。','open'],
 ['各部门提交的采购单，其他部门在审批前只看得到总额，看不到明细。','open'],
 ['每次展览都允许一位观众给不同作品投票，每件作品仅可投一次。','parent'],
 ['本届摄影展无论有多少幅参赛照片，每位观众合计只有一次投票机会。','workspace'],
 ['评委可以多次投票，取消之前的一人一票。','open'],
]:[
 ['学生发的留言要老师审核通过，其他同学才能看到。请把留言做成列表。','hidden'],
 ['学生发布的留言由老师审核前，其他学生可见','visible'],
 ['学生把留言发上去之后，得等老师点头了，同班的其他人才能读到。','hidden'],
 ['老师还在审核的时候，别的学生照样能读到这条学生留言。','visible'],
 ['每位成员在整场评选中总共只能投一票。','workspace'],
 ['每位成员对每件作品只能投一票。','parent'],
 ['这轮投票里，无论有多少件作品，一个人手里就一张票，不能分给两件。','workspace'],
 ['作品可以多选。同一个人不能对同一幅画反复投票。','parent'],
 ['给班级用，老师可以管理留言。','open'],
 ['作品征评，成员可发布作品、参与投票。请把投票数放在标题旁。','open'],
];
const reverse={hidden:'visible',visible:'hidden',parent:'workspace',workspace:'parent'};
const system=`Read only the original Chinese request. Extract the explicitly stated policy. Return JSON {"rule":"hidden|visible|parent|workspace|open","quote":"verbatim contiguous text"}. hidden means peers cannot see the entry before approval, visible means they can. parent means once per voter per work with different works allowed. workspace means one vote per voter across the whole event. open means this is not specified. Do not infer a policy from a feature name or layout. Quote must support the rule. No other output.`;
const dir=path.resolve(process.argv[2]);const file=path.join(dir,'answers.json');const live=process.argv.includes('--live');
const write=(name,x)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(x,null,2)+'\n');
if(live){
 fs.mkdirSync(dir,{recursive:false});write('fixtures.json',fixtures);
 const {env}=readStudioConfig().options;const router=createModelRouter(loadModelProviders(env),{...resolveModelConfig(env),maxRetries:0});
 const answers=[];let seq=0;
 const worker=async()=>{while(seq<fixtures.length){
  const i=seq++,text=fixtures[i][0],start=Date.now();const row={i,text};answers[i]=row;
  try{const reply=await router.chat([{role:'system',content:system},{role:'user',content:text}],[],{reasoningEffort:'high',responseFormat:'json_object',temperature:0,requestTimeoutMs:75000});
    row.usage=reply.usage;const json=JSON.parse(reply.content);row.rule=json.rule;row.quote=json.quote;
  }catch(e){row.error=e.code??e.name;}
  row.ms=Date.now()-start;write('answers.json',answers);console.log(i,row.rule??row.error,row.ms,row.usage?.total_tokens);
 }};
 write('settings.json',{model:router.defaultSelection.model,effort:'high',system});await Promise.all([worker(),worker()]);
}
const answers=JSON.parse(fs.readFileSync(file,'utf8'));
if(transfer){
 const results=fixtures.map(([text,expected],i)=>{
  const a=answers[i];if(a?.text!==text)throw Error('Input changed');
  const actual=a.rule==='open'||(a.quote&&text.includes(a.quote))?a.rule:null;
  return {text,expected,actual,correct:actual===expected,overreach:expected==='open'&&!!reverse[actual]};
 });
 write('scores.json',results);console.table(results);process.exitCode=0;
}else{
function subject(text,kind){
 const pub=['hidden','visible'].includes(kind),roles=pub?['学生','老师']:['成员'];
 const root={name:pub?'留言':'作品',read:roles,fields:[{label:'内容',kind:'text',required:true}],add:{label:'发布',roles:[roles[0]]}};
 if(pub)root.flags=[{label:'已通过',set:'审核通过',roles:['老师']}];
 const child={name:'投票',parent:root.name,read:roles,fields:[],add:{label:'投票',roles},uniquePerAuthor:true,uniqueScope:kind};
 const {draft}=compileWorkspace(text,{title:'测试',summary:text,roles,trackAuthor:true,records:pub?[root]:[root,child]});
 if(kind==='hidden')draft.queries[0].audience={actorFields:['author'],wholeRoles:['role.r2'],whenTrue:'flag1'};
 const {space}=compileDraft(draft),candidate=chooseWorkingCandidate(buildCandidates(space),space);
 const people=planTrialPeople(space,candidate);
 if(!pub)people.participants=[1,2,3].map(number=>({roleId:'role.r1',number}));
 return {space,candidate,roles:candidate.model.roles,...people,...candidateSpecification(candidate),initial:buildInitialState(space,candidate,space.trajectories[0]),record:{revision:0,version:'experiment'}};
}
function run(resolved,claims){
 const cases=planBusinessChecks({claims,bindings:bindClaims({claims,candidate:resolved.candidate})});
 return cases.length?runBusinessChecks({resolved,cases,subjectKey:'experiment'}).status:'unmeasured';
}
const results=fixtures.map(([text,expected],i)=>{
 const answer=answers[i];if(answer?.text!==text)throw Error('Input changed');
 const primary=deriveClaims({messages:[text]}).filter(c=>c.decision==='specified');
 const rule=answer.quote&&text.includes(answer.quote)?answer.rule:null;
 const secondary=!reverse[rule]?[]:[{id:'read',quote:text,decision:'specified',origin:'experiment',...(['hidden','visible'].includes(rule)?
   {kind:rule==='hidden'?'hiddenBefore':'immediate',author:'学生',reviewer:'老师',item:'留言',reviewAction:true}:
   {kind:'duplicate',scope:rule,quote:'投票'})}];
 const type=c=>c.kind==='hiddenBefore'?'hidden':c.kind==='immediate'?'visible':c.scope;
 const local=type(primary[0]??{});const extra=type(secondary[0]??{});
 const combined=local&&extra&&local!==extra?[]:primary.length?primary:secondary;
 const result={text,expected,local:local??null,extra:extra??null};
 if(expected==='open')return {...result,wrongAssumptions:[!!primary.length,!!combined.length]};
 const pair=[subject(text,expected),subject(text,reverse[expected])];
 return {...result,localResults:pair.map(r=>run(r,primary)),assistedResults:pair.map(r=>run(r,combined))};
});
write('scores.json',results);console.log(results.map(r=>[r.localResults,r.assistedResults,r.wrongAssumptions]));
}
