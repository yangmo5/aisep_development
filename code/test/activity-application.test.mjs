import test from 'node:test';
import assert from 'node:assert/strict';
import {compileActivity} from '../agent-v1/server/core/activity-intake.mjs';
import {compileDraft} from '../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../agent-v1/server/requirements/space/materialize.mjs';
import {describeProcessApplication,processApplicationFiles} from '../agent-v1/server/harness/process-application.mjs';
const pair=(zh,en)=>({zh,en});
const log='每天记录阅读页数，默认12页，目标40页，最近7天合计',alert='每隔45分钟提醒我起身活动';
function activityCase(){
 const draft=compileActivity(log+'。'+alert,{title:pair('阅读计划','Reading'),measure:{quote:'每天记录阅读页数',label:pair('阅读页数','Pages'),unit:pair('页','pages'),kind:'positive',quick:12,goal:40,days:7},reminder:{quote:alert,message:pair('起来活动一下','Move'),minutes:45},excluded:[]});
 const {space}=compileDraft(draft),{model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
 const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
 return {model,queryModule,operations,title:draft.title};
}
test('adopted daily readings, settings and reminders all use the same desktop editor and approved list',async()=>{
 const v=describeProcessApplication(activityCase());assert.equal(v?.activity?.measure.quick,12);assert.equal(v.activity.reminder.minutes,45);
 const files=processApplicationFiles(v),app=files['public/app.js'];assert.match(app,/function createActivityView/);assert.match(app,/function dueAt/);assert.doesNotMatch(app,/requirement-space|from '\.\.\//);
 const {validateOperationInput:check}=await import('data:text/javascript;base64,'+Buffer.from(files['lib/validation.mjs']).toString('base64'));
 const call=date=>check('action.collection.add',{'add.date':date,'add.amount':13});
 assert.ok(call('2028-02-29').ok);assert.equal(call('2027-02-29').ok,false);assert.equal(call('0000-01-01').ok,false);
 assert.equal(check('action.activity.interval',{'interval.minutes':60,'interval.enabled':true}).ok,true);
 assert.equal(check('action.activity.interval',{'interval.minutes':60,'interval.enabled':'true'}).ok,false);
});
test('never attach personal settings to an anonymous or differently scoped list',()=>{
 const c=activityCase();c.queryModule.queries[0].allowedRoles=[];assert.equal(describeProcessApplication(c),null);
 const d=activityCase();d.model.roles.push({id:'role.staff',name:'Staff'});assert.equal(describeProcessApplication(d),null);
 const e=activityCase();e.model.actions.find(a=>a.id==='action.activity.goal').allowedRoles=[];assert.equal(describeProcessApplication(e),null);
});
test('timing and display amounts are reconstructed from the live typed state, including disabled and fractional settings', async()=>{
 const {activityView,activityInput}=await import('../agent-v1/server/harness/activity-application.mjs');
 const p={measure:{precision:2,goal:127,quick:12},reminder:{minutes:11}},s={quick:13,goal:1200,minutes:55,enabled:true,startedAt:1800000000000};
 const v=activityView(p,[{id:'D',amountMinor:243}],s);assert.equal(v.quick,0.13);assert.equal(v.goal,12);assert.equal(v.minutes,55);assert.equal(v.rows[0].amount,2.43);assert.equal(Date.parse(v.startedAt),s.startedAt);
 assert.equal(activityView(p,[],{...s,enabled:false}).startedAt,null);
 assert.deepEqual(activityInput(p,'action.collection.add',{'add.amount':2.43,'add.date':'2026-12-17'}),{'add.amountMinor':243,'add.date':'2026-12-17'});
 assert.throws(()=>activityInput(p,'action.collection.add',{'add.amount':2.435}));
});
