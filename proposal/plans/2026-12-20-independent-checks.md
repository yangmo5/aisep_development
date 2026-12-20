# 让项目自己核对业务结果

2026-12-20 · [实发与复验](../evidence/2026-12-19-independent-checks/receipt.md) · [开发总表](2026-12-18-aisep-v2-development.md)

这份文件记录 12 月 19 日主提案第八章第 2 项的实现。目标不是证明整个软件没有错误，而是让用户说过的关键条件能独立于作者举的例子接受检查。用户不需要在原型和另一个“验收台”之间来回切换。

## 设计取舍

1. **先确定要核对什么。** [原话判断](../../code/agent-v1/server/requirements/space/hci/outcome-claims.mjs)只接收来源信息，排除建议、未经确认的回答、助手文字和归档。只处理有限的规则；晚来的明确答案和改口更新预期。数值和预期从原话与已提交的回答得出，不读实现的条件、示例结果或页面描述。先得到应当发生什么，再尝试找到对应动作。
2. **用项目自己的命令和查询验证。** [执行适配](../../code/agent-v1/server/requirements/space/hci/outcome-probes.mjs)按表、键、角色与可见字段绑定，不能用猜测替代必要输入。命令用既有 `trialOperation` 在独立数据中操作。成功要有目标记录可观察的变化；拒绝前后对比整个数据和读回结果。另一笔记录在操作前后保持一致。储存的日期与服务当天分开，固定测试日期不开放给普通试用者。
3. **换版要测已有记录。** [试用生命周期](../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs)依照真实前版，建立旧已办与待办，再调用实际迁移。各试一条到期和未到期的旧记录，被拒者隔一天再试，单独核对旧已办。绑定不到前版不判通过。普通试用、查询和刷新不因此请求模型。
4. **按证据分开显示。** [回执](../../code/agent-v1/server/requirements/space/hci/business-checks.mjs)区分模型自带示例的 `flowCheck` 与独立的 `businessCheck`，绑定用户依据、工作版、模型声明、可见字段、试用上下文和相关旧版。首次建立、修改预览和采用时走既有核对入口。HTTP 查询只读，缺少有效回执或关键观察值不显示通过。中栏[项目理解](../../code/agent-v1/ui/studio/trial-guide.js)按项给出“已核对 / 发现偏差 / 暂未核实”。失败显示实测差异，保留原型；不自动采用、不自动调用模型修复。
5. **不代替用户决定。** 按实际用时收费不蕴含提前释放预约。[统一入口](../../code/agent-v1/server/core/unified-intake.mjs)仅在识别到这类缺口时出题；第一次回答才暴露分歧时，可通过[原有对话链路](../../code/agent-v1/server/core/collection-intake.mjs)补一张问题卡。没有专项实践依据，首项标 AI 建议。已经明确保留或释放则直接核对，不重复问。首日怎么算未能确定时不能猜一个日期通过。

## 本轮验收

| 条件 | 对照或故障 | 证据 |
| --- | --- | --- |
| 首日计入与不计入；日期不是手填天数 | 相邻日期、同一笔隔天、错记录、无变化、旧声明偷换时间来源 | [日期测试](../../code/agent-v1/tests/calendar-rules.test.mjs) · [历史兼容](../evidence/2026-12-19-independent-checks/legacy-final.json) |
| 改 28 为 21，旧待办重判，已办保持 | 另将实现写成 20；用户明确不重判时反向检查。原版与预览各自读取 | [回放](../evidence/2026-12-19-independent-checks/final-http.json) · [模拟换版](../evidence/2026-12-19-independent-checks/fixture1.json) |
| 单价、数量与预约相互独立 | 单价错误、单位不匹配、零值、跳步、14:31 离场释放或保留，未定才问 | [组合测试](../../code/agent-v1/tests/composable-rules.test.mjs) · [错收提示](../evidence/2026-12-19-independent-checks/desktop/1280-price.png) |
| 新行业不增加行业分支 | 从“当天”误进每日计量、等价条件误拦，到新回复动作名变化仍能试 | [入口测试](../../code/agent-v1/tests/register-metrics.test.mjs) · [最终实发](../evidence/2026-12-19-independent-checks/final-live.json) · [同名两件读回](../evidence/2026-12-19-independent-checks/live-desktop/receipt.json) |

## 第二轮 · 组合条件

[来源片段](../../code/agent-v1/server/requirements/space/hci/source-conditions.mjs)和[数量条件](../../code/agent-v1/server/requirements/space/hci/quantity-conditions.mjs)只使用用户说过的话，未命中的句子不由模型的自测宣布通过。明确的单笔数量会改变测试计费时的合法输入。同订单成功后重办、尚未办理时越界、换一笔合法办理分别检查。识别到但无法试办的冲突、例外和多义说法保留为未测，不假装已经执行。[试用结果与限制](../evidence/2026-12-20-coverage/receipt.md)。

## 尚未解决

检查只覆盖识别出的条件。绑定不唯一、依赖多步布置、含例外或未落入现有条件类型，仍可能暂未核实或根本没有相应检查。不能把命令验证当作整套体验或正式交付。下一轮优先衡量缺项、误判和没有依据的通过，再决定是否让上游输出可回指原文的独立业务预期。不要在适配器里继续添加各行业的专用词表。
