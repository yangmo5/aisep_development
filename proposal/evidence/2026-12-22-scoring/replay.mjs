// Reuse the actual author and evaluator responses. No model client is created.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { generateCandidate, generateContract } from '../../../code/kernel/gen/pipeline.mjs';
const cases=JSON.parse(readFileSync(new URL('./archived-responses.json',import.meta.url),'utf8'));
for (const [name,{request,raw}] of Object.entries(cases)) {
  const dir=mkdtempSync(join(tmpdir(),'aisep-score-replay-'));
  const {text,...resume}=request, stages=[];
  const ask=async stage=>{
    assert.ok(stages.length<raw.length,'unexpected call');
    return raw[stages.push(stage)-1];
  };
  try {
    const options={text,resume,conversation:true,ask,dir};
    if (name==='parallel') {
      const {contract,verification:v}=await generateContract(options);
      assert.deepEqual(stages,['contract','expectation','contract']);
      assert.deepEqual(contract,JSON.parse(raw[0]).contract);
      assert.deepEqual([v.revisionError,v.aligned,v.passedIds.length,v.scenarios.length],['CREATION_SCOPE_RELAXED',false,6,7]);
      assert.equal(JSON.parse(readFileSync(join(dir,'comparison-rejected.json'),'utf8')).aligned,true);
      console.log('6/7 retained. Rejected the apparent 7/7 that removed the single-record limit.');
    } else {
      const {contract,report}=await generateCandidate(options);
      assert.deepEqual(stages,['contract']);
      const submitted=JSON.parse(raw[0]).contract;
      const step=submitted.scenarios[6].steps[0];
      assert.equal(step.expect.ruleId,undefined);
      step.expect.ruleId=step.command;
      assert.deepEqual(contract,submitted);
      assert.equal(report.passed,true);
      assert.equal(report.scenarios.length,7);
      console.log('7/7 original self-tests. Bound one omitted assertion id without another completion.');
    }
  } finally {
    assert.equal(dirname(resolve(dir)),resolve(tmpdir()));
    assert.match(basename(dir),/^aisep-score-replay-[a-zA-Z0-9]{6}$/u);
    rmSync(dir,{recursive:true,force:true});
  }
}
