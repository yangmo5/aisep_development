import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createApp } from '../../server/index.mjs';
import { beginKernelRun, readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { buildVisualModel } from '../../server/core/kernel-visual-model.mjs';
import { runSixActShowcase } from '../ladder/board/showcase-6act.mjs';
import { startTrial } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { alice, bob, example, now } from './example.mjs';

const page = '<!doctype html><html><head><title>App</title></head><body><main>App</main></body></html>';

function seedProject(projectDir, contract = example(), { aiDefaults, turns = [] } = {}) {
  const root = join(projectDir, 'kernel');
  const file = join(root, 'working.sqlite');
  mkdirSync(root, { recursive: true });
  const seeded = structuredClone(contract);
  if (!seeded.scenarios.length) {
    seeded.scenarios = [{ id: 'baseline', sources: [seeded.sources[0].id], steps: [
      { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
      { actor: alice, query: 'own', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _rev: 1, _createdAt: now, _createdBy: 'a', qty: 2, active: true }] } },
    ] }];
  }
  openKernel(seeded, { filename: file, now }).close();
  const verification = {
    aligned: true, now, sources: seeded.sources,
    scenarios: seeded.scenarios, passedIds: seeded.scenarios.map(s => s.id), disagreements: [],
  };
  startTrial(file, { contract: seeded, html: page, verification });
  if (aiDefaults || turns.length) {
    writeFileSync(join(root, 'conversation.json'), JSON.stringify({
      turns: turns.length ? turns : [{
        requestId: 'init-1', initial: true, status: 'prototype', text: seeded.sources[0].text,
        createdAt: now, result: { ...(aiDefaults && { aiDefaults }) },
      }],
    }, null, 2));
  }
  return { root, file, contract: seeded };
}

test('buildVisualModel derives permissionMatrix, stateMachines, dual axes, diffs, and aiDefaults', () => {
  const v1 = example();
  v1.entities[0].fields.push({ id: 'stage', type: 'enum', values: ['draft', 'published'], required: true, default: 'draft' });
  v1.commands[0].effects[0].set.stage = 'draft';
  v1.commands[0].modifies.push('item.stage');

  const v2 = structuredClone(v1);
  v2.roles.push('editor');
  v2.commands[0].roles.push('editor');
  v2.commands[0].effects[0].set.stage = ['if', ['actor.hasRole', 'editor'], 'published', 'draft'];
  v2.commands.push({
    id: 'publish', sources: ['request'], roles: ['editor'],
    input: [{ id: 'id', type: 'ref(item)', required: true }],
    target: { entity: 'item', by: 'id' },
    guard: ['eq', ['row', 'stage'], 'draft'],
    effects: [{ op: 'update', entity: 'item', set: { stage: 'published' } }],
    modifies: ['item.stage'], ensures: [],
  });
  const aiDefaults = [{ id: 'qty_cap', label: '数量上限 10', summary: '限制单次数量', ruleRefs: ['commands.create'], reversible: true, active: true }];
  const model = buildVisualModel({
    spec: { contract: v2, aiDefaults, verification: { passedIds: ['s1'], scenarios: [{ id: 's1', steps: [{ command: 'publish', actor: { id: 'e1', roles: ['editor'] } }] }], disagreements: [] } },
    previous: { contract: v1 },
    turns: [{ requestId: 't1', status: 'prototype', text: v1.sources[0].text, result: { aiDefaults } }],
  });

  const editorPublish = model.permissionMatrix.cells.find(c => c.roleId === 'editor' && c.columnId === 'publish');
  assert.equal(editorPublish.access, 'guarded');
  assert.equal(editorPublish.diff, 'added');
  assert.equal(editorPublish.verificationAxis, 'verified');
  assert.equal(editorPublish.rulePath, 'commands.publish');

  const memberCreate = model.permissionMatrix.cells.find(c => c.roleId === 'member' && c.columnId === 'create');
  // A model-supplied reference alone cannot establish the origin of a rule.
  assert.equal(memberCreate.decisionAxis, 'wording');

  const memberOwn = model.permissionMatrix.cells.find(c => c.roleId === 'member' && c.columnId === 'own');
  assert.equal(memberOwn.access, 'owner');

  const viewerCreate = model.permissionMatrix.cells.find(c => c.roleId === 'viewer' && c.columnId === 'create');
  assert.equal(viewerCreate.access, 'deny');

  assert.equal(model.stateMachines.length, 1);
  assert.equal(model.stateMachines[0].field, 'stage');
  assert.ok(model.stateMachines[0].transitions.some(t => t.from === 'draft' && t.to === 'published' && t.command === 'publish'));
  assert.ok(model.stateMachines[0].transitions.some(t => t.from === null && t.to === 'published' && t.roles.includes('editor')));
  assert.equal(model.aiDefaults[0].id, 'qty_cap');
});

test('orchestration persists lane and ledger events incrementally and synthesizes ledger for legacy runs', t => {
  const projectDir = dirname(tempFile(t));
  const run = beginKernelRun(projectDir, { requestId: 'r-live', kind: 'turn', mode: 'simulated', lane: 'lane-3-local-rule' });
  run.api.ledger({ seq: 1, lane: 'lane-3-local-rule', agent: 'coordinator', kind: 'route', status: 'completed', summary: 'routed locally' });
  run.api.ledger({ seq: 2, lane: 'lane-4-structural', escalatedFrom: 'lane-3-local-rule', agent: 'contract-author', kind: 'peer-repair', status: 'completed', mismatch: { ruleRef: 'commands.create', expected: 'ok', actual: 'GUARD' } });
  const liveRuns = readKernelRuns(projectDir);
  assert.equal(liveRuns[0].lane, 'lane-4-structural');
  assert.equal(liveRuns[0].ledger.length, 2);
  assert.equal(liveRuns[0].ledger[1].kind, 'peer-fix');
  assert.deepEqual(liveRuns[0].blackboard, liveRuns[0].ledger);
  run.finish('completed');

  // Legacy run without explicit ledger synthesizes entries with synthesized: true
  const legacyDir = dirname(tempFile(t));
  const legacyRun = beginKernelRun(legacyDir, { requestId: 'r-legacy', kind: 'turn', mode: 'simulated' });
  const n1 = legacyRun.api.start({ stage: 'contract', executor: 'model', model: 'deepseek-flash', effort: 'high' });
  legacyRun.api.end(n1, { status: 'completed', tokens: 42, ms: 120, artifact: 'contract.json' });
  legacyRun.finish('completed');
  // Strip ledger from persisted JSON to simulate pre-Batch-2 archive
  const runsBefore = readKernelRuns(legacyDir);
  const runFile = join(legacyDir, 'kernel', 'orchestration', `${runsBefore[0].id}.json`);
  const raw = JSON.parse(readFileSync(runFile, 'utf8'));
  delete raw.run.ledger;
  delete raw.run.lane;
  writeFileSync(runFile, JSON.stringify(raw, null, 2));

  const hydrated = readKernelRuns(legacyDir);
  assert.equal(hydrated[0].lane, 'lane-4-structural');
  assert.equal(hydrated[0].ledger.length, 1);
  assert.equal(hydrated[0].ledger[0].synthesized, true);
  assert.equal(hydrated[0].ledger[0].agent, 'contract-author');
  assert.equal(hydrated[0].ledger[0].tokens, 42);
});

test('HTTP /api/kernel/:projectId/perspective and /revoke-default work with read-only perspective and outsider honesty', async t => {
  let app;
  t.after(() => app?.close());
  const dataRoot = dirname(tempFile(t));
  let calls = 0;
  let capturedRevoke = null;
  const baseContract = example();
  baseContract.queries[0].fields = ['_id', 'qty'];
  baseContract.scenarios = [{ id: 's1', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
    { actor: alice, query: 'own', id: 1, expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } },
    { actor: bob, command: 'create', input: { qty: 20 }, expect: { status: 'denied', code: 'INVARIANT', ruleId: 'bound' } },
  ] }];

  app = createApp({
    dataRoot, newTrialBackend: 'kernel', engine: 'v2', loadEnv: false,
    modelClient: {
      async chat(turns) {
        calls++;
        const payload = JSON.parse(turns.at(-1).content);
        if (payload.revokeDefault) capturedRevoke = payload.revokeDefault;
        if (payload.sources) {
          return { content: JSON.stringify({ scenarios: baseContract.scenarios.map(s => ({ ...s, sources: [payload.sources[0].id] })) }), usage: { total_tokens: 5 } };
        }
        if (payload.direction || payload.request) return { content: page, usage: { total_tokens: 5 } };
        return { content: JSON.stringify({ feedback: 'answer', reply: '已收到关闭默认规则请求。' }), usage: { total_tokens: 5 } };
      },
    },
  });
  await app.listen();

  const created = await fetch(app.baseUrl + '/api/projects', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '视角核对' }),
  }).then(r => r.json());
  const pid = created.project.id;
  // Remove viewer so contract has ONLY member (no outsider role -> triggers __outsider__ untested entry!)
  const memberOnly = structuredClone(baseContract);
  memberOnly.roles = ['member'];
  const aiDefaults = [{ id: 'cap_10', label: '上限 10', summary: '总量不超过 10', ruleRefs: ['invariants.bound'], reversible: true, active: true }];
  seedProject(app.store.projectDir(pid), memberOnly, { aiDefaults });

  const wb = await fetch(`${app.baseUrl}/api/projects/${pid}/requirement-space/workbench`).then(r => r.json());
  assert.ok(wb.kernel.visualModel);
  assert.equal(wb.kernel.visualModel.aiDefaults[0].id, 'cap_10');
  assert.equal(wb.kernel.visualModel.aiDefaults[0].active, true);

  // Write a row as member-1
  const createdRow = await fetch(`${app.baseUrl}/api/projects/${pid}/requirement-space/kernel`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'command', session: wb.kernel.session, actor: 'member-1', id: 'create', input: { qty: 3 } }),
  }).then(r => r.json());
  assert.equal(createdRow.id, 1);

  // Call /api/kernel/:projectId/perspective — ZERO model calls, read-only!
  const perspRes = await fetch(`${app.baseUrl}/api/kernel/${pid}/perspective`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entity: 'item', recordId: 1, basis: 'working' }),
  });
  assert.equal(perspRes.status, 200);
  const persp = await perspRes.json();
  assert.equal(calls, 0);
  assert.equal(persp.rev, 1);
  assert.equal(persp.version, 1);
  assert.equal(persp.basis, 'working');
  const m1 = persp.actors.find(a => a.id === 'member-1');
  const m2 = persp.actors.find(a => a.id === 'member-2');
  const outsider = persp.actors.find(a => a.id === '__outsider__');
  assert.equal(m1.visible, true);
  assert.equal(m1.fields.qty, 3);
  assert.ok(m1.allowedActions.some(a => a.command === 'change'));
  assert.equal(m2.visible, false);
  assert.ok(m2.deniedActions.some(a => a.command === 'change' && a.reason === 'TARGET'));
  assert.equal(outsider.isOutsider, true);
  assert.equal(outsider.untested, true);

  // Revoke unknown default -> 409 DEFAULT_NOT_FOUND
  const badRevoke = await fetch(`${app.baseUrl}/api/kernel/${pid}/revoke-default`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ defaultId: 'missing' }),
  });
  assert.equal(badRevoke.status, 409);
  assert.equal((await badRevoke.json()).error, 'DEFAULT_NOT_FOUND');

  // A model reply without a generated and adopted preview cannot disable it.
  const okRevoke = await fetch(`${app.baseUrl}/api/kernel/${pid}/revoke-default`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ defaultId: 'cap_10' }),
  });
  assert.equal(okRevoke.status, 200);
  const wbAfter = await fetch(`${app.baseUrl}/api/projects/${pid}/requirement-space/workbench`).then(r => r.json());
  assert.equal(wbAfter.kernel.visualModel.aiDefaults[0].active, true);
});

test('perspective always includes declared zero-cap outsider role even when absent from trial actors', async t => {
  const projectDir = dirname(tempFile(t));
  const c = example();
  c.roles = ['member', 'outsider'];
  c.queries[0].fields = ['_id', 'qty'];
  c.scenarios = [{ id: 's1', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
    { actor: { id: 'o1', roles: ['outsider'] }, query: 'own', expect: { status: 'denied', code: 'ROLE', ruleId: 'own' } },
  ] }];
  const { root } = seedProject(projectDir, c);
  const { createKernelTrial } = await import('../../server/core/kernel-trial.mjs');
  const trial = createKernelTrial(projectDir, { modelClient: null, orchestration: false });
  t.after(() => trial.close());
  const session = trial.view().kernel.session;
  const created = trial.action({ method: 'command', session, actor: 'member-1', id: 'create', input: { qty: 4 } });
  const persp = trial.perspective({ entity: 'item', recordId: created.id, basis: 'working' });
  const outsider = persp.actors.find(a => a.roles.includes('outsider'));
  assert.ok(outsider);
  assert.equal(outsider.isOutsider, true);
  assert.equal(outsider.untested, false);
  assert.equal(outsider.visible, false);
  assert.ok(persp.actors.some(a => a.id === 'outsider-1'));
  // Ensure the directory exists cleanly
  assert.ok(root);
});

test('6-act board showcase runs end-to-end including 200-row lossless V4->V5 upgrade, outsider denial, and L5.7 author pending-edit readback', { timeout: 90_000 }, async () => {
  const { receipt } = await runSixActShowcase();
  assert.equal(receipt.acts.act1.outsiderUntestedFlagged, true);
  assert.equal(receipt.acts.act2.outsiderVerified, true);
  assert.equal(receipt.acts.act3.stateMachineVerified, true);
  assert.equal(receipt.acts.act4.version, 4);
  assert.equal(receipt.acts.act5.version, 4);
  assert.equal(receipt.acts.act5.businessVersionUnchanged, true);
  assert.equal(receipt.acts.act6.migratedRows, 200);
  assert.equal(receipt.acts.act6.migratedAccounts, 4);
  assert.equal(receipt.acts.act6.nextSequenceId, 201);
  assert.equal(receipt.acts.act6.outsiderDenied, true);
  assert.equal(receipt.acts.act6.l57AuthorPendingReadback, true);
  assert.equal(receipt.acts.act6.l58ApprovedReplacement, true);
  assert.equal(receipt.acts.act6.acceptancePassed, true);
  assert.equal(receipt.acts.act6.acceptanceOutOfGroup, 'verified');
});
