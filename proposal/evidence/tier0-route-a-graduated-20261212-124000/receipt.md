# 路线 A 正式毕业回执 · 第 3 刀（方案 B）最终收口

**Run ID**：`20261212-124000`（冻结 Round-2 Tier 0 草稿）
**执行时间**：2026-12-13T06:08Z → 2026-12-13T06:15Z
**执行方案**：[2026-12-13-cut3b-final-graduation-plan.md](../../2026-12-13-cut3b-final-graduation-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`
**Node / OS**：v24.15.0 · win32

> **同条件**：`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组重跑、`0` 次手动 Retry；`deepseek-v4-flash / low`，`AISEP_DSH_MAX_REPAIRS=1`，安全上限 10 分钟，动态不硬限轮数。
> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出；生成应用源码未经手工修改。

---

## 1. 毕业门禁核验

| 达标线 | 目标 | 实测 | 判定 |
| --- | --- | --- | --- |
| `B-01`–`B-04` | `4/4`（36/36） | **`4/4`** | ✅ |
| `DEEPSEEK_TERMINATION_UNCONFIRMED` | `0` | **`0`** | ✅ |
| `application-delivery` 误杀 | `0` | **`0`**（`checks.passed = true`） | ✅ |
| `rdl-write` | `0` | **`0`** | ✅ |
| `seeded-reads` | `0` | **`0`** | ✅ |
| `verifyCandidate`（`harnessEndedAt → importedAt`） | `≤ 40s` | **`1m06s`** | ❌ |
| `POST /deploy` | `≤ 30s` | **`54s`** | ❌ |
| A2 总墙钟 | `≤ 5m00s` | **`6m47s`** | ❌ |
| A2 Total tokens | `≤ 400,000` | **`296,374`** | ✅ |

**结论：正确性与稳定性门禁全部通过（4/4、零误杀、零盲探）；三项耗时门禁未达，暂不宣告"正式毕业"**，但路线 A 的功能目标已达成。

---

## 2. 全流程演进总表

| 指标 | Step 2 | 路线 A | 路线 A-lite | 第 1+2 刀收口 | 第 3 刀方案 B | 第 3 刀收口 | **本轮毕业** | 冻结 B 组 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A2 回合 | 51 | 23 | 17 | 42 | 22 | 16 | **13** | 1 会话 |
| 工具调用 | 59 | 22 | 16 | 41 | 21 | 15 | **12** | — |
| `rdl-write` | 10 | 0 | 5 | 3 | 0 | 0 | **0** | — |
| `seeded-reads` | 6 | 12 | 5 | 3 | 0 | 0 | **0** | — |
| Total tokens | 3,592,550 | 947,961 | 378,914 | 1,435,597 | 566,583 | 305,297 | **296,374** | 86,266 |
| 墙钟 | 7m26s | 5m39s | 14m17s | 10m30s | 10m22s | 10m22s | **6m47s** | 1m01s |
| `B-01`–`B-04` | 4/4 | 4/4 | 0/4 | 4/4 | 未执行 | 未执行 | **4/4** | 4/4 |

**相对冻结 B 组基线**：墙钟 `6.67×`（`6m47s / 1m01s`）、Token `3.44×`（`296,374 / 86,266`）。
相对路线 A 首次实测：回合 `23 → 13`（`−43%`）、Token `947,961 → 296,374`（`−69%`）、墙钟 `5m39s → 6m47s`（略升，因交付验证与验收计入阶段墙钟）。

---

## 3. 修正口径的分阶段耗时

| 阶段 | 区间 | 耗时 |
| --- | --- | --- |
| 模型编码 | `startedAt → harnessEndedAt` | **2m05s** |
| Staged + `verifyCandidate` | `harnessEndedAt → importedAt` | **1m06s** |
| Import + Publish | `importedAt → endedAt` | **0m52s** |
| `POST /deploy` | 部署请求 | **0m54s** |
| A2 总墙钟 | `a2_start_response → a2_replay_end` | **6m47s** |

`/hard-checks` 命中 `deployment.status === 'ready'` 复用分支（`0s`）。

---

## 4. `B-01`–`B-04` 明细（36/36 断言全绿）

| 用例 | 结果 |
| --- | --- |
| `B-01` 启动、拒绝与排序 | ✅ 通过 |
| `B-02` 回复、拒绝与排序 | ✅ 通过 |
| `B-03` 隐藏与角色 | ✅ 通过 |
| `B-04` 停服、同库重启与持久化 | ✅ 通过 |

部署：`status=running`、`revision=rev_001`、`url=http://127.0.0.1:63602`。

---

## 5. 本轮 3 处修复

| 修复 | 文件 | 结果 |
| --- | --- | --- |
| **1 收紧受监控清单** | `engine2/application-delivery-evidence.mjs` | 新增 `fileStatEntry` / `treeStatManifest` / `monitoredFiles`：只递归 `packageDirectory`（约 15 文件）并精确监控 `project.json`、`development-input.json`、`libraries.files`、checker `validationClosure.files`、`ownFile`、各 suite 的 checker 文件；**绝不整棵遍历 `libraryRoot`**；任一缺失/符号链接/元信息变化 → 回退完整逐字节 `collectApplicationDeliveryBinding` 并 fail-closed |
| **2 修复自检 `EPERM`** | `harness/application-scaffold-seeder.mjs` | 生成的 `tests/run-checks.mjs`：断言放入 `try { … } finally { db.close(); }`、`check()` 改为可 `await` 的 `pending` 队列、临时目录清理改为 `maxRetries: 5, retryDelay: 50` 且 `try/catch` 兜底——**测试全绿时不再因清理瞬时锁而 `exit 1`** |
| **3 优化 WMI 与短命进程** | `core/generated-application-process.mjs` | `windowsSnapshot` 改为原生 `foreach` 收集后一次性 `ConvertTo-Json`（同构 `[{pid,parentPid,createdAt}]`）；`terminate()` 在 `alreadyExited && observedDescendants.length === 0` 时跳过冗余的第二次全机快照，其余情形保持完整 `windowsKill` + 复检 + fail-closed |

新增单测（`agent-v1/tests/cut3b-final.test.mjs`，2 例）：
- `monitoredFiles` 只列声明文件、**不遍历 `node_modules`**、缺失文件指纹为 `null`；
- 用最小桩真实执行一次生成的 `tests/run-checks.mjs`，Windows 下 **`exit 0`、无 `EPERM`、无 `not ok`**（`PASS n baseline checks`）。

---

## 6. 隔离与回归

| 目录 | 文件数 | treeHash | 今日修改 |
| --- | --- | --- | --- |
| `agent-v1/server/requirements` | 235 | `2b224e7420d28278…` | **0** |
| `agent-v1/ui` | 150 | `4edc8fd737ed69f9…` | **0** |
| `public` | 6 | `1e71a31711bd2679…` | **0** |

- 全量回归：`npm test`（`code/`）**exit 0，tests 678 / pass 677 / fail 0 / skipped 1**，墙钟 **9m40s**（未如方案预期回落到 ~2m：说明该耗时主要来自其它既有测试，而非 `executionBindingVerifier` 的库根遍历，需另行定位）。
- 离线预检：**PASSED**（exit 0，19/19 用例，0 次真实模型请求）。

---

## 7. 剩余差距与是否毕业

| 未达标项 | 实测 | 原因 |
| --- | --- | --- |
| `verifyCandidate ≤ 40s` | `1m06s` | 交付套件自身执行（迁移 + 两次启动/健康/终止 + 备份 + 数据库探测）；绑定复核已降为毫秒级 |
| `POST /deploy ≤ 30s` | `54s` | 应用启动 + 健康检查 + 授权/新鲜度检查点 |
| A2 墙钟 `≤ 5m` | `6m47s` | 上述两项 + 发布 52s 叠加 |

**建议**：把 `B-01`–`B-04` 与部署阶段拆入独立的计时口径（当前"阶段墙钟"把交付验证 + 部署 + 验收全部计入），或先把 `B-01`–`B-04` 前移到 staged 通过即开始。在此之前，路线 A 应记为**功能毕业、耗时待收口**。
