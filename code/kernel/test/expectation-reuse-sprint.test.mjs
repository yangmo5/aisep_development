import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { verifyExpectations } from '../gen/expectation.mjs';
import { alice, example } from './example.mjs';
import { tempFile } from './database.mjs';

const ok = id => ({ status: 'ok', id });
const denied = { status: 'denied', code: 'GUARD', ruleId: 'create' };

function limited(max = 4) {
  const contract = example();
  contract.sources[0].text = 'Members can add up to four items and read their own entries.';
  contract.commands[0].guard = ['lte', ['input', 'qty'], max];
  contract.commands[0].ensures = [['lte', ['row', 'qty'], max]];
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 'existing', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 6 }, expect: max >= 6 ? ok(1) : denied },
  ] }];
  return contract;
}

function independent(limit) {
  return { actors: { a: { roles: ['member'] } }, scenarios: [{
    id: 'boundary', sources: ['s1'], actor: 'a', steps: [
      { command: 'create', input: { qty: limit }, expect: { id: 1 } },
      { command: 'create', input: { qty: limit + 1 }, expect: { reject: 'GUARD' } },
      { query: 'own', expect: { rows: [{ _id: 1, qty: limit }] } },
    ],
  }] };
}

async function verified(t, contract, sources) {
  return verifyExpectations({ dir: dirname(tempFile(t)), candidate: { contract }, sources,
    async ask() { return JSON.stringify(independent(4)); },
    async revise() { throw new Error('unexpected revision'); },
  });
}

test('a new source cannot be skipped by replaying an older passing verification', async t => {
  const contract = limited();
  const oldSources = [{ text: 'Up to four items.' }];
  const prior = await verified(t, contract, oldSources);
  let calls = 0;
  const result = await verifyExpectations({ dir: dirname(tempFile(t)), candidate: { contract },
    sources: [...oldSources, { text: 'Now accept no more than two items.' }], existingPlan: prior.verification,
    async ask() {
      calls++;
      const doc = independent(2);
      doc.scenarios[0].sources = ['s2'];
      return JSON.stringify(doc);
    },
    async revise() { return { error: 'UNCHANGED' }; },
  });
  assert.equal(calls, 1);
  assert.equal(result.verification.aligned, false);
  assert.equal(result.verification.scenarios[0].sources[0], 's2');
});

test('a changed public interface requires new independent verification', async t => {
  const contract = limited();
  const sources = [{ text: 'Up to four items.' }];
  const prior = await verified(t, contract, sources);
  const changed = structuredClone(contract);
  changed.commands[1].input.push({ id: 'note', type: 'text', required: false });
  let calls = 0;
  const result = await verifyExpectations({ dir: dirname(tempFile(t)), candidate: { contract: changed },
    sources, existingPlan: prior.verification,
    async ask() { calls++; return JSON.stringify(independent(4)); },
    async revise() { throw new Error('unexpected revision'); },
  });
  assert.equal(result.verification.aligned, true);
  assert.equal(calls, 1);
});

test('changed operation provenance invalidates replay even when the public interface is identical', async t => {
  const contract = limited();
  const sources = [{ text: 'Members can add up to four items and read their own entries.' },
    { text: 'The secondary rule applies only to managers.' }];
  const prior = await verified(t, contract, sources);
  const changed = structuredClone(contract);
  changed.sources.push({id:'other',text:sources[1].text});
  changed.queries[0].sources = ['other'];
  let calls = 0;
  const result = await verifyExpectations({dir:dirname(tempFile(t)), candidate:{contract:changed},
    sources, existingPlan:prior.verification,
    async ask() { calls++; return JSON.stringify(independent(4)); },
    async revise() { throw new Error('unexpected revision'); },
  });
  assert.equal(result.verification.aligned,true);
  assert.equal(calls,1);
});

test('a bound unchanged plan is reused even when the candidate needs repair', async t => {
  const sources = [{ text: 'Up to four items.' }];
  const prior = await verified(t, limited(4), sources);
  let calls = 0, revisions = 0;
  const result = await verifyExpectations({ dir: dirname(tempFile(t)), candidate: { contract: limited(2) },
    sources, existingPlan: prior.verification,
    async ask() { calls++; throw new Error('must replay the original independent checks'); },
    async revise(failure) {
      revisions++;
      assert.equal(failure.disagreements[0].scenario, 'boundary');
      return { contract: limited(4) };
    },
  });
  assert.equal(calls, 0);
  assert.equal(revisions, 1);
  assert.equal(result.verification.aligned, true);
  assert.deepEqual(result.verification.scenarios, prior.verification.scenarios);
});

test('a failed replay retains its independent expectations when revision fails', async t => {
  const sources = [{text:'Up to four items.'}];
  const prior = await verified(t,limited(4),sources);
  let calls=0, revisions=0;
  const result=await verifyExpectations({dir:dirname(tempFile(t)),candidate:{contract:limited(2)},
    sources,existingPlan:prior.verification,
    async ask(){calls++;throw new Error('existing evidence must not be rewritten');},
    async revise(){revisions++;return {error:'UNRESOLVED'};},
  });
  assert.equal(calls,0);
  assert.equal(revisions,1);
  assert.equal(result.verification.aligned,false);
  assert.equal(result.verification.revisionError,'UNRESOLVED');
  assert.deepEqual(result.verification.scenarios,prior.verification.scenarios);
});

test('a plan marked unaligned is not reused even if it carries an old binding', async t => {
  const contract=limited(), sources=[{text:'Up to four items.'}];
  const prior=await verified(t,contract,sources);
  let calls=0;
  const result=await verifyExpectations({dir:dirname(tempFile(t)),candidate:{contract},sources,
    existingPlan:{...prior.verification,aligned:false},
    async ask(){calls++;return JSON.stringify(independent(4));},
    async revise(){throw new Error('unexpected revision');},
  });
  assert.equal(calls,1);
  assert.equal(result.verification.aligned,true);
});


test('a legacy archive without a public-interface binding does not qualify for reuse', async t => {
  const contract = limited();
  const sources = [{ text: 'Up to four items.' }];
  const prior = await verified(t, contract, sources);
  delete prior.verification.planBinding;
  let calls = 0;
  const result = await verifyExpectations({ dir: dirname(tempFile(t)), candidate: { contract },
    sources, existingPlan: prior.verification,
    async ask() { calls++; return JSON.stringify(independent(4)); },
    async revise() { throw new Error('unexpected revision'); },
  });
  assert.equal(result.verification.aligned, true);
  assert.equal(calls, 1);
});

test('replay rejects changed expectations even if the caller kept the binding', async t => {
  const contract = limited();
  const sources = [{ text: 'Up to four items.' }];
  const prior = await verified(t, contract, sources);
  prior.verification.scenarios[0].steps[1].expect = { status: 'ok', id: 2 };
  let calls = 0;
  const result = await verifyExpectations({ dir: dirname(tempFile(t)), candidate: { contract },
    sources, existingPlan: prior.verification,
    async ask() { calls++; return JSON.stringify(independent(4)); },
    async revise() { throw new Error('unexpected revision'); },
  });
  assert.equal(result.verification.aligned, true);
  assert.equal(calls, 1);
});

test('supplemented and strict-denial plans are not treated as fresh complete evidence', async t => {
  const contract = limited();
  const sources = [{ text: 'Up to four items.' }];
  const prior = await verified(t, contract, sources);
  for (const change of [
    { sampleCorrections:[{kind:'nullableTypeSample'}] },
    { preservationSupplements:[{rule:'commands.create',roles:['member'],scenarios:['boundary']}] },
    { verifierSelfAudit:{status:'corrected'} },
    { revisionError:'INTERFACE_CHANGED' },
    { strictAligned:false, denialDifferences:[{scenario:'boundary'}] },
  ]) {
    let calls = 0;
    const result = await verifyExpectations({ dir: dirname(tempFile(t)), candidate:{contract}, sources,
      existingPlan:{...prior.verification,...change},
      async ask() { calls++; return JSON.stringify(independent(4)); },
      async revise() { throw new Error('unexpected revision'); },
    });
    assert.equal(result.verification.aligned, true);
    assert.equal(calls, 1);
  }
});

test('changed verifier guidance requires a new plan even with the same sources and interface', async t => {
  const contract = limited();
  const sources = [{ text: 'Up to four items.' }];
  const prior = await verified(t, contract, sources);
  let calls = 0;
  const result = await verifyExpectations({ dir: dirname(tempFile(t)), candidate: {contract}, sources,
    existingPlan: prior.verification,
    archivedScenarioActorInstruction: 'Recheck the user statements and explicitly specify every actor.',
    async ask() { calls++; return JSON.stringify(independent(4)); },
    async revise() { throw new Error('unexpected revision'); },
  });
  assert.equal(result.verification.aligned, true);
  assert.equal(calls, 1);
});
