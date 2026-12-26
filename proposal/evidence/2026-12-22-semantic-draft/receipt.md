# 语义草案编译实验 · 2026-12-22

## 真实 DeepSeek Flash 的结果

**购物清单首次通过。计分牌第三轮计分通过、隔离失败。第四轮沿用第一份原始业务草案，重新请求模型映射，模型自行声明本人范围，独立检查通过 9/9。** 第三轮另做了一次人工修改的离线对照，没有将它计入第四轮的真实生成结果。两题使用同一个 JavaScript 内核、原生 `validateContract` 和独立内存 SQLite 库，没有更改 `rdl-k/1`，没有启动 Studio。用户答复均为实验指定或实验者构造的模拟回答，不是用户批准。

### 标准计分与原有变体

[原话和模拟回答](live/score-1/request.json)保留为“我想做个自己用的乒乓球记分牌，左右两边都能一键加一分，能把比分清零重新开始。”和“按 11 分制，10 平后必须领先 2 分才获胜。决出胜者后停止双方加分，清零即可重新开始。” 初版测试的 11 比 10 直接获胜是自定义不加赛变体，保留为独立回归，本次标准规则下 11 比 10 必须继续。

- 在请求前固定[逐球序列和两题输入](../../../code/kernel/test/semantic-live.mjs)。每条序列从空库直接左加分或右加分，不先开局。每次得分前核对能力，写入后核对编号、列表、详情、比分和胜方。左右互换分别得到 11 比 0、11 比 9、12 比 10、14 比 12。最后两组包含 10 平及其后净胜 1 分仍未结束、反复平分再净胜 2 分。终局后两侧的继续加分及首次得分入口全部实调，8 局合计 32 次均返回 `denied/GUARD` 且数据摘要未变。局终和局中均尝试清零，核对零比零、无胜者和左右重新开始。
- [第一次](live/score-1/semantic.json)的[草案](live/score-1/raw/01.txt)分出左右首次与后续操作、清零和读取共六条。初次[映射](live/score-1/raw/02.txt)在 `commands.r1.effects[0].set.winner` 使用裸枚举 `none`，编译器当时按表达式拒绝。一次[模型修正](live/score-1/raw/03.txt)保留了第 4 个场景中 `actor.roles=[]`，在 `$.scenarios[3].steps[0].actor.roles` 被契约校验拒绝。没有删除场景或替该身份分配权限。
- [第二次](live/score-2/semantic.json)重新生成了[草案](live/score-2/raw/01.txt)。[映射请求](live/score-2/usage.jsonl)收到 HTTP 200，读取正文用时 120,024 毫秒后超时，`body-read-timeout`。没有可用的映射正文，该请求用量未知。
- [第三次](live/score-3/semantic.json)复用第一份真实草案，重新请求一次[映射](live/score-3/raw/01.txt)，没有复用第一次的技术映射或把它当成同一份自测的修正。契约结构与类型通过，模型自带场景通过 36/38 步。计分场景 `s2` 31/31，双人场景 `s1` 5/7。`s1.steps[3]` 第二人预期读到编号 2 却读到 1，`s1.steps[5]` 跨人写入应拒绝 `TARGET` 却成功修改了 1。`r6` 使用“我有记录”的集合条件配合 `limit:1`，没有逐行限制当前记录的创建人，内核按目标可见性检查时也会放行。候选被回放门禁拦下。
- [独立检查器](../../../code/kernel/test/semantic-check.mjs)重编译未改动的映射，只从回放观察接口取得副本。先断言回放与该轮原报告逐项一致，再在空库独立核对。[原始结果](live/score-3/checks.json)计分 8/8、双人 0/1，总计 8/9。两人各有一条时，第二人可在列表与详情看到第一人的对象，还能写入。检查所用[绑定](live/score-3/binding.json)由执行者查看公开接口后手工指定，仅含编号、字段和枚举拼写。
- [额外离线对照](live/score-3/own-scope-offline.json)人工指定 `rules.r6.scope = "own"`。脚本逐项断言编译后的唯一差别是原过滤条件再与 `row._createdBy === actor.id` 合取。原有写入、守卫、自测、预期、问答全保留。结果为 38/38、9/9，第二人只能读取自己的记录，跨人写入返回 `TARGET` 且数据不变。本次仅为离线对照。后续固定草案重新映射的实测见下方 score-4。

### 非计分业务

选取[个人购物清单](live/list-1/request.json)，模拟答复明确允许同名物品，勾选及撤销只影响被选中的一条，每人仅可查看和修改自己创建的物品。[真实草案](live/list-1/raw/01.txt)和[真实映射](live/list-1/raw/02.txt)一次通过，读取规则主动使用 `scope: "own"`。[原生回放](live/list-1/semantic.json) 13/13 步通过。用[人工绑定](live/list-1/binding.json)在空库另行创建三条同名记录，分别归两人持有。[独立检查](live/list-1/checks.json) 1/1 通过，第二条勾选、取消、首条勾选均未波及同名对照，列表和按编号详情隔离，两次跨人勾选或撤销均返回 `TARGET` 且数据不变。

### 真实用量与工程调整

| 实验 | 实发次数 | 计量中标记为修正 | 已知 token | 调用耗时 | 原始结论 |
| --- | ---: | ---: | ---: | ---: | --- |
| [score-1](live/score-1/usage.jsonl) | 3 | 1 | 30,833 | 175.874 秒 | 修正后仍有空角色 |
| [score-2](live/score-2/usage.jsonl) | 2 | 0 | ≥ 2,334 | 129.777 秒 | 一次超时，缺用量 |
| [score-3](live/score-3/usage.jsonl) | 1 | 0 | 15,890 | 56.984 秒 | 复用首份草案，回放拦下错误权限 |
| [list-1](live/list-1/usage.jsonl) | 2 | 0 | 13,265 | 81.127 秒 | 首次通过 |
| [合计](live/totals.json) | 8 | 1 | ≥ 62,322 | 443.762 秒 | 两题合用的 8 次额度全部用尽 |

8 次均由 `createMeter` 记录为 `live`、`deepseek-flash` 和 `product`，其中业务草案 3 次、技术映射 5 次。7 次完整用量为输入 10,494 和输出 51,828，输出中含思考 39,455。超时请求的输入、输出和计费均未知，不能按零估算。表中时间为各请求耗时之和，不含开发、人工绑定和本地回放。计量中的修正为同一轮收到诊断后的一次重新映射。新开轮次和复用旧草案单独列示。没有隐藏的传输重试。`slot-1.json` 至 `slot-8.json` 在发送前预占名额，跨进程与跨题共用。同一输出根目录的第九次请求会在发送前被拒绝。

[实验编译器](../../../code/kernel/gen/semantic-draft.mjs)保留新项目独立入口。把按人唯一对象的首次写入、后续目标修改、读取拆清。声明过且无歧义的枚举裸值仅在赋值位置按字面解释，记录在 `trace`，条件、保留字和未声明值仍严格校验。空角色数组继续拒绝。显式的本人读取范围只能收紧原条件，诊断提示区分集合存在与当前行归属，后续修正不得移除范围。没有从特定题目的业务词推导权限。

超时后，实验脚本把映射按现有 `contract` 阶段请求，`level` 记录 `<题目>.semanticMap`，可以使用既有的长契约等待时间，不修改计量器或本机配置。`score-3` 和 `list-1` 禁用自动修正，以免挤占另一题的实发额度。不同运行使用了有记录的提示和编译器调整，这批结果不能推算稳定性通过率。

### 复跑

从仓库根目录运行。以下为离线测试和存档复核，不发送请求、不覆盖原文件。Node v24.15.0 定向测试 112/112 通过，包括 [12 项新增实测相关测试](../../../code/kernel/test/semantic-live.test.mjs)。对照命令会同时打印真实拒绝结果和单独的人工范围修正结果。

```powershell
node --test code/kernel/test/semantic*.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/contract.test.mjs code/kernel/test/replay.test.mjs code/kernel/test/generation.test.mjs code/kernel/test/thin.test.mjs
node code/kernel/test/semantic-check.mjs proposal/evidence/2026-12-22-semantic-draft/live/score-3 --compare-own
node code/kernel/test/semantic-check.mjs proposal/evidence/2026-12-22-semantic-draft/live/list-1
```

仅在另获真实调用预算时才运行下面的示例。两题必须共用一个新根目录。全新运行使用现行提示，模型输出和编号可能不同。若需复用完全相同原话、答复下的既有真实草案，可在同一根目录下用新运行名加 `--draft=score-1 --single`，并以输出中的 `draftSource` 区分。验收前按新公开编号另写该轮 `binding.json`，保持原验收条件不变。

```powershell
$root = 'proposal/evidence/2026-12-22-semantic-draft/new-live'
node code/kernel/test/semantic-live.mjs --live $root score score-1
node code/kernel/test/semantic-live.mjs --live $root list list-1
```

未运行 Studio、浏览器、全仓回归或独立预期模型。实验中只核对内核级操作及其结果，未验证实际页面上的按钮或布局。本轮没有修改运行时、其他生成路径、环境、原项目或旧版业务数据。

## 初版固定模拟模型记录

固定模拟模型完成一次草案、一次映射和一次修正。第一次映射把“数值大于零”写成 `>= 0`，内核在 `scenarios.start.steps[1]` 接受了 0，返回编号 2，原预期是 `denied/GUARD`。首处失败记录在 [semantic.json](semantic.json) 的 `attempts[0].diagnostic`，包括 `rule: r1`、预期、实际和 `unchanged: false`。修正为 `> 0` 后，原 5 步在独立内存库全部通过。另起 Node 进程从该文件取出 `contract`，执行 `replay(validateContract(contract))`，报告与保存结果逐项相同。

[原草案](raw/01.txt)按业务身份、动作、对象、条件和结果写成自然语言条目。[首次映射](raw/02.txt)和[修正映射](raw/03.txt)提供编号、字段、公式和验收场景。编译器绑定身份和来源，推导单行目标、写入范围及读写规则。修正时保留原草案和原场景。来源来自调用方提交的完整原话和回答。`trace` 将草案编号关联到规则编号。

### 初版复现

从仓库根目录运行。第二条命令要求目标是新的目录，示例使用同级复测目录。

```powershell
node --test code/kernel/test/semantic-draft.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/contract.test.mjs code/kernel/test/replay.test.mjs code/kernel/test/generation.test.mjs code/kernel/test/thin.test.mjs
node code/kernel/test/semantic-experiment.mjs proposal/evidence/2026-12-22-semantic-draft-repeat
```

Node v24.15.0，定向测试 99/99，其中新测试 31 项。覆盖缺失或冲突的绑定、外键与字段、无效表达式、角色与目标可见性、无空库创建路径、首写失败、拒绝后无写入、回放分歧及拒绝删除断言。自定义变体样例从 0 比 0 逐球打到 10 比 10，按明确的“先到 11 分即胜，不加赛”变体规则分别验证 11 比 10 与 10 比 11，结束后再加分均被拒绝且数据未变。无需扩展 `rdl-k/1`。

### 初版证据边界

- [计量记录](usage.jsonl)为 `simulated`，产品调用 3 次，含 1 次修正。模拟 token 计数为占位零。真实模型调用 0 次，真实生成耗时、token 成本和泛化效果未测。
- 入口为 [compileSemanticDraft 和 runSemanticExperiment](../../../code/kernel/gen/semantic-draft.mjs)。本次只覆盖新项目、每条规则针对一个对象的增删改查。未接入 Studio、旧版改口、跨对象组合写入、全局不变量或 `extern`。未跑浏览器、全仓回归或盲评。
- 回放验证提交的场景。自然语言被完整理解与否、模型是否漏写场景仍需独立预期或外部验收。现场仪器实时证明一类外部条件在缺少可信输入时返回 `unmapped`，阻止输出通过的候选。应先定义可信数据来源及核验接口，增加比较运算符无法补足事实来源。

## 最后一轮真实复核 · `score-4`

旧批次的失败和人工对照全部保留。最后一轮从 [score-1 的原始草案](live/score-1/raw/01.txt)开始，重新请求真实 DeepSeek Flash 生成映射。它只接收原话、指定模拟回答和这 6 条草案，实际发送内容见 [input-1.json](live/score-4/input-1.json)。没有发送 `score-1` 的旧映射、`score-3` 的人工 `scope` 修正、独立验收答案或其它题目的数据。模型一次返回映射，未触发自动修正，使用新增 2 次上限中的 1 次。

- [真实原始映射](live/score-4/raw/01.txt)自行加入了 `r3`、`r4`、`r5` 的逐行 `row._createdBy === actor.id` 约束，并在 `r6` 声明 `scope: "own"`。编译产物和回放报告与重新编译的结果逐项一致，见 [semantic.json](live/score-4/semantic.json)。
- 同一套独立检查器在空库中运行 8 条标准计分序列和 1 条双人隔离检查。结果是 9/9 通过、27/27 个模型场景步骤通过、终局后继续加分均被拒且数据摘要不变，见 [checks.json](live/score-4/checks.json)。
- 这一轮是**真实模型生成后的通过**。它没有采用上一轮的人工修改。上一轮 `score-3` 的 8/9 原始失败、`own-scope-offline.json` 的人工对照、`score-1` 的修正失败、`score-2` 的正文超时和全部 raw 文件均未改变。

### 新增用量

| 轮次 | 请求数 | 重试 | tokens | 耗时 | 结果 |
| --- | ---: | ---: | ---: | ---: | --- |
| [score-4](live/score-4/usage.jsonl) | 1 | 0 | 16,568 | 69.491 秒 | 9/9 独立检查通过 |
| [全部 9 次请求](live/final-totals.json) | 9 | 1 | ≥ 78,890 | 513.253 秒 | 其中 1 次正文超时，合计 token 不能完整确认 |

`score-4` 仅按 `semanticMap` 调用真实模型，`reasoningTokens` 为 12,024，prompt tokens 为 1,441，completion tokens 为 15,127。总汇总保留了 `score-2` 的未知用量。先前 8 次的 `live/totals.json` 仍表示原始 8 次批次，新的 `final-totals.json` 才包含这次最后复核。

### 最终边界

改进后的提示和编译器在这一次固定草案复核中得到真实通过，但样本只有一个标准计分题和一个非计分题，不能据此推断稳定性或泛化率。购物清单仍是第一次生成通过。尚未运行 Studio、浏览器或全仓回归，未把语义草案阶段接入产品主入口，也没有新增 `rdl-k/1` 表达式能力。后续若扩展，应继续以独立逐行身份验收为门禁，不能只依据契约自带场景通过。