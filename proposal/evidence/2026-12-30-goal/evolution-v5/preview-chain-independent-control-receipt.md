# preview-chain 独立固定桩补验回执

日期：2026-12-30

## 范围

本次只补 `code/kernel/test/preview-chain.test.mjs` 的固定模型桩验收回复。没有真实模型调用、没有外部 Harness、没有读取或写入 `.env` 和私有配置。测试数据库继续由 `tempFile()` 在本机 `mkdtemp` 隔离目录创建；没有覆盖 R7 的固定诊断目录。

工作区基线提交为 `50e1bd268aafc73d7be2431ec47246a26f5fe177`。本轮读取哈希：

- `preview-chain.test.mjs`：`B4838C232FCD31FBF4DBBBBF5AAF8ECFDD489B95D75CEF88E2E37280935B7387`
- `kernel-preservation.mjs`：`8AAA6A9315BA6A5C1527C77C67E59F9E1616A5035144646A8ADE3676FEC105BF`
- `kernel-trial.mjs`：`BDCCE37BA6E6A06FE597164B6E2C4F5AD0E5A5CF9C04403E3D02BF30C8571835`

后两项包含工作区其他并行改动；本轮没有修改它们的生产逻辑。

## 独立验收回复

`proof(settings)` 仍保留为候选自测，但不再单独作为本轮正例的独立证据。固定桩另外追加两组手写控制，均不调用 `cases(settings)`：

1. `archived_over_limit_first_approval`：固定使用 `c1/m1/m2`、`培训`、`201`、`负责人报销`、`100`，完整保留历史七步，包括负责人提交的 `ROLE` 拒绝、待审批查询、审批、审批后查询、空待办和第二负责人重复审批拒绝。
2. `archived_own_and_pending_visibility`：固定使用历史 `c1/c2/m1`、`同事一/同事二`、`50/300`，保留两笔提交、两位同事查询和负责人待办查询；阈值变化时只改变这条相同记录的状态，公开读取时只改变同一调用的可见行。

既有候选自测单独返回时仍拦截：缺少历史控制会在 `over_limit_first_approval` 第 3 步得到 `OUTCOME_EVIDENCE_MISSING`，不产生预览。把历史控制的 `201` 改为金额等价但不同的 `202` 记录也没有被通配接受，仍被阻断。

## 验证

- `node --check code/kernel/test/preview-chain.test.mjs`：通过。
- `git diff --check -- code/kernel/test/preview-chain.test.mjs`：通过。
- `node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/preview-chain.test.mjs`：17 项通过，1 项保留失败反例。
- HTTP 专项 `HTTP keeps an unverified change as a durable delivery block until exact retry or explicit withdrawal`：通过。精确重试采用两个可追溯独立控制，`basis=traceable_expectations`，`expectationScenarios=2`，无不可追溯变更场景；拒绝、重启恢复、迟到请求、显式放弃和采用后的状态均通过。
- 其它定向用例：缺证据拦截、金额近似错配、独立补验成功、停止后的迟到回复不安装，均通过。

## 保留的首个真实差异

完整八轮在公开读取轮次停在同一旧档控制的第 4 步：

- 场景：`archived_over_limit_first_approval`
- 操作：`m1` 对 `claimId:1` 的 `approveClaim`
- 独立旧断言：`denied/TARGET`
- 候选实际重放：`denied/GUARD`
- 诊断：`BUSINESS_REGRESSION / OUTCOME_EVIDENCE_MISSING`
- 恢复：`COMPARABLE_CONTROL_UNAVAILABLE`

公开读取只改变 `myClaims` 的可见范围，不能从原话推出审批拒绝码随查询权限变化。该阻断因此保留，不能把候选自测里的 `GUARD` 复制为验收答案，也不能报告八轮已完整成功。

模拟固定桩不代表真实模型已经完成独立验收；本轮真实模型调用数为 0。
