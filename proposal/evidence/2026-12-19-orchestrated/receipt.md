# 组合业务原型：实现与独立复验 · 2026-12-19

**结论**　现在能用一个项目里的规则控制多步操作，记录、费用和限制不必分别落在三个互不相连的工具里。用原始模型回复建立工作版后，换一组输入，打印单、单间预约和双向调班都能在 Studio 实际写入，也有明确的拒绝。不能据此声称所有新需求都能首试成功。最后一次默认入口的真实请求中，两题直接进入原型，调班仍转交了完整分析；修正后使用原回复回放才通过。

[在本机试打印订单](http://127.0.0.1:4385/?lang=zh-CN&project=p_20261219_35c60e) · [共享琴房](http://127.0.0.1:4385/?lang=zh-CN&project=p_20261219_49291d) · [夜班对调](http://127.0.0.1:4385/?lang=zh-CN&project=p_20261219_762b72) · [当前入口检查](try.json) · [原始题目、可答事实与业务预期](cases.json)

## 测试方式

- 三题都已公开给实现者。刻意选不同的难点：同条记录上的状态和应收、时间与计价联动、两条记录共同改变。没有用这些题更新历史盲测成绩。`natural` 在 `open` 下只发首句，有问题时脚本才补充同一组事实；`unified` 和 `full` 发同一份首句加事实。两种输入不能混算胜率。脚本的回答不是真人决定。
- [旧版对照脚本](baseline.mjs)在隔离目录调用 Studio HTTP。模型为 DeepSeek Flash high，不自动重试，关标题生成。每题最多 10 次、210 秒、已知 token 达 320,000 后不再发起请求。`full` 不带快捷标记。实际首轮可能是问题，未自动决定题面外的政策。超限、超时、提问、转交完整分析与能操作分别记录。
- [后段快捷入口诊断](short.mjs)最多发 3 次真实请求，210 秒，到完整分析边界主动停止。因此这部分的 `blocked` 结合 `fullHandoff` 读，不能说后备流程一定失败。一次错误的预算设置令 `final-unified-*` 在预检查停止，零请求，排除出产品判断。后续 `bench`、`priority`、`rerun` 修正了实验设置。
- [原样回答回放](replay.mjs)替换模型传输，走服务、工作版、试用命令及回读。对照原话另外写预期，使用新记录，不取模型自带样例当判据。每次拒绝比较试用业务数据的 `worldHash`，成功后从服务重读。历史回答按各自版本保留；离线回放的调用计数是命中存档的次数，不产生真实模型请求。[各轮记录索引及用量](usage.json)。

## 为什么不能直接复用原有流程

| 输入 | 旧完整分析 | 旧默认快捷入口 | 旧开放入口只给首句 |
| --- | --- | --- | --- |
| 琴房 | [追问超时与下一单冲突](old-full-piano.json)，2 次 | [重问计价与冲突](old-unified-piano.json)，1 次 | [一问一答后未进试用](first-natural-piano.json) |
| 打印 | [10 次、106,226 已知 token](old-full-print.json)仍未到试用 | [问日结与订单编号](old-unified-print.json)，1 次 | [1 次进原型](first-natural-print.json)，只有流转，无实际页数和收费 |
| 调班 | [9 次、97,092 已知 token](old-full-swap.json)，约 210 秒仍未到试用 | [8 次后未到试用](old-unified-swap.json) | [补事实后未进试用](first-natural-swap.json) |

[删项实验](omissions.mjs)用固定返回，不用真实模型。两个入口各 9 组：[旧版](old-replay.json)只把两份并列声明的 2 组转交完整分析；少一段业务的 10 组仍会生成片面原型。[本轮](release-replay.json)这 12 组均转交，6 组单项请求仍可直接试用。包含「留 5 分钟」「留出 5 分钟」、打印漏金额以及包裹登记后运费没有写回。转交保留原话、已有答案和发现的缺口，部分过长声明只保留摘要。**转交不算完成。**

## 实施者与复核者

根目录执行 Antigravity CLI。指定 `gemini-pro-orchestrator-neon --effort high` 被[本机 CLI 拒绝](implementation.error.txt)。[初轮](orchestrate.json)与[实际执行](work.json)使用 Orchestrator (Neon)，执行轮耗时 1,198 秒。已要求使用 Neon High，但 CLI 不公开执行者具体档位，无法确认。两次成功 CLI 会话分报 35,032 和 1,485,588 token，不与 Studio 用量相加。[Gemini 交接](work.md)是开发者自述，不能当作独立验收。源文件变更见[三阶段差异清单](code-delta.json)。

1. **Gemini 的实现。** 在原有入口加入 [项目规则编译](../../../code/agent-v1/server/core/composable-draft.mjs)、[有限表达式](../../../code/agent-v1/server/core/rule-expression.mjs)、[遗漏提示](../../../code/agent-v1/server/core/coverage-audit.mjs)、[变更预览](../../../code/agent-v1/server/core/composable-change.mjs)，接入原生 AISEP-RDL、试用和工作版。不执行模型给出的 JavaScript。没有另造一份业务存储。
2. **封存后首验。** `candidate` 两种输入共 6 次实验，0 次完成至原型。[首个失败位置](frozen-diagnostics.json)包括拒绝结果的拼写、自动编号、同名输入解析和局部变量作用域。手写用例通过并不代表模型能正确产生可用输入。原始数据：[首句琴房](candidate-natural-piano.json) / [打印](candidate-natural-print.json) / [调班](candidate-natural-swap.json)，[默认琴房](candidate-unified-piano.json) / [打印](candidate-unified-print.json) / [调班](candidate-unified-swap.json)。
3. **Codex 复核和修改。** 统一输入、引用和作用域；写入时验证目标存在且唯一，两行交换不得重叠。对规则草稿检查全部示例；执行异常不能冒充业务拒绝。普通试用不请求模型；只有规则编译或样例失败时才可有一次定向修正。保留动作、权限、字段、检查和预期的结构，不能靠删除动作、删拒绝或把拒绝改为成功通过。固定反馈转换为可放弃的副本，未读取到最近采用的声明时不得回退到旧费率。共享整数运算的交付代码用[真实脚手架测试](../../../code/agent-v1/tests/arithmetic-v2.test.mjs)，没有放宽体积阈值。
4. **再次找反例。** 自带选中一行的检查并不证明检查了周次数；缓冲时间加五分钟并不代表执行了进位计价。[此前会误判的例子](targeted-4.log)已纳入[回归](../../../code/agent-v1/tests/composable-rules.test.mjs)。表达式与检查仍有盲区，不能用模式匹配证明用户整句话都落实了。提示版本由 19 升到 20 还导致[旧单表的紧凑视图丢失](targeted-5.log)。改为按版本族读取已知修订，保留工作版散列匹配；[旧版、未来版、篡改内容与 CSV](../../../code/agent-v1/tests/collection-prototype.test.mjs)均纳入验证。未操作用户旧项目。

## 真实请求与离线复验分开记

| 后段实发 | 琴房 | 打印 | 调班 |
| --- | --- | --- | --- |
| `bench` 开放入口，首句 | [问一次计费](bench-natural-piano.json)，2 次、14,972 token、43.4 秒 | [直接进入](bench-natural-print.json)，1 次、7,602、21.7 秒 | [问一次生效方式](bench-natural-swap.json)，2 次、12,760、34.1 秒 |
| `bench` 默认入口，首句和事实 | [跳回旧问题](bench-unified-piano.json)，1 次、14,553、27.1 秒 | [进入](bench-unified-print.json)，1 次、12,460、14.1 秒 | [进入](bench-unified-swap.json)，1 次、32,166、86.2 秒 |
| `rerun` 默认入口，调整提示优先级后 | [进入](rerun-unified-piano.json)，1 次、29,328、83.9 秒 | [进入](rerun-unified-print.json)，1 次、13,558、18.1 秒 | [转交](rerun-unified-swap.json)，2 次、22,238、39.1 秒 |

中间一轮[琴房](priority-unified-piano.json)同时更新预约并插入清扫记录。自动编号与被更新行的编号冲突，模型修正时丢了更新操作，系统未接受。修正编号作用域后原始回答能编出两张表。最后一次调班的模型先把同一夜录入两次，然后修正时移除重复的匿名准备行，原比较器按步数拒收。现在只在余下所有声明、数值和预期都相同的情况下，允许合并被紧接着带编号重述的相同匿名插入。末次两条回复都原样重放，不把修后结果写回首试，也没有再发一轮收费请求。

- [完整套件前的 10 次原答回放](verified-http.json)包括 Gemini 版曾失败的 6 份，均能安装且所带示例通过。回放器首次和另一个脚本使用相同目录名，在第 4 份因目录存在而停止，[保留部分记录](checked-http.json)，随后换新隔离目录重做。这里只证明能安装。
- [另写操作的 28 步](release-flows.json)：[脚本](independent.mjs)以两条同名打印单检查目标。待印不能直接取走、0 页被拒，7 页收 14 元、另一单不动，重复取走和失效引用均不写。改价使用[一次真实反馈](change-flow1.json)，8.375 秒、3,566 token；[初次实测](flow1-flows.json)和最终离线复验均见已结单仍 14 元、预览中另一单 7 页收 21 元，原版不变。没有代用户采用。
- [最新默认回答的 32 步](release-business.json)：[脚本](repeat-business.mjs)另选日期。预约 14:00–15:30，14:31 离开收 40 元；14:35 不可约，14:36 可约，另一日不受影响，下一单 30 分钟收 20 元。打印 9 步含同名、0 页、重复编号和失效引用。调班 13 步，周一甲、周三乙、周二丙、周四甲：周一与周三任一顺序都被拒，原两行不变；周一与周二可换。锁定、周上限、跨周连晚均有反例。共 14 次拒绝，均与提交前业务数据一致。
- [较早的 5 组回答，48 步](release-bench-check.json)另含同事无权录入。保留[短句版零页实测失败](probes-bench-check.json)：原话没指定正整数，这个版本允许 0 页。补验[负页拒绝](stated.mjs)不能消除零页反例。明确指定正整数的两个默认回复均拒绝 0 页。不同轮次是不同项目，勿把各自能力拼成一个全通过的项目。
- [1440×900](desk6-1440-pass/receipt.json)和[1280×800](desk7-1280-pass/receipt.json)各做 14 次命令，鼠标、键盘、错误恢复、刷新、选择元素、改价预览与放弃。两次[大屏请求](desk6-requests.json)与[小屏请求](desk7-requests.json)各只有 1 次改价命中存档，普通试用无请求。早先[误等列表](desk2-1440-trial/receipt.json)与[未重启测试服务](desk2-1440-review/receipt.json)的失败不覆盖。最后只增加单表历史兼容后，在 4385 以正式启动入口重开三份项目，三页均可读且没有 POST。截图：[计费](desk6-1440-pass/bench-natural-piano-fee.png) · [调班拒绝](desk6-1440-pass/bench-natural-swap-blocked.png) · [改价副本](desk7-1280-pass/reviewed-unified-print-preview.png)。

## 总成本、失败与限制

[用量汇总](usage.json)按所有已保存真实 DeepSeek 实验统计，含失败、开发迭代、基线和 1 次改价，共 146 次客户端尝试，137 次有用量，已知 1,430,647 token，9 次未知。分题墙钟时间相加约 3,210 秒，不能当作用户一次等待时间。脚本 8 次提交澄清事实；无真人首用、采用、批准。供应商计费不详。合成测试、回放和开发协作不计入此合计。

[首轮全量](suite-1.log)有 3 项回归，涉及比例、候补顺序抽取和交付脚手架，另 2 项环境跳过；修复后[定向 47 项](targeted-2.log)通过。[第二轮](suite-2.log)、[第三轮](suite-3.log)、[最后一轮](suite-4.log)分别通过 1,908、1,910、1,911 项，均零失败，每轮 1 项因操作系统拒绝创建测试符号链接而跳过。最后一轮共 1,912 项。

需要继续验证：单房间以外的冲突隔离、同名人员的独立身份、另一用户查看同一条记录、自动推导周次、真实改口后的琴房与调班、正式交付。手写测试能调费率或取消一条限制，不代表模型从反馈就会正确改。未做新的未见题或直连对照，不能宣称已达到泛化目标。`open` 仍为实验选项。保留既有用户授权点。

## 复现

在项目根目录执行，`tag` 每次用新名称，不会覆盖已有试用。以下前三条只使用存档。最后启动的是实际 Studio，只有本机保留这份数据时才能打开以上三个项目。已有对话来自回放，不可用回复下的时间估算模型速度。之后新建项目或发送业务变更按 Studio 正常配置请求模型。

```powershell
$d = 'proposal/evidence/2026-12-19-orchestrated'
$tag = 'local-' + [guid]::NewGuid().ToString('N')
node "$d/repeat-business.mjs" $tag
node "$d/independent.mjs" ("$tag-change") flow1
node "$d/omissions.mjs" current $tag
$env:AISEP_STUDIO_INTAKE = 'unified'
node code/studio.mjs --port=4385 --data-dir=../tmp/orchestrated-1219/ui/try --reuse
```
