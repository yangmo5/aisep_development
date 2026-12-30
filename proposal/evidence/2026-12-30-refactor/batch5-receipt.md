# 第 5 批回执：开发者四视图跨决定追踪、反向缺口验证与全量回归

- **日期**：2026-12-30
- **开发分支**：`refactor/aisep-20261230`
- **基线提交**：`19b43341`（第 4 批完成基线）
- **本批提交建议**：`feat(delivery): trace reviewed decisions to verified application behavior`

## 一、本批核心改动与真实缺陷修复

1. **开发者四视图跨决定追踪**（`code/studio-prototype/src/kernel-developer-evidence.mjs`、`KernelWorkspace.jsx`、`KernelRules.jsx`、`kernel-workspace.css`）：
   - 新增纯函数 `buildDecisionTrace({ decision, spec, runs, releases, turns })`：围绕选中的具体业务决定（例如「只允许改头像」），严格仅依据真实记录串起**来源原话 → RDL 规则引用（含缺失标记）→ 原型 P 节点绑定 → 执行记录与缺失产物计数 → 匹配导出包**；任何无依据的关联保持 `unknown` / `unrecorded` / `not_exported`，不编造链接。
   - 在 `KernelRules.jsx` 的暂定建议列表中为每项提供「追踪决定」入口；在 `KernelWorkspace.jsx` 开发者模式下展示项目级隔离的紧凑追踪栏（`developer-decision-trace`），支持一键在**规格 / 原型定位 / 执行 / 交付**之间保持同一决定跳转；切回用户版立即隐藏且保留草稿与原位；切换项目时自动清空，无跨项目残留。
2. **缺产物回执显式标「未完成」、无来源旧档显式标「来源未知」、移除静态拓扑伪造**（`code/server/core/kernel-delivery-evidence.mjs`、`code/studio-prototype/src/kernel-developer-evidence.mjs`、`KernelDeliveryEvidence.jsx`、`KernelSwarmCanvas.jsx`、`code/server/core/kernel-defaults.mjs`）：
   - 新增 `incompleteDeliveryTasks(evidence)`，并在 `sanitizeDeliveryEvidence` 中透传安全的 `missingArtifacts`；当执行回执中存在 `TASK_ARTIFACT_MISSING`、`acceptanceStatus === 'missing'` 或缺失产物路径时，`KernelDeliveryEvidence.jsx` 明确显示**「未完成（产物缺失）」**与具体任务及缺失路径，避免被上游 `completed` 状态掩盖。
   - **真实缺陷修复（由反向浏览器测试发现）**：`kernel-defaults.mjs` 的 `projectAiDefaults` 此前会对孤立旧版本（`snapshot.request` 在 `turns` 中无对应轮次）或显式标注 `attribution: 'unknown'` 的快照条目硬编码写入 `attribution: 'recorded'`。现已修正为保留 `'unknown'`，避免孤立旧档冒充已追溯来源。
   - 移除 `KernelSwarmCanvas.jsx` 中在无真实 ledger/node 时伪造 `'fallback-route'` 已完成步骤的逻辑，无记录时仅展示空状态说明，杜绝静态图造成已运行的错觉。
3. **全量回归暴露的 3 处细微交互/边界修复**：
   - `code/kernel/gen/thinking-mode.mjs`：将自然语言点选业务词（`PICKED_BUSINESS_CUE`）从触发 `boost` 的 `RULE_CHANGE_CUE` 拆离，既防点选业务改口被压成纯样式，又保持常规局部阈值编辑（`route-turn.test.mjs`）继续走精简 `ruleEdits` 路径并保留混合变更核查（`selected-routing.test.mjs`）。
   - `code/server/knowledge/ui-pattern-library.mjs`：区分多角色值班调度操作台（`stateful-console`）与实时计分台（`live-interactive-console`），保持增加旁观/参与角色不随意翻风格的同时不误判多角色状态调度台。
   - `code/kernel/test/gen-batch2.test.mjs`、`code/studio-prototype/tests/batch2-visuals.test.mjs`、`code/studio-prototype/tests/project-understanding-default.browser.mjs`：对齐第 1/2 批已落地的新规格（`normalizeAiDefaults` 12 项上限、按轮次 `understandingEntries`、项目理解移入中栏而非已废弃的右栏 `onChangeRightMode` 回调）。

## 二、验证记录（非浏览器与真实浏览器严格分列）

### 1. 非浏览器全量回归（`cd code; npm test`）
- **阶段 1 — 服务端 + Kernel 全量单测**（`node --test --test-concurrency=4 test/*.test.mjs kernel/test/*.test.mjs`）：
  - **退出码**：`0`
  - **结果**：**1,622 通过 / 0 失败 / 1 跳过**
  - **跳过原因**：`p2-change-scope.test.mjs` 外置可选 QA 归档路径 `AISEP_QA_ARCHIVE` 未设置。
  - **领域无关守卫**：`domain-guard.test.mjs` **6/6 通过**。
- **阶段 2 — Studio 生产构建**（`npm --prefix studio-prototype run build`）：
  - **退出码**：`0`（Vite 6.4.6 构建耗时 4.29s，产出完整 `dist/client/`）。
- **阶段 3 — Studio 前端全量单元测试**（`npm --prefix studio-prototype test`）：
  - **退出码**：`0`
  - **结果**：**174 通过 / 0 失败 / 0 跳过**（耗时 15.8s）。
- **非浏览器合计**：**1,796 通过 / 0 失败 / 1 跳过**。

### 2. 真实浏览器回归（Chromium + Playwright + 隔离 SQLite/HTTP 服务）
- **Studio 全量浏览器套件**（`npm --prefix studio-prototype run test:browser` + `project-understanding-default.browser.mjs` 复跑 + 新增 `section6-cross-domain.browser.mjs`）：
  - `studio-prototype/tests/*.browser.mjs`（含新增反向验证、跨决定追踪、匿名意见箱与留出域剧场道具借还台账）：
    - **60 通过 / 0 失败 / 5 跳过**
    - **跳过原因**：均需外置历史真实模型归档环境变量（`AISEP_D2_ARCHIVE_ROOT`、`AISEP_UNDERSTANDING_QA_PROJECT` 等 5 项设计为无外置归档即跳过）。
  - 视觉抽查：`batch5-screenshots` 中 `01-specification-1440.png`、`02-execution-1440.png`、`03-delivery-1440.png` 人工核对 1440×900 排版、字体、图元与零水平溢出。
- **Kernel 全量浏览器套件**（`node --test --test-concurrency=1 kernel/test/*.browser.mjs`，共 238 项）：
  - **首次连续 17 分钟整批运行**：235 通过 / 3 失败（`export.browser.mjs`、`g10-native-focus.browser.mjs:100`、`g7-time-input.browser.mjs:54`），退出码 `1`。
  - **定向复跑上述 3 个文件**：`g10-native-focus.browser.mjs` **3/3 通过**、`g7-time-input.browser.mjs` **6/6 通过**（首次连续负载下的焦点/超时抖动已复核）；仅 **`export.browser.mjs`（1 项）持续失败**，退出码 `1`。
  - **与重构前基线对照**（`proposal/evidence/2026-12-30-goal/browser-integration/full-browser-01.log`）：
    - 重构前基线已有 7 项浏览器失败；本次重构后其中 **6 项已转绿**，仅剩基线即存在的历史 L4 归档回放用例 `export.browser.mjs`（`teacherPostsPending` step 2 `OUTCOME_EVIDENCE_MISSING`，因冻结的旧 L4 录制队列未包含结果锚点复核轮次；按不削弱保护、不改写冻结归档原则如实保留失败，未伪报通过）。

### 3. 明确未测与边界声明
- 本批所有自动化验证均使用确定性模拟模型与本机隔离 SQLite/HTTP，**不含真实外网 DeepSeek 多次重复调用稳定性统计**，也**不构成真实生产部署或真人签收批准**。

## 三、阶段复盘（按方案 §9）

- **目前仍存在的最重要缺口**：
  1. 历史 L4 录制归档回放用例 `kernel/test/export.browser.mjs` 仍因冻结录制队列缺少结果锚点响应而报 `OUTCOME_EVIDENCE_MISSING`（与重构前基线一致），需单独决定是否补录新的 L4 对照归档。
  2. §6 跨项目 8 题 × 14 会话的**真实 DeepSeek 线上模型**多轮稳定性实测尚未在本次离线重构窗口内执行（未外发本机真实项目数据）；建议由项目负责人确认授权与额度窗口后按 §6/§7 固定脚本实测。
