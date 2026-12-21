import assert from 'node:assert/strict';
import test from 'node:test';
import { compileDraft, editableDraft } from '../gen/thin.mjs';
import { previewChange, startTrial, version } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { alice, bob, now } from './example.mjs';
import { tempFile, rowHashes } from './database.mjs';

const lead={id:'lead',roles:['lead']}, other={id:'d',roles:['member']};
const actors={alice,bob,other,lead};
const id={type:'ref(work)',required:true};
const setOwner=(roles,guard,owner)=>({roles,input:{id},target:{by:'id',entity:'work'},guard,
  effects:[{op:'update',entity:'work',set:{owner}}],modifies:['work.owner'],ensures:[]});
const withdraw=setOwner(['lead'],true,'row._createdBy');
const text='Each handler may transfer an item. Its author and current handler can read and edit it. A lead can return it.';
function setup() {
  const {contract}=compileDraft({roles:['member','lead'],entities:{
    work:{fields:{owner:{type:'actor',required:true},done:{type:'boolean',default:false}}},
    link:{fields:{parent:id,closed:{type:'boolean',default:false}}},
  },commands:{
    create:{roles:['member'],guard:true,effects:[{op:'insert',entity:'work',set:{owner:'actor.id'}}],
      modifies:['work.owner','work.done'],ensures:[]},
    transfer:{...setOwner(['member'],'row.owner===actor.id','input.recipient'),input:{id,recipient:{type:'actor',required:true}}},
    finish:{roles:['member'],input:{id},target:{by:'id',entity:'work'},guard:'row.owner===actor.id || row._createdBy===actor.id',
      effects:[{op:'update',entity:'work',set:{done:true}}],modifies:['work.done'],ensures:['row.done']},
    attach:{roles:['lead'],input:{parent:id},guard:true,effects:[{op:'insert',entity:'link',set:{parent:'input.parent'}}],
      modifies:['link.parent','link.closed'],ensures:[]},withdraw,
  },queries:{
    visible:{roles:['member','lead'],entity:'work',where:"row.owner===actor.id || row._createdBy===actor.id || actor.hasRole('lead')",fields:['_id','owner','done']},
    links:{roles:['lead'],entity:'link',where:true,fields:['_id','parent','closed']},
  }},{text});
  return {contract,html:'<html><head></head><body></body></html>'};
}

// The user tightens two rules, then reverses only one. The same rows must keep their
// content and their real owners through discard, adoption, a restart and a second preview.
test('handoff: the former handler loses edit access and a related open row blocks only its own recall',t=>{
  const filename=tempFile(t), first=setup();
  {
    using k=openKernel(first.contract,{filename,now});
    for (const n of [1,2]) {
      assert.equal(k.command('create',alice,{}).id,n);
      assert.equal(k.command('transfer',alice,{id:n,recipient:bob.id}).status,'ok');
    }
    assert.equal(k.command('attach',lead,{parent:1}).status,'ok');
    assert.deepEqual(k.caps(alice).commands.find(c=>c.id==='finish').ids,[1,2]);
  }
  startTrial(filename,first);
  const saved=rowHashes(filename);
  const edit=(previous,commands,text)=>({...compileDraft({commands},{previous,text}),html:previous.html});
  const tightened=edit(first,{
    finish:{...editableDraft(first).commands.finish,guard:'row.owner===actor.id'},
    withdraw:{...withdraw,guard:'!rows.link.some(x=>x.parent===row._id && !x.closed)'},
  },'An author who transferred can only read. A lead may recall only items without open links.');
  for (const accept of [false,true]) {
    using preview=previewChange({filename,actors,candidate:tightened,now});
    assert.deepEqual(preview.visibility.flatMap(v=>[...v.added,...v.removed]),[]);
    assert.deepEqual(preview.changes.map(c=>c.id),['finish','withdraw']);
    {
      using k=openKernel(tightened.contract,{filename:preview.filename,now});
      assert.deepEqual(k.query('visible',alice,{}, {id:1}).rows,[{_id:1,owner:bob.id,done:false}]);
      assert.deepEqual(k.query('visible',other).rows,[]);
      assert.deepEqual(k.query('visible',other,{}, {id:1}).rows,[]);
      assert.deepEqual(k.caps(lead).commands.find(c=>c.id==='withdraw').ids,[2]);
      assert.equal(k.command('finish',alice,{id:1}).code,'GUARD');
      assert.equal(k.command('withdraw',lead,{id:1}).code,'GUARD');
      assert.deepEqual(rowHashes(preview.filename),saved);
      assert.equal(k.command('withdraw',lead,{id:2}).status,'ok');
      assert.equal(k.command('finish',bob,{id:1}).status,'ok');
    }
    if (accept) preview.adopt('change'); else preview.discard();
    assert.equal(version(filename).number,accept?2:1);
    assert.deepEqual(rowHashes(filename),saved);
  }
  const v2=version(filename);
  const changed=edit(v2,{withdraw},'A lead can recall any item again.');
  using preview=previewChange({filename,actors,candidate:changed,now});
  assert.deepEqual(preview.changes.map(c=>c.id),['withdraw']);
  preview.adopt('reverse');
  const current=version(filename);
  assert.equal(current.number,3);
  using k=openKernel(current.contract,{filename,now});
  assert.equal(k.command('finish',alice,{id:1}).code,'GUARD');
  assert.equal(k.command('finish',other,{id:1}).code,'TARGET');
  assert.deepEqual(rowHashes(filename),saved);
  assert.equal(k.command('withdraw',lead,{id:1}).status,'ok');
  assert.deepEqual(k.query('visible',bob,{}, {id:1}).rows,[]);
  assert.equal(k.command('finish',alice,{id:1}).status,'ok');
});
