// Count only the additional logged calls in this synthetic browser run.
import fs from 'node:fs';
const dir='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2';
const read=name=>JSON.parse(fs.readFileSync(`${dir}/${name}`,'utf8'));
const old=read('browser-usage-before.json'), all=read('browser-usage-all.json');
const counts=new Map();
for(const call of old.calls) {const key=JSON.stringify(call);counts.set(key,(counts.get(key)??0)+1);}
const calls=all.calls.filter(call=>{
  const key=JSON.stringify(call), count=counts.get(key)??0;
  if(!count) return true;
  counts.set(key,count-1); return false;
});
if([...counts.values()].some(Boolean)) throw Error('Baseline usage records are missing or changed');
const events=fs.readFileSync(`${dir}/browser-events.jsonl`,'utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
const request=events.find(event=>event.type==='request'&&event.path.endsWith('/conversation'));
const response=events.find(event=>event.type==='response'&&event.path.endsWith('/conversation')&&event.at>=request?.at);
if(!request||!response) throw Error('Full turn request or response not observed');
const sum=key=>calls.reduce((total,call)=>total+(typeof call[key]==='number'?call[key]:0),0);
const result={kind:'one real full second-turn request; excludes inherited V1 usage and prior Q4 targeted checks',
  requestAt:request.at,responseAt:response.at,responseStatus:response.status,wallMs:Date.parse(response.at)-Date.parse(request.at),
  calls,totals:{calls:calls.length,promptTokens:sum('promptTokens'),completionTokens:sum('completionTokens'),tokens:sum('tokens'),
    observedMs:sum('ms'),retries:calls.filter(call=>call.retry>0).length,unknownTokensCalls:calls.filter(call=>typeof call.tokens!=='number').length},
  limitations:['Durations are summed across calls and can overlap; wall time comes from the browser request.',
    'The usage ledger does not provide a billed amount or complete cache breakdown.']};
fs.writeFileSync(`${dir}/browser-usage-new.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({wallMs:result.wallMs,responseStatus:result.responseStatus,totals:result.totals}));
