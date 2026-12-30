# 设备预约时间规则：隔离真实复测与保持检查原型

记录日期为 2026-12-30，本地时区 Asia/Shanghai。**真实 Studio 改口仍失败，没有产生可用预览或采用版。** 已定位第一处偏差，并保存离线行为对照；保持检查的原型尚未接入生产，不能据此宣称问题已修复。第二次真实模型尝试没有进行，避免在已知接线未完成时重复消耗调用。

## 输入、版本与隔离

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

## 开发原型与仍然失败的接线反例

- `90cac835` 实现的通用 `time.add` 以整数毫秒偏移有效 UTC 时间，保留输入存储值。其定向测试涵盖 09:39/09:40、跨小时、跨日、不同 UTC 表示、非法值、导出应用与本地试用；不按设备或行业分支。
- `259a042d` 保存由真实失败缩减的合成夹具、逐步骤全实体快照原型及测试。`d49cbc90` 进一步要求解析已采用 SQLite 版本、回执起源、历史原话和固定验收时钟，仅对完全相同场景及来源去重，禁止使用不能绑定的外部代码；真实 SQLite 版本库与**模拟**对话记录的回退对照可运行。十个模拟评审的变化操作分别核对为 60 或 120 分钟，均由“每次固定30分钟”支持；模拟评审不是实际模型独立判断或用户批准。
- `node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/time-evolution-preservation.test.mjs code/kernel/test/time-offset.test.mjs code/kernel/test/contract-time.test.mjs code/kernel/test/time-comparison.test.mjs`：初次 **31/31**，增加下述反例后 **32/32 通过，无跳过**。领域守卫先有一次 6/6，随后并发工作区复跑为 5/6，唯一命中为他人当时正在修改的 `code/kernel/gen/expectation.mjs:932 repair`；最后复跑又为 **6/6**。本原型文件无命中。
- 完整生产链反例保存在 [`time-evolution-integration-red.mjs`](../../../code/kernel/test/time-evolution-integration-red.mjs)，不随常规 `*.test.mjs` 自动运行。命令 `node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/time-evolution-integration-red.mjs` 当前 **0/1，失败**：即使传入模拟评审生成的绑定回执，现有 `preserveBusiness` 仍在旧场景第 2 步报 `OUTCOME_EVIDENCE_MISSING`。不得把单元测试通过写成生产链通过。
- 对后续明确把预约改为 60 分钟的合成反例，现原型仍保守阻断原回执中由拒绝变为允许的一步，尚不支持按新原话局部替换旧证据。历史回执、预览链、对话日志与版本库的一致性以及外部实现版本均待解决；模型可能误判原话，选中变化探针也有选择偏差。

追加提交 `323c9f37` 固定后续改口的离线可行性对照：以原来源版本时钟和每步完整初态重新运行 48 步，合成的 60 分钟规则使 7 步从拒绝变成功，其结果与全部实体终态均符合原前版对应操作；另 41 步结果及全实体状态未变。测试没有做真实独立审核、没有持久化局部替代，也没有采用。可复查的脚本及结果位于本机 [`later-correction-analysis.mjs`](../../../tmp/terra-time-20261230-2105/later-correction-analysis.mjs) 和 [`later-correction-analysis.json`](../../../tmp/terra-time-20261230-2105/later-correction-analysis.json)。

接线建议仅供后续审阅：由 `change.mjs` 的 `version(file, number)` 读取已采用快照，按版本的 `request` 及实际预览、澄清链在 `kernel/conversation.json` 中寻找当时用户原话和实答；排除问题、建议及不属于该版本的废弃轮次，并保证版本与日志是同一可信快照。调用 `recoverCommandCheckpoints` 前先完成现有角色、规则和新验收检查；只在逐步保持检查的对应变化操作使用可重建且来源可信的回执，继续验证全部无关步骤、拒绝后无写入及读回。缺证据、来源无法绑定、含外部代码或不支持的历史均保留原阻断。后续明确改口需要逐项独立判断与新旧效果核验，将替代关系和新来源绑定新的已采用版本，不能一律锁死，也不能整体跳过旧场景。该方案尚未实现接线或版本链一致性保证。

## 本机打开和复跑

本机临时目录不在 Git 中。当前隔离服务曾在 `http://127.0.0.1:55690/?project=p_20261230_b8b88c` 返回 200；进程结束或端口变化后，从仓库根目录重启，读取输出端口后打开相同路径：

```powershell
Set-Location -LiteralPath 'E:\AISEP_New'
node 'tmp/terra-time-20261230-2105/start.mjs' --port=0 '--data-dir=E:\AISEP_New\tmp\terra-time-20261230-2105\studio'
# http://127.0.0.1:<输出端口>/?project=p_20261230_b8b88c
```

该命令使用冻结的 `90cac835` 副本及已有 V1；打开项目和普通试用不应启动模型。不要重新发送改口或把失败候选当已采用版。上述定向测试与红测使用当前工作区代码，运行时需另记 HEAD 和并发改动。未跑全量 `npm test`、真实第二次模型复验、独立正式应用或真人批准。没有推送。
