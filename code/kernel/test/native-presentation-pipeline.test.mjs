import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openKernel } from '../runtime/runtime.mjs';
import { generateUi } from '../gen/pipeline.mjs';
import { generateNativePresentation } from '../gen/presentation-gen.mjs';
import { assembleGuidancePack } from '../../server/knowledge/guidance-pack.mjs';
import { startTrial, previewChange, version } from '../gen/change.mjs';
import { exportApplication } from '../export/index.mjs';
import { applyNativeUpgrade, applyStyleOverrideRemoval } from '../../server/core/kernel-native-view.mjs';

const contractV1 = {
  version: 'rdl-k/1',
  roles: ['staff', 'approver'],
  sources: [{ id: 's1', text: 'Track stock items and approval requests.' }],
  entities: [
    {
      id: 'item',
      fields: [
        { id: 'sku', type: 'text', required: true },
        { id: 'qty', type: 'integer', required: true, min: 0 },
      ],
    },
    {
      id: 'request',
      fields: [
        { id: 'title', type: 'text', required: true },
        { id: 'status', type: 'enum', values: ['open', 'done'], required: true, default: 'open' },
      ],
    },
  ],
  queries: [
    { id: 'listItems', sources: ['s1'], roles: ['staff', 'approver'], entity: 'item', where: true, fields: ['_id', 'sku', 'qty'] },
    { id: 'listRequests', sources: ['s1'], roles: ['staff', 'approver'], entity: 'request', where: true, fields: ['_id', 'title', 'status'] },
  ],
  commands: [
    {
      id: 'addItem',
      sources: ['s1'],
      roles: ['staff'],
      input: [{ id: 'sku', type: 'text', required: true }, { id: 'qty', type: 'integer', required: true, min: 0 }],
      guard: ['gt', ['len', ['input', 'sku']], 0],
      effects: [{ op: 'insert', entity: 'item', set: { sku: ['input', 'sku'], qty: ['input', 'qty'] } }],
      modifies: ['item.sku', 'item.qty'],
      ensures: [['eq', ['row', 'sku'], ['input', 'sku']]],
    },
    {
      id: 'createReq',
      sources: ['s1'],
      roles: ['staff'],
      input: [{ id: 'title', type: 'text', required: true }],
      guard: ['gt', ['len', ['input', 'title']], 0],
      effects: [{ op: 'insert', entity: 'request', set: { title: ['input', 'title'], status: 'open' } }],
      modifies: ['request.title', 'request.status'],
      ensures: [['eq', ['row', 'status'], 'open']],
    },
    {
      id: 'finishReq',
      sources: ['s1'],
      roles: ['approver'],
      target: { entity: 'request', by: 'reqId' },
      input: [{ id: 'reqId', type: 'ref(request)', required: true }],
      guard: ['eq', ['row', 'status'], 'open'],
      effects: [{ op: 'update', entity: 'request', set: { status: 'done' } }],
      modifies: ['request.status'],
      ensures: [['eq', ['row', 'status'], 'done']],
    },
  ],
  invariants: [],
  scenarios: [
    {
      id: 'stockControl',
      sources: ['s1'],
      steps: [
        { actor: { id: 'staff-1', roles: ['staff'] }, command: 'addItem', input: { sku: 'S-1', qty: 10 }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'approver-1', roles: ['approver'] }, query: 'listItems', expect: { status: 'ok', rows: [{ _id: 1, sku: 'S-1', qty: 10 }] } },
      ],
    },
  ],
  gaps: [],
};

test('native generateUi -> startTrial -> cosmetic selectedTarget patch -> adopt -> exportApplication end-to-end', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-native-e2e-'));
  try {
    const dbFile = join(dir, 'trial.sqlite');
    const externDir = join(dir, 'extern');

    // 1. Initial native Presentation generation (fallback when ask returns null/invalid or deterministic)
    const initialUi = await generateUi({
      ask: null,
      contract: contractV1,
      labels: { entities: { item: 'Stock', request: 'Requests' } },
      dir,
      externDir,
      native: true,
    });
    assert.ok(initialUi.presentation);
    assert.equal(initialUi.presentation.version, 'aisep-p/1');
    assert.ok(existsSync(join(dir, 'presentation.json')));

    // 2. Install into SQLite trial and verify presentation round-trips through version()
    openKernel(contractV1, { filename: dbFile }).close();
    startTrial(dbFile, {
      contract: contractV1,
      extern: {},
      html: initialUi.html,
      presentation: initialUi.presentation,
      labels: { entities: { item: 'Stock', request: 'Requests' } },
      verification: { aligned: true, scenarios: contractV1.scenarios, passedIds: ['stockControl'], sources: contractV1.sources },
    });
    const v1 = version(dbFile, 1);
    assert.equal(v1.number, 1);
    assert.equal(v1.presentation.version, 'aisep-p/1');
    assert.equal(v1.presentation.overrides.length, 0);

    // 3. Cosmetic selectedTarget style patch -> must NOT bump business version and MUST persist overrides[] in _appearances!
    const patchedUi = await generateUi({
      ask: async () => JSON.stringify({
        summary: 'Emerald mono metric value',
        styleOverrides: [
          {
            target: 'm_item_total::value',
            targetLabel: 'Stock Total',
            semanticAnchor: { query: 'listItems', part: 'value' },
            style: { color: 'emerald', fontSize: '2xl', fontFamily: 'mono' },
          },
        ],
      }),
      contract: contractV1,
      labels: v1.labels,
      dir,
      externDir,
      previous: v1,
      cosmetic: true,
      native: true,
      selectedTarget: { target: 'm_item_total::value', label: 'Stock Total', semanticAnchor: { query: 'listItems', part: 'value' } },
      request: 'Make stock count emerald 2xl mono',
    });
    assert.equal(patchedUi.mode, 'patch');
    assert.equal(patchedUi.presentation.overrides.length, 1);
    assert.equal(patchedUi.presentation.overrides[0].target, 'm_item_total::value');

    const actors = {
      'staff-1': { id: 'staff-1', roles: ['staff'] },
      'approver-1': { id: 'approver-1', roles: ['approver'] },
    };
    const preview = previewChange({
      filename: dbFile,
      candidate: { ...v1, html: patchedUi.html, presentation: patchedUi.presentation, externDir },
      actors,
      nextActors: actors,
      externDir,
      presentationOnly: true,
    });
    const adopted = preview.adopt('req-style-1');
    assert.equal(adopted.number, 1, 'Cosmetic style patch must NOT bump business version');
    assert.equal(adopted.presentation.overrides.length, 1);
    assert.equal(adopted.presentation.overrides[0].style.color, 'emerald');

    // 4. Standalone export succeeds cleanly using the compiled native Presentation HTML
    const exportDir = join(dir, 'release-v1');
    const released = exportApplication(adopted, exportDir);
    assert.equal(released.number, 1);
    assert.ok(existsSync(join(exportDir, 'ui', 'index.html')));

    // 5. Reverting a saved style override keeps business version at V1 and updates _appearances cleanly
    const afterRevert = applyStyleOverrideRemoval(dbFile, adopted, { target: 'm_item_total::value' });
    assert.equal(afterRevert.overrides.length, 0);
    const v1AfterRevert = version(dbFile, 1);
    assert.equal(v1AfterRevert.number, 1);
    assert.equal(v1AfterRevert.presentation.overrides.length, 0);

    // 6. Legacy project without presentation upgrades cleanly via applyNativeUpgrade
    const legacyDb = join(dir, 'legacy.sqlite');
    openKernel(contractV1, { filename: legacyDb }).close();
    startTrial(legacyDb, {
      contract: contractV1,
      extern: {},
      html: '<!doctype html><html><body>legacy</body></html>',
      labels: { entities: { item: 'Stock', request: 'Requests' } },
      verification: { aligned: true, scenarios: contractV1.scenarios, passedIds: ['stockControl'], sources: contractV1.sources },
    });
    const legacyV1 = version(legacyDb, 1);
    assert.equal(legacyV1.presentation, undefined);
    const upgradedP = applyNativeUpgrade(legacyDb, legacyV1);
    assert.equal(upgradedP.version, 'aisep-p/1');
    const refreshedLegacy = version(legacyDb, 1);
    assert.equal(refreshedLegacy.number, 1);
    assert.equal(refreshedLegacy.presentation.version, 'aisep-p/1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('advisory layout lets model choose freely, explicit layout is preserved, and adopted design survives non-restyle edits', async () => {
  const readingContract = {
    ...contractV1,
    entities: [contractV1.entities[0]],
    queries: [contractV1.queries[0]],
    commands: [contractV1.commands[0]],
    scenarios: contractV1.scenarios,
  };

  // 1. Advisory suggestion (no explicit user layout): model choice is NOT overwritten by L3 defaults
  const suggestedPack = assembleGuidancePack({
    text: '团队内部资料共享与录入。',
    spec: { number: 1, contract: readingContract },
  });
  assert.equal(suggestedPack.slices.uiHints.lockShell, false);
  const freeChoice = await generateNativePresentation({
    contract: readingContract,
    labels: { entities: { item: '资料' } },
    guidancePack: suggestedPack,
    ask: async (_stage, _prompt, data) => {
      const custom = structuredClone(data.basePresentation);
      custom.navigation = 'single';
      custom.theme = { preset: 'editorial', accent: 'amber', density: 'comfortable', radius: 'soft' };
      return JSON.stringify(custom);
    },
  });
  assert.equal(freeChoice.presentation.theme.preset, 'editorial');
  assert.equal(freeChoice.presentation.theme.accent, 'amber');
  assert.equal(freeChoice.presentation.theme.radius, 'soft');
  assert.equal(freeChoice.presentation.navigation, 'single');

  // 2. Explicit user layout/style request IS preserved even if the model drifts away
  const explicitPack = assembleGuidancePack({
    text: '团队库存与审批工作台，导航改成顶部标签，主题色用玫红色，风格偏社论风。',
    spec: { number: 1, contract: contractV1 },
  });
  assert.equal(explicitPack.slices.uiHints.layoutMode, 'user-preserved');
  assert.equal(explicitPack.slices.uiHints.preservedLayout?.navigation, 'top-tabs');
  assert.equal(explicitPack.slices.uiHints.preservedLayout?.accent, 'rose');
  assert.equal(explicitPack.slices.uiHints.preservedLayout?.themePreset, 'editorial');

  const preservedExplicit = await generateNativePresentation({
    contract: contractV1,
    labels: { entities: { item: 'Stock', request: 'Requests' } },
    guidancePack: explicitPack,
    ask: async (_stage, _prompt, data) => {
      const drifted = structuredClone(data.basePresentation);
      drifted.navigation = 'sidebar';
      drifted.theme = { preset: 'clean-saas', accent: 'blue', density: 'comfortable', radius: 'medium' };
      return JSON.stringify(drifted);
    },
  });
  assert.equal(preservedExplicit.presentation.navigation, 'top-tabs');
  assert.equal(preservedExplicit.presentation.theme.accent, 'rose');
  assert.equal(preservedExplicit.presentation.theme.preset, 'editorial');

  // 3. Adopted design (theme, navigation, overrides) survives non-restyle business evolution (adding a role)
  const adoptedV1 = {
    contract: contractV1,
    labels: { entities: { item: 'Stock', request: 'Requests' } },
    presentation: {
      ...preservedExplicit.presentation,
      overrides: [
        {
          id: 'ovr_custom',
          target: 'app::brand',
          targetLabel: 'Brand',
          style: { color: 'amber', fontWeight: 'bold' },
        },
      ],
    },
  };
  const evolvedContract = structuredClone(contractV1);
  evolvedContract.roles = ['staff', 'approver', 'auditor'];
  evolvedContract.queries[0].roles = ['staff', 'approver', 'auditor'];
  const nonRestylePack = assembleGuidancePack({
    text: '增加审计员只读查看库存，不要改界面风格。',
    spec: { number: 2, contract: evolvedContract, presentation: adoptedV1.presentation },
  });
  const evolved = await generateNativePresentation({
    contract: evolvedContract,
    labels: adoptedV1.labels,
    previous: adoptedV1,
    request: '增加审计员只读查看库存',
    guidancePack: nonRestylePack,
    ask: async (_stage, _prompt, data) => {
      const drifted = structuredClone(data.basePresentation);
      drifted.navigation = 'sidebar';
      drifted.theme = { preset: 'compact-erp', accent: 'indigo', density: 'compact', radius: 'sharp' };
      return JSON.stringify(drifted);
    },
  });
  assert.equal(evolved.presentation.navigation, 'top-tabs', 'adopted navigation must survive non-restyle business edit');
  assert.equal(evolved.presentation.theme.preset, 'editorial', 'adopted preset must survive non-restyle business edit');
  assert.equal(evolved.presentation.theme.accent, 'rose', 'adopted accent must survive non-restyle business edit');
  assert.equal(evolved.presentation.overrides.length, 1, 'adopted overrides must survive non-restyle business edit');
  assert.equal(evolved.presentation.overrides[0].target, 'app::brand');
});
