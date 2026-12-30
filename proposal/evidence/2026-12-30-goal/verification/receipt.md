# V：新增角色保持检查与独立证据

2026-12-30 02:33，UTC+08。**已消除 `UNVERIFIED_ROLE` 进入盲目合同改写的路径，补充了有界的独立验收和可定位去向；自动恢复仍未完成。** 补充场景通过、保持检查通过后，当前实现仍返回 `ROLE_EVIDENCE_REVIEW_REQUIRED`，因为模型引用真实原文并不能证明它正确理解了授权。没有可信的语义复核入口，故不能把该状态记为用户批准或允许采用。这是保守阻塞，合法授权也会被拦住。

## 代码版本和范围

原 QA 测试基线是 `50e1bd268aafc73d7be2431ec47246a26f5fe177` 的独立快照。本轮 HEAD 仍为该提交，但工作区还有并行开发的未提交修改，因此本轮使用的是 **该 HEAD 加当前工作区改动**，不是干净的提交版本。本轮只改动负责范围内的 `code/server/core/kernel-preservation.mjs`、`code/kernel/gen/plan-and-revise.mjs`、`code/kernel/gen/expectation.mjs`、`code/kernel/test/role-preservation.test.mjs`，新增 `code/kernel/test/preservation-evidence-recovery.test.mjs`。没有提交、推送、切分支、派工或修改旧项目。负责人的协调会话已核对本执行线程为 GPT-6.1 Terra Max；Studio 内部模型配置是另一回事。

结束时文件 SHA-256：

| 文件 | SHA-256 |
| --- | --- |
| `expectation.mjs` | `1275a470488add83b413b6e8a5dd3c4bb60b4c4e914a1079b9ff3ba648eb8b77` |
| `plan-and-revise.mjs` | `62d17ecf8ee97121c55b73ff0ed02abd1852272b8f83265b2daa85bd0fe72500` |
| `kernel-preservation.mjs` | `ee18453bf58fe0a2415858d2cfe17f6a74e3809050782faec2ce7d699b553ad3` |
| `preservation-evidence-recovery.test.mjs` | `d878bbeb6d721df3379a2732c17dcb438f6c0b0b1aa9f552cf1ead1538524075` |
| `role-preservation.test.mjs` | `e3277d8974473389ec40076ce39de1d91a1c42dd556a0c87b74090122a6122a0` |

## 档案中实际知道什么

首轮浏览器及真实模型结果见 [QA 回执](../qa/receipt.md)。原项目 `tmp/goal-20261230/qa/studio/projects/p_20261229_71fab3` 只读；将首版和失败候选的必要 JSON 复制到 `tmp/goal-20261230/qa/v-offline-replay/`，比较原件和副本的八个文件 SHA-256 后离线运行。原件保留供负责人后续复测。首版没有独立库存余额，也没有已经核实入账的历史单。

| 角色 | 原话与模拟实答 | 失败候选与独立场景 |
| --- | --- | --- |
| 仓库 | 修复原话明确要求仓管新建、查看物料；首句要求登记到货 | `materialList` 允许读取 `_id/name/spec/unit/stock`；4 个通过场景共 9 次非空读取均为仓库身份。建物料及入库操作另有模拟场景。 |
| 采购员 | 首句要求下单；模拟实答为只能从仓管已建物料中选择，不能临时新建 | 候选允许读取上述完整物料投影；没有采购员非空物料读取的独立场景。能选择需要适当的选择信息，但不能单从该回答断定可以读取 `stock`。 |
| 主管 | 首句要求批准并按订购量入库 | 候选允许读取同一完整物料投影；没有主管非空物料读取的独立场景。批准不自动证明其可以读取全部库存字段。 |

`preserveBusiness` 只将本轮原话或实答作为来源、且场景通过的独立步骤用于证明新增角色；查询的成功证据还需非空，不能用已有角色的混合身份替代新角色。失败档案只记 `queries.materialList / UNVERIFIED_ROLE`，原始 peer-fix 的合同响应没有被保存，不能重建或断言它具体改了什么。该守卫发现的是**缺少证据**，不是采购员、主管越权已被证明，也不能证明候选的全部授权合理。

## 定位、修改和受控结果

1. 用 [replay-archive.mjs](replay-archive.mjs) 加载隔离副本，原快照守卫复现原始失败。注入一次只改变 `createMaterial.guard` 表达形式、保持行为不变的模拟合同修正：旧 `healPreservationRegression` 调一次合同修正、零次新验收，重放旧计划后仍在 `UNVERIFIED_ROLE`。这证明该代码组合可产生无效循环，但并非原真实 peer-fix 输出的重演。
2. 新代码将缺口记录到规则、所有未验证角色、实体和完整字段投影，并从本轮原话、实答定位来源；不因为缺材料调用合同作者。旧计划必须先严格重放；补充验收看不到各操作的候选角色表，输出的相关允许或拒绝必须附本轮原文逐字片段。只对该规则和缺口角色收补充场景证据，其他步骤只作设置及对照，不能顺带授权其他操作。无当前来源、伪造引文、空结果、无通过场景、混合已有角色、额度耗尽等仍阻塞。
3. 真实档案加手写的注入验收者：旧合同仍暴露采购员和主管的完整 `materialList`，新增验收只核对仓库建/读、采购员不得新建及拒绝后读回；新路径执行 1 次模拟验收、0 次合同修正，仍精准阻塞这两个角色及 `stock` 在内的字段。注入内容是受控测试，不是模型回复、业务授权或真人确认。
4. 离线构造一个**未采用的反事实候选**：仓库保留库存视图，采购员只获 `_id/name/spec/unit` 的物料选择查询。手写注入场景引用实际选择回答并运行，5 个场景通过；采购员选择非空物料成功，采购员建物料被 `ROLE` 拒绝且状态不变。角色缺口随之越过，但保持检查继续在旧场景 `happyArrivalOnce` 第 1 步失败：原 `createOrder` 输入无新必填 `materialId`，新候选运行返回 `TYPE`。这说明旧调用与候选接口不兼容；尚不能据此证明旧数据损坏或确定正确的迁移策略，也没有修改原项目或应用 UI。
5. [语义反例](semantic-counterexample.mjs) 有意让注入验收者逐字引用“Viewers must not read items.”却标为 `allow`。最初只校验引文时错误地放行，记录在 [收紧前结果](semantic-counterexample-before-gate.json)。最终代码将该情形阻塞为 `ROLE_EVIDENCE_REVIEW_REQUIRED`，见 [最终结果](semantic-counterexample.json)。即使正例确实有原文依据，当前也同样停在这一可复核状态；这就是尚未完成自动恢复的具体边界。

真实归档、旧版对照、新版及窄权限反事实的汇总与原件散列见 [archive-replay-summary.json](archive-replay-summary.json)。详细隔离运行文件，包括补充计划、来源片段、观测和失败定位，位于 `tmp/goal-20261230/qa/v-offline-replay/archive-run/`。补充计划和报告没有写回原项目。`ROLE_EVIDENCE_REVIEW_REQUIRED` 的诊断记录定位对应的规则、角色、字段及隔离轮次目录内的 `preservation-role-evidence.json`、`preservation-comparison.json`；当前没有可供产品用户完成复核并继续采用的入口。

## 验证、成本和未测项

- 专用反例先在旧代码下 3/3 失败；最终与角色保持、读取范围、旧场景、期望解析和协调恢复相关的 14 个测试文件共 **251/251 通过**，0 跳过，日志在隔离副本 `focused-tests.log`。领域和依赖守卫另有 **6/6 通过**。其中专用测试覆盖正向、明确拒绝、未授权、无原文、伪造引文、语义反例、旧来源、空/未通过/多角色证据、其他操作越权、超预算、格式重试、拒绝后不变和模拟 usage。`git diff --check` 通过，仅有 Git 的 CRLF 提示。
- 本轮**真实模型调用 0、真实新增模型费用 0**；真实 token 消耗 0。离线档案对照中旧路径为 1 次注入合同修正，新路径为 1 次注入验收和 0 次合同修正；窄权限对照同样 1 次注入验收。模拟计量测试填入 43 输入、17 输出、共 60 tokens，仅验证账本而非真实费用或真实耗时。补充验收有格式重试时最多两次模拟/实际模型请求，并受现有 peer-fix 预算约束。
- 没有运行全量 `npm test` 或浏览器复验：工作区仍在并行修改，且本轮要求不调用真实模型、避免影响已有服务；已执行与修改路径直接相关的隔离测试。未验证真实模型是否能正确输出新补充协议，也未验证浏览器如何展示新增诊断、后续复核如何恢复流程或整体库存案例能否通过。首轮真实 QA 的 12 次模型调用与未知账单已在原回执单独记录，不计入本轮。

可复现（从仓库根目录运行；脚本只读取原 QA 档案作散列对照，在隔离副本和本证据目录写结果）：

```powershell
node proposal/evidence/2026-12-30-goal/verification/replay-archive.mjs
node proposal/evidence/2026-12-30-goal/verification/semantic-counterexample.mjs
```

定向测试命令：

```powershell
$env:TEMP = 'E:\AISEP_New\tmp\goal-20261230\qa\v-offline-replay\test-tmp'
$env:TMP = $env:TEMP
Set-Location 'E:\AISEP_New\code'
node --test --test-concurrency=3 kernel/test/preservation-evidence-recovery.test.mjs kernel/test/role-preservation.test.mjs kernel/test/preview-read-preservation.test.mjs kernel/test/trial-preservation.test.mjs kernel/test/expectation.test.mjs kernel/test/expectation-access.test.mjs kernel/test/expectation-protocol.test.mjs kernel/test/expectation-compact.test.mjs kernel/test/expectation-samples.test.mjs kernel/test/g3-expectation.test.mjs kernel/test/gen-modes.test.mjs kernel/test/gen-batch1.test.mjs kernel/test/gen-batch2.test.mjs kernel/test/turn-plan-protocol.test.mjs
node --test kernel/test/domain-guard.test.mjs
```

脚本仅做离线、可复现的合成执行，不代表用户批准或正式交付。
