# 设备预约时间规则：隔离真实复测与保持检查

记录日期为 2026-12-30，本地时区 Asia/Shanghai。**两次真实 Studio 改口均失败，没有产生可用预览或采用版。** 保持检查已接到生产入口；第二次实测在到达保持检查之前被独立验收拦截。随后仅做归档回放和定向修复，没有第三次真实模型请求。当前仍不能宣称真实改口通过，也没有真人批准。

## 22:30 真实重试及之后的离线修复

- 代码固定为 `ca9f3663a0a23fe2302d4175cce5b9ad9d868092`，含来源绑定 checkpoint 生产接线。新隔离副本为 [`tmp/terra-time-20261230-2228/studio/projects/p_20261230_b8b88c`](../../../tmp/terra-time-20261230-2228/studio/projects/p_20261230_b8b88c/)。复制时 52 个文件与只读源逐项散列一致，源在复制前后稳定，两份 SQLite 完整性检查通过，未复制 `.env`、账号或凭据；[快照回执](../../../tmp/terra-time-20261230-2228/snapshot.json)。测试后源 `working.sqlite` SHA-256 仍为 `58d92689b70ccb71a4339c7274cc82d6704cba2939d3b0db23a3cf1c5b7b987c`，与先前记录相同。代码依赖使用前次隔离安装的 junction，两份 lockfile 与固定提交一致；配置由原生加载器在进程内读取原路径，不打印或复制配置。
- 22:30:42.421 从 1440×900、Asia/Shanghai 的自动化真实 Chrome 窗口发送上面的相同原话一次，22:32:16.910 收到 HTTP 409 `UNVERIFIED_CHANGE`，墙钟 **94.489 秒**。没有出题，未进入新预览或采用。真实截图：[发送前](../../../tmp/terra-time-20261230-2228/01-before.png)、[发送后](../../../tmp/terra-time-20261230-2228/02-sent.png)、[失败](../../../tmp/terra-time-20261230-2228/03-result.png)、[刷新后旧预约](../../../tmp/terra-time-20261230-2228/04-refreshed-old-booking.png)。[请求记录](../../../tmp/terra-time-20261230-2228/real-turn.json)和项目内 `kernel/orchestration/ab417863-3563-43d4-aa05-562947a38044.json`、`kernel/4ed522be-9619-44b6-8968-f1a25d64cfe7/raw/` 保留实际过程。
- 本次真实 `deepseek-flash` 完成 **7 次调用、4 次重试**，输入 **58,965**、输出 **36,948**、总计 **95,913** tokens，其中推理 **22,453**；各调用耗时相加 **105.431 秒**，并行运行故不等于墙钟。契约有 3 次语义失败后的修订调用，独立验收还有 1 次复核调用；详见该轮 `usage.jsonl`，金额未知。普通刷新、离线回放及模拟不计为模型调用。
- 最早可核对的验收分歧是 `scenario_1` 第 8 步查询，记录为共 9 处。生成方自述这些只是 UTC 字符串表示差异，独立盲复核给出 `unresolved`，因此保持节点以 `PLAN_DEPENDENCY_FAILED` 未运行。将**原始**候选与**原始**独立验收输出离线重放后，首个实际差异确为期望 `2025-03-10T09:30:00Z`、实际 `2025-03-10T09:30:00.000Z`；完整重构对照在 [comparison-1.json](../../../tmp/terra-time-20261230-2228/archive-replay/comparison-1.json)，不是当时另行保存的原始比较文件。候选另将原 `createBooking` 的 `end` 输入删除，只保留 `device`、`start`，这是独立接口变化，不能由时间字符串等价证明授权。
- 后续提交 `c996db2ce0125b2f471df2295e207ffc80682185`：仅在独立验收中，对同一场景可证明由单条成功插入的 `time.add` 计算产生、具有稳定 `_id` 的类型化时间字段，允许有效 UTC 同毫秒的两种写法等价；记录原预期与实际值，保存可供严格重放的断言，并不静默复用这类归一化计划。原始输入、已有初态、文本、不同毫秒、非法值、外部查询、不明写入和拒绝无写入仍严格检查；没有改变存储或普通场景回放。归档回放为 **4/4**、0 分歧，9 处有等价记录，修订后的回执经普通严格 `replay` 通过；但对同一候选继续运行 `preserveBusiness`，旧场景第 2 步仍 `BUSINESS_REGRESSION`，不可宣称完整改口成功。[离线报告](../../../tmp/terra-time-20261230-2228/archive-replay-current/summary.json)和[脚本](../../../tmp/terra-time-20261230-2228/replay-current.mjs)明确使用归档模型输出，没有调用模型或采用。独立字段决定权提交 `9909780d` 只覆盖身份来源，不授权删除这个非身份的 `end` 输入。
- 针对候选自行删除原有时间输入，`c7e18f31d6bb9a8a49b43493521e79e3c699bb62` 仅补充通用时间生成说明：固定时长默认保留既有时间输入、以 `time.add` 检查，用户明确要求改变输入方式时另论；完整及直接模块化契约提示共用该说明。先固定红测，再定向 **24/24 通过**，没有更改任何保护，也未再向真实模型发送请求。提示能否改变模型行为仍待另行真实验证。
- 22:47 真实 Chrome 重新打开并刷新隔离项目，页面仍 V1，预约 `#1` 原设备、身份和 UTC `2026-12-31T01:00:00.000Z`–`01:30:00.000Z` 原样读回；页面显示本地 09:00–09:30，刷新前后用量文件散列不变。[只读结果](../../../tmp/terra-time-20261230-2228/refresh-check.json)。本次没有可用变更预览，因此未在真实页面或模拟采用版进行 09:39/09:40、31 分钟和另一设备测试。
- `ca9f3663` 将原生产红测移入常规 `time-evolution-integration.test.mjs`，接线仅支持可证明来源和插入历史，缺源、无关变化、预算耗尽、复核不明均拒绝；后续回执绑定 SQLite 版本和原话，无法证明时仍拒绝。真实 V1 的数据库副本、`version()` 历史访问器与原话在[离线脚本](../../../tmp/terra-time-20261230-checkpoint/replay-real-v1.mjs)中复验：48 步保持、10 步变化，09:39 与 31 分钟拒绝且无写入，09:40 和另一设备成功，旧记录及重开读回不变；审核和采用均为**测试替身**，不是独立真实模型审核或真人批准。[结果](../../../tmp/terra-time-20261230-checkpoint/replay-real-v1.json)。
- `c996db2c` 工作区定向 **183/183 通过**，含独立验收、旧输入、时间、checkpoint、类型、普通文本、角色及领域守卫；此前相关 Studio/角色定向 45/45。Russell 在包含 `c996db2c` 的固定快照 `36e72b4d` 跑 `npm test`：核心 1817 项通过、1 项 TODO 断言实际失败，Studio 构建和 192 项单测通过；后续已修复该 TODO 并在 `27a26203` 定向验证，但没有在含 `c7e18f31` 的版本上重跑完整套件。详细过程、日志及浏览器限制见 [regression.md](regression.md)。两次实测都未修改原项目、未提交业务库或密钥，也未 push。

22:30 副本本机重开（不会自动发起生成；不要重复发送改口）：

```powershell
Set-Location -LiteralPath 'E:\AISEP_New'
node 'tmp/terra-time-20261230-2228/start.mjs' --port=0 '--data-dir=E:\AISEP_New\tmp\terra-time-20261230-2228\studio'
# 打开 http://127.0.0.1:<输出端口>/?project=p_20261230_b8b88c
```

该命令读取固定 `ca9f3663` 代码和失败后的 V1 副本；`c996db2c` 只用于上述后续离线回放。临时文件和截图不在 Git 中。脚本自动点击不构成真人批准。

## 21:08 首次请求的输入、版本与隔离

- 已有设备预约 V1 来自 [integration.md](integration.md)；本次输入和独立预期在发送前已冻结于本机 [`freeze.md`](../../../tmp/astra-integration/terra-20261230/freeze.md)。原项目首轮及前次 398.741 秒失败的数据属于此前实验，不算入本次调用。设备案例可能已出现于生成侧项目材料，不称盲测。
- 本次从只读的 `tmp/astra-integration/terra-20261230/studio-pinned/projects/p_20261230_b8b88c` 复制已有 V1，副本为 [`tmp/terra-time-20261230-2105/studio/projects/p_20261230_b8b88c`](../../../tmp/terra-time-20261230-2105/studio/projects/p_20261230_b8b88c/)。复制时 52 个文件逐字节匹配、源保持稳定，两份 SQLite 完整性检查通过；没有复制 `.env` 或账号配置。快照结果见 [`snapshot.json`](../../../tmp/terra-time-20261230-2105/snapshot.json)。
- 隔离代码为 `90cac835a5dcd0c58b04807d3ee7d0c22c87d8a6`，含通用 `time.add` 和完整、模块化契约提示；服务通过 Studio 原生加载器在进程内读取原有配置。原生模型 `deepseek-flash` 与开发会话模型配置独立。交接记录称开发会话使用 `gpt-6.1-terra / max`；恢复后的本次操作没有可用接口独立确认当前会话自身的型号与档位。
- Chrome `159.0.8154.113`，桌面视口，时区 Asia/Shanghai。旧预约 `#1` 属设备 A `#1`，UTC `2026-12-31T01:00:00.000Z`–`01:30:00.000Z`，即本地 09:00–09:30；设备 B 为 `#2`。此前经界面登记设备和建立旧记录的过程见 [integration.md](integration.md)。
- 唯一发送的改口原文：**“每次预约固定30分钟，同一台设备的两次预约之间至少间隔10分钟；已有预约保持不变，其他设备不受影响。”** 没有手改业务稿、注入答卷或向原项目写入。

## 真实浏览器请求：失败保留

21:08:46.702 经真实浏览器发送，21:09:58.289 返回失败，墙钟 **71.587 秒**，没有出现新问题。原始请求事件见 [`run-events.json`](../../../tmp/terra-time-20261230-2105/run-events.json)，截图依次为 [发送前](../../../tmp/terra-time-20261230-2105/01-v1-before.png)、[已发送](../../../tmp/terra-time-20261230-2105/02-feedback-sent.png)、[失败](../../../tmp/terra-time-20261230-2105/03-first-failure.png)、[失败详情](../../../tmp/terra-time-20261230-2105/04-first-error-detail.png) 和 [刷新后](../../../tmp/terra-time-20261230-2105/05-v1-after-failure-refresh.png)。

首次契约使用 `time.add`，其输入保留设备、开始和结束，没有增设分钟字段；独立生成的五个验收场景与候选的比较为 5/5 对齐，但生成侧与验收侧共享部分指导，不能称完全盲测。其后保持检查重放旧合成场景 `scenarioFirstBookingAndOverlap` 第 2 步，旧期望要求**新建** UTC `09:00–11:00` 的两小时预约成功，候选按新规则返回 `denied/GUARD`。返回 `BUSINESS_REGRESSION`，具体为 `OUTCOME_EVIDENCE_MISSING`，恢复项 `COMPARABLE_CONTROL_UNAVAILABLE`。这是新操作规则与旧场景断言冲突，不是存量预约应被改写的证据。原始 [`preservation-failure.json`](../../../tmp/terra-time-20261230-2105/studio/projects/p_20261230_b8b88c/kernel/e2951fb4-06f9-483c-bd35-3618189e7500/preservation-failure.json) 和同目录比较、契约与回放文件均保留。

用量文件记录 3 次完成调用、0 次重试：契约 5,986/11,290，页面 5,300/3,736，验收 5,998/9,282 输入/输出 tokens；合计输入 **17,284**、输出 **24,308**、总计 **41,592**，其中推理 **16,006**。模型耗时之和 **82.682 秒**，有并行，不等于墙钟；金额和外部结算未知。历史旧项目用量不计入本次。

失败后刷新仍为 V1，原预约不变；没有可用变更预览、没有模拟采用，更没有真人批准。此轮重新启动隔离服务并用自动化 Chrome 只读打开项目，HTTP 200，页面显示设备预约和 V1；`listMyBookings` 实际响应仍有同一条 `#1`，重开前后用量文件散列相同。截图见 [重新打开](../../../tmp/terra-time-20261230-2105/06-reopened-readonly.png) 和 [切到预约记录后](../../../tmp/terra-time-20261230-2105/07-reopened-old-booking.png)。普通读取没有新增已记录模型调用。

## 离线诊断，不是 Studio 采用验收

使用被 Studio 拒绝的真实候选和隔离数据库备份，经 `previewChange` 在临时复制库执行；记录见 [`diagnostic.mjs`](../../../tmp/terra-time-20261230-2105/diagnostic.mjs) 与 [`diagnostic.json`](../../../tmp/terra-time-20261230-2105/diagnostic.json)。首次尝试把候选直接打开在版本化数据库上得到 `Stale contract`，随后改用现有预览复制机制。以下仅是 Kernel 离线诊断：

| 以本地时区理解的测试 | 观察结果 |
| --- | --- |
| 旧设备 A 09:00–09:30 | `#1` 值与编号保持不变 |
| 设备 A 09:39–10:09 | `GUARD` 拒绝，读回未增行 |
| 独立的 31 分钟预约 | `GUARD` 拒绝，读回未增行 |
| 设备 B 09:39–10:09 | 成功，`#2` |
| 设备 A 09:40–10:10 | 成功，`#3` |
| 关闭并重开临时库 | 三条记录读回一致；旧行未变 |

这没有通过浏览器操作候选页面，也没有模拟采用。真实 Studio 的变更后边界、拒绝无写入、跨设备页面行为及刷新恢复仍未测。原项目存在的“设备预约时段”必填查询没有输入入口的问题也未在本次修复。

## 当时的开发原型与历史接线反例

- `90cac835` 实现的通用 `time.add` 以整数毫秒偏移有效 UTC 时间，保留输入存储值。其定向测试涵盖 09:39/09:40、跨小时、跨日、不同 UTC 表示、非法值、导出应用与本地试用；不按设备或行业分支。
- `259a042d` 保存由真实失败缩减的合成夹具、逐步骤全实体快照原型及测试。`d49cbc90` 进一步要求解析已采用 SQLite 版本、回执起源、历史原话和固定验收时钟，仅对完全相同场景及来源去重，禁止使用不能绑定的外部代码；真实 SQLite 版本库与**模拟**对话记录的回退对照可运行。十个模拟评审的变化操作分别核对为 60 或 120 分钟，均由“每次固定30分钟”支持；模拟评审不是实际模型独立判断或用户批准。
- `node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/time-evolution-preservation.test.mjs code/kernel/test/time-offset.test.mjs code/kernel/test/contract-time.test.mjs code/kernel/test/time-comparison.test.mjs`：初次 **31/31**，增加下述反例后 **32/32 通过，无跳过**。领域守卫先有一次 6/6，随后并发工作区复跑为 5/6，唯一命中为他人当时正在修改的 `code/kernel/gen/expectation.mjs:932 repair`；最后复跑又为 **6/6**。本原型文件无命中。
- 当时的完整生产链反例保存在本机 [`integration-red.test.mjs`](../../../tmp/terra-time-20261230-2105/integration-red.test.mjs)，当时 **0/1，失败**：即使传入模拟评审生成的绑定回执，当时的 `preserveBusiness` 仍在旧场景第 2 步报 `OUTCOME_EVIDENCE_MISSING`。此历史红测之后由 `ca9f3663` 接入生产并移入常规 [`time-evolution-integration.test.mjs`](../../../code/kernel/test/time-evolution-integration.test.mjs)；定向模拟通过不等于真实模型端到端通过。
- 对后续明确把预约改为 60 分钟的合成反例，现原型仍保守阻断原回执中由拒绝变为允许的一步，尚不支持按新原话局部替换旧证据。历史回执、预览链、对话日志与版本库的一致性以及外部实现版本均待解决；模型可能误判原话，选中变化探针也有选择偏差。

追加提交 `323c9f37` 固定后续改口的离线可行性对照：以原来源版本时钟和每步完整初态重新运行 48 步，合成的 60 分钟规则使 7 步从拒绝变成功，其结果与全部实体终态均符合原前版对应操作；另 41 步结果及全实体状态未变。测试没有做真实独立审核、没有持久化局部替代，也没有采用。可复查的脚本及结果位于本机 [`later-correction-analysis.mjs`](../../../tmp/terra-time-20261230-2105/later-correction-analysis.mjs) 和 [`later-correction-analysis.json`](../../../tmp/terra-time-20261230-2105/later-correction-analysis.json)。

当时的接线建议是由 `change.mjs` 的 `version(file, number)` 读取已采用快照，按版本的 `request` 及实际预览、澄清链在 `kernel/conversation.json` 中寻找当时用户原话和实答，逐步保持无关行为，并在缺少证据、外部代码或不支持的历史时保留阻断。`ca9f3663` 已实现顶部所述的受限接线；它不支持任意多次重写，后续明确改口有疑点时仍可能拒绝。

## 本机打开和复跑

本机临时目录不在 Git 中。当前隔离服务曾在 `http://127.0.0.1:55690/?project=p_20261230_b8b88c` 返回 200；进程结束或端口变化后，从仓库根目录重启，读取输出端口后打开相同路径：

```powershell
Set-Location -LiteralPath 'E:\AISEP_New'
node 'tmp/terra-time-20261230-2105/start.mjs' --port=0 '--data-dir=E:\AISEP_New\tmp\terra-time-20261230-2105\studio'
# http://127.0.0.1:<输出端口>/?project=p_20261230_b8b88c
```

该命令使用冻结的 `90cac835` 副本及已有 V1；打开项目和普通试用不应启动模型。不要重新发送改口或把失败候选当已采用版。上述旧原型和历史红测是各自时点的结果；此后第二次真实复测及新提交见本文开头。独立正式应用和真人批准未测；没有推送。
