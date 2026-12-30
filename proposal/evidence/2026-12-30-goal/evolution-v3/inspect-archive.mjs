// Summarize only structural correspondence of recorded synthetic responses.
// No model is called and no prior artifact is edited.
import fs from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {parseUnique} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/kernel/parse-unique.mjs';
const work='E:/AISEP_New/tmp/goal-20261230/evolution-v3';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v3';
const hash=b=>createHash('sha256').update(b).digest('hex');
const target=JSON.parse(fs.readFileSync(`${work}/archive/candidate/contract.json`,'utf8'));
const usage=fs.readFileSync(`${work}/archive/request/usage.jsonl`,'utf8').trim().split('\n').map(line=>JSON.parse(line));
const rows=[];
for(const event of usage) {
  // Calls 4 and 5 ran concurrently; usage is appended on completion, whereas
  // raw response names use launch numbers.
  const name=String(event.call).padStart(2,'0'),file=`${work}/archive/request/raw/${name}.txt`;
  if(!fs.existsSync(file)) {rows.push({index:event.call,stage:event.stage,rawMissing:true});continue;}
  const raw=fs.readFileSync(file,'utf8');
  let value; try {value=parseUnique(raw);} catch {}
  rows.push({index:event.call,stage:event.stage,retry:event.retry,rawSha256:hash(raw),
    parsed:Boolean(value),keys:value&&typeof value==='object'?Object.keys(value):[],
    exactContract:isDeepStrictEqual(value,target),nestedContract:isDeepStrictEqual(value?.contract,target)});
}
fs.writeFileSync(`${evidence}/archive-response-map.json`,JSON.stringify({rows},null,2)+'\n');
console.log(JSON.stringify(rows));
