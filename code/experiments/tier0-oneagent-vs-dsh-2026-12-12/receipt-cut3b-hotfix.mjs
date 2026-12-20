// Cut 3B hotfix receipt: stage timings use the adapter's own markers so the model, the
// staged verification and the publication are never conflated.
import fs from 'node:fs';
import path from 'node:path';

import {DATA_ROOT, EVIDENCE_ROOT, EXP_ROOT, RUN_ID, ensureDir, formatMs, nowIso, readJson, writeJson} from './lib/util.mjs';
import {classifyAttempt} from './receipt-route-a.mjs';

const EXPECTED_SPEC_SHA256 = '5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b';
const STEP2_DATA_ROOT = path.join(path.resolve(EXP_ROOT, '..', '..'), 'data', 'tier0-step2-scaffold-e2e-20261212-124000');
const CUT3B_DATA_ROOTS = [
  path.join(path.resolve(EXP_ROOT, '..', '..'), 'data', 'tier0-cut3b-hotfix-20261212-124000'),
  path.join(path.resolve(EXP_ROOT, '..', '..'), 'data', 'tier0-cut3b-20261212-124000'),
];

const HISTORY = Object.freeze([
  {label: 'Step 2', turns: 51, calls: 59, rdlWrite: 10, seededReads: 6, tokens: 3_592_550, wallMs: 445_759, passed: '4/4'},
  {label: '路线 A', turns: 23, calls: 22, rdlWrite: 0, seededReads: 12, tokens: 947_961, wallMs: 339_001, passed: '4/4'},
  {label: '路线 A-lite', turns: 17, calls: 16, rdlWrite: 5, seededReads: 5, tokens: 378_914, wallMs: 857_438, passed: '0/4'},
  {label: '第 1+2 刀收口', turns: 42, calls: 41, rdlWrite: 3, seededReads: 3, tokens: 1_435_597, wallMs: 630_186, passed: '4/4'},
  {label: '第 3 刀方案 B', turns: 22, calls: 21, rdlWrite: 0, seededReads: 0, tokens: 566_583, wallMs: 622_011, passed: '未执行'},
]);
const FROZEN_B = Object.freeze({wallMs: 61_000, tokens: 86_266, passed: '4/4'});
const TARGET = Object.freeze({turns: null, verifyMs: 40_000, deployMs: 30_000, wallMs: 5 * 60_000, tokens: 450_000});

const num = value => (typeof value === 'number' ? value.toLocaleString('en-US') : '—');
const code = value => '`' + String(value) + '`';
const md = value => String(value ?? '').replaceAll('|', '\\|').replaceAll(/\r?\n/gu, ' ');
const table = (headers, rows) => [
  `| ${headers.join(' | ')} |`,
  `| ${headers.map(() => '---').join(' | ')} |`,
  ...rows.map(row => `| ${row.map(cell => md(cell ?? '—')).join(' | ')} |`),
].join('\n');
const mark = ok => (ok === null || ok === undefined ? '—' : ok ? '✅' : '❌');
const span = (from, to) => (from && to ? Date.parse(to) - Date.parse(from) : null);

function attemptsOf(dataRoot) {
  const rows = [];
  if (!fs.existsSync(dataRoot)) return rows;
  for (const name of fs.readdirSync(dataRoot).filter(entry => /^aisep-a2-replay/u.test(entry))) {
    const projects = path.join(dataRoot, name, 'projects');
    if (!fs.existsSync(projects)) continue;
    for (const project of fs.readdirSync(projects)) {
      const runs = path.join(projects, project, 'runs');
      if (!fs.existsSync(runs)) continue;
      for (const run of fs.readdirSync(runs)) {
        const harness = path.join(runs, run, 'harness');
        if (!fs.existsSync(harness)) continue;
        for (const attempt of fs.readdirSync(harness).filter(entry => /^attempt-\d+$/u.test(entry))) {
          const dir = path.join(harness, attempt);
          const receipt = readJson(path.join(dir, 'attempt.json'), null);
          if (!receipt?.startedAt) continue;
          let measured = null;
          try { measured = classifyAttempt(dir); } catch { measured = null; }
          rows.push({dir, project, run, attempt, receipt, measured});
        }
      }
    }
  }
  return rows.sort((left, right) => String(left.receipt.startedAt).localeCompare(String(right.receipt.startedAt)));
}

export async function writeCut3bHotfixReceipt({runId = RUN_ID} = {}) {
  ensureDir(EVIDENCE_ROOT);
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null)
    ?? readJson(path.join(STEP2_DATA_ROOT, 'manifest.json'), null);
  const offline = readJson(path.join(DATA_ROOT, 'offline-record.json'), null)
    ?? readJson(path.join(STEP2_DATA_ROOT, 'offline-record.json'), null);
  const npmTest = readJson(path.join(DATA_ROOT, 'npm-test.json'), null);
  const isolation = readJson(path.join(DATA_ROOT, 'isolation.json'), null);
  const aRecord = readJson(path.join(DATA_ROOT, 'a-result.json'), null);
  const a = aRecord?.result ?? null;
  const acceptance = readJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), null) ?? aRecord?.acceptance?.summary ?? null;
  const a2 = a?.ledger?.A2 ?? null;

  const attempts = CUT3B_DATA_ROOTS.flatMap(root => attemptsOf(root)).sort((left, right) => String(left.receipt.startedAt).localeCompare(String(right.receipt.startedAt)));
  const last = attempts.at(-1) ?? null;
  const timings = last ? {
    model: span(last.receipt.startedAt, last.receipt.harnessEndedAt),
    staged: span(last.receipt.harnessEndedAt, last.receipt.importedAt),
    publish: span(last.receipt.importedAt, last.receipt.endedAt),
  } : {model: null, staged: null, publish: null};
  const passed = acceptance?.passedCount === 4 && acceptance?.total === 4;
  const a2Wall = a2?.elapsedMs ?? null;
  const deployMs = a?.deployment?.elapsedMs ?? null;
  const terminationFaults = attempts.filter(entry => /TERMINATION_UNCONFIRMED/u.test(String(entry.receipt.error ?? ''))).length
    + attempts.filter(entry => String(entry.receipt.status) === 'failed' && /termination/u.test(String(entry.receipt.error ?? ''))).length;

  const lines = [];
  lines.push('# 第 3 刀（方案 B）收口小补丁回执');
  lines.push('');
  lines.push(`**Run ID**：${code(runId)}（冻结 Round-2 Tier 0 草稿）`);
  lines.push(`**执行时间**：${attempts[0]?.receipt.startedAt ?? manifest?.startedAt ?? '—'} → ${nowIso()}`);
  lines.push('**执行方案**：[2026-12-13-cut3b-hotfix-plan.md](../../2026-12-13-cut3b-hotfix-plan.md)');
  lines.push(`**冻结需求 SHA-256**：${code(manifest?.frozenSpec?.sha256 ?? 'n/a')}${manifest?.frozenSpec?.sha256 === EXPECTED_SPEC_SHA256 ? '（与锁定规格一致）' : ''}`);
  lines.push('');
  lines.push('> **同条件**：`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组重跑、`0` 次手动 Retry；`deepseek-v4-flash / low`，`AISEP_DSH_MAX_REPAIRS=1`，安全上限 10 分钟。');
  lines.push('> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出。');
  lines.push('');

  lines.push('## 1. 验收达标线');
  lines.push('');
  lines.push(table(['达标线', '目标', '实测', '判定'], [
    ['`B-01`–`B-04`', '`4/4`', acceptance ? `${acceptance.passedCount}/${acceptance.total}` : '未执行', mark(passed)],
    ['`DEEPSEEK_TERMINATION_UNCONFIRMED`', '0', String(terminationFaults), mark(terminationFaults === 0)],
    ['`application-delivery` 误杀', '0', String(attempts.filter(entry => (entry.receipt.checks?.failed ?? []).includes('application-delivery')).length), '—'],
    ['`rdl-write`', '0', num(last?.measured?.classes?.rdlWrite), mark(last?.measured?.classes?.rdlWrite === 0)],
    ['`seeded-reads`', '0', num(last?.measured?.classes?.seededReads), mark(last?.measured?.classes?.seededReads === 0)],
    ['`verifyCandidate`（`harnessEndedAt → importedAt`）', `≤ ${formatMs(TARGET.verifyMs)}`, formatMs(timings.staged ?? 0), mark(timings.staged !== null && timings.staged <= TARGET.verifyMs)],
    ['`POST /deploy`', `≤ ${formatMs(TARGET.deployMs)}`, formatMs(deployMs ?? 0), mark(deployMs !== null && deployMs <= TARGET.deployMs)],
    ['A2 总墙钟', `≤ ${formatMs(TARGET.wallMs)}`, formatMs(a2Wall ?? 0), mark(a2Wall !== null && a2Wall <= TARGET.wallMs)],
    ['A2 Total tokens', `≤ ${num(TARGET.tokens)}`, num(a2?.settledTokens), mark(a2?.settledTokens !== null && a2?.settledTokens <= TARGET.tokens)],
  ]));
  lines.push('');

  lines.push('## 2. 全流程演进总表');
  lines.push('');
  lines.push(table(['指标', ...HISTORY.map(entry => entry.label), '冻结 B 组'], [
    ['A2 回合', ...HISTORY.map(entry => String(entry.turns)), '1 会话'],
    ['工具调用', ...HISTORY.map(entry => String(entry.calls)), '—'],
    ['`rdl-write`', ...HISTORY.map(entry => String(entry.rdlWrite)), '—'],
    ['`seeded-reads`', ...HISTORY.map(entry => String(entry.seededReads)), '—'],
    ['Total tokens', ...HISTORY.map(entry => num(entry.tokens)), num(FROZEN_B.tokens)],
    ['墙钟', ...HISTORY.map(entry => formatMs(entry.wallMs)), formatMs(FROZEN_B.wallMs)],
    ['`B-01`–`B-04`', ...HISTORY.map(entry => entry.passed), FROZEN_B.passed],
  ]));
  lines.push('');
  lines.push(table(['与冻结 B 组对比', '墙钟', 'Total tokens'], [
    ['本轮 / B 组', `${((a2Wall ?? 0) / FROZEN_B.wallMs).toFixed(2)}×`, `${((a2?.settledTokens ?? 0) / FROZEN_B.tokens).toFixed(2)}×`],
  ]));
  lines.push('');

  lines.push('## 3. 修正口径后的分阶段耗时');
  lines.push('');
  lines.push(table(['阶段', '区间', '耗时'], [
    ['模型编码', '`startedAt → harnessEndedAt`', formatMs(timings.model ?? 0)],
    ['Staged + `verifyCandidate`', '`harnessEndedAt → importedAt`', formatMs(timings.staged ?? 0)],
    ['Import + Publish', '`importedAt → endedAt`', formatMs(timings.publish ?? 0)],
    ['`POST /deploy`', '部署请求', formatMs(deployMs ?? 0)],
    ['A2 总墙钟', '`a2_start_response → a2_replay_end`', formatMs(a2Wall ?? 0)],
  ]));
  lines.push('');
  if (last) {
    lines.push(`- 最后一个 attempt：${code(last.attempt)}（${code(last.project)}），状态 ${code(last.receipt.status)}，` +
      `回合 ${num(last.measured?.turns)} / 调用 ${num(last.measured?.toolCalls)}。`);
  }
  if (a?.blocker) lines.push(`- 阻断：${code(a.blocker.stage)} / ${code(a.blocker.code)} — ${md(a.blocker.message).slice(0, 300)}`);
  lines.push('');

  lines.push('## 4. `B-01`–`B-04` 明细');
  lines.push('');
  if (acceptance) {
    lines.push(table(['用例', '结果', '失败断言'], (acceptance.cases ?? []).map(entry => [
      code(entry.caseId), entry.passed ? '✅ 通过' : '❌ 失败', (entry.checks ?? []).filter(check => !check.ok).map(check => check.name).join('；') || '—'])));
    lines.push('');
    lines.push(`合计 **${acceptance.passedCount}/${acceptance.total}**。`);
  } else {
    lines.push('- 未执行（阶段上限截断于 `POST /deploy` 之前）。');
  }
  lines.push('');

  lines.push('## 5. 三次尝试');
  lines.push('');
  lines.push(table(['attempt', '项目', '状态', '开始', '结束', '失败检查'], attempts.map(entry => [
    code(entry.attempt), code(entry.project), code(entry.receipt.status), entry.receipt.startedAt ?? '—',
    entry.receipt.endedAt ?? '—', (entry.receipt.checks?.failed ?? []).join('、') || '—'])));
  lines.push('');

  lines.push('## 6. 隔离与回归');
  lines.push('');
  if (isolation) {
    lines.push(table(['目录', '文件数', 'treeHash', '今日修改'], (isolation.directories ?? []).map(entry => [
      code(entry.path), String(entry.files), code(entry.treeHash.slice(0, 16)), String(entry.modifiedToday)])));
    lines.push('');
  }
  if (npmTest) lines.push(`- 全量回归：\`npm test\`（\`code/\`）exit ${npmTest.exitCode}，tests ${npmTest.tests} / pass ${npmTest.pass} / **fail ${npmTest.fail}** / skipped ${npmTest.skipped}，墙钟 ${formatMs(npmTest.durationMs)}。`);
  if (offline) lines.push(`- 离线预检：**${offline.ok ? 'PASSED' : 'FAILED'}**（exit ${offline.exitCode}），测试 ${offline.pass}/${offline.tests}，0 次真实模型请求。`);
  lines.push('');

  lines.push('## 7. 本轮改动');
  lines.push('');
  lines.push('- **补丁 1** `engine2/application-delivery-evidence.mjs`：`executionBindingVerifier` 首次校验时记录受监控根（包目录、库目录、`project.json`、`development/`）的 `(dev,ino,size,mtime,ctime)` 清单，后续授权复核先做毫秒级一致性比较；**任一差异或快照不可读即回退完整逐字节 `collectApplicationDeliveryBinding` 并按原错误码 fail-closed**。');
  lines.push('- **补丁 2** `application-scaffold-seeder.mjs`、`task-package.mjs`：新增 `runChecksModule(ctx)` 派生 `tests/run-checks.mjs` 基线自检（临时 SQLite、校验拒绝、401/403/CSRF、未知路径透传、标题、浏览器包、全部查询），标记为 **`seed-once`**（不在 `generated-contract.json` 的 `files` 中、已存在绝不覆盖、不参与哈希锁定）；模型面收敛为 **3** 个文件，简报与 Prompt 提示“无需编写 `tests/diag.mjs` 试探已预置导出”。');
  lines.push('- **补丁 3** 回执口径：模型 / Staged / Import+Publish 分别按 `startedAt→harnessEndedAt`、`harnessEndedAt→importedAt`、`importedAt→endedAt` 计算（§3）。');
  lines.push('');

  const receiptFile = path.join(EVIDENCE_ROOT, 'receipt.md');
  fs.writeFileSync(receiptFile, lines.join('\n'));
  writeJson(path.join(EVIDENCE_ROOT, 'cut3b-hotfix-report.json'), {
    schema: 'tier0-cut3b-hotfix-report/1', runId, at: nowIso(),
    frozenSpecSha256: manifest?.frozenSpec?.sha256 ?? null,
    acceptance: acceptance ? {passedCount: acceptance.passedCount, total: acceptance.total} : null,
    timings, a2: a2 ? {elapsedMs: a2.elapsedMs, totalTokens: a2.settledTokens} : null,
    deploy: deployMs === null ? null : {elapsedMs: deployMs},
    lastAttempt: last ? {attempt: last.attempt, status: last.receipt.status, turns: last.measured?.turns,
      toolCalls: last.measured?.toolCalls, classes: last.measured?.classes} : null,
    attempts: attempts.map(entry => ({attempt: entry.attempt, project: entry.project, status: entry.receipt.status,
      startedAt: entry.receipt.startedAt, endedAt: entry.receipt.endedAt, failed: entry.receipt.checks?.failed ?? []})),
    terminationFaults, isolation: isolation ?? null,
    npmTest: npmTest ? {exitCode: npmTest.exitCode, tests: npmTest.tests, pass: npmTest.pass, fail: npmTest.fail} : null,
    offline: offline ? {ok: offline.ok, pass: offline.pass, tests: offline.tests} : null,
  });
  return {receipt: receiptFile};
}
