import test from 'node:test';
import assert from 'node:assert/strict';
import { verifiedActions } from '../gen/probe-evidence.mjs';

const actor=(id,roles=['writer'])=>({id,roles});
const read=(id,visible,who,query='items',filter={})=>({actor:actor(who),query,input:filter,...(id && {id}),
  expect:{status:'ok',rows:visible.map(n=>({_id:n,name:'private test material'}))}});
const save={actor:actor('a'),command:'update',expect:{status:'ok',id:1}};
const refuse={actor:actor('b'),command:'update',expect:{status:'denied',code:'GUARD',ruleId:'update'}};
function evidence(steps,custom={}) {
  const result={passed:true,steps:steps.map(({expect},i)=>({passed:true,actual:expect,...custom[i]}))};
  return verifiedActions([{steps}],[result]);
}
const query=steps=>evidence(steps).find(r=>r.id==='items');
test('independent action evidence uses the same reader and exact row across a successful transition',()=>{
  const steps=[read(1,[1],'a'),read(1,[],'b'),read(2,[2],'b'),save,read(1,[1],'b'),read(2,[2],'b'),refuse];
  const rows=evidence(steps,{6:{unchanged:true}});
  assert.deepEqual(rows.find(r=>r.group==='commands'),{group:'commands',id:'update',role:'writer',success:1,denied:1,unchanged:1});
  const q=rows.find(r=>r.group==='queries');
  assert.equal(q.visible,4);assert.equal(q.empty,1);
  assert.equal(q.separateReaders,true);assert.equal(q.transition,true);assert.equal(q.control,true);
  assert.doesNotMatch(JSON.stringify(rows),/private test material|"actor"|"rows"|"input"/);
});
test('a denied command needs positive state evidence and unmatched or compound identities do not count',()=>{
  assert.equal(evidence([refuse])[0].unchanged,0);
  assert.equal(evidence([refuse],{0:{unchanged:false}})[0].unchanged,0);
  assert.deepEqual(evidence([{...save,actor:actor('m',['writer','lead'])}]),[]);
  const failed={passed:false,steps:[{actual:refuse.expect,passed:true,unchanged:true}]};
  assert.deepEqual(verifiedActions([{steps:[refuse]}],[failed]),[]);
});
test('different filters, list-only absence, distinct records, identities and shared ids across cases cannot fake coverage',()=>{
  const hidden=read(1,[],'b'), visible=read(1,[1],'b');
  for(const nodes of [[hidden,visible],[hidden,refuse,visible],[hidden,save,read(1,[1],'a')],
    [hidden,save,read(1,[1],'b','items',{x:1})],[hidden,save,read(1,[1],'b','other')],
    [hidden,save,read(2,[2],'b')],[read(undefined,[],'b'),save,visible]]) {
    assert.ok(!query(nodes).transition);
  }
  assert.ok(!query([hidden,save,read(1,[1],'a')]).separateReaders);
  assert.ok(!query([hidden,read(2,[2],'a')]).separateReaders);
  assert.ok(!query([hidden,read(1,[1],'b')]).separateReaders);
  const altered=read(2,[2],'b');altered.expect.rows[0].name='different';
  assert.ok(!query([hidden,read(2,[2],'b'),save,visible,altered]).control);
  assert.ok(!query([hidden,save,visible]).control);
  assert.ok(query([hidden,save,visible]).transition);
  const both=verifiedActions([{steps:[hidden,save]},{steps:[visible]}],[{passed:true,steps:[hidden,save].map(s=>({actual:s.expect}))},
    {passed:true,steps:[{actual:visible.expect}]}]);
  assert.ok(!both[0].transition);
});
