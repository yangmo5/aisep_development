import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { startTrial, version } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { createPreviewFiles, netPreview } from '../../server/core/kernel-preview.mjs';
import { probeRoleMigration } from '../../server/core/kernel-role-migration.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const identities = spec => Object.fromEntries(spec.contract.roles.flatMap(role => [1,2].map(i => {
  const id = `${role}-${i}`;
  return [id,{id,roles:[role]}];
})));
const secret = 'PRIVATE-ROW-CONTENT-DO-NOT-SEND-92e4';

function setup(t,{limit,allVisibility}={}) {
  const root=dirname(tempFile(t)), file=join(root,'working.sqlite');
  mkdirSync(root,{recursive:true});
  const old=example();
  old.entities[0].fields.push({id:'note',type:'text'});
  old.commands[0].input.push({id:'note',type:'text'});
  old.commands[0].effects[0].set.note=['input','note'];
  old.commands[0].modifies.push('item.note');
  old.queries[0].fields.push('note');
  if (limit) old.queries[0].limit=limit;
  if (allVisibility) old.queries[0].where=true;
  using installed=openKernel(old,{filename:file});
  assert.equal(installed.command('create',{id:'member-1',roles:['member']},{qty:3,note:secret}).status,'ok');
  if (limit) assert.equal(installed.command('create',{id:'member-1',roles:['member']},{qty:4,note:'another'}).status,'ok');
  startTrial(file,{contract:old,extern:{},html:'<main></main>'});
  const current=version(file), candidate=structuredClone(current);
  candidate.contract.entities[0].fields.push({id:'status',type:'enum',values:['waiting','accepted']});
  candidate.contract.commands[0].effects[0].set.status='waiting';
  candidate.contract.commands[0].modifies.push('item.status');
  candidate.contract.commands.push({id:'accept',roles:['member'],sources:['request'],
    input:[{id:'id',type:'integer',required:true}],target:{entity:'item',by:'id'},
    guard:['eq',['row','status'],'waiting'],
    effects:[{op:'update',entity:'item',set:{status:'accepted'}}],modifies:['item.status'],ensures:[]});
  const files=createPreviewFiles(root,file,identities,()=>undefined);
  const open=(spec=candidate,predecessor)=>probeRoleMigration({current,previous:predecessor?.spec ?? current,
    candidate:spec,predecessor,previewFiles:files,filename:file,actors:identities,externDir:()=>undefined,
    preserveRows:true});
  return {root,file,current,candidate,files,open};
}

test('isolated migration reports real counts and status provenance without private row values',t=>{
  const {root,file,current,candidate,open}=setup(t);
  const probe=open();
  try {
    assert.deepEqual(probe.facts.entities.map(({entity,records})=>({entity,records})),[{entity:'item',records:1}]);
    const field=probe.facts.entities[0].fields.find(item=>item.field==='status');
    assert.deepEqual(field.migrated,{value:null,source:'added-field-default',verifiedRows:1});
    assert.equal(field.separated,true);
    assert.deepEqual(field.creation,[{command:'create',value:'waiting'}]);
    assert.deepEqual(field.updates,[{command:'accept',value:'accepted'}]);
    assert.equal(JSON.stringify(probe.facts).includes(secret),false);
    assert.equal(JSON.stringify(probe.observations).includes(secret),false);
    assert.ok(probe.observations.some(item=>item.role==='member' && item.before===1 && item.retained===1 && !item.lost));
    probe.assertCurrent();
    assert.ok(existsSync(probe.filename));
    using live=openKernel(current.contract,{filename:file,readOnly:true});
    assert.equal(live.query('own',{id:'member-1',roles:['member']},{}).rows[0].note,secret);
    assert.equal(current.number,1);
    assert.equal(candidate.contract.entities[0].fields.at(-1).id,'status');
  } finally { probe.close(); }
  assert.equal(readdirSync(join(root,'previews')).filter(name=>name.endsWith('.sqlite')).length,0);
});

test('visibility is measured by the real limited query, not all rows matching its predicate',t=>{
  const {open}=setup(t,{limit:1}), probe=open();
  try {
    assert.equal(probe.facts.entities[0].records,2);
    assert.ok(probe.facts.baselineVisibility.some(item=>item.role==='member' && item.visible===1));
    assert.ok(probe.observations.some(item=>item.role==='member' && item.before===1 && item.after===1));
  } finally { probe.close(); }
});

test('anonymous baseline counts distinguish the author and another reader without exposing identity or values',t=>{
  const {open}=setup(t,{allVisibility:true}), probe=open();
  try {
    const counts=probe.facts.baselineVisibility.filter(item=>item.role==='member');
    assert.deepEqual(counts.map(({visible,own,other})=>({visible,own,other})),[
      {visible:1,own:1,other:0},{visible:1,own:0,other:1}]);
    assert.equal(JSON.stringify(probe.facts).includes(secret),false);
    assert.equal(JSON.stringify(probe.facts).includes('member-1'),false);
  } finally { probe.close(); }
});

test('working-data writes invalidate the evidence even when the contract version is unchanged',t=>{
  const {file,current,open}=setup(t), probe=open();
  try {
    using live=openKernel(current.contract,{filename:file});
    assert.equal(live.command('create',{id:'member-1',roles:['member']},{qty:4,note:'new'}).status,'ok');
    assert.throws(()=>probe.assertCurrent(),{code:'STALE_BASE'});
  } finally { probe.close(); }
});

test('a new insert or update that can recreate the migrated state never proves separation',t=>{
  const {candidate,open}=setup(t);
  for (const mutate of [
    next=>{next.contract.commands[0].effects[0].set.status=null;},
    next=>{next.contract.commands.at(-1).guard=true;},
    next=>{next.contract.commands.at(-1).effects[0].set.status=null;},
    next=>{next.contract.commands.at(-1).effects[0].set.status=['if',['eq',['input','id'],1],null,'waiting'];},
    next=>{next.contract.commands.at(-1).effects.unshift({op:'update',entity:'item',set:{status:'waiting'}});},
  ]) {
    const next=structuredClone(candidate); mutate(next);
    const probe=open(next);
    try { assert.equal(probe.facts.entities[0].fields.find(item=>item.field==='status').separated,false); }
    finally { probe.close(); }
  }
});

test('a chained preview measures its own isolated rows and becomes stale when those rows change',t=>{
  const {file,current,candidate,files,open}=setup(t);
  const first=files.open(current,{...netPreview(current,candidate),base:current.number,preserveRows:true});
  try {
    using draft=openKernel(candidate.contract,{filename:first.change.filename});
    assert.equal(draft.command('create',{id:'member-1',roles:['member']},{qty:4,note:'draft only'}).status,'ok');
    const newer=structuredClone(candidate);
    newer.contract.entities[0].fields.push({id:'flag',type:'boolean'});
    newer.contract.commands[0].effects[0].set.flag=true;
    newer.contract.commands[0].modifies.push('item.flag');
    const probe=open(newer,first);
    try {
      assert.equal(probe.facts.entities[0].records,2);
      assert.ok(probe.facts.entities[0].fields.some(item=>item.field==='flag'));
      assert.equal(probe.facts.entities[0].fields.some(item=>item.field==='status'),false);
      assert.equal(draft.command('create',{id:'member-1',roles:['member']},{qty:5,note:'later'}).status,'ok');
      assert.throws(()=>probe.assertCurrent(),{code:'STALE_BASE'});
      using live=openKernel(current.contract,{filename:file,readOnly:true});
      assert.equal(live.query('own',{id:'member-1',roles:['member']},{}).rows.length,1);
    } finally { probe.close(); }
  } finally { first.change.discard(); }
});

test('the measured preview adopts only the real baseline and never its trial writes',t=>{
  const {file,current,candidate,files,open}=setup(t), probe=open();
  let preview;
  try {
    preview=files.open(current,{...netPreview(current,candidate),base:current.number,
      baseStamp:probe.baseStamp,now:probe.now,preserveRows:true});
    probe.assertCurrent();
    {
      using draft=openKernel(candidate.contract,{filename:preview.change.filename});
      assert.equal(draft.command('create',{id:'member-1',roles:['member']},
        {qty:9,note:'isolated preview write'}).status,'ok');
      assert.equal(draft.query('own',{id:'member-1',roles:['member']},{}).rows.length,2);
    }
    probe.assertCurrent();
    const adopted=preview.change.adopt('h7-isolated-preview-adoption');
    assert.equal(adopted.number,current.number+1);
    using live=openKernel(adopted.contract,{filename:file,readOnly:true});
    const rows=live.query('own',{id:'member-1',roles:['member']},{}).rows;
    assert.equal(rows.length,1);
    assert.equal(rows[0].note,secret);
  } finally { preview?.change.discard(); probe.close(); }
});

test('a measured preview cannot be adopted after the working data has changed',t=>{
  const {file,current,candidate,files,open}=setup(t), probe=open();
  let preview;
  try {
    preview=files.open(current,{...netPreview(current,candidate),base:current.number,
      baseStamp:probe.baseStamp,now:probe.now,preserveRows:true});
    {
      using live=openKernel(current.contract,{filename:file});
      assert.equal(live.command('create',{id:'member-1',roles:['member']},
        {qty:6,note:'working write after review'}).status,'ok');
    }
    assert.throws(()=>probe.assertCurrent(),{code:'STALE_BASE'});
    assert.throws(()=>preview.change.adopt('h7-stale-preview-adoption'),{code:'STALE_BASE'});
    assert.equal(version(file).number,current.number);
    using live=openKernel(current.contract,{filename:file,readOnly:true});
    assert.equal(live.query('own',{id:'member-1',roles:['member']},{}).rows.length,2);
  } finally { preview?.change.discard(); probe.close(); }
});
