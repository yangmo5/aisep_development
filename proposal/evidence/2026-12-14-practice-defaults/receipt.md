# 工程默认实践、用户约束与 DeepSeek Flash 复测

2026 年 12 月 14 日，电脑浏览器 Web 端。以[知识与模板审阅](../2026-12-14-knowledge-review/receipt.md)为改动前基线。下文分别记录真实模型、固定回答、脚本化工程回放和浏览器试用。新需求停在原型，未代用户确认生成或交付。

## 1. 从产品里核实

- [画室委托看板](http://127.0.0.1:4335/?lang=zh-CN&project=p_20261214_c2e11b)含一条合成记录「湖畔写生」。可试漏填作品名再修正、用下拉框改变状态、刷新和打开「核对业务流程」。展开工程检查可见两条项目参考。见[原型](board.png)、[核对页](board-review.png)。
- [调拨样例](http://127.0.0.1:4335/?lang=zh-CN&project=p_20261214_f95396)的 T-99 已过账，T-100 等待审批。仓管员在核对页展开「查看 1 项工程检查」可看见[重复过账结果](retry.png)。这是从[已有调拨工作版](../../../code/experiments/record-workflow/fixture.mjs)补入查询、起始库存和审批映射的样例，不能据此认定新输入能够自动生成同等多角色流程。
- 点侧栏「知识库」，查看[中文](library.png)与[英文](library-en.png)的工程默认实践。可检索「库存对账与批次追溯」，逐条选择放入草稿。选中不会发送消息。实际使用这些试用项目会累积记录。

本批使用独立的 4335 端口和 `code/data/studio-practices`。服务停止后，在 `code/` 运行 `node studio.mjs --port 4335 --data-dir data/studio-practices --reuse` 可恢复。自动审批拦截了重启原 4318 实例的操作，未给出更具体原因。原实例保持运行，最后一次 GET 见其目录仍无 `practices` 字段。4318 旧进程即使显示 high，也不能据此认定新的角色策略已加载。4335 已查到 3 项实践。未搬迁既有项目。

## 2. 真实请求和成本

本轮自拟的合成需求为「做一个画室委托看板，记录作品名称、委托人和交稿日期，三列依次为待画、绘制中、已交稿。允许编辑，禁止删除，不要拖动，用下拉框更改状态。」

[首轮结果](live-p_20261214_c2e11b.json)记录了 `deepseek-official / deepseek-flash / high` 和 `collection/3`。1 次实际模型调用，580 输入、218 输出，合计 798 tokens，输出中的推理部分为 138，未重复计入。模型阶段 1,151 毫秒，正式工程运行 0 次。没有总费用或真实用户耗时数据。模型输出将三项都设为必填，原话只要求记录这些字段，必填性仍是原型假设。该样例不能说明所有需求都能按指定条件生成。

[默认模型登记](../../../code/agent-v1/server/model-providers.mjs)原已选择 high。此前完整建模按角色把部分请求改为 low。[角色选择](../../../code/agent-v1/server/requirements/space/agents/workflow/v2/specialists.mjs)现在让官方 Flash 的协调、知识、提取、领域结构、领域单元、属性单元、语义检查七个角色都沿用项目档位。[直连请求](../../../code/agent-v1/server/model.mjs)未指定 Flash 档位时发送 `reasoning_effort=high`。[旧生成循环](../../../code/agent-v1/server/loop.mjs)的执行档也默认跟随 Flash 项目选择。手动选择与明确的实验覆盖仍有效。已有的输出截断重试可以针对当次降低档位，后续任务恢复项目值。未调整外部 Harness。

[本机核对](verification.json)覆盖 7 种角色的选择函数和 7 个 HTTP 接口。[请求体替身测试](../../../code/test/practice-defaults.test.mjs)检查默认 high、手选 low 和关闭思考。[角色测试](../../../code/agent-v1/tests/requirements-workflow-v2-specialists.test.mjs)检查手选档位和截断后的 `high → low → high`。七个角色使用的是程序测试，本轮只有画室首轮发给真实供应商。

## 3. 从资料到实际输入

| 检查对象 | 观察结果 | 解释范围 |
| --- | --- | --- |
| 目录可用性 | 原件齐备 60 份资料，缺 CTIA、缺 ecoATM、两份都缺时各 59 份。始终保留 59 份工程模板。另列 3 项工程实践 | 两份文件从旧目录恢复，指纹和原审阅记录相符。ecoATM 有台账，7 条解释待审。CTIA 只作参考。缺件项目详情报告 422，其他来源仍可用 |
| 检索与引用 | 594 个分段。取一组混合查询得到的 173 项，逐项核对条款 ID、正文和摘录指纹。3 个库存探针由第 14、8、8 位升至第 1 位 | 20 题沿用[原诊断题](../2026-12-14-knowledge-review/cases.json)。指定目标进前四从 4/6 至 6/6，指定反例误触从 5/5 至 0/5。题目参与过调校，不能外推为盲测正确率 |
| 参考的实际使用 | [花店固定回答](replay.json)在默认与 `useTemplateDefaults: false` 两组中都保留 52 字符用户原话。系统消息从关闭时 1,834 字符到开启时 2,036 字符。两组各 1 次模型替身，真实请求 0 次 | 两组草案指纹相同。实践引用分别为 2 与 0，试用、模拟采用后的开发输入与生成系统提示可追踪。各 5 个操作、4 项任务，正式工程运行均为 0。多 202 字符不能折算为真实费用或收益 |
| 完整建模 | [流程测试](../../../code/agent-v1/tests/requirements-workflow-v2-e2e.test.mjs)核对显式选条和适用实践可以进入建模材料，保留知识来源 | 由服务端核对条款内容和版本。检索命中、附加参考、项目决定、验证通过分开记录。保留历史固定引用，不以新条款静默取代 |
| 人工维护 | [模拟升级](impact.json)仅在内存把移卡检查变为候选 1.0.1，旧版本号换内容被拒。影响清单只标出画室的移卡检查，调拨被标为缺来源包，重读原引用未变 | 当前正式实践目录仍为 1.0.0。工具只读指定目录的当前工作版，未发布候选，未扫描历史交付。模板发布、恢复与旧版本保持由隔离测试另证 |

实践内容、一级来源、适用条件与更新操作见[维护说明](../../../code/software_engineering_templates/practices/README.md)。首批由 AI 整理，待团队审阅。默认匹配仍依赖中英文词与排除条件，遇到复杂否定、同义表达和复合权限仍可能误选。明确的编辑、删除和禁拖偏好已有中英文正反例。限定角色的操作走完整分析。未做自动升库。

## 4. 浏览器、离线副本与库存重试

[首次浏览器检查](browser.json)和[复测](browser-recheck.json)各记录 8 组检查，桌面 Chrome 1440×900 与 1280×800。漏填时定位到错误字段、保留其他输入、试用版本不变。修正后可以保存，刷新仍为绘制中。页面有编辑入口，没有删除入口或可拖动卡片。核对页显示工程检查，知识库能切换语言且只引用所选条款。过程中 POST 只到试用接口，页面未捕获异常为 0。

[含记录离线原型](art-board.html)由 Studio 下载，内含本次合成记录。用独立 Chrome 上下文断网打开，将「绘制中」改成「已交稿」，刷新后仍为「已交稿」。[离线记录](offline.json)显示 HTTP 请求 0 次、删除和拖动控件均为 0，Studio 重载仍为「绘制中」。导出原型不包含正式应用部署。

调拨输入首次成功后，由[试用服务](../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs)在状态副本上用同一动作、同一输入复试。T-99 过账后 A 仓 201 件、B 仓 99 件，重复操作被拒且余额不变，真实试用历史只新增一次过账。缺来源包的旧样例显示「仅本地检查」，诊断不写入项目要求。明确要求返回首次结果、拒绝重试或分笔交易的规则分别检查。无可比较结果时不得判定原响应相同。采购收货只做函数层反例，未验证完整采购流程、并发、同键不同内容与跨组织隔离。

## 5. 工程接续和回归

[首次日志](engineering.log)与[复测日志](engineering-recheck.log)均来自隔离论坛回放。复测中前两次检查被拦截，第 3 次通过并发布。沿用归档实现与对齐后的校验器，控制动作由脚本完成，部署和 HTTP、SQLite 操作实际执行。4 个外部步骤、8 个查询无失败。原型、生成服务、应用三层各通过 24 项文字边界检查。Studio 外部核对为 `passed`，`deliveryConfirmed=false`，部署已关闭。不能将这条回放和画室新需求拼成一次交付，也不能由此断言优于直接 DeepSeek Harness。

[全量回归](regression.txt)共 796 项，795 通过、0 失败、1 项因 Windows 不允许创建测试符号链接而跳过，约 191 秒。39 个共享设计变量通过核对。随后新增的只读影响清单单独执行模拟变更测试，三个相关测试文件也重新执行通过。

## 6. 复测入口

以下命令在 `code/` 运行。验证脚本会更新对应 JSON，保留首次证据时建议使用实验目录副本。`--local` 对 4335 执行只读 HTTP 查询。花店和论坛会创建临时项目，无付费请求。

```powershell
node ../proposal/evidence/2026-12-14-practice-defaults/verify.mjs --local
node ../proposal/evidence/2026-12-14-practice-defaults/replay.mjs
node agent-v1/scripts/practice-impact.mjs data/studio-practices
node ../proposal/evidence/2026-12-14-practice-defaults/impact.mjs
node experiments/requirement-trace/replay-forum.mjs --bounds=aligned --check-dispatch
node agent-v1/scripts/build-ui-tokens.mjs --check
npm test
```

[浏览器脚本](browser.cjs)与[离线脚本](offline.cjs)使用可导入的 Playwright 和本机 Chrome，依赖上述两个样例的状态。复查时设置 `$env:AISEP_RECHECK='1'` 可另存浏览器 JSON。首次运行会为缺少测试记录的样例执行试用操作。离线脚本只用于本次独立的画室样例，会把含记录的副本写入该目录。[真实新建脚本](live.mjs)只有显式指定 `--live` 才会新建项目并请求真实模型，普通回归无需运行。
