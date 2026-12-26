import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { preserveBusiness } from '../../../../tmp/swarm-work/code/agent-v1/server/core/kernel-preservation.mjs';
import { version } from '../../../../tmp/swarm-work/code/kernel/gen/change.mjs';
import { publicInput, verifyExpectations } from '../../../../tmp/swarm-work/code/kernel/gen/expectation.mjs';
import { replay, testContract } from '../../../../tmp/swarm-work/code/kernel/runtime/replay.mjs';

const evidence = import.meta.dirname;
const root = resolve(evidence,'../../../..');
const read = (...parts) => JSON.parse(readFileSync(join(...parts),'utf8'));
const recorded = resolve(evidence,'../serve/live-run-BS81Za');
const { fixture } = read(recorded,'preflight.json');
const { payload } = read(recorded,'round-01-request.json');
const { contract } = read(recorded,'round-01-workbench.json').kernel.preview;
const input = read(evidence,'archive','expectation-input.json');
const { sources } = input;
const previous = version(join(root,fixture.archive,'kernel/working.sqlite'),1);
assert.equal(fixture.variant,'v1');
assert.equal(previous.number,1);
assert.equal(sources.at(-1).text,payload.text);
assert.deepEqual(publicInput(previous.contract,sources),input);
assert.deepEqual(publicInput(contract,sources),input);
const historical = replay(testContract(previous.contract,previous.verification),undefined,{now:previous.verification.now});
assert.ok(historical.passed);
assert.deepEqual(historical.scenarios.map(s=>s.id),previous.verification.passedIds);

using isolated = mkdtempDisposableSync(join(tmpdir(),'aisep-expectation-4388-'));
let checked = 0;
async function verify(candidate,raw) {
  const dir = join(isolated.path,String(++checked));
  mkdirSync(dir);
  return verifyExpectations({ candidate:{contract:candidate},dir,sources,
    ask:async (stage,_,data,retry) => {
      assert.equal(stage,'expectation');
      assert.equal(retry,0);
      assert.deepEqual(data,input);
      return raw;
    }, revise:async () => ({error:'NO_CONTRACT_REVISION_IN_EXPERIMENT'}),
  });
}

function preservation(result) {
  try {
    const kept = preserveBusiness(previous,result,{ originals:[payload.text] });
    return { held:kept.preservation.held, replaced:kept.preservation.replaced.length,
      scenarios:kept.verification.scenarios.length,passed:kept.verification.passedIds.length };
  } catch (error) {
    if (error.code!=='BUSINESS_REGRESSION') throw error;
    return { error:error.code, diagnostic:error.diagnostic };
  }
}

const peerLeak = structuredClone(contract);
peerLeak.queries.find(q=>q.id==='myClaims').where = true;
const oldPendingLost = structuredClone(contract);
const threshold = oldPendingLost.queries.find(q=>q.id==='pendingApprovals').where.find(term=>Array.isArray(term) && term[0]==='gt');
assert.equal(threshold[2],200);
threshold[2]=500;
const mutants = [['style-only',previous.contract],['peer-leak',peerLeak],['old-pending-hidden',oldPendingLost]];

const attempts = [];
let last;
for (const name of ['archive','high-1','high-2']) {
  if (name!=='archive') assert.deepEqual(read(evidence,name,'public-author-input.json'),input);
  const raw = readFileSync(join(evidence,name,name==='archive' ? 'author-reply.txt' : 'raw/01.txt'),'utf8');
  const result = await verify(contract,raw);
  const { verification } = result;
  const record = read(evidence,name,'result.json');
  const checkedModes = [];
  for (const [mode,candidate] of mutants) {
    const { verification:negative } = await verify(candidate,raw);
    assert.equal(negative.aligned,false);
    checkedModes.push({ mode, disagreements:negative.disagreements.length });
  }
  assert.deepEqual(checkedModes,record.controls.map(c=>({mode:c.name,disagreements:c.disagreements.length})));
  assert.equal(verification.aligned,true);
  assert.equal(verification.strictAligned,record.summary.strictAligned);
  assert.equal(verification.scenarios.length,record.summary.total);
  assert.equal(verification.scenarios.reduce((sum,s)=>sum+s.steps.length,0),record.summary.steps);
  const kept = preservation(result);
  const transitionControl = verification.actions.some(a=>a.transition && a.control);
  assert.equal(transitionControl,name!=='high-1');
  assert.equal(Boolean(kept.error),name==='high-2');
  attempts.push({ name, scenarios:record.summary.total, steps:record.summary.steps,
    strict:verification.strictAligned!==false, peerControl:verification.actions.some(a=>a.separateReaders),
    transitionControl, preservation:kept, controls:checkedModes });
  last = verification;
}

const oldScenario = previous.contract.scenarios.find(s=>s.id==='over_limit_first_approval');
const [changedHistory] = replay(testContract(contract,{sources:previous.contract.sources,scenarios:[oldScenario]}),
  undefined,{now:previous.verification.now}).scenarios;
const { expected, actual } = changedHistory.steps[3];
assert.deepEqual(expected,{ status:'ok', id:1 });
assert.deepEqual(actual,{ status:'denied',code:'TARGET',ruleId:'approveClaim' });
assert.deepEqual(attempts.at(-1).preservation.diagnostic,{ rule:oldScenario.id,step:4,reason:undefined });

// An offline, human-authored addition isolates the missing operation. The original
// reply remains intact, and the extra probe never goes to the model or Studio.
const amended = { scenarios:structuredClone(last.scenarios) };
const scenario = amended.scenarios.find(s=>s.id==='threshold_new_flow');
const owner = scenario.steps.find(s=>s.query==='myClaims' && s.id===1 && s.actor.id==='c1');
const manager = scenario.steps.findIndex(s=>s.query==='pendingApprovals' && s.id===1 && s.actor.id==='m1');
assert.equal(owner.expect.rows[0].status,'approved');
assert.deepEqual(scenario.steps[manager].expect.rows,[]);
scenario.steps.splice(manager+1,0,
  { actor:scenario.steps[manager].actor, command:'approveClaim', input:{ claimId:1 }, expect:actual },
  structuredClone(owner));
const supplemented = await verify(contract,JSON.stringify(amended));
assert.equal(supplemented.verification.aligned,true);
assert.equal(supplemented.verification.strictAligned,undefined);
const supplementPreservation = preservation(supplemented);
assert.ok(!supplementPreservation.error);

console.log(JSON.stringify({ externalCalls:0, historical:{scenarios:historical.scenarios.length,
  steps:historical.scenarios.reduce((sum,s)=>sum+s.steps.length,0),exact:historical.passed}, attempts,
  missingCheck:{ priorScenario:oldScenario.id,step:4,expected,actual },
  offlineSupplement:{ addedSteps:2,scenario:scenario.id,preservation:supplementPreservation },
},null,2));
