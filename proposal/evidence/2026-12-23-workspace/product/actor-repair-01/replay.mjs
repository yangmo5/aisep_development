import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { verifyExpectations } from '../../../../../code/kernel/gen/expectation.mjs';
import { parseUnique } from '../../../../../code/kernel/parse-unique.mjs';
import { replay, testContract } from '../../../../../code/kernel/runtime/replay.mjs';

const out = import.meta.dirname;
const old = resolve(out, '../native/main');
const archivedProject = resolve(out, '../../../../../tmp/workspace-4386/studio/projects/p_20261223_b010f7/kernel');
const archive = join(old, 'df0ee945-e730-49dc-bd9d-117db3b90172');
const rawPath = join(old, '6f46d9b9-adcd-4dbc-8108-7e0ba7fafc88/raw/02.txt');
const raw = readFileSync(rawPath, 'utf8');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2)+'\n', {flag:'wx'});
const contractPath = join(archive, 'contract-before-alignment.json');
const original = json(contractPath);
const sources = json(join(archive, 'expectation-input.json')).sources;
const field = (scenario, step) => `$.scenarios[${scenario-1}].steps[${step-1}].actor`;
// Synthetic author reply for replay only. Same-colleague visibility (s1), any reviewer (s3),
// and only pending items (s5) distinguish the steps. Keep the adjacent explicitly named checks.
const assignments = {
  [field(1,6)]:'c2', [field(1,9)]:'m1', [field(1,10)]:'m1', [field(1,11)]:'m1',
  [field(2,9)]:'m2', [field(3,3)]:'m2', [field(3,6)]:'m1', [field(4,6)]:'m1',
};
const replayRoot = process.argv[2];
assert.ok(['replay-before','replay-after'].includes(replayRoot));
const serial = process.argv[3] ?? '01';
assert.match(serial,/^\d{2}$/u);
const caseRoot = join(out,serial==='01' ? replayRoot : `${replayRoot}-${serial}`);
mkdirSync(caseRoot);

async function run(name, {contract=original, response=raw, text=sources, reply, revision}={}) {
  const dir=join(caseRoot,name);
  mkdirSync(dir);
  const asks=[], revisions=[];
  let verification;
  try {
    const result=await verifyExpectations({dir,candidate:{contract},sources:text,
      ask:async (stage,_instruction,data,retry)=>{
        asks.push({stage,retry,actorFields:data.correction?.actorFields});
        if (!retry) return response;
        assert.deepEqual(data.correction.actorFields,Object.keys(response===raw ? assignments : reply.assignments));
        assert.equal(data.correction.previousOutput,response);
        assert.deepEqual(data.sources.map(s=>s.text),text.map(s=>s.text));
        return JSON.stringify(reply);
      }, revise:async failure=>{
        revisions.push(failure);
        return revision ? {contract:revision} : {error:'NEGATIVE_CONTROL'};
      }});
    verification=result.verification;
    const observations=replay(testContract(result.contract,verification),undefined,{now:verification.now});
    const counts={passed:verification.passedIds.length,total:verification.scenarios.length,
      steps:verification.scenarios.reduce((n,s)=>n+s.steps.length,0), strict:observations.passed};
    const outcome={...counts, aligned:verification.aligned, disagreements:verification.disagreements,
      denialDifferences:verification.denialDifferences,sampleCorrections:verification.sampleCorrections,asks,revisions:revisions.length};
    save(join(dir,'outcome.json'),outcome);
    return outcome;
  } catch(error) {
    if (error.code!=='EXPECTATION_INVALID') throw error;
    const outcome={code:error.code,diagnostics:error.diagnostics,asks,revisions:revisions.length};
    save(join(dir,'outcome.json'),outcome);
    return outcome;
  }
}

const outcomes={};
if (replayRoot==='replay-before') {
  const before=outcomes.before=await run('unchanged-output',{revision:json(join(archive,'contract.json'))});
  const recorded=json(join(archive,'comparison.json'));
  assert.deepEqual(before.disagreements,recorded.disagreements);
  assert.deepEqual(before.denialDifferences,recorded.denialDifferences);
  assert.deepEqual(json(join(caseRoot,'unchanged-output','comparison-1.json')),json(join(archive,'comparison-1.json')));
  assert.deepEqual([before.passed,before.total,before.revisions],[2,6,1]);
} else {
  const reply={assignments};
  const fixed=outcomes.fixed=await run('actor-reply',{reply});
  assert.deepEqual([fixed.passed,fixed.total,fixed.strict,fixed.revisions],[6,6,true,0]);
  assert.deepEqual(fixed.sampleCorrections.map(x=>[x.kind,x.original.expect.code,x.corrected.expect.code]),[['integerGuard','TYPE','GUARD']]);
  const before=json(join(archive,'expectations.json'));
  const after=json(join(caseRoot,'actor-reply','expectations.json'));
  assert.equal(fixed.steps,before.scenarios.reduce((n,s)=>n+s.steps.length,0));
  for (const [n,scenario] of before.scenarios.entries()) {
    const updated=after.scenarios[n];
    const actorsChanged=[];
    assert.deepEqual(updated,{...scenario,steps:scenario.steps.map((step,i)=>{
      const replacement=updated.steps[i].actor;
      if (replacement.id!==step.actor.id) actorsChanged.push(i+1);
      return {...step,actor:replacement};
    })});
    save(join(caseRoot,`actor-diff-${n+1}.json`),actorsChanged.map(i=>({step:i,call:scenario.steps[i-1],actor:updated.steps[i-1].actor})));
  }
  for (const [name,attempt] of [
    ['explicit-actor-edited',{assignments:{...assignments,[field(1,5)]:'c1'}}],
    ['assertions-edited',{assignments,scenarios:parseUnique(raw).scenarios.slice(0,1)}],
  ]) {
    const denied=outcomes[name]=await run(name,{reply:attempt});
    assert.deepEqual([denied.code,denied.revisions],['EXPECTATION_INVALID',0]);
  }
  for (const [name,change] of [
    ['boundary-too-low',contract=>{
      const submit=contract.commands.find(c=>c.id==='submitClaim');
      submit.effects[0].set.status[1][2]=499;
      submit.ensures[0][2][1][2]=499;
    }],
    ['owner-filter-removed',contract=>{ contract.queries.find(q=>q.id==='myClaims').where=true; }],
    ['zero-write-accepted',contract=>{
      contract.commands.find(c=>c.id==='submitClaim').guard[2]=true;
      delete contract.entities.find(e=>e.id==='claim').fields.find(f=>f.id==='amount').min;
      contract.invariants=contract.invariants.filter(rule=>rule.id!=='amountPositive');
    }],
  ]) {
    const variant=structuredClone(original);
    change(variant);
    const denied=outcomes[name]=await run(name,{contract:variant,reply});
    assert.equal(denied.aligned,false);
  }
  const legacy = async (name, runId, replyId, replyNumber, reply) => {
    const dir=join(archivedProject,runId);
    const c=join(dir,'contract-before-alignment.json');
    return run(name,{contract:json(existsSync(c) ? c : join(dir,'contract.json')),text:json(join(dir,'expectation-input.json')).sources,
      response:readFileSync(join(archivedProject,replyId,'raw',replyNumber+'.txt'),'utf8'),reply});
  };
  const unchanged=outcomes['legacy-threshold']=await legacy('legacy-threshold','c847e363-38af-475c-bd5b-183e7c9271ba',
    'd53358c1-5e9b-4a07-a623-2b98cf40b351','02');
  assert.deepEqual([unchanged.passed,unchanged.total,unchanged.steps,unchanged.strict,unchanged.asks.length],[6,6,86,true,1]);
  const note=outcomes['legacy-readback']=await legacy('legacy-readback','176ebfc4-0db0-4054-a2d3-8ed2dd373ded',
    'fc0bbea5-2d6f-4625-a6b7-b29d7a5803ce','05',{assignments:{[field(1,12)]:'c1',[field(4,7)]:'m1'}});
  assert.deepEqual([note.passed,note.total,note.steps,note.strict,note.revisions],[9,9,98,true,0]);
}
save(join(caseRoot,'receipt.json'),{externalModelCalls:0, mode:replayRoot, archive:{rawPath,rawSha256:hash(rawPath),
  contractPath,contractSha256:hash(contractPath)}, assignments:replayRoot==='replay-after' ? assignments : undefined, outcomes});
console.log(JSON.stringify(Object.fromEntries(Object.entries(outcomes).map(([key,o])=>[key,{passed:o.passed,total:o.total,
  steps:o.steps,strict:o.strict,code:o.code,disagreements:o.disagreements?.length,revisions:o.revisions}]))));
