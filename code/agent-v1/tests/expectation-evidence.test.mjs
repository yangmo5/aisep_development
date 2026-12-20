import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareExpectation, reviewExpectations, observeStep} from '../server/requirements/space/hci/expectation-evidence.mjs';

const basis = {origin: 'user_confirmed', operationId: 'action.hide', actorRoles: ['role.member'],
  expected: {status: 'denied', worldUnchanged: true}};
const observed = {operationId: 'action.hide', actorRoles: ['role.member'], status: 'denied', beforeHash: 'a', afterHash: 'a'};
const check = (patch, override = {}) => compareExpectation({basis, observation: {...observed, ...patch},
  current: true, applicable: true, ...override}).status;

test('compare the declared identity, state, status and authority independently', () => {
  assert.equal(check({}), 'passed');
  assert.equal(check({actorRoles: ['role.member', 'role.member']}), 'passed');
  for (const patch of [{actorRoles:['role.moderator']}, {afterHash:'b'}, {operationId:'action.delete'},
    {status:'allowed', beforeHash:null}, {error:'TIMEOUT'}]) assert.equal(check(patch), 'failed');
  for (const patch of [{beforeHash:null, afterHash:null}, {afterHash:null}, {actorRoles:null}]) assert.equal(check(patch), 'missing');
  for (const origin of ['model_draft', 'derived', 'unknown']) assert.equal(check({}, {basis:{...basis, origin}}), 'missing');
  assert.equal(check({}, {basis:null}), 'missing');
  assert.equal(check({}, {observation:null}), 'missing');
  assert.equal(check({status:'allowed'}, {current:false}), 'stale');
  assert.equal(check({}, {applicable:false}), 'not_applicable');
});

test('partial state, row, notice and reference assertions cannot disappear', () => {
  const before = {stock: 2, borrowed: 3};
  const step = {id:'step', actionId:basis.operationId, actorRoles:basis.actorRoles, status:'denied', before, after:before,
    rows:[{key:1, value:2}], notices:['limit'], reasonCodes:['GUARD_DENIED']};
  const expected = {status:'denied', state:{stock:2}, includesRow:{key:1}, notices:['limit'], distinctNoticesFrom:'prior'};
  const verdict = (patch, previous = [{id:'prior', notices:['ok']}]) => compareExpectation({current:true, applicable:true,
    basis:{...basis, expected:{...expected, ...patch}}, observation:observeStep(step, previous)}).status;
  assert.equal(verdict({}), 'passed');
  for (const patch of [{state:{stock:3}}, {includesRow:{key:2}}, {notices:['ok']}, {reasonCodes:['ROLE_DENIED']}]) assert.equal(verdict(patch), 'failed');
  assert.equal(verdict({}, [{id:'prior', notices:['limit']}]), 'failed');
  assert.equal(verdict({}, []), 'missing');
  assert.equal(verdict({unknown:true}), 'missing');
  assert.deepEqual(observeStep({...step, after:{...before, stock:1}}).changedFields, ['stock']);
});

test('only mapped authored steps may be reviewed, generated probes and ambiguous links stay missing', () => {
  const source = {id:'s', actionId:'post', expect:{status:'allowed', state:{stock:1}}};
  const space = {trajectories:[{id:'t', steps:[source]}], sourceLedger:{clauses:[{id:'c', text:'Post'}], obligations:[{id:'o', clauseId:'c'}]}};
  const step = {...source, id:'scenario-s', actorRoles:['writer'], expect:{status:'allowed', state:{stock:1, extra:2}}};
  const scenario = {id:'scenario.direct.t', acceptanceIds:['a'], steps:[step, {id:'probe', queryId:'read', expect:{status:'allowed'}}]};
  const specification = {scenarios:[scenario], semanticPlans:[{obligationIds:['o'], mappings:[{objectId:'post', acceptanceIds:['a']}]}]};
  const review = () => reviewExpectations({space, working:{hash:'h'}, handoff:{specification}});
  const [first, probe] = review().rows;
  assert.deepEqual(first.basis.expected, source.expect);
  assert.deepEqual(first.derivedFields, ['extra']);
  assert.equal(first.basis.actorRoles, null);
  assert.equal(first.basis.stepId, 's');
  assert.equal(probe.basis.origin, 'derived');
  assert.equal(probe.reviewable, false);
  scenario.steps.push({...step});
  assert.equal(review().rows[0].reviewable, false);
});

test('external test receipts are pinned to the step and exact published build', async () => {
  const {externalVerdict} = await import('../server/core/requirement-evidence.mjs');
  const binding = {projectId:'test',runId:'run',attempt:1,baselineId:'b', releaseHash:'r', inputHash:'i', planHash:'p', revision:'v', buildHash:'build',
    stepId:'s', scenarioId:'q', basisHash:'basis'};
  const receipt = {binding, observation:observed};
  const check = (patch, result = receipt) => externalVerdict({basis, binding:{...binding,...patch}, receipt:result, current:true, applicable:true});
  assert.equal(check({}).status, 'passed');
  for (const key of Object.keys(binding)) assert.equal(check({[key]:'new'}).status, 'stale');
  assert.equal(check({}, null).status, 'missing');
  assert.equal(check({}, {...receipt, observation:{...observed, actorRoles:['other']}}).status, 'failed');
});
