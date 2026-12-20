import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDecisions} from '../ui/studio/build-decisions.js';

const taskPlan={current:true,planning:{methodology:{selected:{id:'iterative_verified_delivery'},matchedSignals:['stateful','roleControlled']}}};
const rows=[{attempt:2,allowed:true,files:[{accepted:true}]},{attempt:1,allowed:false,files:[{accepted:false,path:'application/public/app.js'}]}];
const changePlan={kind:'storage',previous:{revision:'rev_001'},added:['mapping','migration','restart'],retained:['scenarios'],omitted:[],
  fields:{changed:['topic/rows']},impact:{unaffectedTaskIds:['untouched'],invalidatedTaskIds:['changed'],removedTaskIds:[],
    reasons:[{reason:'consumed_artifact_changed',taskId:'changed',predecessorId:'assembly'}]}};

test('Build separates execution permission from certification, with missing inputs and unverifiable attempts visible',()=>{
  const view=buildDecisions({current:true,taskPlan,applicationDispatches:rows},'zh-CN');
  assert.match(view.method,/角色/);
  assert.equal(view.impact,undefined);
  assert.match(view.attempts[0].title,/允许启动/);
  assert.match(view.attempts[0].title,/1\/1/);
  assert.match(view.attempts[1].title,/拦截/);
  assert.match(view.attempts[1].problem,/application\/public\/app.js/);
  const lost=buildDecisions({current:true,taskPlan,applicationDispatches:[{attempt:1,unverified:true}]},'en');
  assert.match(lost.attempts[0].title,/unverified/i);
  assert.equal(lost.attempts[0].checks.length,0);
  assert.equal(buildDecisions({current:true,taskPlan:{...taskPlan,current:false},applicationDispatches:rows},'en'),null);
  assert.equal(buildDecisions({current:false,taskPlan,applicationDispatches:rows},'en'),null);
});

test('Build explains work, field changes and upstream causes without inferring reuse',()=>{
  const view=buildDecisions({current:true,taskPlan,changePlan},'zh-CN');
  assert.match(view.work.join(' '),/迁移/);
  assert.match(view.work.join(' '),/topic\/rows/);
  assert.match(view.impact.changed[0],/assembly/);
  assert.deepEqual(view.impact.stable,['untouched']);
  assert.match(view.caveat,/复用/);
  const unknown=buildDecisions({current:true,taskPlan,changePlan:{kind:'unverified'}},'zh-CN');
  assert.match(unknown.title,/无法核实/);
  assert.equal(unknown.impact,undefined);
});
test('execution receipts localize real timings, reuse and unverifiable history independently of planned nodes',()=>{
 const rows=[{attempt:1,taskId:'verify.application.sqlite',status:'passed',startedAt:'2026-12-18T16:01:00Z',finishedAt:'2026-12-18T16:01:01.250Z',executor:'sqlite',inputsHash:'a'.repeat(64),outputsHash:'b'.repeat(64)},
 {attempt:1,taskId:'application.certificate',status:'passed',reused:true},{attempt:1,taskId:'development.publication',status:'blocked',reason:'MISSING_INPUT'},
 {attempt:2,unverified:true}];
 const view=locale=>buildDecisions({current:true,taskPlan,taskExecutions:rows},locale).executions;
 assert.match(view('zh-CN')[0].title,/独立检查.*1.25/);assert.match(view('zh-CN')[1].title,/复用/);assert.match(view('zh-CN')[2].title,/发布.*阻止/);
 assert.match(view('en')[3].title,/unverified/i);assert.equal(view('en')[0].output,'b'.repeat(64));
 assert.equal(buildDecisions({current:true,taskPlan},'zh-CN').executions.length,0);
});
