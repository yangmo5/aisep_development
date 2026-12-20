import assert from 'node:assert/strict';
import test from 'node:test';
import {startServer} from '../server/index.mjs';
import {buildReplayState} from '../ui/space/orchestration-model.js';
import {ModelRequestError} from '../server/model.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {readPrototypeComparison} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createSpaceRecord, mutateSpaceRecord, readSpaceRecord, readSpaceSnapshot} from '../server/requirements/space/space-store.mjs';
import {createTempDir, removeTempDir, httpJson} from './helpers.mjs';
import {libraryConversationDraft} from './fixtures/space/library-conversation-draft.mjs';
import {withLibraryTrajectoryExpectations} from './helpers/library-trajectory-expectations.mjs';

const actionId = 'action.book.borrow';
const feedback = 'Add a Librarian role.\nLet librarians also borrow books using the existing limits.';
const attachmentLimit = 'Borrow books using the same existing copy limits.';
const selection = {provider: 'test', model: 'script', reasoningEffort: 'off'};
const call = (name, args) => ({content: '', toolCalls: [{id: name, name, arguments: JSON.stringify(args)}]});
const reply = value => ({content: JSON.stringify(value), toolCalls: []});
const clauseId = clause => `clause.${clause.sourceId}.${clause.start}.${clause.end}`;

async function fixture(t, {denyAudit = false, outOfScope = false, contextPressure = false, malformedPlans = 0, malformedComponents = 0, auditRepair = false, rejectRepair = false, readOnlyAudit = false, transientFailures = 0, elapsedDuringPlanMs = 0} = {}) {
  const dataRoot = createTempDir('requirements-workflow-v3-structural-');
  let roleId, failure;
  const stages = [];
  const auditPackets = [];
  const actionRequests = [];
  const contextTurns = [];
  let simulatedElapsed = 0;
  if (elapsedDuringPlanMs) {
    const realNow = Date.now;
    t.mock.method(Date, 'now', () => realNow() + simulatedElapsed);
  }
  const modelClient = {defaultSelection: selection, async chat(messages, tools = [], modelOptions = {}) {
    try {
      const packet = JSON.parse((tools.length ? messages[1] : messages.at(-1)).content);
      if (packet.stage === 'structural-context') {
        assert.equal(contextPressure, true);
        const {notes, archived, compactableNoteIds} = packet.orchestration;
        const turn = contextTurns.length;
        assert.deepEqual(tools.map(tool => tool.function.name).sort(), turn < 2 ? ['compact_context', 'restore_context'] : []);
        contextTurns.push(packet.orchestration);
        if (turn === 0) {
          assert.notEqual(packet.draftContext.pressureLevel, 'normal');
          assert.equal(compactableNoteIds.length, 1);
          return call('compact_context', {ids: compactableNoteIds, summary: 'Add librarian borrowing with existing limits.',
            anchors: {retainedIds: [roleId, actionId]}});
        }
        const [planNoteId] = contextTurns[0].compactableNoteIds;
        if (turn === 1) {
          assert.ok(archived.some(note => note.id === planNoteId));
          return call('restore_context', {ids: [planNoteId]});
        }
        const restored = notes.find(note => note.id === planNoteId);
        assert.equal(restored.restoredNativeOriginal, true);
        assert.deepEqual(restored.nativeResult.plan.components.map(component => component.objectId).sort(), [roleId, actionId].sort());
        assert.equal(restored.nativeResult.bindingHash, packet.bindingHash);
        return {content: 'Ready to draft the scoped components.', toolCalls: []};
      }
      if (tools.length) {
        const clauses = packet.clauseDirectory;
        const pending = clauses.filter(clause => clause.extractionStatus === 'unparsed');
        return pending.length ? call('extract_obligations', {clauseIds: pending.map(clause => clause.clauseId ?? clause.id)})
          : call('emit_clarification', {gapIds: []});
      }
      if (packet.verification) {
        stages.push('audit');
        auditPackets.push(packet);
        if (auditRepair && (rejectRepair || packet.executableSpec.actions.some(action => action.id === actionId && action.name === 'Borrow without a copy limit'))) {
          return reply({ok: false, findings: [{code: 'BORROWING_LIMIT_MISMATCH',
            message: 'The action name removes the existing copy limit required by the feedback.', objectIds: [actionId],
            sourceQuote: 'Let librarians also borrow books using the existing limits.', repairScope: 'unit'}], suggestions: []});
        }
        return reply({ok: !denyAudit, findings: denyAudit ? [{code: 'MISSING_ROLE_POLICY', message: 'The candidate omits librarian authorization.',
          objectIds: readOnlyAudit ? [actionId, 'action.book.return'] : [actionId],
          sourceQuote: 'Let librarians also borrow books using the existing limits.', ...(readOnlyAudit ? {repairScope: 'unit'} : {})}] : [], suggestions: []});
      }
      if (packet.stage === 'plan') {
        stages.push('plan');
        if (elapsedDuringPlanMs) {
          assert.equal(modelOptions.provider, 'deepseek-official');
          assert.equal(modelOptions.reasoningEffort, 'high');
          simulatedElapsed = elapsedDuringPlanMs;
        }
        if (malformedPlans > 0) {
          malformedPlans--;
          return {content: '{"route": ]}', toolCalls: []};
        }
        roleId = packet.newObjectPrefix + 'role.librarian';
        const provenance = {origin: 'ai-decided', basisType: 'engineering-choice', rationale: 'Implement the requested librarian borrowing permissions.', clauseIndexes: [0, 1]};
        return reply({route: 'structural-plan', bindingHash: packet.bindingHash,
          targets: [{kind: 'action', id: actionId, disposition: 'change', rationale: 'Allow the Librarian role to borrow books.'}],
          components: [{id: 'change.role', kind: 'role', objectId: roleId, intent: 'Add the Librarian role.', provenance},
            {id: 'change.borrow', kind: 'action', objectId: outOfScope ? 'action.book.return' : actionId,
              intent: 'Allow librarians to borrow books under the existing limits.', provenance}]});
      }
      if (packet.stage === 'components') {
        stages.push('components');
        if (packet.components.some(component => component.kind === 'action')) {
          actionRequests.push(messages);
          if (transientFailures > 0) {
            transientFailures--;
            throw new ModelRequestError('The provider returned no model response.', {code: 'bad-response', status: 200, retryable: true});
          }
        }
        return reply({bindingHash: packet.bindingHash, components: packet.components.map(component => {
          const current = packet.workset.objects.find(item => item.id === actionId).ast;
          const repair = packet.diagnostics?.find(issue => issue.code === 'BORROWING_LIMIT_MISMATCH');
          if (repair) {
            assert.deepEqual(repair.objectIds, [actionId]);
            assert.equal(packet.draftedComponents.find(item => item.objectId === actionId).ast.name, 'Borrow without a copy limit');
            assert.deepEqual(packet.components.map(item => item.objectId), [actionId]);
          }
          const value = component.kind === 'role' ? {id: roleId, name: 'Librarian', sourceRefs: []}
            : {...current, ...(auditRepair && !repair ? {name: 'Borrow without a copy limit'} : {}), allowedRoles: [...current.allowedRoles, roleId]};
          const malformed = component.kind === 'action' && malformedComponents > 0;
          if (malformed) malformedComponents--;
          return {id: malformed ? value.id : component.id, value};
        })});
      }
      if (packet.stage === 'interpretations') {
        stages.push('interpretations');
        return reply({bindingHash: packet.bindingHash, interpretations: packet.sourceClauses.map(clause => ({
          sourceIndex: clause.sourceIndex, text: clause.text, kind: 'behavior', objectRefs: [roleId, actionId]}))});
      }
      if (packet.evidence?.clauses) {
        const limitClause = packet.evidence.clauses.find(clause => clause.text === attachmentLimit);
        const obligations = limitClause ? [{id: 'obligation.same-copy-limits', kind: 'behavior', actors: [],
          summary: attachmentLimit, constraint: attachmentLimit, clauseIds: [clauseId(limitClause)], sourceQuote: attachmentLimit}] : [];
        return reply({obligations, gaps: [], knowledgeQuestions: [], decisions: [],
          clauseStatuses: packet.evidence.clauses.map(clause => ({clauseId: clauseId(clause), status: clause === limitClause ? 'covered' : 'irrelevant'}))});
      }
      throw new Error('Unexpected model packet: ' + Object.keys(packet).join(', '));
    } catch (error) {
      failure ??= error;
      throw error;
    }
  }};
  const app = await startServer({dataRoot, env: {}, loadEnv: false, enableTitleGeneration: false,
    canonicalNarrative: true, modelClient, requirementsWorkflow: {mode: 'workflow-v3', limits: {maxCalls: 40},
      ...(contextPressure ? {orchestrationLimits: {softContextChars: 5_000, hardContextChars: 24_000}} : {})}});
  t.after(async () => {try {await app.close();} finally {removeTempDir(dataRoot);}});
  const created = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: 'Structural Library Feedback'}});
  assert.equal(created.status, 200, created.text);
  const projectId = created.json.project.id;
  const projectDir = app.store.projectDir(projectId);
  const draft = withLibraryTrajectoryExpectations(libraryConversationDraft());
  const source = ['Readers can borrow and return books.', 'The limit is 3 copies and enforcement is undecided.'];
  draft.inputText = source.join('\n');
  draft.sources = [{id: 'source.user.1', kind: 'user_stated', text: draft.inputText}];
  draft.clauses = draft.clauseKinds.map((clause, index) => ({text: source[index], ...clause}));
  delete draft.clauseKinds;
  const compiled = compileDraft(draft);
  assert.ok(compiled.space, JSON.stringify(compiled.diagnostics));
  createSpaceRecord(projectDir, compiled.space);
  const {space} = mutateSpaceRecord(projectDir, {expectedRevision: 1}, () => {});
  const baseline = workingIdentity(space);
  assert.equal(baseline.revision, 2);
  const base = `/api/projects/${projectId}/requirement-space/conversation`;
  const post = body => httpJson(app.baseUrl, base, {method: 'POST', body});
  return {projectDir, baseline, post, stages, auditPackets, contextTurns, actionRequests, roleId: () => roleId, error: text => failure?.stack ?? text,
    current: () => workingIdentity(readSpaceRecord(projectDir).space),
    conversation: () => httpJson(app.baseUrl, base),
    trace: requestId => httpJson(app.baseUrl, `${base}/${requestId}/orchestration`),
    propose: (materials = []) => post({requestId: 'feedback.add-librarian', intent: 'feedback', text: feedback, materials, reference: {
      projectId, objectKind: 'action', objectId: actionId, workingRevision: baseline.revision, workingHash: baseline.hash}})};
}

test('workflow-v3 structural feedback can compact and restore its validated plan under pressure', async t => {
  const f = await fixture(t, {contextPressure: true});
  const response = await f.propose();
  assert.equal(response.status, 200, f.error(response.text));
  assert.equal(response.json.turn.status, 'candidate', f.error(response.text));
  assert.deepEqual(f.stages, ['plan', 'components', 'components', 'interpretations', 'audit']);
  assert.equal(f.contextTurns.length, 3, 'Compaction and restoration must each have a model follow-up.');
  assert.deepEqual(f.current(), f.baseline);
  const trace = await f.trace(response.json.turn.requestId);
  assert.equal(trace.status, 200, trace.text);
  const {events, noteContents} = trace.json.runs.find(run => run.stage === 'draft');
  const planNote = events.find(event => event.type === 'context.note_added' && event.nativeTool === 'structural_plan');
  const compacted = events.find(event => event.type === 'context.compacted' && event.trigger === 'model');
  const restored = events.find(event => event.type === 'context.restored');
  assert.ok(planNote && compacted && restored, 'The draft trace must retain the native plan and both context operations.');
  assert.deepEqual(compacted.ids, [planNote.noteId]);
  assert.deepEqual(restored.ids, [planNote.noteId]);
  assert.ok(compacted.afterChars < compacted.beforeChars);
  const replay = buildReplayState(events, events.length, {noteContents});
  const actor = replay.tree.agents.get(compacted.agentId);
  const archivedPlan = actor.compactions[0].beforeNotes[0].text;
  assert.deepEqual(JSON.parse(archivedPlan).plan.components.map(component => component.objectId).sort(), [actionId, f.roleId()].sort());
  assert.equal(actor.compactions[0].summary, compacted.summary);
  assert.deepEqual(actor.compactions[0].anchors, compacted.anchors);
  assert.equal(actor.restorations[0].restoredNotes[0].text, archivedPlan);
  const verification = events.find(event => event.type === 'tool.finished' && event.tool === 'run_formal_verifier' && event.ok);
  assert.ok(events.indexOf(compacted) < events.indexOf(restored) && events.indexOf(restored) < events.indexOf(verification));
  assert.equal(response.json.turn.workflowReview.ok, true);
});

for (const failures of [1, 2]) {
  test(`workflow-v3 retries a transient structural action request once (${failures} provider failures)`, async t => {
    const f = await fixture(t, {transientFailures: failures});
    const response = await f.propose();
    assert.equal(response.status, 200, response.text);
    const turn = response.json.turn;
    assert.equal(turn.status, failures === 1 ? 'candidate' : 'blocked', response.text);
    assert.equal(f.actionRequests.length, 2);
    assert.deepEqual(f.actionRequests[0], f.actionRequests[1]);
    assert.equal(f.stages.filter(stage => stage === 'plan').length, 1);
    assert.equal(f.auditPackets.length, failures === 1 ? 1 : 0);
    if (failures === 1) assert.equal(turn.workflowReview.ok, true);
    else assert.equal(turn.result.code, 'WORKFLOW_MODEL_REQUEST_FAILED');
    assert.deepEqual(f.current(), f.baseline);
  });
}

for (const [elapsedDuringPlanMs, expectedStatus] of [[610_000, 'candidate'], [910_000, 'blocked']]) {
  test(`workflow-v3 structural feedback respects the shared deadline after ${elapsedDuringPlanMs} ms`, async t => {
    const f = await fixture(t, {elapsedDuringPlanMs});
    const response = await f.propose();
    assert.equal(response.status, 200, f.error(response.text));
    const {turn} = response.json;
    assert.equal(turn.status, expectedStatus, f.error(response.text));
    if (expectedStatus === 'candidate') assert.equal(turn.workflowReview.ok, true);
    else {
      assert.match(turn.result.code, /^(MODEL_TIMEOUT|WORKFLOW_DEADLINE_EXCEEDED)$/u);
      assert.deepEqual(f.stages, ['plan']);
    }
    assert.deepEqual(f.current(), f.baseline);
  });
}

test('workflow-v3 supplies the candidate native feedback source ID to its independent auditor', async t => {
  const f = await fixture(t);
  const response = await f.propose();
  const turn = response.json.turn;
  assert.equal(turn.status, 'candidate', f.error(response.text));
  const comparison = readPrototypeComparison(f.projectDir, turn.requestId);
  const nativeSource = comparison.new.sources.find(source => source.id.startsWith('source.evolution.'));
  assert.equal(nativeSource.text, feedback);
  const [audit] = f.auditPackets;
  const exactAction = audit.executableSpec.actions.find(action => action.id === actionId);
  assert.ok(exactAction.sourceRefs.includes(nativeSource.id));
  assert.deepEqual(audit.evidence.sources.find(source => source.id === nativeSource.id),
    {id: nativeSource.id, kind: 'feedback', text: feedback});
  assert.equal(audit.evidence.clauses.filter(clause => clause.sourceId === nativeSource.id).length, 0);
  assert.deepEqual(f.current(), f.baseline);
});

test('workflow-v3 admits only the matched clauses of a feedback attachment', async t => {
  const f = await fixture(t);
  const unrelated = 'The planetary observation calendar covers summer.';
  const attachment = {name: 'notes.md', text: `${attachmentLimit}\n${unrelated}`};
  const response = await f.propose([attachment]);
  assert.equal(response.status, 200, f.error(response.text));
  const {turn} = response.json;
  assert.equal(turn.status, 'candidate', f.error(response.text));
  assert.equal(turn.materials[0].text, attachment.text);
  const {new: preview} = readPrototypeComparison(f.projectDir, turn.requestId);
  const source = preview.sources.find(item => item.id.startsWith('source.evolution.'));
  assert.equal(source.text, `${feedback}\n${attachmentLimit}`);
  const [audit] = f.auditPackets;
  const evidence = audit.evidence.sources;
  assert.deepEqual(evidence.find(item => item.id === source.id), {id: source.id, kind: 'feedback', text: source.text});
  assert.ok(evidence.every(item => !item.text.includes(unrelated)));
  assert.deepEqual(audit.obligations.map(({id, sourceQuote}) => ({id, sourceQuote})),
    [{id: 'obligation.same-copy-limits', sourceQuote: attachmentLimit}]);
  assert.deepEqual(f.current(), f.baseline);
});

for (const scenario of ['adopt', 'stale', 'audit rejection', 'read-only audit rejection', 'scope rejection']) {
  test(`workflow-v3 structural feedback preserves the frozen working version during ${scenario}`, async t => {
    const f = await fixture(t, {denyAudit: scenario.includes('audit'), readOnlyAudit: scenario === 'read-only audit rejection',
      outOfScope: scenario === 'scope rejection'});
    const response = await f.propose();
    assert.equal(response.status, 200, f.error(response.text));
    const turn = response.json.turn;
    assert.deepEqual(f.current(), f.baseline);
    const comparison = readPrototypeComparison(f.projectDir, turn.requestId);
    if (scenario.endsWith('rejection')) {
      assert.equal(turn.status, 'blocked', f.error(response.text));
      assert.equal(comparison, null);
      if (scenario.includes('audit')) {
        assert.equal(turn.result.code, 'WORKFLOW_REVIEW_REJECTED', response.text);
        assert.deepEqual(f.stages, ['plan', 'components', 'components', 'interpretations', 'audit']);
      } else {
        assert.ok(f.stages.includes('plan'), f.error(response.text));
        assert.equal(f.stages.includes('audit'), false);
      }
      return;
    }
    assert.equal(turn.status, 'candidate', f.error(response.text));
    assert.deepEqual(f.stages, ['plan', 'components', 'components', 'interpretations', 'audit']);
    assert.equal(turn.workflowReview.ok, true);
    assert.equal(turn.workflowReview.approvalGranted, false);
    assert.equal(turn.result.proposal.operation, 'structural-evolution');
    assert.deepEqual(workingIdentity(comparison.old), f.baseline);
    assert.ok(comparison.new.base.model.roles.some(role => role.id === f.roleId()));
    const trace = await f.trace(turn.requestId);
    assert.equal(trace.status, 200, trace.text);
    const build = trace.json.runs.find(run => run.stage === 'draft');
    assert.equal(build.status, 'verified');
    assert.equal(build.events[0].role, 'aisep.coordinator');
    assert.ok(build.events.some(event => event.type === 'model.started' && event.role === 'domain.unit'));
    assert.ok(build.events.some(event => event.type === 'tool.finished' && event.tool === 'run_formal_verifier' && event.ok));
    if (scenario === 'stale') mutateSpaceRecord(f.projectDir, {expectedRevision: 2}, () => {});
    const adoption = await f.post({requestId: 'adopt.add-librarian', intent: 'adopt', text: 'Apply these changes.',
      candidateId: turn.requestId, reviewedChanges: turn.result.changes.map(change => change.id)});
    if (scenario === 'stale') {
      assert.ok(adoption.json.error === 'EVOLUTION_WORK_STALE' || adoption.json.turn?.result.code === 'EVOLUTION_WORK_STALE', adoption.text);
      assert.ok(!readSpaceRecord(f.projectDir).space.base.model.roles.some(role => role.id === f.roleId()));
    } else {
      assert.equal(adoption.json.turn?.status, 'adopted', adoption.text);
      assert.equal(f.current().revision, 3);
      assert.ok(readSpaceRecord(f.projectDir).space.base.model.roles.some(role => role.id === f.roleId()));
    }
    assert.deepEqual(workingIdentity(readSpaceSnapshot(f.projectDir, 2).space), f.baseline);
  });
}

for (const [failure, faults] of [['syntax', {malformedPlans: 3}], ['component envelope', {malformedComponents: 3}]]) {
  test(`workflow-v3 retries a saved structural ${failure} failure against the same working version`, async t => {
    const f = await fixture(t, faults);
    const first = await f.propose();
    const blocked = first.json.turn;
    assert.equal(blocked.status, 'blocked', f.error(first.text));
    assert.equal(blocked.result.code, 'EVOLUTION_MODEL_PROPOSAL_INVALID');
    assert.equal(blocked.result.retryable, true);
    const retained = (await f.conversation()).json.turns.find(turn => turn.requestId === blocked.requestId);
    assert.equal(retained.result.retryable, true);
    assert.deepEqual(f.current(), f.baseline);
    const retried = await f.post({requestId: blocked.requestId, retry: true});
    const candidate = retried.json.turn;
    assert.equal(candidate.status, 'candidate', f.error(retried.text));
    assert.equal(candidate.retryCount, 1);
    assert.equal(candidate.retryHistory[0].result.code, 'EVOLUTION_MODEL_PROPOSAL_INVALID');
    assert.equal(candidate.workflowReview.ok, true);
    assert.deepEqual(f.current(), f.baseline);
    const trajectory = await f.trace(blocked.requestId);
    assert.deepEqual(trajectory.json.runs.filter(run => run.stage === 'draft').map(run => [run.attempt, run.status]),
      [[0, 'failed'], [1, 'verified']]);
  });
}

test('workflow-v3 repairs an independently rejected component before sealing or offering adoption', async t => {
  const f = await fixture(t, {auditRepair: true, contextPressure: true});
  const response = await f.propose();
  const turn = response.json.turn;
  assert.equal(turn.status, 'candidate', f.error(response.text));
  assert.deepEqual(f.stages, ['plan', 'components', 'components', 'interpretations', 'audit', 'components', 'audit']);
  assert.deepEqual(f.current(), f.baseline);
  const comparison = readPrototypeComparison(f.projectDir, turn.requestId);
  assert.notEqual(comparison.new.base.model.actions.find(action => action.id === actionId).name, 'Borrow without a copy limit');
  assert.ok(turn.workflowReview.ok);
  const trajectory = await f.trace(turn.requestId);
  assert.deepEqual(trajectory.json.runs.filter(run => run.stage === 'review').map(run => [run.attempt, run.status]),
    [[0, 'failed'], [1, 'verified']]);
  const applied = await f.post({requestId: 'adopt.audited-repair', intent: 'adopt', text: 'Apply these changes.',
    candidateId: turn.requestId, reviewedChanges: turn.result.changes.map(change => change.id)});
  assert.equal(applied.json.turn?.status, 'adopted', applied.text);
  assert.equal(f.current().revision, 3);
});

test('a second unit-level semantic rejection leaves the current working version untouched', async t => {
  const f = await fixture(t, {auditRepair: true, rejectRepair: true});
  const response = await f.propose();
  assert.equal(response.status, 200, f.error(response.text));
  const {turn} = response.json;
  assert.equal(turn.status, 'blocked');
  assert.equal(turn.result.code, 'WORKFLOW_REVIEW_REJECTED');
  assert.equal(f.auditPackets.length, 2);
  assert.equal(f.actionRequests.length, 2);
  assert.deepEqual(f.current(), f.baseline);
  const trace = await f.trace(turn.requestId);
  const {events} = trace.json.runs.find(run => run.stage === 'draft');
  assert.equal(events.filter(event => event.type === 'tool.finished' && event.tool === 'run_formal_verifier' && event.ok).length, 2);
});
