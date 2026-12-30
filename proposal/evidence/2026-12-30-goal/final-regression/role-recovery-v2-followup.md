# preservation-role-recovery-v2 follow-up

日期：2026-12-30
范围：`code/kernel/test/preservation-role-recovery-v2.test.mjs:445` 的单个失败用例。仅做隔离复现和只读定位；本任务未修改生产代码、测试代码或用户项目。

## 结论

该失败来自测试期望与当前恢复协议的漂移，不是共享状态或生产逻辑的随机问题。目标测试当前断言 `result.healed === false`、调用数为 2；在当前实现和同一夹具下，实际结果是 `result.healed === true`，并且确实发生了两次 expectation 请求加一次独立的 `role-source-review` 请求。没有证据表明应把这条有效的独立角色复核强制改为失败闭合。

因此本轮不改生产逻辑，不放宽安全门，也不改用户项目。若要维护该测试，应由维护者先确认当前协议后重写测试名称和断言，使其区分“格式重试预算”和“角色复核请求预算”。

## 隔离复现

- 隔离副本：`tmp/goal-20261230/final-regression/role-recovery-v2-followup-01/workspace`
- 目标日志：`tmp/goal-20261230/final-regression/role-recovery-v2-followup-01/repro-target.log`
- 诊断脚本：`tmp/goal-20261230/final-regression/role-recovery-v2-followup-01/workspace/code/diagnose-role-recovery.mjs`
- 复现命令（在隔离副本的 `code` 目录执行）：

```text
node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern='expectation format retry' kernel/test/preservation-role-recovery-v2.test.mjs
```

结果稳定为：

```text
AssertionError: true !== false
```

诊断脚本记录的实际调用顺序为：

```text
expectation retry=0
expectation retry=1
expectation retry=0 kind=role-source-review
healed=true
```

隔离副本中没有并发执行该用例；复现时未读取或输出 `.env`，也未进行外部模型调用。

## 根因定位

1. `code/kernel/gen/expectation.mjs` 的 `generate()` 循环为 `retry < 2`：首个格式输出失败后允许一次格式纠正。首个 `{` 触发格式失败，第二次返回合法 supplemental 结果，属于当前格式恢复的正常成功路径。
2. `code/kernel/test/preservation-role-recovery-v2.test.mjs` 中的 `maxFixRounds: 1` 是 preservation peer fix 的轮次预算，不是所有模型请求的总预算，也不等同于“格式重试后禁止继续做独立角色复核”。
3. `code/kernel/gen/plan-and-revise.mjs` 的角色恢复使用独立 `send` 计数，并为角色复核保留最多 4 次请求。格式重试成功后，代码仍会执行 `role-source-review`，再通过 `orchestration.preserve()` 验证；该独立来源复核成功后返回 `healed: true` 是预期行为。
4. 这次复现中不存在“第三次格式请求”：第三次调用的输入类型是 `kind=role-source-review`，用途是审查角色来源，不是重新尝试解析 expectation 格式。

## 安全与影响判断

把当前结果硬改成 `healed: false` 会阻断已经完成格式纠正且通过独立角色来源复核的恢复路径，不能证明更安全，反而会丢失有效的独立证据。当前实现仍保留格式最多一次重试和角色复核自身的请求上限，未发现需要收紧或放宽安全门的生产缺陷。

## 验证边界

- 已完成：隔离副本单用例稳定复现；实际请求顺序记录；对 `expectation.mjs` 和 `plan-and-revise.mjs` 的预算与分支进行只读核对。
- 未做：未修改测试断言；未运行全量测试；未进行真实 DeepSeek 或浏览器验证，因为该问题可由本地合成夹具和生产控制流直接判定。
- 当前根工作区可能存在其他并行变更；本任务未触碰这些变更。

后续如维护者确认旧测试仍要覆盖“总请求不超过两次”的旧协议，应单独决定是否恢复该协议并同步实现与测试；本回执不把过时断言当作生产缺陷修复。

## 后续修复与复验（2026-12-30）

负责人确认原诊断后，本轮做了最小生产修复。角色保持恢复现在使用一个统一的 `roleReviewRequestBudget = 2`，计数器位于所有恢复分支共用的 `send` 包装层；每次底层 `askVerifier(...)` 尝试都会先消耗一个请求槽位。`expectation.mjs` 的 `generate()` 首次格式请求和一次格式重试因此分别计数。第二次实际请求用尽预算后，下一次来源复核在进入底层 ask 前抛出 `ROLE_REVIEW_BUDGET_EXHAUSTED`，恢复保持失败闭合，不会发出第三次请求。

改动文件：

- `code/kernel/gen/plan-and-revise.mjs`：统一角色恢复的底层 ask 预算和计数；没有改变业务契约、角色权限或用户项目数据。
- `code/kernel/test/preservation-role-recovery-v2.test.mjs`：保留原失败门槛，并增加断言，确认两次格式请求均为 supplemental 请求且没有 `role-source-review` 第三请求。

复验命令和结果：

```text
cd E:\AISEP_New\code
node --test --test-concurrency=1 --test-reporter=spec kernel/test/preservation-role-recovery-v2.test.mjs
```

- preservation-role-recovery-v2：22/22 通过，0 跳过。
- 原反例现在为 `healed === false`，底层 calls 为 2，诊断为 `ROLE_REVIEW_BUDGET_EXHAUSTED`。
- 正常路径仍保留“一次补验 + 一次来源复核”的两请求成功路径。

相邻定向回归：

```text
node --test --test-concurrency=1 --test-reporter=spec kernel/test/expectation.test.mjs kernel/test/expectation-compact.test.mjs kernel/test/expectation-protocol.test.mjs kernel/test/expectation-access.test.mjs kernel/test/expectation-action-mapping.test.mjs kernel/test/expectation-audit-boundary-q5.test.mjs kernel/test/preservation-evidence-recovery.test.mjs kernel/test/preservation-command-recovery-h5.test.mjs kernel/test/preservation-role-batch-h6.test.mjs kernel/test/role-preservation.test.mjs kernel/test/role-migration-review-h7.test.mjs kernel/test/role-projection-h8.test.mjs kernel/test/role-review-focus-h8.test.mjs
```

结果：220/220 通过，0 跳过。覆盖格式重试、补验与来源复核计量、角色证据、保持恢复、批量复核、迁移、投影和聚焦复核。`node --check kernel/gen/plan-and-revise.mjs` 及 `git diff --check` 通过。

本轮未跑全量 `npm test`，未调用真实模型或浏览器，未读取或输出 `.env`，未提交、推送或修改用户业务规则。工作区中的其他并行变更未清理或覆盖。
