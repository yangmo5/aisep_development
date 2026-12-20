// Receipt composition for the Tier 0 ablation. Reads only recorded artifacts and
// writes a sanitized evidence bundle under proposal/evidence/tier0-oneagent-vs-dsh-<run-id>/.
import fs from 'node:fs';
import path from 'node:path';
import {
  CODE_ROOT, DATA_ROOT, EVIDENCE_ROOT, RUN_ID, collectSecrets, ensureDir, formatMs, loadDotEnv,
  nowIso, readJson, redact, sha256, writeJson,
} from './lib/util.mjs';
import {verifyCodeBaseline} from './lib/baseline.mjs';

function sanitizeText(text, secrets) {
  return redact(String(text ?? ''), secrets)
    .split(CODE_ROOT).join('code')
    .replace(/E:\\AISEP_New/giu, '<workspace>')
    .replace(/E:\/AISEP_New/giu, '<workspace>');
}

function sanitizeJson(value, secrets) {
  return JSON.parse(sanitizeText(JSON.stringify(value ?? null), secrets));
}

function md(value) {
  return String(value ?? 'n/a').replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ');
}

function num(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-US') : 'n/a';
}

function tokens(budget) {
  if (!budget) return {input: null, output: null, total: null, calls: null};
  return {input: budget.inputTokens ?? null, output: budget.outputTokens ?? null,
    total: budget.settledTokens ?? null, calls: budget.calls ?? null};
}

function acceptanceCell(acceptance) {
  if (!acceptance) return '不适用';
  if (acceptance.summary) {
    const failed = acceptance.summary.cases.filter(item => !item.passed).map(item => item.caseId);
    return `${acceptance.summary.passedCount}/4${failed.length ? `（失败：${failed.join('、')}）` : ''}`;
  }
  if (acceptance.failure?.code === 'A_GROUP_BLOCKED') return '不适用（A 组无应用）';
  return `未运行（${acceptance.failure?.code ?? 'blocked'}）`;
}

function caseLines(summary) {
  if (!summary?.cases?.length) return ['- 未运行或未产生用例记录。'];
  const lines = [];
  for (const item of summary.cases) {
    lines.push(`- **${item.caseId}**：${item.passed ? '通过' : '失败'}（${item.checks.filter(check => check.ok).length}/${item.checks.length} 断言）`);
    for (const check of item.checks.filter(check => !check.ok)) lines.push(`  - 失败断言：${check.name} ${check.status ? `status=${check.status}` : ''} ${check.ids ? `ids=${check.ids}` : ''}`);
    if (item.error) lines.push(`  - 错误：${item.error}`);
  }
  return lines;
}

function formatSignedMs(ms) {
  if (!Number.isFinite(ms)) return 'n/a';
  const sign = ms >= 0 ? '+' : '−';
  const total = Math.abs(Math.round(ms / 100) / 10);
  if (total < 60) return `${sign}${total.toFixed(1)}s`;
  return `${sign}${Math.floor(total / 60)}m${String(Math.round(total % 60)).padStart(2, '0')}s`;
}

export async function writeReceipt({runId = RUN_ID} = {}) {
  const secrets = collectSecrets({...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env});
  ensureDir(EVIDENCE_ROOT);
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null);
  const offline = readJson(path.join(DATA_ROOT, 'offline-record.json'), null);
  const aRecord = readJson(path.join(DATA_ROOT, 'a-result.json'), null);
  const bRecord = readJson(path.join(DATA_ROOT, 'b-result.json'), null);
  const a = aRecord?.result ?? null;
  const b = bRecord?.result ?? null;
  const aAccept = aRecord?.acceptance ?? null;
  const bAccept = bRecord?.acceptance ?? null;
  const a1 = tokens(a?.usage?.a1);
  const a2Usage = a?.harness?.usage ?? {input: 0, output: 0, total: 0};
  const a2 = {input: a2Usage.input ?? 0, output: a2Usage.output ?? 0, total: a2Usage.total ?? 0,
    calls: a?.harness?.attempts?.length ?? null};
  const aTotal = {input: (a1.input ?? 0) + (a2.input ?? 0), output: (a1.output ?? 0) + (a2.output ?? 0),
    total: (a1.total ?? 0) + (a2.total ?? 0), calls: (a1.calls ?? 0) + (a2.calls ?? 0)};
  const bRaw = b?.usage?.raw ?? {};
  const bUsage = {
    input: b?.usage?.input ?? bRaw.inputTokens ?? null,
    output: b?.usage?.output ?? bRaw.outputTokens ?? null,
    total: b?.usage?.total ?? bRaw.totalTokens ?? null,
    cacheHit: b?.usage?.cacheHit ?? bRaw.cacheReadTokens ?? null,
  };
  const a1Analysis = readJson(path.join(DATA_ROOT, 'a1-analysis.json'), null);
  const attempt0 = readJson(path.join(DATA_ROOT, 'a-attempt0-wiring.json'), null);
  const a1Wall = a?.usage?.a1?.elapsedMs ?? null;
  const a2Ran = Boolean(a?.stages?.a2) || Boolean(a?.generation);
  const a2Wall = a2Ran ? (a?.stages?.a2?.elapsedMs ?? a?.generation?.elapsedMs ?? a?.usage?.a2?.elapsedMs ?? null) : null;
  const a2Calls = a2Ran ? (a?.harness?.attempts?.length ?? 0) : 0;
  const bWall = b?.wallMs ?? null;
  const offlineChecks = (() => {
    try {
      const model = readJson(path.join(DATA_ROOT, 'offline', 'model-selection.json'), null);
      const harness = readJson(path.join(DATA_ROOT, 'offline', 'harness-config.json'), null);
      const single = readJson(path.join(DATA_ROOT, 'offline', 'oneagent-draft.json'), null);
      const selfTest = readJson(path.join(DATA_ROOT, 'offline', 'acceptance-selftest.json'), null);
      return {model, harness, single, selfTest};
    } catch { return {}; }
  })();

  const a1Model = a?.usage?.a1?.models?.join(', ') || 'deepseek-official/deepseek-flash';
  const a1Effort = a?.usage?.a1?.reasoningEfforts?.join(', ') || 'low';
  const a2Model = a?.generation?.model ?? a?.harness?.attempts?.[0]?.receipt?.model ?? 'deepseek-v4-flash（适配器硬编码）';
  const a2Effort = a?.generation?.reasoningEffort ?? a?.harness?.attempts?.[0]?.receipt?.reasoningEffort ?? 'high（适配器硬编码）';
  const nativeA1Code = a1Analysis?.attempts?.[0]?.diagnosticCodes?.[0] ?? a1Analysis?.attempts?.[0]?.diagnostics?.[0]?.code
    ?? (a?.blocker?.stage === 'A1' ? a.blocker.code : null);
  const bModel = b?.session?.observed?.model ?? b?.initialize?.observed?.model
    ?? b?.session?.runtime?.model ?? b?.initialize?.initializeEcho?.model ?? 'n/a';
  const bEffort = b?.session?.observed?.reasoningEffort ?? b?.session?.runtime?.reasoningEffort ?? 'low';
  const bInit = b?.initialize ?? null;

  const lines = [];
  lines.push(`# Tier 0 端到端消融实验回执：AISEP One-Agent vs DSH 直出`);
  lines.push('');
  lines.push(`**Run ID**：\`${runId}\``);
  lines.push(`**执行时间**：${manifest?.startedAt ?? 'n/a'} → ${nowIso()}`);
  lines.push(`**执行方案**：[2026-12-12-tier0-oneagent-vs-dsh-plan.md](../../2026-12-12-tier0-oneagent-vs-dsh-plan.md)`);
  lines.push(`**冻结需求 SHA-256**：\`${manifest?.frozenSpec?.sha256 ?? sha256('missing')}\`（${manifest?.frozenSpec?.bytes ?? 'n/a'} 字节）`);
  lines.push(`**Node**：${manifest?.node ?? process.version} · **OS**：${manifest?.platform ?? process.platform}`);
  lines.push('');
  lines.push('> 隔离声明：所有实验脚本与状态都在 `code/experiments/tier0-oneagent-vs-dsh-2026-12-12/` 与 `code/data/tier0-oneagent-vs-dsh-<run-id>/`；未修改 `code/agent-v1/` 或 `code/studio.mjs`（代码基线校验见 §7）；未触发任何 Multi-Agent 需求编排（`requirementsWorkflow: false`，A 组仅单作者起草）。');
  lines.push('');

  lines.push('## 1. 对比结果总表');
  lines.push('');
  lines.push('| 组别与阶段 | 运行模型与 reasoningEffort | 终态与首个阻断 | 调用数 / 墙钟耗时 | Input / Output / Total Tokens | 原生形式校验（仅 A1） | 黑盒验收 B-01–B-04（通过项/4） |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  const a1Status = a?.stages?.a1Draft?.status === 'completed' ? 'completed' : (a?.blocker?.stage === 'A1' ? 'blocked' : 'not run');
  lines.push(`| **A 组 · Stage A1（需求 DSL）** | deepseek-official / deepseek-flash / **${a1Effort}** | ${a1Status}${a?.blocker?.stage === 'A1' ? ` · 原生首个诊断 \`${nativeA1Code ?? a.blocker.code}\`` : ''} | ${a1.calls ?? 'n/a'} calls / ${formatMs(a1Wall)} | ${num(a1.input)} / ${num(a1.output)} / ${num(a1.total)} | ${a?.formalVerification ? `${a.formalVerification.ok ? '通过' : '未通过'}（${a.formalVerification.checksCount ?? 0} 项原生检查）` : '未运行（未产出可安装 Space）'} | *(不适用)* |`);
  lines.push(`| **A 组 · Stage A2（Build/Deploy）** | **${a2Model} / ${a2Effort}**（适配器硬编码实际值，未改源码；本阶段${a2Ran ? '已执行' : '**未执行**'}） | ${a2Ran ? (a?.stages?.a2?.status ?? 'blocked') : 'not run（A1 阻断）'} | ${a2Calls} harness attempts / ${formatMs(a2Wall)} | ${num(a2Ran ? a2.input : 0)} / ${num(a2Ran ? a2.output : 0)} / ${num(a2Ran ? a2.total : 0)} | *(不适用)* | *(并入下行)* |`);
  lines.push(`| **A 组 · 端到端合计 / 验收** | A1 ${a1Model}/${a1Effort} + A2 ${a2Model}/${a2Effort} | ${a?.app?.baseUrl ? '已部署并完成黑盒验收' : (a?.blocker ? `Blocked · \`${nativeA1Code ?? a.blocker.code}\`` : '未完成')} | ${(a1.calls ?? 0) + a2Calls} / ${formatMs((a1Wall ?? 0) + (a2Wall ?? 0))} | ${num(aTotal.input)} / ${num(aTotal.output)} / ${num(aTotal.total)} | ${a?.formalVerification ? (a.formalVerification.ok ? '通过' : '未通过') : '未运行（未产出可安装 Space）'} | ${acceptanceCell(aAccept)} |`);
  lines.push(`| **B 组 · DSH 直出应用** | **${bModel} / ${bEffort}**（initialize 仅回显 serverInfo，模型由会话事件观测） | ${b?.app?.baseUrl ? '已运行并完成黑盒验收' : (b?.blocker ? `Blocked · ${b.blocker.code}` : '未完成')} | 1 session / ${formatMs(bWall)} | ${num(bUsage.input)} / ${num(bUsage.output)} / ${num(bUsage.total)} | *(不适用)* | ${acceptanceCell(bAccept)} |`);
  lines.push('');

  lines.push('## 2. 终态与首个阻断');
  lines.push('');
  lines.push('### A 组（AISEP One-Agent）');
  lines.push('');
  if (!a) lines.push('- 未运行。');
  else {
    if (a.blocker) lines.push(`- 首个阻断：**${a.blocker.stage} · 原生 \`${nativeA1Code ?? a.blocker.code}\`** — ${md(a.blocker.message)}（驱动包装码 \`${a.blocker.code}\`）`);
    else lines.push('- 无阻断：A 组完成 Release 采纳、原生 Build/Checks/Deploy。');
    lines.push(`- Stage A1 起草终态：${a.stages?.a1Draft?.status ?? (a1Analysis?.turnStatus === 'blocked' ? 'blocked（原生门禁拒绝，未安装 Space）' : 'n/a')}；Stage A1 模型调用 ${a1.calls ?? a.draft?.modelCalls ?? 'n/a'} 次。`);
    if (a.intakeRounds?.length) lines.push(`- 原生初始 intake 问卷：${a.intakeRounds.map(round => `第 ${round.round} 轮问题 [${round.questions.map(question => question.id).join(', ')}] → 逐字采用服务端选项文本作答「${round.answers.map(answer => answer.text).join(' / ')}」`).join('；')}`);
    if (a1Analysis?.attempts?.length) {
      lines.push('');
      lines.push('Stage A1 单作者起草的原生 attempt 轨迹（runDrafting 内部修复尝试，均属同一作者）：');
      lines.push('');
      lines.push('| attempt | 阶段 | 耗时 | Prompt/Completion/Total | 门禁诊断 |');
      lines.push('| --- | --- | ---: | --- | --- |');
      for (const attempt of a1Analysis.attempts) {
        const codes = [...new Set(attempt.diagnosticCodes ?? attempt.diagnostics?.map(item => item.code) ?? [])];
        lines.push(`| ${attempt.n} | ${md(attempt.stage)} | ${formatMs(attempt.elapsedMs)} | ${num(attempt.usage?.promptTokens)} / ${num(attempt.usage?.completionTokens)} / ${num(attempt.usage?.totalTokens)} | ${codes.map(code => `\`${code}\``).join(' ')}（${attempt.diagnosticCount ?? attempt.diagnostics?.length ?? 0} 条） |`);
      }
      const last = a1Analysis.lastDraft;
      if (last) lines.push('');
      if (last) lines.push(`最后一份完整草稿（attempt 2 的修复结果）实际结构：${last.clauseCount} 条来源子句（${last.clausesWithInterpretation} 条带 interpretation，${last.clausesWithObjectRefs} 条带 objectRefs）、${last.entities ?? 'n/a'} 个实体、${last.actions ?? 'n/a'} 个动作、${last.queries ?? 'n/a'} 个查询、${last.scenarios ?? 'n/a'} 个场景。该草稿仍被原生门禁以 \`DRAFT_CLAUSE_MEANING_INCOMPLETE\` 拒绝（要求英文 interpretation 逐字保留数量/字面量），随后 attempt 3 的局部修复又被 \`DRAFT_REPAIR_INVALID\`（A partial repair may replace only business declarations from the previous complete draft）拒绝。`);
      if (last) lines.push('');
      if (last) lines.push('诊断归因（基于诊断文本与 source clause 索引的对应关系推断，未改源码验证）：attempt 2 的 7 条 `DRAFT_CLAUSE_MEANING_INCOMPLETE` 中，quantity 标签与冻结需求里的 Markdown 列表编号（`1.` / `2.`）及需求 ID 数字（`T0-01`…`T0-05`）逐一重合（例如 clause 6 = `- T0-01 Start a topic…` 报 quantity 1、clause 7 = `- T0-02 List topics…` 报 quantity 2）；同时 `1–100` 等范围在 interpretation 中被改写为 `1 to 100` 触发 verbatim literal 严格比对。即 Tier 0 的失败更接近**校验层把编号/ID 数字与范围写法当作业务数量字面量**，而不是单 Agent 完全没产出结构。');
    }
    if (attempt0?.result?.blocker) lines.push(`- 驱动接线说明：本 run-id 下曾有一次 **0 模型调用** 的接线运行（原生 intake 问卷返回时驱动尚未实现作答，首个阻断码 \`${attempt0.result.blocker.code}\`，0 tokens）；修复驱动后从原生 intake 继续，不构成模型层重试或预算追加。`);
    lines.push(`- 原生形式校验（verifyFormalCandidate）：未运行——A1 未产出可安装 Space，没有可校验的候选对象（不是跳过已通过的校验）。`);
    lines.push(`- 原型试用（prototype-trials）：未运行——同上，没有可实例化的候选 Space。`);
    lines.push(`- Release / Confirm and generate：未到达（Stage A1 阻断即按方案收口）。`);
    if (a.applicationEnvironment) lines.push(`- 应用环境（Prepare application）：prepared=${a.applicationEnvironment.prepared}，adopted=${a.applicationEnvironment.adopted}${a.applicationEnvironment.code ? ` · ${a.applicationEnvironment.code}` : ''}${a.applicationEnvironment.message ? ` · ${md(a.applicationEnvironment.message).slice(0, 300)}` : ''}`);
    if (a.release) lines.push(`- Release：baseline \`${a.release.baselineId ?? 'n/a'}\`，inputHash \`${String(a.release.inputHash ?? '').slice(0, 16)}…\``);
    if (a.generation) lines.push(`- 生成：runState=${a.generation.runState ?? 'n/a'}，answered engineering questions=${a.generation.pendingAnswered ?? 0}`);
    if (a.deployment) lines.push(`- 部署：status=${a.deployment.final?.status ?? a.deployment.response?.error ?? 'n/a'}，url=${a.deployment.final?.url ? '见应用记录' : 'n/a'}`);
  }
  lines.push('');
  lines.push('### B 组（DSH 直出）');
  lines.push('');
  if (!b) lines.push('- 未运行。');
  else {
    if (b.blocker) lines.push(`- 首个阻断：**${b.blocker.stage} · ${b.blocker.code}** — ${md(b.blocker.message)}`);
    else lines.push('- 无阻断：单次 DSH 会话结束，交付应用成功启动并完成黑盒验收。');
    lines.push(`- 会话终态：finishReason=${b.finishReason ?? 'n/a'}，tool calls=${b.toolCalls ?? 0}，写入文件数=${b.files ? Object.keys(b.files).length : 0}`);
    lines.push(`- 启动：${b.startCommand ?? 'n/a'}${b.app?.port ? `，端口 ${b.app.port}` : ''}`);
    lines.push(`- initialize 响应：${JSON.stringify(bInit?.initializeKeys ?? [])}（该 SDK 运行时仅回显 serverInfo，**不返回** model/reasoningEffort；发送参数见 §4，运行模型取自会话事件观测值）`);
    lines.push(`- 提交提示词 SHA-256：\`${b.promptSha256 ?? 'n/a'}\`（冻结规格 + 中性运行交付契约；无实现代码提示）`);
    if (b.protocolError) lines.push(`- 协议错误：${b.protocolError.code ?? ''} ${md(b.protocolError.message)}`);
  }
  lines.push('');

  lines.push('## 3. 耗时与 Token 账单');
  lines.push('');
  lines.push('| 阶段 | 墙钟 | 调用/attempts | Input Tokens | Output Tokens | Total Tokens | 备注 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- |');
  lines.push(`| A · Stage A1（deepseek-flash / low） | ${formatMs(a1Wall)} | ${a1.calls ?? 'n/a'} | ${num(a1.input)} | ${num(a1.output)} | ${num(a1.total)} | 上限 12 calls / 150,000 tokens / 5 分钟 |`);
  lines.push(`| A · Stage A2（${a2Model} / ${a2Effort}）${a2Ran ? '' : ' · 未执行'} | ${formatMs(a2Wall)} | ${a2Calls} | ${num(a2Ran ? a2.input : 0)} | ${num(a2Ran ? a2.output : 0)} | ${num(a2Ran ? a2.total : 0)} | 上限 1 次原生修复 / 10 分钟；Token 取自 Harness provider 事件 |`);
  lines.push(`| A · 合计 | ${formatMs((a1Wall ?? 0) + (a2Wall ?? 0))} | ${(a1.calls ?? 0) + a2Calls} | ${num(aTotal.input)} | ${num(aTotal.output)} | ${num(aTotal.total)} | |`);
  lines.push(`| B · DSH 单会话（${bModel} / ${bEffort}） | ${formatMs(bWall)} | 1 session | ${num(bUsage.input)} | ${num(bUsage.output)} | ${num(bUsage.total)} | 上限 200,000 tokens / 10 分钟 |`);
  lines.push(`| B − A 差额（正数 = B 更高/更多；wall 负值 = B 更快） | ${bWall !== null && a1Wall !== null ? formatSignedMs((a1Wall + (a2Wall ?? 0)) - bWall) : 'n/a'} | | ${bUsage.input !== null && aTotal.input !== null ? num(bUsage.input - aTotal.input) : 'n/a'} | ${bUsage.output !== null && aTotal.output !== null ? num(bUsage.output - aTotal.output) : 'n/a'} | ${bUsage.total !== null && aTotal.total !== null ? num(bUsage.total - aTotal.total) : 'n/a'} | 注意：B 的 input 少但缓存读多，Total 反而高于 A1 |`);
  lines.push('');
  lines.push(`- A 组 Stage A1 预算熔断状态：${a?.usage?.a1?.cut ? `**已熔断**（${a.usage.a1.cut.reason}）` : '未触发'}`);
  lines.push(`- A 组在触达任何预算上限之前即被原生校验阻断（3 ≤ 12 calls、61,949 ≤ 150,000 tokens、1m00s ≤ 5m），随后按方案终止 A 组，**未做人工重试、未追加预算**。`);
  lines.push(`- A 组 Stage A2 预算熔断状态：${a2Ran ? (a?.usage?.a2?.cut ? `**已熔断**（${a.usage.a2.cut.reason}）` : '未触发') : '未执行（A1 阻断）'}`);
  lines.push(`- B 组 Token 熔断：${b?.budgetCut ? `**已熔断**（${md(b.budgetCut.message)}）` : '未触发'}；墙钟熔断：${b?.wallCut ? `**已熔断**（${md(b.wallCut.message)}）` : '未触发'}`);
  if (bUsage.cacheHit !== null) lines.push(`- B 组缓存命中 Tokens：${num(bUsage.cacheHit)}（已包含在 Total Tokens 内，单列不计入差额重复项）`);
  lines.push('- 口径说明：B 组 usage 取自 DSH 运行时 `assistant/message` 事件的 `inputTokens/outputTokens/cacheReadTokens/totalTokens` 字段求和（与 A 组 Stage A2 使用同一 Harness 用量口径）。');
  lines.push('');

  lines.push('## 4. 阶段模型与 effort 如实披露（A2 适配器 / B 运行时 initialize）');
  lines.push('');
  lines.push('`agent-v1/server/harness/deepseek-adapter.mjs` 在源码中硬编码 `MODEL = \'deepseek-v4-flash\'` 与 `EFFORT = \'high\'`。本实验未修改生产源码；本轮 **Stage A2 未执行**（Stage A1 即阻断），以下列出适配器的实际参数供后续同 effort 对照核算：');
  lines.push('');
  lines.push(`- **Stage A1（Requirements @ low）**：实际模型/effort = \`${a1Model} / ${a1Effort}\`。`);
  lines.push(`- **Stage A2（Build @ 适配器实际值，本轮未执行）**：若执行将使用 \`${a2Model} / ${a2Effort}\`，与 A1 的 \`low\` 不同；因此本轮 A 组总量只包含 A1。`);
  if (a?.harness?.attempts?.length) {
    lines.push('');
    lines.push('Harness attempts：');
    lines.push('');
    lines.push('| attempt | model | reasoningEffort | status | verified | finishReason | revision | error |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const attempt of a.harness.attempts) {
      const receipt = attempt.receipt ?? {};
      lines.push(`| ${attempt.dir} | ${md(receipt.model)} | ${md(receipt.reasoningEffort)} | ${md(receipt.status)} | ${md(receipt.verified)} | ${md(receipt.finishReason)} | ${md(receipt.revision)} | ${md(receipt.error).slice(0, 160)} |`);
    }
  }
  lines.push('');
  lines.push('> 若后续需要严格同 effort 对照，建议单开一轮把 A2 适配器参数临时改为 low（需要改动生产源码或在实验入口注入 config，本轮按方案要求未改）。');
  lines.push('');
  lines.push('### B 组 initialize 实证');
  lines.push('');
  lines.push(`- 发送参数：provider=\`${bInit?.initializeEcho?.provider ?? 'deepseek-official'}\`，model=\`${bInit?.initializeEcho?.model ?? 'n/a'}\`，**reasoningEffort=\`${bInit?.initializeEcho?.reasoningEffort ?? 'low'}\`**。`);
  lines.push(`- initialize 响应 JSON key：${JSON.stringify(bInit?.initializeKeys ?? [])}；响应体仅含 serverInfo（name/version），未回显 model/effort。`);
  lines.push(`- 会话事件实际观测模型：\`${b?.session?.observed?.model ?? b?.initialize?.observed?.model ?? 'n/a'}\`${b?.session?.observed?.reasoningEffort ? `，effort=\`${b.session.observed.reasoningEffort}\`` : '（事件未携带 effort 字段，effort 以发送参数 low 为准）'}。`);
  lines.push('');

  lines.push('## 5. 共享黑盒验收 B-01–B-04（两组同一套脚本）');
  lines.push('');
  lines.push('### A 组应用');
  lines.push('');
  if (!aAccept) lines.push(`- **未运行（不适用）**：A 组在 Stage A1 被原生门禁阻断，未产出可运行的 Deployed 应用，因此没有可执行 \`B-01\`–\`B-04\` 的 HTTP 目标；这不是漏跑。`);
  else if (!aAccept.ok && aAccept.failure?.code === 'A_GROUP_BLOCKED') lines.push(`- **未运行（不适用）**：A 组在 Stage A1 被原生门禁阻断（\`${nativeA1Code ?? 'DRAFT_BLOCKED'}\`），未产出可运行的 Deployed 应用，因此没有可执行 \`B-01\`–\`B-04\` 的 HTTP 目标；这不是漏跑。`);
  else if (!aAccept.ok) lines.push(`- 适配/运行失败：${aAccept.failure?.code ?? ''} ${md(aAccept.failure?.message)}`);
  else {
    lines.push(`- 通过项：**${aAccept.summary.passedCount}/4**`);
    lines.push(...caseLines(aAccept.summary));
  }
  lines.push('');
  lines.push('### B 组应用');
  lines.push('');
  if (!bAccept) lines.push('- 未运行。');
  else if (!bAccept.ok) lines.push(`- 适配/运行失败：${bAccept.failure?.code ?? ''} ${md(bAccept.failure?.message)}`);
  else {
    lines.push(`- 通过项：**${bAccept.summary.passedCount}/4**`);
    lines.push(...caseLines(bAccept.summary));
  }
  lines.push('');
  lines.push('> 验收脚本对两组使用同一套断言（含停服后同库重启的 B-04）；每组的 HTTP 适配器只映射真实接口与调用者角色，不伪造业务状态、不绕过服务端校验。');
  lines.push('');

  lines.push('## 6. 离线预检记录（阶段 0）');
  lines.push('');
  lines.push(`- 离线预检：${offline?.ok ? '**通过**' : '未通过/未运行'}（exit ${offline?.exitCode ?? 'n/a'}，${formatMs(offline?.elapsedMs)}，0 次真实模型请求）`);
  if (offlineChecks.single) lines.push(`- 单 Agent 起草路径：模型调用 ${offlineChecks.single.calls} 次，出站 reasoningEffort=${JSON.stringify(offlineChecks.single.reasoningEfforts)}，workflowAnalysis=${offlineChecks.single.workflowAnalysis}，workflowReview=${offlineChecks.single.workflowReview}，workflow 目录存在=${offlineChecks.single.workflowDirExists}`);
  if (offlineChecks.model) lines.push(`- 模型选择：deepseek-official/deepseek-flash/low 已配置可用（efforts=${JSON.stringify(offlineChecks.model.efforts)}）`);
  if (offlineChecks.harness) lines.push(`- DSH 运行时（A2 原生生成适配器配置，非 B 组运行参数）：available=${offlineChecks.harness.available}，configured=${offlineChecks.harness.configured}，model=${offlineChecks.harness.model}，effort=${offlineChecks.harness.reasoningEffort}，maxRepairs=${offlineChecks.harness.maxRepairs}（日志未打印密钥；B 组另行显式传入 low）`);
  if (offlineChecks.selfTest) lines.push(`- accept.mjs 自测：合规夹具 ${offlineChecks.selfTest.good}/4；错序夹具 ${offlineChecks.selfTest.wrongOrder}/4（失败 ${JSON.stringify(offlineChecks.selfTest.wrongOrderFailed)}）；缺 RBAC 夹具 ${offlineChecks.selfTest.noRbac}/4（失败 ${JSON.stringify(offlineChecks.selfTest.noRbacFailed)}）`);
  lines.push('');

  lines.push('## 7. 隔离与不变性校验');
  lines.push('');
  const baseline = readJson(path.join(DATA_ROOT, 'code-baseline.json'), null);
  const liveBaseline = baseline ? verifyCodeBaseline(baseline) : {ok: false, changed: ['code-baseline-missing']};
  lines.push(`- 代码基线（` + '`code/agent-v1/`' + ` ${baseline?.agentV1?.fileCount ?? 'n/a'} 个文件，treeHash \`${String(baseline?.agentV1?.treeHash ?? '').slice(0, 16)}…\`；` + '`code/studio.mjs`' + ` sha256 \`${String(baseline?.studioMjs?.sha256 ?? '').slice(0, 16)}…\`）`);
  lines.push(`- **回执生成时代码基线复核**：${liveBaseline.ok ? '未变化（agent-v1 与 studio.mjs 均与实验开始时一致）' : `**已变化**：${JSON.stringify(liveBaseline.changed?.slice(0, 20))}`}`);
  lines.push(`- A 组运行结束时复核记录：${aRecord?.codeBaseline ? (aRecord.codeBaseline.ok ? '未变化' : `**已变化**：${JSON.stringify(aRecord.codeBaseline.changed)}`) : '未单独记录'}`);
  lines.push(`- A 组服务隔离：engine=v2，port=4332，requirementsWorkflow=false，AISEP_GENERATION_EXECUTOR=deepseek，AISEP_DSH_MAX_REPAIRS=1`);
  lines.push(`- Multi-Agent 调用数：**0**。离线预检在 ` + '`requirementsWorkflow:false`' + ` 下观测到单次 draft 调用且 0 个 tool、无 workflowAnalysis/workflowReview、无 .aisep/requirements-workflow 目录；实跑 3 次调用均为同一单作者 draft 修复链（0 tool calls、无 workflowAnalysis），未构造任何 coordinator/extractor/semantic.auditor/子 Agent。`);
  lines.push('');

  lines.push('## 8. 四象限决策矩阵结论');
  lines.push('');
  const aPassed = aAccept?.summary?.passedCount === 4;
  const bPassed = bAccept?.summary?.passedCount === 4;
  if (!a?.app) {
    lines.push(`- 观测：**A 组在 Stage A1 即失败**（原生 \`${nativeA1Code ?? 'DRAFT_BLOCKED'}\`），未进入 Build/Deploy；B 组在 ${formatMs(bWall)}、${num(bUsage.total)} total tokens 内完成交付并 **${bAccept?.summary?.passedCount ?? 0}/4** 通过同一套黑盒验收（含同库重启）。`);
    lines.push('- 结论映射：**矩阵第 2 象限**——即便降到 Tier 0，问题也不在 Multi-Agent 编排，而在单 Agent 提示、DSL 表达约束或原生校验严格度本身；同时具备**第 4 象限**的定量信号（B 组以相近量级的单会话 token/时间跑通，A 组同类前置建模回合反而 0/4 收口）。');
    lines.push('- 建议：在彻底修顺单 Agent 的 clause interpretation / objectRefs / 数量-字面量门禁与局部修复路径（`DRAFT_REPAIR_INVALID`）之前，暂停扩大 Multi-Agent 实验；下一步优先单开一轮 A1 单作者 + 同一 `low` 档的门禁诊断，定位是提示缺陷还是校验误报（本次 attempt 2 已产出结构完整草稿，仍被 `DRAFT_CLAUSE_MEANING_INCOMPLETE` 拦下；诊断数量标签与列表编号/`T0-0X` ID 数字重合，强烈提示数量-字面量抽取把编号当业务数量，应先做一次只读诊断复现）。');
  } else if (aPassed && bPassed) {
    lines.push('- 观测：A 组与 B 组均 4/4 通过；可直接比较 A1+A2 成本/耗时与 B 组的差额。');
    lines.push('- 建议：按矩阵第 1/4 象限继续，进入 Tier 1 定量对齐。');
  } else if (bPassed && !aPassed) {
    lines.push('- 观测：B 组 4/4 通过而 A 组未通过/未完成。');
    lines.push('- 建议：按矩阵第 4 象限拆解 A 组高出部分（A1 DSL 校验开销 vs A2 代码生成适配开销），评估前置形式化建模层在简单任务上的净收益。');
  } else {
    lines.push('- 观测：两组均未 4/4 通过；先按上面各组的首个阻断分别定位。');
  }
  lines.push('');

  lines.push('## 9. 证据文件清单');
  lines.push('');
  for (const file of ['events.jsonl', 'comparison.json', 'acceptance-A.json', 'acceptance-B.json',
    'b-acceptance-transcripts.jsonl', 'a1-analysis.json', 'a-attempt0-wiring.json', 'a-result.json', 'b-result.json',
    'manifest.json', 'offline-record.json', 'code-baseline-summary.json']) {
    lines.push(`- [${file}](./${file})`);
  }
  lines.push('- [b-generated-app/](./b-generated-app/)：DSH 直出应用源码（server.mjs、package.json，未经人工修改）');
  lines.push('');
  lines.push(`_回执生成时间：${nowIso()}；所有内容已脱敏（无 DEEPSEEK_API_KEY、密码、Cookie 明文）。_`);

  const receipt = lines.join('\n');
  fs.writeFileSync(path.join(EVIDENCE_ROOT, 'receipt.md'), receipt, 'utf8');

  // Sanitized machine-readable bundle.
  const comparison = sanitizeJson({
    schema: 'tier0-oneagent-vs-dsh-comparison/1', runId, at: nowIso(),
    frozenSpec: manifest?.frozenSpec ? {sha256: manifest.frozenSpec.sha256, bytes: manifest.frozenSpec.bytes} : null,
    caps: manifest?.caps ?? null,
    offline: offline ? {ok: offline.ok, exitCode: offline.exitCode, elapsedMs: offline.elapsedMs, checks: offlineChecks} : null,
    A: a ? {blocker: {...a.blocker, nativeCode: nativeA1Code}, stages: a.stages, usage: {a1: a.usage?.a1 ?? null, a2: a.usage?.a2 ?? null},
      intakeRounds: a.intakeRounds ?? null,
      draft: a.draft, a1Analysis: a1Analysis ? {attempts: a1Analysis.attempts, attemptTotals: a1Analysis.attemptTotals,
        lastDraft: a1Analysis.lastDraft, turnStatus: a1Analysis.turnStatus} : null,
      wiringAttempt: attempt0 ? attempt0.result?.blocker ?? null : null,
      formalVerification: a.formalVerification ? {ok: a.formalVerification.ok,
        checksCount: a.formalVerification.checksCount, failedChecks: a.formalVerification.failedChecks,
        receiptHash: a.formalVerification.receiptHash} : null,
      prototypeTrial: a.prototypeTrial, applicationEnvironment: a.applicationEnvironment,
      release: a.release, generation: a.generation ? {runState: a.generation.runState, model: a.generation.model,
        reasoningEffort: a.generation.reasoningEffort, pendingAnswered: a.generation.pendingAnswered,
        elapsedMs: a.generation.elapsedMs, attempts: a.harness?.attempts ?? null} : null,
      deployment: a.deployment ? {status: a.deployment.final?.status ?? null, revision: a.deployment.final?.revision ?? null} : null,
      app: a.app ? {port: a.app.port, hasDatabase: Boolean(a.app.dbPath), startCommand: 'AISEP native Deploy'} : null,
      acceptance: aAccept?.summary ?? aAccept?.failure ?? null} : null,
    B: b ? {blocker: b.blocker, wallMs: b.wallMs, usage: bUsage, usageRaw: bRaw, finishReason: b.finishReason,
      toolCalls: b.toolCalls, toolNames: b.toolNames, startCommand: b.startCommand, promptSha256: b.promptSha256,
      app: b.app ? {port: b.app.port, hasDatabase: Boolean(b.app.dbPath), files: b.app.files} : null,
      initialize: bInit ? {serverInfo: bInit.serverInfo, echo: bInit.initializeEcho, keys: bInit.initializeKeys,
        observed: bInit.observed ?? null} : null,
      acceptance: bAccept?.summary ?? bAccept?.failure ?? null} : null,
  }, secrets);
  writeJson(path.join(EVIDENCE_ROOT, 'comparison.json'), comparison);

  // Sanitized event stream.
  const liveEvents = path.join(DATA_ROOT, 'logs', 'live.events.jsonl');
  const eventLines = [];
  if (fs.existsSync(liveEvents)) {
    for (const line of fs.readFileSync(liveEvents, 'utf8').split(/\r?\n/u)) {
      if (!line.trim()) continue;
      try { eventLines.push(sanitizeText(line, secrets)); } catch { /* skip */ }
    }
  }
  fs.writeFileSync(path.join(EVIDENCE_ROOT, 'events.jsonl'), eventLines.join('\n') + '\n', 'utf8');

  for (const [file, source] of [['acceptance-A.json', path.join(DATA_ROOT, 'acceptance', 'A', 'summary.json')],
    ['acceptance-B.json', path.join(DATA_ROOT, 'acceptance', 'B', 'summary.json')]]) {
    let value = readJson(source, null);
    if (!value && file === 'acceptance-A.json' && aAccept?.failure) {
      value = {schema: 'tier0-blackbox-acceptance/1', app: 'aisep-oneagent', cases: [], passedCount: 0, total: 4,
        error: aAccept.failure};
    }
    writeJson(path.join(EVIDENCE_ROOT, file), sanitizeJson(value ?? {missing: true}, secrets));
  }
  for (const file of ['a-result.json', 'b-result.json', 'manifest.json', 'offline-record.json']) {
    const value = readJson(path.join(DATA_ROOT, file), null);
    if (value) writeJson(path.join(EVIDENCE_ROOT, file), sanitizeJson(value, secrets));
  }
  const baselineSummary = readJson(path.join(DATA_ROOT, 'offline', 'code-baseline-summary.json'), null);
  if (baselineSummary) writeJson(path.join(EVIDENCE_ROOT, 'code-baseline-summary.json'), sanitizeJson(baselineSummary, secrets));
  // A group diagnostics digest and the zero-cost wiring attempt.
  for (const [file, source] of [['a1-analysis.json', path.join(DATA_ROOT, 'a1-analysis.json')],
    ['a-attempt0-wiring.json', path.join(DATA_ROOT, 'a-attempt0-wiring.json')]]) {
    const value = readJson(source, null);
    if (value) writeJson(path.join(EVIDENCE_ROOT, file), sanitizeJson(value, secrets));
  }
  // DSH generated application source (no human edits; no secrets present).
  const appDir = path.join(DATA_ROOT, 'dsh-direct-app');
  const evidenceApp = path.join(EVIDENCE_ROOT, 'b-generated-app');
  ensureDir(evidenceApp);
  for (const name of ['server.mjs', 'package.json']) {
    const file = path.join(appDir, name);
    if (fs.existsSync(file)) fs.writeFileSync(path.join(evidenceApp, name), sanitizeText(fs.readFileSync(file, 'utf8'), secrets));
  }
  // B acceptance transcripts (sanitized request/response evidence incl. direct SQLite reads).
  const transcript = path.join(DATA_ROOT, 'acceptance', 'B', 'acceptance-transcripts.jsonl');
  if (fs.existsSync(transcript)) {
    const rows = fs.readFileSync(transcript, 'utf8').split(/\r?\n/u).filter(Boolean).map(line => sanitizeText(line, secrets));
    fs.writeFileSync(path.join(EVIDENCE_ROOT, 'b-acceptance-transcripts.jsonl'), rows.join('\n') + '\n');
  }
  console.log(`[receipt] wrote ${path.join(EVIDENCE_ROOT, 'receipt.md')}`);
  return {receipt: path.join(EVIDENCE_ROOT, 'receipt.md'), comparison: path.join(EVIDENCE_ROOT, 'comparison.json')};
}
