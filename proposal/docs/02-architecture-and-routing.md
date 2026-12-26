# 02 · AISEP 内核契约、自主智能路由与动态编排架构

关联文档：[总纲 v10](../2026-12-26-aisep-proposal-v10.md) · [01 产品与交互规范](01-product-ux.md) · [03 递进案例与验收](03-cases-and-acceptance.md) · [研究论文](../../paper/AISEP.pdf) · [内核约束](../../code/kernel/AGENTS.md)

---

## 1. 整体架构：一个业务内核，两个出口，两条耦合闭环

AISEP 抛弃“手写 40 个行业特判起草器 + 两套割裂代码”的旧路，收敛为**薄内核 + 受控扩展 + 自由界面 + 同构导出**：

```mermaid
flowchart LR
    U["用户自然语言 / 选中记录引用"] --> R["自主协调与策略路由 (assessTurnStrategy)"]
    R -->|"高歧义"| G["自动 Grill-Me 澄清闸门 (0-4 题)"]
    R -->|"高结构/存量影响"| P["自动 Plan 方案确认闸门"]
    R -->|"直达/单跳/动态DAG"| K["可执行业务内核 rdl-k/1 (code/kernel/runtime/)"]
    EX["受控扩展 extern (worker_threads 沙箱)"] -->|"写集合/守卫/不变量核验"| K
    K --> API["统一无头能力协议 /api/caps · /api/q/:id · /api/cmd/:id"]
    UI["模型自由生成桌面界面 ui/index.html"] --> API
    API --> PR["闭环 A：Studio 交互原型试错"]
    API --> APP["闭环 B：确认后导出独立应用与存量升级"]
    V["独立盲测预期 + 回归守卫 (Boost)"] -->|"反例触发中途改图 peer-fix"| K
```

**双闭环流程（绝非固定 5 步线性瀑布）**：
- **闭环 A（需求理解 × 可执行 RDL × 原型试错，论文 Module A）**：原话自由理解 → 按需检索适用实践复核 → 仅在有业务后果的真分歧时追问 → 编译为 `rdl-k/1` 契约与可试原型 → 用户操作、切身份、选记录、预览、放弃/采用形成业务版本。
- **闭环 B（动态工程交付与存量升级，论文 Module B + C）**：确认当前业务版后进入导出审阅 → 导出零依赖独立 Node 24 + SQLite 应用（空库启动、不含试用数据、自带账号工具与验收套件）；存量升级时执行停服、备份、副本预演（核对账号、行数、引用、序列、原场景与约束）后再切换，失败保留原库。

---

## 2. 可执行业务内核 `rdl-k/1`（`code/kernel/runtime/`）

- **契约结构**：`version, roles, entities, commands, queries, invariants, scenarios, gaps, sources`。每个规则与场景携带稳定 `id` 及指向用户原话/实答的 `sources`。
- **类型与安全表达式**：字段支持 `text / integer / boolean / enum / time / actor / ref(entity)` 与系统字段 `_id / _rev / _createdAt / _createdBy`；JSON AST 表达式先类型检查再求值，无循环、无 IO。
- **单事务执行门禁**：输入校验 → 角色检查 → 目标存在且对该身份可见 → `guard` → `effects` 或 `extern` → 实际写入 ⊆ `modifies` → `ensures` 与全部 `invariants` → 提交；任一步拒绝即回滚，业务表逐行哈希零变化。
- **无裸读可见性**：详情读取即对授权查询附加 `_id` 条件，列表与详情遵守同一权限与可见性过滤。
- **受控扩展 `extern`**：运行在隔离 `worker_threads` + `node:vm`（限资源、1 秒超时、无 `fs/net`），结果仍须全部通过内核门禁；内核和 `extern` 都做不到的需求如实写入 `gaps[]` 并保留原话，严禁静默删条件换通过。
- **可逆 AI 默认项（`aiDefaults`）**：常识性护栏（如空输入拦截、合理长度上限）与用户原话分开记录，支持用户单点 `revoke-default` 停用，停用前照常跑回归检查防止破坏用户已确认约束。

---

## 3. 自主智能路由与变体动态编译工作流

对齐论文 §3.5–§3.8（`Task Decomposer` → `Dependency Resolver` 6 类依赖边 → `Capability Router` → `Workflow Compiler`），**由协调者根据项目真实状态指纹自主决策，严禁要求用户手选模式或画固定 5 阶段模板**。

### 3.1 真实项目状态指纹（`assessTurnStrategy`）
协调者在 `code/kernel/gen/thinking-mode.mjs` + `pipeline.mjs` 与 `code/agent-v1/server/core/kernel-trial.mjs` 联合读取：`isInitial`、是否有既有契约、试用库/正式库真实存量记录计数（`historyScope`，未知与零严格区分）、角色数、实体/命令数、选中元素引用、是否纯问答/纯外观、是否存在未明存量处置或高歧义、是否有前序反例失败、是否已批准方案。

### 3.2 自主策略与变体执行形态

| 真实项目局面 | 自主激活策略 | 动态编译工作流形态（`compiledWorkflow.shape`） |
| --- | --- | --- |
| 纯问答 / 查当前规则 | 无 | **`direct`（1 节点直达）**：复用全部契约与界面，零重写、零升版 |
| 已有页面的局部样式/排版修改 | 无 | **`single-hop`（2 节点单跳复用）**：界面修订 → 视觉核验，复用契约与规则检查 |
| 首轮宽泛缺边界，或存量改规则未明追溯/仅新单策略 | **自动 `grill-me`** | **`clarify-gate`（澄清阻塞）**：仅提 1–4 个有业务后果的问题卡，暂停建表等回答 |
| 高结构影响半径 / 多模块首建 / 涉及存量数据升级（且未批准过方案） | **自动 `plan`** | **`plan-gate`（方案确认闸门）**：暂停输出模块改动与保留清单，待用户确认/补充后再执行 |
| 多角色权限隔离、状态流转升级、存量迁移，或自检抓出反例 | **自动 `boost`** | **`dynamic-dag`（动态并行 DAG）**：并行契约起草 + 独立盲测预期 + 回归守卫；抓出反例或升档时**运行中动态插入修复节点（`replanInserted: true`, `edgeType: 'replan'`）**，只重算受影响下游 |

### 3.3 开发者工作流可视化约束
- `kernel-orchestration.mjs` 产出的 `compiledWorkflow` **只包含当轮真实执行或等待的节点**；未重跑的既有产物收纳为 `reusedArtifacts` 条，绝不凑数渲染灰色跳过阶段。
- 所有依赖边标注真实类型（`artifact` 产物 / `gate` 确认闸门 / `ambiguity` 澄清阻塞 / `replan` 运行中改图 / `dependency` 前置依赖），只有真实时间重叠才标注并行。

---

## 4. 首轮理解、知识边界与独立核验

- **两步理解分离**：第一步仅送用户原话，让模型自由构想完整业务流程与关键分歧；第二步按需检索适用最佳实践复核，区分**领域常识、工程检查、决策依据、界面实践**四种身份，未选设想绝不变成隐性需求。
- **独立盲测预期（K9）**：独立校验只看用户原话、实答与契约公开接口（不看实现 `guard/where/effects`），针对正例、拒绝后无写入、跨身份同一记录前后可见性、未受影响对照记录执行核对；防止作者和校验器一起理解错。
- **精简后的代码布局（2026-12-25 瘦身实况）**：
  - `code/kernel/{runtime,gen,export,client,ladder,test}/`：核心业务内核、自主生成管线、零依赖导出器、沙箱客户端与 1,045+ 单元测试。
  - `code/agent-v1/`（已由 1,609 文件瘦身至 **46 文件 / 0.64 MB**）：679 行精炼 Kernel HTTP 服务（`server/index.mjs`）、原子项目存储（支持归档与释放 SQLite 后彻底删除）、`kernel-*` 试用/编排/视觉模型服务、最佳实践知识检索与共享词汇工具。
  - `code/studio-prototype/`：React + Vite 桌面工作台前端与离线单文件构建。
  - `code/software_engineering_templates/`：供最佳实践检索与知识库视图读取的模板素材。
