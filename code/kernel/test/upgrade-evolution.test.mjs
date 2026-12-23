import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { exportApplication } from '../export/index.mjs';
import { initializeAccounts } from '../export/accounts.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { example, alice } from './example.mjs';

const database = app => join(app,'data','app.sqlite');
const json = file => JSON.parse(readFileSync(file,'utf8'));
function cli(cwd,...args) {
  const run = spawnSync(process.execPath,['app/cli.mjs',...args],{cwd,encoding:'utf8',windowsHide:true,timeout:15000});
  assert.ifError(run.error);
  return run;
}
function release(t) {
  const root = dirname(tempFile(t)), old = join(root,'source'), next = join(root,'candidate');
  const before = example(), html = '<html><body></body></html>';
  exportApplication({number:1,contract:before,html},old);
  const file = database(old);
  mkdirSync(dirname(file));
  {
    using k = openKernel(before,{filename:file});
    for (const qty of [2,6]) assert.equal(k.command('create',alice,{qty},{idempotencyKey:`key-${qty}`}).status,'ok');
  }
  initializeAccounts(file);
  {
    using db = new DatabaseSync(file);
    db.prepare('INSERT INTO _accounts VALUES(?,?,?,?)').run(alice.id,JSON.stringify(alice),Buffer.alloc(16),Buffer.alloc(64));
  }
  const candidate = contract => exportApplication({number:2,contract,html},next);
  return {old,next,file,candidate};
}

test('the preview identifies retained rows, actual missing values, initializers and a new relation before publication',t=>{
  const {old,next,file,candidate} = release(t), after = example();
  after.entities[0].fields.push({id:'note',type:'text'}, {id:'pinned',type:'boolean',default:false},
    {id:'total',type:'integer',required:true}, {id:'adjusted',type:'integer'});
  after.entities.push({id:'detail',fields:[{id:'parent',type:'ref(item)',required:true}]});
  after.commands[0].modifies.push('item.note','item.pinned','item.total','item.adjusted');
  after.commands[0].effects[0].set.total=['mul',['input','qty'],2];
  candidate(after);
  const original = readFileSync(file);
  const failed = cli(next,'preview',old);
  assert.equal(failed.status,1);
  assert.equal(JSON.parse(failed.stderr).code,'TYPE');
  assert.deepEqual(JSON.parse(failed.stderr).blocked,[{entity:'item',field:'total',reason:'MISSING_INITIALIZER',affected:2}]);
  assert.deepEqual(readdirSync(join(next,'rehearsals')),[]);
  assert.ok(original.equals(readFileSync(file)) && !existsSync(database(next)));
  const mapping = {item:{set:{total:['mul',['row','qty'],2],adjusted:['if',['gt',['row','qty'],4],['row','qty'],null]}}};
  writeFileSync(join(next,'map.json'),JSON.stringify(mapping));
  const run = cli(next,'preview',old,'map.json');
  assert.equal(run.status,0,run.stderr);
  const {proof,impact} = JSON.parse(run.stdout);
  assert.deepEqual(impact,[
    {entity:'item',from:'item',retained:2,addedFields:[
      {id:'note',type:'text',source:'null',nulls:2}, {id:'pinned',type:'boolean',source:'default',nulls:0},
      {id:'total',type:'integer',source:'mapping',nulls:0}, {id:'adjusted',type:'integer',source:'mapping',nulls:1}]},
    {entity:'detail',from:null,retained:0,addedFields:[{id:'parent',type:'ref(item)',source:'empty',nulls:0}]},
  ]);
  assert.ok(!run.stdout.includes('key-2'));
  const review = join(next,'rehearsals',proof+'.json');
  const plan = json(review);
  assert.deepEqual(plan.impact,impact);
  assert.ok(original.equals(readFileSync(file)) && !existsSync(database(next)));
  plan.impact[0].retained=0;
  writeFileSync(review,JSON.stringify(plan));
  const refused = cli(next,'upgrade',old,proof);
  assert.equal(refused.status,1);
  assert.equal(JSON.parse(refused.stderr).code,'PROOF');
  assert.ok(original.equals(readFileSync(file)) && !existsSync(database(next)));
});

for (const [reason,mutate] of [
  ['missing business column','ALTER TABLE item DROP COLUMN active'],
  ['invalid stored type','UPDATE item SET active=3 WHERE _id=1'],
  ['broken invariant','UPDATE item SET qty=11 WHERE _id=2'],
  ['lost sequence','UPDATE sqlite_sequence SET seq=0 WHERE name=\'item\''],
  ['invalid account','UPDATE _accounts SET actor=\'{}\''],
]) test(`restore refuses a physically sound snapshot with a matching hash but ${reason}`,t=>{
  const {old,file}=release(t), copy=join(old,'snapshot.sqlite');
  const original=readFileSync(file);
  assert.equal(cli(old,'backup',copy).status,0);
  {
    using db=new DatabaseSync(copy);
    db.exec(mutate);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.equal(db.prepare('SELECT hash FROM _meta').get().hash,json(join(old,'version.json')).hash);
  }
  const result=cli(old,'restore',copy);
  assert.equal(result.status,1,'restore must refuse this snapshot');
  assert.ok(original.equals(readFileSync(file)));
  assert.deepEqual(readdirSync(dirname(file)),['app.sqlite']);
  using k=openKernel(example(),{filename:file});
  assert.equal(k.command('create',alice,{qty:3}).id,3);
});

test('backup must reject an inconsistent working copy without leaving a new snapshot',t=>{
  const {old,file}=release(t), copy=join(old,'bad.sqlite');
  {
    using db=new DatabaseSync(file);
    db.exec('UPDATE item SET qty=11');
  }
  const bytes=readFileSync(file);
  assert.equal(cli(old,'backup',copy).status,1);
  assert.ok(!existsSync(copy) && bytes.equals(readFileSync(file)));
});

for (const [reason,code,field,affected,edit] of [
  ['INCOMPATIBLE_VALUE','TYPE','qty',1,c=>{ c.entities[0].fields[0].max=4; }],
  ['FIELD_TYPE_CHANGED','MAPPING','active',2,c=>{ c.entities[0].fields[1]={id:'active',type:'text'}; }],
  ['ENTITY_UNMAPPED','MAPPING',null,2,c=>Object.assign(c,JSON.parse(JSON.stringify(c).replaceAll('item','stock')))],
  ['FIELD_REMOVED','MAPPING','active',2,c=>{
    c.entities[0].fields.pop();
    c.commands[0].modifies=['item.qty'];
    c.queries[0].fields.pop();
  }],
]) test(`rejected automatic migration reports ${reason} without printing rows or producing a proof`,t=>{
  const {old,next,file,candidate}=release(t), after=example(), original=readFileSync(file);
  edit(after);
  candidate(after);
  const refusal=cli(next,'preview',old);
  assert.equal(refusal.status,1);
  assert.deepEqual(JSON.parse(refusal.stderr),{op:'preview',code,ok:false,blocked:[{entity:'item',field,reason,affected}]});
  assert.deepEqual(readdirSync(join(next,'rehearsals')),[]);
  assert.ok(original.equals(readFileSync(file)) && !existsSync(database(next)));
});

test('a failed restore in a fresh destination cannot strand an already verified upgrade',t=>{
  const {old,next,file,candidate}=release(t),original=readFileSync(file);
  const after=example();
  after.entities[0].fields.push({id:'note',type:'text'});
  after.commands[0].modifies.push('item.note');
  candidate(after);
  const {proof}=JSON.parse(cli(next,'preview',old).stdout);
  assert.equal(cli(next,'restore',file).status,1);
  assert.ok(!existsSync(dirname(database(next))));
  const result=cli(next,'upgrade',old,proof);
  assert.equal(result.status,0,result.stderr);
  assert.ok(original.equals(readFileSync(file)) && existsSync(database(next)));
});


test('an empty entity needs no invented backfill when every future insert supplies the new field',t=>{
  const {old,next,file,candidate}=release(t), after=example();
  // An empty table can still have allocated ids, accounts and request history.
  { using db=new DatabaseSync(file); db.exec('DELETE FROM item'); }
  after.entities[0].fields.push({id:'total',type:'integer',required:true});
  after.commands[0].modifies.push('item.total');
  after.commands[0].effects[0].set.total=['mul',['input','qty'],2];
  candidate(after);
  const bytes=readFileSync(file);
  for (const total of [null,'bad']) {
    writeFileSync(join(next,'map.json'),JSON.stringify({item:{set:{total}}}));
    const invalid=cli(next,'preview',old,'map.json');
    assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stderr).code,'TYPE');
  }
  const review=cli(next,'preview',old);
  assert.equal(review.status,0,review.stderr);
  const {impact,proof,stats}=JSON.parse(review.stdout);
  assert.deepEqual(impact,[{entity:'item',from:'item',retained:0,
    addedFields:[{id:'total',type:'integer',source:'empty',nulls:0}]}]);
  assert.equal(stats.accounts,1);assert.equal(stats.sequences.item,2);
  assert.ok(!existsSync(database(next)));
  assert.equal(cli(next,'upgrade',old,proof).status,0);
  assert.ok(bytes.equals(readFileSync(file)));
  {
    using app=openKernel(after,{filename:database(next)});
    assert.equal(app.command('create',alice,{qty:2},{idempotencyKey:'key-2'}).id,1);
    assert.equal(app.command('create',alice,{qty:3}).id,3);
  }
  using checked=new DatabaseSync(database(next),{readOnly:true});
  assert.deepEqual(checked.prepare('SELECT _id,total FROM item').all().map(r=>[r._id,r.total]),[[3,6]]);
});

test('an empty table does not excuse a missing value on any future insert',t=>{
  const {old,next,file,candidate}=release(t), after=example();
  { using db=new DatabaseSync(file); db.exec('DELETE FROM item'); }
  after.entities[0].fields.push({id:'total',type:'integer',required:true});
  after.commands[0].modifies.push('item.total');
  after.commands.push({...structuredClone(after.commands[0]),id:'secondCreate'});
  after.commands[0].effects[0].set.total=3;
  candidate(after);
  const bytes=readFileSync(file),review=cli(next,'preview',old);
  assert.equal(review.status,1);assert.equal(JSON.parse(review.stderr).code,'TYPE');
  assert.deepEqual(JSON.parse(review.stderr).blocked,[{entity:'item',field:'total',reason:'MISSING_INSERT_VALUE',affected:0}]);
  assert.ok(bytes.equals(readFileSync(file)) && !existsSync(database(next)));
});


test('a mixed preview reports only the entity that actually needs a backfill',t=>{
  const {old,next,candidate}=release(t),before=example(),after=example();
  after.entities[0].fields.push({id:'total',type:'integer',required:true});
  after.commands[0].modifies.push('item.total');
  after.commands[0].effects[0].set.total=3;
  for (const spec of [before,after]) {
    spec.entities.push({id:'other',fields:[{id:'label',type:'text'}]});
    spec.commands.push({...structuredClone(spec.commands[0]),id:'otherCreate',modifies:['other.label'],
      effects:[{op:'insert',entity:'other',set:{label:'test'}}]});
  }
  after.entities[1].fields.push({id:'fee',type:'integer',required:true});
  after.commands.at(-1).effects[0].set.fee=1;after.commands.at(-1).modifies.push('other.fee');
  const mixed=join(dirname(old),'mixed');
  exportApplication({number:1,contract:before,html:'<html><body></body></html>'},mixed);
  mkdirSync(dirname(database(mixed)));
  { using app=openKernel(before,{filename:database(mixed)});assert.equal(app.command('create',alice,{qty:1}).id,1); }
  initializeAccounts(database(mixed));
  candidate(after);
  const failure=cli(next,'preview',mixed);
  assert.equal(failure.status,1);
  assert.deepEqual(JSON.parse(failure.stderr).blocked,[{entity:'item',field:'total',reason:'MISSING_INITIALIZER',affected:1}]);
});
