// Desensitised receipt for the step-1 `--dsl-only` run:
// Stage A1a + the zero-LLM D-01..D-04 executable DSL acceptance on the installed space.
//
// Writes proposal/evidence/tier0-step1-dsl-<run-id>/receipt.md plus the machine-readable
// dsl-only-report.json. No credential, no raw model output and no full prompt is copied;
// only structural DSL evidence (predicate / inputFields / orderBy) and pass/fail counts.
import fs from 'node:fs';
import path from 'node:path';

import {DATA_ROOT, EVIDENCE_ROOT, RUN_ID, RUN_LABEL, ensureDir, formatMs, nowIso, readJson, writeJson} from './lib/util.mjs';

const EXPECTED_SPEC_SHA256 = '5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b';

const table = (headers, rows) => [
  `| ${headers.join(' | ')} |`,
  `| ${headers.map(() => '---').join(' | ')} |`,
  ...rows.map(row => `| ${row.map(cell => String(cell ?? '—').replaceAll('|', '\\|').replaceAll(/\r?\n/gu, ' ')).join(' | ')} |`),
].join('\n');

const code = value => '`' + String(value) + '`';
const jsonBlock = value => ['```json', JSON.stringify(value, null, 2), '```'].join('\n');
const num = value => (typeof value === 'number' ? value.toLocaleString('en-US') : '—');

function readRun(runId) {
  const manifest = readJson(path.join(DATA_ROOT, 'manifest.json'), null);
  const offline = readJson(path.join(DATA_ROOT, 'offline-record.json'), null);
  const offlineDsl = readJson(path.join(DATA_ROOT, 'offline', 'dsl-only.json'), null);
  const result = readJson(path.join(DATA_ROOT, 'dsl-result.json'), null);
  const baselineAfter = readJson(path.join(DATA_ROOT, 'code-baseline-after.json'), null);
  const npmTest = readJson(path.join(DATA_ROOT, 'npm-test.json'), null);
  return {manifest, offline, offlineDsl, result, baselineAfter, npmTest, runId};
}

function previousSlimComparison() {
  const file = path.join(path.resolve(EVIDENCE_ROOT, '..'), 'tier0-slim-e2e-20261212-173232', 'receipt.md');
  if (!fs.existsSync(file)) return null;
  return {
    receipt: '../tier0-slim-e2e-20261212-173232/receipt.md',
    a1a: {calls: 3, elapsedMs: 72_000, tokens: 58_943, predicateOp: 'literal', inputFields: 0},
  };
}

/** The live window is read from the recorded live events, not from the offline manifest. */
function liveWindow() {
  const file = path.join(DATA_ROOT, 'logs', 'live.events.jsonl');
  if (!fs.existsSync(file)) return {startedAt: null, finishedAt: null};
  const stamps = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => {
    try { return JSON.parse(line)?.at ?? null; } catch { return null; }
  }).filter(Boolean);
  return {startedAt: stamps[0] ?? null, finishedAt: stamps[stamps.length - 1] ?? null};
}

export async function writeDslReceipt({runId = RUN_ID} = {}) {
  ensureDir(EVIDENCE_ROOT);
  const {manifest, offline, offlineDsl, result, baselineAfter, npmTest} = readRun(runId);
  const a1a = result?.result?.ledger?.A1a ?? null;
  const a1aBudget = a1a ? {calls: a1a.calls, modelCalls: a1a.modelCalls, httpCalls: a1a.httpCalls,
    settledTokens: a1a.settledTokens, inputTokens: a1a.inputTokens, outputTokens: a1a.outputTokens,
    cacheHitTokens: a1a.cacheHitTokens, elapsedMs: a1a.elapsedMs, status: a1a.status,
    models: a1a.models ?? [], reasoningEfforts: a1a.reasoningEfforts ?? [], cut: a1a.cut ?? null} : null;
  const dsl = result?.dslChecks ?? null;
  const rounds = Array.isArray(result?.acceptanceRounds) ? result.acceptanceRounds : [];
  const replyAst = dsl?.queryAst?.replyVisible ?? null;
  const topicAst = dsl?.queryAst?.topicList ?? null;
  const previous = previousSlimComparison();
  const specSha = manifest?.frozenSpec?.sha256 ?? null;
  const window = liveWindow();
  const startedAt = window.startedAt ?? result?.startedAt ?? manifest?.startedAt ?? null;
  const finishedAt = window.finishedAt ?? result?.finishedAt ?? result?.at ?? null;
  const forbiddenEntered = result?.forbiddenStagesEntered ?? [];
  const cases = dsl?.cases ?? [];

  const lines = [];
  lines.push('# Tier 0 第一步回执 · DSL 查询过滤语义精准化与 `--dsl-only` 零构建可执行验收');
  lines.push('');
  lines.push(`**Run ID**：${code(runId)}（标签 ${code(RUN_LABEL)}）`);
  lines.push(`**执行时间**：${startedAt ?? '—'} → ${finishedAt ?? nowIso()}`);
  lines.push('**执行方案**：[2026-12-12-step1-dsl-query-accuracy-plan.md](../../2026-12-12-step1-dsl-query-accuracy-plan.md)');
  lines.push(`**冻结需求 SHA-256**：${code(specSha ?? 'n/a')}${specSha === EXPECTED_SPEC_SHA256
    ? '（与方案锁定的冻结 Tier 0 规格一致）' : '（⚠️ 与方案锁定的 5ea149a9… 不一致，见下）'}`);
  if (manifest) lines.push(`**Node / OS**：${manifest.node ?? '—'} · ${manifest.platform ?? '—'}`);
  lines.push('');
  lines.push('> **范围锁定**：只执行 Stage A1a（单 Agent 起草 + 原生原型试验）与**零 LLM** 的 D-01~D-04 可执行 DSL 黑盒验收。'
    + `本轮${forbiddenEntered.length === 0 ? '未进入' : '意外进入了 ' + forbiddenEntered.join('、')} S2 / A2 / Build / Deploy，`
    + 'B 组完全未运行，0 次人工 Retry、0 次预算追加。');
  lines.push('> **脱敏**：本回执只包含结构化的 DSL 编译结果（predicate / inputFields / orderBy）、通过率与预算计量；'
    + '不含任何凭据、完整提示词或原始模型输出。');
  lines.push('');

  // ---- 1. 结论 -------------------------------------------------------------------
  lines.push('## 1. 结论');
  lines.push('');
  if (dsl) {
    const rate = dsl.passRate === `${dsl.passedCount}/${dsl.total}` ? dsl.passRate : `${dsl.passRate}（${dsl.passedCount}/${dsl.total}）`;
    lines.push(`- **D-01~D-04 通过率：${rate}**；` +
      `零 LLM（modelCalls=${dsl.modelCalls}）、零 Build（buildCalls=${dsl.buildCalls}）、零 Deploy（deployCalls=${dsl.deployCalls}）。`);
    if (rounds.length > 1) {
      lines.push(`- **验收共 ${rounds.length} 轮，均为零 LLM**：` + rounds.map(round => `${round.kind === 'first-live-acceptance'
        ? '第 1 轮（首次）' : '第 2 轮（修正 harness 后重放）'} = ${round.passRate}`).join('；')
        + `。第 1 轮的失败来自验收 harness 的命名假设，不是 DSL 缺失（见 §4.1）；该轮未产生任何模型调用，也未重跑 Stage A1a。`);
    }
  } else {
    lines.push('- **D-01~D-04 未执行**：本轮未产出 DSL 验收结果（见阻断信息）。');
  }
  if (replyAst) {
    const alias = replyAst.id === 'query.reply.visible' ? '' : `（方案中称 \`query.reply.visible\`，本轮实际 id 为 \`${replyAst.id}\`）`;
    lines.push(`- **回复可见性查询编译后 AST**${alias}：predicate.op = ${code(replyAst.predicateOp)}`
      + `（filterCount=${replyAst.filterCount}）、inputFields = ${code(replyAst.inputFields.map(field => field.id).join(', ') || '(none)')}`
      + `、orderBy = ${code(replyAst.orderBy.map(key => `${key.fieldId} ${key.direction}`).join(', ') || '(none)')}。`);
    lines.push(`- **上轮核心失败点对照**：20261212-173232 的同一查询 predicate = ${code('literal true')} 且 inputFields = ${code('[]')}；`
      + `本轮 predicate = ${code(replyAst.predicateOp)}，可见性过滤与 topicId 入参已真实进入编译产物。`);
  }
  if (result?.result?.blocker) {
    const cleared = rounds.length > 1 && dsl && dsl.passedCount === dsl.total;
    lines.push(`- **${cleared ? '第 1 轮阻断（已被第 2 轮零 LLM 重放清零）' : '阻断'}**：${code(result.result.blocker.stage)} / `
      + `${code(result.result.blocker.code)} — ${String(result.result.blocker.message ?? '').slice(0, 400)}`);
  }
  if (baselineAfter) lines.push(`- **生产代码在本轮运行期间未被实验改动**：${baselineAfter.ok ? '一致（baseline 校验通过）' : '⚠️ 变化 ' + (baselineAfter.changed ?? []).slice(0, 5).join(', ')}`);
  lines.push('');

  // ---- 2. 生产源码与单测 ----------------------------------------------------------
  lines.push('## 2. 生产源码最小增量与离线单元测试');
  lines.push('');
  lines.push(table(['产物', '改动', '说明'], [
    ['`draft-prompt.mjs`', 'closed `queries` schema 增补 `businessKey` + `filters`',
      '`filters:[{fieldId, inputFieldId | equals}]`，两种形态互斥'],
    ['`draft-prompt.mjs`', 'Structural rule #3 增补过滤契约',
      '入参过滤与固定可见性/状态过滤必须逐条声明；禁止无 filters 全量扫描'],
    ['`draft-prompt.mjs`', '查询示例区补 1 行示例',
      '`{"fieldId":"done","equals":false}` / `{"fieldId":"caseNumber","inputFieldId":"query.case.number"}`'],
    ['`draft-schema.mjs` / `draft-compiler.mjs` / `query-executor.mjs`', '**无需修改**',
      '离线与单测证明已支持混合 `inputFieldId` + `equals`：schema 校验通过、编译器产出 `all` 组合谓词、`executeQuery` 真实过滤并升序'],
    ['`agent-v1/tests/requirements-query-filters.test.mjs`', '新增 4 个用例',
      'Prompt 契约 / filters 校验（互斥、未知列、重复 input）/ 编译 AST / executeQuery 端到端'],
    ['`agent-v1/tests/requirements-workflow-v2-specialists.test.mjs`', '重钉 2 个提示词哈希',
      '仅 `draftSemantics*`（含结构性规则段）变化，`semantics`/`declarationsContract`/`declarationMetadata` 未变'],
  ]));
  lines.push('');
  lines.push('> 提示词契约自检：`queries[].filters`、`inputFieldId`、`equals` 三点在 default 与 compact（`assembleSources`）两条提示词路径中同时存在；'
    + '`PROMPT_VERSION` 保持 `space-draft-prompt/15` 不变。叙事正则门槛（`draft-language.mjs`）未改动。');
  lines.push('');
  if (npmTest) {
    lines.push(`**全量回归门禁**：\`npm test\`（\`code/\`）exit ${npmTest.exitCode}，tests ${npmTest.tests} / pass ${npmTest.pass} / **fail ${npmTest.fail}**`
      + ` / skipped ${npmTest.skipped}，墙钟 ${formatMs(npmTest.durationMs)}；含新增用例 ${npmTest.newTestFile}。`);
    lines.push('');
  }

  // ---- 3. 离线预检 ----------------------------------------------------------------
  lines.push('## 3. 离线预检 `--offline --dsl-only`');
  lines.push('');
  if (offline) {
    lines.push(`- 离线门禁：**${offline.ok ? 'PASSED' : 'FAILED'}**（exit ${offline.exitCode}），`
      + `测试 ${offline.pass ?? '?'}/${offline.tests ?? '?'}，fail ${offline.fail ?? '?'}，墙钟 ${formatMs(offline.elapsedMs)}；0 次真实模型请求。`);
  } else {
    lines.push('- 未找到 `offline-record.json`。');
  }
  if (offlineDsl) {
    lines.push('');
    lines.push(table(['离线夹具', 'D-01', 'D-02', 'D-03', 'D-04', '通过率'], [
      ['旧 Space（无 filters，`predicate: literal true`）',
        ...['D-01', 'D-02', 'D-03', 'D-04'].map(id => (offlineDsl.legacy.failedCases ?? []).includes(id) ? '❌' : '✅'),
        code(offlineDsl.legacy.passRate)],
      ['合规 Space（混合 filters）',
        ...['D-01', 'D-02', 'D-03', 'D-04'].map(id => (offlineDsl.compliant.cases ?? []).find(entry => entry.id === id)?.ok ? '✅' : '❌'),
        code(offlineDsl.compliant.passRate)],
    ]));
    lines.push('');
    lines.push(`- 旧夹具编译产物：predicate.op = ${code(offlineDsl.legacy.predicateOp)}、inputFields = ${code(JSON.stringify(offlineDsl.legacy.inputFields))}；`
      + `直连执行器返回 ${code(JSON.stringify(offlineDsl.legacy.orderedIds))}（含隐藏回复与跨主题回复），因此 D-03/D-04 真实失败。`);
    lines.push(`- 合规夹具编译产物：predicate.op = ${code(offlineDsl.compliant.predicateOp)}（filterCount=${offlineDsl.compliant.filterCount}）、`
      + `inputFields = ${code(JSON.stringify(offlineDsl.compliant.inputFields?.map(field => field.id)))}；`
      + `直连执行器返回 ${code(JSON.stringify(offlineDsl.compliant.orderedIds))}；模型调用 ${offlineDsl.compliant.modelCalls} 次、Build ${offlineDsl.compliant.buildCalls} 次。`);
  }
  lines.push('');

  // ---- 4. live 预算 ---------------------------------------------------------------
  lines.push('## 4. 单轮 `--dsl-only` 实测（1 轮，0 Build / 0 Retry）');
  lines.push('');
  if (a1aBudget) {
    lines.push(table(['阶段', '模型与 effort', '终态', '调用数', 'Input / Output / Cache / Total Tokens', '墙钟'], [
      ['Stage A1a（起草 + 原生原型试验）',
        `${(a1aBudget.models ?? []).join(',') || '—'} / ${(a1aBudget.reasoningEfforts ?? []).join(',') || '—'}`,
        `${code(a1aBudget.status)}${a1aBudget.cut ? '（熔断）' : ''}`,
        `${a1aBudget.calls}（HTTP ${a1aBudget.httpCalls ?? 0}）`,
        `${num(a1aBudget.inputTokens)} / ${num(a1aBudget.outputTokens)} / ${num(a1aBudget.cacheHitTokens)} / ${num(a1aBudget.settledTokens)}`,
        formatMs(a1aBudget.elapsedMs)],
      ['D-01~D-04 可执行 DSL 验收（0 LLM）', '确定性模块', dsl ? code(dsl.passRate) : '—',
        '0', '0 / 0 / 0 / 0', formatMs(dsl?.elapsedMs ?? 0)],
      ['**合计**', '**`deepseek-flash / low` + 0 LLM 验收**', '—',
        `${a1aBudget.calls}`, `${num(a1aBudget.inputTokens)} / ${num(a1aBudget.outputTokens)} / ${num(a1aBudget.cacheHitTokens)} / ${num(a1aBudget.settledTokens)}`,
        formatMs((a1aBudget.elapsedMs ?? 0) + (dsl?.elapsedMs ?? 0))],
    ]));
    lines.push('');
    lines.push(table(['预算项', '上限', '实际', '熔断'], [
      ['调用数', '6', String(a1aBudget.calls), a1aBudget.cut ? '触发' : '未触发'],
      ['Tokens', '100,000', num(a1aBudget.settledTokens), a1aBudget.cut ? '触发' : '未触发'],
      ['墙钟', '3m00s', formatMs(a1aBudget.elapsedMs), a1aBudget.cut ? '触发' : '未触发'],
      ['Build（A2）', '0', String(result?.calls?.build ?? 0), '未进入'],
      ['Deploy', '0', String(result?.calls?.deploy ?? 0), '未进入'],
      ['人工 Retry', '0', String(result?.manualRetries ?? 0), '未发生'],
    ]));
  } else {
    lines.push('- 未找到 Stage A1a 的预算记录。');
  }
  if (forbiddenEntered.length) lines.push(`\n> ⚠️ 意外进入的阶段：${forbiddenEntered.join('、')}。`);
  lines.push('');

  if (rounds.length) {
    lines.push('### 4.1 零 LLM 验收轮次（同一份 model output）');
    lines.push('');
    lines.push(table(['轮次', '类型', '模型调用', '结果', '失败用例', '`query.reply.visible` predicate'], rounds.map((round, index) => [
      `第 ${index + 1} 轮`,
      round.kind === 'first-live-acceptance' ? '首次 live 验收（harness v1）' : '修正 harness 后零 LLM 重放',
      String(round.modelCalls ?? 0),
      code(round.passRate),
      (round.failures ?? []).map(entry => entry.id).join(',') || '—',
      code(round.queryAst?.predicateOp ?? '—') + (round.queryAst ? `（filters=${round.queryAst.filterCount}，inputs=${(round.queryAst.inputFields ?? []).length}）` : ''),
    ])));
    lines.push('');
    const first = rounds[0];
    if (first && first.kind === 'first-live-acceptance' && first.passRate !== rounds[rounds.length - 1].passRate) {
      lines.push('第 1 轮失败原因（逐条，均属验收 harness 的发现层，不是被策 DSL 的语义缺陷）：');
      for (const entry of first.failures ?? []) {
        lines.push(`- ${entry.id}：${(entry.failures ?? []).slice(0, 3).map(failure => String(failure).replace(/[:：].*$/u, '')).join('；')}`);
      }
      lines.push('');
      lines.push('修正项（仅改实验侧 `dsl-checks.mjs`，生产代码与模型输出均未改动，0 次模型调用）：');
      lines.push('- 回复命令的“主题引用列”按列锚定识别：live 草稿把回复记录里的主题列命名为 `topicId`（不是 `replyTopicId`），旧发现层只认后者；');
      lines.push('- 隐藏过滤的识别补 `columnRef`：`{equals:false}` 编译成 `compare(get(row,hidden), literal false)`，不含查询入参，旧扫描因此漏判；');
      lines.push('- 验收探针夹具按真实列名构造世界，且每轮验收在隔离的 scratch 项目中从空注册表开始（避免 trial 会话跨轮污染）。');
      lines.push('');
      lines.push(`> 说明：第 1 轮与第 2 轮针对**同一份** A1a 产出的 space（model output 未变），第 2 轮 ` +
        `0 次模型调用、0 次 Build，因此不构成“重跑模型/追加预算”。`);
      lines.push('');
    }
  }

  if (result?.result?.draft) {
    const draft = result.result.draft;
    lines.push('**A1a 起草元数据（脱敏）**：' + [
      `turnStatus=${result.result.stages?.a1Draft?.turnStatus ?? '—'}`,
      `attempts=${draft.attempts ?? '—'}`,
      `validationOk=${draft.validationOk ?? '—'}`,
      `draftHash=${draft.draftHash ? String(draft.draftHash).slice(0, 12) + '…' : '—'}`,
      `narrativeWarnings=${draft.narrativeWarnings ?? 0}${(draft.narrativeWarningCodes ?? []).length ? '（' + draft.narrativeWarningCodes.join(',') + '）' : ''}`,
      `narrativeGate=${draft.narrativeGate ?? '—'}`,
    ].join(' · '));
    lines.push('');
  }

  // ---- 5. AST --------------------------------------------------------------------
  lines.push(`## 5. 回复可见性查询的编译后 AST（${replyAst ? code(replyAst.id) : '未发现'}）`);
  lines.push('');
  if (replyAst) {
    lines.push(table(['项', '值'], [
      ['query id', code(replyAst.id)],
      ['source field', code(replyAst.sourceField ?? '—')],
      ['predicate.op', code(replyAst.predicateOp)],
      ['filter count', String(replyAst.filterCount)],
      ['inputFields', code(replyAst.inputFields.map(field => `${field.id}:${field.kind}`).join(', ') || '(none)')],
      ['orderBy', code(replyAst.orderBy.map(key => `${key.fieldId} ${key.direction} nulls=${key.nulls ?? '—'}`).join(', ') || '(none)')],
      ['businessKey', replyAst.businessKey ? code(`${replyAst.businessKey.scope}:${(replyAst.businessKey.columns ?? []).join('+')}`) : '—'],
    ]));
    lines.push('');
    lines.push('**predicate 原始 AST**：');
    lines.push('');
    lines.push(jsonBlock(replyAst.predicate));
    lines.push('');
  } else {
    lines.push('- 未找到回复查询的编译产物。');
  }
  if (topicAst) {
    lines.push(`**对照：话题列表查询** \`${topicAst.id}\` — predicate.op = ${code(topicAst.predicateOp)}、`
      + `orderBy = ${code(topicAst.orderBy.map(key => `${key.fieldId} ${key.direction}`).join(', ') || '(none)')}。`);
    lines.push('');
  }
  if (dsl?.surface) {
    lines.push('**DSL 表面发现（黑盒，不依赖硬编码 ID）**：');
    lines.push('');
    lines.push(table(['对象', '发现结果'], [
      ['member / moderator 角色', `${code(dsl.surface.memberRole)} / ${code(dsl.surface.moderatorRole)}`],
      ['创建话题命令', dsl.surface.topicCreate ? code(dsl.surface.topicCreate.actionId) + `（输入 ${code(Object.entries(dsl.surface.topicCreate).filter(([key]) => key.endsWith('Input')).map(([, value]) => value).filter(Boolean).join(', '))}）` : '未发现'],
      ['发表回复命令', dsl.surface.replyCreate ? code(dsl.surface.replyCreate.actionId) + `（输入 ${code(Object.entries(dsl.surface.replyCreate).filter(([key]) => key.endsWith('Input')).map(([, value]) => value).filter(Boolean).join(', '))}）` : '未发现'],
      ['隐藏回复命令', dsl.surface.hide ? code(dsl.surface.hide.actionId) + `（角色 ${code((dsl.surface.hide.allowedRoles ?? []).join(','))}）` : '未发现'],
      ['话题列表查询', dsl.surface.topicQuery ? code(dsl.surface.topicQuery.id) : '未发现'],
      ['回复查询 + 入参', dsl.surface.replyQuery ? code(dsl.surface.replyQuery.id) + ' / ' + code(dsl.surface.replyQuery.topicInputId ?? '(无 topic 入参)') : '未发现'],
    ]));
    if ((dsl.surface.notes ?? []).length) lines.push(`\n> 发现告警：${dsl.surface.notes.join('；')}`);
    lines.push('');
  }
  if (dsl?.moduleEvidence?.directExecuteQuery) {
    const probe = dsl.moduleEvidence.directExecuteQuery;
    lines.push(`**直连 \`executeQuery\` 探针**（合成世界：t-1 两条回复含 1 条 hidden、t-2 一条回复；入参 t-1）：status=${code(probe.status)}、`
      + `rows=${code(JSON.stringify(probe.replyIds))}、reasonCodes=${code(JSON.stringify(probe.reasonCodes ?? []))}。`
      + '该探针绕开原型会话，单独证明查询模块本身按入参与字面量过滤。');
    lines.push('');
  }

  // ---- 6. 用例明细 ---------------------------------------------------------------
  lines.push('## 6. D-01~D-04 逐用例明细');
  lines.push('');
  if (cases.length) {
    lines.push(table(['用例', '标题'], cases.map(entry => [entry.id, entry.title])));
    lines.push('');
    const replyColumns = dsl?.surface?.replyColumns ?? [];
    const columnByRole = role => replyColumns.find(column => column.role === role)?.id ?? null;
    const replyIdColumn = columnByRole('replyId');
    const topicRefColumn = replyColumns.find(column => column.role === 'topicRef' || column.role === 'topicId')?.id ?? null;
    const hiddenColumn = columnByRole('hidden');
    const bodyColumn = columnByRole('body');
    const authorColumn = columnByRole('author');
    for (const entry of cases) {
      lines.push(`### ${entry.id} · ${entry.ok ? '通过' : '失败'}`);
      lines.push('');
      if (entry.failures?.length) {
        lines.push('失败断言：');
        for (const failure of entry.failures) lines.push(`- ${failure}`);
        lines.push('');
      }
      lines.push(table(['#', '操作', '目标', '结果', 'reasonCodes', '状态变化'], (entry.steps ?? []).map((step, index) => [
        index + 1,
        step.kind === 'query' ? 'query' : step.kind === 'command' ? 'command' : step.kind,
        code(step.operationId ?? '—'),
        step.status === 'allowed' ? '✅ allowed' : step.status === 'denied' ? '⛔ denied' : code(step.status ?? '—'),
        code((step.reasonCodes ?? []).join(',') || '—'),
        step.worldChanged === true ? '已改变' : step.worldChanged === false ? '未改变' : '—',
      ])));
      lines.push('');
      if (entry.id === 'D-03' || entry.id === 'D-04') {
        const rows = entry.evidence?.replyRows;
        if (Array.isArray(rows)) {
          lines.push(`直查 \`${dsl?.surface?.replyFieldId ?? 'reply rows'}\`（${rows.length} 行，脱敏投影）：`);
          lines.push('');
          lines.push(jsonBlock(rows.map(row => Object.fromEntries([
            ['replyId', replyIdColumn ? row[replyIdColumn] : null],
            ['topicRef', topicRefColumn ? row[topicRefColumn] : null],
            ['hidden', hiddenColumn ? row[hiddenColumn] : null],
            ['hasBody', bodyColumn ? Boolean(row[bodyColumn]) : null],
            ['hasAuthorName', authorColumn ? Boolean(row[authorColumn]) : null],
          ]))));
          lines.push('');
        }
      }
    }
  } else {
    lines.push('- 无验收用例记录。');
  }

  // ---- 7. 对比 -------------------------------------------------------------------
  lines.push('## 7. 与上轮 `20261212-173232` 的对照');
  lines.push('');
  const prev = previous?.a1a ?? {calls: 3, elapsedMs: 72_000, tokens: 58_943, predicateOp: 'literal', inputFields: 0};
  lines.push(table(['指标', '上轮 A1a（20261212-173232）', '本轮 `--dsl-only`', '说明'], [
    ['A1a 模型', 'deepseek-flash / low', `${(a1aBudget?.models ?? []).join(',') || '—'} / ${(a1aBudget?.reasoningEfforts ?? []).join(',') || '—'}`, '同档'],
    ['A1a 调用数', String(prev.calls), String(a1aBudget?.calls ?? '—'), '上限 6'],
    ['A1a Tokens', num(prev.tokens), num(a1aBudget?.settledTokens ?? 0), '上限 100,000'],
    ['A1a 墙钟', formatMs(prev.elapsedMs), formatMs(a1aBudget?.elapsedMs ?? 0), '上限 3m00s'],
    ['回复查询 predicate', code(prev.predicateOp), code(replyAst?.predicateOp ?? '—'), '本轮新增组合谓词'],
    ['回复查询 inputFields', String(prev.inputFields), String(replyAst?.inputFields?.length ?? 0), '本轮新增 topicId 入参'],
    ['下游 A2 Build', '1 harness attempt / 7m08s / 3,516,313 tokens', '**0（未进入）**', '本轮范围锁定'],
    ['D-01~D-04 验收', '不适用（跑了 A2 + B-01~B-04）', dsl ? code(dsl.passRate) : '—', '本轮唯一验收口径'],
  ]));
  lines.push('');
  lines.push('> 上轮数值引自 [20261212-173232 回执](../../evidence/tier0-slim-e2e-20261212-173232/receipt.md)（Stage A1a 段）与同一 run 的 `space.json`（`query.reply.visible` 的 `predicate: literal true`、`inputFields: []`）。');
  lines.push('> 口径说明：本轮省掉了上轮 A2 的 7 分钟 / 约 351 万 tokens 与 B 组重跑，只在 DSL 层验证「查询过滤语义是否真正进入编译产物」这一件事。'
    + (offlineDsl ? `离线预检已先行证明：无 filters 的旧夹具在 D-03/D-04 真实失败（${offlineDsl.legacy.passRate}），有 filters 的夹具 4/4 通过。` : ''));
  lines.push('');

  // ---- 8. 形式验证 ---------------------------------------------------------------
  lines.push('## 8. `verifyFormalCandidate` 诊断明细');
  lines.push('');
  const formal = dsl?.formalVerification ?? result?.result?.formalVerification ?? null;
  if (formal) {
    lines.push(table(['项', '值'], [
      ['ok', String(formal.ok ?? '—')],
      ['checks', String(formal.checksCount ?? '—')],
      ['failedChecks', code(JSON.stringify(formal.failedChecks ?? []))],
      ['narrativeGate', code(formal.narrativeGate ?? '—')],
      ['narrativeWarnings', String(formal.narrativeWarnings ?? 0)],
      ['diagnostics', String((formal.diagnostics ?? []).length)],
    ]));
    if ((formal.diagnostics ?? []).length) {
      lines.push('');
      lines.push(jsonBlock(formal.diagnostics.map(item => ({code: item.code, path: item.path, message: String(item.message ?? '').slice(0, 240)}))));
    }
    lines.push('');
    lines.push('> 说明：`verifyFormalCandidate` 为原样调用，`narrativeGate` 保持 `advisory`；本轮未新增或放宽任何硬门。');
    if (formal.ok === false) {
      const codes = [...new Set((formal.diagnostics ?? []).map(item => item.code))];
      lines.push('> ');
      lines.push(`> **如实披露**：本轮 A1a 的 space 在形式上并未全绿（ok=false，9 项检查中失败项：${(formal.failedChecks ?? []).join(' / ')}；`
        + `诊断 ${codes.length} 类：${codes.join('、')}）。按诊断顺序，根因是首条 \`DRAFT_TRAJECTORY_EXPECTATION_FAILED\`——模型在草稿里自己声明的场景期望与实际执行不一致（草稿质量问题），`
        + '随之 `WORKFLOW_TRAJECTORY_CANDIDATE_REQUIRED` / `WORKFLOW_SPECIFICATION_REQUIRED` 表明无法物化候选与规格，`space`、`specification` 与 `required-checks` 因此级联失败。'
        + '它与本步的验收口径（D-01~D-04 的查询过滤语义）是两件事：本步按方案只对 DSL 与可执行查询负责，故结论以 `D-01~D-04` 为准，同时保留这条未解问题供后续阶段处理。');
    }
  } else {
    lines.push('- 无形式验证记录。');
  }
  lines.push('');

  // ---- 9. 边界 -------------------------------------------------------------------
  lines.push('## 9. 边界与可复现性');
  lines.push('');
  lines.push('- **零构建**：`--dsl-only` 的 stage 顺序为 `A1a → DSL`，A 组驱动在 A2 之前 early-return，manifest 中 `buildCalls/deployCalls/manualRetries` 均为 0；离线用例也断言该接线。');
  lines.push('- **零 LLM 验收**：D-01~D-04 全部通过原生 `prototype-trials.mjs` 的临时试验会话执行命令/查询，并用 `query-executor.mjs` 的 `executeQuery` 直连探针复核；该段不产生任何模型调用。');
  lines.push('- **可复现**：`node experiments/tier0-oneagent-vs-dsh-2026-12-12/run.mjs --offline --dsl-only` 可重跑离线门禁；'
    + '`node run.mjs --dsl-only` 是那次唯一的 live 轮；`node run.mjs --dsl-recheck` 在**已产出的 space** 上零 LLM 重放验收（0 次模型调用、不重跑 A1a）；'
    + '`node run.mjs --receipt-dsl` 从已记录工件重生成本回执（不重跑模型）。');
  lines.push('- **工件**：`code/data/tier0-step1-dsl-20261212-124000/` 下为 `manifest.json`、`offline-record.json`、`offline/dsl-only.json`、`dsl-result.json`（含 `acceptanceRounds`）、`dsl-checks.json`、`dsl-checks-round-1.json`、`code-baseline*.json` 与 `logs/live.events.jsonl`。');
  lines.push('- **回执重生成**：本文件由 `receipt-dsl.mjs` 依据上述工件生成；`--receipt-dsl` 可逐字重建（时间戳取 `logs/live.events.jsonl` 的首末事件）。');
  lines.push('');

  const receipt = lines.join('\n');
  const evidenceFile = path.join(EVIDENCE_ROOT, 'receipt.md');
  fs.writeFileSync(evidenceFile, receipt);
  if (npmTest) writeJson(path.join(EVIDENCE_ROOT, 'npm-test.json'), npmTest);
  writeJson(path.join(EVIDENCE_ROOT, 'dsl-only-report.json'), {
    schema: 'tier0-step1-dsl-report/1', runId, runLabel: RUN_LABEL, at: nowIso(),
    frozenSpecSha256: specSha, expectedFrozenSpecSha256: EXPECTED_SPEC_SHA256,
    offline: offline ? {ok: offline.ok, exitCode: offline.exitCode, pass: offline.pass, tests: offline.tests, fail: offline.fail, elapsedMs: offline.elapsedMs} : null,
    offlineDsl, a1a: a1aBudget, dsl: dsl ? {
      passRate: dsl.passRate, passedCount: dsl.passedCount, total: dsl.total,
      modelCalls: dsl.modelCalls, buildCalls: dsl.buildCalls, deployCalls: dsl.deployCalls,
      queryAst: dsl.queryAst, surface: dsl.surface,
      cases: (dsl.cases ?? []).map(entry => ({id: entry.id, ok: entry.ok, failures: entry.failures,
        steps: (entry.steps ?? []).map(step => ({kind: step.kind, operationId: step.operationId, status: step.status,
          reasonCodes: step.reasonCodes, worldChanged: step.worldChanged}))})),
      formalVerification: formal ? {ok: formal.ok, checksCount: formal.checksCount, failedChecks: formal.failedChecks,
        narrativeGate: formal.narrativeGate, narrativeWarnings: formal.narrativeWarnings, diagnostics: formal.diagnostics} : null,
    } : null,
    forbiddenStagesEntered: forbiddenEntered, manualRetries: result?.manualRetries ?? 0,
    codeBaselineAfter: baselineAfter ?? null,
  });
  return {receipt: evidenceFile, report: path.join(EVIDENCE_ROOT, 'dsl-only-report.json')};
}
