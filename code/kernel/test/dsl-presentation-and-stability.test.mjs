import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PRESENTATION_VERSION,
  validatePresentation,
  applyPresentationPatch,
  deriveFallbackPresentation,
  buildImpactGraph,
  verifyChangeStability,
} from '../dsl/index.mjs';

function makeTwoModuleContract() {
  return {
    version: 'rdl-k/1',
    roles: ['staff', 'reviewer'],
    sources: [{ id: 's1', text: 'Track inventory stock items and approval requests.' }],
    entities: [
      {
        id: 'stockItem',
        fields: [
          { id: 'code', type: 'text', required: true },
          { id: 'qty', type: 'integer', required: true, min: 0 },
        ],
      },
      {
        id: 'orderReq',
        fields: [
          { id: 'title', type: 'text', required: true },
          { id: 'amount', type: 'integer', required: true, min: 1 },
          { id: 'status', type: 'enum', values: ['draft', 'approved'], required: true, default: 'draft' },
        ],
      },
    ],
    queries: [
      {
        id: 'listStock',
        sources: ['s1'],
        roles: ['staff', 'reviewer'],
        entity: 'stockItem',
        where: true,
        fields: ['_id', 'code', 'qty'],
      },
      {
        id: 'listOrders',
        sources: ['s1'],
        roles: ['staff', 'reviewer'],
        entity: 'orderReq',
        where: true,
        fields: ['_id', 'title', 'amount', 'status'],
      },
    ],
    commands: [
      {
        id: 'addStock',
        sources: ['s1'],
        roles: ['staff'],
        input: [
          { id: 'code', type: 'text', required: true },
          { id: 'qty', type: 'integer', required: true, min: 0 },
        ],
        guard: ['gt', ['len', ['input', 'code']], 0],
        effects: [{ op: 'insert', entity: 'stockItem', set: { code: ['input', 'code'], qty: ['input', 'qty'] } }],
        modifies: ['stockItem.code', 'stockItem.qty'],
        ensures: [['eq', ['row', 'code'], ['input', 'code']]],
      },
      {
        id: 'createOrder',
        sources: ['s1'],
        roles: ['staff'],
        input: [
          { id: 'title', type: 'text', required: true },
          { id: 'amount', type: 'integer', required: true, min: 1 },
        ],
        guard: ['gt', ['len', ['input', 'title']], 0],
        effects: [{ op: 'insert', entity: 'orderReq', set: { title: ['input', 'title'], amount: ['input', 'amount'], status: 'draft' } }],
        modifies: ['orderReq.title', 'orderReq.amount', 'orderReq.status'],
        ensures: [['eq', ['row', 'status'], 'draft']],
      },
      {
        id: 'approveOrder',
        sources: ['s1'],
        roles: ['reviewer'],
        target: { entity: 'orderReq', by: 'orderId' },
        input: [{ id: 'orderId', type: 'ref(orderReq)', required: true }],
        guard: ['eq', ['row', 'status'], 'draft'],
        effects: [{ op: 'update', entity: 'orderReq', set: { status: 'approved' } }],
        modifies: ['orderReq.status'],
        ensures: [['eq', ['row', 'status'], 'approved']],
      },
    ],
    invariants: [
      {
        id: 'nonNegQty',
        sources: ['s1'],
        check: ['not', ['exists', 'stockItem', ['lt', ['row', 'qty'], 0]]],
      },
    ],
    scenarios: [
      {
        id: 'stockControl',
        sources: ['s1'],
        steps: [
          { actor: { id: 'staff-1', roles: ['staff'] }, command: 'addStock', input: { code: 'A1', qty: 5 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'reviewer-1', roles: ['reviewer'] }, query: 'listStock', expect: { status: 'ok', rows: [{ _id: 1, code: 'A1', qty: 5 }] } },
        ],
      },
      {
        id: 'orderFlow',
        sources: ['s1'],
        steps: [
          { actor: { id: 'staff-1', roles: ['staff'] }, command: 'createOrder', input: { title: 'Batch 1', amount: 10 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'reviewer-1', roles: ['reviewer'] }, command: 'approveOrder', input: { orderId: 1 }, expect: { status: 'ok', id: 1 } },
        ],
      },
    ],
    gaps: [],
  };
}

test('deriveFallbackPresentation generates a valid 8-tuple Presentation (P) for multi-entity rdl-k/1 contracts', () => {
  const contract = makeTwoModuleContract();
  const p = deriveFallbackPresentation(contract, {
    entities: { stockItem: 'Stock Items', orderReq: 'Order Requests' },
    commands: { addStock: 'Add Stock', createOrder: 'New Order', approveOrder: 'Approve' },
  });
  assert.equal(p.version, PRESENTATION_VERSION);
  assert.equal(p.navigation, 'sidebar');
  assert.equal(p.views.length, 2);

  const check = validatePresentation(contract, p);
  assert.equal(check.ok, true, JSON.stringify(check.errors));
  assert.ok(check.nodeCount >= 8);
});

test('validatePresentation deterministically catches broken beta_P bindings and unsafe script injection', () => {
  const contract = makeTwoModuleContract();
  const badP = {
    version: PRESENTATION_VERSION,
    navigation: 'single',
    theme: { accent: 'indigo', density: 'compact', radius: 'medium' },
    views: [
      {
        id: 'v1',
        title: '<script>alert(1)</script>',
        roles: ['unknownRole'],
        root: {
          id: 'root',
          type: 'stack',
          children: [
            {
              id: 't1',
              type: 'table',
              query: 'listStock',
              columns: [{ field: 'secretUnprojectedCol', label: 'Bad' }],
            },
            {
              id: 'b1',
              type: 'button',
              label: 'Ghost',
              command: 'nonExistentCmd',
            },
          ],
        },
      },
    ],
    overrides: [{ target: 't1', style: { color: 'not-a-color' } }],
  };

  const check = validatePresentation(contract, badP);
  assert.equal(check.ok, false);
  const codes = new Set(check.errors.map((e) => e.code));
  assert.ok(codes.has('UNSAFE_MARKUP'));
  assert.ok(codes.has('UNKNOWN_ROLE'));
  assert.ok(codes.has('UNPROJECTED_FIELD'));
  assert.ok(codes.has('INVALID_COMMAND_BINDING'));
  assert.ok(codes.has('INVALID_STYLE_TOKEN'));
});

test('applyPresentationPatch merges layout ops and fine-grained overrides[] without losing prior memory', () => {
  const contract = makeTwoModuleContract();
  const baseP = deriveFallbackPresentation(contract);
  const { presentation: p1, overrideCount: c1 } = applyPresentationPatch(
    baseP,
    {
      appPatch: { navigation: 'top-tabs' },
      styleOverrides: [
        { target: 'app::sidebar', targetLabel: 'Nav', style: { bg: '#0f172a', color: 'white' } },
        { target: 'm_stockItem_total::value', targetLabel: 'Stock Count', semanticAnchor: { query: 'listStock', part: 'value' }, style: { color: 'emerald', fontSize: '2xl' } },
      ],
    },
    { userPrompt: 'Dark nav and emerald stock count' },
  );
  assert.equal(c1, 2);
  assert.equal(p1.navigation, 'top-tabs');
  assert.equal(p1.overrides.length, 2);

  // Second patch updates only one override; the other must survive
  const { presentation: p2 } = applyPresentationPatch(p1, {
    themePatch: { accent: 'emerald' },
    styleOverrides: [{ target: 'm_stockItem_total::value', style: { fontFamily: 'mono' } }],
  });
  assert.equal(p2.theme.accent, 'emerald');
  assert.equal(p2.overrides.length, 2);
  const stockOvr = p2.overrides.find((o) => o.target === 'm_stockItem_total::value');
  assert.deepEqual(stockOvr.style, { color: 'emerald', fontSize: '2xl', fontFamily: 'mono' });
  assert.equal(validatePresentation(contract, p2).ok, true);
});

test('verifyChangeStability PASSES scoped evolution with 100% Frozen hash locks and Control Scenario replay', () => {
  const beforeContract = makeTwoModuleContract();
  const baseP = deriveFallbackPresentation(beforeContract);
  const { presentation: beforeP } = applyPresentationPatch(baseP, {
    styleOverrides: [
      { target: 'app::sidebar', style: { bg: '#0f172a', color: 'white' } },
      { target: 'm_stockItem_total::value', style: { color: 'rose', fontSize: '2xl' } },
    ],
  });

  // Unlock ONLY orderReq / view_orderReq — stockItem / view_stockItem / listStock / addStock / nonNegQty / shell / overrides are FROZEN!
  const graph = buildImpactGraph(beforeContract, beforeP, { views: ['view_orderReq'] });
  assert.deepEqual(graph.unlockedViews, ['view_orderReq']);
  assert.deepEqual(graph.frozenViews, ['view_stockItem']);

  const afterContract = structuredClone(beforeContract);
  afterContract.entities.find((e) => e.id === 'orderReq').fields.find((f) => f.id === 'status').values.push('rejected');
  afterContract.commands.push({
    id: 'rejectOrder',
    sources: ['s1'],
    roles: ['reviewer'],
    target: { entity: 'orderReq', by: 'orderId' },
    input: [{ id: 'orderId', type: 'ref(orderReq)', required: true }],
    guard: ['eq', ['row', 'status'], 'draft'],
    effects: [{ op: 'update', entity: 'orderReq', set: { status: 'rejected' } }],
    modifies: ['orderReq.status'],
    ensures: [['eq', ['row', 'status'], 'rejected']],
  });

  const { presentation: afterP } = applyPresentationPatch(beforeP, {
    ops: [
      {
        op: 'insert',
        parentId: 'tbl_listOrders',
        slot: 'rowActions',
        node: { id: 'btn_reject_order', type: 'button', label: 'Reject', command: 'rejectOrder', variant: 'danger' },
      },
    ],
  });

  const receipt = verifyChangeStability({
    beforeContract,
    afterContract,
    beforePresentation: beforeP,
    afterPresentation: afterP,
    scopeConfig: { views: ['view_orderReq'], entities: ['orderReq'], commands: ['rejectOrder'] },
    replayControls: true,
  });

  assert.equal(receipt.passed, true, JSON.stringify(receipt.violations));
  assert.equal(receipt.verdict, 'PASS');
  assert.equal(receipt.scenarioReplays.length, 2);
  assert.equal(receipt.scenarioReplays[0].scenarioId, 'stockControl');
  assert.equal(receipt.scenarioReplays[0].pass, true);
  assert.equal(receipt.scenarioReplays[1].scenarioId, 'orderFlow');
  assert.equal(receipt.scenarioReplays[1].pass, true);
  assert.ok(receipt.frozenReport.every((f) => f.intact));
  assert.ok(receipt.overrideAudit.every((o) => o.status === 'SURVIVED_EXACT'));
});

test('verifyChangeStability BLOCKS out-of-scope drift on Frozen views, commands, and theme with SCOPE_VIOLATION', () => {
  const beforeContract = makeTwoModuleContract();
  const beforeP = deriveFallbackPresentation(beforeContract);

  const afterContract = structuredClone(beforeContract);
  // Rogue out-of-scope mutation on Frozen command addStock!
  afterContract.commands.find((c) => c.id === 'addStock').roles.push('reviewer');

  const afterP = structuredClone(beforeP);
  // Rogue out-of-scope mutation on Frozen view view_stockItem + Frozen global theme!
  afterP.views.find((v) => v.id === 'view_stockItem').title = 'Hacked Title';
  afterP.theme.accent = 'rose';

  const receipt = verifyChangeStability({
    beforeContract,
    afterContract,
    beforePresentation: beforeP,
    afterPresentation: afterP,
    scopeConfig: { views: ['view_orderReq'] },
  });

  assert.equal(receipt.passed, false);
  assert.equal(receipt.verdict, 'BLOCKED_SCOPE_VIOLATION');
  const violatedKeys = new Set(receipt.violations.map((v) => v.key));
  assert.ok(violatedKeys.has('command:addStock'));
  assert.ok(violatedKeys.has('view:view_stockItem'));
  assert.ok(violatedKeys.has('app:shell-theme'));
});
