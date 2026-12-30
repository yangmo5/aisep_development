import fs from 'node:fs';
import path from 'node:path';
const base='E:/AISEP_New/tmp/goal-20261230/evolution';
const output='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution/usage-evolution.json';
const cases=[{label:'first',dir:'studio',run:'da8de07f-f3f8-45c7-94a8-1b213da30628'},
  {label:'second',dir:'studio-v2',run:'1147a140-7788-491c-b946-a6ded0a0ca5d'}];
const safe=['mode','stage','group','retry','call','model','ms','promptTokens','completionTokens','reasoningTokens','tokens','finish','error','transport','responseFailure','status'];
const result=cases.map(item=>{
  const file=path.join(base,item.dir,'projects/p_20261229_77bed7/kernel',item.run,'usage.jsonl');
  const calls=fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line))
    .filter(entry=>entry.event==='call').map(entry=>Object.fromEntries(safe.filter(k=>entry[k]!==undefined).map(k=>[k,entry[k]])));
  const sum=key=>calls.reduce((total,entry)=>total+(typeof entry[key]==='number'?entry[key]:0),0);
  return {label:item.label,run:item.run,calls,totals:{calls:calls.length,promptTokens:sum('promptTokens'),
    completionTokens:sum('completionTokens'),tokens:sum('tokens'),ms:sum('ms'),
    retries:calls.filter(call=>call.retry>0).length,unknownTokensCalls:calls.filter(call=>typeof call.tokens!=='number').length}};
});
fs.writeFileSync(output,JSON.stringify({runs:result,notes:['Only the two new run ledgers are counted.',
  'Summed call time can exceed wall time when calls overlap; actual billed amount and cache splits are unknown.']},null,2)+'\n');
console.log(JSON.stringify(result.map(({label,totals})=>({label,...totals}))));
