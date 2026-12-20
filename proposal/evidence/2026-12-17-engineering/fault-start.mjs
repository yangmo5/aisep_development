// Test-only fault at a real SQLite snapshot boundary. Never change the working DB,
// the running program, the controller, an approval, or a generated file.
import sqlite from 'node:sqlite';
import {registerHooks} from 'node:module';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
const suffix=process.argv.find(a=>a.startsWith('--suffix='))?.slice(9);assert.match(suffix,/^y[a-z]+$/);
assert.ok(process.argv.includes('--default')&&process.argv.includes('--frozen='+suffix)&&!process.argv.includes('--live'));
const id='p_20261216_9c0f43',root=fs.realpathSync('code/data/studio-engineering-1217'+suffix+'/projects/'+id);
const marker=path.join(import.meta.dirname,'test-history-'+suffix+'.json');
assert.ok(!fs.existsSync(marker));
globalThis.disposableRehearsalFixture=function(copy){
 if(fs.existsSync(marker))return;
 if(typeof copy!=='string'||path.basename(copy)!=='application.sqlite'||path.dirname(path.dirname(copy))!==path.join(root,'deployment-application-preflight'))throw Error('Unexpected test target');
 assert.equal(fs.realpathSync(copy),copy);assert.match(path.basename(path.dirname(copy)),/^preview-[a-zA-Z0-9]{6}$/);assert.equal(fs.statSync(copy).nlink,1);

 const tmp=new sqlite.DatabaseSync(copy);try{
  const prior=JSON.parse(tmp.prepare('select field_receivable_rows as v from entity_receivable where row_id=1').get().v);
  assert.deepEqual(prior.map(f=>f.amount),[80,70,140]);prior[2].amount=161;
  const op=tmp.prepare('update entity_receivable set field_receivable_rows=? where row_id=1').run(JSON.stringify(prior));assert.equal(op.changes,1);
  fs.writeFileSync(marker,JSON.stringify({time:new Date().toISOString(),fixture:'invalid historical charge in first disposable rehearsal copy only',id,from:140,to:161,scope:path.relative(root,copy)},null,2),{flag:'wx'});
 }finally{tmp.close()}
};
// Only the test controller observes this hook. The launch and application are unchanged.
const {pathToFileURL}=await import('node:url');
const target=pathToFileURL(path.resolve('tmp/eng-frozen-'+suffix+'/code/agent-v1/server/core/application-upgrade-backup.mjs')).href;
let installed=false;
registerHooks({load(url,context,next){
 const item=next(url,context);if(target!==url)return item;
 const match='await start(work);',text=Buffer.from(item.source).toString('utf8');assert.equal(text.split(match).length,2);
 installed=true;return {...item,source:text.replace(match,'globalThis.disposableRehearsalFixture(copy); '+match)};
}});
await import('./studio.mjs');

assert.ok(installed);


