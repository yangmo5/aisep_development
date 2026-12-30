# P4 · 自由原型首击、窗口与隔离交付回执

2026-12-30。使用 P3 真实模型生成的折叠标记工作版 `p_20261229_ac3730` 的隔离副本；没有新发模型请求、调用外部 Harness、部署或取得真人批准。测试中的身份、点击和生成确认均为自动化模拟。P3 的原始项目数据库在交付链测试前后的 SHA-256 均为 `78e08ebff8a0a12fae5a1efd88bc109823ba38813909278ac499dc002c78482e`。

## 改动与首击

自由页首次加载及切换身份时，宿主以不透明遮罩等待页面初始能力、查询读取完成和绘制，再允许操作；加载期间拒绝命令。改前实际页面的首次可信点击 [10/12 成功](before-first-click.json)，两次命中外层 iframe、未发命令。最终补丁在 1440×900 和 1280×800 各试 8 次，[16/16 首击进入页面](interaction-final-first-click.json)；先前补丁另有 [48/48](after-cover-first-click.json)，不是同一批实验。等待 500 毫秒是基于本机样本的经验缓解，不能保证所有系统与 Chrome 版本。

保存的合成反例在没有用户交互时延迟自动写入：改前 [0→1](delayed-counterexample-before-guard.json)，当前宿主收到真实交互信号前拒绝命令，复测 [0→0、请求数 0](delayed-studio-guarded-result.json)。这只是尽力防护：页面脚本可以伪造消息，一次交互后的延迟写入以及独立正式应用不受此保护，不能作为授权或安全边界。初始数据来源检查也仅抽查有标记的可比较字段，未标记摘要及任意 JavaScript 的来源不保证。

## 窗口、身份与生成

保留原有“展开工作区”，它仍在当前 Studio 页面；在已有“更多试用操作”中接入真正的新窗口。窗口打开时继承当前项目和身份，窗口自己的界面状态和草稿独立，试用数据仍共享。跨窗口工作版或预览变化可能需要刷新，自动同步未验证。

[最终交付链](delivery-interaction-guard.json)在真实 P3 工作版副本中，检查了原型成功、拒绝及读回、刷新、另一身份不可见、新窗口继承身份和共享记录；经过 Studio 的生成审阅及**模拟确认**，保留 `runAcceptance:true` 来源检查。一次本机预置检查包含 5 个可追溯预期、43 步，独立性为 `unknown`。生成的独立应用从空正式库开始，模拟账号验证拒绝、保存 `3→9`、刷新和另一身份不可见。生成审阅和正式应用截图分别为 [审阅](delivery-interaction-guard-review.png)、[独立应用](delivery-interaction-guard-formal.png)。这些不代表真人确认或独立第三方验收。

## 验证与遗留

- [定向 Kernel 测试](targeted.log) 37/37；[最终 Studio/确认及首读测试](final-p4-regression.log) 3/3；最终 Studio 构建和本轮文件 `git diff --check` 通过。未跑全量 npm。
- 旧工作区回归的两项因寻找已移入设置的开发者入口超时，见 [workspace-regression.log](workspace-regression.log)。R5 的点选浏览器回归曾等待 `record-reference` 超时，随后两次单项通过，仍属不稳定，见 [失败](reference-regression.log)、[复跑](reference-rerun.log) 和 [再复跑](reference-retry2.log)；需由引用链负责人继续定位。
- P3 原生对照是此前的合成模型回放，本轮没有重新完整验证原生路径。真正离线 HTML 导出及跨系统首击稳定性未测。

本轮涉及 `code/shared/studio/kernel-trial.js`、`kernel-trial.css`、`kernel-drafts.js`，Studio 的 `TrialToolbar.jsx`、`KernelWorkspace.jsx`、`App.jsx` 和 `tests/frame-readiness-p4.browser.mjs`；共享文件中还包含并行工作，不把整个 Git 差异归为 P4。无提交、推送或原项目写入。
