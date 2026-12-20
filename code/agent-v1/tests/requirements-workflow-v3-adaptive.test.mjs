import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalHash} from '../server/requirements/identity-core.mjs';
import {workflowError} from '../server/requirements/space/agents/workflow/contracts.mjs';
import {modelingPromptExamples} from '../server/requirements/space/agents/workflow/modeling-prompts.mjs';
import {buildWorkflowEvidence} from '../server/requirements/space/agents/workflow/packets.mjs';
import {createWorkflowStore} from '../server/requirements/space/agents/workflow/store.mjs';
import {complexityProfile, createRequirementsWorkflowV2} from '../server/requirements/space/agents/workflow/v2/coordinator-v2.mjs';
import {readSpecDetails} from '../server/requirements/space/agents/workflow/v2/context-slices.mjs';
import {createStateBoard} from '../server/requirements/space/agents/workflow/v2/state-board.mjs';
import {createTempDir, removeTempDir} from './helpers.mjs';

const selection = {provider: 'test', model: 'script', reasoningEffort: 'off'};
const encode = content => ({content: JSON.stringify(content), toolCalls: []});
const calls = (...items) => ({content: '', toolCalls: items.map(([name, args]) => ({name, arguments: JSON.stringify(args)}))});
const delegate = (label, role = 'coordinator', goal = `Handle ${label}.`) => ['delegate', {role, label, goal}];
const complete = result => ['complete_delegation', {result}];
const clauseId = ({sourceId, start, end}) => `clause.${sourceId}.${start}.${end}`;
const clauseIds = state => state.clauseDirectory.map(({clauseId}) => clauseId);

function setup(t, chat, {orchestration = true, orchestrationLimits, limits, useDefaultTimeout = false} = {}) {
  const projectDir = createTempDir('aisep-adaptive-workflow-');
  let fixtureFailure;
  t.after(() => {
    removeTempDir(projectDir);
    if (fixtureFailure) throw fixtureFailure;
  });
  const stages = [];
  const workflow = createRequirementsWorkflowV2({projectDir, requestId: 'adaptive.test', orchestration, orchestrationLimits,
    modelClient: {defaultSelection: selection, async chat(...args) {
      try { return await chat(...args); }
      catch (error) {
        if (error instanceof assert.AssertionError) fixtureFailure ??= error;
        throw error;
      }
    }}, limits: {...(useDefaultTimeout ? {} : {timeoutMs: 20_000}), ...limits},
    onOrchestrationRun: stage => stages.push(stage)});
  return {workflow, stages, store: createWorkflowStore(projectDir)};
}

function extraction(packet) {
  return {obligations: packet.evidence.clauses.map(span => ({id: `obligation.case.${span.start}`,
    clauseIds: [clauseId(span)], kind: 'behavior', actors: ['Clerks'], summary: 'Maintain saved cases.',
    constraint: 'Keep saved cases as directed.',
    sourceQuote: packet.evidence.sources.find(source => source.id === span.sourceId).text.slice(span.start, span.end)})),
  gaps: [], knowledgeQuestions: [], decisions: [],
  clauseStatuses: packet.evidence.clauses.map(span => ({clauseId: clauseId(span), status: 'covered'}))};
}

function caseModel({closeDependsOnRegistration = true} = {}) {
  const {collectionDeclarations, collectionUnit} = modelingPromptExamples();
  const text = collectionDeclarations.draft.inputText;
  const clauseIds = [`clause.source.user.1.0.${text.length}`];
  const declarations = {schema: collectionDeclarations.schema, draft: collectionDeclarations.draft, units: [
    {id: 'unit.register', actionIds: ['action.case.register'], queryIds: [], clauseIds, dependsOn: []},
    {id: 'unit.close', actionIds: ['action.case.close'], queryIds: ['query.case.history'], clauseIds, dependsOn: closeDependsOnRegistration ? ['unit.register'] : []},
  ], propertyUnits: [{id: 'unit.properties', invariantIds: collectionDeclarations.units[0].invariantIds,
    scenarioIds: collectionDeclarations.units[0].scenarioIds, clauseIds}]};
  const common = {schema: collectionUnit.schema, declarationsHash: canonicalHash(declarations), actions: [], queries: [],
    nodes: [], invariants: [], scenarios: []};
  const units = new Map([
    ['unit.register', {...common, unitId: 'unit.register', actions: [collectionUnit.actions[0]],
      nodes: collectionUnit.nodes.filter(node => node.id.startsWith('register.') || ['rows', 'empty', 'no'].includes(node.id))}],
    ['unit.close', {...common, unitId: 'unit.close', actions: [collectionUnit.actions[1]], queries: collectionUnit.queries,
      nodes: collectionUnit.nodes.filter(node => node.id.startsWith('close.') || ['rows', 'no', 'yes'].includes(node.id))}],
    ['unit.properties', {...common, unitId: 'unit.properties', invariants: collectionUnit.invariants, scenarios: collectionUnit.scenarios,
      nodes: collectionUnit.nodes.filter(node => node.id.startsWith('identity.') || ['rows', 'one', 'empty'].includes(node.id))}],
  ]);
  return {text, declarations, units};
}

function nativeTurns(fixture, hash) {
  return fixture.store.readContent(hash).turnHashes.map(ref => fixture.store.readContent(ref));
}

test('deterministic dispatch distinguishes direct, parallel and cross-domain work', () => {
  const clauseDirectory = [{extractionStatus: 'unparsed'}, {extractionStatus: 'covered'}];
  const state = {clauseDirectory, verificationState: {openGaps: [{id: 'gap.owner'}]}};
  const evidence = {sources: [{text: 'Submit a transfer.'}, {text: 'Record the decision.'}]};
  assert.deepEqual(complexityProfile(state, {evidence}), {clauseCount: 2, unparsedClauses: 1, openGaps: 1,
    pendingUnits: 0, readyUnits: 0, totalSourceChars: 38, isIncremental: false, impactedObjectCount: 0,
    estimatedDomains: 1, recommendedTier: 'tier1-minimal'});

  const action = {objectKind: 'action', objectId: 'action.transfer'};
  const smallEdit = {beforeSpace: {}, evidence, scope: {workset: {target: action, writable: [action]}}};
  assert.equal(complexityProfile(state, smallEdit).recommendedTier, 'tier1-minimal');
  const incremental = {...smallEdit, scope: {workset: {...smallEdit.scope.workset,
    related: [action, {objectKind: 'entity', objectId: 'entity.warehouse'}]}}};
  const parallel = complexityProfile(state, incremental);
  assert.equal(parallel.isIncremental, true);
  assert.equal(parallel.impactedObjectCount, 2);
  assert.equal(parallel.recommendedTier, 'tier2-parallel-specialists');
  assert.equal(complexityProfile({clauseDirectory: Array(8).fill(clauseDirectory[0])}).recommendedTier,
    'tier2-parallel-specialists');

  const domainUnits = [{unitId: 'unit.inventory', status: 'accepted'},
    {unitId: 'unit.receiving', status: 'pending', dependsOn: ['unit.inventory']},
    {unitId: 'unit.finance', status: 'pending', dependsOn: ['unit.receiving']}];
  const crossDomain = complexityProfile({...state, modelingPlan: {domainUnits}}, incremental);
  assert.equal(crossDomain.estimatedDomains, 3);
  assert.equal(crossDomain.pendingUnits, 2);
  assert.equal(crossDomain.readyUnits, 1);
  assert.equal(crossDomain.recommendedTier, 'tier3-multi-domain-tree');
  assert.equal(complexityProfile(state, {evidence, contextPressure: 'elevated'}).recommendedTier, 'tier3-multi-domain-tree');
  assert.equal(complexityProfile(state, {evidence, unitRepairAttempts: 2}).recommendedTier, 'tier3-multi-domain-tree');
});

test('the adaptive deadline defaults to fifteen minutes and honors an explicit override', async t => {
  for (const {orchestration, limits, expected} of [
    {orchestration: true, expected: 900_000}, {orchestration: false, expected: 600_000},
    {orchestration: true, limits: {timeoutMs: 42_000}, expected: 42_000},
  ]) {
    let remaining;
    const f = setup(t, async messages => {
      remaining = JSON.parse(messages[1].content).request.budgetRemaining.ms;
      return calls(['report_blocked', {reasonCode: 'DEADLINE_CHECKED', summary: 'Observed the shared deadline.'}]);
    }, {orchestration, limits, useDefaultTimeout: true});
    const result = await f.workflow.draft({text: 'The clerk records each completed transfer.'});
    assert.equal(result.blockers[0].code, 'DEADLINE_CHECKED');
    assert.ok(remaining > expected - 2_000 && remaining <= expected, `Expected ${expected} ms, saw ${remaining} ms.`);
  }
});

test('large native output becomes a budget-managed note without manual notes and restores exactly once', async t => {
  const source = 'Clerks verify ' + 'each applicable warehouse stock adjustment '.repeat(280) + 'before posting.';
  const tail = source.slice(-140);
  let turn = 0, nativeNoteId, exactResult;
  const f = setup(t, async messages => {
    const state = JSON.parse(messages[1].content);
    const {notes, archived, compactableNoteIds} = state.orchestration;
    switch (++turn) {
      case 1: return calls(['read_source_clauses', {clauseIds: clauseIds(state)}]);
      case 2: {
        const receipt = JSON.parse(messages.find(message => message.role === 'tool').content);
        assert.deepEqual(Object.keys(receipt).sort(), ['noteId', 'ok', 'summaryPreview']);
        nativeNoteId = receipt.noteId;
        assert.ok(archived.some(note => note.id === nativeNoteId));
        assert.ok(messages.every(message => !message.content.includes(tail)));
        return calls(['restore_context', {ids: [nativeNoteId]}]);
      }
      case 3:
        const exactNote = notes.find(note => note.id === nativeNoteId);
        assert.equal(exactNote?.restoredNativeOriginal, true);
        assert.equal(exactNote?.archived, true);
        assert.ok(!compactableNoteIds.includes(nativeNoteId));
        exactResult = exactNote.nativeResult;
        assert.equal(exactResult?.sources[0].text, source);
        assert.equal(messages.filter(message => message.content.includes(tail)).length, 1);
        return calls(['compact_context', {ids: [nativeNoteId], summary: 'Clerks check stock.'}]);
      case 4: {
        const rejection = state.recentToolResults.find(entry => entry.name === 'compact_context').result;
        assert.equal(rejection.error.code, 'WORKFLOW_TOOL_ARGUMENTS_INVALID');
        assert.match(rejection.error.message, new RegExp(nativeNoteId));
        assert.ok(!rejection.compactableNoteIds.includes(nativeNoteId));
        assert.ok(archived.some(note => note.id === nativeNoteId));
        assert.ok(messages.every(message => !message.content.includes(tail)));
        return calls(['report_blocked', {reasonCode: 'NATIVE_NOTE_CHECKED', summary: 'Restored the exact source.'}]);
      }
      default: assert.fail('The native note check should have stopped.');
    }
  }, {orchestrationLimits: {softContextChars: 6_000, hardContextChars: 8_000}});
  const result = await f.workflow.draft({text: source});
  assert.equal(result.blockers[0].code, 'NATIVE_NOTE_CHECKED');
  const [{trace, nativeTraceHash}] = f.stages;
  const added = trace.events.find(event => event.type === 'context.note_added' && event.noteId === nativeNoteId);
  const persisted = f.store.readContent(added.noteHash);
  assert.deepEqual(persisted.nativeResult, exactResult);
  const [read] = nativeTurns(f, nativeTraceHash);
  assert.deepEqual(read.entries[0].result, exactResult);
  assert.deepEqual(persisted.anchors.retainedIds, JSON.parse(read.entries[0].call.arguments).clauseIds);
  const compacted = trace.events.find(event => event.type === 'context.compacted' && event.trigger === 'budget');
  assert.ok(compacted.ids.includes(nativeNoteId));
  assert.ok(compacted.contextChars < compacted.beforeContextChars);
  assert.equal(compacted.hardLimitChars, 8_000);
  assert.ok(trace.events.every(event => event.tool !== 'record_note'));
});

test('a compact state board keeps pending clauses, gaps, diagnostics, and unit routing', () => {
  const evidence = buildWorkflowEvidence({sourceMessages: ['Record receipts.', 'Background only.', 'Approve exceptions.',
    'Check returns.', 'Review finance.'].map((text, index) => ({id: `source.test.${index}`, text}))});
  const board = createStateBoard({evidence});
  const [covered, irrelevant, ambiguous, uncovered] = clauseIds(board.snapshot());
  const gaps = [{id: 'gap.required', kind: 'user-fact', question: 'Who approves exceptions?', required: true},
    {id: 'gap.optional', kind: 'user-fact', question: 'What return threshold applies?', required: false}];
  board.applyExtraction({clauseStatuses: [
    {clauseId: covered, status: 'covered'}, {clauseId: irrelevant, status: 'irrelevant'},
    {clauseId: ambiguous, status: 'ambiguous'}, {clauseId: uncovered, status: 'uncovered'},
  ], gaps});
  const {declarations, units} = caseModel();
  board.applyDeclarations(declarations);
  board.applyUnit(units.get('unit.register'));
  board.applyProperties(units.get('unit.properties'));
  board.setRepairHint({unitId: 'unit.close', repairDiagnostics: [{code: 'REPAIR', message: 'Preserve the closure guard.'}]});
  const full = board.snapshot();
  const compact = board.snapshot({compactView: true});
  assert.deepEqual(compact.clauseDirectory.slice(0, 2), full.clauseDirectory.slice(0, 2)
    .map(({clauseId, extractionStatus, charLen}) => ({clauseId, extractionStatus, charLen})));
  assert.deepEqual(compact.clauseDirectory.slice(2), full.clauseDirectory.slice(2));
  assert.deepEqual(compact.modelingPlan.domainUnits, [{unitId: 'unit.register', status: 'accepted'}, full.modelingPlan.domainUnits[1]]);
  assert.deepEqual(compact.modelingPlan.propertyUnits, [{unitId: 'unit.properties', status: 'accepted'}]);
  assert.deepEqual(compact.verificationState, full.verificationState);
  assert.deepEqual(compact.verificationState.openGaps.map(gap => gap.id), gaps.map(gap => gap.id));
  assert.deepEqual(compact.repairHint, full.repairHint);
  assert.deepEqual(board.snapshot(), full);
});

test('a compact state board deduplicates resolved links and keeps exact object recovery available', () => {
  const {text, declarations, units} = caseModel();
  const evidence = buildWorkflowEvidence({sourceMessages: [{id: 'source.user.1', text},
    {id: 'source.unresolved', text: 'Who may reopen a saved case?'}]});
  const board = createStateBoard({evidence});
  const [closedClause, openClause] = clauseIds(board.snapshot());
  const obligations = Array.from({length: 28}, (_, index) => ({id: `obligation.case.${index}`, clauseIds: [closedClause],
    kind: 'behavior', summary: 'Explain the accepted state transition and its authorization. '.repeat(3)}));
  obligations.push({id: 'obligation.open', clauseIds: [openClause], kind: 'behavior', summary: 'Determine the reopen permission.'});
  board.applyExtraction({obligations, clauseStatuses: [{clauseId: closedClause, status: 'covered'},
    {clauseId: openClause, status: 'uncovered'}]});
  board.applyDeclarations(declarations);
  const resolvedIds = obligations.slice(0, -1).map(obligation => obligation.id);
  for (const unit of units.values()) {
    const apply = unit.unitId === 'unit.properties' ? board.applyProperties : board.applyUnit;
    apply(unit, {obligationIds: [...resolvedIds, 'obligation.open']});
  }
  const route = {unitId: 'unit.properties', repairCounterexampleId: 'trace.open', tool: 'synthesize_properties'};
  board.applyVerification({ok: false, counterexamples: [{id: 'trace.open', culpritUnitIds: ['unit.properties'],
    summary: 'Verify the missing postcondition.'}]}, {verifierRepairRoutes: [route]});
  const full = board.snapshot();
  const compact = board.snapshot({compactView: true});
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length / 2);
  assert.deepEqual(compact.obligationLedger.map(obligation => obligation.obligationId), obligations.map(obligation => obligation.id));
  assert.deepEqual(compact.obligationLedger.at(-1), full.obligationLedger.at(-1));
  assert.equal(full.obligationLedger.at(-1).status, 'property_defined');
  assert.equal(full.clauseDirectory.at(-1).extractionStatus, 'uncovered');
  for (const [index, obligation] of compact.obligationLedger.entries()) {
    const linkedIds = obligation.linkedIds ?? compact.obligationLinkGroups[obligation.linkGroup];
    assert.deepEqual(linkedIds, full.obligationLedger[index].linkedIds);
    if (index < resolvedIds.length) {
      assert.equal(obligation.status, 'property_defined');
      assert.equal(obligation.summary, undefined);
    }
  }
  assert.equal(compact.obligationLinkGroups.length, 1);
  for (const collection of ['entities', 'holes', 'actions', 'queries', 'invariants', 'scenarios']) {
    assert.deepEqual(compact.compactSpecView[collection].map(object => object.id), full.compactSpecView[collection].map(object => object.id));
  }
  assert.deepEqual(compact.compactSpecView.roles, full.compactSpecView.roles);
  assert.deepEqual(compact.compactSpecView.entities[0].fieldIds, full.compactSpecView.entities[0].fields.map(field => field.id));
  assert.equal(compact.compactSpecView.actions[0].inputs, undefined);
  assert.deepEqual(compact.verificationState, full.verificationState);
  assert.deepEqual(compact.verifierRepairRoutes, [route]);
  const [action] = full.compactSpecView.actions;
  const {objects: [readback]} = readSpecDetails({declarations, units: [...units.values()], objectIds: [action.id]});
  assert.deepEqual(readback.object, units.get(action.unitId).actions[0]);
  assert.deepEqual(board.obligationLedger, full.obligationLedger);
  assert.deepEqual(board.snapshot(), full);
});

test('the adaptive budget reaches eight delegation levels and outlasts the legacy call allowance', async t => {
  let rootTurns = 0;
  const f = setup(t, async (messages, tools) => {
    const state = JSON.parse(messages[1].content);
    if (!tools.length) return encode(extraction(state));
    const {depth, parentId} = state.orchestration.agent;
    if (parentId === null) {
      rootTurns++;
      if (rootTurns === 1) return calls(delegate('Domain lead'));
      if (rootTurns === 2) assert.deepEqual(state.orchestration.notes.map(note => note.text), ['Finished depth 1.']);
      if (rootTurns === 6) {
        assert.equal(messages.filter(message => message.role === 'tool').length, 3);
        assert.equal(state.orchestration.turnHistoryIndex[0].turn, 1);
        const [completedDelegate] = state.orchestration.turnHistoryIndex[0].tools;
        assert.equal(completedDelegate.name, 'delegate');
        assert.equal(completedDelegate.ok, true);
        assert.ok(completedDelegate.noteId && completedDelegate.childId);
      }
      if (rootTurns === 39) {
        assert.equal(state.orchestration.turnHistoryIndex.length, 30);
        assert.ok(state.orchestration.turnHistoryIndex.every(item => item.tools[0].name === 'read_source_clauses'));
      }
      if (rootTurns < 39) return calls(['read_source_clauses', {clauseIds: clauseIds(state)}]);
      return calls(['extract_obligations', {clauseIds: clauseIds(state)}]);
    }
    if (depth === 8) {
      assert.ok(!tools.some(tool => tool.function.name === 'delegate'));
      return calls(complete('Finished depth 8.'));
    }
    if (!state.orchestration.notes.length) return calls(delegate(`Domain level ${depth + 1}`));
    return calls(complete(`Finished depth ${depth}.`));
  }, {orchestrationLimits: {maxParallel: 1}});
  assert.equal(f.workflow.snapshot().maxCalls, 120);
  assert.equal(setup(t, () => {}, {orchestration: false}).workflow.snapshot().maxCalls, 24);
  assert.equal(setup(t, () => {}, {limits: {maxCalls: 7}}).workflow.snapshot().maxCalls, 7);
  const {receipt} = await f.workflow.prepareIntake({text: 'Clerks retain case notes.'});
  assert.equal(receipt.analysis.obligations.length, 1);
  assert.ok(f.workflow.snapshot().calls > 24);
  const {events} = f.stages[0].trace;
  const stageRoute = events.find(event => event.dispatch === 'stage');
  const stageStart = events.find(event => event.type === 'agent.started' && event.agentId === stageRoute.childId);
  const delegated = events.filter(event => event.type === 'agent.delegated' && event.dispatch !== 'stage');
  assert.deepEqual(delegated.map(event => event.childLabel), ['Domain lead', 'Domain level 2', 'Domain level 3',
    'Domain level 4', 'Domain level 5', 'Domain level 6', 'Domain level 7', 'Domain level 8']);
  const lastChild = f.stages[0].trace.events.find(event => event.agentId === delegated.at(-1).childId && event.type === 'agent.started');
  assert.equal(lastChild.depth - stageStart.depth, 8);
  assert.equal(lastChild.label, 'Domain level 8');
});

test('parallel delegates retain sibling outcomes, retry one failure, and finish before native schema and submission', async t => {
  const {text, declarations, units} = caseModel();
  const firstBatch = Promise.withResolvers(), retryBatch = Promise.withResolvers();
  const labels = ['Registration', 'Unavailable lookup', 'Close'];
  const firstStarted = new Set(), retryStarted = new Set();
  let lookupAttempts = 0, rootTurn = 0, retryCompleted = false;
  const f = setup(t, async (messages, tools) => {
    const state = JSON.parse(messages[1].content);
    if (!tools.length) {
      if (state.verification) return encode({ok: true, findings: [], suggestions: []});
      if (state.unitId) return encode(units.get(state.unitId));
      if (state.packet) assert.fail(JSON.stringify(state.localRepair));
      if (state.obligations) {
        assert.ok(retryCompleted, 'Schema ran before the delegate segment finished.');
        return encode(declarations);
      }
      return encode(extraction(state));
    }
    const {agent, notes, complexity} = state.orchestration;
    if (agent.parentId) {
      const lookup = agent.label === labels[1];
      if (lookup) lookupAttempts++;
      const firstAttempt = labels.includes(agent.label) && (!lookup || lookupAttempts === 1);
      const started = firstAttempt ? firstStarted : retryStarted;
      const batch = firstAttempt ? firstBatch : retryBatch;
      started.add(agent.label);
      if (started.size === (firstAttempt ? 3 : 2)) batch.resolve();
      await batch.promise;
      if (lookup && firstAttempt) return calls(['record_note', {text: 'Lookup remains incomplete.'}]);
      if (lookup) retryCompleted = true;
      return calls(complete(`${agent.label} details.`));
    }
    switch (++rootTurn) {
      case 1:
        assert.deepEqual(complexity, {clauseCount: 1, unparsedClauses: 1, openGaps: 0, pendingUnits: 0, readyUnits: 0,
          totalSourceChars: text.length, isIncremental: false, impactedObjectCount: 0, estimatedDomains: 1,
          recommendedTier: 'tier1-minimal'});
        return calls(['extract_obligations', {clauseIds: clauseIds(state)}]);
      case 2: return calls(...labels.map(label => delegate(label)));
      case 3: {
        assert.deepEqual(notes.map(note => note.text).sort(), ['Close details.', 'Registration details.']);
        const delegates = state.recentToolResults.filter(result => result.name === 'delegate');
        assert.deepEqual(delegates.map(entry => entry.result.ok), [true, false, true]);
        assert.equal(delegates[1].result.error.code, 'WORKFLOW_ORCHESTRATION_INCOMPLETE');
        return calls(delegate(labels[1]), delegate('Final cross-check'), ['design_domain_schema', {}]);
      }
      case 4:
        assert.deepEqual(complexity, {clauseCount: 1, unparsedClauses: 0, openGaps: 0, pendingUnits: 3, readyUnits: 1,
          totalSourceChars: text.length, isIncremental: false, impactedObjectCount: 0, estimatedDomains: 2,
          recommendedTier: 'tier2-parallel-specialists'});
        assert.ok(notes.some(note => note.text === 'Unavailable lookup details.'));
        return calls(['model_behavior_units', {units: [{unitId: 'unit.register'}]}]);
      case 5:
        assert.equal(complexity.readyUnits, 1);
        return calls(['model_behavior_units', {units: [{unitId: 'unit.close'}]}]);
      case 6:
        assert.deepEqual({pending: complexity.pendingUnits, ready: complexity.readyUnits}, {pending: 1, ready: 1});
        return calls(['synthesize_properties', {unitId: 'unit.properties'}]);
      case 7:
        return calls(['run_formal_verifier', {}], ['audit_semantic_grounding', {}], ['submit_verified_candidate', {}]);
      default: assert.fail('The verified candidate should have closed the draft.');
    }
  }, {orchestrationLimits: {maxParallel: 3, maxChildTurns: 1}});
  const run = await f.workflow.draft({text});
  assert.ok(run.ok, JSON.stringify(run.blockers));
  assert.equal(run.workflow.review.ok, true);
  assert.equal(run.workflow.review.spaceHash, canonicalHash(run.space));
  assert.deepEqual([...firstStarted].sort(), [...labels].sort());
  assert.equal(lookupAttempts, 2);
  const trace = f.stages[0].trace;
  const modelStarts = trace.events.filter(event => event.type === 'model.started' && labels.includes(event.label)).slice(0, 3);
  const firstFinish = trace.events.find(event => event.type === 'model.finished' && labels.includes(event.label));
  assert.equal(modelStarts.length, 3);
  assert.ok(modelStarts.every(event => event.seq < firstFinish.seq));
  const barrier = trace.events.find(event => event.type === 'tool.started' && event.tool === 'design_domain_schema');
  const stageRootId = trace.events.find(event => event.dispatch === 'stage').childId;
  assert.ok(trace.events.filter(event => event.type === 'agent.finished' && event.parentId === stageRootId && event.kind === 'coordinator')
    .every(event => event.seq < barrier.seq));
  const firstTurn = nativeTurns(f, run.workflow.trace.hash).find(turn => turn.entries.some(({call}) => call.name === 'delegate'));
  assert.deepEqual(firstTurn.entries.map(({call}) => call.id), ['call_2_1', 'call_2_2', 'call_2_3']);
  assert.deepEqual(firstTurn.entries.map(({result}) => result.ok), [true, false, true]);
  assert.ok(firstTurn.entries[0].result.noteId && firstTurn.entries[2].result.noteId);
});

test('simultaneous delegate coordinators serialize mutations to the shared source ledger', async t => {
  const ready = Promise.withResolvers();
  const text = 'Clerks save case notes; Clerks close each saved case by number.';
  const started = new Set(), seenExistingIds = [];
  let extractionInFlight = false;
  const f = setup(t, async (messages, tools) => {
    const state = JSON.parse(messages[1].content);
    if (!tools.length) {
      assert.equal(extractionInFlight, false, 'Native extraction read another mutation in flight.');
      extractionInFlight = true;
      seenExistingIds.push(state.existingObligationIds.length);
      await new Promise(resolve => setTimeout(resolve, 15));
      extractionInFlight = false;
      return encode(extraction(state));
    }
    const {agent} = state.orchestration;
    if (!agent.parentId) return calls(delegate('Notes', 'extractor'), delegate('Closure', 'extractor'));
    started.add(agent.label);
    if (started.size === 2) ready.resolve();
    await ready.promise;
    const id = clauseIds(state)[agent.label === 'Notes' ? 0 : 1];
    return calls(['extract_obligations', {clauseIds: [id]}], complete(`${agent.label} extracted.`));
  });
  const {receipt} = await f.workflow.prepareIntake({text});
  assert.deepEqual(seenExistingIds, [0, 1]);
  assert.deepEqual(receipt.analysis.obligations.map(obligation => obligation.sourceQuote.trim()).sort(),
    ['Clerks close each saved case by number.', 'Clerks save case notes;']);
});

test('a fatal delegation abort settles and persists the sibling before propagating', async t => {
  const bothStarted = Promise.withResolvers();
  const started = new Set();
  const f = setup(t, async messages => {
    const {agent} = JSON.parse(messages[1].content).orchestration;
    if (!agent.parentId) return calls(delegate('Cancelled'), delegate('Successful'));
    started.add(agent.label);
    if (started.size === 2) bothStarted.resolve();
    await bothStarted.promise;
    if (agent.label === 'Cancelled') throw workflowError('WORKFLOW_ABORTED', 'The delegated operation was cancelled.');
    return calls(complete('Valid sibling result.'));
  });
  await assert.rejects(f.workflow.prepareIntake({text: 'Clerks retain notes.'}), {code: 'WORKFLOW_ABORTED'});
  const [stage] = f.stages;
  const [turn] = nativeTurns(f, stage.nativeTraceHash);
  assert.equal(turn.entries[0].result.error.code, 'WORKFLOW_ABORTED');
  assert.equal(turn.entries[1].result.result, 'Valid sibling result.');
  assert.equal(stage.trace.events.at(-1).errorCode, 'WORKFLOW_ABORTED');
});

test('elevated context pressure folds and restores working notes with anchors', async t => {
  const noteA = 'Keep the original case identifier. '.repeat(75).trimEnd() + '  ';
  const noteB = 'Check all case notes before closure. '.repeat(80);
  const source = 'Clerks review original case notes before closing a saved case.';
  const anchors = {conclusions: ['Keep the original case identifier.'], retainedIds: ['entity.case', 'field.case.number'],
    openIssues: ['Check downstream evidence.']};
  const telemetry = [];
  let turn = 0, noteAId;
  const f = setup(t, async messages => {
    const state = JSON.parse(messages[1].content);
    const {context, notes, archived} = state.orchestration;
    telemetry.push(context);
    assert.equal(context.softLimitChars, 15_000);
    assert.equal(context.hardLimitChars, 17_000);
    switch (++turn) {
      case 1:
        assert.equal(context.pressureLevel, 'normal');
        assert.equal(state.orchestration.complexity.recommendedTier, 'tier1-minimal');
        return calls(['record_note', {text: noteA}], ['record_note', {text: noteB}]);
      case 2:
        assert.equal(context.pressureLevel, 'elevated');
        assert.equal(state.orchestration.complexity.recommendedTier, 'tier3-multi-domain-tree');
        assert.equal(context.recommendedAction, 'compact_at_phase_boundary');
        const note = notes.find(note => note.text === noteA);
        noteAId = note.id;
        assert.ok(state.orchestration.compactableNoteIds.includes(noteAId));
        assert.equal(note.textChars, noteA.length);
        assert.equal(note.chars, noteA.length);
        assert.match(messages[0].content, /compact_context[^.]+textChars[^.]+serialized anchors[^.]+chars/);
        return calls(['compact_context', {ids: [noteAId], summary: 'Preserve the case identity.', anchors}]);
      case 3:
        assert.ok(archived.some(note => note.id === noteAId));
        assert.ok(messages.every(message => !message.content.includes(noteA)));
        assert.deepEqual(notes.find(note => note.role === 'summary').anchors, anchors);
        return calls(['restore_context', {ids: [noteAId]}]);
      case 4:
        assert.equal(notes.find(note => note.id === noteAId).text, noteA);
        return calls(['report_blocked', {reasonCode: 'PRESSURE_CHECKED', summary: 'Stop after observing pressure.'}]);
      default: assert.fail('The pressure scenario should stop.');
    }
  }, {orchestrationLimits: {softContextChars: 15_000, hardContextChars: 17_000}});
  const result = await f.workflow.draft({text: source});
  assert.equal(result.blockers[0].code, 'PRESSURE_CHECKED', JSON.stringify(result.blockers));
  const {events} = f.stages[0].trace;
  assert.deepEqual(events.slice(0, 3).map(event => [event.type, event.role, event.depth]), [
    ['agent.started', 'aisep.coordinator', 0], ['agent.delegated', 'aisep.coordinator', 0],
    ['agent.started', 'coordinator', 1],
  ]);
  assert.equal(events[2].dispatchTier, 'tier1-minimal');
  assert.deepEqual(events.filter(event => event.type === 'orchestration.tier_evaluated')
    .map(event => [event.agentId, event.dispatchTier]), [[events[2].agentId, 'tier3-multi-domain-tree']]);
  assert.ok(events.every(event => event.role !== 'aisep.coordinator' || !event.type.startsWith('model.')));
  const compact = events.find(event => event.type === 'context.compacted' && event.trigger === 'model');
  assert.deepEqual(compact.anchors, anchors);
  assert.deepEqual(f.store.readContent(events.find(event => event.noteId === compact.summaryId).noteHash).anchors, anchors);
  assert.ok(events.some(event => event.type === 'context.restored' && event.ids.includes(noteAId)));
  assert.ok(telemetry[2].activeNoteChars < telemetry[1].activeNoteChars);
  const modelStarts = events.filter(event => event.type === 'model.started');
  assert.deepEqual(modelStarts.map(event => event.contextChars), telemetry.map(context => context.totalChars));
  for (const event of events.filter(event => ['context.note_added', 'context.compacted', 'context.restored'].includes(event.type))) {
    assert.equal(event.softLimitChars, 15_000);
    assert.equal(event.hardLimitChars, 17_000);
    assert.ok(Number.isSafeInteger(event.contextChars) && Number.isSafeInteger(event.utilizationPct));
  }
});

test('a coordinator can continue after tool replay and its full projection exceed the request limit', async t => {
  const source = 'Clerks retain ' + 'all original supporting records '.repeat(16) + 'before closing a case.';
  const readCount = 5;
  const finish = ['report_blocked', {reasonCode: 'HISTORY_FALLBACK_CHECKED', summary: 'The coordinator continued.'}];
  const make = options => {
    let turn = 0;
    return setup(t, async messages => ++turn === 1
      ? calls(...Array.from({length: readCount}, () => ['read_source_clauses', {clauseIds: clauseIds(JSON.parse(messages[1].content))}]))
      : calls(finish), options);
  };
  const baseline = make();
  await baseline.workflow.draft({text: source});
  const [first, replay] = baseline.store.readCalls();
  const [system, board, instruction, , tool] = replay.request.messages;
  const original = JSON.parse(tool.content);
  const maxRequestChars = first.requestChars + 2_000;
  assert.ok(replay.requestChars > maxRequestChars);
  assert.ok(tool.content.length <= 1_500);
  const projection = {...JSON.parse(board.content), recentToolResults: Array.from({length: readCount}, () =>
    ({name: 'read_source_clauses', result: original}))};
  const projected = {...replay.request, messages: [system, {...board, content: JSON.stringify(projection)}, instruction]};
  assert.ok(JSON.stringify(projected).length > maxRequestChars + 1_000);

  for (const headroom of [2_000, 24]) {
    const limit = first.requestChars + headroom;
    const f = make({limits: {maxRequestChars: limit}});
    const result = await f.workflow.draft({text: source});
    assert.equal(result.blockers[0].code, 'HISTORY_FALLBACK_CHECKED', JSON.stringify(result.blockers));
    const recorded = f.store.readCalls();
    assert.equal(recorded.length, 2);
    assert.ok(recorded.every(call => call.requestChars <= limit));
    const {messages} = recorded[1].request;
    assert.equal(messages.length, 3);
    const state = JSON.parse(messages[1].content);
    assert.equal(state.recentToolResults, undefined);
    assert.deepEqual(state.clauseDirectory, JSON.parse(board.content).clauseDirectory);
    assert.deepEqual(state.orchestration.turnHistoryIndex, headroom === 2_000
      ? [{turn: 1, tools: Array.from({length: readCount}, () => ({name: 'read_source_clauses', ok: true}))}] : undefined);
    const [read] = nativeTurns(f, f.stages[0].nativeTraceHash);
    assert.deepEqual(read.entries[0].result, original);
  }
});

test('an oversized mandatory state board blocks before a model request and leaves a typed trace', async t => {
  const f = setup(t, async () => assert.fail('The oversized state board reached the model.'));
  const result = await f.workflow.draft({text: 'Clerks retain each issue.\n'.repeat(2_000)});
  const code = 'WORKFLOW_REQUEST_BUDGET_EXCEEDED';
  assert.equal(result.blockers[0].code, code);
  assert.deepEqual(f.store.readCalls(), []);
  const [stage] = f.stages;
  assert.equal(stage.status, 'failed');
  const trace = f.store.readContent(stage.nativeTraceHash);
  assert.equal(trace.failure.code, code);
  assert.deepEqual(trace.turnHashes, []);
});

test('delegates run disjoint native units in parallel and preserve both accepted writes', async t => {
  const {text, declarations, units} = caseModel({closeDependsOnRegistration: false});
  const bothModeling = Promise.withResolvers();
  const modeled = new Set();
  let rootTurn = 0;
  const f = setup(t, async (messages, tools, options) => {
    const state = JSON.parse(messages[1].content);
    if (!tools.length) {
      if (state.unitId) {
        modeled.add(state.unitId);
        if (modeled.size === 2) bothModeling.resolve();
        await Promise.race([bothModeling.promise, new Promise(resolve => options.signal.addEventListener('abort', resolve, {once: true}))]);
        return encode(units.get(state.unitId));
      }
      return encode(state.obligations ? declarations : extraction(state));
    }
    const {agent, notes} = state.orchestration;
    if (agent.parentId) {
      const unitId = agent.label === 'Register' ? 'unit.register' : 'unit.close';
      return calls(['model_behavior_units', {units: [{unitId}]}], complete(`Accepted ${unitId}.`));
    }
    switch (++rootTurn) {
      case 1: return calls(['extract_obligations', {clauseIds: clauseIds(state)}]);
      case 2: return calls(['design_domain_schema', {}]);
      case 3: return calls(delegate('Register', 'domain.unit'), delegate('Close', 'domain.unit'));
      case 4:
        assert.deepEqual(state.modelingPlan.domainUnits.map(unit => unit.status), ['accepted', 'accepted']);
        assert.equal(notes.length, 2);
        return calls(['report_blocked', {reasonCode: 'PARALLEL_CHECKED', summary: 'Both independently modeled units were accepted.'}]);
      default: assert.fail('The parallel modeling check should have stopped.');
    }
  }, {orchestrationLimits: {maxParallel: 2}, limits: {timeoutMs: 10_000}});
  const received = await f.workflow.draft({text});
  assert.equal(received.blockers[0].code, 'PARALLEL_CHECKED', JSON.stringify(received.blockers));
  assert.deepEqual([...modeled].sort(), ['unit.close', 'unit.register']);
  const actualWrites = nativeTurns(f, received.workflow.trace.hash).flatMap(turn => turn.entries)
    .filter(({call}) => call.name === 'model_behavior_units');
  assert.ok(actualWrites.every(({result}) => result.ok));
  const {events} = f.stages[0].trace;
  const specialists = events.filter(event => event.type === 'model.started' && event.kind === 'specialist' && event.role === 'domain.unit');
  const firstFinish = events.find(event => event.type === 'model.finished' && event.kind === 'specialist' && event.role === 'domain.unit');
  assert.equal(specialists.length, 2);
  assert.ok(specialists.every(event => event.seq < firstFinish.seq));
});

test('the configured parallel cap is shared by sibling and nested delegates', async t => {
  const inFlight = new Set();
  let peak = 0;
  const f = setup(t, async messages => {
    const {agent, notes} = JSON.parse(messages[1].content).orchestration;
    if (!agent.parentId) {
      if (!notes.length) return calls(delegate('Branch A'), delegate('Branch B'), delegate('Branch C'));
      assert.equal(notes.length, 3);
      return calls(['report_blocked', {reasonCode: 'CAP_CHECKED', summary: 'All branches completed.'}]);
    }
    inFlight.add(agent.id);
    peak = Math.max(peak, inFlight.size);
    await new Promise(resolve => setTimeout(resolve, 20));
    inFlight.delete(agent.id);
    if (agent.depth === 1 && !notes.length) return calls(delegate(`${agent.label} detail 1`), delegate(`${agent.label} detail 2`));
    return calls(complete(`${agent.label} complete.`));
  }, {orchestrationLimits: {maxParallel: 2}});
  const result = await f.workflow.draft({text: 'Clerks retain each case note.'});
  assert.equal(result.blockers[0].code, 'CAP_CHECKED', JSON.stringify(result.blockers));
  assert.equal(peak, 2);
  const {events} = f.stages[0].trace;
  const stageRootId = events.find(event => event.dispatch === 'stage').childId;
  const stageStart = events.find(event => event.type === 'agent.started' && event.agentId === stageRootId);
  const nested = events.filter(event => event.type === 'agent.started' && event.depth === stageStart.depth + 2);
  assert.equal(nested.length, 6);
});

test('parallel native batches share the same model request cap as delegates', async t => {
  const {text, declarations, units} = caseModel({closeDependsOnRegistration: false});
  const closeUnit = units.get('unit.close');
  const [history] = closeUnit.queries;
  const current = {...history, id: 'query.case.current', name: 'Read current saved cases'};
  closeUnit.queries = [];
  declarations.units[1].queryIds = [];
  const {clauseIds: sourceClauses} = declarations.units[1];
  for (const [unitId, query] of [['unit.history', history], ['unit.current', current]]) {
    declarations.units.push({id: unitId, actionIds: [], queryIds: [query.id], clauseIds: sourceClauses, dependsOn: []});
    units.set(unitId, {...closeUnit, unitId, actions: [], nodes: [], queries: [query]});
  }
  const declarationsHash = canonicalHash(declarations);
  for (const unit of units.values()) unit.declarationsHash = declarationsHash;

  const modeled = new Set();
  let inFlight = 0, peak = 0, rootTurn = 0;
  const f = setup(t, async (messages, tools) => {
    const state = JSON.parse(messages[1].content);
    inFlight++;
    peak = Math.max(peak, inFlight);
    try {
      await new Promise(resolve => setImmediate(resolve));
      if (!tools.length) {
        if (state.unitId) {
          modeled.add(state.unitId);
          return encode(units.get(state.unitId));
        }
        return encode(state.obligations ? declarations : extraction(state));
      }
      const {agent} = state.orchestration;
      if (agent.parentId) {
        const unitIds = agent.label === 'Actions' ? ['unit.register', 'unit.close'] : ['unit.history', 'unit.current'];
        return calls(['model_behavior_units', {units: unitIds.map(unitId => ({unitId}))}], complete(agent.label + ' done.'));
      }
      switch (++rootTurn) {
        case 1: return calls(['extract_obligations', {clauseIds: clauseIds(state)}]);
        case 2: return calls(['design_domain_schema', {}]);
        case 3: return calls(delegate('Actions', 'domain.unit', 'Model the posting actions. '.repeat(55)),
          delegate('Queries', 'domain.unit', 'Model the inquiry views. '.repeat(52)));
        case 4:
          assert.deepEqual(state.modelingPlan.domainUnits.map(unit => unit.status), ['accepted', 'accepted', 'accepted', 'accepted']);
          return calls(['report_blocked', {reasonCode: 'BATCH_CAP_CHECKED', summary: 'Four independent units accepted.'}]);
        default: assert.fail('The batch check should have stopped.');
      }
    } finally {
      inFlight--;
    }
  }, {orchestrationLimits: {maxParallel: 2}});
  const result = await f.workflow.draft({text});
  assert.equal(result.blockers[0].code, 'BATCH_CAP_CHECKED', JSON.stringify(result.blockers));
  assert.deepEqual([...modeled].sort(), ['unit.close', 'unit.current', 'unit.history', 'unit.register']);
  const {events} = f.stages[0].trace;
  assert.deepEqual(events.filter(event => event.type === 'agent.started' && event.kind === 'specialist' && event.role === 'domain.unit')
    .map(event => event.label).sort(), [...modeled].sort());
  assert.equal(peak, 2);
});

test('native working-fence failures propagate instead of becoming recoverable delegate errors', async t => {
  let invalidated = false;
  const stale = workflowError('WORKFLOW_COORDINATOR_INCOMPLETE', 'The working record changed while the branch was active.');
  const f = setup(t, async messages => {
    const {agent} = JSON.parse(messages[1].content).orchestration;
    if (!agent.parentId) return calls(delegate('Check native version'));
    invalidated = true;
    return calls(complete('This answer belongs to an older working record.'));
  });
  await assert.rejects(f.workflow.draft({text: 'Clerks retain case notes.', assertCurrent() {
    if (invalidated) throw stale;
  }}), error => error === stale);
  assert.equal(f.stages[0].status, 'failed');
  const [turn] = nativeTurns(f, f.stages[0].nativeTraceHash);
  assert.deepEqual(turn.entries[0].result, {ok: false, error: {code: stale.code}});
});

test('a projectOnly turn never replays older raw turns after itself in coordinator messages', async t => {
  let step = 0;
  const f = setup(t, async messages => {
    const state = JSON.parse(messages[1].content);
    switch (++step) {
      case 1:
        return calls(['read_source_clauses', {clauseIds: clauseIds(state)}]);
      case 2:
        return calls(['read_source_clauses', {clauseIds: clauseIds(state)}], ['restore_context', {ids: ['note-missing']}]);
      case 3:
        assert.equal(messages.length, 3);
        assert.deepEqual(
          state.recentToolResults.map(entry => entry.name),
          ['read_source_clauses', 'read_source_clauses', 'restore_context'],
        );
        return calls(['read_source_clauses', {clauseIds: clauseIds(state)}]);
      case 4:
        assert.equal(messages.length, 5);
        assert.equal(messages[3].role, 'assistant');
        assert.equal(messages[3].tool_calls[0].function.name, 'read_source_clauses');
        assert.deepEqual(
          state.recentToolResults.map(entry => entry.name),
          ['read_source_clauses', 'read_source_clauses', 'restore_context'],
        );
        return calls(['report_blocked', {reasonCode: 'CHRONOLOGY_CHECKED', summary: 'Chronological order preserved.'}]);
      default:
        assert.fail('Unexpected extra turn.');
    }
  });
  const result = await f.workflow.draft({text: 'Clerks retain case notes.'});
  assert.equal(result.blockers[0].code, 'CHRONOLOGY_CHECKED', JSON.stringify(result.blockers));
});

test('draft suggests run_formal_verifier when all units are accepted and explains cleared verification', async t => {
  const {text, declarations, units} = caseModel({closeDependsOnRegistration: false});
  let step = 0;
  const f = setup(t, async (messages, tools) => {
    const state = JSON.parse(messages[1].content);
    if (!tools.length) {
      if (state.unitId) return encode(units.get(state.unitId));
      return encode(state.obligations ? declarations : extraction(state));
    }
    switch (++step) {
      case 1: return calls(['extract_obligations', {clauseIds: clauseIds(state)}]);
      case 2: return calls(['design_domain_schema', {}]);
      case 3: return calls(['model_behavior_units', {units: [{unitId: 'unit.register'}, {unitId: 'unit.close'}]}]);
      case 4: return calls(['synthesize_properties', {unitId: 'unit.properties'}]);
      case 5:
        assert.deepEqual(state.suggestedToolCall, {name: 'run_formal_verifier', arguments: {}});
        return calls(['model_behavior_units', {units: [{unitId: 'unit.register', repairCounterexampleId: 'trace.stale'}]}]);
      case 6: {
        const toolPayload = JSON.parse(messages.at(-1).content);
        assert.equal(toolPayload.ok, false);
        assert.equal(toolPayload.error.code, 'WORKFLOW_CONTEXT_INVALID');
        assert.match(toolPayload.error.message, /run_formal_verifier/);
        return calls(['report_blocked', {reasonCode: 'VERIFIER_GUIDANCE_CHECKED', summary: 'Guidance and error verified.'}]);
      }
      default:
        assert.fail('Unexpected extra step.');
    }
  });
  const result = await f.workflow.draft({text});
  assert.equal(result.blockers[0].code, 'VERIFIER_GUIDANCE_CHECKED', JSON.stringify(result.blockers));
});
