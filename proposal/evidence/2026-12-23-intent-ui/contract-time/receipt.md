# 正式契约时间格式复盘

2026 年 12 月 23 日。本次从归档读取两份正式契约答复、原始需求和模拟答复，在内存库重放。新模型请求 **0 次**，新增模型 token **0**。内核执行用固定时钟生成本次回放的系统元数据。

## 原件重放

| 归档轮次 | 正式契约推理档 | 已知 token | 原始结果 |
| --- | --- | ---: | --- |
| 首稿 `03.txt` | high | 38,308 | 输出达到 32,768 token 上限，`OUTPUT_TRUNCATED` |
| 纠正稿 `04.txt` | high | 28,192 | 输出完整，编译在 `sortTieAndHighlight.initial.TimeSlot.start` 拒绝，最终为 `CONTRACT_INVALID` |

内核时间类型要求真实日历时刻和大写 UTC 后缀 `Z`，允许秒或三位毫秒。原值 `2026-05-02T10:00:00` 缺少时区。新诊断仍拒绝原件，将首处定位到 `scenarios[1].initial.TimeSlot[0].start`，同时报告 33 处同类值。总数为 6 个初始值、8 个命令入参值、20 个读回断言值。原错误、原始答复指纹、两轮诊断和计量均已记录。 [原件回放](original-replay.json)

新建契约、改口和纠正共用一段时间协议。正式生成遇到编译的时间错误时补充行索引和字段值，遇到写入、查询输入或结果断言失败时保留原回放分歧，并补充时间值问题。判断复用内核的 `validValue`。故意触发 `invalid/TYPE` 的读写仍执行原反例，拒绝后状态不变。独立验收使用自己的协议，这次失败发生在它之前。 [正式提示](../../../../code/kernel/gen/prompts.mjs) · [诊断](../../../../code/kernel/gen/contract-time.mjs) · [回归用例](../../../../code/kernel/test/contract-time.test.mjs)

## 仅改变合成时间的对照

只在单独副本中把上述 34 个模型自测值明确指定为 UTC。无其他修改。脚本逐项恢复后与原稿做深比较，并保留原有的所有业务规则、权限、来源、测试动作和断言。对照通过契约编译，完整回放 **12/26** 步匹配，首轮原型仍无法生成。 [对照契约](synthetic-utc-contract.json) · [修改路径、正式诊断及逐步实测](synthetic-utc-replay.json)

| 原场景 | 匹配 | 首次分歧 |
| --- | ---: | --- |
| `emptyStartAndLock` | 6/15 | 第 7 步名单内成员勾选应成功，实际 `denied/TARGET` |
| `sortTieAndHighlight` | 2/7 | 第 2 步名单外成员勾选预期 `GUARD`，实际先在目标查找被拒绝为 `TARGET` |
| `roleTypeTargetRejections` | 4/4 | 全部匹配，包含真实 `TYPE`、`ROLE`、`TARGET` 和 `GUARD` |

空库场景完成前五次写入后，用同一位名单内成员读取同一条空档。查询带 `pollId` 时返回编号 1，缺少 `pollId` 时返回 `TYPE`。该空档的两条查询都要求 `pollId`，而 `submitChoice` 只声明 `slotId`。内核检查命令目标可见性时只能转交命令中同名的已声明输入，因此在检查业务守卫之前就拒绝目标，且数据库摘要不变。生成阶段的投影检查只检查同实体、角色重叠且能投影 `_id` 的查询，返回的缺项列表为空。选票人数、候选锁定和并列的后续分歧保留在报告中。

## 界面计量旁证

| 界面 | task-first 实发 | off 隔离计量标签 | off 隔离实发 | off 复验 |
| --- | --- | --- | --- | --- |
| `lab-r2` | low，32,768 推理 token，截断 | high | thinking disabled，0 推理 token | 低位角色看到越权入口，且有 CSP 违规 |
| `points-r5` | low，20,355 推理 token，完整 | low | thinking disabled，0 推理 token | 缺少记录绑定，UI 检查拒绝 |

自动 UI 仍按现有条件选择 high/low。计量回归覆盖自动低档截断后改用 high，以及初次复杂页面在 high 截断后转为低档紧凑纠正。`off` 只有隔离实验的 wire 使用，生产推理设置与自动重试均沿用原策略。 [task-first 计量](../visual/task-first/live/summary.json) · [off 实发与浏览器回执](../visual/render-recovery/receipt.md) · [生产策略回归](../../../../code/kernel/test/meter.test.mjs#L189)

在工作区根目录运行 `node proposal/evidence/2026-12-23-intent-ui/contract-time/replay.mjs` 可重做本目录的三个 JSON 证据。两份历史答复都从归档原件读取。

定向回归通过 87 项，Kernel 回归通过 813 项。全量测试通过 2,995 项，1 项因当前 Windows 账户无法创建测试用符号链接而跳过。离线重放两次得到字节一致的证据文件，`git diff --check` 通过。

## 追加核验 · 目标读取依赖

在同一冻结 UTC 对照中，两处 `TARGET` 分歧都发生在 `submitChoice`。当前角色允许的 `listSlots` 和 `leadingSlots` 都缺 `pollId`。空库场景中，同一成员带 `pollId` 查询可以读到目标，直接提交仍返回 `TARGET`，数据库无写入。表单打开前 `caps()` 的该命令 `ids=[]`，状态为 `unavailable`。运行时的关联读取只收到已解析的同名命令输入，参数缺席时才能用查询默认值。已传入的可选空值也会参与判断。表单打开前只有目标键和已有默认或可选值可用，新增提交字段后仍需要原角色和行过滤范围内的读取路径。[目标入参离线回放](target-input-replay.json)

正式生成收到的纠正诊断逐条列出两条查询在命令实参及打开表单前各自缺少的 `pollId`。回放与原逐步报告一致，仍是 **12/26**。定向验证覆盖必填筛选值在提交时才有的情况、无额外必填参数的查询、命令与查询默认值、可选空值覆盖默认值及不合法的同名值。参数齐备后仍由运行时按原有行条件判定目标可见性。上一轮 17 项定向测试通过，证据复跑字节一致，新增模型调用 0 次。[复现脚本](target-input-replay.mjs) · [定向用例](../../../../code/kernel/test/g3-diagnostics.test.mjs#L154)
