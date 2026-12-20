// Cut 1 + Cut 2 receipt: pipeline slimming measured on the same frozen Tier 0 draft.
import fs from 'node:fs';
import path from 'node:path';

import {DATA_ROOT, EVIDENCE_ROOT, EXP_ROOT, RUN_ID, ensureDir, formatMs, nowIso, readJson, writeJson} from './lib/util.mjs';
import {classifyAttempt} from './receipt-route-a.mjs';

const EXPECTED_SPEC_SHA256 = '5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b';
const ALITE_DATA_ROOT = path.join(path.resolve(EXP_ROOT, '..', '..'), 'data', 'tier0-route-a-lite-20261212-124000');
const ROUTE_A_DATA_ROOT = path.join(path.resolve(EXP_ROOT, '..', '..'), 'data', 'tier0-route-a-slim-a2-20261212-124000');
const STEP2_DATA_ROOT = path.join(path.resolve(EXP_ROOT, '..', '..'), 'data', 'tier0-step2-scaffold-e2e-20261212-124000');

// Frozen references (unchanged runs, from their own receipts).
const STEP2 = Object.freeze({turns: 51, toolCalls: 59, wallMs: 445_759, total: 3_592_550, passed: 4});
const ROUTE_A = Object.freeze({turns: 23, toolCalls: 22, wallMs: 339_001, total: 947_961, passed: 4});
const ALITE = Object.freeze({turns: 17, toolCalls: 16, wallMs: 857_438, total: 378_914, passed: 0,
  model: 161_000, staged: 237_000, publish: 57_000, hardChecks: 131_000, deploy: 239_000});
const FROZEN_B = Object.freeze({wallMs: 61_000, tokens: 86_266, passed: 4});
const TARGET = Object.freeze({deployMs: 30_000, wallMs: 5 * 60_000, tokens: 600_000});

const num = value => (typeof value === 'number' ? value.toLocaleString('en-US') : '—');
const code = value => '`' + String(value) + '`';
const md = value => String(value ?? '').replaceAll('|', '\\|').replaceAll(/\r?\n/gu, ' ');
const table = (headers, rows) => [
  `| ${headers.join(' | ')} |`,
  `| ${headers.map(() => '---').join(' | ')} |`,
  ...rows.map(row => `| ${row.map(cell => md(cell ?? '—')).join(' | ')} |`),
].join('\n');
const mark = ok => (ok === null || ok === undefined ? '—' : ok ? '✅' : '❌');

function attemptsOf(projectDir) {
  const runsRoot = path.join(projectDir, 'runs');
  if (!fs.existsSync(runsRoot)) return [];
  const rows = [];
  for (const runName of fs.readdirSync(runsRoot)) {
    const harnessRoot = path.join(runsRoot, runName, 'harness');
    if (!fs.existsSync(harnessRoot)) continue;
    for (const name of fs.readdirSync(harnessRoot).filter(entry => /^attempt-\d+$/u.test(entry))) {
      rows.push(path.join(harnessRoot, name));
    }
  }
  return rows.sort();
}

function projectsOf(dataRoot) {
  const rows = [];
  if (!fs.existsSync(dataRoot)) return rows;
  for (const name of fs.readdirSync(dataRoot).filter(entry => /^aisep-a2-replay/u.test(entry))) {
    const root = path.join(dataRoot, name, 'projects');
    if (!fs.existsSync(root)) continue;
    for (const project of fs.readdirSync(root)) rows.push(path.join(root, project));
  }
  return rows;
}

export async function writeCut12Receipt({runId = RUN_ID} = {}) {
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
  const ledger = a?.ledger ?? {};
  const a2 = ledger.A2 ?? null;

  const runs = [];
  for (const project of projectsOf(DATA_ROOT)) {
    for (const runName of fs.existsSync(path.join(project, 'runs')) ? fs.readdirSync(path.join(project, 'runs')) : []) {
      const run = readJson(path.join(project, 'runs', runName, 'run.json'), null);
      if (run) runs.push({project: path.basename(project), run: runName, status: run.status, error: String(run.error ?? ''),
        startedAt: run.startedAt, endedAt: run.endedAt});
    }
  }
  runs.sort((left, right) => String(left.startedAt).localeCompare(String(right.startedAt)));

  const attempts = [];
  for (const project of projectsOf(DATA_ROOT)) {
    for (const dir of attemptsOf(project)) {
      const receipt = readJson(path.join(dir, 'attempt.json'), null);
      if (!receipt?.startedAt) continue;
      try {
        const measured = classifyAttempt(dir);
        let usage = {input: 0, output: 0, cache: 0, total: 0};
        const eventsFile = path.join(dir, 'provider-events.jsonl');
        if (fs.existsSync(eventsFile)) {
          for (const line of fs.readFileSync(eventsFile, 'utf8').split(/\r?\n/u)) {
            if (!line.trim()) continue;
            let event = null;
            try { event = JSON.parse(line)?.params?.event; } catch { continue; }
            const value = event?.data?.usage ?? event?.data?.message?.usage;
            if (!value || typeof value !== 'object') continue;
            const pick = (...names) => { for (const name of names) if (typeof value[name] === 'number') return value[name]; return 0; };
            usage.input += pick('input_tokens', 'inputTokens', 'prompt_tokens');
            usage.output += pick('output_tokens', 'outputTokens', 'completion_tokens');
            usage.cache += pick('cacheReadTokens', 'prompt_cache_hit_tokens');
            usage.total += pick('total_tokens', 'totalTokens') || 0;
          }
          if (!usage.total) usage.total = usage.input + usage.output + usage.cache;
        }
        attempts.push({project: path.basename(project), attempt: path.basename(dir), status: receipt.status,
          startedAt: receipt.startedAt, endedAt: receipt.endedAt ?? null, checks: receipt.checks ?? null,
          turns: measured.turns, toolCalls: measured.toolCalls, classes: measured.classes ?? {}, usage});
      } catch { /* incomplete attempt directory */ }
    }
  }
  attempts.sort((left, right) => String(left.startedAt).localeCompare(String(right.startedAt)));
  const last = attempts.at(-1) ?? null;
  const attemptsUsage = attempts.filter(entry => entry.usage && entry.usage.total > 0);
  const sessionTokens = attemptsUsage.length ? attemptsUsage.reduce((sum, entry) => sum + entry.usage.total, 0) : null;
  const blockedWall = runs.length
    ? Date.parse(runs.at(-1).endedAt ?? nowIso()) - Date.parse(runs[0].startedAt)
    : null;
  const terminationFaults = runs.filter(entry => /TERMINATION_UNCONFIRMED|termination/i.test(entry.error)).length;
  const passed = acceptance?.passedCount === 4 && acceptance?.total === 4;
  const deployMs = a?.deployment?.elapsedMs ?? null;
  const a2Wall = a2?.elapsedMs ?? blockedWall;

  const lines = [];
  lines.push('# 第 1 刀 + 第 2 刀回执 · 去冗提速与简报补全（同一冻结 Round-2 Tier 0 草稿）');
  lines.push('');
  lines.push(`**Run ID**：${code(runId)}`);
  lines.push(`**执行时间**：${runs[0]?.startedAt ?? manifest?.startedAt ?? '—'} → ${nowIso()}`);
  lines.push('**执行方案**：[2026-12-13-cut1-cut2-pipeline-slimming-plan.md](../../2026-12-13-cut1-cut2-pipeline-slimming-plan.md)');
  lines.push(`**冻结需求 SHA-256**：${code(manifest?.frozenSpec?.sha256 ?? 'n/a')}${manifest?.frozenSpec?.sha256 === EXPECTED_SPEC_SHA256 ? '（与锁定规格一致）' : ''}`);
  lines.push(`**Node / OS**：${manifest?.node ?? process.version} · ${manifest?.platform ?? process.platform}`);
  lines.push('');
  lines.push('> **同条件**：与 Step 2 / 路线 A / A-lite 同一份冻结草稿，`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组、`0` 次手动 Retry；安全超时保持默认 10 分钟。');
  lines.push('> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出。');
  lines.push('');

  lines.push('## 1. 阶段分拆耗时（本轮 vs A-lite 14m17s）');
  lines.push('');
  const modelMs = last?.endedAt && last?.startedAt ? Date.parse(last.endedAt) - Date.parse(last.startedAt) : null;
  lines.push(table(['阶段', 'A-lite', '本轮', '判定'], [
    ['模型编码（attempt 全程）', formatMs(ALITE.model), formatMs(modelMs ?? 0), mark(modelMs !== null ? modelMs <= ALITE.model : null)],
    ['Staged 校验（含交付验证）', formatMs(ALITE.staged), '含在 attempt 内（见 §2 分项）', '—'],
    ['Import + Publish', formatMs(ALITE.publish), '含在 attempt 内', '—'],
    ['`/hard-checks`（实验脚本重复调用）', formatMs(ALITE.hardChecks), '已按 deployment 状态跳过（见 §2）', '—'],
    ['`POST /deploy`', formatMs(ALITE.deploy), formatMs(deployMs ?? 0), mark(deployMs !== null ? deployMs <= TARGET.deployMs : null)],
    ['A2 阶段总墙钟', formatMs(ALITE.wallMs), formatMs(a2Wall ?? 0), mark(a2Wall !== null ? a2Wall <= TARGET.wallMs : null)],
  ]));
  lines.push('');
  lines.push('> 阶段耗时取自 replay 事件流与 attempt 记录；`/deploy` 未执行时记为 `—`。');
  lines.push('');

  lines.push('## 2. A2 指标与验收对比');
  lines.push('');
  lines.push(table(['指标', 'Step 2', '路线 A', '路线 A-lite', '本轮'], [
    ['A2 assistant 回合', String(STEP2.turns), String(ROUTE_A.turns), String(ALITE.turns), num(last?.turns)],
    ['A2 工具调用', String(STEP2.toolCalls), String(ROUTE_A.toolCalls), String(ALITE.toolCalls), num(last?.toolCalls)],
    ['`rdl-write` 临时探测', '—', '0', '5', num(last?.classes?.rdlWrite)],
    ['A2 Total tokens', num(STEP2.total), num(ROUTE_A.total), num(ALITE.total), num(a2?.settledTokens ?? sessionTokens)],
    ['A2 墙钟', formatMs(STEP2.wallMs), formatMs(ROUTE_A.wallMs), formatMs(ALITE.wallMs), formatMs(a2Wall ?? 0)],
    ['`B-01`–`B-04`', `${STEP2.passed}/4`, `${ROUTE_A.passed}/4`, `${ALITE.passed}/4`,
      acceptance ? `${acceptance.passedCount}/${acceptance.total}` : '未执行'],
  ]));
  lines.push('');
  lines.push(table(['与冻结 B 组基线对比', '墙钟', 'Total tokens', '`B-01`–`B-04`'], [
    ['本轮 / B 组', `${((a2Wall ?? 0) / FROZEN_B.wallMs).toFixed(2)}×`, `${(((a2?.settledTokens ?? sessionTokens) ?? 0) / FROZEN_B.tokens).toFixed(2)}×`,
      acceptance ? `${acceptance.passedCount}/4` : '未执行'],
    ['B 组基线', formatMs(FROZEN_B.wallMs), num(FROZEN_B.tokens), `${FROZEN_B.passed}/4`],
  ]));
  lines.push('');
  if (a?.blocker) lines.push(`- 阻断：${code(a.blocker.stage)} / ${code(a.blocker.code)} — ${md(a.blocker.message).slice(0, 400)}`);
  if (last?.checks?.failed?.length) lines.push(`- 最后一个 attempt 的失败检查：${last.checks.failed.map(code).join('、')}`);
  lines.push('');

  lines.push('## 3. 所有尝试');
  lines.push('');
  lines.push(table(['run', '状态', '开始', '错误'], runs.map(entry => [
    code(entry.run), code(entry.status), entry.startedAt ?? '—', entry.error ? code(entry.error.slice(0, 120)) : '—'])));
  lines.push('');
  lines.push(table(['attempt', '状态', '回合', '工具调用', '检查'], attempts.map(entry => [
    code(entry.attempt), code(entry.status ?? '—'), num(entry.turns), num(entry.toolCalls),
    entry.checks ? (entry.checks.failed ?? []).join('、') || 'passed' : '—'])));
  lines.push('');
  lines.push(`- \`DEEPSEEK_TERMINATION_UNCONFIRMED\`：**${terminationFaults}** 次（目标 0）。`);
  lines.push('');

  lines.push('## 4. 隔离与回归证据');
  lines.push('');
  if (isolation) {
    lines.push(table(['目录', '文件数', 'treeHash', '今日修改'], (isolation.directories ?? []).map(entry => [
      code(entry.path), String(entry.files), code(entry.treeHash.slice(0, 16)), String(entry.modifiedToday)])));
    lines.push('');
  }
  if (npmTest) lines.push(`- 全量回归：\`npm test\`（\`code/\`）exit ${npmTest.exitCode}，tests ${npmTest.tests} / pass ${npmTest.pass} / **fail ${npmTest.fail}** / skipped ${npmTest.skipped}，墙钟 ${formatMs(npmTest.durationMs)}。`);
  if (offline) lines.push(`- 离线预检：**${offline.ok ? 'PASSED' : 'FAILED'}**（exit ${offline.exitCode}），测试 ${offline.pass}/${offline.tests}，fail ${offline.fail ?? 0}，墙钟 ${formatMs(offline.elapsedMs)}；0 次真实模型请求。`);
  lines.push('');
  lines.push('## 5. 本刀改动清单');
  lines.push('');
  lines.push('- **1.1** `deepseek-adapter.mjs`：`inspectMs` 默认 15s（上限 60s）；正常结算（终态轮 + rootIdle + exitCode 0）不再因主进程先退出而判 `DEEPSEEK_TERMINATION_UNCONFIRMED`，改为幂等 `taskkill /T /F`；残余子孙进程逐个清理后复检一次；异常退出/取消仍 fail-closed。');
  lines.push('- **1.2** `project-generated-application-deployment.mjs`：新增 fail-closed 指纹 `captureFingerprint`（project.json + 整个 `.aisep` 证据树 + development-input + 发布包全树 + pins + runtimeEpoch），仅在单次 `perform()` 事务内复用昂贵的 `readFreshness` + `verifySemanticFreshness`；任何字节变化立即失效。');
  lines.push('- **1.3** `a-group.mjs`：`deployment.status === "ready"` 时跳过冗余 `POST /hard-checks` 并记录 `reused:true`。（`deepseek-executor.mjs` 的 `run_rdl_hard_checks` 去重**未实施**：该调用会重写项目级 `rdl-checks.json`，跳过会破坏部署期 `verifyRdlDeliveryFreshness` 的证据链，留待第 3 刀。）');
  lines.push('- **2.1** 删除 `2-4 batched turns` / `exactly once` 硬限轮数，改为按任务复杂度自行决定并在失败后复跑。');
  lines.push('- **2.2** 简报补 3 处盲区：`--input` 入参结构与扁平键规则、HTTP 带点键/`row` 键/`400` 校验形状、每个 command 的采纳 `input rules` 与 `denial notices`（含 1–100 / 1–1000 / 1–500 字数边界）；`MAX_BRIEF_BYTES` 放宽到 10,000。');
  lines.push('- **2.3** `seedApplicationScaffold` 引入所有权边界：`derived` 文件按新 Release 刷新（`refreshed`），`MODEL_AUTHORED_FILES` 永不覆盖并在 `priorModelFiles` 中提示增量修改。');
  lines.push('');

  const receiptFile = path.join(EVIDENCE_ROOT, 'receipt.md');
  fs.writeFileSync(receiptFile, lines.join('\n'));
  writeJson(path.join(EVIDENCE_ROOT, 'cut12-report.json'), {
    schema: 'tier0-cut1-cut2-report/1', runId, at: nowIso(),
    frozenSpecSha256: manifest?.frozenSpec?.sha256 ?? null,
    a2: a2 ? {status: a2.status, elapsedMs: a2.elapsedMs, totalTokens: a2.settledTokens} : null,
    deployment: deployMs === null ? null : {elapsedMs: deployMs},
    lastAttempt: last ? {attempt: last.attempt, turns: last.turns, toolCalls: last.toolCalls, classes: last.classes} : null,
    acceptance: acceptance ? {passedCount: acceptance.passedCount, total: acceptance.total} : null,
    runs, attempts, terminationFaults,
    offline: offline ? {ok: offline.ok, pass: offline.pass, tests: offline.tests} : null,
    npmTest: npmTest ? {exitCode: npmTest.exitCode, tests: npmTest.tests, pass: npmTest.pass, fail: npmTest.fail} : null,
    isolation: isolation ?? null,
  });
  return {receipt: receiptFile};
}
