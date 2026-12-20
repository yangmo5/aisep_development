// Assemble only the synthetic, isolated projects created by this experiment.
import {readFileSync,writeFileSync,cpSync,mkdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {Store} from '../../agent-v1/server/store.mjs';
import {readPrototypeTrial,refreshBusinessEvidence,updatePrototypeTrial} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {trialBackend} from '../../agent-v1/server/core/rdl-v2/storage.mjs';
const root=resolve(import.meta.dirname,'../../..'),tmp=join(root,'tmp/rdl-v2'),ev=join(root,'proposal/evidence/2026-12-20-rdl-v2');
const load=k=>JSON.parse(readFileSync(join(ev,k+'.json'),'utf8'));
const name=process.argv[2]??'studio';assert.match(name,/^studio\d*$/);
const dataRoot=join(tmp,name);mkdirSync(dataRoot);
const store=new Store({dataRoot}),receipts=[];
for(const key of ['brief','a-V2-loom','a-V2-seed','a-V2-cues','a-V2-subtitle','a-V2-kiln']){
 const {pid}=load(key),dir=store.projectDir(pid);
 cpSync(join(tmp,key,'projects',pid),dir,{recursive:true,force:false,errorOnExist:true});
 assert.equal(trialBackend(dir),'rdl-v2');
 const title=key==='brief'?'轻量留言板':load('responses/'+key).rules.title;
 store.updateProject(pid,p=>({...p,title,titleSource:'user'}));
 const info={key,pid,title,seedRecords:0,approvals:0};receipts.push(info);if(key==='brief')continue;
 refreshBusinessEvidence(dir);
 let t=readPrototypeTrial(dir);assert.equal(t.contract.version,'rdl/2');assert.equal(t.revision,0);
 const send=body=>{t=updatePrototypeTrial(dir,{},{version:t.version,expectedRevision:t.revision,requestId:randomUUID(),...body});};
 if(key==='a-V2-kiln'){
  assert.equal(t.contract.peerCheck.status,'passed');
  for(const [participant,work,grams] of [[2,'白瓷碟',36],[1,'青釉杯',17]]){
   send({kind:'role',roleId:'role.r1',participant});const c=t.commands[0],args=[randomUUID(),work,grams];
   send({kind:'command',actionId:c.id,input:Object.fromEntries(c.inputs.map((f,i)=>[f.id,args[i]]))});assert.equal(t.last.status,'allowed');info.seedRecords++;
  }
  send({kind:'role',roleId:'role.r2',participant:1});assert.equal(t.linkedRecords.tables[0].rows.length,2);
 }
 info.contract=t.contract.hash;info.revision=t.revision;info.worldHash=t.worldHash;
}
writeFileSync(join(ev,name+'.json'),JSON.stringify({source:'Isolated copies of live Studio runs. Titles assigned by setup. Synthetic trial inputs only. No decisions or approvals.',receipts},null,2),{flag:'wx'});
console.log(receipts.map(r=>[r.title,r.pid,r.seedRecords]));
