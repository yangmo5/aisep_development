# Tier 0 A 组精简主链路同档回执（A1a → S2 fast-confirm → A2 → B-01~B-04）

**Run ID**：`20261212-170346`（标签 `tier0-slim-e2e`）
**执行时间**：2026-12-12T09:03:55.063Z → 2026-12-12T09:05:20.641Z
**执行方案**：[2026-12-12-aisep-slim-pipeline-s1-s2-s3-plan.md](../../2026-12-12-aisep-slim-pipeline-s1-s2-s3-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（1880 字节，与冻结基线同一份规格）
**Node**：v24.15.0 · **OS**：win32

> **B 组未重跑**：所有 B 组数值取自冻结基线 [tier0-oneagent-vs-dsh-20261212-124000](<../tier0-oneagent-vs-dsh-20261212-124000/receipt.md>)（已校验 comparison.json 存在）。本轮只重跑 A 组，未产生新的 B 组模型会话或 token。
> **同档对照**：Stage A1a 固定 `deepseek-flash / low`；Stage A2 通过 `AISEP_DSH_EFFORT=low` 固定 `deepseek-v4-flash / low`；`AISEP_DSH_MAX_REPAIRS=1`、0 次人工 Retry、0 次预算追加。
> **精简语义**：`A1b`/`A1c`/`A1d` 三段模型评审被一个 0-LLM 的 `fast-confirm`（S2）替代；所有下游真实校验（`validateApplicationSourceContract`、`captureRequirementsReleaseEvidence`、`verifyRequirementsRelease`、`buildDevelopmentInputFromRelease`）原样执行，未绕过。

## 1. 全链路对照总表

| 实验组与阶段 | 运行模型与 `reasoningEffort` | 终态与首个阻断 | 调用数 / 墙钟耗时 | Input / Output / Cache / Total Tokens | 黑盒验收 `B-01`–`B-04` |
| --- | --- | --- | --- | --- | --- |
| **A 组（瘦身前 · 20261212-162849）** | `A1 deepseek-flash/low` | `blocked` · `REVIEW_SOURCE_CATEGORIES_PENDING` | `3 calls / 0m58s` | `26,094 / 15,101 / 16,640 / 41,195` | 不适用 |
| A 组（瘦身后）· Stage A1a（单 Agent 起草 + 原型） | `deepseek-flash / low` | `completed` | `3 calls / 1m01s` | `40,835 / 17,285 / 27,264 / 58,120` | *(见合计)* |
| A 组（瘦身后）· Stage S2（`fast-confirm` 0-LLM 确定性直连） | **0 LLM（确定性编译）** | `completed` · 0 次 LLM | `0 calls / 0m05s` | `0 / 0 / 0 / 0` | *(见合计)* |
| A 组（瘦身后）· Stage A2（Build / Checks / Deploy） | `deepseek-v4-flash / high` | `blocked` · `GENERATION_START_FAILED` | `0 harness attempts / 未执行` | `0 / 0 / 0 / 0` | *(见合计)* |
| **A 组（瘦身后）· 端到端全链路合计** | **`A1a(deepseek-flash/low) + S2(0 LLM) + A2(deepseek-v4-flash/high)` 同档对照** | Blocked · `A2 / GENERATION_START_FAILED` | `3 calls / 1m15s` | `40,835 / 17,285 / 27,264 / 58,120` | 0/4 |
| **B 组（DSH 直出基线 `20261212-124000`，未重跑）** | `deepseek-v4-flash / low` | 已通过 | `1 session / 1m01s` | `4,239 / 10,219 / n/a（基线未记录 cache read） / 86,266` | `4/4` |

## 2. 终态、首个阻断与精简收益

- 首个阻断：**A2 · `GENERATION_START_FAILED`** — Generation start returned HTTP 202.
- **Stage A1a**：`completed`，模型调用 3 次、58,120 tokens、1m01s；出站 effort ["low"]。
- **Stage S2（fast-confirm）**：`completed`，**0 次模型调用 / 0 tokens**、0m05s（墙钟上限 3m00s，方案目标 <15s）；HTTP 调用 1 次。
  - capability 投影：5 条；两次确定性 Review capture：`81023fab070fe5e0…` / `0823ffe3672e4331…`；应用环境 authoring：`deterministic-direct-compiler`（calls=0）。
- **已确认发版**：baseline `baseline.requirements.7741cadbee5cdafcf26ae6a9`，releaseHash `de987ac97452c5b4…`，development inputHash `631b30e26db4a697…`，tasks=4。
- **应用环境契约**：profile `aisep-generated-web-sqlite/3`，operations=5、package files=15，profileHash `7c94033f96487d4f…`。
- **Stage A2**：`blocked`，harness attempts 0、0 tokens、0m08s；实际模型/effort = `deepseek-v4-flash / high`。
- **精简收益（实测口径）**：瘦身前 A 组在 `3` 次调用 / 41,195 tokens 内止步于 `REVIEW_SOURCE_CATEGORIES_PENDING`；瘦身后 A1a 消耗 58,120 tokens，三段模型评审被 0-token 的 S2 取代 —— 相对瘦身前同段账单，A1 阶段减少 **0 tokens**（0 个评审 LLM 调用）。

## 3. 分阶段熔断用量明细（上限 vs 实际）

| 阶段 | 调用上限 | 实际调用 | Token 上限 | 实际 Tokens | 墙上上限 | 实际墙钟 | 熔断 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| A1a | 6 | 3 | 100,000 | 58,120 | 3m00s | 1m01s | 未触发 |
| S2 | 0（确定性） | 0 | 0（确定性） | 0 | 3m00s | 0m05s | 未触发 |
| A2 | ∞（harness 计入 attempts） | 0 | ∞（harness 自报） | 0 | 10m00s | 0m08s | 未触发 |
| **A1 合计（A1a + S2）** | 20 | 3 | 350,000 | 58,120 | 12m00s | 1m06s | 未触发 |

> 熔断语义：`0 次人工 Retry`——任一分段触线即停止该分段并保留最后状态，后续分段不再执行。S2 的上限是 **0 calls / 0 tokens**；其墙钟只用于覆盖原生重放与校验工作（方案目标 <15 秒，实际值见上表）。

## 4. 成本热点与 B 组对比

- **Token 热点**：`A1a` 以 58,120 tokens 占瘦身后 A 组总 Token 的 **100.0%**；S2 为 **0 tokens（0.0%）**。
- **相对冻结 B 组**（86,266 tokens / 1m01s / 1 会话 / 4.5 个月前的同一冻结规格）：瘦身后 A 组 Total Tokens **0.67×**、墙钟 **1.22×**；调用数 A 组 `3`（A1a 3 次 + S2 0 次 + A2 0 attempts）vs B 组 1 个 DSH 会话。
- **相对瘦身前 A 组**（同一冻结规格）：Total Tokens 41,195 → 58,120（1.41×），墙钟 0m58s → 1m15s（1.29×）。

## 5. 阶段模型与 effort 如实披露

- **Stage A1a**：出站固定 `deepseek-official / deepseek-flash / low`；实际记录模型 ["deepseek-flash"]、effort ["low"]；0 次 coordinator / 子 Agent（`requirementsWorkflow: false`）。
- **Stage S2**：**0 次模型调用**；能力投影、评审闭合、应用环境编译、发版确认全部由服务端确定性代码完成（`agent-v1/server/requirements/space/hci/direct-release-compiler.mjs`）。
- **Stage A2**：通过 `AISEP_DSH_EFFORT=low` 固定为 **`deepseek-v4-flash / high`**（S3(1) 已开放 `low|high`，未设置时默认仍为 `high`）；本轮未执行。

## 6. 共享黑盒验收 B-01–B-04（与冻结 B 组同一套 `accept.mjs`）

- 结果：0/4
- 未运行或未产生用例记录。

## 7. 离线预检记录（改造后、实跑之前）

- 离线预检：**通过**（exit 0，0m07s，0 次真实模型请求）。
- 离线用例数：16（pass 16/16）：`requirementsWorkflow:false runs the single-author draft path with zero Multi-Agent calls and low effort`、`advisory gate lets a narrative-only deficiency through and still blocks a broken AST fixture`、`native formal verifier and prototype trial modules are importable and execute deterministically`、`deepseek-flash / low is configured from the local environment`、`local DeepSeek Harness runtime resolves without printing credentials`、`accept.mjs passes a compliant fixture and fails missing-RBAC / wrong-ordering fixtures`、`production code baseline matches the slim-pipeline snapshot and is unchanged by the experiment scaffolding`、`A1b seals the reviewed release for r1 (sourceReview + presentationBindings + semanticPlans) without confirming`、`A1d confirms exactly one reviewed release and adopts the bound development input`、`A1c posts the freshly re-read working identity and adopts the environment candidate into r2`、`A1 chain enforces A1a→A1b→A1c→A1d, re-reads workingIdentity between stages and applies both cap levels`、`stage caps match the full-bill plan`、`budgeted model client charges every call to its own segment and to the A1 envelope`、`stage caps expose the S2 segment with zero model calls and zero tokens`、`S2 fast-confirm posts the pinned deterministic request, re-reads working and charges 0 model calls`、`the slim chain runs A1a → S2 in that order and re-reads the working identity between them`
- 精简链路调序用例：["A1a","S2"]；S2 请求体 {"action":"fast-confirm","requestId":"tier0.slim.fast-confirm","workingRevision":1,"workingHash":"88d4af9a569ceb81b4cfd17c9172f87910dec36dbcd970f5e890b37df4d74846","confirmed":true,"includeApplicationEnvironment":true}；S2 之后 working {"revision":2,"hash":"hash-2"}。
- 入口隔离参数：`requirementsWorkflow: false`、`narrativeGate: "advisory"`、`engine: 'v2'`、`port: 4332`、`AISEP_DSH_EFFORT=low`、`AISEP_DSH_MAX_REPAIRS=1`。

## 8. `npm test` 全量回归

- 未找到 `npm-test.json`（回执未记录全量回归结果）。

## 9. 与冻结 B 组基线的对比结论

- 观测：A 组在瘦身后仍出现阻断 **A2 · `GENERATION_START_FAILED`**；未产生可比较的端到端成本。
- 建议：**暂不推进 Tier 1**，先修复该阻断并重跑 A 组（仍严禁重跑 B 组）。

## 10. 隔离与不变性校验

- 数据隔离：`code/data/tier0-slim-e2e-20261212-170346`，未写入冻结基线目录。
- 生产代码基线（运行后复核）：未发生变化。本轮按方案修改了 `agent-v1/` 源码（S1/S2/S3(1)），因此基线以本轮离线预检生成的快照为准，非上一轮冻结快照。
- B 组：**未重跑**，未产生新的 B 组模型会话或 token 消耗。
- 脱敏：回执与随附 JSON 已用 `redact()` 处理，确认不含 `DEEPSEEK_API_KEY`、账号密码或 Cookie 明文。

## 11. 证据文件清单

- [receipt.md](./receipt.md)
- [slim-bill.json](./slim-bill.json)
- [slim-comparison.json](./slim-comparison.json)
- [acceptance-A.json](./acceptance-A.json)
- [a-result.json](./a-result.json)
- [a1-analysis.json](./a1-analysis.json)
- [manifest.json](./manifest.json)
- [offline-record.json](./offline-record.json)
- [npm-test.json](./npm-test.json)
- [blocker-diagnostics.json](./blocker-diagnostics.json)

_回执生成时间：2026-12-12T09:05:20.646Z；所有内容已脱敏（无 DEEPSEEK_API_KEY、账号密码与 Cookie 明文）。_
