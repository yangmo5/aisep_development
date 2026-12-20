// New, single fresh generation per case. The initial capped attempts stay in place.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {createTransportBudget} from '../../../code/agent-v1/server/model.mjs';
const file = n => path.join(import.meta.dirname, n);
const read = n => JSON.parse(fs.readFileSync(file(n), 'utf8'));
const save = (n,x) => fs.writeFileSync(file(n), JSON.stringify(x,null,2)+'\n', {flag:'wx'});
const sha = t => createHash('sha256').update(t).digest('hex');
const original = read('plan.json').plan;
const plan = { keys:'BDQM', limits:{...original.limits, maxTokens:24576, requestTimeoutMs:180000}, selection:original.selection,
  reason:'Initial seven calls hit length with no HTML. Four cases specifically test missing action, wrong computation, missing artifact and a working state transition. No repair, same user and system messages. Stop on two successive unusable outputs.',
  originalHash:sha(fs.readFileSync(file('plan.json'))), checks:original.checks };
for (const k of original.keys) { const r=read(k+'.json'); assert.equal(r.stop,'length');assert.equal(r.bytes,0); }
if (process.argv[2]==='--freeze') { save('extended.json',{when:new Date().toISOString(),plan});process.exit(0); }
assert.equal(process.argv[2],'--live');assert.deepEqual(read('extended.json').plan,plan);
const {options}=readStudioConfig({overrides:{port:0,dataDir:'data/studio-contrast-extended'}});
assert.ok(!fs.existsSync(options.dataRoot));
for (const key of plan.keys) assert.ok(!fs.existsSync(file('ext-'+key+'.json')));
const app=await startServer(options);
try {
 const client=app.modelClient;
 assert.ok(client.configured); for(const [k,v] of Object.entries(plan.selection))assert.equal(client.defaultSelection[k],v);
 let misses=0;
 for(const key of plan.keys) {
   const messages=read(key+'.json').messages;
   assert.deepEqual(messages,[{role:'system',content:original.system},{role:'user',content:original.inputs[key]}]);
   const budget=createTransportBudget({maxAttempts:1}); const t=Date.now();
   const r={key,started:new Date(t).toISOString(),messages,inputHash:sha(JSON.stringify(messages)),...plan.selection,provider:client.defaultSelection.provider};
   console.log(r.started,'start',key);
   try {
     const response=await client.chat(messages,[],{...plan.limits,...plan.selection,transportBudget:budget,logicalCallId:'extended-'+key});
     const raw=response.content??'',u=response.usage??{},wrap=raw.trim().match(/^```(?:html)?\s*([\s\S]*?)\s*```$/i);
     const content=wrap?wrap[1]:raw;
     fs.writeFileSync(file('ext-'+key+'.html.txt'),content,{flag:'wx'});
     Object.assign(r,{stop:response.finishReason,wrapped:!!wrap,contentHash:sha(content),bytes:Buffer.byteLength(content),complete:/<\/html\s*>/i.test(content),input:u.prompt_tokens,output:u.completion_tokens,total:u.total_tokens,cached:u.prompt_cache_hit_tokens,reasoningTokens:u.completion_tokens_details?.reasoning_tokens??null});
   }catch(e){r.error=e.code||e.name;}
   finally{r.attempts=budget.report().attemptsUsed;r.elapsedMs=Date.now()-t;r.finished=new Date().toISOString();save('ext-'+key+'.json',r);console.log(key,r.stop,r.bytes,r.total,r.elapsedMs,r.attempts,r.error??'');}
   misses=r.complete?0:misses+1;if(r.attempts!==1||misses>=2)break;
 }
}finally{await app.close();}
