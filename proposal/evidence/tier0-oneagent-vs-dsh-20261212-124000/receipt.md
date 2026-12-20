# Tier 0 端到端消融实验回执：AISEP One-Agent vs DSH 直出

**Run ID**：`20261212-124000`
**执行时间**：2026-12-12T04:46:12.784Z → 2026-12-12T04:53:00.405Z
**执行方案**：[2026-12-12-tier0-oneagent-vs-dsh-plan.md](../../2026-12-12-tier0-oneagent-vs-dsh-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（1880 字节）
**Node**：v24.15.0 · **OS**：win32

> 隔离声明：所有实验脚本与状态都在 `code/experiments/tier0-oneagent-vs-dsh-2026-12-12/` 与 `code/data/tier0-oneagent-vs-dsh-<run-id>/`；未修改 `code/agent-v1/` 或 `code/studio.mjs`（代码基线校验见 §7）；未触发任何 Multi-Agent 需求编排（`requirementsWorkflow: false`，A 组仅单作者起草）。

## 1. 对比结果总表

| 组别与阶段 | 运行模型与 reasoningEffort | 终态与首个阻断 | 调用数 / 墙钟耗时 | Input / Output / Total Tokens | 原生形式校验（仅 A1） | 黑盒验收 B-01–B-04（通过项/4） |
| --- | --- | --- | --- | --- | --- | --- |
| **A 组 · Stage A1（需求 DSL）** | deepseek-official / deepseek-flash / **low** | blocked · 原生首个诊断 `DRAFT_CLAUSE_INTERPRETATION_REQUIRED` | 3 calls / 1m00s | 45,182 / 16,767 / 61,949 | 未运行（未产出可安装 Space） | *(不适用)* |
| **A 组 · Stage A2（Build/Deploy）** | **deepseek-v4-flash（适配器硬编码） / high（适配器硬编码）**（适配器硬编码实际值，未改源码；本阶段**未执行**） | not run（A1 阻断） | 0 harness attempts / n/a | 0 / 0 / 0 | *(不适用)* | *(并入下行)* |
| **A 组 · 端到端合计 / 验收** | A1 deepseek-flash/low + A2 deepseek-v4-flash（适配器硬编码）/high（适配器硬编码） | Blocked · `DRAFT_CLAUSE_INTERPRETATION_REQUIRED` | 3 / 1m00s | 45,182 / 16,767 / 61,949 | 未运行（未产出可安装 Space） | 不适用（A 组无应用） |
| **B 组 · DSH 直出应用** | **deepseek-v4-flash / low**（initialize 仅回显 serverInfo，模型由会话事件观测） | 已运行并完成黑盒验收 | 1 session / 1m01s | 4,239 / 10,219 / 86,266 | *(不适用)* | 4/4 |

## 2. 终态与首个阻断

### A 组（AISEP One-Agent）

- 首个阻断：**A1 · 原生 `DRAFT_CLAUSE_INTERPRETATION_REQUIRED`** — The original wording has been saved. The current draft did not pass validation.（驱动包装码 `DRAFT_BLOCKED`）
- Stage A1 起草终态：blocked（原生门禁拒绝，未安装 Space）；Stage A1 模型调用 3 次。
- 原生初始 intake 问卷：第 1 轮问题 [scope] → 逐字采用服务端选项文本作答「Start with the core workflow in my request and defer optional extensions.」

Stage A1 单作者起草的原生 attempt 轨迹（runDrafting 内部修复尝试，均属同一作者）：

| attempt | 阶段 | 耗时 | Prompt/Completion/Total | 门禁诊断 |
| --- | --- | ---: | --- | --- |
| 1 | schema | 0m37s | 10,482 / 10,296 / 20,778 | `DRAFT_CLAUSE_INTERPRETATION_REQUIRED` `DRAFT_CLAUSE_MEANING_INCOMPLETE` `DRAFT_CLAUSE_OBJECT_REF_REQUIRED`（33 条） |
| 2 | schema | 0m13s | 17,668 / 3,435 / 21,103 | `DRAFT_CLAUSE_MEANING_INCOMPLETE`（7 条） |
| 3 | schema | 0m11s | 17,032 / 3,036 / 20,068 | `DRAFT_REPAIR_INVALID`（1 条） |

最后一份完整草稿（attempt 2 的修复结果）实际结构：12 条来源子句（12 条带 interpretation，12 条带 objectRefs）、2 个实体、3 个动作、2 个查询、2 个场景。该草稿仍被原生门禁以 `DRAFT_CLAUSE_MEANING_INCOMPLETE` 拒绝（要求英文 interpretation 逐字保留数量/字面量），随后 attempt 3 的局部修复又被 `DRAFT_REPAIR_INVALID`（A partial repair may replace only business declarations from the previous complete draft）拒绝。

诊断归因（基于诊断文本与 source clause 索引的对应关系推断，未改源码验证）：attempt 2 的 7 条 `DRAFT_CLAUSE_MEANING_INCOMPLETE` 中，quantity 标签与冻结需求里的 Markdown 列表编号（`1.` / `2.`）及需求 ID 数字（`T0-01`…`T0-05`）逐一重合（例如 clause 6 = `- T0-01 Start a topic…` 报 quantity 1、clause 7 = `- T0-02 List topics…` 报 quantity 2）；同时 `1–100` 等范围在 interpretation 中被改写为 `1 to 100` 触发 verbatim literal 严格比对。即 Tier 0 的失败更接近**校验层把编号/ID 数字与范围写法当作业务数量字面量**，而不是单 Agent 完全没产出结构。
- 驱动接线说明：本 run-id 下曾有一次 **0 模型调用** 的接线运行（原生 intake 问卷返回时驱动尚未实现作答，首个阻断码 `DRAFT_INTAKE-CLARIFICATION`，0 tokens）；修复驱动后从原生 intake 继续，不构成模型层重试或预算追加。
- 原生形式校验（verifyFormalCandidate）：未运行——A1 未产出可安装 Space，没有可校验的候选对象（不是跳过已通过的校验）。
- 原型试用（prototype-trials）：未运行——同上，没有可实例化的候选 Space。
- Release / Confirm and generate：未到达（Stage A1 阻断即按方案收口）。

### B 组（DSH 直出）

- 无阻断：单次 DSH 会话结束，交付应用成功启动并完成黑盒验收。
- 会话终态：finishReason=completed，tool calls=9，写入文件数=2
- 启动：node server.mjs，端口 59248
- initialize 响应：["serverInfo"]（该 SDK 运行时仅回显 serverInfo，**不返回** model/reasoningEffort；发送参数见 §4，运行模型取自会话事件观测值）
- 提交提示词 SHA-256：`d7127fa222af2c78bd50beccf7fbf4528ff8f47c02e33eb3f07b95bd5b0beea1`（冻结规格 + 中性运行交付契约；无实现代码提示）

## 3. 耗时与 Token 账单

| 阶段 | 墙钟 | 调用/attempts | Input Tokens | Output Tokens | Total Tokens | 备注 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| A · Stage A1（deepseek-flash / low） | 1m00s | 3 | 45,182 | 16,767 | 61,949 | 上限 12 calls / 150,000 tokens / 5 分钟 |
| A · Stage A2（deepseek-v4-flash（适配器硬编码） / high（适配器硬编码）） · 未执行 | n/a | 0 | 0 | 0 | 0 | 上限 1 次原生修复 / 10 分钟；Token 取自 Harness provider 事件 |
| A · 合计 | 1m00s | 3 | 45,182 | 16,767 | 61,949 | |
| B · DSH 单会话（deepseek-v4-flash / low） | 1m01s | 1 session | 4,239 | 10,219 | 86,266 | 上限 200,000 tokens / 10 分钟 |
| B − A 差额（正数 = B 更高/更多；wall 负值 = B 更快） | −1.5s | | -40,943 | -6,548 | 24,317 | 注意：B 的 input 少但缓存读多，Total 反而高于 A1 |

- A 组 Stage A1 预算熔断状态：未触发
- A 组在触达任何预算上限之前即被原生校验阻断（3 ≤ 12 calls、61,949 ≤ 150,000 tokens、1m00s ≤ 5m），随后按方案终止 A 组，**未做人工重试、未追加预算**。
- A 组 Stage A2 预算熔断状态：未执行（A1 阻断）
- B 组 Token 熔断：未触发；墙钟熔断：未触发
- B 组缓存命中 Tokens：71,808（已包含在 Total Tokens 内，单列不计入差额重复项）
- 口径说明：B 组 usage 取自 DSH 运行时 `assistant/message` 事件的 `inputTokens/outputTokens/cacheReadTokens/totalTokens` 字段求和（与 A 组 Stage A2 使用同一 Harness 用量口径）。

## 4. 阶段模型与 effort 如实披露（A2 适配器 / B 运行时 initialize）

`agent-v1/server/harness/deepseek-adapter.mjs` 在源码中硬编码 `MODEL = 'deepseek-v4-flash'` 与 `EFFORT = 'high'`。本实验未修改生产源码；本轮 **Stage A2 未执行**（Stage A1 即阻断），以下列出适配器的实际参数供后续同 effort 对照核算：

- **Stage A1（Requirements @ low）**：实际模型/effort = `deepseek-flash / low`。
- **Stage A2（Build @ 适配器实际值，本轮未执行）**：若执行将使用 `deepseek-v4-flash（适配器硬编码） / high（适配器硬编码）`，与 A1 的 `low` 不同；因此本轮 A 组总量只包含 A1。

> 若后续需要严格同 effort 对照，建议单开一轮把 A2 适配器参数临时改为 low（需要改动生产源码或在实验入口注入 config，本轮按方案要求未改）。

### B 组 initialize 实证

- 发送参数：provider=`deepseek-official`，model=`deepseek-v4-flash`，**reasoningEffort=`low`**。
- initialize 响应 JSON key：["serverInfo"]；响应体仅含 serverInfo（name/version），未回显 model/effort。
- 会话事件实际观测模型：`deepseek-v4-flash`（事件未携带 effort 字段，effort 以发送参数 low 为准）。

## 5. 共享黑盒验收 B-01–B-04（两组同一套脚本）

### A 组应用

- **未运行（不适用）**：A 组在 Stage A1 被原生门禁阻断（`DRAFT_CLAUSE_INTERPRETATION_REQUIRED`），未产出可运行的 Deployed 应用，因此没有可执行 `B-01`–`B-04` 的 HTTP 目标；这不是漏跑。

### B 组应用

- 通过项：**4/4**
- **B-01**：通过（6/6 断言）
- **B-02**：通过（10/10 断言）
- **B-03**：通过（12/12 断言）
- **B-04**：通过（8/8 断言）

> 验收脚本对两组使用同一套断言（含停服后同库重启的 B-04）；每组的 HTTP 适配器只映射真实接口与调用者角色，不伪造业务状态、不绕过服务端校验。

## 6. 离线预检记录（阶段 0）

- 离线预检：**通过**（exit 0，0m02s，0 次真实模型请求）
- 单 Agent 起草路径：模型调用 1 次，出站 reasoningEffort=["low"]，workflowAnalysis=false，workflowReview=false，workflow 目录存在=false
- 模型选择：deepseek-official/deepseek-flash/low 已配置可用（efforts=["off","low","high","max"]）
- DSH 运行时（A2 原生生成适配器配置，非 B 组运行参数）：available=true，configured=true，model=deepseek-v4-flash，effort=high，maxRepairs=1（日志未打印密钥；B 组另行显式传入 low）
- accept.mjs 自测：合规夹具 4/4；错序夹具 0/4（失败 ["B-01","B-02","B-03","B-04"]）；缺 RBAC 夹具 3/4（失败 ["B-03"]）

## 7. 隔离与不变性校验

- 代码基线（`code/agent-v1/` 696 个文件，treeHash `3940ae39f6810637…`；`code/studio.mjs` sha256 `c293d3a3ecb16967…`）
- **回执生成时代码基线复核**：未变化（agent-v1 与 studio.mjs 均与实验开始时一致）
- A 组运行结束时复核记录：未变化
- A 组服务隔离：engine=v2，port=4332，requirementsWorkflow=false，AISEP_GENERATION_EXECUTOR=deepseek，AISEP_DSH_MAX_REPAIRS=1
- Multi-Agent 调用数：**0**。离线预检在 `requirementsWorkflow:false` 下观测到单次 draft 调用且 0 个 tool、无 workflowAnalysis/workflowReview、无 .aisep/requirements-workflow 目录；实跑 3 次调用均为同一单作者 draft 修复链（0 tool calls、无 workflowAnalysis），未构造任何 coordinator/extractor/semantic.auditor/子 Agent。

## 8. 四象限决策矩阵结论

- 观测：**A 组在 Stage A1 即失败**（原生 `DRAFT_CLAUSE_INTERPRETATION_REQUIRED`），未进入 Build/Deploy；B 组在 1m01s、86,266 total tokens 内完成交付并 **4/4** 通过同一套黑盒验收（含同库重启）。
- 结论映射：**矩阵第 2 象限**——即便降到 Tier 0，问题也不在 Multi-Agent 编排，而在单 Agent 提示、DSL 表达约束或原生校验严格度本身；同时具备**第 4 象限**的定量信号（B 组以相近量级的单会话 token/时间跑通，A 组同类前置建模回合反而 0/4 收口）。
- 建议：在彻底修顺单 Agent 的 clause interpretation / objectRefs / 数量-字面量门禁与局部修复路径（`DRAFT_REPAIR_INVALID`）之前，暂停扩大 Multi-Agent 实验；下一步优先单开一轮 A1 单作者 + 同一 `low` 档的门禁诊断，定位是提示缺陷还是校验误报（本次 attempt 2 已产出结构完整草稿，仍被 `DRAFT_CLAUSE_MEANING_INCOMPLETE` 拦下；诊断数量标签与列表编号/`T0-0X` ID 数字重合，强烈提示数量-字面量抽取把编号当业务数量，应先做一次只读诊断复现）。

## 9. 证据文件清单

- [events.jsonl](./events.jsonl)
- [comparison.json](./comparison.json)
- [acceptance-A.json](./acceptance-A.json)
- [acceptance-B.json](./acceptance-B.json)
- [b-acceptance-transcripts.jsonl](./b-acceptance-transcripts.jsonl)
- [a1-analysis.json](./a1-analysis.json)
- [a-attempt0-wiring.json](./a-attempt0-wiring.json)
- [a-result.json](./a-result.json)
- [b-result.json](./b-result.json)
- [manifest.json](./manifest.json)
- [offline-record.json](./offline-record.json)
- [code-baseline-summary.json](./code-baseline-summary.json)
- [b-generated-app/](./b-generated-app/)：DSH 直出应用源码（server.mjs、package.json，未经人工修改）

_回执生成时间：2026-12-12T04:53:00.704Z；所有内容已脱敏（无 DEEPSEEK_API_KEY、密码、Cookie 明文）。_