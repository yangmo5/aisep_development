import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseUnique } from '../../../../../code/kernel/parse-unique.mjs';
import { audit } from './run.mjs';

const local = path => new URL(path,import.meta.url);
const socrates = '../../contract-time/filtered-action/existing-protocol/';
const read = path => readFileSync(local(path));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const parentProof = read('../../contract-time/filtered-action/result.json');
const publishedBytes = read(socrates+'result.json');
const priorBytes = read('result.json');
const published = JSON.parse(publishedBytes);
const prior = JSON.parse(priorBytes);
const baseline = prior.reference.find(row=>row.name==='B');
const { contractArtifact, guard, queries } = published.variants.D;

assert.equal(sha(parentProof),published.previousEvidenceSha256);
assert.equal(published.originalSha256,baseline.sha256);
assert.equal(published.now,baseline.now);
assert.equal(contractArtifact?.file,'d-contract.json','Socrates has not published a full D contract artifact');
const contractPath = socrates+contractArtifact.file;
const raw = read(contractPath);
assert.equal(sha(raw),contractArtifact.sha256);
assert.equal(raw.length,contractArtifact.bytes);
const contract = parseUnique(raw.toString('utf8'));
assert.deepEqual(Buffer.from(JSON.stringify(contract),'utf8'),raw);
assert.deepEqual(contract.queries.slice(-2),queries);
// Compare the data-generating inputs. stateDigest includes each contract hash in _meta.
const rebuiltB = structuredClone(contract);
rebuiltB.queries.splice(-2);
for (const command of rebuiltB.commands.filter(op=>['removeSlot','joinSlot','leaveSlot'].includes(op.id))) {
  assert.equal(command.guard.length,3);
  assert.deepEqual(command.guard.slice(0,2),['and',guard]);
  command.guard = command.guard[2];
}
const replayedB = audit(rebuiltB,{now:published.now});
assert.deepEqual(JSON.parse(JSON.stringify(replayedB.scenarios)),baseline.scenarios);

const D = audit(contract,{now:published.now});
assert.deepEqual(Buffer.from(JSON.stringify(contract),'utf8'),raw);
const archivedScenarios = published.replay.D.scenarios.map(({id,steps})=>({id,steps}));
assert.deepEqual(D.scenarios.map(({id,steps})=>({id,steps:steps.map(({expected,actual,matched,unchanged})=>
  ({expected,actual,passed:matched,...(unchanged!==undefined&&{unchanged})}))})),archivedScenarios);

const pairs = baseline.scenarios.flatMap(scenario=>{
  const compared = D.scenarios.find(row=>row.id===scenario.id);
  return scenario.steps.filter(step=>step.target&&step.actual.status==='ok').map(step=>{
    const next = compared.steps.find(row=>row.step===step.step);
    assert.deepEqual([next.actor,next.command,next.input,next.actual,next.target.id],
      [step.actor,step.command,step.input,step.actual,step.target.id]);
    return { scenario:scenario.id,step:step.step,actor:step.actor,command:step.command,id:step.target.id,
      B:{listsCommand:step.target.listsCommand,listsId:step.target.listsId,ids:step.target.capsIds,stateDigest:step.target.before},
      D:{listsCommand:next.target.listsCommand,listsId:next.target.listsId,ids:next.target.capsIds,
        stateDigest:next.target.before,availability:next.target.availability,dependencies:next.target.dependencies} };
  });
});
assert.equal(pairs.length,baseline.successfulTargets);
assert.equal(D.successfulTargets,pairs.length);
const oldMissing = pairs.filter(pair=>!pair.B.listsId);
assert.equal(oldMissing.length,baseline.missingTargets);
const restored = oldMissing.filter(pair=>pair.D.listsCommand&&pair.D.listsId);
assert.deepEqual(read('result.json'),priorBytes);
assert.deepEqual(read(socrates+'result.json'),publishedBytes);
assert.deepEqual(read(contractPath),raw);
const result = {
  mode:'same detector with Socrates published D bytes and original scenarios',finishedAt:new Date().toISOString(),
  modelCalls:0,browserRuns:0,contract:{path:contractPath,...contractArtifact,roundTripByteEqual:true},
  archivedSocratesSha256:sha(publishedBytes),archivedABSha256:sha(priorBytes),sameArchivedScenarioResults:true,
  baselineCheck:'Removing precisely the two D queries and unwrapping the three guards reproduces every recorded B step and its pre-command state digest.',
  summary:{ B:{steps:baseline.matched,successfulTargets:baseline.successfulTargets,missingTargets:baseline.missingTargets},
    D:{steps:D.matched,successfulTargets:D.successfulTargets,missingTargets:D.missingTargets},
    restored:restored.length,oldMissing:oldMissing.length },
  pairs,
};
writeFileSync(local('d-result.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result.summary));
