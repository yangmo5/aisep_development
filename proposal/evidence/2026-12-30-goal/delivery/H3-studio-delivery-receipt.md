# H3 Studio 交付回执

## U3 审阅边界补充

反例：先审阅一条暂定项，再从当前记录删除最后一项，用旧版本、契约哈希、审阅摘要和旧条目 ID 提交。修复前指定的隔离 HTTP 测试实际得到 200，而非预期的 409。原因是 `defaultsReviewAccepted` 对空条目直接返回成功，跳过了对已提交审批的校验。

修复后，当前没有暂定项且客户端完全省略审批字段时仍可首次生成；如果提交了审批，无论当前条目是否为空，都要核对明确确认、版本、契约哈希、审阅摘要及完整条目集合。明确提交 `null` 或不匹配的数据会拒绝。导出入口在生成和创建交付目录之前调用该校验，执行过程中仍会再次检查授权依据；旧摘要现在返回 `EXPORT_DEFAULT_REVIEW_REQUIRED`（HTTP 409），不创建导出目录。兼容旧客户端省略审批意味着服务端无法证明此类无摘要请求是否曾看过旧审阅；当前 Studio 即使无项也提交绑定摘要，可检测审阅后发生的变化。

定向结果：`node --test --test-concurrency=1 --test-reporter=spec code/studio-prototype/tests/confirmation-u3-h3-boundary.test.mjs code/kernel/test/studio-delivery-evidence.test.mjs` **12/12**；`confirmation-u3.browser.mjs` 的隔离 Chrome 用例 **1/1**，实际覆盖无项时的空摘要和本机生成应用。前者还验证无审批的首次生成、匹配空摘要、错误摘要或 ID、缺项和无效格式。浏览器与 HTTP 测试使用合成项目、模型桩及自动化确认，不代表真人批准；没有外部 Harness 调用。

回归记录补充：此前一次 H3 与 epoch5 组合为 **12/13**，其中预期真实断言失败的用例记录为 `blocked`；当次没有保留下足以定位原因的诊断。随后该用例单独重跑 **4/4**、原组合 **13/13**，本次 12 项组合中也通过。偶发原因尚未确认，不能据此宣称已修复；若再出现，应保留当次检查节点和失败证据再判断。

## 结果与范围

Studio 的 `method: export` 现在接通正式本机交付。确认当前版本和契约哈希后，服务端核对采用的业务来源、产物清单与交接包，使用临时副本中的仓库预置 HTTP 检查器运行一次，再检查授权依据是否改变，最后才执行交付节点。仓库原 `kernel-native` Harness 调用的是同一验收脚本；本机新路径不会再调该 Harness 重跑。`checks/native-acceptance.json`、原有兼容的 `checks/acceptance.json` 与 `handoff/harness-receipt.json` 可供交付库读取，前两者依据发布包哈希；普通验收记录是复用同一次检查结果，不是第二次测量。

候选包先在项目内独立临时目录构建和检查；通过关口并重新核对授权后，交付节点才将其移动到 `exports/`。检查失败、执行者失败或授权依据变化时，运行记录保留实际结果，临时候选清理，不出现在交付库或 Studio 正式应用管理入口。外部执行路径先记录包准备，等执行返回成功后才记录并执行交付；未满足条件的交付节点为 `blocked`。

可溯源预期的来源须与已采用版本相关的原话或实答及当前契约来源对照；明确的暂定项文字不能充当此来源。同一契约场景的原样复制只按同源检查报告，额外预期数为零，副本条数另列；副本的来源不可溯源时也不会因此被当成独立预期。没有业务场景时仍可做通用检查并导出，标为 `no_business_scenarios`；非重复预期的来源无法核实时阻塞本机自动检查，`extern` 不受本轮临时副本执行路径支持，也会阻塞。主动选择 `runAcceptance: false` 时记录 `not_checked`，不运行检查。`confirmed: false` 不创建导出目录。`passed` 表示执行的检查通过；独立性仍为 `unknown`，不表示预期与生成端未共享指导，也不等于用户批准或证明全部需求。

`aiDefaults` 没有随业务快照完整版本化：结合已采用轮次和外观记录恢复，失联时将可能项标为归属未知，规则变更或 `active: false` 不能自动视为已批准或已移除。出现待审项时普通 `confirmed: true` 不足以交付；明确复核须绑定版本、哈希、实际条目摘要及全部条目 ID。无暂定项无需新增交互。核验中途工作版、对话或暂定项变化会阻塞交付；已经真实通过的检查仍记录通过。此检查保守，可能要求复核已经无关的历史项，不能据此断言其当前生效。

外部 Harness 的事件按收到时写入运行记录，已有的派发、等待、结束和阻塞分别可见；无事件的旧结果仅保留事后摘要，不补造起止。被阻塞后继无 `startedAt`。任务产物摘要只包含安全的相对路径、字节数与哈希，原因不包含原始私有数据；本地依赖边界仍是声明，不是操作系统沙箱。本轮仅用注入 Harness 测试事件，未连接真实外部 Harness。

## 隔离 Studio 实测

`studio-delivery-evidence.test.mjs` 使用随机端口的真实 Studio HTTP 服务、隔离临时项目、合成审批和会报错的模型桩；未触发模型调用。合成业务要求“数量最多 10、另一人只看自己的记录”，预先写定四步：创建数量 4、创建 11 被不变量拒绝、另一身份读空、创建者读回数量 4。一次本机检查通过；运行中通过 HTTP 轮询看见 `acceptance.native` 处于 `running`，结束后有一次开始和一次结束事件。通过 Studio 的交付 HTTP 接口创建合成账号、启动、停止并重启正式应用；交付包首次为空正式库，匿名及试用账号被拒，正式身份 A 创建记录，B 读不到，重启后 A 仍读到记录、B 仍读空。Studio 和应用使用随机端口，测试排除了 4318 和 4761。

反例还覆盖：未授权无导出；无额外预期及规格原样复制只报告同源；无来源预期阻塞；检查关闭、真实断言失败、执行者缺失、`extern` 不支持分别报告；暂定项关闭、内容变化和过期确认不自动授权；检查运行时依据改变会阻塞后继。真实验收失败记录场景和步骤，未派发的 `deliver` 保持 `blocked`。注入执行者验证运行中派发和等待、失败后阻塞，另验证没有事件的摘要不会生成虚构节点。交接包准备失败也会阻塞检查和交付。

同源兼容反例：此前从导出规格移除复制的场景会使交付库按原工作版算出的 `releaseHash` 与实际包不一致。定向断言先因此失败；修复后保留原验收文件，交付库显示当前包匹配，已通过的检查仍绑定实际包哈希，原样副本计入 `sameSourceScenarios` 而不计入新增预期。预置检查器会在一次进程调用中分别遍历契约场景和复制的预期；这是既有检查器的两次场景遍历，不是两次验收进程或独立证据。本机交接说明改用中性的预期与同源计数，并标明来源和检查是否执行须看实际证据；交接清单的文件摘要也同步核对。旧包及外部 Harness 路径仍可能保留旧用词。

授权竞争反例：先前候选包在检查运行时已出现在交付库，即使之后暂定项发生变化、交付节点被阻塞，包也可能被列出。HTTP 断言先在“检查运行中应无交付包”处失败；修复后检查期间及阻塞后均不列出该包。测试使用合成的身份隔离质量条件，实际检查通过后再确定性观察 `STALE_BASE`、已通过的检查证据和被阻塞的交付节点，避免用时间阈值失败冒充授权竞争。

## 前端接入建议（合成示例）

H3 编写时前端尚未接入本次字段：交付库仍把旧计数字段显示为“独立场景”，导航只检查验收通过布尔值，不能区分无业务场景、同源与来源可追溯预期；界面也无法发送暂定项逐项确认。以下是当时的接入建议，U3 审阅路径的现状以本回执开头的补充和 U3 记录为准。新本机检查不再把来源可追溯但独立性未知的预期数量写入旧独立计数字段，因此旧界面会显示独立业务场景无记录，数量由新 `deliveryEvidence` 提供；旧包或手工重跑旧脚本仍可能使用旧字段。导航当时要求有通过记录，不能说它把缺少记录直接视为通过。建议在既有生成审阅中调用当前版本的只读预审，不新增重复确认：

```json
POST /api/projects/<project>/requirement-space/kernel
{"method":"export","session":"<session>","number":1,"hash":"<64位当前契约哈希>","reviewOnly":true}
```

响应示意（哈希和摘要为占位符）：

```json
{"deliveryReview":{"status":"review_required","version":1,"hash":"<hash>","digest":"<reviewDigest>","items":[{"id":"default-1","label":"暂定显示方式","summary":"先按此方式试用","ruleRefs":["queries.list"],"active":false,"applicability":"unknown"}]}}
```

用户明确选择审阅全部列出项后，在既有确认请求中附上 `defaultsApproval: {"confirmed":true,"version":1,"hash":"<hash>","reviewDigest":"<reviewDigest>","reviewedIds":["default-1"]}`；条目、版本或摘要变化需重新审阅。`active: false` 和 `applicability: unknown` 都不是“用户已同意”。接口仍要求原有 `confirmed: true`。模型桩、脚本回放和此示例均不是真人确认。

成功响应中的 `deliveryEvidence` 示意：

```json
{"acceptance":{"status":"passed","basis":"traceable_expectations","independence":"unknown","executor":"kernel-native","transport":"local-http","executions":1,"scenarioIds":["ownershipAndLimit"],"expectationScenarios":1,"expectationSteps":4,"releaseHash":"<releaseHash>","quality":{"source":"baseline-default","total":4,"measured":4,"passedCount":4,"failedCount":0,"unmeasuredCount":0}},"defaultsReview":{"status":"none","count":0},"tasks":[{"taskId":"deliver","status":"completed"}]}
```

前端按 `status` 区分 `not_checked`、`running`、`blocked`、`failed`、`passed`；按 `basis` 区分 `same_source`、`no_business_scenarios`、`traceable_expectations`、`unverified_expectations`，不能将来源可追溯直接显示为独立。`passed` 且 `no_business_scenarios` 仅表示通用检查通过，没有业务场景验收。质量计数不代表未测项达标。运行中和失败时读取现有 `GET /api/projects/<project>/requirement-space/conversation?orchestration=1` 的对应 run、`nodes`、`events`、`deliveryEvidence`；失败响应是 409，需用请求 ID 查运行记录。

同源复制的合成示例：`{"status":"passed","basis":"same_source","independence":"unknown","executions":1,"expectationScenarios":0,"sameSourceScenarios":1,"sameSourceSteps":1}`。这里的 `executions` 是验收进程次数，不是场景遍历次数。

```json
{"requestId":"example","status":"blocked","nodes":[{"taskId":"producer","status":"failed","startedAt":"2026-12-30T00:00:00.000Z","finishedAt":"2026-12-30T00:00:01.000Z","reason":{"code":"TASK_ARTIFACT_MISSING","outputs":["result.json"]}},{"taskId":"consumer","status":"blocked","reason":{"code":"TASK_DEPENDENCY_FAILED","dependencies":["producer"]}}],"events":[{"at":"2026-12-30T00:00:00.000Z","type":"task/dispatch","taskId":"producer"},{"at":"2026-12-30T00:00:01.000Z","type":"task/blocked","taskId":"consumer"}]}
```

以上时间、ID 和内容均为合成示意。真实节点时间来自事件或本机调度，未取得结束事件时状态可能为 `unknown`。旧检查器和历史记录字段仍叫 `independentScenarios`；它只是旧计数名称，应结合新 `deliveryEvidence` 解释。`checks/native-acceptance.json` 的 `expectationIndependence` 明确为 `unknown`；同源副本使用单独的中性计数字段。

## 定向回归与限制

H3 阶段定向组合 **79/79**：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/studio-delivery-evidence.test.mjs code/kernel/test/coord-delivery-native-acceptance.test.mjs code/kernel/test/coord-delivery-parallel.test.mjs code/kernel/test/coord-delivery.test.mjs code/kernel/test/harness-trust.test.mjs code/kernel/test/delivery-method-evidence.test.mjs code/kernel/test/stage4-handoff.test.mjs code/kernel/test/orchestration.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/overnight-epoch5.test.mjs
```

另有交付库“双包、启动与证据绑定”定向 **1/1**。G2 第 3 步停滞对应的 `orchestration.test.mjs` 在组合中 **6/6**。`git diff --check` 通过，另有其他开发者文件的 CRLF 提示。没有运行全量测试。早先一次竞争用例因默认质量时间阈值失败而未走到授权核对；现改用身份隔离质量条件，并要求真实检查通过后出现 `STALE_BASE`，不再把提前失败当成授权竞争通过。临时副本不构成 OS 沙箱，不证明被导入的候选代码可信；本轮只运行合成、无 `extern` 的本机项目。

H1 原反例与 H2 方法对照、固定的所有者删除五步实例及其限制见 [H1–H2 回执](H1-H2-delivery-receipt.md)。该历史回执中的“Studio 尚未接入”是当时状态，以本 H3 回执为准。迭代方法最小增量切片仍未实现；本轮未改前端、未调用外部 Harness、未发布、未修改用户项目或本机私有配置。此前自动审批拒绝删除的遗留隔离目录仍未触碰。
