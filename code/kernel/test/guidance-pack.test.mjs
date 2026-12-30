import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getTemplateById,
  getTemplateCatalogSummary,
  selectRelevantTemplates,
} from '../../server/knowledge/template-index.mjs';
import {
  getUiPatternCatalog,
  selectUiPattern,
} from '../../server/knowledge/ui-pattern-library.mjs';
import {
  assembleGuidancePack,
  GUIDANCE_PACK_SCHEMA,
  GUIDANCE_PRECEDENCE,
  persistGuidancePack,
  readOrAssembleGuidancePack,
  summarizeGuidancePack,
} from '../../server/knowledge/guidance-pack.mjs';
import {
  adaptProjectPractices,
  proposeLibraryCandidate,
  reviewLibraryCandidate,
} from '../../server/knowledge/practice-adaptation.mjs';

const TEMPLATE_ROOT = new URL('../../software_engineering_templates/', import.meta.url);

const SAMPLE_1_TEXT =
  '做一个二手手机双盲质检与仲裁复核系统：收货员登记待检设备，两名质检员分别独立录入检测项、成色分级与质检证据；双方提交前互不可见且禁止同一质检员重复提交；两人结论一致自动通过并锁定终态，存在分歧自动转入待主管复核仲裁状态，由主管给出终裁；终态锁定后禁止修改检测证据，保留完整合规证据与操作审计。';

const SAMPLE_1_CONTRACT = {
  roles: ['receiver', 'inspector', 'supervisor'],
  entities: [
    {
      id: 'device_case',
      fields: [
        { id: 'serial_no', type: 'text' },
        { id: 'status', type: 'enum', values: ['pending', 'in_review', 'disputed', 'approved', 'rejected'] },
        { id: 'final_grade', type: 'text' },
      ],
    },
    {
      id: 'inspection_record',
      fields: [
        { id: 'case_id', type: 'ref(device_case)' },
        { id: 'inspector_id', type: 'text' },
        { id: 'grade', type: 'enum', values: ['A', 'B', 'C'] },
        { id: 'evidence_note', type: 'text' },
      ],
    },
  ],
  commands: [
    { id: 'register_device', roles: ['receiver'], guard: true, effects: [{ entity: 'device_case' }] },
    { id: 'submit_inspection', roles: ['inspector'], target: { entity: 'device_case' }, guard: ['eq', 'status', 'in_review'], effects: [{ entity: 'inspection_record' }] },
    { id: 'arbitrate_case', roles: ['supervisor'], target: { entity: 'device_case' }, guard: ['eq', 'status', 'disputed'], effects: [{ entity: 'device_case' }] },
  ],
  queries: [
    { id: 'list_cases', roles: ['receiver', 'inspector', 'supervisor'] },
    { id: 'list_own_inspections', roles: ['inspector'] },
  ],
  invariants: [{ id: 'no_duplicate_inspector_review' }],
  scenarios: [{ id: 'blind_isolation_and_arbitration', steps: [{ expect: { status: 'denied' } }] }],
};

const SAMPLE_2_TEXT =
  '构建一套6实体企业采购与库存管控 ERP 平台：包含供应商主档、物料目录、仓库库存台账、部门预算池、采购申请审批单与入库收货单。采购员提交采购申请时须校验部门预算累计不超额并按金额门槛路由审批，审批通过后仓管按单收货入库原子更新可用库存，禁止同一收货单重复过账。';

const SAMPLE_2_CONTRACT = {
  roles: ['buyer', 'manager', 'warehouse'],
  entities: [
    { id: 'supplier', fields: [{ id: 'name', type: 'text' }] },
    { id: 'material', fields: [{ id: 'sku', type: 'text' }, { id: 'supplier_id', type: 'ref(supplier)' }] },
    { id: 'warehouse_stock', fields: [{ id: 'material_id', type: 'ref(material)' }, { id: 'on_hand', type: 'integer' }, { id: 'reserved', type: 'integer' }] },
    { id: 'budget_pool', fields: [{ id: 'dept', type: 'text' }, { id: 'limit_amount', type: 'integer' }, { id: 'status', type: 'enum', values: ['active', 'frozen'] }] },
    { id: 'purchase_request', fields: [{ id: 'budget_id', type: 'ref(budget_pool)' }, { id: 'amount', type: 'integer' }, { id: 'status', type: 'enum', values: ['draft', 'pending', 'approved', 'rejected'] }] },
    { id: 'goods_receipt', fields: [{ id: 'request_id', type: 'ref(purchase_request)' }, { id: 'qty', type: 'integer' }, { id: 'status', type: 'enum', values: ['posted'] }] },
  ],
  commands: [
    { id: 'submit_purchase_request', roles: ['buyer'], target: { entity: 'purchase_request' }, guard: ['and', ['exists', 'budget_pool'], ['le', ['sum', 'purchase_request'], 10000]], effects: [{ entity: 'purchase_request' }] },
    { id: 'approve_purchase_request', roles: ['manager'], target: { entity: 'purchase_request' }, guard: ['eq', 'status', 'pending'], effects: [{ entity: 'purchase_request' }] },
    { id: 'post_goods_receipt', roles: ['warehouse'], target: { entity: 'goods_receipt' }, guard: ['exists', 'purchase_request'], effects: [{ entity: 'warehouse_stock' }] },
  ],
  queries: [{ id: 'list_stock', roles: ['buyer', 'manager', 'warehouse'] }],
  invariants: [{ id: 'stock_non_negative' }, { id: 'budget_cap' }],
  scenarios: [{ id: 'budget_and_receipt_replay', steps: [{ expect: { status: 'denied' } }] }],
};

test('all 59 templates are parsed read-only with exact category counts, 33 extra clauses, and zero-byte tampering', () => {
  const summary = getTemplateCatalogSummary();
  assert.equal(summary.total, 59);
  assert.deepEqual(summary.byCategory, { A: 8, B: 15, C: 14, D: 12, E: 10 });

  const moduleACount = summary.entries.filter((e) => e.layer === 'module-a').length;
  const moduleBCCount = summary.entries.filter((e) => e.layer === 'module-bc').length;
  const scopeOnly = summary.entries.filter((e) => e.layer === 'scope-review-only');
  assert.equal(moduleACount, 25);
  assert.equal(moduleBCCount, 33);
  assert.deepEqual(scopeOnly.map((e) => e.id), ['mobile_app']);

  const extraClauseTotal = summary.entries.reduce((acc, e) => acc + e.extraClauses.length, 0);
  assert.equal(extraClauseTotal, 33);

  const registry = JSON.parse(readFileSync(new URL('registry.json', TEMPLATE_ROOT), 'utf8'));
  assert.equal(registry.templates.length, 59);

  for (const reg of registry.templates) {
    const raw = readFileSync(new URL(reg.path, TEMPLATE_ROOT));
    const actualHash = createHash('sha256').update(raw).digest('hex');
    assert.equal(actualHash, reg.sourceHash, `Template ${reg.id} bytes must remain untouched`);

    const parsed = getTemplateById(reg.id);
    assert.ok(parsed, `Parsed template missing for ${reg.id}`);
    assert.ok(parsed.sections.appliesWhen.length > 0, `Applies When missing for ${reg.id}`);
    assert.ok(parsed.sections.decisionRules.length > 0, `Decision rules missing for ${reg.id}`);
    assert.ok(parsed.sections.ambiguities.length > 0, `Ambiguities missing for ${reg.id}`);
    assert.ok(parsed.sections.workedExample.length > 0, `Worked example missing for ${reg.id}`);
    assert.ok(parsed.sections.boundaryCheck.length > 0, `Boundary check missing for ${reg.id}`);
    assert.ok(parsed.sections.changeReview.length > 0, `Change review missing for ${reg.id}`);
    assert.ok(parsed.sections.deliveryEvidence.length > 0, `Delivery evidence missing for ${reg.id}`);
    if (reg.id === 'runnable_acceptance') {
      assert.deepEqual(Object.keys(parsed.sections.standardClauses), ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8']);
    } else {
      assert.ok(parsed.sections.expectedFields.length > 0, `Expected fields missing for ${reg.id}`);
    }
  }
});

test('mobile_app is strictly blocked from automatic selection and negated templates are excluded', () => {
  const mobileRes = selectRelevantTemplates({
    text: '做一个支持 Android 和 iOS 手机移动端的二手手机质检平台，不要报销流程，不做合同评审。',
  });
  const allSelectedIds = [...mobileRes.moduleA, ...mobileRes.moduleBC].map((t) => t.id);
  assert.ok(!allSelectedIds.includes('mobile_app'), 'mobile_app must never be auto-selected');
  assert.ok(mobileRes.excluded.some((e) => e.id === 'mobile_app' && e.reason === 'manual-scope-review-only'));
  assert.ok(!allSelectedIds.includes('expense_reimbursement'));
  assert.ok(!allSelectedIds.includes('contract_review'));
  assert.ok(mobileRes.excluded.some((e) => e.id === 'expense_reimbursement' && e.reason === 'excluded-by-text'));
  assert.ok(mobileRes.excluded.some((e) => e.id === 'contract_review' && e.reason === 'excluded-by-text'));
});

test('UI pattern catalog verifies manifest SHA-256 and selects all 6 advisory cards + explicit user-preserved layout', () => {
  const catalog = getUiPatternCatalog();
  assert.equal(catalog.current, '1.0.0');
  assert.equal(catalog.patterns.length, 6);
  for (const card of catalog.patterns) {
    assert.ok(['modal', 'inline-console'].includes(card.createPlacement), `Unexpected createPlacement: ${card.createPlacement}`);
    assert.ok(['rowActions', 'console-buttons'].includes(card.rowActionPlacement), `Unexpected rowActionPlacement: ${card.rowActionPlacement}`);
    assert.ok(card.title && card.titleEn && card.appliesWhen && card.layoutGuidelines.length >= 2);
  }

  // 1. single-user-utility
  const p1 = selectUiPattern({
    text: '个人待办清单工具',
    contract: { roles: ['owner'], entities: [{ id: 'item', fields: [{ id: 'title', type: 'text' }] }], commands: [] },
  });
  assert.equal(p1.patternId, 'single-user-utility');
  assert.equal(p1.navigation, 'single');
  assert.equal(p1.themePreset, 'clean-saas');
  assert.equal(p1.accent, 'blue');
  assert.equal(p1.density, 'comfortable');
  assert.equal(p1.radius, 'medium');
  assert.equal(p1.lockShell, false);
  assert.equal(p1.layoutMode, 'suggested');

  // 2. record-ledger-crud
  const p2 = selectUiPattern({
    text: '客户、项目与资料三张记录台账',
    contract: {
      roles: ['admin'],
      entities: [{ id: 'a', fields: [] }, { id: 'b', fields: [] }, { id: 'c', fields: [] }],
      commands: [],
    },
  });
  assert.equal(p2.patternId, 'record-ledger-crud');
  assert.equal(p2.navigation, 'sidebar');
  assert.equal(p2.accent, 'blue');
  assert.equal(p2.lockShell, false);
  assert.equal(p2.layoutMode, 'suggested');

  // 3. role-workflow-review (Sample 1)
  const p3 = selectUiPattern({ text: SAMPLE_1_TEXT, contract: SAMPLE_1_CONTRACT });
  assert.equal(p3.patternId, 'role-workflow-review');
  assert.equal(p3.navigation, 'sidebar');
  assert.equal(p3.themePreset, 'clean-saas');
  assert.equal(p3.accent, 'indigo');
  assert.equal(p3.density, 'comfortable');
  assert.equal(p3.lockShell, false);
  assert.equal(p3.layoutMode, 'suggested');
  assert.equal(p3.userExplicitStyle, false);

  // 4. multi-subsystem-platform (Sample 2)
  const p4 = selectUiPattern({
    text: SAMPLE_2_TEXT,
    contract: SAMPLE_2_CONTRACT,
    design: { subsystems: [{ id: 'procurement' }, { id: 'inventory' }] },
  });
  assert.equal(p4.patternId, 'multi-subsystem-platform');
  assert.equal(p4.navigation, 'sidebar');
  assert.equal(p4.themePreset, 'compact-erp');
  assert.equal(p4.accent, 'blue');
  assert.equal(p4.density, 'compact');
  assert.equal(p4.lockShell, false);
  assert.equal(p4.layoutMode, 'suggested');

  // 5. stateful-console
  const p5 = selectUiPattern({
    text: '值班调度控制台：操作员和管理员切换工位在线/离线状态',
    contract: {
      roles: ['operator', 'admin'],
      entities: [{ id: 'station', fields: [{ id: 'state', type: 'enum', values: ['online', 'offline'] }] }],
      commands: [{ id: 'toggle_station', roles: ['operator', 'admin'], target: { entity: 'station' }, guard: true }],
    },
  });
  assert.equal(p5.patternId, 'stateful-console');
  assert.equal(p5.navigation, 'top-tabs');
  assert.equal(p5.accent, 'emerald');
  assert.equal(p5.lockShell, false);
  assert.equal(p5.layoutMode, 'suggested');

  // 6. live-interactive-console (contract + cold-start text-estimate)
  const p6Contract = selectUiPattern({
    text: '实时双侧计数操作台，点击按钮实时累加并可重置开启新一轮',
    contract: {
      roles: ['operator'],
      entities: [{
        id: 'session',
        fields: [
          { id: 'valueA', type: 'integer' },
          { id: 'valueB', type: 'integer' },
          { id: 'status', type: 'enum', values: ['active', 'locked'] },
        ],
      }],
      commands: [
        { id: 'addA', roles: ['operator'], target: { entity: 'session', by: 'sessionId' }, input: [{ id: 'sessionId', type: 'ref(session)', required: true }] },
        { id: 'addB', roles: ['operator'], target: { entity: 'session', by: 'sessionId' }, input: [{ id: 'sessionId', type: 'ref(session)', required: true }] },
        { id: 'resetSession', roles: ['operator'], input: [] },
      ],
    },
  });
  assert.equal(p6Contract.patternId, 'live-interactive-console');
  assert.equal(p6Contract.navigation, 'single');
  assert.equal(p6Contract.themePreset, 'clean-saas');
  assert.equal(p6Contract.accent, 'emerald');
  assert.equal(p6Contract.createPlacement, 'inline-console');
  assert.equal(p6Contract.rowActionPlacement, 'console-buttons');
  assert.equal(p6Contract.lockShell, false);
  assert.equal(p6Contract.layoutMode, 'suggested');

  const p6Text = selectUiPattern({
    text: '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。',
  });
  assert.equal(p6Text.patternId, 'live-interactive-console');
  assert.equal(p6Text.navigation, 'single');
  assert.equal(p6Text.createPlacement, 'inline-console');
  assert.equal(p6Text.rowActionPlacement, 'console-buttons');
  assert.equal(p6Text.lockShell, false);

  // Explicit user style is captured into preservedLayout without locking L3 defaults
  const explicitZh = selectUiPattern({
    text: `${SAMPLE_1_TEXT} 界面主题色用玫红色，导航改成顶部标签。`,
    contract: SAMPLE_1_CONTRACT,
  });
  assert.equal(explicitZh.userExplicitStyle, true);
  assert.equal(explicitZh.lockShell, false);
  assert.equal(explicitZh.layoutMode, 'user-preserved');
  assert.equal(explicitZh.preservedLayout.accent, 'rose');
  assert.equal(explicitZh.preservedLayout.navigation, 'top-tabs');

  const explicitEn = selectUiPattern({
    text: 'Build a role review workbench with an editorial theme and amber accent.',
    contract: SAMPLE_1_CONTRACT,
  });
  assert.equal(explicitEn.userExplicitStyle, true);
  assert.equal(explicitEn.lockShell, false);
  assert.equal(explicitEn.layoutMode, 'user-preserved');
  assert.equal(explicitEn.preservedLayout.themePreset, 'editorial');
  assert.equal(explicitEn.preservedLayout.accent, 'amber');
});

test('Sample 1 deterministic retrieval hits security_review, enterprise_workflow_app, compliance_evidence + independent-reviews & blind-review rules', () => {
  const sel = selectRelevantTemplates({ text: SAMPLE_1_TEXT, contract: SAMPLE_1_CONTRACT });
  assert.ok(sel.moduleA.length <= 3);
  assert.ok(sel.moduleBC.length <= 3);
  const aIds = sel.moduleA.map((t) => t.id);
  assert.ok(aIds.includes('security_review'), `Expected security_review in ${JSON.stringify(aIds)}`);
  assert.ok(aIds.includes('enterprise_workflow_app'), `Expected enterprise_workflow_app in ${JSON.stringify(aIds)}`);
  assert.ok(aIds.includes('compliance_evidence'), `Expected compliance_evidence in ${JSON.stringify(aIds)}`);
  assert.ok(sel.matchedClauses.some((c) => c.clauseId === 'security_review:independent-reviews'));
  assert.ok(sel.excluded.some((e) => e.id === 'mobile_app' && e.reason === 'manual-scope-review-only'));

  const pack = assembleGuidancePack({ text: SAMPLE_1_TEXT, spec: { number: 1, contract: SAMPLE_1_CONTRACT } });
  assert.equal(pack.schema, GUIDANCE_PACK_SCHEMA);
  assert.deepEqual(pack.precedence, [...GUIDANCE_PRECEDENCE]);
  assert.equal(pack.layers.L1.totalTemplates, 59);
  assert.equal(pack.layers.L1.totalPractices, 24);
  assert.equal(pack.layers.L1.totalUiPatterns, 6);
  assert.equal(pack.layers.L2.matchedUiPattern.patternId, 'role-workflow-review');
  assert.equal(pack.slices.uiHints.lockShell, false);
  assert.equal(pack.slices.uiHints.layoutMode, 'suggested');
  assert.equal(pack.slices.uiHints.accent, 'indigo');

  const contractRuleText = pack.slices.contractRules.map((r) => `${r.sourceId}:${r.text}`).join('\n');
  // The source is retained, but a matched template is not itself a policy.
  assert.ok(pack.layers.L2.matchedClauses.some((c) => c.clauseId === 'security_review:independent-reviews'));
  assert.match(contractRuleText, /已确定.*条件/u);
  assert.ok(
    pack.slices.contractRules.some((r) => r.sourceId.includes('scoped-visibility') || r.sourceId === 'security_review'),
    'contractRules must carry scoped-visibility rule',
  );
  assert.ok(
    pack.slices.contractRules.some((r) => r.sourceId.includes('guarded-transitions') || r.sourceId.includes('guarded-workflow')),
    'contractRules must carry guarded-transitions rule',
  );

  const verifyText = pack.slices.verificationChecks.map((v) => `${v.sourceId}:${v.text}`).join('\n');
  assert.match(verifyText, /原话和真实实答/u);
  assert.match(verifyText, /暂定项.*不是用户决定/u);

  // Strict slice budgets
  assert.ok(pack.slices.intakeChecks.length <= 4);
  assert.ok(pack.slices.intakeChecks.reduce((n, x) => n + x.text.length, 0) <= 500);
  assert.ok(pack.slices.contractRules.length <= 6);
  assert.ok(pack.slices.contractRules.reduce((n, x) => n + x.text.length, 0) <= 900);
  assert.ok(pack.slices.verificationChecks.length <= 6);
  assert.ok(pack.slices.verificationChecks.reduce((n, x) => n + x.text.length, 0) <= 900);

  // Module B/C process hints
  assert.ok(pack.slices.processHints.templateEdges.some((e) => e.sourceComponent === 'ARCH-SECURITY' && e.targetComponent === 'QA-QUALITY'));
  assert.ok(pack.slices.processHints.templateEdges.some((e) => e.sourceComponent === 'ARCH-WORKFLOW' && e.targetComponent === 'QA-SCENARIOS'));
  assert.ok(pack.slices.processHints.deliveryEvidence.length > 0);
});

test('Sample 2 deterministic retrieval hits inventory_management, procurement_approval, enterprise_workflow_app & compact-erp shell', () => {
  const sel = selectRelevantTemplates({ text: SAMPLE_2_TEXT, contract: SAMPLE_2_CONTRACT });
  assert.ok(sel.moduleA.length <= 3);
  assert.ok(sel.moduleBC.length <= 3);
  const aIds = sel.moduleA.map((t) => t.id);
  assert.ok(aIds.includes('inventory_management'), `Expected inventory_management in ${JSON.stringify(aIds)}`);
  assert.ok(aIds.includes('procurement_approval'), `Expected procurement_approval in ${JSON.stringify(aIds)}`);
  assert.ok(aIds.includes('enterprise_workflow_app'), `Expected enterprise_workflow_app in ${JSON.stringify(aIds)}`);

  const pack = assembleGuidancePack({
    text: SAMPLE_2_TEXT,
    spec: {
      number: 1,
      contract: SAMPLE_2_CONTRACT,
      presentation: { subsystems: [{ id: 'procurement' }, { id: 'inventory' }] },
    },
  });
  assert.equal(pack.slices.uiHints.patternId, 'multi-subsystem-platform');
  assert.equal(pack.slices.uiHints.themePreset, 'compact-erp');
  assert.equal(pack.slices.uiHints.density, 'compact');
  assert.equal(pack.slices.uiHints.navigationHint, 'sidebar');
  assert.equal(pack.slices.uiHints.lockShell, false);
  assert.equal(pack.slices.uiHints.layoutMode, 'suggested');
  assert.ok(pack.slices.processHints.templateEdges.some((e) => e.sourceComponent === 'ARCH-DOMAIN' && e.targetComponent === 'BE-ENGINE'));
  assert.ok(pack.slices.processHints.templateEdges.some((e) => e.sourceComponent === 'ARCH-WORKFLOW' && e.targetComponent === 'QA-SCENARIOS'));
});

test('readOrAssembleGuidancePack never creates kernel/ directory on empty project, caches persisted pack, and refreshes on L3/L4 evolution', () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'gp-test-'));
  const emptyProjectDir = join(temp.path, 'project-empty');
  const dataRoot = join(temp.path, 'data-root');

  // 1. Read-only on non-existent project dir must NOT create kernel/
  const emptyPack = readOrAssembleGuidancePack(emptyProjectDir, { dataRoot, turns: [] });
  assert.equal(emptyPack.schema, GUIDANCE_PACK_SCHEMA);
  assert.equal(emptyPack.round, 0);
  assert.equal(emptyPack.specNumber, 0);
  assert.equal(existsSync(join(emptyProjectDir, 'kernel')), false, 'readOrAssembleGuidancePack must never create kernel/ directory');

  // 2. Explicit persist writes atomically and subsequent read returns cached copy
  const activeSpec = { number: 1, contract: SAMPLE_1_CONTRACT };
  const initialPack = assembleGuidancePack({
    text: SAMPLE_1_TEXT,
    spec: activeSpec,
    projectDir: emptyProjectDir,
    dataRoot,
  });
  const savedPath = persistGuidancePack(emptyProjectDir, initialPack);
  assert.ok(existsSync(savedPath));

  const cachedPack = readOrAssembleGuidancePack(emptyProjectDir, {
    dataRoot,
    activeSpec,
    turns: [{ text: SAMPLE_1_TEXT }],
  });
  assert.equal(cachedPack.packHash, initialPack.packHash);
  assert.equal(cachedPack.assembledAt, initialPack.assembledAt);

  // 3. L3 adaptation & L4 curated promotion bump editions and invalidate cache cleanly
  adaptProjectPractices(emptyProjectDir, { spec: activeSpec, projectId: 'sample-1' });
  const proposed = proposeLibraryCandidate(dataRoot, {
    title: '双盲质检分歧仲裁守卫模式',
    scope: '双盲质检复核与仲裁工作流适用',
    guidance: '质检员提交前互不可见，分歧自动进入主管仲裁队列并锁定历史证据。',
  });
  reviewLibraryCandidate(dataRoot, proposed.candidate.id, { decision: 'approved', note: 'Verified across reviews' });

  const refreshed = readOrAssembleGuidancePack(emptyProjectDir, {
    dataRoot,
    activeSpec,
    turns: [{ text: SAMPLE_1_TEXT }],
  });
  assert.equal(refreshed.round, 1);
  assert.equal(refreshed.layers.L3.round, 1);
  assert.ok(refreshed.layers.L3.localRules.length > 0);
  assert.equal(refreshed.layers.L4.libraryEdition, 2);
  assert.ok(refreshed.layers.L4.matchedCurated.length >= 1);

  const summary = summarizeGuidancePack(refreshed);
  assert.equal(summary.packHash, refreshed.packHash);
  assert.equal(summary.patternId, 'role-workflow-review');
  assert.ok(summary.matchedTemplates.includes('security_review'));
});

test('uiHints sets deterministic subsystemPolicy (flat / fk-tier / design) without forced canonicalViews or lockShell', () => {
  // 1. <= 5 entities without explicit subsystem wording -> flat + advisory layout (no forced lockShell / canonicalViews)
  const s1Sel = selectUiPattern({ text: SAMPLE_1_TEXT, contract: SAMPLE_1_CONTRACT });
  assert.equal(s1Sel.explicitSubsystems, false);
  assert.equal(s1Sel.subsystemPolicy, 'flat');
  const s1Pack = assembleGuidancePack({ text: SAMPLE_1_TEXT, spec: { number: 1, contract: SAMPLE_1_CONTRACT } });
  assert.equal(s1Pack.slices.uiHints.subsystemPolicy, 'flat');
  assert.equal(s1Pack.slices.uiHints.lockShell, false);
  assert.equal(s1Pack.slices.uiHints.canonicalViews, undefined);

  // 2. >= 6 entities without explicit subsystem wording -> fk-tier + advisory layout
  const s2Sel = selectUiPattern({ text: SAMPLE_2_TEXT, contract: SAMPLE_2_CONTRACT });
  assert.equal(s2Sel.explicitSubsystems, false);
  assert.equal(s2Sel.subsystemPolicy, 'fk-tier');
  const s2Pack = assembleGuidancePack({ text: SAMPLE_2_TEXT, spec: { number: 1, contract: SAMPLE_2_CONTRACT } });
  assert.equal(s2Pack.slices.uiHints.subsystemPolicy, 'fk-tier');
  assert.equal(s2Pack.slices.uiHints.lockShell, false);
  assert.equal(s2Pack.slices.uiHints.canonicalViews, undefined);

  // 3. Explicit subsystem wording (zh or en) -> design (preserves design.subsystems)
  const explicitZh = selectUiPattern({
    text: `${SAMPLE_1_TEXT} 请按【子系统】划分为收货子系统与质检子系统。`,
    contract: SAMPLE_1_CONTRACT,
  });
  assert.equal(explicitZh.explicitSubsystems, true);
  assert.equal(explicitZh.subsystemPolicy, 'design');

  const explicitEn = selectUiPattern({
    text: 'Build a platform split into two subsystems for procurement and stock.',
    contract: SAMPLE_2_CONTRACT,
  });
  assert.equal(explicitEn.explicitSubsystems, true);
  assert.equal(explicitEn.subsystemPolicy, 'design');

  // 4. Explicit user style records preservedLayout while leaving lockShell false
  const explicitPack = assembleGuidancePack({
    text: `${SAMPLE_1_TEXT} 界面主题色用玫红色。`,
    spec: { number: 1, contract: SAMPLE_1_CONTRACT },
  });
  assert.equal(explicitPack.slices.uiHints.lockShell, false);
  assert.equal(explicitPack.slices.uiHints.layoutMode, 'user-preserved');
  assert.equal(explicitPack.slices.uiHints.preservedLayout?.accent, 'rose');
  assert.equal(explicitPack.slices.uiHints.canonicalViews, undefined);
});

test('practice edition 2.3.0 retrieves general software topics by task and excludes profile practices for anonymous boxes', () => {
  const dirPack = assembleGuidancePack({
    text: '做一个公司内部通讯录，姓名取自组织名录，头像允许个人调整，支持检索筛选。',
  });
  assert.equal(dirPack.sources.practicesEdition, '2.3.0');
  assert.equal(dirPack.layers.L1.totalPractices, 24);
  const dirIds = dirPack.layers.L2.matchedPractices.map((p) => p.id);
  assert.ok(dirIds.includes('identity-profile'), `Expected identity-profile in ${JSON.stringify(dirIds)}`);
  assert.ok(dirIds.includes('search-filter'), `Expected search-filter in ${JSON.stringify(dirIds)}`);

  const anonPack = assembleGuidancePack({
    text: '我们内部想要个匿名意见箱，强调浏览时不能看到提交者的身份和头像。',
  });
  const anonIds = anonPack.layers.L2.matchedPractices.map((p) => p.id);
  assert.ok(!anonIds.includes('identity-profile'), 'anonymous request must not inject identity-profile');
  assert.ok(!anonIds.includes('author-display'), 'anonymous request must not inject author-display');

  const importPack = assembleGuidancePack({
    text: '支持批量 CSV 导入并先做导入预览和冲突核对，同时保留历史存量数据不变。',
  });
  const importIds = importPack.layers.L2.matchedPractices.map((p) => p.id);
  assert.ok(importIds.includes('import-preview'), `Expected import-preview in ${JSON.stringify(importIds)}`);
  assert.ok(importIds.includes('historical-state'), `Expected historical-state in ${JSON.stringify(importIds)}`);
});
