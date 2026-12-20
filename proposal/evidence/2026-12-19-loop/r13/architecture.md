**结论**：T10 接“已有组装→注册独立检查→发布复核”并开放回执，须先修复 [development-task-runner.mjs](file:///E:/AISEP_New/code/agent-v1/server/engine2/development-task-runner.mjs)(R)、[task-execution.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/task-execution.mjs)(E)、[publication-runner.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/publication-runner.mjs)(P) 的认证分裂、重放并发失真与缺计划指纹；内核固化通用 DAG 契约、外部按计划指纹注册节点，即可兼顾可靠与泛化。

**确定问题与反例**
1. **发布认证分裂**（R:92-97/131, E:109-118, P:167-183）：反例① `publish` 后用户改文件，`commit` 的 `changed()` 抛 `STALE` 跳过 `acceptPublished`，线上已切版却报失败；反例② 先落 `passed+complete` 后 `acceptPublished/buildHash` 失败，未发成回执却显 `passed`。
2. **重放/重启/并发**（E:27-53/109, R:66-144）：反例③ `complete` 同轮重放写 `STALE/UNAUTHORIZED`，`readTaskExecutions` 取末条把已过刷败；反例④ 崩溃未置 `complete`，读端仍显 `passed/running`；反例⑤ 单节点锁 `active` 续循环，并发给下游误写 `PREDECESSOR_BLOCKED`。
3. **跨计划误复用**（R:34-48/87-114）：`contextHash/same` 缺 `planHash` 且未校 `previousPlan`；反例⑥ `P1→P2` 换检查器而摘要不变，跨轮调 R 误用 `P1` 漏检。

**推测**：① `E:44` `runs.find` 未绑 `activeRunId`，同输入重试开发者或见旧回执；② `R:49-62` `maxMs` 遇 `NaN` 失效，且重试耗尽 `maxDispatches` 致发布饥饿；③ `E:88` 若失败项 `candidateEvidence` 仍返摘要会误判组装通过。

**最小恢复策略**
1. **单飞与封口**：加 Run 级互斥锁；`complete` 轮次重放幂等只读；读端将 `!complete` 判为未决。
2. **整批双指纹**：按 `batchKey=hash(组装摘要+planHash)` 整批签发。发布中断且 `batchKey` 未变时，复用已过整批回执、仅恢复发布复核，不拆单套件重跑；检查中断或 `batchKey` 变才整批重签。
3. **前检与幂等补认**：`publish` 前验 `changed()` 锁 `buildHash`；已发但认证中断记待复核态，恢复仅按 `buildHash` 幂等补 `acceptPublished`，认证成才落 `passed+complete`。终端用户只见已认证稳定版，回执仅开发者可见。

**可否证试验**：同组装跑 `P1` 整批检查（签发数 `N=1`）→ `publish` 后、`acceptPublished` 前中断并改文件，恢复后再重放 → 摘要不变换检查器 `P2` 再跑。**否证判据**（任一即否证）：① 中断显 `passed` 或恢复后已发未认；② 恢复/重放拆单套件、`N>1` 或回执变 `STALE`；③ 换 `P2` 后 `N≠2`；④ 终端用户见报错或半成品。

**保留与多余**
- **必须保留**：三节点外原入口（提问卡/原型）与双层视图隔离；整批签发与 DAG 前驱契约；`publish` 前 `changed()`、`buildHash+acceptPublished`；`journal` 的 `complete/TASK_OUTCOME_UNKNOWN`。
- **多余应删**：`publish` 后 `changed()` 抛错；`complete` 轮次重放执行与追加写；上游在跑续循环写 `PREDECESSOR_BLOCKED`；拆单套件重跑或终端用户恢复交互。
