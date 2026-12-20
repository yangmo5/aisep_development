import test from 'node:test';
import assert from 'node:assert/strict';
import {canStartCollection,withCollectionIntake} from '../agent-v1/server/core/collection-intake.mjs';
const source='记下每个样本的名称和重量（克），用气泡图展示。';
const plan={title:'样本表',record:'样本',fields:[{label:'名称',kind:'text',required:true},{label:'重量（克）',kind:'decimal',scale:2,required:true}],states:[],edit:true,remove:false};
const prompt=text=>({text,quickPrototype:true,intent:'requirements'});
async function extract(text,reply=plan,generate){
 const calls=[];
 const workflow=withCollectionIntake({modelClient:{chat:async(messages,tools,options)=>{
  calls.push({messages,options});const packet=messages[1].content;
  const content=calls.length===1?reply:generate?generate(JSON.parse(packet)):{version:JSON.parse(packet).declaration.version,html:'<section id="chart"></section>',css:'section {color:blue}',js:`const rows=await view.query('rows',{});ui.text('chart',String(rows.length));`};
  return {content:JSON.stringify(content),usage:{prompt_tokens:60,completion_tokens:40,total_tokens:100}};
 }},prepareIntake:()=>({full:true})},{projectId:'p_123'});
 const result=await workflow.prepareIntake(prompt(text));
 if(result.full)return {calls,full:true};
 return {calls,draft:await workflow.draft({text,sourceBundle:{userMessages:[text]}})};
}
test('a requested custom visualization uses a scoped read of the live projected rows, after successful compilation',async()=>{
 assert.ok(canStartCollection(prompt(source)));
 const {calls,draft}=await extract(source);assert.equal(calls.length,2);
 const {options,messages}=calls[1];assert.equal(options.maxTokens,undefined);assert.ok(options.requestTimeoutMs>=180000);
 const packet=JSON.parse(messages[1].content);assert.match(JSON.stringify(packet),/重量（克）/u);
 assert.equal(packet.declaration.queries.rows.output[0].f2,'number');assert.equal(packet.declaration.scope,undefined);
 const view=draft.meta.trialView;assert.equal(view.ok,true);assert.equal(view.declaration.scope.projectId,'p_123');assert.deepEqual(view.declaration.commands,{});
 assert.equal(draft.meta.calls,2);assert.equal(draft.meta.usage.total_tokens,200);assert.equal(draft.draft.inputText,source);
});
test('no unasked visual generation, no invented permissions, failed views preserve the editable native list',async()=>{
 for(const text of ['登记样本重量，不需要气泡图','记录每个样本的重量（克）'])assert.equal((await extract(text)).calls.length,1);
 assert.equal((await extract(source,{unsupported:true})).calls.length,1);
 assert.equal(canStartCollection(prompt('记录样本，只有管理员能查看气泡图')),false);
 const {draft}=await extract(source,plan,()=>({}));assert.equal(draft.ok,true);assert.equal(draft.meta.trialView.ok,false);assert.equal(draft.meta.trialView.fragment,null);
});
test('visual feedback stays read-only, including when the user mixes visual and business requests',async()=>{
 const {viewChange,displayRows}=await import('../agent-v1/ui/shared/collection-view.js');
 assert.ok(viewChange('气泡图改成按重量降序排列。'));assert.ok(viewChange('Show a scatter plot of the records.'));
 for(const x of ['改成按单价计费','添加散点图并且删除空白记录','不要雷达图','no chart','不要新的图表','图表中点击进入详情页','增加条形图并发送通知','Add a chart and email the team','把柱状图改成折线图，新增一列成本','访客只能看到自己的条形图','make a chart and allow guests to edit'])assert.equal(viewChange(x),false);
 const fields=[{id:'v',kind:'decimal',scale:3},{id:'p',kind:'money'},{id:'n',kind:'text'}];
 assert.deepEqual(displayRows(fields,[{v:-1250,p:55,n:'A',secret:'x'}]),[{v:-1.25,p:0.55,n:'A'}]);
});
import {createTempDir,removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {startServer} from '../agent-v1/server/index.mjs';
test('Studio pins a view to one project, previews without installing, and reopens only the adopted version',async t=>{
 const dataRoot=createTempDir('studio-view-');const calls=[];
 const app=await startServer({host:'127.0.0.1',port:0,dataRoot,enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},modelClient:{defaultSelection:{},async chat(messages){
  calls.push(messages);const reply=calls.length===1?plan:{version:JSON.parse(messages[1].content).declaration.version,html:`<section id="chart">${calls.length}</section>`,css:'section {color:blue}',js:`const rows=await view.query('rows',{});ui.text('chart',String(rows.length));`};
  return {finishReason:'stop',content:JSON.stringify(reply),usage:{prompt_tokens:3,completion_tokens:2,total_tokens:5}};
 }}});
 t.after(async()=>{await app.close();removeTempDir(dataRoot);});
 const api=async(url,body,status=200)=>{const res=await fetch(app.baseUrl+url,body?{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{});const x=await res.json();assert.ok(status===200?res.ok:res.status===status,JSON.stringify(x).slice(0,260));return x;};
 const {project}=await api('/api/projects',{title:'example'});const base=`/api/projects/${project.id}/requirement-space/`;
 const {turn}=await api(base+'conversation',{...prompt(source),materials:[],requestId:'view-'+crypto.randomUUID()});assert.equal(turn?.status,'prototype',JSON.stringify(turn?.result)?.slice(0,360));
 const first=await api(base+'workbench');assert.ok(first.trialView?.ok,JSON.stringify(first.trialView));assert.equal(first.trialView.declaration.scope.projectId,project.id);assert.equal(calls.length,2);
 const {revision,hash}=first.workingDraft,working={revision,hash},text='气泡图改成按重量降序排列。';
 const url=base+'collection-view';const preview=await api(url,{mode:'preview',working,text});assert.ok(preview.trialView?.ok);
 assert.equal((await api(base+'workbench')).trialView.fragment.sourceHash,first.trialView.fragment.sourceHash);
 const adoption={mode:'adopt',working,text,receipt:preview.receipt,requestId:'apply.'+crypto.randomUUID()};
 await api(url,{...adoption,text:'修改工资'},409);const accepted=await api(url,adoption);
 assert.equal(accepted.revision,revision+1);assert.ok((await api(url,adoption)).replayed);
 const last=await api(base+'workbench');assert.equal(last.trialView.fragment.sourceHash,preview.trialView.fragment.sourceHash);
 assert.notEqual(last.trialView.fragment.sourceHash,first.trialView.fragment.sourceHash);
 assert.equal(first.appliedFeedback,undefined);
 assert.equal(last.appliedFeedback.length,1);assert.equal(last.appliedFeedback[0].text,text);
 assert.ok(Number.isFinite(Date.parse(last.appliedFeedback[0].at)));
 await api(url,{mode:'preview',working,text},409);assert.equal(calls.length,3);
});
test('explicit per-record labels keep their fields, unnamed measurements keep the native history',async()=>{
 const {canStartActivity}=await import('../agent-v1/server/core/activity-intake.mjs');
 for(const t of ['记录样品名称和湿度，湿度有小数。','登记液体名称和温度，记录零下的数值。','Log sample name and temperature.']){
  assert.equal(canStartActivity(prompt(t)),false,t);assert.ok(canStartCollection(prompt(t)),t);
 }
 assert.equal(canStartActivity(prompt('记录每日水温，查看最近七天的趋势。')),true);
});
test('exact anonymous async view wrappers pass the same declaration and syntax checks as a body',async()=>{
 const {validateViewFragment}=await import('../agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs');
 const declaration={version:'v',queries:{rows:{input:{},output:[]}}};declaration.queries.rows.output=['number'];
 const candidate={version:'v',html:'<div id="a"></div>',css:'div{color:black}',js:'async function (view, ui) { const rows=await view.query("rows",{}); ui.text("a",String(rows.length)); }'};
 const valid=validateViewFragment({candidate,declaration});assert.ok(valid.ok,JSON.stringify(valid.error));assert.ok(valid.fragment.js.includes('await view.query'));assert.doesNotMatch(valid.fragment.js,/^async function/);
 for(const js of [candidate.js.replace('"rows"','"missing"'),candidate.js+'; extra()',candidate.js.replace('ui.text','window.alert'),candidate.js.replace('view, ui','other, ui')])assert.equal(validateViewFragment({candidate:{...candidate,js},declaration}).ok,false);
});
test('ordinary observations do not invite a sum across unrelated records',async()=>{
 const {draft}=await extract('记录每个样本的重量（克）');assert.equal(draft.meta.collection.showTotals,false);
 const total=await extract('记录样本重量（克），显示合计。');assert.equal(total.draft.meta.collection.showTotals,true);
});
