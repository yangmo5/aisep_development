# 留言板阶梯的生成传递与跨业务复验

## L2 独立文本边界

用实发恢复轮冻结的契约与已归一的独立预期走 `verifyExpectations`。原预期严格通过 4/5 个场景。第 5 个场景先成功提交 500 个 Unicode 码点并读回，接着把实际只有 491 个码点的文本当成越界反例。该次写入成功，造成第 3、4、6、8 步分歧。修正只恢复反例文本长度到 501。原 `TYPE`、调用及身份、预期记录和后续精确读回均保留。运行内核得到 `TYPE`，库状态摘要未变，严格通过 5/5。原契约、输入、预期和两份对照文件哈希逐项相同。回放使用一次归档答复，契约作者纠正和真实模型请求各 0 次。[现场对照](../live/l2-boundary-control.json) · [新版回放](../../../../tmp/board-cycle-transfer/live-l2-boundary-ygw2Go/report.json)

新的独立验收草稿可在公开 text 入参和预期读取字段写 `{"$textLength":501}`，解析阶段确定性展开为等长的 x。验收原作者仍给出调用、身份、期望和结果。用于旧字面量的更正要求同一有权调用人、同一插入命令、其余参数相同、精确达到公开上限的成功样例、前后相同的精确读回，以及能从重复文本证实少写了一段。更正保留原拒绝码，整场严格复验后才采用。若整场仍失败，记录样例诊断并保留拒绝和读取分歧。[草稿解析](../../../../code/kernel/gen/expectation.mjs#L109) · [样例更正](../../../../code/kernel/gen/expectation-samples.mjs#L80) · [回放脚本](live-l2-boundary-replay.mjs)

## L0 路由与 L2 首败

- L0 的两份原答均越过了 `TURN_PLAN_INVALID`。首答和纠偏共用同一计划形状。归档的合法 `capability` 归一为 `use`，未知能力、重复任务、冲突字段和无效依赖仍会拒绝。下一处真实原稿缺口是写入成功断言漏掉编号。只从原答后续的精确读取断言补编号的合成对照，两份契约均自测通过。归档 HTML 的真实 Chrome 检查仍因启动零查询失败，页面含事件属性且缺业务脚本。生成链路已把实际诊断和已检查契约送给原有制页入口。[回放](../../../../tmp/board-cycle-transfer/live-l0-OcFBXm/report.json) · [脚本](live-l0-replay.mjs)

- L2 的原话和两条实答明确了待审核、审核通过后的可见范围和作者删除。题卡中预设的驳回及其可见性仍未明确。两份原答原样回放保留了首败。第一次驳回前，老师能从待审核查询读取编号 2。第一次操作后，老师的两个授权查询均读不到同一编号，重复操作因此返回 `TARGET`，库未变。首稿预期 `GUARD`。第二份原答在 JSON 位置 1126 语法失败，产品计量记录 `finish=stop`。[首败回放](../../../../tmp/board-cycle-transfer/live-l2-first-wqsSJO/report.json) · [脚本](live-l2-first-replay.mjs) · [实发计量](../live/usage.json)

- 两次实际送往契约作者的回放输入逐题保留原问和实答，去掉未引用的候选项。提示要求问题中的预设由原话或实答支持。已知题卡问题传到独立验收时带来源类型，单独引用问题无法支持断言，问题仍可解释对应实答。旧归档中缺少来源类型的历史按原格式读取。此轮证明了输入传递和来源校验，模型能否在新版提示下首稿只交已确定的动作，仍需实发确认。[生产入口](../../../../code/kernel/gen/pipeline.mjs#L669) · [定向测试](../../../../code/kernel/test/turn-plan-protocol.test.mjs#L130)

## 角色保留修复前的跨业务复验

隔离 React Studio、真实 Chrome 和原生 Kernel 各跑 1440×900 与 1280×800。契约和首版 HTML 来自历史 K5 的真实模型答复，独立期望是按冻结原话写的合成夹具。这两次浏览器复验真实模型请求 0 次。两条复跑路径各含原型、身份切换、拒绝和刷新读回。[1440×900](../../../../tmp/board-cycle-transfer/react-Unql8T/report.json) · [1280×800](../../../../tmp/board-cycle-transfer/react-2syIlw/report.json) · [脚本](react-replay.mjs)

- 报名 L0/L1 通过。两人共享名额，旧版拒绝第三人并保留输入。改口预览保留两条记录，第三人可以报名，第四人被拒。刷新恢复同一预览，放弃后重新读到旧数据和旧规则。原版、预览、放弃后的 iframe HTML 哈希一致。[预览截图](../../../../tmp/board-cycle-transfer/react-Unql8T/signup-03-preview.png)

- 报修 L0 跑通。重复结单实际被 `GUARD` 拒绝，同一编号由授权身份回读，刷新保留试用身份。旧归档页面仍显示已结单入口。L1 的独立验收 10 步通过，Studio 保留门槛返回 409 `BUSINESS_REGRESSION`，原记录及页面保持。该检查把含身份判断的整个 `or` 算给每个角色，因维修员分支收紧同时要求员工提供权限变化的正例。该处在授权的生成目录之外。[保留门槛](../../../../code/agent-v1/server/core/kernel-preservation.mjs#L69) · [拒绝截图](../../../../tmp/board-cycle-transfer/react-Unql8T/repair-failure.png)

## 改动范围与复验记录

[expectation-samples.mjs](../../../../code/kernel/gen/expectation-samples.mjs)、[expectation.mjs](../../../../code/kernel/gen/expectation.mjs)、[pipeline.mjs](../../../../code/kernel/gen/pipeline.mjs)、[prompts.mjs](../../../../code/kernel/gen/prompts.mjs)、[route-turn.mjs](../../../../code/kernel/gen/route-turn.mjs)，以及 [expectation-samples.test.mjs](../../../../code/kernel/test/expectation-samples.test.mjs) 与 [turn-plan-protocol.test.mjs](../../../../code/kernel/test/turn-plan-protocol.test.mjs)。

定向运行覆盖独立验收、计划、界面指导、意图和领域词守卫，272 通过，0 失败，0 跳过。[定向日志](../../../../tmp/board-cycle-transfer/targeted-boundary.log)

Ramanujan 已收到隔离候选所需的生成文件和归档复跑入口。新版产品实发由其负责。

## L2 旧版对照保留可实测的步骤

23:24 实发归档保留旧普通角色，只新增审核角色。独立验收 8 个场景已全过，旧用例 `everyoneSeesAllMessages` 第 3 步仍因缺少新旧对照被拦。新版核验场景 `approval_visibility` 在第 9 步第一次用到旧版无法表示的角色，但第 5 步已有可比的精确详情读回。旧版读取到了该记录，新版独立验收要求此时读不到。整组送入旧版会在契约校验阶段失败，前 8 步一并丢失。[归档失败](../../../../tmp/board-cycle-live/run-20261223-232410/studio/projects/p_20261223_b7f6c5/kernel/e531217d-96f1-4798-8c7f-6adb9283351f/preservation-failure.json) · [修复前复现](../../../../tmp/board-cycle-transfer/live-l2-preservation-before.json)

[保留检查](../../../../code/agent-v1/server/core/kernel-preservation.mjs#L41) 只把兼容前缀送给旧版，保持同一初始数据、身份、先后与预期。遇到旧版未知角色或接口即停止旧版对照，后续仍全量在新版独立验收。历史用例继续完整跑；每个变化仍须匹配原话支持的独立对照，读权限扩大仍须匹配记录及访问范围。按原样重放留档用例，46 个历史步骤保持，12 个变化有对应证据，合并后 22 个场景全过。新增反例证明未知角色与新增命令后的步骤均不能补作旧版证据。[修复后回放](../../../../tmp/board-cycle-transfer/live-l2-preservation-after.json) · [回放脚本](../../../../tmp/board-cycle-transfer/live-l2-preservation-prefix.mjs) · [回归](../../../../code/kernel/test/role-preservation.test.mjs#L74)

23:21 的原始失败继续保留。改口指引要求保留既有普通角色 ID、已承诺的读写路径和同记录的前后对照。称谓细化使用显示名，新职责有依据才新增角色。没有归属依据时保留待确认。同一对象的多个查询，独立验收按公共列表、本人记录、办理队列各自承诺对照。[旧角色替换失败](../../../../tmp/board-cycle-live/run-20261223-232100/studio/projects/p_20261223_b7f6c5/kernel/7c09a864-23d5-4900-acdd-7f5185b0e53b/preservation-failure.json) · [改口指引](../../../../code/kernel/gen/prompts.mjs#L74) · [独立验收指引](../../../../code/kernel/gen/expectation.mjs#L36)

## 修复后双尺寸 Chrome 复跑

隔离 React Studio 的 1440×900 与 1280×800 都通过报修和报名 L0/L1。报修改口后，另一维修员能读到旧编号，其他员工依然读不到。独立场景同时覆盖列表与详情，并核对相同目标再次结单从旧版 `TARGET` 变成预览的 `GUARD`，两次拒绝都无写入。第一次复跑独立夹具缺列表对照，第二次缺另一维修员的拒绝对照，两次拦截均保留。报名预览仍保留原两条记录并增加一个共享名额。两案均核对身份、实际拒绝、回读、预览刷新以及放弃恢复，并验证原版、预览及放弃后的 iframe HTML 哈希一致。归档与合成夹具回放，真实模型请求零次。[1440×900](../../../../tmp/board-cycle-transfer/react-bWSZsz/report.json) · [1280×800](../../../../tmp/board-cycle-transfer/react-VBnWnW/report.json) · [缺列表对照](../../../../tmp/board-cycle-transfer/react-GJ2Vl2/report.json) · [缺拒绝对照](../../../../tmp/board-cycle-transfer/react-oPgsaK/report.json)

## 提交回执和最终业务结果

V3 归档的列表按查询显示待审，提交处理函数却在重新读取前播报“留言已发布”，读回失败的文案也宣告已发布。[状态文字](../../../../tmp/board-cycle-live/run-20261223-233036/studio/projects/p_20261223_b7f6c5/kernel/70d2b547-9770-44b7-b370-04b6eb732c8b/ui/index.html#L604) · [提交回执](../../../../tmp/board-cycle-live/run-20261223-233036/studio/projects/p_20261223_b7f6c5/kernel/70d2b547-9770-44b7-b370-04b6eb732c8b/ui/index.html#L1212)

共享制页指引以授权读回确认结果。待处理时提示已提交、等待处理，状态未知时只确认提交。读回确认生效后，才宣告发布或完成。定向覆盖直接交首版页面和独立制页的提示。既有 V3 HTML 保留原件，未用真实模型验证新文案。[共享指引](../../../../code/kernel/gen/prompts.mjs#L93) · [首版入口测试](../../../../code/kernel/test/turn-plan-protocol.test.mjs#L57) · [制页指引测试](../../../../code/kernel/test/ui-guidance.test.mjs#L60)

最终定向 58 通过，`npm run test:kernel` 974 通过，均无跳过。`git diff --check` 退出 0，仅有换行转换提醒。跨仓 `npm test` 由另一个终端负责。[定向日志](../../../../tmp/board-cycle-transfer/final-feedback-targeted.log) · [Kernel 全量日志](../../../../tmp/board-cycle-transfer/final-kernel-feedback.log)
