import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { archive, hash, json, repo, save, shaFile } from './freeze.mjs';

const base = resolve(process.argv[2]);
const freeze = json(join(base, 'freeze.json'));
assert.equal(freeze.base, base);
const scratch = mkdtempSync(join(base, 'control-'));
const expectation = 'code/kernel/gen/expectation.mjs';
const examplePath = 'code/kernel/test/example.mjs';
const fromRoot = (root, path) => import(pathToFileURL(join(root, path)));

async function replay(root, label, { contract, sources, outputs }) {
  const dir = join(scratch, label);
  mkdirSync(dir);
  const { verifyExpectations } = await fromRoot(root, expectation);
  const { replay, testContract } = await fromRoot(root, 'code/kernel/runtime/replay.mjs');
  const calls = [], revisionRequests = [];
  const outcome = { calls, revisionRequests };
  const originalInput = { contract, sources, replySha256: outputs.map(hash) };
  save(join(dir, 'fixture.json'), originalInput);
  try {
    const result = await verifyExpectations({ dir, candidate: { contract }, sources,
      ask: async (stage, instruction, data, retry) => {
        const index = calls.length;
        const { correction, ...domain } = data;
        calls.push({ stage, retry, instructionSha256: hash(instruction), publicInputSha256: hash(JSON.stringify(domain)),
          correction: correction && { priorReplySha256: hash(correction.previousOutput), actors: correction.actorFields,
            times: correction.fields }, replySha256: originalInput.replySha256[index] });
        assert.ok(index < outputs.length, 'No extra model response in control budget');
        return outputs[index];
      },
      revise: async question => {
        revisionRequests.push({ code: question.code });
        return { error: 'FROZEN_CONTRACT' };
      },
    });
    const { verification } = result;
    const seen = replay(testContract(result.contract, verification), undefined, { now: verification.now });
    outcome.passedScenarios = verification.passedIds.length;
    outcome.scenarios = verification.scenarios.length;
    outcome.steps = verification.scenarios.reduce((n, scenario) => n + scenario.steps.length, 0);
    outcome.aligned = verification.aligned;
    outcome.strict = seen.passed;
    outcome.disagreements = verification.disagreements;
    outcome.sampleCorrections = verification.sampleCorrections?.map(item => ({ kind: item.kind, before: item.original.expect.code,
      after: item.corrected.expect.code }));
    outcome.behavior = verification.scenarios.map((scenario, n) => ({ id: scenario.id,
      steps: scenario.steps.map(({ actor, query, command, input, id, expect }, i) => ({ actor: actor.id, query, command, input, id, expect,
        actual: seen.scenarios[n].steps[i].actual, unchanged: seen.scenarios[n].steps[i].unchanged })) }));
  } catch (error) {
    if (error.code !== 'EXPECTATION_INVALID') throw error;
    outcome.code = error.code;
    outcome.diagnostics = error.diagnostics;
  }
  outcome.executed = existsSync(join(dir, 'observations-1.json'));
  outcome.contractSha256 = hash(JSON.stringify(contract));
  save(join(dir, 'outcome.json'), outcome);
  return outcome;
}

const oldProduct = resolve(archive, '../native/main');
const mismatchedRun = join(oldProduct, 'df0ee945-e730-49dc-bd9d-117db3b90172');
const actorControlPath = join(oldProduct, '6f46d9b9-adcd-4dbc-8108-7e0ba7fafc88/raw/02.txt');
const actorContractPath = join(mismatchedRun, 'contract-before-alignment.json');
const actorArchive = json(join(archive, 'replay-before/receipt.json')).archive;
assert.equal(shaFile(actorControlPath), actorArchive.rawSha256);
assert.equal(shaFile(actorContractPath), actorArchive.contractSha256);
const actorInput = readFileSync(actorControlPath, 'utf8');
const actorContract = json(actorContractPath);
const actorSources = json(join(mismatchedRun, 'expectation-input.json')).sources;
const actorReply = JSON.stringify({ assignments: {
  '$.scenarios[0].steps[5].actor': 'c2', '$.scenarios[0].steps[8].actor': 'm1',
  '$.scenarios[0].steps[9].actor': 'm1', '$.scenarios[0].steps[10].actor': 'm1',
  '$.scenarios[1].steps[8].actor': 'm2', '$.scenarios[2].steps[2].actor': 'm2',
  '$.scenarios[2].steps[5].actor': 'm1', '$.scenarios[3].steps[5].actor': 'm1',
} });
const actorOpts = { contract: actorContract, sources: actorSources, outputs: [actorInput, actorReply] };
const actorOld = await replay(freeze.old.root, 'actors-old', actorOpts);
const actorNew = await replay(freeze.candidate.root, 'actors-candidate', actorOpts);
const readProbe = result => result.behavior[0].steps[7];
const beforeRead = readProbe(actorOld), afterRead = readProbe(actorNew);
assert.deepEqual([beforeRead.actor, beforeRead.actual.rows.map(row => row._id)], ['c1', [1]]);
assert.deepEqual([afterRead.actor, afterRead.actual.rows], ['c2', []]);
assert.deepEqual(beforeRead.expect, afterRead.expect);
assert.deepEqual([actorOld.passedScenarios, actorOld.scenarios, actorOld.steps], [2, 6, 70]);
assert.deepEqual([actorNew.passedScenarios, actorNew.scenarios, actorNew.steps, actorNew.strict], [6, 6, 70, true]);
const broadened = structuredClone(actorContract);
broadened.queries.find(query => query.id === 'myClaims').where = true;
const broadenedRead = await replay(freeze.candidate.root, 'actors-wrong-contract', { ...actorOpts, contract: broadened });
assert.equal(broadenedRead.aligned, false);
assert.deepEqual([readProbe(broadenedRead).actor, readProbe(broadenedRead).actual.rows.map(row => row._id)], ['c2', [1]]);

// Read the concurrently completed implementation once and substitute only that file in a disposable code copy.
// Neither the round replay nor its frozen source is changed.
const repairSource = join(repo, expectation);
const newHash = shaFile(repairSource);
const overlay = join(scratch, 'z');
cpSync(freeze.candidate.root, overlay, { recursive: true });
copyFileSync(repairSource, join(overlay, expectation));
assert.equal(shaFile(join(overlay, expectation)), newHash);
assert.notEqual(newHash, freeze.candidate.keyFiles[expectation]);
const changed = freeze.candidate.files.filter(({ path, sha256 }) => shaFile(join(overlay, path)) !== sha256).map(e => e.path);
assert.deepEqual(changed, [expectation]);

const { example } = await fromRoot(freeze.candidate.root, examplePath);
const clock = '2026-01-01T00:00:00.000Z', at = '2026-05-02T09:00:00Z', from = '2026-05-02T09:00:00.000Z';
const contract = example();
const dateField = { id: 'at', type: 'time', required: true };
const create = contract.commands[0], own = contract.queries[0];
create.guard = ['gt', ['input', 'qty'], 0];
create.input.push(dateField);
create.modifies.push('item.at');
create.effects[0].set.at = ['input', 'at'];
contract.entities[0].fields.push(dateField);
own.input = [{ id: 'from', type: 'time', required: true, default: from }];
own.where = ['and', own.where, ['gte', ['row', 'at'], ['input', 'from']]];
own.fields.push('at');
const firstRow = { _id: 1, _rev: 1, _createdAt: clock, _createdBy: 'a', qty: 2, active: true, at };
const plan = { actors: { a: { roles: ['member'] }, b: { roles: ['member'] } }, scenarios: [
  { id: 'dated', sources: ['s1'], steps: [
    { initial: { item: [] } },
    { actor: 'a', command: 'create', input: { qty: 2, at: '09:00' }, expect: { id: 1 } },
    { actor: 'a', query: 'own', expect: { rows: [firstRow] } },
    { actor: 'a', command: 'create', input: { qty: 0, at }, expect: { reject: 'GUARD' } },
    { query: 'own', actor: 'b', input: { from }, expect: { rows: [] } },
    { query: 'own', input: { from: '2026-05-02T11:00:00+02:00' }, expect: { rows: [{ ...firstRow, at: '09:00' }], hiddenIds: [2] } },
    { query: 'own', id: 1, expect: { rows: [] } },
    { actor: 'a', command: 'create', input: { qty: 2, at: '09:00' }, expect: { reject: 'TYPE' } },
    { actor: 'a', query: 'own', id: 1, expect: { rows: [firstRow] } },
  ] },
] };
const steps = '$.scenarios[0].steps';
const correction = { assignments: { [`${steps}[5].actor`]: 'a', [`${steps}[6].actor`]: 'b' }, times: {
  [`${steps}[1].input.at`]: at, [`${steps}[5].input.from`]: from, [`${steps}[5].expect.rows[0].at`]: at,
} };
const timeOpts = { contract, sources: [{ text: 'Keep each person’s quantities private.' },
  { text: 'Existing quantities remain in their original state.' }], outputs: [JSON.stringify(plan), JSON.stringify(correction)] };
const combinedBefore = await replay(freeze.candidate.root, 'combined-before', timeOpts);
const combinedAfter = await replay(overlay, 'combined-after', timeOpts);
const changedInstant = structuredClone(correction);
changedInstant.times[`${steps}[5].input.from`] = '2026-05-02T11:00:00Z';
const wrongClock = await replay(overlay, 'combined-wrong-instant', { ...timeOpts,
  outputs: [timeOpts.outputs[0], JSON.stringify(changedInstant)] });
assert.deepEqual(combinedBefore.calls[1].correction.actors, Object.keys(correction.assignments));
assert.equal(combinedBefore.calls[1].correction.times, undefined);
assert.equal(combinedBefore.code, 'EXPECTATION_INVALID');
assert.equal(combinedBefore.executed, false);
assert.deepEqual(new Set(combinedAfter.calls[1].correction.times), new Set(Object.keys(correction.times)));
assert.deepEqual([combinedAfter.aligned, combinedAfter.passedScenarios, combinedAfter.strict], [true, 1, true]);
assert.equal(combinedAfter.behavior[0].steps.at(-2).input.at, '09:00');
assert.equal(combinedAfter.behavior[0].steps.at(-2).actual.code, 'TYPE');
assert.equal(wrongClock.code, 'EXPECTATION_INVALID');
assert.equal(wrongClock.executed, false);

const trim = ({ behavior, disagreements, ...outcome }) => ({ ...outcome, disagreements: disagreements?.length });
const result = { scratch, externalModelCalls: 0,
  archive: { rawSha256: actorArchive.rawSha256, contractSha256: actorArchive.contractSha256 },
  actorRepair: { old: trim(actorOld), candidate: trim(actorNew), oldRead: beforeRead, newRead: afterRead,
    changedContract: trim(broadenedRead), actualPeerExposure: readProbe(broadenedRead) },
  combined: { sourceDiff: { path: expectation, old: freeze.candidate.keyFiles[expectation], new: newHash },
    fixture: timeOpts.outputs.map(hash), before: trim(combinedBefore), after: trim(combinedAfter), invalidClock: trim(wrongClock),
    finalSteps: combinedAfter.behavior[0].steps.slice(-4) },
};
save(join(scratch, 'result.json'), result);
console.log(JSON.stringify({ result: join(scratch, 'result.json'), oldActor: actorOld.passedScenarios, newActor: actorNew.passedScenarios,
  combinedSteps: combinedAfter.steps, invalidClock: wrongClock.code }));
