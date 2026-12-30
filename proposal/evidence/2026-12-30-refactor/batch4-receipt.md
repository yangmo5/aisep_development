# 第 4 批回执：局部演进、非 1:1 角色保持与打断保护

- **日期**：2026-12-30
- **开发分支**：`refactor/aisep-20261230`
- **基线提交**：`b7a5cd16`（第 3 批完成基线）
- **本批提交建议**：`feat(evolution): preserve unaffected behavior and handle later instructions`

## 一、在基线复现的 5 个真实缺口

在改动产品代码前，先向 `evolution-scope.test.mjs`、`p2-change-scope.test.mjs` 与 `conversation-interrupt.test.mjs` 加入反例并在 `b7a5cd16` 基线运行，复现 5 项失败：

1. **历史留言板 L2 同构失败（`UNVERIFIED_ROLE` 无法复用旧作者删除证据）**：当旧版独立验证场景在「删除前查询」与「作者成功删除」之间包含一次被拒删除（未写库），且新版候选将 `eq(row._createdBy, actor.id)` 写作交换律等价形式 `eq(actor.id, row._createdBy)` 或严格收紧守卫时，`reusableRoleCommands` 返回 `[]`，导致后续补充验收引用旧原话时触发 `ROLE_EVIDENCE_UNGROUNDED`。
2. **非 1:1 职责拆分保持检查误报回归**：当旧角色 `member` 拆分为职责不同的多个新角色（如 `submitter` 负责创建、`approver` 负责终结），`kernel-preservation.mjs` 将整个历史场景强行映射到单个新角色重放，必然在另一职责步骤上遭遇 `ROLE` 拒绝并报 `BUSINESS_REGRESSION`。
3. **显式整页重设风格未解锁 `app:shell-theme`**：用户明确说「整页重设风格，换成深色简约主题」时，`computeImpactScope` 未透传 `cosmetic` 且 `deriveScopeEvidence` 仅在点选 `app` 时才置 `allowShellChange: true`，导致合法外壳风格变更无法与未授权业务修改区分。
4. **点选元素附带自然语言业务规则被误判为纯样式**：用户输入「把这个蓝色按钮改成只有作者才能删除」「把红色按钮改成仅本人可操作」时，`thinking-mode.mjs` 的 `RULE_CHANGE_CUE` 漏掉自然权限与阈值表达，导致 `isPickedStyleFastLane` / `isStyleLike` 为 `true`。
5. **同名模糊目标未请用户重选**：两个命令共用显示名「调整数量」且未点选时，`scope-evidence.mjs` 虽记录了 `ambiguousTargets`，但上游 `pipeline.mjs` 未消费该诊断，仍发起了 3 次模型调用盲猜。

## 二、本批核心改动

- **可复用角色命令与独立来源复核等价证明**（`code/kernel/gen/expectation-role-evidence.mjs`、`code/server/core/kernel-preservation.mjs`）：
  - 新增纯语法交换律规范化 `normalizeExpr`（仅规范 `eq`/`ne`/`neq`/`and`/`or` 的操作数顺序，绝不放宽语义），让 `withinScope`、`reusableRoleCommands` 与 `splitRoleInherited` 在守卫等价或严格收紧时仍可复用真实重放过的旧命令证据；放宽守卫（如 `guard = true`）或改变写入效果仍严格拒绝。
  - `hasCommandOutcome` 放开「同一观察者删除前查询」与「删除后查询」之间的只读/被拒步骤（遇到任意成功写命令立即截断），仍严格要求同一观察者、同一查询、删除前目标存在且删除后目标消失。
- **非 1:1 角色拆分保底与逐步骤映射**（`code/server/core/kernel-preservation.mjs`）：
  - 优先检验覆盖全部历史正例操作的完整后继角色（保持如 `member -> junior + lead` 的全覆盖校验）；
  - 当不存在单一全覆盖角色（如 `member -> submitter + approver` 职责拆分）时，逐步骤映射到有独立验证证据的授权后继角色并在真实 `after` Kernel 中完整重放所有断言与拒绝；缺失后继角色仍以 `ROLE_REMOVED` 失败关闭，后继实现回归仍以 `BUSINESS_REGRESSION` 拦截。
- **变更范围、整页风格重设与同名目标重选**（`code/kernel/gen/scope-evidence.mjs`、`code/kernel/gen/contract-helpers.mjs`、`code/kernel/dsl/stability-guard.mjs`、`code/kernel/gen/pipeline.mjs`、`code/kernel/gen/thinking-mode.mjs`）：
  - `computeImpactScope` 透传 `cosmetic`；`deriveScopeEvidence` 仅在明确提出整页/整体重设风格且未否定时置 `allowShellChange: true`，业务实体/命令/查询/不变量与无关视图保持冻结，夹带业务规则改动即触发 `BLOCKED_SCOPE_VIOLATION`；一般性的「调整布局」「布局再舒服些」仍保持 `UNKNOWN_SCOPE` 供人工审阅。
  - `ambiguousTargets` 保留可读标签并产出 `ambiguityDiagnostic`；`pipeline.mjs` 在未点选消歧时 0 次模型调用直接返回单题澄清卡请用户明确选择目标。
  - `thinking-mode.mjs` 扩充 `RULE_CHANGE_CUE` 覆盖自然语言权限/阈值/非空/分批/重叠约束，禁止把带点选的业务要求压成纯样式。

## 三、两个历史反例的新前后对照

### 对照 1：留言板 L1→L2 角色拆分与审核可见性（对应 `board-round3` 历史失败）
- **修复前**：交换律守卫 + 删除前存在被拒步骤导致 `reusableRoleCommands` 返回 0 项，独立补充验收因引用旧作者删除原话触发 `ROLE_EVIDENCE_UNGROUNDED`。
- **修复后**（`evolution-scope.test.mjs` 新增真实恢复 + SQLite 重开对照）：
  - `reusableRoleCommands` 命中旧版真实重放场景 `oldDeleteFlow`；
  - `healPreservationRegression` 通过独立补充场景与盲审来源复核恢复 `commands.deleteEntry` 的 `reviewer` 证据，**未改写契约**；
  - 真实 SQLite Kernel 复验 §6 `checkReview(studentB, pendingId, controlId)`：审批前 `studentB` 仅见对照 B、不见待审 A；`studentB` 越权审批返 `ROLE`；审核后 `studentB` 见 A 与 B；`studentB` 删除 A 返 `GUARD` 且数据不变；重启 SQLite 读回一致。

### 对照 2：采购 V1→V2 审批入账改分批实收（对应 `qa/receipt.md` 与 §6 数值验收）
- **真实 SQLite V1→V2 迁移与重开验证**（`evolution-scope.test.mjs`）：
  - V1 建料（Bolt-A 初始 10、Nut-B 初始 15）并审批旧单 #1（订购 10）使 Bolt-A 库存至 `20`；
  - `startTrial` + `previewChange(..., preserveRows: true)` 迁移采用 V2（旧单默认 `credited: true`）；
  - 保持检查通过（旧单断言保留、新单审批不入账由独立来源证据替换）；
  - V2 实测：新单 #2（订购 10）审批后 Bolt-A 仍 `20` → 实收 6 变 `26` → 超收 5 返 `GUARD` 仍 `26` → 再收 4 变 `30` → 对旧单 #1 登记收货返 `GUARD` 不重复入账 → 无关物料 Nut-B 全程 `15` → 关闭重开 SQLite 后数值与旧单拒绝全部保持。

## 四、验证记录（非浏览器与真实浏览器分列）

### 1. 非浏览器套件（模拟模型/隔离 SQLite/契约重放）
命令（于 `code/` 执行）：
```powershell
node --test kernel/test/evolution-scope.test.mjs kernel/test/p2-change-scope.test.mjs kernel/test/p-change-scope.test.mjs kernel/test/conversation-reference.test.mjs kernel/test/routing-effort.test.mjs kernel/test/conversation-interrupt.test.mjs kernel/test/role-preservation.test.mjs kernel/test/preservation-command-recovery-h5.test.mjs kernel/test/preservation-role-batch-h6.test.mjs kernel/test/preservation-role-recovery-v2.test.mjs kernel/test/preservation-evidence-recovery.test.mjs kernel/test/strategy-router.test.mjs kernel/test/thinking-mode-epoch2.test.mjs kernel/test/domain-guard.test.mjs
```
- **退出码**：`0`
- **结果**：**240 通过 / 0 失败 / 1 跳过**（耗时 14.7s）
- **跳过原因**：`p2-change-scope.test.mjs` 中外置可选 QA 归档测试 `the real QA archive keeps a different query frozen when one query is named` 因本机未设置 `AISEP_QA_ARCHIVE` 路径而按设计跳过。
- **领域无关守卫**：`domain-guard.test.mjs` **6/6 通过**。

### 2. 真实浏览器套件（Chromium + Playwright + 隔离 HTTP 服务，模拟模型响应）
命令（于 `code/` 执行）：
```powershell
node --test --test-concurrency=1 kernel/test/p2-change-scope.browser.mjs studio-prototype/tests/conversation-reference.browser.mjs studio-prototype/tests/selection-final.browser.mjs studio-prototype/tests/conversation-interrupt.browser.mjs
```
- **退出码**：`0`
- **结果**：**5 通过 / 0 失败 / 0 跳过**（耗时 34.9s）
  - `p2-change-scope.browser.mjs`：2/2（控制台布局实时结果 + 未核实点选样式预览后采用）
  - `conversation-interrupt.browser.mjs`：1/1（真实 HTTP 中断、保留下轮草稿、屏蔽迟到回复）
  - `conversation-reference.browser.mjs`：1/1（跨请求/跨身份/失败/切项目引用隔离）
  - `selection-final.browser.mjs`：1/1（自由页点选标题预览与过期引用拒绝）

### 3. 明确未测项
- 本批均使用隔离 SQLite 与确定性模拟模型响应，**未执行真实外网 DeepSeek 端到端多次重复调用**，不代表实时模型波动率结论；也未代替用户完成正式交付签收。

## 五、阶段复盘与下一步调整（按方案 §9）

- **用户仍办不成的事**：在开发者版中选定一条具体业务决定（例如「只允许改头像」）后，还不能把同一决定从**规格 → 原型 → 执行 → 交付**无缝贯通追查并在缺证据时诚实标示「未知 / 未完成」；同时正式导出的应用包独立空库启动、账号测试、拒绝重放与重启持久化链路尚未做最终全量复核。
- **下一步（第 5 批）**：聚焦开发者四视图贯通追踪、编排前置依赖门禁核查、正式导出包独立空库验收、无来源旧档与缺产物回执反向验证，以及全量非浏览器与浏览器回归。
