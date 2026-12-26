# C 组协作记录接口

## A 组

`decide({route, method, reason, targets, preserve, source})` 已接受 `PARALLEL_CHECK`、`AFTER_CHECK`、`VIEW_REVISED`、`STYLE_FALLBACK`，现有 `VERIFY_AND_VIEW`、`VERIFY_THEN_VIEW`、`VIEW_REPLAN`、`STYLE_REPLAN` 等枚举按原值保留。

`source:'model'` 由 A 在执行确实采用已验证的模型决定时传入。由默认方法、能力限制、失败诊断或检查证据决定的路径使用 `source:'kernel'`。省略时 C 记录为 `kernel`，注入模型或真实模型由独立的 `run.mode` 区分。

`decide` 的可选 `verifiedRuleRefs` 为 `string[]`，只由 A 从本轮已独立核验的契约取 `section.id`，并与该次 `targets` 或 `preserve` 取交集。C 保留 `commands.create` 等已核实的引用，尚未核实的引用只公开 `commands` 等规则类型。每条决定保存当时的精度，重启读取使用同一份许可。固定相对产物名按白名单通过。

`generateTurn` 成功结果的 `runNodes` 形如 `{verify?, preserve?, render?}`。字段值是 `start` 返回且本轮结果实际采用的节点 ID。C 用 `preserve` 和 `render` 接上预览节点，首装依赖 `verify` 和 `render`。

`ask` 的第 5 个参数接收 `parallel`、`effort`、`parentId` 和可选的 `onCallId(id)`。C 在计量放行并登记真实模型节点后回调。A 在本地解析、验证并保存初稿产物后调用 `orchestration.acceptContract(callId)`，传本次实际采用回复的节点 ID。C 将该调用连到 `contract.json` 产物节点，再连到独立核验和以初稿为输入的并行制页。B 已给出前序的后续任务继续使用 B 的边。

## D 组

轮询 `GET /api/projects/:id/requirement-space/conversation?orchestration=1`，响应为 `{runs}`。`run.source` 是最近一次决定的来源。每条 `decision` 事件独立保存当时的 `source`、`route`、`method`、`reason`、`targets`、`preserve`，另保留 `message` 以兼容现有显示。回放可选截至所选时间的最后一条 `decision`。早期事件缺少 `source` 时保留未知。

失效记录形如 `{at,type:'node-superseded',nodeId,status:'superseded',code}`，对应节点有 `supersededAt`。原 `finishedAt`、`code` 和 `node-end.status` 保留。失效前的帧使用原结束事件状态，失效后显示 `superseded`。模型子调用仍保留其实际耗时、用量与调用结果。

契约产物用 `stage:'contract', executor:'kernel', artifact:'contract.json'` 表示。它的 `dependsOn` 指向实际采用的作者调用。独立核验与并行制页指向该产物，模型调用归属继续使用 `parentId`。D 可沿用现有的依赖绘制和回放时点。 [4388 回放](contract-graph-replay.txt)

[C 组记录实现](../../../../tmp/swarm-work/code/agent-v1/server/core/kernel-orchestration.mjs)
