# AISEP 复核记录 · 文本规则、验证派发与变更计划

2026 年 12 月 14 日，Windows，Node.js 24.15.0。时间均按上海当地日期归档。本文记录实测及其边界。用户操作入口是 Studio。下列项目是独立实验。没有把真实模型中断的项目换成历史实现继续计分。

## 1. 冻结输入与对照

本实验使用 Tier 0，标题、主题正文、回复正文分别为 1–100、1–1000、1–500。更大的 12 月 11 日产品需求表有不同的上限。[早先反例](../2026-12-14-v02-review/receipt.md)记录旧草稿三种超限均写入，旧校验函数均拒绝，旧 HTTP 只观测到标题和回复。原件保留。

- 试验约定为去掉首尾空白，再按 Unicode 码点计数。持久化保留原文。组合附加符单独计数，不做 Unicode 规范化。此为工程选择，尚无真人业务确认。
- [冻结期望](../../../code/experiments/requirement-trace/forum-length.expected.json)的 SHA-256 为 `f96973cfd34e395789229610198f6405942cdf030e523f82f24c668c309daf1e`。每字段测空、仅空白、下限、上限、超一、首尾空白包裹上限、含补充平面字符的上限、组合字符超一。一次只动一个字段，共 24 例。标题与主题正文关联 `clause.4/7`，回复关联 `clause.5/9`。
- [控制脚本](../../../code/experiments/requirement-trace/forum-length.mjs)从 Route B 的 group-a 副本出发，核对来源中的数字，再手工加非空和文本上限条件。脚本将原有自动选择身份的隐藏步骤显式设为成员，模拟快速确认。复用三份旧实现，校正组只在其校验器副本将原始 UTF-16 计数改成 `Array.from(value.trim()).length`。规格上限和判定共享冻结输入，实验可检验执行差异，不能独立证明从原话抽取正确。
- 原型通过真实试用接口，生成服务直接调用 `runCommand`。均从空世界开始，逐次比较状态摘要。应用用显式成员身份经 HTTP 访问，逐次读取 SQLite 的主题、回复、用户角色，与按预期构造的业务快照比较。应用有额外的初始数据，三端分别比较预期。这里的完整性限于该业务投影。

| 运行时点与证据 | 原型 | 生成服务 | 应用 | 判定 |
| --- | ---: | ---: | ---: | --- |
| [加入预检之前的旧校验器](./before.json) | 24/24 | 24/24 | 18/24 | `trimmed-max` 和 `astral-max` 三字段均误拒，HTTP 400，业务数据未变 |
| [加入预检之前的校正组](./before.json) | 24/24 | 24/24 | 24/24 | 两组工作版与生成服务哈希一致，校验器哈希不同 |
| [加入预检之后的旧校验器](./blocked.json) | 未复跑 | 未复跑 | 未部署 | 预检 6/12，未启动工程验证，未发布。现在运行 `--bounds=legacy` 应以拦截为成功 |
| [加入预检之后的三次尝试](./after.json) | 24/24 | 24/24 | 24/24 | 只验证并发布第 3 次。与历史校正组相同的 24 组输入再次通过 |

`before.json` 是历史运行。当前代码会先拦截旧校验器，不能把历史的 18/24 宣称为当前应用的运行结果。该例也不说明全部输入、存储、体验或任意业务均正确。

## 2. 验证派发和发布

[派发逻辑](../../../code/agent-v1/server/engine2/application-check-dispatch.mjs)在 Harness 启动应用验证之前检查能力、计划、前驱和执行条件。[同步预检](../../../code/agent-v1/server/harness/text-adapter-check.mjs)只比较带直接上限、且存在已声明成功场景的命令。每个命令取第一个正例，按下限、上限、带首尾空白和含补充平面字符分别构造输入。原生规格允许时才要求应用校验器接受且保留输入。使用独立受限进程。超过上限 4096、64 个样本、1 MiB 等限制或无可用正例时记录未覆盖。未覆盖不能计作通过。预检的样本从规格派生，不能充当独立 HTTP 验收。

| 尝试 | 文件一致 | 校验器预检 | 实际工程验证 | 结果 |
| --- | ---: | ---: | --- | --- |
| 1 | 14/15 | 未启动 | 未启动 | 缺少 `application/public/app.js` |
| 2 | 15/15 | 6/12 | 未启动 | 误拒 6 个本应允许的样本，见[失败明细](./dispatch-failed-samples.png) |
| 3 | 15/15 | 12/12 | 启动 | 验证后发布，发布节点另核对 18 项输入。交付未确认 |

对照项目 `p_20261214_4c015d`、运行 `r_mxmqasr7_6034`、`rev_001`。派发文件、运行、计划、输入、尝试、构建与外部检查按身份绑定。核对 `harness/attempt-N/application-dispatch.json` 原始字节，已发布尝试摘要为 `ab37f79b385408e7702947a88d068dc836c6ecdfd3c17e394c36f80569e14d33`。记录变动会使当前发布验证失效。`executionScheduled=false` 仍为真，未实现全图调度。`closed.confirmed` 表示停止回执，不能解读成交付确认。

[独立隐藏用例](../../../code/experiments/requirement-trace/forum-hide.expected.json)经过同一已部署版本。成员隐藏 403，版主隐藏 200，重复隐藏及缺失目标均 409。4 项命令和 8 项只读查询均通过。`scenario-step.member.hide` 关联的是同一条业务断言，不同初态与目标。该步骤仍为 `model_draft`。24 项长度结果归档在实验记录内，没有作为 24 条已人工审阅的 Studio 证据。

## 3. 用户能看到什么

[工作台和试用摘要](./ui.json)保留两份隔离项目的条款测试。未补规则的项目是 3 个 `missing`，补规则后是 3 个 `matched`。[原文核对](../../../code/agent-v1/server/core/source-text-ranges.mjs)只认 `user_stated` 来源中与条款逐字吻合、字段名后紧接括号中双侧字符区间的片段，再沿义务定位唯一命令字段。条件分支不作为直接上限，歧义保留待定位。没有匹配结果不代表完整。没有自动修改规格或代替审阅。

浏览器实测了[从原文写入反馈](./review-draft.png)和[850 像素窗口](./review-draft-850.png)。保留原有文字，重复点击只加一行。同一原文和动作的另一个字段可以补充，其他引用不会挤掉已有引用。刷新后草稿仍在，移除引用后恢复普通需求输入。操作前后会话响应逐字节一致。[修正后](./source-matched.png)可以跳到原型。标题首尾空白加表情的边界计为 100，主题正文组合字符超一计为 1001，[界面标出超限](./limits-final.png)。回复边界计为 500。820、850、860、861、1024 和 1280 像素下顶部按钮均在 52 像素栏内。检查使用 Chrome 隔离进程，未提交这些草稿。旧控件依然存在英文。

另一个项目是工作版 2 的独立副本。三个[可选问题](./choices.png)都能向本地草稿追加文字。未分配角色可新建回复，[未分配身份隐藏](./denied.png)被拒，`ROLE_DENIED` 且状态摘要未变。切换到[版主](./allowed.png)后隐藏获准，摘要改变。此副本只有版主一种显式角色，未分配身份不能替代已声明的普通成员。

## 4. 变更对照与简化路径

[快速对照](./changes.json)从一份发布结果复制 3 个隔离项目，再分别变更。复制时部署控制器记录仍指向旧目录，部署检查报告 `APPLICATION_PUBLICATION_UNTRUSTED`。发布资料可供计划对比，不能把复制后的目录作为可信部署。为消除该干扰，又在[三个原地构建的独立基线](./retained.json)上分别重复。每份在原地完成真实部署和停止，重开项目时 `deployment.current=true`，允许部署。三份基线工作语义、生成服务、校验器和用例摘要一致，项目、运行、计划和发布身份独立。与快速对照逐任务比对相同。

| 一次只改一类内容 | 新增工作 | 保留 | 需复核 / 定义未变 |
| --- | --- | --- | ---: |
| 仅改模型标题 | 检查显示 | 组装、场景、发布 | 21 / 10 |
| 将主题标题上限从 100 改成 90 | 检查规则 | 组装、场景、发布 | 22 / 9 |
| 增加布尔 `locked`，默认 `false` | 字段映射、迁移、重启验证 | 组装、场景、发布 | 26 / 5 |

三组都选 `iterative_verified_delivery`。计划变化仅说明具体工作要求随输入变化。三组使用脚本变更和快速确认，前两组省略迁移与重启检查。模型标题不影响该例工作语义哈希，但版本和发布身份改变。100 改成 90 故意与原文不同，不能解读为已经批准的新政策。第三组并未实现锁帖业务或迁移旧库。[变更脚本](../../../code/experiments/requirement-trace/forum-changes.mjs)核对生命周期与受保护的 `inputs/change-plan.json`，核对提示中含同一项说明，准备任务包后取消。换版本后旧派发不显示，先前发布记录有误时退回 `unverified`，恢复后读回相同计划。`executionAuthorized=false`，定义未变的产物仍需逐个验收。

[启动记录](./startup.json)用新进程记录 ESM 模块，创建空项目，读生命周期、会话，再装入图书草稿并核对试用和来源版本。启动模块从 390 变为 367，手机质检相关从 29 变为 0，调整后空项目和图书路径保持 0。启动单次记录从 927 到 628 毫秒。没有控制文件缓存和并发，不能声称固定加速比例。相关兼容性测试 27 项通过。

## 5. 真实模型反馈仍然中断

[模型用量与回合摘要](./model.json)仅保留用量、事件、哈希与状态。旧项目 `p_20261214_39d6e2` 的冻结会话哈希为 `2a77344cbd0980580d7cbdbb9f8516e4e598d9b730827f3890f92b616c32b4ce`，工作版 2 哈希 `d2318c3915a79fef2e51dee861c2776ebcccae7ab7165325260725e9f221448c`。原始记录和新副本目录不同。原有已知 258,362 tokens 和一次未知保留。

新反馈阶段在隔离副本按 [fixture](../../../code/experiments/requirement-trace/forum-intake.json)单独限 60 次、700,000 tokens、1,000 秒。`forum.feedback.replay.1` 重放同一合并政策，进入 `clarification`，建议范围包含 10 个对象。脚本 `forum.feedback.scope.test.1` 仅同意范围。最终 `blocked`，对话记录 `WORKFLOW_MODEL_REQUEST_FAILED`，预算事件 `token_limit`，记录耗时 899,520 ms。实际发起 31 次，其中 28 次有用量，输入 345,638、输出 228,566，合计 574,204 tokens，缓存 217,472 已含在统计内。另有三次 `bad-response` 用量未知。预算还考虑预估及在途保留。旧阶段和新阶段的已知合计 832,566，四次未知，实付费用未知，分母不构成一次连续交付。

第一次等待超过客户端默认响应时间，服务端仍保存了范围回合。读回后没有重复提交。实验入口改为[单次 HTTP 请求](../../../code/experiments/requirement-trace/studio-request.mjs)，按阶段时限另加 30 秒等待读回。在本地模拟服务延迟 305 秒响应、等待超时、409 拒绝三种情形中均只有一次请求。这里没有再次调用模型。新反馈没有形成可采用的新工作版，也未发生开发、实际升级或用户确认。

## 6. 最终 Studio 及重启检查

[保留的三项目与实际读回](./retained.json)位于 `code/data/studio-verified-PwOaO8`。按原目录使用，实验目录含业务数据。对照项目只供试用，原始结果以本目录归档为准。运行中的论坛会因后续操作改变本地数据。重启 Studio 需要保持项目的绝对位置，避免沿用路径改变后的历史部署记录。证据和日常项目分开保存。

1. 在[草稿](http://127.0.0.1:4329/?lang=zh-CN&project=p_20261214_102078&tab=understanding)展开原文，[引用并写入草稿](./studio-review-draft.png)。切到[已补规格](http://127.0.0.1:4329/?lang=zh-CN&project=p_20261214_d3fb2b&tab=understanding)，逐项对照原文和实际输入条件。[原型计数](./studio-limits-final.png)可见上限与超限。
2. 在[构建](http://127.0.0.1:4329/?lang=zh-CN&project=p_20261214_d3fb2b&tab=build)查看[三次派发](./studio-dispatch-final.png)。独立于第 2 节的项目，运行 `r_mxmrsk51_e798`，第 3 次发布 `rev_001`。暂停后[重开 App](./studio-stopped.png)允许部署。浏览器按「部署」后，读回 `running`、可打开、18 项发布输入已接受、交付待确认。[应用入口](http://127.0.0.1:4329/?lang=zh-CN&project=p_20261214_d3fb2b&tab=app)指向[真实论坛登录页](./studio-application.png)，HTTP 200。未操作真人账号。
3. [App 当前版本](./studio-app.png)关联一项成员拒绝的冻结断言，另列[输入边界](./studio-input.png)与[窄窗口明细](./studio-input-850.png)。两类用例各有自己的用例摘要，归档在同一份与该次运行、尝试、发布和启动绑定的回执中。逐行检查 24 组和 72 项分层判定，刷新后仍能定位。重新部署沿用原观测时间，没有虚增一次实测。
4. [存储变更](http://127.0.0.1:4329/?lang=zh-CN&project=p_20261214_f7353f&tab=build)由另一份独立构建产生。可查[影响明细](./studio-impact-final.png)。新计划尚未发布，既有应用观测没有计入新版本。

## 7. 复算方法和异常

[最终回归](./regression.json)给出完整计数和日志 SHA-256。前一轮全量中 `requirements-workflow-v3-integration.test.mjs` 进程约 2.9 秒退出，没有具体断言原因，733 通过、1 失败、1 跳过。随后同一文件 4/4 单独通过，未改源码再次执行 `npm test`，738 项中 737 通过、0 失败、1 跳过，用时 142.43 秒。跳过项是 Windows 拒绝创建合成测试用符号链接。并发实验是当时环境因素，进程退出原因未确定。早期[735 项](./tests.json)和[737 项](./latest-tests.json)为两次中间记录，不能代替最终结果。独立论坛判定回归 1/1，延时请求 3/3。

在项目根目录执行下列第一条可离线检查两份冻结用例、各端逐例结果、调度、外部观察、角色、变更、工作版本、用量及回归计数。第二条还会核对本机项目中实际归档的派发和应用回执字节、反馈试验的用量与会话摘要。如果之后在原试验项目继续对话或清理试验目录，第二条会检出变化。脚本对既有观测复算，不能代替重新运行软件。

```powershell
node proposal/evidence/2026-12-14-semantics-and-dispatch/verify.mjs
node proposal/evidence/2026-12-14-semantics-and-dispatch/verify.mjs --local
```

[原始分组采集](./collect.mjs)、[最终 Studio 与独立构建采集](./collect-current.mjs)和[测试采集](./collect-tests.mjs)记录当时如何从临时日志与本地服务生成摘要。采集脚本依赖当时端口、临时文件及未变动的实验目录，并且拒绝覆盖归档，不作为日常复现命令。分享时避免带出原始用户资料、模型记录和项目运行目录。

从 `code/` 运行以下命令可重建隔离项目，不调用模型。前三条验证通用测试、外部判定和单次请求。`--bounds=legacy` 成功条件为旧校验器被拦截。`--compare-changes` 用三个独立基线验证变更工作。`--studio` 在 `code/data/studio-verified-*` 直接创建可重开的三个项目，最后一行包含数据目录与项目 ID。每次 ID 和发布摘要可能不同。用环境变量选择创建时的绝对路径和空闲端口启动 Studio。无需移动目录或改写旧归档。

```powershell
npm test
node --test experiments/requirement-trace/forum-hide.test.mjs
node --test experiments/requirement-trace/studio-request.test.mjs
node experiments/requirement-trace/studio-startup.mjs
node experiments/requirement-trace/replay-forum.mjs --bounds=legacy
node experiments/requirement-trace/replay-forum.mjs --bounds=aligned --check-dispatch --compare-changes
node experiments/requirement-trace/replay-forum.mjs --bounds=aligned --check-dispatch --studio
```

复现超过五分钟的等待时，在单独 PowerShell 进程设置 `$env:AISEP_TEST_RESPONSE_DELAY_MS='305000'` 后仅执行 `studio-request.test.mjs`。快速计划对照也可先执行 `node experiments/requirement-trace/replay-forum.mjs --bounds=aligned --check-dispatch`，再用其首行 `dataRoot` 执行 `node experiments/requirement-trace/change-forum.mjs --from=<dataRoot>`。这个快速入口只在单项目的隔离副本检验计划。实际部署和换版后的证据以原地构建为准。
