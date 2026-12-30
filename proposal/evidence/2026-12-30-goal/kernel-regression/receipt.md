# G8 · Kernel 浏览器独立回归

## 结果与仍需处理

已执行 Kernel 浏览器清单的基线和针对失败的复验；目前**不能宣称整套通过**。原基线第一组为 183 项、165 通过、18 失败、0 跳过（父子测试会分别计数），见 [原始日志](baseline-scoped-1.log)。两份混合文件的 Kernel 项另行运行；其中界面比较首次有 3 项失败，保留于[原始日志](mixed-01-ui-layout-comparison.log)。归档路径及过时断言更新后，首击 7/7、布局比较 6/6、P2 Kernel 检查 1/1；尚有下面三个明确的跨组阻塞，L4 完整导出链未能验到末尾。

1. **P：自由页布尔值溯源误拒绝。** 原始评分归档以 `finished` 的真、假分别显示有业务含义的状态文本；`gen/free-ui-guard.mjs` 的布尔展示检查只认可有限的通用布尔文字，返回 `UI_RECORD_VALUE`，使原有单次纠正路径的两项子测试和父测试失败。见[归档复验](rerun-archive-1.log)和[单独诊断](diagnose-entry.log)。请同时验证有依据的真/假状态呈现及虚构值反例；此处没有修改 P 的守卫或放宽结果。
2. **R：普通 HTTP 来源的选择操作不能返回。** 在 `http://selection.test`，非安全上下文的 `crypto.randomUUID` 未定义，当前共享客户端生成选择令牌时报错；同一页面的 `http://127.0.0.1` 能返回同一条选择和令牌。见[两来源实测](selection-origin-probe.json)与 `tmp/goal-20261230/kernel-regression/probe-selection.mjs`。这可能影响内网普通 HTTP；旧测试的消息结构也应更新为核验实际令牌、选中记录及无写入，同时保留失效选择保护。
3. **U / Studio 入口：L4 导出前置准备失效。** `export.browser.mjs` 的归档工作台准备仍等待旧静态页面的 `studio-start-input`，当前 React Studio 已更换入口，导致 L4 在生成导出前超时；证据见[诊断日志](diagnose-other.log)，不能把其他导出用例的通过当作 L4 通过。另 `trial-actor-aliases.browser.mjs` 是 Studio 桥测试，旧测试通过脚本直接发命令而新桥要求可见页面与真实交互；它误列入初始清单，交 U 按真实交互复验，并保留无交互不能写的保护。`studio-entry.browser.mjs` 和布局比较中的 Studio 子测试还有目录 URL 尾斜线问题，亦交 U。

## 本轮实际修改与复验

- 仅调整 `code/kernel/test/` 下 `ui-entry.browser.mjs`、`ui-first-action.browser.mjs`、`ui-layout-comparison.browser.mjs`、`parent-identity.browser.mjs`、`upgrade.browser.mjs`：修正归档目录 URL 的末尾 `/`。原始 5 类场景的 10 个合成契约和页面均在原目录，且逐字节匹配当前 HEAD，哈希及来源见[归档来源](archive-provenance.json)。未改写历史材料、未构造替代答案，也未新增或修改与 U 共用的夹具。
- 旧 practice 页面现通过既有 sandbox submit 桥工作。Chrome 对点击和 Enter 各验证一次写入并读回两条真实记录；无处理器反例不得判为可操作，另一归档的 `UI_ENTRY_UNBOUND` 守卫及异步提交不确定性的保护仍保留。[首次尝试](rerun-first-action.log)因测试清理顺序导致失败并停止了本轮测试进程；修正后[最终复验](rerun-first-action-3.log) 7/7，0 跳过。
- 自由页溯源新增的浏览器检查改变了总 Chrome 启动和页面数量。布局测试改为按页面用途分别核对，并继续限制实际布局检查次数及未知页面；[复验](mixed-work-ui-layout-comparison.log) 6/6。P2 Kernel 项[复验](mixed-work-p2-change-scope.log) 1/1。
- 补齐归档路径后的[52 项复验](rerun-archive-1.log)为 47 通过、5 失败、0 跳过；5 中包括上述评分父子三项及两个后来已更新并通过的首击旧断言。`upgrade.browser.mjs` 的 L5 200 行、HTTP 和 Chrome 检查通过，不能替代失败的 L4。身份父子定位测试 3/3。G6 焦点刷新首次失败是隔离副本缺少证据输出目录，补目录后该测试通过；保留原失败及[诊断](diagnose-browser.log)。
- `git diff --check` 对上述五个文件通过。尚未对当前并行变化后的全工作区重跑整套，也未运行非浏览器全量测试。

## 环境、范围和可重复性

- HEAD `50e1bd268aafc73d7be2431ec47246a26f5fe177`；Node.js `v24.15.0`、Chrome `159.0.8154.113`、Playwright `1.65.1`。三份隔离源码与公开合成输入的逐文件 SHA-256 分别见[首轮](snapshot-manifest.json)、[第二份](snapshot-02-manifest.json)和[第三份](snapshot-03-manifest.json)。依赖是只读使用的本机共享 junction，不是独立依赖副本；首份复制期间三个其他组的非浏览器测试发生并发变化，故不是全工作区原子快照。
- [初始清单](test-inventory.json)有 31 个文件，复核后其中 `trial-actor-aliases.browser.mjs` 为 Studio 专用桥；[修正清单](test-inventory-03.json)为 30 个含 Kernel 检查的文件。两个混合文件分别精确排除一项 Studio 子测试，不把排除项算作 Kernel 通过。初次未限定混合范围的运行主动停止，保留[不完整日志](baseline.log)；曾错误使用名称过滤使一项 Studio 测试被执行并因旧入口找不到 `esbuild`，[误执行日志](rerun-archive-2.log)保留，之后改为精确的 `--test-skip-pattern`。
- 使用隔离副本、合成数据和动态端口；进程只继承系统和 Chrome 路径所需变量，不继承模型密钥；未读取、复制或打印私有配置，未调用模型。归档、模拟及测试均不代表真人批准；未动旧项目和原始证据。
- 运行器在 `tmp/goal-20261230/kernel-regression/`。例如 `node run-one.mjs work ui-first-action rerun-first-action-3` 和 `node run-mixed.mjs work`；完整基线使用 `node run-baseline.mjs`，公开合成快照通过 `python create-snapshot.py` 创建。日志保存了实际命令结果和失败，不以修复后的结果覆盖。