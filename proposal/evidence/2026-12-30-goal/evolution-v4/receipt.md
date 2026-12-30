# Q6 增量回执

起点：沿用 Q5 原始证据，开始时关键文件哈希见 [start-hashes.txt](start-hashes.txt)，HEAD 见 [start-head.txt](start-head.txt)。共享工作区有并行未提交改动。

当前源码直接回放原报销八轮仍在 `raise` 的 `own_and_pending_visibility` 第 4 步 `OUTCOME_EVIDENCE_MISSING` 阻断；Q5 原始详细差异保留在 [expense-diagnostic.txt](../evolution-v3/expense-diagnostic.txt)。此次不修改原始归档，也不调用模型。

入口边界：该八轮从 `kernel-trial.mjs` 的本地 `preserveRules` 直接抛出，未进入协调路由的 `healPreservationRegression`。本轮先核实可复用的局部锚定协议；要让该旧试用入口自动发起补验，需要该文件负责人接入同一有预算的恢复接口，不能用隔离脚本冒充生产链。

## 首个锚定回放

以来源明确的手写模拟回复（非模型、非用户批准）为真实采购档案 `mainFlow` 第 8 步仅补 `stockOnHand=0`，实际重新执行旧版与候选的固定前缀；原两次物料拒绝、身份和输入没有重写。第 8 步越过后，生产保持器首次在第 9 步阻断；旧库及候选哈希不变。[脚本](purchase-anchor-control.mjs)、[回执](purchase-anchor-control.json)。这不是完整通过，尚未进入 Studio 预览。

本地针对性测试 32 项中 26 通过、6 失败：失败均是 Q5 老补验协议测试仍要求模型重写完整场景及二次盲复核，与 Q6 局部协议不兼容；原失败输出和反例不删除，正在迁移测试以继续覆盖原保护。

## 一次真实局部核验

冻结源码清单 [freeze-manifest.json](freeze-manifest.json)，公开代码汇总 SHA-256 `68d586cb8f7e994ad2199d0ce7fde9adcffce1d8277f522c2b284f0e00e00ad2`，冻结时无漂移；基线副本 SHA-256 `f43705ff53429e8066c9d87f45cace6c6547dfcef3072e4e4887343d9e32ee09`。模型配置仅通过标准 `loadEnvFile`；源码与归档均隔离，未读取或复制私有配置。

[一次真实核验](live-anchor-01.json)：1 次、2,719 tokens（输入 1,085、输出 1,634）、模型 5.332 秒、墙钟 5.392 秒，金额未知；0 次重试。模型依据 `s4` 原话独立给出焦点 `stockOnHand=0`，没有候选实测值或完整重写场景。生产保持器越过旧 `mainFlow` 第 8 步后在第 9 步 `commands.registerArrival` 阻断，原因 `INTERFACE_INPUT_UNVERIFIED`，新可选字段 `receivedQuantity` 无旧合成输入；原旧调用实测 `GUARD`，旧断言为成功。不能断言该字段必然是拒绝的唯一原因，也未凭空填写。基线与候选副本哈希不变。[调用摘要](live-anchor-01-calls.jsonl)、[隔离实发脚本](live-anchor-01.mjs)。

当前定向测试 56/56，包含跨领域旧会话、接口恢复与拒绝、独立核验审计、领域守卫；H 的角色和命令保护 58/58。保留 [Q5 原协议测试](outcome-audit-recovery-q5-original.txt) 和 [旧场景测试](preservation-outcome-evidence-original.txt)，迁移后的测试明确拒绝重编场景。锚定历史不把候选新增列读回值复制为预期，下一版本仍回放旧断言；相关合成用例通过。两组测试均非采购完整浏览器验收。

## Q6 接续：本地入口和新发现

HEAD 为 `50e1bd268aafc73d7be2431ec47246a26f5fe177`；共享工作区有并行未提交修改，本次参与的关键文件和只读档案哈希见 [q6-continuation-hashes.txt](q6-continuation-hashes.txt)，不能把此前冻结版的实发结论冒充当前整仓冻结结论。没有读取或复制私有配置。本接续新增真实模型调用 **0 次**；上文 Q6 唯一一次真实局部核验为 2,719 tokens，金额未知。模型回复、合成回复、直接 Kernel 诊断和真实用户批准分别计数。

`kernel-trial.mjs` 的本地 `preserveRules` 入口先前直接抛出，不进入局部核验。现仅对 `OUTCOME_EVIDENCE_MISSING` 接入已有 `healPreservationRegression`：沿用非协调路径一轮的剩余预算、原 `preserveBusiness`、真实试跑和基线/取消检查。受控样例中，同一旧查询按原话补证后可产生预览；`unresolved` 继续阻断；取消后迟到的模拟模型结果不能安装。该正例是精简合成旧场景，不代表报销八轮或采购已通过。

新增反例发现，两行局部补验原来只需其中一行引用本轮来源，另一行可借无关旧来源通过。现逐项核对每条变更均引用本轮实际原话或实答；[新增测试](../../../../code/kernel/test/outcome-anchor-q6.test.mjs)先失败后通过。另一反例发现旧命令结果变化曾只按操作名和角色匹配，可用另一身份或另一输入的拒绝替代：现对命令也要求相同身份、输入及前置上下文；同上下文、来源支持的正例仍通过。这些检查不根据候选实际输出生成预期。

### 真实采购档案与直接迁移诊断

[当前代码归档回放](q6-purchase-after-command-scope.json)严格核对了先前真实核验的完整盲输入及指令哈希，随后回放同一份归档回复，没有重新调用模型或修改候选。`mainFlow` 第 8 步的焦点补验越过后，第 9 步仍为 `INTERFACE_INPUT_UNVERIFIED`：新版新建单无实收量被 `GUARD` 拒绝。先前独立通过的分批场景使用相同成功写入上下文和明确的合成 40、61、60，但其没有对无实收量调用提供独立拒绝断言；现在的生产保持器也没有受约束地把该多步证据衔接旧场景的能力。不能把其中任何数字当作用户对该旧调用的实答，也不能把本次直接诊断结果回填成独立模型预期。

新副本的[直接迁移诊断](q6-migration-current.json)使用真实 V1 合成库与同一归档候选：保留 4 行、清除 0 行；新单审批后库存 20，未提供实收量拒绝且数据库不变，收 6 后 26，超收 5 拒绝且不变，再收 4 后 30；旧已入账未到货 #2 无数量继续办理成功且库存仍 30，再次办理被拒且不变，另一物料仍 0，重开后仍 30。源库与候选哈希不变。隔离数据保留在 `tmp/goal-20261230/evolution-v4/q6-migration-current/`。这只是绕开 Studio 装配过程的**直接诊断**，没有放行生产保持门槛，不是 Studio 预览、采用或真人批准。

首次诊断脚本错误地调用了仅场景回放提供的 `stateDigest`，在审批之后中止；[失败回执](q6-migration-diagnostic.json)和原副本保留。随后在全新副本以只读 SQLite 全表摘要核对拒绝前后不变，得到上述结果。

### 当前未完成项

报销八轮及 `accounting/failures.md` #9 仍未过。最新原归档首个差异在 `over_limit_first_approval` 第 3 步：原话要求新提交的 201 元单自动通过，旧待审批查询预期包含该单，新版返回空列表；当前焦点协议只能改既有行内字段，不能表达有依据的行退出，也不能就此丢弃其后旧成功操作或旧拒绝。[定向失败](q6-accounting-after-command-scope.txt)。其中 `EXPECTATION_INVALID` 是原固定模拟回复队列尚未为新增焦点请求提供回复，队列中的 HTML 被当作该请求的回复；不是一次真实模型输出。需要在不放松同身份、存量、拒绝和行范围的前提下，为焦点行退出及受影响的后续调用提供独立来源依据和受约束的重放。

`role-preservation.test.mjs` 另有两项未过：角色拆分和用不同合成身份证明查询范围。[隔离对照](q6-role-before-command-scope.txt)仅撤回本次新增的命令上下文检查，仍为 9/11 且同两处失败，说明它们不由这次命令检查引入；该对照仍包含此前 Q6 已有的查询身份收紧，不能据此称为更早版本的基线。新角色/命令补验定向组另行计数，不能替代这两项失败。

原始采购和报销失败继续保留。尚未取得当前 Studio 真实装配链可试采购预览，未进行本轮 Chrome 中的预览、放弃、采用、历史与刷新验收；无可报告的新 Studio 项目地址或截图。直接 Kernel 成功不能替代这些未完成项。
