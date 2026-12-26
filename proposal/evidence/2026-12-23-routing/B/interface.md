# B 组接口

## A 组

`runPlan({ tasks, orchestration })` 从 `code/kernel/gen/coordinator.mjs` 导入。已支持原约定的闭包任务。保留同一个 `orchestration` 对象，在核验反例到达后复用受影响节点的逻辑 ID 并重提受影响的任务。协调器将旧节点和依赖它们的旧结果标为 `superseded`。独立节点保留实际 ID。在新任务依赖中继续使用逻辑 ID，记录到图里的边会指向实际 ID。若修订采用了新的逻辑 ID，可以用 `invalidate: ['旧逻辑ID']` 丢弃旧节点及其后继。

`run(results, { id, signal })` 的 `results` 是任务声明的直接依赖及由读写关系推导出的依赖的 settled 映射。第二参数的 `id` 是本次真实派发的节点 ID，可用于模型子调用的 `parentId`。任务不能交出有效产物时应拒绝，后继自动阻断。节点成功产出的独立反例可由 A 按现有修订入口消费。

独立任务可以使用同一记录器分次提交并同时等待。必须在全部任务结束前消费核验时，可单独等待核验的 `runPlan`，让另一独立调用继续运行。替换已运行任务的写入范围时，调度器会发出取消信号，并等待旧任务退出该范围后再启动冲突的工作。

## C 组

`runDelivery({ current, directory, orchestration, build })` 保持同步，零参数调用 `build`，返回同一份 `exportApplication` 回执。继续由现有 Studio 操作校验确认、会话和工作版。没有已授权的安装证据时仍打包和对账，方法 `contract`，理由 `DELIVERY_TARGET_UNKNOWN`。请将 `DELIVERY_TARGET_UNKNOWN` 收入记录的理由白名单。

协调器通过 `end(actualId, { status:'superseded', code:'PLAN_SUPERSEDED' })` 使已结束节点失效。请允许该状态转换，保留原 `startedAt`、`finishedAt`、失败和用量记录，另追加带实际 ID 的失效事件。尚未派发但依赖失败的节点以 `start({status:'pending'})` 登记，随后以 `blocked` 和 `PLAN_DEPENDENCY_FAILED` 结束。没有执行耗时。

当前四参数调用不需要额外安装来源。隔离试验可以传 `installation: {kind:'empty', directory}` 或 `installation: {kind:'installed', directory, releaseHash, mapping?}`。`directory` 由测试调用者指定为唯一的隔离安装副本。空目录须经核实。已安装分支校验源发布清单、相邻版本和库存在，用新包副本调用真实 CLI 预演。可公开的固定标识为 `DELIVERY_CHECK_NEW_INSTALL`、`DELIVERY_MIGRATION_REQUIRED` 和 `checks/migration-preview.json`。未接入安装来源的 Studio 包仍保持原启动行为。

可信调用方可传 `checks: [{id, run(manifest, directory)}]` 扩展同步包核验。返回 `true` 表示检查通过。每个检查实际读取已对账的包，失败会阻断交付节点，其他独立检查仍执行。

2026-12-23 17:55（北京时间）联调记录。模型子节点用量用例原期待 `AFTER_CHECK`，实际记录 `VERIFY_THEN_VIEW`。A/C 已对齐。原失败和一次测试临时库清理顺序错误均保留。 [理由字段](integration-first.tap) · [清理顺序](integration-cleanup.tap)

18:04 联调记录。Studio 初装和预览的图边已通过。回放用例的 `commands.create` 需要 A 从已校验契约提供 `verifiedRuleRefs`，由 C 按规则标识白名单发布。C 对模拟的敏感前缀标识使用规则类别。此项已在 29 项联合用例中复验。 [中间回归](integration-rule-scope.tap) · [通过回执](integration.tap)
