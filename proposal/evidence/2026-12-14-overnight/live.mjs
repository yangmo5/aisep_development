// Serial isolated Studio runs. Explicit --live only. Every request including retries counts.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {loadEnvFile,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';
import {loadModelProviders,createModelRouter} from '../../../code/agent-v1/server/model-providers.mjs';
import {StageBudget} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';
import {createBudgetedModelClient} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/model.mjs';
import {postStudioTurn} from '../../../code/experiments/requirement-trace/studio-request.mjs';
const here=import.meta.dirname,root=path.resolve(here,'../../../code');
const file=n=>path.join(here,n),ledger=file('usage.jsonl');
const rows=fs.existsSync(ledger)?fs.readFileSync(ledger,'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse):[];
const starts=rows.filter(e=>e.type==='model_call_start');
const known=starts.map(s=>rows.find(r=>r.run===s.run&&r.call===s.call&&r.type==='model_call_end')?.total);
const spent=starts.reduce((n,s,i)=>n+(known[i]??s.estimateTokens),0);
console.log({calls:starts.length,spent,unknown:known.filter(n=>n==null).length});
if(!process.argv.includes('--live'))process.exit(0);
const [key,run,cap='5',tokens='65000']=process.argv.slice(2);
const raw=fs.readFileSync(file('cases.json'));
if(createHash('sha256').update(raw).digest('hex')!=='9428e0342cabb39348cc7e63bf8ef609bd426489b96ba4f094c3f062880128de')throw Error('Input changed');
const extra=fs.readFileSync(file('additional.json'));
if(createHash('sha256').update(extra).digest('hex')!=='e8b65f9606c8ee57dc0cb65e753ee5051395fd2b1709ca0296ba93a1cd85eeab')throw Error('Additional input changed');
const parse=b=>JSON.parse(b.toString().replace(/^\uFEFF/,''));
const transfer=fs.readFileSync(file('transfer.json'));
if(createHash('sha256').update(transfer).digest('hex')!=='4be5693b6eed165a0f1e268eac68f93b87183aea734a4c5a3592751d49544edf')throw Error('Transfer input changed');
const test=(parse(raw)[key]??parse(extra)[key]??parse(transfer)[key]);
if(!test||!/^[-a-z0-9]+$/.test(run)||rows.some(r=>r.run===run)||fs.existsSync(file(run+'.json')))throw Error('Use a new experiment label');
const maxCalls=Math.min(80-starts.length,Number(cap)),maxTokens=Math.min(985000-spent,Number(tokens));
const wallMs=Math.min(1000000,Date.parse('2026-12-15T08:27:00+08:00')-Date.now());
if(!(maxCalls>0&&maxTokens>5000&&wallMs>10000))throw Error('No live budget left');
const env={...process.env};loadEnvFile(path.join(root,'.env'),env);
const router=createModelRouter(loadModelProviders(env),{...resolveModelConfig(env),maxRetries:0});
if(!router.configured||router.defaultSelection?.model!=='deepseek-flash'||router.defaultSelection.reasoningEffort!=='high') throw Error('Expected configured Flash high');
const events={record(type,entry={}){
 if(!['model_call_start','model_call_end','model_call_error','budget_cutoff'].includes(type))return;
 const {call,model,reasoningEffort,elapsedMs,code,reason,usage,messagesHash,estimateTokens}=entry;
 const event={at:new Date().toISOString(),run,type,call,model,reasoningEffort,elapsedMs,code,reason,messagesHash,estimateTokens,
   input:usage?.prompt_tokens,output:usage?.completion_tokens,total:usage?.total_tokens,cached:usage?.prompt_cache_hit_tokens};
 fs.appendFileSync(ledger,JSON.stringify(event)+'\n');console.log(type,call??'',event.total??'',code??reason??'');
}};
const budget=new StageBudget({stage:run,maxCalls,maxTokens,wallMs,events});
const client=createBudgetedModelClient({router,budgetFor:()=>budget,events,requireEffort:null});
const original=client.chat.bind(client);
client.chat=async(messages,tools,opts)=>{const response=await original(messages,tools,opts);if(typeof response.content==='string' && (run!=='baseline'||response.content.length<2000))fs.appendFileSync(file(run+'-answers.jsonl'),JSON.stringify({text:response.content})+'\n');return response;};
const {options}=readStudioConfig({overrides:{dataDir:'data/studio-overnight',port:0},env});
const app=await startServer({...options,modelClient:client,enableTitleGeneration:false});
const post=(url,body)=>postStudioTurn(app.baseUrl,url,body,wallMs+30000);
const meta={run,key,selection:router.defaultSelection,request:test.request,maxCalls,maxTokens,started:new Date().toISOString()};
const save=()=>fs.writeFileSync(file(run+'.json'),JSON.stringify(meta,null,2)+'\n');
try{
 const {project}=await post('/api/projects',{title:test.title+' · '+run});meta.id=project.id;save();
 const url=`/api/projects/${project.id}/requirement-space`;
 const {turn}=await post(url+'/conversation',{intent:'requirements',requestId:`overnight-${run}`,quickPrototype:true,text:test.request,materials:[]});
 meta.status=turn.status;meta.error=turn.result?.code;meta.promptVersion=turn.result?.meta?.promptVersion;
 const trial=await fetch(app.baseUrl+url+'/trials');
 if(trial.ok){const t=await trial.json();meta.trial={roles:t.roles?.map(r=>r.name),commands:t.commands?.map(a=>a.name),queries:t.queries?.map(q=>q.name),recordBoard:!!t.recordBoard,revision:t.revision};}
 meta.engineeringRuns=app.store.listRuns(project.id).filter(r=>r.scope!=='requirements_candidate_only').length;
} catch(e) { meta.error=typeof e.code==='string'?e.code:e.code?.code??e.name;console.log('Error',meta.error);process.exitCode=1; }
finally{await app.close();Object.assign(meta,{calls:budget.calls,spent:budget.settledTokens,elapsedMs:budget.elapsedMs,cut:budget.cut?.reason,finished:new Date().toISOString()});save();console.log(meta);}

