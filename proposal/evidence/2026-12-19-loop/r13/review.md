**结论**：3 处确定缺陷致用户见错结果（[development-task-runner.mjs](file:///E:/AISEP_New/code/agent-v1/server/engine2/development-task-runner.mjs) 称 R、[task-execution.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/task-execution.mjs) 称 E、[publication-runner.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/publication-runner.mjs) 称 P）。

**确定问题**
1. **发布迟到与认证分裂**（R:92-97/131, E:109-118, P:167-183）
- 迟到（用户切版/取消/改文件）：`publish` 已发新版，`commit` 后验 `changed()` 报 `STALE/CANCELLED` 抛错，跳过 `acceptPublished` 与落盘，线上已切版却未认证且报失败。
- 认证失败（内部）：先落 `passed`+`complete`，后 `acceptPublished`/`buildHash` 失败；发布未成，任务视图仍显 `passed`。

2. **重放覆写、重启失真与并发**（内部，E:27-53/109, R:66-144）
- 重放：`journal` 放行 `complete` 同轮，`save` 仅拦 `running`；重放无 `validate` 的发布或已结束检查会追加 `STALE/UNAUTHORIZED`，`readTaskExecutions` 取末条致已通过变失败。
- 重启：崩溃未置 `complete`，`journal` 判 `TASK_OUTCOME_UNKNOWN`，读取端未检 `complete` 仍显 `passed/running`。
- 并发：`active` 仅锁单任务且续循环，同轮并发派发兄弟节点并给下游写 `PREDECESSOR_BLOCKED`。

3. **跨计划误复用**（内部，R:34-48/87-114）
- `contextHash`/`same` 无 `planHash` 且未校 `previousPlan` 匹配 `prior`；下游失效仅在 `prior` 为 `passed` 时传播。P1→P2 改检查器而摘要不变，缺匹配 `previousPlan` 或上游无 `passed` 时误复用 P1（E 单轮隔离暂未中，跨轮调 R 即触发）。

**推测**
- E:44 `runs.find` 未绑 `activeRunId`，用户同输入重试且旧 run 在前会显旧收据。
- R:49-62 `maxMs` 未校（`NaN` 失效），默认 `maxDispatches=targets.size` 下重试挤占后续预算；E:88 仅取摘要，若 `candidateEvidence` 对失败项返摘要会误判通过。
