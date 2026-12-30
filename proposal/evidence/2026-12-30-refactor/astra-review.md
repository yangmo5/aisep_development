# 五批重构独立审阅 · 2026 年 12 月 30 日

审阅对象为 `refactor/aisep-20261230` 的 `47098fb8` 及[总回执](README.md)与五份分批回执。对照 [04 验收约定](../../docs/04-antigravity-implementation-plan.md)，建议保留该版本供联调。下一步按 [05 任务书](../../docs/05-live-studio-delivery.md) 验收，暂缓并入 `main`。本文保留原报告，另列证据差异。本次做了 Git 核对和静态审阅，未重跑产品、浏览器或模型。

## 可以确认的边界

- 五笔实现均有提交。依次为 [中栏 `3165c6c0`](batch1-receipt.md)、[建议 `074eb96e`](batch2-receipt.md)、[设计 `b7a5cd16`](batch3-receipt.md)、[演进 `19b43341`](batch4-receipt.md)、[交付 `47098fb8`](batch5-receipt.md)。核对时工作区干净。`git ls-remote --heads origin refs/heads/main refs/heads/refactor/aisep-20261230` 仅返回 `main` 的 `333438d6`，其中已包含 `156f7cc2`。
- [批 5](batch5-receipt.md)报告非浏览器 1,796 通过、1 跳过，生产构建成功。Studio 浏览器累计 60 通过、5 跳过。Kernel 浏览器首次 235/238，复跑两处恢复，旧 L4 一处未通过。[重构前最近回执](../2026-12-30-goal/ui-and-convergence-receipt.md)已经只剩这一处。早期出现过七项失败，不能将其中六项恢复全部归给这五笔提交。
- [总表第 4 行](README.md#L43)列了 7 分制与撤回。对应[计分用例](../../../code/studio-prototype/tests/batch3-design-scenarios.browser.mjs#L433)在输入里明示 11 分与净胜 2 分，自建合约，注入项目后验证 11 比 10、12 比 10、锁分与开新局。该入口未找到改为 7 分制和撤回的行为断言。新增实测单列，不能倒填到旧报告。
- 同一文件的[货架](../../../code/studio-prototype/tests/batch3-design-scenarios.browser.mjs#L645)使用手写界面。[剧场道具](../../../code/studio-prototype/tests/section6-cross-domain.browser.mjs#L166)提前构造规格。[采购](../../../code/kernel/test/evolution-scope.test.mjs#L577)验证 SQLite 上的前后合约。保留这些执行回归。新版真实模型的 8 题、14 起始会话仍未完成，旧单允许登记但不重复入账与直接拒绝登记需要分开验证。
- [批 3 的视觉自评](batch3-receipt.md)记载头像仍显示色名、计分标题重复、历史占比过大、预约空档难扫读。没有把该自评算作本轮真实模型生成界面的独立目视验收。

## 要用反例确认的风险

下列代码位置指向审阅时的版本，尚未据此断言发生过用户事故。

| 用户可能看见什么 | 需要复验的代码及判据 |
| --- | --- |
| 拒绝本人改名后，换一个说法又允许改名 | [生成合并](../../../code/kernel/gen/contract-helpers.mjs#L333)与[历史投影](../../../code/server/core/kernel-defaults.mjs#L70)比对标题、说明和有序引用。[模型输出](../../../code/kernel/gen/product-review.mjs#L146)也能携带来源与状态。用措辞变化、引用换序、伪称已同意、真正改口及同名不同范围做对照。 |
| 用户只取消一项，其他功能也被改掉 | [授权集合](../../../code/server/core/kernel-trial.mjs#L1779)来自排除建议时的引用。[保持检查](../../../code/server/core/kernel-preservation.mjs#L923)在整条场景无法回放且某一步引用授权移除项时有整条跳过路径。对照应同时覆盖同一条历史里的独立步骤和有依赖的后续读回。 |
| 已否决的能力仍可进入包 | [候选警告](../../../code/server/core/kernel-trial.mjs#L2167)、[审阅提交](../../../code/shared/studio/kernel-export.js#L405)与[服务端确认](../../../code/server/core/kernel-delivery-evidence.mjs#L125)需要贯通。同一共享查询仍在与被否决的命令仍可执行是两种情况。按行为和作用域判断，别仅按剩余引用拦截。 |
| 生成中只见进度，完成后才看到理解 | [请求轮询](../../../code/studio-prototype/src/useKernelProject.js#L75)、[完成快照](../../../code/server/core/kernel-trial.mjs#L1680)与[现有用例](../../../code/studio-prototype/tests/project-understanding-u5.browser.mjs#L394)尚不足以证明最后响应回来之前已展示有依据的业务结论。分别打点。 |
| 开发者看到追踪标题，找不到对应交付 | [工作台调用](../../../code/studio-prototype/src/KernelWorkspace.jsx#L917)未给[追踪函数](../../../code/studio-prototype/src/kernel-developer-evidence.mjs#L121)传真实 runs 和 releases，函数内对包的匹配主要按业务版号。用同业务版的两个页面修订实测。 |
| 点开旧应用，误以为新需求未生效 | [工作台](../../../code/studio-prototype/src/KernelWorkspace.jsx#L737)取首个运行项，[导航](../../../code/studio-prototype/src/KernelNavigation.jsx#L64)也允许退回任一运行地址。服务端已有[按包返回的运行记录](../../../code/server/core/release-manager.mjs#L83)。在旧包保持运行时，试当前版未生成、已生成未启动、两个包同时运行、刷新四种情况。 |

## 复核约定

[旧 L4 测试](../../../code/kernel/test/export.browser.mjs)在较早的演进阶段因教师视角缺结果证据中止。现有材料不能推断是导出包失败。保留旧录制与失败原因，另开新录制验证教师读回、空库、四账号、重启和恢复。核心问题、独立验收期望与当次模型看到的资料分别保存，保留失败与重试，不用自动回放代替用户批准。
