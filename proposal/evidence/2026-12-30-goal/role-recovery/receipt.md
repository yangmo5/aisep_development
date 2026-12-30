# H5 L2 新角色命令补验回执

## 已实现与仍阻塞

原 [L2 首次失败](../board-round3/receipt.md) 为 `commands.deleteMessage / teacher / UNVERIFIED_ROLE`：老师删除他人有拒绝样例，删除本人缺正例，独立补验焦点又没有旧作者授权 s6。旧规则为作者只能删除自己的留言；本轮实答区分老师与学生，并说明两者都可发言。旧终态及失败候选均保留，复验使用 [SQLite 一致副本](copy-inspection.json)，数据库 `quick_check` 均为 `ok`。

`expectation-role-evidence.mjs` 仅复用历史已通过且可重新执行、来源真实、相同命令和守卫/效果、对同一目标有删除前后读回的证据；新增字段仅在整行删除的写集合中作兼容。旧授权只成为待复核依据，不自动授予新角色。补验实际执行新角色的本人成功和他人拒绝，并由看不到候选角色表、守卫和验收结果的独立来源复核核对旧授权、新角色业务身份、命令效果/范围及每条本轮原话；后续收回优先，读取不等于执行。不支持的命令效果、缺失前后读回或无法核实的来源继续阻塞。当前仅实现了可核实的**目标删除**，不能声称覆盖所有命令。

两次真实模型调用使用标准加载，模型为 Studio 的 `deepseek-flash`，均无重试，共 23,966 token、墙钟 59.359 秒。第一条模型补验生成的 5 个新场景全部经真实 Kernel 回放通过，包括老师本人删除和他人拒绝；[更正后的统计](archived-live-corrected-summary.json)由保留的原响应、追加计划和比较文件计算。原 [统计](archived-live-review.json)的 `addedPassed` 固定查了手写对照场景名，且 `originalDiagnostic` 被原地更新，故不得使用那两个字段判断原始结果；原文件未覆盖，原始诊断见 [离线回放](archived-candidate-replay-v2.json)。

第二次真实来源复核最初返回 `SOURCE_REVIEW_UNGROUNDED`：它给与本次目标无关的班外角色返回空效果，旧解析却要求所有角色重复删除效果。现仅允许其他角色的拒绝或未知使用空效果，逐字引用仍须真实；目标角色的授权效果仍须严格一致。对**原样保存的模型回答**再次离线复核后，结果为 `SOURCE_REVIEW_INCOMPLETE`：老师政策没有逐条处理 s9“现有三条保持可见”的回答。手写添加该判断的控制组通过，只用于定位缺口，不能替代实际独立复核或用户批准。[复核结果与可复验脚本](archived-source-review-recheck.json)。

在手写的补验与来源复核控制下，旧命令缺口可跨过，但完整保持随后停在 `queries.listMessages / teacher / UNVERIFIED_ROLE`；另一个假设读取范围的诊断回放继续停在旧 `memberPostAndRead` 第 5 步：旧流程发布后立即可见，新要求须先审核。[诊断](next-gaps-diagnostic.json)中的读取范围是手写假设，不是独立来源核实。Q4 正在处理其他保持问题，本轮不越界修改。**L2 尚无可采用预览，也未证明完整保持或迁移通过。**

## 浏览器与定向验证

从同一副本用当前 Studio 服务、实际 React 页面和 Chrome，按题卡选择三项**模拟回答**；模型使用先前真实输出的归档桩，不发起模型调用，未执行采用、交付或批准。新服务为本机随机端口，测试结束后关闭。提交真实 HTTP 返回 409，页面显示保持检查失败，原 V2 的 #1–#3 前后及班外拒绝操作后读回一致；班外身份在提交前后读取和删除都返回 `ROLE`。这验证了当前阻塞和保留，不是 L2 成功。[结果](browser-archived-replay-c5045ad0.json)、[复验脚本](browser-archived-replay.mjs)、[提交前](browser-03-simulated-answers-c5045ad0.png)、[失败](browser-04-result-c5045ad0.png)、[失败后班外拒绝](browser-05-outsider-after-c5045ad0.png)。最终副本位于 `tmp/goal-20261230/role-recovery/browser-replay-c5045ad0-fd18-4ec1-820c-e1988bdbf5d2/`，真实失败诊断保留于其项目 `kernel/5b542be4-e85c-417d-a444-63ba9f1e902e/preservation-failure.json`。所有浏览器交互和身份均为模拟；无真人授权。

[定向测试](targeted-tests.txt) 46/46，包含旧授权正例、他人/本人、后续收回、仅有读取权限、旧守卫或效果改变、缺失前后读回以及后续读权限缺口不发布的反例。另有实际模型来源未覆盖 s9、费用案例与旧流程保持阻塞，不能由上述测试数量替代。未跑全量，未推送、发布或操作原项目。
