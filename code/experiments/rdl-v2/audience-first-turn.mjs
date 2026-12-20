// Inspect new personal and shared cases against the actual saved work, using fresh temporary copies.
import {cpSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {readPrototypeTrial,updatePrototypeTrial} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const root=resolve(import.meta.dirname,'../../..'),ev=join(root,'proposal/evidence/2026-12-20-audience'),tmp=join(root,'tmp/audience');
const tag=process.argv[2];assert.match(tag,/^\w+$/);const result=[];
for(const source of ['first5-personal','first5-specified','boundchoice-public']){
 const {pid,status}=JSON.parse(readFileSync(join(ev,source+'.json'),'utf8'));assert.equal(status,'prototype');
 const dir=mkdtempSync(join(tmp,'check-'));cpSync(join(tmp,source,'projects',pid),dir,{recursive:true});
 const read=()=>readPrototypeTrial(dir),row={source,calls:0,approvals:0,steps:[]};result.push(row);let t=read();
 const send=body=>{t=updatePrototypeTrial(dir,{},{version:t.version,expectedRevision:t.revision,requestId:randomUUID(),...body});};
 const act=(n,value,expect='allowed')=>{
  const command=t.commands[n],before=t.worldHash,input=Object.fromEntries(command.inputs.map(f=>[f.id,f.id.endsWith('.id')?'first':value]));
  send({kind:'command',actionId:command.id,input});assert.equal(t.last.status,expect);assert.equal(t.worldHash===before,expect==='denied');
  row.steps.push([command.id,expect]);
 };
 const rows=()=>t.linkedRecords.tables[0].rows;
 try{
  assert.equal(rows().length,0);act(0,'周末读书会');assert.equal(rows().length,1);const id=rows()[0].id;
  if(source==='first5-personal'){
   act(1,id);const completed=t.worldHash;act(1,id,'denied');t=read();assert.equal(t.worldHash,completed);assert.equal(rows()[0].id,id);
   act(2,id);assert.equal(rows().length,0);assert.equal(read().worldHash,t.worldHash);
  }else{
   const before=t.worldHash;send({kind:'role',roleId:'role.r1',participant:2});t=read();assert.equal(t.worldHash,before);
   assert.equal(t.participant,2);assert.equal(rows()[0].id,id);assert.ok(Object.values(rows()[0]).includes('周末读书会'));assert.equal(t.contract.peerCheck.status,'passed');row.peerSawSameEntry=true;
  }
  row.status='passed';
 }catch(e){row.status='failed';row.failure=e.message.slice(0,140);process.exitCode=1;}
}
console.log(result);writeFileSync(join(ev,tag+'.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
