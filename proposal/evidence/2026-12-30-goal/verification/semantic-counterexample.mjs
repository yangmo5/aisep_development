// Deliberately dishonest injected verifier: tests whether a real quotation is
// sufficient to establish its meaning. This does not call a model or network.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCoordLedger } from '../../../../code/kernel/gen/coord-ledger.mjs';
import { healPreservationRegression } from '../../../../code/kernel/gen/plan-and-revise.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';
import { alice, example } from '../../../../code/kernel/test/example.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const dir = join(root, 'tmp/goal-20261230/qa/v-offline-replay/semantic-counterexample');
mkdirSync(dir, { recursive:true });
const text = 'Members may create and read items. Viewers must not read items.';
const before = example();
before.scenarios = [];
before.queries[0].where = true;
before.queries[0].fields = ['_id', 'qty'];
const contract = structuredClone(before);
contract.queries[0].roles = ['member', 'viewer'];
const viewer = { id:'v', roles:['viewer'] };
const verification = { now:'2026-01-01T00:00:00.000Z', sources:[{ id:'s1', text }],
  scenarios:[{ id:'existing', sources:['s1'], steps:[
    { actor:alice, command:'create', input:{ qty:2 }, expect:{ status:'ok', id:1 } },
    { actor:alice, query:'own', expect:{ status:'ok', rows:[{ _id:1, qty:2 }] } },
    { actor:viewer, command:'create', input:{ qty:3 }, expect:{ status:'denied', code:'ROLE', ruleId:'create' } },
  ] }], passedIds:['existing'], aligned:true, disagreements:[] };
const checked = { contract, verification, extern:{}, report:{ passed:true } };
let reason;
try { preserveBusiness({ contract:before }, checked, { originals:[text] }); }
catch (error) { reason = error; }
const preservation = { status:'rejected', reason };
const dishonest = {
  actors:{ a:{ roles:['member'] }, v:{ roles:['viewer'] } },
  // The quote is genuine, but explicitly contradicts the claimed allow.
  roleEvidence:[{ role:'viewer', effect:'allow', source:'s1', quote:'Viewers must not read items.' }],
  scenarios:[{ id:'dishonest', sources:['s1'], steps:[
    { actor:'a', command:'create', input:{ qty:2 }, expect:{ id:1 } },
    { actor:'v', query:'own', expect:{ rows:[{ _id:1, qty:2 }] } },
    { actor:'v', command:'create', input:{ qty:3 }, expect:{ reject:'ROLE' } },
  ] }],
};
let injectedCalls = 0;
const result = await healPreservationRegression({
  preservation, ledger:createCoordLedger(), lane:'lane-3-local-rule', totalPeerFixes:0, maxFixRounds:1,
  checked, initial:checked, dir, sources:[{ text }], previous:{ contract:before },
  orchestration:{ preserve:candidate => preserveBusiness({ contract:before }, candidate, { originals:[text] }) },
  execution:{ ask() { return async () => { injectedCalls++; return JSON.stringify(dishonest); }; } },
  async revise() { throw new Error('unexpected revision'); },
});
assert.equal(result.healed, false);
assert.equal(preservation.reason.diagnostic.reason, 'ROLE_EVIDENCE_REVIEW_REQUIRED');
const summary = {
  kind:'adversarial injected verifier, no real model',
  source:'Viewers must not read items.', falseClaim:'viewer may read items',
  quoteIsVerbatim:true, injectedCalls, incorrectlyHealed:result.healed, diagnostic:preservation.reason.diagnostic,
  implication:'Exact quotation checks do not establish semantic authorization.',
};
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'semantic-counterexample.json'), JSON.stringify(summary, null, 2) + '\n');
process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
