# R8 用量归集补充回执

时间：2026-12-30 08:07（UTC+08）。本回执新增独立目录 [r8-0759](r8-0759/)，不覆盖 R6 的 [receipt.md](receipt.md) 或各组原始回执。

`collect-r8.mjs 0759` 和 `verify-r8.mjs 0759` 均已运行并通过。严格下限为 **121 次可核实真实计量调用、1,635,678 tokens**；28 次重试标记包含在调用数内，4 次截断，1 次 token 未知的 400/MODEL_ERROR。另保留 74 条模拟记录、1 条非调用事件和 68 条去重排除副本。

新增分组的原始账本为：

- Q6：`tmp/goal-20261230/evolution-v4/live-anchor-01/usage.jsonl`，1 次、2,719 tokens。
- Q7：`tmp/goal-20261230/evolution-v5/live-operation-01/usage.jsonl`、`live-operation-02/usage.jsonl`、`live-pending-01/usage.jsonl`，3 次、4,380 个已知 tokens；第一份为 token 未知的 400/MODEL_ERROR。
- H7：`tmp/goal-20261230/role-recovery-v3/replay-3757e214-890a-4f93-a9a3-dea40d262665/usage.jsonl`、`replay-59746bd8-0e00-4c07-89e9-aced117e36c1/usage.jsonl`、`replay-02b8ac2e-7421-4fd5-b9e3-4be01b1e61af/usage.jsonl`，3 次、73,797 tokens。
- H8：`tmp/goal-20261230/role-recovery-v4/live-review/usage.jsonl` 与 `projection-review/usage.jsonl`，2 次、6,458 tokens。

发现审计扫描 744 个合成目标树账本，核实 468 条 dated historical exact copies 和 30 条完整账本继承副本；这些记录没有进入新增总量。开发者会话、归档重放、模拟、旧档拷贝、未知价格和未能自动证明身份的调用均未补值。R4 旧标题调用仍单列为真实但 token 未知。

计量盲区保持不变：账本记录的是逻辑模型调用，不等同于供应商账单或所有 HTTP 出站尝试；旧调用缺少共同运行标识的部分仍不能跨源消重；token、缓存、费用和标题未记录值保持未知。

可复跑入口：

```text
node proposal/evidence/2026-12-30-goal/accounting/collect-r8.mjs 0759
node proposal/evidence/2026-12-30-goal/accounting/verify-r8.mjs 0759
node proposal/evidence/2026-12-30-goal/accounting/discover-r8.mjs 0759
node proposal/evidence/2026-12-30-goal/accounting/audit-discovery-r8.mjs 0759
```
