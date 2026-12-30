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
import { compileContract, validateContract } from '../runtime/contract.mjs';
import { exportApplication } from '../export/index.mjs';
import {
  adaptProjectPractices,
  proposeLibraryCandidate,
  reviewLibraryCandidate,
} from '../../server/knowledge/practice-adaptation.mjs';
import { productReviewContext } from '../../server/knowledge/decision-guidance.mjs';
import { normalizeAiDefaults } from '../gen/product-review.mjs';
import { OpenAIChatClient } from '../../server/model.mjs';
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
  contract.commands.push({
    id: 'verifyOrder',
    sources: ['s1'],
    roles: ['warehouse'],
    target: { entity: 'order', by: 'orderId' },
    input: [{ id: 'orderId', type: 'ref(order)', required: true }],
    guard: ['and', ['eq', ['row', 'status'], 'open'],
      ['exists', 'material', ['eq', ['row', '_id'], ['row', 'material_id', 1]]]],
    effects: [{ op: 'update', entity: 'order', set: { status: 'open' } }],
    modifies: ['order.status'],
    ensures: [],
  });
  assert.doesNotThrow(() => compileContract(contract));
  const kernel = openKernel(contract);
  const warehouse = { id: 'wh-1', roles: ['warehouse'] };
  const buyer = { id: 'b-1', roles: ['buyer'] };
  try {
    assert.equal(kernel.command('createMaterial', warehouse, { code: 'M-01', stock_qty: 10 }).status, 'ok');
    assert.equal(kernel.command('createOrder', buyer, { material_id: 1, qty: 6 }).status, 'ok');
    assert.equal(kernel.command('verifyOrder', warehouse, { orderId: 1 }).status, 'ok');
    assert.equal(kernel.query('materials', warehouse).rows[0].stock_qty, 10);
    assert.equal(kernel.command('receiveOrder', warehouse, { orderId: 1, deltaSign: 'add' }).status, 'ok');
    assert.equal(kernel.query('materials', warehouse).rows[0].stock_qty, 16);
  } finally {
    kernel.close();
  }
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
          rowActions: [
            { id: 'btn_recv', type: 'button', command: 'receiveOrder', label: '确认收货入库' },
            { id: 'btn_verify', type: 'button', command: 'verifyOrder', label: '核验订单' },
          ],
        },
      },
    ],
  };
  const bp = buildBlueprintModel({ spec: { contract, presentation, labels: {} }, zh: true });
  const edges = bp.relations.filter((r) => r.kind === 'rule' && r.from === 'order' && r.to === 'material');
  assert.equal(edges.length, 2, 'Each command must retain its own cross-entity relationship');
  const writeEdge = edges.find((r) => r.rules.some((rule) => rule.id === 'receiveOrder'));
  assert.ok(writeEdge, 'Blueprint must show cross-entity atomic write edge from order to material');
  assert.equal(writeEdge.label, '确认收货入库');
  assert.equal(writeEdge.isWrite, true);
  assert.deepEqual(writeEdge.rules.map((rule) => rule.id), ['receiveOrder']);
  assert.equal(writeEdge.detail, `执行「确认收货入库」时会写入「${writeEdge.toLabel}」。`);

  const readEdge = edges.find((r) => r.rules.some((rule) => rule.id === 'verifyOrder'));
  assert.ok(readEdge, 'Blueprint must show the separate material validation edge');
  assert.equal(readEdge.label, '核验订单');
  assert.equal(readEdge.isWrite, false);
  assert.deepEqual(readEdge.rules.map((rule) => rule.id), ['verifyOrder']);
  assert.notEqual(readEdge.id, writeEdge.id);
  assert.equal(readEdge.detail, `执行「核验订单」时，实时校验「${readEdge.toLabel}」的业务状态或额度约束。`);
});

test('Track A determinism: normalizeAiDefaults blocks conflicting business-field sort defaults and json_object defaults to temperature=0', async () => {
  const cleaned = normalizeAiDefaults([
    { id: 'sort-by-code', label: '按编号升序', summary: '列表默认按设备编号升序排列。', ruleRefs: [] },
    { id: 'sort-by-id', label: '按默认顺序', summary: '新列表默认按 _id 升序排列。', ruleRefs: [] },
    { id: 'nonempty', label: '必填校验', summary: '必填字段不可为空。', ruleRefs: [] },
  ]);
  assert.deepEqual(cleaned.map((x) => x.id), ['sort-by-id', 'nonempty']);

  let seenBodies = [];
  const client = new OpenAIChatClient({
    apiKey: 'test-key',
    fetchImpl: async (_url, init) => {
      seenBodies.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ choices: [{ message: { content: '{}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
        },
      };
    },
  });
  await client.chat([{ role: 'user', content: 'hi' }], [], { responseFormat: 'json_object' });
  await client.chat([{ role: 'user', content: 'hi' }], [], {});
  assert.equal(seenBodies[0].temperature, 0);
  assert.equal(seenBodies[1].temperature, 0.2);
});

test('Track-A: displayLabels resolves nested entity/command/enum label trees and blocks prototype keys', () => {
  const contract = validateContract({
    version: 'rdl-k/1',
    roles: ['admin', 'employee'],
    entities: [{
      id: 'device',
      fields: [
        { id: 'code', type: 'text' },
        { id: 'status', type: 'enum', values: ['available', 'borrowed', 'import.v2'] },
      ],
    }],
    commands: [{
      id: 'createDevice',
      sources: ['s1'],
      roles: ['admin'],
      input: [
        { id: 'code', type: 'text' },
        { id: 'status', type: 'enum', values: ['available', 'borrowed'] },
      ],
      guard: true,
      effects: [{ op: 'insert', entity: 'device', set: { code: ['input', 'code'], status: ['input', 'status'] } }],
      modifies: ['device.code', 'device.status'],
      ensures: [],
    }],
    queries: [{ id: 'listDevices', sources: ['s1'], roles: ['admin', 'employee'], entity: 'device', where: true, fields: ['_id', 'code', 'status'] }],
    invariants: [],
    gaps: [],
    sources: [{ id: 's1', text: 'admin creates device' }],
    scenarios: [{
      id: 'ok',
      sources: ['s1'],
      steps: [{ actor: { id: 'a1', roles: ['admin'] }, command: 'createDevice', input: { code: 'D-1', status: 'available' }, expect: { status: 'ok', id: 1 } }],
    }],
  });

  const inherited = Object.create({ device: { code: '继承非法' } });
  const result = displayLabels(contract, {
    roles: { admin: '管理员', employee: '员工' },
    entities: { device: '设备' },
    commands: { createDevice: '录入设备' },
    queries: { listDevices: '设备列表' },
    fields: { ...inherited, device: { code: '设备编号', status: '状态' } },
    inputs: { createDevice: { code: '设备编号', status: '初始状态' } },
    values: {
      device: { status: { available: '在库', borrowed: '借出', 'import.v2': '二版导入' } },
      'createDevice.status': { available: '在库', borrowed: '借出' },
    },
  });

  assert.deepEqual(result.fields, { 'device.code': '设备编号', 'device.status': '状态' });
  assert.deepEqual(result.inputs, { 'createDevice.code': '设备编号', 'createDevice.status': '初始状态' });
  assert.deepEqual(result.values, {
    'device.status.available': '在库',
    'device.status.borrowed': '借出',
    'device.status.import.v2': '二版导入',
    'createDevice.status.available': '在库',
    'createDevice.status.borrowed': '借出',
  });
});

test('Track-A: deepseek-flash keeps explicit low on first pass and escalates adaptive semantic retries', async () => {
  const { createMeter } = await import('../gen/usage.mjs');
  const tmpDir = mkdtempSync(join(tmpdir(), 'aisep-flash-effort-'));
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
    await ask('productDraft', 'p', {}, 0, { effort: 'low' });
    await ask('productReview', 'p', {}, 0, { effort: 'low' });
    await ask('productReview', 'p', { failure: { code: 'UNRESOLVED_TOPIC' } }, 1, { effort: 'low', lockEffort: false });
    await ask('contract', 'p', {}, 0, { effort: 'low' });
    await ask('contract', 'p', { failure: { code: 'CONTRACT' } }, 1, { effort: 'low', lockEffort: false });
    await ask('contract', 'p', { failure: { code: 'OUTPUT_TRUNCATED' } }, 1, { effort: 'low' });
    assert.deepEqual(seen, ['low', 'low', 'high', 'low', 'high', 'low']);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Shared Platform Invariants: all 4 requirement agents derive from one SSOT within size budgets', async () => {
  const { PLATFORM_INVARIANTS, sharedPlatformGuidance } = await import('../gen/platform-invariants.mjs');
  const { productDraftPrompt, productReviewPrompt } = await import('../gen/product-review.mjs');
  const { buildContractPrompt } = await import('../gen/prompts.mjs');

  assert.ok(productDraftPrompt.includes(PLATFORM_INVARIANTS.hostManagedAuth.compact));
  assert.ok(Buffer.byteLength(productDraftPrompt, 'utf8') < 1800, 'productDraftPrompt must stay well below 2 KB');
  assert.ok(productReviewPrompt.includes(sharedPlatformGuidance('productReview')));
  assert.ok(productReviewPrompt.length < 2300, 'productReviewPrompt must stay below 2300 chars');

  const contractText = buildContractPrompt({ includeClarification: false });
  assert.ok(contractText.includes(sharedPlatformGuidance('contract')));
  assert.ok(sharedPlatformGuidance('expectation').includes(PLATFORM_INVARIANTS.defaultOrderById.rule));
  assert.ok(sharedPlatformGuidance('expectation').includes(PLATFORM_INVARIANTS.singleQueryById.rule));
  assert.ok(sharedPlatformGuidance('expectation').includes(PLATFORM_INVARIANTS.trimText.rule));
  assert.ok(sharedPlatformGuidance('expectation').includes(PLATFORM_INVARIANTS.guardVsTypeRef.rule));
});

test('Unified Core: execution-core topological waves, SharedWorkspace artifact inheritance & Stage 4 static mode alignment', async () => {
  const {
    EXECUTION_MODES,
    createTaskNode,
    computeTopologicalWaves,
    inheritPreservedArtifacts,
    createSharedWorkspace,
    compileDeliveryWorkflowSync,
  } = await import('../orchestration/index.mjs');

  const n1 = createTaskNode({ id: 'base', mode: EXECUTION_MODES.DYNAMIC, stage: 'contract', writes: ['entity:a'] });
  const n2 = createTaskNode({ id: 'ops', mode: EXECUTION_MODES.DYNAMIC, stage: 'contract', dependsOn: ['base'], writes: ['entity:b'] });
  const n3 = createTaskNode({ id: 'ui', mode: EXECUTION_MODES.DYNAMIC, stage: 'render', dependsOn: ['base'], writes: ['view'] });
  const waves = computeTopologicalWaves([n1, n2, n3]);
  assert.equal(waves.length, 2);
  assert.deepEqual(waves[0].map((n) => n.id), ['base']);
  assert.deepEqual(waves[1].map((n) => n.id).sort(), ['ops', 'ui']);

  // Cycle rejection
  assert.throws(
    () => computeTopologicalWaves([
      createTaskNode({ id: 'x', stage: 'contract', dependsOn: ['y'] }),
      createTaskNode({ id: 'y', stage: 'contract', dependsOn: ['x'] }),
    ]),
    { code: 'TASK_GRAPH_CYCLE' },
  );

  // Artifact inheritance on view reuse (prevents E2 losing previous.presentation after E1 skips UI redraw)
  const prevPres = { version: 'aisep-p/1', brandTitle: 'Demo', navigation: 'sidebar', views: [{ id: 'v1' }] };
  const ws = createSharedWorkspace({
    mode: EXECUTION_MODES.DYNAMIC,
    previous: { presentation: prevPres, design: { subsystems: [{ id: 'core', title: '核心', entities: ['a'] }] } },
  });
  const inherited = ws.inheritArtifacts({ page: { html: '<html>ok</html>', attempts: 0 }, design: null, reusedView: true });
  assert.equal(inherited.inheritedPresentation, true);
  assert.equal(inherited.page.presentation.brandTitle, 'Demo');
  assert.equal(inherited.page.presentation.subsystems[0].id, 'core');
  assert.equal(inherited.design.subsystems[0].id, 'core');

  // Stage 4 static compiler emits unified static TaskNodes
  const wf = compileDeliveryWorkflowSync({ contract: erpCrossWriteContract() });
  assert.equal(wf.mode, EXECUTION_MODES.STATIC);
  assert.equal(wf.summary.mode, EXECUTION_MODES.STATIC);
  assert.ok(Array.isArray(wf.unifiedTasks) && wf.unifiedTasks.length === wf.bindings.length);
  assert.ok(wf.unifiedTasks.every((t) => t.mode === EXECUTION_MODES.STATIC));
});

test('Unified Routing & Cold-Start Decomposer: picked-style preservation clause, 6+ entity trigger, & staged wave merge', async () => {
  const { assessTurnStrategy } = await import('../gen/thinking-mode.mjs');
  const { shouldDecomposeColdStart, validateWavePlan, compileLargeColdStart } = await import('../gen/cold-start-decomposer.mjs');
  const { materialize } = await import('../gen/pipeline.mjs');
  const { createSharedWorkspace } = await import('../orchestration/execution-core.mjs');

  // Selection is only a reference; the shortcut needs a semantic assessment.
  const styleTurn = {
    text: '把这个主视图的强调色改成深墨绿 #0f766e，圆角调紧凑一点，不改任何业务规则。',
    previous: { contract: erpCrossWriteContract() },
    selectedTarget: { target: 'material.header', viewId: 'material' },
  };
  const strat = assessTurnStrategy(styleTurn);
  assert.equal(strat.signals.isStyleLike, true);
  assert.equal(strat.signals.isPickedStyleFastLane, false);
  assert.equal(assessTurnStrategy({ ...styleTurn, semanticStyleOnly: true }).signals.isPickedStyleFastLane, true);
  assert.equal(assessTurnStrategy({ ...styleTurn, semanticStyleOnly: true,
    text: '把强调色改成墨绿，同时新增审批规则。' }).signals.isPickedStyleFastLane, false);

  // Small 2-entity prompt stays direct; 6-entity prompt triggers staged wave decomposition
  assert.equal(shouldDecomposeColdStart({ text: '做一个包含物料（material）和采购单（purchase_order）的简单进销存系统。' }), false);
  const sixEntityPrompt = `请构建多模块综合管理平台，包含 4 类角色：仓管员（warehouse）、采购员（buyer）、销售员（sales）、财务（finance）。
包含 6 个核心业务对象：
1）仓区（warehouse_zone）：编码唯一、名称。
2）供应商（supplier）：编码唯一、名称、状态。
3）物料台账（material）：编码唯一、名称、单价、库存量、所属仓区。
4）采购单（purchase_order）：关联供应商、关联物料、数量、状态。
5）销售单（sales_order）：客户名、关联物料、数量、状态。
6）付款单（payment_voucher）：关联采购单、金额、状态。
请落实全部权限隔离与库存原子联动，接口 P95 不超过 200ms。`;
  assert.equal(shouldDecomposeColdStart({ text: sixEntityPrompt }), true);

  // Wave plan validation & topological ordering
  const plan = validateWavePlan({
    roles: ['warehouse', 'buyer'],
    waves: [
      { id: 'wave_ops', title: '业务单据', dependsOn: ['wave_base'], entities: ['purchase_order'], scope: '采购单' },
      { id: 'wave_base', title: '基础主数据', dependsOn: [], entities: ['material'], scope: '物料台账' },
    ],
  });
  assert.deepEqual(plan.waves.map((w) => w.id), ['wave_base', 'wave_ops']);

  // End-to-end staged wave merge using compileContractDelta + replay
  const tmpDir = mkdtempSync(join(tmpdir(), 'aisep-wave-cold-'));
  try {
    const ws = createSharedWorkspace();
    let callIdx = 0;
    const mockAsk = async (_stage, _prompt, _data) => {
      callIdx++;
      if (callIdx === 1) {
        return JSON.stringify({
          roles: ['warehouse', 'buyer'],
          waves: [
            { id: 'w_master', title: '基础主数据', dependsOn: [], entities: ['material'], scope: '物料建档与查询' },
            { id: 'w_order', title: '采购业务', dependsOn: ['w_master'], entities: ['purchase_order'], scope: '采购单与入库联动' },
          ],
        });
      }
      if (callIdx === 2) {
        return JSON.stringify({
          contract: {
            version: 'rdl-k/1',
            roles: ['warehouse', 'buyer'],
            entities: [{ id: 'material', fields: [{ id: 'code', type: 'text', required: true }, { id: 'stock', type: 'integer', required: true, min: 0 }] }],
            commands: [{
              id: 'createMaterial',
              sources: ['s1'],
              roles: ['warehouse'],
              input: [{ id: 'code', type: 'text', required: true }, { id: 'stock', type: 'integer', required: true, min: 0 }],
              guard: ['gt', ['len', ['input', 'code']], 0],
              effects: [{ op: 'insert', entity: 'material', set: { code: ['input', 'code'], stock: ['input', 'stock'] } }],
              modifies: ['material.code', 'material.stock'],
              ensures: [['gte', ['row', 'stock'], 0]],
            }],
            queries: [{ id: 'listMaterials', sources: ['s1'], roles: ['warehouse', 'buyer'], entity: 'material', where: true, fields: ['_id', 'code', 'stock'] }],
            invariants: [],
            gaps: [],
            sources: [{ id: 's1', text: 'build erp' }],
            scenarios: [{
              id: 'sc_m1',
              sources: ['s1'],
              steps: [{ actor: { id: 'w1', roles: ['warehouse'] }, command: 'createMaterial', input: { code: 'M1', stock: 10 }, expect: { status: 'ok', id: 1 } }],
            }],
          },
          labels: { roles: { warehouse: '仓管', buyer: '采购' }, entities: { material: '物料' }, commands: { createMaterial: '新建物料' }, queries: { listMaterials: '物料列表' } },
        });
      }
      return JSON.stringify({
        contractDelta: {
          addEntities: [{ id: 'purchase_order', fields: [{ id: 'materialId', type: 'ref(material)', required: true }, { id: 'qty', type: 'integer', required: true, min: 1 }, { id: 'status', type: 'enum', values: ['open', 'received'], required: true, default: 'open' }] }],
          addCommands: [
            {
              id: 'createPO',
              sources: ['s1'],
              roles: ['buyer'],
              input: [{ id: 'materialId', type: 'ref(material)', required: true }, { id: 'qty', type: 'integer', required: true, min: 1 }],
              guard: true,
              effects: [{ op: 'insert', entity: 'purchase_order', set: { materialId: ['input', 'materialId'], qty: ['input', 'qty'], status: 'open' } }],
              modifies: ['purchase_order.materialId', 'purchase_order.qty', 'purchase_order.status'],
              ensures: [['eq', ['row', 'status'], 'open']],
            },
            {
              id: 'receivePO',
              sources: ['s1'],
              roles: ['warehouse'],
              target: { entity: 'purchase_order', by: 'id' },
              input: [{ id: 'id', type: 'ref(purchase_order)', required: true }],
              guard: ['eq', ['row', 'status'], 'open'],
              effects: [
                { op: 'update', entity: 'purchase_order', set: { status: 'received' } },
                { op: 'update', entity: 'material', id: ['row', 'materialId'], set: { stock: ['add', ['row', 'stock'], ['row', 'qty', 1]] } },
              ],
              modifies: ['purchase_order.status', 'material.stock'],
              ensures: [['eq', ['row', 'status'], 'received']],
            },
          ],
          addQueries: [{ id: 'listPOs', sources: ['s1'], roles: ['warehouse', 'buyer'], entity: 'purchase_order', where: true, fields: ['_id', 'materialId', 'qty', 'status'] }],
          addScenarios: [{
            id: 'sc_po_recv',
            sources: ['s1'],
            steps: [
              { actor: { id: 'w1', roles: ['warehouse'] }, command: 'createMaterial', input: { code: 'M1', stock: 10 }, expect: { status: 'ok', id: 1 } },
              { actor: { id: 'b1', roles: ['buyer'] }, command: 'createPO', input: { materialId: 1, qty: 5 }, expect: { status: 'ok', id: 1 } },
              { actor: { id: 'w1', roles: ['warehouse'] }, command: 'receivePO', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
              { actor: { id: 'w1', roles: ['warehouse'] }, query: 'listMaterials', expect: { status: 'ok', rows: [{ _id: 1, code: 'M1', stock: 15 }] } },
            ],
          }],
        },
        labels: { entities: { purchase_order: '采购单' }, commands: { createPO: '新建采购单', receivePO: '收货入库' }, queries: { listPOs: '采购单列表' } },
      });
    };

    const runChecked = async ({ ask, stage, prompt, data, parse, check }) => {
      const raw = await ask(stage, prompt, data, 0);
      return { ...await check(parse(raw), 1), attempts: 1 };
    };
    const merged = await compileLargeColdStart({
      ask: mockAsk,
      dir: tmpDir,
      text: 'build erp',
      data: { text: 'build erp' },
      now: '2026-01-01T00:00:00.000Z',
      workspace: ws,
      materialize,
      checked: runChecked,
    });
    assert.deepEqual(merged.contract.entities.map((e) => e.id), ['material', 'purchase_order']);
    assert.equal(merged.subsystems.length, 2);
    assert.equal(merged.report.passed, true);
    assert.equal(ws.snapshot().entityCount, 2);
    assert.equal(ws.snapshot().subsystemsCount, 2);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('D4: mergeDesigns preserves full design across multi-wave cold start and E1 modular contractDelta', async () => {
  const { mergeDesigns, compileLargeColdStart } = await import('../gen/cold-start-decomposer.mjs');
  const { generateCandidate, materialize } = await import('../gen/pipeline.mjs');
  const { createSharedWorkspace } = await import('../orchestration/execution-core.mjs');

  const contract = erpCrossWriteContract();
  const prevDesign = {
    goal: '管理物料台账与采购收货入库工作台',
    layout: '左侧按模块切换，主区展示台账列表与快捷操作表单',
    visual: '清爽浅色底板搭配清晰状态标签，突出待收货与库存变化',
    direction: { focus: '物料库存与采购单状态', action: '新建采购单并确认收货', result: '原子回写物料库存', tone: '专业沉稳' },
    tasks: [
      { role: 'warehouse', task: '维护物料与收货', commands: ['createMaterial'], queries: ['materials'] },
      { role: 'buyer', task: '提交采购单', commands: ['createOrder'], queries: ['orders'] },
    ],
    flow: [
      { role: 'warehouse', step: '先建立物料档案', command: 'createMaterial' },
      { role: 'buyer', step: '发起采购单', command: 'createOrder' },
    ],
    subsystems: [{ id: 'ops', title: '进销存运营', entities: ['material', 'order'] }],
  };

  // 1. Missing/stub/invalid nextDesign preserves previous goal/layout/visual/direction/tasks/flow & syncs subsystems
  const preserved = mergeDesigns(
    prevDesign,
    { title: '新平台', summary: '概述', goal: '<b>bad</b>', layout: '   ' },
    contract,
    [{ id: 'ops', title: '进销存运营', entities: ['material', 'order', 'nonexistent'] }],
  );
  assert.equal(preserved.goal, prevDesign.goal);
  assert.equal(preserved.layout, prevDesign.layout);
  assert.equal(preserved.visual, prevDesign.visual);
  assert.deepEqual(preserved.direction, prevDesign.direction);
  assert.equal(preserved.tasks.length, 2);
  assert.equal(preserved.flow.length, 2);
  assert.deepEqual(preserved.subsystems, [{ id: 'ops', title: '进销存运营', entities: ['material', 'order'] }]);

  // 2. Valid nextDesign merges tasks by role+task, merges flow, updates explicit fields, drops invalid refs, respects caps (16/8)
  const manyTasks = Array.from({ length: 20 }, (_, i) => ({
    role: 'warehouse',
    task: `仓库例行任务 ${i + 1}`,
    commands: ['receiveOrder'],
    queries: [],
  }));
  const manyFlows = [
    { role: 'warehouse', step: '确认收货入库', command: 'receiveOrder' },
    { role: 'warehouse', step: '清理作废单据', command: 'purgeLinkedOrder' },
    { role: 'warehouse', step: '查看物料库存', query: 'materials' },
    { role: 'warehouse', step: '查看采购单列表', query: 'orders' },
    { role: 'buyer', step: '查询物料', query: 'materials' },
    { role: 'buyer', step: '查询采购单', query: 'orders' },
    { role: 'ghost', step: '非法角色', command: 'receiveOrder' },
    { role: 'buyer', step: '越权命令', command: 'receiveOrder' },
  ];
  const mergedDirect = mergeDesigns(
    prevDesign,
    {
      goal: '升级后的全流程物料采购管理工作台',
      direction: { tone: '明快紧凑' },
      tasks: [
        { role: 'warehouse', task: '维护物料与收货', commands: ['receiveOrder', 'missingCmd'], queries: ['orders'] },
        { role: 'ghost', task: '无效角色任务', commands: ['createMaterial'], queries: [] },
        ...manyTasks,
      ],
      flow: manyFlows,
    },
    contract,
    [{ id: 'master', title: '基础主数据', entities: ['material'] }, { id: 'procure', title: '采购执行', entities: ['order'] }],
  );
  assert.equal(mergedDirect.goal, '升级后的全流程物料采购管理工作台');
  assert.equal(mergedDirect.layout, prevDesign.layout);
  assert.equal(mergedDirect.visual, prevDesign.visual);
  assert.deepEqual(mergedDirect.direction, { ...prevDesign.direction, tone: '明快紧凑' });
  assert.equal(mergedDirect.tasks.length, 16);
  assert.deepEqual(mergedDirect.tasks[0].commands, ['createMaterial', 'receiveOrder']);
  assert.deepEqual(mergedDirect.tasks[0].queries, ['materials', 'orders']);
  assert.equal(mergedDirect.flow.length, 8);
  assert.deepEqual(mergedDirect.subsystems, [
    { id: 'master', title: '基础主数据', entities: ['material'] },
    { id: 'procure', title: '采购执行', entities: ['order'] },
  ]);

  // 3. Multi-wave cold start merges Wave 1 full design + Wave 2 incremental tasks/flow
  const waveTmp = mkdtempSync(join(tmpdir(), 'aisep-d4-wave-'));
  try {
    const ws = createSharedWorkspace();
    let idx = 0;
    const mockAsk = async () => {
      idx++;
      if (idx === 1) {
        return JSON.stringify({
          roles: ['warehouse', 'buyer'],
          waves: [
            { id: 'w_base', title: '基础主数据', dependsOn: [], entities: ['material'], scope: '物料建档' },
            { id: 'w_ops', title: '采购执行', dependsOn: ['w_base'], entities: ['purchase_order'], scope: '采购与收货' },
          ],
        });
      }
      if (idx === 2) {
        return JSON.stringify({
          contract: {
            version: 'rdl-k/1',
            roles: ['warehouse', 'buyer'],
            entities: [{ id: 'material', fields: [{ id: 'code', type: 'text', required: true }, { id: 'stock', type: 'integer', required: true, min: 0 }] }],
            commands: [{
              id: 'createMaterial',
              sources: ['s1'],
              roles: ['warehouse'],
              input: [{ id: 'code', type: 'text', required: true }, { id: 'stock', type: 'integer', required: true, min: 0 }],
              guard: true,
              effects: [{ op: 'insert', entity: 'material', set: { code: ['input', 'code'], stock: ['input', 'stock'] } }],
              modifies: ['material.code', 'material.stock'],
              ensures: [],
            }],
            queries: [{ id: 'listMaterials', sources: ['s1'], roles: ['warehouse', 'buyer'], entity: 'material', where: true, fields: ['_id', 'code', 'stock'] }],
            invariants: [],
            gaps: [],
            sources: [{ id: 's1', text: 'build erp' }],
            scenarios: [{
              id: 'sc_w1',
              sources: ['s1'],
              steps: [{ actor: { id: 'w1', roles: ['warehouse'] }, command: 'createMaterial', input: { code: 'M1', stock: 10 }, expect: { status: 'ok', id: 1 } }],
            }],
          },
          labels: { roles: { warehouse: '仓管', buyer: '采购' }, entities: { material: '物料' }, commands: { createMaterial: '新建物料' }, queries: { listMaterials: '物料列表' } },
          design: {
            goal: '一体化物料与采购执行平台',
            layout: '顶部子系统切换，主区表格加抽屉录入',
            visual: '简洁高对比浅色工作台',
            tasks: [{ role: 'warehouse', task: '管理物料台账', commands: ['createMaterial'], queries: ['listMaterials'] }],
            flow: [{ role: 'warehouse', step: '录入基础物料', command: 'createMaterial' }],
          },
        });
      }
      return JSON.stringify({
        contractDelta: {
          addEntities: [{ id: 'purchase_order', fields: [{ id: 'materialId', type: 'ref(material)', required: true }, { id: 'qty', type: 'integer', required: true, min: 1 }] }],
          addCommands: [{
            id: 'createPO',
            sources: ['s1'],
            roles: ['buyer'],
            input: [{ id: 'materialId', type: 'ref(material)', required: true }, { id: 'qty', type: 'integer', required: true, min: 1 }],
            guard: true,
            effects: [{ op: 'insert', entity: 'purchase_order', set: { materialId: ['input', 'materialId'], qty: ['input', 'qty'] } }],
            modifies: ['purchase_order.materialId', 'purchase_order.qty'],
            ensures: [],
          }],
          addQueries: [{ id: 'listPOs', sources: ['s1'], roles: ['warehouse', 'buyer'], entity: 'purchase_order', where: true, fields: ['_id', 'materialId', 'qty'] }],
          addScenarios: [{
            id: 'sc_w2',
            sources: ['s1'],
            steps: [
              { actor: { id: 'w1', roles: ['warehouse'] }, command: 'createMaterial', input: { code: 'M1', stock: 10 }, expect: { status: 'ok', id: 1 } },
              { actor: { id: 'b1', roles: ['buyer'] }, command: 'createPO', input: { materialId: 1, qty: 3 }, expect: { status: 'ok', id: 1 } },
            ],
          }],
        },
        labels: { entities: { purchase_order: '采购单' }, commands: { createPO: '下采购单' }, queries: { listPOs: '采购单列表' } },
        design: {
          tasks: [{ role: 'buyer', task: '发起采购单', commands: ['createPO'], queries: ['listPOs'] }],
          flow: [{ role: 'buyer', step: '创建采购单', command: 'createPO' }],
        },
      });
    };
    const runChecked = async ({ ask, stage, prompt, data, parse, check }) => {
      const raw = await ask(stage, prompt, data, 0);
      return { ...await check(parse(raw), 1), attempts: 1 };
    };
    const waveMerged = await compileLargeColdStart({
      ask: mockAsk,
      dir: waveTmp,
      text: 'build erp',
      data: { text: 'build erp' },
      now: '2026-01-01T00:00:00.000Z',
      workspace: ws,
      materialize,
      checked: runChecked,
    });
    assert.equal(waveMerged.design.goal, '一体化物料与采购执行平台');
    assert.equal(waveMerged.design.layout, '顶部子系统切换，主区表格加抽屉录入');
    assert.equal(waveMerged.design.visual, '简洁高对比浅色工作台');
    assert.deepEqual(waveMerged.design.tasks.map((t) => t.task), ['管理物料台账', '发起采购单']);
    assert.deepEqual(waveMerged.design.flow.map((f) => f.command), ['createMaterial', 'createPO']);
    assert.deepEqual(waveMerged.design.subsystems, [
      { id: 'w_base', title: '基础主数据', entities: ['material'] },
      { id: 'w_ops', title: '采购执行', entities: ['purchase_order'] },
    ]);
  } finally {
    rmSync(waveTmp, { recursive: true, force: true });
  }

  // 4. E1 modular contractDelta in pipeline.mjs preserves V1 goal/tasks/flow/layout/visual/direction while syncing subsystems
  const e1Tmp = mkdtempSync(join(tmpdir(), 'aisep-d4-e1-'));
  try {
    const e1Text = '新增集团事业部主数据用于统筹管理。';
    const candidate = await generateCandidate({
      ask: async () => JSON.stringify({
        contractDelta: {
          subsystems: [{ id: 'hq', label: '集团总部', entities: ['division'] }],
          addRoles: ['director'],
          addSources: [{ id: 's2', text: e1Text }],
          addEntities: [{ id: 'division', fields: [{ id: 'name', type: 'text', required: true }] }],
          addCommands: [{
            id: 'createDivision',
            sources: ['s2'],
            roles: ['director'],
            input: [{ id: 'name', type: 'text', required: true }],
            guard: ['gt', ['len', ['input', 'name']], 0],
            effects: [{ op: 'insert', entity: 'division', set: { name: ['input', 'name'] } }],
            modifies: ['division.name'],
            ensures: [],
          }],
          addQueries: [{ id: 'listDivisions', sources: ['s2'], roles: ['director'], entity: 'division', where: true, fields: ['_id', 'name'] }],
          addScenarios: [{
            id: 'sc_div',
            sources: ['s2'],
            steps: [{ actor: { id: 'd1', roles: ['director'] }, command: 'createDivision', input: { name: '华东事业部' }, expect: { status: 'ok', id: 1 } }],
          }],
        },
        labels: { roles: { director: '总监' }, entities: { division: '事业部' }, commands: { createDivision: '新建事业部' }, queries: { listDivisions: '事业部列表' } },
        design: { title: '集团综合平台', summary: '新增集团事业部层' },
      }),
      text: e1Text,
      previous: { contract, labels: {}, design: prevDesign },
      dir: e1Tmp,
      now: '2026-01-01T00:00:00.000Z',
    });
    assert.ok(candidate.design, 'E1 modular delta must preserve design');
    assert.equal(candidate.design.goal, prevDesign.goal);
    assert.equal(candidate.design.layout, prevDesign.layout);
    assert.equal(candidate.design.visual, prevDesign.visual);
    assert.deepEqual(candidate.design.direction, prevDesign.direction);
    assert.equal(candidate.design.tasks.length, 2);
    assert.equal(candidate.design.flow.length, 2);
    assert.deepEqual(candidate.design.subsystems, [
      { id: 'ops', title: '进销存运营', entities: ['material', 'order'] },
      { id: 'hq', title: '集团总部', entities: ['division'] },
    ]);
  } finally {
    rmSync(e1Tmp, { recursive: true, force: true });
  }
});

test('D5: displayLabels strips redundant trailing English enum parens from Chinese values and prompts document the rule', async () => {
  const { labelInstructions } = await import('../gen/labels.mjs');
  const { MODULAR_DELTA_PROMPT } = await import('../dsl/modular-compiler.mjs');

  const contract = erpCrossWriteContract();
  contract.entities[1].fields.push({ id: 'channel', type: 'enum', values: ['manual', 'import.v2'], required: false });

  const cleaned = displayLabels(contract, {
    values: {
      'order.status.open': '待收货（open）',
      'order.status.received': '已入库 (received)',
      'receiveOrder.deltaSign.add': '入库增加（ADD）',
      'receiveOrder.deltaSign.sub': '冲减扣库（不含税）',
      'order.channel.manual': 'Manual (manual)',
      'order.channel.import.v2': '二版导入（import.v2）',
    },
  });
  assert.equal(cleaned.values['order.status.open'], '待收货');
  assert.equal(cleaned.values['order.status.received'], '已入库');
  assert.equal(cleaned.values['receiveOrder.deltaSign.add'], '入库增加');
  assert.equal(cleaned.values['receiveOrder.deltaSign.sub'], '冲减扣库（不含税）');
  assert.equal(cleaned.values['order.channel.manual'], 'Manual (manual)');
  assert.equal(cleaned.values['order.channel.import.v2'], '二版导入');

  const ruleText = '中文展示名严禁在末尾加英文括号原值（例如写‘待收货’，不写‘待收货（open）’）';
  assert.ok(labelInstructions.includes(ruleText));
  assert.ok(MODULAR_DELTA_PROMPT.includes(ruleText));
});

test('D10: createMeter counts each retry call once instead of summing retry ordinals', async () => {
  const { createMeter } = await import('../gen/usage.mjs');
  const tmpDir = mkdtempSync(join(tmpdir(), 'aisep-d10-retries-'));
  try {
    const meter = createMeter(tmpDir, {
      async chat() {
        return { content: '{}', finishReason: 'stop', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
      },
    });
    const ask = meter.forLevel('L0');
    await ask('contract', 'p', {}, 0);
    await ask('contract', 'p', {}, 1);
    await ask('contract', 'p', {}, 2);
    await ask('binding', 'p', {}, 0);
    await ask('binding', 'p', {}, 2);
    const summary = meter.summary();
    assert.equal(summary.product.calls, 3);
    assert.equal(summary.product.retries, 2);
    assert.equal(summary.binding.calls, 2);
    assert.equal(summary.binding.retries, 1);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
