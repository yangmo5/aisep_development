# 2026-12-30 收敛修复与桌面端 UI/UX 打磨回执

> 依据现行主提案 [2026-12-30-aisep-proposal-v04.md](../../2026-12-30-aisep-proposal-v04.md) §7 收敛顺序、[01-product-ux.md](../../docs/01-product-ux.md)、[02-architecture-and-routing.md](../../docs/02-architecture-and-routing.md) 与 [03-cases-and-acceptance.md](../../docs/03-cases-and-acceptance.md) 执行。本回执不替代主提案换版，不修改 59 份原始工程模板、`.env`、既有演示端口（`:4861` / `:4865` / `:4873`）、`code/data/studio/` 及 `role-recovery-v4/`。

## 1. 核心代码修复（未弱化任何保持性或校验断言）

### 1.1 Kernel 保持性、角色恢复与自由页校验
- **角色投影与批恢复修复（H8 路径）**：
  - [expectation-role-projection.mjs](../../../code/kernel/gen/expectation-role-projection.mjs)：替换整对象 `structuredClone(candidate)`，改为仅深拷贝可序列化业务字段（`contract`、`verification`、`report`），消除非可克隆宿主元数据导致的 `DOMException [DataCloneError]`（`recovery: 25`）。
  - [kernel-trial.mjs](../../../code/server/core/kernel-trial.mjs)：当 `healPreservationRegression` 成功收窄角色投影后，将 `healed.final`（`contract`、`extern`、`labels`、`design`、`externDir`）正确回写至 `source`。
  - [plan-and-revise.mjs](../../../code/kernel/gen/plan-and-revise.mjs)：单缺口保持预算 `2`，多缺口批恢复预算放宽至 `4`（覆盖探针、批审查、定向补查、投影审阅）。
  - [role-projection-h8.test.mjs](../../../code/kernel/test/role-projection-h8.test.mjs)：补充 2 条离线定向回归（非可克隆元数据防护 + 批命令/查询恢复），5/5 PASS。
  - **独立隔离重放验证（`tmp/goal-20261230/role-recovery-v5/studio-h8-fixed/`，原 `role-recovery-v4/` 未改动）**：6 次归档调用全部执行，`UNVERIFIED_ROLE / commands.deleteMessage / recovery: 25` 根因已消除（`preservation-role-projection.json` 返回 `decision: "compatible"`，`preservation-role-source-review.json` 返回 `status: "supported"`）；随后在 `409 BUSINESS_REGRESSION / memberPostAndRead / step 5` 诚实 fail-closed 拦停（因 6 次归档校验器缺少后续结果锚点与插队查询读回）。
- **角色拆分保持与多行来源去重**：
  - [kernel-preservation.mjs](../../../code/server/core/kernel-preservation.mjs)：支持角色拆分场景下的同体继承核验（`splitRoleInherited`）与 `removedRoleDenial` 独立拒绝验证，不放宽非拆分场景的 `comparableIdentityContexts`；对 `verification.sources` 多行来源逐行去重避免重复来源污染；保持性回归套件 120/120 PASS。
- **自由页外键展示与迁移验证**：
  - [free-ui-guard.mjs](../../../code/kernel/gen/free-ui-guard.mjs)：补充 `ref(targetEntity)` 关联展示值（`refDisplays`）来源校验，伪造值仍触发 `UI_RECORD_VALUE`。
  - [server/index.mjs](../../../code/server/index.mjs)：透传 `options.nativePresentation` 至 `createKernelTrial`。
  - [studio.browser.mjs](../../../code/kernel/test/studio.browser.mjs)：从已移除的旧静态入口迁移至真实 React Studio 壳（内存 `esbuild` + `page.route`），并验证未对齐版本在严格交付闸门下触发 `DELIVERY_NATIVE_EXPECTATIONS_UNRESOLVED` 拦停，9/9 PASS。
  - [p2-change-scope.browser.mjs](../../../code/kernel/test/p2-change-scope.browser.mjs)、[studio-entry.browser.mjs](../../../code/kernel/test/studio-entry.browser.mjs)、[preview-chain.test.mjs](../../../code/kernel/test/preview-chain.test.mjs)：对齐最新文案/校验次数/第 6 轮公开读取预期，全部通过。

### 1.2 Studio 前端交互缺陷修复
- **自由页记录引用 `409 STALE_REFERENCE` 修复**：
  - [KernelConversation.jsx](../../../code/studio-prototype/src/KernelConversation.jsx) 与 [KernelWorkspace.jsx](../../../code/studio-prototype/src/KernelWorkspace.jsx)：限制客户端 `aisep:pick-check` 仅校验 `^css:#[A-Za-z_][\w-]*$`（与 `aisep-client.js` 一致），且业务记录点选仅在存在 `dslTarget` 时附加 `uiContextReference`，消除自由页记录引用被误判过期的问题。
- **预览影响条语言切换不同步修复**：
  - [kernel-trial.js](../../../code/shared/studio/kernel-trial.js)：将挂载时固化的 `zh` 改为动态 `isZh()`，并在 `refreshLabels()` 中同步重绘 `.kernel-impact-changes`，切中/英文时即时刷新且不丢表单草稿。
- **当前版本规则细则定位按钮恢复（不破坏只读不变量）**：
  - [KernelUnderstandingPill.jsx](../../../code/studio-prototype/src/KernelUnderstandingPill.jsx)：当前版本展开「查看全部文字细则」时使用 `renderWorkspaceSummary(..., { ...kernel, history: [] }, t, onLocate)` 与 `releaseKernelSummary` 清理，保持 `understanding()` 严格只读（`understanding-projection.test.mjs` 55/55 PASS）同时恢复 `⌖` 原型定位。
- **交付闸门错误码中英文化**：
  - [kernel-client.mjs](../../../code/studio-prototype/src/kernel-client.mjs)：为 `DELIVERY_NATIVE_EXPECTATIONS_UNRESOLVED`、`DELIVERY_NATIVE_EXPECTATIONS_UNTRUSTED`、`DELIVERY_NATIVE_EXPECTATION_DUPLICATED`、`DELIVERY_NATIVE_EXTERN_UNAVAILABLE` 补充可读中英文提示。

---

## 2. 桌面端 UI/UX 审视与打磨（`1440×900` & `1280×800`，亮/暗双主题）

基于 3 个真实隔离项目副本（`物料采购与库存入库管理`、`合成设备预约`、`班级留言板与老师审核`）在隔离 `:4318` 实例中经 Chromium 实测审视并复验：

| 改进项 | 修改文件 | 改善效果与复验结果 |
|---|---|---|
| 修复所有开发者 `<select>` 箭头折行（`▼` 掉到第二行） | [controls.css](../../../code/studio-prototype/src/controls.css)、[dialogs.css](../../../code/studio-prototype/src/dialogs.css)、[kernel-rules.css](../../../code/studio-prototype/src/kernel-rules.css)、[kernel-library.css](../../../code/studio-prototype/src/kernel-library.css)、[kernel-collaboration.css](../../../code/studio-prototype/src/kernel-collaboration.css)、[kernel-policy-panel.css](../../../code/studio-prototype/src/kernel-policy-panel.css) | 解除 `<select>` 上 `display: block` 引发的 Chromium 内部块流折行，统一采用 `display: inline-block` + `appearance: none` + 内联 SVG 箭头；`规格`、`执行`、`交付`、`系统策略` 全部单行 `31–32px` 锐利对齐 |
| 折叠开发者对话中刷屏的原始 JSON 差异 | [KernelConversation.jsx](../../../code/studio-prototype/src/KernelConversation.jsx)、[conversation.css](../../../code/studio-prototype/src/conversation.css) | 将 `调整控件` / `移除场景` / `新增动作` / `新增控件` / `新增场景` 中 `>=60` 字符的 JSON 载荷折叠至「查看变更细节」可滚动等宽区块；保留可读标题与全部短要点（`chat-regression-u6` 通过） |
| 修复深色模式下刺眼白底与白字不可读问题 | [conversation.css](../../../code/studio-prototype/src/conversation.css)、[kernel-policy-panel.css](../../../code/studio-prototype/src/kernel-policy-panel.css)、[KernelLibrary.jsx](../../../code/studio-prototype/src/KernelLibrary.jsx) | 对话 `.reply ul`、系统策略卡片/表单/快照折叠项及交付页 `DeepSeek Harness` 徽章全部改用语义主题 Token，深色模式对比度与层次一致 |
| 优化 `1280×800` 三栏比例与右侧工具栏标签 | [styles.css](../../../code/studio-prototype/src/styles.css)、[kernel-workspace.css](../../../code/studio-prototype/src/kernel-workspace.css)、[conversation.css](../../../code/studio-prototype/src/conversation.css) | 默认中栏收紧至 `clamp(320px, 28vw, 430px)`（保留 `420px` 拖拽下限以兼容窄栏实测）；将 `选择元素`、`截图` 隐藏文字的容器断点从 `740px` 下调至 `610px`，`V1` 徽章断点从 `620px` 下调至 `540px`，并收紧 `试用身份` 胶囊高度至 `34px` 与按钮齐平 |
| 修复 `执行`（失败轮次）切 `交付` 报 404「此修订已不可用」 | [KernelWorkspace.jsx](../../../code/studio-prototype/src/KernelWorkspace.jsx) | 仅当 `collaboration` 当前选中轮次无版本快照（`!hasSnapshot`）时，切入 `交付` 自动跟随当前工作版；保留从 `原型` 放弃预览回看 `交付` 的失效提示（`kernel-delivery-preview.browser.mjs` 通过） |
| 修复 `配置 → 知识与技能 → 系统策略` 返回面包屑与高亮 | [kernel-navigation.mjs](../../../code/studio-prototype/src/kernel-navigation.mjs)、[KernelNavigation.jsx](../../../code/studio-prototype/src/KernelNavigation.jsx)、[kernel-navigation.css](../../../code/studio-prototype/src/kernel-navigation.css) | 顶层配置视图互切保留原始返回目标（显示「返回可执行契约」而非误导性「返回知识库」），`配置` 入口在打开配置页时显示激活态 |
| 优化左下角模式胶囊提示与角色切换联动 | [App.jsx](../../../code/studio-prototype/src/App.jsx)、[visual-polish.css](../../../code/studio-prototype/src/visual-polish.css)、[SettingsModal.jsx](../../../code/studio-prototype/src/SettingsModal.jsx) | 保留 `[data-testid="open-profile-settings"]`，补充双箭头切换指示与清晰悬浮提示；在设置中从「开发者」切回「普通用户」时同步复位 `workStyle` 为简洁结果（仍允许用户手动开启透明模式） |
| 增强原生弹窗冲突拒绝反馈（仅限已渲染可见字段） | [native-runtime.js](../../../code/kernel/render/native-runtime.js)、[native-app.css](../../../code/kernel/render/native-app.css) | 在 `visibleConflictHelp` 保留 `与可见记录 #<id> 冲突` 原文基础上，追加该可见行中最多 3 个已渲染可见列摘要；为 `.dsl-inline-error` 增加 `3px` 左侧强调边线，不读取未投影列、不编造可用时段（`g9-readback.browser.mjs` 14/14 PASS） |

### 视觉复验截图（`ui-polish/`）
- `1280×800` 用户版右侧工具栏与左下角胶囊：[after-1280x800-user-toolbar.png](ui-polish/after-1280x800-user-toolbar.png)
- `1440×900` 开发者版 `规格` 单行下拉与折叠 JSON 对话：[after-1440x900-dev-spec-and-chat.png](ui-polish/after-1440x900-dev-spec-and-chat.png)
- `1440×900` 开发者版 `执行` 单行运行下拉：[after-1440x900-dev-exec-select.png](ui-polish/after-1440x900-dev-exec-select.png)
- `1440×900` 深色模式 `交付`（单行下拉 + 深色引擎徽章 + 暗色对话卡片）：[after-1440x900-dark-delivery.png](ui-polish/after-1440x900-dark-delivery.png)

---

## 3. 实测验证矩阵（全部在最终代码变更后重跑）

| 验证类别 | 命令 | 结果 | 说明 |
|---|---|---|---|
| 非浏览器主套件（含 Vite 生产构建与 Studio 单测） | `cd code && npm test` | **1,775 PASS / 0 FAIL / 1 SKIP**（`3m25s`） | `test/*.test.mjs kernel/test/*.test.mjs`：**1,608 PASS / 0 FAIL / 1 SKIP**（外置 QA 归档未挂载）；`studio-prototype` 构建成功（`4.41s`）+ 单测 **167/167 PASS** |
| 领域隔离与零硬编码守卫 | `cd code && node --test kernel/test/domain-guard.test.mjs` | **6 PASS / 0 FAIL** | 含 `runtime/` 与 `export/` 零外部依赖校验 |
| 原始工程模板完整性 | `git diff --stat -- code/software_engineering_templates` | **0 字节改动** | 59 份原始模板完全未动 |
| Studio 浏览器回归套件 | `cd code/studio-prototype && npm run test:browser` + `delivery-record.browser.mjs` & `kernel-collaboration.browser.mjs` 复跑 | **55 PASS / 0 FAIL / 5 SKIP** | 全量首跑 53/55（暴露 `540px` 地板阻断 `480px` 窄栏用例及 1 次并行负载下 `ECONNRESET`）；恢复 `420px` 拖拽下限并重建 `dist` 后两文件复跑 4/4 PASS（5 项为外置真实归档环境可选跳过） |
| Kernel 浏览器回归套件 | `cd code && node --test --test-concurrency=1 kernel/test/*.browser.mjs` | **237 PASS / 1 FAIL / 0 SKIP**（`16m44s`） | 涵盖 `studio.browser.mjs`（9/9）、`g9-readback.browser.mjs`（14/14）、`p2-change-scope`（2/2）、`studio-entry`（3/3）、`upgrade`（2/2）等全部 237 项；唯一失败项为 `export.browser.mjs`（L4） |
| 隔离桌面 Chromium 人工巡检与复验 | 隔离 `:4318` 实例（临时副本，验毕已关闭并清理） | **全部目标项 PASS** | 覆及 `1440×900` 与 `1280×800`、亮/暗双主题、0 次 HTTP 4xx/5xx、0 次 console/pageerror |

---

## 4. 诚实边界与未执行项

1. **`export.browser.mjs`（L4）未通过的诚实原因**：停在 L3 演进的 `BUSINESS_REGRESSION / teacherPostsPending / step 2 / OUTCOME_EVIDENCE_MISSING`。对应冻结归档 `proposal/evidence/2026-12-21-K9/independent-2/raw/05.txt` 录于 2026-12-21（早于 `kernel-preservation.mjs` 与 `outcome-anchor` 机制），仅包含学生视角读回场景，不含教师视角读回场景。本轮未弱化 `kernel-preservation.mjs` 断言；如需让 L4 通过，需在外部真实模型条件下重新录制 L3/L4 归档或为该历史归档补齐独立验证依据。
2. **H8 隔离重放边界**：`tmp/goal-20261230/role-recovery-v5/studio-h8-fixed/` 已验证 `recovery: 25` 与角色投影修复生效，但该 6 次归档未包含结果锚点与插队查询读回，在 `memberPostAndRead / step 5` 诚实拦停。
3. **本轮未执行的阶段**：本轮全部验证基于本地单元测试、模拟/归档浏览器测试及隔离项目只读巡检，**未发起新的在线外部 DeepSeek API 模型调用，未运行 DeepSeek Coding Harness 正式工程交付，也未获得产品真人批准**。
