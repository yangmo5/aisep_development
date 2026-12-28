import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { normalizePresentation, validatePresentation } from '../dsl/index.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { displayLabels } from '../gen/labels.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { compileContract } from '../runtime/contract.mjs';
import { exportApplication } from '../export/index.mjs';
import {
  adaptProjectPractices,
  proposeLibraryCandidate,
  reviewLibraryCandidate,
} from '../../server/knowledge/practice-adaptation.mjs';
import { productReviewContext } from '../../server/knowledge/decision-guidance.mjs';
import { buildBlueprintModel } from '../../studio-prototype/src/kernel-blueprint-model.mjs';

function erpCrossWriteContract({ omitMaterialModifies = false, qualityContracts } = {}) {
  return {
    version: 'rdl-k/1',
    roles: ['buyer', 'warehouse'],
    entities: [
      {
        id: 'material',
        fields: [
          { id: 'code', type: 'text', required: true, maxLength: 32 },
          { id: 'stock_qty', type: 'integer', required: true, min: 0, default: 0 },
        ],
      },
      {
        id: 'order',
        fields: [
          { id: 'material_id', type: 'ref(material)', required: true },
          { id: 'qty', type: 'integer', required: true, min: 1 },
          { id: 'status', type: 'enum', values: ['open', 'received'], required: true, default: 'open' },
        ],
      },
    ],
    commands: [
      {
        id: 'createMaterial',
        sources: ['s1'],
        roles: ['warehouse'],
        input: [
          { id: 'code', type: 'text', required: true, maxLength: 32 },
          { id: 'stock_qty', type: 'integer', required: true, min: 0 },
        ],
        guard: ['gt', ['len', ['input', 'code']], 0],
        effects: [{ op: 'insert', entity: 'material', set: { code: ['input', 'code'], stock_qty: ['input', 'stock_qty'] } }],
        modifies: ['material.code', 'material.stock_qty'],
        ensures: [['gte', ['row', 'stock_qty'], 0]],
      },
      {
        id: 'createOrder',
        sources: ['s1'],
        roles: ['buyer'],
        input: [
          { id: 'material_id', type: 'ref(material)', required: true },
          { id: 'qty', type: 'integer', required: true, min: 1 },
        ],
        guard: ['gt', ['input', 'qty'], 0],
        effects: [{ op: 'insert', entity: 'order', set: { material_id: ['input', 'material_id'], qty: ['input', 'qty'], status: 'open' } }],
        modifies: ['order.material_id', 'order.qty', 'order.status'],
        ensures: [['eq', ['row', 'status'], 'open']],
      },
      {
        id: 'receiveOrder',
        sources: ['s1'],
        roles: ['warehouse'],
        target: { entity: 'order', by: 'orderId' },
        input: [
          { id: 'orderId', type: 'ref(order)', required: true },
          { id: 'deltaSign', type: 'enum', values: ['add', 'sub'], required: true, default: 'add' },
        ],
        guard: ['eq', ['row', 'status'], 'open'],
        effects: [
          { op: 'update', entity: 'order', set: { status: 'received' } },
          {
            op: 'update',
            entity: 'material',
            id: ['row', 'material_id'],
            set: {
              stock_qty: [
                'if',
                ['eq', ['input', 'deltaSign'], 'add'],
                ['add', ['row', 'stock_qty'], ['row', 'qty', 1]],
                ['sub', ['row', 'stock_qty'], ['row', 'qty', 1]],
              ],
            },
          },
        ],
        modifies: omitMaterialModifies ? ['order.status'] : ['order.status', 'material.stock_qty'],
        ensures: [['eq', ['row', 'status'], 'received']],
      },
      {
        id: 'purgeLinkedOrder',
        sources: ['s1'],
        roles: ['warehouse'],
        input: [{ id: 'targetOrderId', type: 'integer', required: true }],
        guard: ['gt', ['input', 'targetOrderId'], 0],
        effects: [{ op: 'delete', entity: 'order', id: ['input', 'targetOrderId'] }],
        modifies: ['order.material_id', 'order.qty', 'order.status'],
        ensures: [],
      },
    ],
    queries: [
      { id: 'materials', sources: ['s1'], roles: ['buyer', 'warehouse'], entity: 'material', where: true, fields: ['_id', 'code', 'stock_qty'] },
      { id: 'orders', sources: ['s1'], roles: ['buyer', 'warehouse'], entity: 'order', where: true, fields: ['_id', 'material_id', 'qty', 'status'] },
    ],
    invariants: [
      { id: 'stockNonNegative', sources: ['s1'], check: ['not', ['exists', 'material', ['lt', ['row', 'stock_qty'], 0]]] },
    ],
    ...(qualityContracts ? { qualityContracts } : {}),
    scenarios: [
      {
        id: 'atomicReceive',
        sources: ['s1'],
        steps: [
          { actor: { id: 'w1', roles: ['warehouse'] }, command: 'createMaterial', input: { code: 'M-01', stock_qty: 10 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'b1', roles: ['buyer'] }, command: 'createOrder', input: { material_id: 1, qty: 5 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'w1', roles: ['warehouse'] }, command: 'receiveOrder', input: { orderId: 1, deltaSign: 'add' }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'w1', roles: ['warehouse'] }, query: 'materials', expect: { status: 'ok', rows: [{ _id: 1, code: 'M-01', stock_qty: 15 }] } },
        ],
      },
    ],
    gaps: [],
    sources: [{ id: 's1', text: '仓库收货后自动原子回写物料库存，且库存不得为负。' }],
  };
}

test('P0-1 + P1-6: normalizePresentation upgrades string rowActions & horizontal metric stacks, and displayLabels preserves command input enums', () => {
  const contract = erpCrossWriteContract();
  const labels = displayLabels(contract, {
    commands: { receiveOrder: '确认收货', createMaterial: '新增物料' },
    entities: { material: '物料台账', order: '采购单' },
    values: {
      'order.status.open': '待收货',
      'order.status.received': '已入库',
      'receiveOrder.deltaSign.add': '入库增加',
      'receiveOrder.deltaSign.sub': '冲减扣库',
    },
  });
  assert.equal(labels.values['receiveOrder.deltaSign.add'], '入库增加');
  assert.equal(labels.values['receiveOrder.deltaSign.sub'], '冲减扣库');

  const rawPres = {
    version: 'aisep-p/1',
    brandTitle: '采购库存演示',
    navigation: 'single',
    views: [
      {
        id: 'main',
        title: '采购与库存',
        roles: ['buyer', 'warehouse'],
        root: {
          id: 'v_root',
          type: 'stack',
          dir: 'v',
          children: [
            {
              id: 'kpi_row',
              type: 'stack',
              dir: 'h',
              gap: 'md',
              children: [
                { id: 'm1', type: 'metric', label: '物料数', query: 'materials', aggregate: 'count' },
                { id: 'm2', type: 'metric', label: '采购单数', query: 'orders', aggregate: 'count' },
              ],
            },
            {
              id: 'tbl_orders',
              type: 'table',
              query: 'orders',
              columns: [
                { field: '_id', label: '单号', kind: 'number' },
                { field: 'material_id', label: '物料', kind: 'text' },
                { field: 'status', label: '状态', kind: 'badge' },
              ],
              rowActions: ['receiveOrder'],
            },
          ],
        },
      },
    ],
  };

  // Raw unnormalized string rowActions must be caught by validator
  const rawCheck = validatePresentation(contract, rawPres);
  assert.equal(rawCheck.ok, false);
  assert.ok(rawCheck.errors.some((e) => e.code === 'INVALID_ROW_ACTION'));

  // Normalization repairs both rowActions and pure-metric horizontal stack
  const normalized = normalizePresentation(contract, rawPres, labels);
  assert.equal(normalized.views[0].root.children[0].type, 'grid');
  assert.equal(normalized.views[0].root.children[0].cols, 2);
  const actionBtn = normalized.views[0].root.children[1].rowActions[0];
  assert.equal(actionBtn.type, 'button');
  assert.equal(actionBtn.command, 'receiveOrder');
  assert.equal(actionBtn.label, '确认收货');
  assert.equal(validatePresentation(contract, normalized).ok, true);

  // renderPresentationHtml defensively normalizes even raw pre-existing specs
  const html = renderPresentationHtml({ contract, presentation: rawPres, labels });
  assert.match(html, /"label":"确认收货"/u);
  assert.match(html, /"type":"grid"/u);
});

test('P0-2: rdl-k/1 runtime executes atomic cross-entity update/delete with modifies & invariant rollback guarantees', () => {
  const contract = erpCrossWriteContract();
  assert.doesNotThrow(() => compileContract(contract));
  const kernel = openKernel(contract);
  const wh = { id: 'wh-1', roles: ['warehouse'] };
  const buyer = { id: 'b-1', roles: ['buyer'] };

  // 1. Atomic cross-entity update succeeds and updates both order & material
  assert.deepEqual(kernel.command('createMaterial', wh, { code: 'M-01', stock_qty: 10 }), { status: 'ok', id: 1 });
  assert.deepEqual(kernel.command('createOrder', buyer, { material_id: 1, qty: 6 }), { status: 'ok', id: 1 });
  assert.deepEqual(kernel.command('receiveOrder', wh, { orderId: 1, deltaSign: 'add' }), { status: 'ok', id: 1 });
  assert.equal(kernel.query('materials', wh).rows[0].stock_qty, 16);
  assert.equal(kernel.query('orders', wh).rows[0].status, 'received');

  // 2. Cross-entity violation rolls back BOTH order and material cleanly
  assert.deepEqual(kernel.command('createOrder', buyer, { material_id: 1, qty: 20 }), { status: 'ok', id: 2 });
  const failRes = kernel.command('receiveOrder', wh, { orderId: 2, deltaSign: 'sub' });
  assert.equal(failRes.status, 'invalid');
  assert.equal(failRes.code, 'TYPE'); // min: 0 type check or invariant rolls back atomically
  assert.equal(kernel.query('materials', wh).rows[0].stock_qty, 16);
  assert.equal(kernel.query('orders', wh).rows[1].status, 'open');

  // 3. Explicit cross-entity delete works and missing target cleanly denies with TARGET
  assert.deepEqual(kernel.command('purgeLinkedOrder', wh, { targetOrderId: 2 }), { status: 'ok', id: 2 });
  assert.equal(kernel.query('orders', wh).rows.length, 1);
  const missingDel = kernel.command('purgeLinkedOrder', wh, { targetOrderId: 999 });
  assert.deepEqual(missingDel, { status: 'denied', code: 'TARGET', ruleId: 'purgeLinkedOrder' });
  kernel.close();

  // 4. Undeclared cross-entity modifies fails with MODIFIES and rolls back
  const strictKernel = openKernel(erpCrossWriteContract({ omitMaterialModifies: true }));
  assert.deepEqual(strictKernel.command('createMaterial', wh, { code: 'M-02', stock_qty: 5 }), { status: 'ok', id: 1 });
  assert.deepEqual(strictKernel.command('createOrder', buyer, { material_id: 1, qty: 3 }), { status: 'ok', id: 1 });
  const deniedMod = strictKernel.command('receiveOrder', wh, { orderId: 1, deltaSign: 'add' });
  assert.deepEqual(deniedMod, { status: 'denied', code: 'MODIFIES', ruleId: 'receiveOrder' });
  assert.equal(strictKernel.query('materials', wh).rows[0].stock_qty, 5);
  assert.equal(strictKernel.query('orders', wh).rows[0].status, 'open');
  strictKernel.close();
});

test('P0-3: acceptance.mjs enforces baseline Quality Contracts K by default and fails on violated authored K', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'aisep-k-accept-'));
  try {
    const baseContract = erpCrossWriteContract();
    const okDir = join(tmp, 'baseline-ok');
    exportApplication({ number: 1, contract: baseContract, html: '<!doctype html><html><body>ok</body></html>', labels: {} }, okDir);
    const out = execFileSync(process.execPath, [join(okDir, 'tests', 'acceptance.mjs')], { encoding: 'utf8' });
    const report = JSON.parse(out.trim());
    assert.equal(report.passed, true);
    assert.equal(report.qualityContracts.source, 'baseline-default');
    assert.ok(report.qualityContracts.total >= 4);
    assert.equal(report.qualityContracts.measured, report.qualityContracts.total);
    assert.equal(report.qualityContracts.failedCount, 0);

    // Impossible authored SLA threshold must fail acceptance with QUALITY_CONTRACT_FAILED
    const strictContract = erpCrossWriteContract({
      qualityContracts: [
        { id: 'impossibleBoot', label: 'Impossible boot', sources: ['s1'], metric: 'startup_ms', operator: 'lt', target: 0, unit: 'ms' },
      ],
    });
    const failDir = join(tmp, 'authored-fail');
    exportApplication({ number: 1, contract: strictContract, html: '<!doctype html><html><body>ok</body></html>', labels: {} }, failDir);
    let failedCode = null;
    try {
      execFileSync(process.execPath, [join(failDir, 'tests', 'acceptance.mjs')], { encoding: 'utf8', stdio: 'pipe' });
    } catch (err) {
      const parsed = JSON.parse(String(err.stderr || '').trim());
      failedCode = parsed.code;
    }
    assert.equal(failedCode, 'QUALITY_CONTRACT_FAILED');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('P0-4: §3.2 project Adapt rules & approved curated shared library entries feed back into productReviewContext without leaking across projects', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'aisep-adapt-loop-'));
  try {
    const projectADir = join(tmp, 'proj-a');
    const dataRoot = join(tmp, 'data');
    const contract = erpCrossWriteContract();
    const adaptStore = adaptProjectPractices(projectADir, { spec: { number: 1, contract }, projectId: 'proj-a' });
    const localRules = adaptStore.current.localRules;
    assert.ok(localRules.some((r) => r.verdict === 'missing'));

    const { candidate } = proposeLibraryCandidate(dataRoot, {
      title: '跨模块库存原子回写与负库存护栏',
      scope: '采购单收货或领料出库同步更新物料库存数量时适用。',
      guidance: '在收货命令中通过原子跨实体更新扣减或增加库存，并用全局不变量守卫库存不为负。',
    });
    // Pending candidate must NEVER be retrieved
    const beforeApproval = productReviewContext('采购单收货同步更新物料库存数量', {
      promotedPractices: [],
      projectLocalRules: localRules,
    });
    assert.ok(beforeApproval.checks.some((c) => c.includes('待补强')));
    assert.ok(beforeApproval.trace.some((t) => t.id.startsWith('prac.')));
    assert.equal(beforeApproval.practices.some((p) => p.curated), false);

    // After explicit human approval, promoted practice enters retrieval
    const reviewed = reviewLibraryCandidate(dataRoot, candidate.id, { decision: 'approved', note: 'Verified on ERP' });
    const afterApproval = productReviewContext('采购单收货同步更新物料库存数量', {
      promotedPractices: reviewed.state.promoted,
      projectLocalRules: [],
    });
    assert.ok(afterApproval.practices.some((p) => p.curated && p.id === `curated-${candidate.id}`));
    assert.ok(afterApproval.trace.some((t) => t.id === `curated-${candidate.id}`));
    // Project B (no projectLocalRules) must NOT see Project A's local adaptation checks
    assert.equal(afterApproval.checks.some((c) => c.includes('本项目待补强')), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('P1-7: Blueprint model detects cross-entity atomic write edges and mines Chinese command labels from Presentation', () => {
  const contract = erpCrossWriteContract();
  const presentation = {
    version: 'aisep-p/1',
    brandTitle: '采购库存',
    navigation: 'single',
    views: [
      {
        id: 'v1',
        title: '订单',
        roles: ['warehouse'],
        root: {
          id: 'r1',
          type: 'table',
          query: 'orders',
          columns: [{ field: '_id', label: '单号' }],
          rowActions: [{ id: 'btn_recv', type: 'button', command: 'receiveOrder', label: '确认收货入库' }],
        },
      },
    ],
  };
  const bp = buildBlueprintModel({ spec: { contract, presentation, labels: {} }, zh: true });
  const writeEdge = bp.relations.find((r) => r.kind === 'rule' && r.from === 'order' && r.to === 'material');
  assert.ok(writeEdge, 'Blueprint must show cross-entity atomic write edge from order to material');
  assert.equal(writeEdge.label, '确认收货入库');
  assert.match(writeEdge.detail, /同一事务中联动读写/u);
});
