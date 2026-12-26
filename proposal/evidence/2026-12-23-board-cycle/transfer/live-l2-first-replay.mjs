import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { generateCandidate } from '../../../../code/kernel/gen/pipeline.mjs';
import { parseUnique } from '../../../../code/kernel/parse-unique.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const root=resolve(import.meta.dirname,'../../../..');
const [turnPath,priorPath]=process.argv.slice(2);
assert.ok(turnPath && priorPath,'Pass the original L2 failure directory and the adopted L1 directory.');
const turn=resolve(turnPath), prior=resolve(priorPath);
const read=(dir,name)=>JSON.parse(readFileSync(join(dir,name),'utf8'));
const request=read(turn,'request.json');
const recorded=[1,2].map(n=>read(turn,`contract-failure-${n}.json`));
const priorContract=read(prior,'contract.json');
const priorInputs=read(prior,'expectation-input.json');
const {text,decisions,answer,replies}=request;
const area=join(root,'tmp','board-cycle-transfer');
mkdirSync(area,{recursive:true});
const dir=mkdtempSync(join(area,'live-l2-first-'));
const calls=[];

await assert.rejects(generateCandidate({text,dir,conversation:true,orchestration:{},
  previous:{contract:priorContract,html:readFileSync(join(prior,'ui','index.html'),'utf8')},
  sources:priorInputs.sources,resume:{decisions,answer,replies},
  ask:async(stage,prompt,data,retry)=>{
    const index=calls.length;
    assert.equal(stage,'contract');
    assert.equal(index,retry);
    assert.equal(data.answer,answer);
    assert.deepEqual(data.decisions,decisions.map((q,n)=>({text:q.text,answer:replies[n]})));
    assert.match(prompt,/问题中预设的动作、状态和权限.*未确认.*不落实/u);
    if (retry) {
      assert.equal(data.previousOutput,recorded[0].previousOutput);
      const {scenario,step,expected,actual,unchanged}=recorded[0].failure;
      assert.deepEqual({scenario,step,expected,actual,unchanged},
        {scenario:data.failure.scenario,step:data.failure.step,expected:data.failure.expected,
          actual:data.failure.actual,unchanged:data.failure.unchanged});
    }
    calls.push({stage,retry,decisions:data.decisions,
      rawSha256:createHash('sha256').update(recorded[index].previousOutput).digest('hex'),
      ...(retry && {failure:data.failure})});
    return recorded[index].previousOutput;
  },
}),{code:'CONTRACT_INVALID',attempts:2});
assert.equal(calls.length,2);
const retryFailure=read(dir,'contract-failure-2.json').failure;
assert.equal(retryFailure,recorded[1].failure);
const {contract}=parseUnique(recorded[0].previousOutput);
const {scenario,step}=recorded[0].failure;
const specimen=contract.scenarios.find(s=>s.id===scenario);
const repeat=specimen.steps[step];
const op=contract.commands.find(c=>c.id===repeat.command);
const target=repeat.input[op.target.by];
const queries=contract.queries.filter(q=>q.entity===op.target.entity && q.roles.some(role=>repeat.actor.roles.includes(role)));
const reads=kernel=>queries.map(q=>({query:q.id,result:kernel.query(q.id,repeat.actor,{}, {id:target})}));
const initialIndex=specimen.steps.findIndex(s=>s.command===repeat.command && s.input[op.target.by]===target);
assert.ok(initialIndex>=0 && initialIndex<step);
using kernel=openKernel(contract,{scenarioId:specimen.id});
let before,after;
for (const [n,call] of specimen.steps.slice(0,step).entries()) {
  if (n===initialIndex) before=reads(kernel);
  if (call.command) assert.deepEqual(kernel.command(call.command,call.actor,call.input),call.expect);
  else assert.deepEqual(kernel.query(call.query,call.actor,call.input,{id:call.id}),call.expect);
  if (n===initialIndex) after=reads(kernel);
}
assert.ok(before.some(x=>x.result.rows.length>0));
assert.ok(after.every(x=>x.result.rows.length===0));
const digest=kernel.stateDigest();
assert.deepEqual(kernel.command(repeat.command,repeat.actor,repeat.input),recorded[0].failure.actual);
assert.equal(kernel.stateDigest(),digest);
writeFileSync(join(dir,'report.json'),JSON.stringify({
  method:'Original two model replies replayed as fixtures through generateCandidate and the draft executed with the native Kernel. Additional authorized queries compare the same ID before and after the first operation.',
  turn,prior,realModelCalls:0,calls,retryFailure,target,queryBefore:before.map(x=>[x.query,x.result.rows.length]),
  queryAfter:after.map(x=>[x.query,x.result.rows.length]),noWriteOnRepeatedOperation:true,
},null,2)+'\n');
process.stdout.write(join(dir,'report.json')+'\n');
