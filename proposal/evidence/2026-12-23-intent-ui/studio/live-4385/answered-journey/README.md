# 两个已答题项目的需求到结果核对

2026 年 12 月 23 日 07:03（UTC+8），用两个独立 Chrome 159.0.8154.113 新会话读取 4385，窗口 1440×900。同一个项目来回切换用户版和开发者版，从过程栏打开原型，再打开和关闭生成审阅。两边均为 V1，原型的会话地址、可见内容和按钮状态一致，生成审阅所示契约哈希与当前工作版一致。[计分器](http://127.0.0.1:4385/?project=p_20261222_163582) · [报销本](http://127.0.0.1:4385/?project=p_20261222_760775)

## 原话、选择和规则

两项的原话、四道澄清题、原选项及逐题实答都与其原始归档一致。业务选择的去向显示「已回答」。开发者版显示该版已有的独立检查，计分器 7/7，报销本 5/5，并分别显示「生成界面，初始化检查通过」和「修正界面后，初始化检查通过」。试用和生成审阅均从这一版读取。本轮未重新跑这些独立场景。[计分器工作台](../../../visual/live-trials/answered-journey/20261222230349206/points-r5/02-developer-journey.png) · [报销本工作台](../../../visual/live-trials/answered-journey/20261222230349206/expense/02-developer-journey.png)

- **计分器 Q1。** 11 分、10 平后净胜 2 分、终局锁分的原首项实际标为「AI 建议」，实答显示「与建议一致」，该题没有实践归因。检索区保留「一局怎样判胜」`game-scoring-rules` 2.2.0，标注为「题卡首项 · 供复核参考」并说明实际推荐以题卡为准。题目筛出的 6 项是左右加分、重新开局、当前对局和两项终局约束。首分两条命令只引用原话，未出现在 Q1 筛选中。[原选项与实答](../../../visual/live-trials/answered-journey/20261222230349206/points-r5/q1-question-and-answer.png) · [检索区](../../../visual/live-trials/answered-journey/20261222230349206/points-r5/04-knowledge.png) · [Q1 规则](../../../visual/live-trials/answered-journey/20261222230349206/points-r5/q1-rule-filter.png)
- **报销本 Q1、Q2、Q3。** Q1 实答为任一负责人可处理，显示「选择了其他方案」。Q2 实答为点头后不能再看，Q3 为负责人不提交自己的报销，两题显示「与建议一致」。三个首项都标「AI 建议」。规则数为 2、2、3。`approveClaim` 和 `pendingApprovals` 原契约同时引用三条完整实答，所以每个题目的筛选里都显示这两条，且标有三个引用。`submitClaim` 只随 Q3 出现。逐条核对未发现错绑。共用规则的说明仍按整条规则显示，无法从页面直接看出三条实答各自影响哪一处条件。检索区明确区分纳入复核的金额门槛、可见范围与被排除的表单纠错实践。[Q1](../../../visual/live-trials/answered-journey/20261222230349206/expense/q1-rule-filter.png) · [Q2](../../../visual/live-trials/answered-journey/20261222230349206/expense/q2-rule-filter.png) · [Q3](../../../visual/live-trials/answered-journey/20261222230349206/expense/q3-rule-filter.png) · [检索区](../../../visual/live-trials/answered-journey/20261222230349206/expense/04-knowledge.png)

## 生成审阅的返回行为

两个项目从用户版原型打开审阅后，点「返回原型」回到原型。从开发者版内核面板打开同一窗口后，按钮也写「返回原型」，实际关闭弹窗并让焦点回到内核面板的「生成应用」。过程栏「原型 · 打开试用」可以打开同一 V1。四次审阅打开和返回均没有请求。浏览器仅允许当前项目和页面资源 GET，以及默认身份的 `caps` 和试用回读。两库与对话文件前后哈希一致，正式操作和模型调用均为 0。[审阅现场](../../../visual/live-trials/answered-journey/20261222230349206/points-r5/developer-generation-review.png) · [计分器返回现场](../../../visual/live-trials/answered-journey/20261222230349206/points-r5/06-return-from-developer-review.png) · [报销本返回现场](../../../visual/live-trials/answered-journey/20261222230349206/expense/06-return-from-developer-review.png)

## 实例和代码差异

实测实例 PID `205604`，指纹 `c5d0bf0bbc0a546eaac015ddc448a79130bfad650cc6923b4e1a84b64fc7b212`，启动源摘要 `b7659ab6…`，采集时工作树摘要 `09fe7ffc…`。启动器的文件抽样中 `prompts.mjs`、`design.mjs`、`view-design.mjs`、`product-review.mjs`、`usage.mjs`、`KernelConversation.jsx` 已变化，四项提示摘要变化。Chrome 实收的 `KernelInspector.jsx`、`RequestEvidence.jsx` 与工作树一致。对照实收源码映射可见，对话的欢迎条件、工作区传给审阅的参数、审阅的「工程详情」及业务理解的呈现均有变化，正在运行的页面仍用旧实现。`kernel-inspector.mjs` 的映射差异仅为 Vite 导入重写。本回执对应无重启采集的实例。[服务指纹与摘要](20261222230349206-instance.json) · [计分器 DOM、请求、控制台与源码](20261222230349206-points-r5.json) · [报销本 DOM、请求、控制台与源码](20261222230349206-expense.json)

两会话均禁用 WebSocket，控制台记录了 Vite 连接提示。计分器原型仍有已知的 CSP 内联样式告警。两个项目均无浏览器页面异常。浏览器采集共留 22 张截图。[只读采集入口](collect.mjs)
