# 旧操作输入收窄回执

日期：2026-12-30。工作区 `refactor/aisep-20261230`，本地提交 `8d914762`、`0d3ed5d4`、`00746e2e`。未推送，未调用真实模型，未修改原始项目、历史数据或导出。

旧场景命令有字段在新版中移除时，适配器保留其他输入和每一步，重放读写与拒绝，逐步核对全部实体行；仅允许新插入行中有依据的被替代字段不同。它会检查旧输入请求被拒且无写入、独立场景的真实执行与读回、身份重命名安全及其他入口。第二批支持直接取 `actor.id`，不构造身份姓名属性。

## 来源安全缺口及当前状态

首批只验证独立场景引用当前用户原话，未能证明该原话确实授权目标字段的决定权变化。隔离反例将唯一原话换为与字段无关的页面颜色要求，旧实现仍返回适配成功，因此不能依据首批通过声明通用安全或 V7 可用。

`00746e2e` 将可信的独立字段决定权复核设为必要条件，核对操作、角色、输入到目标字段和身份表达式、当前原话与引文；该提交本身尚未接线，默认拒绝。后续接线情况见下节。定向测试注入的复核是模拟，不是实际来源审查；回调及引文匹配本身不能证明自然语言含义。

## 验证

- 先写 `actor.id` 成功和拒绝反例，旧实现 2 项如预期失败，最小实现后通过；加入来源无关和生产默认拒绝反例，旧实现 2 项如预期失败，收紧后通过。
- 相关定向回归：36 项通过，覆盖本人和他人、旧行、其他输入与入口、读回、无写入、身份碰撞、不同操作／角色／字段／身份／来源不能借用复核，以及既有角色和试用保持。
- 命令：在 `code/` 运行 `node --test --test-concurrency=1 kernel/test/preservation-input-narrowing.test.mjs kernel/test/role-preservation.test.mjs kernel/test/preview-read-preservation.test.mjs kernel/test/trial-preservation.test.mjs kernel/test/preservation-actor-bijection-q7.test.mjs kernel/test/preservation-operation-bridge-q7.test.mjs`。
- `tmp/2026-12-30-preservation-input-2158/` 包含 V6 数据库副本、归档失败候选、独立场景和合成身份回放。初批影子实现报告 `held: 240`、`adaptedCalls: 16`；这是发现来源缺口前的隔离结果，不能作为安全或真实 V7 验收通过。
- 将 `00746e2e` 的保持模块取出到独立影子副本后，归档候选在 `profileAvatarFlow` 第 1 步以 `BUSINESS_REGRESSION` 拒绝，符合无可信复核时的当前预期。结果见本机 `tmp/2026-12-30-preservation-input-2158/result-00746e2e.json`。此数据非最终 V7 候选，不能说明最终真实浏览器演练结果。
- 上述旧批次没有完成独立来源复核的生产接线、真实身份姓名属性与无名账号回退的验证，也没有完成最终真实 V7 用户操作或用户批准。真实浏览器演练由 Huygens 独立进行。

## 独立复核接线与真实失败候选离线重放

代码提交 `9909780d`。只有旧字段确已移除、适配器的旧场景完整离线重放可行、当前独立验收已对齐时，才使用既有 `expectation` 调用一次短复核。复核看到原话、实答和公共输入、字段与身份来源的待核对映射，不看到候选的运行结果；它必须逐项引用当前原话或实答，不能引用问题或伪造引文。消费时核对操作、角色、字段、身份来源和来源，缓存仅限相同输入及候选，并与时间检查共享一次恢复预算。真实复核的请求和答复与版本证据一起保留；调用或证据不明确时仍拒绝。独立模型也可能误解原话，引用匹配不是语义正确的机械证明。

- 定向回归：64 项通过、0 失败，覆盖 Studio 协调和直接入口、时间与角色保持、全实体重放、他人／历史行、拒绝无写入、无关颜色原话、条件回退、错误引用和候选伪造复核。运行：`cd code` 后 `node --test --test-concurrency=1 kernel/test/preservation-input-narrowing.test.mjs kernel/test/time-evolution-integration.test.mjs kernel/test/time-evolution-preservation.test.mjs kernel/test/role-preservation.test.mjs kernel/test/trial-preservation.test.mjs kernel/test/domain-guard.test.mjs kernel/test/preview-read-preservation.test.mjs kernel/test/preservation-actor-bijection-q7.test.mjs kernel/test/preservation-operation-bridge-q7.test.mjs`。其中审核答复为合成模拟，本批未请求真实模型，也未运行全量测试。
- 最后一次真实 V7 失败候选、真实独立验收记录及哈希一致的 V6 数据库复制到本任务目录后离线重放：`comparison.aligned=false`，保留 `profileAvatarFlow` 第 1 步 `BUSINESS_REGRESSION`，独立复核调用为 0。结果见 `tmp/2026-12-30-input-authority-review-2240/real-v7-result.json`；原始浏览器记录见 `tmp/astra-integration/board-next/v7-retry-real-2219/status.md`。该真实候选把姓名无条件设为 `actor.id`，而原话要求身份已有姓名优先、缺失时才回退登录账号；不能自行假定身份编号就是账号。尚未证明真实 V7 正确或完成采用。
- 在模拟 Studio 协调和直接入口中，另核对预览快照实际保存复核逐字引文及对应来源，两项通过；没有进行真实模型来源审查。
- 下一步需先产生符合原话的候选，再由获授权者进行独立真实复验；模型复核效果、真实姓名属性与账号回退、旧资料保留及后续完整业务流程仍未测。先前 240 步通过只属于来源缺口修复之前的合成回放，不代表这一真实候选通过。
