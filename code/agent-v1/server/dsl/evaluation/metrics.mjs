import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {hash} from '../hash.mjs';
import {recordEvidence} from '../evidence.mjs';
import {inspectJSON, validateStructure, acceptanceSchema} from '../schema.mjs';

const invalid = message => {throw Object.assign(new Error(`EVALUATION_INPUT_INVALID: ${message}`), {code: 'EVALUATION_INPUT_INVALID'});};
const json = value => {if (inspectJSON(value).length) invalid('Bounded plain JSON is required'); return structuredClone(value);};

function resolveHumanEvents(references, store) {
  if (!Array.isArray(references) || !references.every(ref => typeof ref === 'string' && ref)) invalid('Human input references must be explicit strings');
  const events = [], unresolvedRefs = [];
  for (const eventRef of new Set(references)) {
    const event = store?.get?.(eventRef);
    if (!event || event.id !== eventRef || event.kind !== 'user_input' || typeof event.inputRef !== 'string' || !event.inputRef || typeof event.recordedAt !== 'string' || !Number.isFinite(Date.parse(event.recordedAt))) unresolvedRefs.push(eventRef);
    else events.push({eventRef, inputRef: event.inputRef, recordedAt: event.recordedAt});
  }
  return {count: events.length, events, unresolvedRefs};
}

/** Trusted local backends return observations; expected values belong to the independent fixed catalog. */
export async function runEvaluation({id, catalog, backends = new Map(), humanEventRefs = [], humanEventStore, versionSet = {}} = {}) {
  if (typeof id !== 'string' || !id || !Array.isArray(catalog) || !(backends instanceof Map)) invalid('Evaluation id, catalog and a trusted backend Map are required');
  catalog = json(catalog); versionSet = json(versionSet);
  if (new Set(catalog.map(spec => spec.id)).size !== catalog.length || catalog.some(spec => validateStructure(spec, acceptanceSchema.properties.specs.items).length || spec.oracle.expectedHash !== hash(spec.assertions))) invalid('Catalog requires unique closed Acceptance specs with fixed oracle hashes');
  const humanInterventions = resolveHumanEvents(humanEventRefs, humanEventStore);
  const recordedAt = new Date().toISOString(), started = performance.now(), evaluationRunId = 'evaluation.' + randomUUID();
  const results = [];
  for (const spec of catalog) {
    const backend = backends.get(spec.id);
    if (spec.automation === 'unsupported' || typeof backend !== 'function') {
      results.push({specId: spec.id, automation: spec.automation, backendInvoked: false, reason: spec.automation === 'unsupported' ? 'AUTOMATION_UNSUPPORTED' : 'BACKEND_UNAVAILABLE', durationMs: 0, rawObservation: null, evidence: recordEvidence(spec, null, versionSet)});
      continue;
    }
    const caseStartedAt = new Date().toISOString(), caseStarted = performance.now(), attemptId = evaluationRunId + '.' + spec.id;
    let rawObservation = null, evidence, error = null, attemptFailure = null, reason = null;
    try {
      rawObservation = json(await backend(structuredClone(spec), {evaluationRunId, attemptId, versionSet: structuredClone(versionSet)}));
      if (!rawObservation || typeof rawObservation !== 'object' || Array.isArray(rawObservation)) invalid('Backend did not return an observation object');
      if (spec.automation === 'manual' && !humanInterventions.events.some(event => event.eventRef === rawObservation.reviewer?.reviewEventRef)) {
        evidence = recordEvidence(spec, null, versionSet); reason = 'HUMAN_REVIEW_EVENT_UNRESOLVED';
      } else evidence = recordEvidence(spec, rawObservation, versionSet);
    } catch (caught) {
      error = {name: caught?.name ?? 'Error', message: caught?.message ?? String(caught)};
      attemptFailure = {runId: attemptId, execution: 'failed_to_run', error};
      evidence = recordEvidence(spec, attemptFailure, versionSet); rawObservation = null; reason = 'BACKEND_FAILED_TO_RUN';
    }
    results.push({specId: spec.id, automation: spec.automation, backendInvoked: true, startedAt: caseStartedAt, finishedAt: new Date().toISOString(), durationMs: Math.ceil(performance.now() - caseStarted), reason, rawObservation, evidence, ...(error ? {error, attemptFailure} : {})});
  }
  const counts = {total: catalog.length, automation: {automatic: 0, manual: 0, unsupported: 0}, execution: {completed: 0, failed_to_run: 0, not_run: 0}, outcome: {passed: 0, failed: 0, inconclusive: 0, not_run: 0}, backendInvocations: 0};
  for (const result of results) {
    counts.automation[result.automation]++; counts.execution[result.evidence.execution]++;
    counts.outcome[result.evidence.outcome ?? 'not_run']++; if (result.backendInvoked) counts.backendInvocations++;
  }
  return {schema: 'aisep-evaluation-report/1', id, runId: evaluationRunId, authority: 'measurement', formalPolicyAdopted: false, catalogHash: hash(catalog), catalogSpecIds: catalog.map(spec => spec.id), versionSet, startedAt: recordedAt, finishedAt: new Date().toISOString(), durationMs: Math.ceil(performance.now() - started), execution: counts.backendInvocations ? 'completed' : 'not_run', counts, passRate: {numerator: counts.outcome.passed, denominator: counts.total}, humanInterventions, results, limitations: ['Counts cover the fixed supplied catalog and actual invoked backends only.', 'Human input counts include only references resolved from the trusted event store.', 'Measurement does not adopt business policy or authorize execution.']};
}
