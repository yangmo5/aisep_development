import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {createUpgradeBackup,restoreUpgradeCopy} from '../server/core/application-upgrade-backup.mjs';

const schemaSql='CREATE TABLE orders(id INTEGER PRIMARY KEY, name TEXT NOT NULL, amount INTEGER NOT NULL);';
function fixture(t){
  const root=createTempDir('aisep-before-upgrade-'),database=path.join(root,'orders.sqlite');
  const db=new DatabaseSync(database);t.after(()=>{db.close();removeTempDir(root)});
  db.exec(`PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;${schemaSql} INSERT INTO orders VALUES (1,'first',105); INSERT INTO orders VALUES (2,'second',3650);`);
  return {db,root,options:{database,schemaSql,directory:path.join(root,'backups'),operationId:randomUUID(),from:'rev_001',to:'rev_002'}};
}
test('a pre-upgrade SQLite copy retains committed WAL rows and restores into a new file only',async t=>{
  const {options,db,root}=fixture(t);const saved=await createUpgradeBackup(options);
  assert.equal(saved.from,'rev_001');assert.equal(saved.to,'rev_002');assert.match(saved.sha256,/^[a-f0-9]{64}$/);assert.ok(saved.bytes>0);
  db.exec('UPDATE orders SET amount=95 WHERE id=1');const dest=path.join(root,'recovered.sqlite');
  await restoreUpgradeCopy(saved,dest);const copy=new DatabaseSync(dest,{readOnly:true});
  try{assert.deepEqual(copy.prepare('SELECT amount FROM orders ORDER BY id').all().map(row=>row.amount),[105,3650]);}finally{copy.close();}
  await assert.rejects(restoreUpgradeCopy(saved,options.database));await assert.rejects(restoreUpgradeCopy(saved,dest));
  await assert.rejects(createUpgradeBackup(options));assert.equal(db.prepare('SELECT amount FROM orders WHERE id=1').get().amount,95);
});
test('backup and restoration fail closed on a schema mismatch, damaged copy, or existing sidecar',async t=>{
  const {options,root}=fixture(t);await assert.rejects(createUpgradeBackup({...options,schemaSql:'CREATE TABLE other(id INTEGER);'}));
  const backup=await createUpgradeBackup(options);const dest=path.join(root,'new.sqlite');fs.writeFileSync(dest+'-wal','keep');
  await assert.rejects(restoreUpgradeCopy(backup,dest));assert.equal(fs.existsSync(dest),false);
  fs.appendFileSync(backup.path,'corrupt');const second=path.join(root,'other.sqlite');await assert.rejects(restoreUpgradeCopy(backup,second));assert.equal(fs.existsSync(second),false);
});

import * as rollout from '../server/core/application-upgrade-backup.mjs';

test('a failed candidate migration can only change its disposable copy, even with a live WAL',async t=>{
 const {options,db,root}=fixture(t),directory=path.join(root,'check');let sandbox;
 await assert.rejects(rollout.rehearseUpgrade({...options,directory},async data=>{
   sandbox=data;const copy=new DatabaseSync(path.join(data,'orders.sqlite'));
   try{
     assert.equal(copy.prepare('SELECT count(*) AS n FROM orders').get().n,2);
     copy.exec('UPDATE orders SET amount=500');
     db.exec("INSERT INTO orders VALUES (3,'while checking',450)");
     throw Error('candidate did not start');
   }finally{copy.close()}
 }),/candidate did not start/);
 assert.notEqual(sandbox,root);assert.equal(fs.existsSync(sandbox),false);
 assert.deepEqual(db.prepare('SELECT amount FROM orders ORDER BY id').all().map(r=>r.amount),[105,3650,450]);
 const backup=await createUpgradeBackup(options);const latest=new DatabaseSync(backup.path,{readOnly:true});
 try{assert.equal(latest.prepare('SELECT count(*) AS n FROM orders').get().n,3);}finally{latest.close()}
});
test('candidate readiness requires a migrated, healthy SQLite copy with its declared schema intact',async t=>{
 const {options,root}=fixture(t),directory=path.join(root,'check');
 const run=work=>rollout.rehearseUpgrade({...options,directory},async data=>{
   const copy=new DatabaseSync(path.join(data,'orders.sqlite'));try{copy.exec(work);}finally{copy.close();}
 });
 await assert.rejects(run('CREATE TABLE extra(id INTEGER);'));
 await run('UPDATE orders SET amount=100;');assert.deepEqual(fs.readdirSync(directory),[]);
});

import {failedUpgradeReason} from '../server/core/project-generated-application-deployment.mjs';
test('a rehearsal failure belongs to one running installation and its exact pending candidate',()=>{
 const key='a'.repeat(64),previous={key:'b'.repeat(64),failedRehearsal:key};
 const notice=failedUpgradeReason(previous,key);
 assert.equal(notice.code,'DEPLOYMENT_UPGRADE_PRECHECK_FAILED');
 assert.match(notice.message,/not replaced/);assert.equal(failedUpgradeReason(previous,'c'.repeat(64)),null);
 assert.equal(failedUpgradeReason({key:previous.key},key),null);assert.equal(failedUpgradeReason(null,key),null);
 assert.equal(failedUpgradeReason({...previous,key},key),null);
});
