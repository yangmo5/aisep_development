# Tier 0 A 组完整分段账单回执（A1a → A1b → A1c → A1d → A2 → B-01~B-04）

**Run ID**：`20261212-162849`（标签 `tier0-b1-full-bill`）
**执行时间**：2026-12-12T08:28:52.821Z → 2026-12-12T08:31:36.941Z
**执行方案**：[2026-12-12-tier0-group-a-full-bill-plan.md](../../2026-12-12-tier0-group-a-full-bill-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（1880 字节，与冻结基线同一份规格）
**Node**：v24.15.0 · **OS**：win32

> **B 组未重跑**：第 7 行全部数值取自冻结基线 [tier0-oneagent-vs-dsh-20261212-124000](<../tier0-oneagent-vs-dsh-20261212-124000/receipt.md>)（已校验 comparison.json 存在）。
> **叙事门禁**：A 组以 `narrativeGate: 'advisory'` 运行（结构门禁不变），`requirementsWorkflow: false`，0 次 coordinator / 子 Agent，0 次人工 Retry、0 次预算追加。

## 1. 七行分段账单对比总表

| 阶段 / 实验组 | 运行模型与 `reasoningEffort` | 终态与首个阻断 | 调用数 / 墙钟耗时 | Input / Output / Cache / Total Tokens | 占 A 组总 Token / 总耗时比例 | 黑盒验收 `B-01`–`B-04` |
| --- | --- | --- | --- | --- | --- | --- |
| **A 组 · Stage A1a（单 Agent 起草 + 原型）** | `deepseek-flash / low` | `completed` | `2 calls / 0m51s` | `24,849 / 13,453 / 15,616 / 38,302` | 93.0% / 87.5% | *(不适用)* |
| **A 组 · Stage A1b（`r1` Release Review）** | `deepseek-flash / low` | `blocked` · `REVIEW_SOURCE_CATEGORIES_PENDING` | `1 calls / 0m07s` | `1,245 / 1,648 / 1,024 / 2,893` | 7.0% / 12.5% | *(不适用)* |
| **A 组 · Stage A1c（Prepare + Adopt AppEnv）** | — | `not run`（A1b 阻断） | `0 / 0m00s` | `0 / 0 / 0 / 0` | 0.0% / 0.0% | *(不适用)* |
| **A 组 · Stage A1d（`r2` 二次 Review + Confirm）** | — | `not run`（A1b 阻断） | `0 / 0m00s` | `0 / 0 / 0 / 0` | 0.0% / 0.0% | *(不适用)* |
| **A 组 · Stage A2（原生 Build / Checks / Deploy）** | `deepseek-v4-flash / high`（适配器配置值，本轮未执行） | `not run`（A1b 阻断） | `0 / 0m00s` | `0 / 0 / 0 / 0` | 0.0% / 0.0% | *(不适用)* |
| **A 组 · 端到端全链路合计（A1a+A1b+A1c+A1d+A2）** | `A1(deepseek-flash/low) + A2(deepseek-v4-flash/high)` | Blocked · `A1b / REVIEW_SOURCE_CATEGORIES_PENDING` | `3 calls / 0m58s` | `26,094 / 15,101 / 16,640 / 41,195` | `100% / 100%` | 不适用（A 组无应用） |
| **B 组（DSH 直出基线 `20261212-124000`，未重跑）** | `deepseek-v4-flash / low` | 已通过 | `1 session / 1m01s` | `4,239 / 10,219 / n/a（基线未记录 cache read） / 86,266` | *(对照基准)* | `4/4` |

## 2. A 组终态与首个阻断

- 首个阻断：**A1b · `REVIEW_SOURCE_CATEGORIES_PENDING`** — Review the source-classification corrections proposed by the model first.（segment `A1b`）
- A1 链状态：`blocked`；A1 聚合账单 `3 calls / 41,195 tokens / 0m58s`（上限 20 calls / 350,000 tokens / 12 分钟，未熔断）。
- A2 账单 `未执行`（上限 `AISEP_DSH_MAX_REPAIRS=1` / 10 分钟 / 0 次人工 Retry）。

| 阶段 | 状态 | 首个阻断 | 模型调用 | HTTP 调用 | 开始 working | 结束 working（重读） | 边界一致性 |
| --- | --- | --- | ---: | ---: | --- | --- | --- |
| A1a | `completed` | — | 2 | 2 | — | r2 · `4bdb552c0153…` | 一致 |
| A1b | `blocked` | `REVIEW_SOURCE_CATEGORIES_PENDING` | 1 | 1 | r2 · `4bdb552c0153…` | r2 · `4bdb552c0153…` | — |

- 原生初始 intake 问卷：第 1 轮 [scope]
- A1a 起草：attempts=2，叙事告警 **4** 条（`DRAFT_CLAUSE_MEANING_INCOMPLETE`），叙事门禁 `advisory`。
- A1a 原生形式校验：ok=false，10 项检查，失败检查 ["trajectory-expectations","required-checks"]。
- A1a 原型试用（prototype-trials）：已执行 3 步。
- 可复现性：同日首轮探针 run `20261212-162617`（22,920 tokens） 在同一分段 `A1b` 以**相同阻断码** `REVIEW_SOURCE_CATEGORIES_PENDING` 停止；两次独立测量的首个阻断码一致，说明该门禁不是偶发模型抖动（探针早于分段调用计数修复，其调用数不纳入本账单）。

### 阻断诊断（原生建议记录，未做任何人工修正）

- 建议记录：suggestionHash `1449af8a9bccf90234f0087a…`，模型 `deepseek-official/deepseek-flash`。
- 原生建议附带诊断：`REVIEW_SOURCE_CATEGORIES_PENDING`（/sourceClassifications）
- 模型提出的**来源分类修正建议（4 条，等待业务确认，本轮未应用）**：

| # | 义务 ID | 当前分类 | 建议分类 | 模型理由 | 原文 |
| ---: | --- | --- | --- | --- | --- |
| 1 | `source-obligation.1` | `goal` | `interaction_request` | Heading supplies material context without a business obligation; it is not a goal. | Tier 0 Minimal Forum |
| 2 | `source-obligation.3` | `unknown` | `interaction_request` | Section heading supplies context only and has no business obligation. | ### Data Rules |
| 3 | `source-obligation.6` | `unknown` | `interaction_request` | Section heading supplies context only and has no business obligation. | ### Functional Rules |
| 4 | `source-obligation.11` | `policy` | `quality` | Persistence across refresh and server restart is a measurable reliability/environment quality requirement, not a policy rule. | - T0-05 Persistence: All topics, replies, and `hidden` states persist in local SQLite storage across page refresh and fu |

- 已安装 Space 的来源义务分类（12 条）：`source-obligation.1`=goal、`source-obligation.2`=goal、`source-obligation.3`=unknown、`source-obligation.4`=policy、`source-obligation.5`=policy、`source-obligation.6`=unknown、`source-obligation.7`=behavior、`source-obligation.8`=observation、`source-obligation.9`=behavior、`source-obligation.10`=behavior、`source-obligation.11`=policy、`source-obligation.12`=interaction_request。
- 门禁处置：`suggest-review` 在返回评审合同前要求**业务方逐条确认**这些来源分类修正；本实验不代替业务方作分类决策，因此按真实阻塞码停止并记录，未跳过门禁、未应用修正、未重试。

**解锁方式（供业务方决定，本轮未执行）**：

1. 在工作台逐条复核上述分类建议，然后调用原生 `POST /api/projects/:id/requirement-space/releases` 的 `{action: 'correct-source-kinds', reviewed: true, changes: [{obligationId, kind}]}` 应用（只接受当前工作版本内的义务 ID，且每条必须真正改变分类）。
2. 重新 `suggest-review` → `set-acceptance` → `review-summary` → `confirm-query-access` → `capture-review`（**不含 confirm**），即 A1b 的剩余步骤。
3. 之后按本方案继续 A1c（Prepare + Adopt AppEnv → r2）→ A1d（r2 二次 Review + confirm + adopt）→ A2（Build/Checks/Deploy）→ B-01~B-04。

## 3. 分阶段熔断用量明细（上限 vs 实际）

| 阶段 | 调用上限 | 实际调用 | Token 上限 | 实际 Tokens | 墙上上限 | 实际墙钟 | 熔断 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| A1a | 6 | 2 | 100,000 | 38,302 | 3m00s | 0m51s | 未触发 |
| A1b | 6 | 1 | 120,000 | 2,893 | 4m00s | 0m07s | 未触发 |
| A1c | — | — | — | — | — | — | 未执行 |
| A1d | — | — | — | — | — | — | 未执行 |
| A2 | — | — | — | — | — | — | 未执行 |
| **A1 合计** | 20 | 3 | 350,000 | 41,195 | 12m00s | 0m58s | 未触发 |

> 熔断语义：`0 次人工 Retry`——任一分段触线即停止该分段并保留最后状态，后续分段不再执行；A1 与分段两级上限同时生效（A1 总上限严于分段之和）。

## 4. 成本热点归因

- **Token 热点**：`A1a` 以 38,302 tokens 占 A 组总 Token 的 **93.0%**；其后依次为 `A1b`（7.0%）、`A1c`（0.0%）、`A1d`（0.0%）、`A2`（0.0%）。
- **耗时热点**：`A1a` 以 0m51s 占 A 组总墙钟的 **87.5%**。
- **相对冻结 B 组（86,266 tokens / 1m01s / 1 个会话）的放大倍数**：A 组全链路 Total Tokens **0.48×**、墙钟 **0.94×**；A 组模型调用 3 次（B 组 1 个 DSH 会话，口径不同，只作量级参考）。
- **可裁剪靶点**（按性价比排序；标 *(投影)* 的段落本轮未执行，属方案层面的预期，而非实测）：
  1. `A1a` 是**本轮实测的最大 Token 段**（38,302 tokens / 93.0%），也是最大耗时段（0m51s / 87.5%）：单 Agent 起草在本轮进行了 2 次尝试（第 1 次被结构/叙事门禁拒绝后整份重写），一次近全量重试几乎翻倍该段成本；靶点是压缩 `draft-prompt` 与 `clauses` 契约、把重试率降到 0。
  2. `A1b`/`A1d` 的 `suggest-review` 是唯一"整份 specification 重写"的模型调用：`A1b` 本轮在来源分类确认门禁前只花了 2,893 tokens（分类阶段），真正的评审合同生成被门禁挡在后面；若门禁放开，`A1b`/`A1d` 各写一轮 `semanticPlans + scenarios + presentationBindings`，将是 Token 放大的主要来源。靶点是让第二次 Review 复用第一次的 reviewed specification 增量（只补 `r2` 新增的环境 source），而不是重新生成整份建议。
  3. *(投影)* `A1c` 的应用环境 authoring 会把完整 `specification`+`semantics` 作为输入再写一整份 v3 应用契约；靶点是工程契约模板化（固定 profile 下只让模型填业务操作/呈现映射）。
  4. *(投影)* `A2` 的 Harness 会话按 `AISEP_DSH_MAX_REPAIRS=1` 最多两次 attempt，Token 由运行期自报；若 `attempt-1` 一次通过，该段就是最小成本。

## 5. 阶段模型与 effort 如实披露

- **A1a–A1d**：出站固定 `deepseek-official / deepseek-flash / low`（模型客户端强制 `reasoningEffort: 'low'`），实际记录 ["deepseek-flash"] / ["low"]；0 次 coordinator / 子 Agent（`requirementsWorkflow: false`）。
- **A2**：`agent-v1/server/harness/deepseek-adapter.mjs` 硬编码的实际值为 **`deepseek-v4-flash / high`**（生产源码未修改）；本轮未执行。

## 6. 共享黑盒验收 B-01–B-04（与冻结 B 组同一套 `accept.mjs`）

- 适配/运行失败：A_GROUP_BLOCKED Review the source-classification corrections proposed by the model first.

- 冻结 B 组：**4/4**（未重跑，数值取自冻结基线）。

## 7. 离线预检记录（改造后、实跑之前）

- 离线预检：**通过**（exit 0，0m07s，0 次真实模型请求）。
- 离线用例数：13（pass 13/13）；A1 链调序/重读/熔断用例与 A1b/A1c/A1d 原生门禁用例、分阶段调用记账用例均在其中。
- 入口隔离参数：`requirementsWorkflow: false`、`narrativeGate: "advisory"`、`engine: 'v2'`、`port: 4332`。
- 调序用例：A1a → A1b → A1c → A1d；A1c 收到 r1、A1d 收到 r2（A1c adopt 后重读）。
- A1b 原生门禁用例：capture 成功、presentationBindings=2、semanticPlans=2、sourceReview=true、confirm=未调用。

## 8. 隔离与不变性校验

- 生产源码零改动（相对本方案开始前的冻结快照）：`code/agent-v1/` 697 个文件 treeHash `50337bfd2be256e3…`，`code/studio.mjs` sha256 `b8ea5830b237caf7…`；离线预检用例逐项比对冻结快照（`fixtures/pretask-code-baseline.json`，来源：上一轮实测结束时的 `post-run-code-delta.json`）。
- A 组运行结束时复核：未变化（实验脚本只读生产代码）。
- 回执生成时复核：未变化。
- 数据隔离：`code/data/tier0-b1-full-bill-20261212-162849`，未写入冻结基线的数据目录。
- B 组：**未重跑**，未产生新的 B 组模型会话或 token 消耗。
- 脱敏：回执与随附 JSON 已用 `redact()` 处理，确认不含 `DEEPSEEK_API_KEY`、密码或 Cookie 明文。

## 9. 证据文件清单

- [events.jsonl](./events.jsonl)
- [segmented-bill.json](./segmented-bill.json)
- [comparison-full-bill.json](./comparison-full-bill.json)
- [blocker-diagnostics.json](./blocker-diagnostics.json)
- [acceptance-A.json](./acceptance-A.json)
- [a-result.json](./a-result.json)
- [a1-analysis.json](./a1-analysis.json)
- [manifest.json](./manifest.json)
- [offline-record.json](./offline-record.json)
- [code-baseline-summary.json](./code-baseline-summary.json)
- 冻结 B 组基线：[receipt.md](<../tier0-oneagent-vs-dsh-20261212-124000/receipt.md>)、[comparison.json](<../tier0-oneagent-vs-dsh-20261212-124000/comparison.json>)

_回执生成时间：2026-12-12T08:31:36.953Z；所有内容已脱敏（无 DEEPSEEK_API_KEY、密码与 Cookie 明文）。_