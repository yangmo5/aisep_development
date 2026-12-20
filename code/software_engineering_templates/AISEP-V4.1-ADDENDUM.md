# AISEP 模板库 v4.1 Addendum：Role / Presentation 与 v5 语义口径（2026-11-21）

- 性质：**增量说明（addendum）**，不是第 60 个模板，**不重写**本目录 59 个 `*_template.md`，也不改动 `registry.json` / `catalog.json` 的 59 模板 + 3 文档资产注册与 sourceHash。
- 适用对象：维护模板库的人、把模板条款注入 norm-baseline 的人、以及引用模板做需求/汇报的人。
- 触发：模板更新审计 task-20 的 TA-16（`docs/requirements-compilation/template-update-audit-2026-11-21.md`、`experiments/studio-2026-11-21/template-audit.json`）。审计结论：59 个模板是 norm-baseline 的默认规范来源，其 Required Inputs/Expected Fields 仍是 v2 能力口径（roles/permission 泛化），**没有错误断言**，属能力滞后；v4.1 Role/Presentation 与 v5 修正尚未进默认条款。
- 读取规则：本文件**未注册进 registry**，因此不会被 `createTemplateStore` / `generateTemplateCatalog` 当作模板消费，也**不应**被 norm-baseline 注入为默认规范条款；正式条款必须走 §5 的维护—发布—采用流程。加本文件不改变 59 个模板的任何字节与 hash。

## 1. 本 addendum 解决什么

v4.1 之后，需求空间已有可选 Role/Presentation 绑定能力，v5 又要求不再把 AISEP 自造政策当成 Odoo 事实。模板库作为默认规范来源，应在下次维护时补可选条款并加口径限定；**本次不改 59 个模板正文**，只把“该加什么、怎么加、不许怎么写”写成可执行指引，避免各模板各自发明一套。

本文件只覆盖：

1. 未来维护时可加入模板的**可选条款措辞**（Role/access binding、Presentation binding）；
2. **v5 语义限制**（不得把 AISEP 自造政策写成默认业务规范/ Odoo 行为）；
3. **验证分级与措辞禁令**（V0–V4、baseline 外层完整性、recordRules 未执行）；
4. 维护/发布/采用流程与验收。

不覆盖：改 registry 结构、新增模板、改 pack/clause/fixture、改 norm-baseline 测试（这些属于后续模板维护任务）。

## 2. 建议的可选条款（下次维护时增量加入，不是现在改）

对以下模板，建议在各自合适小节（如 Required Inputs / Expected Fields / 约束或质量条款）增加**可选**小节；措辞要点如下（可整段复用，需按模板语境裁剪，不得改变原模板已有条款含义）：

- `requirement_engineering_template.md`、`domain_modeling_template.md`、`enterprise_workflow_app_template.md`、`inventory_management_template.md`（审计点名的 4 个）：

  ```text
  Role / access binding (optional, Odoo-backed requirements only):
  - Odoo group xmlid(s) per role (1..4; one group binds at most one AISEP role)
  - user type: internal (default) / portal / public
  - record scope: all / own(fieldId) / partner(fieldId) — business predicate only, never raw Odoo domain
  - access matrix is derived from commands/queries; delete is not derived and fails closed

  Presentation binding (optional):
  - menu / action / view / report xmlid references only (primary views; reports must have a Print binding)
  - fixed pinned binding manifest; no live Odoo lookup; missing manifest fails closed
  ```

  并加一条限定：`这些绑定是 V0/V1/V2 的声明/编译/投影；recordRules 在任何执行级别都未执行，V4 未在 v4.1 重跑。`

- `test_plan_template.md`、`runnable_acceptance_template.md`、`traceability_template.md`：若引用 Role/Presentation，验收应写清验证等级（V0/V1/V2 可写，V3/V4 只能写“未执行/引用旧项目”），并为“记录范围未执行”单列残余风险。

- 其余 52 个过程模板：本轮**不需要**加 Odoo 绑定条款；如未来涉及 Odoo 落地约束，复用上述两段措辞，不要在通用过程模板中硬塞 Odoo 模型名。

## 3. v5 语义口径（写入任何新条款时必须遵守）

不要把 AISEP 自造政策写成默认业务规范或 Odoo 行为；以下为 v5 已修正的事实（证据：`experiments/studio-2026-11-21/v5-experiment-report.md`、`docs/requirements-compilation/p3-odoo-benchmark.md`）：

| 主题 | 现行口径 |
|---|---|
| 订单终态 | Odoo sale.order 无 done 终态（draft/sent/sale/cancel）；不要写“订单完成/done”动作；完成度用 delivery.state=done + invoice_status 表达 |
| 缺货预留 | confirmGoods 只预留可用部分；缺货终态预留 60 / 可用 -44 / 预测 -39（与 Odoo S00022 一致），不再用 over-reservation 旧值 |
| 负库存 | 不是业务不变量：负库存取决于 Odoo 部署配置；用 `policyFact negative-stock-policy=deployment-config` 声明，不要写“库存必须非负” |
| 开票状态 | billing.invoice 后 order.invoiceStatus=invoiced（Odoo L2-1）；负金额贷项不再被自造 guard 拒绝（AISEP 侧证据，Odoo 负金额开票未探针，不计 oracle-verified） |

## 4. 验证分级与措辞禁令（模板条款、汇报、证据说明统一口径）

| 级别 | 含义 | v4.1 状态 |
|---|---|---|
| V0 | schema / install-draft 校验 | PASS |
| V1 | 固定 manifest 静态一致性 | PASS |
| V2 | 编译空间/候选/投影 | PASS（roles/access/presentation.odoo 可读） |
| V3 | AISEP 确定性模拟器（allowedRoles/查询） | 5 场景 28 步 27 allowed + 1 预期 denied；**recordRules NOT EXECUTED**，own/partner 任何级别未执行 |
| V4 | 真实 Odoo（登录/菜单/视图/ACL/报表） | **v4.1 未在自身项目重跑**，仅引用 task-9 v4 项目 |

禁令（写进模板条款/验收/汇报时）：

- 不得写“Odoo ACL 已执行 / Odoo 已验证 / recordRules 已执行”——AISEP 模拟器 role-refusals 不等于 Odoo ACL；
- 不得把 `baseline.package.verified=true` 读作 V3/V4/Odoo 验证：它**只是外层完整性**（package schema/pins/specHash 自洽）；
- 不得把 benchmark 的 11/29 子集判定写成 P3 全量通过率：**18 条未评估 = 未知**（match 5 / partial-match 4 / oracle-pending 2 / mismatch 0 仅对这 11 条成立）；
- 多公司、delete 授权、真实并发/持久化仍为未实现/out-of-scope，模板条款不得假定其可用。

证据：`experiments/studio-2026-11-21/v4-baseline-report.md` §3/§4.2、`v5-experiment-report.md` §7、`docs/requirements-compilation/p3-odoo-benchmark.md` §2、`docs/requirements-compilation/v4-role-presentation-oracle.md` §10。

## 5. 维护流程（正式采用，不在本次执行）

1. 按 `docs/requirements-compilation/template-maintenance-2026-11-19.md` 的工作副本流程修改模板：先改工作副本 → 评审 → 发布 release（pack/clause/span/fixture）→ 正式采用；
2. 采用后更新 `registry.json` 对应模板 sourceHash/release 记录，并确认 `sourceChanged=false`、既有模板测试通过；
3. norm-baseline（`docs/requirements-compilation/norm-baseline-2026-11-19.md`）的映射/测试同步更新，新增条款不得与 §3/§4 冲突；
4. 本 addendum 本身**不注册**；如未来认为这些条款应默认生效，应通过上述流程进 registry / norm-baseline，而不是把本文件当模板读取。

## 6. 验收与边界

- 验收（本次 addendum）：本目录 59 个 `*_template.md` 与 `registry.json`/`catalog.json` 字节不变；`node --test agent-v1/tests/dsl-template-registry.test.mjs` 仍通过（59 templates / 3 documentation assets / 30 releases 不变）；本文件不被 registry/catalog 收录。
- 边界：本文件是**维护指引**，不是规范条款、不是模板、不是验证报告；不得引用为“模板已采纳 v4.1”。
- 历史：2026-11-19 已采纳的 inventory 批次/幂等条款继续有效（模板可维护性的先例）；本次不重复其内容。
