// Test-only fault at a real SQLite snapshot boundary. Never change the working DB,
// the running program, the controller, an approval, or a generated file.
import sqlite from 'node:sqlite';
import {syncBuiltinESMExports} from 'node:module';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
const suffix=process.argv.find(a=>a.startsWith('--suffix='))?.slice(9);assert.match(suffix,/^y[a-z]+$/);
assert.ok(process.argv.includes('--default')&&process.argv.includes('--frozen=xc')&&!process.argv.includes('--live'));
const id='p_20261216_9c0f43',root=fs.realpathSync('code/data/studio-engineering-1217'+suffix+'/projects/'+id);
const backup=sqlite.backup,marker=path.join(import.meta.dirname,'test-history-'+suffix+'.json');
assert.ok(!fs.existsSync(marker));
sqlite.backup=async function(db,copy,...rest){
 const result=await backup(db,copy,...rest);
 if(typeof copy!=='string'||path.basename(copy)!=='application.sqlite'||path.dirname(path.dirname(copy))!==path.join(root,'deployment-application-preflight'))return result;
 assert.equal(fs.realpathSync(copy),copy);assert.match(path.basename(path.dirname(copy)),/^preview-[a-zA-Z0-9]{6}$/);assert.equal(fs.statSync(copy).nlink,1);
 sqlite.backup=backup;syncBuiltinESMExports();
 const tmp=new sqlite.DatabaseSync(copy);try{
  const prior=JSON.parse(tmp.prepare('select field_receivable_rows as v from entity_receivable where row_id=1').get().v);
  assert.deepEqual(prior.map(f=>f.amount),[80,70,140]);prior[2].amount=161;
  const op=tmp.prepare('update entity_receivable set field_receivable_rows=? where row_id=1').run(JSON.stringify(prior));assert.equal(op.changes,1);
  fs.writeFileSync(marker,JSON.stringify({time:new Date().toISOString(),fixture:'invalid historical charge in first disposable rehearsal copy only',id,from:140,to:161,scope:path.relative(root,copy)},null,2),{flag:'wx'});
 }finally{tmp.close()}
 return result;
};syncBuiltinESMExports();
await import('./studio.mjs');
