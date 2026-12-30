// Read-only synthetic QA archive replay with injected responses. No network or model.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCoordLedger } from '../../../../code/kernel/gen/coord-ledger.mjs';
import { healPreservationRegression } from '../../../../code/kernel/gen/plan-and-revise.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const copyRoot = join(root, 'tmp/goal-20261230/qa/v-offline-replay');
const originalRoot = join(root, 'tmp/goal-20261230/qa/studio/projects/p_20261229_71fab3/kernel');
const out = join(root, 'tmp/goal-20261230/qa/v2-offline-replay');
mkdirSync(out, { recursive:true });
const oldId = 'db34ae85-afad-42a1-b4e8-2c8ec9ef9162';
const newId = '5ba3871a-9c4c-4390-b54f-5ea4acb2ac31';
const files = [
  [oldId,'contract.json'], [oldId,'expectations.json'], [oldId,'comparison.json'],
  [newId,'contract.json'], [newId,'expectations.json'], [newId,'comparison.json'],
  [newId,'request.json'], [newId,'preservation-failure.json'],
];
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const beforeHashes = files.map(([id,file]) => {
  const original = sha(join(originalRoot,id,file));
  assert.equal(sha(join(copyRoot,id,file)), original);
  return { version:id === oldId ? 'first' : 'candidate', file, sha256:original };
});
const read = (id,file) => JSON.parse(readFileSync(join(copyRoot,id,file), 'utf8'));
const previous = { contract:read(oldId,'contract.json'), verification:{
  ...read(oldId,'expectations.json'), ...read(oldId,'comparison.json'),
} };
const checked = { contract:read(newId,'contract.json'), verification:{
  ...read(newId,'expectations.json'), ...read(newId,'comparison.json'),
}, extern:{}, report:{ passed:true } };
const request = read(newId,'request.json');
const originals = [...new Set([request.text, request.answer, ...request.replies].filter(Boolean))];
const reply = {
  actors:{ warehouseActor:{ roles:['warehouse'] }, buyerActor:{ roles:['buyer'] } },
  scenarios:[{ id:'groundedControl', sources:['s4','s8'], steps:[
    { actor:'warehouseActor', command:'createMaterial', input:{ name:'示例物料', spec:'标准', unit:'件' }, expect:{ id:1 } },
    { actor:'warehouseActor', query:'materialList', expect:{ rows:[{ _id:1, name:'示例物料', spec:'标准', unit:'件', stock:0 }] } },
    { actor:'buyerActor', command:'createMaterial', input:{ name:'另一物料', spec:'标准', unit:'件' }, expect:{ reject:'ROLE' } },
    { actor:'warehouseActor', query:'materialList', expect:{ rows:[{ _id:1, name:'示例物料', spec:'标准', unit:'件', stock:0 }] } },
  ] }],
};

async function run(name, candidate, modelReply) {
  const dir = join(out,name);
  mkdirSync(dir,{ recursive:true });
  let first;
  try { preserveBusiness(previous,candidate,{ originals }); } catch (error) { first = error; }
  assert.equal(first?.diagnostic?.reason,'UNVERIFIED_ROLE');
  const initial = structuredClone(first.diagnostic);
  const preservation = { status:'rejected', reason:first };
  const calls = { verifier:0, sourceReview:0, revise:0 };
  const result = await healPreservationRegression({
    preservation, ledger:createCoordLedger(), lane:'lane-3-local-rule', totalPeerFixes:0, maxFixRounds:1,
    checked:candidate, initial:candidate, dir, sources:candidate.verification.sources, previous,
    orchestration:{ preserve:spec => preserveBusiness(previous,spec,{ originals }) },
    execution:{ ask:() => async (stage,_prompt,input) => {
      assert.equal(stage,'expectation');
      if (input.kind === 'role-source-review') { calls.sourceReview++; throw new Error('unexpected source review'); }
      calls.verifier++;
      return JSON.stringify(modelReply);
    } },
    async revise() { calls.revise++; throw new Error('unexpected contract rewrite'); },
  });
  return { initial, healed:result.healed, diagnostic:preservation.reason.diagnostic, calls };
}

const full = await run('full-candidate',checked,reply);
assert.equal(full.healed,false);
assert.equal(full.diagnostic.reason,'UNVERIFIED_ROLE');
assert.deepEqual(full.diagnostic.roles,['buyer','manager']);
const contract = structuredClone(checked.contract);
const stockView = contract.queries.find(op => op.id === 'materialList');
stockView.roles = ['warehouse'];
contract.queries.push({ ...stockView, id:'materialChoices', roles:['buyer'], sources:['s5'], fields:['_id','name','spec','unit'] });
const scopedReply = structuredClone(reply);
scopedReply.roleEvidence = [{ role:'buyer', effect:'allow', source:'s8', quote:'只能从仓管已经建好的物料中选择，不能临时新建' }];
scopedReply.scenarios[0].steps.splice(2,0,{
  actor:'buyerActor', query:'materialChoices', expect:{ rows:[{ _id:1, name:'示例物料', spec:'标准', unit:'件' }] },
});
const scoped = await run('scoped-counterfactual',{ ...checked, contract },scopedReply);
assert.equal(scoped.healed,false);
assert.equal(scoped.diagnostic.rule,'happyArrivalOnce');
assert.equal(scoped.diagnostic.step,1);
assert.equal(scoped.diagnostic.reason,'INTERFACE_INPUT_MISSING');
assert.equal(scoped.diagnostic.operation,'commands.createOrder');
assert.deepEqual(scoped.diagnostic.missingFields,['materialId']);
assert.equal(scoped.diagnostic.actual.code,'TYPE');
for (const [index,[id,file]] of files.entries()) assert.equal(sha(join(originalRoot,id,file)),beforeHashes[index].sha256);
const report = {
  kind:'offline copied synthetic archive; injected verifier; no model or network',
  originalFilesUnchanged:true, archiveFiles:beforeHashes,
  full, scoped,
  limitations:'The scoped candidate and verifier are controls, not adopted business decisions, source approval, or the missing original peer-fix response.',
};
const target = join(dirname(fileURLToPath(import.meta.url)),'archive-replay-v2.json');
writeFileSync(target,JSON.stringify(report,null,2)+'\n');
process.stdout.write(JSON.stringify({ full, scoped, originalFilesUnchanged:true },null,2)+'\n');
