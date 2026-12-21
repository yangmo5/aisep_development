// Reproduce the L2 syntax retry with exactly the first public input, without a new contract draft.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { generateContract } from '../gen/pipeline.mjs';
import { createMeter } from '../gen/usage.mjs';

const base = fileURLToPath(new URL('../../../proposal/evidence/2026-12-21-K9/',import.meta.url));
const dir = process.argv[2];
const prior = path => readFileSync(join(base,'live',path),'utf8');
const input = JSON.parse(prior('L2/expectation-input.json'));
mkdirSync(dir,{recursive:true});
assert.deepEqual(readdirSync(dir),[]);
const meter = createMeter(dir), live = meter.forLevel('L2');
const report = {archive:['11','12'].map(id=>relative(dir,join(base,'live','raw',id+'.txt')).replaceAll('\\','/')),sameInput:false};
const ask = (stage,prompt,data,retry=0) => {
  if (stage==='expectation') {
    assert.deepEqual(data,input);
    report.sameInput=true;
    if (!retry) return prior('raw/12.txt');
  }
  if (stage==='contract' && !retry) return prior('raw/11.txt');
  return live(stage,prompt,data,retry);
};
try {
  const result = await generateContract({dir,ask,text:input.sources.at(-1).text,sources:input.sources.slice(0,-1),
    previous:{contract:JSON.parse(prior('L1/contract.json')),extern:{}}});
  report.aligned=result.verification.aligned;
  report.passed=result.verification.passedIds.length;
  report.total=result.verification.scenarios.length;
} finally {
  report.usage=meter.summary();
  writeFileSync(join(dir,'summary.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report));
}
