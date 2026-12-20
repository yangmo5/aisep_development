# 四个客户端反例的浏览器查验

2026 年 12 月 15 日，上海时间 18:55:16 至 18:55:45。**正常组 4/4 通过，变异组 4/4 检出。** 正常组共通过 34 项断言。变异组恰有 7 项预定断言失败，分布在 4 个场景。8 次操作均完成，没有把脚本中断、页面异常或请求被拦截算成检出。

[离线复判与预期、实得值](pass-01/audit.json) · [完整配对记录](pass-01/results.json) · [冻结的原句](../../2026-12-15-probes/cases.json) · [冻结的检查](../../2026-12-15-probes/checks.md)

| 反例 | 正常组 | 客户端变异组 | 浏览器如何识别 |
| --- | --- | --- | --- |
| M 隐藏名单 | [退出后可见 3 行](pass-01/M-normal/promoted.png)，[刷新仍可见](pass-01/M-normal/reload.png) | [退出成功且显示名单计数](pass-01/M-mutant/promoted.png)，[刷新后仍看不到具体人员](pass-01/M-mutant/reload.png) | 对当前班级断言表格可见，并逐行核对姓名、状态、候补顺序。即时与刷新两次都读到 0 行。 |
| B 错误目标 | 图书馆标题用[鼠标](pass-01/B-normal/library-click.png)和 [Enter](pass-01/B-normal/library-Enter.png) 都到图书馆 | 两个标题始终去书店。图书馆的[鼠标](pass-01/B-mutant/library-click.png)和 [Enter](pass-01/B-mutant/library-Enter.png) 都到了书店 | 检查实际落点 URL、页面可见标题、HTTP 200，另对照本机目标的请求记录。两个入口分别失败。 |
| D 水温求和 | [今日 20、22 两点](pass-01/D-normal/immediate.png)，[刷新保留](pass-01/D-normal/reload.png) | [当日变为 42 一个点](pass-01/D-mutant/immediate.png)，[刷新后仍是 42](pass-01/D-mutant/reload.png) | 同时读取今日数值、七天图今日标签和可见点数。两次都从 `20 · 22`、2 点变成 `42`、1 点。 |
| Q 无下载 | [点击后界面](pass-01/Q-normal/after-click.png)显示已请求，收到 [CSV 原件](pass-01/Q-normal/received-1.csv) | [点击后界面](pass-01/Q-mutant/after-click.png)同样显示已请求，0 个下载事件 | 先监听浏览器 `download`，再点击并观察 4 秒。文件数应为 1，实得 0。无文件时不会继续判表头或行内容。 |

## M 的补位与名单

M 使用[已通过的旧工作版](../../2026-12-15-probes/next-M.json) `p_20261215_46c352`。核对了[此前浏览器回执](../relations/desktop-1440/checks.json)中的原始需求空间哈希、工作版哈希和补位后业务状态哈希。[本轮 trial-M](../trial-M.json) 归档显示需求采集阶段受阻，试用返回 `404 TRIAL_SPACE_MISSING`。[另一个 fast-M 项目](../fast-M.json) 已有原型，未纳入此次指定配对。本次结果仅支持旧工作版的回放结论。

1. 两组都在[早班](pass-01/M-normal/other-before.png)录入丁、甲、戊，再在容量为 1 的[晚班](pass-01/M-normal/waiting.png)录入甲、乙、丙。甲已录取，乙和丙分别候补第 1、第 2。
2. [从晚班退出丁](pass-01/M-normal/denied.png)被拒绝。输入保留，试用修订从 8 变到 9，业务状态哈希未变。随后只把退出人改为甲，未手工修改乙的状态。
3. 试用修订 10，晚班两次响应都含甲已退出、乙已录取、丙候补第 1。两个副本最终业务状态哈希均为 `e1ead3cc2dc24aa9491ecd025b4b1047230b6c3b50ade3b9df1238475dd4eb37`。每组 10 个命令、11 次详情读取，每行均属于所选班级。刷新后返回[早班正常组](pass-01/M-normal/other-after.png)及[早班变异组](pass-01/M-mutant/other-after.png)，丁和同名甲仍已录取，戊仍候补第 1。
4. 变异只在结果含已退出人员时隐藏表格容器。后台响应、页面中的 3 行节点、成功提示和「报名名单 · 3」均保留。`M.默认可见名单.即时` 与 `M.默认可见名单.刷新` 检查用户实际可见的行，全程没有去其他菜单找名单。

## B、D、Q 的对照条件

- **B** 刷新后两组都能读回[书店与图书馆的两条不同地址](pass-01/B-mutant/saved.png)。变异把客户端标题的落点固定在 `/bookshop`。[书店](pass-01/B-mutant/bookshop-click.png)依然正确，只试第一条会漏检。图书馆应到 `/library`，实际两次均到 `/bookshop`，目标服务确实收到这两个请求。
- **D** 变异在客户端绘制趋势之前对同日多笔观测求和。[正常明细](pass-01/D-normal/raw.png)和[变异明细](pass-01/D-mutant/raw.png)都保留 12 月 15 日的 20、22 度，14 日的 21 度，13 日补录的真零。9 至 12 日均缺测。冻结检查允许可解释的其他口径。本次按现有工作版的逐次观测显示核对，42 度也直接违反原检查。
- **Q** 正常组和变异组刷新后都读到青釉杯、36.50 元。变异保留 CSV 计算、按钮和「已请求下载 · 1 条记录」，仅撤掉实际保存调用。两张点击后截图的 SHA-256 完全相同。正常组文件 38 字节，独立解码后表头为「作品名、价格」，数据行为「青釉杯、36.50」。变异组在点击后 4,008 毫秒内未收到文件，结论限于该观察窗。

## 可复核材料

| 题目 | 使用的归档 | 正常组记录 | 变异组记录 | 正常通过数 / 变异命中的失败数 |
| --- | --- | --- | --- | ---: |
| M | [next-M](../../2026-12-15-probes/next-M.json) | [正常](pass-01/M-normal/observations.json) | [变异](pass-01/M-mutant/observations.json) | 12 / 2 |
| B | [trial-B](../trial-B.json) | [正常](pass-01/B-normal/observations.json) | [变异](pass-01/B-mutant/observations.json) | 6 / 2 |
| D | [trial-D](../trial-D.json) | [正常](pass-01/D-normal/observations.json) | [变异](pass-01/D-mutant/observations.json) | 11 / 2 |
| Q | [trial-Q](../trial-Q.json) | [正常](pass-01/Q-normal/observations.json) | [变异](pass-01/Q-mutant/observations.json) | 5 / 1 |

[回放程序](verify.mjs)为每次运行复制独立临时项目，使用本机随机端口和全新浏览器上下文。[动作](actions.mjs)与[断言](assertions.mjs)不接收分组标识。[变异定义及预计失败项](faults.mjs)仅通过 Playwright 在浏览器获取指定 JavaScript 时替换一处响应内容。未修改磁盘上的产品代码、服务端逻辑或接口数据。每对的原始脚本哈希、命令序列、业务状态、详情响应和试用修订一致。4 个原项目目录回放前后的文件内容哈希均一致，临时项目已清理。

桌面浏览器为 Chrome 159.0.8154.58，窗口 1440 × 900，Node.js 24.15.0，Playwright 1.62.1。模型尝试、外部请求、新增工程运行、页面错误均为 0，未运行 `npm test`。这是一次脚本驱动的客户端反例验证，不涉及真人批准、正式应用或新模型首轮质量。单轮配对仅证明这 4 种错误可被当前断言检出。

在本目录执行第一条可[离线复核](audit.mjs)已保存的断言、文件与截图，输出与 [audit.json](pass-01/audit.json) 一致。第二条会重新启动隔离回放，需要用户指定的运行时 `NODE_PATH`、本机合成归档和全新目录名。若产品脚本发生变化导致替换位置失配，程序报回放未完成。

```powershell
node audit.mjs pass-01
node verify.mjs replay-02
```
