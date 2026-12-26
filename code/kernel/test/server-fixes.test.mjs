import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createApp } from '../../agent-v1/server/index.mjs';
import { readKernelKnowledge } from '../../agent-v1/server/core/kernel-knowledge-library.mjs';
import { readKernelSources } from '../../agent-v1/server/core/kernel-source-library.mjs';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';
import { exportApplication } from '../export/index.mjs';
import { startTrial } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { example, alice, bob, now } from './example.mjs';

const page = '<!doctype html><html><head><title>App</title></head><body><main>App</main></body></html>';

function seedTrial(projectDir, contract = example(), html = page) {
  const root = join(projectDir, 'kernel');
  const file = join(root, 'working.sqlite');
  mkdirSync(root, { recursive: true });
  const seeded = structuredClone(contract);
  if (!seeded.scenarios.length) {
    seeded.scenarios = [{ id: 'baseline', sources: ['request'], steps: [
      { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
      { actor: alice, query: 'own', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _rev: 1, _createdAt: now, _createdBy: 'a', qty: 2, active: true }] } },
    ] }];
  }
  openKernel(seeded, { filename: file, now }).close();
  const verification = {
    aligned: true, now, sources: seeded.sources,
    scenarios: seeded.scenarios, passedIds: seeded.scenarios.map(s => s.id), disagreements: [],
  };
  startTrial(file, { contract: seeded, html, verification });
  return { root, file, contract: seeded };
}

test('optional card questions can be skipped while required questions and empty submissions are rejected', async t => {
  let trial;
  t.after(() => trial?.close());
  const projectDir = dirname(tempFile(t));
  const contract = example();
  contract.sources = [{ id: 'request', text: '做个登记工具' }, { id: 'answer', text: '仅成员' }];
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 'baseline', sources: ['request', 'answer'], steps: [
    { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
    { actor: alice, query: 'own', id: 1, expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } },
    { actor: bob, command: 'create', input: { qty: 20 }, expect: { status: 'denied', code: 'INVARIANT', ruleId: 'bound' } },
  ] }];
  let phase = 0;
  const modelClient = {
    async chat(turns) {
      phase++;
      if (phase === 1) {
        return { content: JSON.stringify({ decisions: [
          { text: '谁可以录入？', options: ['仅成员', '全部'], reason: '默认限定成员。' },
          { text: '是否需要额外备注？', options: ['暂不需要', '需要'], reason: '可稍后再加。' },
        ] }), usage: { total_tokens: 10 } };
      }
      const data = JSON.parse(turns.at(-1).content);
      if (data.sources) {
        return { content: JSON.stringify({ scenarios: contract.scenarios.map(s => ({ ...s, sources: [data.sources[0].id] })) }), usage: { total_tokens: 10 } };
      }
      if (data.direction || data.request) return { content: page, usage: { total_tokens: 10 } };
      return { content: JSON.stringify(contract), usage: { total_tokens: 10 } };
    },
  };
  trial = createKernelTrial(projectDir, { modelClient, inspect: async () => ({ controls: [] }) });
  const first = await trial.submit({ requestId: 'req-1', text: '做个登记工具' });
  assert.equal(first.status, 'clarification');
  // Mark q1 optional on the persisted card (simulating an optional decision) and reload trial.
  const journalPath = join(projectDir, 'kernel', 'conversation.json');
  const saved = JSON.parse(readFileSync(journalPath, 'utf8'));
  saved.turns[0].result.intake.questions[1].required = false;
  saved.turns[0].result.intake.questions[1].optional = true;
  writeFileSync(journalPath, JSON.stringify(saved, null, 2));
  trial.close();
  trial = createKernelTrial(projectDir, { modelClient, inspect: async () => ({ controls: [] }) });
  const card = trial.turns()[0].result.intake;
  assert.equal(card.questions[0].required, true);
  assert.equal(card.questions[1].required, false);
  assert.equal(card.questions[1].optional, true);

  // Missing required q0 fails STALE_CARD
  await assert.rejects(trial.submit({
    requestId: 'req-bad', intent: 'confirm-intake', intakeRequestId: card.requestId, intakeHash: card.hash,
    answers: [{ questionId: 'q0', text: '   ' }, { questionId: 'q1', text: '不需要' }],
  }), { code: 'STALE_CARD' });

  // Answering required q0 while skipping optional q1 succeeds and records only answered q0
  const confirmed = await trial.submit({
    requestId: 'req-2', intent: 'confirm-intake', intakeRequestId: card.requestId, intakeHash: card.hash,
    answers: [{ questionId: 'q0', text: '仅成员' }, { questionId: 'q1', text: '' }],
  });
  assert.equal(confirmed.status, 'prototype');
  assert.deepEqual(confirmed.answers, [{ questionId: 'q0', text: '仅成员' }]);
  assert.ok(confirmed.result.verification.verifiedAt);
});

test('read-only Q&A preserves interruptedView and rejects clarification on question intent', async t => {
  let trial;
  t.after(() => trial?.close());
  const projectDir = dirname(tempFile(t));
  seedTrial(projectDir);
  const queue = [
    { feedback: 'appearance' },
    Object.assign(new Error('network down'), { code: 'network' }),
    { feedback: 'answer', reply: '只有作者本人可以看到自己的记录。' },
    { decisions: [{ text: '要不要改规则？', options: ['要', '不要'], reason: '确认范围。' }] },
  ];
  const modelClient = {
    async chat() {
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return { content: JSON.stringify(next), usage: { total_tokens: 5 } };
    },
  };
  trial = createKernelTrial(projectDir, { modelClient, inspect: async () => ({ controls: [] }) });
  const session = () => trial.view().kernel.session;

  await assert.rejects(trial.submit({ requestId: 'style-fail', text: '调大标题字号', session: session() }), { code: 'VIEW_INTERRUPTED' });
  assert.equal(trial.view().kernel.canResumeView, true);

  // Pure Q&A must NOT destroy interruptedView
  const qa = await trial.submit({ requestId: 'ask-1', text: '别人能看到我的记录吗？', session: session() });
  assert.equal(qa.status, 'answered');
  assert.equal(trial.view().kernel.canResumeView, true);

  // Explicit intent:'question' returning decisions must fail QUESTION_UNANSWERED without opening a card
  await assert.rejects(trial.submit({ requestId: 'ask-2', intent: 'question', text: '现在有什么限制？', session: session() }),
    { code: 'QUESTION_UNANSWERED' });
  assert.equal(trial.view().kernel.canResumeView, true);
  assert.equal(trial.recovery().cardOpen, false);
});

test('select returns rev, query strips null/undefined params, and 409 payload includes additive recovery metadata', async t => {
  let app;
  t.after(() => app?.close());
  const dataRoot = dirname(tempFile(t));
  const contract = example();
  contract.queries[0].input = [{ id: 'minQty', type: 'integer' }];
  app = createApp({
    dataRoot, newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, orchestration: true,
    modelClient: { async chat() { return { content: 'not json', usage: { total_tokens: 4 } }; } },
  });
  await app.listen();

  const created = await fetch(app.baseUrl + '/api/projects', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '核对' }),
  }).then(r => r.json());
  const pid = created.project.id;
  seedTrial(app.store.projectDir(pid), contract);
  const base = `${app.baseUrl}/api/projects/${pid}/requirement-space`;
  const wb = await fetch(base + '/workbench').then(r => r.json());
  assert.equal(wb.kernel.current.verification.verifiedAt, now);

  const post = (suffix, body) => fetch(base + suffix, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).then(async r => ({ status: r.status, body: await r.json() }));

  const write = await post('/kernel', { method: 'command', session: wb.kernel.session, actor: 'member-1', id: 'create', input: { qty: 4 } });
  assert.equal(write.status, 200);

  // Query with undefined/null optional input should not coerce to "null"
  const q = await post('/kernel', { method: 'query', session: wb.kernel.session, actor: 'member-1', id: 'own', input: { minQty: null } });
  assert.equal(q.status, 200);
  assert.equal(q.body.rows.length, 1);

  // select returns safe integer rev
  const sel = await post('/kernel', { method: 'select', session: wb.kernel.session, actor: 'member-1', entity: 'item', id: 1 });
  assert.equal(sel.status, 200);
  assert.equal(sel.body.rev, 1);

  // Trigger a 409 CONTRACT_INVALID and inspect additive recovery metadata + non-generic message
  const err = await post('/conversation', { requestId: 'fail-409', text: '把上限改成 5，旧记录保持原状态', session: wb.kernel.session });
  assert.equal(err.status, 409);
  assert.equal(err.body.error, 'CONTRACT_INVALID');
  assert.doesNotMatch(err.body.message, /本次操作未完成/u);
  assert.deepEqual(err.body.recovery, { workingPreserved: true, cardOpen: false, canResumeView: false });

  // Orchestration run carries baseRevision & baseHash
  const runs = await fetch(base + '/conversation?orchestration=1').then(r => r.json());
  assert.equal(runs.runs[0].baseRevision, 1);
  assert.match(runs.runs[0].baseHash, /^[a-f0-9]{64}$/u);
});

test('discard and reopen of multi-step preview strips parentRequestId, and knowledge library preserves retried & multi-step provenance', async t => {
  let trial;
  t.after(() => trial?.close());
  const projectDir = dirname(tempFile(t));
  seedTrial(projectDir);
  const style1 = page.replace('App</main>', 'Step1</main>');
  const style2 = page.replace('App</main>', 'Step2</main>');
  const queue = [{ feedback: 'appearance' }, style1, { feedback: 'appearance' }, style2];
  trial = createKernelTrial(projectDir, {
    modelClient: { async chat() { const next = queue.shift(); return { content: typeof next === 'string' ? next : JSON.stringify(next), usage: { total_tokens: 3 } }; } },
    inspect: async () => ({ controls: [] }),
  });
  const session = () => trial.view().kernel.session;

  await trial.submit({ requestId: 's1', text: '调色', session: session() });
  await trial.submit({ requestId: 's2', text: '调距', session: session(), previewRequestId: 's1' });
  assert.equal(trial.view().kernel.preview.parentRequestId, 's1');
  trial.action({ method: 'discard', session: session(), previewRequestId: 's2' });
  trial.action({ method: 'preview', session: session() });
  assert.equal(trial.view().kernel.preview.parentRequestId, undefined);
  const sources = readKernelSources(projectDir, { requestId: 's2' });
  assert.equal(sources.previous.number, 1);
  assert.equal(sources.files.find(f => f.path === 'ui/index.html').change, 'modified');

  // Provenance survives a prior blocked attempt with identical text and shared answers across questions
  const journalPath = join(projectDir, 'kernel', 'conversation.json');
  const existing = JSON.parse(readFileSync(journalPath, 'utf8'));
  const sameText = example().sources[0].text;
  existing.turns = [
    { requestId: 'blocked-1', status: 'blocked', text: sameText, createdAt: now, result: { unimplemented: { code: 'UNVERIFIED_CHANGE' } } },
    { requestId: 'ok-1', initial: true, status: 'prototype', text: sameText, createdAt: now, result: {} },
  ];
  writeFileSync(journalPath, JSON.stringify(existing, null, 2));
  const knowledge = readKernelKnowledge(projectDir);
  const okRound = knowledge.rounds.find(r => r.requestId === 'ok-1');
  assert.ok(okRound.rules.length > 0);
});

test('standalone acceptance checks anon cmd 401, writeWithoutReadback, outOfGroup and accounts/server hardening', async t => {
  const folder = dirname(tempFile(t));
  const contract = example();
  // viewer has no queries/commands -> outOfGroup verified; add an entity written by member with no query -> writeWithoutReadback caught
  contract.entities.push({ id: 'draft', fields: [{ id: 'note', type: 'text', required: true }] });
  contract.commands.push({
    id: 'saveDraft', sources: ['request'], roles: ['member'],
    input: [{ id: 'note', type: 'text', required: true }],
    guard: ['gt', ['len', ['input', 'note']], 0],
    effects: [{ op: 'insert', entity: 'draft', set: { note: ['input', 'note'] } }],
    modifies: ['draft.note'], ensures: [],
  });
  contract.scenarios = [{ id: 'zeroCapReject', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
    { actor: { id: 'v', roles: ['viewer'] }, command: 'create', input: { qty: 2 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'create' } },
  ] }];
  const exported = exportApplication({ number: 1, contract, html: page }, join(folder, 'pkg'));
  const acc = spawnSync(process.execPath, ['tests/acceptance.mjs'], {
    cwd: exported.directory, encoding: 'utf8', timeout: 30000, windowsHide: true,
    env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' },
  });
  assert.equal(acc.status, 0, acc.stderr);
  const report = JSON.parse(acc.stdout);
  assert.equal(report.passed, true);
  assert.equal(report.independentCoverage, 'untested');
  assert.equal(report.outOfGroup, 'verified');
  assert.deepEqual(report.writeWithoutReadback, [{ command: 'saveDraft', role: 'member', entity: 'draft' }]);

  // accounts.mjs rejects whitespace-padded login
  const badLogin = spawnSync(process.execPath, ['app/cli.mjs', 'add', ' padded ', 'member'], {
    cwd: exported.directory, encoding: 'utf8', input: randomBytes(16).toString('hex') + '\n', timeout: 15000, windowsHide: true,
  });
  assert.equal(badLogin.status, 1);

  // server.mjs rejects invalid --port
  const badPort = spawnSync(process.execPath, ['app/server.mjs', '--port=notaport'], {
    cwd: exported.directory, encoding: 'utf8', timeout: 15000, windowsHide: true,
  });
  assert.equal(badPort.status, 1);
});
