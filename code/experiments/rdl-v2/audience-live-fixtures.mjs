// Copy only the two empty synthetic projects from the real model runs. Never replace an existing project.
import {readFileSync,writeFileSync,cpSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {Store} from '../../agent-v1/server/store.mjs';
import {readPrototypeTrial,updatePrototypeTrial,refreshBusinessEvidence} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const root=resolve(import.meta.dirname,'../../..'),tmp=join(root,'tmp/audience'),ev=join(root,'proposal/evidence/2026-12-20-audience');
const dataRoot=join(tmp,'release'),store=new Store({dataRoot}),projects=[];
const output=join(ev,'live-fixtures.json');assert.ok(!existsSync(output));
for(const [key,title] of [['cold-quota','合唱团 · 活动名额'],['corrected-review','留言板 · 审核后公开']]){
 const {pid,status,mode}=JSON.parse(readFileSync(join(ev,key+'.json'),'utf8'));
 assert.equal(status,'prototype');assert.equal(mode,'live');assert.match(pid,/^p_\d{8}_[a-f0-9]+$/);
 const dir=store.projectDir(pid);assert.ok(!existsSync(dir));
 cpSync(join(tmp,key,'projects',pid),dir,{recursive:true,force:false,errorOnExist:true});
 store.updateProject(pid,p=>({...p,title,titleSource:'user'}));refreshBusinessEvidence(dir);
 let t=readPrototypeTrial(dir);assert.equal(t.contract.version,'rdl/2');assert.equal(t.revision,0);
 const send=body=>{t=updatePrototypeTrial(dir,{},{version:t.version,expectedRevision:t.revision,requestId:randomUUID(),...body});};
 const act=(name,args)=>{const c=t.commands.find(op=>op.id==='action.rules.'+name);
  const input=Object.fromEntries(c.inputs.map(f=>[f.id,f.id.endsWith('.id')?randomUUID():args[f.id.split('.').at(-1)]]));
  assert.ok(!Object.values(input).includes(undefined));send({kind:'command',actionId:c.id,input});assert.equal(t.last.status,'allowed');};
 if(key==='cold-quota'){
  act('createActivity',{name:'冬季音乐会',capacity:8});act('createActivity',{name:'周六排练',capacity:6});
  const activityId=t.linkedRecords.tables[0].rows.find(r=>r.name==='冬季音乐会').id;
  act('register',{activityId,group:'女高音组',headcount:3});assert.equal(t.linkedRecords.tables[0].rows.find(r=>r.id===activityId).remaining,5);
 }else{
  act('submit',{content:'周六的图书交换会在几楼？'});send({kind:'role',roleId:'role.r1',participant:2});
  act('submit',{content:'我可以带几本旧书来分享。'});send({kind:'role',roleId:'role.r2',participant:1});
  assert.equal(t.contract.peerCheck.status,'passed');assert.equal(t.linkedRecords.tables[0].rows.length,2);
 }
 projects.push({key,pid,title,rows:t.linkedRecords.tables.map(x=>x.rows.length),revision:t.revision,worldHash:t.worldHash,contract:t.contract.hash});
}
writeFileSync(output,JSON.stringify({source:'Copies of model outputs, seeded with synthetic trial data. Titles assigned by setup.',calls:0,approvals:0,projects},null,2)+'\n',{flag:'wx'});
console.log(projects.map(r=>[r.title,r.pid,r.rows]));
