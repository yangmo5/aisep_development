# H1–H2 正式交付回执

## H1：真实断点与修复

原反例：注入执行者对生产者返回 `completed`，却没有写声明产物或验收证据；旧流程仍启动消费者并可能报告通过。当前 `harness-trust.test.mjs` 在隔离目录重放：生产者分别记录运行成功、`TASK_ARTIFACT_MISSING` 和验收缺失，消费者阻塞。空产物、未更新的旧文件、旧检查回执、无独立检查者、生产者失败或缺少执行能力均有拒绝用例；证据变更会使后续关口失效。任务执行状态、验收状态、产物/检查摘要、等待和阻塞原因分开保存。

编排使用依赖与显式执行边界，限制并行度；写写/读写冲突、依赖和无可信边界时等待。正式本机交付入口测试中，真实导出完成后两项注入只读检查通过同步屏障实际重叠，冲突及未声明边界的检查串行。边界只是调用方声明，**不是操作系统沙箱**；检查执行者和逐项验收器为模拟注入。

## H2：方法与本机核验

同一含明确来源、角色、操作和可观察结果的规格，V 模型增加 `TASK-REQ-V-ACCEPTANCE` / `verification_design.json`，相关实现和 QA 等待 `verification_design_accepted`；无关存储任务不加此依赖。产物和逐项验收通过后才产生关口，设计不是实际验收。方法对照及交接消费正例使用注入执行者/检查者；缺设计时下游阻塞。没有明确场景时，V 模型和迭代方法的可执行任务如实相同。当前尚未实现迭代方法的真实最小增量切片。

`runDelivery({ ..., nativeAcceptance: { scenarioIds: [...] } })` 提供另一条生产代码核验链：先校验固定来源的导出包，在本机临时副本运行仓库预置 HTTP 检查，并写入 `checks/native-acceptance.json` 及摘要。测试从单独写定的“仅创建者可删除”要求出发，实际完成创建、他人删除被拒、读回不变、本人删除、读回为空五步；放宽保护的候选在第 2 步失败并阻塞交付。选择的预期须有来源和已通过记录；规格自述的原样复制（包括未选中但会被检查器运行的场景）及 `extern` 均拒绝。报告区分选中和实际运行的全部预期，`expectationIndependence` 仍为 `unknown`：相同生成指导或语义重复无法仅靠摘要排除，也不构成用户批准。

明确提供已安装来源时，还须核对来源版本与数据库、在隔离副本预演迁移并核验来源摘要不变；仅规格版本号增加不会推断有存量。真实及注入工作流均拒绝执行被替换的验收入口；入口摘要检查不能证明其导入的候选代码可信，也不是沙箱。本轮未调用外部 Harness、模型或对外发布，未触碰用户项目。

## 回归与接入

- 下列定向回归在本机预期范围补强之前 **59/59**；随后单独重跑更新后的 `coord-delivery-native-acceptance.test.mjs`，**9/9**。`domain-guard.test.mjs` 当前 **6/6**，此前并行快照曾在 `contract-helpers.mjs:407` 失败，本轮未改该文件。测试使用的临时目录在测试结束后清理；回执路径是每次运行时的产物，不是这里保存的样本。

  ```powershell
  node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/delivery-method-evidence.test.mjs code/kernel/test/coord-delivery-native-acceptance.test.mjs code/kernel/test/harness-trust.test.mjs code/kernel/test/orchestration.test.mjs code/kernel/test/coord-delivery.test.mjs code/kernel/test/coord-delivery-parallel.test.mjs code/kernel/test/stage4-handoff.test.mjs code/kernel/test/overnight-epoch5.test.mjs
  ```
- G2 日志 `proposal/evidence/2026-12-30-goal/intake/npm-test-2.log:1327` 的第 3 步停滞，原因是旧测试模拟器没有登记新设计任务产生的关口；更新模拟器后 `orchestration.test.mjs` **6/6**。这是编排模拟回归，不代表所有 G2 快照失败均已解决。本轮按要求未再跑全量。
- Studio 的 `code/server/core/kernel-trial.mjs` 当前默认调用没有传 `nativeAcceptance`。后续由服务端依据当前版本、可追溯的业务要求和预期选择场景并显式传入；启用后须 `await runDelivery(...)`，展示 `executionEvidence.tasks`、`nativeAcceptance`、摘要与回执路径，不能把同一份自述复制为独立预期。还需扩充 `beginKernelRun` 的阶段、产物和错误码映射。
- Harness 侧后续应将 `onEvent` 派发/等待/结束事件和 `taskExecutions` 的真实起止、阻塞原因接入开发者视图。当前服务端在执行后重建节点并把 blocked 映射为 failed，不可当作实时记录。真实通用 DAG 逐项执行与独立检查能力缺失时仍会阻塞；此轮未修改 server。

H1 遗留隔离目录 `C:/Users/MoreYoung/AppData/Local/Temp/aisep-local-delivery-zNhCFP` 仍存在；此前自动审批以 `blocked by policy` 拒绝删除，本轮未绕过或重试。
