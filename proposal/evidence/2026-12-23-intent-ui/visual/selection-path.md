# 选择元素离线核验

## 结论

冰箱 C′ 的 `claimFood` 按钮没有 `data-aisep-command`，但在真实 React 工作台中仍能引用正确的同名单件。选择逻辑按可见记录容器上的 `data-aisep-entity` 与 `data-aisep-id` 定位。它不要求被点击的按钮带命令标记，也不会把选择点击转成业务命令。

在隔离 React 工作台中放入两条名称相同的食品后，点击第 2 条卡片的认领按钮得到 `食品 #2 · 同名食品`。浏览器发出了 `select`，没有发出 `command`，第 2 条仍保持“未被认领”。随后由隔离库中的 `resident-2` 认领第 2 条，原引用提交返回 `STALE_REFERENCE`。工作台显示“引用已变动，请在原型中重新选择”，保留对话草稿并清除旧引用。重新点选第 1 条后得到 `食品 #1 · 同名食品`。

本轮 React 回放 1/1 通过，页面错误 0，真实模型调用 0。已有选择定向浏览器测试也通过 1/1，覆盖键盘和鼠标选择、行操作不执行及查询条件不泄漏。[离线 React 证据](selection-path-replay/selection-path-evidence.json) · [第 2 条被引用](selection-path-replay/01-selected-same-name-row-2.png) · [失效后提示](selection-path-replay/02-stale-reference-requires-reselection.png) · [重新选择第 1 条](selection-path-replay/03-reselected-same-name-row-1.png) · [复现脚本](selection-path-replay.mjs) · [现有定向测试](../../../../code/kernel/test/studio.browser.mjs)

## 证据链

1. 真实 React 工作台由 [KernelWorkspace.jsx](../../../../code/studio-prototype/src/KernelWorkspace.jsx) 挂载同一份 Kernel 试用桥接。`kernel-trial.js` 收到 `aisep:picked` 后调用 `select`，再把服务端返回的绑定和引用摘要交给 React 状态。
2. [aisep-client.js](../../../../code/kernel/client/aisep-client.js) 在窗口捕获阶段处理选择。它先 `preventDefault` 和 `stopImmediatePropagation`，再从点击目标向上查找 `[data-aisep-entity][data-aisep-id]`，因此生成页面自己的 `claimFood` 点击监听器没有执行。
3. [kernel-trial.mjs](../../../../code/agent-v1/server/core/kernel-trial.mjs) 以当前身份重新读取记录，并把角色、实体、记录编号、记录修订、工作版和重置标识放入 binding。提交时重新计算 binding，记录发生变化就返回 `STALE_REFERENCE`。
4. [KernelConversation.jsx](../../../../code/studio-prototype/src/KernelConversation.jsx) 将 `STALE_REFERENCE` 映射为重新选择提示，并在请求结束后清除旧引用。输入草稿仍由工作台保存。

## C′ 反例与自动检查边界

原始 C′ 页面在 [food/C/ui/index.html](live-second-tmsabS/food/C/ui/index.html) 的记录卡片上有 `data-aisep-entity="Food"` 和 `data-aisep-id`，认领按钮没有 `data-aisep-command`。其普通页面处理器仍按 `row._id` 调用 `aisep.command('claimFood', {id: rowId})`。[second-read.md](second-read.md) 已记录普通认领、页面回读和内核拒绝均可运行。

[ui-check.mjs](../../../../code/kernel/ui-check.mjs) 的命令记录和命令区检查以 `data-aisep-command` 为主要协议证据。C′ 返回 `commands: []`，表示自动检查没有确认一个带标记的命令区。这个结果不能推出宿主选择失败，也不能推出按钮点击没有业务处理。它暴露的是生成页面的协议标记缺口，实际选择路径由宿主桥接的记录标识独立完成。

## 21 页归档盘点

[host-css-production-TKOtez/summary.json](host-css-production-TKOtez/summary.json) 的 `comparisons` 记录了本次 21 页清单。已归档页面为 `studio-frame`、`studio-advice`、`studio-practice`、`studio-shipment`、`studio-expense`、`studio-lab`、`studio-tools`，`round2-food-A`、`round2-food-C`，`round2-score-A/B/C`，`round2-board-A/B/C`，`round2-frame-A/B/C`，以及 `round1-food-C`、`round1-score-C`、`round1-board-C`。摘要明确登记但未伪造的缺页名是 `studio-points`、`round2-food-B` 和 `round1-food-B`。

这 21 页的 CSS 回归保持原始 HTML 摘要一致，选择核验只对冰箱 C′ 进行真实 React 工作台交互。没有把 CSS 回归结果扩写成选择功能证据，也没有触碰原始 HTML、原始回执、4383、4385 或付费服务。

## 实际用户障碍与最小建议

缺少 `data-aisep-command` 没有造成本轮发现的选择或写入障碍。真实的可感知问题是两张同名卡片只显示相同的业务字段，当前选择模式的代码只给记录加可聚焦属性，没有为当前悬停或键盘所在记录设置独立的临时视觉提示。用户可以按卡片位置正确选择，引用摘要会显示 `#1` 或 `#2`，但在点击前难以确认语义上的具体一件。

建议的最小范围是通用选择反馈。选择模式在 `aisep-client.js` 中只维护当前悬停或焦点记录的临时属性，基础样式对该记录显示可见轮廓和焦点状态。命令标记继续作为自动检查诊断，不作为整页选择的前置条件。这个建议不读取食品、留言或其他领域字段，也不修改业务内核。

## 已接入生产的条件去重限制

[next-results.md](next-results.md) 已追加记录，说明 `generateUi` 在完整有效 `design` 与非空 `contract.sources` 同时存在时条件化省略重复 `brief`，缺设计、无效设计、仅有 `direction` 或缺来源时仍保留兜底。该接入减少了重复输入，尚未证明能单独消除高复杂度页面截断。它与本次选择路径核验相互独立。

## 可复验命令

```powershell
node proposal/evidence/2026-12-23-intent-ui/visual/selection-path-replay.mjs
cd code
node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern="actual filtered read can be quoted" kernel/test/studio.browser.mjs
```

两条命令均只使用隔离数据或测试夹具。本轮没有运行 Studio 综合套件、Linnaeus 全套回归或真实模型。

