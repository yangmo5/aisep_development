import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createModelRouter, loadModelProviders} from '../server/model-providers.mjs';
import {canonicalHash} from '../server/requirements/identity-core.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildConversationSourceBundle} from '../server/requirements/space/hci/conversation-sources.mjs';
import {modelingPromptExamples} from '../server/requirements/space/agents/workflow/modeling-prompts.mjs';
import {assembleModelingFlatDraft} from '../server/requirements/space/agents/modeling-flat-draft.mjs';
import {createRequirementsWorkflow} from '../server/requirements/space/agents/workflow/coordinator.mjs';
import {createWorkflowStore} from '../server/requirements/space/agents/workflow/store.mjs';
import {legacyValidationPolicy} from '../server/requirements/space/agents/workflow/validation-policy.mjs';
import {validateV2SpecialistResult} from '../server/requirements/space/agents/workflow/v2/contracts-v2.mjs';

const selection = {provider: 'test', model: 'script', reasoningEffort: 'off'};
const encoded = value => ({content: JSON.stringify(value), toolCalls: []});

function fixture() {
  const {collectionDeclarations, collectionUnit} = modelingPromptExamples();
  const text = collectionDeclarations.draft.inputText;
  const clauseId = `clause.source.user.1.0.${text.length}`;
  const declarations = {schema: collectionDeclarations.schema, draft: structuredClone(collectionDeclarations.draft),
    units: [
      {id: 'unit.register', actionIds: ['action.case.register'], queryIds: [], dependsOn: [], clauseIds: [clauseId]},
      {id: 'unit.close', actionIds: ['action.case.close'], queryIds: ['query.case.history'], dependsOn: [], clauseIds: [clauseId]},
    ], propertyUnits: [{id: 'unit.scenarios', invariantIds: [], scenarioIds: collectionDeclarations.units[0].scenarioIds, clauseIds: [clauseId]}]};
  const common = {schema: collectionUnit.schema, declarationsHash: canonicalHash(declarations), nodes: [],
    actions: [], queries: [], invariants: [], scenarios: []};
  const register = {...common, unitId: 'unit.register', actions: [collectionUnit.actions[0]],
    nodes: collectionUnit.nodes.filter(node => node.id.startsWith('register.') || ['rows', 'empty', 'no'].includes(node.id))};
  const close = {...common, unitId: 'unit.close', actions: [collectionUnit.actions[1]], queries: collectionUnit.queries,
    nodes: collectionUnit.nodes.filter(node => node.id.startsWith('close.') || ['rows', 'no', 'yes'].includes(node.id))};
  const property = {...common, unitId: 'unit.scenarios', scenarios: collectionUnit.scenarios};
  const broken = structuredClone(register);
  broken.actions[0].guard = 'register.nonempty';
  broken.nodes = broken.nodes.filter(node => !['rows', 'register.exists', 'register.absent', 'register.guard'].includes(node.id));
  return {text, clauseId, declarations, register, close, property, broken, collectionDeclarations, collectionUnit};
}

function extractor(packet, gap = false) {
  const span = packet.evidence.clauses[0];
  const source = packet.evidence.sources.find(item => item.id === span.sourceId);
  const clauseId = `clause.${span.sourceId}.${span.start}.${span.end}`;
  return {obligations: gap ? [] : [{id: span.start ? `obligation.case.${span.start}` : 'obligation.case', clauseIds: [clauseId], kind: 'behavior', actors: ['Clerks'],
    summary: 'Maintain cases using their unique identifiers.', constraint: 'Keep case identifiers distinct.',
    sourceQuote: source.text.slice(span.start, span.end)}], gaps: gap ? [{id: 'gap.actor', question: 'Who may create a case?',
    reason: 'The submitting role is unknown.', kind: 'user-fact', required: true, options: [
      {id: 'clerk', label: 'Only clerks', text: 'Only clerks may create a case.'},
      {id: 'manager', label: 'Only managers', text: 'Only managers may create a case.'},
    ]}] : [], knowledgeQuestions: [], decisions: [],
  clauseStatuses: packet.evidence.clauses.map(item => ({clauseId: `clause.${item.sourceId}.${item.start}.${item.end}`,
    status: gap ? 'ambiguous' : 'covered'}))};
}

function setup(t, {stages, fixtureData, gap = false, optionalGap = false, maxCalls, auditOnly = false, auditFinding, auditOverflow = false, auditSuggestions = []} = {}) {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v2-loop-'));
  t.after(() => fs.rmSync(projectDir, {recursive: true, force: true}));
  const seen = {coordinator: [], specialist: [], domainOverlap: false};
  let turn = 0, domainActive = 0;
  const modelClient = {defaultSelection: selection, async chat(messages, tools) {
    if (tools.length) {
      assert.equal(auditOnly, false);
      const step = stages[turn++];
      if (!step) return {content: '', toolCalls: [{id: `blocked_${turn}`, name: 'report_blocked', arguments: JSON.stringify({reasonCode: 'TEST_INCOMPLETE', summary: JSON.stringify(toolResults(messages)).slice(0, 3900)})}]};
      const steps = Array.isArray(step[0]) ? step : [step];
      const calls = steps.map(([name, prepareArgs], index) => {
        const args = typeof prepareArgs === 'function' ? prepareArgs(messages) : prepareArgs;
        return {id: `call_${turn}_${index + 1}`, name, arguments: JSON.stringify(args ?? {})};
      });
      seen.coordinator.push({call: calls[0], messages: structuredClone(messages)});
      return {content: '', toolCalls: calls, finishReason: 'tool_calls'};
    }
    const packet = JSON.parse(messages.at(-1).content);
    if (packet.verification) {
      seen.specialist.push('audit');
      seen.auditPacket = packet;
      const findings = auditFinding ? [auditFinding] : [];
      const result = encoded({ok: findings.length === 0, findings, suggestions: auditSuggestions});
      return auditOverflow ? {...result, reasoningContent: 'R'.repeat(160_001)} : result;
    }
    if (packet.plan) {
      assert.doesNotMatch(JSON.stringify(packet.actionSignatures), /"guard"|"effects"|"nodes"/);
      seen.specialist.push('properties'); return encoded(fixtureData.property);
    }
    if (packet.declarations && packet.unitId) {
      seen.specialist.push(packet.unitId);
      domainActive++;
      if (domainActive === 2) seen.domainOverlap = true;
      await new Promise(resolve => setTimeout(resolve, 10));
      domainActive--;
      if (packet.unitId === 'unit.close') return encoded(fixtureData.close);
      return encoded(packet.repairContext || !fixtureData.broken ? fixtureData.register : fixtureData.broken);
    }
    if (Array.isArray(packet.obligations)) {seen.schemaPacket=packet;seen.specialist.push('schema'); return encoded(fixtureData.declarations);}
    seen.specialist.push('extractor');
    const extraction = extractor(packet, gap);
    if (optionalGap) extraction.gaps = extractor(packet, true).gaps.map(item => ({...item, required: false}));
    return encoded(extraction);
  }};
  const options = {mode: 'coordinator-v2', projectDir, projectId: 'project.test', requestId: 'request.test', selection, modelClient, limits: maxCalls === undefined ? {} : {maxCalls}};
  return {workflow: createRequirementsWorkflow(options), options, projectDir, seen};
}

const toolResults = messages => messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
const state = messages => messages.filter(message => message.role === 'system').map(message => {
  try { return JSON.parse(message.content); } catch { return null; }
}).find(value => value?.schema === 'aisep-coordinator-state/1');

function fullStages({clauseId}) {
  const failureId = messages => state(messages).verificationState.activeCounterexamples.find(item =>
    item.culpritIds.includes('action.case.register')).id;
  return [
    ['extract_obligations', {clauseIds: [clauseId]}], ['design_domain_schema'],
    ['model_behavior_units', {units: [{unitId: 'unit.register'}, {unitId: 'unit.close'}]}],
    ['synthesize_properties', {unitId: 'unit.scenarios'}], ['run_formal_verifier'],
    ['read_verifier_trace', messages => ({counterexampleId: failureId(messages)})],
    ['model_behavior_units', messages => {
      assert.ok(toolResults(messages).some(item => item.counterexample?.violatedObjectId === 'step.duplicate.identity'));
      return {units: [{unitId: 'unit.register', repairCounterexampleId: failureId(messages)}]};
    }], ['run_formal_verifier'], ['audit_semantic_grounding'], ['submit_verified_candidate'],
  ];
}

test('coordinator-v2 rejects unknown modes and short-circuits genuine clarification without modeling', async t => {
  const text = 'Save a case.';
  const clauseId = `clause.source.user.1.0.${text.length}`;
  const {workflow, options, seen} = setup(t, {gap: true, stages: [
    ['extract_obligations', {clauseIds: [clauseId]}], ['emit_clarification', {gapIds: ['gap.actor']}],
  ]});
  assert.throws(() => createRequirementsWorkflow({...options, mode: 'coordinator-v3'}), {code: 'WORKFLOW_MODE_INVALID'});
  const result = await workflow.draft({text});
  assert.equal(result.ok, false);
  assert.equal(result.workflow.questions[0].text, 'Who may create a case?');
  assert.deepEqual(seen.specialist, ['extractor']);
  assert.equal(result.workflow.approvalGranted, false);
});

for (const outcome of ['irrelevant', 'ambiguous', 'required gap', 'invalid response', 'invalid quote', 'repeated invalid quote']) {
  test(`draft extraction closure routes a bounded exact-clause retry ending with ${outcome}`, async t => {
    const correctsQuote = outcome === 'invalid quote' || outcome === 'repeated invalid quote';
    const finalStatus = outcome === 'irrelevant' || outcome === 'invalid quote' ? 'irrelevant' : 'ambiguous';
    const preceding = 'Unrelated record context remains in the earlier clause;';
    const exclusion = `Current stage ${'keeps the existing review '.repeat(30)} and excludes the second approval;`;
    const reference = 'the later stage adds that obligation.';
    const text = `${preceding} ${exclusion} ${reference}`;
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v2-extraction-closure-'));
    t.after(() => fs.rmSync(projectDir, {recursive: true, force: true}));
    const specialistCalls = [];
    const clarification = {name: 'emit_clarification', arguments: {gapIds: ['gap.approval']}};
    let turns = 0, target, schemaRejection, suggestedRetry, specialistsBeforeRetry, quoteCorrection;
    const modelClient = {defaultSelection: selection, async chat(messages, tools) {
      if (tools.length) {
        const dynamic = state(messages);
        const clauseIds = dynamic.clauseDirectory.map(item => item.clauseId);
        assert.equal(clauseIds.length, 3);
        target = clauseIds[2];
        const retry = {name: 'extract_obligations', arguments: {clauseIds: [target]}};
        const schema = {name: 'design_domain_schema', arguments: {}};
        const step = ++turns;
        let calls;
        if (step === 3) {
          schemaRejection = toolResults(messages).at(-1);
          suggestedRetry = dynamic.suggestedToolCall;
          specialistsBeforeRetry = [...specialistCalls];
          calls = [retry];
          if (!correctsQuote) calls.push(finalStatus === 'irrelevant' ? schema
            : {...retry, arguments: {...retry.arguments, focusQuestion: 'Try another phrasing.'}});
        } else if (step === 1) calls = [{name: 'extract_obligations', arguments: {clauseIds}}];
        else if (step === 2) calls = [schema];
        else if (step === 4 && outcome === 'required gap') {
          assert.deepEqual(dynamic.suggestedToolCall, clarification);
          calls = [clarification];
        } else if (step === 4 && correctsQuote) {
          quoteCorrection = dynamic.suggestedToolCall;
          if (quoteCorrection) calls = [quoteCorrection, schema];
        }
        calls ??= [{name: 'report_blocked', arguments: {reasonCode: 'TEST_END', summary: 'Schema was reached.'}}];
        return {content: '', toolCalls: calls.map(call => ({...call, arguments: JSON.stringify(call.arguments)}))};
      }
      const packet = JSON.parse(messages.at(-1).content);
      if (packet.obligations) {
        specialistCalls.push('schema');
        return encoded({});
      }
      specialistCalls.push('extractor');
      const first = specialistCalls.length === 1;
      const result = {obligations: [], gaps: [], knowledgeQuestions: [], decisions: [],
        clauseStatuses: packet.evidence.clauses.map(({clauseId}) => ({clauseId,
          status: clauseId === target ? (first ? 'ambiguous' : finalStatus) : 'covered'}))};
      if (first) assert.equal(packet.adjacentClauseContext, undefined);
      else {
        assert.deepEqual(packet.evidence.clauses.map(({clauseId}) => clauseId), [target]);
        const [context] = packet.adjacentClauseContext;
        const end = preceding.length + 1 + exclusion.length;
        assert.equal(context.clauseId, target);
        assert.ok(context.before.start > preceding.length + 1);
        assert.equal(context.before.end, end);
        assert.equal(context.before.text, text.slice(context.before.start, end));
        assert.ok(context.before.text.endsWith('excludes the second approval;'));
        assert.equal(context.after, undefined);
        assert.match(packet.focusQuestion, /later condition/);
        const evidenceViolation = {id: 'obligation.invalid', clauseIds: [target], kind: 'behavior', actors: [],
          summary: 'Require the second approval.', constraint: 'Record the second approval.', sourceQuote: 'excludes the second approval;'};
        assert.throws(() => validateV2SpecialistResult('extractor', {...result, obligations: [evidenceViolation]}, packet),
          {code: 'WORKFLOW_V2_RESULT_INVALID'});
        assert.throws(() => validateV2SpecialistResult('extractor', {...result, decisions: [{text: evidenceViolation.summary,
          rationale: evidenceViolation.constraint, sourceQuote: evidenceViolation.sourceQuote}]}, packet),
        {code: 'WORKFLOW_V2_RESULT_INVALID'});
        if (correctsQuote) {
          if (specialistCalls.length === 2 || outcome === 'repeated invalid quote') result.obligations = [evidenceViolation];
          if (specialistCalls.length === 3) assert.match(packet.focusQuestion, /sourceQuote/);
        }
        if (outcome === 'required gap') {
          result.gaps = [{id: 'gap.approval', kind: 'user-fact', required: true, question: 'Who authorizes the second approval?',
            reason: 'The assigned clause leaves the authority for the additional approval unresolved.', options: [
              {id: 'manager', label: 'Manager', text: 'The manager authorizes the second approval.'},
              {id: 'director', label: 'Director', text: 'The director authorizes the second approval.'},
            ]}];
        }
        if (outcome === 'invalid response') return encoded({});
      }
      return encoded(result);
    }};
    const workflow = createRequirementsWorkflow({mode: 'coordinator-v2', projectDir, modelClient, limits: {maxCalls: 12}});
    const result = await workflow.draft({text});
    assert.equal(schemaRejection?.error?.code, 'WORKFLOW_EXTRACTION_INCOMPLETE');
    const retry = {name: 'extract_obligations', arguments: {clauseIds: [target]}};
    assert.deepEqual(schemaRejection.suggestedToolCall, retry);
    assert.deepEqual(suggestedRetry, retry);
    assert.deepEqual(specialistsBeforeRetry, ['extractor']);
    const closureTurn = createWorkflowStore(projectDir).readContent(result.workflow.trace.turnHashes[2]);
    if (correctsQuote) {
      assert.equal(closureTurn.entries[0].result.error.diagnostics[0].path, '/obligations/0/sourceQuote');
      assert.equal(quoteCorrection?.name, 'extract_obligations');
      assert.deepEqual(quoteCorrection.arguments.clauseIds, [target]);
      assert.match(quoteCorrection.arguments.focusQuestion, /sourceQuote/);
    }
    assert.equal(result.workflow.analysis.clauseStatuses.find(({clauseId}) => clauseId === target).status, finalStatus);
    if (finalStatus === 'irrelevant') {
      assert.deepEqual(specialistCalls, [...(correctsQuote ? ['extractor'] : []), 'extractor', 'extractor', 'schema']);
      assert.equal(result.blockers[0].code, 'TEST_END');
    } else if (outcome === 'required gap') {
      assert.deepEqual(specialistCalls, ['extractor', 'extractor']);
      assert.equal(result.blockers[0].code, 'WORKFLOW_CLARIFICATION_REQUIRED');
      assert.deepEqual(result.workflow.questions.map(question => question.id), ['gap.approval']);
      assert.equal(turns, 4);
    } else {
      assert.deepEqual(specialistCalls, correctsQuote ? ['extractor', 'extractor', 'extractor'] : ['extractor', 'extractor']);
      if (outcome === 'invalid response') assert.equal(closureTurn.entries[0].result.error.code, 'WORKFLOW_V2_RESULT_INVALID');
      const exhaustedTurn = correctsQuote ? createWorkflowStore(projectDir).readContent(result.workflow.trace.turnHashes[3]) : closureTurn;
      assert.equal(exhaustedTurn.entries[1].result.error.code, 'WORKFLOW_EXTRACTION_INCOMPLETE');
      assert.equal(result.blockers[0].code, 'WORKFLOW_COORDINATOR_INCOMPLETE');
      assert.equal(result.blockers[0].diagnostics[0].clauseId, target);
      assert.deepEqual(result.workflow.questions, []);
      assert.equal(turns, correctsQuote ? 4 : 3);
    }
  });
}

test('DeepSeek Flash low retains one intact tool turn and drops over-budget reasoning', async t => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v2-thinking-'));
  t.after(() => fs.rmSync(projectDir, {recursive: true, force: true}));
  const text = 'Save a case.';
  const clauseId = `clause.source.user.1.0.${text.length}`;
  const steps = [['read_source_clauses', {clauseIds: [clauseId]}], ['read_source_clauses', {clauseIds: [clauseId]}],
    ['extract_obligations', {clauseIds: [clauseId]}], ['emit_clarification', {gapIds: ['gap.actor']}]];
  const reasoningMarker = 'private-deepseek-thinking-4e04ce40';
  const reasoningFor = index => index === 1 ? reasoningMarker.padEnd(60_001, "x") : ` ${reasoningMarker}/${index}\n第二行 `;
  const coordinatorBodies = [];
  const registry = loadModelProviders({DEEPSEEK_API_KEY: 'offline-test-key'});
  const modelClient = createModelRouter(registry, {maxRetries: 0, async fetchImpl(url, {body}) {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    const request = JSON.parse(body);
    if (!request.tools?.length) {
      return Response.json({choices: [{finish_reason: 'stop', message: {content: JSON.stringify(extractor(
        JSON.parse(request.messages.at(-1).content), true)), reasoning_content: `${reasoningMarker}/specialist`}}]});
    }
    const index = coordinatorBodies.push(request) - 1;
    const [name, args] = steps[index];
    return Response.json({choices: [{finish_reason: 'tool_calls', message: {content: null, reasoning_content: reasoningFor(index),
      tool_calls: [{id: `provider_call_${index}`, type: 'function', function: {name, arguments: JSON.stringify(args)}}]}}]});
  }});
  const workflow = createRequirementsWorkflow({mode: 'coordinator-v2', projectDir, requestId: 'request.thinking', modelClient,
    selection: {...modelClient.defaultSelection, reasoningEffort:'low'}});
  const result = await workflow.draft({text});
  assert.equal(result.workflow.questions[0].text, 'Who may create a case?');
  assert.equal(coordinatorBodies.length, steps.length);
  coordinatorBodies.forEach((request, index) => {
    assert.equal(request.model, 'deepseek-flash');
    assert.equal(request.reasoning_effort, 'low');
    const retained = request.messages.filter(item => ['assistant', 'tool'].includes(item.role));
    if (index === 0 || index === 2) {
      assert.deepEqual(retained, []);
      if (index === 2) {
        assert.equal(state(request.messages).recentToolResults[0].name, 'read_source_clauses');
        assert.equal(state(request.messages).recentToolResults[0].result.ok, true);
      }
    } else {
      assert.deepEqual(retained.map(item => item.role), ['assistant', 'tool']);
      const [assistant, tool] = retained;
      assert.equal(assistant.reasoning_content, reasoningFor(index - 1));
      assert.equal(tool.tool_call_id, assistant.tool_calls[0].id);
    }
    assert.ok(JSON.stringify(request).length < 120_000);
  });
  const calls = workflow.calls();
  assert.ok(calls.some(call => call.response?.originalReasoningChars === reasoningFor(0).length));
  assert.equal(JSON.stringify(calls).includes(reasoningMarker), false);
  const store = createWorkflowStore(projectDir);
  const {hash, turnHashes} = result.workflow.trace;
  assert.equal(JSON.stringify([hash, ...turnHashes].map(hash => store.readContent(hash))).includes(reasoningMarker), false);
});

test('a premature clarification containing only optional gaps cannot terminate draft modeling', async t => {
  const fixtureData = fixture();
  const stages = fullStages(fixtureData);
  stages.splice(1, 0, ['emit_clarification', {gapIds: ['gap.actor']}]);
  const {workflow, seen, projectDir} = setup(t, {stages, fixtureData, optionalGap: true});
  const result = await workflow.draft({text: fixtureData.text});
  assert.equal(result.ok, true, JSON.stringify(result.blockers));
  assert.equal(result.workflow.trace.terminal, 'candidate');
  assert.equal(result.workflow.analysis.gaps[0].required, false);
  assert.equal(seen.specialist.at(-1), 'audit');
  const rejected = createWorkflowStore(projectDir).readContent(result.workflow.trace.turnHashes[1]);
  assert.equal(rejected.entries[0].result.error.code, 'WORKFLOW_GUARDRAIL_BLOCKED');
});

test('parallel domain modeling, independent properties and one CEGAR repair reach native presentation', async t => {
  const fixtureData = fixture();
  const stages = fullStages(fixtureData);
  const finalTools = stages.splice(-3);
  stages.push(finalTools);
  const {workflow, seen, options, projectDir} = setup(t, {stages, fixtureData});
  const result = await workflow.draft({text: fixtureData.text});
  assert.equal(result.ok, true, JSON.stringify(result.blockers));
  assert.equal(result.schema, 'aisep-rdl-space-draft-run/1');
  assert.equal(result.workflow.presentation.approvalGranted, false);
  assert.equal(result.workflow.review.spaceHash, canonicalHash(result.space));
  assert.equal(workflow.snapshot().calls, 15);
  const finalTurn = createWorkflowStore(projectDir).readContent(result.workflow.trace.turnHashes.at(-1));
  assert.deepEqual(finalTurn.entries.map(({call, result}) => [call.name, result.ok]),
    finalTools.map(([name]) => [name, true]));
  assert.equal(seen.domainOverlap, true);
  assert.deepEqual(Object.keys(state(seen.coordinator[0].messages).request.budgetRemaining), ['calls', 'ms']);
  assert.ok(state(seen.coordinator[0].messages).request.budgetRemaining.ms > 0);
  assert.ok(state(seen.coordinator[1].messages).request.budgetRemaining.calls < state(seen.coordinator[0].messages).request.budgetRemaining.calls);
  assert.deepEqual(seen.specialist, ['extractor', 'schema', 'unit.register', 'unit.close', 'properties', 'unit.register', 'audit']);
  assert.ok(seen.coordinator.every(turn => turn.messages.filter(message => message.role === 'assistant').length <= 2));
  assert.equal(seen.coordinator.at(-1).messages.filter(message => message.role === 'assistant').length, 2);
  const finalMessages = seen.coordinator.at(-1).messages;
  assert.ok(!finalMessages.some(message => message.tool_calls?.some(call => call.function.name === 'design_domain_schema')),
    'The schema design turn has rolled out of recent history.');
  const retainedPlan = state(finalMessages).modelingPlan;
  assert.equal(retainedPlan.declarationsHash, canonicalHash(fixtureData.declarations));
  assert.deepEqual(retainedPlan.domainUnits, fixtureData.declarations.units.map(({id, ...plan}) =>
    ({unitId: id, ...plan, status: 'accepted'})));
  assert.deepEqual(retainedPlan.propertyUnits, fixtureData.declarations.propertyUnits.map(({id, ...plan}) =>
    ({unitId: id, ...plan, status: 'accepted'})));
  assert.match(finalMessages[0].content, /modelingPlan/);
  assert.match(finalMessages[0].content, /protocol.*diagnostics/i);
  const records = createWorkflowStore(projectDir).readCompletedOperations('coordinator-v2.draft.');
  assert.equal(records.length, 1);
  assert.match(JSON.stringify(records[0].output), /coordinator-trace/);
  const reopened = createRequirementsWorkflow({...options, modelClient: {defaultSelection: selection,
    async chat() { throw new Error('The originating candidate already has an audit.'); }}});
  assert.equal((await reopened.reviewCandidate({draft: result.draft, text: fixtureData.text})).ok, true);
  await assert.rejects(reopened.reviewCandidate({space: result.space, text: fixtureData.text,
    validationPolicy: legacyValidationPolicy()}), {code: 'WORKFLOW_VALIDATION_POLICY_INVALID'});
});

test('the coordinator uses a bound verifier repair directly and re-verifies before audit', async t => {
  const data = fixture();
  const stages = fullStages(data);
  const readAt = stages.findIndex(([tool]) => tool === 'read_verifier_trace');
  stages.splice(readAt, 2, ['model_behavior_units', messages => {
    const [route] = state(messages).verifierRepairRoutes;
    assert.equal(route.unitId, 'unit.register');
    const result = toolResults(messages).find(item => item.verifierRepairRoutes);
    assert.deepEqual(result.verifierRepairRoutes, [route]);
    assert.match(messages[0].content, /verifierRepairRoutes.*copy.*unitId.*repairCounterexampleId/i);
    return {units: [route]};
  }]);
  const {workflow, seen, projectDir} = setup(t, {stages, fixtureData: data});
  const result = await workflow.draft({text: data.text});
  assert.equal(result.ok, true, JSON.stringify(result.blockers));
  assert.deepEqual(seen.specialist, ['extractor', 'schema', 'unit.register', 'unit.close', 'properties', 'unit.register', 'audit']);
  assert.deepEqual(seen.coordinator.map(item => item.call.name), stages.map(([name]) => name));
  assert.equal(workflow.snapshot().calls, 16);
  const store = createWorkflowStore(projectDir);
  const repaired = store.readContent(result.workflow.trace.turnHashes[readAt]);
  assert.deepEqual(repaired.entries[0].result.acceptedUnitIds, ['unit.register']);
  assert.equal(result.workflow.review.spaceHash, canonicalHash(result.space));
  assert.equal(result.workflow.presentation.approvalGranted, false);
});

test('repeating an already-read verifier trace without progress yields a structured blocked receipt', async t => {
  const fixtureData = fixture();
  const stages = fullStages(fixtureData);
  const readTrace = stages.find(([tool]) => tool === 'read_verifier_trace');
  stages.splice(stages.indexOf(readTrace) + 1, 0, readTrace);
  const {workflow, seen, projectDir} = setup(t, {stages, fixtureData});
  const result = await workflow.draft({text: fixtureData.text});
  assert.equal(result.ok, false);
  assert.equal(result.workflow.receipt.stage, 'blocked');
  assert.equal(result.blockers[0].code, 'WORKFLOW_COORDINATOR_INCOMPLETE');
  assert.equal(result.blockers[0].diagnostics[0].tool, 'read_verifier_trace');
  assert.deepEqual(seen.coordinator.slice(-2).map(item => item.call.name),
    ['read_verifier_trace', 'read_verifier_trace']);
  assert.equal(seen.specialist.filter(role => role === 'unit.register').length, 1);
  const trace = createWorkflowStore(projectDir).readContent(result.workflow.trace.turnHashes.at(-1));
  assert.equal(trace.entries[0].result.counterexample.violatedObjectId, 'step.duplicate.identity');
});

test('an unchanged semantic rejection ends with a structured blocked receipt', async t => {
  const fixtureData = fixture();
  const auditFinding = {code: 'MISSING_RULE', message: 'Preserve the source rule when registering a case.',
    objectIds: ['action.case.register'], obligationId: 'obligation.case', sourceQuote: fixtureData.text};
  const stages = [...fullStages(fixtureData).slice(0, -1),
    ['audit_semantic_grounding'], ['audit_semantic_grounding'], ['submit_verified_candidate']];
  const {workflow, seen, projectDir} = setup(t, {stages, fixtureData, auditFinding});
  const result = await workflow.draft({text: fixtureData.text});
  assert.equal(result.ok, false);
  assert.equal(result.workflow.receipt.stage, 'blocked');
  assert.equal(result.blockers[0].code, 'WORKFLOW_COORDINATOR_INCOMPLETE');
  assert.equal(result.blockers[0].diagnostics[0].previousCode, 'WORKFLOW_TOOL_REJECTED');
  assert.equal(seen.coordinator.at(-1).call.name, 'audit_semantic_grounding');
  assert.equal(seen.specialist.filter(role => role === 'audit').length, 1);
  const trace = createWorkflowStore(projectDir).readContent(result.workflow.trace.turnHashes.at(-1));
  assert.deepEqual(trace.entries[0].result.findings, [auditFinding]);
});

test('an unchanged native recheck cannot reset a rejected semantic audit loop', async t => {
  const fixtureData = fixture();
  const auditFinding = {code: 'MISSING_RULE', message: 'Preserve the source rule when registering a case.',
    objectIds: ['action.case.register'], obligationId: 'obligation.case', sourceQuote: fixtureData.text};
  const repeat = [['run_formal_verifier'], ['audit_semantic_grounding']];
  const stages = [...fullStages(fixtureData).slice(0, -1), ...repeat, ...repeat,
    ['submit_verified_candidate']];
  const {workflow, seen, projectDir} = setup(t, {stages, fixtureData, auditFinding});
  const result = await workflow.draft({text: fixtureData.text});
  assert.equal(result.ok, false);
  assert.equal(result.blockers[0].code, 'WORKFLOW_COORDINATOR_INCOMPLETE');
  assert.equal(seen.coordinator.at(-1).call.name, 'audit_semantic_grounding');
  assert.equal(seen.specialist.filter(role => role === 'audit').length, 1);
  const trace = createWorkflowStore(projectDir).readContent(result.workflow.trace.turnHashes.at(-1));
  assert.deepEqual(trace.entries[0].result.findings, [auditFinding]);
});

test('an exhausted semantic audit response allowance ends the unchanged assignment immediately', async t => {
  const fixtureData = fixture();
  const stages = [...fullStages(fixtureData).slice(0, -1), ['audit_semantic_grounding'], ['report_blocked']];
  const {workflow, seen, projectDir} = setup(t, {stages, fixtureData, auditOverflow: true});
  const result = await workflow.draft({text: fixtureData.text});
  assert.equal(result.ok, false);
  assert.equal(result.blockers[0].code, 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED');
  assert.equal(seen.coordinator.at(-1).call.name, 'audit_semantic_grounding');
  assert.equal(seen.specialist.filter(role => role === 'audit').length, 1);
  const trace = createWorkflowStore(projectDir).readContent(result.workflow.trace.turnHashes.at(-1));
  assert.equal(trace.entries[0].result.error.code, result.blockers[0].code);
});

test('an invalid retried audit stops the draft before repeated audit or candidate submission', async t => {
  const fixtureData = fixture();
  const stages = [...fullStages(fixtureData).slice(0, -1), ['audit_semantic_grounding'], ['submit_verified_candidate']];
  const {workflow, seen, projectDir} = setup(t, {stages, fixtureData,
    auditSuggestions: [{message: 'Use the exact Business record.'}]});
  const result = await workflow.draft({text: fixtureData.text});
  assert.equal(result.ok, false);
  assert.equal(result.blockers[0].code, 'WORKFLOW_AUDIT_RESPONSE_INVALID');
  assert.equal(seen.coordinator.at(-1).call.name, 'audit_semantic_grounding');
  assert.equal(seen.specialist.filter(role => role === 'audit').length, 2);
  const trace = createWorkflowStore(projectDir).readContent(result.workflow.trace.turnHashes.at(-1));
  assert.equal(trace.entries[0].result.error.code, result.blockers[0].code);
  assert.equal(result.workflow.approvalGranted, false);
});

test('the shared call budget yields an explicit incomplete repair receipt', async t => {
  const fixtureData = fixture();
  const {workflow} = setup(t, {stages: fullStages(fixtureData), fixtureData, maxCalls: 12});
  const result = await workflow.draft({text: fixtureData.text});
  assert.equal(result.ok, false);
  assert.equal(result.blockers[0].code, 'WORKFLOW_CALL_BUDGET_EXCEEDED');
  assert.equal(result.workflow.approvalGranted, false);
  assert.equal(workflow.snapshot().calls, 12);
});

test('scoped L1 native feedback review leaves the untouched command hash intact', async t => {
  const {collectionDeclarations, collectionUnit, text} = fixture();
  const {draft} = assembleModelingFlatDraft({declarations: collectionDeclarations, units: [collectionUnit]});
  const before = compileDraft(draft).space;
  const after = structuredClone(before);
  const [register, close] = after.base.model.actions;
  register.name = 'Save a case';
  const {workflow, seen} = setup(t, {auditOnly: true});
  const scope = {workset: {target: {id: register.id, kind: 'action'}, writable: [{objectKind: 'action', objectId: register.id}]}};
  const result = await workflow.reviewCandidate({before, space: after, scope, text});
  assert.equal(result.ok, true);
  assert.equal(result.spaceHash, canonicalHash(after));
  assert.equal(canonicalHash(close), canonicalHash(before.base.model.actions[1]));
  assert.deepEqual(seen.specialist, ['audit']);
  assert.deepEqual(seen.auditPacket.properties.scenarios, after.trajectories);
  assert.deepEqual(seen.auditPacket.properties.invariants, after.base.model.constraints);
  close.name = 'An unrelated rename';
  await assert.rejects(workflow.reviewCandidate({before, space: after, scope, text}), {code: 'WORKFLOW_VALIDATION_REJECTED'});
});


test('a scoped audit of the complete candidate receives prior adopted feedback in source order', async t => {
  const {collectionDeclarations, collectionUnit} = fixture();
  const {draft} = assembleModelingFlatDraft({declarations: collectionDeclarations, units: [collectionUnit]});
  const before = compileDraft(draft).space;
  const original = {id: 'source.review.original', kind: 'user_stated', clauseIds: [], text: 'Registration creates a pending case.'};
  const prior = {id: 'source.review.adopted', kind: 'feedback', clauseIds: [], text: 'Automatically approve valid registrations for regular customers.'};
  before.sources.push(original, prior);
  before.base.model.actions[0].sourceRefs.push(original.id, prior.id);
  const after = structuredClone(before);
  const [, close] = after.base.model.actions;
  close.name = 'Complete the case';
  const scope = {workset: {target: {id: close.id, kind: 'action'},
    writable: [{objectKind: 'action', objectId: close.id}], sources: [{sourceId: original.id}]}};
  const text = 'Rename the case closing action to Complete the case.';
  const {workflow, seen} = setup(t, {auditOnly: true});
  await workflow.reviewCandidate({before, space: after, scope, text});
  assert.deepEqual(seen.auditPacket.evidence.sources.slice(-3).map(source => source.text), [original.text, prior.text, text]);
});

test('preparation waits for all source slices to receive a disposition', async t => {
  const text = 'Save a case.\nClose a saved case.';
  const extract = expected => ['extract_obligations', messages => {
    const directory = state(messages).clauseDirectory;
    assert.deepEqual(directory.map(clause => clause.extractionStatus), expected);
    return {clauseIds: [directory.find(clause => clause.extractionStatus === 'unparsed').clauseId]};
  }];
  const {workflow, seen} = setup(t, {stages: [extract(['unparsed', 'unparsed']), extract(['covered', 'unparsed'])]});
  const prepared = await workflow.prepareIntake({text});
  assert.deepEqual(prepared.questions, []);
  assert.equal(prepared.receipt.analysis.clauseStatuses.length, 2);
  assert.deepEqual(seen.specialist, ['extractor', 'extractor']);
});

test('the coordinator prompt preserves successful work and coverage during specialist recovery', async t => {
  const text = 'Save a case.';
  const clauseId = `clause.source.user.1.0.${text.length}`;
  const {workflow, seen} = setup(t, {stages: [['extract_obligations', {clauseIds: [clauseId]}]]});
  await workflow.prepareIntake({text});
  assert.equal(seen.coordinator.length, 1);
  const prompt = seen.coordinator[0].messages[0].content;
  assert.match(prompt, /Extractor diagnostic.*ending in \/sourceQuote.*re-dispatch only the failed batch.*correction.*focusQuestion.*without re-reading supplied source or rerunning successful siblings/i);
  assert.match(prompt, /full obligation ledger.*Schema response overflow.*do not re-dispatch the identical request or try to reduce source coverage/i);
  assert.match(prompt, /extractionStatus is unparsed/i);
  assert.match(prompt, /targeted follow-up.*only.*extractionStatus is uncovered or ambiguous/i);
  assert.match(prompt, /covered and irrelevant.*closed/i);
  assert.match(prompt, /new user clarification or correction/i);
  assert.match(prompt, /focusQuestion.*routing or correction hint.*cannot establish a required gap/i);
  assert.match(prompt, /human judgment.*record a decision.*requires no grading criteria/i);
  assert.match(prompt, /after a rejected audit.*repair_semantic_audit with empty arguments/i);
  assert.match(prompt, /WORKFLOW_PREVIOUS_FAILURE.*exact assignment.*do not repeat.*do not drop assigned clauses or obligations/i);
  assert.match(prompt, /server routes the complete audit findings to Schema when declarations are missing.*protected scenarios/i);
  assert.match(prompt, /run_formal_verifier, audit_semantic_grounding, and submit_verified_candidate in that order in one turn/);
});

test('preparation finishes after covered extraction when only optional internal gaps remain', async t => {
  const text = 'Keep original inspection records.';
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v2-optional-gap-'));
  t.after(() => fs.rmSync(projectDir, {recursive: true, force: true}));
  let calls = 0;
  const modelClient = {defaultSelection: selection, async chat(messages, tools) {
    calls++;
    if (tools.length) {
      const clauseIds = state(messages).clauseDirectory.map(item => item.clauseId);
      return {content: '', toolCalls: [{name: 'extract_obligations', arguments: JSON.stringify({clauseIds})}]};
    }
    const result = extractor(JSON.parse(messages[1].content));
    result.gaps = [{id: 'gap.optional.export', question: 'Should optional exports be added later?',
      reason: 'Exports are outside the current request.', kind: 'design-choice', required: false}];
    return encoded(result);
  }};
  const workflow = createRequirementsWorkflow({mode: 'coordinator-v2', projectDir, modelClient, limits: {maxCalls: 3}});
  const prepared = await workflow.prepareIntake({text});
  assert.deepEqual(prepared.questions, []);
  assert.equal(prepared.receipt.analysis.gaps[0].required, false);
  assert.equal(calls, 2);
});

test('gap-choice repair receives the exact accepted question after its result has rolled out', async t => {
  const text = 'Keep the inspection review.';
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v2-gap-repair-'));
  t.after(() => fs.rmSync(projectDir, {recursive: true, force: true}));
  const gap = {id: 'gap.reviewer', question: 'Which supervisor reviews?', reason: 'The assigned supervisor is unknown.',
    kind: 'user-fact', required: true};
  let turns = 0, extractions = 0;
  const modelClient = {defaultSelection: selection, async chat(messages, tools) {
    if (tools.length) {
      const dynamic = state(messages), clauseIds = dynamic.clauseDirectory.map(item => item.clauseId);
      const step = ++turns;
      if (step === 4) {
        assert.ok(!toolResults(messages).some(result => result.gaps));
        assert.deepEqual(dynamic.verificationState.openGaps, [{id: gap.id, kind: gap.kind,
          questionSummary: gap.question, required: true, cardReady: false}]);
        assert.match(messages[0].content, /gapIds/);
      }
      const [name, args] = step === 1 ? ['extract_obligations', {clauseIds}]
        : step <= 3 ? ['read_source_clauses', {clauseIds}]
          : step === 4 ? ['extract_obligations', {clauseIds, gapIds: [gap.id]}]
            : ['emit_clarification', {gapIds: [gap.id]}];
      assert.ok(step <= 5, 'Gap repair must terminate within the planned turns.');
      return {content: '', toolCalls: [{name, arguments: JSON.stringify(args)}]};
    }
    const packet = JSON.parse(messages[1].content);
    const result = extractor(packet);
    if (++extractions === 1) result.gaps = [gap];
    else {
      assert.deepEqual(packet.gapsToRepair, [gap]);
      const [target] = packet.gapsToRepair;
      result.gaps = [{...target, options: [
        {id: 'shift', label: 'Shift supervisor', text: 'The shift supervisor reviews.'},
        {id: 'site', label: 'Site supervisor', text: 'The site supervisor reviews.'},
      ]}];
    }
    return encoded(result);
  }};
  const workflow = createRequirementsWorkflow({mode: 'coordinator-v2', projectDir, modelClient, limits: {maxCalls: 8}});
  const result = await workflow.draft({text});
  assert.equal(result.blockers[0].code, 'WORKFLOW_CLARIFICATION_REQUIRED');
  assert.equal(result.workflow.questions[0].id, gap.id);
  assert.equal(result.workflow.questions[0].text, gap.question);
  assert.equal(result.workflow.questions[0].options.length, 2);
  assert.equal(turns, 5);
  assert.equal(extractions, 2);
});

test('a matching frozen source bundle reuses a completed preparation across workflow instances', async t => {
  const data = fixture();
  const {workflow, seen, options, projectDir} = setup(t, {stages: fullStages(data), fixtureData: data});
  const prepared = await workflow.prepareIntake({text: data.text});
  assert.deepEqual(prepared.questions, []);
  const [record] = createWorkflowStore(projectDir).readCompletedOperations('coordinator-v2.prepare.');
  assert.deepEqual(record.output.extractionSlices, [{clauseIds: [data.clauseId],
    resultHash: canonicalHash(prepared.receipt.analysis), gapIds: []}]);
  const sourceBundle = buildConversationSourceBundle({projectId: options.projectId, requestId: options.requestId,
    userMessages: [{id: 'source.user.1', text: data.text}], userMaterials: [], knowledge: [], profile: null});
  const recreated = createRequirementsWorkflow(options);
  const result = await recreated.draft({text: data.text, sourceBundle});
  assert.equal(result.ok, true, JSON.stringify(result.blockers));
  assert.equal(seen.specialist.filter(role => role === 'extractor').length, 1);
  assert.equal(seen.coordinator[1].messages.some(message => message.role === 'tool'), false);
  assert.equal(state(seen.coordinator[1].messages).obligationLedger[0].obligationId, 'obligation.case');
});

test('a scoped coordinator draft applies only its writable behavior update through the dispatcher', async t => {
  const data = fixture();
  const initial = assembleModelingFlatDraft({declarations: data.collectionDeclarations, units: [data.collectionUnit]}).draft;
  initial.invariants = [];
  initial.scenarios = [{...initial.scenarios[0], steps: initial.scenarios[0].steps.slice(0, 2)}];
  const beforeSpace = compileDraft(initial).space;
  const changed = 'Rename the Register case operation to Save case.';
  const register = data.register.actions[0], close = beforeSpace.base.model.actions[1];
  const scope = {workset: {target: {id: register.id, kind: 'action'}, writable: [{objectKind: 'action', objectId: register.id}]}};
  const declarations = structuredClone(data.declarations);
  delete declarations.draft.inputText;
  delete declarations.draft.sources;
  delete declarations.draft.clauses;
  declarations.units = [{...declarations.units[0], clauseIds: []}];
  declarations.propertyUnits = [{...declarations.propertyUnits[0], scenarioIds: [initial.scenarios[0].id], clauseIds: []}];
  const declarationsHash = canonicalHash(declarations);
  const scoped = {...data, declarations, broken: null, register: {...data.register, declarationsHash,
    actions: [{...register, name: 'Save case'}]}, property: {...data.property, declarationsHash, scenarios: initial.scenarios}};
  const stages = [['extract_obligations', messages => ({clauseIds: state(messages).clauseDirectory.map(item => item.clauseId)})],
    ['design_domain_schema'], ['model_behavior_units', {units: [{unitId: 'unit.register'}]}],
    ['synthesize_properties', {unitId: 'unit.scenarios'}], ['run_formal_verifier'], ['audit_semantic_grounding'], ['submit_verified_candidate']];
  const {workflow, seen, projectDir} = setup(t, {stages, fixtureData: scoped});
  const result = await workflow.draft({text: changed, beforeSpace, scope});
  const failedTurns = result.ok ? [] : result.workflow.trace.turnHashes.map(hash => createWorkflowStore(projectDir).readContent(hash));
  assert.equal(result.ok, true, JSON.stringify({blockers: result.blockers, failedTurns}, null, 2));
  assert.deepEqual(result.space.base.model.actions.map(item => item.name), ['Save case', close.name]);
  assert.equal(canonicalHash(result.space.base.model.actions[1]), canonicalHash(close));
  assert.equal(canonicalHash(result.space.trajectories), canonicalHash(beforeSpace.trajectories));
  assert.deepEqual(seen.specialist, ['extractor', 'schema', 'unit.register', 'properties', 'audit']);
});


test('An applicable practice reaches the full schema assignment without a search call or a new business obligation',async t=>{
  const {practiceEntries}=await import('../server/knowledge/practices.mjs');
  const fixtureData=fixture(),stages=fullStages(fixtureData);
  stages.push(stages.splice(-3)); // Same final batch as the 15-call baseline.
  const {workflow,seen}=setup(t,{stages,fixtureData});
  const knowledgeEntries=practiceEntries('Register a case');
  const result=await workflow.draft({text:fixtureData.text,knowledgeEntries});
  assert.equal(result.ok,true,JSON.stringify(result.blockers));
  assert.deepEqual(seen.schemaPacket.knowledge.records.map(record=>record.text),knowledgeEntries.map(entry=>entry.text));
  assert.equal(seen.schemaPacket.knowledge.provenance[0].adopted,false);
  assert.ok(seen.schemaPacket.evidence.sources.every(source=>!source.text.includes('Default only')));
  assert.equal(workflow.snapshot().calls,15);
});


test('A selected template excerpt stays outside user evidence and remains available in the schema prompt',async t=>{
  const {createSpaceKnowledgeMaintenance}=await import('../server/requirements/space/knowledge-maintenance.mjs');
  const {bindKnowledgeSelectionMaterials}=await import('../server/requirements/space/hci/knowledge-selection-material.mjs');
  const fixtureData=fixture(),stages=fullStages(fixtureData);
  stages.push(stages.splice(-3));
  const {workflow,seen,projectDir}=setup(t,{stages,fixtureData});
  const {sourceDetail}=createSpaceKnowledgeMaintenance({dataRoot:projectDir});
  const asset=sourceDetail('inventory_management').existingSource;
  const clause=asset.clauses.at(-1);
  const [reference]=await bindKnowledgeSelectionMaterials([{id:'ref.user.1',name:'reference.md',text:clause.text,knowledgeSelection:{
    schema:'aisep-template-selection/1',sourceId:asset.id,snapshot:{id:asset.id,version:'registered',hash:asset.sourceHash},excerptIds:[clause.id]}}],{sourceDetail});
  const sourceBundle=buildConversationSourceBundle({projectId:'project.test',requestId:'request.test',userMessages:[{id:'source.user.1',text:fixtureData.text}],userMaterials:[reference]});
  const result=await workflow.draft({text:fixtureData.text,sourceBundle});
  assert.equal(result.ok,true,JSON.stringify(result.blockers));
  assert.deepEqual(seen.schemaPacket.knowledge.records.map(r=>r.text),[clause.text]);
  assert.equal(seen.schemaPacket.knowledge.provenance[0].adopted,false);
  assert.ok(seen.schemaPacket.evidence.sources.every(s=>s.text!==clause.text));
});
