import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {read,write,f,sha} from './inputs.mjs';import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const [flag,name='showcase']=process.argv.slice(2);assert.equal(flag,'--create');assert.match(name,/^[a-z0-9]+$/);
const {options}=readStudioConfig({overrides:{port:0,dataDir:`data/studio-probes-${name}`}});assert.ok(!fs.existsSync(options.dataRoot)&&!fs.existsSync(f(name+'.json')));
const rows={A:[['本机样例站','http://127.0.0.1:4342/?lang=zh-CN']],B:[['本机样例站','http://127.0.0.1:4342/?lang=zh-CN']],C:[['2026-12-14',3],['2026-12-15',20],['2026-12-15',22]],D:[['2026-12-14',21],['2026-12-15',20],['2026-12-15',22]],F:[['东侧采风点','31.2304','121.4737'],['西侧采风点','31.2250','121.3600']],G:[[600,660],[630,690],[780,840],[960,900],[990,990]],H:[['甲','2026-12-15',true],['乙','2026-12-15',false],['乙','2026-12-16',true],['乙','2026/12/16',false]],K:[['短笺','**标题**']],L:[['甲',0],['乙',1],['丙',2]],M:[['晚班',1],['晚班','甲'],['晚班','乙'],['晚班','甲']],P:[['青釉杯',3650]],Q:[['青釉杯',36]],R:[['2.75']]};
const titles={A:'网址登记',B:'点标题打开',C:'编织行数',D:'鱼缸水温',F:'地图采风点',G:'摄影棚预约',H:'舞蹈班点名',J:'音效试听',K:'实时预览',L:'三代家谱',M:'小班候补',N:'字幕校对',P:'陶艺价目表',Q:'价目表导出',R:'跑步距离'};
const app=await startServer(options),list=[];let calls=0;app.modelClient.chat=async()=>{calls++;throw Error('Read-only models')};
try{for(const key of 'ANCRPLHGJMQK FBD'.replace(' ','')){
 const src=fs.existsSync(f('next-'+key+'.json'))?'next-'+key:'first-'+key,j=read(src+'.json');assert.ok(!j.cut&&j.finished&&['prototype','intake-clarification'].includes(j.status));assert.match(j.id,/^p_\d+_[a-z0-9]+$/);
 const q='projects/'+j.id,source=f(`../../../code/${j.dataDir}/${q}`),target=path.join(options.dataRoot,q),dsl='/dsl/requirement-space/';
 fs.cpSync(source,target,{recursive:true,errorOnExist:true,force:false,filter:n=>!fs.lstatSync(n).isSymbolicLink()&&!path.basename(n).startsWith('.env')});
 const title=key+' · '+titles[key];const res=await fetch(app.baseUrl+'/api/projects/'+j.id+'/title',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({title})});assert.equal(res.status,200);
 const row={key,title,id:j.id,src,status:j.status,url:`http://127.0.0.1:4342/?lang=zh-CN&project=${j.id}`,operations:[]};
 if(j.status==='prototype'){
  const w=JSON.parse(fs.readFileSync(target+dsl+'space.json','utf8'));let t=readPrototypeTrial(target,{});row.working=t.working.hash;
  assert.ok(t.history.every(h=>h.kind==='query'&&h.before===h.after));
  for(const [i,values] of (rows[key]??[]).entries()){
   const op=w.base.model.actions[key==='M'?[0,1,1,2][i]:0];const input=Object.fromEntries(op.inputFields.map((p,n)=>[p.id,values[n]]));assert.equal(op.inputFields.length,values.length);
   t=updatePrototypeTrial(target,{},{kind:'command',version:t.version,expectedRevision:t.revision,requestId:randomUUID(),roleId:t.roleId,...(t.participant?{participant:t.participant}:{}),actionId:op.id,input});
   assert.equal(t.last.status,key==='G'&&i===1?'denied':'allowed');row.operations.push({action:op.id,values,result:t.last.status});
  }
  row.revision=t.revision;row.flow=t.flowCheck?.status;
 }
 for(const leaf of ['conversation.json',...(j.status==='prototype'?['space.json']:[])]){const path=dsl+leaf;assert.deepEqual(fs.readFileSync(target+path),fs.readFileSync(source+path));row[leaf]=sha(fs.readFileSync(target+path));}
 row.engineeringRuns=app.store.listRuns(j.id).filter(r=>r.scope!=='requirements_candidate_only').length;row.modelCalls=calls;assert.equal(row.engineeringRuns,0);assert.equal(calls,0);list.push(row);console.log(row.title,row.url,row.flow);
}write(name+'.json',list);}finally{await app.close()}
