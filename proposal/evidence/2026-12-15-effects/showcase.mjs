import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {sha} from '../2026-12-15-probes/inputs.mjs';
const f=(...parts)=>path.resolve(import.meta.dirname,...parts),read=n=>JSON.parse(fs.readFileSync(f(n),'utf8')),write=(name,value)=>fs.writeFileSync(f(name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const [flag,name='showcase']=process.argv.slice(2);assert.equal(flag,'--create');assert.match(name,/^[a-z0-9]+$/);
const {options}=readStudioConfig({overrides:{port:0,dataDir:`data/studio-effects-${name}`}});assert.ok(!fs.existsSync(options.dataRoot)&&!fs.existsSync(f(name+'.json')));
const localDay=d=>{const t=new Date();return new Date(Date.UTC(t.getFullYear(),t.getMonth(),t.getDate()+d)).toISOString().slice(0,10);};
const today=localDay(0),yesterday=localDay(-1),tomorrow=localDay(1);
const rows={A:[['本机样例站','http://127.0.0.1:4343/?lang=zh-CN']],B:[['AISEP 中文首页','http://127.0.0.1:4343/?lang=zh-CN'],['AISEP English','http://127.0.0.1:4343/?lang=en']],
  C:[[yesterday,3],[today,20],[today,22]],D:[[yesterday,2100],[today,2000],[today,2200]],E:[['深海蓝','#2255CC'],['琥珀','#F1B640']],
  F:[['东侧采风点','31.2304','121.4737'],['西侧采风点','31.2250','121.3600']],G:[[600,660],[780,840]],H:[['甲',today,true],['乙',today,false],['乙',tomorrow,true]],
  I:[['harbor','港湾'],['tide','潮汐']],K:[['短笺','## 小记\n**标题**']],L:[['甲',0],['乙',1],['丙',2]],M:[['晚班',1],['晚班','甲'],['晚班','乙']],
  N:[['00:00:01,100','00:00:03,200','这句可以修改'],['00:00:03,250','00:00:05,450','请保留这一句。']],O:[[yesterday,10000,'1',480],[today,11500,'1',480]],
  P:[['青釉杯',3650]],Q:[['青釉杯',3650]],R:[[275]]};
const titles={T:'暂停与累计',O:'电表日用量',E:'配色收藏',I:'单词翻面',A:'网址登记',B:'点标题打开',C:'编织行数',D:'鱼缸水温',F:'地图采风点',G:'摄影棚预约',H:'舞蹈班点名',J:'音效试听',K:'实时预览',L:'三代家谱',M:'小班候补',N:'字幕校对',P:'陶艺价目表',Q:'价目表导出',R:'跑步距离'};
const app=await startServer(options),list=[];let calls=0;app.modelClient.chat=async()=>{calls++;throw Error('Read-only models')};
try{for(const key of 'ACRPHGLJTKENFOIBDMQ'){
 const src='GHJL'.includes(key)?'../2026-12-15-probes/'+('GH'.includes(key)?'first-':'next-')+key:({M:'fast',T:'timer',E:'fixed'}[key]??'trial')+'-'+key,j=read(src+'.json');assert.ok(!j.cut&&j.finished&&['prototype','intake-clarification'].includes(j.status));assert.match(j.id,/^p_\d+_[a-z0-9]+$/);
 const q='projects/'+j.id,source=f(`../../../code/${j.dataDir}/${q}`),target=path.join(options.dataRoot,q),dsl='/dsl/requirement-space/';
 fs.cpSync(source,target,{recursive:true,errorOnExist:true,force:false,filter:n=>!fs.lstatSync(n).isSymbolicLink()&&!path.basename(n).startsWith('.env')});
 const title=key+' · '+titles[key];const res=await fetch(app.baseUrl+'/api/projects/'+j.id+'/title',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({title})});assert.equal(res.status,200);
 const row={key,title,id:j.id,src,status:j.status,url:`http://127.0.0.1:4343/?lang=zh-CN&project=${j.id}`,operations:[]};
 if(j.status==='prototype'){
  const w=JSON.parse(fs.readFileSync(target+dsl+'space.json','utf8'));let t=readPrototypeTrial(target,{});row.working=t.working.hash;
  assert.ok(t.history.every(h=>h.kind==='query'&&h.before===h.after));
  for(const [i,values] of (rows[key]??[]).entries()){
   const op=w.base.model.actions[key==='M'?[0,1,1,2][i]:0];const input=Object.fromEntries(op.inputFields.map((p,n)=>[p.id,values[n]]));assert.equal(op.inputFields.length,values.length);
   t=updatePrototypeTrial(target,{},{kind:'command',version:t.version,expectedRevision:t.revision,requestId:randomUUID(),roleId:t.roleId,...(t.participant?{participant:t.participant}:{}),actionId:op.id,input});
   assert.equal(t.last.status,'allowed');row.operations.push({action:op.id,values,result:t.last.status});
  }
  row.revision=t.revision;row.flow=t.flowCheck?.status;
 }
 for(const leaf of ['conversation.json',...(j.status==='prototype'?['space.json']:[])]){const path=dsl+leaf;assert.deepEqual(fs.readFileSync(target+path),fs.readFileSync(source+path));row[leaf]=sha(fs.readFileSync(target+path));}
 row.engineeringRuns=app.store.listRuns(j.id).filter(r=>r.scope!=='requirements_candidate_only').length;row.modelCalls=calls;assert.equal(row.engineeringRuns,0);assert.equal(calls,0);list.push(row);console.log(row.title,row.url,row.flow);
}write(name+'.json',list);}finally{await app.close()}
