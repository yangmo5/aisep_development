# R4 · 实际调用强度、任务分派与设备预约回执

## 结果和边界

已在隔离 Studio 中用合成设备预约需求、真实 DeepSeek 请求、真实回答和 Chrome 页面操作验证冻结的四步业务边界：09:00–09:30 预约成功；同设备 09:39 拒绝且前后查询记录不变；09:40 允许；另一台设备 09:39 允许。查询由页面发起，见 [HTTP 记录](studio/http.jsonl)、[按请求去重的核对](verification.json) 与[事前冻结的原话、实答和验收](frozen-case.md)。这些操作是自动测试，不代表真人批准。

本轮没有重跑全量，没有提交或推送。R3 已单独封存：[引用与会话边界回执](../references/receipt.md)。实际项目和私有配置未被改写；测试使用隔离数据目录和空闲端口。真实模型请求额度已用完，后续修复只做了注入复验。

## 策略到实际发送

- `code/kernel/gen/usage.mjs` 不再让 Flash 首轮覆盖传入的 `high`、`off` 或锁定档位。运行记录保留请求档位、模型能力映射后的实际档位、来源、原因、重试/截断、输入预留和剩余预算；`kernel-trial.mjs` 的请求桥传递选择依据和明确的 `lockEffort:false`。未知用量保持未知。
- `pipeline.mjs` 的 effort 部分按显式 boost、澄清后、结构变化和先前失败等选择分析/契约偏好；普通问答和纯样式不因旧状态一律升档。计量记录路由来源是模型还是既有启发式，并保留简短、可公开核对的路由理由，例如已有记录适用范围或操作权限风险；这些是选择依据，不代表风险已被解决。路由选择可参考已有语义分流，不额外为每个普通请求增加模型调用。`route-plan.mjs` 让独立核验任务的首个请求消费任务档位，也让已传到任务层的高档页面选择优先于原生页面默认低档；已锁定的子任务、样式 off 和重试仍可单独选择。发生覆盖时计量记录 `task-choice` 与被覆盖的下游档位，不虚称已识别该任务档位来自模型还是内核。
- 自动高档遇到预算不足可以降档；实测澄清后大契约一次高档输出触顶，故对该类大输入加入 `output-budget-risk` 保护。将该次保存的合成请求输入现行策略做[离线回放](output-budget-replay/result.json)，预留估算 32,908、输出上限 32,768，策略从请求 high 选择 low；该输入量是保守预留估算，**不是实测输入 token**。阈值仅据本次单次截断设立，修复后的效果尚无真实模型复测，不能据此声称必然减少重试或质量更好。
- 显式 boost 不因预算紧张降档，其紧凑契约重试也保留高档；明确档位的语义重试只有调用方显式传 `lockEffort:false` 才允许调整，锁定档位保留。自动路径仍可在输出截断后选择低档紧凑重试。不同档位不保证更高质量。

这些改动在共享工作区局部完成；`pipeline.mjs` 和 `kernel-trial.mjs` 还含其他并行工作，本回执不把其全部差异归为 R4。

## 首轮小样本与真实调用

第一份从 `reviewProduct` 直接请求高档首轮草拟，第二份通过隔离 Studio 使用自动档。两份首个草拟请求的模型、messages、响应格式、温度、seed 和输出上限相同，实际分别发 `high` 与 `low`。高档文本包含清洁间隔和设备隔离描述，但 JSON 之后附加 DSML 标记，未通过解析，只返回未复核草案；低档样本继续完成草拟和复核。因此这是一次相同首请求的小样本，**不是两份完整首轮理解的公平质量对照**。见 [高档结果](first-high/result.json) 与 [请求核对](verification.json)。

下表按 `(样本, level, call)` 去重；推理 token 是输出 token 的子集，不另加到总数。`原始→实际` 指当次记录的调用方/路由选择与实际发送档位；标题请求不经过 Kernel meter，部分字段未知。

| 请求 | 原始选择 → 实际 | 输入 / 输出 / 推理 / 合计 token | 耗时 ms | 结果 |
| --- | --- | --- | ---: | --- |
| 高档样本 productDraft | 调用方 high → high | 511 / 6,144 / 5,571 / 6,655 | 21,129 | finish stop；JSON 后附标记，未进入复核 |
| Studio productDraft | 自动 → low | 511 / 3,171 / 2,738 / 3,682 | 12,260 | 成功 |
| Studio productReview | 自动 → low | 2,343 / 6,869 / 6,134 / 9,212 | 21,856 | 成功，提出设备维护者问题 |
| Studio 项目标题 | 线缆为 off → off | 未知 | 未知 | 标题结果记录为 AI 来源；未进入 Kernel usage |
| Studio contract 初次 | 澄清后策略 high → high | 7,953 / 32,768 / 28,863 / 40,721 | 94,420 | `length`，输出截断 |
| Studio contract 重试 | 截断后 low → low | 8,059 / 13,337 / 10,529 / 21,396 | 43,566 | 成功 |
| Studio expectation | 实际收到 low → low | 3,568 / 5,931 / 4,993 / 9,499 | 17,533 | 成功；发生在核验任务档位透传修复前 |
| Studio ui | 调用方 low → low | 3,032 / 4,213 / 2,874 / 7,245 | 12,230 | 成功 |

共 8 次真实请求，7 条 Kernel 记录合计 **98,410 tokens**，另 1 次标题请求用量未知，因此真实总量未知。Studio 首轮两次共 12,894 tokens；作答后一次完整构建四次共 78,861 tokens，含一次截断重试。高档单独样本约 21.1 秒；Studio 首轮约 34.2 秒，作答后的构建约 155.6 秒，阶段可能存在并发或等待，不能把分项简单相加当端到端耗时。

标题调用是隔离 runner 最初误用创建项目参数产生的额外调用；其后已在隔离项目通过标题接口设为用户命名，并将 runner 的创建参数改为 `{title, titleSource:'user'}`。本次设置 `AISEP_TITLE_MODE=local` 后该路径仍发了标题请求，且该请求未记入 Kernel usage；这是实际观察到的调用计量与配置接线缺口，未在本轮越界修改。

## 页面读回

用户原话与设备维护问题的自由填写实答分别保存在 [输入截图](studio/01-input.png)、[回答截图](studio/03-real-answers.png) 与 HTTP 记录中。管理员先创建两台设备，使用者身份依次完成：

1. 设备 A 09:00–09:30 成功，[页面](studio/06-first-booking.png)。
2. A 09:39–10:00 返回 `denied/GUARD`；页面保留输入并显示拒绝，前后 `qBookings` 均只有首笔，[页面](studio/07-rejected-0939.png)。
3. A 09:40–10:00 成功，[页面](studio/08-allowed-0940.png)。
4. 设备 B 09:39–10:00 成功，最后查询有三条记录，[页面](studio/09-other-device.png)。

生成页面要求输入当天的分钟数（如 579），而不是普通时间控件；日期文本的全面有效性也未在本样本中验证。此处只证明冻结场景的实际命令和读回，不等同完整产品验收。生成器内部固定模拟时间的自测不计作真实验收时间。

## 反例、复验和待对接

- 已保留首轮覆盖显式档位的 [修复前反例](before.log)、[大输入保护反例](output-budget-before.log)、[核验任务档位反例](verify-effort-before.log)、[显式 boost 预算反例](explicit-boost-before.log)、[明确低档重试反例](explicit-retry-before.log)、[显式 boost 截断反例](explicit-truncation-before.log)、[页面任务覆盖反例](render-task-before.log)、[任务来源反例](task-provenance-before.log) 和 [路由依据反例](route-basis-before.log)。
- 注入测试 [强度与计量](final-effort-regression-v3.log) 50/50；最后修改后[路由回归](final-route-regression-v3.log) 77/77；[引用链回归](reference-regression.log) 14/14；此前路由相关集合 120/120 见 [记录](final-routing-regression-pass.log)。旧断言中的语义重试现在显式标记允许自适应，原有必须升档的断言未删除。
- 一次并行运行的集成集合中，导出验收子进程返回 Windows 状态 `3221226505` 且无输出，97/98；失败见 [记录](final-integrated-regression.log)。同一测试[单独复跑](acceptance-rerun.log) 1/1，随后[串行集合](final-integrated-rerun.log) 98/98。原因尚未定位，不能把它当作已修复。
- 共享 `contract-helpers.mjs::checked` 在截断后会无条件把重试的 `extraOptions.effort` 改成 `low`，即使原选项是 `{effort:'high', lockEffort:true}`；独立注入反例为 [result.json](locked-helper-probe/result.json)，没有模型调用。R4 的 pipeline 显式 boost 已在入口保护，但直接使用此共享接口的其他高档锁定调用仍有缺口。P 独占该文件：请在其重试选项构造处保留显式锁定档位，并同时验证自动截断仍能选择低档及既有低档锁定行为；本轮未越界修改。当前仓库已见的低档锁定调用不受这个反例直接影响。
- `route-coordinated.mjs` 当前在 boost 时先把 `renderEffort` 固定为 `low`，即使模型计划中的 render 任务给出 `high`；这发生在 `route-plan.mjs` 接收任务档位之前，本轮不能在后者恢复已经丢失的选择。设备样本 UI 实际为 low；[只读接口反例](boost-render-boundary.json) 复核了实际赋值和计划高档的冲突，未调用模型。该段由 P 独占，需协调模块把计划页面档位与自动回退分开传给任务接口，并记录来源；保留样式局部修复的轻量调用。
- 标题模型调用的统一计量与 `local` 设置由标题/服务入口的负责人对接；时间控件和日期有效性由 P/UI 负责人评估。本轮没有为了补做上述项目而增加真实模型调用。
