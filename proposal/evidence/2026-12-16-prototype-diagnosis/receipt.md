# 原型、业务判断与验收之间的断点

2026 年 12 月 16 日 · [八份项目实际点击结果](handoff.json) · [查询与最小登记对照](controls.json) · [原始问答与五个故意改错的版本](results.json) · [上一批事前判据](../2026-12-16-task-prototypes/protocol.md)

**结论**　同一版本上有两种失败。用户已经可以试用的操作，交到本地验收时可能缺少成功证据。对用户最重要的计算即使被改错，系统也可能照样通过隔离回放。两者共同说明，需求、可操作行为和验收条件之间缺少可靠的对应关系。下文所有新测试都只在本机运行，没有实发模型请求，没有批准或生成应用。

## 1. 实际点击本地起草验收条件

[上次浏览器检查](../2026-12-16-task-prototypes/studio-browser-delivery.json)核对了试用、语言、需求理解以及打开和返回核对页。它要求零 POST，因此没有覆盖主动起草。此次使用[交付清单](../2026-12-16-task-prototypes/studio-projects.json)所列八个源项目的独立副本。比对全部文件指纹、工作版与试用数据后，在 1440×900 的 Chrome 里逐个点击「核对业务流程」及「按原型整理验收条件」。两个展示副本曾重设起始试用人，这里保留归档项目的起始人。未访问正在试用的实例。

| 工作版 | 试用回放 | 本地草案 | 预检缺了什么 |
| --- | --- | --- | --- |
| 微聊 | 通过 | HTTP 409 | 参与人读取消息的成功记录，以及建群、群内发言的成功场景 |
| 单句即时聊天 | 通过 | HTTP 409 | 参与人读取消息的成功记录 |
| 维修派单 | 通过 | HTTP 409 | 读取工单的成功记录 |
| 会议室预约 | 通过 | HTTP 409 | 读取预约的成功记录 |
| 联系人 | 通过 | HTTP 409 | 编辑、标记今天已联系 |
| 按对象估算 | 通过 | HTTP 409 | 调整阈值 |
| 逐户征询 | 通过 | HTTP 409 | 编辑同一户 |
| 批次登记 | 通过 | HTTP 409 | 编辑批次 |

[点击脚本](handoff.mjs)只准许浏览器访问临时本机实例的 GET 和这一个起草动作。八次均未形成建议。服务端有具体诊断，[HTTP 错误处理](../../../code/agent-v1/server/index.mjs#L4318)只向此请求返回通用码与消息，中文界面显示同一句英文报错。脚本在同一临时副本内再次调用本地起草函数，确认错误码相同，保存了更具体的诊断。原文件指纹与试用数据均未改变。八项是特选的历史交付样本，结果不能换算成所有需求的故障率。未试「用 AI 起草验收条件」，也未测试修复后的完整交付。

![按对象估算的中文核对页在起草后显示通用英文错误](draft-error.png)

### 为什么明明试过却缺记录

1. [交接读回](../../../code/agent-v1/server/requirements/space/hci/flow-readback.mjs#L13)会切换具体试用人，核对收件方和无关参与者的不同结果。[本地起草](../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs#L393)另从工作版场景补查询，成功查询给出角色、把 `actorId` 设为空。在四个项目的 `query.interaction.rows` 上都得到 `ACTOR_ID_REQUIRED`。同一份数据、角色和查询，只补原发起人的编号，四次都成功，行数分别为 2、2、1、1。只用发起人的单一角色也复现了有无编号的差异。生产实现应逐个使用合法参与者，包括收件人、非成员和拒绝对照。实验中的角色集合保持不变仅为定位原因。
2. [原型回放](../../../code/agent-v1/server/requirements/space/hci/trial-flow.mjs#L237)在已声明的场景外追加独立读回。[起草器](../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs#L474)从 `space.trajectories` 开始，并未直接取这些追加步骤。微聊的[登记场景](../../../code/agent-v1/server/core/flow-draft.mjs#L80)只覆盖两次单聊发送，[隔离检查](../../../code/agent-v1/server/requirements/space/hci/flow-readback.mjs#L28)才有群组。登记类的[场景清单](../../../code/agent-v1/server/core/register-draft.mjs#L130)也没有为每个已开放动作准备成功步骤。有的动作在隔离检查中执行过，有的只在先前浏览器中试过。[预检](../../../code/agent-v1/server/requirements/space/requirements-release/review-preflight.mjs#L267)要求每个范围内的操作有明确成功预期。缺证据时阻止发布有合理性，用户主动起草时却无法获得一份可修订草案。
3. [最小对照](controls.json)中，只含新增和读取的登记项目能起草。保持原话和计算不变，只加允许编辑便出现 `RELEASE_SCENARIO_COVERAGE_REQUIRED`。这排除了本机起草服务一律不可用的解释。只补查询人也无法解决其余缺失动作。

## 2. 一条真实答复被界面覆盖

[原问题卡](../2026-12-16-task-prototypes/blind-retest-shared.json)问分母，[实验提交的答复](../2026-12-16-task-prototypes/blind-retest-shared-answers.json)是“全部登记户数”。此次使用原模型设计，登记 101 同意、102 待定。刷新后只切换门牌筛选。全部、101、102、恢复全部依次显示 1/2、1/1、0/1、1/2。四次 `worldHash` 相同，全程的回放均为通过。实验采用“全体已登记户数不随浏览筛选变化”作为这句回答的解释。即使另需局部比例，也应保留可识别的全体口径，避免复用同一个标签。

![筛选前、只看 101、只看 102 时的实际页面](scope-comparison.png)

[问题指南](../../../code/agent-v1/server/core/register-intake.mjs#L28)鼓励询问分母，[可表达结构](../../../code/agent-v1/server/requirements/space/register.mjs#L84)却只允许记录字段、计入值和显示名。[计算](../../../code/agent-v1/server/requirements/space/register.mjs#L215)取当前筛选后的行数，[需求理解](../../../code/agent-v1/ui/studio/trial-guide.js#L115)按实现解释这一口径。[后补测试](../2026-12-16-task-prototypes/post-retest.mjs#L19)甚至明确要求筛到一户后分母变成 1。旧试验对两户改签、拒重复和历史的成绩仍然有效，但不能证明筛选后满足原答复。此处可以定位到软件自身的表达与默认行为，重复问同一题无法解决。

## 3. 固定用户原话和答复，只改一处设计

[复现实验](diagnose.mjs)使用四组归档问答，分别通过 Studio 的真实会话接口安装工作版。对每组保留原设计，再用五个人工改动版本逐一对照。每个版本使用新项目，通过桌面浏览器填写表单、保存、刷新并读取实际结果。原话、问题文本、答复、首轮及续答提示的摘要在各自配对内相同。改动的五份均为人为反例，与模型首试的成功率无关。

| 对照 | 原设计的实际结果 | 变动一处后的实际结果 | 为什么没有发现 |
| --- | --- | --- | --- |
| [征询](../2026-12-16-task-prototypes/blind-retest-shared-answers.json)，一户同意一户待定，未筛选 | 同意 50% | 按反对户数计算，却显示同意 0% | `shareCount` 从设计里读取应该计数的选项 |
| [估算](../2026-12-16-task-prototypes/blind-retest-numeric-answers.json)，3 份、单份 2 千克 | 6 千克 | 把乘改为加，变成 5 千克 | `computedValue` 独立重算，但运算符取自设计 |
| 同一估算，达到 3 就提示 | 有提示 | 将 ≥ 换成 >，无提示 | 最新行与算术检查没有单独核对这个阈值 |
| [联系人](../2026-12-16-task-prototypes/blind-retest-personal-answers.json)，恰好 90 天 | 不标记 | 把超过改为满，当天已经标记 | `elapsedEdge` 以设计中的比较符推导边界 |
| [体积](../2026-12-16-task-prototypes/targeted-volume-continued.json)，40×25×3 立方厘米 | 3 升 | 除数由 1000 改成 100，显示 30 升 | 通用公式没有进入二元运算 `op` 的重算分支，只检查了日期边界 |

九个版本均成功安装和刷新，额外隔离读回都通过。五对的工作版哈希各自改变，但原型回放报告逐对完全相同。用同一输入直接重编译，实际安装的表面配置与重编译一致。逐对比较草稿的动作、查询、场景和编译后的轨迹，摘要均相同，展示配置不同。详见 [results.json](results.json) 中的 `sameAsBase` 和 [登记读回逻辑](../../../code/agent-v1/server/requirements/space/hci/register-readback.mjs#L29)。原设计的 `originalQuestionSatisfied` 只判该行输入，征询另用 `globalMetricPreserved` 记筛选前后。

更直接的对照是一个[独立合成的最小登记例子](controls.json)。原句明确要求包数乘每包重量得到总重。加法和乘法两份设计的工作版哈希不同，两者都能起草，`compileDirectReleaseContract` 返回的 `suggestion` 整体摘要却一致，验收文字只要求新增和查看装箱记录，场景也只查新增和读取。这个结论限于本地建议，不代表整个来源包相同或正式应用必然算错。没有把两份草案当作人类确认。

## 4. 澄清问题提前固定了实现方式

[垫料首答](../2026-12-16-task-prototypes/blind-fresh-volume.json)选了试算表。用户随后已明确[按日期算满七天并更新为今天](../2026-12-16-task-prototypes/blind-fresh-volume-answers.json)。试算表的日期只用于记录，模型又要求手填已用天数。后来的[登记方案](../2026-12-16-task-prototypes/targeted-volume-continued.json)可以表达计算、时间和操作。两个历史版本、问题和答复都不同，所以另做了只改变问题所属工具的对照。

[四格实验](results.json)的 `route` 保留同一原话、问题文本、选项标签和自由答复。用一张真实的试算卡和一张人工构造的同文登记卡，各交给统一理解适配器两份相同的最终设计。调用完整分析的地方只记录入口，没有调用后备模型。

| 首轮问题归属 | 最终给出能按日期判断的登记设计 | 最终给出需要手填天数的试算设计 |
| --- | --- | --- |
| 登记 | 直接接收 | 转完整分析 |
| 试算 | 转完整分析 | 直接接收 |

[续答选择](../../../code/agent-v1/server/core/unified-intake.mjs#L201)以卡片所属工具决定后续指令，[编译](../../../code/agent-v1/server/core/unified-intake.mjs#L227)继续匹配工具类型。后备路径保留原话和答复，是否能补救及其花费均未知。上述实验能证明同一个可用设计受到先前选路制约，不能证明当时模型为什么选择试算。当前首轮系统提示长度为 28,551 个 UTF-16 代码单元，四个登记续答约 6,900 个。字符长度不等于 token 数，也不能凭此推断长提示导致选错。

## 5. 原话、未说出的偏好和默认知识

- “顺手估一下”可能由人给估值，也可能由程序公式算。“每次翻堆人记一下”允许本人登记和他人代录两种业务。首试仍按[原判据](../2026-12-16-task-prototypes/preflight.json)和[第二批原判据](../2026-12-16-task-prototypes/preflight-fresh.json)计分。没有问清会改变操作方式的选择，和用户已经给出答案后执行错误，需要分开统计。
- [普通入口](../../../code/agent-v1/server/index.mjs#L4569)调用[实践选择器](../../../code/agent-v1/server/knowledge/practices.mjs#L168)。当前代码对两组共六条首句均选出零条默认实践。合成价目表对照选出表单与金额两条。四个登记对照的首轮和续答均没有追加工程默认建议段。此结果仅说明这些输入与当前选择器的交集，不涉及[完整分析的模板检索成绩](../2026-12-16-english-library/receipt.md)，更不能证明强行增加建议有效。
- [快速路径初审](../../../code/agent-v1/server/core/collection-intake.mjs#L201)核对版本和编译有效性，明确标为 `semanticAudit:false`。[另一次异步 AI 复核](../../../code/agent-v1/server/core/task-review.mjs#L84)仅覆盖已生成的 `flow`，需要额外读回步骤。上批四次实发复核均在聊天、派单、预约类。登记和试算对照未进入这次复核。[实际账本](../2026-12-16-task-prototypes/accounting.json)统计了全部 32 次请求，只有这四次属于该复核。增加调用对纠正遗漏的作用还没有同条件证据。

## 6. 复现与边界

在项目根目录使用本机已有的 Node、Chrome 与 Playwright。先加载本机测试依赖。三个脚本默认只打印本次结果，临时项目由系统临时目录隔离。首次归档使用 `--record`，不要在已有回执上追加此参数。历史源项目须与清单指纹一致。若产品更新，先保留旧实测，另建新版实验目录，不把新版本结果写进旧回执。

```powershell
. ./tmp/flow-tools.ps1
node proposal/evidence/2026-12-16-prototype-diagnosis/diagnose.mjs
node proposal/evidence/2026-12-16-prototype-diagnosis/handoff.mjs
node proposal/evidence/2026-12-16-prototype-diagnosis/controls.mjs
node proposal/evidence/2026-12-16-prototype-diagnosis/verify.mjs
```

[原型对照](diagnose.mjs)和[交付实点](handoff.mjs)使用不加载本地配置的隔离服务器。模型端只允许归档回复或直接拒绝。前者的业务录入和复查经过 Chrome，问题与答复通过正式会话接口提交。后者经过界面点击真实本地起草按钮。[机制对照](controls.mjs)使用相同的场景执行器与本地起草函数。三个脚本前后均核对[交付指纹](../2026-12-16-task-prototypes/delivery-lock.json)。三张原始截图[全部](scope-all.png)、[只看 101](scope-101.png)、[只看 102](scope-102.png)按顺序横向拼接，未改动页面内容。未重跑全量产品测试，未评估后备 AI、正式构建、真人验收或与直接 Harness 的胜率。
