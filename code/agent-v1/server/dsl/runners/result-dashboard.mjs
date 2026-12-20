import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const escape=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function renderResultDashboard(report){
 const q=report.q11,mutations=report.mutations?.summary;
 const runs=(report.uiRuns??[]).map((run,i)=>{
  const label=['旧规则 · accepted','旧规则 · pending','新规则 · pending'][i]??run.quoteId;
  const image=run.screenshot?`<a href="${escape(path.basename(run.screenshot))}"><img src="${escape(path.basename(run.screenshot))}" alt="${label}实际浏览器截图"></a>`:'';
  return `<article><div class="row"><h3>${label}</h3><span class="status ${run.observation.response.status}">${escape(run.observation.response.status)}</span></div>${image}<p>${run.evidence.filter(e=>e.outcome==='passed').length} / ${run.evidence.length} 层证据通过 · 跨归属操作 ${escape(run.crossOwner.response.status)}</p><details><summary>实际响应与断言</summary><pre>${escape(JSON.stringify({response:run.observation.response,evidence:run.evidence.map(e=>({spec:e.specRef.id,execution:e.execution,outcome:e.outcome,assertions:e.computedAssertions}))},null,2))}</pre></details></article>`;
 }).join('');
 return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AISEP · 新架构运行结果</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3f5f8;color:#17243c;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif}main{max-width:1180px;margin:40px auto;padding:0 24px}header{border-top:5px solid #2e58d6;background:white;padding:30px;border-radius:8px}h1{font-size:30px;line-height:1.3;margin:8px 0 14px}h2{font-size:21px;margin:28px 0 14px}h3{font-size:16px;margin:0}.eyebrow{color:#51658a;font-weight:650;letter-spacing:.08em}.muted,small{color:#596981}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}article,.card{background:white;padding:20px;border:1px solid #dce2ed;border-radius:8px;min-width:0}.row{display:flex;justify-content:space-between;gap:10px;align-items:center}.status{font:600 12px system-ui;padding:4px 8px;border-radius:5px;background:#e5ebf8}.denied{color:#8a4d12;background:#fff0d8}.succeeded{color:#16654b;background:#dcf3e9}img{width:100%;display:block;margin-top:14px;border:1px solid #e0e6ef}a{color:#294fbf}pre{white-space:pre-wrap;word-break:break-word;font:12px/1.6 Consolas,monospace;background:#f5f7fb;padding:12px}details{margin-top:12px}summary{cursor:pointer;color:#294fbf}.metric{font-size:25px;font-weight:700;margin:4px 0}code{overflow-wrap:anywhere}.boundaries{border-left:4px solid #8a9bbd;padding:5px 18px;margin:24px 0;background:#eaf0f8}.links{display:flex;flex-wrap:wrap;gap:16px;margin:18px 0}@media(max-width:820px){.grid{grid-template-columns:1fr}main{margin:18px auto;padding:0 14px}header{padding:20px}h1{font-size:24px}}
</style><main><header><div class="eyebrow">AISEP / REQUIREMENTS COMPILATION</div><h1>新架构已执行的报价转单实验</h1><p>规则 → 契约 → 命令 → 界面 → 计算断言 → 证据失效</p><p class="muted">模式 <strong>${escape(report.mode)}</strong> · ${escape(report.recordedAt)}<br>本页展示已保存的实际结果，可离线查看。</p></header>
<p class="boundaries"><strong>${report.execution?.status==='failed'?'执行未通过':'执行完成'}</strong> · 退出码 ${report.execution?.exitCode??'未记录'}</p><h2>只改变规则，观察行为变化</h2><div class="grid"><div class="card"><small>自己的 pending 报价</small><p class="metric">${escape(q.oldStatus)} → ${escape(q.newStatus)}</p><p>旧规则要求 accepted；新规则允许 accepted 或 pending。</p></div><div class="card"><small>保持相同</small><p class="metric">Seed / Handler / UI</p><p>哈希核对 ${[q.sameSeedHash,q.sameHandlerHash,q.sameUiHash].every(Boolean)?'3 / 3 相同':'尚未全部核实'}，两版均检查销售员归属。</p></div><div class="card"><small>变更后的旧证据</small><p class="metric">${q.oldEvidenceAfterChange?.filter(e=>e.freshness==='stale').length??0} 条 stale</p><p>历史 outcome 保留，当前版本需要重新执行。</p></div></div>
<h2>浏览器实际观察</h2><div class="grid">${runs||'<div class="card">浏览器未运行（not_run）。</div>'}</div>
<h2>模板消费与验证</h2><div class="grid"><div class="card"><small>实际参与</small><p class="metric">${report.templateSummary.selected} 个模板包</p><p>${report.templateSummary.bindings} 条绑定／建议；${report.templateSummary.gaps} 项明确缺口。</p></div><div class="card"><small>实现变异</small><p class="metric">${mutations?`${mutations.killed} / ${mutations.total} 检出`:'not_run'}</p><p>删除守卫、反转接受条件、旁路写入、重复建单；预期保持固定。</p></div><div class="card"><small>固定实现</small><p>${escape(report.snapshotManifest.mode??'source_observation')}</p><code>${escape(report.snapshotManifest.buildHash)}</code></div></div>
<h2>运行入口与质量验收</h2><div class="grid"><div class="card"><small>Q03–Q10 固定场景</small><p class="metric">${report.runtimeValidation?`${report.runtimeValidation.summary.passed} / ${report.runtimeValidation.summary.total}`:'not_run'}</p><p>逐项保存输入、实际响应、完整前后状态和执行版本。</p></div><div class="card"><small>Quality IR 绑定</small><p class="metric">${escape(report.qualityBindings?.status??'not_run')}</p><p>atomic / repeat 均引用固定 Acceptance 断言，并从原始状态重新计算。</p></div><div class="card"><small>质量证据</small><p>${(report.qualityBindings?.evidence??[]).map(e=>escape(e.specRef.id+' → '+e.outcome)).join('<br>')||'未运行'}</p></div></div>
<div class="boundaries"><strong>实验范围</strong><p>本页是报价隔离切片。技术 fixture 结果不替代真实业务政策采用或生产发布。</p></div>
<nav class="links"><a href="report.json">完整运行报告</a><a href="inputs.json">固定输入／契约</a><a href="compilation.json">编译与模板投影</a><a href="implementation-manifest.json">源码清单</a><a href="template-manifest.json">模板清单</a>${report.runtimeValidation?'<a href="runtime-validation/report.json">逐场景原始结果</a><a href="quality-validation.json">Quality IR 证据</a>':''}${report.mutations?'<a href="mutations/report.json">变异原始结果</a>':''}</nav>
<details><summary>限制与未完成项</summary><ul>${(report.limitations??[]).map(x=>`<li>${escape(x)}</li>`).join('')}</ul></details></main></html>`;
}
export async function startResultDashboard({outputDir,port=0,host='127.0.0.1'}){
 outputDir=path.resolve(outputDir);const report=JSON.parse(fs.readFileSync(path.join(outputDir,'report.json'),'utf8'));
 const files=new Map([['/','index.html'],...['index.html','report.json','inputs.json','compilation.json','implementation-manifest.json','template-manifest.json','launcher-manifest.json','mutations/report.json','runtime-validation/report.json','quality-validation.json'].map(file=>['/'+file,file])]);
 for(const item of report.runtimeValidation?.cases??[])if(/^[A-Za-z0-9._-]+$/.test(item.caseId))for(const folder of ['cases','raw']){const file='runtime-validation/'+folder+'/'+item.caseId+'.json';files.set('/'+file,file);}
 for(const run of report.uiRuns??[])if(run.screenshot){const name=path.basename(run.screenshot);files.set('/'+name,name);}
 const server=http.createServer((request,response)=>{
  response.setHeader('Cache-Control','no-store');response.setHeader('X-Content-Type-Options','nosniff');
  if(!['GET','HEAD'].includes(request.method)){response.writeHead(405,{'Allow':'GET, HEAD'});response.end();return;}
  let pathname;try{pathname=decodeURIComponent(new URL(request.url,'http://localhost').pathname);}catch{response.writeHead(404);response.end();return;}
  const file=files.get(pathname);if(!file||!fs.existsSync(path.join(outputDir,file))){response.writeHead(404);response.end();return;}
  response.setHeader('Content-Type',file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.png')?'image/png':'application/json; charset=utf-8');response.writeHead(200);
  response.end(request.method==='HEAD'?undefined:fs.readFileSync(path.join(outputDir,file)));
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
 return {server,url:`http://${host}:${server.address().port}`,close:()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))};
}
