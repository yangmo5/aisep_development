import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCollection} from '../server/core/collection-draft.mjs';
import {collectionViewContract} from '../server/core/collection-view.mjs';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
const collection={title:'评估',record:'选项',fields:['名称','速度','质量','重量'].map((label,i)=>({label,kind:i?'integer':'text'})),states:[],edit:true,remove:true};
const chart='调指标时对比雷达图形状，勾选叠加对比但最多同时显示三套。';
const plot='做一张散点图，允许勾选，最多同时对比2项。';
for(const [source,limit] of [[chart,3],[plot,2],['Compare items in a chart, show at most 4 items at once.',4]])test('display selection is not a field bound '+limit,()=>{
 const result=normalizeCollection(collection,source);assert.equal(result.compareLimit,limit);assert.equal(result.fields.some(f=>f.max!==undefined),false);
 const contract=collectionViewContract({projectId:'a',basis:'v',plan:result,request:source});assert.deepEqual(contract.declaration.commands,{});assert.match(contract.semantics.rows,/selected/i);
});
test('numeric field bound and display-only limit can coexist',()=>{
 const result=normalizeCollection(collection,'重量最多20，'+plot);assert.equal(result.compareLimit,2);assert.equal(result.fields[3].max,20);
 for(const text of ['最多保存3条记录，画散点图','画雷达图，最多同时显示三套，每天最多提交两条。','做对比图，最多同时对比3项，最多同时对比4项。'])assert.throws(()=>normalizeCollection(collection,text));
});
test('preserve the complete original in the RDL and hand visuals only a selection',async()=>{
 const w=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({collection,interaction:'勾选三项对比'})})},prepareIntake:async p=>({fallback:p.shortcut?.reason})},{});
 const intake=await w.prepareIntake({text:chart});assert.equal(intake.receipt?.kind,'unified',JSON.stringify(intake));
 const built=await w.draft({text:chart,sourceBundle:{userMessages:[chart]}});assert.equal(built.draft.inputText,chart);assert.equal(built.meta.collection.compareLimit,3);
});
test('a different multi-value input is not a chart limit',()=>{
 for(const s of ['负责人最多选择2人','最多对比3套，标签最多选择3个','名称最多显示2个'])assert.throws(()=>normalizeCollection(collection,'勾选对比雷达图，'+s));
 for(const s of ['最多对比3套方案','最多同时显示3条数据'])assert.equal(normalizeCollection(collection,'雷达图对比，'+s).compareLimit,3);
});

test('comparison plot is pending while native record management is already available and is not restarted by a retry or a read',async t=>{
 const {startServer}=await import('../server/index.mjs'),{httpJson}=await import('./helpers.mjs');
 const {createTempDir,removeTempDir}=await import('./helpers.mjs');
 const release=Promise.withResolvers();let calls=0;
 const dataRoot=createTempDir('workspace-http-');const app=await startServer({port:0,dataRoot,env:{},loadEnv:false,unifiedIntake:true,engine:'v2',canonicalNarrative:true,narrativeGate:'advisory',enableTitleGeneration:false,requirementsWorkflow:{mode:'workflow-v3'},modelClient:{defaultSelection:{},async chat(messages){
   if(++calls===1)return {content:JSON.stringify({collection,interaction:'按已选择的记录绘制雷达图'})};
   const {declaration}=JSON.parse(messages.at(-1).content);await Promise.race([release.promise,new Promise(resolve=>setTimeout(resolve,1500))]);
   return {content:JSON.stringify({version:declaration.version,html:'<p id="info"></p>',css:'',js:'const rows=await view.query("rows", {});ui.text("info",String(rows.length));'}),usage:{total_tokens:1023}};
 }}});
 t.after(async()=>{release.resolve();await app.close();removeTempDir(dataRoot);});
 const request=async(path,body)=>{const res=await httpJson(app.baseUrl,path,body?{method:'POST',body}:{});assert.equal(res.status,200);return res.json;};
 const project=(await request('/api/projects',{title:'轮换查看'})).project.id,api='/api/projects/'+project+'/requirement-space';
 const body={requestId:'turn.custom',intent:'requirements',quickPrototype:true,text:chart};
 const {turn}=await request(api+'/conversation',body);assert.equal(turn.status,'prototype');assert.equal(calls,2);
 assert.equal(turn.result.meta.calls,1);assert.ok(turn.result.meta.deferredView);
 const bench=await request(api+'/workbench');assert.equal(bench.trialView?.pending,true);assert.equal(bench.trialView.basis,turn.result.draftHash);
 const poll=()=>request(api+'/conversation?workspaceView='+turn.result.draftHash);const inFlight=await poll();assert.equal(inFlight.pending,true);assert.ok(Number.isFinite(inFlight.elapsedMs));
 assert.equal((await request(api+'/trials')).queries[0].id,'query.collection.list');
 assert.deepEqual((await request(api+'/conversation?progress=turn.custom')),{running:false});
 release.resolve();let ready;for(let i=0;i<60;i++){ready=await poll();if(!ready.pending)break;await new Promise(r=>setTimeout(r,25));}
 assert.equal(ready.ok,true);assert.equal(ready.meta.usage.total_tokens,1023);assert.ok(ready.elapsedMs>=inFlight.elapsedMs);assert.equal((await poll()).elapsedMs,ready.elapsedMs);
 await request(api+'/conversation',body);assert.equal((await request(api+'/workbench')).trialView.ok,true);assert.equal(calls,2);
});

import {studioReply} from '../ui/shared/conversation-content.js';
import {checkedWorkspaceView,scheduleWorkspaceView} from '../server/core/workspace-visual.mjs';
test('a comparison reply remains true after the chart has finished or failed',()=>{
 const turn={status:'prototype',result:{meta:{deferredView:chart,collection:{...collection,compareLimit:3}}}};
 for(const locale of ['en','zh-CN']){
   const reply=studioReply(turn,locale);assert.match(reply,/3/);assert.doesNotMatch(reply,/正在绘制|will appear/);
 }
});
test('a failed deferred chart keeps its own usage without starting another request',async t=>{
 const {createTempDir,removeTempDir}=await import('./helpers.mjs');
 const dir=createTempDir('failed-view-');t.after(()=>removeTempDir(dir));
 const turn={status:'prototype',result:{draftHash:'basis-a',meta:{deferredView:chart,collection:normalizeCollection(collection,chart)}}};
 let calls=0;const client={async chat(){calls++;return {content:'broken',usage:{total_tokens:17}};}};
 scheduleWorkspaceView(dir,'example',turn,client);
 let state;for(let i=0;i<60;i++){
   state=checkedWorkspaceView(dir,turn,'example');if(!state.pending)break;await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.equal(state.ok,false);assert.equal(state.meta?.usage?.total_tokens,17);assert.equal(state.meta.calls,1);
 assert.equal(state.fragment,undefined);assert.equal(state.request,undefined);
 scheduleWorkspaceView(dir,'example',turn,client);assert.equal(calls,1);
});
