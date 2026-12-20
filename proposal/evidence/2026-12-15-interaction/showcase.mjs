// Make new Studio copies of two first turns. Only trial commands populate the short copy.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const f=n=>path.join(import.meta.dirname,n),read=n=>JSON.parse(fs.readFileSync(f(n),'utf8'));
const {options}=readStudioConfig({overrides:{port:0,dataDir:'data/studio-interaction-showcase'}});
assert.equal(process.argv[2],'--create');assert.ok(!fs.existsSync(options.dataRoot));assert.ok(!fs.existsSync(f('showcase.json')));
const list=[];
for(const [label,name,store,title] of [['short','../2026-12-15-forum-v01/short','studio-forum-v01-short','留言板 · 多人试用'],['full','paired2','studio-interaction-paired2','留言板 · 完整规格']]){
 const {id,status,finished}=read(name+'.json');assert.match(id,/^p_\d+_[a-z0-9]+$/u);assert.ok(finished);
 const source=f(`../../../code/data/${store}/projects/${id}`);
 fs.cpSync(source,path.join(options.dataRoot,'projects',id),{recursive:true,errorOnExist:true,force:false,filter:n=>!fs.lstatSync(n).isSymbolicLink()&&!path.basename(n).startsWith('.env')});
 list.push({id,label,status,title,store,url:`http://127.0.0.1:4341/?lang=zh-CN&project=${id}`});
}
const app=await startServer(options);let calls=0;
try{
 app.modelClient.chat=async()=>{calls++;throw Error('No models during setup')};
 for(const row of list){
  const r=await fetch(app.baseUrl+'/api/projects/'+row.id+'/title',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:row.title})});assert.equal(r.status,200);
  const dir=app.store.projectDir(row.id);
  if(row.label==='short'){
   let t=readPrototypeTrial(dir,{});assert.ok(t.history.every(h=>h.kind==='query' && h.before===h.after));assert.equal(t.linkedRecords.tables[0].rows.length,0);row.initialRevision=t.revision;assert.equal(t.flowCheck.status,'passed');
   row.operations=[];
   const send=payload=>{t=updatePrototypeTrial(dir,{},{version:t.version,expectedRevision:t.revision,requestId:randomUUID(),...payload});
    if(payload.kind==='command')assert.equal(t.last.status,'allowed');
    row.operations.push({kind:payload.kind,action:payload.actionId,participant:t.participant,revision:t.revision});};
   const act=(op,values)=>{const actionId='action.'+op;send({kind:'command',actionId,roleId:t.roleId,participant:t.participant,input:Object.fromEntries(Object.entries(values).map(([k,v])=>['input.'+actionId+'.'+k,v]))})};
   const join=username=>{const demo={username,credential:randomUUID()};act('account.register',demo);act('account.login',demo)};
   join('demo-writer');
   act('messages.publishTopic',{messageId:randomUUID(),title:'周末徒步路线',body:'周六早上九点从地铁站出发，沿河走到植物园。有人一起吗？'});
   const topic=randomUUID();
   act('messages.publishTopic',{messageId:topic,title:'周五读书会',body:'这周五晚上七点在一楼活动室见。大家想分享哪本书？'});
   send({kind:'role',roleId:'role.member',participant:2});join('demo-reader');
   act('messages.reply',{messageId:randomUUID(),parentMessageId:topic,body:'我带《小王子》，想聊聊不同年龄读它的感受。'});
   const table=t.linkedRecords.tables[0];assert.equal(table.rows.length,3);assert.equal(new Set(table.rows.map(r=>r.authorId)).size,2);
   row.trial={synthetic:true,working:t.working.hash,topics:2,children:1,selected:t.participant,revision:t.revision};
  }
  for(const leaf of ['conversation.json',...(row.label==='short'?['space.json']:[])]){
   const key=`projects/${row.id}/dsl/requirement-space/${leaf}`;
   assert.deepEqual(fs.readFileSync(path.join(options.dataRoot,key)),fs.readFileSync(f(`../../../code/data/${row.store}/`+key)));
  }
  row.modelCalls=calls;row.engineeringRuns=app.store.listRuns(row.id).filter(r=>r.scope!=='requirements_candidate_only').length;assert.equal(row.engineeringRuns,0);
 }
 assert.equal(calls,0);fs.writeFileSync(f('showcase.json'),JSON.stringify(list,null,2)+'\n');console.log(list.map(r=>[r.title,r.url,r.trial]));
}finally{await app.close()}
