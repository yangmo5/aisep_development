import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const load=p=>import(pathToFileURL(resolve('code',p)).href);
const {readStudioConfig}=await load('studio-config.mjs');
const {startServer}=await load('agent-v1/server/index.mjs');
const {httpJson}=await load('agent-v1/tests/helpers.mjs');
const here=import.meta.dirname;
const list={focus:'给各个小组登记作品，选一个小组就能查看和添加它的作品。请在列表上方做一个聚光灯视图，每次只显示一个小组的名字和作品数，点「下一组」轮流看。',bubble:'想登记各果园和对应的采摘记录。果园有名字、面积和树龄，采摘时填重量。用一个气泡图看各果园，横轴面积，纵轴树龄，气泡大小表示采摘记录条数。',english:'I run a print studio. Register workshops, then add people to the selected workshop. At most six people per workshop. Group workshop cards by instructor.',plain:'布展员登记展柜，选中展柜只看对应展品，可以往里面登记展品。',capped:'布展员登记展柜，选中展柜只看对应展品，可以往里面登记展品。每个展柜最多放两件展品，第三件拒绝登记。',classes:'我办培训班，想登记班级和每个班的报名名单，每个班最多20人，满了禁止继续报名。按课程分组显示班级卡片。',loans:'摄影社要登记成员和各自借用的器材，每个成员最多同时借两台设备，归还后可以再借。',orders:'车间想按工单分批登记完工。每张工单填名称和计划数量，登记每批的本次数量。累计完工不能超过计划数量。请显示剩余量和每单的进度。',fresh:'做个标本盒登记，点开每个标本盒能登记和查看里面的岩样，每个标本盒最多放三份岩样。用蓝色卡片显示余量。',chart:'登记园区和园区里的树木，选一个园区只看它的树，可以继续种树。请画一个横向条形图比较各园区的树木数量。'};
if(process.argv[2]!=='--live')throw Error('Use --live and specific case ids.');
for(const id of process.argv.slice(3)){
 const text=list[id.split('-')[0]],dest=join(here,id+'.json');assert.ok(text);if(existsSync(dest))continue;
 const dataRoot=mkdtempSync(join(tmpdir(),'aisep-working-'));
 const {options}=readStudioConfig({overrides:{port:0,dataDir:dataRoot}});options.enableTitleGeneration=false;
 const app=await startServer(options);const started=Date.now(),record={id,text,requests:[],started:new Date().toISOString()};
 try{
 const m=app.modelClient;assert.equal(m.defaultSelection.model,'deepseek-flash');assert.equal(m.defaultSelection.reasoningEffort,'high');m.config.maxRetries=0;
 m.config.fetchImpl=async(url,init)=>{assert.match(url,/^https:\/\/api\.deepseek\.com\/(?:v1\/)?chat\/completions$/);const b=JSON.parse(init.body);
 if(record.requests.length>=(/^(chart|bubble|focus)/.test(id)?2:1)){record.stopped=true;throw Error('Stopped at the experiment budget.');}
 const q={model:b.model,effort:b.reasoning_effort};record.requests.push(q);const t=Date.now();
 const res=await fetch(url,{...init,redirect:'error',signal:AbortSignal.any([init.signal,AbortSignal.timeout(id.startsWith('focus')?240000:90000)].filter(Boolean))});q.http=res.status;
 if(res.ok){const d=await res.clone().json();q.usage=d.usage;q.answer=d.choices[0].message.content;}q.ms=Date.now()-t;return res;};
 const project=(await httpJson(app.baseUrl,'/api/projects',{method:'POST',body:{title:'本机试验'}})).json.project.id;
 const api=`/api/projects/${project}/requirement-space`;
 const response=await httpJson(app.baseUrl,api+'/conversation',{method:'POST',body:{requestId:'turn.first',intent:'requirements',quickPrototype:true,text}});
 record.prototypeMs=Date.now()-started;const turn=response.json?.turn;record.turn={status:turn?.status,code:turn?.result?.code,readiness:turn?.result?.readiness,workspace:turn?.result?.meta?.workspace,display:turn?.result?.meta?.display,view:turn?.result?.meta?.trialView?.ok};
 if(turn?.status==='prototype'){const v=(await httpJson(app.baseUrl,api+'/trials')).json;record.flows=v.flowCheck.scenarios.map(s=>[s.name,s.status]);record.links=v.linkedRecords?.tables[0]?.related.length;
 if(turn.result?.meta?.deferredView){for(let j=0;j<248;j++){
 const data=await httpJson(app.baseUrl,api+'/conversation?workspaceView='+turn.result.draftHash);
 if(!data.json.pending){record.drawing={status:data.status,ok:data.json.ok,ms:data.json.elapsedMs};break;}
 await new Promise(r=>setTimeout(r,1000));}}
 }
 }catch(error){record.error=error.code??error.name}finally{record.ms=Date.now()-started;await app.close();writeFileSync(dest,JSON.stringify(record,null,2)+'\n',{flag:'wx'});console.log(id,record.turn?.status,record.requests.length,record.turn?.readiness?.status,record.ms,record.stopped,record.error);}
}
