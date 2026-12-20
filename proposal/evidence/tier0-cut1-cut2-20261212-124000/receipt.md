# 第 1 刀 + 第 2 刀回执 · 去冗提速与简报补全（同一冻结 Round-2 Tier 0 草稿）

**Run ID**：`20261212-124000`
**执行时间**：2026-12-12T16:56:15.727Z → 2026-12-12T17:17:20.639Z
**执行方案**：[2026-12-13-cut1-cut2-pipeline-slimming-plan.md](../../2026-12-13-cut1-cut2-pipeline-slimming-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（与锁定规格一致）
**Node / OS**：v24.15.0 · win32

> **同条件**：与 Step 2 / 路线 A / A-lite 同一份冻结草稿，`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组、`0` 次手动 Retry；安全超时保持默认 10 分钟。
> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出。

## 1. 阶段分拆耗时（本轮 vs A-lite 14m17s）

| 阶段 | A-lite | 本轮 | 判定 |
| --- | --- | --- | --- |
| 模型编码（attempt 全程） | 2m41s | 4m52s | ❌ |
| Staged 校验（含交付验证） | 3m57s | 含在 attempt 内（见 §2 分项） | — |
| Import + Publish | 0m57s | 含在 attempt 内 | — |
| `/hard-checks`（实验脚本重复调用） | 2m11s | 已按 deployment 状态跳过（见 §2） | — |
| `POST /deploy` | 3m59s | 0m00s | — |
| A2 阶段总墙钟 | 14m17s | 20m34s | ❌ |

> 阶段耗时取自 replay 事件流与 attempt 记录；`/deploy` 未执行时记为 `—`。
>
> **口径说明**：本轮交付验证未通过，`POST /deploy` 与 `B-01`–`B-04` **未执行**；阶段墙钟之所以超过 10 分钟上限，是因为上一轮残留的生成应用进程占用了 4332 端口，导致一次外部中止与重启（附加约 8 分钟等待）。两次 attempt 自身分别为 `4m52s` 与约 `4m58s`，因此墙钟与 Token 不能与 A-lite 直接比较。

## 2. A2 指标与验收对比

| 指标 | Step 2 | 路线 A | 路线 A-lite | 本轮 |
| --- | --- | --- | --- | --- |
| A2 assistant 回合 | 51 | 23 | 17 | 15 |
| A2 工具调用 | 59 | 22 | 16 | 14 |
| `rdl-write` 临时探测 | — | 0 | 5 | 1 |
| A2 Total tokens | 3,592,550 | 947,961 | 378,914 | 2,509,319 |
| A2 墙钟 | 7m26s | 5m39s | 14m17s | 20m34s |
| `B-01`–`B-04` | 4/4 | 4/4 | 0/4 | 未执行 |

| 与冻结 B 组基线对比 | 墙钟 | Total tokens | `B-01`–`B-04` |
| --- | --- | --- | --- |
| 本轮 / B 组 | 20.23× | 29.09× | 未执行 |
| B 组基线 | 1m01s | 86,266 | 4/4 |

- 阻断：`A2_REPLAY` / `23` — The operation was aborted due to timeout
- 最后一个 attempt 的失败检查：`application-delivery`
- 本轮两个 attempt 均为 `application-delivery` 失败（`migrate`/`launch`/`stop`/`backup` 四类证据齐全，缺 `engineering-checks.json` 与 `certificate.json`，即失败发生在备份后的归档探测或数据库观测一致性断言）；静态页标题契约已满足（模型 `index.html` 标题与采纳标题逐字一致）。

## 3. 所有尝试

| run | 状态 | 开始 | 错误 |
| --- | --- | --- | --- |
| `r_mxknpl67_d92f` | `running` | 2026-12-12T16:56:15.727Z | — |
| `r_mxko36nl_6e17` | `stopped` | 2026-12-12T17:06:50.097Z | `Independent implementation checks failed: application-delivery.` |

| attempt | 状态 | 回合 | 工具调用 | 检查 |
| --- | --- | --- | --- | --- |
| `attempt-1` | `failed` | 21 | 20 | application-delivery |
| `attempt-2` | `running` | 35 | 34 | — |
| `attempt-1` | `failed` | 18 | 17 | application-delivery |
| `attempt-2` | `stopped` | 15 | 14 | application-delivery |

- `DEEPSEEK_TERMINATION_UNCONFIRMED`：**0** 次（目标 0）。

## 4. 隔离与回归证据

| 目录 | 文件数 | treeHash | 今日修改 |
| --- | --- | --- | --- |
| `agent-v1/server/requirements` | 235 | `2b224e7420d28278` | 0 |
| `agent-v1/ui` | 150 | `4edc8fd737ed69f9` | 0 |
| `public` | 6 | `1e71a31711bd2679` | 0 |

- 全量回归：`npm test`（`code/`）exit 0，tests 666 / pass 665 / **fail 0** / skipped 1，墙钟 7m04s。
- 离线预检：**PASSED**（exit 0），测试 19/19，fail 0，墙钟 0m22s；0 次真实模型请求。

## 5. 本刀改动清单

- **1.1** `deepseek-adapter.mjs`：`inspectMs` 默认 15s（上限 60s）；正常结算（终态轮 + rootIdle + exitCode 0）不再因主进程先退出而判 `DEEPSEEK_TERMINATION_UNCONFIRMED`，改为幂等 `taskkill /T /F`；残余子孙进程逐个清理后复检一次；异常退出/取消仍 fail-closed。
- **1.2** `project-generated-application-deployment.mjs`：新增 fail-closed 指纹 `captureFingerprint`（project.json + 整个 `.aisep` 证据树 + development-input + 发布包全树 + pins + runtimeEpoch），仅在单次 `perform()` 事务内复用昂贵的 `readFreshness` + `verifySemanticFreshness`；任何字节变化立即失效。
- **1.3** `a-group.mjs`：`deployment.status === "ready"` 时跳过冗余 `POST /hard-checks` 并记录 `reused:true`。（`deepseek-executor.mjs` 的 `run_rdl_hard_checks` 去重**未实施**：该调用会重写项目级 `rdl-checks.json`，跳过会破坏部署期 `verifyRdlDeliveryFreshness` 的证据链，留待第 3 刀。）
- **2.1** 删除 `2-4 batched turns` / `exactly once` 硬限轮数，改为按任务复杂度自行决定并在失败后复跑。
- **2.2** 简报补 3 处盲区：`--input` 入参结构与扁平键规则、HTTP 带点键/`row` 键/`400` 校验形状、每个 command 的采纳 `input rules` 与 `denial notices`（含 1–100 / 1–1000 / 1–500 字数边界）；`MAX_BRIEF_BYTES` 放宽到 10,000。
- **2.3** `seedApplicationScaffold` 引入所有权边界：`derived` 文件按新 Release 刷新（`refreshed`），`MODEL_AUTHORED_FILES` 永不覆盖并在 `priorModelFiles` 中提示增量修改。
