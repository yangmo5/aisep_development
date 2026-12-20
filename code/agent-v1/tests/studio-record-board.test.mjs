import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../server/store.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {createPractice,workflowSpace} from '../../experiments/record-workflow/fixture.mjs';
import {planRecordBoard} from '../server/requirements/space/hci/record-board.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {visibleSelection,previousRow} from '../ui/studio/record-board.js';
import {mutateSpaceRecord} from '../server/requirements/space/space-store.mjs';

function project(t,options){
  const dataRoot=createTempDir('studio-record-board-');
  t.after(()=>removeTempDir(dataRoot));
  const store=new Store({dataRoot});
  const root=store.projectDir(createPractice(store,options));
  const read=()=>readPrototypeTrial(root,{});
  let state=read(),n=0;
  function send(payload){
    const body={requestId:`op-${++n}`,expectedRevision:state.revision,version:state.version,
      working:state.working,...payload};
    return state=updatePrototypeTrial(root,{},body);
  }
  function perform(index,values,expected='allowed'){
    const before=state.worldHash;
    const cmd=state.commands[index];
    send({kind:'command',roleId:state.roleId,actionId:cmd.id,input:Object.fromEntries(cmd.inputs.map(({id},i)=>[id,values[i]]))});
    assert.equal(state.last.status,expected,cmd.name);
    if(expected!=='allowed')assert.equal(state.worldHash,before);
    return state.recordBoard;
  }
  const role=index=>send({kind:'role',roleId:state.roles[index]?.id??null});
  return {root,read,perform,role,send,trial:()=>state,balances:()=>state.recordBoard.related[0].rows.map(r=>r.availableBalance),
    order:(id,count)=>perform(1,[id,'A','B','SKU-01',count])};
}

test('record board joins on the declared projected key, not labels, order or a field suffix',()=>{
  const model=workflowSpace().base.model;
  const plan=()=>planRecordBoard({model,queryModule:{queries:model.queries}});
  const q=model.queries[2];
  q.name='Time off';
  q.projection.fields.ticket=q.projection.fields.transferId;
  delete q.projection.fields.transferId;
  q.businessKey.columns=['ticket'];
  for(const action of model.actions)action.name='Same label';
  assert.equal(plan().idColumn,'ticket');
  assert.deepEqual(plan().links.map(x=>x.inputId),model.actions.slice(2).map(a=>a.inputFields[0].id));
  assert.deepEqual(plan().links.map(x=>x.when),['pending','approved']);
  assert.equal(plan().related[0].id,'query.stock.all');
  q.projection.fields.ticket={op:'literal',value:'test'};
  assert.equal(plan(),null);
  delete q.businessKey;
  assert.equal(plan(),null);
});

test('ambiguous primary queries and optional conditions never auto-bind a record',()=>{
  const model=workflowSpace().base.model;
  const plan=()=>planRecordBoard({model,queryModule:{queries:model.queries}});
  model.queries.push({...model.queries[2],id:'other'});
  assert.equal(plan(),null);
  model.queries.pop();
  for(const action of model.actions.slice(2))action.guard={op:'any',args:[action.guard,{op:'literal',value:true}]};
  assert.equal(plan(),null);
});

test('handoffs query the new role, keep equal requests distinct, and refuse six invalid writes',t=>{
  const p=project(t);
  assert.deepEqual(p.balances(),[300]);
  assert.equal(p.order('TR-099',99).rows[0].transferStatus,'approved');
  assert.equal(p.order('TR-100',100).rows[1].transferStatus,'pending');
  p.perform(3,['TR-100','too early'],'denied');
  const supervisor=p.role(1);
  assert.deepEqual(supervisor.recordBoard.related,[]);
  assert.equal(supervisor.recordBoard.rows.length,2);
  assert.deepEqual(supervisor.inputs,{});
  assert.equal(supervisor.last,null);
  assert.deepEqual(supervisor.history,[]);
  const hidden=p.send({kind:'query',queryId:'query.stock.all',input:{}});
  assert.equal(hidden.last.status,'denied');assert.ok(!hidden.last.rows);
  p.perform(2,['TR-100','reviewed']);
  p.role(0);
  assert.deepEqual(p.balances(),[300]);
  p.perform(3,['TR-100','shipped']);
  assert.deepEqual(p.balances(),[200,100]);
  p.perform(3,['TR-100','again'],'denied');
  p.order('T1',100);p.order('T2',100);
  p.perform(1,['T2','A','B','SKU-01',100],'denied');
  p.perform(2,['T2','wrong role'],'denied');
  p.role(1);p.perform(2,['T2','checked']);p.role(0);
  p.perform(3,['T1','wrong order'],'denied');
  p.perform(3,['T2','correct order']);
  assert.deepEqual(p.balances(),[100,200]);
  p.perform(0,['A','SKU-01',98]);
  p.perform(3,['TR-099','insufficient'],'denied');
  assert.deepEqual(p.balances(),[98,200]);
  const fresh=p.read();
  assert.deepEqual(fresh.recordBoard.rows.map(r=>[r.transferId,r.transferStatus]),
    [['TR-099','approved'],['TR-100','posted'],['T1','pending'],['T2','posted']]);
  assert.deepEqual(fresh.recordBoard,p.trial().recordBoard);
  const none=p.role(-1);
  assert.deepEqual(none.recordBoard,{unavailable:'role'});
  assert.deepEqual(none.inputs,{});
  const reset=p.send({kind:'reset'});
  assert.deepEqual(reset.recordBoard.rows,[]);assert.deepEqual(p.balances(),[300]);
});

test('no implicit stock read and no write from another revision or a stale tab',t=>{
  const p=project(t,{balances:false});
  assert.deepEqual(p.trial().recordBoard.related,[]);
  const before=p.read();
  assert.throws(()=>p.send({kind:'role',roleId:null,working:{...before.working,hash:'0'.repeat(64)}}),{code:'TRIAL_STALE'});
  p.order('A1',20);
  assert.throws(()=>p.send({kind:'role',roleId:null,expectedRevision:before.revision}),{code:'TRIAL_STALE'});
  assert.equal(p.read().recordBoard.rows.length,1);
  assert.equal(p.read().recordBoard.related.length,0);
});

test('a role without row visibility cannot carry an old selection or read stock',t=>{
  const p=project(t);
  p.order('T-1',100);
  mutateSpaceRecord(p.root,{},space=>{
    const q=space.base.model.queries[2];
    q.visibility={op:'literal',valueType:{kind:'bool'},value:false};
  });
  const fresh=p.read();
  const hidden=p.send({kind:'role',roleId:fresh.roles[1].id,version:fresh.version,working:fresh.working,expectedRevision:fresh.revision});
  assert.deepEqual(hidden.recordBoard.rows,[]);
  assert.deepEqual(hidden.recordBoard.related,[]);
});

test('a transition must preserve the selected key and leave every other row unchanged',()=>{
  for(const breakWrite of [
    branch=>{branch.condition.left.fieldId='sku';},
    branch=>{branch.then.fields.transferId.fieldId='sku';},
    branch=>{branch.else=branch.then;},
  ]){
    const model=workflowSpace().base.model;
    breakWrite(model.actions[2].effects[0].value.value);
    assert.equal(planRecordBoard({model,queryModule:{queries:model.queries}}),null);
  }
});

test('duplicate request keys disable the board even if the rows have identical contents',t=>{
  const p=project(t);
  mutateSpaceRecord(p.root,{},space=>{
    const field='field.transferRequest.rows';
    const row=space.trajectories[1].steps[1].expect.state[field][0];
    space.trajectories[0].initial.values[field]=[row,{...row}];
  });
  // The sample's invariant blocks the entire read before the board sees any rows.
  assert.deepEqual(p.read().recordBoard,{unavailable:'blocked'});
  // Even a weaker model without that invariant must never pick an arbitrary row.
  mutateSpaceRecord(p.root,{},space=>{
    const model=space.base.model;
    model.constraints=model.constraints.filter(c=>c.id!=='invariant.transfer.uniqueTransferId');
  });
  assert.deepEqual(p.read().recordBoard,{unavailable:'identity'});
});

test('selection and comparisons require a unique visible key, including each part of a composite key',()=>{
  const row={id:'1',site:'east',amount:10};
  assert.equal(visibleSelection({idColumn:'id',rows:[row,row]},'1'),null);
  assert.equal(visibleSelection({idColumn:'id',rows:[row]},1),null);
  const table={queryId:'stock',keys:['id','site'],rows:[row]};
  const old={...row,amount:20};
  const other={...row,site:'west'};
  assert.equal(previousRow([{...table,rows:[other,old]}],table,row),old);
  assert.equal(previousRow([{...table,rows:[other]}],table,row),null);
  assert.equal(previousRow([{...table,rows:[old,old]}],table,row),undefined);
  assert.equal(previousRow([table],{...table,rows:[row,row]},row),undefined);
  assert.equal(previousRow([{...table,blocked:true}],table,row),undefined);
});

test('record filters search rendered values, retain exact typed IDs and combine status with role work',async()=>{
  const {matchesRecord}=await import('../ui/studio/record-board.js');
  const visible=['ORG-A','B-019','¥199.99','待审核'];
  assert.equal(matchesRecord(visible,'org-a １９９.９９',true,true),true);
  assert.equal(matchesRecord(visible,'B-019',true,false),false);
  assert.equal(matchesRecord(visible,'B-019',false,false),true);
  assert.equal(matchesRecord(visible,'missing',false,true),false);
  assert.equal(matchesRecord(visible,'19999',false,true),false);
});
