import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openKernel } from '../runtime/runtime.mjs';
import { previewChange, startTrial } from '../gen/change.mjs';
import { tempFile } from './database.mjs';
import { alice, bob, example, now } from './example.mjs';

const actors = { alice, bob, visitor:{id:'c',roles:['viewer']} };
function setup(t, edit, extern = {}) {
  const filename = tempFile(t), externDir = dirname(filename);
  const contract = example();
  const query = contract.queries[0];
  query.where = true;
  edit(query,contract);
  for (const [id,body] of Object.entries(extern)) writeFileSync(join(externDir,`${id}.mjs`),body);
  {
    using kernel = openKernel(contract,{filename,externDir,now});
    for (const [by,qty] of [[alice,3],[bob,7],[alice,5]]) assert.equal(kernel.command('create',by,{qty}).status,'ok');
  }
  const initial = {contract,extern,html:'<html></html>'};
  startTrial(filename,initial);
  const bytes = readFileSync(filename);
  const candidate = {...structuredClone(initial),externDir};
  return {filename,actors,externDir,now,candidate,
    [Symbol.dispose]() { assert.deepEqual(readFileSync(filename),bytes); } };
}

test('sort and page size change the list but never count as an access grant or loss',t=>{
  using opts = setup(t,q=>{q.limit=1;});
  const q = opts.candidate.contract.queries[0];
  q.order[0].direction='desc';q.limit=2;
  using preview = previewChange(opts);
  assert.ok(preview.visibility.every(v=>!v.added.length && !v.removed.length && !v.unmeasured));
  assert.deepEqual(preview.actionImpact,[]);
  const read = preview.impact.find(i=>i.actor==='alice');
  assert.deepEqual(read.before,[1,2,3]);assert.deepEqual(read.after,[3,2,1]);
  using app = openKernel(opts.candidate.contract,{filename:preview.filename});
  assert.deepEqual(app.query('own',alice).rows.map(r=>r._id),[3,2]);
  assert.equal(app.query('own',alice,{},{id:1}).rows[0]._id,1);
});

test('off-page losses use the same selection and role as a real detail read, including external subsets',t=>{
  using opts=setup(t,q=>{q.limit=1;q.impl={extern:'select'};}, {
    select:`export default ctx => ctx.queries.own.filter(r=>r.qty!==7)`,
  });
  opts.candidate.contract.queries[0].where=['lt',['row','qty'],5];
  using preview=previewChange(opts);
  assert.deepEqual(preview.visibility.map(v=>[v.actor,v.added,v.removed]),[['alice',[],[3]],['bob',[],[3]],['visitor',[],[]]]);
  using app=openKernel(opts.candidate.contract,{filename:preview.filename,externDir:opts.externDir});
  for(const id of [2,3]) assert.deepEqual(app.query('own',alice,{},{id}).rows,[]);
  assert.equal(app.query('own',actors.visitor).code,'ROLE');
});

for (const row of [
  ['a mandatory filter','filter',q=>{q.input=[{id:'n',type:'integer',required:true}];q.where=['gte',['row','qty'],['input','n']];}],
  ['a default filter','filter',q=>{q.input=[{id:'n',type:'integer',default:4}];q.where=['gte',['row','qty'],['input','n']];}],
  ['a keyless projection','projection',q=>{q.fields=['qty'];}],
]) test(`${row[0]} reports an unmeasured scope, never a false loss or an empty success`,t=>{
  const [,reason,change]=row;
  using opts=setup(t,()=>{});
  const q=opts.candidate.contract.queries[0];change(q);
  opts.candidate.contract.queries.push({...q,id:'more',where:['lt',['row','qty'],4],input:[],fields:['_id']});
  using preview=previewChange(opts);
  for(const actor of ['alice','bob']) {
    const v=preview.visibility.find(v=>v.actor===actor);
    assert.deepEqual(v,{actor,entity:'item',added:[],removed:[],unmeasured:reason});
    const read=preview.impact.find(v=>v.actor===actor && v.query==='own');
    assert.deepEqual(read,{actor,entity:'item',query:'own',unmeasured:reason});
  }
  assert.deepEqual(preview.visibility.find(v=>v.actor==='visitor'),{actor:'visitor',entity:'item',added:[],removed:[]});
  using app=openKernel(opts.candidate.contract,{filename:preview.filename});
  assert.equal(app.readableIds,undefined);
  if(q.input?.some(f=>f.required)) assert.equal(app.query('own',alice).code,'TYPE');
  assert.deepEqual(app.query('own',alice,reason==='filter'?{n:4}:{}).rows.map(r=>r.qty),reason==='filter'?[7,5]:[3,7,5]);
});

test('removing a mandatory filter cannot imply that all previously untested rows became visible',t=>{
  using opts=setup(t,q=>{q.input=[{id:'n',type:'integer',required:true}];q.where=['gt',['row','qty'],['input','n']];});
  const q=opts.candidate.contract.queries[0];q.input=[];q.where=true;
  using preview=previewChange(opts);
  assert.equal(preview.visibility[0].unmeasured,'filter');assert.deepEqual(preview.visibility[0].added,[]);
});
