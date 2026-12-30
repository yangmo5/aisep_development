# Batch 1 验收回执：中栏按轮项目理解与最近对话抽屉

- 分支：`refactor/aisep-20261230`（基线提交 `333438d682fec656fa9dc2fde7c1d1222ab978f9`）
- 对应方案：[04-antigravity-implementation-plan.md §5 第 1 批](../../../proposal/docs/04-antigravity-implementation-plan.md)
- 日期：2026-12-30

## 实现范围

1. **服务端按轮快照**（[kernel-trial.mjs](../../../code/server/core/kernel-trial.mjs)）：每轮提交后在 `turn.understanding` 持久化轻量不可变快照（`requestId`、`baseVersion`、`version`、`phase`、`topic`、`summary`、`facts`、`openQuestions`、`proposedChanges`、`hasSpec`、`specRevision`、`specRequest`、`recordedAt`），不重复拷贝整份契约，兼容无该字段的历史归档。
2. **统一每轮理解解析**（[project-understanding-model.mjs](../../../code/studio-prototype/src/project-understanding-model.mjs)）：新增 `resolveTurnUnderstandingEntries` 并扩展 `buildProjectUnderstanding`，支持首轮澄清（无规格、`hasSpec: false`）、同一业务版本下多条不同讨论/修改轮次互相独立、全对话仅唯一一个 `understanding-pill-current`，并移除重复末尾补位入口；缺失记录的历史轮次如实标示 `missingEvidence` 而不补造事实。
3. **中栏阅读区与最近对话抽屉**（[KernelWorkspace.jsx](../../../code/studio-prototype/src/KernelWorkspace.jsx)、[KernelConversation.jsx](../../../code/studio-prototype/src/KernelConversation.jsx)、[KernelProjectUnderstanding.jsx](../../../code/studio-prototype/src/KernelProjectUnderstanding.jsx)、[KernelUnderstandingPill.jsx](../../../code/studio-prototype/src/KernelUnderstandingPill.jsx)、[KernelNavigation.jsx](../../../code/studio-prototype/src/KernelNavigation.jsx)、[project-understanding.css](../../../code/studio-prototype/src/project-understanding.css)、[conversation.css](../../../code/studio-prototype/src/conversation.css)）：
   - 取消全工作区遮罩与 `.chat-panel` / `.stage` 的 `inert` 属性；项目理解严格内嵌在中栏消息区，右侧试用原型保持原宽、同一 iframe 实例并可持续操作。
   - 共享底部唯一常驻输入框（`composers === 1`），上方提供可点击、可键盘调节、可鼠标上下拖动的「最近对话」抽屉与「有新回复」提示。
   - 打开最新理解期间发送新消息就地更新且不打断原型；两段 `Escape`（先收起最近对话并回焦把手，再返回完整对话并恢复焦点与滚动位置）。
   - 修复实测暴露的 `questionState` 在 `stored === null` 且旧题卡缺 `requestId` 时的空值解引用缺陷（[kernel-resume.mjs](../../../code/studio-prototype/src/kernel-resume.mjs)），并修正深色模式输入框正文对比度。

## 实测记录

| 套件 | 类型 | 命令（在 `code/` 执行） | 结果 |
| --- | --- | --- | --- |
| 理解模型与按轮解析 | 单元测试 | `node --test studio-prototype/tests/project-understanding-model.test.mjs studio-prototype/tests/project-understanding-u5.test.mjs` | 19/19 PASS |
| 领域隔离守卫 | 单元测试 | `node --test kernel/test/domain-guard.test.mjs` | 6/6 PASS |
| 浏览器全套（含中栏几何 `checkReading`、预规格澄清、同 V2 多轮、实时就地更新、抽屉拖动、两段 Escape、刷新与切项目、原型同时写入、中断、引用、U4、明暗双尺寸） | 隔离 HTTP + 真实 Chrome | `node --test --test-concurrency=1 studio-prototype/tests/project-understanding-u5.browser.mjs studio-prototype/tests/project-understanding.browser.mjs studio-prototype/tests/conversation-interrupt.browser.mjs studio-prototype/tests/conversation-reference.browser.mjs studio-prototype/tests/defaults-u4.browser.mjs studio-prototype/tests/batch2-visuals.browser.mjs` | 9/9 PASS（1 项需环境变量 `AISEP_UNDERSTANDING_QA_PROJECT` 的外部归档测试按约定 SKIP） |

- 桌面双尺寸截图核对（1440×900 与 1280×800，浅色中文与深色英文）：确认项目理解严格留在中栏、右侧原型完整可见无遮挡、无横向溢出、无文字裁切；已修复核对中发现的深色模式输入框文字对比度问题。
- 说明：上述浏览器用例使用隔离临时 SQLite 与模拟/零模型客户端；真实 DeepSeek 端到端链路留待第 2–5 批完成后综合核验。

## 阶段复盘与下一步调整

- **用户仍办不成的事**：当前项目理解和预览虽能在中栏与原型并存，但 AI 主动补全的暂定业务能力（如个人资料中的头像与改名）仍按粗粒度打包且缺乏“接受一半 / 拒绝一半”的真实命令撤销验证，且交付审阅尚未支持“全部保留”或逐项调整并绑定版本与建议摘要。
- **根因层**：决策状态、实现证据与工作版阶段在 `kernel-defaults.mjs`、`product-review.mjs`、`kernel-trial.mjs` 和 `kernel-export.js` 之间尚未完全解耦。
- **下一步**：按方案进入第 2 批，先在 `default-projection-u4.test.mjs` 与 `confirmation-u3-h3-boundary.test.mjs` 建立接受一半、旧确认过期、拒绝防复活、样式改动不转正、缺失来源保留不确定等反例，再打通需求、试用、纠正与交付审阅。
