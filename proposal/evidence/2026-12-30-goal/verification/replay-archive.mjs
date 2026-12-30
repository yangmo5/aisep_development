// Offline replay of a copied synthetic QA archive. No model or network access.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCoordLedger } from '../../../../code/kernel/gen/coord-ledger.mjs';
import { healPreservationRegression } from '../../../../code/kernel/gen/plan-and-revise.mjs';
import { replay, testContract } from '../../../../code/kernel/runtime/replay.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const copyRoot = join(root, 'tmp/goal-20261230/qa/v-offline-replay');
const originalRoot = join(root, 'tmp/goal-20261230/qa/studio/projects/p_20261229_71fab3/kernel');
const beforeId = 'db34ae85-afad-42a1-b4e8-2c8ec9ef9162';
const afterId = '5ba3871a-9c4c-4390-b54f-5ea4acb2ac31';
const out = join(copyRoot, 'archive-run');
mkdirSync(out, { recursive:true });
const read = (id, file) => JSON.parse(readFileSync(join(copyRoot, id, file), 'utf8'));
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const files = [
  [beforeId, 'contract.json'], [beforeId, 'expectations.json'], [beforeId, 'comparison.json'],
  [afterId, 'contract.json'], [afterId, 'expectations.json'], [afterId, 'comparison.json'],
  [afterId, 'request.json'], [afterId, 'preservation-failure.json'],
];
const hashes = files.map(([id, file]) => {
  const original = hash(join(originalRoot, id, file));
  const copy = hash(join(copyRoot, id, file));
  assert.equal(copy, original, `${id}/${file}: copied evidence differs from original`);
  return { archive:id === beforeId ? 'v1' : 'candidate', file, sha256:original };
});
const previous = { contract:read(beforeId, 'contract.json'), verification:{
  ...read(beforeId, 'expectations.json'), ...read(beforeId, 'comparison.json'),
} };
const checked = { contract:read(afterId, 'contract.json'), verification:{
  ...read(afterId, 'expectations.json'), ...read(afterId, 'comparison.json'),
}, extern:{}, report:{ passed:true } };
const request = read(afterId, 'request.json');
const originals = [...new Set([request.text, request.answer, ...request.replies].filter(Boolean))];
const archiveFailure = read(afterId, 'preservation-failure.json');

// A hand-authored injected verifier exercises only assertions supported by
// the real request/answers: warehouse maintains/reads materials and a buyer
// cannot create them. It intentionally does not assert buyer or manager can
// see the full materialList projection, because that is not established.
const independentReply = {
  actors:{ warehouseActor:{ roles:['warehouse'] }, buyerActor:{ roles:['buyer'] } },
  scenarios:[{ id:'groundedControl', sources:['s4', 's8'], steps:[
    { actor:'warehouseActor', command:'createMaterial', input:{ name:'示例物料', spec:'标准', unit:'件' }, expect:{ id:1 } },
    { actor:'warehouseActor', query:'materialList', expect:{ rows:[{ _id:1, name:'示例物料', spec:'标准', unit:'件', stock:0 }] } },
    { actor:'buyerActor', command:'createMaterial', input:{ name:'另一物料', spec:'标准', unit:'件' }, expect:{ reject:'ROLE' } },
    { actor:'warehouseActor', query:'materialList', expect:{ rows:[{ _id:1, name:'示例物料', spec:'标准', unit:'件', stock:0 }] } },
  ] }],
};

async function run({ name, preserve, heal, revise, candidate = checked, modelReply = independentReply }) {
  const dir = join(out, name);
  mkdirSync(dir, { recursive:true });
  let first;
  try { preserve(previous, candidate, { originals }); }
  catch (error) { first = error; }
  assert.equal(first?.code, 'BUSINESS_REGRESSION');
  const preservation = { status:'rejected', reason:first };
  const counts = { expectation:0, revise:0 };
  const ledger = createCoordLedger();
  const result = await heal({
    preservation, ledger, lane:'lane-3-local-rule', totalPeerFixes:0, maxFixRounds:1,
    checked:candidate, initial:candidate, dir, sources:candidate.verification.sources, previous,
    orchestration:{ preserve:candidate => preserve(previous, candidate, { originals }) },
    execution:{ ask() { return async (stage, _instruction, input) => {
      assert.equal(stage, 'expectation');
      counts.expectation++;
      assert.ok(input.commands.every(op => !Object.hasOwn(op, 'roles')));
      assert.ok(input.queries.every(op => !Object.hasOwn(op, 'roles')));
      return JSON.stringify(modelReply);
    }; } },
    async revise(...args) { counts.revise++; return revise(...args); },
  });
  return { first:first.diagnostic, healed:result.healed, final:preservation.reason.diagnostic, calls:counts };
}

const snapshot = join(root, 'tmp/goal-20261230/qa/snapshot/code');
const oldPreserve = (await import(pathToFileURL(join(snapshot, 'server/core/kernel-preservation.mjs')))).preserveBusiness;
const oldHeal = (await import(pathToFileURL(join(snapshot, 'kernel/gen/plan-and-revise.mjs')))).healPreservationRegression;
const baseline = await run({ name:'baseline', preserve:oldPreserve, heal:oldHeal, async revise(_failure, _send, current) {
  // Synthetic, behavior-preserving change used only to expose the old loop.
  // The actual peer-fix output was not archived and is not reconstructed.
  const contract = structuredClone(current.contract);
  const command = contract.commands.find(op => op.id === 'createMaterial');
  command.guard = ['and', command.guard, true];
  return { ...current, contract };
} });
assert.deepEqual(baseline.calls, { expectation:0, revise:1 });
assert.equal(baseline.healed, false);
assert.equal(baseline.final.reason, 'UNVERIFIED_ROLE');
const updated = await run({ name:'updated', preserve:preserveBusiness, heal:healPreservationRegression,
  async revise() { throw new Error('A missing role probe must not revise the contract.'); } });
assert.deepEqual(updated.calls, { expectation:1, revise:0 });
assert.equal(updated.healed, false);
assert.equal(updated.final.reason, 'UNVERIFIED_ROLE');
assert.deepEqual(updated.final.roles, ['buyer', 'manager']);
assert.equal(updated.final.rule, 'queries.materialList');
// Diagnostic counterfactual only: separate a buyer's material selector from
// the warehouse's stock view. This changes neither the archived candidate nor
// its UI, and makes no claim that the whole application has been repaired.
const scopedContract = structuredClone(checked.contract);
const stockView = scopedContract.queries.find(op => op.id === 'materialList');
stockView.roles = ['warehouse'];
scopedContract.queries.push({ ...stockView, id:'materialChoices', roles:['buyer'],
  sources:['s5'], fields:['_id', 'name', 'spec', 'unit'] });
const scopedReply = structuredClone(independentReply);
scopedReply.roleEvidence = [{ role:'buyer', effect:'allow', source:'s8', quote:'只能从仓管已经建好的物料中选择，不能临时新建' }];
scopedReply.scenarios[0].steps.splice(2, 0, {
  actor:'buyerActor', query:'materialChoices', expect:{ rows:[{ _id:1, name:'示例物料', spec:'标准', unit:'件' }] },
});
const scoped = await run({ name:'scoped-control', preserve:preserveBusiness, heal:healPreservationRegression,
  candidate:{ ...checked, contract:scopedContract }, modelReply:scopedReply,
  async revise() { throw new Error('A missing role probe must not revise the contract.'); } });
assert.deepEqual(scoped.calls, { expectation:1, revise:0 });
assert.equal(scoped.final.rule, 'happyArrivalOnce');
assert.equal(scoped.final.step, 1);
const scopedComparison = JSON.parse(readFileSync(join(out, 'scoped-control/preservation-comparison.json'), 'utf8'));
const buyerChoices = scopedComparison.actions.find(action => action.group === 'queries' && action.id === 'materialChoices' && action.role === 'buyer');
const buyerCreate = scopedComparison.actions.find(action => action.group === 'commands' && action.id === 'createMaterial' && action.role === 'buyer');
assert.equal(scopedComparison.aligned, true);
assert.equal(scopedComparison.passedIds.length, 5);
assert.equal(buyerChoices.visible, 1);
assert.equal(buyerCreate.roleDenied, true);
assert.ok(buyerCreate.unchanged >= 1);
const priorScenario = previous.contract.scenarios.find(s => s.id === 'happyArrivalOnce');
const diagnosticContract = testContract(scopedContract, { sources:previous.contract.sources, scenarios:[priorScenario] });
const firstStep = replay(diagnosticContract, diagnosticContract.scenarios, { now:checked.verification.now }).scenarios[0].steps[0];
const scopedNextBlocker = {
  scenario:priorScenario.id, step:1, operation:priorScenario.steps[0].command,
  previousInputFields:Object.keys(priorScenario.steps[0].input),
  currentRequiredFields:scopedContract.commands.find(c => c.id === 'createOrder').input.filter(f => f.required).map(f => f.id),
  expected:firstStep.expected, actual:firstStep.actual,
};
assert.equal(scopedNextBlocker.actual.code, 'TYPE');
assert.ok(!scopedNextBlocker.previousInputFields.includes('materialId'));
assert.ok(scopedNextBlocker.currentRequiredFields.includes('materialId'));
const report = {
  kind:'offline copied archive plus injected verifier; no real model',
  archiveFailure, hashes, baseline, updated, scoped,
  scopedChecks:{ passed:scopedComparison.passedIds.length, buyerChoices, buyerCreate }, scopedNextBlocker,
  note:'The injected verifier is a hand-authored control, not a replay of a live model response or evidence of user approval.',
};
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'archive-replay-summary.json'), JSON.stringify(report, null, 2) + '\n');
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
