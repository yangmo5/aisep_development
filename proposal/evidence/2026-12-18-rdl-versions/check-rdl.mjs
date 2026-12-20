// Exercise the actual local compiler, store, trial, DSL view and chat projection.
// All plans and actors are synthetic. No chat, approval, external service or production data.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileWorkspace} from '../../../code/agent-v1/server/core/workspace-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord,mutateSpaceRecord,readSpaceSnapshot,listSpaceSnapshots} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {readHciDslView} from '../../../code/agent-v1/server/requirements/space/hci/dsl-view.mjs';
import {diffDslViews} from '../../../code/agent-v1/server/requirements/space/hci/dsl-change.mjs';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
import {createTranslator} from '../../../code/agent-v1/ui/shared/i18n.js';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
import {canonicalHash} from '../../../code/agent-v1/server/requirements/identity.mjs';
import {compileWorkspaceExpr,forbidSelfParentExpr,uniquePerAuthorExpr,flagActionConfig} from '../../../code/agent-v1/server/core/workspace-rules.mjs';
import {required} from '../../../code/agent-v1/server/requirements/space/hci/record-target.mjs';

// Design experiment only. The small binding manifest is known independently in these fixtures.
// Compile each known rule shape with the existing compiler, then require an exact mandatory match.
// A missing match is unknown, never evidence for permission. Do not match human captions or notices.
function boundFacts({model},index=1){
 const op='add'+index;
 const vote=model.actions.find(a=>a.id==='action.work.'+op);
 const close=model.actions.find(a=>a.id==='action.work.set0flag1');
 const match=(a,expr)=>{
   const tree=compileWorkspaceExpr(model,a,expr);
   const seen=new Set(required(a.guard).map(node=>canonicalHash(node)));
   return required(tree).every(node=>seen.has(canonicalHash(node)));
 };
 const closeGuard=flagActionConfig({index:0,source:'field.work.rows0',column:{id:'flag1'},on:'action',off:'undo',allowed:close.allowedRoles,ownerOnly:true,initial:false})[0].action.guard.and.at(-1);
 const facts=[];
 if(match(vote,forbidSelfParentExpr(op)))facts.push('self');
 if(match(vote,uniquePerAuthorExpr('field.work.rows'+index,op)))facts.push('duplicate');
 if(match(close,closeGuard))facts.push('closeOthers');
 return facts;
}
const dirs=[];
const text='做个团队建议箱。成员提建议和投票。不能给自己投票，每人对每条建议限投一次，只有发起人能关闭自己的建议。';
const r=['成员'];
const main={name:'建议',read:r,add:{label:'提交建议',roles:r},fields:[{label:'内容',kind:'text',required:true}],flags:[{label:'已关闭',set:'关闭建议',clear:'重新打开',roles:r,ownerOnly:true}]};
const child={name:'投票',parent:'建议',fields:[],read:r,add:{label:'投票',roles:r},forbidSelfParent:true,uniquePerAuthor:true};
const comment={name:'评论',parent:'建议',read:r,add:{label:'发表评论',roles:r},fields:[{label:'评论内容',kind:'text',required:true}]};
function make(records,source=text){
  const plan={title:records[0].name+'管理',summary:source.split('。')[0],roles:r,trackAuthor:true,records};
  const {draft}=compileWorkspace(source,plan);
  const {space}=compileDraft(draft);
  const dir=createTempDir('rdl-versions-');dirs.push(dir);createSpaceRecord(dir,space);
  const trial=readPrototypeTrial(dir);
  const summary=projectUnderstanding(trial,trial.working,createTranslator(null,'zh-CN'));
  const view=readHciDslView(dir);assert.ok(view.available);
  return {dir,trial,summary,view};
}
function execute(dir){
  const perform=body=>{
    const {version,roleId,revision,participant,worldHash}=readPrototypeTrial(dir);
    const next=updatePrototypeTrial(dir,{},{version,roleId,participant,expectedRevision:revision,requestId:randomUUID(),...body});
    if(body.kind==='role')return;
    return {status:next.last.status,unchanged:next.worldHash===worldHash};
  };
  const act=(op,input)=>perform({kind:'command',actionId:'action.work.'+op,input:Object.fromEntries(Object.entries(input).map(([key,val])=>[op+'.'+key,val]))});
  const post=act('add0',{id:'A',f1:'同名建议'});
  const self=act('add1',{id:'vote1',parentId:'A'});
  perform({kind:'role',roleId:'role.r1',participant:2});
  const other=act('add1',{id:'vote2',parentId:'A'});
  const duplicate=act('add1',{id:'vote3',parentId:'A'});
  const closeOthers=act('set0flag1',{id:'A'});
  return {post,self,other,duplicate,closeOthers};
}
// These three expected results were fixed from the quoted requirement before inspecting the plan.
// The oracle does not look at action.guard, generated scenarios or the mutation mask.
const expectations={post:'allowed',self:'denied',other:'allowed',duplicate:'denied',closeOthers:'denied'};
function violations(run){
  return Object.entries(expectations).filter(([key,status])=>run[key].status!==status||run[key].unchanged!==(status==='denied')).map(([key])=>key);
}
function matrix(source,parent,entry){
  const cases=[],plain=new Set(),expectationsSeen=new Set(),events=new Set(),bound=new Set();
  for(let mask=0;mask<8;mask++){
    const keep={forbidSelfParent:!!(mask&1),uniquePerAuthor:!!(mask&2),ownerOnly:!!(mask&4)};
    const plan=make([{...parent,flags:[{...parent.flags[0],ownerOnly:keep.ownerOnly}]},{...entry,forbidSelfParent:keep.forbidSelfParent,uniquePerAuthor:keep.uniquePerAuthor}],source);
    const run=execute(plan.dir),violated=violations(run);
    plain.add(JSON.stringify(plan.summary));expectationsSeen.add(JSON.stringify(violated));
    const guards=plan.view.model.actions.map(a=>[a.id,a.guard]);events.add(JSON.stringify(guards));
    const boundRestrictions=boundFacts(plan.view);
    bound.add(JSON.stringify(boundRestrictions));
    const resultFromIndependentRun=Object.keys(expectations).filter(k=>run[k].status==='denied'&&run[k].unchanged);
    assert.deepEqual(boundRestrictions,resultFromIndependentRun);
    cases.push({keep,flowCheck:plan.trial.flowCheck.status,violated,boundRestrictions});
  }
  return {source,distinctBoundProfiles:bound.size,distinctSummaries:plain.size,distinctGuardSets:events.size,distinctObservedProfiles:expectationsSeen.size,
    selfChecksPassed:cases.filter(c=>c.flowCheck==='passed').length,independentPasses:cases.filter(c=>!c.violated.length).length,cases};
}
try{
 const strict=make([main,child]);
 const loose=make([{...main,flags:[{...main.flags[0],ownerOnly:false}]},{...child,forbidSelfParent:false,uniquePerAuthor:false}]);
 const changed=diffDslViews(strict.view,loose.view);
 const runs={strict:execute(strict.dir),omitted:execute(loose.dir)};
 for(const k of ['self','duplicate','closeOthers']){
   assert.deepEqual(runs.strict[k],{status:'denied',unchanged:true});
   assert.deepEqual(runs.omitted[k],{status:'allowed',unchanged:false});
 }
 const sameSource={source:text,manualPlanMutation:true,strict:strict.summary,omitted:loose.summary,
   sameSummary:JSON.stringify(strict.summary)===JSON.stringify(loose.summary),
   flowChecks:[strict.trial.flowCheck.status,loose.trial.flowCheck.status],
   rules:[strict.trial.businessRules??[],loose.trial.businessRules??[]],
   actionChanges:changed.units.filter(u=>u.kind==='action').map(({id,paths})=>({id,paths})),runs};
 const issue='成员提交建议、评论和投票。不能给自己投票，每人对每条建议限投一次，只有发起人能关闭自己的建议。';
 const left=make([main,child,comment],issue),right=make([main,comment,child],issue);
 const names=v=>v.view.model.actions.filter(x=>x.id.includes('.add')).map(({id,name})=>({id,name}));
 const order={sameInput:true,before:names(left),after:names(right),changes:diffDslViews(left.view,right.view).summary};
 const {dir,view}=strict;
 mutateSpaceRecord(dir,{},s=>{s.presentation.historyColumns=['id'];});
 const format=readHciDslView(dir);
 const layout={historyColumns:[view.presentation.historyColumns,format.presentation.historyColumns],hashChanged:format.working.hash!==view.working.hash,change:format.change.summary};
 // Simulate repeated internal writes without a new semantic decision. Do not equate them to chat turns.
 const history=[];
 for(let n=0;n<=24;n++){
   if(n)mutateSpaceRecord(dir,{},()=>{});
   if([0,23,24].includes(n)){
     const v=readHciDslView(dir);history.push({internalWrites:n,revision:v.working.revision,sameHash:v.working.hash===format.working.hash,priorSnapshotStillPresent:!!readSpaceSnapshot(dir,1),snapshotCount:listSpaceSnapshots(dir).length,previous:v.change.available?v.change.from.revision:v.change.reason});
   }
 }
 const board=matrix(text,main,child);
 const peers=matrix('成员发起作品征评。不得评自己的作品，每人对同一作品只能评价一次，只有作者能结束自己作品的征评。',
 {...main,name:'作品',add:{label:'提交作品',roles:r},flags:[{label:'已结束',set:'结束征评',clear:'恢复征评',roles:r}]},
 {...child,name:'评价',parent:'作品',add:{label:'给出评价',roles:r}});
 const originalClauses=strict.view.ledger.obligations.map(o=>({text:o.text,status:o.status,objectRefs:o.objectRefs??[]}));
 const optional=structuredClone(strict.view);
 const candidate=optional.model.actions.find(a=>a.id==='action.work.add1');
 const save=candidate.guard;
 candidate.guard={op:'any',args:[save,{op:'literal',valueType:{kind:'bool'},value:true}]};
 const bindingChecks={declared:boundFacts(left.view,1),reorderedWithReboundIndex:boundFacts(right.view,2),underOptionalBranch:boundFacts(optional)};
 assert.deepEqual(bindingChecks.declared,bindingChecks.reorderedWithReboundIndex);
 assert.deepEqual(bindingChecks.underOptionalBranch,['closeOthers']);
 const controls={bindingChecks,expectations,scope:'same two-record structure, two vocabularies, exhaustive combinations of three supported switches; no estimate of unfamiliar-domain success',originalClauses,board,peers};
 console.log(JSON.stringify({controls,scope:'synthetic local compiler and trial, hand-written plans, no live model inference',sameSource,order,layout,history},null,2));
}finally{for(const dir of dirs)removeTempDir(dir);}
