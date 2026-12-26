import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { example, alice } from './example.mjs';
import { tempFile } from './database.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { initializeAccounts } from '../export/accounts.mjs';
import { exportApplication } from '../export/index.mjs';

function setup(t,change=()=>{}) {
  const root=dirname(tempFile(t)), old=join(root,'old app'), next=join(root,'next app');
  const html='<html><body></body></html>', before=example(), after=example();
  after.entities[0].fields.push({id:'value',type:'integer',default:0});
  after.commands[0].modifies.push('item.value');
  change(after);
  exportApplication({number:4,contract:before,html},old);
  exportApplication({number:5,contract:after,html},next);
  const source=join(old,'data','app.sqlite'), target=join(next,'data','app.sqlite');
  function cli(cwd,args,ok=true,input='') {
    const r=spawnSync(process.execPath,['app/cli.mjs',...args],{cwd,encoding:'utf8',input,timeout:15000,windowsHide:true});
    assert.equal(r.status,ok?0:1,r.stderr);
    if(input) assert.ok(!r.stdout.includes(input.trim()) && !r.stderr.includes(input.trim()));
    return ok?r.stdout:r.stderr;
  }
  cli(old,['add','a','member'],true,randomBytes(20).toString('hex')+'\n');
  initializeAccounts(source);
  const add=()=>{using k=openKernel(before,{filename:source});return k.command('create',alice,{qty:3}).id;};
  assert.equal(add(),1);
  function preview(...args) {return JSON.parse(cli(next,['preview',old,...args]));}
  function upgrade(proof,ok=true) {const s=cli(next,['upgrade',old,proof],ok);return ok?JSON.parse(s):s;}
  function unchanged(bytes) {
    assert.equal(existsSync(target),false);
    assert.ok(readFileSync(source).equals(bytes));
    using k=openKernel(before,{filename:source});
    assert.equal(k.query('own',alice).rows[0].qty,3);
  }
  return {old,next,before,after,cli,add,source,target,preview,upgrade,unchanged};
}

test('preview is isolated, requires explicit proof, and publishes a complete application once with a restorable backup',t=>{
  const {old,next,source,target,preview,upgrade,unchanged,cli,after,add}=setup(t);
  const bytes=readFileSync(source);
  writeFileSync(join(next,'map.json'),JSON.stringify({item:{set:{value:['mul',['row','qty'],3]}}}));
  const first=preview('map.json');
  assert.deepEqual(first.stats.rows,{item:1});
  assert.equal(first.stats.accounts,1);
  assert.equal(first.stats.sequences.item,1);
  assert.match(first.proof,/^[0-9a-f]{64}$/);
  const missingProof = JSON.parse(upgrade('0'.repeat(64),false));
  assert.equal(missingProof.code, 'PROOF');
  cli(next,['add','b','member'],false,'temporary\n');
  cli(next,['restore',source],false);
  unchanged(bytes);
  const result=upgrade(first.proof);
  assert.equal(result.version,5);
  assert.ok(readFileSync(source).equals(bytes));
  const snapshot=join(next,result.backup);
  assert.ok(readFileSync(snapshot).equals(bytes));
  {using k=openKernel(after,{filename:target});assert.equal(k.command('create',alice,{qty:1}).id,2);}
  {using db=new DatabaseSync(target);assert.equal(db.prepare('SELECT value FROM item WHERE _id=1').get().value,9);}
  const published=readFileSync(target);
  upgrade(first.proof,false);
  cli(next,['preview',old],false);
  assert.ok(readFileSync(target).equals(published));
  assert.equal(add(),2);
  cli(old,['restore',snapshot]);
  assert.ok(readFileSync(source).equals(bytes));
});

for(const failure of ['write','version','journal','wal','candidate','proof','lock','account']) {
  test(`refuse stale or unsafe cutover after ${failure} without replacing the live database`,t=>{
    const {old,next,source,preview,upgrade,unchanged,add}=setup(t);
    const {proof}=preview();
    const pending=join(next,'rehearsals');
    const plan=join(pending,proof+'.json');
    const scratch=join(pending,readdirSync(pending).find(n=>!n.endsWith('.json')),'app.sqlite');
    const modify=(file,sql)=>{using db=new DatabaseSync(file);db.exec(sql);};
    let active;
    try {
      if(failure==='write') assert.equal(add(),2);
      if(failure==='version') {
        const file=join(old,'version.json');
        writeFileSync(file,JSON.stringify({...JSON.parse(readFileSync(file)),number:6}));
      }
      if(failure==='candidate') modify(scratch,'UPDATE item SET qty=6');
      if(failure==='account') modify(source,"UPDATE _accounts SET hash=randomblob(64)");
      if(failure==='proof') writeFileSync(plan,'{}');
      if(['journal','wal','lock'].includes(failure)) {
        active=new DatabaseSync(source);
        if(failure==='lock') active.exec('BEGIN IMMEDIATE');
        if(failure==='journal') active.exec('BEGIN IMMEDIATE;UPDATE item SET qty=4');
        if(failure==='wal') active.exec('PRAGMA journal_mode=WAL;UPDATE item SET qty=4');
        if(failure!=='lock') assert.ok(existsSync(source+'-'+failure));
      }
      const bytes=readFileSync(source);
      const reason=upgrade(proof,false);
      if(['journal','wal'].includes(failure))assert.match(reason,/SIDECAR/);
      if(failure==='write'||failure==='account')assert.match(reason,/STALE/);
      assert.ok(readFileSync(source).equals(bytes));
      if(failure==='wal')assert.equal(active.prepare('SELECT qty FROM item').get().qty,4);
    } finally {active?.close();}
    if(failure!=='wal')unchanged(readFileSync(source));
    else {using db=new DatabaseSync(source);assert.equal(db.prepare('SELECT qty FROM item').get().qty,4);assert.equal(existsSync(join(next,'data','app.sqlite')),false);}
  });
}
for(const kind of ['mapping','invariant'])test(`failed ${kind} rehearsal produces no usable review`,t=>{
  const {old,next,source,cli,unchanged}=setup(t,c=>{if(kind==='invariant')c.invariants[0].check=false;});
  const bytes=readFileSync(source);
  writeFileSync(join(next,'map.json'),JSON.stringify(kind==='mapping'?{sql:'DELETE FROM item'}:{}));
  assert.match(cli(next,['preview',old,'map.json'],false),kind==='mapping'?/MAPPING/:/INVARIANT/);
  unchanged(bytes);
  assert.ok(!readdirSync(join(next,'rehearsals')).some(name=>name.endsWith('.json')));
});
