# Epoch 4 轨道 B（Track B: `deepseek-harness` + `workflow-dag`）真实可执行边界审计报告

- **审计时间**：2026-12-28 UTC（本机 Windows / Node `v24.15.0`）
- **审计范围**：只读核查 `code/` 源码与 `:4318` 生产 Mega-ERP 项目 `p_20261228_796a40`，未修改任何业务源码，未写入 `:4318` 生产数据目录，未读取或输出任何 `.env` 密钥值。
- **结构化实证**：[track-b-audit.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/track-b-audit.json)

---

## 一、核心结论（Executive Verdict）

| 审计维度 | 实测结论 | 实证摘要 |
|---|---|---|
| **本机 `deepseek-harness` 可执行性** | **✅ 真机实测端到端可跑通** | 本机已安装 `DeepSeek Harness.exe` `v0.3.0-rc.1`（`resources/app.asar` 就绪，且 `code/.env` 已配置密钥），通过 `ELECTRON_RUN_AS_NODE=1` + stdio JSON-RPC 直连 `deepseek-v4-flash`（`https://api.deepseek.com/anthropic`）。 |
| **Track B `single-guided` (`kernel-backed`) 实测** | **✅ PASS（46.64s，0 修复）** | Tier 1 2 实体个人账本与攒钱目标真机交付通过：`ui/index.html` 实际修改（`127,533 -> 128,414 B`），`node tests/acceptance.mjs` 全绿（5/5 步、**K=3/3**、P95 `160.44ms`），独立启动 HTTP 健康检查 `200`/`401` 通过；真实消耗 `572,721` tokens（含 `505,344` cache read、`59,438` input、`7,939` output）。 |
| **Track B `workflow-dag` (`kernel-backed`) 实测** | **⚠️ PASS 但存在计量与完整性缺陷（221.08s）** | 极简 1 实体（7 节点 / 6 波次）按论文 Eq.(24) 真机分波跑通，最终验收 `K=3/3` 且独立启动通过；但实测暴露 **3 处硬缺陷**：`workflow-dag` 丢弃全部 token 用量（`receiptHasUsageField=false`）、编辑后 `release-manifest.json` 未重封导致 `integrity` 退化为 `changed`、`kernel-backed` 下仍为冻结后端任务 `TASK-DEV-001/002` 额外拉起 2 次 DSH 进程白耗 `124.9s`。 |
| **8 实体 Mega-ERP DAG 编译实测** | **✅ 100% 无环、Γ=62/62 覆盖** | 对 `:4318` 真实 8 实体 5 角色 3 子系统项目 `p_20261228_796a40`（V2）无 mock 编译出 **12 个 TaskContract、25 条 6 族依赖边、7 个拓扑波次、9 个注入技能（259 KB）**，`acyclic=true`，`graph.waves` 与 `execution-core.mjs` 的 `computeTopologicalWaves()` 完全一致。 |
| **「一核两态」`execution-core.mjs` 复用度** | **⚠️ 部分复用（PARTIAL）** | Stage 4 仅在 `workflow-compiler.mjs` 中复用了 `createTaskNode` 与 `computeTopologicalWaves`（且存在 `routed?.skillId` 字段名错误导致 12/12 节点 `agent` 全退化为 `delivery-worker`）；`createSharedWorkspace` 与 `inheritPreservedArtifacts` 在 Stage 4 中 **0 调用**。 |
| **既有单测健康度（不改源码）** | **42/47 PASS（5 FAIL）+ Epoch 1-3 21/21 PASS** | `stage4-handoff`、`orchestration`、`handoff`、`coord-delivery`、`export*`、`delivery-record` 全部通过；`context-and-adapters.test.mjs`（2 FAIL）与 `kernel-orchestration.test.mjs`（3 FAIL）存在陈旧断言与词法误杀，需在 Epoch 5 修复。 |
| **其他外部 Harness（Codex / Claude Code / Antigravity）** | **❌ 仅预留接口壳（PLANNED）** | 均由 `createPlannedHarnessAdapter()` 生成占位，`execute()` 明确抛出 `HARNESS_NOT_IMPLEMENTED`。 |

---

## 二、代码与架构一致性审计

### 2.1 实际模块拓扑（对照任务书中的路径映射）

任务书中提及的部分路径已按内核重构落位于 `code/kernel/orchestration/` 与 `code/kernel/adapters/`：

- **统一执行核**：[execution-core.mjs](file:///e:/AISEP_New/code/kernel/orchestration/execution-core.mjs)
- **Module B / C 编译与编排**：[workflow-compiler.mjs](file:///e:/AISEP_New/code/kernel/orchestration/workflow-compiler.mjs)、[process-planner.mjs](file:///e:/AISEP_New/code/kernel/orchestration/process-planner.mjs)、[task-decomposer.mjs](file:///e:/AISEP_New/code/kernel/orchestration/task-decomposer.mjs)、[dependency-resolver.mjs](file:///e:/AISEP_New/code/kernel/orchestration/dependency-resolver.mjs)、[capability-router.mjs](file:///e:/AISEP_New/code/kernel/orchestration/capability-router.mjs)、[catalogs.mjs](file:///e:/AISEP_New/code/kernel/orchestration/catalogs.mjs)
- **Stage 4 交接包与独立验收**：[handoff.mjs](file:///e:/AISEP_New/code/kernel/export/handoff.mjs)、[index.mjs](file:///e:/AISEP_New/code/kernel/export/index.mjs)、[acceptance.mjs](file:///e:/AISEP_New/code/kernel/export/acceptance.mjs)、[release-record.mjs](file:///e:/AISEP_New/code/kernel/export/release-record.mjs)
- **Track A / B 适配器与 DSH 运行器**：[harness-adapter.mjs](file:///e:/AISEP_New/code/kernel/adapters/harness-adapter.mjs)、[deepseek-harness-runner.mjs](file:///e:/AISEP_New/code/kernel/adapters/deepseek-harness-runner.mjs)
- **Studio 侧路由与交付管理**：[index.mjs](file:///e:/AISEP_New/code/server/index.mjs)（`GET|POST /api/projects/:id/requirement-space/delivery`）、[kernel-trial.mjs](file:///e:/AISEP_New/code/server/core/kernel-trial.mjs)（`method: 'export'`）、[release-manager.mjs](file:///e:/AISEP_New/code/server/core/release-manager.mjs)、[kernel-export.js](file:///e:/AISEP_New/code/shared/studio/kernel-export.js)

### 2.2 「一核两态」`execution-core.mjs` 真实复用核查

| `execution-core.mjs` 原语 | Stage 1-3 动态态 (`kernel/gen/*`) | Stage 4 静态态 (`orchestration/*`, `export/*`, `adapters/*`) | 实测核查结论 |
|---|---|---|---|
| `createTaskNode` | ✅ `cold-start-decomposer.mjs`、`route-plan.mjs` | ⚠️ `workflow-compiler.mjs:244-254` | 已接入 `mode='static'`，但 **248 行误写 `routed?.skillId || 'delivery-worker'`**（实际路由器返回字段为 `routed.owner`），导致全部静态 `unifiedTasks` 丢失技能归属，恒为 `'delivery-worker'`。 |
| `computeTopologicalWaves` | ✅ `cold-start-decomposer.mjs:321` | ⚠️ `workflow-compiler.mjs:255` | 仅用于计算标量 `summary.waveCount`；实际 `graph.waves` 仍由 `dependency-resolver.mjs:148-174` 独立维护一份重复的 Kahn 拓扑分层循环。 |
| `createSharedWorkspace` | ✅ `pipeline.mjs:52,537` | ❌ **未使用（0 引用）** | Stage 4 的 `workflow-compiler.mjs`、`handoff.mjs`、`harness-adapter.mjs`、`kernel-trial.mjs` 均未实例化共享工作区容器。 |
| `inheritPreservedArtifacts` | ✅ `pipeline.mjs:811` | ❌ **未使用（0 引用）** | Stage 4 交付及多波次执行未经过该继承守卫。 |

### 2.3 Track A vs Track B 真实分界与适配器清单

`createHarnessRegistry()`（[harness-adapter.mjs:476-548](file:///e:/AISEP_New/code/kernel/adapters/harness-adapter.mjs#L476-L548)）共注册 5 个适配器：

1. **`kernel-native`（Track A，`status: active`）**：零 token 同构导出独立 Node 24 + SQLite 应用后，执行 `runReleaseAcceptance(releaseDir)`（`node tests/acceptance.mjs`）并落盘 `handoff/harness-receipt.json`。
2. **`deepseek-harness`（Track B，`status: active` 于本机 / 缺密钥或运行时则为 `ready`）**：
   - 在 `exportApplication()` + `writeHandoffBundle()` 生成完整 `aisep-release/1` 与 `aisep-handoff/1` 之后触发。
   - 支持两种 `strategy`：`kernel-backed`（冻结 `runtime/`、`contract.json`、`app/server.mjs` 等内核层，仅增强 UI/扩展）与 `full-stack-spec`（按 8 元组规格自由重写前后端）。
   - 支持两种 `executionMode`：`single-guided`（单会话按 `HANDOFF.md` 交付 + 最多 `maxRepairs` 轮验收失败自修复）与 `workflow-dag`（按 `handoff/compiled-workflow.json` 与论文 Eq.(24) `getNextDispatchableTasks()` 逐任务分发）。
3. **`codex-cli` / `claude-code` / `antigravity-agent`（Track B，`status: planned`）**：均为接口占位桩，`checkHealth()` 返回 `{ ok: false, reason: 'HARNESS_NOT_IMPLEMENTED' }`，`execute()` 拒绝并抛出 `HARNESS_NOT_IMPLEMENTED`。

---

## 三、真实大规格 Mega-ERP DAG 编译实测（无 mock）

对象：`:4318` 生产库只读项目 `p_20261228_796a40`（《集团供应链与质检财务一体化平台》，V2）。

### 3.1 规格规模与子系统分区

- **形式化 8 元组指标**：`5` 角色、`8` 实体、`14` 命令（含 `6` 个跨实体命令、`7` 个外键引用字段、`5` 个枚举状态字段）、`8` 查询、`8` 不变量、`4` 质量契约 `K`、`7` 契约场景、`0` 缺项（`gaps=0`）。
- **3 个子系统 / 8 个视图**：
  - `master_data`（基础主数据）：`materials`, `warehouse_zones`, `suppliers`, `customers`
  - `supply_chain`（供应链交易与库存联动）：`purchase_orders`, `sales_orders`
  - `quality_finance`（质检与财务结算）：`quality_checks`, `payment_vouchers`
- **Module B 过程规划**：`primaryNature=enhancement`、`complexityTier=enterprise`、`riskLevel=high`、`ambiguityLevel=low` -> 自动选型 **`hybrid_iterative_v_model`（混合迭代 V 模型）**。

### 3.2 编译出的 Module C TaskContract DAG 与无环验证

- **节点数**：`12` 个活跃 TaskContract（仅按条件裁剪 `BE-EXTERN / TASK-DEV-004`，原因 `not_needed:hasExtern`）。
- **需求覆盖度 Γ**：**`62/62`（100.0%，`uncoveredObjects=[]`）**。
- **6 族依赖边统计**：共 **`25` 条有向边**（`artifact: 19`、`template: 22`、`stage: 3`、`gate: 3`、`ambiguity: 0`、`resource: 0`；单边可携带多族规则），`acyclic: true`，`cycleNodes: []`，`missingProducers: []`，`competingProducers: []`。
- **7 个拓扑波次**（`dependency-resolver.mjs` 与 `execution-core.mjs` `computeTopologicalWaves()` **完全一致**）：
  1. **Wave 1**：`TASK-REQ-001` (`requirement_skill`)
  2. **Wave 2（3 并行）**：`TASK-ARCH-001` (`data_architecture_skill`)、`TASK-ARCH-002` (`workflow_modeling_skill`)、`TASK-ARCH-003` (`security_design_skill`)
  3. **Wave 3**：`TASK-DEV-001` (`backend_implementation_skill`)
  4. **Wave 4（2 并行）**：`TASK-DEV-002`、`TASK-DEV-003` (`backend_implementation_skill`)
  5. **Wave 5（2 并行）**：`TASK-DEV-005` (`frontend_implementation_skill`)、`TASK-QA-002` (`qa_verification_skill`)
  6. **Wave 6（2 并行）**：`TASK-DEV-006` (`application_architecture_skill`)、`TASK-QA-001` (`qa_verification_skill`)
  7. **Wave 7（受 `acceptance_verified` 门禁保护）**：`TASK-ASM-001` (`system_assembly_skill`)
- **隔离导出冻结工作区验证**：在临时目录完整导出后，`aisep-release/1` 包含 `30` 个核心文件（`releaseHash: 3ac23e46...`，`integrity: verified`），`aisep-handoff/1` 包含 `6` 个规格交接文件（`contract.json` 65.6 KB、`presentation.json` 46.2 KB、`compiled-workflow.json` 181.6 KB、`quality-contracts.json` 0.9 KB、`HANDOFF.md` 6.7 KB、`ACCEPTANCE.md` 0.5 KB）+ **`9` 份按路由注入的工作区技能指南**（`handoff/skills/*.md`，共 `258,966` 字节），与 `:4318` 在线 `/requirement-space/delivery` 接口返回结果完全一致。
- **附注（`:4318` 历史导出核查）**：`p_20261228_796a40` 目录内仅有一份历史导出 `V2-4e51d6c9...`，为 **Track A (`kernel-native`)**，实测通过 `7` 组契约场景（`53` 步）+ `15` 组独立场景（`123` 步）、`K=4/4`、P95 `2.11ms`、冷启动 `239.43ms`、`2,460` 次 HTTP 请求。

---

## 四、轨道 B 相关既有单元测试实测（零改源码）

1. **轨道 B / 交付 / 编排 11 个核心测试文件**（`node --test`）：**42/47 PASS，5 FAIL**（耗时 `28.98s`）：
   - **全绿（9 文件，35/35 PASS）**：`stage4-handoff.test.mjs` (1/1)、`orchestration.test.mjs` (6/6)、`handoff.test.mjs` (1/1)、`coord-delivery.test.mjs` (4/4)、`delivery-record.test.mjs` (2/2)、`export.test.mjs` (11/11)、`export-worker.test.mjs` (5/5)、`kernel-orchestration-ledger.test.mjs` (3/3)、`kernel-orchestration-supersession.test.mjs` (2/2)。
   - **`context-and-adapters.test.mjs`（6 PASS / 2 FAIL）**：
     - `harness-adapter` 注册表断言陈旧（断言 4 项且首项为 `['deepseek-harness','active']`；现实际为 5 项，首项为 `['kernel-native','active']`，次项在无 `DEEPSEEK_API_KEY` 进程环境下为 `['deepseek-harness','ready']`）。
     - 领域词守卫正则 `/repair/iu` 误杀 `harness-adapter.mjs` 中的 `maxRepairs` 与 `REPAIR ROUND`（本意防报修夹具词 `repair`）。
   - **`kernel-orchestration.test.mjs`（1 PASS / 3 FAIL）**：
     - 3 处均为 Epoch 2/3 思考强度与管线升级后的陈旧断言：行 105 期望初始调用 effort 为 `'high'`（现为 `'low'`）；行 262 期望 3 条模型子调用父链（现为 4 条）；行 307 期望验证与渲染分支在 5s 栅栏内同步启动。
2. **Epoch 1-3 回归单测**（`overnight-epoch1/2/3.test.mjs`）：**21/21 PASS，0 FAIL**（`218ms`）。

---

## 五、本机 `deepseek-harness` 真实端到端执行实测（隔离临时目录，零 mock）

### 5.1 触发机制核实

- [deepseek-harness-runner.mjs](file:///e:/AISEP_New/code/kernel/adapters/deepseek-harness-runner.mjs) 并非空壳，也非直接调用 OpenAI Chat 接口自写 coding loop，而是通过 `child_process.spawn` 启动本机 **DeepSeek Harness Desktop SDK**（`%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe`，设 `ELECTRON_RUN_AS_NODE=1`，参数 `--expose-internals <app.asar>\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js --profile sdk-minimal`），经标准输入输出 **JSON-RPC 2.0** 依次执行 `initialize` -> `session/prompt` -> `session/wait` -> `shutdown`，并在回调中自动批准 `approval/request` 及脱敏记录 `session.event`。
- 默认模型为 `deepseek-v4-flash`（可通过 `AISEP_DSH_MODEL` 覆盖），默认接口地址 `https://api.deepseek.com/anthropic`（`AISEP_DSH_BASE_URL`）。

### 5.2 真机实测对照表（Probe B1 vs Probe B2）

| 实测指标 | Probe B1：`single-guided` (`kernel-backed`) | Probe B2：`workflow-dag` (`kernel-backed`) |
|---|---|---|
| **测试规格** | Tier 1 2 实体 1 角色个人账本与攒钱目标（5 步场景、3 项 `K`） | 极简 1 实体 1 角色笔记工具（7 任务节点 / 6 波次、2 步场景、3 项 `K`） |
| **执行结果** | **✅ PASS**（0 次修复） | **✅ PASS**（7/7 任务完成） |
| **总墙钟 / Harness 耗时** | **`47.08s`**（Harness `46.64s`） | **`221.50s`**（Harness `221.08s`） |
| **实际拉起 DSH 进程次数** | **1 次** | **3 次串行**（`TASK-DEV-001` `69.85s`、`TASK-DEV-002` `55.05s`、`TASK-DEV-005` `95.05s`；其余 4 节点由内核 `0-1ms` 自动通过） |
| **SDK 事件数 (`traceCount`)** | `49` | `214` |
| **真实 Token 消耗** | **`572,721`**（input `59,438` + output `7,939` + cacheRead `505,344`） | **未知 / 丢失（`receiptHasUsageField=false`）** |
| **产物真实改动** | `ui/index.html`：`127,533 -> 128,414 B`（新增窄屏响应式布局） | `ui/index.html`：`120,681 -> 120,750 B`（补充 viewport meta） |
| **独立黑盒验收 (`acceptance.mjs`)** | **✅ PASS**（`1.18s`，5/5 步，**K=3/3**，P95 `160.44ms`） | **✅ PASS**（`1.12s`，2/2 步，**K=3/3**） |
| **独立进程启动与 HTTP 健康探测** | **✅ PASS**（`GET / -> 200`, `GET /api/me -> 401`） | **✅ PASS**（`GET / -> 200`, `GET /api/me -> 401`） |
| **交付后 `inspectRelease()` 完整性** | （同右侧机制） | **❌ `verified -> changed`**（未重封 `release-manifest.json`） |

---

## 六、已证实的硬限制与 Epoch 5 最小工程修复清单

按严重度排序，供 Epoch 5 直接定向修复（全部有代码行号或真机实测佐证）：

1. **[高 · TB-1] 修复 Studio Stage 4 导出账本字段断链**（[kernel-trial.mjs:774-839](file:///e:/AISEP_New/code/server/core/kernel-trial.mjs#L774-L839)）：
   - `writeHandoffBundle()` 返回字段是 `handoff.workflow`，但 `kernel-trial.mjs:778,816` 误读 `handoff.compiledWorkflow`，导致 `module-b-plan` 节点与 `delivery-orchestrator` 账本永远跳过。
   - `harness-adapter.mjs` 写入 `taskExecutions` 的字段是 `{ status: 'completed'|'failed', skillId }`（无 `ok`/`skill`/`wave`），但 `kernel-trial.mjs:820-839` 读 `exec.ok`/`exec.skill`/`exec.wave`，导致 Studio 中所有成功完成的 `workflow-dag` 任务被错误记为 `failed`。
2. **[高 · TB-2] 补齐 `workflow-dag` 的 Token 汇总、波次并发与有界自修复**（[harness-adapter.mjs:257-340](file:///e:/AISEP_New/code/kernel/adapters/harness-adapter.mjs#L257-L340)）：
   - 保留并累加每个子任务的 `run.usage` 到 `taskExecutions[i].usage` 与顶层 `receipt.usage`（当前 100% 丢失）。
   - 将同波次 `ready` 列表改为受 `maxConcurrent` 与 `busyExclusiveResources` 约束的真实并发执行，并支持验收失败后最多 `maxRepairs` 轮定向修复。
3. **[高 · TB-3] 解决 Track B 改动后 `release-manifest.json` 完整性退化为 `changed`**（[release-record.mjs:76-82,163-165](file:///e:/AISEP_New/code/kernel/export/release-record.mjs#L76-L82)）：
   - Track B 修改 `ui/index.html` 后，应明确产出 Track B 重封签名或独立 post-harness manifest，确保 `inspectRelease()` 不误报「源码已变动」且 `recordReleaseCheck()` 能为最终产物真实落盘 `checks/acceptance.json`。
4. **[中 · TB-4] 补全 Stage 4 对 `execution-core.mjs` 的真实统一复用**（[workflow-compiler.mjs:244-255](file:///e:/AISEP_New/code/kernel/orchestration/workflow-compiler.mjs#L244-L255)）：
   - 将 `routed?.skillId` 更正为 `routed?.owner`；消除 `dependency-resolver.mjs` 重复 Kahn 分层；在 `workflow-dag` 执行中接入 `createSharedWorkspace({ mode: 'static' })` 统一事件时间线与产物继承。
5. **[中 · TB-5] 消除 Studio 检测逻辑与 Runner 实际启动路径的错位**（[server/index.mjs:248-262](file:///e:/AISEP_New/code/server/index.mjs#L248-L262) vs [deepseek-harness-runner.mjs:36-53](file:///e:/AISEP_New/code/kernel/adapters/deepseek-harness-runner.mjs#L36-L53)）：
   - `server/index.mjs` 将 `AISEP_DSH_BIN` 和 PATH 中的 `dsh` CLI（本机 `0.1.1-rc.2`）视为可用，但 runner 仅认 Desktop `DeepSeek Harness.exe` + `app.asar`（或 `AISEP_DSH_COMMAND` + `AISEP_DSH_ENTRY`）。需统一二者的检测/启动判定，避免仅装 npm `dsh` CLI 的机器出现「UI 显示就绪、点击即报 `DEEPSEEK_HARNESS_UNAVAILABLE`」。
6. **[中 · TB-6] 对齐 `full-stack-spec` 交接契约与 `tests/acceptance.mjs` 验收入口**（[handoff.mjs:92-95](file:///e:/AISEP_New/code/kernel/export/handoff.mjs#L92-L95) vs [acceptance.mjs:8-12](file:///e:/AISEP_New/code/kernel/export/acceptance.mjs#L8-L12)）：
   - 要么在 `HANDOFF.md` 中明文要求保留 `app/server.mjs` (`start`)、`app/accounts.mjs` (`addAccount`)、`app/local.mjs` (`contract`)、`app/release-record.mjs` 的 ESM 导出签名，要么让 `acceptance.mjs` 支持纯黑盒外部进程 HTTP 启动模式。
7. **[中 · TB-7] 避免 `kernel-backed` + `workflow-dag` 对冻结内核节点重复启动 DSH**（[harness-adapter.mjs:287-308](file:///e:/AISEP_New/code/kernel/adapters/harness-adapter.mjs#L287-L308)）：
   - 在 `kernel-backed` 策略下，`ARCH-*` 与 `BE-STORAGE`/`BE-ENGINE`/`BE-AUTHZ` 对应的内核代码已被冻结，应直接由确定性内核校验通过，仅对 `UI-WORKSPACE`/`UI-SUBSYSTEMS`/`BE-EXTERN` 等允许变更的节点调用 DeepSeek Harness，可将 8 实体 Mega-ERP 的 `workflow-dag` 预计耗时从 `8-12` 分钟压缩至 `2-3` 分钟。
8. **[低 · TB-8 & TB-9] 修正目录拼写与 5 处陈旧/误杀单测**：
   - 修正 `catalogs.mjs:165` 中 `TASK-ARCH-WORKFLOW` -> `TASK-ARCH-002`。
   - 更新 `context-and-adapters.test.mjs`（5 适配器顺序与 env 注入；隔离 `repair` 误杀）及 `kernel-orchestration.test.mjs` 的 3 处 Epoch 1 遗留断言。
