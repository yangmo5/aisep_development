import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {createTempDir,removeTempDir} from './helpers.mjs';
import * as rollout from '../server/core/application-upgrade-backup.mjs';
import {lifecycleError} from '../ui/studio/lifecycle-labels.js';
const schemaSql=`CREATE TABLE aisep_auth_users(user_id TEXT PRIMARY KEY, username TEXT,role_ids_json TEXT,disabled INTEGER);
CREATE TABLE entity_work_r0(row_id INTEGER PRIMARY KEY,field_work_rows0 TEXT NOT NULL);
CREATE TABLE entity_work_r1(row_id INTEGER PRIMARY KEY,field_work_rows1 TEXT NOT NULL);`;
function fixture(t,{users=true,entries=true,owner='id-a',linked='a',duplicate=false}={}){
 const root=createTempDir('upgrade-decision-');t.after(()=>removeTempDir(root));
 const database=path.join(root,'app.sqlite');const db=new DatabaseSync(database);db.exec(schemaSql);
 if(users)db.exec(`INSERT INTO aisep_auth_users VALUES ('id-a','同名','["reader"]',0), ('id-b','同名','["reader"]',1);`);
 const records=[{id:'a',author:owner,f1:'旧数据',flag1:true,amount:1250},{id:duplicate?'a':'b',author:'id-b',f1:'旧数据',flag1:false,amount:9050}];
 if(entries){db.prepare('INSERT INTO entity_work_r0 VALUES(1,?)').run(JSON.stringify(records));db.prepare('INSERT INTO entity_work_r1 VALUES(1,?)').run(JSON.stringify([{id:'c',parentId:linked,author:'id-b',f1:'一条回复'}]));}
 db.close();return {database,schemaSql,directory:path.join(root,'preflight')};
}
function modify(file,sql){const db=new DatabaseSync(file);try{db.exec(sql);}finally{db.close();}}
const plan={hasOldData:true,sourceChanged:false,ambiguousOwner:false,brokenLinks:false,rehearsed:true,restored:true};
test('upgrade decision distinguishes unknown, empty, changed, ambiguous, unverified and ready data',()=>{
 for(const [input,action] of [[{},'inspect-originals'],[{...plan,hasOldData:false},'fresh-install-check'],[{...plan,sourceChanged:true},'refresh-copy'],[{...plan,ambiguousOwner:true},'inspect-originals'],[{...plan,brokenLinks:true},'inspect-originals'],[{...plan,restored:false},'rehearse-and-restore'],[plan,'ready-for-existing-review']])assert.equal(rollout.decideUpgrade(input),action);
});
for(const params of [{users:false,entries:false},{entries:false},{}])test('same-schema rehearsal retains rows, actors, approval state and parent bindings '+JSON.stringify(params),async t=>{
 const options=fixture(t,params);const result=await rollout.rehearseUpgrade(options,async()=>{});
 assert.equal(result?.workspace?.records,params.entries===false?0:3);
 assert.equal(result.workspace.accounts,params.users===false?0:2);assert.equal(result.workspace.links,params.entries===false?0:1);
 assert.equal(result.workspace.hasOldData,params.users!==false);assert.match(result.workspace.digest,/^[a-f0-9]{64}$/u);
 assert.doesNotMatch(JSON.stringify(result),/旧数据|同名|id-a|一条回复/);
});
for(const [params,code] of [[{owner:'同名'},'DEPLOYMENT_OWNER_UNRESOLVED'],[{duplicate:true},'DEPLOYMENT_LINK_UNRESOLVED'],[{linked:'gone'},'DEPLOYMENT_LINK_UNRESOLVED']])test('preflight requests inspection before starting with '+JSON.stringify(params),async t=>{
 let starts=0;await assert.rejects(rollout.rehearseUpgrade(fixture(t,params),async()=>{starts++;}),{code});assert.equal(starts,0);
 assert.match(lifecycleError({code},'zh-CN'),/记录|归属|关联/);
});
for(const sql of [
 `UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[1].amount',0)`,
 `UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[1].flag1',json('true'))`,
 `UPDATE entity_work_r1 SET field_work_rows1=json_set(field_work_rows1,'$[0].parentId','b')`,
 `UPDATE entity_work_r1 SET field_work_rows1=json_set(field_work_rows1,'$[0].author','id-a')`,
 `UPDATE aisep_auth_users SET disabled=0`,
])test('a healthy startup cannot silently alter retained state: '+sql,async t=>{
 const options=fixture(t);const old=fs.readFileSync(options.database);
 await assert.rejects(rollout.rehearseUpgrade(options,async work=>modify(path.join(work,'app.sqlite'),sql)),{code:'DEPLOYMENT_REHEARSAL_CHANGED_DATA'});
 assert.deepEqual(fs.readFileSync(options.database),old);assert.deepEqual(fs.readdirSync(options.directory),[]);
});
test('a late source write invalidates the rehearsal and remains intact',async t=>{
 const options=fixture(t);await assert.rejects(rollout.rehearseUpgrade(options,async()=>modify(options.database,`UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[1].amount',1111)`)),{code:'DEPLOYMENT_SOURCE_UPDATED'});
 const check=await rollout.rehearseUpgrade(options,async()=>{});assert.equal(check.workspace.records,3);
 const db=new DatabaseSync(options.database,{readOnly:true});try{assert.equal(JSON.parse(db.prepare('SELECT field_work_rows0 FROM entity_work_r0').get().field_work_rows0)[1].amount,1111);}finally{db.close();}
});
import {randomUUID} from 'node:crypto';
const authorQueries=[{operationId:'query.work.q0',responseSchema:{properties:{rows:{items:{required:['id','author']}}}}}];
for (const [all,tracked] of [[false,false],[true,true],[true,false]])test('historical author fields are never inferred from display names '+JSON.stringify({all,tracked}),async t=>{
 const options=fixture(t);modify(options.database,`UPDATE entity_work_r0 SET field_work_rows0=json_remove(field_work_rows0,'$[0].author'${all?",'$[1].author'":''})`);
 const run=()=>rollout.rehearseUpgrade({...options,queries:tracked?authorQueries:[]},async()=>{});
 if(tracked||!all)await assert.rejects(run(),{code:'DEPLOYMENT_OWNER_UNRESOLVED'});
 else assert.equal((await run()).workspace.records,3);
});
test('a final backup is restore-tested and rechecked when writes arrive in the shutdown window',async t=>{
 const options=fixture(t);const rehearsal=await rollout.rehearseUpgrade(options,async()=>{});
 modify(options.database,`UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[0].amount',4001)`);
 const saved=await rollout.createUpgradeBackup({...options,from:'v2',to:'v3',operationId:randomUUID()});
 assert.equal(saved.restoredCopy,true);
 const source=rollout.observeWorkspace(saved.path);assert.notEqual(source.digest,rehearsal.workspace.digest);
 let amount;const final=await rollout.rehearseUpgrade({...options,database:saved.path,filename:'app.sqlite'},async work=>{
   const db=new DatabaseSync(path.join(work,'app.sqlite'),{readOnly:true});
   try{amount=db.prepare(`SELECT json_extract(field_work_rows0,'$[0].amount') AS amount FROM entity_work_r0`).get().amount;}finally{db.close();}
 });
 assert.equal(amount,4001);assert.equal(final.workspace.digest,source.digest);
});
test('changes to an account attribute outside the public receipt are detected without recording its value',async t=>{
 const options=fixture(t);const alter=`ALTER TABLE aisep_auth_users ADD COLUMN preferred_language TEXT DEFAULT 'unpublished';`;
 modify(options.database,alter);const db=new DatabaseSync(options.database,{readOnly:true});
 try{options.schemaSql=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table'").all().map(t=>t.sql).join(';');}finally{db.close();}
 await assert.rejects(rollout.rehearseUpgrade(options,async work=>modify(path.join(work,'app.sqlite'),`UPDATE aisep_auth_users SET preferred_language='other'`)),{code:'DEPLOYMENT_REHEARSAL_CHANGED_DATA'});
 assert.doesNotMatch(JSON.stringify(await rollout.rehearseUpgrade(options,async()=>{})),/unpublished/);
});
test('a stopped upgrade failure never reports that the previous installation is still running',()=>{
 const message=lifecycleError({code:'DEPLOYMENT_STOPPED_RECHECK_FAILED'},'zh-CN');assert.match(message,/已停止/);assert.match(message,/备份|旧数据/);
});

// Synthetic declarations mirror the two exact confirmed workspaces. There is
// no way to supply these declarations through the user's deployment request.
function authorChange(){
 const model={id:'space.llm.workspace.materialized',entities:[{id:'entity.work.r0',fields:[{id:'field.work.rows0',valueType:{kind:'list',elementType:{kind:'record',fields:
  ['id','author','f1','flag1','amount'].map(id=>({id,valueType:{kind:id==='flag1'?'bool':id==='amount'?'integer':'text'}}))}}}]}],constraints:[],actions:[]};
 const next=structuredClone(model);next.entities[0].fields[0].valueType.elementType.fields.push({id:'flag2',valueType:{kind:'bool'},nullable:false});
 next.actions.push({id:'action.work.add0',effects:[{fieldId:'field.work.rows0',value:{right:{items:[{fields:{flag2:{op:'literal',value:false}}}]}}}]});
 return {previous:model,next};
}
const projectDeleted=`UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[0].flag2',json('false'),'$[1].flag2',json('false'))`;
test('approved false-valued extension is rehearsed on a copy. Existing identities, amounts, links and states are exact',async t=>{
 const options={...fixture(t),models:authorChange(),queries:authorQueries},before=rollout.observeWorkspace(options.database);
 const trial=await rollout.rehearseUpgrade(options,async work=>modify(path.join(work,'app.sqlite'),projectDeleted));
 assert.deepEqual(trial.workspace,before);assert.deepEqual(rollout.observeWorkspace(options.database),before);
 assert.deepEqual(trial.appended,[{store:'field.work.rows0',columns:['flag2']}]);
 for(const sql of ['',projectDeleted+`;UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[0].flag2',json('true'))`,
  projectDeleted+`;UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[0].amount',0)`,
  projectDeleted+`;UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[1].author','id-a')`,
  projectDeleted+`;UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[1].flag1',json('true'))`,
  projectDeleted+`;UPDATE entity_work_r1 SET field_work_rows1=json_set(field_work_rows1,'$[0].parentId','b')`]){
  await assert.rejects(rollout.rehearseUpgrade(options,async work=>modify(path.join(work,'app.sqlite'),sql||'SELECT 1')),{code:'DEPLOYMENT_REHEARSAL_CHANGED_DATA'});
 }
});
test('appending the removal flag cannot relabel an old column or conceal a malformed record',async t=>{
 const options={...fixture(t),models:authorChange(),queries:authorQueries};
 modify(options.database,`UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[0].flag2',json('true'))`);
 await assert.rejects(rollout.rehearseUpgrade(options,async work=>modify(path.join(work,'app.sqlite'),projectDeleted)),{code:'DEPLOYMENT_REHEARSAL_CHANGED_DATA'});
});

test('the last rehearsal compares the saved snapshot against the installed data, even if the trial itself stays unchanged',async t=>{
 const options=fixture(t),liveDatabase=options.database,backup=path.join(path.dirname(liveDatabase),'stopped.sqlite');
 fs.copyFileSync(liveDatabase,backup);
 await assert.rejects(rollout.rehearseUpgrade({...options,database:backup,liveDatabase},async()=>{
  modify(liveDatabase,`UPDATE entity_work_r0 SET field_work_rows0=json_set(field_work_rows0,'$[0].amount',234)`);
 }),{code:'DEPLOYMENT_SOURCE_UPDATED'});
});
test('an upgrade must retain the roles of installed accounts, including when there are no posts yet',async t=>{
 const options=fixture(t,{entries:false});
 const run=id=>rollout.rehearseUpgrade({...options,models:{next:{roles:[{id}]}}},async()=>{});
 await assert.rejects(run('editor'),{code:'DEPLOYMENT_ROLE_UNRESOLVED'});
 assert.match(lifecycleError({code:'DEPLOYMENT_ROLE_UNRESOLVED'},'zh-CN'),/角色/);
 assert.equal((await run('reader')).workspace.accounts,2);
});
