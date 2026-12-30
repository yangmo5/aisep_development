import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import test from 'node:test';
import { createCoordLedger } from '../gen/coord-ledger.mjs';
import { healPreservationRegression } from '../gen/plan-and-revise.mjs';
import { hasCommandOutcome, reusableRoleCommands } from '../gen/expectation-role-evidence.mjs';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const now = '2026-01-01T00:00:00.000Z';
const oldWords = 'An author may remove only their own item, never another person’s item.';
const currentWords = 'Contributors can create items and are their authors; keep the author rule.';
const own = ['eq',['row','_createdBy'],['actor.id']];
const actor = (id, role) => ({ id, roles:[role] });
const row = (id, owner, qty) => ({ _id:id, _rev:1, _createdAt:now, _createdBy:owner, qty, active:true });
const projected = (id, owner, qty) => ({ _id:id, _createdBy:owner, qty });
const query = (who, rows) => ({ actor:who, query:'list', expect:{ status:'ok', rows } });
const remove = (who, id, expect) => ({ actor:who, command:'remove', input:{ id }, expect });
const ok = id => ({ status:'ok', id });
const guard = { status:'denied', code:'GUARD', ruleId:'remove' };

function fixture({ later } = {}) {
  const old = example();
  old.roles = ['member'];
  old.sources = [{ id:'oldRule', text:oldWords }];
  old.commands = [{ id:'remove', sources:['oldRule'], roles:['member'],
    input:[{ id:'id', type:'integer', required:true }], target:{ entity:'item', by:'id' }, guard:own,
    effects:[{ op:'delete', entity:'item' }], modifies:['item.qty','item.active'], ensures:[] }];
  old.queries = [{ id:'list', sources:['oldRule'], roles:['member'], entity:'item', input:[],
    fields:['_id','_createdBy','qty'], where:true, order:[{ field:'_id', direction:'asc' }] }];
  old.invariants = [];
  old.scenarios = [];
  const a = actor('a','member'), b = actor('b','member');
  const oldScene = { id:'oldAuthorPolicy', sources:['old'], initial:{ item:[row(1,'a',3),row(2,'b',4)] }, steps:[
    remove(b,1,guard), query(b,[projected(1,'a',3),projected(2,'b',4)]),
    remove(a,1,ok(1)), query(b,[projected(2,'b',4)]),
  ] };
  const previous = { contract:old, verification:{ now, aligned:true, sources:[{ id:'old', text:oldWords }],
    scenarios:[oldScene], passedIds:[oldScene.id], disagreements:[] } };
  const next = structuredClone(old);
  next.roles.push('contributor');
  next.sources.push({ id:'newRule', text:currentWords });
  next.commands[0].roles.push('contributor');
  next.commands[0].sources.push('newRule');
  next.queries[0].roles.push('contributor');
  const sources = [{ text:oldWords }, { text:currentWords }, ...(later ? [{ text:later }] : [])];
  if (later) next.sources.push({ id:'later', text:later });
  const proofSources = sources.map((source, i) => ({ id:`s${i + 1}`, ...source }));
  const w = actor('w','contributor');
  const candidate = { contract:next, extern:{}, report:{ passed:true }, verification:{ now, aligned:true,
    sources:proofSources, scenarios:[{ id:'priorRead', sources:['s2'], initial:{ item:[row(1,'w',3)] },
      steps:[query(w,[projected(1,'w',3)])] }], passedIds:['priorRead'], disagreements:[] } };
  const originals = [currentWords, ...(later ? [later] : [])];
  let error;
  try { preserveBusiness(previous, candidate, { originals }); } catch (caught) { error = caught; }
  assert.equal(error?.diagnostic?.reason, 'UNVERIFIED_ROLE');
  assert.equal(error.diagnostic.rule, 'commands.remove');
  return { previous, candidate, sources, originals, error };
}

function additional(data, { omitBefore = false } = {}) {
  const ids = data.sources.map((_, i) => `s${i + 1}`);
  const both = [projected(1,'w',3),projected(2,'b',4)];
  const remaining = [projected(2,'b',4)];
  return { actors:{ w:{ roles:['contributor'] }, b:{ roles:['member'] } },
    roleEvidence:[{ role:'contributor', effect:'allow', source:'s1', quote:oldWords }],
    scenarios:[{ id:'newAuthorEvidence', sources:ids, initial:{ item:[row(1,'w',3),row(2,'b',4)] }, steps:[
      { actor:'w', command:'remove', input:{ id:2 }, expect:{ reject:'GUARD' } },
      { actor:'b', query:'list', expect:{ rows:both } },
      ...(!omitBefore ? [{ actor:'w', query:'list', expect:{ rows:both } }] : []),
      { actor:'w', command:'remove', input:{ id:1 }, expect:{ id:1 } },
      { actor:'w', query:'list', expect:{ rows:remaining } },
    ] }] };
}

function sourceReview(data, { decision = 'unchanged', identity = true, scope = own, historical = true } = {}) {
  const effects = [{ op:'delete', entity:'item' }];
  const base = { role:'contributor', operation:'remove', effects };
  return { policies:[
    ...(historical ? [{ ...base, decision:'allow', scope, citations:[{ source:'s1', quote:oldWords }] }] : []),
    ...data.sources.slice(1).map((source,i) => ({ ...base, decision:i === data.sources.length - 2 ? decision : 'unchanged',
      ...(decision === 'deny' && i === data.sources.length - 2 ? { scope:true } : {}),
      citations:[{ source:`s${i + 2}`, quote:source.text }] })),
  ], identities:identity ? [{ role:'contributor', citations:[{ source:'s2', quote:currentWords }] }] : [] };
}

async function run(t, data, { extra = additional(data), review = sourceReview(data) } = {}) {
  const preservation = { status:'rejected', reason:data.error }, calls = [];
  const result = await healPreservationRegression({ preservation, ledger:createCoordLedger(), lane:'lane-3-local-rule',
    totalPeerFixes:0, maxFixRounds:1, checked:data.candidate, initial:data.candidate, previous:data.previous,
    sources:data.sources, dir:dirname(tempFile(t)),
    orchestration:{ preserve:checked => preserveBusiness(data.previous, checked, { originals:data.originals }) },
    execution:{ ask:() => async (_stage, _instruction, input) => {
      calls.push(structuredClone(input));
      return JSON.stringify(input.kind === 'role-command-source-review' ? review : extra);
    } },
    async revise() { throw Error('a missing role probe must not rewrite the contract'); },
  });
  return { result, preservation, calls };
}

test('new actor inherits a source-reviewed author deletion with old and new replays and real readback', async t => {
  const data = fixture();
  const reusable = reusableRoleCommands(data.previous, data.candidate, data.error.diagnostic);
  assert.deepEqual(reusable.map(item => [item.role,item.scenario,item.sources]), [['contributor','oldAuthorPolicy',['old']]]);
  const { result, preservation, calls } = await run(t,data);
  assert.equal(result.healed, true, JSON.stringify(preservation.reason.diagnostic));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].kind, 'role-command-source-review');
  assert.equal(Object.hasOwn(calls[1], 'scenarios'), false);
  assert.equal(Object.hasOwn(calls[1], 'commands'), false);
  assert.ok(result.checked.verification.passedIds.includes('newAuthorEvidence'));
  assert.equal(result.checked.verification.preservationRoleReview.reusedCommands[0].scenario, 'oldAuthorPolicy');
  assert.deepEqual(result.final.contract, data.candidate.contract);
});

test('an old command used only as setup is not reusable authorization evidence', () => {
  const data=fixture();
  data.previous.verification.preservationSupplements=[
    {rule:'queries.list',roles:['member'],scenarios:['oldAuthorPolicy']}];
  assert.deepEqual(reusableRoleCommands(data.previous,data.candidate,data.error.diagnostic),[]);
});

test('a later withdrawal overrides an earlier grant even if the supplemental example says allow', async t => {
  const data = fixture({ later:'Contributors must no longer remove any items.' });
  const { result, preservation } = await run(t,data,{ review:sourceReview(data,{ decision:'deny' }) });
  assert.equal(result.healed, false);
  assert.equal(preservation.reason.diagnostic.reason, 'ROLE_EVIDENCE_CONFLICT');
});

test('a source denial for other people does not conflict with the narrower owner-only action', async t => {
  const data = fixture();
  const review = sourceReview(data);
  review.policies.push({ role:'contributor', operation:'remove', effects:[{ op:'delete', entity:'item' }],
    decision:'deny', scope:['ne',['row','_createdBy'],['actor.id']], citations:[{ source:'s1', quote:oldWords }] });
  const { result, preservation } = await run(t,data,{ review });
  assert.equal(result.healed, true, JSON.stringify(preservation.reason.diagnostic));
});

test('an unrelated role may deny an operation without describing an effect, but its citation must be genuine', async t => {
  for (const forged of [false, true]) {
    const data = fixture();
    const review = sourceReview(data);
    review.policies.push({ role:'member', operation:'remove', effects:[], decision:'deny', scope:true,
      citations:[{ source:'s1', quote:forged ? 'a fabricated statement' : oldWords }] });
    const { result, preservation } = await run(t,data,{ review });
    assert.equal(result.healed, !forged, JSON.stringify(preservation.reason.diagnostic));
    if (forged) assert.equal(preservation.reason.diagnostic.recovery, 'SOURCE_REVIEW_UNGROUNDED');
  }
});

test('an empty effect on the target role cannot establish its authorization', async t => {
  const data = fixture();
  const review = sourceReview(data);
  review.policies[0].effects = [];
  const { result, preservation } = await run(t,data,{ review });
  assert.equal(result.healed, false);
  assert.equal(preservation.reason.diagnostic.recovery, 'SOURCE_REVIEW_UNGROUNDED');
});

test('reading, a role name, and an unrelated old authorization cannot establish execution permission', async t => {
  for (const reviewOptions of [{ identity:false }, { historical:false }, { scope:true, decision:'unknown' }]) {
    const data = fixture();
    const { result, preservation } = await run(t,data,{ review:sourceReview(data,reviewOptions) });
    assert.equal(result.healed, false);
    assert.equal(preservation.reason.diagnostic.reason, 'ROLE_EVIDENCE_REVIEW_REQUIRED');
  }
});

test('a changed command effect or owner guard cannot reuse old authorization', () => {
  for (const change of [op => { op.guard = true; }, op => { op.effects[0].op = 'update'; }]) {
    const data = fixture();
    change(data.candidate.contract.commands[0]);
    assert.deepEqual(reusableRoleCommands(data.previous,data.candidate,data.error.diagnostic), []);
  }
});

test('an old successful response without the same target read back before and after is not reusable', () => {
  const data = fixture();
  data.previous.verification.scenarios[0].steps.splice(1,1);
  assert.deepEqual(reusableRoleCommands(data.previous,data.candidate,data.error.diagnostic), []);
});

test('a command success without matching before-and-after target observations stays blocked', async t => {
  const data = fixture();
  const { result, preservation, calls } = await run(t,data,{ extra:additional(data,{ omitBefore:true }) });
  assert.equal(result.healed, false);
  assert.equal(calls.length, 1);
  assert.equal(preservation.reason.diagnostic.recovery, 'COMMAND_OUTCOME_UNVERIFIED');
  assert.equal(hasCommandOutcome(result.checked.verification,result.checked,data.error.diagnostic,'contributor'), false);
});

test('a batched read gap cannot be filled by an unscoped command-only supplement', async t => {
  const data = fixture();
  data.candidate.verification.scenarios[0].steps[0].actor = actor('a','member');
  try { preserveBusiness(data.previous,data.candidate,{ originals:data.originals }); } catch (error) { data.error = error; }
  assert.equal(data.error.diagnostic.rule, 'commands.remove');
  const { result, preservation, calls } = await run(t,data);
  assert.equal(result.healed, false);
  assert.equal(calls.length, 1);
  assert.equal(preservation.reason.diagnostic.recovery, 'ROLE_EVIDENCE_UNGROUNDED');
});
