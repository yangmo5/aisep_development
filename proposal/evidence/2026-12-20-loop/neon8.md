**结论**：旧场景本身未被改写，但现实现会**捏造/洗白业务**、把**无足够证据**炸成冲突报错，且存在**主键硬编码漏补**，不宜直接接入 `buildDirectReleaseScenarios`。

1. **按反布尔写自动补例，易捏造业务并掩盖模型漏规则**
   `flagOf`/`prefix` 仅看待审模型的相反布尔字面量，并采信模型 `allowedRoles` 造出 `allowed + before`；经 `buildDirectReleaseScenarios` 后会挂上全部 `sourceRefs`/`acceptanceIds`，缺少“未确认补例”结构化标记。
   - **反例**：同列 `approved` 的 `approve(true)` 与 `reject(false)` 会被误补成“批准后驳回恢复再批准”；若需求本要“仅管理员解锁”或“解锁记日志”，模型漏写规则错给 `manager` 纯布尔翻转，补例反而替缺陷模型背书并通过回放，绕过原缺例提示。
   - **建议**：补例仅作显式标记的待核对草稿、不混挂原 `sourceRefs`；角色或可逆语义缺来源证据时，保留原“未能起草”提示。

2. **未试跑 `inverse`/`redo` 且 `findIndex`+`break` 截断，合法约束会炸毁起草**
   代码不检 `back.guard`、前缀 `run.expectations`，也不试跑补例就直接 `break`。
   - **反例**：模型合法限制 `unlock` 仅限 `status='draft'` 或本人班次；轨迹1锁已派班次、轨迹2锁草稿，代码仍选轨迹1，进 `buildDirectReleaseScenarios` 被 `requireMatchingReplay` 抛 `DIRECT_RELEASE_EXPECTATION_CONFLICT` 中断——既漏试轨迹2，无解时也破坏了“未能起草”原提示。
   - **建议**：先隔离回放整条候选补例，不通过则继续试后续步骤与下一轨迹，全无解返回 `[]`。

3. **主键硬编码 `row.id`，与 `planLinkedRecords` 脱节**
   `linked-records.mjs` 支持任意业务键 `expr.fieldId`，`prefix` 却写死 `row.id===id`。
   - **反例**：业务主键为 `shiftId`/`code` 时 `row.id===id` 恒为空而静默漏补。
   - **建议**：改读 `query.projection.fields[table.key].fieldId`，并校验 `update.value.else` 保持原行。
