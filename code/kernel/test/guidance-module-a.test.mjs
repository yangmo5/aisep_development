import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GUIDANCE_PROJECTION_REVISION,
  formatContractGuidance,
  formatUiGuidance,
  formatVerificationGuidance,
  formatWavePlanGuidance,
} from '../gen/guidance-prompt.mjs';
import { reviewProduct } from '../gen/product-intake.mjs';
import { generateContract, generateUi } from '../gen/pipeline.mjs';
import { compileLargeColdStart } from '../gen/cold-start-decomposer.mjs';
import { publicInput, verifyExpectations } from '../gen/expectation.mjs';
import { generateNativePresentation, reconcileCanonicalEntityViews } from '../gen/presentation-gen.mjs';
import { deriveDeterministicFkSubsystems, deriveFallbackPresentation, validatePresentation, walkPresentationNode } from '../dsl/presentation.mjs';
import { reviseContractForAlignment } from '../gen/plan-and-revise.mjs';
import { checked, materialize, receive } from '../gen/contract-helpers.mjs';
import { createMeter } from '../gen/usage.mjs';
import { OpenAIChatClient } from '../../server/model.mjs';
import { tempFile } from './database.mjs';

function makeSampleGuidancePack(overrides = {}) {
  return {
    schema: 'aisep-guidance-pack/1',
    projectionRevision: GUIDANCE_PROJECTION_REVISION,
    round: 0,
    specNumber: 0,
    packHash: 'abc123',
    slices: {
      intakeChecks: [
        { sourceId: 'security_review', text: '核实双方独立提交前是否互不可见' },
        { sourceId: 'enterprise_workflow_app', text: '核实终态记录是否禁止再次编辑' },
      ],
      contractRules: [
        { sourceId: 'security_review', kind: 'engineering-method', provenance: { id: 'visibility', version: '1', hash: 'test' }, text: '若用户确定双盲复核，按约定的查看范围核对各参与人。' },
        { sourceId: 'enterprise_workflow_app', kind: 'engineering-method', provenance: { id: 'transition', version: '1', hash: 'test' }, text: '按已确定的角色和状态检查流转，拒绝后读回不变。' },
      ],
      verificationChecks: [
        { sourceId: 'security_review', kind: 'boundary', text: '验证第二人未提交前不可读第一人结果，拒绝后读回不变。' },
        { sourceId: 'enterprise_workflow_app', kind: 'change', text: '验证终态二次提交被 GUARD 拒绝并保持原值。' },
      ],
      uiHints: {
        patternId: 'role-workflow-review',
        navigationHint: 'sidebar',
        themePreset: 'clean-saas',
        accent: 'indigo',
        density: 'comfortable',
        radius: 'medium',
        lockShell: true,
        createPlacement: 'modal',
        patterns: ['role-handoff', 'state-feedback'],
        layoutGuidelines: ['新建命令放 modal，目标动作放 table.rowActions。'],
      },
      ...overrides,
    },
  };
}

function makeTwoEntityContract() {
  return {
    version: 'rdl-k/1',
    roles: ['inspector', 'arbitrator'],
    sources: [{ id: 's1', text: '双盲质检记录与裁决单，两人独立录入并由仲裁员处理分歧。' }],
    entities: [
      {
        id: 'inspection',
        fields: [
          { id: 'serial', type: 'text', required: true },
          { id: 'status', type: 'enum', values: ['open', 'disputed', 'closed'], required: true, default: 'open' },
        ],
      },
      {
        id: 'verdict',
        fields: [
          { id: 'inspection_id', type: 'ref(inspection)', required: true },
          { id: 'note', type: 'text', required: true },
        ],
      },
    ],
    commands: [
      {
        id: 'createInspection',
        sources: ['s1'],
        roles: ['inspector'],
        input: [{ id: 'serial', type: 'text', required: true }],
        guard: ['gt', ['len', ['input', 'serial']], 0],
        effects: [{ op: 'insert', entity: 'inspection', set: { serial: ['input', 'serial'], status: 'open' } }],
        modifies: ['inspection.serial', 'inspection.status'],
        ensures: [['eq', ['row', 'status'], 'open']],
      },
      {
        id: 'markDisputed',
        sources: ['s1'],
        roles: ['inspector'],
        target: { entity: 'inspection', by: 'id' },
        input: [{ id: 'id', type: 'ref(inspection)', required: true }],
        guard: ['eq', ['row', 'status'], 'open'],
        effects: [{ op: 'update', entity: 'inspection', set: { status: 'disputed' } }],
        modifies: ['inspection.status'],
        ensures: [['eq', ['row', 'status'], 'disputed']],
      },
      {
        id: 'recordVerdict',
        sources: ['s1'],
        roles: ['arbitrator'],
        input: [
          { id: 'inspection_id', type: 'ref(inspection)', required: true },
          { id: 'note', type: 'text', required: true },
        ],
        guard: ['and', ['gt', ['len', ['input', 'note']], 0], ['exists', 'inspection', ['and', ['eq', ['row', '_id'], ['input', 'inspection_id']], ['eq', ['row', 'status'], 'disputed']]]],
        effects: [
          { op: 'insert', entity: 'verdict', set: { inspection_id: ['input', 'inspection_id'], note: ['input', 'note'] } },
          { op: 'update', entity: 'inspection', id: ['input', 'inspection_id'], set: { status: 'closed' } },
        ],
        modifies: ['verdict.inspection_id', 'verdict.note', 'inspection.status'],
        ensures: [],
      },
    ],
    queries: [
      { id: 'listInspections', sources: ['s1'], roles: ['inspector', 'arbitrator'], entity: 'inspection', where: true, fields: ['_id', 'serial', 'status'] },
      { id: 'listVerdicts', sources: ['s1'], roles: ['arbitrator'], entity: 'verdict', where: true, fields: ['_id', 'inspection_id', 'note'] },
    ],
    invariants: [],
    scenarios: [
      {
        id: 'base',
        sources: ['s1'],
        steps: [
          { actor: { id: 'i1', roles: ['inspector'] }, command: 'createInspection', input: { serial: 'SN-1' }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'i1', roles: ['inspector'] }, command: 'markDisputed', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'a1', roles: ['arbitrator'] }, command: 'recordVerdict', input: { inspection_id: 1, note: 'final' }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'a1', roles: ['arbitrator'] }, query: 'listInspections', expect: { status: 'ok', rows: [{ _id: 1, serial: 'SN-1', status: 'closed' }] } },
        ],
      },
    ],
    gaps: [],
  };
}

test('guidance-prompt formatters stay empty when absent and strictly enforce char budgets and precedence', () => {
  for (const empty of [null, undefined, {}, { slices: {} }]) {
    assert.equal(formatContractGuidance(empty), '');
    assert.equal(formatWavePlanGuidance(empty), '');
    assert.equal(formatVerificationGuidance(empty), '');
    assert.equal(formatUiGuidance(empty), '');
  }

  const pack = makeSampleGuidancePack();
  const c = formatContractGuidance(pack);
  const w = formatWavePlanGuidance(pack);
  const v = formatVerificationGuidance(pack);
  const u = formatUiGuidance(pack);

  assert.match(c, /后续明确改口只替代其适用范围/u);
  assert.match(c, /双盲复核/u);
  assert.ok(c.length > 0 && c.length <= 900);
  assert.ok(w.length > 0 && w.length <= 300);
  assert.ok(v.length > 0 && v.length <= 900);
  assert.equal(u.length > 0 && u.length <= 500, true);
  assert.match(u, /建议布局参考.*navigation=sidebar/u);
  assert.doesNotMatch(u, /锁定壳层基准/u);
  const preservedPrompt = formatUiGuidance(makeSampleGuidancePack({
    uiHints: {
      ...pack.slices.uiHints,
      layoutMode: 'user-preserved',
      preservedLayout: { navigation: 'top-tabs', accent: 'rose' },
    },
  }));
  assert.match(preservedPrompt, /用户要求保留的布局\/风格.*navigation=top-tabs.*accent=rose/u);

  // Oversized inputs remain strictly within budgets
  const huge = makeSampleGuidancePack({
    contractRules: Array.from({ length: 20 }, (_, i) => ({ sourceId: `r${i}`, kind: 'engineering-method', provenance: { id: `r${i}`, version: '1', hash: 'test' }, text: `边界规则_${i}_` + '甲'.repeat(80) })),
    verificationChecks: Array.from({ length: 20 }, (_, i) => ({ sourceId: `v${i}`, kind: 'boundary', text: `验收边界_${i}_` + '乙'.repeat(80) })),
    uiHints: {
      navigationHint: 'sidebar',
      themePreset: 'compact-erp',
      accent: 'blue',
      density: 'compact',
      radius: 'medium',
      lockShell: true,
      patterns: ['role-handoff', 'state-feedback', 'first-entry'],
      layoutGuidelines: Array.from({ length: 10 }, (_, i) => `布局规范_${i}_` + '丙'.repeat(80)),
    },
  });
  assert.ok(formatContractGuidance(huge).length > 0 && formatContractGuidance(huge).length <= 900);
  assert.ok(formatWavePlanGuidance(huge).length <= 300);
  assert.ok(formatVerificationGuidance(huge).length <= 900);
  assert.ok(formatUiGuidance(huge).length <= 500);
});

test('product-intake merges deduplicated templateChecks into checks with cap 8 and stays unchanged when absent', async t => {
  const dir = dirname(tempFile(t));
  const seenData = [];
  const ask = async (stage, _prompt, data) => {
    seenData.push({ stage, data });
    if (stage === 'productDraft') return '主流程草案。\n@ 审核';
    return JSON.stringify({ brief: '简洁业务理解。', decisions: [], choices: [] });
  };
  await reviewProduct({
    ask, dir, text: '需要审核记录。',
    reviewContext: () => ({
      practices: [],
      checks: ['检查一', '检查二'],
      templateChecks: [
        { sourceId: 't1', text: '检查二' },
        ...Array.from({ length: 10 }, (_, i) => ({ sourceId: `t${i + 2}`, text: `模板检查_${i}` })),
      ],
    }),
    receive, checked,
  });
  const reviewCall = seenData.find((c) => c.stage === 'productReview');
  assert.equal(reviewCall.data.checks.length, 8);
  assert.deepEqual(reviewCall.data.checks.slice(0, 3), ['检查一', '检查二', '模板检查_0']);

  // Without templateChecks, checks stays undefined if not provided
  seenData.length = 0;
  await reviewProduct({
    ask, dir, text: '需要审核记录。',
    reviewContext: () => ({ practices: [] }),
    receive, checked,
  });
  assert.equal(seenData.find((c) => c.stage === 'productReview').data.checks, undefined);
});

test('pipeline.mjs stays < 900 lines, fixes NO_PRESENTATION on CONTRACT_REALIGNED, and wires guidancePack without polluting publicInput', async t => {
  const pipelineLines = readFileSync(fileURLToPath(new URL('../gen/pipeline.mjs', import.meta.url)), 'utf8').split(/\r?\n/u).length;
  assert.ok(pipelineLines < 900, `pipeline.mjs must stay < 900 lines (got ${pipelineLines})`);

  const dir = dirname(tempFile(t));
  const initialContract = makeTwoEntityContract();
  const realignedContract = structuredClone(initialContract);
  // Real guard change triggers changedPageBasis(initial, checkedCandidate) -> CONTRACT_REALIGNED,
  // while needsPage(base, final) stays false (same UI shape/labels/design -> reuses base.html + base.presentation!)
  realignedContract.commands[0].guard = ['and', ['gt', ['len', ['input', 'serial']], 0], ['lte', ['len', ['input', 'serial']], 64]];

  const seenCalls = [];
  const guidancePack = makeSampleGuidancePack();
  const ask = async (stage, prompt, data) => {
    seenCalls.push({ stage, prompt, data });
    if (stage === 'contract') {
      if (data.failure) return JSON.stringify({ contract: realignedContract, labels: { entities: { inspection: '质检单', verdict: '裁决单' } } });
      return JSON.stringify({
        turn: { plan: { tasks: [{ use: 'verify' }, { use: 'render', after: [] }] } },
        contract: initialContract,
        labels: { entities: { inspection: '质检单', verdict: '裁决单' } },
      });
    }
    if (stage === 'expectation') {
      return JSON.stringify({
        actors: { i1: { roles: ['inspector'] }, a1: { roles: ['arbitrator'] } },
        scenarios: [{
          id: 'check_long_serial',
          sources: ['s1'],
          steps: [
            { actor: 'i1', command: 'createInspection', input: { serial: 'S'.repeat(65) }, expect: { reject: 'GUARD' } },
            { actor: 'i1', command: 'createInspection', input: { serial: 'SN-1' }, expect: { id: 1 } },
            { actor: 'i1', query: 'listInspections', expect: { rows: [{ _id: 1, serial: 'SN-1', status: 'open' }] } },
          ],
        }],
      });
    }
    if (stage === 'ui') {
      return JSON.stringify(deriveFallbackPresentation(initialContract, { entities: { inspection: '质检单', verdict: '裁决单' } }, {}, guidancePack.slices.uiHints));
    }
    throw new Error(`unexpected stage ${stage}`);
  };

  const decisions = [];
  const result = await generateContract({
    ask,
    dir,
    text: initialContract.sources[0].text,
    native: true,
    guidancePack,
    orchestration: {
      acceptContract() {},
      decide(d) { decisions.push(d); },
      inspect: async () => ({ controls: [] }),
    },
  });

  // 1. CONTRACT_REALIGNED happened AND presentation was preserved (NO_PRESENTATION bug fixed!)
  assert.ok(decisions.some((d) => d.reason === 'CONTRACT_REALIGNED'));
  assert.ok(result.page?.presentation, 'CONTRACT_REALIGNED must preserve page.presentation');
  assert.equal(result.page.presentation.version, 'aisep-p/1');
  assert.ok(existsSync(join(dir, 'presentation.json')), 'presentation.json must exist on disk');

  // 2. guidancePack reached contract, expectation, and ui stages without polluting 2-arg publicInput
  const contractCall = seenCalls.find((c) => c.stage === 'contract');
  const expCall = seenCalls.find((c) => c.stage === 'expectation');
  assert.match(contractCall.prompt, /项目工程指导 T_p/u);
  assert.match(expCall.prompt, /验收重点指导 T_p/u);
  assert.match(expCall.prompt, /共享工程指导.*独立业务预期/u);
  assert.doesNotMatch(expCall.prompt, /验证第二人未提交前不可读第一人结果/u);
  assert.deepEqual(
    Object.keys(publicInput(initialContract, initialContract.sources)).sort(),
    ['commands', 'entities', 'queries', 'roles', 'sources'],
  );
  assert.equal(expCall.data.guidancePack, undefined);

  // 3. Even if generateUi(native: true) receives authoredHtml without previous.presentation, it never drops presentation
  const dir2 = mkdtempSync(join(tmpdir(), 'aisep-native-authored-fallback-'));
  try {
    const out = await generateUi({
      ask: null,
      contract: initialContract,
      labels: { entities: { inspection: '质检单', verdict: '裁决单' } },
      dir: dir2,
      externDir: join(dir2, 'extern'),
      native: true,
      authoredHtml: '<!doctype html><html><body>stale</body></html>',
      previous: { html: '<!doctype html><html><body>stale</body></html>' },
      guidancePack,
    });
    assert.ok(out.presentation);
    assert.equal(out.presentation.theme.accent, 'indigo');
    assert.ok(existsSync(join(dir2, 'presentation.json')));
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }
});

test('cold-start-decomposer injects formatWavePlanGuidance and formatContractGuidance when guidancePack is provided', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'aisep-cold-guidance-'));
  try {
    const prompts = [];
    let call = 0;
    const ask = async (_stage, prompt) => {
      call++;
      prompts.push(prompt);
      if (call === 1) {
        return JSON.stringify({
          roles: ['ops'],
          waves: [
            { id: 'w1', title: '基础', dependsOn: [], entities: ['item_a'], scope: '实体 A' },
            { id: 'w2', title: '流转', dependsOn: ['w1'], entities: ['item_b'], scope: '实体 B' },
          ],
        });
      }
      if (call === 2) {
        return JSON.stringify({
          contract: {
            version: 'rdl-k/1',
            roles: ['ops'],
            entities: [{ id: 'item_a', fields: [{ id: 'qty', type: 'integer', required: true, min: 0 }] }],
            commands: [{
              id: 'addA', sources: ['s1'], roles: ['ops'],
              input: [{ id: 'qty', type: 'integer', required: true, min: 0 }],
              guard: true,
              effects: [{ op: 'insert', entity: 'item_a', set: { qty: ['input', 'qty'] } }],
              modifies: ['item_a.qty'], ensures: [],
            }],
            queries: [{ id: 'listA', sources: ['s1'], roles: ['ops'], entity: 'item_a', where: true, fields: ['_id', 'qty'] }],
            invariants: [], gaps: [],
            sources: [{ id: 's1', text: 'Track A and B.' }],
            scenarios: [{ id: 's_a', sources: ['s1'], steps: [{ actor: { id: 'o1', roles: ['ops'] }, command: 'addA', input: { qty: 5 }, expect: { status: 'ok', id: 1 } }] }],
          },
          labels: { entities: { item_a: '物料A' }, commands: { addA: '新增A' }, queries: { listA: '列表A' } },
        });
      }
      return JSON.stringify({
        contractDelta: {
          addEntities: [{ id: 'item_b', fields: [{ id: 'a_id', type: 'ref(item_a)', required: true }] }],
          addCommands: [{
            id: 'addB', roles: ['ops'],
            input: [{ id: 'a_id', type: 'ref(item_a)', required: true }],
            guard: true,
            effects: [{ op: 'insert', entity: 'item_b', set: { a_id: ['input', 'a_id'] } }],
          }],
          addQueries: [{ id: 'listB', roles: ['ops'], entity: 'item_b', where: true, fields: ['_id', 'a_id'] }],
          addScenarios: [{
            id: 's_b',
            steps: [
              { actor: { id: 'o1', roles: ['ops'] }, command: 'addA', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
              { actor: { id: 'o1', roles: ['ops'] }, command: 'addB', input: { a_id: 1 }, expect: { status: 'ok', id: 1 } },
            ],
          }],
        },
        labels: { entities: { item_b: '单据B' }, commands: { addB: '新增B' }, queries: { listB: '列表B' } },
      });
    };
    const res = await compileLargeColdStart({
      ask, dir: tmpDir, text: 'Track A and B.', data: { text: 'Track A and B.' },
      now: '2026-01-01T00:00:00.000Z', materialize, checked, guidancePack: makeSampleGuidancePack(),
    });
    assert.equal(res.report.passed, true);
    assert.match(prompts[0], /分波次指导 T_p/u);
    assert.match(prompts[1], /项目工程指导 T_p/u);
    assert.match(prompts[2], /项目工程指导 T_p/u);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('expectation.mjs blind verifier audit fallback resolves expectation bug after revisionProblem rejection or final peer-fix without relaxing contract errors', async () => {
  const contract = makeTwoEntityContract();

  // Case A: Peer-fix rejected by INDEPENDENT_REGRESSION -> blind audit catches verifier expectation bug & aligns with 0 regression
  const tmpDirA = mkdtempSync(join(tmpdir(), 'aisep-audit-rejected-'));
  try {
    let askCalls = 0;
    const verified = await verifyExpectations({
      dir: tmpDirA,
      candidate: { contract, extern: {} },
      sources: contract.sources,
      orchestration: {},
      async ask(_stage, _prompt, data) {
        askCalls++;
        if (askCalls === 1) {
          return JSON.stringify({
            actors: { i1: { roles: ['inspector'] }, a1: { roles: ['arbitrator'] } },
            scenarios: [
              {
                id: 'sc_pass',
                sources: ['s1'],
                steps: [
                  { actor: 'i1', command: 'createInspection', input: { serial: 'SN-1' }, expect: { id: 1 } },
                  { actor: 'a1', query: 'listInspections', expect: { rows: [{ _id: 1, serial: 'SN-1', status: 'open' }] } },
                ],
              },
              {
                id: 'sc_expectation_typo',
                sources: ['s1'],
                steps: [
                  { actor: 'i1', command: 'createInspection', input: { serial: 'SN-2' }, expect: { id: 1 } },
                  { actor: 'i1', command: 'markDisputed', input: { id: 1 }, expect: { id: 1 } },
                  // Verifier wrongly assumed status stayed 'open' instead of 'disputed'
                  { actor: 'a1', query: 'listInspections', expect: { rows: [{ _id: 1, serial: 'SN-2', status: 'open' }] } },
                  { actor: 'a1', command: 'markDisputed', input: { id: 1 }, expect: { reject: 'ROLE' } },
                ],
              },
            ],
          });
        }
        // Blind audit receives only sources, scenarios, disagreements (never contract code!)
        assert.equal(data.contract, undefined);
        assert.equal(data.disagreements[0].scenario, 'sc_expectation_typo');
        return JSON.stringify({
          verdict: 'expectation_bug',
          reason: 'markDisputed already transitioned status from open to disputed.',
          patchedSteps: [{
            scenario: 'sc_expectation_typo',
            step: 3,
            expect: { status: 'ok', rows: [{ _id: 1, serial: 'SN-2', status: 'disputed' }] },
          }],
        });
      },
      async revise() {
        // Broken revision that regresses sc_pass -> rejected by INDEPENDENT_REGRESSION
        const regressed = structuredClone(contract);
        regressed.queries[0].where = false;
        return { contract: regressed, extern: {} };
      },
    });
    assert.equal(askCalls, 2);
    assert.equal(verified.verification.aligned, true);
    assert.equal(verified.verification.verifierSelfAudit?.status, 'corrected');
    assert.equal(verified.verification.revisionError, undefined);
    assert.deepEqual(verified.contract, contract);
  } finally {
    rmSync(tmpDirA, { recursive: true, force: true });
  }

  // Case B: Final peer-fix round still unaligned -> blind audit fallback runs once; if verdict=contract_wrong, disagreement stays strictly intact
  const tmpDirB = mkdtempSync(join(tmpdir(), 'aisep-audit-contract-wrong-'));
  try {
    let askCalls = 0;
    const kept = await verifyExpectations({
      dir: tmpDirB,
      candidate: { contract, extern: {} },
      sources: contract.sources,
      orchestration: {},
      maxFixRounds: 1,
      async ask() {
        askCalls++;
        if (askCalls === 1) {
          return JSON.stringify({
            actors: { i1: { roles: ['inspector'] }, a1: { roles: ['arbitrator'] } },
            scenarios: [{
              id: 'sc_real_bug',
              sources: ['s1'],
              steps: [
                { actor: 'i1', command: 'createInspection', input: { serial: 'SN-9' }, expect: { id: 1 } },
                { actor: 'a1', query: 'listInspections', expect: { rows: [{ _id: 1, serial: 'SN-9', status: 'disputed' }] } },
                { actor: 'a1', command: 'createInspection', input: { serial: 'X' }, expect: { reject: 'ROLE' } },
              ],
            }],
          });
        }
        return JSON.stringify({ verdict: 'contract_wrong', reason: 'Contract did not match expected rule.' });
      },
      async revise() {
        const tweaked = structuredClone(contract);
        tweaked.commands[0].guard = ['gte', ['len', ['input', 'serial']], 1];
        return { contract: tweaked, extern: {} };
      },
    });
    assert.equal(askCalls, 2);
    assert.equal(kept.verification.aligned, false);
    assert.equal(kept.verification.verifierSelfAudit, undefined);
  } finally {
    rmSync(tmpDirB, { recursive: true, force: true });
  }
});

test('native UI deterministic base + viewDirection + L3 shell locking eliminates theme/nav/subsystem drift while preserving L1 override', async () => {
  const contract = makeTwoEntityContract();
  const labels = { entities: { inspection: '质检单', verdict: '裁决单' }, commands: { createInspection: '新建质检', markDisputed: '标记分歧', recordVerdict: '录入裁决' } };
  const pack = makeSampleGuidancePack();

  // 1. deriveFallbackPresentation adopts uiHints deterministically & uses modal for create commands
  const base = deriveFallbackPresentation(contract, labels, {}, pack.slices.uiHints);
  assert.equal(base.navigation, 'sidebar');
  assert.equal(base.theme.preset, 'clean-saas');
  assert.equal(base.theme.accent, 'indigo');
  assert.equal(base.theme.density, 'comfortable');
  assert.equal(base.theme.radius, 'medium');
  assert.equal(base.subsystems, undefined);
  const createModals = [];
  walkPresentationNode(base.views[0].root, (node) => {
    if (node.type === 'modal' && node.content?.type === 'form' && node.content.command === 'createInspection') createModals.push(node);
  });
  assert.equal(createModals.length, 1);
  assert.deepEqual(createModals[0].visibleTo, ['inspector']);
  assert.deepEqual(createModals[0].content.fields.map((field) => field.name), ['serial']);
  assert.equal(validatePresentation(contract, base).ok, true);

  // 2a. With advisory suggestion only (no preservedLayout), LLM task-fit theme/nav refinements are respected while subsystemPolicy='flat' strips hallucinated subsystems
  let seenPayload = null;
  const advisoryOut = await generateNativePresentation({
    contract,
    labels,
    guidancePack: pack,
    direction: { practices: [{ id: 'state-feedback', use: '状态在原对象更新一次。' }] },
    async ask(_stage, _prompt, data) {
      seenPayload = data;
      const drifted = structuredClone(data.basePresentation);
      drifted.brandTitle = '精修后的双盲质检工作台';
      drifted.navigation = 'top-tabs';
      drifted.theme = { preset: 'editorial', accent: 'rose', density: 'compact', radius: 'sharp' };
      drifted.subsystems = [{ id: 'fake1', title: '伪子系统1' }, { id: 'fake2', title: '伪子系统2' }];
      drifted.views[0].group = 'fake1';
      return JSON.stringify(drifted);
    },
  });
  assert.ok(seenPayload.basePresentation);
  assert.deepEqual(seenPayload.uiPractices, [{ id: 'state-feedback', use: '状态在原对象更新一次。' }]);
  assert.equal(advisoryOut.presentation.brandTitle, '精修后的双盲质检工作台');
  assert.equal(advisoryOut.presentation.navigation, 'top-tabs');
  assert.equal(advisoryOut.presentation.theme.preset, 'editorial');
  assert.equal(advisoryOut.presentation.theme.accent, 'rose');
  assert.equal(advisoryOut.presentation.subsystems, undefined);
  assert.equal(advisoryOut.presentation.views[0].group, undefined);

  // 2b. When user explicitly requested preservedLayout, drifting LLM theme/nav is restored to user-preserved values while keeping LLM brandTitle refinement
  const preservedPack = makeSampleGuidancePack({
    uiHints: {
      ...pack.slices.uiHints,
      layoutMode: 'user-preserved',
      preservedLayout: { navigation: 'sidebar', themePreset: 'clean-saas', accent: 'indigo', density: 'comfortable', radius: 'medium' },
    },
  });
  const preservedOut = await generateNativePresentation({
    contract,
    labels,
    guidancePack: preservedPack,
    async ask(_stage, _prompt, data) {
      const drifted = structuredClone(data.basePresentation);
      drifted.brandTitle = '精修后的双盲质检工作台';
      drifted.navigation = 'top-tabs';
      drifted.theme = { preset: 'editorial', accent: 'rose', density: 'compact', radius: 'sharp' };
      return JSON.stringify(drifted);
    },
  });
  assert.equal(preservedOut.presentation.brandTitle, '精修后的双盲质检工作台');
  assert.equal(preservedOut.presentation.navigation, 'sidebar');
  assert.deepEqual(preservedOut.presentation.theme, { preset: 'clean-saas', accent: 'indigo', density: 'comfortable', radius: 'medium' });

  // 3. When lockShell=false (user explicit style L1 > L3), LLM theme/nav changes are respected
  const unlockedPack = makeSampleGuidancePack({
    uiHints: { ...pack.slices.uiHints, lockShell: false },
  });
  const unlockedOut = await generateNativePresentation({
    contract,
    labels,
    guidancePack: unlockedPack,
    async ask(_stage, _prompt, data) {
      const styled = structuredClone(data.basePresentation);
      styled.navigation = 'top-tabs';
      styled.theme = { preset: 'editorial', accent: 'rose', density: 'compact', radius: 'soft' };
      return JSON.stringify(styled);
    },
  });
  assert.equal(unlockedOut.presentation.navigation, 'top-tabs');
  assert.equal(unlockedOut.presentation.theme.accent, 'rose');
  assert.equal(unlockedOut.presentation.theme.preset, 'editorial');
});

test('low-entropy sampling: model.mjs defaults json_object to temperature=0 & seed=42, and usage.mjs forwards seed=42 and productDraft temperature=0', async t => {
  const sentBodies = [];
  const client = new OpenAIChatClient({
    apiKey: 'sk-test-low-entropy',
    fetchImpl: async (_url, init) => {
      sentBodies.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ choices: [{ message: { content: '{}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
        },
      };
    },
  });
  await client.chat([{ role: 'user', content: 'json' }], [], { responseFormat: 'json_object' });
  await client.chat([{ role: 'user', content: 'custom' }], [], { responseFormat: 'json_object', seed: 99 });
  await client.chat([{ role: 'user', content: 'optout' }], [], { responseFormat: 'json_object', seed: null });
  await client.chat([{ role: 'user', content: 'plain' }], [], {});
  assert.equal(sentBodies[0].temperature, 0);
  assert.equal(sentBodies[0].seed, 42);
  assert.equal(sentBodies[1].seed, 99);
  assert.equal(sentBodies[2].seed, undefined);
  assert.equal(sentBodies[3].temperature, 0.2);
  assert.equal(sentBodies[3].seed, undefined);

  const dir = dirname(tempFile(t));
  const seenOpts = [];
  const meter = createMeter(dir, {
    model: 'deepseek-flash',
    async chat(_turns, _tools, opts) {
      seenOpts.push(opts);
      return { content: '{}', finishReason: 'stop', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
    },
  });
  const ask = meter.forLevel('L0');
  await ask('productDraft', 'draft', { text: 'hello' });
  await ask('contract', 'compile', { text: 'hello' });
  await ask('expectation', 'verify', { text: 'hello' });
  assert.equal(seenOpts[0].temperature, 0);
  assert.equal(seenOpts[0].seed, 42);
  assert.equal(seenOpts[1].responseFormat, 'json_object');
  assert.equal(seenOpts[1].seed, 42);
  assert.equal(seenOpts[2].responseFormat, 'json_object');
  assert.equal(seenOpts[2].seed, 42);
});

test('Phase 3.5 Fix 1: usage.mjs grants intake the 300000ms long-stage timeout without altering short stages', async t => {
  const dir = dirname(tempFile(t));
  const deadlines = {};
  const meter = createMeter(dir, {
    async chat(_turns, _tools, opts) {
      deadlines.last = opts.requestTimeoutMs;
      return { content: '{}', finishReason: 'stop', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
    },
  });
  const ask = meter.forLevel('L0');
  await ask('intake', 'p', {});
  const intakeTimeout = deadlines.last;
  await ask('contract', 'p', {});
  const contractTimeout = deadlines.last;
  await ask('question', 'p', {});
  const questionTimeout = deadlines.last;
  assert.equal(intakeTimeout, 300000);
  assert.equal(contractTimeout, 300000);
  assert.equal(questionTimeout, undefined);
});

test('Phase 3.5 Fix 2: surgicalPrompt locks retry=0 to low effort, escalates retry=1 only on non-truncation, and carries interfaceRejected hint', async t => {
  const contract = makeTwoEntityContract();
  const baseArgs = {
    current: { contract, extern: {}, labels: {}, design: {} },
    result: { contract, extern: {}, labels: {}, design: {} },
    state: {},
    orchestration: {},
    compact: false,
    thin: false,
    data: { text: contract.sources[0].text },
    fullContext: () => ({}),
    effectiveFullPrompt: '',
    ready: true,
    answered: '',
    citation: '',
    guidanceRules: '',
    planNote: '',
    drafting: '',
    boostEffort: undefined,
    check: (parsed) => {
      if (parsed?.badPatch) throw Object.assign(new Error('CONTRACT_INVALID'), { code: 'CONTRACT_INVALID', diagnostic: { reason: 'bad patch' } });
      return { contract, extern: {} };
    },
  };

  // Case A: retry=0 fails with non-truncation -> retry=0 stays low (lockEffort: true), retry=1 unlocks (lockEffort: false -> high on deepseek-flash)
  const dirA = dirname(tempFile(t));
  const effortsA = [];
  const promptsA = [];
  let callA = 0;
  const meterA = createMeter(dirA, {
    model: 'deepseek-flash',
    async chat(turns, _tools, opts) {
      callA++;
      effortsA.push(opts.reasoningEffort);
      promptsA.push(turns[0].content);
      return {
        content: callA === 1 ? JSON.stringify({ badPatch: true }) : JSON.stringify({ ruleEdits: [], reason: 'verified' }),
        finishReason: 'stop',
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      };
    },
  });
  const resA = await reviseContractForAlignment({
    ...baseArgs,
    dir: dirA,
    failure: { code: 'EXPECTATION_MISMATCH', interfaceRejected: true, disagreements: [] },
    send: meterA.forLevel('L0'),
  });
  assert.equal(resA.defended, true);
  assert.deepEqual(effortsA, ['low', 'high']);
  assert.match(promptsA[0], /严禁修改任何实体\/角色\/入参\/查询投影签名/u);

  // Case B: retry=0 fails with OUTPUT_TRUNCATED -> both retry=0 and retry=1 remain locked at low effort
  const dirB = dirname(tempFile(t));
  const effortsB = [];
  let callB = 0;
  const meterB = createMeter(dirB, {
    model: 'deepseek-flash',
    async chat(_turns, _tools, opts) {
      callB++;
      effortsB.push(opts.reasoningEffort);
      if (callB === 1) {
        return { content: '{"ruleEdits":[', finishReason: 'length', usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
      }
      return { content: JSON.stringify({ ruleEdits: [], reason: 'verified' }), finishReason: 'stop', usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
    },
  });
  const resB = await reviseContractForAlignment({
    ...baseArgs,
    dir: dirB,
    failure: { code: 'EXPECTATION_MISMATCH', disagreements: [] },
    send: meterB.forLevel('L0'),
  });
  assert.equal(resB.defended, true);
  assert.deepEqual(effortsB, ['low', 'low']);
});

test('Phase 3.5 Fix 3: expectation.mjs runs blind audit on fixed.error / INTERFACE_CHANGED and retries Round 2 with interfaceRejected=true', async () => {
  const contract = makeTwoEntityContract();

  // Case A: revise returns fixed.error -> blind audit catches expectation typo on valid candidate & aligns cleanly
  const dirA = mkdtempSync(join(tmpdir(), 'aisep-fix3-err-'));
  try {
    let askCalls = 0;
    const res = await verifyExpectations({
      dir: dirA,
      candidate: { contract, extern: {} },
      sources: contract.sources,
      orchestration: {},
      async ask(_stage, _prompt, data) {
        askCalls++;
        if (askCalls === 1) {
          return JSON.stringify({
            actors: { i1: { roles: ['inspector'] }, a1: { roles: ['arbitrator'] } },
            scenarios: [{
              id: 'sc_typo',
              sources: ['s1'],
              steps: [
                { actor: 'i1', command: 'createInspection', input: { serial: 'SN-1' }, expect: { id: 1 } },
                { actor: 'i1', command: 'markDisputed', input: { id: 1 }, expect: { id: 1 } },
                { actor: 'a1', query: 'listInspections', expect: { rows: [{ _id: 1, serial: 'SN-1', status: 'open' }] } },
                { actor: 'a1', command: 'markDisputed', input: { id: 1 }, expect: { reject: 'ROLE' } },
              ],
            }],
          });
        }
        assert.equal(data.contract, undefined);
        return JSON.stringify({
          verdict: 'expectation_bug',
          reason: 'markDisputed transitions status to disputed.',
          patchedSteps: [{ scenario: 'sc_typo', step: 3, expect: { status: 'ok', rows: [{ _id: 1, serial: 'SN-1', status: 'disputed' }] } }],
        });
      },
      async revise() {
        return { error: 'CONTRACT_INVALID' };
      },
    });
    assert.equal(askCalls, 2);
    assert.equal(res.verification.aligned, true);
    assert.equal(res.verification.revisionError, undefined);
    assert.equal(res.verification.verifierSelfAudit?.status, 'corrected');
  } finally {
    rmSync(dirA, { recursive: true, force: true });
  }

  // Case B: Round 1 triggers INTERFACE_CHANGED & blind audit says contract_wrong -> does NOT break; Round 2 gets interfaceRejected=true and succeeds
  const dirB = mkdtempSync(join(tmpdir(), 'aisep-fix3-iface-retry-'));
  try {
    let askCalls = 0;
    const reviseFailures = [];
    const res = await verifyExpectations({
      dir: dirB,
      candidate: { contract, extern: {} },
      sources: contract.sources,
      orchestration: {},
      async ask() {
        askCalls++;
        if (askCalls === 1) {
          return JSON.stringify({
            actors: { i1: { roles: ['inspector'] }, a1: { roles: ['arbitrator'] } },
            scenarios: [{
              id: 'sc_need_guard',
              sources: ['s1'],
              steps: [
                { actor: 'i1', command: 'createInspection', input: { serial: 'S'.repeat(65) }, expect: { reject: 'GUARD' } },
                { actor: 'i1', command: 'createInspection', input: { serial: 'SN-1' }, expect: { id: 1 } },
                { actor: 'i1', query: 'listInspections', expect: { rows: [{ _id: 1, serial: 'SN-1', status: 'open' }] } },
                { actor: 'a1', command: 'createInspection', input: { serial: 'SN-2' }, expect: { reject: 'ROLE' } },
              ],
            }],
          });
        }
        return JSON.stringify({ verdict: 'contract_wrong', reason: 'Long serial must be rejected by guard.' });
      },
      async revise(failure) {
        reviseFailures.push(failure);
        if (reviseFailures.length === 1) {
          // Round 1 illegally changes public interface (adds a role -> INTERFACE_CHANGED)
          const badIface = structuredClone(contract);
          badIface.roles.push('auditor');
          return { contract: badIface, extern: {} };
        }
        // Round 2 obeys interfaceRejected=true and fixes only the guard
        const fixed = structuredClone(contract);
        fixed.commands[0].guard = ['and', ['gt', ['len', ['input', 'serial']], 0], ['lte', ['len', ['input', 'serial']], 64]];
        return { contract: fixed, extern: {} };
      },
    });
    assert.equal(askCalls, 2);
    assert.equal(reviseFailures.length, 2);
    assert.equal(reviseFailures[0].interfaceRejected, undefined);
    assert.equal(reviseFailures[1].interfaceRejected, true);
    assert.equal(reviseFailures[1].fixRound, 2);
    assert.equal(res.verification.aligned, true);
    assert.equal(res.verification.revisionError, undefined);
  } finally {
    rmSync(dirB, { recursive: true, force: true });
  }

  // Case C: Both Round 1 and Round 2 trigger INTERFACE_CHANGED -> ends cleanly with revisionError='INTERFACE_CHANGED'
  const dirC = mkdtempSync(join(tmpdir(), 'aisep-fix3-iface-fail-'));
  try {
    let askCalls = 0;
    let reviseCalls = 0;
    const res = await verifyExpectations({
      dir: dirC,
      candidate: { contract, extern: {} },
      sources: contract.sources,
      orchestration: {},
      async ask() {
        askCalls++;
        if (askCalls === 1) {
          return JSON.stringify({
            actors: { i1: { roles: ['inspector'] }, a1: { roles: ['arbitrator'] } },
            scenarios: [{
              id: 'sc_need_guard',
              sources: ['s1'],
              steps: [
                { actor: 'i1', command: 'createInspection', input: { serial: 'S'.repeat(65) }, expect: { reject: 'GUARD' } },
                { actor: 'i1', command: 'createInspection', input: { serial: 'SN-1' }, expect: { id: 1 } },
                { actor: 'i1', query: 'listInspections', expect: { rows: [{ _id: 1, serial: 'SN-1', status: 'open' }] } },
                { actor: 'a1', command: 'createInspection', input: { serial: 'SN-2' }, expect: { reject: 'ROLE' } },
              ],
            }],
          });
        }
        return JSON.stringify({ verdict: 'contract_wrong', reason: 'Still wrong.' });
      },
      async revise() {
        reviseCalls++;
        const badIface = structuredClone(contract);
        badIface.roles.push(`extra_${reviseCalls}`);
        return { contract: badIface, extern: {} };
      },
    });
    assert.equal(askCalls, 2);
    assert.equal(reviseCalls, 2);
    assert.equal(res.verification.aligned, false);
    assert.equal(res.verification.revisionError, 'INTERFACE_CHANGED');
  } finally {
    rmSync(dirC, { recursive: true, force: true });
  }

  // Case D: Round 1 triggers INTERFACE_CHANGED while verifier has a typo -> blind audit resolves immediately on valid candidate
  const dirD = mkdtempSync(join(tmpdir(), 'aisep-fix3-iface-audit-'));
  try {
    let askCalls = 0;
    let reviseCalls = 0;
    const res = await verifyExpectations({
      dir: dirD,
      candidate: { contract, extern: {} },
      sources: contract.sources,
      orchestration: {},
      async ask(_stage, _prompt, data) {
        askCalls++;
        if (askCalls === 1) {
          return JSON.stringify({
            actors: { i1: { roles: ['inspector'] }, a1: { roles: ['arbitrator'] } },
            scenarios: [{
              id: 'sc_iface_typo',
              sources: ['s1'],
              steps: [
                { actor: 'i1', command: 'createInspection', input: { serial: 'SN-1' }, expect: { id: 1 } },
                { actor: 'i1', command: 'markDisputed', input: { id: 1 }, expect: { id: 1 } },
                { actor: 'a1', query: 'listInspections', expect: { rows: [{ _id: 1, serial: 'SN-1', status: 'open' }] } },
                { actor: 'a1', command: 'markDisputed', input: { id: 1 }, expect: { reject: 'ROLE' } },
              ],
            }],
          });
        }
        assert.equal(data.contract, undefined);
        return JSON.stringify({
          verdict: 'expectation_bug',
          reason: 'Status became disputed after markDisputed.',
          patchedSteps: [{ scenario: 'sc_iface_typo', step: 3, expect: { status: 'ok', rows: [{ _id: 1, serial: 'SN-1', status: 'disputed' }] } }],
        });
      },
      async revise() {
        reviseCalls++;
        const badIface = structuredClone(contract);
        badIface.roles.push('extra_role');
        return { contract: badIface, extern: {} };
      },
    });
    assert.equal(askCalls, 2);
    assert.equal(reviseCalls, 1);
    assert.equal(res.verification.aligned, true);
    assert.equal(res.verification.revisionError, undefined);
    assert.equal(res.verification.verifierSelfAudit?.status, 'corrected');
  } finally {
    rmSync(dirD, { recursive: true, force: true });
  }
});

test('Phase 3.5 Fix 4: deriveDeterministicFkSubsystems, subsystemPolicy enforcement, and reconcileCanonicalEntityViews converge layout deterministically', async () => {
  // 1. Pure FK-tier derivation: 6-entity 3-tier DAG is 100% deterministic regardless of entity order
  const sixEntityContract = {
    version: 'rdl-k/1',
    roles: ['buyer', 'manager', 'warehouse'],
    entities: [
      { id: 'supplier', fields: [{ id: 'name', type: 'text', required: true }] },
      { id: 'material', fields: [{ id: 'sku', type: 'text', required: true }, { id: 'supplier_id', type: 'ref(supplier)', required: true }] },
      { id: 'warehouse_stock', fields: [{ id: 'material_id', type: 'ref(material)', required: true }, { id: 'qty', type: 'integer', required: true }] },
      { id: 'budget_pool', fields: [{ id: 'dept', type: 'text', required: true }] },
      { id: 'purchase_request', fields: [{ id: 'budget_id', type: 'ref(budget_pool)', required: true }] },
      { id: 'goods_receipt', fields: [{ id: 'request_id', type: 'ref(purchase_request)', required: true }] },
    ],
    commands: [],
    queries: [
      { id: 'q_supplier', roles: ['buyer'], entity: 'supplier', where: true, fields: ['_id', 'name'] },
      { id: 'q_material', roles: ['buyer'], entity: 'material', where: true, fields: ['_id', 'sku', 'supplier_id'] },
      { id: 'q_stock', roles: ['warehouse'], entity: 'warehouse_stock', where: true, fields: ['_id', 'material_id', 'qty'] },
      { id: 'q_budget', roles: ['manager'], entity: 'budget_pool', where: true, fields: ['_id', 'dept'] },
      { id: 'q_request', roles: ['buyer', 'manager'], entity: 'purchase_request', where: true, fields: ['_id', 'budget_id'] },
      { id: 'q_receipt', roles: ['warehouse'], entity: 'goods_receipt', where: true, fields: ['_id', 'request_id'] },
    ],
  };

  const tiers = deriveDeterministicFkSubsystems(sixEntityContract);
  assert.deepEqual(tiers, [
    { id: 'sub_tier_0', title: '基础资料', entities: ['supplier', 'budget_pool'] },
    { id: 'sub_tier_1', title: '核心单据', entities: ['material', 'purchase_request'] },
    { id: 'sub_tier_2', title: '关联流转', entities: ['warehouse_stock', 'goods_receipt'] },
  ]);

  // Reversed entity order yields exact same tier IDs, titles, and entity sets
  const reversedTiers = deriveDeterministicFkSubsystems({
    ...sixEntityContract,
    entities: [...sixEntityContract.entities].reverse(),
  });
  assert.deepEqual(
    reversedTiers.map((t) => ({ id: t.id, title: t.title, entities: [...t.entities].sort() })),
    tiers.map((t) => ({ id: t.id, title: t.title, entities: [...t.entities].sort() })),
  );

  // Flat (no FK) and pure-cycle graphs return undefined (< 2 tiers)
  assert.equal(deriveDeterministicFkSubsystems({
    entities: [{ id: 'a', fields: [{ id: 'x', type: 'text' }] }, { id: 'b', fields: [{ id: 'y', type: 'text' }] }],
  }), undefined);
  assert.equal(deriveDeterministicFkSubsystems({
    entities: [
      { id: 'a', fields: [{ id: 'b_id', type: 'ref(b)' }] },
      { id: 'b', fields: [{ id: 'a_id', type: 'ref(a)' }] },
    ],
  }), undefined);

  // 2. subsystemPolicy='fk-tier' overrides drifted LLM/design subsystems and force-binds every view.group
  const fkPack = makeSampleGuidancePack({
    uiHints: {
      patternId: 'multi-subsystem-platform',
      navigationHint: 'sidebar',
      themePreset: 'compact-erp',
      accent: 'blue',
      density: 'compact',
      radius: 'medium',
      lockShell: true,
      subsystemPolicy: 'fk-tier',
      canonicalViews: true,
    },
  });
  const fkOut = await generateNativePresentation({
    contract: sixEntityContract,
    design: { subsystems: [{ id: 'random_a', title: '随机A', entities: ['supplier'] }, { id: 'random_b', title: '随机B', entities: ['material'] }] },
    guidancePack: fkPack,
    async ask(_stage, _prompt, data) {
      const drifted = structuredClone(data.basePresentation);
      drifted.subsystems = [{ id: 'llm_1', title: '漂移1' }, { id: 'llm_2', title: '漂移2' }];
      drifted.views.forEach((v) => { v.group = 'llm_1'; });
      return JSON.stringify(drifted);
    },
  });
  assert.deepEqual(fkOut.presentation.subsystems.map((s) => s.id), ['sub_tier_0', 'sub_tier_1', 'sub_tier_2']);
  assert.equal(fkOut.presentation.views.length, 6);
  const groupByView = Object.fromEntries(fkOut.presentation.views.map((v) => [v.id, v.group]));
  assert.deepEqual(groupByView, {
    view_supplier: 'sub_tier_0',
    view_budget_pool: 'sub_tier_0',
    view_material: 'sub_tier_1',
    view_purchase_request: 'sub_tier_1',
    view_warehouse_stock: 'sub_tier_2',
    view_goods_receipt: 'sub_tier_2',
  });
  assert.equal(validatePresentation(sixEntityContract, fkOut.presentation).ok, true);

  // 3. Flat subsystem policy leaves separate task views and their role homes intact.
  const twoEnt = makeTwoEntityContract();
  twoEnt.queries.push({
    id: 'listMyInspections',
    sources: ['s1'],
    roles: ['inspector'],
    entity: 'inspection',
    where: ['eq', ['row', '_createdBy'], ['actor', 'id']],
    fields: ['_id', 'serial', 'status'],
  });
  const flatPack = makeSampleGuidancePack({
    uiHints: {
      ...makeSampleGuidancePack().slices.uiHints,
      subsystemPolicy: 'flat',
      canonicalViews: true,
      lockShell: true,
    },
  });
  const splitOut = await generateNativePresentation({
    contract: twoEnt,
    design: { subsystems: [{ id: 's1', title: '子1', entities: ['inspection'] }, { id: 's2', title: '子2', entities: ['verdict'] }] },
    guidancePack: flatPack,
    async ask() {
      return JSON.stringify({
        version: 'aisep-p/1',
        brandTitle: '双盲质检台',
        navigation: 'sidebar',
        subsystems: [{ id: 'hallucinated_1', title: '幻觉1' }, { id: 'hallucinated_2', title: '幻觉2' }],
        theme: { preset: 'clean-saas', accent: 'indigo', density: 'comfortable', radius: 'medium' },
        homeByRole: { inspector: 'view_my_inspection', arbitrator: 'view_all_inspection' },
        views: [
          {
            id: 'view_my_inspection',
            title: '我的质检',
            group: 'hallucinated_1',
            roles: ['inspector'],
            root: {
              id: 'root_my_insp',
              type: 'stack',
              dir: 'v',
              gap: 'md',
              children: [
                { id: 'm_my_cnt', type: 'metric', label: '我的单数', query: 'listMyInspections', aggregate: 'count' },
                { id: 'card_my_tbl', type: 'card', title: '我的质检表', children: [{ id: 'tbl_my', type: 'table', query: 'listMyInspections', columns: [{ field: '_id', label: '#' }, { field: 'serial', label: '编号' }] }] },
              ],
            },
          },
          {
            id: 'view_all_inspection',
            title: '全部质检',
            group: 'hallucinated_1',
            roles: ['arbitrator'],
            root: {
              id: 'root_all_insp',
              type: 'stack',
              dir: 'v',
              gap: 'md',
              children: [
                { id: 'card_all_tbl', type: 'card', title: '全部质检表', children: [{ id: 'tbl_all', type: 'table', query: 'listInspections', columns: [{ field: '_id', label: '#' }, { field: 'status', label: '状态' }] }] },
              ],
            },
          },
          {
            id: 'view_verdict',
            title: '裁决记录',
            group: 'hallucinated_2',
            roles: ['arbitrator'],
            root: {
              id: 'root_verdict',
              type: 'stack',
              dir: 'v',
              gap: 'md',
              children: [
                { id: 'card_verdict', type: 'card', title: '裁决列表', children: [{ id: 'tbl_verdict', type: 'table', query: 'listVerdicts', columns: [{ field: '_id', label: '#' }, { field: 'note', label: '意见' }] }] },
              ],
            },
          },
        ],
      });
    },
  });
  assert.equal(splitOut.presentation.subsystems, undefined);
  assert.ok(splitOut.presentation.views.every((v) => v.group === undefined));
  assert.equal(splitOut.presentation.views.length, 3);
  assert.deepEqual(splitOut.presentation.views.map(view => view.id), ['view_my_inspection', 'view_all_inspection', 'view_verdict']);
  assert.equal(splitOut.presentation.homeByRole.inspector, 'view_my_inspection');
  assert.equal(splitOut.presentation.homeByRole.arbitrator, 'view_all_inspection');
  assert.equal(validatePresentation(twoEnt, splitOut.presentation).ok, true);

  // 4. Negative case: lockShell=false does NOT forcibly merge split views & subsystemPolicy='design' preserves design.subsystems
  const designUnlockedPack = makeSampleGuidancePack({
    uiHints: {
      ...makeSampleGuidancePack().slices.uiHints,
      lockShell: false,
      subsystemPolicy: 'design',
    },
  });
  const keptSplit = await generateNativePresentation({
    contract: twoEnt,
    design: { subsystems: [{ id: 'd1', title: '设计子1', entities: ['inspection'] }, { id: 'd2', title: '设计子2', entities: ['verdict'] }] },
    guidancePack: designUnlockedPack,
    async ask() {
      return JSON.stringify({
        version: 'aisep-p/1',
        brandTitle: '自定义工作台',
        navigation: 'top-tabs',
        theme: { preset: 'editorial', accent: 'rose', density: 'compact', radius: 'soft' },
        views: [
          { id: 'v1', title: '我的', roles: ['inspector'], root: { id: 'r1', type: 'stack', dir: 'v', children: [{ id: 't1', type: 'table', query: 'listMyInspections', columns: [{ field: '_id', label: '#' }] }] } },
          { id: 'v2', title: '全部', roles: ['arbitrator'], root: { id: 'r2', type: 'stack', dir: 'v', children: [{ id: 't2', type: 'table', query: 'listInspections', columns: [{ field: '_id', label: '#' }] }] } },
          { id: 'v3', title: '裁决', roles: ['arbitrator'], root: { id: 'r3', type: 'stack', dir: 'v', children: [{ id: 't3', type: 'table', query: 'listVerdicts', columns: [{ field: '_id', label: '#' }] }] } },
        ],
      });
    },
  });
  assert.equal(keptSplit.presentation.views.length, 3);
  assert.deepEqual(keptSplit.presentation.subsystems.map((s) => s.id), ['d1', 'd2']);
  assert.equal(typeof reconcileCanonicalEntityViews, 'function');

  // 5. Regression: inheritPreservedArtifacts must NOT backfill design.subsystems when suppressSubsystems=true or views are ungrouped
  const { inheritPreservedArtifacts } = await import('../orchestration/execution-core.mjs');
  const flatPage = {
    html: '<html></html>',
    presentation: {
      version: 'aisep-p/1',
      navigation: 'sidebar',
      views: [{ id: 'v_insp', title: '记录', roles: ['inspector'], root: { id: 'r1', type: 'stack', dir: 'v', children: [] } }],
    },
  };
  const designWithRandomSubs = {
    subsystems: [
      { id: 's1', title: '子1', entities: ['inspection'] },
      { id: 's2', title: '子2', entities: ['verdict'] },
    ],
  };
  const flatInherited = inheritPreservedArtifacts({
    page: flatPage,
    design: designWithRandomSubs,
    reusedView: false,
    suppressSubsystems: true,
  });
  assert.equal(flatInherited.page.presentation.subsystems, undefined);
  const ungroupedInherited = inheritPreservedArtifacts({
    page: flatPage,
    design: designWithRandomSubs,
    reusedView: false,
    suppressSubsystems: false,
  });
  assert.equal(ungroupedInherited.page.presentation.subsystems, undefined);
  const groupedPage = {
    html: '<html></html>',
    presentation: {
      version: 'aisep-p/1',
      navigation: 'sidebar',
      views: [{ id: 'v_insp', title: '记录', group: 's1', roles: ['inspector'], root: { id: 'r1', type: 'stack', dir: 'v', children: [] } }],
    },
  };
  const groupedInherited = inheritPreservedArtifacts({
    page: groupedPage,
    design: designWithRandomSubs,
    reusedView: false,
    suppressSubsystems: false,
  });
  assert.deepEqual(groupedInherited.page.presentation.subsystems.map((s) => s.id), ['s1', 's2']);
});
