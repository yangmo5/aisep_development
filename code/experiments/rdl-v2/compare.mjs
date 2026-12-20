// One response, no tool use. Only the business request is shared with the models.
// The independent checks stay with the evaluator. A question is not a working prototype.
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {Session} from 'node:inspector/promises';
import {fileURLToPath} from 'node:url';
import {runDshDirect} from '../tier0-oneagent-vs-dsh-2026-12-12/dsh-call.mjs';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
import {createModelClient,resolveModelConfig} from '../../agent-v1/server/model.mjs';
const root=resolve(import.meta.dirname,'../../..');
const [arm,id,run,model='deepseek-flash']=process.argv.slice(2);
const digest=x=>createHash('sha256').update(x).digest('hex');
const cases=readFileSync(join(import.meta.dirname,'cases.json'),'utf8');
const item=JSON.parse(cases).find(x=>x.id===id);
if(!item||!['B0','B2','V2'].includes(arm)||!/^\w+$/.test(run))throw Error('arm case run [model]');
const dir=join(root,'tmp/rdl-v2',`${run}-${arm}-${id}`);
const out=join(root,'proposal/evidence/2026-12-20-rdl-v2',`${run}-${arm}-${id}.json`);
const limits={maxResponses:1,tools:0,retries:0,wallMs:180000,knownTokens:60000};
const row={arm,id,run,model,effort:'high',limits,request:digest(item.text),suite:digest(cases),started:new Date().toISOString(),node:process.version,interventions:0,clarifications:0,regression:null,usage:null,tools:null,calls:0};
const save=(flag='w')=>writeFileSync(out,JSON.stringify(row,null,2)+'\n',{flag});
save('wx');mkdirSync(dir,{recursive:true});
const config=readStudioConfig({root:join(root,'code')});
const meter=new Session();
async function track(){meter.connect();await meter.post('Profiler.enable');await meter.post('Profiler.startPreciseCoverage',{callCount:true,detailed:true});}
async function report(){
 const {result}=await meter.post('Profiler.takePreciseCoverage');meter.disconnect();row.coverage={};
 for(const {url,functions} of result){
  if(!/\/(core\/(workspace-draft|unified-intake)|requirements\/space\/agents\/workflow\/[^/]+)\.mjs$/.test(url))continue;
  const src=readFileSync(fileURLToPath(url),'utf8');
  const line=n=>src.slice(0,n).split('\n').length;
  row.coverage[url.split('/server/')[1]]={hash:digest(src),executed:functions.filter(f=>f.ranges[0].count).map(f=>[f.functionName,line(f.ranges[0].startOffset),f.ranges[0].count,f.ranges.slice(1).map(r=>[line(r.startOffset),line(r.endOffset),r.count])])};
 }
}
async function direct(){
 const prompt=`请直接交付一份可在桌面浏览器试用的完整单文件 HTML，数据本地持久化。只返回 HTML 文本，不使用任何工具，不读写任何文件。\n${item.text}`;
 const res=await runDshDirect({prompt,workspaceDir:join(dir,'work'),homeDir:join(dir,'home'),sessionId:randomUUID(),effort:row.effort,model,wallMs:limits.wallMs,maxTokens:limits.knownTokens});
 const {usageSummary,finishReason,toolCalls,observed,protocolError,budgetCut,wallCut}=res;
 Object.assign(row,{calls:usageSummary.messagesWithUsage||null,usage:usageSummary.total,observed,finishReason,tools:toolCalls,protocolError:protocolError?.code,budgetCut:budgetCut?.reason,timeout:!!wallCut,promptHash:digest(prompt)});
 const html=res.finalResponse.trim().replace(/^```(?:html)?\s*/i,'').replace(/\s*```$/,'');
 row.status=res.ok&&/^\s*<(!doctype|html)/i.test(html)?'prototype':'incomplete';
 if(row.status==='prototype'){writeFileSync(join(dir,'index.html'),html);row.artifact=digest(html);}
}
async function studio(){
 const api=createModelClient({...resolveModelConfig(config.options.env),model},{maxRetries:0});
 const wrapper={defaultSelection:{provider:'deepseek-official',model,reasoningEffort:row.effort},async chat(messages,tools,opts={}){
   if(row.calls>=1||tools?.length){row.limitHit=true;throw Error('No second response or tools');}
   row.calls++;row.tools=0;row.promptHash=digest(JSON.stringify(messages));save();
   const result=await api.chat(messages,tools,{...opts,model,reasoningEffort:row.effort,requestTimeoutMs:limits.wallMs});
   row.usage=result.usage?.total_tokens??null;row.observed=result.model??null;writeFileSync(join(dir,'response.txt'),result.content);return result;
 }};
 const app=await startServer({...config.options,newTrialBackend:arm==='V2'?'rdl-v2':'legacy',modelClient:wrapper,port:0,dataRoot:dir,enableTitleGeneration:false});
 try{
  async function req(path,body){const r=await fetch(app.baseUrl+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const json=await r.json();if(!r.ok)throw Object.assign(Error('HTTP '+r.status),{code:json.code??json.error?.code});return json;}
  row.pid=(await req('/api/projects',{title:'新项目'})).project.id;
  const base='/api/projects/'+row.pid+'/requirement-space';
  await track();
  const {turn}=await req(base+'/conversation',{requestId:'baseline.start',intent:'requirements',quickPrototype:true,text:item.text});
  row.status=turn.status;row.questions=turn.result?.intake?.questions?.length??0;row.clarifications=Number(row.questions>0);row.failure=turn.error?.code??turn.result?.code;row.prompt=turn.result?.meta?.promptVersion;
  if(row.status==='prototype'){const t=await req(base+'/trials');row.version=t.version;row.commands=t.commands.map(c=>c.name);row.roles=t.roles.map(r=>r.name);row.backend=t.contract?.version??'legacy';}
  row.ms=Date.now()-start;await report();
 }finally{await app.close();}
}
const start=Date.now();
try{await (arm==='B0'?direct():studio());}catch(e){row.status='error';row.failure=e.code??e.name;process.exitCode=1;}finally{row.ms??=Date.now()-start;row.inBudget=row.tools===0&&row.calls===1&&row.usage!==null&&row.usage<=limits.knownTokens&&row.ms<=limits.wallMs;save();console.log(arm,id,row.status,row.failure,row.usage,row.ms,row.inBudget);}
