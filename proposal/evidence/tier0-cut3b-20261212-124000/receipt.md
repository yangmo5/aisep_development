# 第 3 刀 · 方案 B（cut3b）回执：DSL 唯一真源驱动的确定性后端派生

**Run ID**：`20261212-124000`（冻结 Round-2 Tier 0 草稿）
**执行时间**：2026-12-13T04:39Z → 2026-12-13T05:11Z
**执行方案**：[2026-12-13-cut3b-dsl-derived-backend-plan.md](../../2026-12-13-cut3b-dsl-derived-backend-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`
**Node / OS**：v24.15.0 · win32

> **同条件**：`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组重跑、`0` 次手动 Retry；`deepseek-v4-flash / low`，`AISEP_DSH_MAX_REPAIRS=1`，安全上限 10 分钟，不硬限轮数。
> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出；生成应用源码未经手工修改。

---

## 1. 结论

**方案 B 的核心改造已落地并验证**：后端运行层（`business-service.mjs` 进程内导出、`repository.mjs`、`http.mjs`）全部由 DSL 确定性派生，模型只写 **4** 个文件；`rdl-write` 探测与 `seeded-reads` 均为 **`0`**；交付套件（含重启与备份）通过。

**但 Gate 2 的 `B-01`–`B-04` 未执行**：第三次尝试中模型在 `7m49s` 内完成并通过全部 staged 检查（含 `application-delivery`），随后 `POST /deploy` 与验收被 **10 分钟阶段上限**截断（`blocker=23`）。前两次尝试的失败原因已逐条定位并修复（见 §5）。

| 验收达标线 | 目标 | 实测 | 判定 |
| --- | --- | --- | --- |
| `B-01`–`B-04` | 4/4 | **未执行**（10 分钟上限截断，部署前中止） | ❌ |
| `DEEPSEEK_TERMINATION_UNCONFIRMED` | 0 | **0** | ✅ |
| `application-delivery` 误杀 | 0 | **0**（最后一次尝试 `checks.passed=true`） | ✅ |
| `rdl-write` 探测 | 0 | **0** | ✅ |
| `seeded-reads` | 0 | **0** | ✅ |
| `POST /deploy` | ≤30s | **未执行** | ❌ |
| A2 总墙钟 | ≤5m | **≈ 9m49s**（模型 `7m49s` + staged/hard-checks `2m`） | ❌ |
| A2 Total tokens | ≤600K | **566,583** | ✅ |

---

## 2. 全流程演进总表（含冻结 B 组基线）

| 指标 | Step 2 | 路线 A | 路线 A-lite | 第 1+2 刀收口 | **第 3 刀方案 B** | 冻结 B 组 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A2 回合（turns） | 51 | 23 | 17 | 42 | **22** | 1 会话 |
| 工具调用 | 59 | 22 | 16 | 41 | **21** | — |
| `rdl-write` 探测 | 10 | 0 | 5 | 3 | **0** | — |
| `seeded-reads` | 6 | 12 | 5 | 3 | **0** | — |
| A2 Total tokens | 3,592,550 | 947,961 | 378,914 | 1,435,597 | **566,583** | 86,266 |
| A2 墙钟 | 7m26s | 5m39s | 14m17s | 10m30s | **9m49s** | 1m01s |
| `B-01`–`B-04` | 4/4 | 4/4 | 0/4 | 4/4 | **未执行** | 4/4 |

**相对冻结 B 组基线**：墙钟 `9.64×`（`9m49s / 1m01s`）、Token `6.57×`（`566,583 / 86,266`）。方案 B 把 Token 拉到路线 A-lite 水平之下（`566K < 600K` 目标内），但墙钟仍被模型自检轮次拖住。

---

## 3. 分阶段耗时拆分（第 3 次尝试）

| 阶段 | 耗时 | 说明 |
| --- | --- | --- |
| 模型编码（attempt 全程） | **7m49s** | `22` 回合 / `21` 工具调用，其中 `17` 次 `tests-smoke`（模型自行反复跑 `tests/run-checks.mjs`） |
| Staged + `verifyCandidate`（含交付套件） | **≈ 50s** | `a2_start_response 05:01:45 → a2_hard_checks 05:10:23` 之间含 staged 校验、import、publish 与交付验证；交付套件 8/8 证据齐全 |
| `/hard-checks` | **≈ 0s** | `deployment.status==='ready'` 命中复用分支 |
| `POST /deploy` | **未执行** | 05:10:23 后开始部署，05:11:19 撞上 10 分钟上限 |
| A2 总墙钟 | **≈ 9m49s** | `a2_replay_end.elapsedMs=622,011` |

> 模型自身占墙钟的 **80%**；后端派生后省下的读写与胶水轮次已被“自检复跑”抵消。

---

## 4. 第 3 刀改动清单

| 项 | 文件 | 结果 |
| --- | --- | --- |
| **3.1 进程内导出** | `application-scaffold-seeder.mjs`（`businessServiceModule`） | 生成末尾 `export {runCommand, runQuery, resolveWorld}`；`main()` 仅在 `path.resolve(process.argv[1])` 与 `fileURLToPath(import.meta.url)` 相等时调用（Windows 忽略大小写）；CLI 行为不变 |
| **3.2 派生 repository** | 同上（新增 `repositoryModule`） | 从 `ctx.entities` + 迁移 SQL 派生 `{entityId, fieldId, table, column}`；导出 `emptyWorld/loadWorld/saveWorld/withTransaction/executeCommand/executeQuery`；进程内调用 `runCommand`/`runQuery`（零 `spawnSync`、零临时文件）；一实体一行 JSON 数组 |
| **3.3 派生 http** | 同上（新增 `httpModule`） | 路由/方法/角色/CSRF 全部派生；401/403/405/400/409/422/200 映射；调用模型 `validateOperationInput(operationId, rawInput)`（兼容 `{ok:false}`、抛错、`{ok:true,value}`、纯对象）；`row` 键为带点列表字段 ID；GET 参数按带点 `inputField.id` 读取 |
| **3.3b 模型面 6→4** | `MODEL_AUTHORED_FILES`、`task-package.mjs`、`briefMarkdown` | 预置 **19** 个文件（全部 `derived`，写入 `generated-contract.json` 精确字节）；模型仅写 `validation.mjs`、`public/index.html`、`public/app.js`、`tests/run-checks.mjs`；删除 `target <= 3-4 KB` 文案；简报 **6,598 B**（≤7.5KB），含 `validateOperationInput` 契约、`GET /` 逐字标题要求、每条命令的 `input rules & denial notices` |
| **3.4 部署收口** | `project-generated-application-deployment.mjs`、`generated-application-process.mjs` | 指纹文件摘要改为单事务内按 `(dev,ino,size,mtime,ctime)` 缓存，字节仍真实哈希；移除 launch 后多余的 `current()`；`stopMs 15s → 30s`（第二次尝试 `APPLICATION_TERMINATION_FAILED` 的对症修复） |

---

## 5. 三次尝试与失败定位

| # | run | 结果 | 根因 / 处理 |
| --- | --- | --- | --- |
| 1 | `r_mxlctjfj_f90d` | `application-delivery` 失败 | 3B 简报漏写 `GET /` 逐字标题 → 模型标题为 “Community Forum — Topics”；已补回标题契约 |
| 2 | `r_mxld8171_4fe4` | `APPLICATION_TERMINATION_FAILED` | 交付套件 `launch-1 → stop-1 → launch-2` 的第二次启动前终止未在 15s 内确认；`stopMs` 提升到 30s |
| 3 | `r_mxldmdrh_d96e` | **attempt completed，staged 全绿**；部署前撞 10 分钟上限 | 模型 `7m49s` + staged/hard-checks `2m` 吃满预算 |

诊断补丁（第 1+2 刀）已生效：`staged-checks.json` 的失败项现在带 `[suite=application.web-sqlite-engineering-v3] … (cause: …)`，上述定位完全依赖它。

---

## 6. 隔离与回归证据

| 目录 | 文件数 | treeHash | 今日修改 |
| --- | --- | --- | --- |
| `agent-v1/server/requirements` | 235 | `2b224e7420d28278…` | **0** |
| `agent-v1/ui` | 150 | `4edc8fd737ed69f9…` | **0** |
| `public` | 6 | `1e71a31711bd2679…` | **0** |

- **新增单测**（`agent-v1/tests/cut3b-derived-backend.test.mjs`，3 例）：19 派生/4 模型文件与简报 ≤7.5KB；派生 repository 的进程内执行、单行 JSON 持久化、拒绝不写库；派生 http 的 404 透传、405、401、403 角色、403 CSRF、400（返回值与抛错两种）、200 带点 `row` 键、409 guard、带点 GET 参数查询。
- **全量回归**：`npm test`（`code/`）**exit 0，tests 673 / pass 672 / fail 0 / skipped 1**。
- **离线预检**：**PASSED**（exit 0，19/19 用例，0 次真实模型请求）。

---

## 7. 下一步建议

1. **把模型自检收敛到 1–2 次**（当前 `17` 次 `tests-smoke` 是墙钟主因）：`tests/run-checks.mjs` 由平台派生为“全流程断言脚本”，模型只运行它，不再自行扩展。
2. **部署与验收提前**：staged 通过后先部署再让模型补自检，或把验收前置到 staged 完成即计时，避免 10 分钟上限截断。
3. `POST /deploy` 与 `B-01`–`B-04` 的实测需在下一次受控复验中补齐（当前仅剩这两项未取到数据）。
