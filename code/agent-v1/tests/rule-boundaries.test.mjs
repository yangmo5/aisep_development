import test from 'node:test';
import assert from 'node:assert/strict';
import {compileRuleExpression} from '../server/core/rule-expression.mjs';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {planTrialPeople} from '../server/requirements/space/hci/trial-flow.mjs';

const table={fieldId:'entries',columns:new Map([['points',{}],['owner',{}]])};
const ctx={tables:new Map([['entries',table]])};
test('a filtered sum can project its own row by the short alias without capturing outer bindings',()=>{
 const expr=value=>`every(entries, e => sum(entries, r => r.owner == e.owner, ${value}) > 0)`;
 const expected=compileRuleExpression(expr('v => v.points'),ctx);
 assert.deepEqual(compileRuleExpression(expr('r.points'),ctx),expected);
 assert.throws(()=>compileRuleExpression(expr('unknown.points'),ctx),/Unknown identifier/);
 assert.throws(()=>compileRuleExpression(`sum(entries, r => r.points > 0, r.points) + r.points`,ctx),/Unknown identifier/);
 assert.notDeepEqual(compileRuleExpression(expr('e.points'),ctx),expected);
 assert.throws(()=>compileRuleExpression(expr('r.points'),{...ctx,inputs:new Map([['r',{inputId:'input.r'}]])}),/ambiguous/i);
});

test('the declared 16-step example capacity survives drafting, including all denials, with the legacy limit intact',()=>{
 const steps=Array.from({length:16},(_,i)=>({action:'add',input:{id:'a'+i,points:i},expect:i===0?'denied':'allowed'}));
 const spec={title:'积分',summary:'记录分数',tables:[{key:'entries',label:'积分',fields:[{key:'points',type:'integer',label:'分数'}]}],
 actions:[{key:'add',label:'记录',inputs:[{key:'points',type:'integer',label:'分数'}],checks:[{when:'points > 0',message:'请输入正数'}],effects:[{op:'insert',table:'entries',values:{points:'points'}}]}],examples:[{name:'积分',steps}]};
 const {draft}=compileComposableRules('记录正整数积分',spec);const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
 assert.equal(space.trajectories[0].steps.length,16);assert.equal(space.trajectories[0].steps[0].expect.status,'denied');
 assert.ok(compileDraft({...draft,domain:'other'}).diagnostics.some(d=>d.path==='/scenarios/0/steps'));
 steps.push(steps[0]);assert.throws(()=>compileComposableRules('记录正整数积分',spec),/1-16/);
});

test('individually owned rows used in aggregate outcomes can be tested by five different people',()=>{
 const source={op:'field',id:'entries'}, roles=[{id:'r1'},{id:'r2'}];
 const record={id:'record',allowedRoles:['r1'],effects:[{fieldId:'entries',value:{op:'concat',left:source,right:{op:'list',items:[{op:'record',fields:{by:{op:'actorId'}}}]}}}]};
 const total={id:'total',allowedRoles:['r2'],effects:[{fieldId:'reports',value:{op:'count',collection:{op:'filter',collection:source}}}]};
 const count=actions=>planTrialPeople({id:'space.llm.rules',trajectories:[]},{model:{roles,actions}}).participants.map(p=>p.roleId);
 assert.deepEqual(count([record,total]),['r1','r1','r1','r1','r1','r2']);
 assert.deepEqual(count([record]),['r1','r1','r2']);
});

test('the author of an aggregate source can rehearse beyond the example roster, including a stored sum invariant',()=>{
 const insert={allowedRoles:['a'],effects:[{fieldId:'entries',value:{op:'concat',right:{op:'list',items:[{op:'actorId'}]}}}]};
 const aggregate={op:'sum',collection:{op:'map',collection:{op:'filter',collection:{op:'field',id:'entries'}}}};
 const model={roles:[{id:'a'}],actions:[insert],constraints:[{condition:aggregate}]};
 const participants=()=>planTrialPeople({id:'space.llm.rules',trajectories:[]},{model}).participants;
 assert.deepEqual(participants().map(p=>p.number),[1,2,3,4,5]);
 aggregate.collection.collection.collection.id='other';assert.equal(participants().length,2);
});

import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
test('retiring a record and updating another one in its table applies to the original rows atomically',t=>{
 const spec={title:'合并标签',summary:'保留一个标签，合并计数',tables:[{key:'tags',label:'标签',fields:[{key:'visits',label:'使用次数',type:'integer'}]}],
  actions:[{key:'add',label:'记录',inputs:[{key:'visits',label:'使用次数',type:'integer'}],effects:[{op:'insert',table:'tags',values:{visits:'visits'}}]},
   {key:'merge',label:'合并',inputs:['keep','drop'].map(key=>({key,label:key,ref:'tags',type:'text'})),effects:[
    {op:'update',table:'tags',where:'id == keep',set:{visits:'visits + find(tags, r => r.id == drop).visits'}},
    {op:'delete',table:'tags',where:'id == drop'}]}],
  invariants:[{key:'limit',label:'不超过10次',when:'every(tags, t => t.visits <= 10)'}],examples:[{name:'记录',steps:[{action:'add',input:{id:'a',visits:3},expect:'allowed'}]}]};
 const {draft}=compileComposableRules('合并两个标签，使用次数相加。',spec);const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
 const dir=createTempDir('merge-rows-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 let i=0;const act=(op,values,expect='allowed')=>{const trial=readPrototypeTrial(dir);const out=updatePrototypeTrial(dir,{},{kind:'command',version:trial.version,expectedRevision:trial.revision,requestId:'try.'+(++i),actionId:'action.rules.'+op,input:Object.fromEntries(Object.entries(values).map(([k,v])=>['rules.'+op+'.'+k,v]))});assert.equal(out.last.status,expect);if(expect==='denied')assert.equal(out.worldHash,trial.worldHash);return out};
 for(const [id,visits] of [['a',6],['b',3],['c',5],['z',0]])act('add',{id,visits});
 act('merge',{keep:'z',drop:'z'},'denied');
 act('merge',{keep:'a',drop:'c'},'denied');act('merge',{keep:'b',drop:'b'},'denied');act('merge',{keep:'a',drop:'b'});
 assert.deepEqual(readPrototypeTrial(dir).linkedRecords.tables[0].rows.map(r=>[r.id,r.visits]),[['a',9],['c',5],['z',0]]);
 spec.actions[1].effects.push({op:'delete',table:'tags',where:'id == keep'});
 assert.throws(()=>compileComposableRules('不得删除多条',spec),/multiple deletes/);
});

test('deleting the tail allows the explicit no-successor branch, then deleting a middle row relinks the next',t=>{
 const spec={title:'文档顺序',summary:'添加或移除章节',tables:[{key:'parts',label:'章节',fields:[{key:'previous',label:'前章',type:'text'}]}],
 actions:[{key:'add',label:'新增',inputs:[{key:'previous',label:'前章',type:'text',required:false}],effects:[{op:'insert',table:'parts',values:{previous:'previous'}}]},
 {key:'remove',label:'移除',inputs:[{key:'target',type:'text',label:'章节',ref:'parts'}],effects:[
  {op:'delete',table:'parts',where:'id == target'},
  {op:'update',table:'parts',where:'previous == target || (id == target && !exists(parts, s => s.previous == target))',set:{previous:'if(previous == target, find(parts, p => p.id == target).previous, previous)'}}]}],
 examples:[{name:'保留第一章',steps:[...['a','b','c','d'].map((id,i)=>({action:'add',input:{id,previous:i?'abc'[i-1]:''},expect:'allowed'})),
 {action:'remove',input:{target:'d'},expect:'allowed'},{action:'remove',input:{target:'b'},expect:'allowed'}, {action:'remove',input:{target:'b'},expect:'denied'}]}]};
 const {draft}=compileComposableRules('删除章节后按原顺序保留其余章节。',spec);const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
 const dir=createTempDir('series-rows-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const trial=readPrototypeTrial(dir);assert.equal(trial.flowCheck.status,'passed',JSON.stringify(trial.flowCheck));
});
