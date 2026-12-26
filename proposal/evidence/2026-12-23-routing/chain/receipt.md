# Studio 真实协作链与记分板试验回执

2026 年 12 月 23 日，北京时间。**首轮真实协作图的分支与汇合通过。首版契约独立验收 4/4，生成界面首轮实点失败。经一次人工技术提示引导的界面修正，浏览器复验通过。** [首版契约结果](first-result.json) · [首版操作记录](scoreboard-first-exercise.json) · [修正后操作记录](scoreboard-exercise.json)

## 正常新建与真实协作图

从桌面 Chrome 1440 × 900 的 Studio「新建项目」提交原话「想做个两个人轮流记分的小工具，左右两边各有加一分、减一分，最低零分，可以清零。」题卡数为 0。产品采用本机配置，通过原生请求直连 `api.deepseek.com` 的 `deepseek-flash`。实发在独立 4412 上，使用含 `acceptContract` 的 2,057 文件快照，源码 SHA-256 为 `9658f0c80dac9a1d95b948bcac643dcf21f27c67ee2f657b6c66791b35618238`。4412 及后续仅用于读回复验的 4413 已正常退出，4388、4392、4396、4408 的监听 PID 在前后核对时一致。 [新建截图](00-first-request.png) · [原始请求](first-request.json) · [启动预检](preflight.json) · [快照清单](../../../../tmp/route-real-chain/source.json)

- 已采用的 `productDraft` 模型回复生成 `contract.json` 产物节点。核验 `verify` 和制页 `render` 的 `dependsOn` 都指向该产物，各自通过 `parentId` 挂上实际模型子调用。两支同时运行 **90.967 秒**。截图和 DOM 已对照实际记录里的依赖边与调用归属。 [实时双分支](submit-branches-live.png) · [边对账](submit-branches-live-dom.json) · [图审计](graph-audit.json)
- 首装 `install` 的两个 `dependsOn` 分别是 `verify` 和 `render`。安装在两支都完成后开始。首轮终态为 `completed`，图保留首次制页模型节点的 `OUTPUT_TRUNCATED` 失败状态和自动重试。将时间轴回到并行时点时，两支仍显示执行中，尚未出现安装节点。 [首装汇合](terminal-install-join.png) · [终态连线](terminal-graph-dom.json) · [并行时点回放](replay-parallel.png)
- 首轮决策 `VERIFY_AND_VIEW` 的实际来源为 `kernel`，界面显示「默认安排」。修正轮决策 `VIEW_DELEGATED` 的实际来源为 `model`，界面显示「模型建议」，终态同为 `completed`。 [两轮记录](final-runs.json) · [修正轮来源截图](repair-terminal-graph.png)

## 契约 4/4 与实点首败

首版的 4/4 是四个独立业务契约场景通过。首版制页检查记录了 `boardView` 查询和可见控件，实际执行的页面命令列表为空。Chrome 首验从空盘点左侧「加一分」，真实命令成功，页面查询读回 `1:0`。继续点右侧「加一分」时按钮禁用，实点流程停在这里。 [契约对照](../../../../tmp/route-real-chain/handoff/projects/p_20261223_be09e8/kernel/ecdbd92c-afd0-487e-9bbc-dd4cde845590/comparison.json) · [首版制页检查](../../../../tmp/route-real-chain/handoff/projects/p_20261223_be09e8/kernel/ecdbd92c-afd0-487e-9bbc-dd4cde845590/ui-check.json) · [实点首败截图](scoreboard-first-blocker.png)

首版生成的页面脚本通过 `c.target` 判断已有盘命令是否可用。运行时 `caps` 对已有盘可用命令返回 `ids: [1]` 和 `availability: "select-record"`。脚本读到 `c.target` 为 `undefined`，随即禁用了本来可用的按钮。此时 V1 已首装，`canResumeView` 为 `false`。沿用 Studio 的现有反馈入口，只提交一次**人工技术提示**，明确指出真实接口形状、记录 `_id` 和既有动作绑定。模型生成 `presentationOnly` 预览，保存原 V1 契约哈希及原始试用比分 `1:0`。这次复验的结论限于人工引导后生成的预览，通用根因的修复由 A 组另行验证。 [运行时能力响应](scoreboard-first-blocker.json) · [人工技术提示原文](repair-request.json) · [修正轮响应](repair-result.json)

修正后的真实 Chrome 操作和服务端读回一致。双侧分别加减各一次以上，两侧到零时各自减分禁用。比分为 `1:2` 时刷新仍为 `1:2`，点「清零」后两侧为 `0:0`，再次刷新保持 `0:0`。复验期间新增模型请求为 0。修正界面保留为待采用的 V1 预览供试用。 [逐步命令与查询记录](scoreboard-exercise.json) · [比分刷新截图](scoreboard-after-refresh.png) · [清零后再刷新截图](scoreboard-reset-refreshed.png)

## 实际用量

| 轮次 | 实际请求 | 输入 tokens | 输出 tokens | 总 tokens | 实际重试 |
| --- | ---: | ---: | ---: | ---: | --- |
| 从原话首装 | 4 | 18,019 | 66,982 | 85,001 | 首次制页在 32,768 输出 token 截断，产品自动以 `low` 重试一次 |
| 人工技术提示后修正界面 | 2 | 12,989 | 4,871 | 17,860 | 0 |
| 合计 | **6** | **31,008** | **71,853** | **102,861** | **1** |

传输记录、模型用量和协作图中的六个真实模型节点逐条对账。终态查看、时间轴回放、试用、刷新和交接读回均产生零额外模型请求。 [逐请求计量](model-usage.json) · [关闭记录](../../../../tmp/route-real-chain/transport.jsonl)

## 交接与可复制方式

- 实际项目数据目录为 `E:/AISEP_New/tmp/route-real-chain/data/projects/p_20261223_be09e8`。固定交接副本为 `E:/AISEP_New/tmp/route-real-chain/handoff/projects/p_20261223_be09e8`。
- 稳定项目 ID 为 `p_20261223_be09e8`。首轮协作运行 ID 为 `07e3514f-50d3-423d-96b2-8b38c46949d8`。修正轮运行 ID 为 `cd97d559-acc3-473b-83af-9297b5f7da18`。
- 将固定副本整目录复制到最终 Studio 数据根的 `projects/p_20261223_be09e8`，同时带入 `kernel/previews`、`kernel/orchestration`、会话与试用库。可用 `tmp/swarm-work/run-inputs.mjs` 的 `copySyntheticProject(source, target)` 逐文件校验。最终库已有同 ID 时保留现场，读取现有记录核对。清单共 29 项，3 份 SQLite 的 `PRAGMA quick_check` 都为 `ok`。 [交接清单](handoff-manifest.json)
- 4413 从交接副本另行复制后冷启动。GET 读回的两轮记录与原数据一致，Chrome 可切换两轮来源，首轮 9 条边齐全，修正预览恢复到 `0:0`，双侧加分可用。支持运行深链的最终前端可用 `/?project=p_20261223_be09e8&view=collaboration&run=07e3514f-50d3-423d-96b2-8b38c46949d8`。 [交接冷启动读回](handoff-reopen.json) · [冷启动预览](handoff-preview.png) · [冷启动首轮图](handoff-first-run.png)

已直接向环境组交接真实数据目录、固定副本路径、项目 ID、两轮运行 ID 和复制方法。环境组已将项目加入 4409。对该服务只用 GET 核对了同一项目的两轮记录、首装的两个前序和待采用的 V1 界面预览。试验与交接文件留在本回执目录及 `tmp/route-real-chain/`，产品文件未修改。 [4409 只读核对](handoff-4409.json)
