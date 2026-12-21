import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { tempFile } from './database.mjs';
import { example, alice, now } from './example.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { initializeAccounts } from '../export/accounts.mjs';
import { migrate, inspectDatabase } from '../export/migration.mjs';

function sample(t) {
  let db;
  t.after(()=>db?.close());
  const file=tempFile(t), old=example();
  {
    using k=openKernel(old,{filename:file,now});
    assert.equal(k.command('create',alice,{qty:3},{idempotencyKey:'once'}).status,'ok');
    assert.equal(k.command('change',alice,{id:1,delta:2}).status,'ok');
  }
  initializeAccounts(file);
  db=new DatabaseSync(file);
  db.prepare('INSERT INTO _accounts VALUES(?,?,?,?)').run('a',JSON.stringify(alice),Buffer.alloc(16),Buffer.alloc(64));
  db.exec("UPDATE sqlite_sequence SET seq=17 WHERE name='item'");
  const next=example();
  next.entities[0].fields.push({id:'amount',type:'integer',required:true,default:0},
    {id:'archived',type:'boolean',default:false},{id:'note',type:'text'});
  next.entities.push({id:'detail',fields:[{id:'parent',type:'ref(item)',required:true}]});
  next.commands[0].modifies.push('item.amount','item.archived','item.note');
  return {db,file,old,next};
}

test('declarative additions preserve the entire identity, request history and deleted high-water marks', t=>{
  const {db,file,old,next}=sample(t);
  const requests=db.prepare('SELECT * FROM _requests').all();
  const accounts=db.prepare('SELECT * FROM _accounts').all();
  const stats=migrate(db,old,next,{item:{set:{amount:['if',['row','active'],['mul',['row','qty'],2],0]}}});
  assert.deepEqual(stats.rows,{item:1,detail:0});
  assert.deepEqual(stats.sequences,{item:17,detail:0});
  assert.equal(stats.accounts,1);
  assert.equal(stats.invariants,1);
  assert.deepEqual({...db.prepare('SELECT * FROM item').get()},
    {_id:1,_rev:2,_createdAt:now,_createdBy:'a',qty:5,active:1,amount:10,archived:0,note:null});
  assert.deepEqual(db.prepare('SELECT * FROM _accounts').all(),accounts);
  assert.deepEqual(db.prepare('SELECT * FROM _requests').all(),requests);
  using k=openKernel(next,{filename:file});
  assert.equal(k.command('create',alice,{qty:3},{idempotencyKey:'once'}).id,1);
  assert.equal(k.command('create',alice,{qty:3}).id,18);
});

test('entity mapping can rename a table without interpreting column names as SQL',t=>{
  const {db,old,next}=sample(t);
  const rename=JSON.parse(JSON.stringify(next).replaceAll('item','stock'));
  const stats=migrate(db,old,rename,{stock:{from:'item'}});
  assert.deepEqual(stats.sequences,{stock:17,detail:0});
  assert.equal(db.prepare('SELECT qty FROM stock').get().qty,5);
});

for (const [label,change,reason] of [
  ['raw SQL',()=>({item:{sql:'DELETE FROM item'}}),/MAPPING/],
  ['SQL in a numeric expression',()=>({item:{set:{amount:'SELECT 1'}}}),/TYPE/],
  ['overwriting an existing field',()=>({item:{set:{qty:0}}}),/MAPPING/],
  ['a misspelled destination',()=>({elsewhere:{}}),/MAPPING/],
  ['a missing source',()=>({item:{from:'missing'}}),/MAPPING/],
  ['a nondeterministic operator',()=>({item:{set:{note:['now']}}}),/EXPRESSION/],
  ['a hidden unsupported operator',()=>({item:{set:{note:['if',false,['actor.id'],'a']}}}),/EXPRESSION/],
  ['an invalid type in retained rows',next=>{next.entities[0].fields[0].max=4;},/TYPE/],
  ['required without initializer',next=>{next.entities[0].fields.at(-1).required=true;},/TYPE/],
  ['a missing reference',next=>{next.entities[0].fields.push({id:'link',type:'ref(detail)',default:1});},/REFERENCE/],
  ['a broken post-migration invariant',next=>{next.invariants[0].check=false;},/INVARIANT/],
  ['an invariant evaluated against a real account',next=>{next.invariants[0].check=['ne',['actor.id'],'a'];},/INVARIANT/],
  ['a removed field',next=>{next.entities[0].fields.splice(1,1);next.commands=[];next.queries=[];},/MAPPING/],
]) test(`reject ${label} and roll back the original schema and data`,t=>{
  const {db,file,old,next}=sample(t);
  const before=readFileSync(file), spec=change(next);
  assert.throws(()=>migrate(db,old,next,spec),reason);
  assert.ok(readFileSync(file).equals(before));
  assert.equal(db.isTransaction,false);
  assert.equal(inspectDatabase(db,old).rows.item,1);
});

for(const [sql,reason] of [
  ['UPDATE item SET active=2',/TYPE/], ['UPDATE item SET _rev=0',/TYPE/],
  ["UPDATE item SET _createdAt='bad'",/TYPE/], ['UPDATE sqlite_sequence SET seq=0',/SEQUENCE/],
  ['UPDATE _accounts SET salt=zeroblob(1)',/ACCOUNT/], ["UPDATE _accounts SET actor='{}'",/ACCOUNT/],
  ['ALTER TABLE item ADD COLUMN other TEXT',/SCHEMA/],
  ['CREATE TRIGGER unexpected AFTER INSERT ON item BEGIN DELETE FROM item; END',/SCHEMA/],
]) test(`validate source before migration: ${sql}`,t=>{
  const {db,file,old,next}=sample(t);
  db.exec(sql);
  const before=readFileSync(file);
  assert.throws(()=>migrate(db,old,next),reason);
  assert.ok(readFileSync(file).equals(before));
});
