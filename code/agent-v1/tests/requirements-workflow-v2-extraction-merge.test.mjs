import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {canonicalHash} from '../server/requirements/identity-core.mjs';
import {isSafeSpaceId} from '../server/requirements/space/schema.mjs';
import {buildWorkflowEvidence} from '../server/requirements/space/agents/workflow/packets.mjs';
import {initialValidationPolicy} from '../server/requirements/space/agents/workflow/validation-policy.mjs';
import {buildClauseDirectory} from '../server/requirements/space/agents/workflow/v2/context-slices.mjs';
import {validateV2SpecialistResult} from '../server/requirements/space/agents/workflow/v2/contracts-v2.mjs';
import {createCoordinatorToolDispatcher} from '../server/requirements/space/agents/workflow/v2/coordinator-tools.mjs';

// The six exact records that reused three IDs in Smoke 17 calls 5 and 7.
const smoke = JSON.parse(readFileSync(new URL('./fixtures/requirements-workflow-v2-smoke17-extraction-collision.json', import.meta.url), 'utf8'));

function fixture(evidence, initialArtifacts, {enforceExtractionClosure = false} = {}) {
  let result;
  const packets = [];
  const dispatcher = createCoordinatorToolDispatcher({evidence, initialArtifacts, enforceExtractionClosure,
    validationPolicy: initialValidationPolicy(), specialists: {async runSingle(role, packet) {
    assert.equal(role, 'extractor');
    packets.push(packet);
    return validateV2SpecialistResult(role, result, packet);
  }}});
  const dispatch = (clauseIds, next, options) => {
    result = next;
    return dispatcher.dispatch('extract_obligations', {clauseIds, ...options});
  };
  return {artifacts: dispatcher.artifacts, dispatch, packets, extractionClosure: dispatcher.extractionClosure};
}

const response = (obligations, clauseIds) => ({obligations, gaps: [], knowledgeQuestions: [], decisions: [],
  clauseStatuses: clauseIds.map(clauseId => ({clauseId, status: 'covered'}))});

function obligation(id, clauseIds, sourceQuote, summary = 'Read the exact evidence') {
  return {id, clauseIds, sourceQuote, summary, constraint: summary, kind: 'behavior', actors: []};
}

const inspectionGap = {id: 'gap.handler', kind: 'user-fact', required: true,
  question: 'Which worker handles the shipment?', reason: 'The shipping authority is undecided.'};
const inspectionOptions = [
  {id: 'clerk', label: 'Shipping clerk', text: 'The shipping clerk handles the shipment.'},
  {id: 'lead', label: 'Shift lead', text: 'The shift lead handles the shipment.'},
];

test('choice repair rejects a decision quoted from an unassigned clause and accepts exact options', async () => {
  const earlier = 'Keep the parcel reference;';
  const assigned = 'Assign a shipment handler.';
  const evidence = buildWorkflowEvidence({text: `${earlier} ${assigned}`});
  const [earlierId, assignedId] = buildClauseDirectory(evidence).map(({clauseId}) => clauseId);
  const extraction = {...response([], [earlierId, assignedId]), gaps: [inspectionGap]};
  const {artifacts, dispatch, packets} = fixture(evidence, {extraction});
  const repair = {...response([], [assignedId]), gaps: [{...inspectionGap, options: inspectionOptions}]};
  const options = {gapIds: [inspectionGap.id]};
  const decision = {text: 'Keep parcel references.', rationale: 'Keep the source record.', sourceQuote: earlier};
  const rejected = await dispatch([assignedId], {...repair, decisions: [decision]}, options);
  assert.equal(rejected.error?.code, 'WORKFLOW_V2_RESULT_INVALID');
  assert.equal(rejected.error.diagnostics[0].path, '/decisions/0/sourceQuote');
  assert.deepEqual(artifacts.extraction, extraction);
  assert.deepEqual(artifacts.extractionSlices, []);
  const changed = await dispatch([assignedId], {...repair, gaps: [{...repair.gaps[0], reason: 'A different reason.'}]}, options);
  assert.equal(changed.error?.diagnostics[0].path, '/gaps');
  const accepted = await dispatch([assignedId], {...repair, decisions: [{...decision, sourceQuote: assigned}]}, options);
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.deepEqual(packets.at(-1).gapsToRepair, [inspectionGap]);
  assert.deepEqual(artifacts.extraction.gaps, repair.gaps);
  assert.equal(artifacts.extraction.decisions[0].sourceQuote, assigned);
});

for (const path of ['gap choices', 'quote correction']) {
  test(`contextual quote correction preserves the active remainder after partial ${path}`, async () => {
    const evidence = buildWorkflowEvidence({text: 'Retain the parcel reference; Assign a shipment handler; Record outbound shipping.'});
    const [firstId, secondId, otherId] = buildClauseDirectory(evidence).map(({clauseId}) => clauseId);
    const extraction = {...response([], [otherId]), gaps: [inspectionGap]};
    extraction.clauseStatuses.push(...[firstId, secondId].map(clauseId => ({clauseId, status: 'ambiguous'})));
    const {dispatch, extractionClosure, packets} = fixture(evidence, {extraction}, {enforceExtractionClosure: true});
    const invalidQuote = obligation('obligation.invalid', [firstId], 'Record outbound shipping.');
    const failed = await dispatch([firstId, secondId], response([invalidQuote], [firstId, secondId]));
    assert.equal(failed.error?.diagnostics[0].path, '/obligations/0/sourceQuote');
    assert.deepEqual(extractionClosure().suggestedToolCall?.arguments.clauseIds, [firstId, secondId]);
    const partial = path === 'gap choices' ? await dispatch([secondId],
      {...response([], [secondId]), gaps: [{...inspectionGap, options: inspectionOptions}]}, {gapIds: [inspectionGap.id]})
      : await dispatch([secondId], response([], [secondId]));
    assert.equal(partial.ok, true, JSON.stringify(partial));
    const remaining = extractionClosure().suggestedToolCall;
    assert.deepEqual(remaining?.arguments.clauseIds, [firstId]);
    assert.match(remaining.arguments.focusQuestion, /sourceQuote/);
    const callsBeforeMixed = packets.length;
    const mixed = await dispatch([firstId, otherId], response([], [firstId, otherId]));
    assert.equal(mixed.error?.code, 'WORKFLOW_EXTRACTION_INCOMPLETE');
    assert.equal(packets.length, callsBeforeMixed);
    const stillAmbiguous = {...response([], []), clauseStatuses: [{clauseId: firstId, status: 'ambiguous'}]};
    assert.equal((await dispatch([firstId], stillAmbiguous)).ok, true);
    assert.match(packets.at(-1).focusQuestion, /sourceQuote/);
    assert.equal(extractionClosure().suggestedToolCall, null);
    assert.equal((await dispatch([firstId], response([], [firstId]))).error?.code, 'WORKFLOW_EXTRACTION_INCOMPLETE');
    assert.equal(packets.length, callsBeforeMixed + 1);
  });
}

test('contextual quote correction preserves each original failed assignment boundary', async () => {
  const evidence = buildWorkflowEvidence({text: 'Retain the parcel reference; Assign a shipment handler; Record outbound shipping.'});
  const [firstId, secondId, otherId] = buildClauseDirectory(evidence).map(({clauseId}) => clauseId);
  const extraction = {...response([], [otherId]), clauseStatuses: [
    ...[firstId, secondId].map(clauseId => ({clauseId, status: 'ambiguous'})), {clauseId: otherId, status: 'covered'},
  ]};
  const {dispatch, extractionClosure, packets} = fixture(evidence, {extraction}, {enforceExtractionClosure: true});
  for (const clauseId of [firstId, secondId]) {
    const invalid = obligation('obligation.invalid', [clauseId], 'Record outbound shipping.');
    assert.equal((await dispatch([clauseId], response([invalid], [clauseId]))).error?.diagnostics[0].path, '/obligations/0/sourceQuote');
  }
  assert.deepEqual(extractionClosure().suggestedToolCall?.arguments.clauseIds, [firstId]);
  assert.equal((await dispatch([firstId, secondId], response([], [firstId, secondId]))).error?.code, 'WORKFLOW_EXTRACTION_INCOMPLETE');
  assert.equal(packets.length, 2);
  assert.equal((await dispatch([firstId], response([], [firstId]))).ok, true);
  assert.deepEqual(extractionClosure().suggestedToolCall?.arguments.clauseIds, [secondId]);
});

test('Smoke 17 calls 5 and 7 retain the original IDs and accept all three distinct observations', async () => {
  const [first, second] = smoke.attempts;
  const {artifacts, dispatch, packets} = fixture(smoke.evidence);
  const original = await dispatch(first.clauseIds, first.result);
  assert.equal(original.ok, true, JSON.stringify(original));
  const next = await dispatch(second.clauseIds, second.result);
  assert.equal(next.ok, true, JSON.stringify(next));
  const originals = first.result.obligations;
  const aliases = next.obligations.slice(originals.length);
  assert.deepEqual(next.obligations.slice(0, originals.length), originals);
  assert.equal(aliases.length, 3);
  assert.equal(new Set(next.obligations.map(item => item.id)).size, 6);
  for (const [index, alias] of aliases.entries()) {
    const proposed = second.result.obligations[index];
    assert.ok(isSafeSpaceId(alias.id));
    assert.deepEqual({...alias, id: proposed.id}, proposed);
  }
  assert.deepEqual(artifacts.extractionSlices.map(s => s.resultHash), [first, second].map(({result}) => canonicalHash(result)));
  const before = structuredClone(artifacts.extraction);
  const replay = await dispatch(second.clauseIds, second.result);
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.deepEqual(artifacts.extraction, before);
  assert.deepEqual(packets.at(-1).existingObligationIds, next.obligations.map(o => o.id));

  const restored = fixture(smoke.evidence, {extraction: before, extractionSlices: artifacts.extractionSlices});
  const restoredReplay = await restored.dispatch(second.clauseIds, second.result);
  assert.equal(restoredReplay.ok, true, JSON.stringify(restoredReplay));
  assert.deepEqual(restored.artifacts.extraction, before);

  const reordered = fixture(smoke.evidence);
  await reordered.dispatch(first.clauseIds, first.result);
  const forward = await reordered.dispatch(second.clauseIds, {...second.result, obligations: [...second.result.obligations].reverse()});
  assert.equal(forward.ok, true, JSON.stringify(forward));
  assert.deepEqual(forward.obligations.slice(originals.length), [...aliases].reverse());
});

test('a mixed batch is atomic when an obligation reuses evidence of an accepted ID', async () => {
  const text = '😀 First observation. Second observation. Third observation.';
  const sourceId = 'source.user.1';
  const firstEnd = text.indexOf('.');
  const secondStart = text.indexOf('Second');
  const secondEnd = text.indexOf('.', secondStart);
  const thirdStart = text.indexOf('Third');
  const evidence = {sources: [{id: sourceId, kind: 'user_stated', text}], interactionContext: [], clauses: [
    {sourceId, start: 0, end: firstEnd},
    {sourceId, start: secondStart, end: secondEnd},
    {sourceId, start: secondStart + 'Second '.length, end: secondEnd},
    {sourceId, start: thirdStart, end: text.length},
  ]};
  const [firstId, secondId, overlapId, thirdId] = buildClauseDirectory(evidence).map(({clauseId}) => clauseId);
  const {artifacts, dispatch} = fixture(evidence);
  const original = obligation('obl.observation', [firstId], '😀 First');
  const second = obligation(original.id, [secondId], 'Second observation');
  assert.equal((await dispatch([firstId], response([original], [firstId]))).ok, true);
  assert.equal((await dispatch([secondId], response([second], [secondId]))).ok, true);
  const alias = artifacts.extraction.obligations[1];
  const before = structuredClone(artifacts.extraction);
  const receipts = structuredClone(artifacts.extractionSlices);

  const free = obligation('obl.third', [thirdId], 'Third observation');
  const overlap = obligation(original.id, [overlapId], 'observation', 'Changed the accepted second observation');
  const cases = [
    {id: firstId, item: {...original, summary: 'Changed the accepted first observation'}},
    {id: secondId, item: {...second, summary: 'Changed the accepted second observation'}},
    {id: overlapId, item: overlap},
    {id: secondId, item: {...alias, summary: 'Changed the server-assigned record directly'}},
  ];
  for (const {id, item} of cases) {
    const rejected = await dispatch([thirdId, id], response([free, item], [thirdId, id]));
    assert.equal(rejected.error?.code, 'WORKFLOW_CONTEXT_INVALID', JSON.stringify(rejected));
    assert.deepEqual(artifacts.extraction, before);
    assert.deepEqual(artifacts.extractionSlices, receipts);
  }

  const invalidQuote = {...second, sourceQuote: 'second observation'};
  const rejectedQuote = await dispatch([secondId], response([invalidQuote], [secondId]));
  assert.equal(rejectedQuote.error?.code, 'WORKFLOW_V2_RESULT_INVALID', JSON.stringify(rejectedQuote));
  assert.deepEqual(artifacts.extraction, before);
  assert.deepEqual(artifacts.extractionSlices, receipts);

  const occupied = fixture(evidence);
  assert.equal((await occupied.dispatch([firstId], response([original], [firstId]))).ok, true);
  const claim = {...free, id: alias.id};
  const rejectedBatch = await occupied.dispatch([secondId, thirdId], response([second, claim], [secondId, thirdId]));
  assert.equal(rejectedBatch.error?.code, 'WORKFLOW_CONTEXT_INVALID', JSON.stringify(rejectedBatch));
  assert.deepEqual(occupied.artifacts.extraction.obligations, [original]);
  assert.equal(occupied.artifacts.extractionSlices.length, 1);
  assert.equal((await occupied.dispatch([thirdId], response([claim], [thirdId]))).ok, true);
  const rejectedClaim = await occupied.dispatch([secondId], response([second], [secondId]));
  assert.equal(rejectedClaim.error?.code, 'WORKFLOW_CONTEXT_INVALID', JSON.stringify(rejectedClaim));
  assert.deepEqual(occupied.artifacts.extraction.obligations, [original, claim]);
  assert.equal(occupied.artifacts.extractionSlices.length, 2);
});

test('choice quote correction consumes exactly one batch and rejects alternate assignments', async () => {
  const evidence = buildWorkflowEvidence({text: 'Retain the parcel reference; Assign a shipment handler; Record outbound shipping.'});
  const [first, second, third] = buildClauseDirectory(evidence).map(({clauseId}) => clauseId);
  const otherGap = {...inspectionGap, id:'gap.other', question:'Which worker checks the shipment?'};
  const otherRepair = {...otherGap, options:inspectionOptions};
  const selection = {gapIds:[inspectionGap.id]};
  const extraction = {...response([], [first, second, third]), gaps:[inspectionGap, otherGap]};
  const {artifacts, dispatch, packets} = fixture(evidence, {extraction}, {enforceExtractionClosure:true});
  const repair = {...response([], []), gaps:[{...inspectionGap, options:inspectionOptions}]};
  const invalid = {...repair, decisions:[{text:'Record shipping.', rationale:'The source requires a record.', sourceQuote:'Record outbound shipping.'}]};
  assert.equal((await dispatch([first, second], invalid, selection)).error?.diagnostics[0].path, '/decisions/0/sourceQuote');
  for (const [clauseIds, options] of [
    [[first], selection], [[second, first], selection], [[first, second, third], selection],
    [[first, second], {gapIds:[inspectionGap.id, otherGap.id]}],
  ]) {
    const result = await dispatch(clauseIds, invalid, options);
    assert.equal(result.error?.code, 'WORKFLOW_EXTRACTION_INCOMPLETE');
    assert.equal(packets.length, 1);
  }
  const corrected = await dispatch([first, second], {...repair, gaps:[{...repair.gaps[0], required:false}]},
    {...selection, focusQuestion:'Caller supplied recovery alias.'});
  assert.equal(corrected.error?.diagnostics[0].path, '/gaps');
  assert.match(packets.at(-1).focusQuestion, /sourceQuote/);
  assert.doesNotMatch(packets.at(-1).focusQuestion, /Caller supplied recovery alias/);
  assert.deepEqual(packets.at(-1).gapsToRepair, [inspectionGap]);
  assert.equal((await dispatch([first, second], repair, selection)).error?.code, 'WORKFLOW_EXTRACTION_INCOMPLETE');
  assert.equal((await dispatch([first, second], repair, {...selection, focusQuestion:'Try again.'})).error?.code, 'WORKFLOW_EXTRACTION_INCOMPLETE');
  assert.equal(packets.length, 2);
  assert.equal((await dispatch([third], {...repair, gaps:[...repair.gaps, otherRepair]}, {gapIds:[otherGap.id]})).error?.code,
    'WORKFLOW_EXTRACTION_INCOMPLETE');
  assert.equal((await dispatch([third], repair)).error?.code, 'WORKFLOW_EXTRACTION_INCOMPLETE');
  assert.deepEqual(artifacts.extraction, extraction);
  assert.equal((await dispatch([third], {...repair, gaps:[otherRepair]}, {gapIds:[otherGap.id]})).ok, true);
});
