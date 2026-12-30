import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  assembleGuidancePack,
  persistGuidancePack,
  readOrAssembleGuidancePack,
} from '../../server/knowledge/guidance-pack.mjs';
import { formatContractGuidance, formatVerificationGuidance } from '../gen/guidance-prompt.mjs';
import { reviewProduct } from '../gen/product-intake.mjs';
import { checked, receive } from '../gen/contract-helpers.mjs';
import { productReviewContext } from '../../server/knowledge/decision-guidance.mjs';
import { decomposeTasks } from '../orchestration/task-decomposer.mjs';

const cases = {
  room: '我想做一个会议室预约工具。',
  equipment: '做个共享设备预约工具，每次固定 30 分钟，设备预约之间要留 10 分钟清洁。',
  expense: '做个报销工具，员工提交后由老板直接付款，不需要主管和财务。',
};

function projected(pack) {
  return [
    ...pack.slices.intakeChecks.map(x => x.text),
    formatContractGuidance(pack),
    formatVerificationGuidance(pack),
  ].join('\n');
}

test('matching an interval practice does not turn a tentative endpoint or cancellation policy into a requirement', () => {
  const pack = assembleGuidancePack({ text: cases.room });
  const text = projected(pack);
  assert.ok(pack.layers.L2.matchedPractices.some(p => p.id === 'interval-policy'));
  assert.doesNotMatch(text, /仅建会议室|严格允许首尾相接|仅创建者.*管理员|首项推荐允许首尾相接/u);
  assert.match(text, /暂定/u);
  assert.match(text, /权限|授权/u);
  assert.match(text, /未确认|未决/u);
});

test('a resource with a stated cleaning interval is not replaced by room names or a no-gap rule', () => {
  const pack = assembleGuidancePack({ text: cases.equipment });
  const text = projected(pack);
  assert.ok(pack.layers.L2.matchedPractices.some(p => p.id === 'interval-policy'));
  assert.doesNotMatch(text, /会议室|roomId|createRoom|严格允许首尾相接|禁.*30分钟取模/u);
  assert.match(text, /区间|时段|资源/u);
});

test('a directly paid expense is not assigned a template approval chain', () => {
  const pack = assembleGuidancePack({ text: cases.expense });
  const text = projected(pack);
  assert.ok(pack.layers.L2.matchedTemplates.some(t => t.id === 'expense_reimbursement'));
  assert.doesNotMatch(text, /employee\/manager\/finance|三角色|主管审批|财务立即|严禁新增boss/u);
  assert.match(text, /实答|用户.*决定/u);
});

test('published engineering guidance retains scope, exceptions and provenance without becoming a business fact', () => {
  const pack = assembleGuidancePack({ text: cases.equipment });
  const rule = pack.slices.contractRules.find(r => r.provenance?.id === 'interval-policy');
  assert.ok(rule, 'a matched interval practice must retain a usable engineering method');
  assert.equal(rule.kind, 'engineering-method');
  assert.match(rule.provenance.version, /^\d+\.\d+\.\d+$/u);
  assert.match(rule.provenance.hash, /^[a-f0-9]{64}$/u);
  assert.ok(rule.provenance.scope && rule.provenance.exceptions && rule.provenance.basis);
  assert.match(rule.text, /资源引用匹配输入资源/u);
  assert.match(formatContractGuidance(pack), /适用|条件/u);
});

test('a long engineering hint is skipped rather than cut before its conditions or blocking later hints', () => {
  const pack = assembleGuidancePack({ text: cases.room });
  const valid = pack.slices.contractRules[0];
  pack.slices.contractRules = [
    { ...valid, text: 'INCOMPLETE_HINT '.repeat(100) + '仅在约定时适用。' },
    { ...valid, text: '完整且有条件的方法。' },
  ];
  const text = formatContractGuidance(pack);
  assert.doesNotMatch(text, /INCOMPLETE_HINT/u);
  assert.match(text, /完整且有条件的方法/u);
});

test('independent expectation prompt never receives project guidance as expected business outcomes', () => {
  const pack = assembleGuidancePack({ text: cases.equipment });
  pack.slices.verificationChecks.unshift({
    sourceId: 'untrusted-template', kind: 'boundary', text: 'POISONED_TEMPLATE_EXPECTATION',
  });
  const verification = formatVerificationGuidance(pack);
  assert.doesNotMatch(verification, /POISONED_TEMPLATE_EXPECTATION/u);
  assert.match(verification, /原话/u);
  assert.match(verification, /实答/u);
  assert.match(verification, /共享/u);
  assert.match(verification, /暂定|未确认/u);
});

test('a stale cached pack is rebuilt in memory and does not overwrite the persisted evidence', () => {
  const projectDir = mkdtempSync(join(tmpdir(), 'aisep-guidance-evidence-'));
  try {
    const pack = assembleGuidancePack({ text: cases.equipment });
    delete pack.projectionRevision;
    pack.slices.contractRules.unshift({ sourceId: 'legacy', kind: 'rule', text: 'LEGACY_UNSUPPORTED_POLICY' });
    const path = persistGuidancePack(projectDir, pack);
    const before = readFileSync(path, 'utf8');
    const refreshed = readOrAssembleGuidancePack(projectDir, { turns: [{ text: cases.equipment }] });
    assert.notEqual(refreshed.projectionRevision, undefined);
    assert.doesNotMatch(formatContractGuidance(refreshed), /LEGACY_UNSUPPORTED_POLICY/u);
    assert.equal(readFileSync(path, 'utf8'), before);
  } finally {
    rmSync(projectDir, { recursive: true, force: true });
  }
});

test('changed dialogue invalidates a cached retrieval even when no business version changed', () => {
  const projectDir = mkdtempSync(join(tmpdir(), 'aisep-guidance-turns-'));
  try {
    const first = 'Track objects in a museum conservation lab.';
    const change = 'Only future conservation work needs approval; earlier work remains unchanged.';
    persistGuidancePack(projectDir, assembleGuidancePack({ text: first }));
    const next = readOrAssembleGuidancePack(projectDir, { turns: [{ text: first }, { text: change }] });
    assert.notEqual(next.sources.retrievalTextHash, assembleGuidancePack({ text: first }).sources.retrievalTextHash);
    assert.match(formatContractGuidance(next), /后续|改口/u);
    assert.match(formatContractGuidance(next), /范围/u);
  } finally {
    rmSync(projectDir, { recursive: true, force: true });
  }
});

test('a later scoped change retrieves both prior user evidence and the current request', () => {
  const first = 'Schedule telescope observation time slots for each instrument.';
  const answer = 'Only authorized observers may use an instrument.';
  const change = 'Only future observations require an additional note; earlier observations remain unchanged.';
  const previous = { number: 1, contract: { sources: [{ text: first }, { text: answer }] } };
  const pack = assembleGuidancePack({ text: change, previous });
  const fromAll = assembleGuidancePack({ text: [first, answer, change].join('\n') });
  assert.equal(pack.sources.retrievalTextHash, fromAll.sources.retrievalTextHash);
  assert.ok(pack.layers.L2.matchedPractices.some(p => p.id === 'interval-policy'));
  assert.match(formatContractGuidance(pack), /后续.*范围/u);
});

test('real turn answers participate in retrieval without injecting questions or unchosen options', () => {
  const first = 'Track artwork conservation work.';
  const answer = 'Schedule telescope observation time slots for each instrument.';
  const change = 'Only future work needs an additional note.';
  const turns = [
    { text: first, result: { clarification: { questions: [{ text: 'POISONED_QUESTION', options: ['POISONED_OPTION'] }] } } },
    { text: first, answers: [{ text: answer }] },
  ];
  const pack = assembleGuidancePack({ text: change, turns });
  const expected = assembleGuidancePack({ text: [first, first, answer, change].join('\n') });
  assert.equal(pack.sources.retrievalTextHash, expected.sources.retrievalTextHash);
  assert.ok(pack.layers.L2.matchedPractices.some(p => p.id === 'interval-policy'));
  assert.doesNotMatch(JSON.stringify(pack.slices), /POISONED_(?:QUESTION|OPTION)/u);
});

test('the read-only loader uses the same turn evidence and cache key as assembly', () => {
  const projectDir = mkdtempSync(join(tmpdir(), 'aisep-guidance-turn-cache-'));
  try {
    const turns = [
      { text: 'Track conservation work.' },
      { answers: [{ text: 'Schedule telescope observation time slots for each instrument.' }] },
    ];
    const spec = { number: 2, contract: { sources: [{ text: 'Older stored source.' }] } };
    const assembled = assembleGuidancePack({ turns, spec });
    persistGuidancePack(projectDir, assembled);
    const loaded = readOrAssembleGuidancePack(projectDir, { turns, activeSpec: spec });
    assert.equal(loaded.packHash, assembled.packHash);
    assert.equal(loaded.sources.retrievalTextHash, assembled.sources.retrievalTextHash);
    assert.equal(loaded.assembledAt, assembled.assembledAt);
    assert.ok(loaded.layers.L2.matchedPractices.some(p => p.id === 'interval-policy'));
  } finally {
    rmSync(projectDir, { recursive: true, force: true });
  }
});

test('task and delivery guidance retain template provenance without importing a template business policy', () => {
  for (const text of [cases.expense, 'Build an expense reimbursement tool. Employees submit expenses and the owner directly pays without a manager or finance.']) {
    const process = assembleGuidancePack({ text }).slices.processHints;
    const rules = Object.values(process.taskCriteriaByComponent).flat();
    const evidence = process.deliveryEvidence;
    const entries = [...rules, ...evidence];
    assert.ok(rules.length && evidence.length, 'applicable engineering checks must remain available');
    assert.ok(entries.some(x => x.sourceId === 'expense_reimbursement'));
    assert.ok(entries.every(x => x.kind === 'conditional-engineering-method' && x.provenance?.methodHash));
    assert.doesNotMatch(entries.map(x => x.text).join('\n'), /Keep submission, approval and payment distinct|Require receipts|approval chain|invoice attachment|…/iu);
    assert.ok(entries.some(x => /user|declared|confirmed|用户|已定/iu.test(x.text)));
  }
});

test('projected task guidance reaches decomposition without restoring template business requirements', () => {
  const contract = {
    roles: ['submitter', 'owner'],
    entities: [{ id: 'item', fields: [{ id: 'state', type: 'enum', values: ['pending', 'done'] }] }],
    commands: [{ id: 'submit', roles: ['submitter'] }, { id: 'finish', roles: ['owner'] }],
    queries: [], invariants: [], qualityContracts: [], scenarios: [], sources: [{ text: cases.expense }],
  };
  const spec = { number: 1, contract };
  const pack = assembleGuidancePack({ text: cases.expense, spec });
  const plan = decomposeTasks(spec, null, { guidancePack: pack });
  const workflow = plan.tasks.find(task => task.component === 'ARCH-WORKFLOW');
  const scenario = plan.tasks.find(task => task.component === 'QA-SCENARIOS');
  assert.ok(workflow?.templateGuidanceRefs.includes('expense_reimbursement'));
  assert.ok(scenario?.templateGuidanceRefs.includes('expense_reimbursement'));
  assert.ok(workflow.acceptanceCriteria.some(text => /confirmed operation/iu.test(text)));
  const downstream = [...workflow.acceptanceCriteria, ...scenario.acceptanceCriteria].join('\n');
  assert.doesNotMatch(downstream, /Keep submission, approval and payment distinct|Require receipts|approval chain|invoice attachment|…/iu);
});

test('unfamiliar English workflows preserve named practices without importing unrelated roles or entities', () => {
  const text = 'Schedule telescope observation time slots for each instrument; preserve the stated handover interval.';
  const pack = assembleGuidancePack({ text });
  assert.ok(pack.layers.L2.matchedPractices.some(p => p.id === 'interval-policy'));
  assert.doesNotMatch(projected(pack), /会议室|roomId|employee\/manager\/finance|主管审批/u);
  assert.ok(pack.slices.contractRules.some(r => r.provenance?.id === 'interval-policy'));
});

test('a short request does not activate the legacy two-question cap or discard stated time granularity', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-guidance-review-'));
  try {
    const text = '设备按固定时长预约，还要确定权限、付款及历史范围。';
    const pack = assembleGuidancePack({ text });
    const instructions = [];
    const question = n => ({ text: `业务选择 ${n}？`, options: [`方式 ${n}A`, `方式 ${n}B`], reason: '说明实际影响。' });
    const result = await reviewProduct({
      dir, text, checked, receive,
      reviewContext: () => ({ practices: [], checks: [], templateChecks: pack.slices.intakeChecks }),
      ask: async (stage, prompt, data) => {
        instructions.push({ stage, prompt, data });
        if (stage === 'productDraft') return '业务草案。\n@ 权限\n@ 付款\n@ 历史';
        return JSON.stringify({ brief: '设备预约。', decisions: [question(1), question(2), question(3)], choices: [] });
      },
    });
    assert.equal(result.decisions.length, 3);
    const review = instructions.find(x => x.stage === 'productReview');
    assert.doesNotMatch(review.prompt, /严格控制在 0 到 2 题|固定时段粒度.*outside/u);
    assert.match(review.data.checks.join('\n'), /权限.*重大未决.*未提及.*已排除/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('high-impact unresolved choices remain in review guidance even when retrieval fills its budget', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-guidance-risk-budget-'));
  try {
    const text = '多人需要权限与保密，记录截止后完成，稀缺名额有数量上限，撤销需要追溯。';
    const local = [{ id: 'prior', verdict: 'conflict', adaptedGuidance: '旧建议' }];
    const pack = assembleGuidancePack({ text });
    const context = productReviewContext(text, { projectLocalRules: local });
    assert.ok(context.checks.length >= 8, 'exercise the review check budget');
    let sent;
    await reviewProduct({
      dir, text, checked, receive,
      reviewContext: () => ({ ...context, templateChecks: pack.slices.intakeChecks }),
      ask: async (stage, _prompt, data) => {
        if (stage === 'productDraft') return '业务草案。';
        sent = data;
        return JSON.stringify({ brief: '业务草案。', decisions: [], choices: [] });
      },
    });
    assert.equal(sent.checks.length, 8);
    assert.match(sent.checks.join('\n'), /权限.*重大未决.*未提及.*已排除/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('project adaptation and curated retrieval cannot silently supply an unverified business policy to product review', () => {
  const context = productReviewContext('Manage inventory stock transfers and record their quantities.', {
    promotedPractices: [{
      id: 'curated-stock-check', version: '1', title: 'inventory stock transfers',
      scope: 'inventory stock transfers', guidance: 'POISONED_CURATED_POLICY',
    }],
    projectLocalRules: [{
      id: 'historical-check', title: 'Old project assessment', verdict: 'conflict',
      adaptedGuidance: 'POISONED_ADAPTATION_POLICY',
    }],
  });
  assert.ok(context.trace.some(x => x.id === 'curated-stock-check'));
  assert.ok(context.trace.some(x => x.id === 'historical-check'));
  assert.doesNotMatch(JSON.stringify({ practices: context.practices, checks: context.checks }), /POISONED_(?:CURATED|ADAPTATION)_POLICY/u);
  assert.ok(context.checks.some(x => /项目.*核查|适配.*核查/u.test(x)));
});

test('explicit mutual visibility restrictions retrieve an access check in Chinese and English', () => {
  for (const text of [
    '两名研究员各自提交结果，提交前双方互不可见。',
    'Each researcher submits a result, but it is not visible to the other researcher before submission.',
  ]) {
    const review = productReviewContext(text);
    assert.ok(review.practices.some(p => p.id === 'scoped-visibility'), text);
    const pack = assembleGuidancePack({ text });
    assert.ok(pack.slices.contractRules.some(r => r.provenance?.id === 'scoped-visibility'), text);
  }
});
