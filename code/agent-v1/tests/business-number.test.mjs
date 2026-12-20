import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCollection,compileCollection} from '../server/core/collection-draft.mjs';
import {randomUUID} from 'node:crypto';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

test('a human-entered number is checked on create and on edit without blocking the same row',t=>{
  const text='填写编号和名称。编号唯一，允许修改。';
  const plan=normalizeCollection({title:'作品',record:'作品',fields:['编号','名称'].map(label=>({label,kind:'text',required:true})),edit:true,remove:false,states:[]},text);
  const {space,diagnostics}=compileDraft(compileCollection(text,plan));assert.ok(space,JSON.stringify(diagnostics));
  const dir=createTempDir('numbers-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  function act(number,title,rowId=null){
    const op=rowId?'edit':'add',before=readPrototypeTrial(dir);
    const input=Object.fromEntries(plan.fields.map(({id},i)=>[`${op}.${id}`,i?title:number]));
    if(rowId)input['edit.rowId']=rowId;
    const after=updatePrototypeTrial(dir,{},{version:before.version,expectedRevision:before.revision,roleId:before.roleId,requestId:randomUUID(),kind:'command',actionId:`action.collection.${op}`,input});
    if(after.last.status==='denied')assert.equal(after.worldHash,before.worldHash);
    return after.last.status;
  }
  assert.equal(readPrototypeTrial(dir).businessCheck?.status,'passed');
  assert.equal(act('007','A'),'allowed');assert.equal(act('007','B'),'denied');assert.equal(act('008','B'),'allowed');
  assert.equal(act('007','C',1),'allowed');assert.equal(act('008','D',1),'denied');
});
