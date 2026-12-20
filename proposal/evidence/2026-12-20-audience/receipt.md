# AISEP RDL v2 试验回执 · 澄清、换人核对与存量改口

2026 年 12 月 20 日 · 电脑浏览器 Studio · [原题和预期](cases.json) · [合唱团](holdout.json) · [短句对照](first-turn.json) · [实验代码](../../../code/experiments/rdl-v2/)

## 可以复验的结论

这批验证到试用工作版和可编辑的验收草稿。工作区保留[一张未答问题卡](open-question.json)、[六份重放工作版](release.json)和[两份实发结果的试用副本](live-fixtures.json)。六份重放工作版沿用归档的模型声明，其中三个留言板项目使用按旧问题、选项和理由重建的首卡。单独保留的未答问题卡来自本版首轮实发。答复与项目标题由实验设置。界面通过真实 HTTP 服务读写试用状态。个人项目和正式库没有参与。脚本在一次性副本中操作“采用”，真人批准、正式构建和部署均为零。

### 从一句话开始

[前次首问](../2026-12-20-rdl-v2/brief.json)和[本次失败](current-brief.json)来自同一句“我想做一个轻量的留言板软件。”。后一次直接推定访客公开发帖，增加可选昵称。独立重放发现空昵称样例期望允许、执行却拒绝，触发一次修复请求，已被实验限额拦住。能否编译和是否应先询问是两个独立问题。

在 `rdl-linked/4` 中把“谁点按钮”和“谁有权发布与看见”分开。[留言板](first4-brief.json)问了一题，但理由夹带了未承诺的删改权。[待办](first4-personal.json)把 `read` 按表名写到声明外，转入完整路径。[心愿墙](first4-specified.json)能操作，却漏掉“都能立即看到”的换人核对。现仅在映射完整、角色已声明、表内没有另一份读取声明时转换写法。冲突、漏表与空名单仍拒绝。[待办旧回答](verify5-personal.json)与[心愿墙旧回答](verify5-specified.json)分别回放成功。

`rdl-linked/5` 首轮再次实发，问题卡答复保留 `rdl-linked/3`。以下每行只有一个新回答，不据此计算泛化成功率。

| 原始输入 | 最新首轮 | 实际检查 |
| --- | --- | --- |
| 我想做一个轻量的留言板软件。 | [一题，三个选项](first5-brief.json) | [实际问题卡](smoke5-1280-p_20261220_f4c46c.png)未答，推荐显示为 AI 建议。另在副本中[选择第一项并实发](first5choice-public.json)。原型已出现，但新措辞未触发换人。改进识别后[原回答同提示重放](boundchoice-public.json)，第二人见到同一条 |
| 我想做一个轻量的待办清单软件。 | [无追问](first5-personal.json) | 新建、标完成、拒绝重复、刷新、删除 |
| 想做个小组心愿墙。成员写下一句心愿，提交后所有成员都能立即看到。 | [无追问](first5-specified.json) | 第二人读到同一条心愿，切换和刷新不改业务值 |

[三份最终工作版的独立试用](direct5.json)核对动作和记录标识。新卡另外两个选项未重新实发。下方审核与只读的实发使用前次问题卡。旧题、已知句式和公开的对照题均不能计为未见盲测。

### 权限与计算

- [旧审核候选](before-review.json)能表达权限，原固定分支却提前拦下。[另一份错误回答](cold-review.json)放宽作者待审可见、增加兼任与输入限制。[未通过的复放](misread-review.json)保留诊断。改后仅把已选且不冲突的结果写入提示，用独立试用判定候选。[审核后公开](corrected-review.json)、[直接公开](corrected-public.json)和[访客只读](third-news.json)各有真实请求。新审核声明只有提交和公开。另一个[含驳回的版本](smoke5-1440-p_20261220_9dbc0a.png)保留两个选项，便于核对取消、重复和驳回路径。
- [观鸟社首次](before-watch.json)走入固定流程。[重新路由](routed-watch.json)发现英文角色名。[新回答](fresh-watch.json)和[反馈实发](modifyLive.json)保留原记录。反馈初次试验暴露新旧预期混用，[修正后的回放](v3Preview.json)显示原工作版可读一条、预览零条、业务摘要相同。两个作者加一位社长在[1280](draftedEdit1280.json)和[1440](draftedEdit1440.json)分别经历起草、预览、脚本点击采用、刷新、重整、继续通过一条，各 27 项检查通过。此前放弃路径也保留。
- [设备维修问题卡](inverse-reverse.json)询问结单后谁可看。[全体](inverse-team.json)和[实际结单人](inverse-handler.json)两份回答应在另一维修员能否看到目标这一点上相反。下节验证同项目改口。
- [合唱团名额](cold-quota.json)实发一次，独立[五项业务检查](v3Quota.json)全过。两个场次初值为 8 和 6，甲场登记 3 人后余 5，超额拒绝，再登记 5 人余 0。乙场登记零人被拒。拒绝不写，刷新可恢复。[第一次驱动错误](quotaRun.json)与[排查记录](quotaInspect.json)保留。脚本曾把系统自动编号和引用字段都当作随机编号。独立试验不回填为平台的自动证明，界面仍诚实显示部分规则“暂未核实”。

### 同一工作版的权限收窄和恢复

从全体维修员可读的合成工作版副本开始。用真实试用服务创建三单，员工甲报打印机与门禁机，乙报投影仪。维修员甲结打印机，乙结投影仪。先整理本地验收条件。浏览器在中栏发送改口，读取预览后点击采用，刷新并重整验收草稿。每一步切回四人取实际记录集合，比较业务值摘要。

| 试用身份 | 仅实际经手时 | 恢复全体维修员时 |
| --- | --- | --- |
| 员工甲 | 打印机、门禁机 | 打印机、门禁机 |
| 员工乙 | 投影仪、门禁机 | 投影仪、门禁机 |
| 维修员甲 | 打印机、门禁机 | 打印机、投影仪、门禁机 |
| 维修员乙 | 投影仪、门禁机 | 打印机、投影仪、门禁机 |

1. [驱动器错误](repairLive.json)按位置选错动作，未请求模型。调整为按稳定标识定位。[原提示](repairLive2.json)实发返回不支持，下一次完整分析未发出。首轮曾解释经手人规则，反馈提示遗漏可用语法。
2. 复用同一段声明说明后，[首个实发](repairShared.json)通过预览和模拟采用，但试验要求整个编译后结单动作字节相同，失败。核对[编译器](../../../code/agent-v1/server/core/composable-draft.mjs)可见，选择引用行和更新目标前都需要检查可见性。验证调整为原动作声明完全一致，创建不变、结单角色与写入不变、原来源保留，查询与受影响的守卫追加新依据。保留原失败与[同提示重放](repairBound.json)。
3. [分段回切](repairReturn.json)先重放收窄再实发恢复。[连续两次实发](repairContinuous.json)另用一份副本，改口阶段不重放，每次一请求，分别 3,377 与 2,784 token，20 项观察通过。[收窄后](repairContinuous-restored.png)和[恢复后](repairContinuous-team.png)的验收文字与四人实际结果一致。首次建项目和首轮澄清并未在该次连续试验内重新实发。

### 工程审阅与回归

[旧审阅页](reviewRed.json)对 RDL 项目只给泛提示。[旧草稿](criteriaBaseline.json)五份均漏掉关键范围或公式。现在打开“生成应用”复用当前业务行，不夹带试填值或批准。[审阅页](reviewFinal1280-release-handler.png)与[可编辑草稿](reviewFinal1280-release-handler-criteria.png)可对照。仅打开与返回没有写请求，不调用模型，不构建。主动点击整理会产生一份本地草稿，并可能写入已有动作对应的结构声明。五份[本地核对](criteriaFinal.json)内部修订从 2 到 3，除规格标识外的行为契约、试用业务值和换人结果不变。未保存正式验收、未确认权限、未开始工程。

[返回后回执缺失](returnRed.json)与[再改口时范围引用悬空](after-draft-red.log)均已复现并补测。仅相邻的服务端结构投影且行为契约相同，才保留原身份的回执显示。修改时只承接有服务端投影依据的能力，移除已删除操作的派生引用。变更保留溯源关系，旧草稿不会成为新工作版的有效审阅。

| 验证 | 已保存的结果 |
| --- | --- |
| 实际服务 9 项目 | [两尺寸共 18 次加载](smoke5.json)，无写请求或页面异常 |
| 六项目操作 | [1280×800](end1280.json)和[1440×900](end1440.json)各 69 项，涵盖键盘确认页、取消、刷新、失权清除、同角色隔离和只读拒写。另两份新回答[1280](answer1280.json)与[1440](answer1440.json)各 21 项 |
| 生成审阅 | 两尺寸各四项目，[1280](reviewFinal1280.json)与[1440](reviewFinal1440.json)。重开后草稿与修订相同，主动整理只提交一次。旧[并发超时](release1280.json)单独重跑通过 |
| 旧五题 | [两路径各 20 项](../2026-12-20-rdl-v2/finalV5.json)重放通过。V2 提示摘要与原实发不同，只说明旧声明仍可编译和执行 |
| 测试 | [定向 39 项](unit-release.log)通过。[前次全量](suite-release.txt)2,110 通过、0 失败、1 跳过。[收尾复跑](suite-close.txt)2,109 通过、0 失败、2 跳过。设好 Playwright 路径后 Chrome 单独补跑通过。Windows 符号链接一项仍跳过 |

### 讨论和审查的作用

网页版 Gemini Carbon 高讨论按发送轮次记。第 11–18 轮推动对照记录、换人、分叉拒绝、失权详情和只读拒写。第 19–23 轮提出新提示须实发、撤回动作不能靠改读权掩盖、驳回不宜强加、存量改口应继续操作。第 24–27 轮带来审阅、内部修订、旧草稿和同名操作变义的反例。第 28–31 轮带来维修工单双向实发与分段重放的区分。第 32–34 轮补充短句对照和下一轮正式应用验收。收尾时另请 Carbon 高复核提案摘要，明确连续两次实发改权限只验证了一个工单副本，三个短句没有做同样的连续改动。讨论本身不算验证。Neon Extra High 两次较宽审查分别在 300 秒和 240 秒超时，仅完成[只读拒写片段](neon3.log)和[操作来源承接片段](neon4.log)复审，已加入拒绝前后可见对照及部分修改不丢原来源的检查。

### 请求账目

本目录 27 份带计量的实发文件包含 28 个 DeepSeek 请求，合计 **130,161 token**。请求设置为 DeepSeek Flash high，实际服务端模型标识未独立核实。实验额外拦下 7 个修复或展开请求。总数包含失败、重新取样和不同版提示。旧问题卡、纯重放、CLI 与网页讨论不计入。耗时按记录给出，早期按单步 Studio 流程，维修按请求本身，不能拿总和当墙钟时间或作模型速度对照。`blocked` 表示限额内未完成。`failed` 可含试验断言错误。`preview` 只表示获得预览。

| 记录 | token | 毫秒 | 拦下额外请求 | 当次记录状态 |
| --- | ---: | ---: | ---: | --- |
| [modifyLive.json](modifyLive.json) | 4,053 | 11,438 | 0 | `preview` |
| [before-review.json](before-review.json) | 6,873 | 18,861 | 1 | `blocked` |
| [before-public.json](before-public.json) | 3,200 | 5,456 | 0 | `prototype` |
| [before-watch.json](before-watch.json) | 951 | 938 | 1 | `blocked` |
| [routed-watch.json](routed-watch.json) | 5,618 | 9,345 | 1 | `blocked` |
| [fresh-watch.json](fresh-watch.json) | 6,697 | 13,023 | 0 | `prototype` |
| [inverse-reverse.json](inverse-reverse.json) | 5,620 | 11,494 | 0 | `intake-clarification` |
| [inverse-team.json](inverse-team.json) | 5,180 | 12,995 | 0 | `prototype` |
| [inverse-handler.json](inverse-handler.json) | 6,167 | 16,286 | 0 | `prototype` |
| [third-news.json](third-news.json) | 5,853 | 17,637 | 0 | `prototype` |
| [cold-review.json](cold-review.json) | 5,029 | 11,986 | 1 | `blocked` |
| [cold-public.json](cold-public.json) | 4,284 | 11,134 | 0 | `prototype` |
| [cold-quota.json](cold-quota.json) | 8,390 | 36,630 | 0 | `prototype` |
| [corrected-review.json](corrected-review.json) | 5,588 | 17,538 | 0 | `prototype` |
| [corrected-public.json](corrected-public.json) | 3,807 | 8,532 | 0 | `prototype` |
| [repairLive2.json](repairLive2.json) | 3,118 | 8,364 | 1 | `failed` |
| [repairShared.json](repairShared.json) | 3,673 | 6,585 | 0 | `failed` |
| [repairReturn.json](repairReturn.json) | 3,554 | 12,303 | 0 | `passed` |
| [repairContinuous.json](repairContinuous.json) | 3,377 | 5,920 | 0 | `passed` |
| [repairContinuous.json](repairContinuous.json) | 2,784 | 3,272 | 0 | `passed` |
| [current-brief.json](current-brief.json) | 5,512 | 10,157 | 1 | `blocked` |
| [first4-brief.json](first4-brief.json) | 3,889 | 3,842 | 0 | `intake-clarification` |
| [first4-personal.json](first4-personal.json) | 4,515 | 5,377 | 1 | `blocked` |
| [first4-specified.json](first4-specified.json) | 4,855 | 7,388 | 0 | `prototype` |
| [first5-brief.json](first5-brief.json) | 3,738 | 2,696 | 0 | `intake-clarification` |
| [first5-personal.json](first5-personal.json) | 5,125 | 8,435 | 0 | `prototype` |
| [first5-specified.json](first5-specified.json) | 4,318 | 5,733 | 0 | `prototype` |
| [first5choice-public.json](first5choice-public.json) | 4,393 | 11,697 | 0 | `prototype` |

### 复验方法

在项目根目录使用 Node 24，桌面试验需要本机 Chrome 和可解析的 Playwright。以下示例只读归档并在临时副本内运行，不请求模型。每次使用新标签，原实验目录与归档须保留。

```powershell
node --test code/agent-v1/tests/audience-intake.test.mjs code/agent-v1/tests/rdl-v2.test.mjs
node code/experiments/rdl-v2/audience-first-turn.mjs repeatFirst
node code/experiments/rdl-v2/audience-review.mjs repeatReview 1280 all criteria
node code/experiments/rdl-v2/audience-browser.mjs repeatEdit release 1440 watch afterDraft
node code/experiments/rdl-v2/audience-repair.mjs repeatRepair replay repairContinuous 1280 continuous
```

下一步保留原标准，先在获真人批准的工作版核验独立应用。核对空库与四人读写，再用新领域、陌生措辞和独立评审检验泛化。没有同预算直接 DeepSeek Harness 对照，不能据此声称 AISEP 更优。
