import fs from 'node:fs';
import path from 'node:path';
import {nowIso, writeJsonAtomic} from '../../../store.mjs';
import {canonicalHash} from '../../identity.mjs';
import {spaceDir} from '../space-store.mjs';
import {requirementsScenarioApplicabilityBasis, resolveScenarioApplicability, SCENARIO_APPLICABILITY_BINDING_SCHEMA} from '../requirements-release/scenario-applicability.mjs';

const receiptPath = (projectDir, working) => path.join(spaceDir(projectDir), 'requirements-release', 'scenario-applicability', `${working.revision}.${working.hash}.json`);
const fail = (status, code, message) => Object.assign(new Error(message), {status, code});

export function readScenarioBindingReceipt(projectDir, working) {
  let record;
  try { record = JSON.parse(fs.readFileSync(receiptPath(projectDir, working), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const {hash, ...identity} = record;
  if (canonicalHash(identity) !== hash || record.working.hash !== working.hash || record.working.revision !== working.revision) {
    throw fail(409, 'REQUIREMENTS_SCENARIO_BINDINGS_CORRUPT', "Cannot verify the scenario-condition review record for the current working version.");
  }
  return record;
}

export function scenarioBindingReview({space, working, candidate, draft, receipt}) {
  const scenarios = draft.contract.specification.scenarios;
  const entries = [];
  const blockers = [];
  const receiptMatches = receipt?.suggestionHash === draft.hash;
  const projection = receiptMatches ? resolveScenarioApplicability({space, candidate, scenarios, bindings: receipt.bindings}) : null;
  if (projection && !projection.ok) blockers.push(...projection.diagnostics);
  for (const definition of draft.evidence.scenarioAssociations) {
    const scenario = scenarios.find(item => item.id === definition.scenarioId);
    const checked = requirementsScenarioApplicabilityBasis({space, candidate, scenario, trajectoryId: definition.trajectoryId,
      sourceObligationIds: definition.sourceObligationIds});
    if (!checked.ok) { blockers.push(...checked.diagnostics); continue; }
    const {basis} = checked;
    const selected = projection?.entries.find(item => item.scenarioId === scenario.id && item.bindingReviewId);
    const policies = Object.entries(basis.applicableAssignment).map(([id, value]) => {
      const hole = space.holes.find(item => item.id === id);
      const label = choice => hole.alternatives?.find(item => item.id === choice)?.label ?? String(choice);
      return {name: hole.title, applicable: label(value), current: label(candidate.assignment[id])};
    });
    const sources = basis.sourceClauseIds.map(id => ({id, text: space.sourceLedger.clauses.find(clause => clause.id === id)?.text}));
    entries.push({scenarioId: scenario.id, name: scenario.name, basis, basisHash: canonicalHash(basis), policies, sources,
      status: selected?.status ?? 'pending_review'});
  }
  const confirmed = blockers.length === 0 && receiptMatches && entries.length === receipt.bindings.length &&
    entries.every(item => item.status === 'applicable' || item.status === 'not_applicable');
  return {ok: blockers.length === 0, working, suggestionHash: draft.hash, entries, blockers, confirmed};
}

export function confirmScenarioBindingReview(projectDir, {space, working, candidate, draft, receipt, body}) {
  const presented = scenarioBindingReview({space, working, candidate, draft, receipt});
  if (!presented.ok) return presented;
  const expected = presented.entries.map(({scenarioId, basisHash}) => ({scenarioId, basisHash}));
  if (body.confirmedConditions !== true || body.suggestionHash !== draft.hash || canonicalHash(body.reviewedConditions ?? []) !== canonicalHash(expected)) {
    throw fail(409, 'REQUIREMENTS_SCENARIO_REVIEW_STALE', "Review and explicitly confirm the complete scenario-condition summary for the same working version.");
  }
  if (presented.confirmed) return presented;
  const acceptedAt = nowIso();
  const bindings = presented.entries.map(({basis, basisHash}) => ({schema: SCENARIO_APPLICABILITY_BINDING_SCHEMA, ...basis,
    review: {id: `review.scenario.${basisHash.slice(0, 24)}`, acceptedBy: 'user', acceptedAt, basisHash}}));
  const checked = resolveScenarioApplicability({space, candidate, scenarios: draft.contract.specification.scenarios, bindings});
  if (!checked.ok) return {ok: false, blockers: checked.diagnostics};
  const record = {working, suggestionHash: draft.hash, bindings};
  const saved = {...record, hash: canonicalHash(record)};
  writeJsonAtomic(receiptPath(projectDir, working), saved);
  return scenarioBindingReview({space, working, candidate, draft, receipt: saved});
}

export function trajectoryForScenario(scenario, {applicableAssignment}) {
  return {id: `trajectory.release.${canonicalHash(scenario.id).slice(0, 24)}`, name: scenario.name,
    description: "Preserve the original scenario inputs, roles and expected step states. Complete acceptance assertions are saved with the formal scenario.",
    sourceRefs: scenario.sourceRefs, applicableAssignment, initial: {values: scenario.initialWorld},
    steps: scenario.steps.map(step => ({id: step.id, label: step.id, input: step.input, actorRoles: step.actorRoles,
      ...(Object.hasOwn(step, 'actorId') && step.actorId !== null ? {actorId: step.actorId} : {}),
      ...(step.kind === 'command' ? {kind: 'action', actionId: step.actionId} : {kind: 'query', queryId: step.queryId}),
      expect: {status: step.expect.status}}))};
}
