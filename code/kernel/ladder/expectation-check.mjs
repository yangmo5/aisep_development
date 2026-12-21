// A deliberate, self-consistent omission. Only the first contract response is supplied locally.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateContract } from '../gen/pipeline.mjs';
import { createMeter } from '../gen/usage.mjs';
import { replay } from '../runtime/replay.mjs';
import levels from './board/levels.json' with { type:'json' };

const dir = process.argv[2];
mkdirSync(dir,{recursive:true});
assert.deepEqual(readdirSync(dir),[]);
const contract = JSON.parse(readFileSync(new URL('../test/fixtures/board/L2.json',import.meta.url)));
contract.queries[0].where.splice(2,1);
const suite = contract.scenarios[0];
suite.steps = suite.steps.filter(s => !(s.query && s.actor.id === 'a'));
assert.ok(replay(contract).passed);
const meter = createMeter(dir), live = meter.forLevel('L2');
const report = { candidate:'mutated L2 fixture', selfTestSteps:suite.steps.length, selfTestPassed:true, detected:false };
try {
  const result = await generateContract({dir,text:levels[2].say,
    sources:[levels[0].say,levels[0].answer,levels[1].say].map(text=>({text})),
    ask:(stage,prompt,data,retry=0) => stage==='contract' && !retry ? JSON.stringify(contract) : live(stage,prompt,data,retry) });
  const comparison=JSON.parse(readFileSync(join(dir,'comparison-1.json')));
  const cases=JSON.parse(readFileSync(join(dir,'expectations.json'))).scenarios;
  report.authorReads=comparison.disagreements.filter(d=>{
    if (d.query!=='feed'||!d.actor.roles.includes('student')||!d.sources.includes(levels[2].say)) return false;
    const scenario=cases.find(s=>s.id===d.scenario);
    return d.expected.rows?.some(row=>row.status==='pending' && !d.actual.rows.some(r=>r._id===row._id) &&
      (scenario.initial?.message?.some(r=>r._id===row._id && r._createdBy===d.actor.id) ||
        scenario.steps.slice(0,d.step-1).some(s=>s.command==='post' && s.actor.id===d.actor.id && s.expect.id===row._id)));
  }).map(({scenario,step})=>({scenario,step}));
  assert.ok(report.authorReads.length);
  report.detected=true;
  report.afterCorrection={aligned:result.verification.aligned,passed:result.verification.passedIds.length,total:cases.length};
} finally {
  report.usage=meter.summary();
  writeFileSync(join(dir,'summary.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report));
}
