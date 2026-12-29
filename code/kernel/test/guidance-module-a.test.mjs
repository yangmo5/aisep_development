import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  formatContractGuidance,
  formatUiGuidance,
  formatVerificationGuidance,
  formatWavePlanGuidance,
} from '../gen/guidance-prompt.mjs';
import { reviewProduct } from '../gen/product-intake.mjs';
import { generateContract, generateUi } from '../gen/pipeline.mjs';
import { compileLargeColdStart } from '../gen/cold-start-decomposer.mjs';
import { publicInput, verifyExpectations } from '../gen/expectation.mjs';
import { generateNativePresentation } from '../gen/presentation-gen.mjs';
import { deriveFallbackPresentation, validatePresentation } from '../dsl/presentation.mjs';
import { checked, materialize, receive } from '../gen/contract-helpers.mjs';
import { createMeter } from '../gen/usage.mjs';
import { OpenAIChatClient } from '../../server/model.mjs';
import { tempFile } from './database.mjs';

function makeSampleGuidancePack(overrides = {}) {
  return {
    schema: 'aisep-guidance-pack/1',
    round: 0,
    specNumber: 0,
    packHash: 'abc123',
    slices: {
      intakeChecks: [
        { sourceId: 'security_review', text: '核实双方独立提交前是否互不可见' },
        { sourceId: 'enterprise_workflow_app', text: '核实终态记录是否禁止再次编辑' },
      ],
      contractRules: [
        { sourceId: 'security_review', kind: 'boundary', text: '双盲复核：两人提交前互不可见且禁止重复提交。' },
        { sourceId: 'enterprise_workflow_app', kind: 'rule', text: '状态流转须带显式 guard，终态锁定禁止回退。' },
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

  assert.match(c, /L1原话 > L2实答 > L3工程指导 > L4默认补全/u);
  assert.match(c, /双盲复核/u);
  assert.ok(c.length > 0 && c.length <= 900);
  assert.ok(w.length > 0 && w.length <= 300);
  assert.ok(v.length > 0 && v.length <= 900);
  assert.ok(u.length > 0 && u.length <= 500);
  assert.match(u, /锁定壳层基准.*navigation=sidebar/u);

  // Oversized inputs remain strictly within budgets
  const huge = makeSampleGuidancePack({
    contractRules: Array.from({ length: 20 }, (_, i) => ({ sourceId: `r${i}`, kind: 'rule', text: `边界规则_${i}_` + '甲'.repeat(80) })),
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
  assert.ok(formatContractGuidance(huge).length <= 900);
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
  const firstTableCard = base.views[0].root.children.find((n) => n.type === 'card');
  assert.equal(firstTableCard.headerActions[0].type, 'modal');
  assert.equal(validatePresentation(contract, base).ok, true);

  // 2. When lockShell=true, drifting LLM theme/nav/subsystems are locked back to L3 while preserving LLM brandTitle refinement
  let seenPayload = null;
  const lockedOut = await generateNativePresentation({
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
  assert.equal(lockedOut.presentation.brandTitle, '精修后的双盲质检工作台');
  assert.equal(lockedOut.presentation.navigation, 'sidebar');
  assert.deepEqual(lockedOut.presentation.theme, { preset: 'clean-saas', accent: 'indigo', density: 'comfortable', radius: 'medium' });
  assert.equal(lockedOut.presentation.subsystems, undefined);
  assert.equal(lockedOut.presentation.views[0].group, undefined);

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
