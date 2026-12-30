# G6 · 原生页面可见身份与只读刷新回执

多人共享工作区，未提交。本轮没有实发留言板、重跑 L2 或调用模型。下述截图与 Chrome 操作均使用隔离的合成项目和身份，不能当作真人批准。共享文件的完整 Git 差异包含并行工作。

## 结果

- 试用服务、Kernel HTTP 和独立导出应用的 `caps` 在原有命令与查询之外返回由服务端会话确定的当前角色；客户端提供角色不会改变服务端身份或授权。无角色数组的旧宿主仍可运行，受限节点关闭，未受限节点保持原能力。`kernel-trial.mjs` 只改角色与能力相关部分。
- 原生页面逐层检查页面和节点的 `visibleTo`，再提升弹窗及行表单；同能力的不同角色、多角色、受限祖先、共享入口和无权身份均有对照。隐藏一个入口不扩大授权，也不移除同一操作的其他授权入口。角色变化会关闭旧角色弹层并清除旧身份的页面草稿和查询。
- 同窗口标签页重新获得焦点时只刷新能力和查询，保留当前输入与光标；能力失效则禁止提交。未增加轮询或自动写入。跨独立浏览器上下文的失败见 [记录](focus-cross-context.txt) 和 [事件](focus-cross-context-events.json)：内嵌页在该次测试中没有再次收到焦点事件，不应声称跨窗口自动同步或实时推送。同角色不同账号在正式导出应用的其他标签页切换会话后，原页面草稿隔离尚未验证。
- 修正 `expectation.mjs` 唯一的旧 trim 断言，并检查拼装后的提示及非空规则的启用、拒绝和有效前后空格保留。隔离 UI 检查器中两处及目标切换检查器中一处模拟能力响应补上模拟身份角色，避免正确的受限节点被错误判为不可见。

涉及 `code/server/core/kernel-trial.mjs`、`code/kernel/http.mjs`、`code/kernel/export/server.mjs`、`code/kernel/render/native-runtime.js`、`code/kernel/ui-check.mjs`、`code/kernel/ui-target-switch.mjs`、`code/kernel/gen/expectation.mjs`；专用测试为 `g6-visibility.browser.mjs`、`g6-studio-visibility.browser.mjs`、`g6-focus-refresh.browser.mjs`、`g6-trim-prompt.test.mjs`。旧档和真实项目未修改。

## 验证

工作区根目录执行，系统 Chrome、隔离数据目录：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/g6-focus-refresh.browser.mjs code/kernel/test/g6-visibility.browser.mjs code/kernel/test/g6-studio-visibility.browser.mjs code/kernel/test/g6-trim-prompt.test.mjs code/kernel/test/g5-native-guard.browser.mjs
git diff --check -- code/server/core/kernel-trial.mjs code/kernel/http.mjs code/kernel/export/server.mjs code/kernel/render/native-runtime.js code/kernel/ui-check.mjs code/kernel/ui-target-switch.mjs code/kernel/gen/expectation.mjs
```

最后兼容补丁后的浏览器与提示检查 [17/17](g6-final-after-compat.txt)，含无 `roles` 数组、伪造角色、原型和独立导出账户；`git diff --check` 通过，仅提示 `expectation.mjs` 的换行符转换。此前内核定向回归 [52/52](regression-core.txt)、原生浏览器回归 [24/24](regression-browser.txt) 发生在最后兼容补丁之前。扩展检查 [35 通过、10 失败](regression-probes.txt)，失败来自工作区缺失 2026-12-23 归档夹具，含父测试计数；未补造旧档。早期失败、重试和截图均保留在本目录。未跑全量测试。

修复前文件级反例及 UI 检查器的受限页面误报保留在本目录 `red-*`、`probe-*` 和 `g6-final-attempt.txt`；成功结果不能抹去这些观察。当前访客规则与账户入口尚未贯通；本轮没有扩大访客发布授权。

最后兼容检查时 SHA-256：`http.mjs` AFD3CFFF577CBCEB2CA646986743E2655FD4F2B5C4C8B57C99A5B1EC8A4611CA；`export/server.mjs` 184A2831410141D097533CE427F62A81470A1E47B299674EFA10221018A9F4E5；`native-runtime.js` 08BDAE4D487073389A08F5B749E627E8798EE769546FA217AC93C93EBAC80820；共享文件可继续被并行工作修改，哈希仅固定本次检查时状态。

首次中断后留下本轮新建的 `tmp/goal-20261230/visibility/case-35S5Wy` 和 `case-mXgqTl`。核对路径后尝试清理时自动审批拒绝，工具仅返回 `blocked by policy`，未提供更详细原因；未绕过拒绝。
