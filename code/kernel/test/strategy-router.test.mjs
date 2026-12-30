import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { createCoordLedger } from '../gen/coord-ledger.mjs';
import { generateCandidate, generateTurn } from '../gen/pipeline.mjs';
import { assessTurnStrategy, normalizePlanProposal } from '../gen/thinking-mode.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

function makeMultiRoleContract() {
  const spec = example();
  spec.roles = ['member', 'reviewer'];
  spec.sources = [{ id: 'request', text: 'Members create entries; reviewers inspect entries.' }];
  spec.queries[0].fields = ['_id', 'qty'];
  spec.scenarios = [{
    id: 'basic',
    sources: ['request'],
    steps: [
      { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
      { actor: alice, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } },
    ],
  }];
  return spec;
}

test('assessTurnStrategy: direct QA, single-hop style, and no false triggers from slash prefixes', () => {
  const prev = { contract: makeMultiRoleContract() };

  const qa = assessTurnStrategy({
    text: '请问当前谁可以修改记录？',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
    enablePlanGate: true,
  });
  assert.equal(qa.shape, 'direct');
  assert.deepEqual(qa.activeStrategies, []);
  assert.equal(qa.triggerGrillMe, false);
  assert.equal(qa.triggerPlanGate, false);
  assert.equal(qa.triggerBoost, false);
  assert.equal(qa.signals.isQuestionLike, true);
  assert.equal(qa.signals.existingRecordCount, 5);
  assert.equal(qa.signals.roleCount, 2);

  const style = assessTurnStrategy({
    text: '把配色改成深蓝，字体和间距调紧凑一点',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
    enablePlanGate: true,
  });
  assert.equal(style.shape, 'single-hop');
  assert.deepEqual(style.activeStrategies, []);
  assert.equal(style.triggerGrillMe, false);
  assert.equal(style.triggerPlanGate, false);
  assert.equal(style.triggerBoost, false);
  assert.equal(style.signals.isStyleLike, true);

  // Slash prefixes are ignored by autonomous strategy assessment.
  const slashIgnored = assessTurnStrategy({
    text: '/plan /grill-me /boost 把主色改成青色',
    previous: prev,
    enablePlanGate: true,
  });
  assert.equal(slashIgnored.shape, 'single-hop');
  assert.deepEqual(slashIgnored.activeStrategies, []);

  // Clear, scoped initial tool must not trigger plan-gate or grill-me.
  const simpleInitial = assessTurnStrategy({
    text: '记录每天的读书页数，仅本人可见，数量最多 1000',
    enablePlanGate: true,
  });
  assert.equal(simpleInitial.triggerPlanGate, false);
  assert.equal(simpleInitial.triggerGrillMe, false);
  assert.equal(simpleInitial.shape, 'single-hop');
});

test('assessTurnStrategy: ambiguity triggers clarification, an unrelated total does not', () => {
  const vagueInitial = assessTurnStrategy({ text: '帮我做个协作系统' });
  assert.equal(vagueInitial.triggerGrillMe, true);
  assert.equal(vagueInitial.shape, 'clarify-gate');
  assert.ok(vagueInitial.activeStrategies.includes('grill-me'));
  assert.ok(vagueInitial.reasons.length > 0);

  const prev = { contract: example() };
  const legacyUnstated = assessTurnStrategy({
    text: '把数量上限规则改成 20',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
  });
  assert.equal(legacyUnstated.triggerGrillMe, false);
  assert.equal(legacyUnstated.triggerBoost, true);
  assert.ok(!legacyUnstated.reasons.some(reason => reason.includes('在途记录')));
  assert.ok(legacyUnstated.activeStrategies.includes('boost'));

  // Explicit disposition avoids grill-me.
  const legacyStated = assessTurnStrategy({
    text: '把数量上限规则改成 20，旧记录保持原状态，仅限新单生效',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
  });
  assert.equal(legacyStated.triggerGrillMe, false);
  assert.equal(legacyStated.triggerBoost, true);
  assert.equal(legacyStated.shape, 'dynamic-dag');

  // Once answers are provided, grill-me must not re-trigger.
  const afterAnswers = assessTurnStrategy({
    text: '帮我做个协作系统',
    answers: ['仅限成员可见'],
  });
  assert.equal(afterAnswers.triggerGrillMe, false);
});

test('assessTurnStrategy: auto plan-gate on high blast radius, disabled after approvedPlan, and auto boost on priorFailure/multi-role', () => {
  const prev = { contract: makeMultiRoleContract() };

  // A total does not establish which historical records are affected.
  const unstatedImpact = assessTurnStrategy({
    text: '引入审批流程并调整多角色可见范围',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
    enablePlanGate: true,
  });
  assert.equal(unstatedImpact.shape, 'plan-gate');
  assert.equal(unstatedImpact.triggerPlanGate, true);

  const highImpact = assessTurnStrategy({
    text: '引入审批流程并调整多角色可见范围，旧记录保持原状态',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
    enablePlanGate: true,
  });
  assert.equal(highImpact.triggerPlanGate, true);
  assert.equal(highImpact.triggerBoost, true);
  assert.equal(highImpact.shape, 'plan-gate');
  assert.ok(highImpact.activeStrategies.includes('plan'));
  assert.ok(highImpact.activeStrategies.includes('boost'));
  assert.ok(highImpact.reasons.every(r => !r.includes('5 条存量记录')));

  // Same request without enablePlanGate does not pause on plan-gate, runs boost dynamic-dag.
  const noGate = assessTurnStrategy({
    text: '引入审批流程并调整多角色可见范围，旧记录保持原状态',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
    enablePlanGate: false,
  });
  assert.equal(noGate.triggerPlanGate, false);
  assert.equal(noGate.triggerBoost, true);
  assert.equal(noGate.shape, 'dynamic-dag');

  // With approvedPlan, plan-gate must never pause again.
  const approved = assessTurnStrategy({
    text: '引入审批流程并调整多角色可见范围',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
    enablePlanGate: true,
    approvedPlan: { title: '已确认方案', summary: '按阶段执行' },
  });
  assert.equal(approved.triggerPlanGate, false);
  assert.equal(approved.triggerGrillMe, false);
  assert.equal(approved.triggerBoost, true);
  assert.equal(approved.signals.hasApprovedPlan, true);
  assert.equal(approved.shape, 'dynamic-dag');

  // Prior failure auto-activates boost.
  const retryAfterFail = assessTurnStrategy({
    text: '修正最小值',
    previous: { contract: example() },
    priorFailure: { code: 'BUSINESS_REGRESSION' },
  });
  assert.equal(retryAfterFail.triggerBoost, true);
  assert.equal(retryAfterFail.shape, 'dynamic-dag');
  assert.equal(retryAfterFail.signals.hasPriorFailure, true);
});

test('normalizePlanProposal retains strategyReasons, signals, and activeStrategies', () => {
  const normalized = normalizePlanProposal(
    { title: '结构变更方案', lane: 'lane-4-structural', summary: '升级规则', modules: [], risks: [], steps: [] },
    {
      strategyReasons: ['已有 3 条存量记录'],
      signals: { existingRecordCount: 3, isStructuralRisk: true },
      activeStrategies: ['plan', 'boost', 'invalid-ignored'],
    },
  );
  assert.deepEqual(normalized.strategyReasons, ['已有 3 条存量记录']);
  assert.deepEqual(normalized.signals, { existingRecordCount: 3, isStructuralRisk: true });
  assert.deepEqual(normalized.activeStrategies, ['plan', 'boost']);
});

test('pipeline autonomous routing: auto plan-gate, approvedPlan continuation, auto boost ledger, and replan edgeType', async t => {
  const prev = { contract: makeMultiRoleContract(), extern: {}, html: '<!doctype html><html><head><title>App</title></head><body><main>ok</main></body></html>' };

  // 1. Auto plan-gate returns proposal with strategy metadata and zero contract mutation (explicit disposition bypasses clarify-gate)
  const gateResult = await generateCandidate({
    text: '引入审批流程并调整多角色可见范围，旧记录保持原状态',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
    enablePlanGate: true,
    orchestration: {},
    dir: dirname(tempFile(t)),
    async ask(stage, _prompt, _data, _retry, options) {
      assert.equal(stage, 'productReview');
      assert.equal(options?.effort, 'high');
      return JSON.stringify({
        title: '审批升级方案',
        lane: 'lane-4-structural',
        summary: '新增审核流转并保护存量记录',
        modules: [{ name: 'approval', kind: 'rule', detail: '审核规则' }],
        risks: ['旧记录状态兼容'],
        steps: [{ phase: 3, label: '更新契约', agent: 'contract-author', detail: '补齐审核状态' }],
      });
    },
  });
  assert.equal(gateResult.strategyDecision.shape, 'plan-gate');
  assert.equal(gateResult.planProposal.title, '审批升级方案');
  assert.ok(gateResult.strategyReasons.length > 0);
  assert.ok(gateResult.activeStrategies.includes('plan'));
  assert.equal(gateResult.signals.existingRecordCount, 5);
  assert.deepEqual(gateResult.planProposal.strategyReasons, gateResult.strategyReasons);
  const gateLedger = gateResult.ledger;
  // Scope analysis may be recorded before the approval gate; verify the gate itself.
  const gateEntry = gateLedger.find(entry => entry.agent === 'coordinator' && entry.kind === 'route' && entry.edgeType === 'gate');
  assert.ok(gateEntry);
  assert.deepEqual(gateEntry.reusedArtifacts, ['contract', 'data']);
  assert.equal(gateEntry.strategyDecision.shape, 'plan-gate');

  // 2. Re-running with approvedPlan bypasses plan-gate and automatically uses boost effort
  const seenEfforts = [];
  const nextContract = makeMultiRoleContract();
  nextContract.sources = [{ id: 'request', text: '引入审批流程并调整多角色可见范围' }];
  const resumed = await generateTurn({
    text: '引入审批流程并调整多角色可见范围',
    previous: prev,
    historyScope: { existingRecordCount: 5 },
    enablePlanGate: true,
    approvedPlan: { planProposal: gateResult.planProposal, note: '保留现有记录' },
    orchestration: {
      inspect: async () => ({ queries: ['own'], commands: [], records: true, controls: [], display: { viewports: [] } }),
    },
    dir: dirname(tempFile(t)),
    async ask(stage, prompt, _data, _retry, options) {
      seenEfforts.push({ stage, effort: options?.effort, hasPlan: prompt.includes('保留现有记录') });
      if (stage === 'contract') return JSON.stringify({ contract: nextContract });
      if (stage === 'expectation') {
        return JSON.stringify({
          actors: { a: { roles: ['member'] }, v: { roles: ['reviewer'] } },
          scenarios: [{
            id: 's1',
            sources: ['s1'],
            steps: [
              { actor: 'v', command: 'create', input: { qty: 2 }, expect: { reject: 'ROLE' } },
              { actor: 'a', command: 'create', input: { qty: 2 }, expect: { id: 1 } },
              { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 2 }] } },
            ],
          }],
        });
      }
      return '<!doctype html><html><head><title>App</title></head><body><main>ok</main></body></html>';
    },
  });
  assert.equal(resumed.strategyDecision.shape, 'dynamic-dag');
  assert.equal(resumed.strategyDecision.triggerPlanGate, false);
  assert.equal(resumed.strategyDecision.triggerBoost, true);
  // Structural drafting and independent verification both receive high preferences.
  assert.equal(seenEfforts.find(e => e.stage === 'contract')?.effort, 'high');
  assert.equal(seenEfforts.find(e => e.stage === 'contract')?.hasPlan, true);
  assert.equal(seenEfforts.find(e => e.stage === 'expectation')?.effort, 'high');
  const routeEntry = resumed.ledger.find(e => e.agent === 'coordinator' && e.kind === 'route');
  assert.equal(routeEntry.strategyDecision.shape, 'dynamic-dag');
  assert.ok(routeEntry.reusedArtifacts.includes('data'));

  // 3. Single-role local change starts in lane-3-local-rule (no boost), and auto-escalation marks replan edgeType + replanInserted
  const simpleContract = example();
  simpleContract.roles = ['member'];
  const simplePrev = { contract: simpleContract, extern: {}, html: prev.html };
  const ledger = createCoordLedger();
  let calls = 0;
  const escalated = example();
  escalated.roles = ['member'];
  escalated.sources = [{ id: 'request', text: 'Raise minimum to 3.' }];
  escalated.commands[0].guard = ['gte', ['input', 'qty'], 3];
  escalated.queries[0].fields = ['_id', 'qty'];
  escalated.scenarios = [{
    id: 'basic',
    sources: ['request'],
    steps: [
      { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
      { actor: alice, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 3 }] } },
    ],
  }];
  const escResult = await generateCandidate({
    text: 'Raise minimum to 3.',
    previous: simplePrev,
    orchestration: {},
    ledger,
    dir: dirname(tempFile(t)),
    async ask() {
      calls++;
      if (calls <= 2) {
        return JSON.stringify({ ruleEdits: [{ at: ['commands', 'create', 'guard', 99], from: 1, to: 3 }] });
      }
      return JSON.stringify({ contract: escalated });
    },
  });
  assert.equal(escResult.strategyDecision.triggerBoost, false);
  assert.equal(escResult.escalatedFrom, 'lane-3-local-rule');
  const escEntry = ledger.snapshot().find(e => e.kind === 'escalation');
  assert.equal(escEntry.edgeType, 'replan');
  assert.equal(escEntry.replanInserted, true);
});
