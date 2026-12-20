# 2026 年 12 月 14 日 · AISEP v02 复核记录

被核对的文件为 `2026-12-14-aisep-proposal-v02.md`，SHA-256 为 `b5fb8a864ab72c13db88d3611a909b7af946758e8d264f9ea0cffe0b7c2f48ce`。该版的 75 个链接目标或引用定义在复核时均有对应路径或网络入口，引用名称均能解析。研究口径采用[新项目中的论文](../../../paper/AISEP.pdf)，其 SHA-256 为 `1a72804c836b721e3c422b132a57ca67348b938e46a30f1264f10e7e066decd7`。旧目录的工作论文与其文件摘要不同。旧目录仅用于对照代码与历史回执。

## 判断及证据

| v02 位置 | 核对结果 | 对研究或验收的影响 |
| --- | --- | --- |
| 第 9–11、163–182 行 | [发布决定](../2026-12-14-studio/publication-decision.json)、[外部报告](../2026-12-14-studio/external-acceptance.json)和用例摘要一致。18 项输入来自 3 个直接前驱。成员、版主、重复和缺失目标的 HTTP 返回依次为 403、200、409、409，8 次查询通过 | 这些数字成立。已确认的是历史实现副本上的行为，独立实测与用户交付确认分开 |
| 第 39–65、150–157 行 | 论文图 2 的四层和 A、B、C 分工一致。图中还包含原型与计划审阅、工程实践反馈及执行结果回传。现有两种选型共用四个阶段，开发图由输入产物连边，只在发布节点实施该组依赖检查 | 分开评估过程选型改变了什么、任务如何选择执行者及谁在真正运行前阻止缺证任务。单次发布成功不能外推式（24）的全图实现 |
| 第 88–91 行 | [旧项目汇总](./reference.json)复核模型独立输出 128 对象、31 任务，APP 另取 107 对象、16 任务。独立行为 10/13，SOURCE 另列。路线 B 的 [Gate 2 回执 §2](../route-b-v1-to-v2-20261213/receipt-generalized-complete.md)说明当次候选、对话和复算文件已清理 | `14/14` 属于当时的内存探针，有历史报告，无法从原候选再现。Gate 3 以[明细表](../route-b-v1-to-v2-20261213/receipt-gate3-ab-final.md)六次为准，首次用量未知 |
| 第 103–130、169 行 | [生命周期读回](./lifecycle.json)显示当前 `rev_001` 的 27 步均不可逐项审阅，1 步外部通过，成员步骤 `prototype=missing`、`generated=passed`、`model_draft`、交付未确认。[审阅逻辑](../../../code/agent-v1/server/requirements/space/hci/expectation-evidence.mjs)排除 `scenario.direct.*`。原始目标 `R-1`，外部目标 `r-7`，外部案例还准备了其他主题及回复 | 外部案例检验了相同的成员拒绝与不变断言。完整场景还包括初态、输入和前序操作。平台未比对它们的等价性。直接路径与互动审阅的能力不同 |
| 第 132–144、204 行 | [只读复核结果](./result.json)用历史 Tier 0 的原始限制发现 3 个超长输入全被原生轨迹接受。12 月 14 日的新工作流也在相同类型的明确要求处停止 | M1 阻止已声明的冲突，遗漏规则仍能穿过原型。优先验证原话到行为的完整性，保留无法表达的条款及阻断原因 |
| 第 186 行 | [当时记录](../2026-12-14-studio/tests.txt)支持 709 通过、0 失败、1 跳过。[当前两次运行节选](./tests.txt)的第二次为 709 通过、2 失败、1 跳过 | 新增可选问题测试没有找到面板，角色选择测试缺少 `trial-roles.js`。两项来自被中断的后续开发。首次另有结构化反馈文件级失败，单独 16/16、第二次全量通过该文件，原因尚未定位 |

## 独立核对方法

在 `E:\AISEP_New`、Node.js 24.15.0 下运行以下只读检查。两条本地测量命令输出到控制台，不会重建历史证据。第三条需要现存旧项目。重新检查活动目录时，若工作版本已改变，应使用当时保留的版本并标明差别。

```powershell
node proposal/evidence/2026-12-13-t0-04-release-baseline/measure.mjs
node proposal/evidence/2026-12-14-v02-review/check.mjs
node proposal/evidence/2026-12-14-v02-review/compare-source.mjs 'C:/Users/MoreYoung/Desktop/aisep/agent-v1'
```

1. [M1 测量](../2026-12-13-m1/measurement.json)在当前代码仍得出 5 条原始轨迹中 4 条预期通过、1 条失败、0 条冲突被编译。31 节点静态校验通过，`executionScheduled=false`。本次在 `code` 下另跑 `node --test experiments/requirement-trace/forum-hide.test.mjs`，1 项通过。
2. [边界与回执脚本](./check.mjs)复制历史 A2 `p_20261213_484aaf` 的主场景到内存，显式指定成员，仅保留直到测试动作所需的前缀。每次从原始状态开始，改动一个文本字段，使用重复 ASCII 字符。按 `clause.4/5/7/9` 单独判断成功写入或拒绝且状态不变。相同输入另送进该版应用的纯校验函数。上限 100、1000、500 两端均接受，超出一字符时原生执行均写入、应用校验均拒绝。历史 HTTP 只对 101 字标题、501 字回复有 400 证据。1001 字正文仅核对校验函数。未启动历史应用，也未证明所有长度、空白、Unicode 语义或所有数据分支。
3. [新项目输入](../../../code/experiments/requirement-trace/forum-intake.json)和[启动器](../../../code/experiments/requirement-trace/live-studio.mjs)属于上轮开始的单次真实模型实验。首轮文本没有明确成员、ID 和长度规则，不能把后续政策倒算成原始遗漏。反馈是一次脚本合并提交，覆盖三组政策。没有自然人批准、没有创建交付。22 次模型调用尝试中 21 次返回用量，第 21 次 `bad-response` 未提供结算。已知输入 150,418、输出 107,944，输入中缓存命中 65,792，合计 258,362 tokens。具体费用未知。本次复核只读这些事件，无新增模型请求。`check.mjs` 记录了工作版、角色、命令和状态摘要比较。切换角色响应保留上一次命令结果，未另算业务操作。
4. 论坛外部实测的[读回节选](./lifecycle.json)取自本机隔离 Studio 的 `/api/projects/p_20261213_089b32/lifecycle`，保存 `development.requirementEvidence` 中 `scenario-step.member.hide` 及列表统计。读回时报告摘要与原回执相同。该时间戳属于原有观察。

## 旧版只读对照

[对照脚本](./compare-source.mjs)在 `agent-v1` 中按相对路径比较 `.js`、`.mjs`、`.cjs`、`.css`、`.html`，仅统一 CRLF 换行，排除 `vendor`、`third_party`、`.tmp` 和 `node_modules`。没有遍历旧数据库、凭据、缓存或受保护的论文快照。文件数只能说明保留范围，不能测量运行耗时或代码可达性。

| 目录 | 旧版文件 | 新版文件 | 同路径同内容 | 同路径有改动 | 新增 | 仅旧版有 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `server` | 435 | 449 | 385 | 50 | 14 | 0 |
| `ui` | 248 | 120 | 103 | 12 | 5 | 133 |
| `rilc` | 9 | 9 | 9 | 0 | 0 | 0 |

旧版独有的 133 个界面文件都在 `design-preview`。`agent-v1/tests` 顶层 `.test.mjs` 从 638 个变为 52 个，17 个同名。这个口径不包含 `code/test` 或实验脚本，不能折算为覆盖率。[旧测试在新实现的运行结果](./old-plan-test.txt)来自旧项目 `agent-v1/tests/development-task-plan.test.mjs` 的临时副本，仅把静态 `../server/` 导入重定向到本项目的 `code/agent-v1/server/`，用 `node --test` 独立运行，10 项全部通过。原文件摘要在[对照结果](./reference.json)中。这些断言涉及变更影响、任务选择、单一产物归属与环检测，未加入日常测试，也没有调度真实任务。

Galaxy 数字直接取自旧项目 `experiments/galaxy-paper-pipeline-2026-11-29` 的 `PIPELINE-DATA.json` 和 `input-manifest.json`，文件摘要与关键字段保存在对照结果内。独立行为探针不含源码完整性检查。实机准确性和真实服务验证均标记为未运行。旧版后续可用应用、论文实验 APP 与人工编排的故事板分别保留。
