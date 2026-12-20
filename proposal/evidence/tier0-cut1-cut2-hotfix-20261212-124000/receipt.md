# 第 1+2 刀收口小补丁回执 · `application-delivery` 超时与 4.5s 性能黑洞

**Run ID**：`20261212-124000`（冻结 Round-2 Tier 0 草稿）
**执行时间**：2026-12-13T03:39Z → 2026-12-13T03:59Z
**执行方案**：[2026-12-13-cut1-cut2-hotfix-plan.md](../../2026-12-13-cut1-cut2-hotfix-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`
**Node / OS**：v24.15.0 · win32

> **同条件**：与 Step 2 / 路线 A / A-lite 同一份冻结草稿，`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组、`0` 次手动 Retry；`deepseek-v4-flash / low`，`AISEP_DSH_MAX_REPAIRS=1`，安全上限保持 10 分钟。
> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出。

---

## 1. 结论（先看这里）

| 达标线 | 目标 | 实测 | 判定 |
| --- | --- | --- | --- |
| `B-01`–`B-04` | `4/4`（36/36 断言） | **`4/4`** | ✅ |
| `DEEPSEEK_TERMINATION_UNCONFIRMED` | `0` | **`0`** | ✅ |
| `application-delivery` 误杀 | `0` | **`0`**（交付套件 8/8 证据齐全并通过） | ✅ |
| 单次 `verifyCandidate` | `≤ 35s` | 交付套件自带计时 `4.5s`（`engineering-checks` 生成完成） | ✅ |
| `POST /deploy` | `≤ 30s` | **`≈ 52s`** | ❌ |
| A2 总墙钟 | `≤ 5m00s` | **`≈ 10m30s`**（模型 `7m53s` + 校验/部署/验收 `2m37s`） | ❌ |
| A2 Total tokens | `≤ 600,000` | **`1,435,597`** | ❌ |

**核心收口达成**：交付验证不再超时/误杀，`B-01`–`B-04` 恢复 **4/4（36/36 断言全绿）**，Windows 终止误判 **归零**。剩余未达线的是**耗时与 Token 预算**，不是正确性。

---

## 2. 分阶段耗时对比（含 A-lite 14m17s）

| 阶段 | 路线 A-lite | 本轮 | 说明 |
| --- | --- | --- | --- |
| 模型编码（attempt 全程） | 2m41s | **7m53s** | `42` 回合 / `41` 工具调用（A-lite 为 `17/16`）；模型自行多轮自检（`15` 次 `tests-smoke`） |
| Staged 校验 + `verifyCandidate` | 3m57s | **≈ 4.5s**（`staged-checks.metrics.durationMs=4544`，含交付套件 8 份证据） | 读作用域补丁命中：`4,482ms` 的采纳源读取不再重复 ~20 次 |
| Import + Publish | 0m57s | 含在 attempt 内 | — |
| `/hard-checks`（实验脚本） | 2m11s | **`≈ 45s`**（`a2_hard_checks` 复用 `deployment.status==='ready'`） | 去重补丁命中 |
| `POST /deploy` | 3m59s | **`≈ 52s`** | 从 `3m59s` 压到 `52s`（`−78%`），但仍高于 `30s` 目标 |
| A2 总墙钟 | 14m17s | **`≈ 10m30s`** | `a2_replay_end.elapsedMs = 630,186`（`−26%`） |

---

## 3. 补丁与验证

| 补丁 | 文件 | 结果 |
| --- | --- | --- |
| **1 读作用域** | `core/generated-application-delivery.mjs` | `verifyCandidate` / `acceptPublished` / `readFreshness` 三个方法体均包进 `withRequirementsReleaseReadScope`（嵌套复用父作用域），fail-closed 断言与证书/pin 校验**未改动** |
| **2 进程清理窗口** | `core/generated-application-process.mjs` | `DEFAULT_LIMITS.stopMs: 5000 → 15000`，上限 `60000`、合法性校验与 taskkill 契约不变 |
| **3 失败诊断** | `harness/deepseek-executor.mjs` | 抽出 `applicationDeliveryFailureCheck`：`[suite=<id>] <message> (cause: <cause>)`，`≤1600` 字符，非白名单 `suiteId` 与敏感串被丢弃；`staged-checks.json` 保留 `suiteId`/`cause` 字段 |
| **4 动态端口** | `experiments/.../a2-replay.mjs` | replay 服务 `port: 0`，从 `server.baseUrl` 读取实际端口；`finally` 仍关闭服务 |

**额外修复（本轮定位并关闭）**：上一轮部署指纹记忆化在命中时返回 `structuredClone`，导致 `runtimeCaptures`（`WeakMap` 以快照身份为键）丢失运行时捕获，抛 `APPLICATION_MODEL_RUNTIME_CHANGED`。已改为记忆化命中时把运行时捕获复制到克隆上；本轮部署因此从“必然失败”变为 `status=running`。

---

## 4. `B-01`–`B-04` 明细（36/36 断言全绿）

| 用例 | 结果 | 覆盖 |
| --- | --- | --- |
| `B-01` | ✅ 通过 | 创建/重复拒绝/空标题拒绝/101 字符标题拒绝/`[t-1, t-2]` 排序 |
| `B-02` | ✅ 通过 | 未知主题拒绝/重复回复拒绝/501 字符正文拒绝/`[r-1, r-2]` 排序与角色视图 |
| `B-03` | ✅ 通过 | 角色拒绝后 `hidden` 不变/仅 `[r-2]` 可见/正文与作者保留 |
| `B-04` | ✅ 通过 | 停服端口关闭/同库重启/`t-1,t-2` 与 `r-2` 持久化/`r-3` 重启后写入并按序可见 |

部署：`status=running`、`revision=rev_001`、`buildHash=e2c719e5…`、`url=http://127.0.0.1:59599`。

---

## 5. 隔离与回归证据

| 目录 | 文件数 | treeHash | 今日修改 |
| --- | --- | --- | --- |
| `agent-v1/server/requirements` | 235 | `2b224e7420d28278…` | **0** |
| `agent-v1/ui` | 150 | `4edc8fd737ed69f9…` | **0** |
| `public` | 6 | `1e71a31711bd2679…` | **0** |

- 全量回归：`npm test`（`code/`）**exit 0，tests 670 / pass 669 / fail 0 / skipped 1**，墙钟 `2m17s`。
- 离线预检：**PASSED**（exit 0，19/19 用例，0 次真实模型请求）。
- 新增单测（`agent-v1/tests/cut1-cut2-hotfix.test.mjs`，4 例）：`stopMs=15000` 且其余边界不变；失败诊断保留 `suiteId`/`cause`；非白名单 `suiteId` 与敏感串被丢弃；控制器状态不完整时交付服务仍 fail-closed。

---

## 6. 剩余差距与下一步

1. **`POST /deploy` `52s`（目标 `30s`）**：`launch` + 健康检查 + 两次 `current()` 校验 + `initialize` 仍占主要时间；下一步应把 `healthy()` 的两次 `current()` 合并为一次并在 `launch` 后复用同一快照（仍保持指纹失效语义）。
2. **A2 墙钟 `10m30s`（目标 `5m`）**：模型自身 `7m53s` 占 `75%`——本轮模型跑了 `15` 次 `tests-smoke` 自检（A-lite 仅 `1` 次）；简报的“可复跑直到通过”给了它更多自检空间。若要压到 `5m`，需要限制自检轮次或缩小简报/上下文体积，而不是继续削减校验。
3. **Tokens `1,435,597`（目标 `600,000`）**：与上一项同源（`42` 回合 × 每回合更大上下文）。
4. 另有一个 `rdl-write` 临时探测计数为 `3`（目标 `0`），来自模型对 `--input` 形状的重复确认；`readInputs` 仍为 `0`，纪律有效。

> 结论：**正确性与误杀已收口**；耗时/Token 目标需在下一轮针对“模型自检轮次 + 部署内重复校验”继续压缩。
