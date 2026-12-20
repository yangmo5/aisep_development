import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../server/store.mjs';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {createPractice,workflowSpace} from '../../experiments/record-workflow/fixture.mjs';
import {readSpaceRecord,spaceDir} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {approvalBinding} from '../server/requirements/space/hci/record-board.mjs';
import {postRequirementsConversation} from '../server/requirements/space/hci/conversation.mjs';
import {resolveFeedbackScope,feedbackScopeReference} from '../server/requirements/space/hci/feedback-scope.mjs';
import {approvalChange} from '../server/core/approval-change.mjs';
import {parseApprovalRequest} from '../ui/shared/approval-request.js';

test('only one inclusive, explicit quantity request enters the local review',()=>{
  for(const request of ['把需主管审批的起点从 100 件改到 50 件','从 100 件改为 50 件及以上需审批','100件太多了，改成50件就需要审批。',
    'Change the approval threshold from 100 units to 50 units.'])
    assert.deepEqual(parseApprovalRequest(request),{request,previous:100,threshold:50});
  for(const request of ['满50件需审批','把审批门槛改成 50 件','设为 50 件起需要审批','Set the approval threshold to 50 units'])
    assert.deepEqual(parseApprovalRequest(request),{request,threshold:50});
  for(const text of ['超过50件需审批','50件不需要审批','改成50件','50元需要审批','审批门槛改成50件，库存改为500',
    '审批门槛改成0件','100件50件需审批','审批门槛改为5 0件','审批门槛改成50.5件','审批门槛改为50件或100件','approval over 50 units','审批门槛改为50件，旧单重审'])assert.equal(parseApprovalRequest(text),null,text);
});

test('native binding requires the declared unit, exact input, unique plan and matching approval transition',()=>{
  const space=workflowSpace(),model=space.base.model;
  const read=()=>approvalBinding(space,{model,queryModule:{queries:model.queries}});
  const binding=space.presentation.approvalThreshold;
  const test=read().submit.effects[0].value.right.items[0].fields.transferStatus;
  test.condition.right.value=67;
  assert.equal(read().rule.threshold,67);
  test.condition.operator='gt';assert.equal(read(),null);test.condition.operator='gte';
  test.then.value='review';assert.equal(read(),null);test.then.value='pending';
  binding.unit='dollar';assert.equal(read(),null);binding.unit='piece';
  model.queries.push({...model.queries[2],id:'another'});assert.equal(read(),null);model.queries.pop();
  delete space.presentation.approvalThreshold;assert.equal(read(),null);
});

function practice(t){
  const dataRoot=createTempDir('studio-approval-');t.after(()=>removeTempDir(dataRoot));
  const store=new Store({dataRoot}),root=store.projectDir(createPractice(store));
  const read=()=>readPrototypeTrial(root,{}),space=()=>readSpaceRecord(root).space;
  let seq=0;
  const send=(slot,values,expected='allowed')=>{
    const trial=read(),command=trial.commands[slot];
    const payload=typeof slot==='string'?{kind:'role',roleId:trial.roles[Number(slot)]?.id??null}:
      {kind:'command',roleId:trial.roleId,actionId:command.id,input:Object.fromEntries(command.inputs.map((f,i)=>[f.id,values[i]]))};
    const result=updatePrototypeTrial(root,{},{...payload,working:trial.working,version:trial.version,expectedRevision:trial.revision,requestId:`check.${++seq}`});
    if(payload.kind==='command')assert.equal(result.last.status,expected);
    if(expected==='denied')assert.equal(result.worldHash,trial.worldHash);
    return result;
  };
  const {hash,revision}=read().working;
  return {root,space,read,send,order:(key,n)=>send(1,[key,'A','B','SKU-01',n]),
    preview:{mode:'preview',working:{revision,hash},selection:parseApprovalRequest('从 100 件改为 50 件及以上需审批')}};
}

test('an adoption attempt cannot create its own missing preview',t=>{
  const {root,preview,space}=practice(t);
  const {working,selection}=preview;
  const candidateId='approval-'+canonicalHash({selection,working}).slice(0,24);
  const receipt={candidateId,proposalHash:'0'.repeat(64),reviewedChanges:['change.approval.threshold']};
  assert.throws(()=>approvalChange(root,{...preview,mode:'adopt',receipt,requestId:'no.preview'}),{code:'EVOLUTION_CANDIDATE_INVALID'});
  assert.equal(existsSync(join(spaceDir(root),'evolution-candidates','structural',candidateId+'.json')),false);
  assert.equal(space().revision,1);
});

test('paired replay, cancellation, rejection of stale or edited receipts, adoption and new-role retest',t=>{
  const {root,space,read,send,order,preview}=practice(t);
  order('A99',99);order('B100',100);
  const before=read(),original=space();
  assert.throws(()=>approvalChange(root,{...preview,selection:{...preview.selection,threshold:35}}),{code:'APPROVAL_UNAVAILABLE'});
  assert.throws(()=>approvalChange(root,{...preview,selection:parseApprovalRequest('从 80 件改为 50 件及以上需审批')}),{code:'APPROVAL_BASE_MISMATCH'});
  const {receipt,checks}=approvalChange(root,preview);
  assert.deepEqual(checks.map(c=>[c.quantity,c.before,c.after]),[[49,'approved','approved'],[50,'approved','pending'],[99,'approved','pending'],[100,'pending','pending']]);
  assert.deepEqual(read(),before);assert.deepEqual(space(),original);
  const apply={...preview,mode:'adopt',receipt,requestId:'change.test'};
  assert.throws(()=>approvalChange(root,{...apply,receipt:{...receipt,reviewedChanges:[]}}),{code:'EVOLUTION_CANDIDATE_INVALID'});
  assert.deepEqual(space(),original);
  assert.equal(approvalChange(root,apply).revision,2);
  assert.equal(approvalChange(root,apply).replayed,true);
  assert.throws(()=>approvalChange(root,{...apply,requestId:'new.request'}),{code:'EVOLUTION_WORK_STALE'});
  const current=read(),after=space();
  assert.equal(current.worldHash,before.worldHash);assert.deepEqual(current.recordBoard.rows,before.recordBoard.rows);
  assert.deepEqual(current.history,before.history);assert.equal(current.last,null);
  assert.deepEqual(after.sources.slice(0,original.sources.length),original.sources);
  assert.equal(after.sources.at(-2).text,preview.selection.request);
  assert.equal(after.sourceLedger.obligations.at(-1).status,'pending_review');
  assert.deepEqual(after.base.model.actions.slice(2),original.base.model.actions.slice(2));
  assert.equal(current.recordBoard.approval.threshold,50);
  assert.equal(order('C49',49).recordBoard.rows.at(-1).transferStatus,'approved');
  assert.equal(order('D50',50).recordBoard.rows.at(-1).transferStatus,'pending');
  send(2,['D50','wrong role'],'denied');send(3,['D50','too early'],'denied');
  send('1');assert.equal(read().recordBoard.related.length,0);
  send(2,['D50','checked']);send('0');send(3,['D50','received']);
  assert.deepEqual(read().recordBoard.related[0].rows.map(row=>row.availableBalance),[250,50]);
  assert.deepEqual(read().recordBoard.origins.map(e=>e.revision),[1,1,2,2]);
  assert.deepEqual(read().recordBoard.rows.map(row=>row.transferStatus),['approved','pending','approved','posted']);
});


test('the selected quote reaches the scoped feedback packet and survives clarification without becoming source text',async t=>{
  const {root,space,read,order}=practice(t);
  const {working,recordBoard:board}=order('T-99',99);
  const projectId='practice';
  const reference={objectId:board.queryId,objectKind:'query',quote:'调拨单 · T-99 · 99 件 · 已批准',
    workingRevision:working.revision,workingHash:working.hash,projectId};
  const text='Show more information on this request.';
  let captured=null;
  const result=await postRequirementsConversation(root,{requestId:'turn.context',text,reference},{projectId,requirementsWorkflow:{
    async prepareFeedback(packet){captured=packet;return {receipt:{ok:true},questions:[{
      id:'info',text:'Which information should appear?',required:true,options:[
        {id:'actor',label:'Reviewer',text:'Show who approved.'},{id:'time',label:'Time',text:'Show when it was approved.'}]}]};}
  }});
  assert.equal(result.status,'clarification');assert.equal(captured.text,text);
  assert.equal(captured.scope.workset.target.contextQuote,reference.quote);
  const frozen=feedbackScopeReference(captured.scope,projectId);
  const again=resolveFeedbackScope(space(),{projectId,reference:frozen,text});
  assert.deepEqual(again.workset,captured.scope.workset);
  assert.equal(resolveFeedbackScope(space(),{projectId,reference:{...reference,workingRevision:2},text}).clarification.code,'FEEDBACK_REFERENCE_STALE');
  assert.deepEqual(read().working,working);
});
