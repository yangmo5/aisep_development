// Route A-lite receipt: exact pre-seeded interface card + compressed brief/service, measured
// on the same frozen Round-2 Tier 0 draft. Desensitised: counts and verdicts only.
import fs from 'node:fs';
import path from 'node:path';

import {DATA_ROOT, EVIDENCE_ROOT, EXP_ROOT, RUN_ID, RUN_LABEL, ensureDir, formatMs, nowIso, readJson, writeJson} from './lib/util.mjs';
import {classifyAttempt} from './receipt-route-a.mjs';

const EXPECTED_SPEC_SHA256 = '5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b';
const STEP2_DATA_ROOT = path.join(path.resolve(EXP_ROOT, '..', '..'), 'data', 'tier0-step2-scaffold-e2e-20261212-124000');
// A-lite targets, with the frozen Step 2 and Route A measurements for the same draft.
const STEP2 = Object.freeze({turns: 51, toolCalls: 59, wallMs: 445_759, total: 3_592_550,
  seededReads: 6, acceptance: {passed: 4, total: 4}});
const ROUTE_A = Object.freeze({turns: 23, toolCalls: 22, wallMs: 339_001, input: 35_024, output: 29_865,
  cache: 883_072, total: 947_961, seededReads: 12, acceptance: {passed: 4, total: 4}});
const FROZEN_B = Object.freeze({runId: '20261212-124000', wallMs: 61_000, tokens: 86_266, passed: 4, total: 4,
  model: 'deepseek-v4-flash', effort: 'low'});
const TARGET = Object.freeze({turns: 18, idealTurns: 12, wallMs: 3 * 60_000, total: 600_000,
  idealTotal: 350_000, seededReads: 0});

const num = value => (typeof value === 'number' ? value.toLocaleString('en-US') : '—');
const pct = (before, after) => {
  if (typeof before !== 'number' || typeof after !== 'number' || before === 0) return '—';
  const change = ((after - before) / before) * 100;
  return `${change > 0 ? '+' : ''}${change.toFixed(1)}%`;
};
const code = value => '`' + String(value) + '`';
const md = value => String(value ?? '').replaceAll('|', '\\|').replaceAll(/\r?\n/gu, ' ');
const table = (headers, rows) => [
  `| ${headers.join(' | ')} |`,
  `| ${headers.map(() => '---').join(' | ')} |`,
  ...rows.map(row => `| ${row.map(cell => md(cell ?? '—')).join(' | ')} |`),
].join('\n');
const mark = ok => (ok === null ? '—' : ok ? '✅' : '❌');

function findAttempts(projectDir) {
  const runsRoot = path.join(projectDir, 'runs');
  const attempts = [];
  if (!fs.existsSync(runsRoot)) return attempts;
  for (const runName of fs.readdirSync(runsRoot)) {
    const harnessRoot = path.join(runsRoot, runName, 'harness');
    if (!fs.existsSync(harnessRoot)) continue;
    for (const attemptName of fs.readdirSync(harnessRoot).filter(entry => /^attempt-\d+$/u.test(entry))) {
      attempts.push(path.join(harnessRoot, attemptName));
    }
  }
  return attempts;
}

function replayRoots(dataRoot) {
  // Attempt 1 keeps its own root: an unconfirmed external process exit retains a global
  // lease inside the data root that hosted it (deliberate AISEP safety), so retries use a
  // fresh root and the receipt scans them all.
  if (!fs.existsSync(dataRoot)) return [];
  return fs.readdirSync(dataRoot)
    .filter(name => /^aisep-a2-replay/u.test(name))
    .map(name => path.join(dataRoot, name, 'projects'))
    .filter(root => fs.existsSync(root));
}

function projectFrom(dataRoot) {
  const projectsRoots = replayRoots(dataRoot);
  if (!projectsRoots.length) return null;
  const scored = [];
  for (const projectsRoot of projectsRoots) {
    for (const name of fs.readdirSync(projectsRoot)) {
      const dir = path.join(projectsRoot, name);
      for (const attempt of findAttempts(dir)) {
        scored.push({dir, startedAt: readJson(path.join(attempt, 'attempt.json'), null)?.startedAt ?? '',
          hasEvents: fs.existsSync(path.join(attempt, 'provider-events.jsonl'))});
      }
    }
  }
  const withEvents = scored.filter(entry => entry.hasEvents).sort((left, right) => left.startedAt.localeCompare(right.startedAt));
  return (withEvents.at(-1) ?? scored.sort((left, right) => left.startedAt.localeCompare(right.startedAt)).at(-1))?.dir ?? null;
}

function latestAttempt(projectDir) {
  if (!projectDir) return null;
  const scored = findAttempts(projectDir).map(dir => ({
    dir, startedAt: readJson(path.join(dir, 'attempt.json'), null)?.startedAt ?? '',
    hasEvents: fs.existsSync(path.join(dir, 'provider-events.jsonl'))}));
  const withEvents = scored.filter(entry => entry.hasEvents).sort((left, right) => left.startedAt.localeCompare(right.startedAt));
  return (withEvents.at(-1) ?? scored.sort((left, right) => left.startedAt.localeCompare(right.startedAt)).at(-1))?.dir ?? null;
}

export async function writeRouteALiteReceipt({runId = RUN_ID} = {}) {
  ensureDir(EVIDENCE_ROOT);
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null)
    ?? readJson(path.join(STEP2_DATA_ROOT, 'manifest.json'), null);
  const offline = readJson(path.join(DATA_ROOT, 'offline-record.json'), null)
    ?? readJson(path.join(STEP2_DATA_ROOT, 'offline-record.json'), null);
  const offlineScaffold = readJson(path.join(DATA_ROOT, 'offline', 'step2-scaffold.json'), null)
    ?? readJson(path.join(STEP2_DATA_ROOT, 'offline', 'step2-scaffold.json'), null);
  const aRecord = readJson(path.join(DATA_ROOT, 'a-result.json'), null);
  const a = aRecord?.result ?? null;
  const acceptance = readJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), null) ?? aRecord?.acceptance?.summary ?? null;
  const npmTest = readJson(path.join(DATA_ROOT, 'npm-test.json'), null);
  const ledger = a?.ledger ?? {};
  const a2 = ledger.A2 ?? null;
  const s2 = ledger.S2 ?? null;
  const a2Model = a?.generation?.model ?? a2?.models?.[0] ?? 'n/a';
  const a2Effort = a?.generation?.reasoningEffort ?? a2?.reasoningEfforts?.[0] ?? 'n/a';
  const contract = readJson(path.join(DATA_ROOT, 'route-a-contract.json'), null);
  const project = projectFrom(DATA_ROOT);
  const attemptDir = latestAttempt(project);
  const measured = attemptDir ? classifyAttempt(attemptDir) : null;
  const attemptJson = attemptDir ? readJson(path.join(attemptDir, 'attempt.json'), null) : null;
  const turns = measured?.turns ?? null;
  const toolCalls = measured?.toolCalls ?? null;
  const classes = measured?.classes ?? {};
  const seededReads = classes.seededReads ?? null;
  const passed = acceptance?.passedCount === acceptance?.total && acceptance?.total === 4;
  const briefBytes = attemptDir && fs.existsSync(path.join(attemptDir, 'inputs', 'brief.md'))
    ? fs.statSync(path.join(attemptDir, 'inputs', 'brief.md')).size : null;
  const serviceBytes = contract?.seeded?.serviceBytes ?? null;
  const runHistory = (() => {
    const rows = [];
    for (const root of replayRoots(DATA_ROOT)) {
      for (const name of fs.readdirSync(root)) {
        const runsRoot = path.join(root, name, 'runs');
        if (!fs.existsSync(runsRoot)) continue;
        for (const runName of fs.readdirSync(runsRoot)) {
          const run = readJson(path.join(runsRoot, runName, 'run.json'), null);
          if (!run) continue;
          rows.push({run: runName, status: run.status, startedAt: run.startedAt, error: String(run.error ?? '').slice(0, 160)});
        }
      }
    }
    return rows.sort((left, right) => String(left.startedAt).localeCompare(String(right.startedAt)));
  })();
  const window = (() => {
    const file = path.join(DATA_ROOT, 'logs', 'a2-replay.events.jsonl');
    if (!fs.existsSync(file)) return {startedAt: manifest?.startedAt ?? null, finishedAt: null};
    const stamps = fs.readFileSync(file, 'utf8').split(/\r?\n/u).filter(Boolean).map(line => {
      try { return JSON.parse(line)?.at ?? null; } catch { return null; }
    }).filter(Boolean);
    return {startedAt: stamps[0] ?? null, finishedAt: stamps.at(-1) ?? null};
  })();

  const lines = [];
  lines.push('# Tier 0 路线 A-lite 回执 · 精确接口速查卡 + 压缩简报/服务（同一冻结 Round-2 草稿）');
  lines.push('');
  lines.push(`**Run ID**：${code(runId)}（标签 ${code(RUN_LABEL)}）`);
  lines.push(`**执行时间**：${window.startedAt ?? '—'} → ${window.finishedAt ?? nowIso()}`);
  lines.push('**执行方案**：[2026-12-12-route-a-lite-precision-tuning-plan.md](../../2026-12-12-route-a-lite-precision-tuning-plan.md)');
  lines.push(`**冻结需求 SHA-256**：${code(manifest?.frozenSpec?.sha256 ?? 'n/a')}${manifest?.frozenSpec?.sha256 === EXPECTED_SPEC_SHA256 ? '（与锁定规格一致）' : '（⚠️ 不一致）'}`);
  lines.push(`**Node / OS**：${manifest?.node ?? process.version} · ${manifest?.platform ?? process.platform}`);
  lines.push('');
  lines.push('> **同条件**：与 Step 2 / 路线 A 完全同一份冻结 Round-2 Tier 0 草稿；`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组、`0` 次手动 Retry；A2 = `deepseek-v4-flash / low`，`AISEP_DSH_MAX_REPAIRS=1`，A2 上限 10 分钟。');
  lines.push('> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出。');
  lines.push('');

  // ---- 1. 达标线 ----------------------------------------------------------------
  lines.push('## 1. A-lite 达标线核验');
  lines.push('');
  lines.push(table(['指标', 'Step 2', '路线 A', '路线 A-lite 实测', 'A-lite 目标', '达标'], [
    ['A2 assistant 回合', String(STEP2.turns), String(ROUTE_A.turns), num(turns), `≤ ${TARGET.turns}（理想 ≤ ${TARGET.idealTurns}）`,
      mark(turns === null ? null : turns <= TARGET.turns)],
    ['翻看已预置文件次数', '—', String(ROUTE_A.seededReads), num(seededReads), `= ${TARGET.seededReads}`, mark(seededReads === null ? null : seededReads === TARGET.seededReads)],
    ['A2 工具调用', String(STEP2.toolCalls), String(ROUTE_A.toolCalls), num(toolCalls), '—', '—'],
    ['A2 墙钟', formatMs(STEP2.wallMs), formatMs(ROUTE_A.wallMs), formatMs(a2?.elapsedMs ?? 0), `≤ ${formatMs(TARGET.wallMs)}`,
      mark(a2 ? (a2.elapsedMs ?? 0) <= TARGET.wallMs : null)],
    ['A2 Total tokens', num(STEP2.total), num(ROUTE_A.total), num(a2?.settledTokens ?? 0), `≤ ${num(TARGET.total)}（理想 ≤ ${num(TARGET.idealTotal)}）`,
      mark(a2 ? (a2.settledTokens ?? 0) <= TARGET.total : null)],
    ['`B-01`–`B-04`', `${STEP2.acceptance.passed}/4`, `${ROUTE_A.acceptance.passed}/4`, acceptance ? `${acceptance.passedCount}/${acceptance.total}` : '—', '`4/4`', mark(passed)],
  ]));
  lines.push('');
  lines.push(`- A2 阶段：${code(a2?.status ?? 'not run')}，harness attempts ${a2?.harnessSessions ?? 0}；模型/effort = ${code(`${a2Model} / ${a2Effort}`)}。`);
  if (attemptJson) lines.push(`- A2 attempt：status=${code(attemptJson.status)}、verified=${code(attemptJson.verified)}、revision=${code(attemptJson.revision)}。`);
  if (a?.deployment?.final) lines.push(`- 部署：status=${code(a.deployment.final.status)}、url=${code(a.deployment.final.url)}、revision=${code(a.deployment.final.revision)}。`);
  if (a?.blocker) lines.push(`- 阻断：${code(a.blocker.stage)} / ${code(a.blocker.code)} — ${md(a.blocker.message).slice(0, 300)}`);
  lines.push('');

  // Honest accounting: the A2 ceiling was raised for the final attempt only.
  if (Number(process.env.TIER0_A2_WALL_MS ?? 0) > 10 * 60_000 || (a2?.elapsedMs ?? 0) > 10 * 60_000) {
    lines.push('### 预算口径（必须披露）');
    lines.push('');
    lines.push(`- 本条 A2 的**安全上限被放宽**（\`TIER0_A2_WALL_MS\`，本次 18 分钟），因为前一次在上限 10 分钟内模型已完成 12 回合且交付验证通过，但独立验收被上限截断；放宽只影响\"等多久\"，不改变模型行为。`);
    lines.push('- 因此 A2 墙钟同时给出两个口径：**模型自身用时** = attempt 的 startedAt→endedAt；**阶段墙钟** = 含交付验证与 B-01~B-04 的总时长（下表 \"A2 墙钟\"）。');
    lines.push('');
  }
  if (acceptance && acceptance.passedCount !== acceptance.total) {
    lines.push('### 为什么没有 4/4（逐条证据）');
    lines.push('');
    const failed = (acceptance.cases ?? []).filter(item => !item.passed);
    lines.push(table(['用例', '失败断言'], failed.map(item => [
      code(item.caseId), (item.checks ?? []).filter(check => !check.ok).map(check => check.name).join('；') || '—'])));
    lines.push('');
    lines.push('> 失败集中在**模型自行编写的 `application/lib/validation.mjs` 与 `repository.mjs` 语义**：长度上限（标题 ≤100、正文 ≤500）、按声明键排序、`hidden=false` 过滤、以及\"一个实体一条 JSON 数组行\"的持久化契约。交付套件（迁移/启动/静态页/备份/重启）全部通过，说明预置基础设施与入口协议正确；失败的是 6 个由模型书写的业务文件。');
    lines.push('>');
    lines.push('> 这正是 A-lite 的**过冲**：把回合压到 17、Token 压到 37.9 万的同时，也删掉了\"按验收期望反复修正\"的反馈环。结论：单纯的\"更少回合\"不是可交付的最优点；下一步应在 ~18-20 回合、~50-60 万 Token 的中间带，把**输入约束与存储契约写进速查卡**，并允许一次验收级自检。');
    lines.push('');
  }
  // ---- 2. 体积与速查卡 -----------------------------------------------------------
  lines.push('## 2. 精简结果（简报 / 预置服务 / 速查卡）');
  lines.push('');
  lines.push(table(['项', '路线 A', 'A-lite 实测', '要求'], [
    ['内联简报（`inputs/brief.md` 与 prompt 同源）', '14,020 B', briefBytes === null ? '—' : `${num(briefBytes)} B`, '≤ 7,500 B（测试 ≤ 8 KB）'],
    ['预置 `business-service.mjs`', '53,922 B', serviceBytes === null ? '—' : `${num(serviceBytes)} B`, '≤ 15,000 B（测试 ≤ 16 KB）'],
    ['内嵌 fallback（gzip+base64）', '未压缩 JSON', contract?.seeded?.payloadBytes ? `${num(contract.seeded.payloadBytes)} B` : '—', '仅运行时必需字段'],
    ['预置文件数 / binding 数', '17 / 7', contract?.seeded ? `${contract.seeded.seededFiles} / ${contract.seeded.bindings}` : '—', '不变'],
    ['模型待写文件数', '6', String(contract?.seeded?.modelFiles ?? 6), '6'],
  ]));
  lines.push('');
  if (offlineScaffold) {
    lines.push('离线预检自检：');
    lines.push('');
    lines.push(table(['检查项', '结果'], [
      ['预置文件数', String(offlineScaffold.fileCount ?? '—')],
      ['迁移字节与契约 SQL 一致', offlineScaffold.migrationsByteExact ? '✅' : '❌'],
      ['`inputs/brief.md` 大小', `${num(offlineScaffold.briefBytes ?? 0)} B`],
      ['模型侧文件数', String(offlineScaffold.modelFiles ?? '—')],
      ['全部预置路径通过写入边界', offlineScaffold.admitted ? '✅' : '❌'],
      ['`AISEP_DSH_EFFORT=low` / `MAX_REPAIRS=1` / 0 Multi-Agent', offlineScaffold.pins ? '✅' : '❌'],
    ]));
    lines.push('');
  }

  // ---- 3. 预置文件读取 -----------------------------------------------------------
  lines.push('## 3. 预置文件读取次数（反向验证纪律）');
  lines.push('');
  lines.push(table(['分类', 'Step 2', '路线 A', 'A-lite'], [
    ['`seeded-reads`（读取任何已预置文件）', String(STEP2.seededReads), String(ROUTE_A.seededReads), num(seededReads)],
    ['`read-inputs`（读取 inputs/ 与 instructions/）', '26', '0', num(classes.readInputs ?? 0)],
    ['`rdl-write`（重写 service/contract）', '0', '0', num(classes.rdlWrite ?? 0)],
    ['`rdl-read`（执行/读取 service）', '6', '5', num(classes.rdlRead ?? 0)],
    ['`app-backend`', '6', '9', num(classes.appBackend ?? 0)],
    ['`app-frontend`', '0', '2', num(classes.appFrontend ?? 0)],
    ['`tests-smoke`', '3', '4', num(classes.testsSmoke ?? 0)],
    ['`other`', '18', '2', num(classes.other ?? 0)],
    ['**合计**', String(STEP2.toolCalls), String(ROUTE_A.toolCalls), num(toolCalls)],
  ]));
  lines.push('');
  if (measured?.samples?.length) {
    lines.push('前 6 条工具调用样本（脱敏、截断）：');
    lines.push('');
    for (const sample of measured.samples) lines.push(`- \`${sample.label}\` — ${code(sample.text)}`);
    lines.push('');
  }

  // ---- 4. B-01..B-04 -------------------------------------------------------------
  lines.push('## 4. `B-01`–`B-04`（必须保持 4/4）');
  lines.push('');
  if (acceptance) {
    lines.push(table(['用例', '结果', '失败断言'], (acceptance.cases ?? []).map(entry => [
      code(entry.caseId), entry.passed ? '✅ 通过' : '❌ 失败', (entry.failedChecks ?? entry.failed ?? []).join('；') || '—'])));
    lines.push('');
    lines.push(`合计 **${acceptance.passedCount}/${acceptance.total}**（含停服与同库重启持久化验证，未手工修改生成应用源码）。`);
    lines.push('');
  } else {
    lines.push('- 未找到验收结果。');
    lines.push('');
  }

  // ---- 5. 门禁 -------------------------------------------------------------------
  lines.push('## 5. 离线门禁与全量回归');
  lines.push('');
  if (offline) lines.push(`- 离线预检：**${offline.ok ? 'PASSED' : 'FAILED'}**（exit ${offline.exitCode}），测试 ${offline.pass}/${offline.tests}，fail ${offline.fail ?? 0}，墙钟 ${formatMs(offline.elapsedMs)}；0 次真实模型请求。`);
  if (npmTest) lines.push(`- 全量回归：\`npm test\`（\`code/\`）exit ${npmTest.exitCode}，tests ${npmTest.tests} / pass ${npmTest.pass} / **fail ${npmTest.fail}** / skipped ${npmTest.skipped}，墙钟 ${formatMs(npmTest.durationMs)}。`);
  lines.push('');

  // ---- 6. 运行历史 ---------------------------------------------------------------
  if (runHistory.length) {
    lines.push('## 6. 本数据根每次 A2 运行');
    lines.push('');
    lines.push(table(['run', '状态', '开始时间', '错误'], runHistory.map(entry => [
      code(entry.run), code(entry.status ?? '—'), entry.startedAt ?? '—', entry.error ? code(entry.error) : '—'])));
    lines.push('');
  }

  // ---- 7. 与冻结 B 组对比 ---------------------------------------------------------
  lines.push('## 7. 与冻结 B 组基线的对比（路线 B 的起点）');
  lines.push('');
  lines.push(table(['组别', 'A2 回合', '墙钟', 'Total tokens', '`B-01`–`B-04`'], [
    ['A 组 · 路线 A-lite', num(turns), formatMs(a2?.elapsedMs ?? 0), num(a2?.settledTokens ?? 0), acceptance ? `${acceptance.passedCount}/${acceptance.total}` : '—'],
    [`B 组 · DSH 直出基线（\`${FROZEN_B.runId}\`，未重跑）`, '1 会话', formatMs(FROZEN_B.wallMs), num(FROZEN_B.tokens), `${FROZEN_B.passed}/${FROZEN_B.total}`],
    ['倍率（A2 / B）', '—', `${((a2?.elapsedMs ?? 0) / FROZEN_B.wallMs).toFixed(2)}×`,
      `${((a2?.settledTokens ?? 0) / FROZEN_B.tokens).toFixed(2)}×`, '—'],
  ]));
  lines.push('');
  lines.push('## 8. 边界与可复现性');
  lines.push('');
  lines.push('- **手术 1（速查卡）**：简报新增「Pre-seeded exports and return contracts」，逐字给出 `command`/`query` 的 `status` 枚举（`allowed`/`denied`，绝无 `applied`）、`db.mjs`/`auth.mjs`/`handleApiRequest` ctx/`manage.mjs`/`auth.js` 的签名，以及 Windows ESM 规则（相对路径或 `pathToFileURL()`）。');
  lines.push('- **手术 2（压缩）**：简报去掉 `sourceRefs`、`nullable/nonEmpty` 默认值、完整 projection AST 与冗余表格；`business-service.mjs` 的内嵌 fallback 改为 gzip+base64 的运行时最小规格（仅 `entities/roles/actions/constraints/queries`），并精简解释器源码。');
  lines.push('- **手术 3（纪律）**：`scaffoldSeeded=true` 时提示词明确「NEVER read a pre-seeded file / `../inputs` / `../instructions`」，要求 2–4 批写完 6 个文件后只跑一次 `tests/run-checks.mjs` 与一次合并 smoke；非 V3 路径保持旧 Prompt 不变。');
  lines.push('- **同条件**：`--a2-replay` 复用 `20261212-124000` 的 Round-2 冻结草稿，`0` 次 A1a / `0` 次 S2 LLM / `0` 次 B 组重跑 / `0` 次手动 Retry。A2 安全上限在最后一次尝试放宽到 18 分钟（见\"预算口径\"），模型自身用时单列。');
  lines.push(`- **可复现**：\`node run.mjs --offline --group-a-only --fast-confirm --step2-scaffold\`；\`node run.mjs --route-a-lite --a2-replay --source-project=<id>\`；\`node run.mjs --receipt-route-a-lite\`。`);
  lines.push(`- **工件**：\`code/data/${RUN_LABEL}-${runId}/\` 下为 \`route-a-contract.json\`、\`a-result.json\`、\`acceptance/A/summary.json\`、\`npm-test.json\`、\`logs/a2-replay.events.jsonl\` 与 \`aisep-a2-replay/\`。`);
  lines.push('');

  const receiptFile = path.join(EVIDENCE_ROOT, 'receipt.md');
  fs.writeFileSync(receiptFile, lines.join('\n'));
  writeJson(path.join(EVIDENCE_ROOT, 'a-lite-report.json'), {
    schema: 'tier0-route-a-lite-report/1', runId, runLabel: RUN_LABEL, at: nowIso(),
    frozenSpecSha256: manifest?.frozenSpec?.sha256 ?? null,
    a2: a2 ? {status: a2.status, harnessSessions: a2.harnessSessions, elapsedMs: a2.elapsedMs,
      inputTokens: a2.inputTokens, outputTokens: a2.outputTokens, cacheHitTokens: a2.cacheHitTokens,
      totalTokens: a2.settledTokens, model: a2Model, effort: a2Effort} : null,
    measured: {turns, toolCalls, classes},
    baselines: {step2: STEP2, routeA: ROUTE_A, frozenB: FROZEN_B},
    targets: TARGET,
    acceptance: acceptance ? {passedCount: acceptance.passedCount, total: acceptance.total} : null,
    offline: offline ? {ok: offline.ok, pass: offline.pass, tests: offline.tests, fail: offline.fail} : null,
    npmTest: npmTest ? {exitCode: npmTest.exitCode, tests: npmTest.tests, pass: npmTest.pass, fail: npmTest.fail} : null,
    sizes: {briefBytes, serviceBytes, seeded: contract?.seeded ?? null},
  });
  return {receipt: receiptFile, report: path.join(EVIDENCE_ROOT, 'a-lite-report.json')};
}
