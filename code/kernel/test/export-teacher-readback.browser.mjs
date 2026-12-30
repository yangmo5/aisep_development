import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdtempDisposableSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { exportApplication } from '../export/index.mjs';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { makeOutcomeAnchor } from '../gen/expectation-outcome-anchor.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { rowHashes } from '../row-hashes.mjs';
import { client, node, serve, sha } from '../ladder/standalone.mjs';

const projectRoot = fileURLToPath(new URL('../../..', import.meta.url));
const k6Dir = join(projectRoot, 'proposal', 'evidence', '2026-12-21-K6', 'live-2');
const k9Dir = join(projectRoot, 'proposal', 'evidence', '2026-12-21-K9', 'independent-2');

test('New L4 recording: teacher-view readback anchor, outside-repo standalone app, 4 accounts, restart & backup recovery', async t => {
  let chromium;
  try {
    ({ chromium } = createRequire(import.meta.url)('playwright'));
  } catch {
    return t.skip('Playwright not on NODE_PATH');
  }
  const v3Contract = JSON.parse(readFileSync(join(k6Dir, 'raw', '06.txt'), 'utf8'));
  const v4Contract = JSON.parse(readFileSync(join(k6Dir, 'raw', '08.txt'), 'utf8'));
  const v4Html = readFileSync(join(k6Dir, 'raw', '07.txt'), 'utf8');
  const k9L3Raw = JSON.parse(readFileSync(join(k9Dir, 'L3', 'expectations.json'), 'utf8'));

  // 1) Verify V3 -> V4 preservation:
  // First confirm the frozen historical K9 L3 plan (missing teacher-view readback) is rejected with OUTCOME_EVIDENCE_MISSING.
  const k9Replay = replay(testContract(v4Contract, k9L3Raw));
  const frozenVerification = {
    ...k9L3Raw,
    aligned: k9Replay.passed,
    passedIds: k9Replay.scenarios.filter(s => s.passed).map(s => s.id),
    disagreements: [],
  };
  assert.equal(frozenVerification.aligned, true);
  assert.throws(
    () => preserveBusiness(
      { contract: v3Contract },
      { contract: v4Contract, verification: frozenVerification },
      { originals: ['老师以后发的就直接让全班看吧。现在排队的照旧，学生的也照旧。'] },
    ),
    err => err?.code === 'BUSINESS_REGRESSION' && err?.diagnostic?.reason === 'OUTCOME_EVIDENCE_MISSING' && err?.diagnostic?.rule === 'teacherPostsPending',
  );

  // Now create the NEW recording adding a teacher-view readback scenario for the same teacher-post
  // control (t1 posts -> t1 reads approved=true -> s1 reads approved=true -> t2 approveMessage denied GUARD).
  const newRecordingPlan = structuredClone(k9L3Raw);
  newRecordingPlan.scenarios.push({
    id: 'teacher_post_direct_readback',
    sources: ['s5', 's7'],
    steps: [
      { actor: { id: 't1', roles: ['teacher'] }, command: 'postMessage', input: { content: '老师通知' }, expect: { status: 'ok', id: 1 } },
      { actor: { id: 't1', roles: ['teacher'] }, query: 'messages', expect: { status: 'ok', rows: [{ _id: 1, content: '老师通知', approved: true }] } },
      { actor: { id: 's1', roles: ['student'] }, query: 'messages', expect: { status: 'ok', rows: [{ _id: 1, content: '老师通知', approved: true }] } },
      { actor: { id: 't2', roles: ['teacher'] }, command: 'approveMessage', input: { messageId: 1 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'approveMessage' } },
      { actor: { id: 's1', roles: ['student'] }, query: 'messages', expect: { status: 'ok', rows: [{ _id: 1, content: '老师通知', approved: true }] } },
    ],
  });
  const newReplay = replay(testContract(v4Contract, newRecordingPlan));
  assert.equal(newReplay.passed, true);
  const v4Verification = {
    ...newRecordingPlan,
    aligned: true,
    passedIds: newReplay.scenarios.filter(s => s.passed).map(s => s.id),
    disagreements: [],
  };
  const preserved = preserveBusiness(
    { contract: v3Contract },
    { contract: v4Contract, verification: v4Verification },
    { originals: ['老师以后发的就直接让全班看吧。现在排队的照旧，学生的也照旧。'] },
  );
  assert.ok(preserved.preservation.held >= 1);

  // 2) Export V4 package and copy untouched outside the repository
  const scratch = mkdtempDisposableSync(join(tmpdir(), 'l4-teacher-readback-'));
  t.after(() => { try { rmSync(scratch.path, { recursive: true, force: true }); } catch {} });
  const exportDir = join(scratch.path, 'exported-v4');
  const appDir = join(scratch.path, 'standalone-app');
  assert.ok(!resolve(appDir).startsWith(resolve(projectRoot)), 'standalone copy must live outside repo');

  const pkg = exportApplication({
    number: 4,
    contract: v4Contract,
    html: v4Html,
    extern: {},
    verification: v4Verification,
  }, exportDir);
  assert.equal(pkg.number, 4);
  cpSync(exportDir, appDir, { recursive: true, errorOnExist: true, force: false });

  const dbPath = join(appDir, 'data', 'app.sqlite');
  const rows = () => rowHashes(dbPath);
  assert.ok(!existsSync(dbPath), 'exported package must start with empty database');

  // 3) First boot: verify 0 rows, 0 accounts, and anonymous API 401
  await serve(appDir, async url => {
    using local = new DatabaseSync(dbPath, { readOnly: true });
    assert.equal(Object.values(rows()).flat().length, 0);
    assert.equal(local.prepare('SELECT count(*) AS n FROM _accounts').get().n, 0);
    const api = client(url);
    for (const p of ['me', 'caps', 'q/messages', 'cmd/postMessage', 'logout']) {
      const { status } = await api(null, p, p.startsWith('cmd') || p === 'logout' ? {} : undefined);
      assert.equal(status, 401, `anonymous ${p} must return 401`);
    }
  });

  // 4) Create 4 local accounts via CLI (password via stdin, never argv)
  const roleMap = { t: 'teacher', a: 'student', b: 'student', x: 'visitor' };
  const users = {
    t: { login: '老师', password: randomBytes(16).toString('hex') },
    a: { login: '学生甲', password: randomBytes(16).toString('hex') },
    b: { login: '学生乙', password: randomBytes(16).toString('hex') },
    x: { login: '班外人员', password: randomBytes(16).toString('hex') },
  };
  for (const [k, role] of Object.entries(roleMap)) {
    node(appDir, ['app/cli.mjs', 'add', users[k].login, role], `${users[k].password}\n`);
  }

  // 5) Real Chrome browser session including explicit teacher-post reload readback
  let savedTeacherId = null;
  let savedPendingId = null;
  let savedBackupHashes = null;

  await serve(appDir, async url => {
    const browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'],
    });
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));

      const row = text => page.locator('[data-aisep-id]').filter({ hasText: text });
      const login = async who => {
        await page.getByLabel('账号').fill(users[who].login);
        await page.getByLabel('密码').fill(users[who].password);
        await page.getByLabel('密码').press('Enter');
        await page.locator('#local-session span').filter({ hasText: users[who].login }).waitFor();
      };
      const logout = async () => {
        await page.getByRole('button', { name: '退出登录' }).click();
        await page.getByLabel('账号').waitFor();
        assert.equal((await page.request.get(`${url}/api/me`)).status(), 401);
      };
      const publish = async text => {
        await page.getByLabel('留言内容').fill(text);
        await page.getByRole('button', { name: '发布留言' }).click();
        await row(text).waitFor();
      };

      await page.goto(url);
      await page.getByLabel('账号').waitFor();

      // Teacher posts and RELOADS to verify teacher-view readback (DOM + HTTP exact _id & approved=true)
      await login('t');
      await publish('明天带书');
      assert.match(await row('明天带书').innerText(), /已通过/u);
      savedTeacherId = Number(await row('明天带书').getAttribute('data-aisep-id'));
      assert.ok(Number.isSafeInteger(savedTeacherId) && savedTeacherId > 0);
      await page.reload();
      await row('明天带书').waitFor();
      assert.equal(Number(await row('明天带书').getAttribute('data-aisep-id')), savedTeacherId);
      assert.match(await row('明天带书').innerText(), /已通过/u);
      const teacherReadback = await page.request.get(`${url}/api/q/messages?_id=${savedTeacherId}`);
      assert.equal(teacherReadback.status(), 200);
      const teacherRows = (await teacherReadback.json()).rows;
      assert.equal(teacherRows.length, 1);
      assert.equal(teacherRows[0]._id, savedTeacherId);
      assert.equal(teacherRows[0].approved, true);
      assert.equal(teacherRows[0].content, '明天带书');

      // Student A sees teacher post, publishes pending message
      await logout();
      await login('a');
      await row('明天带书').waitFor();
      await publish('哪本书');
      assert.match(await row('哪本书').innerText(), /待审/u);
      savedPendingId = Number(await row('哪本书').getAttribute('data-aisep-id'));
      assert.ok(Number.isSafeInteger(savedPendingId) && savedPendingId !== savedTeacherId);

      // Student B sees teacher post only — pending message hidden in DOM AND HTTP detail
      await logout();
      await login('b');
      await row('明天带书').waitFor();
      assert.equal(await row('哪本书').count(), 0);
      const bDetailBefore = await page.request.get(`${url}/api/q/messages?_id=${savedPendingId}`);
      assert.equal(bDetailBefore.status(), 200);
      assert.deepEqual((await bDetailBefore.json()).rows, []);

      // Teacher approves pending message
      await logout();
      await login('t');
      await row('哪本书').waitFor();
      await row('哪本书').getByRole('button', { name: '通过' }).click();
      await row('哪本书').getByText('已通过', { exact: true }).waitFor();

      // Student B reloads -> sees exact same _id, unauthorized delete denied with 0 DB writes
      await logout();
      await login('b');
      await page.reload();
      await row('哪本书').waitFor();
      assert.equal(Number(await row('哪本书').getAttribute('data-aisep-id')), savedPendingId);
      const beforeDeniedDel = rows();
      const badDel = await page.request.post(`${url}/api/cmd/deleteMessage`, { data: { messageId: savedPendingId } });
      assert.equal(badDel.status(), 403);
      assert.deepEqual(rows(), beforeDeniedDel);

      // Outsider denied on list, detail, and write with 0 DB writes
      await logout();
      await login('x');
      await page.getByText('暂无访问权限').waitFor();
      const beforeOutsider = rows();
      assert.equal((await page.request.get(`${url}/api/q/messages`)).status(), 403);
      assert.equal((await page.request.get(`${url}/api/q/messages?_id=${savedTeacherId}`)).status(), 403);
      assert.equal((await page.request.post(`${url}/api/cmd/postMessage`, { data: { content: '外部写入' } })).status(), 403);
      assert.deepEqual(rows(), beforeOutsider);
      await logout();
      assert.deepEqual(errors, []);
      savedBackupHashes = rows();
    } finally {
      await browser.close();
    }
  });

  // 6) Stop/restart persistence + backup/restore + packaged acceptance.mjs
  node(appDir, ['app/cli.mjs', 'backup', 'snapshot.sqlite']);
  await serve(appDir, async url => {
    const api = client(url);
    await api('t', 'login', users.t);
    const listAfterRestart = await api('t', 'q/messages');
    assert.equal(listAfterRestart.status, 200);
    assert.deepEqual(listAfterRestart.value.rows.map(r => r._id), [savedTeacherId, savedPendingId]);
    assert.deepEqual(rows(), savedBackupHashes);
    assert.equal((await api('t', 'cmd/postMessage', { content: '备份后新增' })).status, 200);
    assert.equal(rows().message.length, 3);
  });
  node(appDir, ['app/cli.mjs', 'restore', 'snapshot.sqlite']);
  await serve(appDir, async url => {
    const api = client(url);
    await api('b', 'login', users.b);
    const listAfterRestore = await api('b', 'q/messages');
    assert.equal(listAfterRestore.status, 200);
    assert.deepEqual(listAfterRestore.value.rows.map(r => r._id), [savedTeacherId, savedPendingId]);
    assert.deepEqual(rows(), savedBackupHashes);
  });

  const beforeAcceptanceSha = sha(readFileSync(dbPath));
  const acceptanceOut = JSON.parse(node(appDir, ['tests/acceptance.mjs']));
  assert.equal(acceptanceOut.passed, true);
  assert.equal(sha(readFileSync(dbPath)), beforeAcceptanceSha);
});
