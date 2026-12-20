# 项目理解与 RDL 复核记录

2026 年 12 月 18 日 · [设计与验收](../../plans/2026-12-18-business-versions-and-rdl.md) · [讨论板](../../plans/2026-12-18-architecture-debate-board.md#rdl-versions)

**结论**　同一份业务原话下，执行结果会随限制变化。当前中栏和自带流程回放都可能看不出差异。独立写下原话预期，再在原生试用里换人操作，可以区分本次构造的情况。实验只测已知的三种规则和同一种关系结构。

## 试验一　规则写进去了多少

[验证程序](check-rdl.mjs)与[完整结果](checks.json)使用项目里的工作区编译器、需求空间存储、试用操作和中栏函数。使用两个故事，团队建议箱投票和作品征评。每个故事固定同一原话。人工改变三项条件是否出现在待编译的计划中。没有调用线上模型生成计划。单组中一份完整，七份故意遗漏不同组合。额外的[首轮记录](rdl-before.json)保留一对样本和历史查找的原始观察。

| 检查 | 建议箱 | 作品征评 |
| --- | ---: | ---: |
| 手工组合 | 8 | 8 |
| 不同的操作条件组合 | 8 | 8 |
| 自带流程回放通过 | 8 | 8 |
| 中栏解释有几种，含展开内容 | 1 | 1 |
| 换人操作后，符合原话全部五个预期 | 1 | 1 |
| 读取明确绑定的条件后，能分辨的组合 | 8 | 8 |

两人使用同一角色。按原话独立设定五个预期。甲发起应成功，甲对自己操作应拒绝，乙对甲首次操作应成功，乙再次操作和乙关闭甲的记录均应拒绝。检查成功时业务状态发生变化、拒绝时业务状态摘要未变。本轮未逐字段读回每一笔，未检查审核、查询或正式应用。`flowCheck` 通过仅代表通过该方案自带的场景。生成场景时，部分拒绝样例和限制依赖[同一个计划开关](../../../code/agent-v1/server/core/workspace-draft.mjs#L96)。关掉它，两者会一起消失。**不能用 2/16 估计产品成功率**，十四份坏样本是刻意构造的。

**为什么说明相同。** [用户原话记录](../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs#L152)把这条输入的三项限制一起放在一个待核对条目内，没给出具体规则引用。这个编译器产生的「非作者」使用否定相等的表达式。[提取器](../../../code/agent-v1/server/requirements/space/hci/linked-records.mjs#L99)识别另一种写法。它也没有为这组重复限制和仅创建者操作生成相应说明。两份方案在[中栏](../../../code/agent-v1/ui/studio/trial-guide.js)都显示了相同的角色动作和「成员均须关闭建议」。后者容易被误读为所有成员都要操作。展开后还列有「内部标识」。已移除的技术栈行与这些缺口分开处理。

**最小实验**　在已知动作、对象和输入关系的前提下，用现有[规则构造器](../../../code/agent-v1/server/core/workspace-rules.mjs)重建参照片段，只在最终落地的必要条件中做精确结构匹配。两组 16 份里，三种限制的匹配结果均与这几笔试用一致。把条件放入可绕开的分支，在只读结构试验中不会将它认作硬性条件。这个分支没有执行。匹配器复用了编译器，**它只验证说明能否对应规格，不能充当独立验收**。动作位置是实验事先给的，没有实现自动匹配、通用语义等价、自写算法核验或 Studio 版本界面。不同写法、规则冲突、自定义代码依然可能需要独立核对。

## 试验二　工作记录能否直接当业务版本

- 同一请求在草稿中对调评论和投票。同一个 `action.work.add1` 从投票变为评论，结构比较报告 12 处变化。这里改变了编译顺序，未给已存数据做迁移。不能据此声称界面拖列必然触发 12 项差异。
- 只把 `presentation.historyColumns` 从空改成一列，工作哈希改变，已有对象比较列出 0 项。`spaceHash` 同时覆盖展示、来源和决定，不能直接给用户编业务号。`presentation` 中也有操作、审批和计算相关的信息，不能整段排除。
- 保持新哈希不变，连续追加空的内部写事务。第 23 次后还找到修订 1，第 24 次后返回 `FIRST_WORKING_VERSION`，此时修订 1 仍在磁盘上。这里验证的是 [DSL 视图的回溯窗口](../../../code/agent-v1/server/requirements/space/hci/dsl-change.mjs#L226)，与聊天次数无固定关系。存储另有[上限 200](../../../code/agent-v1/server/requirements/space/schema.mjs#L23)和[清理逻辑](../../../code/agent-v1/server/requirements/space/space-store.mjs#L113)，本次未跑到第 201 份。
- [合成组件复验](summary-replay.json)重用了[既有浏览器脚本](../2026-12-18-architecture-discussion/check-understanding.cjs)。新增「只能回复别人」高亮一行，移除时零行。只看显示行不足以判断底层是否取消了规则。

## 试验三　中英文 Studio 与回归

[真实 Studio 隔离测试](check-studio.mjs)用仓库调拨样例在临时端口启动服务。浏览器限制为该服务的只读请求。两个桌面尺寸各核对中文首次显示、点击展开、键盘收起、切英文、英文刷新、切回中文。共 [10 个记录点](studio.json)，均只有一份项目理解，未见技术栈行或横向溢出，未观察到浏览器写请求或页面异常。没有借此验证尚未接入的历史对比。新增的双语断言在删行前失败、删行后通过。[相关测试](targeted.log) 77 通过，零跳过。

[全量两次摘要](test-summary.log)保留失败和跳过。第二次指定本机 Playwright 和 Chromium 后，1,537 项中 1,534 通过，2 失败，1 跳过。两次失败项目相同。

1. [统一入口](../../../code/agent-v1/tests/unified-intake.test.mjs#L58)用测试替身给出缺少业务编号的方案。[隔离复现](check-intake.mjs)显示「编号唯一」原话还在，但输入只有内部标识、名称和关联字段，仍通过草稿检查，未交给完整流程。[回执](intake.json)不代表真实模型输出频率。应检查业务编号是否有独立字段和按正确范围查重的动作，不能把系统内部键唯一当成满足要求。
2. [Windows 启动测试](../../../code/test/studio-config.test.mjs#L138)调用的根目录 `start-aisep.ps1` 不存在。Node 复用检查在此前已通过。此轮未改变启动入口。另有一项系统不允许创建合成文件符号链接，保持跳过。

## 怎样复查

在仓库根目录用 Node.js 24 运行。浏览器部分需让 Node 能找到 Playwright，`CHROME_PATH` 与 `AISEP_CHECK_BROWSER` 指向本机 Chromium。本次 Chromium 为 147.0.7727.15。

```powershell
$e = 'proposal/evidence/2026-12-18-rdl-versions'
node "$e/check-rdl.mjs"
node "$e/check-intake.mjs"
node "$e/check-studio.mjs"
node proposal/evidence/2026-12-18-architecture-discussion/check-understanding.cjs
node --test --test-reporter=spec code/test/prototype-view-host.test.mjs code/test/role-understanding.test.mjs code/agent-v1/tests/trial-guide.test.mjs code/agent-v1/tests/transfer.test.mjs code/agent-v1/tests/review-revisions.test.mjs code/agent-v1/tests/workspace-rules.test.mjs code/agent-v1/tests/workspace-collaboration.test.mjs
npm --prefix code test
```

[第五题三轮对话](topic-5-dialogue.json)由 Antigravity CLI 的 `gemini-4-carbon-high` 在同一 `E:\AISEP_New` 工作目录与之前的会话内完成。三次成功，没有重试。从写入问题到收到回复分别约为 155、107、102 秒，精确时刻见原始记录，CLI 的 token 数属于累计读数，单轮收费未知。没有实发 DeepSeek、操作用户真实项目、采用业务修改、启动工程生成或部署。模型的建议与本地试验分别记载。
