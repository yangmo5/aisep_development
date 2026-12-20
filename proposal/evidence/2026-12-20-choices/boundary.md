# 选择如何进入试用，哪些结果还不能保证

2026 年 12 月 20 日 · [打开失物招领](http://127.0.0.1:4395/?lang=zh-CN&project=p_20261220_aa93d1) · [八个试用项目和首试记录](receipt.md) · [本版提案](../../2026-12-20-aisep-proposal-v04.md#dec20-choices) · [源码清单](delivery.json) · [最终复核](delivery-check.json)

**先看结论**　失物招领可以从问题卡的回答一路试到同一个人对同一件物品的第三次核对。歌单和授粉验证了删除、互斥和双向共用额度。四道提前隔离的陌生题里，首次只有歌单完成所有操作。看过题并修正实现后，用原输出回放，四题都能跑完。我们还没有在本版新增一组未见题来验证改善幅度。

## 在 Studio 里看什么

打开[失物招领](http://127.0.0.1:4395/?lang=zh-CN&project=p_20261220_aa93d1)，展开中栏「你的选择」和上方折叠的问答，核对回答原文。按「先试试」旁的「登记失物」，右侧按钮得到焦点，再按回车才会打开表单。要验证已有记录，点灰色双肩包，记录陈楠核对通过。陈楠对这件物品已有两次失败，第三次应被拒绝。改成赵敏可继续，陈楠仍可核对棕色卡包。操作会保存在试用副本。若记录已变，以当前记录为准。

[有三件失物的试用副本](delivery-direct/1280-answerwords-S2.png)与[空表上的键盘定位](delivery-navigation/1280-0-zh-CN-1.png)是两个独立副本。只有项目、工作版摘要、修订号和已提交的首轮问答回执都对得上，才会显示当前选择。预览、推荐、未提交输入、失败回答及旧版回执不充当当前决定。长回答可以展开。仅在主表有唯一可用的独立创建操作时提供定位。账号注册入口对成员隐藏，注册设备之类的公共业务动作仍可见。

[导航实现](../../../code/agent-v1/ui/studio/trial-guide.js) · [回执筛选](../../../code/agent-v1/ui/shared/conversation-content.js) · [中栏渲染](../../../code/agent-v1/ui/studio/project-summary.js) · [导航回归测试](../../../code/agent-v1/tests/trial-navigation.test.mjs)

## 数字怎么读

| 证据 | 实际结果 | 能说明什么 |
| --- | --- | --- |
| [先固定版本](freeze.json)、[随后独立出题](holdout.json)、[首次实发](receipt.md) | 应澄清的 2 题都问到，已明确的 2 题没多问。2/4 到达试用，1/4 做完操作 | 首次问对问题后仍会失败。表决选项误判 4/7，原型只供三人投票。互评示例超过当时的步数限制，提成的过滤求和短写解析失败 |
| 用相同输出重放[表决](delivery-N1.json)、[歌单](delivery-N2.json)、[互评](delivery-N3.json)、[提成](delivery-N4.json) | 30、15、17、11 步，共 73 步，4/4 通过。表决现在使用原声明，两条归档回复就够了 | 旧反例可复现且已处理。[逐条比对](delivery-check.json)确认 6 条回放回复与每题最初的输出按顺序逐字相同。未用后续重试替换，首试成绩保留 1/4 |
| [13 组独立 HTTP 试用](delivery-regression.log)及[严格汇总](delivery-verified.json) | 221 步包含前述 73 步。43 次业务拒绝都核对了非空的前后数据摘要，全部相同 | 包含切身份、读回和重启。没有把这批脚本操作写入产品的业务核验或用户确认 |
| Chrome [关联选择](delivery-desktop/receipt.json)、[互评和歌单等](delivery-advanced/receipt.json)、[答后试用](delivery-live-desktop/receipt.json) | 1440×900 与 1280×800 各 11 + 20 + 20 次试用请求，共 102 次 | 两个窗口均在真实 Studio 上操作。日常试用没有新增模型请求 |
| [问题卡](delivery-cards/receipt.json)、[导航](delivery-navigation/receipt.json)、[八项目直开](delivery-direct/receipt.json) | 6 张卡各看两次，3 个项目各窗口按 5 个步骤检查导航，8 个链接各窗口打开一次。以上均为零 POST | 卡片未提交。鼠标、键盘定位未切身份或改数据，保留草稿并可刷新恢复。16 次直开无页面错误或横向溢出 |
| [注册设备与注册账号](delivery-controls/receipt.json) | 单独 4 次请求，每个窗口各提交一条虚构设备记录并切换一次游客。成员可登记设备，注册账号只为游客显示。刷新后新设备仍在 | 手工编排的原生 RDL 公开动作。使用真实 Studio 和实际试用存储，未测自然语言生成。与上方 102 次分开计数 |
| [定向测试](delivery-focus.log)与[全量测试](suite-delivery-12.log) | 定向 81/81。全量 2,070 项，2,069 通过，0 失败，1 跳过 | Windows 拒绝创建测试用符号链接。定向回归与全量有重叠，不能相加。第一批 `db01163a` 的 2,051 项见[当时记录](release-check.json) |

## 本地能查什么

[规则入口](../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs)只对 `space.llm.rules` 从成功示例的操作前状态、输入和身份复制隔离环境。[额外试跑](../../../code/agent-v1/server/requirements/space/drafting/rule-boundaries.mjs)每份声明最多 24 次，先用各动作的首份样例试直接除数为零，再试同一动作的其他样例，最后用剩余预算试可识别的整数临界值与日期前后。超过上限仍可能漏测。记录除零、整数溢出、执行抛错及拒绝后数据变化。业务允许或拒绝的结果不能自动证明口径符合原话。试跑不写入 `businessCheck`，也不会改用户的试用记录。

- [日历比较](../../../code/agent-v1/server/core/rule-expression.mjs)要求有序比较两端都能确定为日期。若条件表达式用于表示日期，两分支都要能给出日期。普通编号、金额和文本不参与此转换。[规则测试](../../../code/agent-v1/tests/rule-probes.test.mjs)包含反向、闰日、条件日期、查找与行内比较。
- [分装接口](delivery-zero.json)走真实 Studio，使用 **两条预设模型回复、零次实发**。第一条漏掉除零，第二条只在原检查前增加非零条件。0 和 80 份都被拒绝，数据不变。4 和 3 份算出每份 25 和 33，重启后保留。修正只在确认输入是必算的直接除数时接受，最多一次。修改金额、角色、旧条件、样例和预期均不接受，条件分支里的零不被自动全局禁止。[修正入口](../../../code/agent-v1/server/core/collection-intake.mjs)会重新编译和试跑。真实模型能否稳定交出符合这些限制的修正仍待验证。
- [四题的额外试跑](delivery-samples.json)依次有 10、0、0、9 次。互评原话有 1 到 10 分，归档声明也通过 `inv_score_range` 约束整张评分表。当前额外试跑未从整表约束逆推出分数输入，因此该题新增检查数为零。[独立 HTTP 记录](delivery-N3.json)里的 0 分与 11 分都被明确拒绝，前后数据摘要相同。这两项结果不能混为一谈。

### 保留失败和更正

[日期和除零](boundary-red2.log)、[修正越界](boundary-red-repair.log)、[导航未出现](nav-red-chrome.log)、[问答折叠](nav-fold-red.log)、[登录后仍有游客入口](nav-identity-red.log)、[检查次数耗尽](probe-budget-red.log)、[条件分支多请求](probe-retry-red.log)、[条件日期与反向非零条件](neon5-red.log)均保留修正前失败。

[最初审计失败](boundary-samples.log)是我把互评分数误当成动作上的直接比较，错误要求必须得到一条分数试跑记录。[第二次](sample-audit2.log)则传错回放文件前缀。两次故障独立，原[执行记录](boundary-runs.json)保留。传入正确前缀后先得到了[试跑明细](sample-audit-final.json)，又在[核对脚本](sample-audit.mjs)里明确检查原话、整表约束、零次额外试跑，以及两次独立拒绝的原因与非空数据摘要。结果见[首次更正](sample-audit-verified.json)与[本次重跑](delivery-samples.json)。

[总账脚本](make-boundary-check.mjs)读取[独立校验](check-release.mjs)保存的结果，再检查源码清单、13 组步骤、拒绝前后数据、窗口、提交、分装和互评证据。可在项目根运行 `node proposal/evidence/2026-12-20-choices/make-boundary-check.mjs` 复核已有回执。此命令仅重算汇总，依赖未变化的代码及归档证据。

### 全量首跑中的 CSV 下载失败

[默认并发全量首跑](suite-delivery.log)共 2,070 项，2,068 通过，1 失败，1 跳过。一个 SQLite 升级后的 CSV 检查在限定等待时间内没找到下载文件。[单独重跑该文件](delivery-effect-retry.log)7 项全过。保留首跑失败记录，使用[同一版本、同一套测试](delivery-retry.json)的 `node --test --test-concurrency=12 test/*.test.mjs agent-v1/tests/*.test.mjs` 复跑，未放宽断言，也未增加超时时长。总表展示[降低并发后的全量记录](suite-delivery-12.log)。目前无法从一次重跑判断根因，仍需注意高并发时的下载稳定性。

## 最后一次复审改变了什么

[初次输出超时](neon6-timeout.json)后续接同一会话。[Neon Extra High](neon6b.md)提出三项疑问，[会话累计用量](neon6b.json)为 150,980 个 token。下面按实证分别处理。最后的改动由本地测试和真实浏览器复核。

1. **同一动作的后续输入。** 同一动作前 11 次跳过除法，第 12 次才分摊。首条记录试零没有问题，但对最后一条试零会触发除零。过去空余预算已经用来试邻近数值。[先失败](neon6-red.log)，调整顺序后[用原有上限重试](neon6-green.log)。分支中的错误仍然不能授权平台全局禁止零。
2. **业务表单被误当成注册账号。** 以前只要操作名或内部标识出现「注册」并带口令就会隐藏。现在只匹配完整账号动作名称及相应输入字段，证据不足时保留业务入口。自定义的账号名称仍可能漏识别，这项界面判断不改变命令权限。从[第一次画面](reviewed-controls/1280-device-member.png)又发现成员说明只写了查看。加上[角色说明反例](summary-public-red.log)后，让项目理解按每个角色使用相同的可见性判断。[修后测试](summary-public-green.log)与[设备登记](delivery-controls/1280-device-member.png)、[成员端账号表单隐藏](delivery-controls/1280-account-member.png)、[游客端账号表单出现](delivery-controls/1280-account-guest.png)有对应证据。[构造脚本](review-controls.mjs)显式指定了公共动作，普通短声明默认会绑定具名角色。
3. **特殊试用身份。** `persona` 模式下 `roleId` 为空，角色来自 `persona.roleIds`。这是可复现的组件问题。当前[关联表投影](../../../code/agent-v1/server/requirements/space/hci/linked-records.mjs)在具有独立身份上下文时直接返回空，未发现普通 Studio 可以走到该组合。角色选择、右侧和中栏共用[身份判断](../../../code/agent-v1/ui/shared/trial-roles.js)，保留组件测试，不计作线上故障。

[第一轮边界检查](boundary-check.json)对应 `a8c63a4d`，2,066 项测试。[复审改动](reviewed-check.json)对应 `6836caee`，2,069 项。补齐成员说明后，最终快照为 `c0841b67`。三个版本的测试结果不相加。[最终执行顺序与用时](delivery-runs.json)和[4395 读回](delivery-served.json)分别记录首跑各阶段、服务实际返回的四个界面模块、八个项目的工作版和试用数据。该服务随运行终端存活，重启方法见[项目说明](../../../code/README.md)。

## 开发协作与用量

[第一批用量](usage.json)含 42 次真实 DeepSeek 请求，其中一次超时缺用量，其余共 553,295 个 token。四道陌生题首次共 10 次、132,807 个 token。后续边界和导航开发没有新增 DeepSeek 实发。产品配置仍用 `unified`、`workflow-v3` 和 `deepseek-flash` high。以下开发协作通过项目根的 Antigravity CLI 只读完成，计量与产品分开。

- [Carbon High 第一次边界讨论](carbon4.md)为整理摘要，未保留逐字回复，用量未知。采纳了使用试用副本独立试跑的建议。早期摘要对互评表达式的描述不完整，实际归档同时包含 `every`、`count` 和 `sum`，分数范围以[原声明](delivery-replay-N3.json)为准。
- [Neon Extra High 审查](neon5b.md)首次等待 140 秒超时，续接原会话后得到结果。[元数据](neon5b.json)报告会话累计 124,803 个 token，仅记一次。长样例耗完检查次数、条件日期、守卫除数和反向非零条件均已用本地反例核实和处理。
- [Carbon High 后续讨论](carbon5.md)用量为 [32,955 个 token](carbon5.json)。它建议只对数值分歧用同一组事实计算不同选项的结果，能看出差异时才展示。这条建议尚未实现，即使算对也可能把公式贴在错误选项上。

## 仍待核实

表决的两份实现分别允许截止当天计票和次日计票。互评有经办人代录和按身份打分两版。提成仍以分显示。需要再用新题检查，尤其是用户改口、跨身份和旧记录。当前没有同条件直接 DeepSeek Harness 对照，不能据此宣称有普遍优势。八个项目均为隔离试用副本，回答为脚本模拟。未代用户采用、批准、生成正式软件或部署。
