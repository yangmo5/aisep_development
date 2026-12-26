import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assessTurnStrategy } from '../gen/thinking-mode.mjs';
import { generateCandidate } from '../gen/pipeline.mjs';
import { previewChange, rollbackToVersion, startTrial, version } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { deriveFallbackPresentation } from '../dsl/presentation.mjs';
import { renderPresentationHtml } from '../render/index.mjs';

function makeTmpDir(prefix = 'aisep-wave2-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sampleContractV1() {
  return {
    version: 'rdl-k/1',
    roles: ['member'],
    entities: [
      {
        id: 'item',
        fields: [
          { id: 'title', type: 'text', required: true },
          { id: 'amount', type: 'integer', required: true },
        ],
      },
    ],
    commands: [
      {
        id: 'create_item',
        roles: ['member'],
        input: [
          { id: 'title', type: 'text', required: true },
          { id: 'amount', type: 'integer', required: true },
        ],
        guard: ['gt', ['len', ['input', 'title']], 0],
        effects: [{ op: 'insert', entity: 'item', set: { title: ['input', 'title'], amount: ['input', 'amount'] } }],
        modifies: ['item.title', 'item.amount'],
        ensures: [['eq', ['row', 'title'], ['input', 'title']]],
        sources: ['s1'],
      },
    ],
    queries: [
      {
        id: 'list_items',
        roles: ['member'],
        entity: 'item',
        where: true,
        fields: ['_id', 'title', 'amount'],
        sources: ['s1'],
      },
    ],
    invariants: [],
    gaps: [],
    sources: [{ id: 's1', text: 'Track items with title and amount.' }],
    scenarios: [
      {
        id: 'create_and_list',
        sources: ['s1'],
        steps: [
          { actor: { id: 'u1', roles: ['member'] }, command: 'create_item', input: { title: 'Desk', amount: 120 }, expect: { status: 'ok' } },
          { actor: { id: 'u1', roles: ['member'] }, query: 'list_items', input: {}, expect: { status: 'ok' } },
        ],
      },
    ],
  };
}

function sampleContractV2() {
  const base = sampleContractV1();
  base.entities[0].fields.push({ id: 'priority', type: 'text', required: false });
  base.sources.push({ id: 's2', text: 'Add optional priority field.' });
  return base;
}

test('assessTurnStrategy: classifies direct / focused / boost_goal / teamwork & picked-element fast-lane', () => {
  const prev = { contract: sampleContractV1() };

  // 1. Picked-element pure style edit -> direct fast-lane
  const picked = assessTurnStrategy({
    text: '把这个数字改成蓝色并加粗',
    previous: prev,
    selectedTarget: { target: 'm_total::value', label: '合计数值' },
    enablePlanGate: true,
  });
  assert.equal(picked.topology, 'direct');
  assert.equal(picked.shape, 'single-hop');
  assert.equal(picked.signals.isPickedStyleFastLane, true);
  assert.equal(picked.triggerGrillMe, false);
  assert.equal(picked.triggerPlanGate, false);
  assert.equal(picked.triggerBoost, false);

  // 2. Read-only Q&A -> direct
  const qa = assessTurnStrategy({
    text: '当前谁可以创建记录？',
    previous: prev,
    enablePlanGate: true,
  });
  assert.equal(qa.topology, 'direct');
  assert.equal(qa.shape, 'direct');

  // 3. Multi-module structural request -> teamwork
  const multi = assessTurnStrategy({
    text: '请帮我做一个企业多模块系统，包含采购模块、库存模块、财务审批流和多角色权限隔离与统计导出',
    enablePlanGate: true,
  });
  assert.equal(multi.topology, 'teamwork');
  assert.equal(multi.triggerBoost, true);
});

test('generateCandidate: picked-element pure style edit takes 0 rule-authoring calls (1-hop shortcut)', async () => {
  const tmp = makeTmpDir('aisep-1hop-');
  const contract = sampleContractV1();
  const presentation = deriveFallbackPresentation(contract, {});
  const html = renderPresentationHtml({ contract, presentation });
  let modelCalls = 0;
  const ask = async () => {
    modelCalls++;
    return '{}';
  };
  try {
    const out = await generateCandidate({
      ask,
      text: '把这个标题颜色改成深蓝色',
      previous: { contract, presentation, html },
      selectedTarget: { target: 'sec_1::title', label: '区块标题' },
      dir: tmp,
      orchestration: {},
      enablePlanGate: true,
    });
    assert.equal(modelCalls, 0, 'picked-element pure style edit must skip heavy rule-authoring model');
    assert.equal(out.presentationOnly, true);
    assert.equal(out.directStyleApply, true);
    assert.equal(out.strategyDecision.topology, 'direct');
    const entries = Array.isArray(out.ledger) ? out.ledger : out.ledger?.snapshot?.() || [];
    assert.ok(entries.some((e) => e.lane === 'lane-1-presentation'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('generateCandidate: runs clarification (grill-me) BEFORE plan gate when prompt is both ambiguous and complex', async () => {
  const tmp = makeTmpDir('aisep-order-');
  const seenStages = [];
  const ask = async (stage, prompt) => {
    seenStages.push({ stage, isGrill: prompt.includes('grill-me'), isPlan: prompt.includes('plan') });
    return JSON.stringify({
      brief: '多角色审批与库存协作系统',
      decisions: [
        {
          text: '普通成员之间是否互相可见彼此的申请单？',
          options: ['仅本人与审批人可见', '同部门成员互相可见'],
          reason: '默认隔离保护敏感业务数据。',
        },
      ],
    });
  };
  try {
    const out = await generateCandidate({
      ask,
      text: '帮我做一个多角色多模块的审批管理系统，简单一点看着办',
      dir: tmp,
      orchestration: {},
      enablePlanGate: true,
    });
    assert.equal(seenStages.length, 1);
    assert.equal(seenStages[0].isGrill, true, 'must run grill-me BEFORE planProposal');
    assert.ok(Array.isArray(out.decisions) && out.decisions.length === 1);
    assert.equal(out.planProposal, undefined, 'must not emit premature plan before clarification');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('rollbackToVersion: atomically reverts SQLite _versions, _appearances and entity schema', () => {
  const tmp = makeTmpDir('aisep-rollback-');
  const dbFile = path.join(tmp, 'trial.sqlite');
  try {
    const c1 = sampleContractV1();
    const p1 = deriveFallbackPresentation(c1, {});
    const h1 = renderPresentationHtml({ contract: c1, presentation: p1 });
    const v1Spec = {
      contract: c1,
      extern: {},
      html: h1,
      presentation: p1,
      verification: { passed: true, checks: [] },
    };
    openKernel(c1, { filename: dbFile }).close();
    startTrial(dbFile, v1Spec);

    // Adopt V2 (schema adds priority field)
    const c2 = sampleContractV2();
    const p2 = deriveFallbackPresentation(c2, {});
    const h2 = renderPresentationHtml({ contract: c2, presentation: p2 });
    const preview = previewChange({
      filename: dbFile,
      candidate: {
        contract: c2,
        extern: {},
        html: h2,
        presentation: p2,
        verification: { passed: true, checks: [] },
      },
      actors: { u1: { id: 'u1', roles: ['member'] } },
      nextActors: { u1: { id: 'u1', roles: ['member'] } },
      preserveRows: true,
    });
    const adoptedV2 = preview.adopt('req-v2');
    assert.equal(adoptedV2.number, 2);
    assert.equal(version(dbFile).number, 2);

    // Rollback to V1
    const restored = rollbackToVersion(dbFile, { versionNumber: 1 });
    assert.equal(restored.number, 1);
    assert.equal(version(dbFile).number, 1);
    assert.equal(version(dbFile).contract.entities[0].fields.length, 2);

    // Kernel opens cleanly on restored V1 schema
    const k = openKernel(restored.contract, { filename: dbFile });
    const res = k.command('create_item', { id: 'u1', roles: ['member'] }, { title: 'Chair', amount: 50 });
    assert.equal(res.status, 'ok');
    k.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
