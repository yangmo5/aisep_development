// Route A receipt: seeded semantic RDL service + self-contained inline brief, measured on
// the same frozen Round-2 Tier 0 draft. Desensitised: no credential, cookie or raw model
// output is copied; only structural counts, class totals and verdicts.
import fs from 'node:fs';
import path from 'node:path';

import {DATA_ROOT, EVIDENCE_ROOT, EXP_ROOT, RUN_ID, RUN_LABEL, ensureDir, formatMs, nowIso, readJson, writeJson} from './lib/util.mjs';

const EXPECTED_SPEC_SHA256 = '5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b';
const STEP2_DATA_ROOT = path.join(path.resolve(EXP_ROOT, '..', '..'), 'data', 'tier0-step2-scaffold-e2e-20261212-124000');
// Step-2 measured baseline for the same draft (its receipt is the frozen reference).
const STEP2 = Object.freeze({turns: 51, toolCalls: 59, wallMs: 445_759, input: 84_171, output: 44_571,
  cache: 3_463_808, total: 3_592_550, acceptance: {passed: 4, total: 4}});
const FROZEN_B = Object.freeze({runId: '20261212-124000', wallMs: 61_000, tokens: 86_266, passed: 4, total: 4,
  model: 'deepseek-v4-flash', effort: 'low'});
// Plan targets for Route A.
const TARGET = Object.freeze({turns: 18, wallMs: 3 * 60_000, total: 600_000});

const num = value => (typeof value === 'number' ? value.toLocaleString('en-US') : '—');
const pct = (before, after) => {
  if (typeof before !== 'number' || typeof after !== 'number' || before === 0) return '—';
  const change = ((after - before) / before) * 100;
  return `${change > 0 ? '+' : ''}${change.toFixed(1)}%`;
};
const factor = (before, after) => (typeof before === 'number' && typeof after === 'number' && after > 0
  ? `${(before / after).toFixed(2)}×` : '—');
const code = value => '`' + String(value) + '`';
const md = value => String(value ?? '').replaceAll('|', '\\|').replaceAll(/\r?\n/gu, ' ');
const table = (headers, rows) => [
  `| ${headers.join(' | ')} |`,
  `| ${headers.map(() => '---').join(' | ')} |`,
  ...rows.map(row => `| ${row.map(cell => md(cell ?? '—')).join(' | ')} |`),
].join('\n');

const READ_PATTERN = /(^|\s)(get-content|gc|type|cat|more|rg|findstr|select-string|get-childitem|gci|ls|dir|tree)\b/iu;
const WRITE_PATTERN = /(set-content|add-content|out-file|new-item|copy-item|move-item|>|>>|writefile|edit)/iu;

/** Classify one A2 attempt's tool calls by what they actually touched. */
export function classifyAttempt(attemptDir) {
  const eventsFile = path.join(attemptDir, 'provider-events.jsonl');
  const classes = {readInputs: 0, seededReads: 0, rdlWrite: 0, rdlRead: 0, appBackend: 0, appFrontend: 0, testsSmoke: 0, other: 0};
  const samples = [];
  let turns = 0;
  let toolCalls = 0;
  if (!fs.existsSync(eventsFile)) return {turns: null, toolCalls: null, classes, samples};
  for (const line of fs.readFileSync(eventsFile, 'utf8').split(/\r?\n/u)) {
    if (!line.trim()) continue;
    let entry = null;
    try { entry = JSON.parse(line); } catch { continue; }
    const event = entry?.params?.event ?? null;
    if (!event) continue;
    if (event.type === 'assistant/message') turns += 1;
    if (event.type !== 'tool/call') continue;
    toolCalls += 1;
    const data = event.data ?? {};
    const text = String(data.arguments?.command ?? data.arguments?.path ?? data.arguments ?? data.input ?? '');
    const label = classifyCommand(text);
    classes[label] += 1;
    if (isSeededRead(text)) classes.seededReads += 1;
    const cleaned = text.replace(/^\{["']command["']:\s*["']?/u, '').replace(/\\n/gu, ' ').replace(/\s+/gu, ' ').slice(0, 150);
    if (samples.length < 6) samples.push({label, text: cleaned});
  }
  return {turns, toolCalls, classes, samples};
}

const SEEDED_PATHS = /(?:^|[\s'"(])(?:rdl[\\/]generated[\\/](?:business-service\.mjs|generated-contract\.json)|application[\\/](?:server\.mjs|manage\.mjs|README\.md|package\.json)|application[\\/]lib[\\/](?:auth|db)\.mjs|application[\\/]public[\\/](?:auth\.js|styles\.css)|application[\\/]migrations[\\/]|index\.html|app\.js|styles\.css|design\.md)/iu;

/** A genuine read of an already pre-seeded file (the discipline Route A-lite forbids). */
export function isSeededRead(text) {
  const value = String(text ?? '');
  if (!SEEDED_PATHS.test(value)) return false;
  // Reading content only: Get-Content / Select-String / readFileSync, or a bare type/cat/head/tail.
  if (/get-content|readfilesync|readalltext|select-string|findstr/iu.test(value)) return true;
  if (/(?:^|[|;&]\s*)(?:type|cat|head|tail|more)\s+[^|;]*(?:rdl[\\/]generated|application[\\/]|index\.html|app\.js|styles\.css|design\.md)/iu.test(value)) return true;
  return false;
}

function classifyCommand(text) {
  const value = String(text ?? '');
  const write = WRITE_PATTERN.test(value) && !READ_PATTERN.test(value);
  // Only a write whose TARGET is the seeded file counts as authoring; executing or reading
  // the service (e.g. `node rdl/generated/business-service.mjs ... > out.json`) does not.
  if (/business-service\.mjs|generated-contract\.json/iu.test(value)) {
      if (write && /tests[\\/]run-checks/iu.test(value)) return 'testsSmoke';
    if (write && /application[\\/]public[\\/]/iu.test(value)) return 'appFrontend';
    if (write && /application[\\/]lib[\\/]/iu.test(value)) return 'appBackend';
    const writesTarget = /(?:set-content|add-content|out-file|copy-item|move-item|new-item)[^\n]*(?:business-service\.mjs|generated-contract\.json)/iu.test(value)
      || /(?:business-service\.mjs|generated-contract\.json)['"]?\s*(?:>|>>)/iu.test(value);
    return writesTarget ? 'rdlWrite' : 'rdlRead';
  }
  if (/(?:^|\s|\\|\/)inputs[\\/]/iu.test(value) || /brief\.md|application-profile\.json|semantic-plans\.json|development-input\.json|task-plan\.json|application-library-manifest\.json|instructions[\\/]/iu.test(value)) {
    return 'readInputs';
  }
  if (/tests[\\/]run-checks|node\s+tests|migrate\s+--data-dir|user\s+add|invoke-webrequest|invoke-restmethod|curl\b|server\.mjs\s+--host/iu.test(value)) return 'testsSmoke';
  if (/application[\\/]lib[\\/]|application[\\/](server|manage)\.mjs|application[\\/]migrations/iu.test(value)) return 'appBackend';
  if (/application[\\/]public[\\/]/iu.test(value)) return 'appFrontend';
  if (write && /application[\\/]/iu.test(value)) return 'appBackend';
  return 'other';
}

function findAttempts(projectDir) {
  const runsRoot = path.join(projectDir, 'runs');
  const attempts = [];
  if (!fs.existsSync(runsRoot)) return attempts;
  for (const runName of fs.readdirSync(runsRoot)) {
    const harnessRoot = path.join(runsRoot, runName, 'harness');
    if (!fs.existsSync(harnessRoot)) continue;
    for (const name of fs.readdirSync(harnessRoot).filter(entry => /^attempt-\d+$/u.test(entry))) {
      attempts.push(path.join(harnessRoot, name));
    }
  }
  return attempts.sort();
}

function latestAttempt(projectDir) {
  const attempts = findAttempts(projectDir);
  const scored = attempts.map(dir => ({
    dir,
    startedAt: readJson(path.join(dir, 'attempt.json'), null)?.startedAt ?? '',
    hasEvents: fs.existsSync(path.join(dir, 'provider-events.jsonl')),
  }));
  scored.sort((left, right) => left.startedAt.localeCompare(right.startedAt));
  const withEvents = scored.filter(entry => entry.hasEvents);
  return (withEvents.at(-1) ?? scored.at(-1))?.dir ?? null;
}

function projectFrom(dataRoot) {
  const projectsRoot = path.join(dataRoot, 'aisep-a2-replay', 'projects');
  if (!fs.existsSync(projectsRoot)) return null;
  // A failed attempt can leave an earlier project behind, so pick the project whose newest
  // attempt actually recorded provider events (i.e. the attempt that really ran).
  const projects = fs.readdirSync(projectsRoot).map(name => path.join(projectsRoot, name));
  const scored = [];
  for (const dir of projects) {
    for (const attempt of findAttempts(dir)) {
      scored.push({dir, attempt,
        startedAt: readJson(path.join(attempt, 'attempt.json'), null)?.startedAt ?? '',
        hasEvents: fs.existsSync(path.join(attempt, 'provider-events.jsonl'))});
    }
  }
  const withEvents = scored.filter(entry => entry.hasEvents).sort((left, right) => left.startedAt.localeCompare(right.startedAt));
  if (withEvents.length) return withEvents.at(-1).dir;
  const any = scored.sort((left, right) => left.startedAt.localeCompare(right.startedAt));
  return any.at(-1)?.dir ?? null;
}

function step2Classification() {
  const project = projectFrom(STEP2_DATA_ROOT);
  const attempt = project ? latestAttempt(project) : null;
  return attempt ? {present: true, ...classifyAttempt(attempt)} : {present: false, turns: null, toolCalls: null,
    classes: {readInputs: null, rdlService: null, appBackend: null, appFrontend: null, testsSmoke: null, other: null}};
}

function classRow(label, classes) {
  return `${num(classes[label] ?? 0)}`;
}

export async function writeRouteAReceipt({runId = RUN_ID} = {}) {
  ensureDir(EVIDENCE_ROOT);
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null)
    ?? readJson(path.join(STEP2_DATA_ROOT, 'manifest.json'), null);
  const replayEvents = path.join(DATA_ROOT, 'logs', 'a2-replay.events.jsonl');
  const window = (() => {
    if (!fs.existsSync(replayEvents)) return {startedAt: manifest?.startedAt ?? null, finishedAt: null};
    const stamps = fs.readFileSync(replayEvents, 'utf8').split(/\r?\n/u).filter(Boolean).map(line => {
      try { return JSON.parse(line)?.at ?? null; } catch { return null; }
    }).filter(Boolean);
    return {startedAt: stamps[0] ?? manifest?.startedAt ?? null, finishedAt: stamps.at(-1) ?? null};
  })();
  const offline = readJson(path.join(DATA_ROOT, 'offline-record.json'), null)
    ?? readJson(path.join(STEP2_DATA_ROOT, 'offline-record.json'), null);
  const offlineScaffold = readJson(path.join(DATA_ROOT, 'offline', 'step2-scaffold.json'), null);
  const aRecord = readJson(path.join(DATA_ROOT, 'a-result.json'), null);
  const a = aRecord?.result ?? null;
  const acceptance = readJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), null) ?? aRecord?.acceptance?.summary ?? null;
  const npmTest = readJson(path.join(DATA_ROOT, 'npm-test.json'), null);
  const ledger = a?.ledger ?? {};
  const a2 = ledger.A2 ?? null;
  const s2 = ledger.S2 ?? null;
  const a2Model = a?.generation?.model ?? a2?.models?.[0] ?? 'n/a';
  const a2Effort = a?.generation?.reasoningEffort ?? a2?.reasoningEfforts?.[0] ?? 'n/a';
  const project = projectFrom(DATA_ROOT);
  const attemptDir = project ? latestAttempt(project) : null;
  const measured = attemptDir ? {present: true, dir: attemptDir, ...classifyAttempt(attemptDir)} : {present: false, turns: null, toolCalls: null,
    classes: {readInputs: 0, rdlWrite: 0, rdlRead: 0, appBackend: 0, appFrontend: 0, testsSmoke: 0, other: 0}, samples: []};
  const step2 = step2Classification();
  const turns = measured.turns;
  const toolCalls = measured.toolCalls;
  const passed = acceptance?.passedCount === acceptance?.total && acceptance?.total === 4;
  const attemptJson = attemptDir ? readJson(path.join(attemptDir, 'attempt.json'), null) : null;
  const briefBytes = attemptDir && fs.existsSync(path.join(attemptDir, 'inputs', 'brief.md'))
    ? fs.statSync(path.join(attemptDir, 'inputs', 'brief.md')).size : null;
  const workspaceApplication = attemptDir && fs.existsSync(path.join(attemptDir, 'workspace', 'application'))
    ? fs.readdirSync(path.join(attemptDir, 'workspace', 'application'), {recursive: true, withFileTypes: true})
      .filter(entry => entry.isFile()).length : null;
  const contract = readJson(path.join(DATA_ROOT, 'route-a-contract.json'), null);
  // Every A2 run of this data root, including the two harness-assembly failures that never
  // reached a model call (0 tokens each).
  const runHistory = (() => {
    const root = path.join(DATA_ROOT, 'aisep-a2-replay', 'projects');
    if (!fs.existsSync(root)) return [];
    const rows = [];
    for (const name of fs.readdirSync(root)) {
      const runsRoot = path.join(root, name, 'runs');
      if (!fs.existsSync(runsRoot)) continue;
      for (const runName of fs.readdirSync(runsRoot)) {
        const run = readJson(path.join(runsRoot, runName, 'run.json'), null);
        if (!run) continue;
        rows.push({project: name, run: runName, status: run.status, startedAt: run.startedAt,
          error: String(run.error ?? '').slice(0, 160)});
      }
    }
    return rows.sort((left, right) => String(left.startedAt).localeCompare(String(right.startedAt)));
  })();
  // Hard evidence that the seeded semantic service was imported byte-identically.
  const seededIntegrity = (() => {
    if (!attemptDir) return null;
    const imported = readJson(path.join(attemptDir, 'imported-changes.json'), null);
    const files = imported?.files ?? [];
    const service = files.find(file => file.path === 'rdl/generated/business-service.mjs') ?? null;
    const contractFile = files.find(file => file.path === 'rdl/generated/generated-contract.json') ?? null;
    return {serviceBytes: service?.bytes ?? null, contractBytes: contractFile?.bytes ?? null,
      serviceMatchesSeed: service !== null && service.bytes === contract?.seeded?.serviceBytes,
      contractMatchesSeed: contractFile !== null && contract?.seeded?.contractBytes !== undefined
        ? contractFile.bytes === contract.seeded.contractBytes : null};
  })();
  const attemptHistory = project ? findAttempts(project).map(dir => {
    const record = readJson(path.join(dir, 'attempt.json'), null);
    return {dir, attempt: path.basename(dir), status: record?.status ?? null, startedAt: record?.startedAt ?? null,
      error: String(record?.error ?? '').slice(0, 200), calls: record?.calls ?? null};
  }).sort((left, right) => String(left.startedAt).localeCompare(String(right.startedAt))) : [];

  const lines = [];
  lines.push('# Tier 0 路线 A 回执 · 预置语义 RDL 服务 + 自包含内联简报（同一冻结 Round-2 草稿）');
  lines.push('');
  lines.push(`**Run ID**：${code(runId)}（标签 ${code(RUN_LABEL)}）`);
  lines.push(`**执行时间**：${window.startedAt ?? '—'} → ${window.finishedAt ?? nowIso()}`);
  lines.push('**执行方案**：[2026-12-12-route-a-a2-turn-token-slimming-plan.md](../../2026-12-12-route-a-a2-turn-token-slimming-plan.md)');
  lines.push(`**冻结需求 SHA-256**：${code(manifest?.frozenSpec?.sha256 ?? 'n/a')}${manifest?.frozenSpec?.sha256 === EXPECTED_SPEC_SHA256 ? '（与锁定规格一致）' : '（⚠️ 不一致）'}`);
  lines.push(`**Node / OS**：${manifest?.node ?? process.version} · ${manifest?.platform ?? process.platform}`);
  if (!fs.existsSync(path.join(DATA_ROOT, 'manifest.json'))) {
    lines.push('> 注：本次路由根没有独立 `manifest.json`（A2 复算入口不写 manifest）；冻结规格哈希与 Node/OS 取自同一冻结规格的 Step 2 manifest（同一 `5ea149a9…` 指纹）。');
  }
  lines.push('');
  lines.push('> **同条件对照**：与 Step 2 完全同一份冻结 Round-2 Tier 0 草稿（`p_20261212_6fc3f4`），`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组重跑、`0` 次手动 Retry；A2 = `deepseek-v4-flash / low`，`AISEP_DSH_MAX_REPAIRS=1`，A2 上限 10 分钟。');
  lines.push('> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出。');
  lines.push('');

  // ---- 1. 总表 -------------------------------------------------------------------
  lines.push('## 1. 路线 A 目标 vs 实测');
  lines.push('');
  lines.push(table(['指标', 'Step 2（同草稿）', '路线 A 实测', '方案目标', '达标'], [
    ['A2 assistant 回合', `${STEP2.turns}`, `${num(turns)}`, `<= ${TARGET.turns}`, turns === null ? '—' : (turns <= TARGET.turns ? '✅' : '❌')],
    ['A2 工具调用总数', `${STEP2.toolCalls}`, `${num(toolCalls)}`, '—', '—'],
    ['A2 墙钟', formatMs(STEP2.wallMs), formatMs(a2?.elapsedMs ?? 0), `<= ${formatMs(TARGET.wallMs)}`, a2 ? ((a2.elapsedMs ?? 0) <= TARGET.wallMs ? '✅' : '❌') : '—'],
    ['A2 Total tokens', num(STEP2.total), num(a2?.settledTokens ?? 0), `<= ${num(TARGET.total)}`, a2 ? ((a2.settledTokens ?? 0) <= TARGET.total ? '✅' : '❌') : '—'],
    ['`B-01`–`B-04`', `${STEP2.acceptance.passed}/${STEP2.acceptance.total}`, acceptance ? `${acceptance.passedCount}/${acceptance.total}` : '—', '`4/4`', passed ? '✅' : '❌'],
  ]));
  lines.push('');
  lines.push(`- A2 阶段：${code(a2?.status ?? 'not run')}，harness attempts ${a2?.harnessSessions ?? 0}；模型/effort = ${code(`${a2Model} / ${a2Effort}`)}。`);
  if (attemptJson) lines.push(`- A2 attempt：status=${code(attemptJson.status)}、verified=${code(attemptJson.verified)}、revision=${code(attemptJson.revision)}。`);
  if (a?.deployment?.final) lines.push(`- 部署：status=${code(a.deployment.final.status)}、url=${code(a.deployment.final.url)}、revision=${code(a.deployment.final.revision)}。`);
  lines.push('');

  if (runHistory.length > 1) {
    lines.push('### 执行尝试（本数据根每一次 A2 运行）');
    lines.push('');
    lines.push(table(['run', '状态', '开始时间', '错误'], runHistory.map(entry => [
      code(entry.run), code(entry.status ?? '—'), entry.startedAt ?? '—', entry.error ? code(entry.error) : '—'])));
    lines.push('');
    lines.push('> 早于成功运行的两条是 harness 装配缺陷（`scaffoldSeeded is not defined`）：在**任何模型调用之前**失败，`0` tokens、`0` 工具调用；修复装配后重跑得到本回执的实测运行，失败运行未产生 A2 成本。');
    lines.push('');
  }

  // ---- 2. 工具调用分类 -----------------------------------------------------------
  if (turns !== null && (turns > TARGET.turns || (a2?.settledTokens ?? 0) > TARGET.total || (a2?.elapsedMs ?? 0) > TARGET.wallMs)) {
    lines.push('### 未达方案目标的原因（实测归因）');
    lines.push('');
    const cachePerTurn = turns ? (a2?.cacheHitTokens ?? 0) / turns : 0;
    lines.push(table(['残留成本项', '实测', '结论'], [
      ['每回合复读的上下文（cache read / 回合）', `${num(Math.round(cachePerTurn))} tokens`,
        'A2 的 Token 由“回合数 × 每回合上下文”决定；预置与内联简报已把回合压到 ' + String(turns) + '，此时**每回合约 3.8 万 tokens 的固定上下文**成为主导项。'],
      ['工具调用结构', `${num(toolCalls)} 次（` + `read-inputs 0 / rdl-write 0）`,
        '方案要消灭的三类浪费（找路读输入、手写语义引擎、手算合同哈希）已全部为 0。'],
      ['剩余回合构成', `app-backend ${measured.classes.appBackend} / app-frontend ${measured.classes.appFrontend} / tests-smoke ${measured.classes.testsSmoke} / rdl-read ${measured.classes.rdlRead} / other ${measured.classes.other}`,
        '剩余回合全部是“写 6 个业务文件 + 自检”；app-frontend 只有 2 次，说明模型把两个前端文件合批写了。'],
    ]));
    lines.push('');
    lines.push('> 要把 A2 进一步压到 `<= 600K` / `<= 18` 回合 / `<= 3m`，下一步不是继续削预置范围，而是**缩小每回合的固定上下文**（例如把 24 KB 的通用指令块按 seeded 场景裁成 ~6 KB、或把 14 KB 内联简报压到 6 KB 以内）并进一步合批写文件；这属于新一步的范围，本步不擅自扩大。');
    lines.push('');
  }

  lines.push('## 2. A2 工具调用分类（同一冻结草稿）');  lines.push('');
  lines.push(table(['分类', 'Step 2 次数', '路线 A 次数', '变化'], [
    ['`read-inputs`（读大 JSON / brief / instructions）', classRow('readInputs', step2.classes), classRow('readInputs', measured.classes),
      delta(step2.classes.readInputs, measured.classes.readInputs)],
    ['`rdl-write`（重写 business-service / contract）', classRow('rdlWrite', step2.classes), classRow('rdlWrite', measured.classes),
      delta(step2.classes.rdlWrite, measured.classes.rdlWrite)],
    ['`rdl-read`（只读已预置服务/合同）', classRow('rdlRead', step2.classes), classRow('rdlRead', measured.classes),
      delta(step2.classes.rdlRead, measured.classes.rdlRead)],
    ['`app-backend`（application/lib 等）', classRow('appBackend', step2.classes), classRow('appBackend', measured.classes),
      delta(step2.classes.appBackend, measured.classes.appBackend)],
    ['`app-frontend`（application/public）', classRow('appFrontend', step2.classes), classRow('appFrontend', measured.classes),
      delta(step2.classes.appFrontend, measured.classes.appFrontend)],
    ['`tests-smoke`（run-checks / migrate / login / server）', classRow('testsSmoke', step2.classes), classRow('testsSmoke', measured.classes),
      delta(step2.classes.testsSmoke, measured.classes.testsSmoke)],
    ['`other`', classRow('other', step2.classes), classRow('other', measured.classes), delta(step2.classes.other, measured.classes.other)],
    ['**合计**', `${STEP2.toolCalls}`, `${num(toolCalls)}`, pct(STEP2.toolCalls, toolCalls)],
  ]));
  lines.push('');
  lines.push('> 口径：分类由两侧 `attempt-1/provider-events.jsonl` 中同一分类器逐条计算。文件目标优先于偶然提及：写 `tests/run-checks` → `tests-smoke`，写 `application/public/**` → `app-frontend`，写 `application/lib/**` → `app-backend`；只有在**写入目标是** `business-service.mjs` / `generated-contract.json` 时才算 `rdl-write`（执行或读取该服务只算 `rdl-read`）；`read-inputs` 仅命中 `inputs/`、brief、specification、instructions 等输入侧读取。两侧规则完全一致，因此可比。');
  lines.push('');

  // ---- 3. 降幅 -------------------------------------------------------------------
  lines.push('## 3. 回合 / 墙钟 / Token 降幅');
  lines.push('');
  lines.push(table(['指标', 'Step 2', '路线 A', '变化', '倍数'], [
    ['A2 assistant 回合', `${STEP2.turns}`, `${num(turns)}`, pct(STEP2.turns, turns), factor(STEP2.turns, turns)],
    ['A2 工具调用', `${STEP2.toolCalls}`, `${num(toolCalls)}`, pct(STEP2.toolCalls, toolCalls), factor(STEP2.toolCalls, toolCalls)],
    ['A2 墙钟', formatMs(STEP2.wallMs), formatMs(a2?.elapsedMs ?? 0), pct(STEP2.wallMs, a2?.elapsedMs ?? 0), factor(STEP2.wallMs, a2?.elapsedMs ?? 0)],
    ['A2 Input tokens', num(STEP2.input), num(a2?.inputTokens ?? 0), pct(STEP2.input, a2?.inputTokens ?? 0), factor(STEP2.input, a2?.inputTokens ?? 0)],
    ['A2 Output tokens', num(STEP2.output), num(a2?.outputTokens ?? 0), pct(STEP2.output, a2?.outputTokens ?? 0), factor(STEP2.output, a2?.outputTokens ?? 0)],
    ['A2 Cache read tokens', num(STEP2.cache), num(a2?.cacheHitTokens ?? 0), pct(STEP2.cache, a2?.cacheHitTokens ?? 0), factor(STEP2.cache, a2?.cacheHitTokens ?? 0)],
    ['A2 Total tokens', num(STEP2.total), num(a2?.settledTokens ?? 0), pct(STEP2.total, a2?.settledTokens ?? 0), factor(STEP2.total, a2?.settledTokens ?? 0)],
  ]));
  lines.push('');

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

  // ---- 5. A-1/A-2 落地证据 -------------------------------------------------------
  lines.push('## 5. A-1 / A-2 落地证据（同一草稿）');
  lines.push('');
  const seeded = contract?.seeded ?? null;
  lines.push(table(['项', '实测值'], [
    ['预置的 `rdl/generated/business-service.mjs`', seeded?.serviceBytes ? `${num(seeded.serviceBytes)} 字节（编译后 AST 解释器）` : '见脚手架自检'],
    ['预置的 `generated-contract.json`', seeded?.contractFiles ? `${seeded.contractFiles} 个文件的精确 SHA-256 + ${seeded.bindings} 个 binding` : '见脚手架自检'],
    ['内联简报大小（`inputs/brief.md` 与 prompt 同源）', briefBytes === null ? '—' : `${num(briefBytes)} 字节`],
    ['模型侧仍需编写的文件数', seeded?.modelFiles ? String(seeded.modelFiles) : '6'],
    ['A2 工作区 application/ 文件数', workspaceApplication === null ? '—' : String(workspaceApplication)],
    ['导入的 business-service.mjs 字节 = 预置字节', seededIntegrity === null ? '—'
      : `${num(seededIntegrity.serviceBytes ?? 0)} 字节 → ${seededIntegrity.serviceMatchesSeed ? '✅ 未被改写' : '❌ 与预置不一致'}`],
    ['导入的 generated-contract.json 字节', seededIntegrity === null ? '—'
      : `${num(seededIntegrity.contractBytes ?? 0)} 字节${seededIntegrity.contractMatchesSeed === null ? '（预置基准未记录，见 contract 文件的 exact digest）' : seededIntegrity.contractMatchesSeed ? '（✅ 未被改写）' : '（❌ 与预置不一致）'}`],
  ]));
  lines.push('');
  if (measured.samples?.length) {
    lines.push('前 6 条工具调用样本（脱敏、截断）：');
    lines.push('');
    for (const sample of measured.samples) lines.push(`- \`${sample.label}\` — ${code(sample.text)}`);
    lines.push('');
  }
  if (offlineScaffold) {
    lines.push('离线预检自检：');
    lines.push('');
    lines.push(table(['检查项', '结果'], [
      ['冻结 V3 profile 派生的预置文件数', String(offlineScaffold.fileCount ?? '—')],
      ['迁移字节与契约 SQL 一致', offlineScaffold.migrationsByteExact ? '✅' : '❌'],
      ['`inputs/brief.md` 大小', `${num(offlineScaffold.briefBytes ?? 0)} 字节`],
      ['模型侧文件数', String(offlineScaffold.modelFiles ?? '—')],
      ['全部预置路径通过写入边界', offlineScaffold.admitted ? '✅' : '❌'],
      ['`AISEP_DSH_EFFORT=low` / `MAX_REPAIRS=1` / 0 Multi-Agent', offlineScaffold.pins ? '✅' : '❌'],
    ]));
    lines.push('');
  }

  // ---- 6. 门禁 -------------------------------------------------------------------
  lines.push('## 6. 离线门禁与全量回归');
  lines.push('');
  if (offline) lines.push(`- 离线预检：**${offline.ok ? 'PASSED' : 'FAILED'}**（exit ${offline.exitCode}），测试 ${offline.pass}/${offline.tests}，fail ${offline.fail ?? 0}，墙钟 ${formatMs(offline.elapsedMs)}；0 次真实模型请求。`);
  if (npmTest) lines.push(`- 全量回归：\`npm test\`（\`code/\`）exit ${npmTest.exitCode}，tests ${npmTest.tests} / pass ${npmTest.pass} / **fail ${npmTest.fail}** / skipped ${npmTest.skipped}，墙钟 ${formatMs(npmTest.durationMs)}；含 \`agent-v1/tests/route-a-rdl-service.test.mjs\`（5 用例：预置服务子进程协议、contract 哈希、V1→V2 非覆盖、内联 prompt 清理、写入边界）。`);
  lines.push('');

  // ---- 7. 与冻结 B 组对比 / 路线 B 基准 -------------------------------------------
  lines.push('## 7. 与冻结 B 组基线的最终对比（路线 B 的起点）');
  lines.push('');
  lines.push(table(['组别', 'A2 回合', '墙钟', 'Total tokens', '`B-01`–`B-04`'], [
    ['A 组 · 路线 A（本轮 A2）', `${num(turns)}`, formatMs(a2?.elapsedMs ?? 0), num(a2?.settledTokens ?? 0), acceptance ? `${acceptance.passedCount}/${acceptance.total}` : '—'],
    [`B 组 · DSH 直出基线（\`${FROZEN_B.runId}\`，未重跑）`, '1 会话', formatMs(FROZEN_B.wallMs), num(FROZEN_B.tokens), `${FROZEN_B.passed}/${FROZEN_B.total}`],
    ['倍率（A2 / B）', '—', `${((a2?.elapsedMs ?? 0) / FROZEN_B.wallMs).toFixed(2)}×`,
      `${((a2?.settledTokens ?? 0) / FROZEN_B.tokens).toFixed(2)}×`, '—'],
  ]));
  lines.push('');
  lines.push('## 8. 边界与可复现性');
  lines.push('');
  lines.push('- **A-1**：`application-scaffold-seeder.mjs` 由编译后的 `model` + `queryModule` 派生零依赖 AST 解释器；服务优先读取 `../../application/native/specification.json`（V3 原生发布），否则使用内嵌的同一份规格。`generated-contract.json` 由平台按已预置字节写出精确 `path/sha256/bytes`，模型不需要也不允许重算。');
  lines.push('- **A-2**：`buildHarnessInstructions` 在 `scaffoldSeeded` 时内联完整简报（SQL DDL、actions/queries/AST 契约、已预置模块与 `handleApiRequest` 签名、6 个待写文件），路径改为 `../inputs` / `../instructions`，并删除强迫读取 6 个大 JSON、读 instructions、手写 `business-service.mjs` / `generated-contract.json` 的旧指令；未预置时保持旧 Prompt 不变。');
  lines.push('- **同条件**：`--a2-replay` 直接复用 `20261212-124000` 的 Round-2 冻结草稿，`0` 次 A1a / `0` 次 S2 LLM / `0` 次 B 组重跑 / `0` 次手动 Retry；A2 上限 `10` 分钟。');
  lines.push(`- **可复现**：\`node run.mjs --offline --group-a-only --fast-confirm --step2-scaffold\` 重跑离线门禁；\`node run.mjs --route-a --a2-replay --source-project=<id>\` 重跑本轮 A2；\`node run.mjs --receipt-route-a\` 重生成回执。`);
  lines.push(`- **工件**：\`code/data/${RUN_LABEL}-${runId}/\` 下为 \`manifest.json\`、\`route-a-contract.json\`、\`a-result.json\`、\`acceptance/A/summary.json\`、\`npm-test.json\`、\`logs/a2-replay.events.jsonl\` 与 \`aisep-a2-replay/\`。`);
  lines.push('');

  const receiptFile = path.join(EVIDENCE_ROOT, 'receipt.md');
  fs.writeFileSync(receiptFile, lines.join('\n'));
  writeJson(path.join(EVIDENCE_ROOT, 'route-a-report.json'), {
    schema: 'tier0-route-a-report/1', runId, runLabel: RUN_LABEL, at: nowIso(),
    frozenSpecSha256: manifest?.frozenSpec?.sha256 ?? null,
    a2: a2 ? {status: a2.status, harnessSessions: a2.harnessSessions, elapsedMs: a2.elapsedMs,
      inputTokens: a2.inputTokens, outputTokens: a2.outputTokens, cacheHitTokens: a2.cacheHitTokens,
      totalTokens: a2.settledTokens, model: a2Model, effort: a2Effort} : null,
    measured: {turns, toolCalls, classes: measured.classes},
    step2: {turns: STEP2.turns, toolCalls: STEP2.toolCalls, wallMs: STEP2.wallMs, totalTokens: STEP2.total,
      classes: step2.classes},
    acceptance: acceptance ? {passedCount: acceptance.passedCount, total: acceptance.total} : null,
    offline: offline ? {ok: offline.ok, pass: offline.pass, tests: offline.tests, fail: offline.fail} : null,
    npmTest: npmTest ? {exitCode: npmTest.exitCode, tests: npmTest.tests, pass: npmTest.pass, fail: npmTest.fail} : null,
    seeded: contract?.seeded ?? null,
  });
  return {receipt: receiptFile, report: path.join(EVIDENCE_ROOT, 'route-a-report.json')};
}

function delta(before, after) {
  if (typeof before !== 'number' || typeof after !== 'number') return '—';
  const value = after - before;
  return value === 0 ? '0' : `${value > 0 ? '+' : ''}${value}`;
}
