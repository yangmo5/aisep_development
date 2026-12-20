# AISEP V2 开发技术方案与实施计划

> **执行说明**　开发时用下方复选框跟踪交付物。使用 Codex 时可按 `superpowers:executing-plans` 逐项执行和复盘。本文件是研发计划，不能充当应用用户的采用、批准或部署记录。

**目标**　从一句普通需求出发，实现可试、可改、可回看、能自动核对的工作版，再将确认的同一组业务要求交付为能独立运行和升级的电脑应用。

**架构**　保留 Studio、AISEP-RDL、原生试用执行器、工程审阅和应用服务。新增逻辑按现有入口分批接入。先跑通一个真实业务流程，补齐从原话到验证的缺口，再决定是否抽取更多通用模块。

**技术栈**　现有 Node.js `>=24`、ES modules、浏览器原生 JS/CSS、`node:test`、本机 Playwright 和 Chromium。复用项目内文件存储、原子写和现有应用交付能力。正式应用可沿用已有 Web + SQLite 路径，用户明确的技术约束优先。首批不引入外部数据库、任务队列、新前端框架或固定的额外模型轮次。

**依据**　[主提案 v07](../2026-12-20-aisep-proposal-v07.md) · [论文](../../paper/AISEP.pdf) §3–5 · [交互细则](2026-12-18-business-versions-and-rdl.md) · [桌面验收](../../code/docs/ui/acceptance.md) · [开发基线与实际命令](../evidence/2026-12-18-development-baseline/README.md)

<a id="bridge"></a>

## 12 月 20 日实施状态

### RDL v2 澄清、查看权限与验收草稿

[本轮实测与失败记录](../evidence/2026-12-20-audience/receipt.md) · [启动与切换](../../code/README.md) · [一句话留言板](http://127.0.0.1:4398/?project=p_20261220_f4c46c)

- [x] 以三个已知短句各实发一次。留言板出现一题，个人待办和明确立即共享的心愿墙直接生成。问题卡第一项在副本提交后漏掉换人检查，修复后用原回答重放验证。
- [x] 在[同一维修工单副本](../evidence/2026-12-20-audience/repairContinuous.json)对已结工单先收窄可见范围再恢复。两次反馈各调用模型一次，脚本点击采用、刷新并重整草稿，四人查看结果符合预期，三条原记录不变。另有[观鸟社回放](../evidence/2026-12-20-audience/draftedEdit1440.json)覆盖变更后继续审核。
- [ ] 由项目用户审阅并决定是否批准。获批准后核对正式应用独立启动、空库、四人读写与重启。陌生需求盲测和同条件 Harness 对照仍未完成。

### 此前的 RDL v2 首轮试用与真实事务

[现行主提案](../2026-12-20-aisep-proposal-v07.md) · [原始失败、修复后回放与计量](../evidence/2026-12-20-rdl-v2/receipt.md) · [启动与切换](../../code/README.md) · [定向测试](../../code/agent-v1/tests/rdl-v2.test.mjs)

- [x] 在统一首轮、问题卡回答和原生试用中接入项目级开关。[契约模块](../../code/agent-v1/server/core/rdl-v2/)链接已有类型化规则。新项目可选用 V2，日常默认保留 `legacy`。
- [x] 在真实项目库验证 Direct、受信同步回调、事务回滚、回退与旧状态承接。对能完整判定的动作共用服务端可用态，检查预览隔离、换人前后和对照记录。
- [x] 五题两条 Studio 路径各首轮实发一次。编译器修复后同输出重放各 20/20。两种桌面窗口共检查六个项目。全量 2,085 通过，0 失败，1 项环境跳过。
- [ ] 以新任务从短句走到回答、第一次操作、拒绝和改变旧规则。记录同义改写引起的路由差异，核对多参数守卫与大表性能。
- [ ] 以独立算例验证能超出原生表达式的受控算法，补齐与直连 Harness 的相同交付目标。未完成 M1 全部验收，暂不切换默认执行器。

### 此前进展 · 澄清、试用和计算边界

[首试原题和实际操作](../evidence/2026-12-20-choices/receipt.md) · [本版回归与未测项](../evidence/2026-12-20-choices/boundary.md)

- [x] 统一首轮入口处理资格、计数范围、共用额度和重试。已提交回答只在项目、工作版和问题回执相符时回显。主表有唯一可用创建操作时，中栏可定位到右侧。[导航测试](../../code/agent-v1/tests/trial-navigation.test.mjs)和[两个桌面尺寸实操](../evidence/2026-12-20-choices/delivery-navigation/receipt.json)覆盖选择、焦点、草稿和切项目。
- [x] 关联选择按当前可见记录、业务键和实际约束显示可用性。组合规则可处理日历先后、过滤求和、关联项删除重接。安装前从已成功的样例复制状态，单份声明最多试 24 个边界。保留原声明，仅在必算的直接除数上允许一次补非零检查。见[规则测试](../../code/agent-v1/tests/rule-probes.test.mjs)与[隔离分装试验](../evidence/2026-12-20-choices/delivery-zero.json)。
- [x] 复审后在 24 次上限内优先试同一操作不同示例下的零除数。中栏导航、成员说明与右侧区分公开业务动作和账号表单。已通过[两种桌面尺寸的设备与账号对照](../evidence/2026-12-20-choices/delivery-controls/receipt.json)。这是构造的原生公开规则，未测从自然语言生成同一规则。最终[代码与试用证据](../evidence/2026-12-20-choices/delivery-check.json)对应 `c0841b67`。
- [ ] 用同一组事实独立核对问题卡的不同口径，验证截止时点、本人办理与代录的差异。自动检查还不能从整表约束反推出互评输入边界。首试完整通过 1/4，修复后同题 4/4 仅计回归。下一批仍需冻结新题、检验改口和旧数据，按相同条件比较成本和成功率。

### 第二轮：同时核对多条限制，明确哪些还没试到

[反例、复审、实发与浏览器](../evidence/2026-12-20-coverage/receipt.md) · [回归测试](../../code/agent-v1/tests/condition-coverage.test.mjs)

- [x] 对 `space.llm.rules` 从已确认来源切出限制片段，保留精确位置。取值、金额与重复提交分开，明确范围改口只更新相应一侧。测试数据不进入用户记录，未测不触发二次澄清或模型修复。
- [x] 在适用的单表上，从对应行打开唯一匹配的下一步操作；选择模式下只引用。已用两笔花圃订单核对，也覆盖了打印、陶艺、手工皂、琴房与独立装箱数量；旧行为和开发对照均有记录。项目内的核对不是正式交付验收。
- [ ] 用未见输入统计漏项、错判、部分通过和完全无提示。不要将只出现一次的行业术语加到全局入口。另验模型显式要求两个编号、同名跨人权限、历史数据改口和完整分析回退。

### 第一轮：从原话核对实际发生的结果

[实施边界与代码](2026-12-20-independent-checks.md) · [实测回执](../evidence/2026-12-19-independent-checks/receipt.md)。本次只做上一版第八章第二项，不改变 `unified` 默认，不增设业务模型阶段。

- [x] 把组合规则原型中部分明确的日期、数量、单价、时长、提前离场与旧记录政策转成独立期望。示例通过和业务通过分开。拒绝后对比完整数据，成功后重新读取，检查另一条未变。
- [x] 计费与提前释放不互推，已确定就核对，尚未确定才在原有对话里问。按版本保存回执，缺少关键观察值或无法执行不显示通过。中栏就地显示具体差异。
- [x] 新行业实发、7 个回放项目、2 个预览、模拟换版、两种桌面尺寸、全量 1,939 通过，0 失败，1 项环境跳过。测试中的模拟采用不代表批准。
- [ ] 另验内部键和业务编号、同名跨身份、真实反馈与未见题。记录完全没有被识别的要求；单一检查通过不能外推整个项目。

## 12 月 19 日实施状态

### 已接入：先澄清业务，再按真实日历执行

[实施方案](2026-12-19-calendar-rules.md) · [实测与反例](../evidence/2026-12-19-new-task/receipt.md)。新题首试默认在 4 次内没做出原型，开放入口错误依赖手填日序号。改完后仍维持 `unified` 默认，`open` 实验。

- [x] 通用问题卡先确定影响结果的业务选择，续答不强制回台账或计算表。收到用户指定的 28 天按 28 天试，另一次选首项按 30 天试；无可核实实践的首项是 AI 建议。
- [x] 在组合规则、RDL、试用与生成骨架中区分日期事实、服务当天和固定样例日期。日历下限可从同一条操作条件投影到中栏和右侧，普通试用不请求模型。
- [x] 28 天到 21 天仅预览，17 次提交包括 5 次拒绝且拒绝不改变业务数据。两种桌面尺寸验证日期、刷新、放弃。另用展品验证生成的 SQLite 仓库收紧规则时保留已办。最终 [1,925 通过，0 失败，1 环境跳过](../evidence/2026-12-19-new-task/suite3.log)。无本题的正式应用批准和交付。
- [ ] 分开平台内部标识、业务编号与样例引用；用两条同名记录检验不误操作。核对真实业务来源和相邻反例，不能用作者自测代表独立验收。另按原准入标准验证未见题，保留首试失败。

### 已接入：跨记录业务规则和实际读写

[讨论与离线结果](../evidence/2026-12-19-design-discussion/receipt.md)提出的问题已进入[组合业务实现与实测](../evidence/2026-12-19-orchestrated/receipt.md)。当前默认 `unified`，开放澄清继续独立试验。实测使用隔离目录，没有批准、生成或部署应用。

- [x] 改前正常入口与完整分析按相同输入及限额对照；公开首句另列。完整分析的打印和调班未在限额内完成。记录提问、超限、首次失败及开发中间轮，删项和单项对照分开。
- [x] [统一入口](../../code/agent-v1/server/core/unified-intake.mjs)的 `rules` 与现有单项设计并存。由[规则编译器](../../code/agent-v1/server/core/composable-draft.mjs)和[表达式](../../code/agent-v1/server/core/rule-expression.mjs)将动作、引用、整数计算与多行约束落到 AISEP-RDL。原生试用与交付脚手架共用整数操作，未新增行业编译器。
- [x] [草稿审查和交接](../../code/agent-v1/server/core/collection-intake.mjs)对新声明运行所有场景，编译或示例失败时至多一次定向修正；发现动作缺失或互不关联，带原话、答复、可用片段和缺口转完整分析。结构检查不能证明全部语义。已修复旧 `unified/19` 单表重开时可能丢失紧凑界面的问题。
- [x] [试用](../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs)与[中栏](../../code/agent-v1/ui/studio/trial-guide.js)从同一工作版读回可辨认的计价条件。预览用临时副本，放弃不改原项目。实测两种桌面尺寸和[最新回复的 32 步](../evidence/2026-12-19-orchestrated/release-business.json)。公开三题可回放，不计盲测。
- [ ] 补齐多资源、同名人员、多身份、真实业务改口和跨版本数据核查。旧单和新单、可见和不可见记录均要有对照。独立检查不能复用生成器结论。
- [ ] 冻结代码、提示、资料与限额后，另请未见实现的人出题。保留[准入条件](../2026-12-20-aisep-proposal-v07.md#next)。将已确认的应用与试用结果分开对照，批准前不构建。

### 此前的组合需求审查（改前基线）

[琴房实测](../evidence/2026-12-19-intake-review/receipt.md)中，模型同时给出间隔与进位计费，快捷编译转完整分析。分别去掉其中一项，剩余项都能直接试用。两轮文字保留，生成的场景只覆盖选中的动作。T2–T4 仍需核对未实现的操作，并验证同一笔预约的排期、实际使用和结账。见[当前提案](../2026-12-20-aisep-proposal-v07.md#next)。该次审查没有修改产品。

### 原型与当前理解的联系

[重构方案](2026-12-19-prototype-refactor.md)的前两步已接入真实 Studio。[预约](../../code/agent-v1/ui/studio/allocation-view.js)、[试算](../../code/agent-v1/ui/studio/worksheet-view.js)、[协作草稿](../../code/agent-v1/ui/studio/review-view.js)各保留业务自己的布局。[中栏](../../code/agent-v1/ui/studio/project-summary.js)只为有明确目标的规则提供定位。[试用宿主](../../code/agent-v1/ui/studio/business-prototype.js)只在当前原型内定位，沿用原有记录和身份。两种尺寸、审查问题和实际写入见[本轮回执](../evidence/2026-12-19-prototype-refactor/receipt.md)。后续组合实现继续保留原有入口和授权要求。

### 澄清时怎样帮助用户选择

[本轮任务书](2026-12-19-clarification-iteration.md)从[九题无推荐的基线](../evidence/2026-12-19-clarification/receipt.md)推进到[可操作的 11 个 Studio 项目](../evidence/2026-12-19-decisions/receipt.md)。在 4364 的 `open` 入口，模型可先判断影响用户的业务选择，再用适用实践写首项与理由。保留其他方案和自填。用户没有选择前没有默认答案。明确要求直接进入试用或相应分析。可从[花店 V1](http://127.0.0.1:4364/?lang=zh-CN&project=p_20261219_7c4e3f)和[折扣试算](http://127.0.0.1:4364/?lang=zh-CN&project=p_20261219_39c665)检查效果。

**落地范围**　`core/unified-intake.mjs`、`knowledge/practices.mjs` 与 `core/question-group.mjs` 负责识别需要决定的事、核对实践来源和保存问题。预览放弃后能重新选择。采用时才保存反馈决定。金额可按原话算例独立检查。时段、库存、状态和可见性以实际试用与定向测试核对，通用的原句自动核对仍欠缺。见[推荐与改口实测](../evidence/2026-12-19-decisions/receipt.md)。

### 意图识别与模板改造的对照结果

[早期意图实验](../evidence/2026-12-19-intent/receipt.md)暴露的[十分钟预约误写](../evidence/2026-12-19-intent/room-replay.json)已在候选入口的[预约回归](../../code/agent-v1/tests/allocation-trial.test.mjs)中验证拒绝和改为 15 分钟后保留旧记录。新一批[封存十二题](../evidence/2026-12-19-decisions/score-frozen.json)仍有间隔、跳步、重算旧单等问题。两个入口均为 0/12，默认保持 `unified`。开题后[十组已见用例](../evidence/2026-12-19-decisions/integrated.json)通过，含同一需求的不同答案。[全量测试](../evidence/2026-12-19-decisions/suite-third.log)通过 1,885 项，跳过 1 项。下一轮按[原定标准](../2026-12-20-aisep-proposal-v07.md#next)用全新输入检验。

### 九小时迭代后的试用入口

[打开 4360 样例](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_bb6e85) · [九个项目与试用步骤](../evidence/2026-12-19-loop/receipt.md) · [逐轮依据](../evidence/2026-12-19-loop/progress.md) · [研发用量](../evidence/2026-12-19-loop/meter.json) · [文件索引](../evidence/2026-12-19-loop/files.json)

| 当前能做的事 | 真实验收范围 | 仍需推进 |
| --- | --- | --- |
| 按角色试用与改动 | 同名目标、作者删除、分组非空限制、按组审批和明细权限、换位与锁定。位置图和工具可回看历史。角色与版本对应的行为分别核对 | 多条件同时改、停止某条规则、旧项目显示核对失效后的恢复 |
| 按任务设计原型 | 阅读清单、节奏播放、可变配比与单位、业务码领取、按原生选择比较图表与数值。九个样例在两种桌面尺寸完成首开，[四个重点项目](../evidence/2026-12-19-loop/rehearsal-final/receipt.json)及[另五个项目](../evidence/2026-12-19-loop/other-final/receipt.json)各完成两次副本实操 | 定制图表坐标、界面响应时间、陌生任务中的视觉质量、定制界面到成品的交接 |
| 在独立账号下办事 | 留言板运行中和停止后升级、旧库恢复。五个采购账号、取件与重启、分组和独立工具已有各自证据 | 不把试用数据带入成品，不把脚本模拟审批算作真人验收。复杂迁移和多执行器调度仍需验证 |
| 冻结版本实验 | [十二题](../evidence/2026-12-19-heldout/receipt.md)中限额内三步全过均为 0/12。之后的修正只作已知题回归。最终[1,852 通过，1 项环境跳过](../evidence/2026-12-19-loop/release-test.log) | 先做四个组合动作实验，再用新题比较首笔、反例、修改和独立交接。参见[下一步验收](../2026-12-20-aisep-proposal-v07.md#next) |

### 此前的工程交接基线

[打开 4358 示例](http://127.0.0.1:4358/?lang=zh-CN&project=p_20261218_621063) · [证据、成本、失败与复现命令](../evidence/2026-12-18-business-bridge/README.md) · [下载后的独立试用](../evidence/2026-12-18-business-bridge/desktop/installation/receipt.json)

| 已接入的部分 | 已验证 | 保留的工作 |
| --- | --- | --- |
| T2–T4　核对业务结果 | [独立复查](../evidence/2026-12-18-gemini-review/README.md)提出的五类问题均有复验。首轮、问题卡、增量调整能查到实际操作。新增按人、按对象和变更前后的对照。两种尺寸共 22 次固定回放符合预期 | [额外复读](../evidence/2026-12-18-business-bridge/transfer/scores.json)出现三种误判，暂不默认启用。先验证跨业务的动作、时间和可见字段。慢检查恢复、复杂附件和完整审阅仍须实测 |
| T5　版本 | [提交事件、快照与差异](../../code/agent-v1/server/requirements/space/hci/business-versions.mjs)接入工作区和单表。重复请求、双窗过期、进程退出、201 次普通修订及调换动作顺序都有[测试](../../code/agent-v1/tests/business-versions.test.mjs) | 补复杂拆分、改名、已有项目的迁移与历史依据恢复。只以可确认的历史为准 |
| T6　中栏 | [历史查看](../../code/agent-v1/ui/studio/project-summary.js)从当轮回复展开。Enter 打开、Esc 收起、只读浏览、审阅返回和同版标识已有[实测](../evidence/2026-12-18-business-bridge/studio-final/receipt.json) | 继续覆盖网络迟到、项目切换中的加载和复杂工作版的差异解释 |
| T9　同版生成 | [工程输入和检查归属](../../code/agent-v1/server/engine2/business-release.mjs)、[浏览器检查](../../code/agent-v1/server/core/desktop-publication-checks.mjs)和[一层关联应用](../../code/agent-v1/server/harness/workspace-application.mjs)接通。临时模拟确认的 V3 能通过 Studio 生成、部署、下载，再用空目录和三个账号复验。修改错误客户端可重现偏差 | 继续测完整审阅、计算器、含旧数据的升级和中途改版。T10 计划图仍未全面接手执行。T11 不能用空库实验替代迁移 |

沿用[Carbon 讨论和投票推演](../evidence/2026-12-18-carbon-requirements/README.md)提出的对照方法。以下保留原验收条件，未整项完成的复选框不提前勾选。T7、T8 继续用公开例子，T12 候选冻结前不读保留题。

## 全局约束

- 只面向电脑浏览器。桌面参考窗口 1440×900、1280×800。左项目、中对话、右试用。切换语言、身份、查看当前理解和历史时零自动模型调用。问题卡每轮零到四题，可回改和自定义。
- 从用户原话、已确认回答与独立预期判定结果。用户没有说明且影响实际业务时才提问。不可把模板建议、程序默认值或模型自评记为用户选择。保留明确排除项、附件来源和工程限制。
- 普通试用使用隔离数据。自动核对再用独立副本，不污染用户的试填数据。原型采用、工程方案批准和正式交付依旧需要对应用户动作。回放用例只能写入独立实验目录。
- 继续用当前 Studio 入口与默认 DeepSeek Flash、high，显式项目选择优先。模型调用按真实请求、重试、可得 token、时间和人工干预分阶段记录。未知值保留未知。普通试用、读取历史和打开审阅不能触发模型或构建。
- 原型实测和正式应用实测分别保存，任何一边都不能替另一边签收。性能、离线、提醒送达、重启和恢复需要在对应环境测量。所有未执行、失败、跳过、人工补录和后续重跑保留来历。

---

## 1. 开工入口与顺序

**原定依赖顺序。** T0 同步清理两个已知失败，不让启动脚本拖住业务验证。第一批在隔离目录从自动样例走到真实对话和桌面操作。T5–T8 解决多轮和跨领域。T9–T11 先沿现有工程跑通独立应用，再做真实派发和升级。T12 的预期与计量口径开工前固定，未见题最后才打开。

| 批次 | 依赖 | 完成后可以独立展示什么 | 此时不应宣称什么 |
| --- | --- | --- | --- |
| [1　原话与验证](#first) | T1 和 T2 可分别准备，T3 使用两者，T4 读取 T3 | 一句话留言板 → 追加审核 → 另一人核对 → 中栏显示具体结果。换业务重放 | 桌面能试不表示所有领域可生成 |
| [2　版本与泛化](#reuse) | T5 接 T2、T3，T6 接 T4、T5。T7 接 T2，T8 接 T3、T7 | 版本比较、局部修改、跨身份与无模板交互可用 | 实验视图成功不代表正式软件已交付 |
| [3　工程交付](#delivery) | T9 接 T3、T5，接入自由视图的项目另需 T8。T10 接 T9，T11 接 T10 | 同版应用独立运行、真实任务状态、失败恢复 | 运行记录不能代替用户同意 |
| [4　研究对照](#evaluation) | T12 的开发题逐批运行，正式盲测使用冻结版本 | 首轮、修改和交付结果逐项可追踪 | 已见题通过不能外推新题成功率 |

### 当前入口与落点

以下相对路径默认从 `code/` 开始。`S/` 代表 `agent-v1/server/`，`H/` 代表 `agent-v1/server/requirements/space/hci/`，`U/` 代表 `agent-v1/ui/`，`A/` 代表 `agent-v1/tests/`。链接指现有文件。标明「新建」的是建议新增的产品代码或测试，本轮只编写方案。若现有函数已有同等职责，优先扩展，保留本表中的输入、输出和测试。

| 路径 | 现状与改动位置 |
| --- | --- |
| 启动和路由 | [studio.mjs](../../code/studio.mjs)、[配置](../../code/studio-config.mjs)、[server/index.mjs](../../code/agent-v1/server/index.mjs#L4643)。本机 `npm run config` 为 `unified / workflow-v3 / advisory / internal`。计时器、流程和活动入口可能先命中，不能假定每次都走统一入口 |
| 首轮、资料、反馈 | [快捷入口](../../code/agent-v1/server/core/unified-intake.mjs#L170)经[结构化理解](../../code/agent-v1/server/core/collection-intake.mjs#L111)编译。带材料、无法表达的条件和复杂反馈可进入[完整工作流](../../code/agent-v1/server/requirements/space/agents/workflow/coordinator.mjs)与[对话](../../code/agent-v1/server/requirements/space/hci/conversation.mjs#L929)。两路均需形成相同的业务检查输入 |
| 工作版和读取 | [工作区](../../code/agent-v1/server/core/workspace-draft.mjs)、[草稿编译器](../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs#L151)、[试用服务](../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs)、[执行器](../../code/agent-v1/server/requirements/space/hci/trial-flow.mjs#L68)。命令、查询、界面读取三层都要核对 |
| 变更采用 | [局部修改](../../code/agent-v1/server/core/linked-display-change.mjs#L108)、[候选存储](../../code/agent-v1/server/requirements/space/hci/evolution-candidate-store.mjs#L70)与[对话采用](../../code/agent-v1/server/requirements/space/hci/conversation.mjs#L531)有不同路径。共同接到[空间写入](../../code/agent-v1/server/requirements/space/space-store.mjs#L166)，只在业务采用时产生历史 |
| 当前理解 | [对话](../../code/agent-v1/ui/space/conversation.js#L398)、[Studio 组合](../../code/agent-v1/ui/studio/studio.js#L805)、[业务说明](../../code/agent-v1/ui/studio/trial-guide.js#L168)、[中栏](../../code/agent-v1/ui/studio/project-summary.js)。当前解释保留在消息底部。已有按需展开的历史摘要，需扩充复杂语义差异 |
| 工程、应用 | [直接审阅](../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs#L836)与[完整审阅](../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs#L315)都要接。[任务计划](../../code/agent-v1/server/engine2/development-task-plan.mjs#L476)、[任务分组](../../code/agent-v1/server/engine2/development-task-authoring.mjs#L40)、[交付复核](../../code/agent-v1/server/core/publication-runner.mjs#L43)、[应用部署](../../code/agent-v1/server/core/project-generated-application-deployment.mjs#L157)各有自己的事实来源 |

### 开工前在仓库根目录执行

```powershell
node --version
npm --prefix code run config
node proposal/evidence/2026-12-18-class-visibility/check.mjs
node proposal/evidence/2026-12-18-rdl-versions/check-intake.mjs
node proposal/evidence/2026-12-18-rdl-versions/check-rdl.mjs
```

首个脚本现有断言会复现四种差异。修正生产代码后，旧脚本可能因为专门断言旧缺陷而失败。保留原文件和原回执，用新的产品测试断言正确结果。命令不应直接写回旧回执。后文测试命令从 `code/` 执行。当前目录未识别出 Git 工作树，不在此初始化仓库。每项结束保留改动文件、失败与通过记录，若在正式 Git 工作树执行则按任务独立提交。

## 2. 业务数据与证据的边界

**三种东西分开保存。** 原话和确认回答来自现有对话。业务执行依据来自最终生效的工作版。检查预期先从原话或外部固定用例获得，实际观察由执行器返回。不能把前一次运行的结果倒填为本次标准答案。

| 建议记录 | 关键字段 | 约束 |
| --- | --- | --- |
| `Claim` 一项业务要求 | `id, sourceRef, origin, decision, subject, actor, condition, outcome, replaces` | `sourceRef` 包含消息号、来源摘要和原文区间或附件锚点。`origin` 区分原话、回答、建议、假设。`decision` 为 `specified / open / provisional / withdrawn`。一句可拆多项，原文仍由原记录保管 |
| `Binding` 执行位置 | `claimId, semanticId, kind, objectId, path, definitionHash, status` | `kind` 为角色、字段、命令、查询、状态、计算、质量或展示绑定。`status` 为 `bound / missing / unknown`。结构匹配只能说明找到了实现位置。绑定不存在或不可辨认都不许声称行为已验证 |
| `Case` 独立预期 | `id, claimIds, basis, actors, fixtures, steps, expected, oracleHash` | `basis` 保存原话依据、真实确认引用或独立用例版本。先定结果，再把语义动作匹配到当前执行位置。允许一个要求多条读取路径。业务条件不从被检规则复制 |
| `Check` 实际结果 | `caseId, subjectKey, phase, path, status, reason, evidenceRef, checkedAt` | `phase` 取 `trial / app / environment`。观察记录附角色和人员槽位、目标键摘要、前后状态摘要、预期和实测差异。公开摘要不含他人的记录、账号或试填内容 |
| `Version` 用户版本 | `id, parentId, turnId, adoptionId, working, snapshotHash, claimIds, delta, sourceRefs` | 同项目稳定。`working` 为工作修订和哈希。业务版本、试用修订和发布标识互相引用，不拿其中一个代替其余两个 |

`subjectKey` 至少绑定项目、工作版或候选身份、被检规格、业务实现与视图绑定摘要、预期版本、执行器版本、场景数据版本及检查阶段。正式应用再绑定构建字节、运行条件和必要的数据基准。纯展示变更可保留独立计算证据，但先核对依赖。最初无法证明等价时，重跑受影响样例。不同项目、预览、身份、候选和正式应用不得共享未经复核的通过状态。

**状态处理顺序。** 先核对归属和有效性，再核对场景能否执行。有效样例真有偏差则 `failed`，身份、对照或数据不成立则 `unmeasured`，依据改变为 `stale`，只有必测项齐全、运行有效且符合才给 `passed`。同一要求有多条路径时保留每条结果。`open` 表示业务待决定，`missing` 是实现状态，二者均不从 `failed` 自动推断。用户未确认的假设可以试验，但不转成已确认政策。

### 一条规则怎样穿过这些接口

以「学生发的留言要老师审核通过，其他同学才能看到」为例。业务记录用项目内稳定键，示例里的甲、乙和老师是合成人物。`published` 代表业务含义，绑定时再确定当前实现用布尔值、枚举还是独立的已发布集合。这里不强迫模型输出某一种表结构。

| 时点 | 实际传递的数据 | 哪些内容不能混进来 |
| --- | --- | --- |
| 原话进入 | 同一 `turnId` 产生「待审时另一人不可读」和「通过后另一人可读」两个 `Claim`。两者指向同一原句，保留学生本人规则未说明的事实 | 老师本人新帖是否免审、作者能否看自己的进度 |
| 预期先确定 | 甲发 C、T、U。老师先通过 C。第一次乙应读到 C，读不到 T、U。老师只通过 T 后，乙应读到 C 和 T，仍读不到 U | 当前模型生成了哪些限制、上轮运行结果、自带场景通过率 |
| 绑定执行 | 取当前版本对应的发布动作、审核动作、受影响的查询及实际页面入口。将甲、乙绑定成同一角色的不同人，老师是另一角色。使用各次创建返回或明确提供的稳定键 | 用同一个默认账号代替不同人，用条目文字、行号或相似字段猜目标 |
| 观察结果 | 每个入口一条 `Check`。列表符合但详情提前显示 T 时，前者通过、后者失败。若详情实际未打开，记未测并保留原因 | 只因模型说会隐藏就认为结果正确，或把旧版本的结果移给新版本 |
| 采用与生成 | 采用后重新计算 `subjectKey`。能证明输入和执行条件相同才复用原型回执，否则重验。正式应用使用相同业务预期和新身份、新数据重新执行 | 复制试用数据、把阅读结果作为授权、以用户采用代替应用验收 |

**可见性要沿真实读取路径生效。** 现有[快捷修改](../../code/agent-v1/server/core/linked-display-change.mjs#L92)只接受单查询。先保留单查询的既有行为。多查询时解析同一业务对象涉及的列表、独立详情、关联详情、搜索、统计和导出，建立 `claimId → {queryId, actor, path}` 对应关系。只认已经存在的入口。所有会返回目标记录或泄露其计数的查询必须满足范围约束，分页、汇总和导出都在范围确定后执行。审核人的工作队列需另验。缺映射时先转完整分析并保留原文，不能直接去掉单查询限制后仅更新其中一条。

**优先复用现有 RDL。** [草稿校验](../../code/agent-v1/server/requirements/space/drafting/draft-schema.mjs#L1745)已支持 `allowedRoles`、`audience` 与 `filters`，[编译](../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs#L644)分开处理可见性和筛选。角色单独使用的固定状态查询可以复用现有声明。跨角色共享查询的例外需要保留原作用域，把实际状态条件与旧约束共同求值。不能把用户可撤销的筛选框当作固定权限。若一项要求在工作版、应用生成器或部署运行时的任一侧无对应执行能力，明确报告卡在哪一侧。在跨领域反例重复出现后再扩展语法和校验。

**示例代码的用途。** 下文带 `contract` 标记的 JS 块是可独立执行的契约示例，只需 Node 内置断言。开发时将断言移到所列测试文件，改为导入真实模块。先看到产品测试红灯，再接线至绿灯。示例单独通过只能说明验收条件自洽。每项结束还要跑该项实际入口，不能交付一套只存在于测试中的实现。参见[示例自检记录](../evidence/2026-12-18-development-baseline/examples.json)。

<a id="first"></a>

## 3. 第一批　让用户明确说过的条件在本版可以实测

**12 月 18 日进度**　[试用样例](http://127.0.0.1:4357/?lang=zh-CN&project=p_20261218_05b5b5) · [完整回执与复验命令](../evidence/2026-12-18-business-understanding/README.md) · [变更文件](../evidence/2026-12-18-business-understanding/files.json) · [1,563 通过，1 项环境跳过](../evidence/2026-12-18-business-understanding/regression-final.log)。下列复选框按整条要求计。没有勾选的部分可能已有实现，尚缺的行为见表。

| 任务 | 当前可以复验的部分 | 还要做什么 |
| --- | --- | --- |
| T0、T1 | 启动脚本、独立编号查重、交接身份与原作者归属。角色槽位和模拟人物分别测试 | 复杂联合编号继续由完整流程处理。留住原实验脚本的失败预期，正确行为用新夹具测试 |
| T2 | 从原话、回答与指定材料提取有限预期。已覆盖首轮、补充、教师发帖两种决定、两组 8 种限制和金额反例。实际 `workflow-v3` 在 `v2/coordinator-v2.mjs` 进入。附件用固定模型检查准备阶段 | 更多表达、同一长句的组合与冲突、回答撤销、复杂材料实发到可试版。局部修改借用现有问题卡，尚未统一为持久的待办问题队列 |
| T3 | 用 `trialOperation` 在独立状态执行，保留现有验收的信任范围。声明列表、按键详情和派生详情分别查看。还查关联回复读写。版本回执在 `spaceDir/business-checks/` 下。HTTP 读取不补写 | 原生检查同步执行，仍需慢任务恢复和去重调度。分页查询缺少有效对照时为未核实。外部副作用和更复杂的身份组合未测 |
| T4 | 目前用试用响应中的 `businessCheck`。中栏显示当前版结果、具体缺口、试用副本和本轮变化。首轮和修改均有计时。回放包含换项目、换语言、同一记录、预览与采用 | 补足逐项进度、跨任务重试及生成审阅中的未核实项。T5 和 T6 负责长期身份及只读历史 |

**12 月 18 日复盘**　首页优先使用所有人共享的审批流程，导致换班申请在统一入口单测中成功却无法当场演示。现在要求用真实首页验证同类新增能力。另一个问题是残缺回执可能报告成功，已改为先列必查路径，再逐条匹配观测。接下来首先验证两次连续采用与双窗口冲突，确认重新排序后仍能识别同一条业务要求，再扩展计算、异领域交互和工程输入。保留原验收表与授权边界。

### T0　先把两个已知失败分开处理

**文件**　新建仓库根 `start-aisep.ps1`。复用 `studio.mjs`、`studio-config.mjs`。修改 `S/core/collection-intake.mjs` 与 `S/core/unified-intake.mjs`。测试 `test/studio-config.test.mjs`、`A/unified-intake.test.mjs`。编号的完整业务实现依赖 T2，先保证无法表示时原文能进入完整分析。

**接口**　启动脚本接收 `-Port`、`-DataDir`、`-Workflow`、`-NoBrowser`，把显式参数传给同一启动器，不读取另一份 `.env`。快捷入口仍返回现有结果或调用原 `workflow.prepareIntake`，不能丢失回答和附件。

- [x] 先跑两个失败文件。确认 Windows 失败发生在调用根脚本处。用 `check-intake.mjs` 确认 `wasDelegated` 为假，区分整个循环里哪条输入失败。
- [x] 恢复薄启动入口，现有测试的等价调用如下。选择性传参，含空格路径作为单个参数。复用已有实例时真实地址来自启动器，`-NoBrowser` 禁止打开窗口。端口冲突、不同配置和子进程失败保留退出码。

```powershell
node .\studio.mjs --reuse "--port=$Port" "--data-dir=$DataDir" "--workflow=$Workflow"
```

- [x] 在快捷编译成功前检查有明确业务编号义务时是否有独立输入与对应查重执行位置。只有系统键、只有字段、遗漏修改路径均不能判为完成。先让测试替身把原文无损转交完整流程，禁止用补写一个 `id` 让测试变绿。
- [x] 运行 `node --test test/studio-config.test.mjs agent-v1/tests/unified-intake.test.mjs`。再验证两条不同记录用相同业务编号、修改本条无关字段、改为他人编号三种结果应分别为拒绝、成功、拒绝。只在有多个合理唯一范围且影响业务时询问。记录脚本修复和业务修复各自的结果。

### T1　修正自带样例的身份冲突

**文件**　修改 `S/core/workspace-draft.mjs` 的 `sampleActor` 与状态动作样例。复查 `H/trial-flow.mjs` 的 `planTrialPeople`、`previewIdentity` 和 `runCheck`。新建 `A/actor-handoff.test.mjs`。沿用 `A/workspace-collaboration.test.mjs`。

**接口**　保持 `compileWorkspace(text, plan) → {draft, meta}` 不变。新增内部纯函数 `actionActor(authorRole, actionRole, authorId, ownerOnly)`，输出样例身份。角色相同且确为本人操作时复用作者。跨角色分配独立身份。本人限定与角色互斥时报告样例不成立，不更改业务权限。

- [x] 从[回放脚本](../evidence/2026-12-18-class-visibility/check.mjs)提取合成 `build` 和操作步骤到测试夹具，移除实验为第二组手工改老师身份的代码。先断言主场景有真实步骤，发布者和审核人不同。旧实现会在 `incompatible-roles` 停下。
- [x] 先为角色分配样例，再生成初始状态、动作和期望。保留原始作者归属，审核不得重写作者。以下是此样例的最小分配规则，同角色有多个实例时再按具体人物槽位分配。

<!-- contract:T1 -->
```js
import assert from 'node:assert/strict'
function actionActor(authorRole, actionRole, authorId, ownerOnly) {
  if (authorRole === actionRole) return authorId
  if (ownerOnly) throw Error('unassignable owner')
  return `actor.reviewer.${actionRole}`
}
assert.notEqual(actionActor('r1','r2','actor.a',false),'actor.a')
assert.equal(actionActor('r1','r1','actor.b',true),'actor.b')
assert.throws(() => actionActor('r1','r2','actor.a',true))
```

- [x] 对原生 `roleId + participant` 和安装的 `persona` 分别验身份。拿不到第二位同学时返回缺人，不能回落第一人、合并权限或删掉不兼容检查。使用同样的样例测试制图员交稿、审查员接手。
- [x] 运行 `node --test agent-v1/tests/actor-handoff.test.mjs agent-v1/tests/workspace-collaboration.test.mjs agent-v1/tests/studio-participants.test.mjs`。确认主场景真实运行、作者仍正确。此项不以自带检查通过宣称可见性已验证。

### T2　从原话提取能独立判定的业务结果

**文件**　新建 `H/business-claims.mjs`、`A/business-claims.test.mjs`。接入 `S/core/unified-intake.mjs`、`S/core/collection-intake.mjs`、`S/requirements/space/agents/workflow/coordinator.mjs`、`H/conversation.mjs`，读取 `S/requirements/space/drafting/draft-compiler.mjs` 的 `sourceLedger` 和 `H/record-target.mjs` 的必要条件。首批不破坏旧 RDL 数据结构。

**接口**　`deriveClaims({messages, decisions, sourceLedger, suggestions}) → Claim[]`。`bindClaims({claims, candidate, identities}) → Binding[]`。`chooseQuestions(claims) → Question[]` 复用 `U/space/conversation.js` 两种已有确认动作。`identities` 是当前规格中稳定语义键到执行对象的对应表，T5 持久化前先限定在本次工作版。

- [x] 先写四条输入对照。轻量留言板不引入审核。只提老师管理且必须确定发布时间时问一次。明确先审后看时直接有两项预期。已确认后针对「老师自己也能发」只处理新出现的决定。另用有附件的相同规则检查完整流程。
- [ ] 在现有理解输出中保留原句区间、主体、操作、条件、结果、否定、例外和暂定来源。按消息与区间核实引用确实存在。一段原文可对应多项。不依赖按数组次序的 `source-obligation.1` 跨版本认同一要求。缺少映射时保留原文并回到现有完整分析，避免按行业追加关键词分支。
- [ ] 把要求和实现分开比对。提取预期时只给原话、已确认决定和可用输入形状，隐藏被检条件和观察答案。优先固定外部样例，或从能确定的原句导出正反例。模型解释只有提议资格，无法可靠命中则保留未核实。独立地按原始消息检查是否有整句或同句中的另一项未对应。结构匹配要看最终有效分支，例如可绕过的可选条件不能算硬限制。

<!-- contract:T2 -->
```js
import assert from 'node:assert/strict'
const chooseQuestions = claims => [...new Set(claims
  .filter(c => c.decision === 'open' && c.changesOutcome && c.neededNow)
  .map(c => c.choiceId))].slice(0,4)
const policy = {decision:'open', choiceId:'publish-time', changesOutcome:true, neededNow:true}
assert.deepEqual(chooseQuestions([policy,policy]),['publish-time'])
assert.deepEqual(chooseQuestions([{...policy,decision:'specified',binding:'missing'}]),[])
assert.deepEqual(chooseQuestions([{...policy,neededNow:false}]),[])
```

- [ ] 复用 `S/core/question-group.mjs`、`S/knowledge/practices.mjs` 和 `U/space/clarification-card.js`。将题目、选项、首项推荐依据与解释关联起来，保留用户实际看到的次序和内容。无适用实践时可给出标明来源的 AI 建议。不要靠选项位置推断用户答案，也不要用推荐文案覆盖已答内容。
- [ ] 对照窑烧分摊和鲜花预订，分别检查主分歧是否问到、已定规则是否免问。用花店调价测试推荐、另一方案、自填例外、回改和未提交。核对同版理解、试用金额与刷新后结果。另记新手能否解释不同选项的结果。
- [ ] 上例只选择题目身份。实际卡片沿用现有 `id`、选项、推荐依据、自定义输入、问卷哈希和回改。超出四题保留未决队列，回答后先重新消除可推导问题。回答本身写为新来源，可追溯替代先前假设。找不到执行位置时进入修复，不发问题卡。
- [x] 运行 `node --test agent-v1/tests/business-claims.test.mjs agent-v1/tests/unified-intake.test.mjs agent-v1/tests/requirements-workflow-v2-conversation.test.mjs`。另跑「起送调到 30，雨天免运费」只做金额的反例，以及建议箱、作品征评各八种组合。原文相同且实现不同，缺口清单必须随实际实现变化。

### T3　把用户预期送进原生试用，并读回真实结果

**文件**　新建 `H/business-checks.mjs`、`A/business-checks.test.mjs`。接入 `H/prototype-trials.mjs`、`H/trial-flow.mjs`、`H/isolated-readback.mjs`、`H/expectation-evidence.mjs`、`H/linked-records.mjs`。检查 `S/core/linked-display-change.mjs` 的查询可见性及 `S/requirements/space/drafting/draft-compiler.mjs` 的查询生成。新增用例与预览、采用的调用点在 `H/conversation.mjs`、`H/evolution-candidate-store.mjs`、`S/index.mjs`。

**接口**　`planBusinessChecks({claims, bindings, capabilities, independentCases}) → Case[]`。`runBusinessChecks({resolved, cases, subjectKey, execute}) → Check[]`，`execute` 默认为 `trialOperation`。`readBusinessChecks(projectDir, subjectKey) → Check[]` 仅读取本版证据。`resolved` 在试用服务内部产生，不从浏览器提交角色权限、通过状态或原始世界。

- [x] 先把[四种组合](../evidence/2026-12-18-class-visibility/observations.json)作为固定期望。增加缺少学生乙、选错记录、空对照、查询超时、审核误改第二条、旧响应和拒绝后误写。断言失败原因与检查路径，不能只比一个布尔值。
- [ ] 从工作版读取命令、查询、投影和角色。先确认有权限和稳定业务键，再确定现有入口。已有 `isolatedReadback` 限定 `action.interaction.*` 与 `query.interaction.*`，把接收完整声明 ID 的执行部分抽出，原调用保留适配。`trialOperation` 在副本上依次执行，核对每一步的真实目标、人员、状态、返回行和前后状态摘要。不能把试用 UI 的筛选当成服务端可见条件。
- [x] 快捷编译器现有 `read` 只限制角色。需要审核状态时，将「角色、适用记录、允许观察的状态」绑定到同一业务集合的所有实际查询。可复用已存在的角色和状态条件组合。保持老师的审核队列、其他既有限制及作者分支。查询表达力不足时转完整分析，不能只在列表做隐藏。实验中人工添加的 `query.work.detail` 不作为产品必有接口。
- [ ] 原生列表和详情分别验证。实际 `GET /api/projects/{id}/requirement-space/trials` 通过 `table,key,revision,version` 进入关联详情。真实详情可能经已授权父记录派生。在同版本的隔离副本复查该路径，另检验存在的独立详情查询。`TRIAL_STALE` 表示选择依据失效，不能当作成功拒绝。对有分页的查询检查正确页或按键检索。不要因为第一页空就认为目标不可见。

<!-- contract:T3 -->
```js
import assert from 'node:assert/strict'
function observed({person, expectedPerson, completed, control, target, shouldSee}) {
  if (!completed || person !== expectedPerson || !control || typeof target !== 'boolean') return 'unmeasured'
  return target === shouldSee ? 'passed' : 'failed'
}
const s = {person:'B',expectedPerson:'B',completed:true,control:true,target:false,shouldSee:false}
assert.equal(observed(s),'passed')
assert.equal(observed({...s,target:true}),'failed')
assert.equal(observed({...s,control:false}),'unmeasured')
assert.equal(observed({...s,person:'A'}),'unmeasured')
assert.equal(observed({...s,shouldSee:true,target:true}),'passed')
```

- [x] `control` 来自同一人在同一路径对已通过记录的成功查询。逐一绑定已通过对照、目标和仍待审记录，不按文字匹配。查询以及被拒绝的写入都要比较业务状态和相关副作用。`compareExpectation` 已接受 `user_confirmed` 与 `external_frozen`。直接原话推导的检查单独标来源，不能伪造真人确认或偷偷拓宽原验收的信任级别。
- [ ] 在可试工作版提交或预览完成后调用，按 `subjectKey + caseId` 去重。先回传可试版本，慢检查在本地继续。结束后比较当前版本，迟到结果仅归入原候选。普通 GET 只取摘要。复用现有服务内任务管理，检查中断保留未完成原因，下一次相关工作恢复。可复现的失败在实现、输入或样例改变后重跑，避免在相同条件下反复请求模型。
- [x] 运行 `node --test agent-v1/tests/business-checks.test.mjs agent-v1/tests/requirements-prototype-trials.test.mjs agent-v1/tests/requirements-query-filters.test.mjs agent-v1/tests/expectation-evidence.test.mjs`。四组只有完整版本可以全过。对换班申请做同构试验，另跑自己投票、重复投票和误关他人记录，逐笔查拒绝后状态。

### T4　让验证结果出现在真实对话与原型中

**文件**　修改 `H/prototype-trials.mjs` 的 `view` 返回值、`U/studio/studio.js` 的 `syncProjectSummary`、`U/studio/trial-guide.js` 的 `projectUnderstanding`、`U/studio/project-summary.js` 和同名 CSS。沿用 `U/space/conversation.js`、`U/shared/i18n.js` 与当前计时显示。测试 `test/role-understanding.test.mjs`。新建 `experiments/business-understanding/check-studio.mjs`。

**接口**　在现有试用响应中可选附带 `understanding = {subjectKey, ownerTurn, changes, claims, checks}`，仅发送当前用户可读的摘要。`projectUnderstanding(trial, working, translator, options)` 继续返回 `rows`、`more`，行追加 `claimId`、`change`、`evidence`。旧项目没有新字段就沿用原有解释，不补造验证状态。

- [x] 先用两组同文异行为样例断言业务条件、变化或缺口可以区分八种结果。再测一项失败且另一项未测、全部未测、无必要检查、过期回复、内部字段、用户自己命名的业务编号、中英文和长文折叠。
- [ ] 以当前项目、工作版和候选校验响应，再聚合已知结果。只有同一版的全部必测项成立才展示对应的简短实测范围。对来源不明的推断用「暂定」，对遗漏说清缺的限制。展示真实耗时和正在做的动作，例如「正在用另一位同学查看留言」。完成后收起过程。对话不展示内部推理、模型原始输出、技术建议或 `actorId`。自动隐藏内部键依据字段来源，不按文字删除用户业务编号。

<!-- contract:T4 -->
```js
import assert from 'node:assert/strict'
function summarize(required, checks, key) {
  const rows = required.map(id => checks.find(c => c.caseId === id && c.subjectKey === key))
  if (rows.some(c => c?.status === 'failed')) return 'failed'
  return rows.length && rows.every(c => c?.status === 'passed') ? 'passed' : 'unmeasured'
}
const one = [{caseId:'list',subjectKey:'v2',status:'passed'}]
assert.equal(summarize(['list','detail'],one,'v2'),'unmeasured')
assert.equal(summarize(['list'],one,'v3'),'unmeasured')
assert.equal(summarize([],[],'v2'),'unmeasured')
assert.equal(summarize(['list','detail'],[...one,{caseId:'detail',subjectKey:'v2',status:'failed'}],'v2'),'failed')
```

- [ ] 聚合前先保留每个 `caseId` 在本次尝试的唯一有效回执。重试序号冲突时不任取一条。`failed` 与 `unmeasured` 同时存在时优先说实际偏差，展开仍显示未测。缺少绑定时明确说明未落实。已证明的行为允许继续看，未解决项不能在生成输入中消失。
- [x] 运行 `node --test test/role-understanding.test.mjs test/studio-progress.test.mjs agent-v1/tests/trial-guide.test.mjs agent-v1/tests/studio-language.test.mjs`，再执行 `node experiments/business-understanding/check-studio.mjs`。用[现有浏览器夹具](../evidence/2026-12-18-rdl-versions/check-studio.mjs)的隔离启动方式，为这次试填显式允许临时项目的必要写请求，保留浏览时零业务写入断言。
- [x] 在两个桌面尺寸分别用鼠标和键盘走首轮、补充、切换人物、选中第二条、试用、放弃、刷新、采用、翻译显示和换项目。先跑固定模型替身，再从纯短句实发一次，不得注入完整论坛规格。记录两种运行的实际调用与缺口。独立换题检查纯计算或接力审批。仅服务测试通过不能关闭这一项。

**执行时的失败处理**　遇到明确偏差时，先定位到缺少的绑定、错误操作或不一致的读取路径。在可丢弃副本做最小修复，重跑原来失败项、同对象其他入口和一条未受影响的业务。修复涉及真实业务改动时沿用原型旁的采用动作。预期保持冻结。对已经采用的工作版，系统不能为了让测试变绿在后台自动替换用户的当前规则。暂时无法修复就保留失败、现有可用版本和具体原因。

**第一批验收表**

| 输入或故意制造的差异 | 应看到的结果 | 应保留的证据 |
| --- | --- | --- |
| 「我想做一个轻量的留言板软件。」 | 先发、看、刷新。没有无依据的公开承诺或审核问题 | 原话、问题数、首次可操作时间、真实试填 |
| 「给班级用，老师能管理留言」且发布时间尚未确定 | 有必要决定时问一次。选择立即可见和先审核分别验证 | 决定原文、同一问题不重复、对应结果 |
| 「老师通过后其他同学才能看到」 | 主动核对。审核前后同一人、同一条。另一条待审不受影响 | 列表和详情各自的身份、对象和结果 |
| 只漏列表、只漏详情、两处都漏 | 三种都要发现，具体指出哪处有偏差 | 不依赖自带场景选择的期望和实际观察 |
| 错误身份、空对照、引用过期 | 没有误报通过。重建样例或重选目标 | 未完成的原因和重试结果 |
| 用户确认后改为老师直发 | 老师新帖直发，学生新旧帖仍按原规则 | 修改前后对照，拒绝后无写入 |

<a id="reuse"></a>

## 4. 第二批　连续修改与跨领域交互

### T5　保存稳定业务身份和可以恢复的业务版本

- [x] 原生工作区与单表已有可试首版、采用事件和独立业务快照。工作区在第 201 次普通修订后仍能回看，并验证损坏、并发写入、退出与重复采用。

**文件**　新建 `H/business-versions.mjs`、`A/business-versions.test.mjs`。修改 `S/requirements/space/space-store.mjs`、`H/conversation.mjs`、`H/evolution-candidate-store.mjs`、`H/dsl-change.mjs`。若增加事件字段，同步修改 `S/requirements/space/schema.mjs` 的合法结构与校验，兼容无新字段的旧记录。

**接口**　`planVersion({base, next, claims, sourceTurn, adoption}) → {kind, parentId, delta, identities}`。`stageSnapshot(projectDir, data) → snapshotHash`。`listBusinessVersions(projectDir) → Version[]`。语义身份按项目分配一次，执行 ID 依版本映射。对象重排或改名保留映射，拆分、合并显式记录前身。业务主键和版本身份分开。没有可靠对应时展示移除加新增，不猜同名关系。

- [ ] 覆盖首次创建、只有问题、预览、采用、放弃、同请求重放、同请求不同内容、双窗口从 V2 采用、25 次和 201 次普通修订、写到一半崩溃、发布期间改版。第一次真正可试才有 V1。先证明旧 `add1` 重排和近 24 份扫描会误导比较。
- [ ] 在项目现有 `spaceDir(projectDir)` 下保存按内容摘要寻址的不可变版本资料。保存来源引用、有效规格、业务解释所需的语义快照和父版本，避免递归打包整个事件史或任何真实试填值。保存工作快照和试用结果的引用，后补证据不改历史快照。业务差异计算检查动作、查询、状态、单位、关键展示绑定与算法。字体、翻译、颜色等单独保留工作修订。
- [ ] 先以原子文件写暂存快照并校验可读。在原有 `mutateSpaceRecord` 的同次写事务中核对基版、候选、数据依据和请求，将引用附到对应采用事件。首次可试空间在创建或首次安装成功的事务中发事件。以提交成功的主记录为准，索引可重建。进程间共享同一目录时用单写者锁覆盖读、比较和提交，不能仅依赖写前读取的旧修订。提前中断的暂存文件不可见，缺失已引用快照明确报告不可用。

<!-- contract:T5 -->
```js
import assert from 'node:assert/strict'
function decide(events, action, current) {
  const prior = events.find(e => e.requestId === action.requestId)
  if (prior) return prior.digest === action.digest ? 'replay' : 'conflict'
  if (action.parent !== current) return 'stale'
  return action.adopted && action.businessChange ? 'append' : 'keep'
}
const a = {requestId:'a',digest:'d',parent:2,adopted:true,businessChange:true}
assert.equal(decide([],a,2),'append')
assert.equal(decide([a],a,3),'replay')
assert.equal(decide([a],{...a,digest:'e'},3),'conflict')
assert.equal(decide([],{...a,requestId:'b'},3),'stale')
assert.equal(decide([],{...a,businessChange:false},2),'keep')
```

- [ ] 示例中 `adopted` 必须由既有服务端采用动作给出，摘要覆盖项目、候选、完整请求和基版，不信任客户端声明。采用点包括对话结构修改、策略修复、局部演进。普通快照的清理不得影响采用与发布依据。历史旧项目缺证据时只展示已知的当前工作版，首次显式升级时保存迁移基点，不伪造过去 V1。
- [ ] 运行 `node --test agent-v1/tests/business-versions.test.mjs agent-v1/tests/review-revisions.test.mjs agent-v1/tests/requirements-structural-evolution-widen.test.mjs`。重启后应能从历史还原两个已采用版本和发布依据，重复请求只有一条业务事件。清理普通快照后复验。

### T6　把历史理解放回产生它的那轮对话

- [x] 在留言板回放上展开 V1、V2，仍然试用 V3。键盘开合和审阅往返后，当前用户、版本及试填记录不变。两种桌面尺寸无写请求。见[可重跑的浏览器检查](../evidence/2026-12-18-business-bridge/studio.mjs)。

**文件**　修改 `S/index.mjs`、`H/business-versions.mjs`、`U/space/conversation.js`、`U/studio/project-summary.js`、`U/studio/project-summary.css`、`U/studio/studio.js`。新增 `test/understanding-history.test.mjs`，扩展 `experiments/business-understanding/check-studio.mjs`。

**接口**　建议新增只读 `GET /api/projects/{id}/requirement-space/business-versions` 及 `GET /api/projects/{id}/requirement-space/business-versions/{versionId}`。列表返回 `id,parentId,turnId,label,delta`。详情只返回获准展示的历史业务说明、当时假设和检查范围。先沿用项目访问判断，再查项目内版本键。仅当用户展开时读详情。历史 GET 禁止生成、采用、写入或切换试用身份。

- [ ] 先在对话中造 V1、V2、只问用法、V3、预览、放弃。断言只有一个 `[data-testid="project-understanding"]`，V1 与 V2 均可展开，当前版本的来源轮仅留指向最新解释的引用。缺失快照、切换语言和迟到响应都能复现。
- [ ] 将历史引用挂到 `turn.requestId` 对应的回复。变更比较用语义身份与行为摘要，逐项表示增加、改变、删除和仍有效的例外。只读对比在对话内展开，不新增常驻栏。历史描述使用当时事实和现有语言展示词。版本记录存稳定字段，切语言不重算业务差异。

<!-- contract:T6 -->
```js
import assert from 'node:assert/strict'
function delta(left, right) {
  return [...new Set([...left.keys(),...right.keys()])].flatMap(id => {
    if (!right.has(id)) return [[id,'removed']]
    if (!left.has(id)) return [[id,'added']]
    return left.get(id) !== right.get(id) ? [[id,'changed']] : []
  })
}
const old = new Map([['student','review'],['teacher','review'],['reply','others']])
const next = new Map([['teacher','direct'],['student','review']])
assert.deepEqual(delta(old,next),[['teacher','changed'],['reply','removed']])
```

- [ ] 打开历史前后比对项目、当前候选、试用修订和业务数据摘要。测试更新中的旧请求不得滚动另一个项目。用 Tab、Enter、Esc 保持焦点，收起后能回到原版本按钮。翻译、纯样式、试填、重新核对均不升版。
- [ ] 运行 `node --test test/understanding-history.test.mjs test/studio-simplicity.test.mjs test/role-understanding.test.mjs` 和 `node experiments/business-understanding/check-studio.mjs`。核对浏览时零模型请求、零业务写入，历史不出现别人的输入或最新数据冒充的旧状态。

### T7　检索前保留原意，理解后补查适用实践

**文件**　修改 `S/requirements/knowledge/template-aliases.mjs`、`S/knowledge/practices.mjs`、`S/requirements/space/agents/workflow/knowledge.mjs`、`H/rag.mjs`、`S/core/collection-intake.mjs` 和 `S/core/unified-intake.mjs`。补 `test/practice-applicability.test.mjs`、`test/practice-defaults.test.mjs`，新增 `A/practice-retrieval.test.mjs`。

**接口**　沿用 `practiceContext(knowledgeInput, context)`，新增 `reconcilePractices({text, facts, excluded, initial, useTemplateDefaults}) → {selected, removed, reasons}`。`facts` 由本次理解的对象、动作、单位和适用范围构成。共享项以 `id + version + hash` 定位，项目自写部分只在项目中生效。

- [ ] 从[检索回放](../evidence/2026-12-18-architecture-discussion/check-retrieval.mjs)提取正反样例。把「不用注册的留言板」「留言板，不用注册」及对应英语改写放到同一组。两者都保留留言板主题，明确排除注册。分清「不允许重复登记」的业务约束和「不需要登记」的排除项。
- [ ] 保留不可变原文。`positiveText` 的派生检索文本不能覆盖原话。用主题候选、否定范围和当前决定分别评分，冲突候选不作为推荐。第二次用字段语义重新选取并合并适用项，能发现首轮根本没命中的条目。关闭默认建议时两次都不注入。

<!-- contract:T7 -->
```js
import assert from 'node:assert/strict'
function applicable(ids, facts, excluded, enabled) {
  if (!enabled) return []
  const set = new Set(ids)
  if (facts.has('money')) set.add('money-boundaries')
  else set.delete('money-boundaries')
  return [...set].filter(id => !excluded.has(id))
}
assert.deepEqual(applicable([],new Set(['money']),new Set(),true),['money-boundaries'])
assert.deepEqual(applicable(['money-boundaries'],new Set(['points']),new Set(),true),[])
assert.deepEqual(applicable(['board','register'],new Set(),new Set(['register']),true),['board'])
assert.deepEqual(applicable([],new Set(['money']),new Set(),false),[])
```

- [ ] 让 `software_engineering_templates/` 的英语模板和 `project_knowledge/` 的项目知识保留各自来源与适用范围。每一条可执行建议同时维护触发、排除、可选做法和两侧验收例。先精修跨领域的身份与可见性、金额边界、状态交接三项。模型补充建议单独标示。使用频率只供人工审阅，不自动修改公共库。同步审计 `unified-intake.mjs` 中预置的留言板角色和回复要求，避免提示先写死实验答案。
- [ ] 执行 `node --test test/practice-applicability.test.mjs test/practice-defaults.test.mjs agent-v1/tests/practice-retrieval.test.mjs`。记录命中、实际送入提示、采用、放弃与最终结果。对元和积分、明确不用模板、旧版本项目各跑一次，测第二次检索耗时和模型调用增量，默认增量应为零。

### T8　模板为空也能产出有用的交互

**文件**　修改 `S/core/workspace-visual.mjs`、`S/core/collection-view.mjs`、`S/requirements/space/agents/workflow/view-fragment.mjs`、`U/studio/prototype-view-host.js`、`U/studio/prototype-effects.js`。新建 `test/project-view-capabilities.test.mjs`、`experiments/business-understanding/check-rhythm.mjs`，复用 `test/prototype-view-host.test.mjs`。

**接口**　保留 `collectionViewContract({projectId,basis,plan,request})` 的只读约定。另在同模块新增 `projectViewContract({projectId,basis,bindings,roleId}) → {declaration,samples,semantics}`。复用 `createPrototypeViewHost({declaration,getContext,query,command,emit,signal})`。简单临时视图只给授权查询。项目交互需要提交时，宿主把明确绑定的用户动作送到原生命令。项目代码不自行保存行、替换身份或直接改变业务状态。

- [ ] 以未命中模板的节拍网格、带折扣下限的计算器和要保存两条同名记录的列表为三个不同形态。先断言现有只读集合视图没有节拍输出与业务写入能力。不能仅删除 `commands:{}` 就宣称可任意实现。
- [ ] 模型可以提出组件树、交互实现、字段映射和所需能力。宿主仅注册当前身份和版本确有的绑定。已有能力不足，可生成项目内的纯计算实现并用独立例子核对。发声交给已有或新加的宿主效果处理，必须在用户操作后启动。节拍和停止必须能在本地定时，不为每一拍访问模型或服务器。临时选中与播放状态允许留在页面内，要求保存时必须绑定持久命令。

<!-- contract:T8 -->
```js
import assert from 'node:assert/strict'
function pulses(pattern, bpm, start, stop) {
  if (!(bpm > 0)) throw Error('tempo')
  return pattern.flatMap((on,i) => {
    const t = start + i * 60 / bpm
    return on && t < stop ? [t] : []
  })
}
assert.deepEqual(pulses([1,0,1,1],120,0,1.5),[0,1])
assert.deepEqual(pulses([0,0,0,0],120,0,2),[])
assert.deepEqual(pulses([1,1,1,1],120,0,0),[])
```

- [ ] 本例固定一格一拍。真实浏览器核对音频时序、静音、停止和销毁。采样时钟与界面时钟分开，记录实测偏差和设备，数字信号通过无法说明听感。切人、切项目、放弃预览立即释放旧视图与音频，拒收晚到结果。表单和引用可恢复。视图失败时回到匹配的原生操作，缺少核心效果时明确提示该效果未实现。
- [ ] 执行 `node --test test/project-view-capabilities.test.mjs test/prototype-view-host.test.mjs test/generated-collection-view.test.mjs` 和 `node experiments/business-understanding/check-rhythm.mjs`。记录从零生成的首次调用和补修次数，检查交互过程中没有追加模型调用。另用此前未准备的非表格题确认没有增加按行业名路由的代码。

<a id="delivery"></a>

## 5. 第三批　从已确认的版本交付应用

### T9　把同一份预期带到独立应用

- [x] 普通留言板的实际下载包用三个账号重跑。原型试填隔离、先审后发、老师直发、同名回复、重启与错误客户端对照均有记录。使用 [Studio 回放](../../code/experiments/business-understanding/check-studio.mjs)的 `--versions --engineering --desktop` 路径及[独立安装脚本](../../code/experiments/business-understanding/observe-board.mjs)。

**文件**　修改 `H/direct-release-compiler.mjs`、`H/release-workbench.mjs`、`S/core/project-lifecycle.mjs`、`S/engine2/requirements-package-adapter.mjs`、`S/harness/task-package.mjs`、`S/engine2/application-check-dispatch.mjs`、`S/core/publication-runner.mjs`。复用 `S/core/requirement-evidence.mjs`。新建 `A/business-release.test.mjs`、`experiments/business-understanding/check-application.mjs`。

**接口**　`bindBusinessRelease({version, developmentInput, specification, cases, engineeringConstraints}) → ReleaseBasis`。将业务版本、已采用规格摘要、验收依据摘要、需要的应用检查、工程约束和已有 `developmentInput.inputHash` 关联。先由服务端完成原有审阅与输入封存，再将对应信息作为独立记录绑定，避免把输入摘要写回自身。正式结果关联实际产物摘要。新增检查通过已注册的 `dispatchApplicationChecks` 路径执行，不能只把一段测试建议写给模型。

- [ ] 分别测试直接审阅与完整审阅。打开再返回零构建。没有用户批准时只能查看，不能由测试模拟真人批准。用隔离实验中的模拟批准单独演练构建。确认 V2 期间另开 V3，V2 任务仍只消费 V2，迟到结果不能写成 V3 的通过状态或擅自切换服务。
- [ ] 把用户指定的技术要求传给工程包，界面继续只说业务。注册与模型生成测试分离的外部用例。生成器可见业务条件，不提前读取保留答案。原型角色映射为应用的真实测试账号，不能用 Studio 的试用身份冒充。缺少可验证的身份来源、必测路径或约束时，在工程审阅中明确缺口，不能略去该项后宣布成功。

<!-- contract:T9 -->
```js
import assert from 'node:assert/strict'
function matchesBuild(expected, receipt) {
  return receipt.phase === 'app' && receipt.status === 'passed' &&
    ['projectId','inputHash','buildHash','oracleHash','caseId'].every(k =>
      Boolean(expected[k]) && expected[k] === receipt[k])
}
const e = {projectId:'p',inputHash:'v2',buildHash:'build2',oracleHash:'qa2',caseId:'other-reader'}
const r = {...e,phase:'app',status:'passed'}
assert.equal(matchesBuild(e,r),true)
assert.equal(matchesBuild(e,{...r,phase:'trial'}),false)
assert.equal(matchesBuild({...e,inputHash:'v3'},r),false)
```

- [ ] 把样例作为对单个结果归属的必要检查，不能替代全体必测项、发布复核和用户决定。验证安装包从空库开始，重启保留正式记录，无原型试填、试用账号和内部运行记录。关闭 Studio 后独立启动。对留言、列表和详情、同名对象、旧待审与老师直发重新实办。计算器复核 100 元、10 元及临界值。对手工修改后的错误成品做一次独立检查，必须识别偏差。
- [ ] 执行 `node --test agent-v1/tests/business-release.test.mjs agent-v1/tests/direct-release-fast-confirm.test.mjs agent-v1/tests/direct-application-contract.test.mjs agent-v1/tests/publication-evidence.test.mjs agent-v1/tests/desktop-application-package.test.mjs` 和 `node experiments/business-understanding/check-application.mjs`。最后一个脚本只处理隔离应用。分别输出生成成功、生成测试、独立验收、运行环境及用户确认状态。

### T10　让任务计划实际决定执行和复用

**文件**　新建 `S/engine2/development-task-runner.mjs`、`A/development-task-runner.test.mjs`。接入 `S/engine2/development-task-plan.mjs`、`S/engine2/development-task-authoring.mjs`、`S/index.mjs` 已批准的启动分支、`S/core/project-lifecycle.mjs`、`S/core/publication-runner.mjs`、`S/harness/deepseek-executor.mjs`、`U/studio/task-review.js`。

**现有控制权**　[任务定义](../../code/agent-v1/server/engine2/development-task-plan.mjs#L482)标记 `existing_engine2_run`，过滤和依赖选择只读。[外部执行](../../code/agent-v1/server/harness/deepseek-executor.mjs#L355)和[发布复核](../../code/agent-v1/server/core/publication-runner.mjs#L110)都能进入应用检查。开发时先覆盖本机默认 `internal`，再用执行适配器测试验证外部路径不会二次派发。没有实发外部模型时保留未测标记。

**接口**　继续调 `buildDevelopmentTaskPlan({developmentInput,specification})`、`validateDevelopmentTaskPlan(plan)` 和 `developmentTaskImpact({previousPlan,nextPlan})`。新建 `runReadyTasks({plan, runId, basis, adapters, load, save, signal, budget})`。`adapters` 只登记已接入的程序、模型、检查器及服务，按节点能力返回实际产物和证据。单一运行控制权，未接入的节点仍由原工程入口负责，不允许两边重复执行。

- [ ] 先测仅有计划、缺前置产物、依赖环、缺能力、撤销、重启、上一轮迟到、同一输出路径冲突、检查器版本更新。创建计划和 `selectDevelopmentTasks` 仍应只读。只有真实运行成功写出第一份派发凭据才能说已经调度，禁止直接把 `executionScheduled` 改为真。
- [ ] 首个可替换段选择「已有组装产物 → 独立检查 → 发布复核」。把这段接到现有 `dispatchApplicationChecks` 与 `publication-runner`，保留既有校验和人工动作。先单执行者按拓扑次序逐项推进。后续只有存在可分离输入、产物和独立验收时再拆开构建。实际运行状态另存，不能变更已审阅计划的字节来表示进度。

<!-- contract:T10 -->
```js
import assert from 'node:assert/strict'
function ready(nodes, verified, capable) {
  return nodes.filter(n => !verified.has(n.id) && capable.has(n.executionKind) &&
    n.predecessorIds.every(id => verified.has(id))).map(n => n.id)
}
function invalidate(seed, edges) {
  const hit = new Set(seed)
  for (const id of hit) for (const edge of edges) {
    if (edge.source === id && edge.propagatesChange) hit.add(edge.target)
  }
  return [...hit]
}
const nodes = [{id:'check',executionKind:'checker',predecessorIds:['build']}]
assert.deepEqual(ready(nodes,new Set(),new Set(['checker'])),[])
assert.deepEqual(ready(nodes,new Set(['build']),new Set(['checker'])),['check'])
const edges = [['price','export'],['export','check'],['check','package']]
  .map(([source,target]) => ({source,target,propagatesChange:true}))
assert.deepEqual(invalidate(['price'],edges),['price','export','check','package'])
```

- [ ] `ready` 只是候选集合。派发前核对当前输入、授权、已占用预算、取消标记、真实前置产物、运行环境和冲突写集。按 `runId + planHash + taskId + attempt` 存 `pending / running / passed / failed / blocked / cancelled / stale`，另存输入与输出摘要、执行者、开始结束时间、用量和失败原因。重启先核实任务是否已有结果，无法判定的写操作不能盲目重放。
- [ ] 失效计算先取当前影响分析，再沿消费已变化产物的边传递。上例给出保守范围。实际复用要有相同定义、输入字节、上下文、执行环境和检查依据，不能凭 `unaffectedTaskIds` 跳过。纯检查器升级只重验并传递到交付复核，不必重新实现。撤销或旧计划的迟到结果留原历史。
- [ ] 临时资源问题在预算内重试，确定性缺陷先修后验。只有缺交付物或执行方式变化时才让 AI 提出修订计划，附触发证据和保留项。现有任务分组只能重组已知节点。新增任务必须经现有计划生成与验证路径重建完整定义、依赖和摘要，再沿用对应审批边界。旧验收项和原失败不能删除。用户决定新增业务范围、权限、旧数据处置和外部承诺。
- [ ] 运行 `node --test agent-v1/tests/development-task-runner.test.mjs agent-v1/tests/development-task-plan.test.mjs agent-v1/tests/project-lifecycle.test.mjs agent-v1/tests/studio-publication.test.mjs`。在隔离运行中让一个校验失败，确认依赖的发布没有启动，无关工作可继续。开发者面板能查到执行和复用证据，终端用户只看结果和当前障碍。

### T11　用旧数据验证计划调整、升级与恢复

**文件**　修改 `S/core/application-upgrade-backup.mjs`、`S/core/project-generated-application-deployment.mjs`、`S/core/publication-record.mjs`、`S/core/desktop-application-package.mjs`。新建 `A/upgrade-decision.test.mjs`、`experiments/business-understanding/check-upgrade.mjs`。复用 `A/application-upgrade-backup.test.mjs`。

**接口**　沿用 `rehearseUpgrade({database,schemaSql,directory},start)`、`createUpgradeBackup({database,schemaSql,directory,operationId,from,to})`、`restoreUpgradeCopy(receipt,destination)`。新增 `decideUpgrade({hasOldData, ambiguousOwner, brokenLinks, sourceChanged, rehearsed, restored})` 返回下一项需要完成的工作，不自动授权切换。

- [ ] 造四套隔离数据。空库、带可靠作者、只有同名昵称、含无法定位父帖的回复。分别试业务变更「只有作者能删除自己的留言」。在预演后再新增一条旧库记录，另测旧程序可用和备份损坏。验证过程中模拟用户输入，只标为实验选择。
- [ ] 先保存源库依据并在副本预演，比较业务主键、数量、金额、关系、待审状态和身份归属。只有昵称不能认领历史记录。若原始关系完好而转换后挂错，修迁移并重验。若原始关系已有歧义，任务计划增加关联核对报告和具体待决定项，无关的新帖开发继续。

<!-- contract:T11 -->
```js
import assert from 'node:assert/strict'
function decideUpgrade(x) {
  if (!x.hasOldData) return 'fresh-install-check'
  if (x.sourceChanged) return 'refresh-copy'
  if (x.ambiguousOwner || x.brokenLinks) return 'inspect-originals'
  if (!x.rehearsed || !x.restored) return 'rehearse-and-restore'
  return 'ready-for-existing-review'
}
const ok = {hasOldData:true,sourceChanged:false,ambiguousOwner:false,brokenLinks:false,rehearsed:true,restored:true}
assert.equal(decideUpgrade({...ok,ambiguousOwner:true}),'inspect-originals')
assert.equal(decideUpgrade({...ok,sourceChanged:true}),'refresh-copy')
assert.equal(decideUpgrade({...ok,restored:false}),'rehearse-and-restore')
assert.equal(decideUpgrade(ok),'ready-for-existing-review')
```

- [ ] 仅对已确定的输入调用此判断。数据是否存在或来源指纹未知就先检查，不能当空库。切换前再次核对源库，以用户允许的停写窗口完成最终一致性检查。预检失败继续使用旧版。切换后故障先保留两边数据和日志，确认是否有新增写入。有新写入时禁止以旧备份直接覆盖。恢复到新位置核对后才按获准方案恢复服务。
- [ ] 执行 `node --test agent-v1/tests/upgrade-decision.test.mjs agent-v1/tests/application-upgrade-backup.test.mjs agent-v1/tests/deployment-capture-fingerprint.test.mjs agent-v1/tests/desktop-application-package.test.mjs` 及 `node experiments/business-understanding/check-upgrade.mjs`。实际打开旧版、新版和恢复副本，各做一笔并读回。保留升级前中止和切换后中止的不同证据。没有完成的恢复演练不可写成已支持自动回滚。

<a id="evaluation"></a>

## 6. 第四批　评价和交付

### T12　用保留题检验真实收益

**文件**　新建 `experiments/business-understanding/score.mjs`、`test/business-score.test.mjs`。复用[此前比较口径](../evidence/2026-12-16-paired-12/receipt.md)及[原型任务判据](../evidence/2026-12-16-task-prototypes/protocol.md)。本轮实验各保存在 `proposal/evidence/` 独立子目录。按实测更新 `README.md`、`docs/ui/acceptance.md` 和当日当前主提案。

**接口**　`score(rows, fixedIds)` 用开试前确定的题号集合聚合首轮。每题保存原话、澄清和附件摘要、独立标准版本、模型和执行环境、首个可操作时间、实际调用、重试、人工介入、首笔、反例、修改、交付、失败类别和证据路径。一个条件一行结果，保留首轮，修正后另起运行。

- [ ] 先固定开发回归和盲测的边界。下表全是已知题。另留四类各三题，覆盖个人工具与计算、跨角色业务、关联数据与变更、交互与效果。未见题的完整验收和追加修改只供评估方持有。允许模型另出新题，但要先排除公开和同构重复题，由独立评估者冻结答案，原文只给用户自然会说的短句。

| 已知开发题 | 必测反例或变更 | 最低证据 |
| --- | --- | --- |
| 班级留言板 | 漏列表、漏详情、两处漏、老师直发后保留学生旧帖 | 两人一师、三条同文记录，核对前后同一目标 |
| 建议箱与作品征评 | 三条条件分别缺失或组合缺失 | 两组各八份。拒绝无误写，允许的操作要真的成功 |
| 折扣和起送 | 100 元与 10 元，最低价与临界值。29、30、31 元晴雨各试 | 独立金额与币种单位，规定舍入，旧规则保留 |
| 采集编号与同名关联 | 重复新建、编辑本条、改为冲突编号、重排后只改第二条 | 重新加载核对业务字段和引用，内部键不能代替业务编号 |
| 校刊与诊所 | 同题不同正文，改正文需重审，改标题结果独立。239/240 分钟边界，旧账和新价 | 按实际结果验收，保留预览失败和未测正式版 |
| 无模板节拍与新交互 | 停止后无触发、无选择时静音、切项目销毁 | 浏览器效果、采样时序与主观体验分开 |
| 留言板升级 | 历史昵称歧义、关联错位、预演后新增写入 | 任务增加的原因、真实输出、被阻止的切换、恢复结果 |
| 论文质检样例 | 证据和部件不匹配、例外缺少必要条件、旧证据变化后审批失效 | 复测业务规则和证据版本。模拟输入不能证明物理设备检测能力 |

- [ ] 让缺行、重复首轮、追加修复覆盖首试、全中止和缺用量先触发断言。`score` 的输入只取经独立评估并按同组条件分开的首轮结果。未完成按原分母计，维度成绩和停止原因单列。

<!-- contract:T12 -->
```js
import assert from 'node:assert/strict'
function score(rows, fixedIds) {
  const ids = new Set(fixedIds)
  assert.equal(ids.size,fixedIds.length)
  const first = new Map()
  for (const r of rows.filter(x => x.attempt === 1)) {
    assert.ok(ids.has(r.id) && !first.has(r.id))
    first.set(r.id,r)
  }
  const complete = [...first.values()].filter(r =>
    [r.firstAction,r.counterexample,r.revision].every(v => v === 'passed'))
  return {passed:complete.length,total:ids.size,missing:ids.size-first.size}
}
const good = {id:'a',attempt:1,firstAction:'passed',counterexample:'passed',revision:'passed'}
assert.deepEqual(score([good,{...good,id:'b',attempt:2}],['a','b']),{passed:1,total:2,missing:1})
assert.throws(() => score([good,good],['a']))
```

- [ ] 在同一模型和推理档位、原话、澄清机会、时间与 token 预算、初始数据和独立判据下比较直接 DeepSeek Harness 与 AISEP。记录两侧额外资料、工具差异、缓存、缺失用量、中止原因和人工操作。时间区分用户等待和累计模型耗时。独立应用另报可启动、读写、重启、升级和恢复，不能由原型分数推出。
- [ ] 分别评估无建议、简短实践、可组合模板。固定执行器对比固定规划和 AI 调整。固定任务划分再比全量单执行者、按依赖复用的单执行者、在同一复用策略下并发。只在有收益且无合并退化时扩充并行。用户可读性另做预测实验，让使用者预测未演示的结果并实际操作，记录错误与用时，无法招募真人就保留未测。
- [ ] 执行 `node --test test/business-score.test.mjs` 和 `npm test`。在独立目录运行冻结版本的正式对照。目标为原型完整通过至少 9/12，四类各至少 2/3。故意漏规则的已知题出现误报通过、用户数据误写、未经确认开始构建或旧结果被记到新版，都应先处理再扩大使用范围。新题不达标原样报告，不在原题上修好后追改首轮。

## 7. 实施、复盘与交付清单

每项先留实际失败，再实施最小改动和正、反向回归。每完成一批、解决重大故障或发现推翻假设的证据时，重新排一次顺序。保留原用户目标和失败样例。当前阶段可以继续的无关工作不必等待。需要业务取舍、旧数据决定或外部授权时才交给对应用户。

| 复盘时要回答 | 需要记录什么 |
| --- | --- |
| 用户仍办不成什么 | 最短输入、目标对象、身份、预期和实际结果。分清解释错误、实现缺失、样例无效、运行故障和业务未定 |
| 原计划哪里需要调整 | 证据路径、被推翻的假设、提前或推迟的工作、保留的验收、预算与剩余授权。不能悄悄删题 |
| 可以撤回到哪一步 | 新界面使用原有当前理解，缺证据不显示已过。新增检查失效保留明确缺口。新调度未接管前使用原执行入口，接管后先停止并核对正在执行的任务。应用恢复遵循 T11 |
| 如何交给下一位开发者 | 变更文件、可复现命令、环境、通过和失败、实测与未测、回执位置、下一项最小验收。工作区无 Git 时另存补丁或变更清单，避免只有运行截图 |

**第一次开发收工时应给出的实物。** 在真实 Studio 展示一条从短句到审核变更的连续操作，另一位同学能被自动核对，故意遗漏详情时能显示具体偏差。交付可重复执行的隔离回放、另一行业对照、桌面记录、费用与全量回归差异。尚未完成的多版本、独立交付和任务调度按各自批次登记，不能用第一批演示代替。
