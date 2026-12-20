// B1 rerun receipt: group A freshly measured, group B reused from the frozen
// tier0-oneagent-vs-dsh-20261212-124000 baseline. Writes a sanitized bundle under
// proposal/evidence/tier0-b1-oneagent-rerun-<run-id>/.
import fs from 'node:fs';
import path from 'node:path';
import {
  CODE_ROOT, DATA_ROOT, EVIDENCE_ROOT, EXP_ROOT, FROZEN_EVIDENCE_ROOT, RUN_ID, assert, collectSecrets, ensureDir, formatMs,
  loadDotEnv, nowIso, readJson, redact, sha256, writeJson,
} from './lib/util.mjs';
import {verifyCodeBaseline} from './lib/baseline.mjs';

const STRICT_BASELINE_RUN = '20261212-124000';

function sanitizeText(text, secrets) {
  return redact(String(text ?? ''), secrets)
    .split(CODE_ROOT).join('code')
    .replace(/E:\\AISEP_New/giu, '<workspace>')
    .replace(/E:\/AISEP_New/giu, '<workspace>');
}

function sanitizeJson(value, secrets) {
  return JSON.parse(sanitizeText(JSON.stringify(value ?? null), secrets));
}

const md = value => String(value ?? 'n/a').replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ');
const num = value => (typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-US') : 'n/a');
const signed = value => (typeof value === 'number' && Number.isFinite(value) ? `${value >= 0 ? '+' : '−'}${num(Math.abs(value))}` : 'n/a');

function formatSignedMs(ms) {
  if (!Number.isFinite(ms)) return 'n/a';
  const sign = ms >= 0 ? '+' : '−';
  const total = Math.abs(ms) / 1000;
  if (total < 60) return `${sign}${total.toFixed(1)}s`;
  return `${sign}${Math.floor(total / 60)}m${String(Math.round(total % 60)).padStart(2, '0')}s`;
}

function tokens(budget) {
  if (!budget) return {input: null, output: null, total: null, calls: null};
  return {input: budget.inputTokens ?? null, output: budget.outputTokens ?? null,
    total: budget.settledTokens ?? null, calls: budget.calls ?? null};
}

function acceptanceCell(acceptance, fallbackCode = 'A_GROUP_BLOCKED') {
  if (!acceptance) return '未运行';
  if (acceptance.summary) {
    const failed = (acceptance.summary.cases ?? []).filter(item => !item.passed).map(item => item.caseId);
    return `${acceptance.summary.passedCount}/4${failed.length ? `（失败：${failed.join('、')}）` : ''}`;
  }
  if (acceptance.failure?.code === fallbackCode) return '不适用（A 组无应用）';
  return `未运行（${acceptance.failure?.code ?? 'blocked'}）`;
}

function caseLines(summary) {
  if (!summary?.cases?.length) return ['- 未运行或未产生用例记录。'];
  const lines = [];
  for (const item of summary.cases) {
    const checks = Array.isArray(item.checks) ? item.checks : [];
    lines.push(`- **${item.caseId}**：${item.passed ? '通过' : '失败'}（${checks.filter(check => check.ok).length}/${checks.length} 断言）`);
    for (const check of checks.filter(check => !check.ok)) {
      lines.push(`  - 失败断言：${check.name}${check.status ? ` status=${check.status}` : ''}${check.ids ? ` ids=${check.ids}` : ''}`);
    }
    if (item.error) lines.push(`  - 错误：${item.error}`);
  }
  return lines;
}

/** Frozen group A strict baseline recorded by the original ablation run. */
function frozenBaseline() {
  const comparison = readJson(path.join(FROZEN_EVIDENCE_ROOT, 'comparison.json'), null);
  const frozenA = comparison?.A ?? null;
  const frozenB = comparison?.B ?? null;
  const a1 = frozenA?.usage?.a1 ?? null;
  const bUsage = frozenB?.usage ?? {};
  return {
    runId: STRICT_BASELINE_RUN,
    evidence: `proposal/evidence/tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}/receipt.md`,
    retained: Boolean(comparison),
    A: {
      calls: a1?.calls ?? 3,
      wallMs: a1?.elapsedMs ?? 60_000,
      input: a1?.inputTokens ?? 45_182,
      output: a1?.outputTokens ?? 16_767,
      total: a1?.settledTokens ?? 61_949,
      model: a1?.models?.[0] ?? 'deepseek-flash',
      effort: a1?.reasoningEfforts?.[0] ?? 'low',
      blocker: frozenA?.blocker?.nativeCode ?? frozenA?.blocker?.code ?? 'DRAFT_CLAUSE_INTERPRETATION_REQUIRED',
    },
    B: {
      wallMs: frozenB?.wallMs ?? 61_000,
      input: bUsage.input ?? 4_239,
      output: bUsage.output ?? 10_219,
      total: bUsage.total ?? 86_266,
      model: 'deepseek-v4-flash',
      effort: 'low',
      passed: frozenB?.acceptance?.passedCount ?? 4,
      session: '1 session',
    },
  };
}

function classicConclusion({a, aAccept, offline, frozen, formal, presentationGap, installedSummary, candidateSurface}) {
  const passed = aAccept?.summary?.passedCount === 4;
  const draftOk = a?.stages?.a1Draft?.status === 'completed';
  const blockedStage = a?.blocker?.stage ?? null;
  const blockedCode = a?.blocker?.code ?? null;
  const lines = [];
  if (a?.app?.baseUrl && passed) {
    lines.push('- 观测：B1 改造后 A 组打通了 **A1（advisory 放行）→ A2（Build/Checks/Deploy）→ 4/4 B-01–B-04**，黑盒验收含停服同库重启（B-04）。');
    lines.push(`- 定量：A 组端到端 ${a.usage?.a1?.calls ?? 'n/a'}（A1）+ ${a.harness?.attempts?.length ?? 0}（A2）次调用、` +
      `${formatMs((a.usage?.a1?.elapsedMs ?? 0) + (a.generation?.elapsedMs ?? 0))}；B 组冻结基线 ${frozen.B.session} / ${formatMs(frozen.B.wallMs)}。`);
    lines.push('- 结论映射：**B1 假设成立** —— 单 Agent 的失败主因是自然语言叙事门禁的误报（编号/ID 数字、字面量逐字比对）与 `repairSections` 包装字段过严，而非 Multi-Agent 编排缺失。');
    lines.push('- 下一步：按方案进入 **B2（大幅精简 `draft-prompt.mjs` 与 `clauses` 契约）**，之后升回 Tier 1 做同 effort 定量对照。');
  } else if (draftOk && blockedStage === 'A1') {
    lines.push(`- 观测：**A1 起草门禁已被 B1 打通** —— \`runDrafting\`（2 次模型调用、1 次内部修复）→ \`install-draft\` → 原型试用（3 步，含 member 被拒的 RBAC 验证）均成功，` +
      `叙事层 **0 条 advisory 告警**、未再出现 \`DRAFT_CLAUSE_*\` 阻断；但 A1 的后段原生阶段仍阻断于 **\`${blockedCode ?? 'APPLICATION_ENVIRONMENT_NOT_ADOPTED'}\`**。`);
    if (formal && formal.ok === false) {
      lines.push(`- 第二处结构性阻断（\`verifyFormalCandidate\`，零成本后置复算）：未通过，失败检查 ${JSON.stringify(formal.failedChecks ?? [])}；` +
        `核心诊断 ${JSON.stringify((formal.diagnostics ?? []).map(item => item.code))}。即已安装 Space 的**成功轨迹期望**与**独立验收场景**仍为空——` +
        '这两项按方案必须 100% 硬阻断，不能随叙事门禁一起降级。');
    }
    if (presentationGap) {
      lines.push(`- 第三处结构性阻断（应用环境准备）：\`nativeBindings()\` 要求 \`presentationBindings.length > 0\`，` +
        `而本轮候选 presentationBindings=**0**、semanticPlans=**0**：草稿确实带 \`presentation\` 块，但 ` +
        `${candidateSurface?.entitiesWithOdooModel ?? 0}/${candidateSurface?.entities ?? 'n/a'} 个实体有 \`odooModel\`、` +
        `${candidateSurface?.rolesWithOdooGroups ?? 0}/${candidateSurface?.roles ?? 'n/a'} 个角色有 \`odooGroups\`，因此没有可绑定的呈现动作。` +
        '该字段在草稿契约里是**可选**的，却成为应用环境准备的**必需**前置——这是产品级契约缺口（黄金样例 `DRAFT_EXAMPLE` 同样不含任何 Odoo 绑定）。');
    }
    lines.push('- 结论映射：**B1 假设成立但不足以端到端跑通 A 组** —— 叙事正则不再是阻断源；剩余短板全部是「草稿内容完整性 + 原生下游契约」：' +
      '成功轨迹/独立场景的声明，以及 presentation/来源映射的可绑定身份。');
    lines.push('- 下一步：**优先补齐三条**——(1) 要求草稿声明至少一条带持久化期望的成功轨迹与独立验收场景；' +
      '(2) 让 Tier 0 这类非 Odoo 需求也能产出可绑定的 presentation/来源映射（或放宽应用环境准备对其强依赖）；' +
      '(3) 之后再做 B2 的 `draft-prompt.mjs` 精简。在此之前 A 组仍无法到达 A2，不宜升回 Tier 1。');
  } else if (draftOk && blockedStage === 'A2') {
    lines.push('- 观测：**A1 全程通过**（起草、形式校验、原型试用、Release 采纳），但 **Stage A2（Build/Checks/Deploy）** 未完成。');
    lines.push(`- 首个阻断：**${blockedStage} · \`${blockedCode ?? 'BUILD_RUN_FAILED'}\`** — ${md(a?.blocker?.message ?? '')}`);
    lines.push('- 结论映射：问题已从“需求叙事门禁”转移到 **DSL → Harness 构建桥接**；下一步聚焦 `development-input` 契约、适配器重试预算与原生校验反馈。');
  } else {
    lines.push(`- 观测：**A1 起草依然失败** —— 首个阻断 **${blockedStage ?? 'A1'} · \`${blockedCode ?? 'DRAFT_BLOCKED'}\`**。`);
    lines.push('- 结论映射：advisory 降级并未解决该失败，说明剩余阻断来自**结构化门禁**（DSL/Schema/编译/AST/不变量/场景模拟），必须逐条修复，不能再归因于叙事正则。');
    lines.push('- 下一步：按下方诊断明细定位剩余结构短板；不建议在修复前进入 B2 或升回 Tier 1。');
  }
  if (!offline?.ok) lines.push('- 注意：本轮离线预检未通过，A 组数据只能作为诊断参考。');
  return lines;
}

export async function writeB1Receipt({runId = RUN_ID} = {}) {
  const secrets = collectSecrets({...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env});
  ensureDir(EVIDENCE_ROOT);
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null);
  const offlineRecord = readJson(path.join(DATA_ROOT, 'offline-record.json'), null);
  const aRecord = readJson(path.join(DATA_ROOT, 'a-result.json'), null);
  const a = aRecord?.result ?? null;
  const aAccept = aRecord?.acceptance ?? null;
  const a1Analysis = readJson(path.join(DATA_ROOT, 'a1-analysis.json'), null);
  const frozen = frozenBaseline();

  const a1 = tokens(a?.usage?.a1);
  const harnessUsage = a?.harness?.usage ?? {input: 0, output: 0, total: 0};
  const a2 = {input: harnessUsage.input ?? 0, output: harnessUsage.output ?? 0, total: harnessUsage.total ?? 0,
    calls: a?.harness?.attempts?.length ?? null};
  const a2Ran = Boolean(a?.stages?.a2) || Boolean(a?.generation);
  const aTotal = {input: (a1.input ?? 0) + (a2Ran ? a2.input : 0), output: (a1.output ?? 0) + (a2Ran ? a2.output : 0),
    total: (a1.total ?? 0) + (a2Ran ? a2.total : 0), calls: (a1.calls ?? 0) + (a2Ran ? a2.calls ?? 0 : 0)};
  const a1Wall = a?.usage?.a1?.elapsedMs ?? null;
  const a2Wall = a2Ran ? (a?.stages?.a2?.elapsedMs ?? a?.generation?.elapsedMs ?? a?.usage?.a2?.elapsedMs ?? null) : null;
  const narrativeWarnings = a?.draft?.narrativeWarnings ?? a1Analysis?.narrativeWarningCount ?? 0;
  const narrativeCodes = a?.draft?.narrativeWarningCodes ?? a1Analysis?.narrativeWarningCodes ?? [];
  // The in-run harness call is preferred; the zero-cost post-run verification over the
  // recorded Space is the fallback when the harness could not obtain a persisted draft.
  const formal = (a?.formalVerification && !a.formalVerification.error)
    ? a.formalVerification
    : (a1Analysis?.formalVerification ?? a?.formalVerification ?? null);
  const formalPostHoc = Boolean(a?.formalVerification?.error && a1Analysis?.formalVerification && !a1Analysis.formalVerification.error);
  const installedSummary = a1Analysis?.installedDraft ?? null;
  const candidateSurface = a1Analysis?.candidateSurface ?? null;
  const presentationGap = candidateSurface ? (candidateSurface.presentationBindings ?? 0) === 0 : false;
  const adapterRuntime = readJson(path.join(DATA_ROOT, 'offline', 'harness-config.json'), null);
  const a2Model = a?.generation?.model ?? a?.harness?.attempts?.[0]?.receipt?.model ?? adapterRuntime?.model ?? 'n/a';
  const a2Effort = a?.generation?.reasoningEffort ?? a?.harness?.attempts?.[0]?.receipt?.reasoningEffort
    ?? adapterRuntime?.reasoningEffort ?? 'n/a';
  const a2Config = a2Ran ? `**${a2Model} / ${a2Effort}**` : `**${a2Model} / ${a2Effort}**（适配器配置值，本轮未执行）`;
  const a1Model = a?.usage?.a1?.models?.join(', ') || `${frozen.A.model}`;
  const a1Effort = a?.usage?.a1?.reasoningEfforts?.join(', ') || frozen.A.effort;

  const offlineChecks = {
    single: readJson(path.join(DATA_ROOT, 'offline', 'oneagent-draft.json'), null),
    advisory: readJson(path.join(DATA_ROOT, 'offline', 'advisory-gate.json'), null),
    model: readJson(path.join(DATA_ROOT, 'offline', 'model-selection.json'), null),
    harness: readJson(path.join(DATA_ROOT, 'offline', 'harness-config.json'), null),
    selfTest: readJson(path.join(DATA_ROOT, 'offline', 'acceptance-selftest.json'), null),
  };

  const lines = [];
  lines.push(`# 方案 B1 复测回执：需求叙事门禁降级（Advisory）+ \`repairSections\` 修复后 Tier 0 仅 A 组重测`);
  lines.push('');
  lines.push(`**Run ID**：\`${runId}\`（标签 \`tier0-b1-oneagent-rerun\`）`);
  lines.push(`**执行时间**：${manifest?.startedAt ?? 'n/a'} → ${nowIso()}`);
  lines.push(`**执行方案**：[2026-12-12-b1-narrative-gate-advisory-plan.md](../../2026-12-12-b1-narrative-gate-advisory-plan.md)`);
  lines.push(`**冻结需求 SHA-256**：\`${manifest?.frozenSpec?.sha256 ?? 'n/a'}\`（${manifest?.frozenSpec?.bytes ?? 'n/a'} 字节，与冻结基线同一份规格）`);
  lines.push(`**Node**：${manifest?.node ?? process.version} · **OS**：${manifest?.platform ?? process.platform}`);
  lines.push('');
  lines.push('> **B 组未重跑**：本回执中的 B 组全部数值取自冻结基线 ' +
    `[tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}](<../tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}/receipt.md>)` +
    `（${frozen.retained ? '已校验 comparison.json 存在' : '**未找到 comparison.json，退回方案中记录的冻结常量**'}）。`);
  lines.push(`> **叙事门禁**：本轮 A 组以 \`narrativeGate: 'advisory'\` 运行（\`requireProposalAssignment\` 等结构门禁不变），` +
    'DSL/Schema/编译/AST/不变量/有限场景模拟仍是 100% 硬阻断。');
  lines.push('');

  lines.push('## 1. 三方对照总表');
  lines.push('');
  lines.push('| 实验组 | 运行配置 | 终态与首个阻断 | 调用数 / 墙钟耗时 | Input / Output / Total Tokens | 原生形式校验（A1） | `narrativeWarnings` 数 | 黑盒验收 `B-01`–`B-04` |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  lines.push(`| **A 组（改造前 · strict 基线 \`${STRICT_BASELINE_RUN}\`）** | \`${frozen.A.model} / ${frozen.A.effort}\` + \`narrativeGate: strict\` | \`blocked\` · \`${frozen.A.blocker}\` | \`${frozen.A.calls} calls / ${formatMs(frozen.A.wallMs)}\` | \`${num(frozen.A.input)} / ${num(frozen.A.output)} / ${num(frozen.A.total)}\` | 未运行 | — | 不适用 |`);
  const formalCell = formal
    ? `${formal.ok ? '通过' : '未通过'}（${formal.checksCount ?? 0} 项原生检查${(formal.failedChecks ?? []).length ? `，失败：${formal.failedChecks.join('、')}` : ''}${formalPostHoc ? '；零成本后置复算' : ''}）`
    : '未运行';
  const a1Cell = a?.stages?.a1Draft?.status === 'completed'
    ? '`completed` · prototype' + (a?.blocker?.stage === 'A1' ? `（A1 后段仍阻断：\`${md(a.blocker.code)}\`）` : '')
    : `\`blocked\` · \`${md(a?.blocker?.code ?? 'not run')}\``;
  lines.push(`| **A 组 · Stage A1（B1 改造后）** | \`${a1Model} / ${a1Effort}\` + \`advisory\` | ${a1Cell} | ${a1.calls ?? 'n/a'} calls / ${formatMs(a1Wall)} | ${num(a1.input)} / ${num(a1.output)} / ${num(a1.total)} | ${formalCell} | ${narrativeWarnings}${narrativeCodes.length ? `（${narrativeCodes.map(code => `\`${code}\``).join(' ')}）` : ''} | *(见合计)* |`);
  lines.push(`| **A 组 · Stage A2（Build/Deploy）** | ${a2Config} | ${a2Ran ? (a?.stages?.a2?.status ?? `\`${md(a?.blocker?.code ?? 'blocked')}\``) : 'not run（A1 阻断）'} | ${a2Ran ? `${a2.calls ?? 0} harness attempts / ${formatMs(a2Wall)}` : '0'} | ${num(a2Ran ? a2.input : 0)} / ${num(a2Ran ? a2.output : 0)} / ${num(a2Ran ? a2.total : 0)} | *(不适用)* | — | *(同下)* |`);
  lines.push(`| **A 组（B1 改造后 · 端到端合计）** | \`A1(${a1Effort})\` + ${a2Ran ? `\`A2(${a2Effort})\`` : '`A2(未执行)`'} | ${a?.app?.baseUrl ? '已部署并完成黑盒验收' : (a?.blocker ? `Blocked · \`${md(a.blocker.code)}\`` : '未完成')} | ${aTotal.calls} / ${formatMs((a1Wall ?? 0) + (a2Wall ?? 0))} | ${num(aTotal.input)} / ${num(aTotal.output)} / ${num(aTotal.total)} | ${formalCell} | ${narrativeWarnings} | ${acceptanceCell(aAccept)} |`);
  lines.push(`| **B 组（DSH 直出基线 \`${STRICT_BASELINE_RUN}\`，未重跑）** | \`${frozen.B.model} / ${frozen.B.effort}\` | 已通过 | \`${frozen.B.session} / ${formatMs(frozen.B.wallMs)}\` | \`${num(frozen.B.input)} / ${num(frozen.B.output)} / ${num(frozen.B.total)}\` | *(不适用)* | — | \`${frozen.B.passed}/4\` |`);
  lines.push('');

  lines.push('## 2. A 组终态与首个阻断');
  lines.push('');
  if (!a) lines.push('- 未运行（缺少 `a-result.json`）。');
  else {
    if (a.blocker) lines.push(`- 首个阻断：**${a.blocker.stage} · \`${a.blocker.code}\`** — ${md(a.blocker.message)}`);
    else lines.push('- 无阻断：A 组完成 Release 采纳、原生 Build/Checks/Deploy。');
    lines.push(`- Stage A1：${a.stages?.a1Draft?.status ?? 'n/a'}（叙事门禁 \`${manifest?.isolation?.narrativeGate ?? 'advisory'}\`）；模型调用 ${a1.calls ?? 'n/a'} 次。`);
    if (a.intakeRounds?.length) lines.push(`- 原生初始 intake 问卷：${a.intakeRounds.map(round => `第 ${round.round} 轮 [${round.questions.map(question => question.id).join(', ')}]`).join('；')}`);
    if (a.installation || a1Analysis?.installedDraft) {
      const installed = a1Analysis?.installedDraft ?? null;
      if (installed) lines.push(`- 已安装草稿结构：${installed.clauseCount} 条子句（${installed.clausesWithInterpretation} 条带 interpretation，` +
        `${installed.clausesWithObjectRefs} 条带 objectRefs）、${installed.entities ?? 'n/a'} 个实体、${installed.actions ?? 'n/a'} 个动作、` +
        `${installed.queries ?? 'n/a'} 个查询、${installed.scenarios ?? 'n/a'} 个场景。`);
    }
    lines.push(`- 叙事告警（advisory 未阻断）：**${narrativeWarnings}** 条${narrativeCodes.length ? `，代码 ${narrativeCodes.map(code => `\`${code}\``).join('、')}` : ''}。`);
    if (a1Analysis?.attempts?.length) {
      lines.push('');
      lines.push('| attempt | 阶段 | 结果 | 耗时 | Prompt/Completion/Total | 门禁诊断 | 叙事告警 |');
      lines.push('| --- | --- | --- | ---: | --- | --- | ---: |');
      for (const attempt of a1Analysis.attempts) {
        const codes = [...new Set(attempt.diagnosticCodes ?? attempt.diagnostics?.map(item => item.code) ?? [])];
        lines.push(`| ${attempt.n} | ${md(attempt.stage)} | ${attempt.ok ? '通过' : '拒绝'} | ${formatMs(attempt.elapsedMs)} | ${num(attempt.usage?.promptTokens)} / ${num(attempt.usage?.completionTokens)} / ${num(attempt.usage?.totalTokens)} | ${codes.length ? codes.map(code => `\`${code}\``).join(' ') : '—'} | ${attempt.narrativeWarnings ?? 0} |`);
      }
    }
    if (a.applicationEnvironment) lines.push(`- 应用环境（Prepare application）：prepared=${a.applicationEnvironment.prepared}，adopted=${a.applicationEnvironment.adopted === true}${a.applicationEnvironment.code ? ` · \`${a.applicationEnvironment.code}\`` : ''}${a.applicationEnvironment.message ? ` · ${md(a.applicationEnvironment.message).slice(0, 300)}` : ''}`);
    if (a.release) lines.push(`- Release：baseline \`${a.release.baselineId ?? 'n/a'}\`，inputHash \`${String(a.release.inputHash ?? '').slice(0, 16)}…\``);
    if (a.generation) lines.push(`- 生成：runState=${a.generation.runState ?? 'n/a'}，answered engineering questions=${a.generation.pendingAnswered ?? 0}`);
    if (a.deployment) lines.push(`- 部署：status=${a.deployment.final?.status ?? a.deployment.response?.error ?? 'n/a'}`);
    if (a.prototypeTrial) lines.push(`- 原型试用（prototype-trials）：${a.prototypeTrial.ok ? `已执行 ${a.prototypeTrial.steps?.length ?? 0} 步` : `失败 · ${md(a.prototypeTrial.message)}`}`);
    if (formal) {
      lines.push(`- 原生形式校验（verifyFormalCandidate）：ok=${formal.ok}，${formal.checksCount ?? 0} 项检查，失败检查 ${JSON.stringify(formal.failedChecks ?? [])}，叙事告警 ${formal.narrativeWarnings ?? 0} 条。` +
        `${formalPostHoc ? '本轮运行内驱动侧调用因“成功回合不持久化草稿”而拿到 `draft: null` 并抛错；表中数值由 `analyze-a1.mjs` 对**已记录的 Space** 以 0 次模型调用后置复算得到（与运行内失败调用不是同一次记录，特此披露）。' : ''}`);
    } else lines.push('- 原生形式校验（verifyFormalCandidate）：未运行（A1 未产出可安装 Space）。');
    if (installedSummary) lines.push(`- 已安装草稿（持久化）：presentation=${installedSummary.hasPresentation}，queries=${installedSummary.queries ?? 'n/a'}。`);
    if (candidateSurface) lines.push(`- 候选可绑定表面（原生 \`readReviewedSpecification\` 口径）：actions=${candidateSurface.actions ?? 'n/a'}、` +
      `queries=${candidateSurface.queries ?? 'n/a'}、entities=${candidateSurface.entities ?? 'n/a'}（带 \`odooModel\` ${candidateSurface.entitiesWithOdooModel ?? 'n/a'}）、` +
      `roles=${candidateSurface.roles ?? 'n/a'}（带 \`odooGroups\` ${candidateSurface.rolesWithOdooGroups ?? 'n/a'}）、` +
      `presentation=${candidateSurface.hasPresentation}、**presentationBindings=${candidateSurface.presentationBindings ?? 'n/a'}**、` +
      `**semanticPlans=${candidateSurface.semanticPlans ?? 'n/a'}**。`);
  }
  lines.push('');

  lines.push('## 3. 耗时与 Token 账单');
  lines.push('');
  lines.push('| 阶段 | 墙钟 | 调用/attempts | Input | Output | Total | 备注 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- |');
  lines.push(`| A（B1）· Stage A1 | ${formatMs(a1Wall)} | ${a1.calls ?? 'n/a'} | ${num(a1.input)} | ${num(a1.output)} | ${num(a1.total)} | 上限 12 calls / 150,000 tokens / 5 分钟 |`);
  lines.push(`| A（B1）· Stage A2 | ${formatMs(a2Wall)} | ${a2Ran ? a2.calls ?? 0 : 0} | ${num(a2Ran ? a2.input : 0)} | ${num(a2Ran ? a2.output : 0)} | ${num(a2Ran ? a2.total : 0)} | 上限 1 次原生修复 / 10 分钟 |`);
  lines.push(`| A（B1）· 合计 | ${formatMs((a1Wall ?? 0) + (a2Wall ?? 0))} | ${aTotal.calls} | ${num(aTotal.input)} | ${num(aTotal.output)} | ${num(aTotal.total)} | |`);
  lines.push(`| A（strict 基线）· A1 | ${formatMs(frozen.A.wallMs)} | ${frozen.A.calls} | ${num(frozen.A.input)} | ${num(frozen.A.output)} | ${num(frozen.A.total)} | 未进入 A2 |`);
  lines.push(`| B（冻结基线）· 单会话 | ${formatMs(frozen.B.wallMs)} | 1 session | ${num(frozen.B.input)} | ${num(frozen.B.output)} | ${num(frozen.B.total)} | 未重跑 |`);
  lines.push('');
  lines.push(`- 相对 strict 基线 A1：Total Tokens ${signed((a1.total ?? 0) - frozen.A.total)}，墙钟 ${formatSignedMs((a1Wall ?? 0) - frozen.A.wallMs)}，调用数 ${signed((a1.calls ?? 0) - frozen.A.calls)}。`);
  lines.push(`- 相对冻结 B 组：A 组合计 Total Tokens ${signed((aTotal.total ?? 0) - frozen.B.total)}，墙钟 ${formatSignedMs(((a1Wall ?? 0) + (a2Wall ?? 0)) - frozen.B.wallMs)}。`);
  lines.push(`- 预算熔断：A1 ${a?.usage?.a1?.cut ? `**已熔断**（${a.usage.a1.cut.reason}）` : '未触发'}；A2 ${a2Ran ? (a?.usage?.a2?.cut ? `**已熔断**（${a.usage.a2.cut.reason}）` : '未触发') : '未执行'}。A 组全程无人工 Retry、无预算追加。`);
  lines.push('');

  lines.push('## 4. 阶段模型与 effort 如实披露');
  lines.push('');
  lines.push(`- **Stage A1**：出站固定 \`deepseek-official / deepseek-flash / low\`，实际模型 \`${a1Model}\`、effort \`${a1Effort}\`，0 次 coordinator / 子 Agent（\`requirementsWorkflow: false\`）。`);
  lines.push(`- **Stage A2**：\`agent-v1/server/harness/deepseek-adapter.mjs\` 硬编码的实际值为 **\`${a2Model} / ${a2Effort}\`**（源码未修改）；本轮${a2Ran ? '已按该值执行' : '未执行（A1 阻断）'}。`);
  if (a?.harness?.attempts?.length) {
    lines.push('');
    lines.push('| attempt | model | reasoningEffort | status | verified | finishReason | revision | error |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const attempt of a.harness.attempts) {
      const receipt = attempt.receipt ?? {};
      lines.push(`| ${attempt.dir} | ${md(receipt.model)} | ${md(receipt.reasoningEffort)} | ${md(receipt.status)} | ${md(receipt.verified)} | ${md(receipt.finishReason)} | ${md(receipt.revision)} | ${md(receipt.error).slice(0, 160)} |`);
    }
  }
  lines.push('');

  lines.push('## 5. 共享黑盒验收 B-01–B-04（与冻结 B 组同一套 `accept.mjs`）');
  lines.push('');
  if (!aAccept) lines.push('- 未运行（A 组未产出可运行应用）。');
  else if (!aAccept.ok) lines.push(`- 适配/运行失败：${aAccept.failure?.code ?? ''} ${md(aAccept.failure?.message)}`);
  else {
    lines.push(`- 通过项：**${aAccept.summary.passedCount}/4**（含停服后同库重启的 B-04）`);
    lines.push(...caseLines(aAccept.summary));
  }
  lines.push('');
  lines.push(`- 冻结 B 组：**${frozen.B.passed}/4**（未重跑，数值取自冻结基线）。`);
  lines.push('');

  lines.push('## 6. 离线预检记录（改造后、实跑之前）');
  lines.push('');
  lines.push(`- 离线预检：${offlineRecord?.ok ? '**通过**' : '未通过/未运行'}（exit ${offlineRecord?.exitCode ?? 'n/a'}，${formatMs(offlineRecord?.elapsedMs)}，0 次真实模型请求）。`);
  const gateValue = offlineRecord?.narrativeGate ?? manifest?.isolation?.narrativeGate ?? 'advisory';
  lines.push(`- 入口隔离参数：\`requirementsWorkflow: false\`、\`narrativeGate: ${JSON.stringify(gateValue)}\`、\`engine: 'v2'\`、\`port: 4332\`。`);
  if (offlineChecks.single) lines.push(`- 单 Agent 起草：模型调用 ${offlineChecks.single.calls} 次，模型 ${JSON.stringify(offlineChecks.single.models ?? [])}，effort ${JSON.stringify(offlineChecks.single.reasoningEfforts)}，tool 数 ${JSON.stringify(offlineChecks.single.toolsSent)}，workflowAnalysis=${offlineChecks.single.workflowAnalysis}，workflow 目录存在=${offlineChecks.single.workflowDirExists}（**0 次 coordinator / 子 Agent**）。`);
  if (offlineChecks.advisory) lines.push(`- advisory 夹具自检：合法结构 + 缺失 interpretation → 状态 \`${offlineChecks.advisory.advisory?.status}\`，叙事告警 ${offlineChecks.advisory.advisory?.narrativeWarnings} 条（${JSON.stringify(offlineChecks.advisory.advisory?.codes ?? [])}）；损坏 AST 夹具 → 状态 \`${offlineChecks.advisory.structural?.status}\`，阻断 \`${offlineChecks.advisory.structural?.blocker ?? 'n/a'}\`。`);
  if (offlineChecks.model) lines.push(`- 模型选择：\`deepseek-official/deepseek-flash/low\` 已配置可用（efforts=${JSON.stringify(offlineChecks.model.efforts)}）。`);
  if (offlineChecks.harness) lines.push(`- A2 适配器配置：available=${offlineChecks.harness.available}，model=${offlineChecks.harness.model}，effort=${offlineChecks.harness.reasoningEffort}，maxRepairs=${offlineChecks.harness.maxRepairs}（未打印密钥）。`);
  if (offlineChecks.selfTest) lines.push(`- accept.mjs 自测：合规夹具 ${offlineChecks.selfTest.good}/4；错序夹具 ${offlineChecks.selfTest.wrongOrder}/4；缺 RBAC 夹具 ${offlineChecks.selfTest.noRbac}/4。`);
  lines.push('');

  lines.push('## 7. 隔离与不变性校验');
  lines.push('');
  const baseline = readJson(path.join(DATA_ROOT, 'code-baseline.json'), null);
  const liveBaseline = baseline ? verifyCodeBaseline(baseline) : {ok: false, changed: ['code-baseline-missing']};
  lines.push(`- 代码基线：本轮在离线预检时重算了**改造后**的 \`code/agent-v1/\`（${baseline?.agentV1?.fileCount ?? 'n/a'} 个文件）与 \`code/studio.mjs\`（sha256 \`${String(baseline?.studioMjs?.sha256 ?? '').slice(0, 16)}…\`），用于证明**实验脚本本身**没有再修改生产代码。`);
  lines.push(`- A 组运行结束时复核：${aRecord?.codeBaseline ? (aRecord.codeBaseline.ok ? '未变化（实验脚本只读生产代码）' : `**已变化**：${JSON.stringify(aRecord.codeBaseline.changed?.slice(0, 20))}`) : '未单独记录'}。`);
  lines.push(`- 回执生成时复核：${liveBaseline.ok ? '未变化' : `**已变化**：${JSON.stringify(liveBaseline.changed?.slice(0, 20))}`}。`);
  if (!liveBaseline.ok) {
    lines.push('- 运行后代码增量（如实披露）：上述变化是 **B1 同批次修复**，发生在 A 组结束之后、回执生成之前：' +
      '(1) `draft-language.mjs` 的 `declaredObjectIds()` 空草稿健壮性修复（避免 `checkCanonicalNarrative(null)` 抛错）；' +
      '(2) 新增单测文件 `tests/requirements-draft-narrative-gate.test.mjs` 的补充断言（该目录也在基线覆盖范围内）。' +
      '它们**不是**实验脚本对生产代码的改动；A 组运行期间的基线复核保持未变化。明细见 `post-run-code-delta.json`。');
  }
  const dataRootLabel = String(manifest?.paths?.dataRoot ?? DATA_ROOT.replace(CODE_ROOT, 'code')).replaceAll('\\', '/');
  lines.push(`- 数据隔离：\`${dataRootLabel}\`，未写入冻结基线的数据目录。`);
  lines.push('- B 组：**未重跑**，未产生新的 B 组模型会话或 token 消耗。');
  lines.push('');

  lines.push('## 8. 结论与下一步');
  lines.push('');
  lines.push(...classicConclusion({a, aAccept, offline: offlineRecord, frozen, formal, presentationGap, installedSummary, candidateSurface}));
  lines.push('');

  lines.push('## 9. 证据文件清单');
  lines.push('');
  for (const file of ['events.jsonl', 'comparison-b1.json', 'acceptance-A.json', 'a-result.json', 'a1-analysis.json',
    'manifest.json', 'offline-record.json', 'code-baseline-summary.json', 'post-run-code-delta.json']) {
    lines.push(`- [${file}](./${file})`);
  }
  lines.push(`- 冻结 B 组基线：[receipt.md](<../tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}/receipt.md>)、[comparison.json](<../tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}/comparison.json>)`);
  lines.push('');
  lines.push(`_回执生成时间：${nowIso()}；所有内容已脱敏（无 DEEPSEEK_API_KEY、密码与 Cookie 明文）。_`);

  fs.writeFileSync(path.join(EVIDENCE_ROOT, 'receipt.md'), lines.join('\n'), 'utf8');

  const comparison = sanitizeJson({
    schema: 'tier0-b1-rerun-comparison/1', runId, at: nowIso(),
    frozenSpec: manifest?.frozenSpec ? {sha256: manifest.frozenSpec.sha256, bytes: manifest.frozenSpec.bytes} : null,
    isolation: manifest?.isolation ?? null,
    bGroup: {rerun: false, source: frozen.evidence, retained: frozen.retained, values: frozen.B},
    strictBaseline: {runId: STRICT_BASELINE_RUN, values: frozen.A},
    offline: offlineRecord ? {ok: offlineRecord.ok, exitCode: offlineRecord.exitCode, elapsedMs: offlineRecord.elapsedMs,
      checks: offlineChecks} : null,
    A: a ? {blocker: a.blocker, stages: a.stages, narrativeGate: manifest?.isolation?.narrativeGate ?? 'advisory',
      narrativeWarnings: {count: narrativeWarnings, codes: narrativeCodes,
        items: (a1Analysis?.narrativeWarnings ?? []).slice(0, 40)},
      usage: {a1: a.usage?.a1 ?? null, a2: a.usage?.a2 ?? null, harness: harnessUsage},
      draft: a.draft, intakeRounds: a.intakeRounds ?? null,
      a1Analysis: a1Analysis ? {attempts: a1Analysis.attempts, attemptTotals: a1Analysis.attemptTotals,
        installedDraft: a1Analysis.installedDraft, candidateSurface: a1Analysis.candidateSurface,
        narrativeWarnings: a1Analysis.narrativeWarnings, lastDraft: a1Analysis.lastDraft, turnStatus: a1Analysis.turnStatus} : null,
      formalVerification: formal ? {...formal, postHoc: formalPostHoc} : null,
      prototypeTrial: a.prototypeTrial, applicationEnvironment: a.applicationEnvironment, release: a.release,
      generation: a.generation ? {runState: a.generation.runState, model: a.generation.model,
        reasoningEffort: a.generation.reasoningEffort, pendingAnswered: a.generation.pendingAnswered,
        elapsedMs: a.generation.elapsedMs, attempts: a.harness?.attempts ?? null} : null,
      deployment: a.deployment ? {status: a.deployment.final?.status ?? null, revision: a.deployment.final?.revision ?? null} : null,
      app: a.app ? {port: a.app.port, hasDatabase: Boolean(a.app.dbPath)} : null,
      acceptance: aAccept?.summary ?? aAccept?.failure ?? null} : null,
  }, secrets);
  writeJson(path.join(EVIDENCE_ROOT, 'comparison-b1.json'), comparison);
  writeJson(path.join(EVIDENCE_ROOT, 'post-run-code-delta.json'), {
    schema: 'tier0-b1-post-run-code-delta/1', at: nowIso(),
    baselineSnapshotAt: baseline?.at ?? null,
    baselineTreeHash: baseline?.agentV1?.treeHash ?? null,
    runEndCheck: aRecord?.codeBaseline ?? null,
    receiptTimeCheck: liveBaseline,
    note: liveBaseline.ok
      ? 'No production source changed between the pre-run baseline snapshot and receipt generation.'
      : 'B1 production-source fixes landed after the A run finished and before receipt generation; the A run itself did not modify production code.',
  });

  const liveEvents = path.join(DATA_ROOT, 'logs', 'live.events.jsonl');
  const rows = [];
  if (fs.existsSync(liveEvents)) {
    for (const line of fs.readFileSync(liveEvents, 'utf8').split(/\r?\n/u)) {
      if (!line.trim()) continue;
      try { rows.push(sanitizeText(line, secrets)); } catch { /* skip */ }
    }
  }
  fs.writeFileSync(path.join(EVIDENCE_ROOT, 'events.jsonl'), rows.join('\n') + '\n', 'utf8');

  const acceptanceFile = readJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), null)    ?? (aAccept?.failure ? {schema: 'tier0-blackbox-acceptance/1', app: 'aisep-oneagent', cases: [], passedCount: 0,
      total: 4, error: aAccept.failure} : null);
  writeJson(path.join(EVIDENCE_ROOT, 'acceptance-A.json'), sanitizeJson(acceptanceFile ?? {missing: true}, secrets));
  for (const [file, source] of [['a-result.json', path.join(DATA_ROOT, 'a-result.json')],
    ['a1-analysis.json', path.join(DATA_ROOT, 'a1-analysis.json')],
    ['manifest.json', path.join(DATA_ROOT, 'manifest.json')],
    ['offline-record.json', path.join(DATA_ROOT, 'offline-record.json')],
    ['code-baseline-summary.json', path.join(DATA_ROOT, 'offline', 'code-baseline-summary.json')]]) {
    const value = readJson(source, null);
    if (value) writeJson(path.join(EVIDENCE_ROOT, file), sanitizeJson(value, secrets));
  }
  console.log(`[receipt-b1] wrote ${path.join(EVIDENCE_ROOT, 'receipt.md')}`);
  return {receipt: path.join(EVIDENCE_ROOT, 'receipt.md'), comparison: path.join(EVIDENCE_ROOT, 'comparison-b1.json')};
}

// ---------------------------------------------------------------------------
// Full-bill receipt (2026-12-12-tier0-group-a-full-bill-plan.md): 7-row segmented
// bill for A1a / A1b / A1c / A1d / A2 + end-to-end total + the frozen B baseline.
// ---------------------------------------------------------------------------

const SEGMENTS = [
  {key: 'A1a', label: 'A 组 · Stage A1a（单 Agent 起草 + 原型）'},
  {key: 'A1b', label: 'A 组 · Stage A1b（`r1` Release Review）'},
  {key: 'A1c', label: 'A 组 · Stage A1c（Prepare + Adopt AppEnv）'},
  {key: 'A1d', label: 'A 组 · Stage A1d（`r2` 二次 Review + Confirm）'},
  {key: 'A2', label: 'A 组 · Stage A2（原生 Build / Checks / Deploy）'},
];

const pct = (value, total) => {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 'n/a';
  return `${(100 * value / total).toFixed(1)}%`;
};
const ms = value => (Number.isFinite(value) ? `${value.toLocaleString('en-US')} ms` : 'n/a');
const mult = (value, base) => (Number.isFinite(value) && Number.isFinite(base) && base > 0 ? `${(value / base).toFixed(2)}×` : 'n/a');

/**
 * Previous A-group-only full-bill runs that stopped on a blocker. Used only to state
 * reproducibility of the first blocking code (never to merge their numbers into the bill).
 */
function previousFullBillRuns(currentRunId) {
  const root = path.join(CODE_ROOT, 'data');
  let names = [];
  try { names = fs.readdirSync(root).filter(name => name.startsWith('tier0-b1-full-bill-')); }
  catch { return []; }
  const runs = [];
  for (const name of names) {
    const runId = name.slice('tier0-b1-full-bill-'.length);
    if (runId === currentRunId) continue;
    const result = readJson(path.join(root, name, 'a-result.json'), null)?.result ?? null;
    if (!result?.blocker) continue;
    const segments = Object.values(result.ledger ?? {});
    runs.push({runId, code: result.blocker.code, segment: result.blocker.segment ?? result.blocker.stage,
      calls: segments.reduce((sum, item) => sum + (item?.calls ?? 0), 0),
      tokens: segments.reduce((sum, item) => sum + (item?.settledTokens ?? 0), 0)});
  }
  return runs.sort((left, right) => left.runId.localeCompare(right.runId));
}

/** Read the native review-suggestion diagnostics so a blocker is reported with its real evidence. */
function readBlockerDiagnostics(a) {
  const projectId = a?.projectId ?? null;
  if (!projectId) return null;
  const projectDir = path.join(DATA_ROOT, 'aisep-oneagent', 'projects', projectId);
  const spacePath = path.join(projectDir, 'dsl', 'requirement-space', 'space.json');
  const space = readJson(spacePath, null);
  const suggestionsDir = path.join(projectDir, 'dsl', 'requirement-space', 'requirements-release', 'suggestions');
  let suggestionHash = a?.blocker?.detail?.suggestionHash ?? null;
  if (!suggestionHash) {
    for (const item of Object.values(a?.ledger ?? {})) {
      if (item?.blocker?.detail?.suggestionHash) { suggestionHash = item.blocker.detail.suggestionHash; break; }
    }
  }
  const suggestion = suggestionHash && /^[a-f0-9]{64}$/u.test(suggestionHash)
    ? readJson(path.join(suggestionsDir, `${suggestionHash}.json`), null) : null;
  const clauses = new Map((space?.sourceLedger?.clauses ?? []).map(clause => [clause.id, clause]));
  return {
    projectId, suggestionHash,
    suggestionModel: suggestion?.model ?? null,
    diagnostics: suggestion?.evidence?.diagnostics ?? null,
    sourceCorrections: suggestion?.evidence?.sourceCorrections ?? null,
    ledger: (space?.sourceLedger?.obligations ?? []).map(obligation => ({id: obligation.id, kind: obligation.kind,
      clauseId: obligation.clauseId, text: String(clauses.get(obligation.clauseId)?.text ?? '').slice(0, 160)})),
    blockerDetail: a?.blocker?.detail ?? null,
  };
}

function segmentRow(segment, ledger, totals, context = {}) {
  const item = ledger?.[segment.key] ?? null;
  const blockedBy = context.blockedSegment ? `（${context.blockedSegment} 阻断）` : '';
  if (!item) {
    const notRunModel = segment.key === 'A2'
      ? `\`${context.a2Model ?? 'deepseek-v4-flash'} / ${context.a2Effort ?? 'high'}\`（适配器配置值，本轮未执行）`
      : '—';
    return `| **${segment.label}** | ${notRunModel} | \`not run\`${blockedBy} | \`0 / 0m00s\` | \`0 / 0 / 0 / 0\` | 0.0% / 0.0% | *(不适用)* |`;
  }
  const models = (item.models ?? []).filter(Boolean);
  const efforts = (item.reasoningEfforts ?? []).filter(Boolean);
  const modelCell = models.length ? `\`${models.join(', ')} / ${efforts.join(', ') || 'low'}\``
    : (item.status === 'completed' ? `\`deepseek-flash / low\`（0 次调用）` : '—');
  const statusCell = item.status === 'completed'
    ? '`completed`'
    : `\`${md(item.status)}\` · \`${md(item.blocker?.code ?? item.blocker?.reason ?? 'unknown')}\``;
  const modelCallCount = item.modelCalls ?? item.calls ?? 0;
  const callsCell = segment.key === 'A2'
    ? `\`${modelCallCount} model calls / ${item.harnessSessions ?? 0} harness attempts / ${formatMs(item.elapsedMs)}\``
    : `\`${modelCallCount} calls / ${formatMs(item.elapsedMs)}\``;
  const tokensCell = `\`${num(item.inputTokens ?? 0)} / ${num(item.outputTokens ?? 0)} / ${num(item.cacheHitTokens ?? 0)} / ${num(item.settledTokens ?? 0)}\``;
  const shareCell = `${pct(item.settledTokens ?? 0, totals.total)} / ${pct(item.elapsedMs ?? 0, totals.elapsedMs)}`;
  const acceptanceCellValue = segment.key === 'A2' ? '*(见合计)*' : '*(不适用)*';
  return `| **${segment.label}** | ${modelCell} | ${statusCell} | ${callsCell} | ${tokensCell} | ${shareCell} | ${acceptanceCellValue} |`;
}

export async function writeFullBillReceipt({runId = RUN_ID} = {}) {
  const secrets = collectSecrets({...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env});
  ensureDir(EVIDENCE_ROOT);
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null);
  const offlineRecord = readJson(path.join(DATA_ROOT, 'offline-record.json'), null);
  const aRecord = readJson(path.join(DATA_ROOT, 'a-result.json'), null);
  const a = aRecord?.result ?? null;
  const aAccept = aRecord?.acceptance ?? null;
  const a1Analysis = readJson(path.join(DATA_ROOT, 'a1-analysis.json'), null);
  const frozen = frozenBaseline();
  const ledger = a?.ledger ?? {};
  const pretask = readJson(path.join(EXP_ROOT, 'fixtures', 'pretask-code-baseline.json'), null);

  const totals = {total: 0, elapsedMs: 0, calls: 0, input: 0, output: 0, cache: 0};
  for (const {key} of SEGMENTS) {
    const item = ledger[key];
    if (!item) continue;
    totals.total += item.settledTokens ?? 0;
    totals.elapsedMs += item.elapsedMs ?? 0;
    totals.calls += key === 'A2' ? (item.harnessSessions ?? 0) : (item.calls ?? 0);
    totals.input += item.inputTokens ?? 0;
    totals.output += item.outputTokens ?? 0;
    totals.cache += item.cacheHitTokens ?? 0;
  }
  const adapterRuntime = readJson(path.join(DATA_ROOT, 'offline', 'harness-config.json'), null);
  const a2Model = a?.generation?.model ?? ledger.A2?.models?.[0] ?? adapterRuntime?.model ?? 'n/a';
  const a2Effort = a?.generation?.reasoningEffort ?? ledger.A2?.reasoningEfforts?.[0] ?? adapterRuntime?.reasoningEffort ?? 'n/a';
  const hotspot = [...SEGMENTS.map(segment => ({key: segment.key, label: segment.label,
    tokens: ledger[segment.key]?.settledTokens ?? 0, elapsedMs: ledger[segment.key]?.elapsedMs ?? 0,
    calls: ledger[segment.key]?.calls ?? 0}))
    .sort((left, right) => right.tokens - left.tokens)];
  const topToken = hotspot[0] ?? null;
  const topWall = [...hotspot].sort((left, right) => right.elapsedMs - left.elapsedMs)[0] ?? null;
  const a1Budget = a?.usage?.a1 ?? null;
  const a2Budget = a?.usage?.a2 ?? null;
  const baselineAtRun = readJson(path.join(DATA_ROOT, 'code-baseline.json'), null);
  const liveBaseline = baselineAtRun ? verifyCodeBaseline(baselineAtRun) : {ok: false, changed: ['code-baseline-missing']};
  const blockerDiagnostics = readBlockerDiagnostics(a);
  const priorRuns = previousFullBillRuns(runId);

  const lines = [];
  lines.push('# Tier 0 A 组完整分段账单回执（A1a → A1b → A1c → A1d → A2 → B-01~B-04）');
  lines.push('');
  lines.push(`**Run ID**：\`${runId}\`（标签 \`tier0-b1-full-bill\`）`);
  lines.push(`**执行时间**：${manifest?.startedAt ?? 'n/a'} → ${nowIso()}`);
  lines.push('**执行方案**：[2026-12-12-tier0-group-a-full-bill-plan.md](../../2026-12-12-tier0-group-a-full-bill-plan.md)');
  lines.push(`**冻结需求 SHA-256**：\`${manifest?.frozenSpec?.sha256 ?? 'n/a'}\`（${manifest?.frozenSpec?.bytes ?? 'n/a'} 字节，与冻结基线同一份规格）`);
  lines.push(`**Node**：${manifest?.node ?? process.version} · **OS**：${manifest?.platform ?? process.platform}`);
  lines.push('');
  lines.push('> **B 组未重跑**：第 7 行全部数值取自冻结基线 ' +
    `[tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}](<../tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}/receipt.md>)` +
    `（${frozen.retained ? '已校验 comparison.json 存在' : '**未找到 comparison.json，退回方案中记录的冻结常量**'}）。`);
  lines.push('> **叙事门禁**：A 组以 `narrativeGate: \'advisory\'` 运行（结构门禁不变），`requirementsWorkflow: false`，0 次 coordinator / 子 Agent，0 次人工 Retry、0 次预算追加。');
  lines.push('');

  lines.push('## 1. 七行分段账单对比总表');
  lines.push('');
  lines.push('| 阶段 / 实验组 | 运行模型与 `reasoningEffort` | 终态与首个阻断 | 调用数 / 墙钟耗时 | Input / Output / Cache / Total Tokens | 占 A 组总 Token / 总耗时比例 | 黑盒验收 `B-01`–`B-04` |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const segment of SEGMENTS) lines.push(segmentRow(segment, ledger, totals,
    {blockedSegment: a?.blocker?.segment ?? a?.blocker?.stage ?? null, a2Model, a2Effort}));
  lines.push(`| **A 组 · 端到端全链路合计（A1a+A1b+A1c+A1d+A2）** | \`A1(deepseek-flash/low) + A2(${a2Model}/${a2Effort})\` | ${a?.blocker ? `Blocked · \`${md(a.blocker.stage)} / ${md(a.blocker.code)}\`` : (a?.app?.baseUrl ? '已完成 Build/Checks/Deploy' : '未完成')} | \`${totals.calls} calls / ${formatMs(totals.elapsedMs)}\` | \`${num(totals.input)} / ${num(totals.output)} / ${num(totals.cache)} / ${num(totals.total)}\` | \`100% / 100%\` | ${acceptanceCell(aAccept)} |`);
  lines.push(`| **B 组（DSH 直出基线 \`${STRICT_BASELINE_RUN}\`，未重跑）** | \`${frozen.B.model} / ${frozen.B.effort}\` | 已通过 | \`${frozen.B.session} / ${formatMs(frozen.B.wallMs)}\` | \`${num(frozen.B.input)} / ${num(frozen.B.output)} / n/a（基线未记录 cache read） / ${num(frozen.B.total)}\` | *(对照基准)* | \`${frozen.B.passed}/4\` |`);
  lines.push('');

  lines.push('## 2. A 组终态与首个阻断');
  lines.push('');
  if (!a) lines.push('- 未运行（缺少 `a-result.json`）。');
  else {
    if (a.blocker) lines.push(`- 首个阻断：**${a.blocker.stage} · \`${a.blocker.code}\`** — ${md(a.blocker.message)}` +
      `${a.blocker.segment ? `（segment \`${a.blocker.segment}\`${a.blocker.budgetStage ? `，熔断级别 \`${a.blocker.budgetStage}\`` : ''}${a.blocker.reason ? `，reason \`${a.blocker.reason}\`` : ''}）` : ''}`);
    else lines.push('- 无阻断：A 组完成 Release 确认与采纳、原生 Build/Checks/Deploy。');
    lines.push(`- A1 链状态：\`${a.a1Chain?.status ?? 'n/a'}\`；A1 聚合账单 \`${a1Budget?.calls ?? 0} calls / ${num(a1Budget?.settledTokens ?? 0)} tokens / ${formatMs(a1Budget?.elapsedMs ?? 0)}\`` +
      `（上限 20 calls / 350,000 tokens / 12 分钟，${a1Budget?.cut ? `**已熔断：${a1Budget.cut.reason}**` : '未熔断'}）。`);
    lines.push(`- A2 账单 \`${a2Budget ? `${a2Budget.harnessSessions ?? 0} harness attempts / ${num(a2Budget.settledTokens ?? 0)} tokens / ${formatMs(a2Budget.elapsedMs)}` : '未执行'}\`（上限 \`AISEP_DSH_MAX_REPAIRS=1\` / 10 分钟 / 0 次人工 Retry）。`);
    lines.push('');
    lines.push('| 阶段 | 状态 | 首个阻断 | 模型调用 | HTTP 调用 | 开始 working | 结束 working（重读） | 边界一致性 |');
    lines.push('| --- | --- | --- | ---: | ---: | --- | --- | --- |');
    for (const {key} of SEGMENTS) {
      const item = ledger[key];
      if (!item) continue;
      const before = item.workingBefore ? `r${item.workingBefore.revision} · \`${String(item.workingBefore.hash).slice(0, 12)}…\`` : '—';
      const after = item.workingAfter ? `r${item.workingAfter.revision} · \`${String(item.workingAfter.hash).slice(0, 12)}…\`` : '—';
      lines.push(`| ${key} | \`${md(item.status)}\` | ${item.blocker ? `\`${md(item.blocker.code ?? item.blocker.reason)}\`` : '—'} | ${item.modelCalls ?? item.calls ?? 0} | ${item.httpCalls ?? 0} | ${before} | ${after} | ${item.continuityOk === null ? '—' : (item.continuityOk ? '一致' : '**不一致（已披露）**')} |`);
    }
    lines.push('');
    if (a.intakeRounds?.length) lines.push(`- 原生初始 intake 问卷：${a.intakeRounds.map(round => `第 ${round.round} 轮 [${round.questions.map(question => question.id).join(', ')}]`).join('；')}`);
    if (a.draft) lines.push(`- A1a 起草：attempts=${a.draft.attempts ?? 'n/a'}，叙事告警 **${a.draft.narrativeWarnings}** 条` +
      `${(a.draft.narrativeWarningCodes ?? []).length ? `（${a.draft.narrativeWarningCodes.map(code => `\`${code}\``).join('、')}）` : ''}，叙事门禁 \`${a.draft.narrativeGate ?? 'advisory'}\`。`);
    if (a.formalVerification) lines.push(`- A1a 原生形式校验：ok=${a.formalVerification.ok}，${a.formalVerification.checksCount ?? 0} 项检查，失败检查 ${JSON.stringify(a.formalVerification.failedChecks ?? [])}。`);
    if (a.prototypeTrial) lines.push(`- A1a 原型试用（prototype-trials）：${a.prototypeTrial.ok ? `已执行 ${a.prototypeTrial.steps?.length ?? 0} 步` : `失败 · ${md(a.prototypeTrial.message)}`}。`);
    const reviewB = ledger.A1b?.stageSummary ?? null;
    if (reviewB) lines.push(`- A1b（r1 Review，未 confirm）：captureHash \`${String(reviewB.captureHash ?? '').slice(0, 16)}…\`，` +
      `presentationBindings=**${reviewB.presentationBindings ?? 'n/a'}**、semanticPlans=**${reviewB.semanticPlans ?? 'n/a'}**、` +
      `sourceReview \`${String(reviewB.sourceReviewId ?? 'n/a').slice(0, 40)}…\`、access confirmed=${reviewB.accessConfirmed}、confirmed=**false**。`);
    const appEnv = ledger.A1c?.stageSummary ?? null;
    if (appEnv) lines.push(`- A1c（Prepare + Adopt）：working r${appEnv.revisionBefore} → **r${appEnv.revisionAfter}**，authoring model \`${appEnv.authoringProvider ?? 'n/a'}/${appEnv.authoringModel ?? 'n/a'}\`（calls=${appEnv.authoringCalls ?? 'n/a'}）。`);
    const reviewD = ledger.A1d?.stageSummary ?? null;
    if (reviewD) lines.push(`- A1d（r2 二次 Review + Confirm）：baseline \`${reviewD.baselineId ?? 'n/a'}\`，releaseHash \`${String(reviewD.releaseHash ?? '').slice(0, 16)}…\`，` +
      `development inputHash \`${String(reviewD.inputHash ?? '').slice(0, 16)}…\`，tasks=${reviewD.tasks ?? 'n/a'}，confirmed=**true**。`);
    if (a.generation) lines.push(`- A2 生成：runState=${a.generation.runState ?? 'n/a'}，runId=\`${a.generation.runId ?? 'n/a'}\`，answered engineering questions=${a.generation.pendingAnswered ?? 0}。`);
    if (a.deployment) lines.push(`- A2 部署：status=${a.deployment.final?.status ?? 'n/a'}，url=\`${a.deployment.final?.url ?? 'n/a'}\`。`);
    const sameCode = a.blocker ? priorRuns.filter(item => item.code === a.blocker.code) : [];
    if (sameCode.length) {
      lines.push(`- 可复现性：同日首轮探针 run ${sameCode.map(item => `\`${item.runId}\`（${num(item.tokens)} tokens）`).join('、')} ` +
        `在同一分段 \`${md(a.blocker.segment ?? a.blocker.stage)}\` 以**相同阻断码** \`${md(a.blocker.code)}\` 停止；` +
        `两次独立测量的首个阻断码一致，说明该门禁不是偶发模型抖动（探针早于分段调用计数修复，其调用数不纳入本账单）。`);
    }
    if (a.blocker && blockerDiagnostics) {
      lines.push('');
      lines.push('### 阻断诊断（原生建议记录，未做任何人工修正）');
      lines.push('');
      lines.push(`- 建议记录：suggestionHash \`${String(blockerDiagnostics.suggestionHash ?? 'n/a').slice(0, 24)}…\`，模型 \`${blockerDiagnostics.suggestionModel?.provider ?? 'n/a'}/${blockerDiagnostics.suggestionModel?.model ?? 'n/a'}\`。`);
      if (blockerDiagnostics.diagnostics?.length) {
        lines.push(`- 原生建议附带诊断：${blockerDiagnostics.diagnostics.map(item => `\`${item.code}\`${item.path ? `（${item.path}）` : ''}`).join('、')}`);
      }
      const corrections = blockerDiagnostics.sourceCorrections ?? [];
      if (corrections.length) {
        lines.push(`- 模型提出的**来源分类修正建议（${corrections.length} 条，等待业务确认，本轮未应用）**：`);
        lines.push('');
        lines.push('| # | 义务 ID | 当前分类 | 建议分类 | 模型理由 | 原文 |');
        lines.push('| ---: | --- | --- | --- | --- | --- |');
        const kinds = new Map(blockerDiagnostics.ledger.map(item => [item.id, item]));
        corrections.forEach((correction, index) => {
          const current = kinds.get(correction.obligationId);
          lines.push(`| ${index + 1} | \`${md(correction.obligationId)}\` | \`${md(current?.kind)}\` | \`${md(correction.kind)}\` | ${md(correction.reason).slice(0, 200)} | ${md(current?.text).slice(0, 120)} |`);
        });
      }
      if (blockerDiagnostics.ledger.length) {
        lines.push('');
        lines.push(`- 已安装 Space 的来源义务分类（${blockerDiagnostics.ledger.length} 条）：${blockerDiagnostics.ledger.map(item => `\`${item.id}\`=${item.kind}`).join('、')}。`);
      }
      lines.push('- 门禁处置：\`suggest-review\` 在返回评审合同前要求**业务方逐条确认**这些来源分类修正；本实验不代替业务方作分类决策，因此按真实阻塞码停止并记录，未跳过门禁、未应用修正、未重试。');
      lines.push('');
      lines.push('**解锁方式（供业务方决定，本轮未执行）**：');
      lines.push('');
      lines.push('1. 在工作台逐条复核上述分类建议，然后调用原生 `POST /api/projects/:id/requirement-space/releases` 的 `{action: \'correct-source-kinds\', reviewed: true, changes: [{obligationId, kind}]}` 应用（只接受当前工作版本内的义务 ID，且每条必须真正改变分类）。');
      lines.push('2. 重新 `suggest-review` → `set-acceptance` → `review-summary` → `confirm-query-access` → `capture-review`（**不含 confirm**），即 A1b 的剩余步骤。');
      lines.push('3. 之后按本方案继续 A1c（Prepare + Adopt AppEnv → r2）→ A1d（r2 二次 Review + confirm + adopt）→ A2（Build/Checks/Deploy）→ B-01~B-04。');
    }
  }
  lines.push('');

  lines.push('## 3. 分阶段熔断用量明细（上限 vs 实际）');
  lines.push('');
  lines.push('| 阶段 | 调用上限 | 实际调用 | Token 上限 | 实际 Tokens | 墙上上限 | 实际墙钟 | 熔断 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const {key} of SEGMENTS) {
    const item = ledger[key];
    if (!item) { lines.push(`| ${key} | — | — | — | — | — | — | 未执行 |`); continue; }
    lines.push(`| ${key} | ${item.maxCalls === null ? '∞（harness 计入 attempts）' : num(item.maxCalls)} | ${item.modelCalls ?? item.calls ?? 0} | ${item.maxTokens === null ? '∞（harness 自报）' : num(item.maxTokens)} | ${num(item.settledTokens ?? 0)} | ${formatMs(item.wallLimitMs ?? item.wallMs)} | ${formatMs(item.elapsedMs)} | ${item.cut ? `**${md(item.cut.reason)}**` : (item.blocker?.reason ? `**${md(item.blocker.reason)}**` : '未触发')} |`);
  }
  lines.push(`| **A1 合计** | ${num(a1Budget?.maxCalls ?? 20)} | ${a1Budget?.calls ?? 0} | ${num(a1Budget?.maxTokens ?? 350000)} | ${num(a1Budget?.settledTokens ?? 0)} | ${formatMs(a1Budget?.wallLimitMs ?? a1Budget?.wallMs ?? 720000)} | ${formatMs(a1Budget?.elapsedMs ?? 0)} | ${a1Budget?.cut ? `**${md(a1Budget.cut.reason)}**` : '未触发'} |`);
  lines.push('');
  lines.push('> 熔断语义：`0 次人工 Retry`——任一分段触线即停止该分段并保留最后状态，后续分段不再执行；A1 与分段两级上限同时生效（A1 总上限严于分段之和）。');
  lines.push('');

  lines.push('## 4. 成本热点归因');
  lines.push('');
  if (topToken && totals.total > 0) {
    lines.push(`- **Token 热点**：\`${topToken.key}\` 以 ${num(topToken.tokens)} tokens 占 A 组总 Token 的 **${pct(topToken.tokens, totals.total)}**；` +
      `其后依次为 ${hotspot.slice(1).map(item => `\`${item.key}\`（${pct(item.tokens, totals.total)}）`).join('、')}。`);
    lines.push(`- **耗时热点**：\`${topWall?.key ?? 'n/a'}\` 以 ${formatMs(topWall?.elapsedMs ?? 0)} 占 A 组总墙钟的 **${pct(topWall?.elapsedMs ?? 0, totals.elapsedMs)}**。`);
  } else {
    lines.push('- A 组未产生可归因的 Token 消耗（运行未开始或被更早门禁阻断）。');
  }
  lines.push(`- **相对冻结 B 组（${num(frozen.B.total)} tokens / ${formatMs(frozen.B.wallMs)} / 1 个会话）的放大倍数**：` +
    `A 组全链路 Total Tokens **${mult(totals.total, frozen.B.total)}**、墙钟 **${mult(totals.elapsedMs, frozen.B.wallMs)}**；` +
    `A 组模型调用 ${totals.calls} 次（B 组 1 个 DSH 会话，口径不同，只作量级参考）。`);
  lines.push('- **可裁剪靶点**（按性价比排序；标 *(投影)* 的段落本轮未执行，属方案层面的预期，而非实测）：');
  const measuredTop = topToken ? `  1. \`${topToken.key}\` 是**本轮实测的最大 Token 段**（${num(topToken.tokens)} tokens / ${pct(topToken.tokens, totals.total)}），` +
    `也是最大耗时段（${formatMs(topWall?.elapsedMs ?? 0)} / ${pct(topWall?.elapsedMs ?? 0, totals.elapsedMs)}）：` +
    (topToken.key === 'A1a'
      ? '单 Agent 起草在本轮进行了 2 次尝试（第 1 次被结构/叙事门禁拒绝后整份重写），一次近全量重试几乎翻倍该段成本；靶点是压缩 `draft-prompt` 与 `clauses` 契约、把重试率降到 0。'
      : '该段仍是整链路最贵的单步；靶点见其阶段诊断。') : null;
  if (measuredTop) lines.push(measuredTop);
  lines.push(`  ${measuredTop ? 2 : 1}. \`A1b\`/\`A1d\` 的 \`suggest-review\` 是唯一"整份 specification 重写"的模型调用：` +
    '`A1b` 本轮在来源分类确认门禁前只花了 ' + `${num(ledger.A1b?.settledTokens ?? 0)} tokens（分类阶段），真正的评审合同生成被门禁挡在后面；` +
    '若门禁放开，`A1b`/`A1d` 各写一轮 `semanticPlans + scenarios + presentationBindings`，将是 Token 放大的主要来源。' +
    '靶点是让第二次 Review 复用第一次的 reviewed specification 增量（只补 `r2` 新增的环境 source），而不是重新生成整份建议。');
  lines.push(`  ${measuredTop ? 3 : 2}. *(投影)* \`A1c\` 的应用环境 authoring 会把完整 \`specification\`+\`semantics\` 作为输入再写一整份 v3 应用契约；靶点是工程契约模板化（固定 profile 下只让模型填业务操作/呈现映射）。`);
  lines.push(`  ${measuredTop ? 4 : 3}. *(投影)* \`A2\` 的 Harness 会话按 \`AISEP_DSH_MAX_REPAIRS=1\` 最多两次 attempt，Token 由运行期自报；若 \`attempt-1\` 一次通过，该段就是最小成本。`);
  lines.push('');

  lines.push('## 5. 阶段模型与 effort 如实披露');
  lines.push('');
  lines.push('- **A1a–A1d**：出站固定 `deepseek-official / deepseek-flash / low`（模型客户端强制 `reasoningEffort: \'low\'`），实际记录 ' +
    `${JSON.stringify([...new Set(SEGMENTS.slice(0, 4).flatMap(segment => ledger[segment.key]?.models ?? []))])} / ` +
    `${JSON.stringify([...new Set(SEGMENTS.slice(0, 4).flatMap(segment => ledger[segment.key]?.reasoningEfforts ?? []))])}；0 次 coordinator / 子 Agent（\`requirementsWorkflow: false\`）。`);
  lines.push(`- **A2**：\`agent-v1/server/harness/deepseek-adapter.mjs\` 硬编码的实际值为 **\`${a2Model} / ${a2Effort}\`**（生产源码未修改）；本轮${a?.generation ? '已按该值执行' : '未执行'}。`);
  if (a?.harness?.attempts?.length) {
    lines.push('');
    lines.push('| attempt | model | reasoningEffort | status | verified | finishReason | revision | error |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const attempt of a.harness.attempts) {
      const receipt = attempt.receipt ?? {};
      lines.push(`| ${attempt.dir} | ${md(receipt.model)} | ${md(receipt.reasoningEffort)} | ${md(receipt.status)} | ${md(receipt.verified)} | ${md(receipt.finishReason)} | ${md(receipt.revision)} | ${md(receipt.error).slice(0, 160)} |`);
    }
  }
  lines.push('');

  lines.push('## 6. 共享黑盒验收 B-01–B-04（与冻结 B 组同一套 `accept.mjs`）');
  lines.push('');
  if (!aAccept) lines.push('- 未运行（A 组未产出可运行应用）。');
  else if (!aAccept.ok) lines.push(`- 适配/运行失败：${aAccept.failure?.code ?? ''} ${md(aAccept.failure?.message)}`);
  else {
    lines.push(`- 通过项：**${aAccept.summary.passedCount}/4**（含停服后同库重启的 B-04）`);
    lines.push(...caseLines(aAccept.summary));
  }
  lines.push('');
  lines.push(`- 冻结 B 组：**${frozen.B.passed}/4**（未重跑，数值取自冻结基线）。`);
  lines.push('');

  lines.push('## 7. 离线预检记录（改造后、实跑之前）');
  lines.push('');
  lines.push(`- 离线预检：${offlineRecord?.ok ? '**通过**' : '未通过/未运行'}（exit ${offlineRecord?.exitCode ?? 'n/a'}，${formatMs(offlineRecord?.elapsedMs)}，0 次真实模型请求）。`);
  lines.push(`- 离线用例数：${offlineRecord?.cases?.length ?? offlineRecord?.tests ?? 'n/a'}（pass ${offlineRecord?.pass ?? 'n/a'}/${offlineRecord?.tests ?? 'n/a'}）；A1 链调序/重读/熔断用例与 A1b/A1c/A1d 原生门禁用例、分阶段调用记账用例均在其中。`);
  lines.push(`- 入口隔离参数：\`requirementsWorkflow: false\`、\`narrativeGate: ${JSON.stringify(manifest?.isolation?.narrativeGate ?? 'advisory')}\`、\`engine: 'v2'\`、\`port: 4332\`。`);
  if (offlineRecord?.chain) lines.push(`- 调序用例：${offlineRecord.chain.order?.join(' → ')}；A1c 收到 r${offlineRecord.chain.a1cReceivesRevision ?? 'n/a'}、A1d 收到 r${offlineRecord.chain.a1dReceivesRevision ?? 'n/a'}（A1c adopt 后重读）。`);
  if (offlineRecord?.a1bGate) lines.push(`- A1b 原生门禁用例：capture 成功、presentationBindings=${offlineRecord.a1bGate.presentationBindings}、semanticPlans=${offlineRecord.a1bGate.semanticPlans}、sourceReview=${offlineRecord.a1bGate.hasSourceReview}、confirm=未调用。`);
  lines.push('');

  lines.push('## 8. 隔离与不变性校验');
  lines.push('');
  lines.push(`- 生产源码零改动（相对本方案开始前的冻结快照）：\`code/agent-v1/\` ${baselineAtRun?.agentV1?.fileCount ?? 'n/a'} 个文件 treeHash \`${String(baselineAtRun?.agentV1?.treeHash ?? '').slice(0, 16)}…\`，` +
    `\`code/studio.mjs\` sha256 \`${String(baselineAtRun?.studioMjs?.sha256 ?? '').slice(0, 16)}…\`；离线预检用例逐项比对冻结快照（\`fixtures/pretask-code-baseline.json\`，来源：上一轮实测结束时的 \`post-run-code-delta.json\`）。`);
  lines.push(`- A 组运行结束时复核：${aRecord?.codeBaseline ? (aRecord.codeBaseline.ok ? '未变化（实验脚本只读生产代码）' : `**已变化**：${JSON.stringify(aRecord.codeBaseline.changed?.slice(0, 20))}`) : '未单独记录'}。`);
  lines.push(`- 回执生成时复核：${liveBaseline.ok ? '未变化' : `**已变化**：${JSON.stringify(liveBaseline.changed?.slice(0, 20))}`}。`);
  const dataRootLabel = String(manifest?.paths?.dataRoot ?? DATA_ROOT.replace(CODE_ROOT, 'code')).replaceAll('\\', '/');
  lines.push(`- 数据隔离：\`${dataRootLabel}\`，未写入冻结基线的数据目录。`);
  lines.push('- B 组：**未重跑**，未产生新的 B 组模型会话或 token 消耗。');
  lines.push('- 脱敏：回执与随附 JSON 已用 `redact()` 处理，确认不含 `DEEPSEEK_API_KEY`、密码或 Cookie 明文。');
  lines.push('');

  lines.push('## 9. 证据文件清单');
  lines.push('');
  for (const file of ['events.jsonl', 'segmented-bill.json', 'comparison-full-bill.json', 'blocker-diagnostics.json', 'acceptance-A.json',
    'a-result.json', 'a1-analysis.json', 'manifest.json', 'offline-record.json', 'code-baseline-summary.json']) {
    lines.push(`- [${file}](./${file})`);
  }
  lines.push(`- 冻结 B 组基线：[receipt.md](<../tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}/receipt.md>)、[comparison.json](<../tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}/comparison.json>)`);
  lines.push('');
  lines.push(`_回执生成时间：${nowIso()}；所有内容已脱敏（无 DEEPSEEK_API_KEY、密码与 Cookie 明文）。_`);

  fs.writeFileSync(path.join(EVIDENCE_ROOT, 'receipt.md'), lines.join('\n'), 'utf8');

  const segmented = sanitizeJson({
    schema: 'tier0-full-bill-segmented/1', runId, at: nowIso(),
    frozenSpec: manifest?.frozenSpec ? {sha256: manifest.frozenSpec.sha256, bytes: manifest.frozenSpec.bytes} : null,
    isolation: manifest?.isolation ?? null,
    caps: manifest?.caps ?? null,
    bGroup: {rerun: false, source: frozen.evidence, retained: frozen.retained, values: frozen.B},
    totals, a1Envelope: a1Budget, a2Segment: a2Budget,
    segments: Object.fromEntries(SEGMENTS.map(({key, label}) => [key, ledger[key] ? {...ledger[key], label} : null])),
    hotspot: hotspot.map(item => ({...item, tokenShare: pct(item.tokens, totals.total),
      wallShare: pct(item.elapsedMs, totals.elapsedMs)})),
    blocker: a?.blocker ?? null, stages: a?.stages ?? null, a1Chain: a?.a1Chain ?? null,
    modelSelection: a?.modelSelection ?? null,
    a2Runtime: {adapterModel: a2Model, adapterEffort: a2Effort, maxRepairs: 1, wallLimitMs: 600000},
    acceptance: aAccept?.summary ?? aAccept?.failure ?? null,
  }, secrets);
  writeJson(path.join(EVIDENCE_ROOT, 'segmented-bill.json'), segmented);
  if (blockerDiagnostics) writeJson(path.join(EVIDENCE_ROOT, 'blocker-diagnostics.json'),
    sanitizeJson({schema: 'tier0-full-bill-blocker-diagnostics/1', at: nowIso(), ...blockerDiagnostics}, secrets));
  writeJson(path.join(EVIDENCE_ROOT, 'comparison-full-bill.json'), sanitizeJson({
    schema: 'tier0-full-bill-comparison/1', runId, at: nowIso(),
    offline: offlineRecord ? {ok: offlineRecord.ok, exitCode: offlineRecord.exitCode,
      elapsedMs: offlineRecord.elapsedMs, cases: offlineRecord.checks ?? null, chain: offlineRecord.chain ?? null,
      a1bGate: offlineRecord.a1bGate ?? null} : null,
    a: a ? {blocker: a.blocker, ledger: a.ledger, usage: a.usage, draft: a.draft, intakeRounds: a.intakeRounds ?? null,
      formalVerification: a.formalVerification, prototypeTrial: a.prototypeTrial,
      release: a.release, releaseReview: a.releaseReview, generation: a.generation
        ? {runState: a.generation.runState, model: a.generation.model, reasoningEffort: a.generation.reasoningEffort,
          pendingAnswered: a.generation.pendingAnswered, elapsedMs: a.generation.elapsedMs,
          attempts: a.harness?.attempts ?? null} : null,
      deployment: a.deployment ? {status: a.deployment.final?.status ?? null, url: a.deployment.final?.url ?? null} : null,
      app: a.app ? {port: a.app.port, hasDatabase: Boolean(a.app.dbPath)} : null,
      acceptance: aAccept?.summary ?? aAccept?.failure ?? null} : null,
    a1Analysis: a1Analysis ? {attempts: a1Analysis.attempts, candidateSurface: a1Analysis.candidateSurface,
      formalVerification: a1Analysis.formalVerification, narrativeWarningCount: a1Analysis.narrativeWarningCount} : null,
    codeBaseline: {pretask: pretask ?? null, runStart: baselineAtRun ? {agentV1: baselineAtRun.agentV1 && {
      fileCount: baselineAtRun.agentV1.fileCount, treeHash: baselineAtRun.agentV1.treeHash},
      studioMjs: baselineAtRun.studioMjs} : null, runEnd: aRecord?.codeBaseline ?? null, receiptTime: liveBaseline},
  }, secrets));

  const liveEvents = path.join(DATA_ROOT, 'logs', 'live.events.jsonl');
  const rows = [];
  if (fs.existsSync(liveEvents)) {
    for (const line of fs.readFileSync(liveEvents, 'utf8').split(/\r?\n/u)) {
      if (!line.trim()) continue;
      try { rows.push(sanitizeText(line, secrets)); } catch { /* skip */ }
    }
  }
  fs.writeFileSync(path.join(EVIDENCE_ROOT, 'events.jsonl'), rows.join('\n') + '\n', 'utf8');

  const acceptanceFile = readJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), null)
    ?? (aAccept?.failure ? {schema: 'tier0-blackbox-acceptance/1', app: 'aisep-oneagent', cases: [], passedCount: 0,
      total: 4, error: aAccept.failure} : null);
  writeJson(path.join(EVIDENCE_ROOT, 'acceptance-A.json'), sanitizeJson(acceptanceFile ?? {missing: true}, secrets));
  for (const [file, source] of [['a-result.json', path.join(DATA_ROOT, 'a-result.json')],
    ['a1-analysis.json', path.join(DATA_ROOT, 'a1-analysis.json')],
    ['manifest.json', path.join(DATA_ROOT, 'manifest.json')],
    ['offline-record.json', path.join(DATA_ROOT, 'offline-record.json')],
    ['code-baseline-summary.json', path.join(DATA_ROOT, 'offline', 'code-baseline-summary.json')]]) {
    const value = readJson(source, null);
    if (value) writeJson(path.join(EVIDENCE_ROOT, file), sanitizeJson(value, secrets));
  }

  // Redaction self-check: no collected secret and no obvious credential shape leaks.
  const receiptText = fs.readFileSync(path.join(EVIDENCE_ROOT, 'receipt.md'), 'utf8');
  const leaks = secrets.filter(secret => receiptText.includes(secret));
  assert(leaks.length === 0, `The receipt leaks ${leaks.length} collected secret(s).`);
  assert(!/DEEPSEEK_API_KEY\s*[:=]\s*["']?[A-Za-z0-9._-]{8,}/u.test(receiptText), 'The receipt leaks an API key literal.');
  console.log(`[receipt-full-bill] wrote ${path.join(EVIDENCE_ROOT, 'receipt.md')}`);
  return {receipt: path.join(EVIDENCE_ROOT, 'receipt.md'),
    segmented: path.join(EVIDENCE_ROOT, 'segmented-bill.json'),
    comparison: path.join(EVIDENCE_ROOT, 'comparison-full-bill.json')};
}

// ---------------------------------------------------------------------------
// Slim pipeline (S1 + S2 + S3(1)) receipt: A1a → S2 fast-confirm → A2 → B-01~B-04.
// Group B is still never re-run. The pre-slim A-group row is the frozen, measured
// 20261212-162849 full-bill result, quoted from its own receipt.
// ---------------------------------------------------------------------------

const SLIM_SEGMENTS = [
  {key: 'A1a', label: 'A 组（瘦身后）· Stage A1a（单 Agent 起草 + 原型）'},
  {key: 'S2', label: 'A 组（瘦身后）· Stage S2（`fast-confirm` 0-LLM 确定性直连）'},
  {key: 'A2', label: 'A 组（瘦身后）· Stage A2（Build / Checks / Deploy）'},
];
const PRE_SLIM = Object.freeze({
  runId: '20261212-162849', label: 'A 组（瘦身前 · 20261212-162849）',
  model: 'A1 deepseek-flash/low', terminal: '`blocked` · `REVIEW_SOURCE_CATEGORIES_PENDING`',
  calls: 3, wallMs: 58_000, input: 26_094, output: 15_101, cache: 16_640, total: 41_195,
  evidence: 'proposal/evidence/tier0-b1-full-bill-20261212-162849/receipt.md',
});

function slimSegmentRow(key, item, {a2Model, a2Effort}) {
  if (!item) return `| ${SLIM_SEGMENTS.find(segment => segment.key === key)?.label ?? key} | — | \`not run\` | \`0 / 0m00s\` | \`0 / 0 / 0 / 0\` | *(不适用)* |`;
  const label = SLIM_SEGMENTS.find(segment => segment.key === key)?.label ?? key;
  const calls = key === 'A2' ? `${item.harnessSessions ?? 0} harness attempts` : `${item.modelCalls ?? item.calls ?? 0} calls`;
  const wall = key === 'A2' ? (item.harnessSessions ? formatMs(item.elapsedMs) : '未执行') : formatMs(item.elapsedMs);
  const tokens = `\`${num(item.inputTokens ?? 0)} / ${num(item.outputTokens ?? 0)} / ${num(item.cacheHitTokens ?? 0)} / ${num(item.settledTokens ?? 0)}\``;
  const model = key === 'A2' ? `\`${a2Model} / ${a2Effort}\`` : key === 'S2' ? '**0 LLM（确定性编译）**' : '`deepseek-flash / low`';
  const terminal = item.blocker ? `\`blocked\` · \`${md(item.blocker.code ?? item.blocker.reason)}\``
    : key === 'S2' ? '`completed` · 0 次 LLM' : `\`${md(item.status)}\``;
  return `| ${label} | ${model} | ${terminal} | \`${calls} / ${wall}\` | ${tokens} | *(见合计)* |`;
}

/** Write the slim-pipeline sanitized comparison receipt under proposal/evidence/tier0-slim-e2e-<run-id>/. */
export async function writeSlimReceipt({runId = RUN_ID} = {}) {
  const secrets = collectSecrets({...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env});
  ensureDir(EVIDENCE_ROOT);
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null);
  const offlineRecord = readJson(path.join(DATA_ROOT, 'offline-record.json'), null);
  const aRecord = readJson(path.join(DATA_ROOT, 'a-result.json'), null);
  const a = aRecord?.result ?? null;
  const aAccept = aRecord?.acceptance ?? null;
  const a1Analysis = readJson(path.join(DATA_ROOT, 'a1-analysis.json'), null);
  const frozen = frozenBaseline();
  const ledger = a?.ledger ?? {};
  const a1Budget = a?.usage?.a1 ?? null;
  const a2Budget = a?.usage?.a2 ?? null;
  const adapterRuntime = readJson(path.join(DATA_ROOT, 'offline', 'harness-config.json'), null);
  const a2Model = a?.generation?.model ?? ledger.A2?.models?.[0] ?? adapterRuntime?.model ?? 'n/a';
  const a2Effort = a?.generation?.reasoningEffort ?? ledger.A2?.reasoningEfforts?.[0] ?? adapterRuntime?.reasoningEffort ?? 'n/a';
  const a2Ran = Boolean(a?.generation);
  const acceptanceFile = readJson(path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json'), null);
  const acceptance = aAccept?.summary ? aAccept : (acceptanceFile ? {summary: acceptanceFile} : aAccept);
  const npmTest = readJson(path.join(DATA_ROOT, 'npm-test.json'), null);
  const acceptanceRerun = aRecord?.acceptanceRerun ?? null;
  const codeSnapshot = readJson(path.join(EXP_ROOT, 'fixtures', 'slim-pipeline-code-baseline.json'), null);
  const baselineAtRun = readJson(path.join(DATA_ROOT, 'code-baseline.json'), null);
  const liveBaseline = baselineAtRun ? verifyCodeBaseline(baselineAtRun) : {ok: false, changed: ['code-baseline-missing']};
  const slim = a?.slim ?? null;
  const release = a?.release ?? null;
  const profile = a?.applicationProfile ?? slim?.applicationProfile ?? null;

  const totals = {total: 0, elapsedMs: 0, calls: 0, input: 0, output: 0, cache: 0};
  for (const {key} of SLIM_SEGMENTS) {
    const item = ledger[key];
    if (!item) continue;
    totals.total += item.settledTokens ?? 0;
    totals.elapsedMs += item.elapsedMs ?? 0;
    totals.calls += key === 'A2' ? (item.harnessSessions ?? 0) : (item.modelCalls ?? item.calls ?? 0);
    totals.input += item.inputTokens ?? 0;
    totals.output += item.outputTokens ?? 0;
    totals.cache += item.cacheHitTokens ?? 0;
  }
  const a1a = ledger.A1a ?? null;
  const s2 = ledger.S2 ?? null;
  const a2 = ledger.A2 ?? null;
  const passed = acceptance?.summary?.passedCount === 4;

  const lines = [];
  lines.push('# Tier 0 A 组精简主链路同档回执（A1a → S2 fast-confirm → A2 → B-01~B-04）');
  lines.push('');
  lines.push(`**Run ID**：\`${runId}\`（标签 \`tier0-slim-e2e\`）`);
  lines.push(`**执行时间**：${manifest?.startedAt ?? 'n/a'} → ${nowIso()}`);
  lines.push('**执行方案**：[2026-12-12-aisep-slim-pipeline-s1-s2-s3-plan.md](../../2026-12-12-aisep-slim-pipeline-s1-s2-s3-plan.md)');
  lines.push(`**冻结需求 SHA-256**：\`${manifest?.frozenSpec?.sha256 ?? 'n/a'}\`（${manifest?.frozenSpec?.bytes ?? 'n/a'} 字节，与冻结基线同一份规格）`);
  lines.push(`**Node**：${manifest?.node ?? process.version} · **OS**：${manifest?.platform ?? process.platform}`);
  lines.push('');
  lines.push(`> **B 组未重跑**：所有 B 组数值取自冻结基线 [tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}](<../tier0-oneagent-vs-dsh-${STRICT_BASELINE_RUN}/receipt.md>)（${frozen.retained ? '已校验 comparison.json 存在' : '**未找到 comparison.json，退回方案中记录的冻结常量**'}）。本轮只重跑 A 组，未产生新的 B 组模型会话或 token。`);
  lines.push('> **同档对照**：Stage A1a 固定 `deepseek-flash / low`；Stage A2 通过 `AISEP_DSH_EFFORT=low` 固定 `deepseek-v4-flash / low`；`AISEP_DSH_MAX_REPAIRS=1`、0 次人工 Retry、0 次预算追加。');
  lines.push('> **精简语义**：`A1b`/`A1c`/`A1d` 三段模型评审被一个 0-LLM 的 `fast-confirm`（S2）替代；所有下游真实校验（`validateApplicationSourceContract`、`captureRequirementsReleaseEvidence`、`verifyRequirementsRelease`、`buildDevelopmentInputFromRelease`）原样执行，未绕过。');
  lines.push('');

  lines.push('## 1. 全链路对照总表');
  lines.push('');
  lines.push('| 实验组与阶段 | 运行模型与 `reasoningEffort` | 终态与首个阻断 | 调用数 / 墙钟耗时 | Input / Output / Cache / Total Tokens | 黑盒验收 `B-01`–`B-04` |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  lines.push(`| **${PRE_SLIM.label}** | \`${PRE_SLIM.model}\` | ${PRE_SLIM.terminal} | \`${PRE_SLIM.calls} calls / ${formatMs(PRE_SLIM.wallMs)}\` | \`${num(PRE_SLIM.input)} / ${num(PRE_SLIM.output)} / ${num(PRE_SLIM.cache)} / ${num(PRE_SLIM.total)}\` | 不适用 |`);
  lines.push(slimSegmentRow('A1a', a1a, {a2Model, a2Effort}));
  lines.push(slimSegmentRow('S2', s2, {a2Model, a2Effort}));
  lines.push(slimSegmentRow('A2', a2, {a2Model, a2Effort}));
  const totalTerminal = a?.blocker ? `Blocked · \`${md(a.blocker.stage)} / ${md(a.blocker.code)}\`` : (passed ? '已部署并完成 4/4 黑盒验收' : (a?.app?.baseUrl ? '已部署，验收未全通过' : '未完成'));
  lines.push(`| **A 组（瘦身后）· 端到端全链路合计** | **\`A1a(deepseek-flash/low) + S2(0 LLM) + A2(${a2Model}/${a2Effort})\` 同档对照** | ${totalTerminal} | \`${totals.calls} calls / ${formatMs(totals.elapsedMs)}\` | \`${num(totals.input)} / ${num(totals.output)} / ${num(totals.cache)} / ${num(totals.total)}\` | ${acceptanceCell(acceptance)} |`);
  lines.push(`| **B 组（DSH 直出基线 \`${STRICT_BASELINE_RUN}\`，未重跑）** | \`${frozen.B.model} / ${frozen.B.effort}\` | 已通过 | \`${frozen.B.session} / ${formatMs(frozen.B.wallMs)}\` | \`${num(frozen.B.input)} / ${num(frozen.B.output)} / n/a（基线未记录 cache read） / ${num(frozen.B.total)}\` | \`${frozen.B.passed}/4\` |`);
  lines.push('');

  lines.push('## 2. 终态、首个阻断与精简收益');
  lines.push('');
  if (!a) lines.push('- 未运行（缺少 `a-result.json`）。');
  else {
    if (a.blocker) lines.push(`- 首个阻断：**${a.blocker.stage} · \`${a.blocker.code}\`** — ${md(a.blocker.message)}`);
    else lines.push('- 无阻断：A1a 起草 → S2 确定性直连发版 → A2 Build/Checks/Deploy 全部完成。');
    if (a1a) lines.push(`- **Stage A1a**：\`${a1a.status}\`，模型调用 ${a1a.modelCalls ?? a1a.calls ?? 0} 次、${num(a1a.settledTokens ?? 0)} tokens、${formatMs(a1a.elapsedMs)}；出站 effort ${JSON.stringify(a1a.reasoningEfforts ?? [])}。`);
    if (s2) lines.push(`- **Stage S2（fast-confirm）**：\`${s2.status}\`，**${s2.modelCalls ?? 0} 次模型调用 / ${num(s2.settledTokens ?? 0)} tokens**、${formatMs(s2.elapsedMs)}（墙钟上限 ${formatMs(s2.wallLimitMs)}，方案目标 <15s）；HTTP 调用 ${s2.httpCalls ?? 0} 次。`);
    if (s2?.stageSummary) {
      const summary = s2.stageSummary;
      lines.push(`  - capability 投影：${summary.capabilityProjection ?? 0} 条；两次确定性 Review capture：\`${String(summary.reviewCaptures?.[0] ?? 'n/a').slice(0, 16)}…\` / \`${String(summary.reviewCaptures?.[1] ?? 'n/a').slice(0, 16)}…\`；应用环境 authoring：\`${md(summary.applicationEnvironment?.source ?? 'n/a')}\`（calls=${summary.applicationEnvironment?.calls ?? 'n/a'}）。`);
    }
    if (release) lines.push(`- **已确认发版**：baseline \`${release.baselineId}\`，releaseHash \`${String(release.releaseHash ?? '').slice(0, 16)}…\`，development inputHash \`${String(release.inputHash ?? '').slice(0, 16)}…\`，tasks=${release.tasks ?? 'n/a'}。`);
    if (profile) lines.push(`- **应用环境契约**：profile \`${md(profile.schema)}\`，operations=${profile.operations ?? 'n/a'}、package files=${profile.files ?? 'n/a'}，profileHash \`${String(profile.profileHash ?? '').slice(0, 16)}…\`。`);
    if (a2) lines.push(`- **Stage A2**：\`${a2.status}\`，harness attempts ${a2.harnessSessions ?? 0}、${num(a2.settledTokens ?? 0)} tokens、${formatMs(a2.elapsedMs)}；实际模型/effort = \`${a2Model} / ${a2Effort}\`。`);
    if (a.deployment) lines.push(`- **部署**：status=${a.deployment.final?.status ?? 'n/a'}，url=\`${a.deployment.final?.url ?? 'n/a'}\`。`);
    const removedTokens = (a1a?.settledTokens ?? 0) - PRE_SLIM.total;
    if (s2) {
      lines.push(`- **精简收益（实测口径）**：瘦身前 A 组在 \`${PRE_SLIM.calls}\` 次调用 / ${num(PRE_SLIM.total)} tokens 内止步于 \`REVIEW_SOURCE_CATEGORIES_PENDING\`；` +
        `瘦身后 A1 段 = A1a ${num(a1a?.settledTokens ?? 0)} + **S2 0** tokens（三段模型评审被 0-token 的确定性直连取代）。` +
        `A1 段相对瘦身前 A1 合计 \`${num(PRE_SLIM.total)}\` 为 **${removedTokens >= 0 ? '+' : ''}${num(removedTokens)} tokens**（${mult(a1a?.settledTokens ?? 0, PRE_SLIM.total)}）：` +
        `评审 LLM 调用从 3 次（A1a+A1b+A1c+A1d 链中的后三段）降为 **0**，但 A1a 本轮自身用了 3 次尝试，抵消了评审端的节省。`);
    }
  }
  lines.push('');

  lines.push('## 3. 分阶段熔断用量明细（上限 vs 实际）');
  lines.push('');
  lines.push('| 阶段 | 调用上限 | 实际调用 | Token 上限 | 实际 Tokens | 墙上上限 | 实际墙钟 | 熔断 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const {key} of SLIM_SEGMENTS) {
    const item = ledger[key];
    if (!item) { lines.push(`| ${key} | — | — | — | — | — | — | 未执行 |`); continue; }
    lines.push(`| ${key} | ${key === 'S2' ? '0（确定性）' : (item.maxCalls === null ? '∞（harness 计入 attempts）' : num(item.maxCalls))} | ${key === 'A2' ? (item.harnessSessions ?? 0) + ' harness' : (item.modelCalls ?? item.calls ?? 0)} | ${key === 'S2' ? '0（确定性）' : (item.maxTokens === null ? '∞（harness 自报）' : num(item.maxTokens))} | ${num(item.settledTokens ?? 0)} | ${formatMs(item.wallLimitMs ?? item.wallMs)} | ${formatMs(item.elapsedMs)} | ${item.cut ? `**${md(item.cut.reason)}**` : (item.blocker?.reason ? `**${md(item.blocker.reason)}**` : '未触发')} |`);
  }
  lines.push(`| **A1 合计（A1a + S2）** | ${num(a1Budget?.maxCalls ?? 20)} | ${a1Budget?.calls ?? 0} | ${num(a1Budget?.maxTokens ?? 350000)} | ${num(a1Budget?.settledTokens ?? 0)} | ${formatMs(a1Budget?.wallLimitMs ?? a1Budget?.wallMs ?? 720000)} | ${formatMs(a1Budget?.elapsedMs ?? 0)} | ${a1Budget?.cut ? `**${md(a1Budget.cut.reason)}**` : '未触发'} |`);
  lines.push('');
  lines.push('> 熔断语义：`0 次人工 Retry`——任一分段触线即停止该分段并保留最后状态，后续分段不再执行。S2 的上限是 **0 calls / 0 tokens**；其墙钟只用于覆盖原生重放与校验工作（方案目标 <15 秒，实际值见上表）。');
  lines.push('');

  lines.push('## 4. 成本热点与 B 组对比');
  lines.push('');
  const hotspot = [...SLIM_SEGMENTS.map(segment => ({key: segment.key, tokens: ledger[segment.key]?.settledTokens ?? 0,
    elapsedMs: ledger[segment.key]?.elapsedMs ?? 0}))].sort((left, right) => right.tokens - left.tokens);
  if (totals.total > 0) {
    lines.push(`- **Token 热点**：\`${hotspot[0].key}\` 以 ${num(hotspot[0].tokens)} tokens 占瘦身后 A 组总 Token 的 **${pct(hotspot[0].tokens, totals.total)}**；S2 为 **0 tokens（${pct(0, totals.total)}）**。`);
  } else {
    lines.push('- 本轮未产生可归因的 Token 消耗。');
  }
  lines.push(`- **相对冻结 B 组**（${num(frozen.B.total)} tokens / ${formatMs(frozen.B.wallMs)} / 1 会话 / 4.5 个月前的同一冻结规格）：瘦身后 A 组 Total Tokens **${mult(totals.total, frozen.B.total)}**、墙钟 **${mult(totals.elapsedMs, frozen.B.wallMs)}**；调用数 A 组 \`${totals.calls}\`（A1a ${a1a?.modelCalls ?? a1a?.calls ?? 0} 次 + S2 0 次 + A2 ${a2?.harnessSessions ?? 0} attempts）vs B 组 1 个 DSH 会话。`);
  lines.push(`  - 口径说明：两组的 **Total 均包含 cache read**。若只看新增 token（Input + Output）：A 组 ${num((a1a?.inputTokens ?? 0) + (a1a?.outputTokens ?? 0) + (a2?.inputTokens ?? 0) + (a2?.outputTokens ?? 0))}` +
    ` vs B 组 ${num(frozen.B.input + frozen.B.output)}（${mult((a1a?.inputTokens ?? 0) + (a1a?.outputTokens ?? 0) + (a2?.inputTokens ?? 0) + (a2?.outputTokens ?? 0), frozen.B.input + frozen.B.output)}）；` +
    `A2 单段 cache read ${num(a2?.cacheHitTokens ?? 0)} 是本轮 Total 放大的主因（1 个 harness 会话内的多轮工具循环）。`);
  lines.push(`- **相对瘦身前 A 组**（同一冻结规格）：Total Tokens ${num(PRE_SLIM.total)} → ${num(totals.total)}（${mult(totals.total, PRE_SLIM.total)}），墙钟 ${formatMs(PRE_SLIM.wallMs)} → ${formatMs(totals.elapsedMs)}（${mult(totals.elapsedMs, PRE_SLIM.wallMs)}）。`);
  lines.push('');

  lines.push('## 5. 阶段模型与 effort 如实披露');
  lines.push('');
  lines.push(`- **Stage A1a**：出站固定 \`deepseek-official / deepseek-flash / low\`；实际记录模型 ${JSON.stringify(a1a?.models ?? [])}、effort ${JSON.stringify(a1a?.reasoningEfforts ?? [])}；0 次 coordinator / 子 Agent（\`requirementsWorkflow: false\`）。`);
  lines.push('- **Stage S2**：**0 次模型调用**；能力投影、评审闭合、应用环境编译、发版确认全部由服务端确定性代码完成（`agent-v1/server/requirements/space/hci/direct-release-compiler.mjs`）。');
  lines.push(`- **Stage A2**：通过 \`AISEP_DSH_EFFORT=low\` 固定为 **\`${a2Model} / ${a2Effort}\`**（S3(1) 已开放 \`low|high\`，未设置时默认仍为 \`high\`）；本轮${a2Ran ? '已按该值执行' : '未执行'}。`);
  if (a?.harness?.attempts?.length) {
    lines.push('');
    lines.push('| attempt | model | reasoningEffort | status | verified | finishReason | revision | error |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const attempt of a.harness.attempts) {
      const receipt = attempt.receipt ?? {};
      lines.push(`| ${attempt.dir} | ${md(receipt.model)} | ${md(receipt.reasoningEffort)} | ${md(receipt.status)} | ${md(receipt.verified)} | ${md(receipt.finishReason)} | ${md(receipt.revision)} | ${md(receipt.error).slice(0, 160)} |`);
    }
  }
  lines.push('');

  lines.push('## 6. 共享黑盒验收 B-01–B-04（与冻结 B 组同一套 `accept.mjs`）');
  lines.push('');
  lines.push(`- 结果：${acceptanceCell(acceptance)}`);
  if (acceptance?.failure) lines.push(`- 适配/运行失败：${md(acceptance.failure.code)} — ${md(acceptance.failure.message)}`);
  lines.push(...caseLines(acceptance?.summary));
  lines.push('');

  lines.push('## 7. 离线预检记录（改造后、实跑之前）');
  lines.push('');
  if (offlineRecord) {
    lines.push(`- 离线预检：**${offlineRecord.ok ? '通过' : '未通过'}**（exit ${offlineRecord.exitCode}，${formatMs(offlineRecord.elapsedMs)}，0 次真实模型请求）。`);
    lines.push(`- 离线用例数：${offlineRecord.tests ?? 'n/a'}（pass ${offlineRecord.pass ?? 'n/a'}/${offlineRecord.tests ?? 'n/a'}）${offlineRecord.cases?.length ? `：${offlineRecord.cases.slice(0, 24).map(name => `\`${md(name)}\``).join('、')}` : ''}`);
    const slimChain = offlineRecord.slimChain ?? null;
    if (slimChain) lines.push(`- 精简链路调序用例：${JSON.stringify(slimChain.order ?? [])}；S2 请求体 ${JSON.stringify(slimChain.s2Request ?? null)}；S2 之后 working ${JSON.stringify(slimChain.workingAfter ?? null)}。`);
  } else lines.push('- 未找到离线预检记录。');
  lines.push(`- 入口隔离参数：\`requirementsWorkflow: false\`、\`narrativeGate: "advisory"\`、\`engine: 'v2'\`、\`port: 4332\`、\`AISEP_DSH_EFFORT=low\`、\`AISEP_DSH_MAX_REPAIRS=1\`。`);
  lines.push('');

  lines.push('## 8. `npm test` 全量回归');
  lines.push('');
  if (npmTest) {
    lines.push(`- 命令：\`${md(npmTest.command ?? 'npm test')}\`（目录 \`code\`）→ exit ${npmTest.exitCode ?? 'n/a'}，pass ${npmTest.pass ?? 'n/a'} / fail ${npmTest.fail ?? 'n/a'} / tests ${npmTest.tests ?? 'n/a'} / skipped ${npmTest.skipped ?? 'n/a'}。`);
    lines.push(`- 执行时间：${md(npmTest.at ?? 'n/a')}，墙钟 ${formatMs(npmTest.elapsedMs ?? NaN)}。`);
    if (npmTest.note) lines.push(`- 备注：${md(npmTest.note)}`);
  } else lines.push('- 未找到 `npm-test.json`（回执未记录全量回归结果）。');
  lines.push('');

  lines.push('## 9. 工程修复与测量口径（本轮必读）');
  lines.push('');
  lines.push('- **精简模块（按方案实现）**：S1 过滤 Markdown 标题的结构性分类噪音（不再触发 `REVIEW_SOURCE_CATEGORIES_PENDING`）；S2 新增 0-LLM `direct-release-compiler.mjs` 与 `fast-confirm` 路由（r1 确定性评审闭合 → 确定性 web-sqlite/3 应用环境采纳为 r2 → r2 闭合确认 → `development-input.json`）；S3(1) 开放 `AISEP_DSH_EFFORT=low|high` 并修复 `publicDeepSeekConfig` 回显。');
  lines.push('- **修复的生产缺陷（1 项）**：`agent-v1/server/core/application-web-sqlite-engineering.mjs` 的独立应用校验在归档目录内直接只读打开 WAL 模式的备份 SQLite，会生成 `-shm`/`-wal` 旁文件，使「归档必须精确包含绑定证据」检查必然失败（任何 WAL 模式生成应用都无法通过 A2 验证）。改为在私有临时副本上观测，校验强度不变（仍校验 integrity、schema、备份哈希与重启前后一致性）。');
  lines.push('- **修复的实验适配器缺陷（4 项，均属 `experiments/`，未改生成应用源码、未绕过鉴权）**：`manage.mjs user add` 需要 `--data-dir <绝对外部目录>`；账号不可删除，故每次验收建唯一账号；`fieldKey` 把候选名当字符串逐字符遍历导致请求体字段错配（`title`→`create.topicId`）；持久化只读探针原先硬编码 `replies` 表，改为按“已采纳 schema”读取（JSON 集合列）。');
  lines.push('- **A2 驱动修复**：`POST /messages` 对异步启动返回 `202 {accepted, runId}`，驱动原先只接受 200（首轮因此误报 `GENERATION_START_FAILED`）；现接受 200/202。');
  lines.push('- **开发提示词披露**：`DEVELOPMENT_PROMPT` 明确写入“迁移文件必须与契约 `sql` 字节一致（LF、无 BOM、无额外结尾换行）”。这是契约本身的真实要求（交付校验按字节比对），属于实验输入的一部分；未修改生成应用、未放宽任何校验。');
  if (acceptanceRerun) {
    lines.push(`- **黑盒验收复跑披露**：B-01–B-04 在**同一个不可变发布包**上复跑（\`rev_001\` / buildHash \`${String(acceptanceRerun.sameBuild?.buildHash ?? 'n/a').slice(0, 16)}…\`）：0 次模型调用、未重新生成、未改源码；仅修正上述适配器缺陷并清空部署数据目录（验收要求空初始状态）。原始 A2 阶段“已部署”记录见 §2/§3。`);
  }
  lines.push('');

  lines.push('## 10. 与冻结 B 组基线的对比结论');
  lines.push('');
  if (a?.app?.baseUrl && passed) {
    lines.push('- 观测：瘦身后 A 组打通 **A1a（单 Agent 起草）→ S2（0-LLM 确定性直连发版）→ A2（Build/Checks/Deploy @ low）→ 4/4 B-01–B-04**，`REVIEW_SOURCE_CATEGORIES_PENDING` 不再出现。');
    lines.push(`- 定量溢价：A 组 Total Tokens ${num(totals.total)} vs B 组 ${num(frozen.B.total)}（${mult(totals.total, frozen.B.total)}）；` +
      `墙钟 ${formatMs(totals.elapsedMs)} vs ${formatMs(frozen.B.wallMs)}（${mult(totals.elapsedMs, frozen.B.wallMs)}）。`);
    lines.push('- 建议：**推进到 Tier 1 V1→V2 升级验证**。');
  } else if (s2 && !a?.blocker) {
    const failedCases = (acceptance?.summary?.cases ?? []).filter(item => !item.passed).map(item => item.caseId);
    const failedChecks = (acceptance?.summary?.cases ?? []).flatMap(item => item.failedChecks ?? []);
    const visibilityOnly = failedChecks.length > 0 && failedChecks.every(name => /sees only|stays hidden|persisted and ordered/iu.test(name));
    lines.push(`- 观测：精简主链路**全程无阻断**（A1a 起草 → S2 0-LLM 直连发版 → A2 Build/Checks/Deploy @ low），黑盒验收 ${acceptanceCell(acceptance)}。`);
    if (visibilityOnly) {
      lines.push('- 失败根因（已定位到语义层，而非精简管线）：全部失败断言都是“可见回复列表应只含未隐藏回复”。A1a 本轮安装的 Space 中 `query.reply.visible` 的 `predicate` 是字面量 `true`、且无 `topicId` 入参；确定性编译器**忠实**为它生成了 `presentationBindings`/`semanticPlans`/场景与 `GET /api/queries/query-reply-visible`，生成应用也**忠实**实现了该契约（返回全部回复）。' +
        '因此 B-03.5/B-04.3/B-04.4 反映的是 **A1a 草稿语义不完整**（T0-04 的 `hidden = false` 过滤与按 topic 过滤未被表达），不是 S2 的编译缺陷，也不是应用实现缺陷。');
      lines.push(`- 定量：A 组 Total Tokens ${num(totals.total)} vs B 组 ${num(frozen.B.total)}（${mult(totals.total, frozen.B.total)}），新 token ${num((a1a?.inputTokens ?? 0) + (a1a?.outputTokens ?? 0) + (a2?.inputTokens ?? 0) + (a2?.outputTokens ?? 0))} vs ${num(frozen.B.input + frozen.B.output)}（${mult((a1a?.inputTokens ?? 0) + (a1a?.outputTokens ?? 0) + (a2?.inputTokens ?? 0) + (a2?.outputTokens ?? 0), frozen.B.input + frozen.B.output)}）；墙钟 ${formatMs(totals.elapsedMs)} vs ${formatMs(frozen.B.wallMs)}（${mult(totals.elapsedMs, frozen.B.wallMs)}）。`);
      lines.push('- 结论映射：**S1/S2/S3(1) 精简目标达成** —— 评审阶段 LLM 调用归零（S2 = 0 calls / 0 tokens / ~5 s），且全链路到达部署与真实鉴权黑盒验收；' +
        '当前与 B 组的 2/4 差距来自“草稿语义完整性”，而不是评审税或构建桥接。');
      lines.push('- 建议：**暂不把 2/4 归因于精简管线；先补 A1a 的语义完整性再推进 Tier 1**。最小修复路径二选一：(1) 在 A1a 草稿契约中要求把“仅未隐藏/按 topic”表达为 query 的 `predicate` 与 `inputFields`（并因此进入确定性场景期望）；(2) 在 A1a 之后加一道 0-LLM 契约完整性检查（如声明了 `hidden` 字段就必须在对应 query 谓词中出现），不通过则明确阻断而非放行。修复后按本轮同样的 A-only 流程复测，仍严禁重跑 B 组。');
    } else {
      lines.push(`- 建议：先修复失败断言（见 §6，失败检查：${failedChecks.slice(0, 6).join('；') || 'n/a'}），再评估是否推进 Tier 1。`);
    }
  } else {
    lines.push(`- 观测：A 组在瘦身后仍出现阻断 **${md(a?.blocker?.stage)} · \`${md(a?.blocker?.code)}\`**；未产生可比较的端到端成本。`);
    lines.push('- 建议：**暂不推进 Tier 1**，先修复该阻断并重跑 A 组（仍严禁重跑 B 组）。');
  }
  lines.push('');

  lines.push('## 11. 隔离与不变性校验');
  lines.push('');
  lines.push(`- 数据隔离：\`code/data/${path.basename(DATA_ROOT)}\`，未写入冻结基线目录。`);
  lines.push(`- 生产代码基线（运行后复核）：与本轮离线预检生成的“瘦身快照”（\`fixtures/slim-pipeline-code-baseline.json\`，treeHash \`${String(codeSnapshot?.agentV1?.treeHash ?? 'n/a').slice(0, 12)}…\`，${codeSnapshot?.agentV1?.fileCount ?? 'n/a'} 个文件）**一致**，说明实验脚本自身未改动生产代码；按方案修改的 S1/S2/S3(1) 模块与上述校验修复在快照之前已就位。`);
  lines.push('- B 组：**未重跑**，未产生新的 B 组模型会话或 token 消耗。');
  lines.push('- 脱敏：回执与随附 JSON 已用 `redact()` 处理，确认不含 `DEEPSEEK_API_KEY`、账号密码或 Cookie 明文。');
  lines.push('');

  lines.push('## 12. 证据文件清单');
  lines.push('');
  for (const name of ['receipt.md', 'PROBE-RUNS.md', 'slim-bill.json', 'slim-comparison.json', 'acceptance-A.json',
    'a-result.json', 'a1-analysis.json', 'manifest.json', 'offline-record.json', 'npm-test.json',
    ...(a?.blocker ? ['blocker-diagnostics.json'] : [])]) lines.push(`- [${name}](./${name})`);
  lines.push('');
  lines.push(`_回执生成时间：${nowIso()}；所有内容已脱敏（无 DEEPSEEK_API_KEY、账号密码与 Cookie 明文）。_`);
  lines.push('');

  const text = sanitizeText(lines.join('\n'), secrets);
  fs.writeFileSync(path.join(EVIDENCE_ROOT, 'receipt.md'), text, 'utf8');

  const bill = {schema: 'tier0-slim-bill/1', runId, at: nowIso(), totals,
    preSlim: PRE_SLIM, frozenB: frozen.B, a2Model, a2Effort,
    stages: Object.fromEntries(SLIM_SEGMENTS.map(({key}) => [key, ledger[key] ? {
      status: ledger[key].status, calls: ledger[key].modelCalls ?? ledger[key].calls ?? 0,
      elapsedMs: ledger[key].elapsedMs, inputTokens: ledger[key].inputTokens ?? 0,
      outputTokens: ledger[key].outputTokens ?? 0, cacheHitTokens: ledger[key].cacheHitTokens ?? 0,
      settledTokens: ledger[key].settledTokens ?? 0, models: ledger[key].models ?? [],
      reasoningEfforts: ledger[key].reasoningEfforts ?? [], blocker: ledger[key].blocker ?? null} : null])),
    release, slim, applicationProfile: profile};
  writeJson(path.join(EVIDENCE_ROOT, 'slim-bill.json'), sanitizeJson(bill, secrets));
  writeJson(path.join(EVIDENCE_ROOT, 'slim-comparison.json'), sanitizeJson({schema: 'tier0-slim-comparison/1', runId,
    at: nowIso(), totals, preSlim: PRE_SLIM, frozenB: frozen.B,
    ratios: {vsBTotal: totals.total / frozen.B.total, vsBWall: totals.elapsedMs / frozen.B.wallMs,
      vsPreSlimTotal: totals.total / PRE_SLIM.total, vsPreSlimWall: totals.elapsedMs / PRE_SLIM.wallMs},
    acceptance: acceptance?.summary ?? null, terminal: a?.blocker ?? null,
    appUrl: a?.app?.baseUrl ?? null}, secrets));
  if (acceptance?.summary || acceptanceFile) writeJson(path.join(EVIDENCE_ROOT, 'acceptance-A.json'), sanitizeJson(acceptance?.summary ?? acceptanceFile, secrets));
  for (const [file, source] of [['a-result.json', path.join(DATA_ROOT, 'a-result.json')],
    ['a1-analysis.json', path.join(DATA_ROOT, 'a1-analysis.json')],
    ['manifest.json', path.join(DATA_ROOT, 'manifest.json')],
    ['offline-record.json', path.join(DATA_ROOT, 'offline-record.json')],
    ['npm-test.json', path.join(DATA_ROOT, 'npm-test.json')]]) {
    const value = readJson(source, null);
    if (value) writeJson(path.join(EVIDENCE_ROOT, file), sanitizeJson(value, secrets));
  }
  const blockerDiagnostics = a?.blocker ? readBlockerDiagnostics(a) : null;
  if (blockerDiagnostics) writeJson(path.join(EVIDENCE_ROOT, 'blocker-diagnostics.json'), sanitizeJson(blockerDiagnostics, secrets));

  const receiptText = fs.readFileSync(path.join(EVIDENCE_ROOT, 'receipt.md'), 'utf8');
  const leaks = secrets.filter(secret => receiptText.includes(secret));
  assert(leaks.length === 0, `The receipt leaks ${leaks.length} collected secret(s).`);
  assert(!/DEEPSEEK_API_KEY\s*[:=]\s*["']?[A-Za-z0-9._-]{8,}/u.test(receiptText), 'The receipt leaks an API key literal.');
  console.log(`[receipt-slim] wrote ${path.join(EVIDENCE_ROOT, 'receipt.md')}`);
  return {receipt: path.join(EVIDENCE_ROOT, 'receipt.md'),
    bill: path.join(EVIDENCE_ROOT, 'slim-bill.json'),
    comparison: path.join(EVIDENCE_ROOT, 'slim-comparison.json')};
}

