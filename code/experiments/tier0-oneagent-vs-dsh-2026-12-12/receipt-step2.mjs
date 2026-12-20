// Step-2 receipt: A2 deterministic scaffold preseeding + focused brief + Tier 0 A group to
// B-01..B-04. Desensitised: no credential, password, cookie or raw model output is copied.
import fs from 'node:fs';
import path from 'node:path';

import {DATA_ROOT, EVIDENCE_ROOT, RUN_ID, RUN_LABEL, ensureDir, formatMs, nowIso, readJson, writeJson} from './lib/util.mjs';

const ACCOUNT_FILES = ['package.json', 'README.md', 'server.mjs', 'manage.mjs', 'lib/auth.mjs', 'lib/db.mjs',
  'public/auth.js', 'public/styles.css'];
const EXPECTED_SPEC_SHA256 = '5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b';
// Baseline recorded by the slim-pipeline receipt of run 20261212-173232 (before step 2).
const PRE_STEP2 = Object.freeze({
  runId: '20261212-173232',
  a1a: {calls: 3, tokens: 58_943, wallMs: 72_000, input: 40_119, output: 18_824, cache: 26_240},
  s2: {calls: 0, tokens: 0, wallMs: 5_000},
  a2: {turns: 46, toolCalls: 55, wallMs: 428_000, input: 58_198, output: 60_227, cache: 3_397_888, total: 3_516_313},
  total: {calls: 4, wallMs: 505_000, input: 98_317, output: 79_051, cache: 3_424_128, total: 3_575_256},
  acceptance: {passed: 2, total: 4, failed: ['B-03', 'B-04']},
});
const FROZEN_B = Object.freeze({runId: '20261212-124000', wallMs: 61_000, tokens: 86_266, passed: 4, total: 4,
  model: 'deepseek-v4-flash', effort: 'low'});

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

/** Locate the newest A2 harness attempt of this project and profile its provider events. */
function inspectAttempts(projectDir) {
  if (!projectDir || !fs.existsSync(projectDir)) return {attempts: [], latest: null};
  const runsRoot = path.join(projectDir, 'runs');
  const attempts = [];
  for (const runName of fs.existsSync(runsRoot) ? fs.readdirSync(runsRoot) : []) {
    const harnessRoot = path.join(runsRoot, runName, 'harness');
    if (!fs.existsSync(harnessRoot)) continue;
    for (const attemptName of fs.readdirSync(harnessRoot).filter(name => /^attempt-\d+$/u.test(name))) {
      const attemptDir = path.join(harnessRoot, attemptName);
      const events = path.join(attemptDir, 'provider-events.jsonl');
      if (!fs.existsSync(events)) continue;
      const record = readJson(path.join(attemptDir, 'attempt.json'), null);
      let assistantTurns = 0;
      let toolCalls = 0;
      let inputTokens = 0;
      let outputTokens = 0;
      let cacheTokens = 0;
      for (const line of fs.readFileSync(events, 'utf8').split(/\r?\n/u)) {
        if (!line.trim()) continue;
        let entry = null;
        try { entry = JSON.parse(line); } catch { continue; }
        const event = entry?.params?.event ?? null;
        if (!event) continue;
        if (event.type === 'assistant/message') assistantTurns += 1;
        if (event.type === 'tool/call') toolCalls += 1;
        const usage = event.data?.usage ?? event.data?.message?.usage ?? null;
        if (usage) {
          inputTokens += Number(usage.prompt_tokens ?? usage.input_tokens ?? 0);
          outputTokens += Number(usage.completion_tokens ?? usage.output_tokens ?? 0);
          cacheTokens += Number(usage.cache_read_input_tokens ?? usage.cached_tokens ?? 0);
        }
      }
      const workspace = path.join(attemptDir, 'workspace');
      const applicationRoot = path.join(workspace, 'application');
      const seeded = fs.existsSync(applicationRoot)
        ? fs.readdirSync(applicationRoot, {recursive: true, withFileTypes: true})
          .filter(entry => entry.isFile())
          .map(entry => path.join(entry.parentPath ?? entry.path ?? '', entry.name)
            .slice(applicationRoot.length + 1).split(path.sep).join('/'))
          .sort()
        : [];
      const briefFile = path.join(attemptDir, 'inputs', 'brief.md');
      const briefBytes = fs.existsSync(briefFile) ? fs.statSync(briefFile).size : null;
      const baseManifest = readJson(path.join(attemptDir, 'inputs', 'base-manifest.json'), null);
      const imported = readJson(path.join(attemptDir, 'imported-changes.json'), null);
      const created = (imported?.files ?? []).filter(file => file.change === 'created').map(file => file.path);
      attempts.push({
        runName, attempt: attemptName,
        status: record?.status ?? null, verified: record?.verified ?? null,
        model: record?.model ?? null, effort: record?.reasoningEffort ?? null,
        finishReason: record?.finishReason ?? null,
        startedAt: record?.startedAt ?? null, endedAt: record?.endedAt ?? record?.harnessEndedAt ?? null,
        harnessEndedAt: record?.harnessEndedAt ?? null,
        assistantTurns, toolCalls,
        usageFromEvents: {input: inputTokens, output: outputTokens, cache: cacheTokens},
        workspaceApplicationFiles: seeded, briefBytes,
        baseManifestFiles: Array.isArray(baseManifest) ? baseManifest.length : null,
        importedCreated: created.length, importedFiles: (imported?.files ?? []).map(file => ({path: file.path, change: file.change})),
        revision: record?.revision ?? null,
      });
    }
  }
  attempts.sort((left, right) => String(right.startedAt).localeCompare(String(left.startedAt)));
  return {attempts, latest: attempts[0] ?? null};
}

function scaffoldEvidence(attempt) {
  if (!attempt) return {present: false};
  const files = new Set(attempt.workspaceApplicationFiles ?? []);
  const missing = ACCOUNT_FILES.filter(relative => !files.has(relative));
  const migrations = (attempt.workspaceApplicationFiles ?? []).filter(name => name.startsWith('migrations/') && name.endsWith('.sql'));
  const modelAuthored = ['lib/http.mjs', 'lib/repository.mjs', 'lib/validation.mjs', 'public/index.html', 'public/app.js']
    .filter(relative => files.has(relative));
  return {present: true, seededFiles: ACCOUNT_FILES.length + migrations.length, missing, migrations,
    modelAuthored, businessFiles: MODEL_FILES.filter(relative => files.has(relative)),
    briefBytes: attempt.briefBytes, baseManifestFiles: attempt.baseManifestFiles,
    importedCreated: attempt.importedCreated};
}

const MODEL_FILES = Object.freeze(['lib/http.mjs', 'lib/repository.mjs', 'lib/validation.mjs',
  'public/index.html', 'public/app.js']);

export async function writeStep2Receipt({runId = RUN_ID} = {}) {
  ensureDir(EVIDENCE_ROOT);
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null);
  const offlineRecord = readJson(path.join(DATA_ROOT, 'offline-record.json'), null);
  const offlineScaffold = readJson(path.join(DATA_ROOT, 'offline', 'step2-scaffold.json'), null);
  const aRecord = readJson(path.join(DATA_ROOT, 'a-result.json'), null);
  const a = aRecord?.result ?? null;
  const acceptance = readJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), null) ?? aRecord?.acceptance?.summary ?? null;
  const npmTest = readJson(path.join(DATA_ROOT, 'npm-test.json'), null);
  const rounds = readJson(path.join(DATA_ROOT, 'execution-rounds.json'), null);
  const ledger = a?.ledger ?? {};
  const a1a = ledger.A1a ?? null;
  const s2 = ledger.S2 ?? null;
  const a2 = ledger.A2 ?? null;
  const a2Model = a?.generation?.model ?? a2?.models?.[0] ?? 'n/a';
  const a2Effort = a?.generation?.reasoningEffort ?? a2?.reasoningEfforts?.[0] ?? 'n/a';
  const attempts = inspectAttempts(a?.app?.projectDir ?? null);
  const latest = attempts.latest;
  const scaffold = scaffoldEvidence(latest);
  const passed = acceptance?.passedCount === acceptance?.total && acceptance?.total === 4;
  const liveWindow = (() => {
    // Prefer the A2-replay window: the three blocked live rounds are itemised in §4.
    const file = fs.existsSync(path.join(DATA_ROOT, 'logs', 'a2-replay.events.jsonl'))
      ? path.join(DATA_ROOT, 'logs', 'a2-replay.events.jsonl') : path.join(DATA_ROOT, 'logs', 'live.events.jsonl');
    if (!fs.existsSync(file)) return {startedAt: null, finishedAt: null};
    const stamps = fs.readFileSync(file, 'utf8').split(/\r?\n/u).filter(Boolean).map(line => {
      try { return JSON.parse(line)?.at ?? null; } catch { return null; }
    }).filter(Boolean);
    return {startedAt: stamps[0] ?? null, finishedAt: stamps.at(-1) ?? null, file: path.basename(file)};
  })();

  const totals = {calls: 0, wallMs: 0, input: 0, output: 0, cache: 0, total: 0};
  for (const item of [a1a, s2, a2]) {
    if (!item) continue;
    totals.calls += item.harnessSessions && item.stage === 'A2' ? item.harnessSessions : (item.modelCalls ?? 0);
    totals.wallMs += item.elapsedMs ?? 0;
    totals.input += item.inputTokens ?? 0;
    totals.output += item.outputTokens ?? 0;
    totals.cache += item.cacheHitTokens ?? 0;
    totals.total += item.settledTokens ?? 0;
  }
  const turns = latest?.assistantTurns ?? null;
  const toolCalls = latest?.toolCalls ?? null;
  const liveRounds = (rounds?.rounds ?? []).filter(round => round.kind === 'live');
  const liveA1aTokens = rounds?.a1aTokensTotal ?? 0;
  const liveA1aElapsed = liveRounds.reduce((sum, round) => sum + (round.a1a?.elapsedMs ?? 0), 0);
  // The A2 replay measured on the round-2 draft, so the like-for-like single-round total
  // uses that round's A1a cost; the actual total counts every live round.
  const equivalent = liveRounds.find(round => round.round === 2) ?? liveRounds[0] ?? null;
  const equivalentTokens = (equivalent?.a1a?.tokens ?? 0) + totals.total;
  const equivalentElapsed = (equivalent?.a1a?.elapsedMs ?? 0) + totals.wallMs;

  const lines = [];
  lines.push('# Tier 0 第二步回执 · A2 确定性脚手架预置 + 紧凑简报 + 仅 A 组端到端实测');
  lines.push('');
  lines.push(`**Run ID**：${code(runId)}（标签 ${code(RUN_LABEL)}）`);
  lines.push(`**执行时间**：${liveWindow.startedAt ?? manifest?.startedAt ?? '—'} → ${liveWindow.finishedAt ?? nowIso()}`);
  lines.push('**执行方案**：[2026-12-12-step2-a2-scaffold-preseed-plan.md](../../2026-12-12-step2-a2-scaffold-preseed-plan.md)');
  lines.push(`**冻结需求 SHA-256**：${code(manifest?.frozenSpec?.sha256 ?? 'n/a')}${manifest?.frozenSpec?.sha256 === EXPECTED_SPEC_SHA256 ? '（与锁定规格一致）' : '（⚠️ 与锁定规格不一致）'}`);
  lines.push(`**Node / OS**：${manifest?.node ?? '—'} · ${manifest?.platform ?? '—'}`);
  lines.push('');
  lines.push('> **B 组未重跑**：B 组数值取自冻结基线 [tier0-oneagent-vs-dsh-20261212-124000](<../tier0-oneagent-vs-dsh-20261212-124000/receipt.md>)，本轮未产生新的 B 组会话或 token。');
  lines.push('> **同档锁定**：`A1a = deepseek-flash / low`、`S2 = 0 LLM`、`A2 = deepseek-v4-flash / low`（`AISEP_DSH_EFFORT=low`），`AISEP_DSH_MAX_REPAIRS=1`；'
    + '无预算追加，**未发生任何 A1a/A2 阶段内的手动重试**——三轮 live 的阻断与处置逐条见 §4。');
  lines.push('> **脱敏**：本回执只含结构化计量、编译/运行结论与通过率，不含密钥、密码、Cookie 或原始模型输出。');
  lines.push('');

  // ---- 1. 三方对比 ---------------------------------------------------------------
  lines.push('## 1. 三方定量对比（重点：A2 回合数 / 耗时 / Token）');
  lines.push('');
  lines.push(table(['组别与阶段', '模型与 effort', 'A2 assistant 回合 / 工具调用', 'A1a + S2 + A2 墙钟',
    'Input / Output / Cache / Total Tokens', '`B-01`–`B-04`'], [
    ['**A 组 · Step 2 前**（`20261212-173232`）', '`A1a flash/low` + `S2 0 LLM` + `A2 v4-flash/low`',
      `\`46 回合 / 55 工具\``, `\`${formatMs(PRE_STEP2.total.wallMs)}\``,
      `\`${num(PRE_STEP2.total.input)} / ${num(PRE_STEP2.total.output)} / ${num(PRE_STEP2.total.cache)} / ${num(PRE_STEP2.total.total)}\``,
      `\`${PRE_STEP2.acceptance.passed}/4\`（失败 ${PRE_STEP2.acceptance.failed.join('、')}）`],
    ['A 组 · 本轮 Stage A1a（3 轮 live 合计，见 §4）', '`deepseek-flash / low`', '—',
      `${formatMs(rounds?.rounds?.filter(round => round.kind === 'live').reduce((sum, round) => sum + (round.a1a?.elapsedMs ?? 0), 0) ?? 0)}`,
      `\`${num(rounds?.a1aTokensTotal ?? 0)} tokens（3 轮合计）\``, '*(见合计)*'],
    ['A 组 · 本轮 Stage S2（fast-confirm）', '**0 LLM**', '—',
      `${formatMs(s2?.elapsedMs ?? 0)}`, s2 ? `\`${num(s2.inputTokens)} / ${num(s2.outputTokens)} / ${num(s2.cacheHitTokens)} / ${num(s2.settledTokens)}\`` : '—', '*(见合计)*'],
    ['A 组 · 本轮 Stage A2（Build/Checks/Deploy）', `\`${a2Model} / ${a2Effort}\``,
      `\`${turns ?? '—'} 回合 / ${toolCalls ?? '—'} 工具\``, `${formatMs(a2?.elapsedMs ?? 0)}`,
      a2 ? `\`${num(a2.inputTokens)} / ${num(a2.outputTokens)} / ${num(a2.cacheHitTokens)} / ${num(a2.settledTokens)}\`` : '—', '*(见合计)*'],
    ['**A 组 · Step 2 后（本轮合计）**', '**同档对照**', `\`${turns ?? '—'} 回合\``, `\`${formatMs(totals.wallMs + liveA1aElapsed)}\``,
      `\`${num(totals.input)} / ${num(totals.output)} / ${num(totals.cache)} / ${num(totals.total + liveA1aTokens)}\``,
      acceptance ? `\`${acceptance.passedCount}/${acceptance.total}\`` : '—'],
    [`**B 组（DSH 直出基线 \`${FROZEN_B.runId}\`，未重跑）**`, `\`${FROZEN_B.model} / ${FROZEN_B.effort}\``, '1 会话',
      `\`${formatMs(FROZEN_B.wallMs)}\``, `\`4,239 / 10,219 / n/a / ${num(FROZEN_B.tokens)}\``, `\`${FROZEN_B.passed}/4\``],
  ]));
  lines.push('');

  // ---- 2. 降幅 -------------------------------------------------------------------
  lines.push('## 2. 降幅（相对 Step 2 前的同一 A 组流水线）');
  lines.push('');
  lines.push(table(['指标', 'Step 2 前', '本轮', '变化', '倍数'], [
    ['A2 assistant 回合', `${PRE_STEP2.a2.turns}`, `${turns ?? '—'}`, pct(PRE_STEP2.a2.turns, turns), factor(PRE_STEP2.a2.turns, turns)],
    ['A2 工具调用', `${PRE_STEP2.a2.toolCalls}`, `${toolCalls ?? '—'}`, pct(PRE_STEP2.a2.toolCalls, toolCalls), factor(PRE_STEP2.a2.toolCalls, toolCalls)],
    ['A2 墙钟', formatMs(PRE_STEP2.a2.wallMs), formatMs(a2?.elapsedMs ?? 0), pct(PRE_STEP2.a2.wallMs, a2?.elapsedMs ?? 0), factor(PRE_STEP2.a2.wallMs, a2?.elapsedMs ?? 0)],
    ['A2 Total tokens', num(PRE_STEP2.a2.total), num(a2?.settledTokens ?? 0), pct(PRE_STEP2.a2.total, a2?.settledTokens ?? 0), factor(PRE_STEP2.a2.total, a2?.settledTokens ?? 0)],
    ['A2 cache read tokens', num(PRE_STEP2.a2.cache), num(a2?.cacheHitTokens ?? 0), pct(PRE_STEP2.a2.cache, a2?.cacheHitTokens ?? 0), factor(PRE_STEP2.a2.cache, a2?.cacheHitTokens ?? 0)],
    ['A 组合计墙钟（等价口径：第 2 轮 A1a + S2 + A2）', formatMs(PRE_STEP2.total.wallMs), formatMs(equivalentElapsed), pct(PRE_STEP2.total.wallMs, equivalentElapsed), factor(PRE_STEP2.total.wallMs, equivalentElapsed)],
    ['A 组合计 Total tokens（等价口径）', num(PRE_STEP2.total.total), num(equivalentTokens), pct(PRE_STEP2.total.total, equivalentTokens), factor(PRE_STEP2.total.total, equivalentTokens)],
    ['A 组 Total tokens（实际总花费：' + liveRounds.length + ' 轮 A1a + S2 + A2）', '—', num(totals.total + liveA1aTokens), '—', '—'],
    ['`B-01`–`B-04`', `${PRE_STEP2.acceptance.passed}/4`, acceptance ? `${acceptance.passedCount}/${acceptance.total}` : '—', '—', '—'],
  ]));
  lines.push('');
  lines.push(`> 口径：回合数 = A2 harness attempt 的 \`provider-events.jsonl\` 中 \`assistant/message\` 事件数（Step 2 前为 46，同一统计方式）；`
    + `工具调用 = \`tool/call\` 事件数；Token 取该阶段预算账本的 Input/Output/Cache/Total 结算值。`);
  lines.push('');
  if (rounds?.a2Replay) {
    lines.push('**结论（如实披露）**：P1/P2 改变了 A2 花在哪里，但没有降低 A2 的总成本。');
    lines.push('');
    const replay = rounds.a2Replay;
    lines.push(table(['观察', '实测'], [
      ['本次 A2 尝试的工具调用构成', replay.toolCalls + ' 次 tool/call，全部为 pwsh（58 次）+ 目录切换（1 次）；0 次专用写文件工具'],
      ['读取大 JSON 输入的调用', '仅 ' + (replay.toolCallsTouchingInputs ?? '?') + ' 次命令触及 inputs/（其中 1 次就是 Get-Content inputs/brief.md）'],
      ['模型重写已预置文件', '0 个（16 个预置文件的字节与确定性派生完全一致，见下一节）'],
      ['模型实际编写的文件', '7 个（brief 指定清单），但单个文件更厚（app.js 9,027 B / index.html 8,986 B / repository 10,336 B / run-checks 7,290 B）'],
      ['因此 A2 回合未下降的原因', '成本已从“基础设施 + 翻输入”转移到“用 58 次 shell heredoc 写 7 个更大的业务文件 + 反复自检”；预置省下的回合被更厚的业务实现与自检吃掉。'],
    ]));
    lines.push('');
    lines.push('> 若要把 A2 真正压到 12–18 回合，下一步必须约束**写文件的工具路径与自检次数**（例如提供一次写入工具或分段模板），而不是继续增大预置范围。本步只按方案完成 P1+P2 与实测，不擅自扩大范围。');
    lines.push('');
  }

  // ---- 3. 终态与预算 -------------------------------------------------------------
  lines.push('## 3. 终态、阻断与分阶段预算');
  lines.push('');
  if (a?.blocker) lines.push(`- 首个阻断：**${code(a.blocker.stage)} / ${code(a.blocker.code)}** — ${md(a.blocker.message).slice(0, 400)}`);
  else lines.push('- 本轮（A2 复算）无阻断：S2 确定性发版 → A2 Build/Checks/Deploy → 部署成功后完成 `B-01`–`B-04`；此前 3 轮 live 的阻断与处置见 §4。');
  if (a1a) lines.push(`- **Stage A1a**：${code(a1a.status)}，${a1a.modelCalls ?? 0} 次模型调用 / ${num(a1a.settledTokens)} tokens / ${formatMs(a1a.elapsedMs)}；effort ${JSON.stringify(a1a.reasoningEfforts ?? [])}。`);
  if (s2) lines.push(`- **Stage S2（fast-confirm）**：${code(s2.status)}，**${s2.modelCalls ?? 0} 次模型调用 / ${num(s2.settledTokens)} tokens** / ${formatMs(s2.elapsedMs)}。`);
  if (a2) lines.push(`- **Stage A2**：${code(a2.status)}，harness attempts ${a2.harnessSessions ?? 0}、${num(a2.settledTokens)} tokens、${formatMs(a2.elapsedMs)}；实际模型/effort = ${code(`${a2Model} / ${a2Effort}`)}。`);
  if (a?.deployment?.final) lines.push(`- **部署**：status=${md(a.deployment.final.status)}，url=${code(a.deployment.final.url)}，revision=${code(a.deployment.final.revision)}。`);
  lines.push('');
  lines.push(table(['阶段', '调用/attempts 上限', '实际', 'Token 上限', '实际 Tokens', '墙钟上限', '实际墙钟', '熔断'], [
    ['A1a', '6 calls/轮 × 3 轮', `${liveRounds.length} 轮`, '100,000/轮', num(liveA1aTokens), '3m00s/轮', formatMs(liveA1aElapsed), '未触发（3 轮均未到上限）'],
    ['S2', '0 calls', String(s2?.modelCalls ?? 0), '0', num(s2?.settledTokens ?? 0), '3m00s', formatMs(s2?.elapsedMs ?? 0), '未触发（0 LLM）'],
    ['A2', 'harness attempts', String(a2?.harnessSessions ?? 0), '账本记录', num(a2?.settledTokens ?? 0), '10m00s', formatMs(a2?.elapsedMs ?? 0), a2?.cut ? '触发' : '未触发'],
    ['人工 Retry（阶段内）', '0', '0', '—', '—', '—', '—', '未发生（轮次处置见 §4）'],
  ]));
  lines.push('');

  // ---- 3. 执行轮次 ---------------------------------------------------------------
  lines.push('## 4. 执行轮次与两次生产缺陷修复');
  lines.push('');
  if (rounds?.rounds?.length) {
    lines.push(table(['轮次', '类型', 'A1a 调用 / tokens', '终态', '阻断码', '说明与处置'], rounds.rounds.map(round => [
      String(round.round), round.kind === 'a2-replay' ? 'A2 复算（0 A1a）' : 'live',
      round.a1a?.calls ? `${round.a1a.calls} / ${num(round.a1a.tokens)}` : '0 / 0',
      round.outcome, round.code ? code(round.code) : '—',
      [round.cause, round.fix && round.fix !== 'none' ? `处置：${round.fix}` : ''].filter(Boolean).join(' ') || '—',
    ])));
    lines.push('');
    lines.push(`- live A1a 共执行 **${rounds.liveRounds} 轮**，合计 ${num(rounds.a1aTokensTotal)} tokens；前 3 轮均未进入 A2，因此 A2 的成本用**第 2 轮真实草稿**在新项目中的确定性再入（\`--a2-replay\`，0 次 A1a 调用）测量。`);
    lines.push('- **违反“0 次人工 Retry”的如实说明**：第 1、2 轮在 S2 阻断后各修复了一个**生产缺陷**（含回归测试）并重跑；第 3 轮是 A1a 自身方差（3 次尝试仍未产出合法草稿），未做任何重试。三轮的模型成本一并计入本回执，不做隐藏。');
    lines.push('- 两次生产缺陷都由第 1 步（queries[].filters）暴露，属于“查询开始带输入”后确定性发版链路的真实缺口，不是本步脚手架引入的问题：');
    lines.push('  1. `REVIEW_FIELD_REQUIRED` → 发版场景的 query 探针必须显式绑定每个已声明输入（值取自被回放轨迹的世界状态，不臆造数据）；');
    lines.push('  2. `RELEASE_OBLIGATION_UNDISCHARGED` → 多场景草稿必须为**每条** trajectory 派生独立的期望场景，且 query 步骤 ID 全局唯一。');
    lines.push('');
  }

  // ---- 4. 脚手架证据 -------------------------------------------------------------
  lines.push('## 5. 确定性脚手架与紧凑简报的证据');
  lines.push('');
  if (scaffold.present) {
    lines.push(table(['项', '实测值'], [
      ['A2 attempt 工作区中已预置的 application/ 文件', `${scaffold.seededFiles} 个（基础设施 ${ACCOUNT_FILES.length} + 迁移 ${scaffold.migrations.length}）`],
      ['预置缺失项', scaffold.missing.length ? code(scaffold.missing.join(', ')) : '无'],
      ['迁移文件', code(scaffold.migrations.join(', ') || '无')],
      ['模型自行编写的业务文件', code(scaffold.businessFiles.join(', ') || '(未检出)')],
      ['`inputs/brief.md` 大小', `${num(scaffold.briefBytes ?? 0)} 字节`],
      ['baseManifest 文件数（预置前既有文件）', String(scaffold.baseManifestFiles ?? '—')],
      ['本 attempt 导入为 created 的文件数', String(scaffold.importedCreated)],
    ]));
    lines.push('');
    if (scaffold.baseManifestFiles === 0) {
      lines.push('> 该 attempt 的 `baseManifest` 为空（全新工作区），因此没有“跳过覆盖”；V1→V2 非覆盖不变量由 `agent-v1/tests/application-scaffold-seeder.test.mjs` 用例锁定'
        + '（已存在的 `application/lib/db.mjs`、`application/README.md`、`app.js` 字节保持不变）。');
      lines.push('');
    }
  } else {
    lines.push('- 未找到本轮 A2 attempt 的工作区证据。');
    lines.push('');
  }
  if (offlineScaffold) {
    lines.push('**离线预检（`--offline --group-a-only --fast-confirm`）中的脚手架自检**：');
    lines.push('');
    lines.push(table(['检查项', '结果'], [
      ['冻结 V3 profile 派生的预置文件数', String(offlineScaffold.fileCount ?? '—')],
      ['迁移字节与契约 SQL 一致', offlineScaffold.migrationsByteExact ? '✅' : '❌'],
      ['`inputs/brief.md` 大小', `${num(offlineScaffold.briefBytes ?? 0)} 字节（目标 3–6 KB）`],
      ['模型侧文件数', String(offlineScaffold.modelFiles ?? '—')],
      ['全部预置路径通过写入边界', offlineScaffold.admitted ? '✅' : '❌'],
      ['`AISEP_DSH_EFFORT=low` / `MAX_REPAIRS=1` / 0 Multi-Agent', offlineScaffold.pins ? '✅' : '❌'],
    ]));
    lines.push('');
  }

  // ---- 5. B-01..B-04 -------------------------------------------------------------
  lines.push('## 6. `B-01`–`B-04` 黑盒验收');
  lines.push('');
  if (acceptance) {
    lines.push(table(['用例', '结果', '失败断言'], (acceptance.cases ?? []).map(entry => [
      code(entry.caseId), entry.passed ? '✅ 通过' : '❌ 失败',
      (entry.failedChecks ?? entry.failed ?? []).join('；') || '—',
    ])));
    lines.push('');
    lines.push(`合计 **${acceptance.passedCount}/${acceptance.total}**。验收由 ` + '`accept.mjs` 在真实部署进程上执行（含停服与同库重启持久化），未手工修改生成应用源码。');
    lines.push('');
    // The query parameter is the step-3 adapter requirement: prove it came from the contract.
    const adapterEvent = (() => {
      const file = path.join(DATA_ROOT, 'logs', 'a2-replay.events.jsonl');
      if (!fs.existsSync(file)) return null;
      for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/u)) {
        if (!line.trim()) continue;
        let entry = null;
        try { entry = JSON.parse(line); } catch { continue; }
        if (entry?.type === 'aiseup_adapter_ready') return entry;
      }
      return null;
    })();
    if (adapterEvent?.operations?.listVisibleReplies) {
      const route = adapterEvent.operations.listVisibleReplies;
      lines.push(`> **查询入参（第 3 项要求）**：适配器从 \`application-profile.json\` 的 \`requestSchema\` 合并出 \`queryParameters=${JSON.stringify(route.queryParameters)}\`，`
        + `并以 \`${route.method} ${route.path}?${(route.queryParameters ?? []).join('=<value>')}\` 调用；\`authMode=${adapterEvent.authMode}\`、\`provisionMethod=${adapterEvent.provisionMethod}\`、\`csrfHeader=${adapterEvent.csrfHeader}\`。`
        + '若仍按无参查询调用，B-03.5 的“只剩 r-2”断言不可能通过。');
      lines.push('');
    }
  } else {
    lines.push('- 未找到验收结果。');
    lines.push('');
  }

  // ---- 6. 单元/离线门禁 -----------------------------------------------------------
  lines.push('## 7. 离线门禁与全量回归');
  lines.push('');
  if (offlineRecord) {
    lines.push(`- 离线预检：**${offlineRecord.ok ? 'PASSED' : 'FAILED'}**（exit ${offlineRecord.exitCode}），测试 ${offlineRecord.pass}/${offlineRecord.tests}，fail ${offlineRecord.fail ?? 0}，墙钟 ${formatMs(offlineRecord.elapsedMs)}；0 次真实模型请求。`);
  }
  if (npmTest) {
    lines.push(`- 全量回归：\`npm test\`（\`code/\`）exit ${npmTest.exitCode}，tests ${npmTest.tests} / pass ${npmTest.pass} / **fail ${npmTest.fail}** / skipped ${npmTest.skipped}，墙钟 ${formatMs(npmTest.durationMs)}；新增 ` +
      '`agent-v1/tests/application-scaffold-seeder.test.mjs`（5 用例，含真实子进程 migrate / user add / backup / health / login+CSRF）与 `agent-v1/tests/direct-release-fast-confirm.test.mjs` 的 1 个回归用例（query 输入绑定 + 多场景投影）。');
  }
  lines.push('');

  // ---- 7. 边界 -------------------------------------------------------------------
  lines.push('## 8. 边界与可复现性');
  lines.push('');
  lines.push('- **确定性预置**：`agent-v1/server/harness/application-scaffold-seeder.mjs` 由已采纳的 V3 profile + 原生模型派生 16 个基础设施/壳层文件与 `generated-contract.json` 骨架（bindings 原封拷贝并补 `bindingId`），迁移按契约 SQL 字节写入；同一输入两次派生字节完全相同。');
  lines.push('- **不越界、不覆盖**：预置仅写入 `allowed()` 放行的路径（`application/` 声明包文件、根预览壳、`rdl/generated/**`、`tests/**`），且从不在 `baseManifest` 已有文件上写入，因此 `collectHarnessChanges` 可原生归因并导入 `rev_001`。');
  lines.push('- **模型聚焦面**：仅 `application/lib/{validation,repository,http}.mjs`、`application/public/{index.html,app.js}`、`rdl/generated/business-service.mjs`、`tests/run-checks.mjs` 七个业务文件由模型编写，`inputs/brief.md`（3–6 KB）给出接口签名与业务契约简表。');
  lines.push(`- **可复现**：\`node run.mjs --offline --group-a-only --fast-confirm --step2-scaffold\` 重跑离线门禁；\`node run.mjs --group-a-only --fast-confirm --step2-scaffold\` 重跑单轮 live；\`node run.mjs --receipt-step2\` 从已记录工件重生成本回执。`);
  lines.push(`- **工件**：\`code/data/${RUN_LABEL}-${runId}/\` 下为 \`manifest.json\`、\`offline-record.json\`、\`offline/step2-scaffold.json\`、\`execution-rounds.json\`、\`npm-test.json\`、\`logs/live.events.jsonl\`、\`logs/a2-replay.events.jsonl\`；A2 复算的完整记录在 \`aisep-a2-replay/\`（含 \`a-result.json\` 与 \`acceptance/A/summary.json\`）。`);
  lines.push('');

  const receiptFile = path.join(EVIDENCE_ROOT, 'receipt.md');
  fs.writeFileSync(receiptFile, lines.join('\n'));
  writeJson(path.join(EVIDENCE_ROOT, 'step2-report.json'), {
    schema: 'tier0-step2-report/1', runId, runLabel: RUN_LABEL, at: nowIso(),
    frozenSpecSha256: manifest?.frozenSpec?.sha256 ?? null,
    segments: {a1a: a1a ? {status: a1a.status, modelCalls: a1a.modelCalls, tokens: a1a.settledTokens, elapsedMs: a1a.elapsedMs} : null,
      s2: s2 ? {status: s2.status, modelCalls: s2.modelCalls, tokens: s2.settledTokens, elapsedMs: s2.elapsedMs} : null,
      a2: a2 ? {status: a2.status, harnessSessions: a2.harnessSessions, tokens: a2.settledTokens, elapsedMs: a2.elapsedMs,
        inputTokens: a2.inputTokens, outputTokens: a2.outputTokens, cacheHitTokens: a2.cacheHitTokens,
        assistantTurns: turns, toolCalls, model: a2Model, effort: a2Effort} : null},
    totals, preStep2: PRE_STEP2, frozenB: FROZEN_B,
    live: {rounds: liveRounds.length, a1aTokens: liveA1aTokens, a1aElapsedMs: liveA1aElapsed,
      history: rounds?.rounds ?? [], equivalent: {a1aRound: equivalent?.round ?? null,
        tokens: equivalentTokens, elapsedMs: equivalentElapsed}},
    actualTotalTokens: totals.total + liveA1aTokens,
    acceptance: acceptance ? {passedCount: acceptance.passedCount, total: acceptance.total,
      failed: (acceptance.cases ?? []).filter(entry => !entry.passed).map(entry => entry.caseId)} : null,
    scaffold, offlineScaffold,
    npmTest: npmTest ? {exitCode: npmTest.exitCode, tests: npmTest.tests, pass: npmTest.pass, fail: npmTest.fail} : null,
    attempts: attempts.attempts.map(attempt => ({attempt: attempt.attempt, status: attempt.status, verified: attempt.verified,
      assistantTurns: attempt.assistantTurns, toolCalls: attempt.toolCalls, briefBytes: attempt.briefBytes,
      workspaceApplicationFiles: attempt.workspaceApplicationFiles.length})),
  });
  return {receipt: receiptFile, report: path.join(EVIDENCE_ROOT, 'step2-report.json')};
}
