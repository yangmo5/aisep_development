# 2026-12-23 AISEP 工作台与内核回归

本轮已修复纯外观采用后刷新丢失基版草稿的问题，也定位并复验了保存点击未送达引起的读回超时。上轮后端 Chrome 整批仍保留原来的 2 项失败，时间轴已在原条件下定向通过。原六案业务断言 36/36，原脚本的提示逐字比较仍有一行差异。各批使用固定回复、夹具和测试替身，外部模型调用 0。

## 草稿与保存读回定向修复 `ecd84622f392`

三批定向的源码 SHA-256 均为 `ecd84622f392186b520d1b6531859a02d96846fa632e01a9a6b2de778f401d93`。活树收尾校验一致，执行副本的 3,429 个输入条目回读无差异。沿用 `E:\ar-nboEJO\w` 的隔离源码副本，每批分设规范短路径临时目录和 Chrome 配置。隔离副本没有 `.env`，既有监听实例只做端口盘点。工作区与暂存区的 `git diff --check` 退出 0，无本批残留进程。会话核验为 `gpt-6.2-sol`、Max。 [输入清单](draft-fix-code/source-before.json) · [阶段差异与环境核对](draft-fix-close.json)

- **基版草稿。** 原浏览器文件在 `e9af8b9e2dd5` 得到 8/9，唯一失败是采用外观并刷新后未恢复「暂存」。新增服务断言在 `27cb8e0421ef` 得到 1/2，失败点为同一 V1 的采用前后草稿范围发生变化。服务现于首次有实际变化的纯外观采用前记录已签发给该业务版的草稿范围基准，采用和服务重启后仍能核对原提交回执。预览仍按副本编号隔离，身份、项目、结构发生变化及重置分别有反例。 [浏览器首败](draft-save-baseline/80-targeted.stdout.log#L8) · [服务断言首败](draft-scope-red/80-targeted.stdout.log) · [服务实现](../../../../code/agent-v1/server/core/kernel-trial.mjs#L168)
- **保存读回。** 在 `79b479dd685e` 上用原浏览器文件再次复现 6.5 秒超时。退出选择模式的消息先到达原型，之后的按下、抬起和点击却都由父页面的 `iframe` 元素收到，原型未发出 `post`。Chrome 用例复用已有的指针命中等待，保留一次真实点击和原可见记录断言，另核对提交成功、原型主动发出的 `feed` 查询以及返回的同一条记录。修复后追踪记录了 `#save` 收到点击、`post` 成功和 `feed` 返回一条记录。 [超时 TAP](draft-original-green/80-targeted.stdout.log#L8) · [失败事件](draft-original-green/pick-events.jsonl#L114) · [通过事件](draft-fix-code/pick-events.jsonl#L135) · [浏览器断言](../../../../code/kernel/test/studio.browser.mjs#L217)

| 定向范围 | 结果 | 原始证据 |
| --- | --- | --- |
| 后端原 `studio.browser.mjs` | **9/9**。含 V1 草稿、实际页面读回、放弃再打开，以及采用后只读到基版已提交记录。 | [原文件 TAP](draft-fix-code/80-targeted.stdout.log#L117) · [草稿事件](draft-fix-code/draft-events.jsonl) |
| 后端相邻专项 | **43/43**。覆盖草稿提交回执、并行会话、预览链和读保护、选择模式、父对象切换，以及业务结构变化和重置。与原浏览器文件合计 **52/52**，0 跳过。 | [专项原始 TAP](draft-fix-code/80-targeted.stdout.log) · [执行参数](draft-fix-code/80-targeted.json) |
| React 原 `kernel-workspace.browser.mjs` | **2/2**，0 跳过。保留基版事由贯穿放弃、连续采用与刷新，撤回后不会恢复后来已提交的预览输入。沿用项目和身份切换、六视图和交付审阅断言。 | [原文件 TAP](draft-fix-react/80-targeted.stdout.log) · [副本核对](draft-fix-react/candidate-readback.json) |
| 原首败用例复跑 | **1/1**，0 跳过。 | [复跑 TAP](draft-fix-repeat/80-targeted.stdout.log) · [点击与读回](draft-fix-repeat/pick-events.jsonl) |

产品改动集中在 `kernel-trial.mjs`。断言补在 `studio.test.mjs`、`studio.browser.mjs` 和 React `kernel-workspace.browser.mjs`。本轮另存源码阶段差异，区分了同期独立验收和界面探针文件的变更。本轮整仓、构建和六案独立验收复跑待负责人给出新的共同候选。外部模型调用、提交及推送均为 0。 [阶段记录](draft-fix-close.json)

## 最终复核候选 `a5c624354a99`

候选 SHA-256 为 `a5c624354a9906e1b055066c34f149a06572d57aa435368dba5bfd293d083a9f`，Git HEAD 为 `babffd9fa4a3a711bffbf841df7a7567a9337a45`。相比完成两组浏览器整批的 `505f1a7e3128`，唯一变化是 `code/studio-prototype/tests/kernel-delivery-preview.browser.mjs`。两批的后端 Chrome 测试输入哈希一致。 [最终输入清单](current-verified/source-before.json) · [批次差异](current-verified/reused-workspace.json) · [运行事件](current-verified/events.jsonl)

| 组 | 结果 | 原始证据 |
| --- | --- | --- |
| Kernel | **886/886**，0 跳过 | [TAP](current-verified/10-kernel.stdout.log) |
| `code/npm test` | **3067/3068**，0 失败、1 跳过，退出 0。原命令限 6 个逻辑处理器，唯一跳过为 Windows 拒绝创建测试符号链接。 | [TAP](current-verified/20-code.stdout.log) · [跳过](current-verified/20-code.stdout.log#L4496) |
| Studio 构建 | 退出 0。`dist` 及离线 HTML 只写入隔离副本，Vite 提示存在大分块。 | [四份产物摘要](current-verified/40-studio-build.json) · [stderr](current-verified/40-studio-build.stderr.log) |
| Studio `npm test` | **111/111**，0 跳过 | [TAP](current-verified/30-studio-test.stdout.log) |
| 工作台 Chrome | **26/26**，0 跳过。新增交付视图原文件定向 **1/1**。检查跟随预览、规则定位、显式选择、撤回、放弃、重新预览、采用、历史只读和生成审阅。 | [整批 TAP](current-verified/50-studio-chrome.stdout.log) · [定向 TAP](current-verified/80-targeted.stdout.log) · [六视图证据](current-verified/50-studio-chrome-navigation/) · [知识与交付](current-verified/50-studio-chrome-library/) · [规则证据](current-verified/50-studio-chrome-rules/) |
| 后端 Chrome | 相同后端输入在 `505f1a7e3128` 上整批 **150/152**，2 失败、0 跳过。最终指纹串行定向两份原文件 **9/10**，时间轴通过，Studio 首次保存后仍读回超时。追加原用例追踪时保存成功，重现采用纯外观后刷新读不到原草稿。 | [整批 TAP](final-current/60-code-chrome.stdout.log) · [后端输入回读](final-input-verification.json) · [两文件定向](current-browser-targeted/80-targeted.stdout.log) · [单用例追踪](current-studio-trace/80-targeted.stdout.log) |
| 六案与旧冲突对照 | 两份原契约各 **6/6、36/36**，旧规则 **5/6、35/36**。四场景缩减回复均为 `EXPECTATION_INVALID`。原归档原样执行仍在提示逐字比较退出 1，新增一行，其余五份 JSON 回执逐值相同。 | [独立回放矩阵](current-verified/71-archive-matrix.stdout.log) · [原脚本 stderr](current-verified/70-archive-original.stderr.log) |

最终复核在 `E:\ar-rz5DnC\t10` 与 `t20` 验证了规范短路径。Node 与 Windows PowerShell 回传一致，两个 55 字符的中文空格路径均完成 SQLite 写入和读回。 [规范路径](current-verified/canonical-path-verification.json)

最终复核及浏览器定向结束后，活树指纹与输入 SHA-256 相同，3,427 个执行条目哈希回读无差异。隔离 `code/data` 下仅有两份按归档 SHA-256 冻结的 G/H 定义。工作树与暂存区的 `git diff --check` 退出 0，检查 30 个自有隔离路径前缀后无残留运行器或浏览器进程。现有实例只做了监听端口盘点。 [输入与副本回读](final-input-verification.json) · [工作树与进程](final-host-verification.json) · [批次结果](current-verified/result.json)

该候选的 Studio 单用例追踪收到退出选择模式的消息后正常发出 `post`，走过原保存超时处。放弃预览恢复了旧范围内的 1 条草稿，重新预览仍读到独立空草稿，采用并刷新后从新已采用范围恢复 0 条。这次仅复现了草稿丢失，后续定向修复复现了保存超时。 [选择和请求追踪](current-studio-trace/pick-events.jsonl) · [草稿存储追踪](current-studio-trace/draft-events.jsonl) · [原断言失败](current-studio-trace/80-targeted.stdout.log)

## 收尾候选 `505f1a7e3128`

候选 SHA-256 为 `505f1a7e3128ad760ee7e05a81b846bebb30ec04ee8a01f8c312b26979dd7b00`。源树更新首笔操作探针与浏览器用例，并让代码与交付视图跟随当前预览，支持显式选择已采用版、切回当前稿和检查文件修订一致性。 [输入清单](final-current/source-before.json) · [阶段事件](final-current/events.jsonl) · [文件差异](final-current/reused-workspace.json)

| 组 | 结果 | 原始证据 |
| --- | --- | --- |
| Kernel | **886/886**，0 跳过 | [TAP](final-current/10-kernel.stdout.log) |
| `code/npm test` | 首跑 **3045 通过、1 失败、1 跳过**。`collection-prototype.test.mjs` 子进程返回 `0xC0000409`，原文件定向 **22/22**。唯一跳过为 Windows 拒绝创建测试符号链接，应用日志未匹配到原生失败。 | [整批 TAP](final-current/20-code.stdout.log) · [首败](final-current/20-code.stdout.log#L1681) · [原文件定向](current-collection/80-targeted.stdout.log) · [系统事件](final-current/20-code-native-exit.json) |
| Studio 构建及单测 | 构建退出 0，单测 **111/111** | [产物摘要](final-current/40-studio-build.json) · [单测 TAP](final-current/30-studio-test.stdout.log) |
| 工作台 Chrome | 首跑 **25/26**，1 失败、0 跳过。新增代码与交付用例点击默认已展开的「已采用 · V1」，随后找不到折叠后的「源码」按钮。活树在 Kernel 阶段改成仅在折叠时点击，需用更新后的原测试复跑。 | [首败 TAP](final-current/50-studio-chrome.stdout.log#L3) · [阶段活树差异](final-current/10-kernel.json) |
| 后端 Chrome | **150/152**，2 失败、0 跳过。L4、L2、L5、父对象切换、操作可用性和冻结时序均通过。Studio 在保存后读回记录时触及原 6.5 秒，时间轴在播放推进时触及原 5 秒。首笔操作原文件定向 **7/7**，包括慢脚本写入与标记自定义按钮。 | [整批 TAP](final-current/60-code-chrome.stdout.log) · [Studio 首败](final-current/60-code-chrome.stdout.log#L402) · [时间轴首败](final-current/60-code-chrome.stdout.log#L929) · [首笔 TAP](final-current/80-targeted.stdout.log) |
| 六案独立重放 | 两份原契约各 **6/6、36/36**，旧规则 **5/6、35/36**，两种四场景缩减回复均拒绝。原归档脚本的提示逐字断言仍失败。 | [矩阵](final-current/71-archive-matrix.stdout.log) · [原脚本 stderr](final-current/70-archive-original.stderr.log) |

单测临时目录位于 `E:\ar-euPT3h\t10` 与 `t20`，同卷规范短路径，Node 与 Windows PowerShell 回传一致，两个 55 字符中文空格路径均完成 SQLite 读写。 [路径复核](final-current/canonical-path-verification.json)

执行副本 3,427 个输入条目哈希回读无差异。活树相对本候选仅修改 `kernel-delivery-preview.browser.mjs`，把已展开轮次点击改为按实际展开状态执行，并增加已采用 V2 后切历史 V1 再跟随当前的断言。 [副本回读](final-current/candidate-readback.json) · [活树差异](final-current/result.json) · [更新后候选的文件差异](current-verified/reused-workspace.json)

## 固定候选 `5e46bdd2a468`

候选 SHA-256 为 `5e46bdd2a4681517dcea00685ade63a58854e60d2004e3671d0dc3ab862cc24a`，Git HEAD 为 `babffd9fa4a3a711bffbf841df7a7567a9337a45`，共 2,034 个源码树条目和 1,392 个归档文件。 [输入清单](release-pin/source-before.json) · [进度与阶段差异](release-pin/events.jsonl)

| 组 | 结果 | 原始证据 |
| --- | --- | --- |
| `code/npm run test:kernel` | **886/886**，退出 0 | [TAP](release-pin/10-kernel.stdout.log) |
| `code/npm test` | 首跑 **3058 通过、1 失败、1 跳过**。`collection-comparison.test.mjs` 子进程以 `0xC0000409` 退出，Windows 日志未找到匹配记录。同候选原文件定向 **9/9**，限制 6 个逻辑处理器后原整批 **3067/3068**，0 失败，唯一跳过为 Windows 拒绝创建测试符号链接。 | [原 TAP](release-pin/20-code.stdout.log) · [首败](release-pin/20-code.stdout.log#L1573) · [定向 TAP](release-collection/80-targeted.stdout.log) · [系统事件核对](release-pin/20-code-native-exit.json) · [整批复跑](release-npm-repeat/20-code.stdout.log) · [复跑路径](release-npm-repeat/canonical-path-verification.json) |
| Studio 构建 | 退出 0，生成产物仅在隔离工作区写入。 | [产物摘要](release-pin/40-studio-build.json) · [stderr](release-pin/40-studio-build.stderr.log) |
| Studio `npm test` | **111/111**，退出 0 | [TAP](release-pin/30-studio-test.stdout.log) |
| Studio Chrome | **25/25**，含六视图同一工作版、跨版本预览、数据与权限、知识、DSL 和交付。 | [TAP](release-pin/50-studio-chrome.stdout.log) · [六视图证据](release-pin/50-studio-chrome-navigation/) · [知识与交付](release-pin/50-studio-chrome-library/) · [规则证据](release-pin/50-studio-chrome-rules/) |
| 后端 Chrome | **147/150**，3 失败、0 跳过，退出 1。原首笔操作文件定向 **5/5**，含委托确认、原生提交、未绑定按钮和新增的直接属性监听器。整批三项红测的位置和定向见下。 | [整批 TAP](release-pin/60-code-chrome.stdout.log) · [首笔定向 TAP](release-pin/80-targeted.stdout.log) · [操作可用性取证](release-pin/60-code-chrome-availability/) |
| 原六案归档脚本 | 退出 1。当前提示增加一行可空入参和拒绝后读回说明，原逐字断言在第 104 行失败。 | [stderr](release-pin/70-archive-original.stderr.log) |
| 六案独立验收及旧冲突对照 | 两份原契约各 **6/6、36/36**。旧规则 **5/6、35/36**，跨人预约第 3 步得到 `INVARIANT`，原预期为 `GUARD`。两份四场景缩减回复均被拒绝。 | [原始矩阵](release-pin/71-archive-matrix.stdout.log) |

本批的 Kernel 与全量 npm 临时目录分别为 `E:\ar-CYJ1KJ\t10` 与 `t20`。Node 和 Windows PowerShell 回传一致，两处 55 字符的中文空格路径均成功执行 SQLite 写入和读回。 [规范路径证据](release-pin/canonical-path-verification.json)

执行副本的 3,426 个条目哈希回读无差异。活树在后端 Chrome 期间继续修改首笔操作探针和对应的浏览器测试。 [执行副本回读](release-pin/candidate-readback.json) · [活树差异](release-pin/60-code-chrome.json)

| 后端 Chrome 原始失败 | 位置和观测 |
| --- | --- |
| L4 独立导出和恢复 | 已走完 Studio 导出、四个账户、HTTP、Chrome、备份与恢复。独立应用的 `tests/acceptance.mjs` 在随包检查阶段返回 `0xC0000409`，子进程两路输出为空，同期 Windows 应用事件和错误报告目录未找到匹配记录。 [TAP](release-pin/60-code-chrome.stdout.log#L283) · [阶段 stdout](release-pin/60-code-chrome-trace/215244-1.stdout.log) · [子进程追踪](release-pin/60-code-chrome-trace/219192.jsonl) · [系统事件](release-pin/60-code-chrome-native-exit.json) |
| L2 双尺寸发布 | 教师首次点击「发布」后，在 iframe 等待「周五班会」可见超过原 8 秒。 [TAP](release-pin/60-code-chrome.stdout.log#L334) |
| Studio 对话定位与外观 | 清除高亮并退出选择模式后点击保存，iframe 中的 `li` 在原 6.5 秒内未出现。 [TAP](release-pin/60-code-chrome.stdout.log#L459) |

同候选按原三个文件串行复跑，共 **10/11**，L4 与 L2 通过。Studio 这次走过原超时处，放弃预览后恢复了原草稿，采用纯外观改动并刷新后，草稿由「暂存」变为空。独立只跑该原用例仍失败。 [三文件 TAP](release-browser-targeted/80-targeted.stdout.log) · [原用例定向 TAP](release-draft-trace/80-targeted.stdout.log) · [浏览器读写追踪](release-draft-trace/draft-events.jsonl)

当前工作版的草稿存储范围由 `formScope` 计算，使用 `previewBasis(current)`。`previewBasis` 包含最新外观请求和 HTML。追踪中旧范围先写入 1 条草稿，放弃预览后仍从旧范围恢复 1 条。采用后业务版仍为 V1，恢复逻辑读取新范围且没有条目。原草稿因此无法在已采用页面恢复。两份原测试和产品源码保持原样。 [服务端范围计算](../../../../code/agent-v1/server/core/kernel-trial.mjs#L168) · [摘要输入](../../../../code/agent-v1/server/core/kernel-preview.mjs#L9) · [浏览器存储键](../../../../code/agent-v1/ui/studio/kernel-drafts.js#L145) · [原断言](../../../../code/kernel/test/studio.browser.mjs#L245)

## 已完成的 `e36770cf64f6` 批次

候选 SHA-256 为 `e36770cf64f6a1933b3b922ece47794db816b28f17820b181b15030633677ff1`，Git HEAD 为 `babffd9fa4a3a711bffbf841df7a7567a9337a45`。输入清单包含 2,028 个工作树条目和 1,385 个归档文件。 [输入清单](complete/source-before.json) · [运行事件](complete/events.jsonl)

| 组 | 结果 | 原始证据 |
| --- | --- | --- |
| `code/npm run test:kernel` | **882/882**，退出 0 | [TAP](complete/10-kernel.stdout.log) · [stderr](complete/10-kernel.stderr.log) |
| `code/npm test` | **3063/3064**，0 失败，1 跳过，退出 0。Windows 拒绝创建测试用符号链接。原 Studio 启动器复用与脚手架端到端用例均通过。 | [TAP](complete/20-code.stdout.log) · [跳过](complete/20-code.stdout.log#L4496) · [启动器](complete/20-code.stdout.log#L17984) · [脚手架](complete/20-code.stdout.log#L9749) |
| Studio 构建 | 退出 0，产物只写入 `E:\ar-nboEJO\w\code\studio-prototype\dist`。Vite 保留超过 500 kB 的分块警告。 | [产物摘要](complete/40-studio-build.json) · [stdout](complete/40-studio-build.stdout.log) · [stderr](complete/40-studio-build.stderr.log) |
| Studio `npm test` | **111/111**，退出 0 | [TAP](complete/30-studio-test.stdout.log) · [stderr](complete/30-studio-test.stderr.log) |
| Studio Chrome | **25/25**，退出 0。含六视图同一工作版定位、连续预览、知识与交付、DSL、改动对照、数据和权限。 | [TAP](complete/50-studio-chrome.stdout.log) · [六视图证据](complete/50-studio-chrome-navigation/) · [知识与交付](complete/50-studio-chrome-library/) · [规则证据](complete/50-studio-chrome-rules/) |
| 后端 Chrome | **141/141**，退出 0。筛选引用、时间轴播放、三项 action availability、L4、L5、时序 G/H 均通过。 | [TAP](complete/60-code-chrome.stdout.log) · [stderr](complete/60-code-chrome.stderr.log) · [行动可用性证据](complete/60-code-chrome-availability/) |
| 原六案归档脚本 | 退出 1，原提示逐字比较失败 | [stderr](complete/70-archive-original.stderr.log) |
| 六案执行及旧冲突对照 | 对照脚本退出 0，原契约 **6/6、36/36**，旧规则 **5/6、35/36**。 | [原始矩阵](complete/71-archive-matrix.stdout.log) |

这轮末尾回读 3,413 个输入条目，执行副本的哈希差异为 0。活树在后端 Chrome 期间发生变动，新增父对象切换验证、父对象类型化输入和草稿恢复测试。对应结果见更新后的候选。 [源文件回读](complete/candidate-readback.json) · [活树差异](complete/60-code-chrome.json) · [补入的三份夹具和更新文件](candidate-latest/reused-workspace.json)

## 隔离与执行范围

开发会话核验为 `gpt-6.2-sol`、Max。按现行提案 §8–10、本轮连续改动与开发者视图方案，以及上轮短路径回执执行。所有用例用本机夹具、封存回复或测试替身，外部模型请求为 0。现有项目和服务仅纳入端口保护。工作树写入限于本取证目录。 [会话模型](development-session.json) · [现行提案](../../../2026-12-23-aisep-proposal-v04.md) · [本轮方案](../../../plans/2026-12-23-aisep-prototype-change-and-developer-views.md) · [上轮回执](../../2026-12-23-intent-ui/final-regression/receipt.md)

环境为 Windows、Node `24.15.0`（SQLite `3.51.3`）、npm `11.12.1`、Chrome `159.0.8154.113`、Playwright `1.65.1`。源码副本在 `E:\ar-nboEJO\w`，每组的 `TEMP`、`TMP`、`TMPDIR` 和浏览器配置独立。隔离输入排除 `.env`、本机数据、依赖缓存和原构建产物。两份 G/H 冻结定义按原 SHA-256 精确复制，K7 历史对象仅从本机仓库取入隔离 Git。只复制测试所需的约 10.9 MB 归档文件，后续按哈希差异刷新同一副本。单测首跑在原 npm 命令下限制 9 个逻辑处理器，Chrome 沿用原 `--test-concurrency=1`。 [环境与命令](release-pin/environment.json) · [早期路径复核](complete/canonical-path-verification.json) · [G/H 清单](release-pin/reused-workspace.json) · [运行器](runner/run.mjs) · [回环守卫](runner/isolate.mjs)

## 首败、定向复跑与中间候选

`705ca716d849` 的单测用 `E:\ar-gmJzel\t10` 和 `t20`，Node 和 Windows PowerShell 各自回传相同的规范短路径，55 字符的中文空格 SQLite 路径成功读写。诊断首跑的 Windows PowerShell 子进程未返回内容，改用与回归同样的系统目录、可执行文件路径和隔离用户配置后通过。 [规范路径和读回](closeout-candidate/canonical-path-verification.json) · [诊断首败](closeout-candidate/path-probe-first.stderr.log)

| 批次 | 原始结果和定位 |
| --- | --- |
| 初始 `81d83a65838b` | Kernel **846/848**。两项均在读取隔离副本漏带的 `existing-protocol/result.json` 时失败。只补该归档文件后，原测试文件哈希保持一致，定向 **4/4**。早期 `npm test` 因主机可用内存降到约 17 MB 且 TAP 停滞而停止。初次原六案脚本另因漏带归档 `usage.jsonl` 失败，两份依赖均补齐。 [Kernel 首败](initial/10-kernel.stdout.log#L13) · [定向](initial-targeted/result.json) · [停止记录](initial/20-code-stop.json) · [六案首个 stderr](replay-initial/70-archive-original.stderr.log) |
| 设置修正 | 一次预检在 Windows PowerShell 路径回传超时，测试未启动。另一次启动没有收到指定的复用和并发参数，已停止自有进程。随后明确使用运行器参数和既有隔离副本。 [预检错误](full/result.json) · [停止记录](run/stop.json) |
| `baae6f2a05d3` | Kernel **853/853**，`code/npm test` **3034/3035**，唯一跳过为 Windows 拒建测试符号链接。Studio 单测首跑漏了构建前置步骤，在 Sites 检查出现 `dist/client/index.html` 缺失，构建后原整批 **111/111**。Studio Chrome **25/25**，原六案脚本退出 0。 [整批记录](verified/result.json) · [构建后复跑](same-candidate/30-studio-test.stdout.log) · [原六案报告](verified/70-archive-original.stdout.log) |
| `baae6f2a05d3` 后端 Chrome | **136/141**。前三项 action availability 在运行器未创建证据目录时启动失败。筛选引用在 `studio.browser.mjs:480` 等待访客乙结果超时，时间轴在 `check-prototype-view-host.mjs:273` 等待播放推进超时。改用预创建的短路径取证目录后，同一候选三份原测试文件定向 **13/13**，原超时和断言均保留。 [整批 TAP](verified/60-code-chrome.stdout.log) · [定向 TAP](same-candidate/80-targeted.stdout.log) |
| `5994feb4c4b5` | Kernel **878/879**，全量 **3059/3061**（1 失败、1 跳过）。同一失败在 `first-view.mjs` 的局部反馈变量 `message` 和 `messages` 触发词汇守卫，原文件定向 **4/5**。Studio 构建、单测 **111/111** 和 Chrome **25/25** 通过。 [整批记录](refresh-action/result.json) · [守卫定向](refresh-replay-guard/80-targeted.stdout.log) |
| `5994feb4c4b5` 后端 Chrome | **138/139**。三项 action availability 和时间轴均实际通过。`studio.browser.mjs` 子进程在第 66 项之后以 `0xC0000409` 退出，三项未执行，包括筛选引用、语言菜单及 unchanged composer。后续测试继续，L4、L5 和冻结 G/H 通过。同期 Windows 应用日志无匹配记录，原生退出原因未知。 [整批 TAP](refresh-action/60-code-chrome.stdout.log#L408) · [退出核对](refresh-action/native-exit.json) |
| 中间态 `b9e16877b437` | `first-view.mjs` 在取样时已移除，`pipeline.mjs` 仍导入它。Kernel **530/562**，32 项报 `ERR_MODULE_NOT_FOUND`。工作树随后撤去导入。为避免在已证实无法加载的副本继续消耗，保留当时日志并只结束该批 `npm test` 所在的回归进程树，未开始该副本的 Studio 和 Chrome 阶段。 [Kernel 首败](final-candidate/10-kernel.stdout.log#L11) · [停止和进程核对](final-candidate/stop.json) · [下一次增量更新](closeout/reused-workspace.json) |
| `f326bb9609b3` | 词汇守卫通过。Kernel **881/882**，更新后的连续预览用例读取 `note.request.json` 时报 `ENOENT`。停止该批尚在运行的 `npm test`，把 `note.request.json` 和 `future.request.json` 从原归档补入隔离清单，源码哈希相同。原预览用例定向 **1/1**，覆盖失败保持、撤回、旧请求拒绝、重启、重试、采用和导出。 [首败](closeout/10-kernel.stdout.log#L2984) · [停止记录](closeout/stop.json) · [夹具增量](complete/reused-workspace.json) · [定向 TAP](complete/80-targeted.stdout.log) |
| `93c4af90c55b` | Kernel **886/886**，全量 **3067/3068**（1 跳过），Studio 构建、单测 **111/111**、Chrome **25/25**。活树新增了首笔检查器与浏览器测试，停止旧候选刚开始的后端 Chrome，将整批移至共同包含草稿恢复、父对象切换及首笔操作检查的候选。 [当时的阶段记录](candidate-latest/events.jsonl) · [停止记录](candidate-latest/stop.json) · [收尾夹具增量](consolidated/reused-workspace.json) |
| `94b72904b5b7` | Kernel **885/886**。导出包验收子进程在 `export.test.mjs:168` 返回 `0xC0000409`，当时的 Windows 应用事件与错误报告目录没有匹配记录，原生退出原因未知。同一候选的全量 `npm test` **3067/3068**（1 跳过）包含该用例通过，原导出测试文件定向 **11/11**。Studio 构建、单测 **111/111**、Chrome **25/25** 通过。首笔操作探针与动作指引继续变化，本候选的后端 Chrome 开始后只结束本批进程树，保留当时日志。 [Kernel 首败](consolidated/10-kernel.stdout.log#L1434) · [全量中的同用例](consolidated/20-code.stdout.log#L12718) · [原生退出核对](consolidated/native-exit.json) · [定向 TAP](consolidated-export/80-targeted.stdout.log) · [停止记录](consolidated/stop.json) |
| `705ca716d849` | Kernel **886/886**，`code/npm test` **3067/3068**（1 跳过），Studio 构建、单测 **111/111**、工作台 Chrome **25/25**。原首笔操作文件定向 **4/4**，六案矩阵通过，原归档提示逐字检查仍失败。后端 Chrome 开始后确认活树的首笔监听逻辑已变化，结束本候选对应进程树并转入包含更新测试的批次。 [阶段日志](closeout-candidate/events.jsonl) · [首笔定向 TAP](closeout-candidate/80-targeted.stdout.log) · [停止记录](closeout-candidate/stop.json) · [紧随的固定候选](release-pin/reused-workspace.json) |

## 六案独立验收和旧冲突对照

原回放脚本完整保留。`baae6f2a05d3` 对归档提示、调用数据及五份回执的原断言全部通过。`5994feb4c4b5` 起，原脚本在第 104 行的提示逐字比较失败。`expectation.mjs` 新增一行可空入参和拒绝后读回说明。独立对照逐字核实该行是唯一差异，调用数据、失败诊断、期望、逐步观测和比较结果的 JSON 值均与归档完全相同。 [原脚本通过](verified/70-archive-original.stdout.log) · [原脚本红测](refresh-replay-guard/70-archive-original.stderr.log) · [提示和回执对照](prompt-delta/71-archive-matrix.stdout.log) · [对照脚本](runner/replay.mjs)

完整归档回复对齐六个场景，共 36 步。56 个改动仅限原时间路径（30 处入参、26 处读回），场景编号、顺序、角色、输入结构及断言保持原样。两份原契约各 **6/6 场景、36/36 步**。把预约冲突判断限于本人后，`cross_person_conflict` 第 3 步实际返回 `INVARIANT`，原预期为 `GUARD`，合计 **5/6 场景、35/36 步**。四场景回复在两份对照契约上均被 `EXPECTATION_INVALID` 拒绝，执行观测未生成。历史在线快照原有结果为 **1/6**。 [同候选矩阵](complete/71-archive-matrix.stdout.log)

## 源码差异

`e36770cf64f6 → 94b72904b5b7` 继续补入 `kernel-drafts.js` 的草稿恢复、`ui-target-switch.mjs` 的父对象切换检查、`parent-identity.browser.mjs` 和 `parent-typed-input.browser.mjs` 的父对象与类型化入参验证，以及 `ui-first-action.browser.mjs` 和四份原页面夹具。`94b72904b5b7 → 705ca716d849` 涉及 `ui-check.mjs` 的点击监听证据、`action-availability.mjs` 的键类型指引和 `code/README.md`。截至 `705ca716d849` 的内核阶段，活树又补充了对象监听器及 `on*` 监听器。 [第一次增量](candidate-latest/reused-workspace.json) · [第二次增量](consolidated/reused-workspace.json) · [第三次增量](closeout-candidate/reused-workspace.json) · [阶段活树](closeout-candidate/10-kernel-live-tree.json)

`705ca716d849 → 5e46bdd2a468` 的变动集中在 `ui-check.mjs` 和 `ui-first-action.browser.mjs`，加上直接属性监听器用例。`5e46bdd2a468 → 505f1a7e3128` 又更新首笔探针和对应反例，`KernelLibrary.jsx` 开始跟随当前预览并核对文件所属修订，增加 `kernel-delivery-preview.browser.mjs`。最终候选仅更新该工作台测试的展开操作和历史切换断言。 [固定候选增量](release-pin/reused-workspace.json) · [工作台 Chrome 阶段指纹](release-pin/50-studio-chrome-live-tree.json) · [后端 Chrome 阶段指纹](release-pin/60-code-chrome-live-tree.json) · [收尾增量](final-current/reused-workspace.json) · [最终增量](current-verified/reused-workspace.json)

各批均记录阶段前后的活树和实际执行副本的指纹。`81d83a65838b → baae6f2a05d3` 涉及操作可用性、生成和界面修订、React 导航及相应测试。`baae6f2a05d3 → 5994feb4c4b5` 刷新连续预览与读取保护（`kernel-trial.mjs`、`kernel-preservation.mjs`、`preview-chain.test.mjs`、`preview-read-preservation.test.mjs`），以及期望样例、提示和回放（`expectation.mjs`、`expectation-samples.mjs` 及其测试）。同组还加入 `continuity/cases.mjs` 夹具。之后两次生成器过渡快照先后看到 `first-view.mjs` 的变化和撤去，以及 `pipeline.mjs` 的导入撤去。`f326bb9609b3 → e36770cf64f6` 仅补两份归档请求。 [首批差异](first-source-deltas.json) · [第一次刷新](refresh-action/reused-workspace.json) · [后续阶段差异](refresh-action/result.json) · [同候选源文件哈希](complete/source-before.json)

## 2026-12-23 同源码完整回归 `ecd84622f392`

后端 Chrome 首跑 **158/159**，补齐隔离夹具后原失败文件 **7/7**，原命令整批复跑 **159/159**，两批均零跳过。Kernel、后端单测、Studio 单测、构建、React Chrome 与预约回放采用同一代码树。Git HEAD 为 `babffd9fa4a3a711bffbf841df7a7567a9337a45`，`code/` 的 2,033 个清单条目 SHA-256 为 `d861804a3a0fdfd5fc884cd8a3a1a39c66e74b85ab0186fbe8de0bd57f7efb33`。初始输入清单为 `ecd84622f392186b520d1b6531859a02d96846fa632e01a9a6b2de778f401d93`，补齐夹具后的清单为 `65002d70b3df453bf08309d55dd23658976a2d06b230f49b4e4cecd80131a064`。清单仅增加四份既有归档文件，共 49,369 字节。各阶段活树零漂移，收尾回读 3,433 个执行输入，哈希差异为零。 [初始清单](full-release/source-before.json) · [四份夹具增量](full-release-replay/reused-workspace.json) · [代码与隔离副本核验](full-release-closeout.json)

| 组 | 本轮结果 | 原始证据 |
| --- | --- | --- |
| `code/npm run test:kernel` | **892/892**，0 跳过，退出 0。 | [TAP](full-release/10-kernel.stdout.log) |
| `code/npm test` | **3073 通过、0 失败、1 跳过**，共 3074 项，退出 0。Windows 拒绝创建测试符号链接。原脚手架端到端和 Studio 实例复用用例均通过。 | [TAP](full-release/20-code.stdout.log) · [跳过](full-release/20-code.stdout.log#L4496) · [脚手架](full-release/20-code.stdout.log#L9749) · [实例复用](full-release/20-code.stdout.log#L18044) |
| Studio `npm test` | **111/111**，0 跳过，退出 0。初跑使用同一隔离副本上已有的构建产物，本轮构建后复跑原命令仍为 **111/111**。 | [初跑](full-release/30-studio-test.stdout.log) · [新产物上复跑](full-release-replay/30-studio-test.stdout.log) |
| Studio 构建 | 退出 0。Sites 三份入口及离线 `AISEP.html` 已回读哈希。产物在隔离副本，Vite 保留超过 500 kB 的分块提示。 | [构建日志](full-release/40-studio-build.stdout.log) · [分块提示](full-release/40-studio-build.stderr.log) · [产物摘要](full-release/40-studio-build.json) |
| React Chrome | 6 个原浏览器文件，**26/26**，0 跳过，退出 0。覆盖六视图、草稿与身份、连续预览、交付随预览切换及历史只读。 | [整批 TAP](full-release/50-studio-chrome.stdout.log) · [六视图](full-release/50-studio-chrome-navigation/) · [DSL 与规则](full-release/50-studio-chrome-rules/) · [知识及交付](full-release/50-studio-chrome-library/) |
| 后端 Chrome | 22 个原浏览器文件，首跑 **158/159**，原命令复跑 **159/159**，0 跳过、0 取消，退出 0。包含新界面对照、保存读回、时间轴、L4、L5 与冻结 G/H。 | [首跑 TAP](full-release/60-code-chrome.stdout.log) · [复跑 TAP](full-release-chrome-confirm/60-code-chrome.stdout.log) · [退出与取证](full-release-chrome-confirm/60-code-chrome.json) |

后端首败为第 117 项 `archived optional-field revision keeps the amount and submit action together`。隔离清单缺 `expense-layout-model` 与 `expense-note-model` 各自的 `contract.json` 和 `ui/index.html`，第一个 HTML 读取报 `ENOENT`。补齐四份原件并逐一核对 SHA-256 后，原 `ui-layout-comparison.browser.mjs` **7/7**。后端整批复跑中第 117 项通过，三种测试尺寸的金额与提交按钮均同排。开发者视图同时显示首屏按钮移出的负对照。上轮保存读回和时间轴超时在本轮两次整批中均通过。 [首败](full-release/60-code-chrome.stdout.log#L778) · [原文件复跑](full-release-replay/80-targeted.stdout.log) · [整批复跑第 117 项](full-release-chrome-confirm/60-code-chrome.stdout.log#L778) · [Chrome 测量原件](full-release-chrome-confirm/60-code-chrome-layout/chrome-comparisons.json) · [开发者视图截图](full-release-chrome-confirm/60-code-chrome-layout/developer-layout-comparison.png)

### 原预约六案与负对照

| 回放 | 结果 | 原始证据 |
| --- | --- | --- |
| 原归档入口 | 原脚本退出 1，停在第 104 行提示逐字断言。旧归档在线事实仍为 **1/6**。 | [原入口 stderr](full-release-replay/70-archive-original.stderr.log#L33) |
| 原对齐前契约与 Studio 快照契约 | 两份各 **6/6 场景、36/36 步**。签名和修正请求逐值核对，时间改动仍恰为 30 个入参、26 个读回字段。 | [矩阵前两行](full-release-archive/71-archive-matrix.stdout.log#L1) |
| 旧「只限制本人冲突」 | **5/6 场景、35/36 步**。`cross_person_conflict` 第 3 步实际为 `INVARIANT`，预期为 `GUARD`，状态不变且随后读回原记录。 | [负对照](full-release-archive/71-archive-matrix.stdout.log#L3) |
| 四场景缩减 | 仍是 36 步，两份契约均以 `EXPECTATION_INVALID` 拒绝，具体诊断为原 6 场景缩至 4 场景，执行观测未生成。 | [两次拒绝](full-release-archive/71-archive-matrix.stdout.log#L4) |

独立入口逐字核对并固定原版与现行版的初始提示及时间纠正提示两侧 SHA-256。许可范围为多身份 JSON 示例、每步显式身份要求的替换，以及新增的一行可空输入与拒绝后读回说明。适配首跑发现原稿 `different_instruments` 第 5 步切人后省略了读回身份。旧稿原样提交时，新校验会请求补齐该身份。只回放指定身份赋值后，56 个时间诊断仍触发拒绝，未生成观测。完整业务回放按冻结预期记录，仅在两份内存回复的该步显式写入原读回人 `a`，逐字固定插入和前后回复哈希。原四场景回复原样提供。 [适配首败](full-release-replay/71-archive-matrix.stderr.log#L16) · [确切提示变动、哈希与原样身份反例](full-release-archive/71-archive-matrix.stdout.log#L6) · [独立入口](runner/replay.mjs)

五项原始 JSON 均先校验档案哈希。`expectation-input`、`expectations`、`observations-1`、`comparison` 与回放结果直接逐值一致。`expectation-failure-1` 的 `previousOutput` 嵌入回复原文。核对该字段等于仅插入 `actor` 的固定文本，再精确撤销该插入后，全份 JSON 与归档逐值一致。独立入口退出 0，传输和外部模型调用均为 0。 [五份对照](full-release-archive/71-archive-matrix.stdout.log#L1) · [退出与副本回读](full-release-archive/result.json)

使用 `E:\ar-nboEJO\w` 的规范短路径源码副本。Kernel 与后端单测分别使用 `E:\ar-EatnqT\t10` 和 `t20`。路径辅助脚本第一次经 Windows PowerShell `-File` 启动时标准输出为空，随后分别用 Node 和 PowerShell 核对路径，两处含中文和空格的 56 字符 SQLite 文件路径均成功写入和读回。各组分设临时目录和 Chrome 配置。两份冻结 G/H 夹具哈希一致。现有端口仅做只读盘点并纳入匹配守卫，4387 在后端单测期间记录到监听 PID `225216 → 161640`。收尾无本轮隔离进程残留，两项 `git diff --check` 均退出 0。 [路径探针首轮](full-release/path-probe-first.json) · [规范路径和 SQLite 读回](full-release/canonical-path-verification.json) · [端口阶段盘点](full-release/20-code.json) · [宿主收尾](full-release-host.json) · [Git 与环境核对](full-release-closeout.json)

本轮工作区写入限于回归目录。`runner/sources.mjs` 纳入四份归档夹具，`runner/run.mjs` 留存新布局 Chrome 取证，`runner/replay.mjs` 实现逐字及哈希约束的预约回放。相比上次完整复核，本次锁定的产品树已包含草稿范围修复、保存读回的原断言复验、布局对照和独立验收提示与兼容实现。源码路径和哈希差异已归档。 [文件差异与执行边界](full-release-closeout.json)

## 2026-12-23 封版回归 `b8d24d7a9e3f`

`code/` 2,033 个条目的 SHA-256 为 `b8d24d7a9e3f68d03d1ee27790a3e4301f273185e51a5e79c718c3340aea2bd0`，Git HEAD 为 `babffd9fa4a3a711bffbf841df7a7567a9337a45`。相对上一轮代码指纹 `d861804a3a0f`，只有 `code/kernel/gen/expectation.mjs` 和 `code/kernel/test/expectation-compact.test.mjs` 两处源码字节变化，涉及独立验收首次同时纠正人员和时间、显式历史协议及原断言复验。执行清单为 `785e15accb58d8e46b69826e0a5b4dd3ceee28319fd7a933ed0500f9f92e6bfd`。复用 `E:\ar-nboEJO\w`，增量纳入 combined 入口及 15 份既有报销回放输入。整批、定向和复跑的 3,449 项回读一致，仓库候选在各阶段零漂移。 [源码及范围核对](final-freeze/closeout.json) · [增量清单](final-freeze/reused-workspace.json)

| 运行 | 结果 | 原始证据 |
| --- | --- | --- |
| `code/npm run test:kernel` | **903/903**，0 失败、0 跳过，退出 0。 | [TAP](final-freeze/10-kernel.stdout.log) |
| `code/npm test` | **3084 通过、0 失败、1 跳过**，共 3085 项，退出 0。Windows 拒绝创建测试用文件符号链接。 | [TAP](final-freeze/20-code.stdout.log) · [唯一跳过](final-freeze/20-code.stdout.log#L4496) |
| Studio `npm run build` | 退出 0。Vite 保留主分块超过 500 kB 的提示。 | [产物指纹](final-freeze/40-studio-build.json) · [原始 stderr](final-freeze/40-studio-build.stderr.log) |
| Studio `npm test` | 新构建产物上 **111/111**，0 跳过，退出 0。 | [TAP](final-freeze/30-studio-test.stdout.log) |
| React Chrome | 6 个文件 **26/26**，0 跳过，退出 0。包括六视图、连续预览、草稿恢复、身份和交付。 | [TAP](final-freeze/50-studio-chrome.stdout.log) · [视图取证](final-freeze/50-studio-chrome-navigation/) |
| 后端 Chrome | 22 个文件，首跑 **158/159**，L5 原文件定向 **2/2**，同指纹原命令复跑 **159/159，退出 0**。三批均零跳过。 | [首跑](final-freeze/60-code-chrome.stdout.log) · [定向](final-freeze-l5/80-targeted.stdout.log) · [整批复跑](final-freeze-chrome-repeat/60-code-chrome.stdout.log) · [新界面对照](final-freeze-chrome-repeat/60-code-chrome-layout/chrome-comparisons.json) |

### 首败和复查

后端 Chrome 第 146 项 L5 在 200 行升级、HTTP 和 Chrome 检查后进入 `Packaged acceptance`。其 `node tests/acceptance.mjs` 子进程在 3.51 秒后以 `0xC0000409` 退出，stdout 和 stderr 均为空。同期 Windows Application 和错误报告目录均无匹配记录。隔离残留文件证明执行已到 `teacherPostsPending`，第一个测试账户已写入，第二个尚未写入。场景业务行使用内存数据库，现有记录无法再确定具体调用或故障模块。只读核查第一次查询误用了 `state` 列，按实际 schema 修正后读回，三份残留文件哈希未变。 [首败栈](final-freeze/60-code-chrome.stdout.log#L951) · [L5 阶段](final-freeze/60-code-chrome-trace/180048-1.stdout.log) · [原生退出记录](final-freeze/60-code-chrome-native-exit.json) · [隔离 SQLite 核对](final-freeze/60-code-chrome-native-sqlite.json)

原 `upgrade.browser.mjs` 同指纹定向保留两条断言。K8 的故意坏表单仍触发 `needs-input`，随包验收通过 12 场景、53 步、22 项独立 HTTP 检查。随后复跑原 `npm run test:browser` 确认整批结果。Kernel 的 `intentional TYPE input` 和 `intentional TYPE edit` 原用例均通过。 [坏表单与 L5 定向](final-freeze-l5/80-targeted.stdout.log) · [随包验收原始 JSON](final-freeze-l5/80-targeted-trace/233616-1.stdout.log) · [TYPE 反例 TAP](final-freeze/10-kernel.stdout.log#L860)

### 预约与历史协议

| 对照 | 观测 |
| --- | --- |
| 对齐前契约、Studio 快照 | 各 **6/6 场景、36/36 步**。读取未改首稿，唯一合成回复固定补 `$.scenarios[4].steps[4].actor = "a"` 以及 56 处时间，其中 30 处入参、26 处读回。签名、路径、展开稿和观测均核对。 |
| 旧版仅限制本人冲突 | **5/6、35/36**。`cross_person_conflict` 第 3 步预期 `GUARD`，实得 `INVARIANT`，未写入且后续读回通过。 |
| 拒绝路径 | 预约四场景缩减、增量附带删场景、替换显式身份、遗漏读者、显式历史协议下的四场景稿及报销替换显式身份均为 `EXPECTATION_INVALID`，无执行观测。 |
| 显式历史时间协议 | 原回复原样进入回放，**6/6、36/36**。两次提示逐字相等，调用数据逐值相等。补核 `expectation-input`、`expectation-failure-1`、`expectations`、`observations-1`、`comparison` 五份 JSON 与历史归档逐字节相同。 |
| 报销 | 缺身份归档 **6/6、70/70**，显式身份归档 **4/4、64/64**。 |

`combined/replay.mjs` 退出 0，输出与原 combined 回执的 JSON 逐字节相同。未指定显式历史协议的原 `verify-evidence.mjs` 仍在第 104 行逐字断言退出 1。原始差异包括多人示例的四步显式身份、每步显式身份要求、可空值及拒绝后读回说明，以及纠正提示由完整时间纠正稿改为两张限路径的 `assignments`、`times` 表并列出缺人诊断。初轮与纠正提示的历史和新版 SHA-256 分别保留，真实历史在线结果仍为 **1/6**。本轮模型实发 **0**。 [combined 原始矩阵](final-freeze/72-combined.stdout.log) · [原入口逐字差异](final-freeze/70-archive-original.stderr.log) · [历史五项 JSON 字节核对](final-freeze-l5/73-archive-bytes.stdout.log)

各阶段使用独立规范短临时路径和 Chrome 配置，构建产物位于隔离副本。两份冻结 G/H 原件哈希相符，端口盘点与隔离进程核对已归档。工作树与暂存区 `git diff --check` 均退出 0，未跟踪的验收测试单独核对未报空白错误。既有 4387 监听在后端单测期间从 PID `161640` 变为 `164152`。该端口全程列入保护范围，收尾未发现本轮隔离进程残留。本轮仓库写入为回归证据和自己的回放、夹具脚本。 [隔离与 Git 核对](final-freeze/closeout.json) · [宿主核对](final-freeze/host-closeout.json)
