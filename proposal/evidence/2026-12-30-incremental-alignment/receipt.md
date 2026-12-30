# 单实体验收分歧的局部修订 · 离线回执

2026-12-30。本切片从本地 `90cac835` 的行为出发，使用合成需求、隔离目录、受控响应、真实契约校验器和内存回放。没有真实模型调用、Studio 真人操作或用户批准；这里的数值不是实际模型耗时或 token。

## 结果和边界

- 独立验收已给出具体命令或查询、步骤和来源时，单实体可以走已有定向补丁；没有精确反例的单实体仍走原完整修订路径。原多实体、非协调、thin 与 `BUSINESS_REGRESSION` 路径保留。
- 修订请求中的 `previous.contract` 是当前候选。补丁由现有校验器以该候选为基版执行，原轮中其他改动不会被旧基版覆盖；后续轮次以最近一次候选为基版。补丁锚点错误时保留候选、失败路径和实际值重试；仍失败时返回诊断并记录 `alignment-failure.json`。
- 原有独立验收与已通过场景仍由既有验证器回放。新增反例证明：若修补新边界时放宽另一人的读取范围，独立回放会拒绝该候选。预约时长案例与数量案例分别演练同一机制；不是浏览器或设备预约完整验收。
- 未修改 `expectation.mjs`。其 `existingPlan` 对来源与公开接口绑定、回放失败时如何保留原始场景的三个离线红灯已交同伴协调，**本切片未修复，也不能假设全链路已安全复用**。角色复核接线、旧场景保持、真实 DeepSeek、全量 `npm test`、浏览器和独立应用均未在本切片验证。修订失败诊断是否被上游界面展示尚未验证。

## 定向验证

在仓库根目录执行：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/incremental-alignment-sprint.test.mjs code/kernel/test/gen-batch1.test.mjs code/kernel/test/gen-modes.test.mjs code/kernel/test/guidance-module-a.test.mjs code/kernel/test/expectation.test.mjs code/kernel/test/domain-guard.test.mjs
node proposal/evidence/2026-12-30-incremental-alignment/compare.mjs
```

测试 **66/66 通过，0 跳过**。新测试覆盖单实体候选修复、错误 `from` 的诊断及重试、两轮连续修复、保持原补丁的其他改动、已通过隐私场景回归、预约时长边界。原有档案兼容和独立验收相关回归包含在 66 项中。

## 可复现的模拟成本

`compare.mjs` 从 Git 对象 `90cac835` 加载修改前的修订函数，与当前函数使用同一份候选和独立分歧；模拟的旧回复为完整契约，新回复为三处补丁。两者都经过真实候选校验器和自测回放。只统计修订函数的单次契约请求，字节数为 UTF-8 的 JSON 提示与数据，不包括网络封装。

| 指标 | 修改前 | 修改后 |
| --- | ---: | ---: |
| 契约请求数 | 1 | 1 |
| 请求字节 | 34,777 | 3,208 |
| 模拟响应字节 | 1,570 | 268 |

本例请求与响应分别减少约 90.8% 和 82.9%；响应由脚本构造，不能推断模型实际输出长度、重试次数、token 或用户等待时间。扩大样本、真实模型调用及整轮端到端耗时需后续独立计量。
