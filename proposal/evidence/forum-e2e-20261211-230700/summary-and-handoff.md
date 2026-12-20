# Minimal Forum 端到端验证阶段总结与 `dsk` 收尾交接报告

**日期**：2026-12-11  
**项目 ID**：`p_20261211_101e8e`  
**运行目录**：`E:\AISEP_New\code\data\forum-e2e-20261211-230700`  
**证据目录**：`E:\AISEP_New\proposal\evidence\forum-e2e-20261211-230700`  
**验证方案**：[2026-12-11-minimal-forum-e2e-verification-plan.md](file:///E:/AISEP_New/proposal/2026-12-11-minimal-forum-e2e-verification-plan.md)  
**需求原稿（英文）**：[2026-12-11-minimal-forum-requirements.en.md](file:///E:/AISEP_New/proposal/2026-12-11-minimal-forum-requirements.en.md)  
**本轮提交文本**：[v1-submitted-requirements.md](file:///E:/AISEP_New/proposal/evidence/forum-e2e-20261211-230700/v1-submitted-requirements.md)（62 行，9,068 字符）

---

## 1. 本轮运行终态与核心结论

按照指令“跑完这轮暂时先这样，我让 dsk 去收尾”，本轮（`p_20261211_101e8e` 的 Attempt 0 与 Retry #1）已自然运行至终态后停止继续推进，未触发 Retry #2、Build、Deploy 或 V2。

- **运行环境**：Node.js `v24.15.0`，端口 `127.0.0.1:4331`，工作流 `workflow-v3`，生成执行器 `deepseek`，推理模型 `deepseek-official` / `deepseek-flash`（UI 显示 `Flash · High`）。
- **最终对话状态**（见 [conversation.json](file:///E:/AISEP_New/code/data/forum-e2e-20261211-230700/projects/p_20261211_101e8e/dsl/requirement-space/conversation.json)）：
  - `status`: `blocked`
  - `outcome`: `undefined`（未进入 `proposed` / `clarifying`）
  - `retryCount`: `1`
  - `candidateId`: `null`
  - `finishedAt`: `2026-12-11T15:39:07.498Z`
  - `blockers`: `WORKFLOW_DEADLINE_EXCEEDED`（`The shared workflow deadline has elapsed.`，`result.meta.elapsedMs = 900013`）
- **终态 UI 验证**：已刷新页面并截图保存至 [v1-final-state.png](file:///E:/AISEP_New/proposal/evidence/forum-e2e-20261211-230700/v1-final-state.png)，界面显示 `Requirements need attention.`、保留原文并提示 `The current draft did not pass validation.`，`Try this message again` 按钮处于可用状态，无运行中任务。
- **进程清理状态**：已停止本地 Studio 守护进程，并确认 `127.0.0.1:4331` 已无 `Listen` 监听端口（仅剩系统正常 `TimeWait` 连接）。

### 关键判断：平台阻断已打通，Retry #1 仅因单轮 900 秒窗长到期收口
相比前期 4 次在工作流/预检/死锁层中断的基线运行，本轮修复后全链路已顺畅运转：
1. **Intent / Extraction 阶段**正常完成，并通过 `delegate` 过渡到规划建模。
2. **Schema 设计与预检**第 1 次即通过（Call 16），并在 Retry #1 中成功完成语义审计驱动的 Schema 升级重构（Call 70）。
3. **行为单元与性质建模**完成多轮构建，**形式化验证（`run_formal_verifier`）成功执行 3 次**，未发生任何 Catch-22 修复死锁、单轮 `maxCalls` 耗尽、Coordinator 回合顺序错乱或引用校验误杀。
4. **语义落地审计（`semantic.auditor`）成功执行 3 轮**（Calls 41、59、67）并持续发现真实业务落差（如话题/回复排序与 ID tie-break、密码哈希暴露、服务端时间戳、Reply 主键及 `hiddenAt` 可空性、角色变更对既有会话的实时生效等）。
5. Retry #1 在依据第 67 次语义审计 13 项 findings 完成 Schema 更新（Call 70）及 `domain.unit` 重建（Calls 73–79）后，在再生 `property.unit`（Calls 81–84）阶段达到本轮 900 秒时间上限，正常进入 `blocked`。

---

## 2. 本阶段定位并修复的平台缺陷与测试验证

在尝试打通本真实多需求场景期间，基于前序隔离基线运行目录（`forum-e2e-20261211-184800`、`191900`、`194800`、`221200`）先后定位并修复了多项系统阻塞问题：

| 问题类别 | 现象与根因 | 修复文件与位置 |
| --- | --- | --- |
| 需求源文长度与重试重置 | 长需求提交、重试入口及单轮 deadline 重置适配 | [conversation-sources.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/conversation-sources.mjs)、[conversation.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/conversation.mjs)、[draft-prompt.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/drafting/draft-prompt.mjs) |
| 标题序号/ID 与引文标点误报 | `numericMentions` 误将 Markdown 标题编号（如 `## 1.`、`### 2.1`）与标识符（`F-01`、`A-04`、`REQ-12` 等）当作缺失量化指标；`checkCanonicalNarrative` 严格字面比对未容忍引号结尾句号（如 `"Friday Activity Discussion."`） | [draft-language.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/drafting/draft-language.mjs)（约 204、301 行附近） |
| Quality 绑定作用域过宽 | `canonical` `kind === 'quality'` 校验未按 `clause.objectRefs` 限定检查范围并联合评估 `droppedQuantities` / `procedureTerms` 覆盖度 | [draft-schema.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/drafting/draft-schema.mjs)（约 1074–1115 行） |
| Coordinator 状态机与回合回放错序 | `recent.findLastIndex(turn => turn.projectOnly)` 修复旧原始回合在较新 `projectOnly` 回合之后被错误回放的问题；当规划单元均已 accepted 且未运行验证时显式建议调用 `run_formal_verifier`；Attempt > 0 调用 `resetAttemptBudget` | [coordinator-v2.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/agents/workflow/v2/coordinator-v2.mjs)（约 431–450、878 行） |
| Retry 调用预算饥饿 | Retry 复用了前序已消耗的固定 `maxCalls`（如 120）计数；改为暴露 `resetAttemptBudget()` 为新 Attempt 提供独立 `config.maxCalls` 与 `config.timeoutMs` 预算同时保留单调累计 `calls`/`sequence` | [specialists.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/agents/workflow/v2/specialists.mjs)（约 106、119、254–256 行） |
| Canonical Schema 前置预检缺失 | 模型在 `clause.objectRefs` 中错填 `unit.*` 或已声明 unit ID 后置才报错；新增 `preflightSplitDraftSources` 提前在派遣单元前拦截错误引用（同时兼容未启用 `objectRefs` 的旧示例） | [dsl-assembly.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/agents/workflow/v2/dsl-assembly.mjs)（约 179–215 行） |
| Verifier 修复 3 方死锁（Catch-22） | 已 accepted 单元进入验证失败后进行修复时，若本地 AST 校验失败并清空验证结果，同时又被要求提供既有 `repairCounterexampleId` 导致死锁；引入 `activeVerifierHintCounterexample` 与清除验证后兼容的 hint-only / 组合提示路径并拒绝伪造诊断 | [coordinator-tools.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/agents/workflow/v2/coordinator-tools.mjs)（约 184–202、282–286、508–516、795–844、1095–1104 行） |

### 回归测试与基线套件验证
新增/补充的单元测试文件：
- [requirements-workflow-v2-verifier.test.mjs](file:///E:/AISEP_New/code/agent-v1/tests/requirements-workflow-v2-verifier.test.mjs)
- [requirements-workflow-v3-adaptive.test.mjs](file:///E:/AISEP_New/code/agent-v1/tests/requirements-workflow-v3-adaptive.test.mjs)
- [requirements-workflow-v2-specialists.test.mjs](file:///E:/AISEP_New/code/agent-v1/tests/requirements-workflow-v2-specialists.test.mjs)
- [requirements-workflow-v2-schema-preflight.test.mjs](file:///E:/AISEP_New/code/agent-v1/tests/requirements-workflow-v2-schema-preflight.test.mjs)
- [requirements-workflow-v2-guardrails.test.mjs](file:///E:/AISEP_New/code/agent-v1/tests/requirements-workflow-v2-guardrails.test.mjs)

最后一次代码改动后已在 `E:\AISEP_New\code` 执行全量 `npm test`：
- 退出码：`0`
- 用例统计：`tests 615`，`pass 614`，`fail 0`，`cancelled 0`，`skipped 1`
- 跳过项说明：`rejects symlink artifacts even when their bytes have the expected hash # The OS denied creating a synthetic file symlink.`（Windows 当前权限拒绝创建符号链接导致的环境跳过）
- 执行耗时：`2m39s`（`157358.2274ms`）

---

## 3. Attempt 0 与 Retry #1 详细遥测统计

数据直接采集自 `p_20261211_101e8e` 的 `.aisep/requirements-workflow/calls`（共 84 条）及 `.aisep/requirements-orchestration/efe6b1f54ac3e24cb00e8f2c91bf21bbafc794a3681337f9840e007bdc0bbffd.json`。

### 3.1 模型调用、Token 与错误汇总

| 指标 | Attempt 0（Calls 1..45） | Retry #1（Calls 46..84） | 合计（Calls 1..84） |
| --- | --- | --- | --- |
| 时间窗口（UTC） | `15:07:42.589Z` → `15:22:40.857Z` | `15:24:10.248Z` → `15:39:07.479Z` | `15:07:42.589Z` → `15:39:07.479Z` |
| 总调用数 | `45` | `39` | `84` |
| 角色调用分布 | `coordinator: 23`, `extractor: 7`, `domain.schema: 1`, `domain.unit: 7`, `property.unit: 6`, `semantic.auditor: 1` | `coordinator: 20`, `domain.schema: 1`, `domain.unit: 9`, `property.unit: 7`, `semantic.auditor: 2` | `coordinator: 43`, `extractor: 7`, `domain.schema: 2`, `domain.unit: 16`, `property.unit: 13`, `semantic.auditor: 3` |
| 含有效 usage 统计数 | `44 / 45` | `38 / 39` | `82 / 84`（2 次超窗 `DEADLINE` 为 null） |
| Prompt Tokens | `675,469` | `731,088` | `1,406,557` |
| Completion Tokens | `219,916` | `223,301` | `443,217` |
| **Total Tokens** | **`895,385`** | **`954,389`** | **`1,849,774`** |
| 错误分布 | `WORKFLOW_V2_RESULT_INVALID: 1`, `WORKFLOW_MODELING_FLAT_INVALID: 2`, `WORKFLOW_DEADLINE_EXCEEDED: 1` | `WORKFLOW_V2_RESULT_INVALID: 1`, `WORKFLOW_MODELING_FLAT_INVALID: 2`, `WORKFLOW_DEADLINE_EXCEEDED: 1` | `WORKFLOW_V2_RESULT_INVALID: 2`, `WORKFLOW_MODELING_FLAT_INVALID: 4`, `WORKFLOW_DEADLINE_EXCEEDED: 2` |

### 3.2 工具调用与上下文压缩 / 恢复统计

- **Coordinator 工具触发频次**（Attempt 0 + Retry #1）：
  - `extract_obligations`: 7
  - `delegate`: 1
  - `design_domain_schema`: 2
  - `model_behavior_units`: 9
  - `synthesize_property_units`: 5
  - `synthesize_properties`: 12
  - `run_formal_verifier`: 3（Calls 39/40、58、65 阶段触发）
  - `audit_semantic_grounding`: 3（Calls 41、59、67 产出审计结果）
  - `repair_semantic_audit`: 3（Calls 42、60、69 触发回修）
  - `submit_verified_candidate`: 2（均在语义审计拦截后转为修复，未直接通过）
  - **`compact_context`**: **8**（Attempt 0: 4 次，Retry #1: 4 次）
  - **`restore_context`**: **3**（Attempt 0: 1 次，Retry #1: 2 次）

- **Native Orchestration Trace 分段记录**：
  - `intake` (`attempt=0`, `status=prepared`): `depths=[0,1,2]`, `agentRoles={"aisep.coordinator":1,"coordinator":1,"extractor":7}`, 事件总数 `77`，含 `context.compacted: 2`（Coordinator）、`context.restored: 0`。
  - `draft` (`attempt=0`, `status=failed`): `depths=[0,1,2]`, `agentRoles={"aisep.coordinator":1,"coordinator":1,"domain.schema":1,"domain.unit":7,"property.unit":6,"semantic.auditor":1}`, 事件总数 `150`，含 `context.compacted: 2`、`context.restored: 1`（均位于 `coordinator`）。
  - `draft` (`attempt=1`, `status=failed`): `depths=[0,1,2]`, `agentRoles={"aisep.coordinator":1,"coordinator":1,"property.unit":7,"semantic.auditor":2,"domain.unit":9,"domain.schema":1}`, 事件总数 `200`，含 `context.compacted: 4`、`context.restored: 2`（均位于 `coordinator`）。

### 3.3 语义审计推进轨迹（3 轮对比）

- **Call 41（Attempt 0 首轮审查，9 findings）**：全部为 `repairScope=unit`，识别出 `query.account.current` 未隔离作用域、受保护操作缺少 active session 校验、列表与回复排序及长度校验缺失等。
- **Call 59（Retry #1 第二轮审查，6 findings）**：均收敛为 `repairScope=unit`，聚焦 `query.topic.list` / `query.reply.visibleByTopic` 排序与 ID tie-break、标题/内容长度限制、`query.account.*` 暴露 `passwordHash` 等。
- **Call 67（Retry #1 第三轮审查，13 findings）**：将底层实体与动作语义问题提升至 `repairScope=schema`（包括 `REPLY_PRIMARY_KEY_COMPOSITE`、`HIDDEN_AT_NOT_NULLABLE`、`TIMESTAMPS_NOT_SERVER_RECORDED`、`AUTHOR_DISPLAY_NAME_MISSING`、`CURRENT_USER_IDENTITY_MISSING`、`SIGNIN_ACCEPTS_PASSWORD_HASH`、`ROLE_CHANGE_NOT_APPLIED_TO_EXISTING_SESSION`），随后系统成功执行了 Schema 修订（Call 70）并重新生成所有受影响的 `domain.unit`（Calls 73–79），于 `property.unit`（Call 84）耗尽 900s 单轮时间窗。

---

## 4. `dsk` 接手收尾行动清单

### 4.1 恢复当前运行环境（复用既有 Store）

请在 PowerShell 中运行以下命令，**直接复用既有隔离 Store** `E:\AISEP_New\code\data\forum-e2e-20261211-230700` 启动 AISEP Studio：

```powershell
Set-Location 'E:\AISEP_New\code'
node --version
$env:AISEP_STUDIO_PORT = '4331'
$env:AISEP_STUDIO_DATA_DIR = 'E:\AISEP_New\code\data\forum-e2e-20261211-230700'
$env:AISEP_REQUIREMENTS_WORKFLOW = 'workflow-v3'
$env:AISEP_GENERATION_EXECUTOR = 'deepseek'
npm start
```

启动后在浏览器打开当前项目：  
`http://127.0.0.1:4331/?project=p_20261211_101e8e`

> **关于 Retry 与超时的注意事项**：  
> 当前项目已完成 Attempt 0 和 Retry #1（均达到 900s 单轮时间上限 `WORKFLOW_DEADLINE_EXCEEDED`）。按照 [2026-12-11-minimal-forum-e2e-verification-plan.md](file:///E:/AISEP_New/proposal/2026-12-11-minimal-forum-e2e-verification-plan.md) 第 5 节原则（每个阶段限 1 次人工 Retry，除非评估并记录配置变更或开启新基线项目）：
> - 若直接在 UI 点击 **`Try this message again`** 续跑，由于第 70 次 Schema 升级与第 73–79 次 Unit 重建已完成，需注意当前默认 900s 单轮窗口对于完成剩余 `property.unit` → `run_formal_verifier` → `semantic.auditor` 可能仍较紧凑；如需保证一次收口或重新记录干净基线，请结合评估决定是否提高单轮超时配置后开新项目重跑或对当前项目做续跑验证，并在最终 `receipt.md` 中如实注明。

### 4.2 V1 需求收敛 → 构建 → 部署 → 验收全链路

1. **V1 需求收敛与确认**：
   - 待生成候选草案（Candidate）后，核对 **Understanding**、**Prototype**、**DSL** 是否完整覆盖 `F-01`–`F-11`、4 个页面、3 张核心业务表及权限矩阵。
   - 点击 **Apply changes** 采纳工作版本 → 打开 **Confirm requirements** 完成原生核验 → 如有 **Prepare application** 建议合理模板/知识项则核查后 **Apply changes** → 使用 **Confirm and generate**，记录 confirmed release ID 与 bound development input ID。
2. **V1 构建、检查与部署**：
   - 进入 **Build → Tasks, Checks, Versions**，触发 **Build app**（如未自动启动）与 **Run checks**，记录 Build run ID、检查结果与已发布 revision。
   - 点击 **Deploy** → **App → Open app**，记录本地运行时 URL 与对应部署 revision。
3. **V1 业务与持久性验收（`A-01`–`A-04` 及 `F-01`–`F-11`）**：
   - 为 Alice、Bob、版主（Moderator）、管理员（Administrator）分别建立独立登录会话（**保持 Bob 会话贯穿 `A-04` 两次角色变更**）。
   - 执行 **`A-01`–`A-04`**：特别注意 **保留 `A-02` 中 Alice 发布的话题及其 3 条回复（后续处理为 2 条隐藏、1 条可见，且 Bob 恢复为普通成员）作为 V2 数据升级验收夹具**；刷新页面确认 3 条回复持久化，然后优雅停止 Studio、确认 V1 应用进程退出后用同一 Store 与端口重启并重新部署 V1 revision 验证重启后数据仍在。
   - 另建测试数据验证剩余 `F-01`–`F-11` 服务端规则（普通成员越权服务端拒绝返回非 200 且记录未变、仅管理员可管理账号、跨角色回复隐藏视图、表单校验、排序规则等）。
   - 全部通过后执行 **Confirm delivery** 并记录相关实体 ID（Topic ID、Reply IDs、作者与最终角色状态）。

### 4.3 V2 反馈迭代 → 存储升级检查 → 验收与最终 `receipt.md`

1. **提交 V2 需求**：
   - V1 交付后，在**同一个项目**中使用 **New requirements** 提交 [2026-12-11-minimal-forum-requirements.en.md](file:///E:/AISEP_New/proposal/2026-12-11-minimal-forum-requirements.en.md) 中的完整 V2 需求、用户反馈引文与 `A-05`（引用已验收的 V1 部署 revision 与 `A-02`–`A-04` 主题），保留完整提交文本至证据目录。
   - 确认草案保留 V1 全部规则并正确新增 `F-12`–`F-14` 及 `topics.closed_at`，按原生路径 **Apply changes** → 确认 → Build → Checks。
2. **严格检查 V2 数据库迁移闸门**：
   - 通过原生部署流程对既有 V1 数据进行 V2 部署，重点观测存储连续性校验（参考 [project-generated-application-deployment.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/project-generated-application-deployment.mjs#L180)）：
   - **若 Studio 报 `DEPLOYMENT_STORAGE_TRANSITION_REQUIRED` 或其他存储迁移错误**：保留原 V1 数据库文件与完整报错证据，将 V2 部署标记为 `Blocked`、`A-05` 标记为 `Not run`（不得绕过迁移校验）。
   - **若 V2 原生部署成功**：在原有数据上验证尚未关闭的旧主题仍可回复、执行 `A-05`（验证前序记录、关闭 Alice 主题、确认管理员/版主关闭自己主题及越权关闭被拒、重复关闭保留首次关闭时间、陈旧回复表单被服务端拒绝并保留输入文本、`F-12`–`F-14` 逐条检查）并执行 **Confirm delivery**。
3. **输出最终验收回执**：
   - 按 [验证计划第 5 节表头要求](file:///E:/AISEP_New/proposal/2026-12-11-minimal-forum-e2e-verification-plan.md#L54-L61) 汇总生成 `E:\AISEP_New\proposal\evidence\forum-e2e-20261211-230700\receipt.md`（若后续为新跑基线则在对应 `receipt.md` 中说明关联关系）。
   - 确保所有日志、截图和回执文件均**不包含** `DEEPSEEK_API_KEY`、账号明文密码或会话 Cookie 等敏感信息。

---

## 5. 现有证据文件清单

- 启动与运行时日志：[studio-run1.log](file:///E:/AISEP_New/proposal/evidence/forum-e2e-20261211-230700/studio-run1.log)
- V1 提交需求原文：[v1-submitted-requirements.md](file:///E:/AISEP_New/proposal/evidence/forum-e2e-20261211-230700/v1-submitted-requirements.md)
- 本轮终态 UI 截图：[v1-final-state.png](file:///E:/AISEP_New/proposal/evidence/forum-e2e-20261211-230700/v1-final-state.png)
- 项目运行态与原生轨迹目录：[p_20261211_101e8e](file:///E:/AISEP_New/code/data/forum-e2e-20261211-230700/projects/p_20261211_101e8e)
