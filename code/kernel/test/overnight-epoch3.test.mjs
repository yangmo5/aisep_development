import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileContractDelta } from '../dsl/modular-compiler.mjs';
import { normalizePresentation, validatePresentation } from '../dsl/presentation.mjs';
import { compileLargeColdStart } from '../gen/cold-start-decomposer.mjs';
import { checked, materialize, normalizeScenarioRejectionRuleIds } from '../gen/contract-helpers.mjs';
import { verifyExpectations } from '../gen/expectation.mjs';
import { productDraftPrompt, productReviewPrompt } from '../gen/product-review.mjs';
import { buildContractPrompt } from '../gen/prompts.mjs';
import { planGuidance } from '../gen/route-turn.mjs';
import { assessTurnStrategy } from '../gen/thinking-mode.mjs';
import { createMeter } from '../gen/usage.mjs';
import { compileContract, validateContract } from '../runtime/contract.mjs';
import { compileExpression } from '../runtime/expression.mjs';
import { replay } from '../runtime/replay.mjs';
import { openKernel } from '../runtime/runtime.mjs';

function crossWriteParentChildContract() {
  return {
    version: 'rdl-k/1',
    roles: ['ops', 'auditor'],
    entities: [
      {
        id: 'stock_item',
        fields: [
          { id: 'code', type: 'text', required: true },
          { id: 'qty', type: 'integer', required: true, min: 0 },
        ],
      },
      {
        id: 'disposition',
        fields: [
          { id: 'item_id', type: 'ref(stock_item)', required: true },
          { id: 'method', type: 'enum', values: ['rework', 'scrap'], required: true },
          { id: 'amount', type: 'integer', required: true, min: 1 },
        ],
      },
    ],
    commands: [
      {
        id: 'createItem',
        sources: ['s1'],
        roles: ['ops'],
        input: [
          { id: 'code', type: 'text', required: true },
          { id: 'qty', type: 'integer', required: true, min: 0 },
        ],
        guard: ['gt', ['len', ['input', 'code']], 0],
        effects: [{ op: 'insert', entity: 'stock_item', set: { code: ['input', 'code'], qty: ['input', 'qty'] } }],
        modifies: ['stock_item.code', 'stock_item.qty'],
        ensures: [['gte', ['row', 'qty'], 0]],
      },
      {
        id: 'createDisposition',
        sources: ['s1'],
        roles: ['auditor'],
        input: [
          { id: 'item_id', type: 'ref(stock_item)', required: true },
          { id: 'method', type: 'enum', values: ['rework', 'scrap'], required: true },
          { id: 'amount', type: 'integer', required: true, min: 1 },
        ],
        guard: [
          'or',
          ['ne', ['input', 'method'], 'scrap'],
          ['exists', 'stock_item', ['and', ['eq', ['row', '_id'], ['input', 'item_id']], ['gte', ['row', 'qty'], ['input', 'amount']]]],
        ],
        effects: [
          {
            op: 'insert',
            entity: 'disposition',
            set: { item_id: ['input', 'item_id'], method: ['input', 'method'], amount: ['input', 'amount'] },
          },
          {
            op: 'update',
            entity: 'stock_item',
            id: ['input', 'item_id'],
            set: {
              qty: ['if', ['eq', ['input', 'method'], 'scrap'], ['sub', ['row', 'qty'], ['input', 'amount']], ['row', 'qty']],
            },
          },
        ],
        modifies: ['disposition.item_id', 'disposition.method', 'disposition.amount', 'stock_item.qty'],
        // Postcondition checks the newly inserted disposition row, NOT the updated stock_item row
        ensures: [['eq', ['row', 'method'], ['input', 'method']], ['gt', ['row', 'amount'], 0]],
      },
      {
        id: 'targetInsertChild',
        sources: ['s1'],
        roles: ['auditor'],
        target: { entity: 'stock_item', by: 'id' },
        input: [
          { id: 'id', type: 'ref(stock_item)', required: true },
          { id: 'amount', type: 'integer', required: true, min: 1 },
        ],
        guard: ['gte', ['row', 'qty'], ['input', 'amount']],
        effects: [
          { op: 'insert', entity: 'disposition', set: { item_id: ['row', '_id'], method: 'rework', amount: ['input', 'amount'] } },
        ],
        modifies: ['disposition.item_id', 'disposition.method', 'disposition.amount'],
        ensures: [['gte', ['row', 'qty'], 0]],
      },
    ],
    queries: [
      { id: 'listItems', sources: ['s1'], roles: ['ops', 'auditor'], entity: 'stock_item', where: true, fields: ['_id', 'code', 'qty'] },
      { id: 'listDispositions', sources: ['s1'], roles: ['ops', 'auditor'], entity: 'disposition', where: true, fields: ['_id', 'item_id', 'method', 'amount'] },
    ],
    invariants: [
      { id: 'nonNegQty', sources: ['s1'], check: ['not', ['exists', 'stock_item', ['lt', ['row', 'qty'], 0]]] },
    ],
    scenarios: [
      {
        id: 'sc_cross_insert_id',
        sources: ['s1'],
        steps: [
          { actor: { id: 'o1', roles: ['ops'] }, command: 'createItem', input: { code: 'MAT-1', qty: 20 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'a1', roles: ['auditor'] }, command: 'createDisposition', input: { item_id: 1, method: 'scrap', amount: 4 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'a1', roles: ['auditor'] }, command: 'createDisposition', input: { item_id: 1, method: 'rework', amount: 5 }, expect: { status: 'ok', id: 2 } },
          { actor: { id: 'o1', roles: ['ops'] }, query: 'listItems', expect: { status: 'ok', rows: [{ _id: 1, code: 'MAT-1', qty: 16 }] } },
        ],
      },
    ],
    gaps: [],
    sources: [{ id: 's1', text: 'Create dispositions and atomically update stock item quantity on scrap.' }],
  };
}

test('Epoch3-RC1: targetless insert + cross-entity update returns inserted row id and binds ensures to inserted entity', () => {
  const contract = crossWriteParentChildContract();
  assert.doesNotThrow(() => compileContract(contract));
  const report = replay(contract, contract.scenarios, { now: '2026-01-01T00:00:00Z' });
  assert.equal(report.passed, true, JSON.stringify(report.scenarios, null, 2));

  using kernel = openKernel(contract, { now: '2026-01-01T00:00:00Z' });
  const ops = { id: 'o1', roles: ['ops'] };
  const aud = { id: 'a1', roles: ['auditor'] };
  assert.deepEqual(kernel.command('createItem', ops, { code: 'M1', qty: 20 }), { status: 'ok', id: 1 });
  // 1st disposition -> id 1, updates stock_item 1 to qty 15
  assert.deepEqual(kernel.command('createDisposition', aud, { item_id: 1, method: 'scrap', amount: 5 }), { status: 'ok', id: 1 });
  // 2nd disposition -> MUST return new disposition id 2 (NOT stock_item id 1!)
  assert.deepEqual(kernel.command('createDisposition', aud, { item_id: 1, method: 'rework', amount: 3 }), { status: 'ok', id: 2 });
  assert.equal(kernel.query('listItems', ops).rows[0].qty, 15);
  assert.equal(kernel.query('listDispositions', aud).rows.length, 2);

  // Targeted command inserting a child still returns the target row id (1), not child id (3)
  assert.deepEqual(kernel.command('targetInsertChild', aud, { id: 1, amount: 2 }), { status: 'ok', id: 1 });
  assert.equal(kernel.query('listDispositions', aud).rows.length, 3);

  // Failing ensures on inserted row rolls back BOTH the insert and cross-entity update
  const strict = crossWriteParentChildContract();
  strict.commands[1].ensures.push(['lte', ['row', 'amount'], 2]);
  using strictKernel = openKernel(strict, { now: '2026-01-01T00:00:00Z' });
  assert.deepEqual(strictKernel.command('createItem', ops, { code: 'M1', qty: 20 }), { status: 'ok', id: 1 });
  assert.deepEqual(
    strictKernel.command('createDisposition', aud, { item_id: 1, method: 'scrap', amount: 5 }),
    { status: 'denied', code: 'ENSURES', ruleId: 'createDisposition' },
  );
  assert.equal(strictKernel.query('listItems', ops).rows[0].qty, 20);
  assert.equal(strictKernel.query('listDispositions', aud).rows.length, 0);
});

test('Epoch3-RC2a: explicit preservation is recognized and a record total alone does not determine impact', () => {
  const prev = { contract: crossWriteParentChildContract() };
  const explicitCases = [
    '新增一条规则：单笔支出上限 50000，已有收支记录和攒钱目标保持原样不动。',
    '把金额上限改成 50000，已有攒钱目标和收支记录保持原样不动。',
    '新增上限校验 50000，已有质检记录和处置单保持不变。',
    '增加单笔限额 1000，已有采购记录不受影响。',
    '单笔支出不得超过 50000，已有台账记录原样保留。',
  ];
  for (const text of explicitCases) {
    const strat = assessTurnStrategy({ text, previous: prev, historyScope: { existingRecordCount: 3 } });
    assert.equal(strat.signals.hasExplicitDisposition, true, `expected hasExplicitDisposition=true for: ${text}`);
    assert.equal(strat.triggerGrillMe, false, `expected triggerGrillMe=false for: ${text}`);
    assert.notEqual(strat.shape, 'clarify-gate');
  }

  const unstatedCases = [
    '新增一条规则：单笔支出上限 50000。',
    '新增一条规则：单笔支出上限 50000，其他模块保持原样不动。',
    '把状态流转改成必须审批，原有权限保持不变。',
    '保留现有数据结构，把上限改成 50000。',
    '给现有单据加一个必填备注字段。',
  ];
  for (const text of unstatedCases) {
    const strat = assessTurnStrategy({ text, previous: prev, historyScope: { existingRecordCount: 3 } });
    assert.equal(strat.signals.hasExplicitDisposition, false, `expected hasExplicitDisposition=false for: ${text}`);
    assert.equal(strat.signals.existingRecordCount, 3);
    assert.equal(strat.triggerGrillMe, false, `a total alone does not prove an affected record: ${text}`);
  }
});

test('Epoch3-RC2b: negated multi-role phrases on cold start do not false-trigger plan-gate or grill-me', () => {
  const simpleSingleUser = '我想做一个极简个人记账和攒钱目标工具，无需区分多角色，单人使用。记录收支（日期、类型、分类、金额、备注），可新增、筛选与删除；攒钱目标支持新建和追加存入，达标后状态变为 completed，completed 后不可继续存入。';
  const strat = assessTurnStrategy({ text: simpleSingleUser, enablePlanGate: true });
  assert.equal(strat.triggerPlanGate, false, 'negated 无需区分多角色 must not trigger plan-gate');
  assert.equal(strat.triggerGrillMe, false, 'clear personal tool must not trigger grill-me');
  assert.equal(strat.shape, 'single-hop');

  const enSingle = 'Build a personal expense tracker without multi-role or approval workflow; single-user only, expenses cannot exceed 50000.';
  const enStrat = assessTurnStrategy({ text: enSingle, enablePlanGate: true });
  assert.equal(enStrat.triggerPlanGate, false);
  assert.equal(enStrat.triggerGrillMe, false);

  // Positive control: genuinely complex multi-role cold start still triggers plan-gate
  const complexMultiRole = '搭建一个多模块供应链系统，包含管理员、采购员、仓管员、审批流与权限隔离。';
  const complexStrat = assessTurnStrategy({ text: complexMultiRole, enablePlanGate: true });
  assert.equal(complexStrat.triggerPlanGate, true);
  assert.equal(complexStrat.shape, 'plan-gate');

  // Evolution control: removing approval on existing contract still counts as rule change
  const removeApproval = assessTurnStrategy({
    text: '不要审批，提交后直接生效。',
    previous: { contract: crossWriteParentChildContract() },
    historyScope: { existingRecordCount: 2 },
  });
  assert.equal(removeApproval.signals.isStructuralRisk, true);
  assert.equal(removeApproval.triggerGrillMe, false);
});

test('Epoch3-RC4: single-arg and/or compiles cleanly and preserves arity/type guardrails', () => {
  const scope = {
    roles: ['ops'],
    row: 'item',
    entities: [{ id: 'item', fields: [{ id: 'qty', type: 'integer' }] }],
    input: [{ id: 'n', type: 'integer' }],
  };
  const ctx = { actor: { id: 'o1', roles: ['ops'] }, now: '2026-01-01T00:00:00Z', input: { n: 5 }, row: { _id: 1, qty: 10 }, state: { item: [] } };
  assert.equal(compileExpression(['and', ['gt', ['row', 'qty'], ['input', 'n']]], scope, 'boolean').read(ctx), true);
  assert.equal(compileExpression(['and', ['lt', ['row', 'qty'], ['input', 'n']]], scope, 'boolean').read(ctx), false);
  assert.equal(compileExpression(['or', ['eq', ['row', 'qty'], 10]], scope, 'boolean').read(ctx), true);
  assert.equal(compileExpression(['or', ['eq', ['row', 'qty'], 99]], scope, 'boolean').read(ctx), false);

  // Guardrails: 0-arg and non-boolean single arg must still fail
  assert.throws(() => compileExpression(['and'], scope, 'boolean'), { code: 'EXPRESSION' });
  assert.throws(() => compileExpression(['or'], scope, 'boolean'), { code: 'EXPRESSION' });
  assert.throws(() => compileExpression(['and', 42], scope, 'boolean'), { code: 'EXPRESSION' });
  assert.throws(() => compileExpression(['or', 'yes'], scope, 'boolean'), { code: 'EXPRESSION' });
});

test('Epoch3-RC5: insert effect depth-0 ["row", field, 1] normalizes safely and expression error includes actionable hint', () => {
  // Expression diagnostic includes direct hint when scope.row exists but scope.outer does not
  const scope = {
    roles: ['ops'],
    row: 'purchase_order',
    entities: [{ id: 'purchase_order', fields: [{ id: 'qty', type: 'integer' }] }],
    input: [],
  };
  let exprErr;
  try {
    compileExpression(['row', '_id', 1], scope);
  } catch (err) {
    exprErr = err;
  }
  assert.equal(exprErr?.code, 'EXPRESSION');
  assert.match(exprErr?.diagnostic?.reason ?? '', /purchase_order.*不要加 ,1/u);

  // compileContractDelta repairs unambiguous depth-0 ["row", "_id", 1] inside insert effect.set
  const base = {
    version: 'rdl-k/1',
    roles: ['ops'],
    entities: [{ id: 'po', fields: [{ id: 'status', type: 'enum', values: ['approved', 'received'], required: true, default: 'approved' }] }],
    commands: [{
      id: 'createPo',
      sources: ['s1'],
      roles: ['ops'],
      input: [],
      guard: true,
      effects: [{ op: 'insert', entity: 'po', set: { status: 'approved' } }],
      modifies: ['po.status'],
      ensures: [],
    }],
    queries: [{ id: 'listPo', sources: ['s1'], roles: ['ops'], entity: 'po', where: true, fields: ['_id', 'status'] }],
    invariants: [],
    scenarios: [{
      id: 's_base',
      sources: ['s1'],
      steps: [{ actor: { id: 'o1', roles: ['ops'] }, command: 'createPo', expect: { status: 'ok', id: 1 } }],
    }],
    gaps: [],
    sources: [{ id: 's1', text: 'Receive approved orders.' }],
  };
  const delta = {
    addEntities: [{ id: 'receipt', fields: [{ id: 'po_id', type: 'ref(po)', required: true }] }],
    addCommands: [{
      id: 'receivePo',
      roles: ['ops'],
      target: { entity: 'po', by: 'po_id' },
      input: [{ id: 'po_id', type: 'ref(po)', required: true }],
      guard: ['eq', ['row', 'status'], 'approved'],
      effects: [
        // Exact Run 1 Wave 2 bug: insert effect using ["row", "_id", 1]
        { op: 'insert', entity: 'receipt', set: { po_id: ['row', '_id', 1] } },
        { op: 'update', entity: 'po', set: { status: 'received' } },
      ],
    }],
    addQueries: [{ id: 'listReceipts', roles: ['ops'], entity: 'receipt', where: true, fields: ['_id', 'po_id'] }],
    addScenarios: [{
      id: 's_recv',
      steps: [
        { actor: { id: 'o1', roles: ['ops'] }, command: 'createPo', expect: { status: 'ok', id: 1 } },
        { actor: { id: 'o1', roles: ['ops'] }, command: 'receivePo', input: { po_id: 1 }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'o1', roles: ['ops'] }, query: 'listReceipts', expect: { status: 'ok', rows: [{ _id: 1, po_id: 1 }] } },
      ],
    }],
  };
  const compiled = compileContractDelta(base, delta);
  const recvCmd = compiled.contract.commands.find(c => c.id === 'receivePo');
  assert.deepEqual(recvCmd.effects[0].set.po_id, ['row', '_id']);
  assert.equal(replay(compiled.contract, compiled.contract.scenarios, { now: '2026-01-01T00:00:00Z' }).passed, true);

  // Negative check: unknown field or depth 2 in insert effect.set MUST still fail
  const badDelta = structuredClone(delta);
  badDelta.addCommands[0].effects[0].set.po_id = ['row', 'nonexistent_col', 1];
  assert.throws(() => compileContractDelta(base, badDelta), { code: 'EXPRESSION' });
});

test('Epoch3-RC6: normalizeScenarioRejectionRuleIds repairs literal rejection-code ruleId without touching INVARIANT or real mismatches', () => {
  const contract = crossWriteParentChildContract();
  contract.scenarios = [{
    id: 'sc_ruleid',
    sources: ['s1'],
    steps: [
      { actor: { id: 'o1', roles: ['ops'] }, command: 'createItem', input: { code: '', qty: 1 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'GUARD' } },
      { actor: { id: 'a1', roles: ['auditor'] }, command: 'createItem', input: { code: 'X', qty: 1 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'ROLE' } },
      // Must NOT touch INVARIANT or genuine wrong command id
      { actor: { id: 'o1', roles: ['ops'] }, command: 'createItem', input: { code: 'X', qty: 1 }, expect: { status: 'denied', code: 'INVARIANT', ruleId: 'INVARIANT' } },
      { actor: { id: 'o1', roles: ['ops'] }, command: 'createItem', input: { code: '', qty: 1 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'wrongCmd' } },
    ],
  }];
  const fixed = normalizeScenarioRejectionRuleIds(contract);
  assert.equal(fixed.length, 2);
  assert.equal(contract.scenarios[0].steps[0].expect.ruleId, 'createItem');
  assert.equal(contract.scenarios[0].steps[1].expect.ruleId, 'createItem');
  assert.equal(contract.scenarios[0].steps[2].expect.ruleId, 'INVARIANT');
  assert.equal(contract.scenarios[0].steps[3].expect.ruleId, 'wrongCmd');
});

test('Epoch3-RC7: normalizePresentation unwraps single-element and wraps multi-element modal/drawer/tab content arrays cleanly', () => {
  const contract = crossWriteParentChildContract();
  const rawPres = {
    version: 'aisep-p/1',
    brandTitle: '处置台账',
    navigation: 'single',
    views: [{
      id: 'main',
      title: '主视图',
      roles: ['ops', 'auditor'],
      root: {
        id: 'root_stack',
        type: 'stack',
        dir: 'v',
        children: [
          {
            id: 'm_single',
            type: 'modal',
            title: '新建物料',
            triggerLabel: '新建物料',
            content: [
              { id: 'f_item', type: 'form', command: 'createItem', submitLabel: '提交' },
            ],
          },
          {
            id: 'd_multi',
            type: 'drawer',
            title: '新建处置',
            triggerLabel: '新建处置',
            content: [
              { id: 'hint_1', type: 'callout', title: '说明', body: '报废将扣减库存' },
              { id: 'f_disp', type: 'form', command: 'createDisposition', submitLabel: '确认' },
            ],
          },
          {
            id: 'tabs_1',
            type: 'tabs',
            items: [{
              id: 't1',
              label: '列表',
              content: [
                { id: 't_hint', type: 'text', text: '台账列表' },
                { id: 'tbl_items', type: 'table', query: 'listItems', columns: [{ field: 'code', label: '编码' }] },
              ],
            }],
          },
        ],
      },
    }],
  };

  // Raw unnormalized array content fails validatePresentation
  assert.equal(validatePresentation(contract, rawPres).ok, false);

  // Normalized presentation passes cleanly
  const normalized = normalizePresentation(contract, rawPres, {});
  const rootChildren = normalized.views[0].root.children;
  assert.equal(rootChildren[0].content.id, 'f_item');
  assert.equal(rootChildren[0].content.type, 'form');
  assert.equal(rootChildren[1].content.type, 'stack');
  assert.equal(rootChildren[1].content.id, 'd_multi__body');
  assert.equal(rootChildren[1].content.children.length, 2);
  assert.equal(rootChildren[2].items[0].content.type, 'stack');
  assert.equal(rootChildren[2].items[0].content.children.length, 2);
  const check = validatePresentation(contract, normalized);
  assert.equal(check.ok, true, JSON.stringify(check.errors));

  // Negative check: empty array content is NOT silently fabricated and still fails validation
  const emptyModal = structuredClone(rawPres);
  emptyModal.views[0].root.children = [{ id: 'm_empty', type: 'modal', title: '空弹窗', triggerLabel: '打开', content: [] }];
  const normEmpty = normalizePresentation(contract, emptyModal, {});
  assert.equal(validatePresentation(contract, normEmpty).ok, false);
});

test('Epoch3-RC3 & RC8: parallel planExample, prompt budgets, pipeline line cap, and wave-prefixed failure files', async () => {
  assert.match(planGuidance, /\{"turn":\{"plan":\{"tasks":\[\{"use":"verify"\},\{"use":"render","after":\[\]\}\]\}\}\}/u);
  assert.match(buildContractPrompt({ includeClarification: false }), /自测场景保持精炼聚焦/u);
  assert.ok(Buffer.byteLength(productDraftPrompt, 'utf8') < 1800);
  assert.ok(productReviewPrompt.length < 2300);

  const pipelineLines = readFileSync(fileURLToPath(new URL('../gen/pipeline.mjs', import.meta.url)), 'utf8').split(/\r?\n/u).length;
  assert.ok(pipelineLines < 900, `pipeline.mjs must stay < 900 lines (got ${pipelineLines})`);

  // failurePrefix isolates multi-wave failure files without breaking default `${stage}-failure-${attempts}.json`
  const tmpDir = mkdtempSync(join(tmpdir(), 'aisep-epoch3-failprefix-'));
  try {
    let calls = 0;
    const ask = async () => { calls++; return '{}'; };
    await assert.rejects(() => checked({
      ask, stage: 'contract', failurePrefix: 'wave-1-contract', prompt: 'p', dir: tmpDir, data: {}, maxRetries: 0,
      check() { throw new Error('boom1'); },
    }));
    await assert.rejects(() => checked({
      ask, stage: 'contract', failurePrefix: 'wave-2-contract', prompt: 'p', dir: tmpDir, data: {}, maxRetries: 0,
      check() { throw new Error('boom2'); },
    }));
    await assert.rejects(() => checked({
      ask, stage: 'contract', prompt: 'p', dir: tmpDir, data: {}, maxRetries: 0,
      check() { throw new Error('boomDefault'); },
    }));
    assert.equal(calls, 3);
    assert.equal(existsSync(join(tmpDir, 'wave-1-contract-failure-1.json')), true);
    assert.equal(existsSync(join(tmpDir, 'wave-2-contract-failure-1.json')), true);
    assert.equal(existsSync(join(tmpDir, 'contract-failure-1.json')), true);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Epoch3-RC9: runBlindVerifierAudit repairs step=0 contradictory initial fixture and guards against unauthorized initial edits', async () => {
  const contract = {
    version: 'rdl-k/1',
    roles: ['ops'],
    entities: [
      { id: 'order_doc', fields: [{ id: 'status', type: 'enum', values: ['approved', 'received'], required: true, default: 'approved' }] },
      { id: 'receipt_doc', fields: [{ id: 'order_id', type: 'ref(order_doc)', required: true }] },
    ],
    commands: [
      {
        id: 'createOrder',
        sources: ['s1'],
        roles: ['ops'],
        input: [],
        guard: true,
        effects: [{ op: 'insert', entity: 'order_doc', set: { status: 'approved' } }],
        modifies: ['order_doc.status'],
        ensures: [],
      },
      {
        id: 'receiveOrder',
        sources: ['s1'],
        roles: ['ops'],
        target: { entity: 'order_doc', by: 'order_id' },
        input: [{ id: 'order_id', type: 'ref(order_doc)', required: true }],
        guard: ['eq', ['row', 'status'], 'approved'],
        effects: [
          { op: 'insert', entity: 'receipt_doc', set: { order_id: ['row', '_id'] } },
          { op: 'update', entity: 'order_doc', set: { status: 'received' } },
        ],
        modifies: ['receipt_doc.order_id', 'order_doc.status'],
        ensures: [],
      },
    ],
    queries: [
      { id: 'listOrders', sources: ['s1'], roles: ['ops'], entity: 'order_doc', where: true, fields: ['_id', 'status'] },
      { id: 'listReceipts', sources: ['s1'], roles: ['ops'], entity: 'receipt_doc', where: true, fields: ['_id', 'order_id'] },
    ],
    invariants: [
      {
        id: 'receiptImpliesReceived',
        sources: ['s1'],
        check: ['not', ['exists', 'receipt_doc', ['exists', 'order_doc', ['and', ['eq', ['row', '_id'], ['row', 'order_id', 1]], ['ne', ['row', 'status'], 'received']]]]],
      },
    ],
    scenarios: [{
      id: 'base',
      sources: ['s1'],
      steps: [
        { actor: { id: 'o1', roles: ['ops'] }, command: 'createOrder', expect: { status: 'ok', id: 1 } },
        { actor: { id: 'o1', roles: ['ops'] }, command: 'receiveOrder', input: { order_id: 1 }, expect: { status: 'ok', id: 1 } },
      ],
    }],
    gaps: [],
    sources: [{ id: 's1', text: 'Receiving an approved order atomically creates a receipt and marks the order received.' }],
  };

  const tmpDir = mkdtempSync(join(tmpdir(), 'aisep-epoch3-step0-audit-'));
  try {
    let askCount = 0;
    const seenAuditOpts = [];
    const verified = await verifyExpectations({
      dir: tmpDir,
      candidate: { contract, extern: {} },
      sources: contract.sources,
      orchestration: {},
      async ask(_stage, _prompt, data, retry, opts) {
        askCount++;
        if (askCount === 1) {
          // Scenario 1 passes; Scenario 2 has contradictory initial fixture (order=approved + receipt exists -> step 0 INVARIANT)
          return JSON.stringify({
            actors: { o1: { roles: ['ops'] } },
            scenarios: [
              {
                id: 'sc_ok',
                sources: ['s1'],
                steps: [
                  { actor: 'o1', command: 'createOrder', expect: { id: 1 } },
                  { actor: 'o1', command: 'receiveOrder', input: { order_id: 1 }, expect: { id: 1 } },
                  { actor: 'o1', command: 'receiveOrder', input: { order_id: 1 }, expect: { reject: 'GUARD' } },
                  { actor: 'o1', query: 'listOrders', expect: { rows: [{ _id: 1, status: 'received' }] } },
                ],
              },
              {
                id: 'sc_bad_initial',
                sources: ['s1'],
                initial: {
                  order_doc: [{ _id: 1, status: 'approved', _createdBy: 'o1' }],
                  receipt_doc: [{ _id: 1, order_id: 1, _createdBy: 'o1' }],
                },
                steps: [
                  { actor: 'o1', query: 'listReceipts', expect: { rows: [{ _id: 1, order_id: 1 }] } },
                ],
              },
            ],
          });
        }
        // Blind verifier self-audit call receives entities + step 0 disagreement and fixes initial status -> received
        assert.equal(retry, 1);
        assert.ok(Array.isArray(data.entities) && data.entities.length === 2);
        assert.equal(data.disagreements[0].step, 0);
        seenAuditOpts.push(opts);
        return JSON.stringify({
          verdict: 'expectation_bug',
          reason: 'receipt_doc #1 already exists, so order_doc #1 must start in status=received.',
          patchedInitials: [{
            scenario: 'sc_bad_initial',
            initial: {
              order_doc: [{ _id: 1, status: 'received', _createdBy: 'o1' }],
              receipt_doc: [{ _id: 1, order_id: 1, _createdBy: 'o1' }],
            },
          }],
        });
      },
      async revise() {
        return { contract, extern: {}, defended: true };
      },
    });
    assert.equal(verified.verification.aligned, true);
    assert.equal(verified.verification.verifierSelfAudit?.status, 'corrected');
    assert.equal(verified.verification.verifierSelfAudit?.applied, 1);
    assert.equal(seenAuditOpts[0]?.lockEffort, true);

    // Negative check: blind audit attempting to patch initial on a non-step-0 disagreement is rejected
    const tmpDir2 = mkdtempSync(join(tmpdir(), 'aisep-epoch3-step0-guard-'));
    try {
      let c2 = 0;
      const blocked = await verifyExpectations({
        dir: tmpDir2,
        candidate: { contract, extern: {} },
        sources: contract.sources,
        orchestration: {},
        async ask() {
          c2++;
          if (c2 === 1) {
            return JSON.stringify({
              actors: { o1: { roles: ['ops'] } },
              scenarios: [{
                id: 'sc_step1_fail',
                sources: ['s1'],
                steps: [
                  { actor: 'o1', command: 'createOrder', expect: { id: 1 } },
                  { actor: 'o1', command: 'receiveOrder', input: { order_id: 1 }, expect: { reject: 'GUARD' } },
                  { actor: 'o1', query: 'listOrders', expect: { rows: [{ _id: 1, status: 'approved' }] } },
                ],
              }],
            });
          }
          // Malicious/wrong attempt to mutate initial when disagreement is at step 2, not step 0
          return JSON.stringify({
            verdict: 'expectation_bug',
            reason: 'unauthorized initial edit',
            patchedInitials: [{ scenario: 'sc_step1_fail', initial: { order_doc: [] } }],
          });
        },
        async revise() {
          return { contract, extern: {}, defended: true };
        },
      });
      assert.equal(blocked.verification.aligned, false);
      assert.equal(blocked.verification.verifierSelfAudit, undefined);
    } finally {
      rmSync(tmpDir2, { recursive: true, force: true });
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Epoch3-RC10: usage meter keeps lockEffort and JSON SyntaxError retries at low effort while preserving semantic escalation', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'aisep-epoch3-effort-'));
  try {
    const seen = [];
    const meter = createMeter(tmpDir, {
      model: 'deepseek-flash',
      async chat(_turns, _tools, opts) {
        seen.push(opts.reasoningEffort);
        return { content: '{}', finishReason: 'stop', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
      },
    });
    const ask = meter.forLevel('L0');
    // 1. JSON SyntaxError retry stays low
    await ask('contract', 'p', { failure: "SyntaxError: Expected ',' or '}' after property value in JSON at position 2586" }, 1, { effort: 'low' });
    // 2. Explicit lockEffort:true keeps wave retry low even on semantic failure
    await ask('contract', 'p', { failure: { code: 'REPLAY_FAILED' } }, 1, { effort: 'low', lockEffort: true });
    // 3. A semantic retry explicitly permitting adaptation still escalates to high
    await ask('contract', 'p', { failure: { code: 'CONTRACT' } }, 1, { effort: 'low', lockEffort: false });
    assert.deepEqual(seen, ['low', 'low', 'high']);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Epoch3-RC11 & RC12: wave 2..N retryPrompt + RC1 id hint + WAVE_ENTITIES_MISSING guard, and kernel-trial lockEffort passthrough', async () => {
  // 1. Verify kernel-trial.mjs forwards lockEffort and responseFormat to send()
  const trialSrc = readFileSync(fileURLToPath(new URL('../../server/core/kernel-trial.mjs', import.meta.url)), 'utf8');
  assert.match(trialSrc, /const ask=\(kind,instruction,data,retry=0,\{parallel=false,effort,lockEffort,responseFormat,parentId,onCallId,onCallEnd,effortDecision\}=\{\}\)=>/u);
  assert.match(trialSrc, /\.\.\.\(effortDecision && \{effortDecision\}\)/u);
  assert.match(trialSrc, /\.\.\.\(typeof lockEffort === 'boolean' && \{lockEffort\}\), \.\.\.\(responseFormat && \{responseFormat\}\)/u);

  // 2. Multi-wave Wave 2 retry: attempt 1 has RC1 id mismatch -> retry gets retryPrompt + RC1 hint;
  // attempt 2 omits wave.entities -> WAVE_ENTITIES_MISSING; attempt 3 emits full delta -> passes!
  const tmpDir = mkdtempSync(join(tmpdir(), 'aisep-epoch3-wave-retry-'));
  try {
    const seenPrompts = [];
    const seenFailures = [];
    let call = 0;
    const validWave2Delta = {
      contractDelta: {
        addEntities: [{ id: 'disposition', fields: [{ id: 'item_id', type: 'ref(stock_item)', required: true }, { id: 'amount', type: 'integer', required: true, min: 1 }] }],
        addCommands: [{
          id: 'createDisp',
          roles: ['ops'],
          input: [{ id: 'item_id', type: 'ref(stock_item)', required: true }, { id: 'amount', type: 'integer', required: true, min: 1 }],
          guard: ['exists', 'stock_item', ['and', ['eq', ['row', '_id'], ['input', 'item_id']], ['gte', ['row', 'qty'], ['input', 'amount']]]],
          effects: [
            { op: 'insert', entity: 'disposition', set: { item_id: ['input', 'item_id'], amount: ['input', 'amount'] } },
            { op: 'update', entity: 'stock_item', id: ['input', 'item_id'], set: { qty: ['sub', ['row', 'qty'], ['input', 'amount']] } },
          ],
        }],
        addQueries: [{ id: 'listDisps', roles: ['ops'], entity: 'disposition', where: true, fields: ['_id', 'item_id', 'amount'] }],
        addScenarios: [{
          id: 'sc_disp',
          steps: [
            { actor: { id: 'o1', roles: ['ops'] }, command: 'createItem', input: { qty: 20 }, expect: { status: 'ok', id: 1 } },
            { actor: { id: 'o1', roles: ['ops'] }, command: 'createDisp', input: { item_id: 1, amount: 3 }, expect: { status: 'ok', id: 1 } },
            { actor: { id: 'o1', roles: ['ops'] }, command: 'createDisp', input: { item_id: 1, amount: 4 }, expect: { status: 'ok', id: 2 } },
          ],
        }],
      },
      labels: { entities: { disposition: '处置单' }, commands: { createDisp: '新建处置单' }, queries: { listDisps: '处置单列表' } },
    };

    const ask = async (_stage, prompt, data, retry, opts) => {
      call++;
      assert.equal(opts?.lockEffort, true);
      if (call === 1) {
        return JSON.stringify({
          roles: ['ops'],
          waves: [
            { id: 'w1', title: '库存', dependsOn: [], entities: ['stock_item'], scope: '库存档案' },
            { id: 'w2', title: '处置', dependsOn: ['w1'], entities: ['disposition'], scope: '处置扣库' },
          ],
        });
      }
      if (call === 2) {
        return JSON.stringify({
          contract: {
            version: 'rdl-k/1',
            roles: ['ops'],
            entities: [{ id: 'stock_item', fields: [{ id: 'qty', type: 'integer', required: true, min: 0 }] }],
            commands: [{
              id: 'createItem',
              sources: ['s1'],
              roles: ['ops'],
              input: [{ id: 'qty', type: 'integer', required: true, min: 0 }],
              guard: true,
              effects: [{ op: 'insert', entity: 'stock_item', set: { qty: ['input', 'qty'] } }],
              modifies: ['stock_item.qty'],
              ensures: [],
            }],
            queries: [{ id: 'listItems', sources: ['s1'], roles: ['ops'], entity: 'stock_item', where: true, fields: ['_id', 'qty'] }],
            invariants: [],
            gaps: [],
            sources: [{ id: 's1', text: 'Track stock and dispositions.' }],
            scenarios: [{
              id: 'sc_item',
              sources: ['s1'],
              steps: [{ actor: { id: 'o1', roles: ['ops'] }, command: 'createItem', input: { qty: 10 }, expect: { status: 'ok', id: 1 } }],
            }],
          },
          labels: { roles: { ops: '操作员' }, entities: { stock_item: '库存' }, commands: { createItem: '建档' }, queries: { listItems: '库存列表' } },
        });
      }
      if (call === 3) {
        // Wave 2 attempt 1: wrong id expectation (1 instead of 2) on 2nd targetless insert+update
        const badId = structuredClone(validWave2Delta);
        badId.contractDelta.addScenarios[0].steps[2].expect.id = 1;
        return JSON.stringify(badId);
      }
      seenPrompts.push(prompt);
      seenFailures.push(data?.failure);
      if (call === 4) {
        assert.equal(retry, 1);
        // Wave 2 attempt 2: mistakenly omits addEntities on retry
        return JSON.stringify({ contractDelta: { replaceCommands: validWave2Delta.contractDelta.addCommands } });
      }
      assert.equal(retry, 2);
      return JSON.stringify(validWave2Delta);
    };

    const res = await compileLargeColdStart({
      ask,
      dir: tmpDir,
      text: 'Track stock and dispositions.',
      data: { text: 'Track stock and dispositions.' },
      now: '2026-01-01T00:00:00.000Z',
      materialize,
      checked,
    });
    assert.equal(res.report.passed, true);
    assert.equal(res.contract.entities.length, 2);
    // Retry 1 received retryPrompt + RC1 id mismatch hint
    assert.match(seenPrompts[0], /重试强制要求.*严禁省略 addEntities/u);
    assert.match(seenFailures[0]?.reason ?? '', /无 target 且含 insert 与跨实体 update 的命令.*新插入行的自增 _id/u);
    // Retry 2 received WAVE_ENTITIES_MISSING diagnostic
    assert.deepEqual(seenFailures[1]?.missing, ['disposition']);
    assert.match(seenFailures[1]?.reason ?? '', /addEntities 缺少必需实体：disposition/u);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
