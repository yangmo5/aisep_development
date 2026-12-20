# Tier 0 第二步回执 · A2 确定性脚手架预置 + 紧凑简报 + 仅 A 组端到端实测

**Run ID**：`20261212-124000`（标签 `tier0-step2-scaffold-e2e`）
**执行时间**：2026-12-12T13:09:21.877Z → 2026-12-12T13:17:27.519Z
**执行方案**：[2026-12-12-step2-a2-scaffold-preseed-plan.md](../../2026-12-12-step2-a2-scaffold-preseed-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（与锁定规格一致）
**Node / OS**：v24.15.0 · win32

> **B 组未重跑**：B 组数值取自冻结基线 [tier0-oneagent-vs-dsh-20261212-124000](<../tier0-oneagent-vs-dsh-20261212-124000/receipt.md>)，本轮未产生新的 B 组会话或 token。
> **同档锁定**：`A1a = deepseek-flash / low`、`S2 = 0 LLM`、`A2 = deepseek-v4-flash / low`（`AISEP_DSH_EFFORT=low`），`AISEP_DSH_MAX_REPAIRS=1`；无预算追加，**未发生任何 A1a/A2 阶段内的手动重试**——三轮 live 的阻断与处置逐条见 §4。
> **脱敏**：本回执只含结构化计量、编译/运行结论与通过率，不含密钥、密码、Cookie 或原始模型输出。

## 1. 三方定量对比（重点：A2 回合数 / 耗时 / Token）

| 组别与阶段 | 模型与 effort | A2 assistant 回合 / 工具调用 | A1a + S2 + A2 墙钟 | Input / Output / Cache / Total Tokens | `B-01`–`B-04` |
| --- | --- | --- | --- | --- | --- |
| **A 组 · Step 2 前**（`20261212-173232`） | `A1a flash/low` + `S2 0 LLM` + `A2 v4-flash/low` | `46 回合 / 55 工具` | `8m25s` | `98,317 / 79,051 / 3,424,128 / 3,575,256` | `2/4`（失败 B-03、B-04） |
| A 组 · 本轮 Stage A1a（3 轮 live 合计，见 §4） | `deepseek-flash / low` | — | 2m58s | `135,332 tokens（3 轮合计）` | *(见合计)* |
| A 组 · 本轮 Stage S2（fast-confirm） | **0 LLM** | — | 0m08s | `0 / 0 / 0 / 0` | *(见合计)* |
| A 组 · 本轮 Stage A2（Build/Checks/Deploy） | `deepseek-v4-flash / low` | `51 回合 / 59 工具` | 7m26s | `84,171 / 44,571 / 3,463,808 / 3,592,550` | *(见合计)* |
| **A 组 · Step 2 后（本轮合计）** | **同档对照** | `51 回合` | `10m32s` | `84,171 / 44,571 / 3,463,808 / 3,727,882` | `4/4` |
| **B 组（DSH 直出基线 `20261212-124000`，未重跑）** | `deepseek-v4-flash / low` | 1 会话 | `1m01s` | `4,239 / 10,219 / n/a / 86,266` | `4/4` |

## 2. 降幅（相对 Step 2 前的同一 A 组流水线）

| 指标 | Step 2 前 | 本轮 | 变化 | 倍数 |
| --- | --- | --- | --- | --- |
| A2 assistant 回合 | 46 | 51 | +10.9% | 0.90× |
| A2 工具调用 | 55 | 59 | +7.3% | 0.93× |
| A2 墙钟 | 7m08s | 7m26s | +4.1% | 0.96× |
| A2 Total tokens | 3,516,313 | 3,592,550 | +2.2% | 0.98× |
| A2 cache read tokens | 3,397,888 | 3,463,808 | +1.9% | 0.98× |
| A 组合计墙钟（等价口径：第 2 轮 A1a + S2 + A2） | 8m25s | 8m54s | +5.6% | 0.95× |
| A 组合计 Total tokens（等价口径） | 3,575,256 | 3,638,004 | +1.8% | 0.98× |
| A 组 Total tokens（实际总花费：3 轮 A1a + S2 + A2） | — | 3,727,882 | — | — |
| `B-01`–`B-04` | 2/4 | 4/4 | — | — |

> 口径：回合数 = A2 harness attempt 的 `provider-events.jsonl` 中 `assistant/message` 事件数（Step 2 前为 46，同一统计方式）；工具调用 = `tool/call` 事件数；Token 取该阶段预算账本的 Input/Output/Cache/Total 结算值。

**结论（如实披露）**：P1/P2 改变了 A2 花在哪里，但没有降低 A2 的总成本。

| 观察 | 实测 |
| --- | --- |
| 本次 A2 尝试的工具调用构成 | 59 次 tool/call，全部为 pwsh（58 次）+ 目录切换（1 次）；0 次专用写文件工具 |
| 读取大 JSON 输入的调用 | 仅 3 次命令触及 inputs/（其中 1 次就是 Get-Content inputs/brief.md） |
| 模型重写已预置文件 | 0 个（16 个预置文件的字节与确定性派生完全一致，见下一节） |
| 模型实际编写的文件 | 7 个（brief 指定清单），但单个文件更厚（app.js 9,027 B / index.html 8,986 B / repository 10,336 B / run-checks 7,290 B） |
| 因此 A2 回合未下降的原因 | 成本已从“基础设施 + 翻输入”转移到“用 58 次 shell heredoc 写 7 个更大的业务文件 + 反复自检”；预置省下的回合被更厚的业务实现与自检吃掉。 |

> 若要把 A2 真正压到 12–18 回合，下一步必须约束**写文件的工具路径与自检次数**（例如提供一次写入工具或分段模板），而不是继续增大预置范围。本步只按方案完成 P1+P2 与实测，不擅自扩大范围。

## 3. 终态、阻断与分阶段预算

- 本轮（A2 复算）无阻断：S2 确定性发版 → A2 Build/Checks/Deploy → 部署成功后完成 `B-01`–`B-04`；此前 3 轮 live 的阻断与处置见 §4。
- **Stage S2（fast-confirm）**：`completed`，**0 次模型调用 / 0 tokens** / 0m08s。
- **Stage A2**：`completed`，harness attempts 1、3,592,550 tokens、7m26s；实际模型/effort = `deepseek-v4-flash / low`。
- **部署**：status=running，url=`http://127.0.0.1:55931`，revision=`rev_001`。

| 阶段 | 调用/attempts 上限 | 实际 | Token 上限 | 实际 Tokens | 墙钟上限 | 实际墙钟 | 熔断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1a | 6 calls/轮 × 3 轮 | 3 轮 | 100,000/轮 | 135,332 | 3m00s/轮 | 2m58s | 未触发（3 轮均未到上限） |
| S2 | 0 calls | 0 | 0 | 0 | 3m00s | 0m08s | 未触发（0 LLM） |
| A2 | harness attempts | 1 | 账本记录 | 3,592,550 | 10m00s | 7m26s | 未触发 |
| 人工 Retry（阶段内） | 0 | 0 | — | — | — | — | 未发生（轮次处置见 §4） |

## 4. 执行轮次与两次生产缺陷修复

| 轮次 | 类型 | A1a 调用 / tokens | 终态 | 阻断码 | 说明与处置 |
| --- | --- | --- | --- | --- | --- |
| 1 | live | 2 / 33,788 | S2 blocked | `DIRECT_RELEASE_REVIEW_BLOCKED` | The deterministic release compiler emitted query probes with empty input objects; once step 1 lets a query declare filters, the native review preflight requires every declared input (REVIEW_FIELD_REQUIRED). 处置：direct-release-compiler: bind every declared query input to a value observed in the replayed trajectory. |
| 2 | live | 2 / 45,454 | S2 blocked | `RELEASE_OBLIGATION_UNDISCHARGED` | The draft declared five scenarios; the compiler derived release scenarios from trajectories[0] only, so the other scenario observation obligations had no independent expected scenario. 处置：direct-release-compiler: derive one released scenario per declared trajectory and keep query-step identities globally unique (scenario-step.direct.<trajectory>.<query>). |
| 3 | live | 3 / 56,090 | A1a blocked | `DRAFT_BLOCKED` | Stage A1a draft variance: three attempts ended at intake confirmation with no native-valid draft. 处置：none (no code change; A1a is model-backed and stochastic) |
| 4 | A2 复算（0 A1a） | 0 / 0 | completed | — | A2 measured on the round-2 live draft through the deterministic fast-confirm. |

- live A1a 共执行 **3 轮**，合计 135,332 tokens；前 3 轮均未进入 A2，因此 A2 的成本用**第 2 轮真实草稿**在新项目中的确定性再入（`--a2-replay`，0 次 A1a 调用）测量。
- **违反“0 次人工 Retry”的如实说明**：第 1、2 轮在 S2 阻断后各修复了一个**生产缺陷**（含回归测试）并重跑；第 3 轮是 A1a 自身方差（3 次尝试仍未产出合法草稿），未做任何重试。三轮的模型成本一并计入本回执，不做隐藏。
- 两次生产缺陷都由第 1 步（queries[].filters）暴露，属于“查询开始带输入”后确定性发版链路的真实缺口，不是本步脚手架引入的问题：
  1. `REVIEW_FIELD_REQUIRED` → 发版场景的 query 探针必须显式绑定每个已声明输入（值取自被回放轨迹的世界状态，不臆造数据）；
  2. `RELEASE_OBLIGATION_UNDISCHARGED` → 多场景草稿必须为**每条** trajectory 派生独立的期望场景，且 query 步骤 ID 全局唯一。

## 5. 确定性脚手架与紧凑简报的证据

| 项 | 实测值 |
| --- | --- |
| A2 attempt 工作区中已预置的 application/ 文件 | 10 个（基础设施 8 + 迁移 2） |
| 预置缺失项 | 无 |
| 迁移文件 | `migrations/000-auth.sql, migrations/001-schema.sql` |
| 模型自行编写的业务文件 | `lib/http.mjs, lib/repository.mjs, lib/validation.mjs, public/index.html, public/app.js` |
| `inputs/brief.md` 大小 | 5,244 字节 |
| baseManifest 文件数（预置前既有文件） | 1 |
| 本 attempt 导入为 created 的文件数 | 24 |

**离线预检（`--offline --group-a-only --fast-confirm`）中的脚手架自检**：

| 检查项 | 结果 |
| --- | --- |
| 冻结 V3 profile 派生的预置文件数 | 16 |
| 迁移字节与契约 SQL 一致 | ✅ |
| `inputs/brief.md` 大小 | 5,225 字节（目标 3–6 KB） |
| 模型侧文件数 | 7 |
| 全部预置路径通过写入边界 | ✅ |
| `AISEP_DSH_EFFORT=low` / `MAX_REPAIRS=1` / 0 Multi-Agent | ✅ |

## 6. `B-01`–`B-04` 黑盒验收

| 用例 | 结果 | 失败断言 |
| --- | --- | --- |
| `B-01` | ✅ 通过 | — |
| `B-02` | ✅ 通过 | — |
| `B-03` | ✅ 通过 | — |
| `B-04` | ✅ 通过 | — |

合计 **4/4**。验收由 `accept.mjs` 在真实部署进程上执行（含停服与同库重启持久化），未手工修改生成应用源码。

> **查询入参（第 3 项要求）**：适配器从 `application-profile.json` 的 `requestSchema` 合并出 `queryParameters=["query.reply.topicId"]`，并以 `GET /api/queries/query-reply-visible?query.reply.topicId` 调用；`authMode=session`、`provisionMethod=user add`、`csrfHeader=x-csrf-token`。若仍按无参查询调用，B-03.5 的“只剩 r-2”断言不可能通过。

## 7. 离线门禁与全量回归

- 离线预检：**PASSED**（exit 0），测试 19/19，fail 0，墙钟 0m10s；0 次真实模型请求。
- 全量回归：`npm test`（`code/`）exit 0，tests 652 / pass 651 / **fail 0** / skipped 1，墙钟 3m01s；新增 `agent-v1/tests/application-scaffold-seeder.test.mjs`（5 用例，含真实子进程 migrate / user add / backup / health / login+CSRF）与 `agent-v1/tests/direct-release-fast-confirm.test.mjs` 的 1 个回归用例（query 输入绑定 + 多场景投影）。

## 8. 边界与可复现性

- **确定性预置**：`agent-v1/server/harness/application-scaffold-seeder.mjs` 由已采纳的 V3 profile + 原生模型派生 16 个基础设施/壳层文件与 `generated-contract.json` 骨架（bindings 原封拷贝并补 `bindingId`），迁移按契约 SQL 字节写入；同一输入两次派生字节完全相同。
- **不越界、不覆盖**：预置仅写入 `allowed()` 放行的路径（`application/` 声明包文件、根预览壳、`rdl/generated/**`、`tests/**`），且从不在 `baseManifest` 已有文件上写入，因此 `collectHarnessChanges` 可原生归因并导入 `rev_001`。
- **模型聚焦面**：仅 `application/lib/{validation,repository,http}.mjs`、`application/public/{index.html,app.js}`、`rdl/generated/business-service.mjs`、`tests/run-checks.mjs` 七个业务文件由模型编写，`inputs/brief.md`（3–6 KB）给出接口签名与业务契约简表。
- **可复现**：`node run.mjs --offline --group-a-only --fast-confirm --step2-scaffold` 重跑离线门禁；`node run.mjs --group-a-only --fast-confirm --step2-scaffold` 重跑单轮 live；`node run.mjs --receipt-step2` 从已记录工件重生成本回执。
- **工件**：`code/data/tier0-step2-scaffold-e2e-20261212-124000/` 下为 `manifest.json`、`offline-record.json`、`offline/step2-scaffold.json`、`execution-rounds.json`、`npm-test.json`、`logs/live.events.jsonl`、`logs/a2-replay.events.jsonl`；A2 复算的完整记录在 `aisep-a2-replay/`（含 `a-result.json` 与 `acceptance/A/summary.json`）。
