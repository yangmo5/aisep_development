import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { beginKernelRun, readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { EDGE_TYPES, createCoordLedger } from '../gen/coord-ledger.mjs';
import { tempFile } from './database.mjs';

test('coord-ledger records dynamic orchestration metadata without hardcoded SDLC phase mapping', () => {
  // 'guard' edge type was added alongside artifact/gate/ambiguity/replan/dependency
  assert.deepEqual(EDGE_TYPES, ['artifact', 'gate', 'guard', 'ambiguity', 'replan', 'dependency']);

  const ledger = createCoordLedger();
  const a = ledger.record({
    lane: 'lane-4-structural',
    agent: 'coordinator',
    kind: 'route',
    strategyDecision: {
      shape: 'plan-gate',
      activeStrategies: ['plan', 'boost'],
      reasons: ['已有 5 条存量记录且涉及多角色或结构性规则变更，启用方案确认闸门'],
    },
    edgeType: 'gate',
    reusedArtifacts: ['contract', 'data'],
    summary: 'Route with plan gate',
  });
  const b = ledger.record({
    lane: 'lane-4-structural',
    agent: 'contract-author',
    kind: 'peer-fix',
    summary: 'Patch rule after counterexample',
  });
  const c = ledger.begin({
    lane: 'lane-4-structural',
    agent: 'expectation-verifier',
    kind: 'verify',
    edgeType: 'dependency',
    summary: 'Verifying contract',
  });
  const cDone = c.finish({
    status: 'completed',
    tokens: 120,
    reusedArtifacts: ['schema'],
    summary: 'Verified',
  });

  assert.deepEqual([a.seq, b.seq, cDone.seq], [1, 2, 3]);
  assert.equal(Object.hasOwn(a, 'sdlcPhase'), false);
  assert.deepEqual(a.strategyDecision, {
    shape: 'plan-gate',
    activeStrategies: ['plan', 'boost'],
    reasons: ['已有 5 条存量记录且涉及多角色或结构性规则变更，启用方案确认闸门'],
  });
  assert.equal(a.edgeType, 'gate');
  assert.equal(a.replanInserted, false);
  assert.deepEqual(a.reusedArtifacts, ['contract', 'data']);
  assert.equal(b.edgeType, 'replan');
  assert.equal(b.replanInserted, true);
  assert.equal(cDone.edgeType, 'dependency');
  assert.equal(cDone.tokens, 120);
  assert.deepEqual(cDone.reusedArtifacts, ['schema']);
});

test('kernel-orchestration derives compiledWorkflow shapes and coordinatorSummary without fixed 5-stage slots', t => {
  const dir = dirname(tempFile(t));

  // QA lane: direct 1-node run with reused artifacts (legacy reused rows omitted from steps)
  const qa = beginKernelRun(dir, { requestId: 'qa-1', kind: 'turn', mode: 'simulated', lane: 'lane-0-qa', baseRevision: 2 });
  qa.api.decide({ route: 'direct', method: 'explore', reason: 'DIRECT_RESULT', source: 'model' });
  qa.api.ledger({
    seq: 1, lane: 'lane-0-qa', agent: 'coordinator', kind: 'answer', status: 'completed',
    reusedArtifacts: ['contract.json', 'ui/index.html'], durationMs: 250, tokens: 100, summary: 'Answered read-only query',
  });
  // Legacy reused placeholder should populate reusedArtifacts, NOT pad steps
  qa.api.ledger({ seq: 2, lane: 'lane-0-qa', agent: 'expectation-verifier', kind: 'verify', status: 'reused', summary: 'Reused verification' });
  qa.finish('completed');

  // Presentation lane: single-hop 2-node run
  const style = beginKernelRun(dir, { requestId: 'style-1', kind: 'turn', mode: 'simulated', lane: 'lane-1-presentation', baseRevision: 2 });
  style.api.decide({ route: 'delegate', method: 'explore', reason: 'VIEW_DELEGATED', source: 'model' });
  style.api.ledger({ seq: 1, lane: 'lane-1-presentation', agent: 'ui-builder', kind: 'ui', status: 'completed', durationMs: 800, tokens: 400, summary: 'Polished styles' });
  style.api.ledger({ seq: 2, lane: 'lane-1-presentation', agent: 'visual-critic', kind: 'verify', status: 'completed', refs: [1], durationMs: 120, summary: 'Checked layout' });
  style.finish('completed');

  // Clarify lane: 2-step clarify-gate pause
  const clarify = beginKernelRun(dir, { requestId: 'clarify-1', kind: 'turn', mode: 'simulated', lane: 'lane-2-clarify' });
  clarify.api.decide({ route: 'clarify', method: 'explore', reason: 'OPEN_DECISION', source: 'model' });
  clarify.api.ledger({
    seq: 1, lane: 'lane-2-clarify', agent: 'product-analyst', kind: 'analysis', status: 'completed',
    strategyDecision: { shape: 'clarify-gate', activeStrategies: ['grill-me'], reasons: ['原话宽泛，需先澄清关键边界'] },
    summary: 'Detected open decision',
  });
  clarify.api.ledger({ seq: 2, lane: 'lane-2-clarify', agent: 'product-analyst', kind: 'clarify', status: 'clarifying', refs: [1], edgeType: 'ambiguity', summary: 'Waiting for user choice' });
  clarify.finish('waiting');

  // Escalated structural run with counterexample healed by replanned peer-fix
  const v5 = beginKernelRun(dir, { requestId: 'struct-1', kind: 'turn', mode: 'simulated', lane: 'lane-3-local-rule' });
  v5.api.decide({ route: 'graph', method: 'contract', reason: 'PARALLEL_CHECK', source: 'model' });
  v5.api.ledger({ seq: 1, lane: 'lane-3-local-rule', agent: 'coordinator', kind: 'route', status: 'completed', durationMs: 50, summary: 'Try local rule' });
  v5.api.ledger({ seq: 2, lane: 'lane-4-structural', escalatedFrom: 'lane-3-local-rule', agent: 'coordinator', kind: 'escalation', status: 'escalated', refs: [1], edgeType: 'replan', replanInserted: true, durationMs: 20, summary: 'Escalate to structural' });
  v5.api.ledger({ seq: 3, lane: 'lane-4-structural', agent: 'contract-author', kind: 'draft', status: 'completed', refs: [2], durationMs: 300, tokens: 900, summary: 'Draft contract' });
  v5.api.ledger({ seq: 4, lane: 'lane-4-structural', agent: 'expectation-verifier', kind: 'counterexample', status: 'failed', refs: [3], durationMs: 200, summary: 'Missing author readback' });
  v5.api.ledger({ seq: 5, lane: 'lane-4-structural', agent: 'contract-author', kind: 'peer-fix', status: 'completed', refs: [4], edgeType: 'replan', replanInserted: true, durationMs: 250, tokens: 500, summary: 'Added author query' });
  v5.api.ledger({ seq: 6, lane: 'lane-4-structural', agent: 'expectation-verifier', kind: 'verify', status: 'completed', refs: [5], durationMs: 150, summary: 'Re-verified OK' });
  v5.api.ledger({ seq: 7, lane: 'lane-4-structural', agent: 'ui-builder', kind: 'ui', status: 'completed', refs: [5], durationMs: 400, tokens: 700, summary: 'Built UI' });
  v5.finish('completed');

  const runs = readKernelRuns(dir);
  const byReq = Object.fromEntries(runs.map(r => [r.requestId, r]));

  assert.equal(byReq['qa-1'].sdlcPhases, undefined);
  assert.equal(byReq['qa-1'].compiledWorkflow.shape, 'direct');
  assert.equal(byReq['qa-1'].compiledWorkflow.steps.length, 1);
  assert.deepEqual(byReq['qa-1'].compiledWorkflow.reusedArtifacts, ['contract.json', 'ui/index.html', 'tests/expectations.json']);

  assert.equal(byReq['style-1'].compiledWorkflow.shape, 'single-hop');
  assert.equal(byReq['style-1'].compiledWorkflow.steps.length, 2);
  assert.deepEqual(byReq['style-1'].compiledWorkflow.reusedArtifacts, ['contract.json', 'tests/expectations.json']);

  assert.equal(byReq['clarify-1'].compiledWorkflow.shape, 'clarify-gate');
  assert.deepEqual(byReq['clarify-1'].compiledWorkflow.activeStrategies, ['grill-me']);
  assert.equal(byReq['clarify-1'].compiledWorkflow.steps.length, 2);
  assert.equal(byReq['clarify-1'].compiledWorkflow.steps[1].edgeType, 'ambiguity');

  const s5 = byReq['struct-1'];
  assert.equal(s5.coordinatorSummary.shape, 'dynamic-dag');
  assert.equal(s5.coordinatorSummary.lane, 'lane-4-structural');
  assert.equal(s5.coordinatorSummary.escalatedFrom, 'lane-3-local-rule');
  assert.equal(s5.coordinatorSummary.counterexamples, 1);
  assert.equal(s5.coordinatorSummary.replanCount, 2);
  assert.equal(s5.coordinatorSummary.totalSteps, 7);
  assert.equal(s5.compiledWorkflow.steps.length, 7);
  assert.deepEqual(s5.compiledWorkflow.replans.map(r => r.seq), [2, 5]);
  // Verify parallel fan-out: both step 6 (verify) and step 7 (ui) depend on step 5 (peer-fix)
  assert.deepEqual(s5.compiledWorkflow.steps[5].dependsOn, ['step-5']);
  assert.deepEqual(s5.compiledWorkflow.steps[6].dependsOn, ['step-5']);
});
