# Batch 2 验收回执：细粒度暂定决策贯通需求、试用、纠正与交付审阅

- 分支：`refactor/aisep-20261230`（接 Batch 1 提交 `3165c6c0`）
- 对应方案：[04-antigravity-implementation-plan.md §5 第 2 批](../../../proposal/docs/04-antigravity-implementation-plan.md)
- 日期：2026-12-30

## 实现范围

1. **宿主认证与业务资料解耦**（[platform-invariants.mjs](../../../code/kernel/gen/platform-invariants.mjs)、[prompts.mjs](../../../code/kernel/gen/prompts.mjs)）：明确宿主负责登录、会话与角色指派，不压制业务层按稳定主体键关联的个人资料、头像与作者署名设计（遵守匿名与名录边界）。
2. **细粒度可逆建议与防截断/防复活**（[product-review.mjs](../../../code/kernel/gen/product-review.mjs)、[contract-helpers.mjs](../../../code/kernel/gen/contract-helpers.mjs)、[pipeline.mjs](../../../code/kernel/gen/pipeline.mjs)）：
   - `defaultId` 支持带作用域的点分标识（如 `profile.avatar`、`profile.selfRename`），`normalizeAiDefaults` 默认上限由 2 提升至 12，不再静默截掉已进入原型的第 3 项业务默认。
   - `mergeAiDefaults` 与 `projectAiDefaults` 阻止已明确拒绝的相同建议在后续检索中无授权复活；仅保留明确 `origin === 'user'` 且 `decisionStatus === 'accepted'` 的显式重启用，同时保留同 ID 不同内容的改口历史。
3. **三态分离与契约级撤销核查**（[kernel-defaults.mjs](../../../code/server/core/kernel-defaults.mjs)、[kernel-trial.mjs](../../../code/server/core/kernel-trial.mjs)、[kernel-preservation.mjs](../../../code/server/core/kernel-preservation.mjs)）：
   - `projectAiDefaults` 独立产出 `decisionStatus`（`provisional | accepted | rejected | superseded`）与 `implementationEvidence`（`declared_in_contract | removed_from_contract | still_present_after_revoke | unlinked | unknown`），与 `applicability` / `verification` 及工作版阶段严格分离；纯外观预览不会把暂定项升级为已接受。
   - 修复实测暴露的深层缺陷：`preserveBusiness` 原先对 `revokeDefault` 明确授权移除的暂定命令一律报错 `BUSINESS_REGRESSION (RULE_REMOVED)`，导致用户实际上无法移除已拒绝的暂定命令。现通过 `authorizedRemovals` 仅放行本次经服务端校验的暂定项关联规则，其余规则与反例仍严格保持 fail-closed。
   - 撤销预览生成后如关联规则仍在契约中，向用户明确提示未确认完全撤销（`revocationWarning`），不伪报完成。
4. **交付审阅「全部保留 + 逐项排除」**（[kernel-export.js](../../../code/shared/studio/kernel-export.js)、[kernel-export.css](../../../code/shared/studio/kernel-export.css)、[kernel-delivery-evidence.mjs](../../../code/server/core/kernel-delivery-evidence.mjs)、[KernelWorkspace.jsx](../../../code/studio-prototype/src/KernelWorkspace.jsx)、[KernelProjectUnderstanding.jsx](../../../code/studio-prototype/src/KernelProjectUnderstanding.jsx)）：
   - 保持原有审阅入口与默认未勾选确认框（「全部保留以上暂定事项」），不增加重复确认步骤；为每个有效可逆暂定项提供「排除此项」，点击后经由真实 `revokeDefault` 变更预览、影响检查与采用再回到新工作版审阅。
   - `defaultsReviewAccepted` 显式拒绝任何携带非空 `excludedIds` 的导出请求（返回 409），防止生成“看似已排除但后台命令仍可调用”的应用。

## 实测记录

| 套件 | 类型 | 命令（在 `code/` 执行） | 结果 |
| --- | --- | --- | --- |
| 暂定投影、平台不变量、领域守卫与审阅边界 | 单元测试 | `node --test kernel/test/default-projection-u4.test.mjs kernel/test/g5-platform-guidance.test.mjs kernel/test/domain-guard.test.mjs studio-prototype/tests/confirmation-u3-h3-boundary.test.mjs` | 18/18 PASS |
| U4 暂定证据 + 同名同学隔离/改头像/未发草稿/排除改名重载复验 + U3 确认与本机交付 | 隔离 HTTP + 真实 SQLite Kernel + 真实 Chrome | `node --test --test-concurrency=1 studio-prototype/tests/defaults-u4.browser.mjs studio-prototype/tests/confirmation-u3.browser.mjs` | 3/3 PASS |

- 同名同学端到端实测结论：`student-1` 与 `student-2` 均设为「林夏」，甲改头像后旧留言实时更新署名头像，乙原头像、未发草稿与仅本人删除边界（删甲留言返回 `GUARD` 无写入）不受影响；在交付审阅点击排除 `profile.selfRename` 并采用 V2 后，`renameSelf` 在 Kernel 中不可调用（`status !== 'ok'`），`updateAvatar` 仍正常可用，页面刷新后状态与隔离全部保持。

## 阶段复盘与下一步调整

- **用户仍办不成的事**：当前 UI/布局参考检索仍带历史 `lockShell` 强制锁定倾向（未明确要求风格/布局时按角色或模块数量锁死壳层），且缺少通用软件知识（身份资料、作者展示、检索筛选、录入反馈、历史状态、导入预览）的独立新版实践条目。
- **根因层**：`ui-pattern-library.mjs`、`guidance-pack.mjs`、`guidance-prompt.mjs`、`presentation-gen.mjs` 与实践库 `practices/manifest.json`。
- **下一步**：进入第 3 批，先在 `ui-guidance.test.mjs` 与 `native-presentation-pipeline.test.mjs` 建立三组对照测试（同结构不同任务选不同布局、同任务增角色不无故换风、显式/已采用布局受保护），再解除无依据 `lockShell` 并发布新版实践条目（保留全部历史版本）。
