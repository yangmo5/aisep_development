import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {canonicalHash, computeImplementationHash} from '../../identity.mjs';
import {runTrajectory} from '../projectors.mjs';
import {createSpaceKnowledgeCatalog, evaluateSpaceKnowledge, planSpaceKnowledgeMigration, SPACE_KNOWLEDGE_PINS} from '../knowledge-bridge.mjs';
import {confirmFragment, crossOrderHistoryFixture, fixture, projectReceivableFixture, substituteReceivableForeignKey} from './maintenance-fixtures.mjs';

const contracts = new Map([
  ['typed-composition', '4c14f8210138c76b07c2f5a86df5310c3ec42d850798090c05a15110e576852d'],
  ['independent-support', 'a65922ba33e90aa52a672eb4b85e660352e2957550cda67d36a239144794c3d2'],
  ['migration-preserves-policy', '28002e35d1276a17c37e76e5a57025bc0d046a6bbafe7e18e2462471c772001c'],
  ['unknown-is-explicit', '95fdd230288faef75a5cf1933af984d6dacb2c93ccfedbf000ef3ce80e0331a6'],
]);
const implementationFiles = ['maintenance-runner.mjs', 'maintenance-fixtures.mjs', 'catalog.mjs', 'projections.mjs',
  'access.mjs', 'history.mjs', 'related.mjs', 'relation-review.mjs', '../knowledge-bridge.mjs', '../closure.mjs', '../materialize.mjs',
  '../schema.mjs', '../projectors.mjs', '../stage.mjs', '../templates/sales-space.mjs'];
const testProfile = new Map([
  ['hole.capacity.accounting', 'capacity.physical-only'], ['hole.marker.meaning', 'event-time-fact'],
  ['hole.access.policy', 'access.separate-duties'], ['hole.external-payment-effect', false],
]);

function checkerIdentity() {
  const code = implementationFiles.map(file => [file, createHash('sha256').update(fs.readFileSync(new URL(file, import.meta.url))).digest('hex')]);
  return {id: 'aisep-requirements-knowledge-maintenance', version: '1.0.0', hash: canonicalHash({code,
    runtime: computeImplementationHash(), contracts: Object.fromEntries(contracts), baselines: SPACE_KNOWLEDGE_PINS})};
}

function maintenanceFixture() {
  const input = fixture();
  for (const [holeId, value] of testProfile) confirmFragment(input.space, holeId, value, `decision.maintenance.${holeId.slice(5)}`);
  const batchDecision = projectReceivableFixture(input);
  return {input, batchDecision};
}

const same = (a, b) => canonicalHash(a) === canonicalHash(b);
const contribution = (result, kind) => result.contributions.find(item => item.kind === kind);
const active = (result, kind) => {
  const item = contribution(result, kind);
  return Boolean(result.closure?.obligations.some(obligation => obligation.id === item?.obligationId && obligation.activeInCandidateIds.length));
};
const residualCodes = result => result.residual.map(item => item.code);
const observation = (id, expected, actual) => ({id, passed: same(expected, actual), expectationHash: canonicalHash(expected), actual});

function composition(evaluate, input, positive) {
  const trace = contribution(positive, 'readback-scenario');
  const candidate = positive.candidates?.candidates.find(item => item.valid);
  const execution = trace?.trajectoryId && candidate ? runTrajectory(positive.space, candidate, trace.trajectoryId) : null;
  const results = [observation('authorized-write-read-refusal',
    {status: 'ok', active: [true, true, true, true, true], write: 'allowed', reads: [
      {status: 'allowed', rows: [{value: true}]}, {status: 'denied', rows: null},
    ], modelPreserved: true},
    {status: positive.status, active: ['save-path', 'authorized-query', 'readback-scenario', 'readback-choice', 'restart'].map(kind => active(positive, kind)),
      write: execution?.steps.find(step => step.id === trace.writeStepId)?.status ?? null,
      reads: execution?.queries.map(({status, rows}) => ({status, rows})) ?? [],
      modelPreserved: same(input.space.base.model, positive.space.base.model) && same(input.space.fragments, positive.space.fragments)})];
  for (const name of ['persistence-only', 'different-fact', 'different-scope', 'ungranted-audience']) {
    const {input: altered} = maintenanceFixture();
    const promise = altered.space.base.capabilities.find(item => item.kind === 'fact.promised-later-observation');
    if (name === 'persistence-only') altered.space.base.capabilities = altered.space.base.capabilities.filter(item => item !== promise);
    if (name === 'different-fact') promise.fact = 'field.order.quantity';
    const args = {...altered};
    if (name === 'different-scope') args.capabilityScopes = {[promise.id]: 'scope.maintenance.other'};
    if (name === 'ungranted-audience') args.readbackGrants = {};
    const result = evaluate(args);
    results.push(observation(name, {status: 'unknown', save: true, exposesRead: false},
      {status: result.status, save: active(result, 'save-path'), exposesRead: Boolean(contribution(result, 'authorized-query')?.queryId)}));
  }
  return results;
}

function independentSupport(evaluate, input, positive) {
  const id = contribution(positive, 'save-path')?.obligationId;
  const support = (result, obligationId) => result.supports[obligationId] ?? [];
  const original = support(positive, id);
  const results = [observation('multiple-interpretations-and-premises', {multipleRules: true, multipleClauses: true, multiplePremises: true}, {
    multipleRules: new Set(original.map(item => item.ruleHash)).size >= 2,
    multipleClauses: new Set(original.flatMap(item => item.sourcePins.map(source => source.excerptHash))).size >= 2,
    multiplePremises: original.some(item => item.premises[0].alternatives.length >= 2),
  })];
  const originalIds = input.space.base.capabilities.filter(item => item.kind === 'fact.persist' && item.fact === input.bindings[0].fieldId).map(item => item.id);
  for (const withdrawn of originalIds) {
    const {input: altered} = maintenanceFixture();
    altered.space.base.capabilities = altered.space.base.capabilities.filter(item => item.id !== withdrawn);
    const remaining = originalIds.filter(capability => capability !== withdrawn).sort();
    // Rebind the fixture's independent project constraint to the surviving declaration.
    for (const constraint of altered.space.constraints.filter(item => item.requiresCapabilityIds?.includes(withdrawn))) {
      constraint.requiresCapabilityIds = [...new Set(constraint.requiresCapabilityIds.flatMap(id => id === withdrawn ? remaining : [id]))];
    }
    const result = evaluate(altered);
    const alternatives = support(result, id).flatMap(item => item.premises.flatMap(premise => premise.alternatives.map(entry => entry.capabilityId)));
    results.push(observation(`withdraw:${withdrawn}`, {active: true, sameObligation: true, remaining},
      {active: active(result, 'save-path'), sameObligation: Boolean(id && contribution(result, 'save-path')?.obligationId === id), remaining: [...new Set(alternatives)].sort()}));
  }
  return results;
}

function migration(published, draftPin, input, batchDecision, requiresK2, evaluate) {
  const base = SPACE_KNOWLEDGE_PINS.k1;
  const projectResidual = [{id: 'maintenance.runtime.pending', code: 'PROJECT_RUNTIME_PENDING'}];
  const args = {...input, catalog: published, oldPins: [base], newPins: [draftPin], projectResidual};
  const before = canonicalHash(input.space);
  const result = planSpaceKnowledgeMigration(args);
  const results = [observation('preserves-batch-baseline-residual', {status: 'review', batch: true, unchanged: true, pending: true, pinned: true}, {
    status: result.status, batch: result.effectiveDecisions.some(item => same(item, batchDecision)) && result.candidate.space.decisions.some(item => same(item, batchDecision)),
    unchanged: canonicalHash(input.space) === before && result.baseline?.spaceHash === before,
    pending: result.residual.some(item => item.id === projectResidual[0].id) && result.residual.some(item => item.code === 'SYSTEM_EVIDENCE_REQUIRED'),
    pinned: same(result.baseline?.pins ?? [], [base]) && same(result.candidate.pins, [draftPin]),
  })];
  const choice = {id: 'decision.maintenance.current-value', bindingId: input.bindings[0].id, policyId: 'readback-value', value: 'current-value'};
  const conflict = planSpaceKnowledgeMigration({...args, oldPins: requiresK2 ? [base] : [draftPin],
    newPins: requiresK2 ? [draftPin] : [SPACE_KNOWLEDGE_PINS.k2], customizations: [choice]});
  const issue = conflict.conflicts.find(entry => entry.decisionId === choice.id);
  results.push(observation('locates-project-policy-conflict', {status: 'conflict', retained: true, old: true, next: true, reviewable: false}, {
    status: conflict.status, retained: conflict.retainedDecisions.some(item => same(item, choice)), old: Boolean(issue?.oldPolicy?.allowedValues.includes(choice.value)),
    next: Boolean(issue?.newPolicy?.allowedValues.includes('recorded-value') && !issue.newPolicy.allowedValues.includes(choice.value)), reviewable: conflict.candidate.eligibleForReview,
  }));
  if (!requiresK2) return results;
  const next = result.newEvaluation;
  const history = contribution(next, 'history-continuity');
  const related = contribution(next, 'related-readback');
  results.push(observation('related-and-history-readback', {newChecks: true, history: true, related: true, executed: true,
    objectKey: ['orderId'], eventKey: ['eventId', 'orderId'], sameObject: true, reviewedLink: {orderRef: 'orderId'}}, {
    newChecks: ['history-continuity', 'related-readback'].every(kind => result.impact.added.some(item => item.kind === kind)),
    history: Boolean(history?.projectCheck && active(next, 'history-continuity')),
    related: Boolean(related?.projectCheck && active(next, 'related-readback')), executed: (next.verification?.scenarioRuns ?? 0) >= 3,
    objectKey: history?.projectCheck?.objectIdentity?.columns ?? [], eventKey: history?.projectCheck?.eventIdentity?.columns ?? [],
    reviewedLink: related?.projectCheck?.relation?.linkFields ?? null,
    sameObject: Boolean(history?.projectCheck?.objectIdentity && related?.projectCheck?.primaryIdentity
      && same(history.projectCheck.objectIdentity, related.projectCheck.primaryIdentity)),
  }));
  const {input: reassigned} = maintenanceFixture();
  substituteReceivableForeignKey(reassigned);
  const wrongRelation = evaluate(reassigned);
  results.push(observation('rejects-substituted-receivable-foreign-key', {status: 'unknown', checked: false, reviewMismatch: true}, {
    status: wrongRelation.status, checked: Boolean(contribution(wrongRelation, 'related-readback')?.projectCheck),
    reviewMismatch: residualCodes(wrongRelation).includes('RELATED_RELATION_REVIEW_MISMATCH'),
  }));
  const {input: unrelated} = maintenanceFixture();
  const relatedRead = unrelated.space.trajectories.find(item => item.id === 'trajectory.project.receivable');
  relatedRead.steps.unshift(relatedRead.steps.pop());
  const failed = evaluate(unrelated);
  results.push(observation('rejects-pre-write-receivable', {status: 'unknown', checked: false, pending: true}, {
    status: failed.status, checked: Boolean(contribution(failed, 'related-readback')?.projectCheck),
    pending: residualCodes(failed).includes('RELATED_READ_AFTER_WRITE_REQUIRED'),
  }));
  const {input: crossOrder} = maintenanceFixture();
  crossOrderHistoryFixture(crossOrder);
  const wrongObject = evaluate(crossOrder);
  results.push(observation('rejects-quantity-as-order-identity', {status: 'unknown', history: false, related: false, identityMissing: true}, {
    status: wrongObject.status, history: Boolean(contribution(wrongObject, 'history-continuity')?.projectCheck),
    related: Boolean(contribution(wrongObject, 'related-readback')?.projectCheck),
    identityMissing: ['HISTORY_OBJECT_IDENTITY_REQUIRED', 'RELATED_PRIMARY_IDENTITY_REQUIRED'].every(code => residualCodes(wrongObject).includes(code)),
  }));
  const {input: overwritten} = maintenanceFixture();
  const action = overwritten.space.base.model.actions.find(item => item.id === 'action.order.ship');
  const historyWrite = action.effects.find(item => item.fieldId === 'field.order.fulfillment-history');
  historyWrite.value = historyWrite.value.right;
  const failedHistory = evaluate(overwritten);
  results.push(observation('rejects-history-overwrite', {status: 'invalid', storageMismatch: true}, {
    status: failedHistory.status, storageMismatch: failedHistory.diagnostics.some(item => item.code === 'HISTORY_WRITE_DID_NOT_PRESERVE_RECORDS'),
  }));
  return results;
}

function unknown(evaluate) {
  const {input} = maintenanceFixture();
  input.space.base.capabilities = input.space.base.capabilities.filter(item => item.kind !== 'fact.promised-later-observation');
  const missing = evaluate(input);
  const limited = evaluate({...input, budgets: {maxRuleEvaluations: 1}});
  return [observation('missing-premise', {status: 'unknown', explicit: true}, {status: missing.status,
    explicit: missing.residual.some(item => item.code === 'APPLICABILITY_UNKNOWN' && item.missing.includes('fact.promised-later-observation'))}),
  observation('resource-boundary', {status: 'unknown', explicit: true}, {status: limited.status,
    explicit: limited.residual.some(item => item.code === 'RESOURCE_LIMIT' && item.boundary === 'rule-evaluations')})];
}

/** Trusted callback for createSpaceKnowledgeCatalog().checkDraft() and prepareRelease(). */
export function runSpaceKnowledgeMaintenanceChecks(resolvedDraft) {
  const checker = checkerIdentity();
  const draftPin = {id: resolvedDraft.id, version: resolvedDraft.version, hash: canonicalHash(resolvedDraft)};
  const existing = createSpaceKnowledgeCatalog();
  const catalog = {resolve: pin => same(pin, draftPin) ? {...resolvedDraft, ...draftPin, status: 'published'} : existing.resolve(pin)};
  const evaluate = input => evaluateSpaceKnowledge({...input, pins: [draftPin], catalog});
  const {input, batchDecision} = maintenanceFixture();
  let positive;
  const base = () => positive ??= evaluate(input);
  const requiresK2 = Number(resolvedDraft.version.split('.')[0]) >= 2 || resolvedDraft.rules.some(rule =>
    rule.emits.some(kind => ['history-continuity', 'related-readback'].includes(kind)) || rule.requires.includes('continuityRequired'));
  const runners = new Map([
    ['typed-composition', () => composition(evaluate, input, base())],
    ['independent-support', () => independentSupport(evaluate, input, base())],
    ['migration-preserves-policy', () => migration(catalog, draftPin, input, batchDecision, requiresK2, evaluate)],
    ['unknown-is-explicit', () => unknown(evaluate)],
  ]);
  const results = resolvedDraft.checks.map(({id, hash, ...contract}) => {
    if (resolvedDraft.id !== SPACE_KNOWLEDGE_PINS.k1.id || contracts.get(id) !== hash || canonicalHash({id, ...contract}) !== hash) {
      return {id, passed: false, code: 'CHECK_CONTRACT_UNAVAILABLE', observations: []};
    }
    const observations = runners.get(id)();
    return {id, passed: observations.every(item => item.passed), observations};
  });
  // All four contracts protect this interpretation, independently of the rule-level check assignments.
  const present = new Set(resolvedDraft.checks.map(item => item.id));
  const complete = [...contracts.keys()].every(id => present.has(id));
  return {checker, results: complete ? results : results.map(result => ({...result, passed: false, code: 'REQUIRED_CHECK_CONTRACT_MISSING'}))};
}
