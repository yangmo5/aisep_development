import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compileContractDelta, MODULAR_DELTA_PROMPT } from '../dsl/modular-compiler.mjs';
import { compileLargeColdStart, extractWaveContractPayload } from '../gen/cold-start-decomposer.mjs';
import { PLATFORM_INVARIANTS, sharedPlatformGuidance } from '../gen/platform-invariants.mjs';
import { productDraftPrompt, productReviewPrompt } from '../gen/product-review.mjs';
import { buildContractPrompt } from '../gen/prompts.mjs';
import { materialize } from '../gen/pipeline.mjs';
import { createSharedWorkspace } from '../orchestration/execution-core.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { replay } from '../runtime/replay.mjs';
import { openKernel } from '../runtime/runtime.mjs';

function foundationContract() {
  return {
    version: 'rdl-k/1',
    roles: ['ops', 'planner'],
    entities: [
      {
        id: 'ledger_item',
        fields: [
          { id: 'code', type: 'text', required: true },
          { id: 'balance', type: 'integer', required: true, min: 0, default: 0 },
        ],
      },
    ],
    commands: [
      {
        id: 'create_ledger_item',
        sources: ['s1'],
        roles: ['ops'],
        input: [
          { id: 'code', type: 'text', required: true },
          { id: 'balance', type: 'integer', required: false, default: 0 },
        ],
        guard: ['and', ['gt', ['len', ['input', 'code']], 0], ['or', ['eq', ['input', 'balance'], null], ['gte', ['input', 'balance'], 0]]],
        effects: [
          {
            op: 'insert',
            entity: 'ledger_item',
            set: {
              code: ['input', 'code'],
              balance: ['if', ['eq', ['input', 'balance'], null], 0, ['input', 'balance']],
            },
          },
        ],
        modifies: ['ledger_item.code', 'ledger_item.balance'],
        ensures: [['gte', ['row', 'balance'], 0]],
      },
    ],
    queries: [
      { id: 'list_ledger_items', sources: ['s1'], roles: ['ops', 'planner'], entity: 'ledger_item', where: true, fields: ['_id', 'code', 'balance'] },
    ],
    invariants: [
      { id: 'balance_nonnegative', sources: ['s1'], check: ['not', ['exists', 'ledger_item', ['lt', ['row', 'balance'], 0]]] },
    ],
    scenarios: [
      {
        id: 'sc_base',
        sources: ['s1'],
        steps: [
          { actor: { id: 'o1', roles: ['ops'] }, command: 'create_ledger_item', input: { code: 'L1', balance: 10 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'o1', roles: ['ops'] }, command: 'create_ledger_item', input: { code: 'L2', balance: -1 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'create_ledger_item' } },
        ],
      },
    ],
    gaps: [],
    sources: [{ id: 's1', text: 'Track ledger items and atomic cross-entity allocations.' }],
  };
}

test('Epoch2-1: extractWaveContractPayload safely unwraps flat Wave 1 envelope without relaxing unknown-key checks', () => {
  const base = foundationContract();
  const flatRaw = {
    ...base,
    labels: { entities: { ledger_item: '台账项' }, commands: { create_ledger_item: '新建台账项' } },
    design: { goal: '台账管理' },
  };
  const unwrapped = extractWaveContractPayload(flatRaw);
  assert.equal(Object.hasOwn(unwrapped, 'labels'), false);
  assert.equal(Object.hasOwn(unwrapped, 'design'), false);
  assert.doesNotThrow(() => validateContract(unwrapped));

  // Standard wrapped envelope still returns raw.contract directly
  const wrappedRaw = { contract: base, labels: { entities: { ledger_item: '台账项' } } };
  assert.equal(extractWaveContractPayload(wrappedRaw), base);

  // Unknown non-envelope key MUST still be preserved and rejected by validateContract
  const typoFlatRaw = { ...base, bogusExtraField: true, labels: {} };
  const typoUnwrapped = extractWaveContractPayload(typoFlatRaw);
  assert.equal(typoUnwrapped.bogusExtraField, true);
  assert.throws(() => validateContract(typoUnwrapped), { code: 'CONTRACT' });
});

test('Epoch2-2: compileContractDelta repairs unambiguous depth-0 effect.id ["row", fk, 1] typo while rejecting invalid scopes', () => {
  const base = foundationContract();
  const delta = {
    addEntities: [
      {
        id: 'allocation',
        fields: [
          { id: 'item_id', type: 'ref(ledger_item)', required: true },
          { id: 'qty', type: 'integer', required: true, min: 1 },
          { id: 'status', type: 'enum', values: ['open', 'settled'], required: true, default: 'open' },
        ],
      },
    ],
    addCommands: [
      {
        id: 'create_allocation',
        sources: ['s1'],
        roles: ['planner'],
        input: [
          { id: 'item_id', type: 'integer', required: true },
          { id: 'qty', type: 'integer', required: true },
        ],
        guard: ['and', ['gte', ['input', 'qty'], 1], ['exists', 'ledger_item', ['eq', ['row', '_id'], ['input', 'item_id']]]],
        effects: [{ op: 'insert', entity: 'allocation', set: { item_id: ['input', 'item_id'], qty: ['input', 'qty'], status: 'open' } }],
        modifies: ['allocation.item_id', 'allocation.qty', 'allocation.status'],
        ensures: [['eq', ['row', 'status'], 'open']],
      },
      {
        id: 'settle_allocation',
        sources: ['s1'],
        roles: ['ops'],
        target: { entity: 'allocation', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }],
        guard: ['eq', ['row', 'status'], 'open'],
        effects: [
          { op: 'update', entity: 'allocation', set: { status: 'settled' } },
          // Mirrors real Wave 2 failure (`confirm_receipt.effects[1].id`: ["row", "material_id", 1])
          {
            op: 'update',
            entity: 'ledger_item',
            id: ['row', 'item_id', 1],
            set: { balance: ['add', ['row', 'balance'], ['row', 'qty', 1]] },
          },
        ],
        modifies: ['allocation.status', 'ledger_item.balance'],
        ensures: [['eq', ['row', 'status'], 'settled']],
      },
    ],
    addQueries: [
      { id: 'list_allocations', sources: ['s1'], roles: ['ops', 'planner'], entity: 'allocation', where: true, fields: ['_id', 'item_id', 'qty', 'status'] },
    ],
    addScenarios: [
      {
        id: 'sc_settle',
        sources: ['s1'],
        steps: [
          { actor: { id: 'o1', roles: ['ops'] }, command: 'create_ledger_item', input: { code: 'L1', balance: 10 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'p1', roles: ['planner'] }, command: 'create_allocation', input: { item_id: 1, qty: 4 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'o1', roles: ['ops'] }, command: 'settle_allocation', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'o1', roles: ['ops'] }, query: 'list_ledger_items', expect: { status: 'ok', rows: [{ _id: 1, code: 'L1', balance: 14 }] } },
        ],
      },
    ],
  };

  const compiled = compileContractDelta(base, delta);
  const settleCmd = compiled.contract.commands.find(c => c.id === 'settle_allocation');
  assert.deepEqual(settleCmd.effects[1].id, ['row', 'item_id']);
  const report = replay(compiled.contract, compiled.contract.scenarios, { now: '2026-01-01T00:00:00Z' });
  assert.equal(report.passed, true, JSON.stringify(report.scenarios, null, 2));

  // Negative check 1: unknown target field in effect.id MUST still fail compileContract
  const badFieldDelta = structuredClone(delta);
  badFieldDelta.addCommands[1].effects[1].id = ['row', 'unknown_fk', 1];
  assert.throws(() => compileContractDelta(base, badFieldDelta), { code: 'EXPRESSION' });

  // Negative check 2: depth 2 in effect.id MUST still fail compileContract
  const badDepthDelta = structuredClone(delta);
  badDepthDelta.addCommands[1].effects[1].id = ['row', 'item_id', 2];
  assert.throws(() => compileContractDelta(base, badDepthDelta), { code: 'EXPRESSION' });

  // Negative check 3: command without target using ["row", ..., 1] in effect.id MUST still fail compileContract
  const noTargetDelta = structuredClone(delta);
  delete noTargetDelta.addCommands[1].target;
  noTargetDelta.addCommands[1].effects = [{ op: 'update', entity: 'ledger_item', id: ['row', 'item_id', 1], set: { balance: 1 } }];
  noTargetDelta.addCommands[1].guard = true;
  noTargetDelta.addCommands[1].ensures = [];
  assert.throws(() => compileContractDelta(base, noTargetDelta), { code: 'EXPRESSION' });
});

test('Epoch2-3: compileContractDelta deterministically completes missing sources/modifies for declarative delta commands without relaxing semantic checks', () => {
  const base = foundationContract();
  const delta = {
    addSources: [{ id: 's2', text: 'Add adjustments with atomic balance update.' }],
    addEntities: [
      {
        id: 'adjustment',
        fields: [
          { id: 'item_id', type: 'ref(ledger_item)', required: true },
          { id: 'delta_qty', type: 'integer', required: true },
          { id: 'status', type: 'enum', values: ['draft', 'applied'], required: true, default: 'draft' },
        ],
      },
    ],
    addCommands: [
      {
        id: 'create_adjustment',
        // Deliberately omit `sources`, `modifies`, and `ensures`
        roles: ['planner'],
        input: [
          { id: 'item_id', type: 'integer', required: true },
          { id: 'delta_qty', type: 'integer', required: true },
        ],
        guard: ['and', ['gt', ['input', 'delta_qty'], 0], ['exists', 'ledger_item', ['eq', ['row', '_id'], ['input', 'item_id']]]],
        effects: [{ op: 'insert', entity: 'adjustment', set: { item_id: ['input', 'item_id'], delta_qty: ['input', 'delta_qty'], status: 'draft' } }],
      },
      {
        id: 'apply_adjustment',
        roles: ['ops'],
        target: { entity: 'adjustment', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }],
        guard: ['eq', ['row', 'status'], 'draft'],
        effects: [
          { op: 'update', entity: 'adjustment', set: { status: 'applied' } },
          { op: 'update', entity: 'ledger_item', id: ['row', 'item_id'], set: { balance: ['add', ['row', 'balance'], ['row', 'delta_qty', 1]] } },
        ],
        // Deliberately omit cross-entity `ledger_item.balance` in modifies
        modifies: ['adjustment.status'],
      },
    ],
    addQueries: [
      // Deliberately omit `sources`
      { id: 'list_adjustments', roles: ['ops', 'planner'], entity: 'adjustment', where: true, fields: ['_id', 'item_id', 'delta_qty', 'status'] },
    ],
    addInvariants: [
      // Deliberately omit `sources`
      { id: 'adj_positive', check: ['not', ['exists', 'adjustment', ['lte', ['row', 'delta_qty'], 0]]] },
    ],
    addScenarios: [
      {
        id: 'sc_adj',
        steps: [
          { actor: { id: 'o1', roles: ['ops'] }, command: 'create_ledger_item', input: { code: 'L1', balance: 5 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'p1', roles: ['planner'] }, command: 'create_adjustment', input: { item_id: 1, delta_qty: 7 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'o1', roles: ['ops'] }, command: 'apply_adjustment', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'o1', roles: ['ops'] }, query: 'list_ledger_items', expect: { status: 'ok', rows: [{ _id: 1, code: 'L1', balance: 12 }] } },
        ],
      },
    ],
  };

  const compiled = compileContractDelta(base, delta);
  const createCmd = compiled.contract.commands.find(c => c.id === 'create_adjustment');
  const applyCmd = compiled.contract.commands.find(c => c.id === 'apply_adjustment');
  assert.deepEqual(createCmd.sources, ['s2']);
  assert.deepEqual(createCmd.modifies, ['adjustment.item_id', 'adjustment.delta_qty', 'adjustment.status']);
  assert.deepEqual(applyCmd.modifies, ['adjustment.status', 'ledger_item.balance']);
  assert.deepEqual(compiled.contract.queries.find(q => q.id === 'list_adjustments').sources, ['s2']);
  assert.deepEqual(compiled.contract.invariants.find(i => i.id === 'adj_positive').sources, ['s2']);
  assert.deepEqual(compiled.contract.scenarios.find(s => s.id === 'sc_adj').sources, ['s2']);

  const report = replay(compiled.contract, compiled.contract.scenarios, { now: '2026-01-01T00:00:00Z' });
  assert.equal(report.passed, true, JSON.stringify(report.scenarios, null, 2));

  // Semantic guard 1: explicit invalid source ID must NOT be silently replaced
  const badSourceDelta = structuredClone(delta);
  badSourceDelta.addQueries[0].sources = ['s_nonexistent'];
  assert.throws(() => compileContractDelta(base, badSourceDelta), { code: 'CONTRACT' });

  // Semantic guard 2: missing `guard` on delta command must NEVER default to true
  const missingGuardDelta = structuredClone(delta);
  delete missingGuardDelta.addCommands[0].guard;
  assert.throws(() => compileContractDelta(base, missingGuardDelta), { code: 'CONTRACT' });

  // Semantic guard 3: missing `where` on delta query must NEVER default to true
  const missingWhereDelta = structuredClone(delta);
  delete missingWhereDelta.addQueries[0].where;
  assert.throws(() => compileContractDelta(base, missingWhereDelta), { code: 'CONTRACT' });

  // Semantic guard 4: invalid existing key in modifies must NOT be stripped
  const badModDelta = structuredClone(delta);
  badModDelta.addCommands[1].modifies = ['adjustment.status', 'ledger_item.nonexistent'];
  assert.throws(() => compileContractDelta(base, badModDelta), { code: 'CONTRACT' });

  // Semantic guard 5: extern commands NEVER get modifies auto-expanded
  const externDelta = {
    addCommands: [{
      id: 'ext_cmd',
      roles: ['ops'],
      input: [],
      guard: true,
      impl: { extern: 'runExt' },
      ensures: [],
    }],
  };
  assert.throws(() => compileContractDelta(base, externDelta), { code: 'CONTRACT' });

  // Semantic guard 6: runtime openKernel still strictly rejects undeclared modifies
  const rawStrict = structuredClone(compiled.contract);
  rawStrict.commands.find(c => c.id === 'apply_adjustment').modifies = ['adjustment.status'];
  const k = openKernel(rawStrict);
  assert.deepEqual(k.command('create_ledger_item', { id: 'o1', roles: ['ops'] }, { code: 'L1', balance: 5 }), { status: 'ok', id: 1 });
  assert.deepEqual(k.command('create_adjustment', { id: 'p1', roles: ['planner'] }, { item_id: 1, delta_qty: 3 }), { status: 'ok', id: 1 });
  assert.deepEqual(k.command('apply_adjustment', { id: 'o1', roles: ['ops'] }, { id: 1 }), { status: 'denied', code: 'MODIFIES', ruleId: 'apply_adjustment' });
  k.close();
});

test('Epoch2-4: inputBoundsVsGuard SSOT propagates to contract & expectation while preserving prompt budgets', () => {
  assert.ok(PLATFORM_INVARIANTS.inputBoundsVsGuard);
  assert.ok(sharedPlatformGuidance('contract').includes(PLATFORM_INVARIANTS.inputBoundsVsGuard.rule));
  assert.ok(sharedPlatformGuidance('expectation').includes(PLATFORM_INVARIANTS.inputBoundsVsGuard.rule));
  assert.ok(buildContractPrompt({ includeClarification: false }).includes(PLATFORM_INVARIANTS.inputBoundsVsGuard.rule));
  assert.match(MODULAR_DELTA_PROMPT, /effect\.id/u);
  assert.match(MODULAR_DELTA_PROMPT, /min\/max/u);

  // Prompt budgets strictly enforced
  assert.ok(Buffer.byteLength(productDraftPrompt, 'utf8') < 1800, `productDraftPrompt utf8=${Buffer.byteLength(productDraftPrompt, 'utf8')}`);
  assert.ok(productReviewPrompt.length < 2300, `productReviewPrompt length=${productReviewPrompt.length}`);
});

test('Epoch2-5: multi-wave cold start compiles flat Wave 1 + depth-0 effect.id Wave 2 in zero retries and gives actionable GUARD/TYPE replay hint', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'aisep-epoch2-wave-'));
  try {
    const ws = createSharedWorkspace();
    let idx = 0;
    const mockAsk = async () => {
      idx++;
      if (idx === 1) {
        return JSON.stringify({
          roles: ['ops', 'planner'],
          waves: [
            { id: 'w_base', title: '基础台账', dependsOn: [], entities: ['ledger_item'], scope: '台账维护' },
            { id: 'w_flow', title: '调拨执行', dependsOn: ['w_base'], entities: ['allocation'], scope: '调拨与联动更新' },
          ],
        });
      }
      if (idx === 2) {
        // Flat top-level Wave 1 output (previously caused 21.6s retry #1!)
        return JSON.stringify({
          ...foundationContract(),
          labels: { roles: { ops: '操作员', planner: '计划员' }, entities: { ledger_item: '台账项' }, commands: { create_ledger_item: '新建台账项' }, queries: { list_ledger_items: '台账列表' } },
          design: {
            goal: '管理基础台账并支持后续联动',
            layout: '列表与操作并排',
            visual: '清晰紧凑表格',
            tasks: [{ role: 'ops', task: '维护台账', commands: ['create_ledger_item'], queries: ['list_ledger_items'] }],
            flow: [{ role: 'ops', step: '新建台账项', command: 'create_ledger_item' }],
          },
        });
      }
      // Wave 2 with depth-0 effect.id ["row", "item_id", 1] typo + omitted modifies/sources (previously caused 9.7s retry #3!)
      return JSON.stringify({
        contractDelta: {
          addEntities: [
            {
              id: 'allocation',
              fields: [
                { id: 'item_id', type: 'ref(ledger_item)', required: true },
                { id: 'qty', type: 'integer', required: true, min: 1 },
                { id: 'status', type: 'enum', values: ['open', 'settled'], required: true, default: 'open' },
              ],
            },
          ],
          addCommands: [
            {
              id: 'create_allocation',
              roles: ['planner'],
              input: [{ id: 'item_id', type: 'integer', required: true }, { id: 'qty', type: 'integer', required: true }],
              guard: ['and', ['gte', ['input', 'qty'], 1], ['exists', 'ledger_item', ['eq', ['row', '_id'], ['input', 'item_id']]]],
              effects: [{ op: 'insert', entity: 'allocation', set: { item_id: ['input', 'item_id'], qty: ['input', 'qty'], status: 'open' } }],
            },
            {
              id: 'settle_allocation',
              roles: ['ops'],
              target: { entity: 'allocation', by: 'id' },
              input: [{ id: 'id', type: 'integer', required: true }],
              guard: ['eq', ['row', 'status'], 'open'],
              effects: [
                { op: 'update', entity: 'allocation', set: { status: 'settled' } },
                { op: 'update', entity: 'ledger_item', id: ['row', 'item_id', 1], set: { balance: ['add', ['row', 'balance'], ['row', 'qty', 1]] } },
              ],
            },
          ],
          addQueries: [
            { id: 'list_allocations', roles: ['ops', 'planner'], entity: 'allocation', where: true, fields: ['_id', 'item_id', 'qty', 'status'] },
          ],
          addScenarios: [
            {
              id: 'sc_w2',
              steps: [
                { actor: { id: 'o1', roles: ['ops'] }, command: 'create_ledger_item', input: { code: 'L1', balance: 10 }, expect: { status: 'ok', id: 1 } },
                { actor: { id: 'p1', roles: ['planner'] }, command: 'create_allocation', input: { item_id: 1, qty: 5 }, expect: { status: 'ok', id: 1 } },
                { actor: { id: 'o1', roles: ['ops'] }, command: 'settle_allocation', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
                { actor: { id: 'o1', roles: ['ops'] }, query: 'list_ledger_items', expect: { status: 'ok', rows: [{ _id: 1, code: 'L1', balance: 15 }] } },
              ],
            },
          ],
        },
        labels: { entities: { allocation: '调拨单' }, commands: { create_allocation: '新建调拨单', settle_allocation: '确认调拨' }, queries: { list_allocations: '调拨列表' } },
      });
    };

    const runChecked = async ({ ask, stage, prompt, data, parse, check }) => {
      const raw = await ask(stage, prompt, data, 0);
      return { ...(await check(parse(raw), 1)), attempts: 1 };
    };

    const res = await compileLargeColdStart({
      ask: mockAsk,
      dir: tmpDir,
      text: 'Track ledger items and atomic cross-entity allocations.',
      data: { text: 'Track ledger items and atomic cross-entity allocations.' },
      now: '2026-01-01T00:00:00.000Z',
      workspace: ws,
      materialize,
      checked: runChecked,
    });

    assert.equal(res.attempts, 3, 'Plan + Wave 1 + Wave 2 should finish in 3 attempts (0 retries)');
    assert.equal(res.report.passed, true);
    assert.equal(res.labels.entities.ledger_item, '台账项');
    assert.equal(res.labels.entities.allocation, '调拨单');
    assert.equal(res.design.goal, '管理基础台账并支持后续联动');

    // Actionable diagnostic when GUARD expected vs TYPE actual on input.min mismatch
    const badWave1 = foundationContract();
    badWave1.commands[0].input[1] = { id: 'balance', type: 'integer', required: false, default: 0, min: 0 };
    let caught = null;
    try {
      let c = 0;
      await compileLargeColdStart({
        ask: async () => {
          c++;
          if (c === 1) {
            return JSON.stringify({
              roles: ['ops', 'planner'],
              waves: [
                { id: 'w1', title: '一', dependsOn: [], entities: ['ledger_item'], scope: 'a' },
                { id: 'w2', title: '二', dependsOn: ['w1'], entities: ['allocation'], scope: 'b' },
              ],
            });
          }
          return JSON.stringify({ contract: badWave1 });
        },
        dir: tmpDir,
        text: 'Track ledger items and atomic cross-entity allocations.',
        data: { text: 'Track ledger items and atomic cross-entity allocations.' },
        now: '2026-01-01T00:00:00.000Z',
        materialize,
        checked: runChecked,
      });
    } catch (err) {
      caught = err;
    }
    assert.equal(caught?.code, 'REPLAY_FAILED');
    assert.match(caught?.diagnostic?.reason ?? '', /invalid\/TYPE.*min\/max/u);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
