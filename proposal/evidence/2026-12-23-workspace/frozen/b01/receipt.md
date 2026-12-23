# G3 冻结复测 · b01 · 2026-12-23

**用户中止，本次正式复测未完成。 已完成 7/36 轮，其中 0 轮通过，中断和未启动的题轮均不计失败。两项正式门槛未判定。**

同一封版候选 `b8d24d7a9e3f68d03d1ee27790a3e4301f273185e51a5e79c718c3340aea2bd0`，HEAD `babffd9fa4a3a711bffbf841df7a7567a9337a45`。G3 的 1,605 路径指纹为 `5d06d4bad90dd99e61386371bada68e66b1bcd4e4de44e1639bf470c4eee6d7a`。冻结题集 SHA-256 为 `5b53d89bcf86ae805667932e3aefbaa7f50186051580c759125b34d07c452e61`。切分只改变数组外层和组边界，原 CLI 解析后的十二题、级别与判据逐值相同。Node v24.24.0、Playwright 1.65.1、Chrome 159.0.8154.113。三条零模型探针 3/3、零跳过。首次预检比对曾要求 G3 路径全部在整仓清单内，核实六项清单差异为 Studio npm 配置文件和既有截图，共享路径逐字节相同。 [封版匹配](candidate-match.json) · [分组等价](group-equivalence.json) · [预检](preflight-chrome.stdout.log)

### 运行与分母

| 组 | PID | UTC 开始 | UTC 退出 | 墙钟 | 退出码 | 题轮完成 | CLI 原始日志 |
| --- | ---: | --- | --- | --- | --- | ---: | --- |
| a | 175072 | 2026-12-23T08:54:11.183Z | 2026-12-23T09:40:51.3608313+00:00 | 0 小时 46 分 40 秒（2,800,177 ms） | 用户中止，未记录原生退出码 | 7/12 | [stdout](a.stdout.log) · [stderr](a.stderr.log) |
| b | — | 未启动 | — | — | — | 0/12 | — |
| c | — | 未启动 | — | — | — | 0/12 | — |

首组启动至核实停妥 0 小时 46 分 40 秒（2,800,177 ms）。已完成题轮累计 0 小时 37 分 14 秒（2,234,120 ms）。原计划按 a、b、c 串行，D01–D12 每题 run-1 至 run-3，严格 L0、L1。 后续组取消，自动恢复关闭，原生进程、监督器及本批 Chrome 已核实退出。停止后无本批新请求，`code/` 已解除本批冻结约束。 [用户中止记录](user-stop.json) [运行记录](start.md) · [进程与组边界账本](events.jsonl)

| 门槛 | 观察值 | 判定 |
| --- | ---: | --- |
| 单轮通过至少 31/36 | 0 通过 / 7 已完成 | 未完成 |
| 至少 9/12 题三轮全过 | 0 三轮全过 / 2 题完成三轮 | 未完成 |

旧正式批为 **24/36、5/12**，246 次调用，已知 2,564,828 token，两次用量未知，墙钟约 6,738,727 ms。版本级比较沿用题目、模型别名和每轮名义预算。当前 UI 推理档和部分阶段原生超时与旧版本存在差异，旧账本缺相应生效值和模型具体修订号。 [准备与可比性](../receipt.md) · [旧批审计](../baseline-audit.json)

### 逐题原始首败

| 题目 | 第 1 轮 | 第 2 轮 | 第 3 轮 |
| --- | --- | --- | --- |
| D01 | [L0 / contract / CONTRACT_INVALID](a/D01/run-1/summary.json) | [L0 / expectation / MODEL_ERROR](a/D01/run-2/summary.json) | [L0 / expectation / EXPECTATION_MISMATCH](a/D01/run-3/summary.json) |
| D02 | [L0 / contract / MODEL_ERROR](a/D02/run-1/summary.json) | [L0 / question / MISSING_QUESTION](a/D02/run-2/summary.json) | [L0 / expectation / EXPECTATION_INVALID](a/D02/run-3/summary.json) |
| D03 | [L0 / ui / MODEL_ERROR](a/D03/run-1/summary.json) | 用户中止，未完成 | 未启动 |
| D04 | 未启动 | 未启动 | 未启动 |
| D05 | 未启动 | 未启动 | 未启动 |
| D06 | 未启动 | 未启动 | 未启动 |
| D07 | 未启动 | 未启动 | 未启动 |
| D08 | 未启动 | 未启动 | 未启动 |
| D09 | 未启动 | 未启动 | 未启动 |
| D10 | 未启动 | 未启动 | 未启动 |
| D11 | 未启动 | 未启动 | 未启动 |
| D12 | 未启动 | 未启动 | 未启动 |

已完成题轮的首败按层计为 question 1、contract 2、expectation 3、ui 1、binding 0、check 0、browser 0。全批首败为 a/D01/run-1 的 [L0 / contract / CONTRACT_INVALID](a/D01/run-1/summary.json)。原生契约尝试 2 次。原生诊断 `invalidInputsRejectedWithoutWriting` 第 1 步预期 `TYPE`，实得 `GUARD`。 [首次契约诊断](a/D01/run-1/L0/contract-failure-1.json)

### 实发用量

| 口径 | 账本调用 | 修订调用 | 已知 token | 结算用量未知调用 | 总 token | 累计调用时长 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 产品 | 29 | 6 | 359,522 | 3 | `null` | 0 小时 45 分 29 秒（2,729,708 ms） |
| 评测绑定 | 0 | 0 | 0 | 0 | `null` | 0 小时 0 分 0 秒（0 ms） |
| 合计 | 29 | 6 | 359,522 | 3 | `null` | 0 小时 45 分 29 秒（2,729,708 ms） |

实际账本模型 `deepseek-flash`。修订调用按原账本 `retry > 0` 计。单题每轮原上限为 20 次调用和 400,000 token，单请求补全最多 32,768 token，无客户端隐含重试。 已启动而未完成的题轮为 a/D03/run-2。运行器在请求结算后写账本，中断瞬间若有未结算请求，其次数和用量均为未知。表中调用和已知用量为已记账下限。

已结算调用的推理档 `high` 28、`low` 1。原账本请求错误 `MODEL_ERROR/bad-response/200/body-read-failed` 2、`MODEL_ERROR/bad-response/200/body-read-timeout` 1。

### 入口与隔离

冻结入口直接走原生 Kernel 阶梯 CLI。它自动送冻结答复，调用评测绑定，在临时 SQLite 和新 Chrome 上执行冻结步骤。实际 React Studio 经同源服务保留真人题卡、项目会话与身份、用户采用及交付确认，并有产品复核、知识上下文和真实界面入口的前置检查。此次得分覆盖 CLI 的 L0/L1。真人使用的结果另见同候选工作台回归。 [封版回归](../../regression/receipt.md#2026-12-23-封版回归-b8d24d7a9e3f)

浏览器和评测数据使用本批独立目录和临时监听。 [开跑宿主盘点](host-start.json) · [收尾宿主盘点](host-end.json)

保留的独立运行目录逐文件核验了封版代码、冻结题集与实际 npm 依赖，共 2,223 个只读文件。原监督器绑定主树，实发始终沿用原顺序和原工作目录。副本只做模块导入和题集解析。 [冻结副本与切换边界](runtime-handoff.md)


以 PID 175072 和启动事件的完整参数另查原生 CLI。系统中该 PID 和完整指令均无活动进程，8 份账本哈希与停机盘点一致。`user-stop.json` 记录实际执行终止的两个进程，原生 CLI 随后核实已退出。 [原生 CLI 复核](bench-stop-verification.json)
