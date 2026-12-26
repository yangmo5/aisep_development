import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHarnessRegistry, HARNESS_STATUS } from '../adapters/harness-adapter.mjs';
import { exportApplication, HANDOFF_FORMAT, HANDOFF_STRATEGIES, readHandoffManifest } from '../export/index.mjs';
import { inspectRelease } from '../export/release-record.mjs';
import { deriveFallbackPresentation } from '../dsl/index.mjs';
import { renderPresentationHtml } from '../render/index.mjs';

const sampleContract = {
  version: 'rdl-k/1',
  roles: ['admin', 'member'],
  entities: [
    {
      id: 'item',
      fields: [
        { id: 'code', type: 'text', required: true },
        { id: 'qty', type: 'integer', required: true, min: 0 },
      ],
    },
  ],
  commands: [
    {
      id: 'addItem',
      sources: ['s1'],
      roles: ['admin'],
      input: [
        { id: 'code', type: 'text', required: true },
        { id: 'qty', type: 'integer', required: true, min: 0 },
      ],
      guard: ['gt', ['len', ['input', 'code']], 0],
      effects: [{ op: 'insert', entity: 'item', set: { code: ['input', 'code'], qty: ['input', 'qty'] } }],
      modifies: ['item.code', 'item.qty'],
      ensures: [],
    },
  ],
  queries: [
    {
      id: 'listItems',
      sources: ['s1'],
      roles: ['admin', 'member'],
      entity: 'item',
      where: true,
      fields: ['_id', 'code', 'qty'],
    },
  ],
  invariants: [
    { id: 'qtyNonNeg', sources: ['s1'], check: ['not', ['exists', 'item', ['lt', ['row', 'qty'], 0]]] },
  ],
  scenarios: [
    {
      id: 'basicFlow',
      sources: ['s1'],
      steps: [
        { actor: { id: 'a1', roles: ['admin'] }, command: 'addItem', input: { code: 'K1', qty: 5 }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'm1', roles: ['member'] }, command: 'addItem', input: { code: 'K2', qty: 1 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'addItem' } },
        { actor: { id: 'm1', roles: ['member'] }, query: 'listItems', expect: { status: 'ok', rows: [{ _id: 1, code: 'K1', qty: 5 }] } },
      ],
    },
  ],
  gaps: [],
  sources: [{ id: 's1', text: 'Admin adds items with non-negative quantity; members read only.' }],
};

test('Stage 4: exportApplication emits aisep-handoff/1 + keeps release integrity + Track A kernel-native acceptance passes', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'aisep-stage4-'));
  try {
    const dest = join(scratch, 'V1-test');
    const presentation = deriveFallbackPresentation(sampleContract, {}, {});
    const html = renderPresentationHtml({ contract: sampleContract, presentation, labels: {} });
    const receipt = exportApplication({ number: 1, contract: sampleContract, presentation, html }, dest, {
      includeHandoff: true,
      strategy: HANDOFF_STRATEGIES.KERNEL_BACKED,
    });

    assert.equal(receipt.handoff.format, HANDOFF_FORMAT);
    assert.equal(receipt.handoff.strategy, HANDOFF_STRATEGIES.KERNEL_BACKED);
    assert.ok(existsSync(join(dest, 'handoff', 'HANDOFF.md')));
    assert.ok(existsSync(join(dest, 'handoff', 'ACCEPTANCE.md')));
    assert.ok(existsSync(join(dest, 'handoff', 'presentation.json')));
    assert.ok(existsSync(join(dest, 'handoff', 'handoff-manifest.json')));

    const loaded = readHandoffManifest(dest);
    assert.equal(loaded.format, HANDOFF_FORMAT);
    assert.equal(inspectRelease(dest).integrity, 'verified');

    const registry = createHarnessRegistry({ deepseekDetected: false });
    const list = registry.list();
    assert.ok(list.some((h) => h.id === 'kernel-native' && h.status === HARNESS_STATUS.ACTIVE));
    assert.ok(list.some((h) => h.id === 'deepseek-harness'));
    assert.ok(list.some((h) => h.id === 'codex-cli' && h.status === HARNESS_STATUS.PLANNED));
    assert.ok(list.some((h) => h.id === 'claude-code' && h.status === HARNESS_STATUS.PLANNED));
    assert.ok(list.some((h) => h.id === 'antigravity-agent' && h.status === HARNESS_STATUS.PLANNED));

    // Track A automated black-box acceptance gate
    const run = await registry.execute('kernel-native', { releaseDir: dest });
    assert.equal(run.ok, true);
    assert.equal(run.acceptance.passed, true);
    assert.equal(run.acceptance.report.scenarios, 1);
    assert.equal(run.acceptance.report.steps, 3);
    assert.ok(existsSync(join(dest, 'handoff', 'harness-receipt.json')));
    const savedReceipt = JSON.parse(readFileSync(join(dest, 'handoff', 'harness-receipt.json'), 'utf8'));
    assert.equal(savedReceipt.track, 'A');
    assert.equal(savedReceipt.passed, true);

    // Reserved planned adapter rejects cleanly with HARNESS_NOT_IMPLEMENTED
    await assert.rejects(() => registry.execute('codex-cli', { releaseDir: dest }), { code: 'HARNESS_NOT_IMPLEMENTED' });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
