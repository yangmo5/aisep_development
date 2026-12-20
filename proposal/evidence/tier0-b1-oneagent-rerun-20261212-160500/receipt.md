# 方案 B1 复测回执：需求叙事门禁降级（Advisory）+ `repairSections` 修复后 Tier 0 仅 A 组重测

**Run ID**：`20261212-160500`（标签 `tier0-b1-oneagent-rerun`）
**执行时间**：2026-12-12T07:51:28.288Z → 2026-12-12T08:04:03.315Z
**执行方案**：[2026-12-12-b1-narrative-gate-advisory-plan.md](../../2026-12-12-b1-narrative-gate-advisory-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（1880 字节，与冻结基线同一份规格）
**Node**：v24.15.0 · **OS**：win32

> **B 组未重跑**：本回执中的 B 组全部数值取自冻结基线 [tier0-oneagent-vs-dsh-20261212-124000](<../tier0-oneagent-vs-dsh-20261212-124000/receipt.md>)（已校验 comparison.json 存在）。
> **叙事门禁**：本轮 A 组以 `narrativeGate: 'advisory'` 运行（`requireProposalAssignment` 等结构门禁不变），DSL/Schema/编译/AST/不变量/有限场景模拟仍是 100% 硬阻断。

## 1. 三方对照总表

| 实验组 | 运行配置 | 终态与首个阻断 | 调用数 / 墙钟耗时 | Input / Output / Total Tokens | 原生形式校验（A1） | `narrativeWarnings` 数 | 黑盒验收 `B-01`–`B-04` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **A 组（改造前 · strict 基线 `20261212-124000`）** | `deepseek-flash / low` + `narrativeGate: strict` | `blocked` · `DRAFT_CLAUSE_INTERPRETATION_REQUIRED` | `3 calls / 1m00s` | `45,182 / 16,767 / 61,949` | 未运行 | — | 不适用 |
| **A 组 · Stage A1（B1 改造后）** | `deepseek-flash / low` + `advisory` | `completed` · prototype（A1 后段仍阻断：`APPLICATION_ENVIRONMENT_NOT_ADOPTED`） | 2 calls / 0m42s | 24,681 / 12,130 / 36,811 | 未通过（10 项原生检查，失败：trajectory-expectations、required-checks；零成本后置复算） | 0 | *(见合计)* |
| **A 组 · Stage A2（Build/Deploy）** | **deepseek-v4-flash / high**（适配器配置值，本轮未执行） | not run（A1 阻断） | 0 | 0 / 0 / 0 | *(不适用)* | — | *(同下)* |
| **A 组（B1 改造后 · 端到端合计）** | `A1(low)` + `A2(未执行)` | Blocked · `APPLICATION_ENVIRONMENT_NOT_ADOPTED` | 2 / 0m42s | 24,681 / 12,130 / 36,811 | 未通过（10 项原生检查，失败：trajectory-expectations、required-checks；零成本后置复算） | 0 | 不适用（A 组无应用） |
| **B 组（DSH 直出基线 `20261212-124000`，未重跑）** | `deepseek-v4-flash / low` | 已通过 | `1 session / 1m01s` | `4,239 / 10,219 / 86,266` | *(不适用)* | — | `4/4` |

## 2. A 组终态与首个阻断

- 首个阻断：**A1 · `APPLICATION_ENVIRONMENT_NOT_ADOPTED`** — The native application-environment proposal was not adopted; the remaining release/build path cannot deliver a runnable web application.
- Stage A1：completed（叙事门禁 `advisory`）；模型调用 2 次。
- 原生初始 intake 问卷：第 1 轮 [scope]
- 叙事告警（advisory 未阻断）：**0** 条。

| attempt | 阶段 | 结果 | 耗时 | Prompt/Completion/Total | 门禁诊断 | 叙事告警 |
| --- | --- | --- | ---: | --- | --- | ---: |
| 1 | validate | 拒绝 | 0m31s | 10,484 / 9,601 / 20,085 | `DRAFT_TRAJECTORY_EXPECTATION_FAILED` | 0 |
| 2 | validate | 通过 | 0m09s | 14,197 / 2,529 / 16,726 | — | 0 |
- 应用环境（Prepare application）：prepared=false，adopted=false · `APPLICATION_ENVIRONMENT_BINDING_STALE` · Review the complete native presentation and source mappings before preparing the application environment.
- 原型试用（prototype-trials）：已执行 3 步
- 原生形式校验（verifyFormalCandidate）：ok=false，10 项检查，失败检查 ["trajectory-expectations","required-checks"]，叙事告警 0 条。本轮运行内驱动侧调用因“成功回合不持久化草稿”而拿到 `draft: null` 并抛错；表中数值由 `analyze-a1.mjs` 对**已记录的 Space** 以 0 次模型调用后置复算得到（与运行内失败调用不是同一次记录，特此披露）。
- 候选可绑定表面（原生 `readReviewedSpecification` 口径）：actions=3、queries=2、entities=2（带 `odooModel` 0）、roles=2（带 `odooGroups` 0）、presentation=true、**presentationBindings=0**、**semanticPlans=0**。

## 3. 耗时与 Token 账单

| 阶段 | 墙钟 | 调用/attempts | Input | Output | Total | 备注 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| A（B1）· Stage A1 | 0m42s | 2 | 24,681 | 12,130 | 36,811 | 上限 12 calls / 150,000 tokens / 5 分钟 |
| A（B1）· Stage A2 | n/a | 0 | 0 | 0 | 0 | 上限 1 次原生修复 / 10 分钟 |
| A（B1）· 合计 | 0m42s | 2 | 24,681 | 12,130 | 36,811 | |
| A（strict 基线）· A1 | 1m00s | 3 | 45,182 | 16,767 | 61,949 | 未进入 A2 |
| B（冻结基线）· 单会话 | 1m01s | 1 session | 4,239 | 10,219 | 86,266 | 未重跑 |

- 相对 strict 基线 A1：Total Tokens −25,138，墙钟 −18.0s，调用数 −1。
- 相对冻结 B 组：A 组合计 Total Tokens −49,455，墙钟 −19.5s。
- 预算熔断：A1 未触发；A2 未执行。A 组全程无人工 Retry、无预算追加。

## 4. 阶段模型与 effort 如实披露

- **Stage A1**：出站固定 `deepseek-official / deepseek-flash / low`，实际模型 `deepseek-flash`、effort `low`，0 次 coordinator / 子 Agent（`requirementsWorkflow: false`）。
- **Stage A2**：`agent-v1/server/harness/deepseek-adapter.mjs` 硬编码的实际值为 **`deepseek-v4-flash / high`**（源码未修改）；本轮未执行（A1 阻断）。

## 5. 共享黑盒验收 B-01–B-04（与冻结 B 组同一套 `accept.mjs`）

- 适配/运行失败：A_GROUP_BLOCKED The native application-environment proposal was not adopted; the remaining release/build path cannot deliver a runnable web application.

- 冻结 B 组：**4/4**（未重跑，数值取自冻结基线）。

## 6. 离线预检记录（改造后、实跑之前）

- 离线预检：**通过**（exit 0，0m03s，0 次真实模型请求）。
- 入口隔离参数：`requirementsWorkflow: false`、`narrativeGate: "advisory"`、`engine: 'v2'`、`port: 4332`。
- 单 Agent 起草：模型调用 1 次，模型 ["deepseek-flash"]，effort ["low"]，tool 数 [0]，workflowAnalysis=false，workflow 目录存在=false（**0 次 coordinator / 子 Agent**）。
- advisory 夹具自检：合法结构 + 缺失 interpretation → 状态 `prototype`，叙事告警 1 条（["DRAFT_CLAUSE_INTERPRETATION_REQUIRED"]）；损坏 AST 夹具 → 状态 `blocked`，阻断 `DRAFT_SCHEMA_INVALID`。
- 模型选择：`deepseek-official/deepseek-flash/low` 已配置可用（efforts=["off","low","high","max"]）。
- A2 适配器配置：available=true，model=deepseek-v4-flash，effort=high，maxRepairs=1（未打印密钥）。
- accept.mjs 自测：合规夹具 4/4；错序夹具 0/4；缺 RBAC 夹具 3/4。

## 7. 隔离与不变性校验

- 代码基线：本轮在离线预检时重算了**改造后**的 `code/agent-v1/`（697 个文件）与 `code/studio.mjs`（sha256 `b8ea5830b237caf7…`），用于证明**实验脚本本身**没有再修改生产代码。
- A 组运行结束时复核：未变化（实验脚本只读生产代码）。
- 回执生成时复核：**已变化**：["modified:server/requirements/space/drafting/draft-language.mjs","modified:tests/requirements-draft-narrative-gate.test.mjs"]。
- 运行后代码增量（如实披露）：上述变化是 **B1 同批次修复**，发生在 A 组结束之后、回执生成之前：(1) `draft-language.mjs` 的 `declaredObjectIds()` 空草稿健壮性修复（避免 `checkCanonicalNarrative(null)` 抛错）；(2) 新增单测文件 `tests/requirements-draft-narrative-gate.test.mjs` 的补充断言（该目录也在基线覆盖范围内）。它们**不是**实验脚本对生产代码的改动；A 组运行期间的基线复核保持未变化。明细见 `post-run-code-delta.json`。
- 数据隔离：`code/data/tier0-b1-oneagent-rerun-20261212-160500`，未写入冻结基线的数据目录。
- B 组：**未重跑**，未产生新的 B 组模型会话或 token 消耗。

## 8. 结论与下一步

- 观测：**A1 起草门禁已被 B1 打通** —— `runDrafting`（2 次模型调用、1 次内部修复）→ `install-draft` → 原型试用（3 步，含 member 被拒的 RBAC 验证）均成功，叙事层 **0 条 advisory 告警**、未再出现 `DRAFT_CLAUSE_*` 阻断；但 A1 的后段原生阶段仍阻断于 **`APPLICATION_ENVIRONMENT_NOT_ADOPTED`**。
- 第二处结构性阻断（`verifyFormalCandidate`，零成本后置复算）：未通过，失败检查 ["trajectory-expectations","required-checks"]；核心诊断 ["WORKFLOW_TRAJECTORY_SUCCESS_REQUIRED","WORKFLOW_INDEPENDENT_SCENARIOS_PENDING","WORKFLOW_REQUIRED_CHECK_UNSATISFIED"]。即已安装 Space 的**成功轨迹期望**与**独立验收场景**仍为空——这两项按方案必须 100% 硬阻断，不能随叙事门禁一起降级。
- 第三处结构性阻断（应用环境准备）：`nativeBindings()` 要求 `presentationBindings.length > 0`，而本轮候选 presentationBindings=**0**、semanticPlans=**0**：草稿确实带 `presentation` 块，但 0/2 个实体有 `odooModel`、0/2 个角色有 `odooGroups`，因此没有可绑定的呈现动作。该字段在草稿契约里是**可选**的，却成为应用环境准备的**必需**前置——这是产品级契约缺口（黄金样例 `DRAFT_EXAMPLE` 同样不含任何 Odoo 绑定）。
- 结论映射：**B1 假设成立但不足以端到端跑通 A 组** —— 叙事正则不再是阻断源；剩余短板全部是「草稿内容完整性 + 原生下游契约」：成功轨迹/独立场景的声明，以及 presentation/来源映射的可绑定身份。
- 下一步：**优先补齐三条**——(1) 要求草稿声明至少一条带持久化期望的成功轨迹与独立验收场景；(2) 让 Tier 0 这类非 Odoo 需求也能产出可绑定的 presentation/来源映射（或放宽应用环境准备对其强依赖）；(3) 之后再做 B2 的 `draft-prompt.mjs` 精简。在此之前 A 组仍无法到达 A2，不宜升回 Tier 1。

## 9. 证据文件清单

- [events.jsonl](./events.jsonl)
- [comparison-b1.json](./comparison-b1.json)
- [acceptance-A.json](./acceptance-A.json)
- [a-result.json](./a-result.json)
- [a1-analysis.json](./a1-analysis.json)
- [manifest.json](./manifest.json)
- [offline-record.json](./offline-record.json)
- [code-baseline-summary.json](./code-baseline-summary.json)
- [post-run-code-delta.json](./post-run-code-delta.json)
- 冻结 B 组基线：[receipt.md](<../tier0-oneagent-vs-dsh-20261212-124000/receipt.md>)、[comparison.json](<../tier0-oneagent-vs-dsh-20261212-124000/comparison.json>)

_回执生成时间：2026-12-12T08:04:03.623Z；所有内容已脱敏（无 DEEPSEEK_API_KEY、密码与 Cookie 明文）。_