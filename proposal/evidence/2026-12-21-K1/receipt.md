# K1 回执 · 2026-12-21

按[方案第 5 节](../../plans/2026-12-21-kernel-and-board-ladder.md)验收。`kernel/K0` 已于 `c844363` 合入 `main`，入口与故意放入“留言”的失败证据见 [K0 回执](../2026-12-21-K0/receipt.md)。K0 内核 1/1，全量 2,110 通过、0 失败、2 跳过，Chrome 单独补跑通过。`kernel/K1` 从该合并点起步，以下测试对应 `6deb06a` 的内核和测试代码。未改 `code/agent-v1/`，没有新增依赖。

## 结果

Windows 上使用 Node v24.15.0、npm 11.14.0，在 `code/` 执行。两个 npm 命令退出码均为 0。

| 命令 | 通过 | 失败 | 跳过 | 耗时 |
| --- | ---: | ---: | ---: | ---: |
| `npm run test:kernel` | 39 | 0 | 0 | 0.786 秒 |
| `npm test` | 2,149 | 0 | 1 | 193.258 秒 |

全量包含内核测试，不能相加。仅给全量测试进程设置 `NODE_PATH` 指向本机已有的 Playwright 依赖目录，Chrome 用例通过。Windows 拒绝创建测试用文件符号链接，既有 `rejects symlink artifacts even when their bytes have the expected hash` 跳过，未改系统权限。

`node --test kernel/test/fixtures.test.mjs` 定向 12/12。[六份手写契约](../../../code/kernel/test/fixtures/)经 [replay](../../../code/kernel/runtime/replay.mjs) 在独立内存库回放，时钟固定为 `2026-12-21T00:00:00.000Z`。期望与实测逐步分开比较，**83/83 步一致**，其中 13 步预期拒绝或输入无效。没有 `extern` 或 `gaps`。

| 场景 | 通过步骤 | 关键观察 |
| --- | ---: | --- |
| 留言板 L0 / L1 | 5/5、10/10 | 跨身份立即可见、空正文拒绝、本人删除、他人和班外拒绝。另测重开持久化与同文记录定位 |
| [L2](../../../code/kernel/test/fixtures/board/L2.json) | 20/20 | 构想 §2.2 六格和列表一致。只通过“图书馆见”后，“周五班会”仍在，“操场见”按编号仍不可读 |
| [L3](../../../code/kernel/test/fixtures/board/L3.json) | 16/16 | 构想 §2.3 老师新发立即可见，学生新发仍待审且作者可读。另用 L2 写入同一磁盘库，以 L3 重开，两条旧待审记录保持原状 |
| [报修工单](../../../code/kernel/test/fixtures/repair/contract.json) | 15/15 | 报修人与实际结单人仍可见。另一名维修员能看对照单，读不到已结单 |
| [活动报名](../../../code/kernel/test/fixtures/signup/contract.json) | 17/17 | 超额不改活动与明细。恰好满额成功，另一场仍有 6 个名额 |

[七类拒绝](../../../code/kernel/test/runtime.test.mjs)逐项断言状态、错误码与规则编号。角色 `ROLE`、目标不可见 `TARGET`、前置条件 `GUARD`、写入越界 `MODIFIES`、不变量 `INVARIANT`、后置断言 `ENSURES`、类型 `TYPE` 全部通过。独立只读连接按 `_id` 对两张表各两行的所有列计算 SHA-256，前后逐行一致。后续成功写入编号连续。另验证幂等重试、能力试执行回滚及仅复制 `runtime/` 后回放三个领域。

## 失败与未完成项

- 先写测试，模块与夹具缺失时失败。仅支持字面量时表达式 2 项失败，只有结构校验时未拦截失效来源，未装载初始状态时回放 2 项失败。补齐实现后通过。故意写错期望编号会报告差异。
- 覆盖反例时发现同时越界和超限先报 `TYPE`，且间接修改创建者一度成功。已分别按修改范围优先检查、审计系统字段修复，回归见 `0dab9ec`、`d71b67d`。
- 卡内无剩余失败或未完成项。以上为本机真实 SQLite 测试，身份、时钟和业务输入为测试构造。真实生成模型调用、归档模型重放、模拟模型调用、模型重试和模型 token 均为 0。没有真人确认。K2 沙箱、K3 HTTP 与页面、K4 从原话生成、K5 预览与采用、Studio 接入、正式交付及结构迁移未测。手写场景成绩不计入生成阶梯。
