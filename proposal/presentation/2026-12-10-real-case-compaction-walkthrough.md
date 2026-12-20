# AISEP 真实递进案例演示手册：Agent 动态演进与上下文压缩前后逐字对照

> 真实数据来源：官方 `deepseek-flash` 实机运行落盘项目（无任何模拟或手写轨迹）  
> 可直接用主目录启动脚本在 AISEP Studio 浏览器中打开并实时交互回放。

---

## 一、如何在 AISEP Studio 中现场打开真实案例（汇报操作指引）

### 方式 A：直接打开已跑好的主线递进案例（`r2 → r3` + 跨域反馈）
在 PowerShell 或终端执行：
```powershell
E:\AISEP_New\start-aisep.bat -DataDir data/studio-v20-main-r4-pinned-4405
```
打开浏览器后，在左侧项目栏选中 **`ERP-Transfer-Progressive`**，即可按时间顺序演示三轮递进演进：
1. **第 1 轮（简单种子 → `r2`）**：展开 `Agent activity` → `Open orchestration view` → 展示 **Tier 1 简单任务、0 次业务委派** 的极简路径，并可切到 `Prototype` 看 `r2` 版本。
2. **第 2 轮（审批 + 双仓过账 + 幂等反馈 → `r3`）**：展开 `turn.0a7538db…` 的 `Open orchestration view`：
   - 展示 **Tier 2 动态升至 Tier 3 · 4 层树 · 8 次委派 · 峰值并行 4** 的动态裂变；
   - 点击工具栏新增的 **`Jump to compaction (1)`** 一键跳到第 12 步，右侧检查器直接呈现 **「压缩前原文（Before）→ 压缩后摘要与锚点（After）」**；
   - 再点击 **`Jump to restore (1)`** 一键跳到按 ID 恢复步，展示精确原文无损恢复；
   - 切回画布 `Prototype`，展示已采用的 `r3` 与 19 项实测通过的审批/过账/防重复过账操作。
3. **第 3 轮（跨域采购 + 隔离 + 财务三单对账反馈）**：打开 `Open orchestration view` → 切换 `Grouped view + Fit`，展示 **Tier 3 · 28–35 次业务委派 · 峰值并行 4** 的大规模跨域协同与 11.05px 清晰投屏效果。

### 方式 B：打开 16k/24k 上下文高压演示案例（压缩幅度最直观：`-64.5%`）
```powershell
E:\AISEP_New\start-aisep.bat -DataDir data/studio-v20-pressure-empty-final -Port 4319
```
选中项目后打开重反馈回合的 `Open orchestration view`，点击 **`Jump to compaction (1)`** 与 **`Jump to restore (1)`**，可现场展示活跃笔记从 **3,220 字符压到 1,142 字符（-64.5%）**、总上下文从 **5,340 降到 3,011 字符** 的完整曲线与前后原文对照。

---

## 二、真实案例一：Agent 拓扑如何随递进需求动态变化

| 递进轮次 | 业务输入复杂度 | 服务端判定档位 | 实际拉起的 Agent 结构 | 关键结果 |
| --- | --- | --- | --- | --- |
| **Round 1 · 种子需求** | 2 句话：登记库存 + 调拨提交校验（单域、低复杂度） | **Tier 1**（直做） | `L0 AISEP` → `L1 Requirements` 直接完成（**0 次业务委派**，峰值并行 1） | 正式源码 **225.9 秒** 装版 `r2`，原型 50/60/40 边界全通 |
| **Round 2 · 增量反馈一** | 叠加主管角色、≥100/＜100 审批阈值、两仓原子过账、防重复过账、审计与队列查询 | **Tier 2 → 动态升至 Tier 3** | **4 层业务树**（L0 → L1 → L2 业务域 → L3 专员），**8 次委派，峰值并行 4，拒单 0** | **308.9 秒**通过形式校验与低档 32k 审阅，`Apply changes` 升级 **`r3`**，实机验证 19 项操作 |
| **Round 3 · 跨域反馈二** | 跨采购收货、质检隔离库存、财务三单匹配、差异冻结/解冻、财务禁改库存权限隔离 | **Tier 3**（多层跨域树） | 裂变出 **28–35 次业务委派**，覆盖采购/库存/财务多域，**峰值并行 4，拒单 0** | 通过形式校验，独立审阅覆盖全部 51 条义务并精准定位语义差异 |

---

## 三、真实案例二：上下文到底是怎么压缩的？（压缩前原内容 → 压缩后内容逐字对照）

### 样本 A：主线 `r2 → r3` 成功装版回合（`turn.0a7538db-eaa2-4bbf-9277-c336db2e3b9a` · 第 12 步）
- **触发方式**：模型自主触发（`trigger: model`）
- **体积变化**：活跃笔记原文 `1,220 chars` 归档压缩为 `676 chars` 摘要（配合锚点结构化索引，完整上下文 `3,573 → 3,428 chars`），后续需要完整字段细节时又真实触发了 1 次 **`restore_context(["note-1"])`** 按 ID 无损恢复。

#### 【压缩前 · Before】被归档的原始结构化计划笔记（`note-1` · 原始 JSON 计划明细，节选）
```json
structural_plan: {
  "plan": {
    "components": [
      {
        "id": "evolution.change-f8c5199070c2de4c431f87b5.chg.field.transfer.rows",
        "kind": "field",
        "objectId": "field.transfer.rows",
        "parentId": "entity.transferRequest",
        "intent": "Update the transfer row schema to keep sourceWarehouse, destinationWarehouse, sku, and requestedQuantity, replace the pending boolean with a nonempty text status field, and add nullable approvalActorId, approvalRationale, postingActorId, and postingRationale text fields.",
        "provenance": {
          "origin": "ai-decided",
          "basisType": "engineering-choice",
          "rationale": "Approval, posting, duplicate-posting prevention, and pending-queue filtering need a single stored status and recorded actor-rationale values..."
        }
      },
      "...（其余 8 个组件的完整 JSON 定义、provenance 与依赖字段）..."
    ]
  }
}
```

#### 【压缩后 · After】模型生成的精炼摘要（`note-2` · 676 chars）+ 三类结构化锚点（`anchors`）
- **Summary（压缩后摘要正文）**：
  > `structural_plan evolution.change-f8c5199070c2de4c431f87b5 governs the draft: field.transfer.rows keeps warehouse/sku/quantity fields, replaces the pending boolean with a nonempty text status, and adds nullable approval/posting actor+rationale fields (clauses 1,2,4,5,7,10); action.transfer.submit creates status "pending" at >=100 SKU units else "approved" (guard and insufficient-stock error kept); pending query filters on status; approve/post actions record actor+rationale with duplicate-posting prevention; scenario.warehouse.transfer.success and role.warehouseSupervisor cover the flow and permissions. Dependencies: actions and pending query depend on the status field.`
- **Anchors · `conclusions`（锚定的核心业务结论）**：
  1. `Status text field replaces the pending boolean; approve/post actions and pending query depend on it.`
  2. `submit: requestedQuantity >=100 SKU units => status pending, <100 => approved; valid-submission guard and insufficient-stock error retained.`
- **Anchors · `retainedIds`（强制锁定、绝不丢失的 9 个原生对象 ID）**：
  - `evolution.change-f8c5199070c2de4c431f87b5.chg.field.transfer.rows`
  - `evolution.change-f8c5199070c2de4c431f87b5.chg.action.transfer.submit`
  - `field.transfer.rows` · `action.transfer.submit` · `query.transfer.pending`
  - `evolution.change-f8c5199070c2de4c431f87b5.action.transfer.approve`
  - `evolution.change-f8c5199070c2de4c431f87b5.action.transfer.post`
  - `scenario.warehouse.transfer.success`
  - `evolution.change-f8c5199070c2de4c431f87b5.role.warehouseSupervisor`
- **Anchors · `openIssues`（未决/需回溯提醒）**：
  - `note-1 native text was truncated in view; approve/post/scenario/role intents known only from anchors.`（正是因为记录了这条提醒，模型随后在需要完整组件定义时精准调用 `restore_context(["note-1"])` 恢复了原件！）

---

### 样本 B：16k/24k 高压跨域回合（`turn.5e587c77-d869-4f74-8967-861e7afea498` · 第 14 步）
- **触发方式**：模型自主触发（`trigger: model`）
- **体积变化**：活跃笔记 **`3,220 → 1,142 chars`（净降 64.5%）**，完整上下文 **`5,340 → 3,011 chars`（净降 43.6%）**，并在后续步骤按 ID **精确恢复 43 项组件与 8 个目标**。

#### 【压缩前 · Before】冗长的跨域 JSON 实体与组件计划（`note-1`）
```json
structural_plan: {
  "plan": {
    "components": [
      {
        "id": "evolution.change-5b6cecc6b16c4a32623f32d3.entity.warehouseInventory",
        "kind": "entity",
        "objectId": "evolution.change-5b6cecc6b16c4a32623f32d3.entity.warehouseInventory",
        "intent": "Declare warehouse inventory records holding real-time available and quarantined stock by warehouse and SKU.",
        "provenance": { "origin": "ai-decided", "basisType": "engineering-choice", "rationale": "The source requires real-time available and quarantined stock and transfer posting against available stock.", "clauseIndexes": [1, 2] },
        "expectedObjectHash": null
      },
      {
        "id": "evolution.change-5b6cecc6b16c4a32623f32d3.entity.purchaseOrder",
        "kind": "entity",
        "...（共 6 个实体、43 项组件与 8 个目标的完整冗长 JSON）..."
      }
    ]
  }
}
```

#### 【压缩后 · After】高密度架构摘要（`note-2` · 556 chars）+ 结构化锚点
- **Summary（压缩后摘要正文）**：
  > `Structural plan: 6 entities — warehouseInventory (available/quarantined stock per warehouse+SKU), purchaseOrder, goodsReceipt, invoice, payable, varianceTicket. Dependencies: transfer approve/post with pendingStatus + pending query move available stock; invoice.match ties PO+goodsReceipt+invoice; payable reviewUnfreeze/pay derived from invoice; frozenPayablesBySupplier. Also registerStock, purchaseOrder.create, goodsReceipt.register/putAway, invoice.register, scenarios transfer.insufficient/success. All expectedObjectHash null; provenance ai-decided.`
- **Anchors · `conclusions`**：
  - `transfer.post decrements available warehouseInventory; invoice.match links PO+goodsReceipt+invoice`
- **Anchors · `retainedIds`（6 个核心实体 ID 完整锁定）**：
  - `entity.warehouseInventory` · `entity.purchaseOrder` · `entity.goodsReceipt` · `entity.invoice` · `entity.payable` · `entity.varianceTicket`
- **Anchors · `openIssues`**：
  - `all 6 entities expectedObjectHash null (unresolved)`

---

## 四、一句话讲清楚“压缩的价值”（汇报金句）
> **不是粗暴截断丢历史，而是把“上千字符的冗长 JSON 过程稿”折叠成“几百字符的高密度业务结论 + 不可丢失的原生 ID 锚点 + 未决风险清单”，同时把原始正文按 SHA-256 存入无损归档库；需要精确核对或修复时，模型自己按 ID 一键 `restore_context` 逐字取回原件——既防止单会话上下文爆炸，又保证企业级需求语义零失真。**
