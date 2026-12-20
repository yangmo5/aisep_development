import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {pathToFileURL} from 'node:url';
import {buildApplicationScaffold} from '../../../code/agent-v1/server/harness/application-scaffold-seeder.mjs';
import {restoreUpgradeCopy} from '../../../code/agent-v1/server/core/application-upgrade-backup.mjs';
import {historicalCharges} from '../../../code/agent-v1/server/core/transaction-change.mjs';
const project=path.resolve(import.meta.dirname,'../../../code/data/studio-engineering-1217b/projects/p_20261216_9c0f43');
const read=f=>JSON.parse(fs.readFileSync(path.join(project,f)));
const fixture=run=>{
 const source=read('runs/'+run+'/harness/attempt-1/inputs/development-input.json');
 const id=read('runs/'+run+'/run.json').rdl.packageIdentity.baselineId;
 const {bundle}=read('dsl/requirement-space/requirements-release/versions/'+id+'.json');
 return {profile:source.applicationProfile,specification:bundle.packageV4.specification,developmentInput:source};
};
const priorFixture=fixture('r_mxqf5r7k_1fb1'),current=fixture('r_mxqfu51r_ec85');
async function prepare(t,prior=true){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-historical-'));let db;t.after(()=>{db?.close();assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert.match(path.basename(dir),/^aisep-historical-[a-zA-Z0-9]{6}$/);fs.rmSync(dir,{force:true,recursive:true,maxRetries:3})});
 const s=buildApplicationScaffold({...current,...(prior?{priorFixture}:{})});
 for(const f of s.files){const out=path.join(dir,f.path);fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,f.bytes)}
 const data=path.join(dir,'data');fs.mkdirSync(data);
 const record=read('deployment-application-backups/2962a17c-9542-4b39-88c4-c1790410387d.json');
 await restoreUpgradeCopy(record,path.join(data,'application.sqlite'));
 const repo=await import(pathToFileURL(path.join(dir,'application/lib/repository.mjs')));
 const {openDatabase}=await import(pathToFileURL(path.join(dir,'application/lib/db.mjs')));db=openDatabase(data);
 return {dir,repo,db,world:()=>repo.loadWorld(db)};
}
const field='field.receivable.rows',role={roles:['role.nurse'],actorId:'qa-staff'};
const input=(action,values)=>Object.fromEntries(Object.entries(values).map(([k,v])=>['input.'+action+'.'+k,v]));
test('the exact adopted predecessor fixes the previous fee and allows new transactions after upgrade',async t=>{
 assert.deepEqual([...historicalCharges(priorFixture.specification.model,current.specification.model)],[[field,20]]);
 const {dir,repo,db,world}=await prepare(t);const before=world();assert.deepEqual(before[field].map(r=>r.amount),[80,70,140]);
 assert.match(fs.readFileSync(path.join(dir,'application/server.mjs'),'utf8'),/migrateStoredRecords\(db\)/);
 repo.migrateStoredRecords(db);repo.migrateStoredRecords(db);
 assert.deepEqual(world(),{...before,[field]:before[field].map(r=>({...r,appliedBaseFee:20}))});
 const run=(a,values)=>repo.executeCommand(db,a,input(a,values),role);
 const register=orderNo=>run('action.order.register',{orderNo,pet:'小满',vaccine:'猫三联',batchNo:'V-A',vaccinationDate:'2026-12-17',doseCount:1});
 assert.equal(register('NEW').status,'allowed');assert.equal(register('EXPIRED').status,'allowed');
 assert.equal(run('action.order.confirm',{orderNo:'NEW',windowStart:540,windowEnd:779}).status,'allowed');
 const frozen=world();assert.deepEqual(frozen[field].map(r=>[r.amount,r.appliedBaseFee]),[[80,20],[70,20],[140,20],[85,25]]);
 assert.equal(run('action.order.confirm',{orderNo:'EXPIRED',windowStart:540,windowEnd:780}).status,'denied');
 repo.migrateStoredRecords(db);assert.deepEqual(world(),frozen);
});
test('invalid old amount blocks migration before any write, including a partial backfill',async t=>{
 const {repo,db,world}=await prepare(t);const bad=world();bad[field][2].amount=161;repo.saveWorld(db,bad);
 assert.throws(()=>repo.migrateStoredRecords(db),/historical|constraint/iu);assert.deepEqual(world(),bad);
});
test('no accepted predecessor cannot silently assign today’s fee to a legacy row',async t=>{
 const {repo,db,world}=await prepare(t,false);const before=world();assert.throws(()=>repo.migrateStoredRecords(db),/predecessor/iu);assert.deepEqual(world(),before);
});
