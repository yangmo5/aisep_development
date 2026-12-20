// Only summarize this isolated task. A model proposal is distinct from a saved working draft.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const dir=import.meta.dirname;
const read=name=>fs.readFileSync(name,'utf8');
const json=name=>JSON.parse(read(name));
const sha=s=>createHash('sha256').update(s).digest('hex');
const file=name=>path.join(dir,name);
const labels=process.argv.slice(2);
for (const label of labels.length?labels:['short','full']) {
  assert.match(label,/^\w+$/);
  const record=json(file(label+'.json'));
  const input=read(file('../2026-12-15-forum-v01/'+(record.source==='short'?'short.txt':'full.md')));
  assert.equal(sha(input),record.sha);assert.equal(sha(read(file('../2026-12-15-forum-v01/checks.md'))),record.checksSha);
  assert.equal(record.request.text,input);assert.equal(record.request.quickPrototype,true);
  assert.match(record.id,/^p_\d+_[a-z\d]+$/);
  const project=file(`../../../code/data/studio-interaction-${label}/projects/${record.id}`);
  const wf=path.join(project,'.aisep/requirements-workflow');
  const ledger=read(file(label+'-usage.jsonl')).trim().split(/\r?\n/).map(JSON.parse);
  const starts=ledger.filter(e=>e.type==='model_call_start');
  const ends=ledger.filter(e=>e.type==='model_call_end');
  const errors=ledger.filter(e=>e.type==='model_call_error');
  const cutoffs=ledger.filter(e=>e.type==='budget_cutoff');
  const sum=key=>ends.reduce((s,r)=>s+(r[key]??0),0);
  const usage={input:sum('input'),output:sum('output'),total:sum('total'),cachedInput:sum('cached'),unknown:starts.length-ends.filter(e=>Number.isFinite(e.total)).length};
  const timeline=[],obligations=[],gaps=[],proposals=[];const extractedClauses=new Set();
  for (const name of fs.readdirSync(path.join(wf,'calls')).filter(n=>n.endsWith('.json')).sort()) {
    const {sequence,hash}=json(path.join(wf,'calls',name));
    const call=json(path.join(wf,'objects',hash+'.json'));
    const {role,elapsedMs:ms}=call,tools=call.response?.toolCalls?.map(t=>t.name)??[];
    let body;try{body=JSON.parse(call.response?.content)}catch{}
    const stats={sequence,role,ms,tools,error:call.error?.code};
    if (role==='extractor' && body) {
      for(const status of body.clauseStatuses??[])extractedClauses.add(status.clauseId);
      for(const {id,kind,summary,sourceQuote} of body.obligations??[])obligations.push({sequence,id,kind,summary,sourceQuote,exact:input.includes(sourceQuote)});
      for(const {id,question,required,zhCN} of body.gaps??[])gaps.push({sequence,id,required,question:zhCN?.question??question});
      for(const {id,text} of body.decisions??[])proposals.push({sequence,id,text});
      stats.obligations=body.obligations?.length;stats.clauses=body.clauseStatuses?.length;
    }
    if (role==='domain.schema' && body?.draft) {
      stats.draft={title:body.draft.title,roles:body.draft.roles?.map(v=>v.name),entities:body.draft.entities?.map(v=>v.name),units:body.units?.map(({id,actionIds,queryIds})=>({id,actionIds,queryIds}))};
    }
    if (body?.unitId)stats.unitId=body.unitId;
    if(body?.findings)stats.findings=body.findings.map(({code,message})=>({code,message}));
    timeline.push(stats);
  }
  const result={id:record.id,source:record.source,sha:record.sha,checksSha:record.checksSha,status:record.status,elapsedMs:record.responseMs,modelAttempts:starts.length,completed:ends.length,errorCount:errors.length,cut:record.cut??cutoffs[0]?.reason,usage,models:[...new Set(starts.map(e=>[e.provider,e.model,e.reasoningEffort].join('/')))],
    observedExtractorClauses:extractedClauses.size,obligations,gaps,proposals,timeline};
  console.log(label,JSON.stringify({status:record.status??'running',seconds:Math.round((new Date(record.finished??Date.now())-new Date(record.started))/1000),calls:starts.length,usage,extractorClauses:extractedClauses.size,rawObligations:obligations.length,required:gaps.filter(g=>g.required).map(g=>g.question),last:timeline.slice(-4).map(o=>[o.sequence,o.role,o.tools,o.unitId,o.findings?.length]),cut:result.cut}));
  if(!record.finished)continue;
  const history=json(path.join(project,'dsl/requirement-space/conversation.json'));
  const first=history.turns[0];assert.equal(first.text,input);assert.equal(first.payload.text,input);assert.equal(first.status,record.status);
  assert.equal(record.calls,starts.length);assert.equal(starts.length,ends.length+errors.length);
  assert.equal(usage.input+usage.output,usage.total);
  for(const e of starts)assert.equal([...ends,...errors].filter(r=>r.call===e.call&&r.messagesHash===e.messagesHash).length,1);
  result.knowledge=first.knowledgeContext?.map(k=>[k.id,k.version]);
  result.visibleQuestions=record.questions?.map(q=>({id:q.id,text:record.translations?.find(t=>t.id===q.id)?.zhCN?.question??q.text}));
  result.resultCode=first.result?.code;
  result.userActions={start:1,answered:0,adopted:0,builds:record.engineeringRuns};
  fs.writeFileSync(file(label+'-trace.json'),JSON.stringify(result,null,2)+'\n');
}
