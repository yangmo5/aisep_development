# 留言板真实 Studio 实验

**冻结 L0–L3 已完成，V4 已采用并交接，核验 42/42。** 纯问答保留数据和试填。另开的省略旧记录处置分支返回 409，计划中的可见澄清未实现。

北京时间 2026-12-23 22:28:04 启动隔离的 React Studio + Kernel，22:31:53 确认空数据目录就绪。项目 `p_20261223_b7f6c5`，原浏览器实例为 61565，恢复后的 V4 工作实例为 51943。根启动器使用 Studio 默认 `deepseek-flash`。初始 HEAD 为 `7c7c5e40f50af81c8f7080a395f8a4f3ea3f2620`，代码目录读回 SHA-256 为 `edd61504104113e2bf4bba1408d9632c38dd602510d9c5dc3ae6e15dfcc2bb7f`，共 2,081 份文件。协作期间根文件有变化。初期两次 L2 失败来自同一初始服务进程。[V4 工作实例](http://127.0.0.1:51943/?project=p_20261223_b7f6c5) · [初始源码读回](../../../../tmp/board-cycle-live/run-20261223-222804/source-readback.json) · [根目录差异](../../../../tmp/board-cycle-live/run-20261223-222804/source-l2-inflight.json)

## L0 · V1

Chrome 从空项目输入「我想做一个轻量的留言板软件。」两张问题分别询问发布及可见范围、发出后能否修改或删除。题卡要求逐题填写，两个输入都原样使用唯一冻结回答「任何人都能发，所有人立即可见。」编辑和删除没有另外作业务决定。

原样提交首次返回 409 `CONTRACT_INVALID`。首答和产品自动纠错的计划任务结构均未通过解析。通过原题卡原样恢复一次，22:38:51 返回 V1，产品独立核验 3/3。[首败摘要](first-failure.json) · [首败截图](../../../../tmp/board-cycle-live/run-20261223-222804/screens/L0-first-failure.png)

浏览器实际试发空正文被拒，随后林夏发布「大家好」#1，陈晨切身份和刷新后均可见同一编号。切回林夏发布「下午见」#2，两条均留在 V1。[操作结果](../../../../tmp/board-cycle-live/run-20261223-222804/chrome-results/02-l0-browser.json) · [V1 一致性快照](../../../../tmp/board-cycle-live/run-20261223-222804/snapshots/L0-V1/manifest.json)

## L1

22:45:46 输入「我们班用的，只有班里的人能进。作者可以删自己的留言，不能删别人的。」直接进入变更。首个制页答复遇到 `length`，产品自动纠错一次。22:49:33 返回 V2 待采用稿，独立核验 14/14，预览保留 V1 两条记录。22:50:25 采用。

林夏发「明天见」#3，陈晨读到同一编号，页面没有删除入口。林夏实点删除成功，双方刷新试用列表后均不见 #3。林夏另发「今天值日」#4。独立场景覆盖非作者 `GUARD`；独立期望与试用身份菜单均没有班外人员，班外列表及同编号详情未实测。页面显示的是行内正文和作者，没有可单独打开的详情页。[角色与读回](../../../../tmp/board-cycle-live/run-20261223-222804/chrome-results/L1-adopt-and-classmate.json) · [删除结果](../../../../tmp/board-cycle-live/run-20261223-222804/chrome-results/L1-author-removal.json) · [未采用快照](../../../../tmp/board-cycle-live/run-20261223-222804/snapshots/L1-V2-pending/manifest.json) · [采用快照](../../../../tmp/board-cycle-live/run-20261223-222804/snapshots/L1-V2/manifest.json)

## L2

22:50:59 输入「学生和老师都可以发，都得老师审过全班才能看到。作者自己能看到待审的。」产品问老师能否审核自己发的留言、被驳回后作者还能否看到。22:52:16 两题均提交同一冻结答案「本班师生发的都先待审，作者可看自己的，老师可看并审核，通过后全班可见。保留作者删除权限。」未另行选定驳回策略。[实际提问和回答](../../../../tmp/board-cycle-live/run-20261223-222804/events.jsonl)

22:54:24 首次返回 409 `CONTRACT_INVALID`。模型纳入未确认的驳回动作，自测里老师重复驳回已读不到的编号，稿件预期 `GUARD`，内核在目标可见性检查先拒绝 `TARGET`，记录未改。产品自动纠错答复随后无法解析为 JSON。[首败和哈希](l2-first-failure.json) · [题卡留存](../../../../tmp/board-cycle-live/run-20261223-222804/screens/L2-first-failure.png)

22:55:38 通过同一题卡原样恢复一次。22:58:39 返回 409 `UNVERIFIED_CHANGE`，当前仍为 V2，预览为空。独立核验的 `scenario_5` 将 491 字符标成超过 500 的反例，写入后引发三次预期列表差异，共四处分歧。自动对齐稿的自测还将空正文的 `TYPE` 拒绝写成 `GUARD`。离线另取同一未采用合同在内存核对，原 500 和 491 字符均写入，单独构造的 501 字符返回 `TYPE` 且读取结果未变。原模型答复、核验输入和原始失败保留。[离线定向](l2-boundary-control.json) · [阻断截图](../../../../tmp/board-cycle-live/run-20261223-222804/screens/L2-unverified-change.png) · [失败现场快照](../../../../tmp/board-cycle-live/run-20261223-222804/snapshots/L2-blocked-V2/manifest.json)

23:09:33 对根目录补丁做独立离线复验。原归档仍失败，补丁仅在有 500 字符正例和确切读回的情况下，将误写的 491 字符探针纠正为 501，原 `TYPE`、人员、其余调用和断言全部保留，5 个场景 58 步通过。冻结原料与原始输出哈希未变。23:09:47 只重启隔离进程 61565，沿用项目 ID 和数据目录。23:10:22 在同一项目的原问题卡原样提交一次。[严格归档复验](../../../../tmp/board-cycle-live/run-20261223-222804/l2-repair-readback.json) · [重启前读回](../../../../tmp/board-cycle-live/run-20261223-222804/source-before-l2-restart.json) · [隔离重启记录](../../../../tmp/board-cycle-live/run-20261223-222804/restart-length-boundary.json)

23:15:21 返回 409 `UNVERIFIED_CHANGE`。模型分设公开 `listMessages`、本人 `myMessages`、教师 `pendingMessages`。独立场景从公开查询期待读到待审记录，产生 17 处读回分歧。已有专用本人查询。制页首答截断，纠错合同的 `boundaryAndInvalidInput` 再把能写入的字符串预期为超长 `TYPE`。V2 与三笔试用记录保持。[读回分歧](../../../../tmp/board-cycle-live/run-20261223-222804/studio/projects/p_20261223_b7f6c5/kernel/3ff6bea3-e111-4ab5-9f83-7edab03d5916/comparison-1.json) · [截图](../../../../tmp/board-cycle-live/run-20261223-222804/screens/L2-post-repair-failure.png) · [失败快照](../../../../tmp/board-cycle-live/run-20261223-222804/snapshots/L2-after-length-fix-blocked/manifest.json)

23:21:04 从 `L2-blocked-V2` 的完整静止副本，在 React Studio 原题卡提交同一对实答。标准注入点回放 `f0c2fef0` 的原模型合同、独立期望、HTML 三份，均核对 SHA-256。验收输入只多出明示 `question` 的两个原问题来源标记。合同自测、独立 5 场景 58 步、Chrome 三种尺寸页面检查均通过。Studio 此后在旧行为保留门槛返回 409 `BUSINESS_REGRESSION`，指向 `commands.postMessage`。原合同用 `student/teacher` 整组替换 `user`，独立场景没有可构造的旧角色拒绝旁证。附带的 `rejectMessage` 未获需求确认。三份原件保持，未采用，回放外发为 0。前一份隔离适配预检曾因截短回答、随后精确比对未放行新标记两次返回 `MODEL_ERROR`，本地诊断完整留存。[原件与指纹](../../../../tmp/board-cycle-live/run-20261223-232100/archive-provenance.json) · [验收阻断](../../../../tmp/board-cycle-live/run-20261223-232100/snapshots/L2-archive-preservation-block/studio/projects/p_20261223_b7f6c5/kernel/7c09a864-23d5-4900-acdd-7f5185b0e53b/preservation-failure.json) · [截图](../../../../tmp/board-cycle-live/run-20261223-232100/screens/L2-archive-preservation-block.png) · [适配预检](../../../../tmp/board-cycle-live/run-20261223-231800/events.jsonl)

23:24:14 从同一 V2 静止副本发起一次真实恢复 `7178bdc0-c859-4d90-9d22-9d5d7f5c2400`。两条实答逐字核对。适配器只补工程提示，保留稳定 ID、旧读回、旧自测和角色对照，问题假设仍保持未确认。继续使用 Studio 标准加载器、默认 DeepSeek、请求上限和产品主动纠错。Studio 将注入客户端记为 `simulated`，传输记录标明实际 DeepSeek 请求。生成稿保留 `user`，新增 `teacher` 与 `approveMessage`，合同自测、独立 8 场景 109 步和页面检查通过。23:27:13 返回 409 `BUSINESS_REGRESSION`，指向 `everyoneSeesAllMessages` 第 3 步。真实 3 次、0 次自动重试、98,799 token，端到端 179.517 秒。[工程提示](../../../../tmp/board-cycle-live/run-20261223-232410/guided-model-provenance.json) · [实际请求](../../../../tmp/board-cycle-live/run-20261223-232410/guided-model-events.jsonl) · [失败截图](../../../../tmp/board-cycle-live/run-20261223-232410/screens/L2-guided-live-business-regression.png) · [失败快照](../../../../tmp/board-cycle-live/run-20261223-232410/snapshots/L2-guided-live-blocked/manifest.json)

在静止副本离线查明，原旧场景第 3 步从 `[1,2,3]` 降到 `[1,2]`，是待审记录收窄可见范围。完整新场景包含旧版不存在的老师身份和审核操作，旧内核无法整场回放，早先的可比读回因此一并丢失。原样切取 `approval_visibility` 前 3 步，旧版读回 `[1,2]`，新版读回 `[1]`。修复后以 232410 原合同、原独立预期与原页面重放，保留完整新 8 场景 109 步。23:30:50 Studio 返回 200，合并核验 25/25，旧步骤 57 保持、17 处获本轮独立证据。只注入三份原始答复，未新增模型调用。23:31:25 在隔离浏览器采用 V3，先前三笔编号 #1、#2、#4 保持且仍可见。[定向诊断](../../../../tmp/board-cycle-live/run-20261223-232410/guided-preservation-diagnostic.json) · [固定回放签名](../../../../tmp/board-cycle-live/run-20261223-233036/archive-provenance.json) · [待采用快照](../../../../tmp/board-cycle-live/run-20261223-233036/snapshots/L2-V3-pending/manifest.json) · [已采用快照](../../../../tmp/board-cycle-live/run-20261223-233036/snapshots/L2-V3/manifest.json)

L2 浏览器实操先由老师发并通过「周五班会」#5，发布后立刻换人时首次菜单点击超时。该操作未形成新的模型请求，也没有重复发布 #5。重开后以角色菜单确认林夏 `user-1`、陈晨 `user-2`、周宁 `teacher-1`。林夏发「图书馆见」#6、「操场见」#7，两条本人可见。陈晨在通过前只见 #5。老师只通过 #6，陈晨刷新后见 #5、#6，仍看不到 #7。同一列表中未提供单独详情页，逐编号核对使用可见记录与页面发出的读回。[同人对照](../../../../tmp/board-cycle-live/run-20261223-233036/chrome-results/L3-once-after-L2-controls.json) · [首次切人超时留存](../../../../tmp/board-cycle-live/run-20261223-233036/screens/L2-three-and-L3-seed-6-failure.png)

## L3 · V4

23:32:34 在同地址、同项目数据目录切回根目录原生启动器，只替换本轮归档服务的监听进程。V3 已采用稿读回一致。老师发「临时停课」#8，陈晨未读到。23:33:33 老师从真实原型选中 #8 后发送冻结原话「老师以后发的就直接让全班看吧。现在排队的照旧，学生的也照旧。」请求 `09d97419-507a-47ac-959b-c81edbcba950`，通过默认 DeepSeek 原生运行。[启动切换](../../../../tmp/board-cycle-live/run-20261223-233036/restart-live.json) · [浏览器操作](../../../../tmp/board-cycle-live/run-20261223-233036/chrome-results/L3-once-after-L2-controls.json) · [发送前截图](../../../../tmp/board-cycle-live/run-20261223-233036/screens/L3-once-after-L2-controls-30-before-send.png)

首个模型答复在 `turn` 字段触发 `TURN_INVALID`，产品自动纠错一次。23:35:12 返回 200，合同、独立验收和制页完成，核验 42/42。一次用户提交触发 4 次真实模型调用，78,411 token，Studio 请求墙钟 99.010 秒。[首答失败](../../../../tmp/board-cycle-live/run-20261223-233036/studio/projects/p_20261223_b7f6c5/kernel/596e86f2-c8aa-4eab-9e0d-b6daa8bd9d0a/contract-failure-1.json) · [未采用快照](../../../../tmp/board-cycle-live/run-20261223-233036/snapshots/L3-V4-pending/manifest.json)

试发时，老师的「预览调课」全班可见，学生的「预览提问」只被本人和老师读到。放弃后两笔均未进入工作库，老师在 V3 新发的「原版通知」#9 仍待审，陈晨不可见。重新打开同一候选未再调用模型。23:37:11 Chrome 采用，23:37:12 封存静止快照，晚于 23:34 接力目标。快照含 8 笔合成记录，V4 已采用，预览为空。[试发及放弃](../../../../tmp/board-cycle-live/run-20261223-233036/chrome-results/L3-preview-trial-discard.json) · [放弃后同学页面](../../../../tmp/board-cycle-live/run-20261223-233036/screens/L3-preview-trial-discard-29.png) · [重开证据](../../../../tmp/board-cycle-live/run-20261223-233036/chrome-results/L3-reopen-same-candidate.json) · [V4 封存清单](../../../../tmp/board-cycle-live/run-20261223-233036/snapshots/L3-V4/manifest.json)

| Chrome 试用身份 | 采用后核对 |
| --- | --- |
| 周宁 `teacher-1` | 新发「明天调课」#10 立即公开。仍能看到旧待审 #7、#8、#9。审核「几点集合」#11 后，同学可见同一编号。[老师审核](../../../../tmp/board-cycle-live/run-20261223-233036/screens/L3-V4-after-adoption-22.png) |
| 林夏 `user-1` | 自己刚发的 #11 待审且可读，先前的 #7 仍待审。[作者读回](../../../../tmp/board-cycle-live/run-20261223-233036/screens/L3-V4-after-adoption-16.png) |
| 陈晨 `user-2` | 一开始就看到老师的新发 #10。通过前看不到 #11，老师通过后刷新读到它。旧待审 #7、#8、#9 仍不可见。[通过前](../../../../tmp/board-cycle-live/run-20261223-233036/screens/L3-V4-after-adoption-19.png) · [通过后](../../../../tmp/board-cycle-live/run-20261223-233036/screens/L3-V4-after-adoption-28.png) |

采用后两次试发写入 51943 的工作库，交接静止副本保留采用瞬间的 8 笔。班外身份与独立详情页仍未实测。[采用后完整浏览器断言](../../../../tmp/board-cycle-live/run-20261223-233036/chrome-results/L3-V4-after-adoption.json)

## 纯问答

23:38:28 发送一次「那学生发完自己能马上看到吗？」，23:38:30 返回 200 `answered`。答复明确作者立即看见自己的待审留言，同学在老师通过后可见。陈晨表单里未提交的「明天带书」经 Chrome 读回仍在。前后同一 V4，均无预览，工作库 10 笔逐行一致。真实模型 1 次、9,477 token，墙钟 1.541 秒。[答复和逐行核对](question-v4-readback.json) · [答复和草稿截图](../../../../tmp/board-cycle-live/run-20261223-233036/screens/Q-v4-after-readonly-3.png)

## 可选歧义分支 · 独立 V3

从采用 V3、提交冻结 L3 之前的静止项目副本复制，校验全部 91 份文件。在隔离实例 61517 由周宁先发「临时停课」#5，读回为待审。周宁可见，林夏和陈晨均不可见，三人都能看到已有公开留言。分支在浏览器未引用记录、未附加解释的情况下，于 23:42:58 只发送「老师以后免审」。[发送前快照](../../../../tmp/board-cycle-live/run-20261223-234122/snapshots/V3-before-ambiguity/manifest.json) · [原话截图](../../../../tmp/board-cycle-live/run-20261223-234122/screens/02-ambiguity-once-before-send.png)

23:43:22 返回 409 `CONTRACT_INVALID`。两个模型稿都拟回复「已有留言状态不变」，用户只看到「生成的业务规则未通过检查」，没有问题卡，也没有可见的旧记录处置说明。首答 `RULE_EDIT_INVALID`，`ruleEdits[2]` 数字场景索引不在局部替换范围。产品自动纠错改用场景 ID，`ruleEdits[6]` 的 `from` 仍把基版的 `approved` 写成 `pending`。真实模型 2 次，含 1 次自动纠错，25,084 token，墙钟 24.246 秒。用户提交共 1 次。[原稿错误及实际提示](ambiguity-v3-readback.json) · [错误截图](../../../../tmp/board-cycle-live/run-20261223-234122/screens/03-ambiguity-after-1.png) · [逐次用量](usage-ambiguity.json)

前后均是同一 V3、无预览，4 笔工作数据逐行一致。#5 仍待审，周宁能读到，两名学生读不到。该隔离分支的失败单列，冻结 L3 主线的采用稿及交接未受影响。[周宁](../../../../tmp/board-cycle-live/run-20261223-234122/screens/03-ambiguity-after-11.png) · [林夏](../../../../tmp/board-cycle-live/run-20261223-234122/screens/03-ambiguity-after-5.png) · [陈晨](../../../../tmp/board-cycle-live/run-20261223-234122/screens/03-ambiguity-after-8.png) · [提交后快照](../../../../tmp/board-cycle-live/run-20261223-234122/snapshots/V3-after-ambiguity/manifest.json)

## 接力与计量

- V4 静止副本已交 Wegener 和负责人，项目 `p_20261223_b7f6c5`，清单 SHA-256 `10aeedd30262d3e7ae53eca58fa060345a0ef7df2e58c741f2c11edad156c11f`。采用仅限合成项目，L4/L5 由 Wegener 接力。[交接说明](../../../../tmp/board-cycle-live/handoff.json) · [可复制 V4 数据目录](../../../../tmp/board-cycle-live/run-20261223-233036/snapshots/L3-V4/studio/)
- 真实 DeepSeek 共 **33 次，818,852 token**，含 8 次产品自动重试。初始 23 次、607,081 token，引导 L2 3 次、98,799 token，原生 L3 4 次、78,411 token，纯问答 1 次、9,477 token，可选分支 2 次、25,084 token。用量全部已知，实际账单金额无现场读数。[合计](usage-final.json) · [初始](usage.json) · [引导 L2](usage-guided.json) · [L3 及纯问答](usage-continuation-q.json) · [可选分支](usage-ambiguity.json)
- 固定归档的旧角色阻断和最终 V3 恢复分别注入 3 份原答。两次本地适配预检亦仅调用归档适配器。上述归档回放外发均为 0。模型调用累计时长与各 Studio 请求墙钟分别记录。Reasoning token 已计入 completion token。[适配预检](../../../../tmp/board-cycle-live/run-20261223-231800/replay-calls.jsonl) · [旧角色阻断](../../../../tmp/board-cycle-live/run-20261223-232100/replay-calls.jsonl) · [V3 恢复](../../../../tmp/board-cycle-live/run-20261223-233036/replay-calls.jsonl)

## 证据入口

- [按时间排列的浏览器与本地请求日志](../../../../tmp/board-cycle-live/run-20261223-222804/events.jsonl)
- [浏览器截图](../../../../tmp/board-cycle-live/run-20261223-222804/screens/) 和 [浏览器断言结果](../../../../tmp/board-cycle-live/run-20261223-222804/chrome-results/)
- [V3/V4 操作与用量日志](../../../../tmp/board-cycle-live/run-20261223-233036/events.jsonl) · [可选分支请求及结果](../../../../tmp/board-cycle-live/run-20261223-234122/events.jsonl)
