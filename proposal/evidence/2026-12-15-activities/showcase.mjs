import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {Store} from '../../../code/agent-v1/server/store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const f=n=>path.join(import.meta.dirname,n),root=f('../../../code/data/studio-activities-showcase');
if(fs.existsSync(root)||fs.existsSync(f('showcase.json')))throw Error('Use a new data directory; keep existing trials.');
const store=new Store({dataRoot:root}),projects=[],now=Date.now();
const items=[['extended','G','写作 · 五日进度'],['retry','C','饮水 · 只给背景'],['retry','F','饮水 · 完整需求'],['first','B','久坐 · 定时提醒'],['first','A','阅读 · 七日合计'],['first','E','打卡 · 只记次数'],['extended','I','包装 · 三日合计'],['extended','H','护眼 · 英文输入']];
for(const [run,key,title] of items){
 const src=JSON.parse(fs.readFileSync(f(run+'.json'),'utf8'));const {id,input,status}=src.cases[key];assert.equal(status,'prototype');
 const source=f('../../../code/'+src.dataDir+'/projects/'+id),dir=store.projectDir(id);
 fs.cpSync(source,dir,{recursive:true,errorOnExist:true,force:false});
 let trial=readPrototypeTrial(dir,{});const original=trial.working;
 const send=payload=>trial=updatePrototypeTrial(dir,{}, {...payload,requestId:`example-${key}-${trial.revision}`,version:trial.version,expectedRevision:trial.revision,working:trial.working});
 send({kind:'reset'});const samples=[];
 const add=(ago,n)=>{
  const date=new Date(now);date.setDate(date.getDate()-ago);
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(date);
  const result=send({kind:'command',actionId:'action.collection.add',input:{'add.date':day,'add.amount':n}});assert.equal(result.last.status,'allowed');samples.push({date:day,amount:n});
 };
 if(key==='G'){add(4,650);add(3,1320);add(2,840);add(1,930);add(0,360);add(0,80);}
 if(key==='C'||key==='F'){add(0,250);add(0,300);}
 assert.equal(trial.activity.original,input);assert.deepEqual(original,trial.working);assert.ok(!trial.activity.enabled);
 assert.deepEqual(readPrototypeTrial(source,{}).working,trial.working);
 store.updateProject(id,project=>({...project,title,updatedAt:new Date(now-1000*projects.length).toISOString()}));
 projects.push({run,key,id,title,working:trial.working,samples,url:`http://127.0.0.1:4338/?lang=${key==='H'?'en':'zh-CN'}&project=${id}`});
}
fs.writeFileSync(f('showcase.json'),JSON.stringify(projects,null,2)+'\n');console.table(projects.map(({key,title,id,samples})=>({key,title,id,rows:samples.length})));
