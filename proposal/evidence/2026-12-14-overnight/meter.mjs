// Both the standalone comparison and Studio generation use the configured
// desktop adapter. Count observable assistant messages including every attempt.
// Never persist model text, question answers, environment or raw provider events here.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {loadEnvFile} from '../../../code/agent-v1/server/model.mjs';
import {createDeepSeekAdapter,resolveDeepSeekConfig} from '../../../code/agent-v1/server/harness/deepseek-adapter.mjs';
export const dir=import.meta.dirname,code=path.resolve(dir,'../../../code');
export const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n+'.json'),'utf8').replace(/^\ufeff/,''));
export const digest=s=>createHash('sha256').update(s).digest('hex');
export function measuredAdapter(run,{cap,tokens,wall=600000,repairs=0}){
 if(!process.argv.includes('--live')||!/^[a-z0-9-]+$/.test(run))throw Error('Explicit --live and a new run label required');
 const ledger=path.join(dir,'usage.jsonl');
 const write=event=>fs.appendFileSync(ledger,JSON.stringify({at:new Date().toISOString(),run,...event})+'\n');
 const rows=fs.readFileSync(ledger,'utf8').trim().split(/\r?\n/).map(JSON.parse);
 if(rows.some(e=>e.run===run)||fs.existsSync(path.join(dir,run+'.json')))throw Error('Use a new label');
 const starts=rows.filter(e=>e.type==='model_call_start');
 const prior=starts.reduce((s,e)=>s+(rows.find(r=>r.type==='model_call_end'&&r.run===e.run&&r.call===e.call)?.total??e.estimateTokens),0);
 if(starts.length+cap>79 || prior+tokens>950000 || Date.now()+wall>Date.parse('2026-12-15T08:27:00+08:00'))throw Error('Insufficient remaining budget');
 const env={...process.env};loadEnvFile(path.join(code,'.env'),env);
 Object.assign(env,{AISEP_GENERATION_EXECUTOR:'deepseek',AISEP_DSH_EFFORT:'high',AISEP_DSH_MAX_REPAIRS:String(repairs),AISEP_DSH_TASK_TIMEOUT_MS:String(wall),AISEP_DSH_INIT_TIMEOUT_MS:'90000'});
 const config=resolveDeepSeekConfig({env});
 if(!config.enabled||!config.available||!config.configured||config.reasoningEffort!=='high')throw Error('Runtime unavailable');
 const client=createDeepSeekAdapter(config);
 const stats={model:config.model,reasoningEffort:config.reasoningEffort,tokenCap:tokens,callCap:cap,attempts:0,messages:0,reportedTokens:0,unknown:0,toolCalls:0,source:'DSH session events, internal network retries not visible'};
 const controller=new AbortController();
 function begin(sha){
  stats.messages++;write({type:'model_call_start',call:stats.messages,model:config.model,reasoningEffort:config.reasoningEffort,messagesHash:sha,estimateTokens:30000,transport:'DSH assistant message'});
 }
 const adapter={...client,async run(args){
  if(controller.signal.aborted||stats.messages>=cap||stats.reportedTokens+stats.unknown*30000>=tokens)throw Error('Budget limit');
  const before=stats.messages,sha=digest(args.prompt);
  stats.attempts++;
  console.log(run,'attempt',stats.attempts,'prompt characters',args.prompt.length);
  try{
   const result=await client.run({...args,signal:args.signal?AbortSignal.any([args.signal,controller.signal]):controller.signal,onEvent:evt=>{
    const event=evt.params?.event;
    if(event?.type==='tool/call')stats.toolCalls++;
    if(event?.type==='assistant/message'){
     const {usage:u={},message}=event.data;begin(sha);
     const input=u?.prompt_tokens??u?.input_tokens??u?.inputTokens,output=u?.completion_tokens??u?.output_tokens??u?.outputTokens;
     const total=u?.total_tokens??u?.totalTokens??(Number.isFinite(input+output)?input+output:null);
     if(total==null)stats.unknown++;else stats.reportedTokens+=total;
     const tools=stats.toolCalls;
     write({type:'model_call_end',call:stats.messages,total,input,output,toolsSoFar:tools,cached:u?.prompt_cache_hit_tokens??u?.cache_read_input_tokens??u?.cacheReadTokens});
     console.log(run,stats.messages,total??'unreported',tools);
     if(stats.messages>=cap || stats.reportedTokens+stats.unknown*30000>=tokens){stats.cut=true;controller.abort();}
    }
    return args.onEvent?.(evt);
   }});
   stats.terminationConfirmed=result.terminationConfirmed;stats.finishReason=result.finishReason;return result;
  }catch(e){
   if(stats.messages===before){begin(sha);stats.unknown++;write({type:'model_call_error',call:stats.messages,code:e.code??e.name});}
   stats.failure=e.code??e.name;stats.terminationConfirmed=e.terminationConfirmed;throw e;
  }
 }};
 return {adapter,config,stats,env,controller};
}
