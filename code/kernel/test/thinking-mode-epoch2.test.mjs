import assert from 'node:assert/strict';
import test from 'node:test';
import { assessTurnStrategy } from '../gen/thinking-mode.mjs';

function makeErpContract() {
  return {
    version: 'rdl-k/1',
    roles: ['warehouse', 'buyer', 'finance'],
    entities: [
      {
        id: 'material',
        fields: [
          { id: 'code', type: 'text', required: true },
          { id: 'stock_qty', type: 'integer', required: true, min: 0 },
        ],
      },
      {
        id: 'purchase_order',
        fields: [
          { id: 'material_id', type: 'ref(material)', required: true },
          { id: 'qty', type: 'integer', required: true, min: 1 },
          { id: 'status', type: 'enum', values: ['open', 'received'], required: true, default: 'open' },
        ],
      },
    ],
    commands: [
      { id: 'createMaterial', roles: ['warehouse'], input: [], guard: true, effects: [], modifies: [], ensures: [], sources: ['s1'] },
      { id: 'createOrder', roles: ['buyer'], input: [], guard: true, effects: [], modifies: [], ensures: [], sources: ['s1'] },
      { id: 'receiveOrder', roles: ['warehouse'], input: [], guard: true, effects: [], modifies: [], ensures: [], sources: ['s1'] },
    ],
    queries: [
      { id: 'materials', roles: ['warehouse', 'buyer'], entity: 'material', where: true, fields: ['_id', 'code', 'stock_qty'], sources: ['s1'] },
      { id: 'orders', roles: ['warehouse', 'buyer'], entity: 'purchase_order', where: true, fields: ['_id', 'material_id', 'qty', 'status'], sources: ['s1'] },
    ],
    invariants: [],
    gaps: [],
    sources: [{ id: 's1', text: 'ERP trial workspace' }],
    scenarios: [],
  };
}

test('E1 regression: explicit numerical rule + explicit preservation of existing trial records bypasses grill-me', () => {
  const prev = { contract: makeErpContract() };
  const strat = assessTurnStrategy({
    text: '给采购单加一条规则：单笔采购数量上限 500，其他模块与已有试用记录保持原样不动。',
    previous: prev,
    historyScope: { existingRecordCount: 9 },
  });

  assert.equal(strat.signals.existingRecordCount, 9);
  assert.equal(strat.signals.hasExplicitDisposition, true);
  assert.equal(strat.signals.isAmbiguous, false);
  assert.equal(strat.triggerGrillMe, false);
  assert.equal(strat.triggerPlanGate, false);
  assert.equal(strat.triggerBoost, true);
  assert.equal(strat.shape, 'dynamic-dag');
  assert.equal(strat.topology, 'teamwork');
  assert.equal(strat.activeStrategies.includes('grill-me'), false);
});

test('E1 explicit disposition positive variants: existing-record preservation, forward-only, and retroactive cues avoid false grill-me', () => {
  const prev = { contract: makeErpContract() };
  const cases = [
    '给采购单加一条规则：单笔采购数量上限 500，已有记录保持原样不动。',
    '单笔采购数量上限改为 500，已有试用记录与其它模块保持原样不动。',
    '单笔采购数量上限改为 500，已有试用记录和其他模块保持原样不动。',
    '把数量上限改为 500，已有数据保持不变。',
    '把数量上限改为 500，已有单据不受影响。',
    '把数量上限改为 500，已有记录不动。',
    '把数量上限改为 500，已有试用记录不追溯。',
    '把数量上限改为 500，不改动已有数据。',
    '把数量上限改为 500，不修改已有试用记录。',
    '把数量上限改为 500，仅影响新建。',
    '把数量上限改为 500，仅对新单生效。',
    '把数量上限改为 500，只对新建生效。',
    '把数量上限改为 500，仅对后续提交生效。',
    '把数量上限改为 500，不追溯。',
    '新增必填字段备注，已有记录默认留空，仅对新建校验。',
    '把数量上限改为 500，存量单据一并按新规则校验。',
    'Cap order quantity at 500; leave existing trial records unchanged.',
    'Cap order quantity at 500; do not modify existing data.',
    'Cap order quantity at 500; only apply to new orders.',
    'Cap order quantity at 500; non-retroactive.',
  ];

  for (const text of cases) {
    const strat = assessTurnStrategy({
      text,
      previous: prev,
      historyScope: { existingRecordCount: 9 },
    });
    assert.equal(strat.signals.hasExplicitDisposition, true, `expected hasExplicitDisposition=true for: ${text}`);
    assert.equal(strat.signals.isAmbiguous, false, `expected isAmbiguous=false for: ${text}`);
    assert.equal(strat.triggerGrillMe, false, `expected triggerGrillMe=false for: ${text}`);
    assert.notEqual(strat.shape, 'clarify-gate', `unexpected clarify-gate for: ${text}`);
  }
});

test('E1 safety guardrail: rule changes with existing records and NO record disposition MUST still trigger grill-me', () => {
  const prev = { contract: makeErpContract() };
  const unstatedCases = [
    '给采购单加一条规则：单笔采购数量上限 500。',
    '给采购单加一条规则：单笔采购数量上限 500，其他模块保持原样不动。',
    '给采购单加一个必填字段：采购原因。',
    '把采购单的备注设为必填。',
    '把采购单审批状态流转改成必须经过财务二级审核。',
    '把采购单状态流转改成必须主管审批，原有权限保持不变。',
    '保留现有数据结构，把单笔采购数量上限改成 300。',
    '把采购数量上限改成 200，仅限新员工可见。',
    '给现有单据加一个必填字段备注。',
    'Keep existing permissions and cap order quantity at 500.',
    'Preserve existing rules and add a required approval field.',
  ];

  for (const text of unstatedCases) {
    const strat = assessTurnStrategy({
      text,
      previous: prev,
      historyScope: { existingRecordCount: 9 },
    });
    assert.equal(strat.signals.hasExplicitDisposition, false, `expected hasExplicitDisposition=false for: ${text}`);
    assert.equal(strat.signals.isAmbiguous, true, `expected isAmbiguous=true for: ${text}`);
    assert.equal(strat.triggerGrillMe, true, `expected triggerGrillMe=true for: ${text}`);
    assert.equal(strat.shape, 'clarify-gate', `expected clarify-gate for: ${text}`);
  }
});

test('1-hop style fast-lane positive cases: common Chinese style edits hit isPickedStyleFastLane & isStyleLike', () => {
  const prev = { contract: makeErpContract() };
  const stylePrompts = [
    '把顶部标题改成深墨绿，其他不动',
    '字号大一点，不影响逻辑',
    '把这个主视图的强调色改成深墨绿 #0f766e，圆角调紧凑一点，不改任何业务规则。',
    '把主按钮换成藏青色并加粗，已有试用记录和权限保持原样不动',
    '把卡片边距调宽松一点，不修改状态流转和审批逻辑',
    '把顶部标题居中并调大一点，原有规则不变',
    '把文字改大一点，其他不动',
    '能不能把顶部标题改成深墨绿？',
    '字号能大一点吗？',
    '把背景色改成米白，字重调粗一点',
  ];

  for (const text of stylePrompts) {
    const picked = assessTurnStrategy({
      text,
      previous: prev,
      historyScope: { existingRecordCount: 9 },
      selectedTarget: { target: 'header::title', viewId: 'orders' },
      enablePlanGate: true,
    });
    assert.equal(picked.signals.isPickedStyleFastLane, true, `expected picked fast-lane for: ${text}`);
    assert.equal(picked.signals.isStyleLike, true, `expected isStyleLike=true (picked) for: ${text}`);
    assert.equal(picked.shape, 'single-hop', `expected single-hop (picked) for: ${text}`);
    assert.equal(picked.topology, 'direct', `expected direct (picked) for: ${text}`);
    assert.deepEqual(picked.activeStrategies, [], `expected no heavy strategies (picked) for: ${text}`);

    const unpicked = assessTurnStrategy({
      text,
      previous: prev,
      historyScope: { existingRecordCount: 9 },
      enablePlanGate: true,
    });
    assert.equal(unpicked.signals.isPickedStyleFastLane, false, `expected isPickedStyleFastLane=false without target for: ${text}`);
    assert.equal(unpicked.signals.isStyleLike, true, `expected isStyleLike=true (unpicked) for: ${text}`);
    assert.equal(unpicked.shape, 'single-hop', `expected single-hop (unpicked) for: ${text}`);
    assert.equal(unpicked.topology, 'direct', `expected direct (unpicked) for: ${text}`);
    assert.deepEqual(unpicked.activeStrategies, [], `expected no heavy strategies (unpicked) for: ${text}`);
  }
});

test('1-hop style fast-lane negative cases: rule mutations, mixed edits, deceptive clauses, and picked QA never bypass rules', () => {
  const prev = { contract: makeErpContract() };

  const ruleOrMixedPrompts = [
    '把顶部标题改成深墨绿，同时把单笔采购数量上限改成 500',
    '把配色改成深蓝，并新增一个审批角色',
    '只保留管理员审批权限',
    '提交后保持状态为待审核',
    '给这个表单加一个必填备注字段',
    '把这个单据的数量上限改成 500',
    '把白名单审批上限改成 100',
    '把金额校验改成不得超过 5000',
  ];

  for (const text of ruleOrMixedPrompts) {
    const picked = assessTurnStrategy({
      text,
      previous: prev,
      historyScope: { existingRecordCount: 9 },
      selectedTarget: { target: 'orders::form', viewId: 'orders' },
    });
    assert.equal(picked.signals.isPickedStyleFastLane, false, `must not hit picked fast-lane for: ${text}`);
    assert.equal(picked.signals.isStyleLike, false, `must not hit isStyleLike for: ${text}`);
  }

  // Picked element + pure read-only question should route to direct QA, not style patch.
  const pickedQa = assessTurnStrategy({
    text: '请问这个卡片谁能看到？',
    previous: prev,
    historyScope: { existingRecordCount: 9 },
    selectedTarget: { target: 'orders::card', viewId: 'orders' },
  });
  assert.equal(pickedQa.signals.isPickedStyleFastLane, false);
  assert.equal(pickedQa.signals.isQuestionLike, true);
  assert.equal(pickedQa.shape, 'direct');
  assert.equal(pickedQa.topology, 'direct');
});
