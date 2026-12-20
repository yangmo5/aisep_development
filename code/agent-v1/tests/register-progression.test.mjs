import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exercise} from './interaction-exercise.mjs';
import {registerDraft} from '../server/core/register-draft.mjs';
import {validRegister} from '../server/requirements/space/register.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
const base={title:'组装考核',kind:'register',item:'批次',roles:['教练'],create:['教练'],edit:['教练'],move:['教练'],stages:['练习','合格'],layout:'board',history:true,
 fields:[{key:'step',type:'choice',label:'档位',options:['初级','中级','高级']},...['samples','passed','other'].map((key,i)=>({key,label:['抽查数','通过数','旁观数'][i],type:'integer',min:0}))],
 unique:['step'],bounds:[{field:'passed',maxField:'samples'}],calculation:{formula:'passed * 100 / samples',label:'通过率',unit:'%',digits:1},
 signals:[{field:'samples',comparison:'gte',value:5,label:'数量够'},{field:'$result',comparison:'gte',value:80,label:'通过率达到 80%'}]};
const progression={level:'step',total:'samples',success:'passed',min:5,percent:80,excluded:'other'};
const plan={...base,progression};
const row=(i,n,k)=>({id:'s'+i,step:base.fields[0].options[i],samples:n,passed:k,other:10});
const pass=(run,i,ok)=>run('stage',{id:'s'+i,stage:'合格'},ok);
test('ordered pass rules compile to server guards and block jumping or reopening a prerequisite',async t=>{
 const {run,state}=await exercise(t,plan,registerDraft);
 run('create',row(1,9,9),false);run('create',row(0,4,4));pass(run,0,false);run('create',row(1,10,10),false);
 run('edit',row(0,5,3));pass(run,0,false);run('edit',row(0,5,4));pass(run,0,true);
 run('edit',row(0,5,3),false);run('create',row(2,5,5),false);run('create',row(1,5,3));
 run('stage',{id:'s0',stage:'练习'},false);run('create',row(2,1,1),false);pass(run,1,false);
 assert.equal(state().rows[0].stage,'合格');assert.equal(state().rows.length,2);
});
test('attempt buttons apply to the selected row and side counts never enter the percentage',async t=>{
 const {run,state}=await exercise(t,plan,registerDraft);
 run('create',row(0,0,0));const add=(outcome,ok=true)=>run('attempt',{id:'s0',outcome},ok);
 add('unknown',false);add('excluded');for(let i=0;i<4;i++)add('pass');pass(run,0,false);add('fail');pass(run,0,true);add('fail',false);
 assert.deepEqual(state().rows[0],{...row(0,5,4),other:11,stage:'合格',archived:false});assert.equal(state().changes.length,8);
});
test('a threshold cue alone stays advisory, and an explicit progression matches the selected choice, ratio and bounds',()=>{
 const {title,...surface}=plan;assert.ok(validRegister(surface));assert.equal(validRegister({...surface,progression:{...progression,total:'other'}}),false);
 assert.equal(validRegister({...surface,progression:{...progression,percent:90}}),false);
 assert.equal(validRegister({...surface,progression:{...progression,level:'other'}}),false);
 assert.equal(registerDraft('只提示达标情况，由教练决定是否继续。',structuredClone(base)).draft.presentation.surface.progression,undefined);
 const text='每级至少5次且通过率达到80%，达标才能解锁下一级。';const {draft}=registerDraft(text,structuredClone(base));
 assert.ok(draft.presentation.surface.progression);assert.ok(validateDraft(draft,{inputText:text}).valid);
});
test('an old register can adopt a real rule after an explicit change without rebinding past data',async t=>{
 const {run,revise}=await exercise(t,base,registerDraft);run('create',row(0,4,4));
 const next=await revise('每级至少5次且通过率达到80%，达标才能解锁下一级。',{progression});
 assert.equal(next.plan.progression.min,5);pass(run,0,false);run('create',row(1,5,5),false);
});
test('legacy attempts beyond the last earned level survive but remain read-only until unlocked',async t=>{
 const {run,revise,state}=await exercise(t,base,registerDraft);
 run('create',row(0,4,4));run('create',row(1,5,3));run('create',row(2,2,2));const before=state().rows;
 await revise('每级至少5次且通过率达到80%，达标才能解锁下一级。',{progression});
 assert.deepEqual(before,state().rows);run('edit',row(1,5,5),false);run('attempt',{id:'s1',outcome:'pass'},false);pass(run,1,false);
 run('attempt',{id:'s0',outcome:'fail'});pass(run,0,true);run('attempt',{id:'s1',outcome:'pass'});
 assert.equal(state().rows[1].passed,4);run('attempt',{id:'s2',outcome:'pass'},false);
});
test('a historical qualification below threshold cannot be silently retained as valid',async t=>{
 const {run,revise,state}=await exercise(t,base,registerDraft);run('create',row(0,1,1));pass(run,0,true);
 const before=state();await assert.rejects(revise('每级至少5次且通过率达到80%，达标才能解锁下一级。',{progression}),{code:'PROGRESSION_CONFLICT'});
 assert.deepEqual(state(),before);
});
test('a displayed rounded percentage does not authorize a lower exact rate or convert a warning into a gate',async t=>{
 const {run}=await exercise(t,plan,registerDraft);
 run('create',row(0,2501,2000));pass(run,0,false);run('edit',row(0,2500,2000));pass(run,0,true);
 for(const text of ['达标才能解锁下一级，只提示，不限制。','每级至少6次且通过率达到80%，达标才能解锁下一级。','每级至少5次且通过率超过80%，达标才能解锁下一级。']){
  assert.equal(registerDraft(text,base).draft.presentation.surface.progression,undefined);
 }
});
test('release examples independently predict the attempt, its history and the denied state',async t=>{
 const {compileDraft}=await import('../server/requirements/space/drafting/draft-compiler.mjs');
 const {createSpaceRecord}=await import('../server/requirements/space/space-store.mjs');
 const {readReleaseReview}=await import('../server/requirements/space/hci/release-workbench.mjs');
 const {suggestProcessReview}=await import('../server/requirements/space/hci/direct-release-compiler.mjs');
 const {createTempDir,removeTempDir}=await import('./helpers.mjs');
 const dir=createTempDir('release-gate-');t.after(()=>removeTempDir(dir));
 const {draft}=registerDraft('每级至少5次且通过率达到80%，达标才能解锁下一级。',plan);
 createSpaceRecord(dir,compileDraft(draft).space);const {working}=readReleaseReview(dir);
 assert.ok(suggestProcessReview(dir,{workingRevision:working.revision,workingHash:working.hash}).ok);
 const {suggestion}=readReleaseReview(dir);assert.match(JSON.stringify(suggestion.contract.acceptance),/按序解锁/);
});
