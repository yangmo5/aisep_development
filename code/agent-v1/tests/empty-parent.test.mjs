import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord, readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial, updatePrototypeTrial, readPrototypeDetail} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir, removeTempDir} from './helpers.mjs';

function runTrial(dir, body, target = {}) {
  const trial = readPrototypeTrial(dir, target);
  return updatePrototypeTrial(dir, target, {
    version: trial.version,
    expectedRevision: trial.revision,
    roleId: trial.roleId,
    ...(trial.participants?.length ? {participant: trial.participant} : {}),
    requestId: randomUUID(),
    ...body,
  });
}

function switchParticipant(dir, roleId, participant, target = {}) {
  return runTrial(dir, {kind: 'role', roleId, participant}, target);
}

function runCommand(dir, op, values, target = {}) {
  const actionId = op.startsWith('action.') ? op : `action.work.${op}`;
  const short = actionId.split('.').at(-1);
  return runTrial(dir, {
    kind: 'command',
    actionId,
    input: Object.fromEntries(Object.entries(values).map(([k, v]) => [k.includes('.') ? k : `${short}.${k}`, v])),
  }, target);
}

import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {describeWorkspaceApplication} from '../server/harness/workspace-application.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
const role=['使用者'],field=label=>({label,kind:'text',required:true});
const record=(name,fields,parent)=>({name,fields,read:role,add:{label:'新建'+name,roles:role},...(parent?{parent}:{})});
const plan={title:'物品清单',roles:role,summary:'按箱管理物品',records:[record('箱子',[field('箱名')]),record('物品',[field('品名')],'箱子')],removeWhenEmpty:true};
const text='把物品按箱子归档，箱子里还有物品时不能删除箱子。';
function setup(t,config=plan,request=text){
 const {draft}=compileWorkspace(request,config),check=validateDraft(draft,{inputText:request});assert.ok(check.valid,JSON.stringify(check.diagnostics?.slice(0,2)));
 const {space}=compileDraft(draft),gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});assert.ok(gate.ok,JSON.stringify(gate.diagnostics?.slice(0,2)));
 const dir=createTempDir('guarded-removal-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=()=>readPrototypeTrial(dir),run=(op,values,status='allowed')=>{const before=read();const result=runCommand(dir,op,values);assert.equal(result.last.status,status);if(status==='denied')assert.equal(result.worldHash,before.worldHash);return result;};
 const children=id=>{const {revision,version}=read();return readPrototypeDetail(dir,{},{table:'query.work.q0',key:JSON.stringify(id),revision:String(revision),version}).related;};
 return {read,run,children,space};
}
test('delete only the selected empty parent, keep the same-name parent with its child and refuse stale inserts',t=>{
 const {read,run,children}=setup(t);const table=()=>read().linkedRecords.tables[0];
 for(const id of ['red','blue'])run('add0',{id,f1:'周转箱'});
 assert.ok(table().links.some(l=>l.actionId==='action.work.remove0'&&l.emptyOnly));
 run('add1',{id:'object',f1:'多用表',parentId:'red'});const denied=run('remove0',{id:'red'},'denied');assert.match(denied.last.notices.join(),/物品/);
 run('remove0',{id:'blue'});assert.deepEqual(table().rows.map(r=>r.id),['red']);assert.equal(children('red')[0].rows[0].f1,'多用表');
 run('remove0',{id:'blue'},'denied');run('add1',{id:'orphan',f1:'电池',parentId:'blue'},'denied');
});
test('the last child table also prevents removal',t=>{
 const {run}=setup(t,{...plan,records:[...plan.records,record('附件卡',[field('名称')],'箱子')]},'按箱子放物品和附件卡，只能删除空箱子。');run('add0',{id:'a',f1:'箱子'});run('add2',{id:'b',f1:'标牌',parentId:'a'});run('remove0',{id:'a'},'denied');
});
test('refuse invented, conflicting, and unrestricted deletion policies',()=>{
 for(const copy of ['按箱子登记物品。','删除箱子时一起删除所有物品。','只能由保管员删除空箱子。'])assert.throws(()=>compileWorkspace(copy,plan));
 assert.throws(()=>compileWorkspace(text,{...plan,removeWhenEmpty:false}));
});
test('portable workspace can bind a scoped deletion but not a different write',t=>{
 const {space}=setup(t);const {model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
 const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
 const view=()=>describeWorkspaceApplication({model,queryModule,operations,title:'箱子'});assert.ok(view()?.commands.some(c=>c.removal));
 const op=model.actions.find(a=>a.id==='action.work.remove0');op.effects[0].value.predicate={op:'literal',value:true};assert.equal(view(),null);
});

test('do not conflate an attribute or a child rule with parent emptiness',()=>{
 for(const request of ['按箱子登记物品，有损坏的箱子不能删。','按箱子登记物品，包含图片的物品不能删。','按箱子登记物品，有未归还的物品时不能删除箱子。','批量删除空箱子。','按箱子登记，只能删除空箱子，连同物品一起删除。'])assert.throws(()=>compileWorkspace(request,plan),request);
 const extra={...plan,records:[...plan.records,record('附件卡',[field('名称')],'箱子')]};assert.throws(()=>compileWorkspace(text,extra));
});
test('pure emptiness in Chinese and English is grounded in the parent name',()=>{
 const english={...plan,records:[record('shelf',[field('name')]),record('book',[field('title')],'shelf')]};
 assert.ok(compileWorkspace('A bookshelf of books. Only delete empty shelves.',english).draft.actions.some(a=>a.id==='action.work.remove0'));
 assert.ok(compileWorkspace('每个物品归一个箱子，箱子不为空时不能删。',plan).draft.actions.some(a=>a.id==='action.work.remove0'));
});
