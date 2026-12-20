// Offline review. Read only the isolated test run and retain the small public evidence needed for this case.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const here=import.meta.dirname;
const read=p=>fs.readFileSync(p,'utf8');const json=p=>JSON.parse(read(p));
const first=json(path.join(here,'first.json'));
assert.equal(first.id,'p_20261215_375d60');
const project=path.resolve(here,'../../../code/data/studio-water-test/projects',first.id);
const dir=path.join(project,'.aisep/requirements-workflow');
const history=json(path.join(project,'dsl/requirement-space/conversation.json'));
const turn=history.turns[0];assert.equal(turn.text,first.input);assert.equal(turn.payload.text,read(path.join(here,'input.txt')));
for(const [name,hash] of [['input.txt',first.sha],['checks.md',first.checksSha]])assert.equal(createHash('sha256').update(read(path.join(here,name))).digest('hex'),hash);
const ledger=read(path.join(here,'usage.jsonl')).trim().split(/\r?\n/).map(JSON.parse);
const starts=ledger.filter(r=>r.type==='model_call_start'),ends=ledger.filter(r=>r.type==='model_call_end'),errors=ledger.filter(r=>r.type==='model_call_error');
const sum=k=>ends.reduce((s,r)=>s+(r[k]??0),0);
const calls=fs.readdirSync(path.join(dir,'calls')).filter(n=>n.endsWith('.json')).sort().map(n=>{
 const {sequence,hash}=json(path.join(dir,'calls',n));const call=json(path.join(dir,'objects',hash+'.json'));
 let parsed;try { parsed=JSON.parse(call.response.content) }catch{}
 const tools=call.response?.toolCalls?.map(c=>c.name);
 const details={};
 if(call.role==='extractor'&&parsed){details.obligations=parsed.obligations?.map(o=>o.sourceQuote);details.internalGaps=parsed.gaps?.map(o=>({question:o.question,required:o.required}));details.proposals=parsed.decisions?.map(o=>o.text);}
 if(call.role==='semantic.auditor'&&parsed){details.ok=parsed.ok;details.findings=parsed.findings?.map(({code,message})=>({code,message}));details.suggestions=parsed.suggestions;}
 if(call.role==='domain.schema'&&parsed){details.title=parsed.draft?.title;details.notes=parsed.draft?.notes;details.capabilities=parsed.draft?.capabilities?.map(c=>c.id);}
 return {sequence,role:call.role,at:call.startedAt,tools:tools?.length?tools:undefined,unit:parsed?.unitId,ms:call.elapsedMs,error:call.error?.code,...details};
});
const report={id:first.id,status:turn.status,requestId:turn.requestId,knowledge:turn.knowledgeContext?.map(k=>[k.id,k.version]),
 calls:starts.length,completed:ends.length,errors:errors.length,unknown:starts.length-ends.filter(e=>Number.isFinite(e.total)).length,
 usage:{input:sum('input'),output:sum('output'),total:sum('total'),cacheHitPartOfInput:sum('cached')},models:[...new Set(starts.map(s=>[s.provider,s.model,s.reasoningEffort].join('/')))],
 byRole:Object.fromEntries([...new Set(calls.map(c=>c.role))].map(r=>[r,calls.filter(c=>c.role===r).length])),timeline:calls};
console.log({...report,timeline:calls.slice(-3)});
if(first.finished){
 assert.equal(first.calls,starts.length);assert.equal(starts.length,ends.length+errors.length);assert.equal(sum('input')+sum('output'),sum('total'));
 for(const r of starts)assert.equal([...ends,...errors].filter(e=>e.call===r.call&&e.messagesHash===r.messagesHash).length,1);
 fs.writeFileSync(path.join(here,'trace.json'),JSON.stringify(report,null,2)+'\n');
}
