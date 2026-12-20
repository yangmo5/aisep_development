import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {hash,hashBytes} from '../hash.mjs';
import {createRunSnapshot,verifyRunSnapshot} from './prototype.mjs';
import {verifyImplementationManifest,implementationRoot} from '../snapshot.mjs';
import {deriveRuntimeFacts} from './runtime-validation-runner.mjs';
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});};
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sourceImport=(snapshot,relative)=>import(pathToFileURL(path.join(snapshot.implementationRoot,'server/dsl',relative)).href);

/** Score a bounded observation projection; retain the complete request in its pinned raw file. */
export function runtimeEvaluationObservation(item){
 if(!item?.rawObservation||item.rawRef?.contentHash!==hash(item.rawObservation)||item.versions?.setupHash!==hash(item.setup))throw new Error('RUNTIME_TRACE_CHANGED');
 const raw=item.rawObservation;
 return {runId:raw.runId,transport:raw.transport,before:raw.before,after:raw.after,response:raw.response,queryResult:raw.queryResult??null,httpStatus:raw.httpStatus??null,responseHeaders:raw.responseHeaders??null,facts:deriveRuntimeFacts(raw,item.setup,null),sourceObservationRef:item.rawRef};
}

export function renderExtensionDashboard(report){
 const processCards=report.processes.map(p=>`<article><h2>${p.kind==='quotation'?'报价':'库存'} Process IR</h2><strong>${escape(p.execution)}</strong><ol>${p.tasks.map(t=>`<li>${escape(t.taskId)}：${escape(t.execution)} · ${escape(t.reuse)}</li>`).join('')}</ol><p>${p.templateSummary.selected} 个模板包，${p.templateSummary.bindings} 条绑定，${p.templateSummary.gaps} 个显式缺口</p><a href="${escape(p.reportRef)}">任务、输入输出和原始观察</a></article>`).join('');
 const screenshots=[...(report.workbench?.uiRuns??[]),...(report.commerceUi?.uiRuns??[])].map(run=>`<article><h2>${escape(run.actorId??'项目工作台')} · ${escape(run.label)}</h2>${run.screenshot?`<a href="${escape(run.screenshotRef)}"><img src="${escape(run.screenshotRef)}" alt="${escape(run.actorId??'项目工作台')}浏览器截图"></a>`:''}</article>`).join('');
 const workspaceCard=report.workbench?.summary?`<article><h2>项目工作台</h2><p>实际界面检查 ${report.workbench.summary.passed} / ${report.workbench.summary.total}；经过模板升级失效、重新审查采用与运行；原文迁移提案保持未采用。</p><a href="workbench/report.json">操作、持久状态与维护证据</a></article>`:'<article><h2>项目工作台</h2><p>浏览器验证 not_run</p></article>';
 const commerce=report.processes.find(p=>p.kind==='inventory')?.verificationSummary;
 return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>AISEP 新架构扩展</title>
 <style>*{box-sizing:border-box}body{background:#f5f3f7;color:#292536;font:15px/1.65 system-ui,'Microsoft YaHei';margin:0}main{max-width:1200px;margin:auto;padding:32px 22px}header,article{background:white;padding:24px;border:1px solid #ded8e5;border-radius:9px;margin-bottom:18px}header{border-top:5px solid #714b67}h1{font-size:30px;margin:5px 0}h2{font-size:19px;margin:0 0 12px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}img{width:100%;border:1px solid #e3dfe8}a{color:#654982;overflow-wrap:anywhere}code,pre{overflow-wrap:anywhere;white-space:pre-wrap}nav{display:flex;gap:20px;flex-wrap:wrap;margin:18px 0}.metric{font-size:25px}small{color:#625b6d}@media(max-width:760px){.grid{display:block}main{padding:15px}header,article{padding:18px}}</style>
 <main><header><small>AISEP · 本地可运行扩展</small><h1>销售、库存、项目工作区与任务执行</h1><p class="metric">${escape(report.execution.status)} · ${report.evaluation.passRate.numerator} / ${report.evaluation.passRate.denominator} 个固定运行场景通过</p><p>18 个受控命令；项目持久化、模板锁与版本历史；实际编译和验证任务；逐场景证据。</p><small>模式 fixture_only · ${escape(report.recordedAt)}</small></header>
 <div class="grid">${processCards}<article><h2>质量验收</h2><p>固定运行场景 ${report.quotation.runtimeCases.passed} / ${report.quotation.runtimeCases.total}；Quality IR ${escape(report.quotation.qualityStatus)}；实现变异 ${report.quotation.mutations.killed} / ${report.quotation.mutations.total} 检出。</p><a href="quotation/index.html">报价规则变化与逐场景证据</a></article>
 <article><h2>销售、库存与开票</h2><p>独立固定交易场景 ${commerce?.passed??0} / ${commerce?.total??0}；浏览器检查 ${report.commerceUi?.summary?.passed??0} / ${report.commerceUi?.summary?.total??0}。</p><p>实际链路：报价确认、分批交付与欠单、两次开票；含权限拒绝、重复请求与显式超物理确认。</p><a href="processes/inventory/report.json">业务交易证据</a> · <a href="commerce-ui/report.json">真实浏览器记录</a></article>${workspaceCard}
 <article><h2>测量范围</h2><p>固定目录和实际原始观察共同给出分母与结果。模型 token／费用未测量；人工作者总投入未测量。</p><a href="evaluation.json">评价分母与测量范围</a></article>${screenshots}</div>
 <article><h2>本轮边界</h2><ul>${report.limitations.map(x=>`<li>${escape(x)}</li>`).join('')}</ul></article><nav><a href="report.json">完整扩展报告</a><a href="implementation-manifest.json">固定源码</a><a href="template-manifest.json">固定模板</a></nav></main></html>`;
}

export async function runLocalExtension({outputDir,withBrowser=true}={}){
 outputDir??=path.resolve(implementationRoot,'../experiments/dsl-extension/runs',new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));
 const snapshot=createRunSnapshot(outputDir),{executeExtensionSnapshot}=await sourceImport(snapshot,'runners/extension.mjs');
 return executeExtensionSnapshot({snapshot,withBrowser});
}
export async function executeExtensionSnapshot({snapshot,withBrowser=true}){
 verifyRunSnapshot(snapshot);
 const started=Date.now(),{outputDir}=snapshot,report={schema:'aisep-local-extension-run/1',mode:'fixture_only',formalPolicyAdopted:false,recordedAt:new Date().toISOString(),implementationHash:snapshot.implementation.buildHash,processes:[],limitations:['本轮是本地 fixture 政策与能力验证；没有正式销售政策采用、Odoo 写入或生产发布。','持久化提供本机文件系统、单 Node 进程串行事务；未证明跨进程或断电恢复。','库存实现选定的入库、调整、预留、交付、欠单和批次切片；未声称实现库存 SRS 全部 70 条要求。','每张单的产品行唯一；每种序列号产品当前限一单位。收货草稿生命周期、补货、打印及到期提醒未纳入当前命令集。','模型 token/费用与人工作者总投入未测量；评价仅统计本轮固定目录和实际可核对事件。']};
 try{
  const {runPrototype}=await sourceImport(snapshot,'runners/prototype.mjs');
  const quotation=await runPrototype({outputDir:path.join(outputDir,'quotation'),withBrowser});
  report.quotation={runtimeCases:quotation.report.runtimeValidation.summary,qualityStatus:quotation.report.qualityBindings.status,mutations:quotation.report.mutations.summary,reportRef:'quotation/report.json'};
  const {runArchitectureProcess}=await sourceImport(snapshot,'process/builtins.mjs');
  for(const kind of ['quotation','inventory']){
   const result=await runArchitectureProcess({kind,outputDir:path.join(outputDir,'processes',kind)});
   const verified=result.run.tasks.flatMap(t=>t.outputArtifacts).find(a=>a.id==='verified')?.content;
   report.processes.push({kind,execution:result.run.execution,processHash:result.compilation.processHash,reportHash:result.run.reportHash,reportRef:path.relative(outputDir,result.reportPath).replaceAll('\\','/'),tasks:result.run.tasks.map(t=>({taskId:t.taskId,execution:t.execution,reuse:t.reuse})),verificationSummary:verified?.commerceSummary??verified?.runtimeSummary,templateSummary:{selected:result.templateConsumption.selected.length,bindings:result.templateConsumption.bindings.length,gaps:result.templateConsumption.gaps.length}});
   assert.equal(result.run.execution,'completed',kind+' process failed');
  }
  if(withBrowser){
   const {runCommerceUiScenario}=await sourceImport(snapshot,'runners/commerce-ui-runner.mjs');const result=await runCommerceUiScenario({outputDir:path.join(outputDir,'commerce-ui'),snapshotManifest:snapshot.implementation});report.commerceUi={...result,uiRuns:(result.uiRuns??[]).map(run=>({...run,screenshotRef:run.screenshot?path.relative(outputDir,run.screenshot).replaceAll('\\','/'):null}))};assert.equal(result.outcome,'passed','Commerce browser verification failed');assert.equal(result.sourceIntegrity.unchanged,true);
   const {runWorkbenchScenario}=await sourceImport(snapshot,'runners/workbench-runner.mjs');const workspace=await runWorkbenchScenario({outputDir:path.join(outputDir,'workbench'),snapshotManifest:snapshot.implementation});report.workbench={...workspace,uiRuns:workspace.uiRuns.map(run=>({...run,screenshotRef:path.relative(outputDir,run.screenshot).replaceAll('\\','/')}))};assert.equal(workspace.outcome,'passed','Workbench browser verification failed');
  }
  else{report.commerceUi={execution:'not_run',outcome:null,uiRuns:[]};report.workbench={execution:'not_run',outcome:null,uiRuns:[]};}
  const {runEvaluation}=await sourceImport(snapshot,'evaluation/index.mjs');
  const {RUNTIME_VALIDATION_CASES}=await sourceImport(snapshot,'runners/runtime-validation-specs.mjs');
  const catalog=RUNTIME_VALIDATION_CASES.map(c=>({id:'spec.extension.'+c.caseId,scenarioId:'scenario.runtime',stepId:'step.runtime',layer:'command',automation:'automatic',oracle:{sourceRefs:['source.fixture.runtime-oracle'],decisionRefs:['decision.fixture.runtime-oracle'],expectedHash:hash(c.assertions)},observerRef:{id:'observer.runtime',version:'1',implementationHash:hashBytes(fs.readFileSync(path.join(snapshot.implementationRoot,'server/dsl/runners/runtime-validation-runner.mjs')))},assertions:c.assertions,coverageRefs:c.matrixIds}));
  const backends=new Map(catalog.map(spec=>[spec.id,async()=>runtimeEvaluationObservation(quotation.report.runtimeValidation.cases.find(c=>'spec.extension.'+c.caseId===spec.id))]));
  report.evaluation=await runEvaluation({id:'evaluation.extension.runtime',catalog,backends,versionSet:{implementationHash:snapshot.implementation.buildHash,runtimeReportHash:hash(quotation.report.runtimeValidation)}});
  report.evaluation.measurementMode='score_actual_current_run_traces';report.evaluation.modelUsage={execution:'not_run',tokens:null,cost:null};report.evaluation.authoringEffort={status:'not_measured',reason:'No complete trusted authoring event catalog supplied'};
  write(path.join(outputDir,'evaluation.json'),report.evaluation);assert.equal(report.evaluation.counts.outcome.passed,catalog.length);
  verifyRunSnapshot(snapshot);
  report.execution={status:'completed',exitCode:0,durationMs:Date.now()-started,node:process.version,command:process.argv};
  write(path.join(outputDir,'report.json'),report);fs.writeFileSync(path.join(outputDir,'index.html'),renderExtensionDashboard(report),{flag:'wx'});
  return {outputDir,report};
 }catch(error){report.execution={status:'failed',exitCode:1,durationMs:Date.now()-started};write(path.join(outputDir,'failure.json'),{report,error:{name:error.name,message:error.message,stack:error.stack}});throw error;}
}

export async function startExtensionDashboard({outputDir,port=0,host='127.0.0.1'}){
 outputDir=path.resolve(outputDir);const files=new Map();
 function visit(relative=''){for(const entry of fs.readdirSync(path.join(outputDir,relative),{withFileTypes:true})){const child=relative?relative+'/'+entry.name:entry.name;if(entry.isSymbolicLink())continue;if(entry.isDirectory()){if(!child.includes('snapshot'))visit(child);}else if(/\.(?:html|json|png|md)$/.test(child))files.set('/'+child,child);}}
 visit();files.set('/','index.html');
 const server=http.createServer((request,response)=>{
  response.setHeader('Cache-Control','no-store');response.setHeader('X-Content-Type-Options','nosniff');if(!['GET','HEAD'].includes(request.method)){response.writeHead(405,{Allow:'GET, HEAD'});response.end();return;}
  let pathname;try{pathname=decodeURIComponent(new URL(request.url,'http://localhost').pathname);}catch{response.writeHead(404);response.end();return;}
  const file=files.get(pathname);if(!file){response.writeHead(404);response.end();return;}response.setHeader('Content-Type',file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.png')?'image/png':file.endsWith('.md')?'text/plain; charset=utf-8':'application/json; charset=utf-8');response.writeHead(200);response.end(request.method==='HEAD'?undefined:fs.readFileSync(path.join(outputDir,file)));
 });await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});return{url:`http://${host}:${server.address().port}`,close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))};
}

/** A separate writable demo copy preserves the recorded workbench evidence. */
export async function startExtensionWorkbench({outputDir,port=0}){
 outputDir=path.resolve(outputDir);const report=JSON.parse(fs.readFileSync(path.join(outputDir,'report.json'),'utf8'));
 if(report.execution?.status!=='completed'||report.workbench?.outcome!=='passed')throw new Error('VERIFIED_WORKBENCH_REQUIRED');
 const implementation=JSON.parse(fs.readFileSync(path.join(outputDir,'implementation-manifest.json'),'utf8')),root=path.join(outputDir,'snapshot','agent-v1');verifyImplementationManifest(implementation,root);
 const demoRoot=path.join(path.dirname(path.dirname(outputDir)),'demos',new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));fs.mkdirSync(path.dirname(demoRoot),{recursive:true});
 fs.cpSync(path.join(outputDir,'workbench','data'),demoRoot,{recursive:true,errorOnExist:true,force:false});
 const {startServer}=await import(pathToFileURL(path.join(root,'server/index.mjs')).href);
 const app=await startServer({dataRoot:demoRoot,port,env:{},loadEnv:false,enableTitleGeneration:false,modelClient:{name:'local-architecture-demo',model:'local-architecture-demo',chat:async()=>{throw new Error('本地演示未配置模型生成后端；可使用需求台账中的新架构工作区。');}}});
 return {url:app.baseUrl+'/?project='+encodeURIComponent(report.workbench.projectId),dataRoot:demoRoot,close:()=>app.close()};
}
