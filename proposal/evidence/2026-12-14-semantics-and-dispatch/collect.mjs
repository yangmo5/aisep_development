// Capture only business observations and usage counts from the local 14 Dec experiments.
// Run on the original host while the isolated Studios and temporary logs are available.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const base=import.meta.dirname;
const log=name=>path.join(process.env.TEMP,`aisep-v4-${name}`);
const read=file=>fs.readFileSync(file,'utf8').trim();
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const jsonl=file=>read(file).split(/\r?\n/).filter(s=>s.startsWith('{')).map(JSON.parse);
const series=name=>Object.fromEntries(jsonl(log(name+'.log')).map(row=>[row.event,row]));
const pick=(row,keys)=>Object.fromEntries(keys.map(k=>[k,row[k]]));
const save=(name,record)=>{
  const text=JSON.stringify(record,null,2)+'\n';
  assert(!/[a-z]:\\\\/i.test(text));
  fs.writeFileSync(path.join(base,name+'.json'),text,{flag:'wx'});
};
const studio=async (port,projectId,section)=>{
  const res=await fetch(`http://127.0.0.1:${port}/api/projects/${projectId}/requirement-space/${section}`);
  assert(res.ok);return res.json();
};
const missing='p_20261214_ed863c', current='p_20261214_4c015d', live='p_20261214_39d6e2';
const ranges=async projectId=>({projectId,...(await studio(4326,projectId,'workbench')).textRangeReview});
const trials=await studio(4323,live,'trials');
const ui={missing:await ranges(missing),matched:await ranges(current),unassignedProject:live,
  actions:trials.history.filter(x=>x.kind==='command').slice(-3).map(row=>pick(row,['at','operationId','roleId','status','reasonCodes','before','after']))};
const feedback=path.resolve(base,'../../../code/data/studio-feedback-WHUmN2');
const conversation=path.join(feedback,'projects',live,'dsl/requirement-space/conversation.json');
const usage=path.join(feedback,'usage.jsonl');
const events=jsonl(usage);
const turns=JSON.parse(read(conversation)).turns.slice(-2).map(t=>({requestId:t.requestId,status:t.status,
  code:t.result.code??null,proposedTargets:t.result.scopeProposal?.targets?.length??null,
  working:t.result.scopeProposal?.working,createdAt:t.createdAt,finishedAt:t.finishedAt}));
const model={projectId:live,conversationSha256:sha(conversation),usageSha256:sha(usage),turns,
  events:events.map(e=>pick(e,['type','at','call','model','elapsedMs','input','output','total','cached','code','reason']))};
const summary=name=>{
  const file=log(name+'.log'),text=read(file);
  const counts=Object.fromEntries([...text.matchAll(/^ℹ (\w+) ([0-9.]+)/gm)].map(m=>[m[1],+m[2]]));
  return {sha256:sha(file),counts,skips:text.split(/\r?\n/).filter(s=>s.startsWith('﹣'))};
};
const before={legacy:series('legacy')['text-limits'],aligned:series('aligned')['text-limits']};
const blocked=pick(series('final-legacy'),['scripted-control','dispatch-control','blocked-before-publication','closed']);
const after=pick(series('pinned-aligned'),['scripted-control','dispatch-control','published','external-checks','studio','text-limits','closed']);
const changes=jsonl(log('change-pinned.log')).map(({dataRoot,...rest})=>rest);
const startup={before:JSON.parse(read(log('startup-before.json'))),after:JSON.parse(read(log('startup-final.json')))};
const tests={suite:summary('final'),independent:summary('forum-hide'),compatibility:summary('case-regression')};
if (process.argv.includes('--tests-only')) { save('latest-tests',{...tests,suite:summary('final2'),delayedHttp:summary('http-long')});process.exit(0); }
for(const [file,data] of Object.entries({ui,model,before,blocked,after,changes,startup,tests})) save(file,data);
