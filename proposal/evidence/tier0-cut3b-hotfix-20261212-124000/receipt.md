# 第 3 刀（方案 B）收口小补丁回执

**Run ID**：`20261212-124000`（冻结 Round-2 Tier 0 草稿）
**执行时间**：2026-12-13T04:39:17.535Z → 2026-12-13T05:46:10.361Z
**执行方案**：[2026-12-13-cut3b-hotfix-plan.md](../../2026-12-13-cut3b-hotfix-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（与锁定规格一致）

> **同条件**：`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组重跑、`0` 次手动 Retry；`deepseek-v4-flash / low`，`AISEP_DSH_MAX_REPAIRS=1`，安全上限 10 分钟。
> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出。

## 0. 结论

- **收口补丁全部生效**：`rdl-write = 0`、`seeded-reads = 0`、`DEEPSEEK_TERMINATION_UNCONFIRMED = 0`、`application-delivery` 误杀 **0**（attempt 状态 `completed` 且 `checks.passed = true`）；模型自身耗时从方案 B 的 `3m13s` 降到 **`2m06s`**（回合 `22 → 16`、调用 `21 → 15`），Token 从 `566,583` 降到 **`305,297`**（`≤ 450K` 目标内）。
- **仍未取到 `4/4`**：`staged + verifyCandidate` 仍占 **`4m53s`**（目标 `≤ 40s`），加上模型 `2m06s` 与发布 `0m52s` 后，`POST /deploy` 与 `B-01`–`B-04` 再次被 10 分钟阶段上限截断。
- `verifyCandidate` 的重复全仓扫描已消除（授权复核走毫秒级 stat 清单），但**交付套件自身的执行**（迁移 + 两次启动/健康检查/终止 + 备份 + 数据库探测）仍是主要耗时；下一步应对套件内部阶段单独计时，而不是继续优化绑定复核。

## 1. 验收达标线

| 达标线 | 目标 | 实测 | 判定 |
| --- | --- | --- | --- |
| `B-01`–`B-04` | `4/4` | 未执行（部署前截断） | ❌ |
| `DEEPSEEK_TERMINATION_UNCONFIRMED` | 0 | 0 | ✅ |
| `application-delivery` 误杀 | 0 | **0**（本次 attempt `checks.passed=true`） | ✅ |
| `rdl-write` | 0 | 0 | ✅ |
| `seeded-reads` | 0 | 0 | ✅ |
| `verifyCandidate`（`harnessEndedAt → importedAt`） | ≤ 0m40s | **4m53s** | ❌ |
| `POST /deploy` | ≤ 0m30s | 未执行 | ❌ |
| A2 总墙钟 | ≤ 5m00s | **10m22s** | ❌ |
| A2 Total tokens | ≤ 450,000 | **305,297** | ✅ |

## 2. 全流程演进总表

| 指标 | Step 2 | 路线 A | 路线 A-lite | 第 1+2 刀收口 | 第 3 刀方案 B | **第 3 刀收口** | 冻结 B 组 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A2 回合 | 51 | 23 | 17 | 42 | 22 | **16** | 1 会话 |
| 工具调用 | 59 | 22 | 16 | 41 | 21 | **15** | — |
| `rdl-write` | 10 | 0 | 5 | 3 | 0 | **0** | — |
| `seeded-reads` | 6 | 12 | 5 | 3 | 0 | **0** | — |
| Total tokens | 3,592,550 | 947,961 | 378,914 | 1,435,597 | 566,583 | **305,297** | 86,266 |
| 墙钟 | 7m26s | 5m39s | 14m17s | 10m30s | 10m22s | **10m22s** | 1m01s |
| `B-01`–`B-04` | 4/4 | 4/4 | 0/4 | 4/4 | 未执行 | **未执行** | 4/4 |

| 与冻结 B 组对比 | 墙钟 | Total tokens |
| --- | --- | --- |
| 本轮 / B 组 | **10.20×** | **3.54×** |

## 3. 修正口径后的分阶段耗时

| 阶段 | 区间 | 耗时 |
| --- | --- | --- |
| 模型编码 | `startedAt → harnessEndedAt` | 2m06s |
| Staged + `verifyCandidate` | `harnessEndedAt → importedAt` | 4m53s |
| Import + Publish | `importedAt → endedAt` | 0m52s |
| `POST /deploy` | 部署请求 | **未执行**（阶段上限截断） |
| A2 总墙钟 | `a2_start_response → a2_replay_end` | **10m22s** |

- 最后一个 attempt：`attempt-1`（`p_20261213_9b2ac1`），状态 `completed`，回合 16 / 调用 15。
- 阻断：`A2_REPLAY` / `23` — The operation was aborted due to timeout

## 4. `B-01`–`B-04` 明细

- 未执行（阶段上限截断于 `POST /deploy` 之前）。

## 5. 全部尝试（第 3 刀 + 收口）

| attempt | 项目 | 状态 | 开始 | 结束 | 失败检查 |
| --- | --- | --- | --- | --- | --- |
| `attempt-1` | `p_20261213_5c99c1` | `failed` | 2026-12-13T04:39:17.535Z | 2026-12-13T04:44:47.858Z | application-delivery |
| `attempt-2` | `p_20261213_5c99c1` | `stopped` | 2026-12-13T04:44:51.913Z | 2026-12-13T04:49:00.551Z | — |
| `attempt-1` | `p_20261213_6a2829` | `failed` | 2026-12-13T04:50:33.714Z | 2026-12-13T04:56:07.898Z | application-delivery |
| `attempt-2` | `p_20261213_6a2829` | `stopped` | 2026-12-13T04:56:11.838Z | 2026-12-13T05:00:26.622Z | — |
| `attempt-1` | `p_20261213_5c5c76` | `completed` | 2026-12-13T05:01:43.959Z | 2026-12-13T05:09:33.248Z | — |
| `attempt-1` | `p_20261213_9b2ac1` | `completed` | 2026-12-13T05:36:11.207Z | 2026-12-13T05:44:01.539Z | — |

## 6. 隔离与回归

| 目录 | 文件数 | treeHash | 今日修改 |
| --- | --- | --- | --- |
| `agent-v1/server/requirements` | 235 | `2b224e7420d28278` | 0 |
| `agent-v1/ui` | 150 | `4edc8fd737ed69f9` | 0 |
| `public` | 6 | `1e71a31711bd2679` | 0 |

- 全量回归：`npm test`（`code/`）exit 0，tests 676 / pass 675 / **fail 0** / skipped 1，墙钟 9m34s。
- 离线预检：**PASSED**（exit 0），测试 19/19，0 次真实模型请求。

## 7. 本轮改动

- **补丁 1** `engine2/application-delivery-evidence.mjs`：`executionBindingVerifier` 首次校验时记录受监控根（包目录、库目录、`project.json`、`development/`）的 `(dev,ino,size,mtime,ctime)` 清单，后续授权复核先做毫秒级一致性比较；**任一差异或快照不可读即回退完整逐字节 `collectApplicationDeliveryBinding` 并按原错误码 fail-closed**。
- **补丁 2** `application-scaffold-seeder.mjs`、`task-package.mjs`：新增 `runChecksModule(ctx)` 派生 `tests/run-checks.mjs` 基线自检（临时 SQLite、校验拒绝、401/403/CSRF、未知路径透传、标题、浏览器包、全部查询），标记为 **`seed-once`**（不在 `generated-contract.json` 的 `files` 中、已存在绝不覆盖、不参与哈希锁定）；模型面收敛为 **3** 个文件，简报与 Prompt 提示“无需编写 `tests/diag.mjs` 试探已预置导出”。
- **补丁 3** 回执口径：模型 / Staged / Import+Publish 分别按 `startedAt→harnessEndedAt`、`harnessEndedAt→importedAt`、`importedAt→endedAt` 计算（§3）。
