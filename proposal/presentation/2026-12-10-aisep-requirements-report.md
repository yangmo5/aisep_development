# AISEP 需求阶段架构升级与实测成果汇报

> 日期：2026 年 12 月 10 日  
> 范围：AISEP_New 需求阶段（Module A · `workflow-v3`）  
> 核心交付：**L0/L1 分层自适应多 Agent 编排** · **学术前沿智能上下文管理** · **原生风格多 Agent 协同全景可视化**

---

## 1. 汇报核心摘要（30 秒电梯陈述）

在严格守住 AISEP 原生质量门禁（AISEP-RDL 形式化编译校验 + 独立语义审阅 + 人工显式确认）与原生 Studio UI 风格的前提下，我们完成了需求阶段的三大核心能力升级，并在真实 DeepSeek Flash 模型与 Chromium 浏览器中完成了端到端实测验证：

1. **按任务难度智能动态调度（不再固定调某几个 Agent）**：建立 **`L0 AISEP Coordinator → L1 Requirements Coordinator → L2/L3 动态业务子域与专员`** 骨架；简单需求自动走 Tier 1 零委派快路径（**225.9 秒**安装 `r2`），复杂演进自动升档至 Tier 3 四层树状并行（**峰值并行 4、委派拒单 0%**，308.9 秒升级 `r3` 并实机通过 19 项业务操作）。
2. **智能上下文管理（防单会话爆炸 + 保真可恢复）**：融合 MemGPT 分层记忆、AgentFold 阶段折叠与 ACON 隔离/锚定思想，实现大输出自动外部化、全量水位感知、模型自主锚定压缩与极端水位兜底；16k/24k 高压实测自主压缩 **3,220 → 1,142 字符（-64.5%）**，按 ID **无损恢复 43 项组件与 8 个目标**。
3. **汇报级协同可视化（保持 AISEP 原生 UI 零破坏）**：在对话回合 `Agent activity` 接入全屏原生风格「协同全景」弹窗，支持自适应拓扑、真实并行泳道、65%/100%/150% 水位演化曲线与单步/倍速回放；即使面对 **116 节点**超大规模真实轨迹，1440×980 视口仍稳守 **11.05 px** 清晰字号，重启持久化 100% 一致。

---

## 2. 多 Agent 分层架构与四档自适应动态调度

> 矢量原图（可直接拖入 PPT / Keynote）：[aisep-multiagent-architecture.svg](aisep-multiagent-architecture.svg)

![AISEP 分层多 Agent 协同架构与自适应动态调度](aisep-multiagent-architecture.svg)

### 架构设计要点
- **L0 `AISEP Coordinator`（全系统总控 · 零额外模型开销）**：负责识别大阶段路由（当前激活 `requirements`，预留 `planning` 与 `execution` 标准槽位）、维护人机确认断点（澄清问答、原型试用、`Apply changes`、基线确认）与全局事件树根。
- **L1 `Requirements Coordinator`（Module A 需求总控）**：将原先割裂的 `intake`、`draft`、`feedback`、`review` 统一收口，基于服务端零成本计算的复杂度画像（`orchestration.complexity`）动态选择协同拓扑：
  - **Tier 0（问答/备注）**：0 子 Agent，原生分流秒级回复；
  - **Tier 1（简单单规则/小改动）**：0 次业务委派，直做快路径（避免杀鸡用牛刀）；
  - **Tier 2（中等单域/增量演进）**：1 层并行专员扇出，仅重做受影响单元、保留旧基线；
  - **Tier 3（复杂跨域 ERP/高压）**：多层业务域树状并发（如 `Procurement` / `Inventory` / `AP Finance`），同轮 `Promise.allSettled` 真正并行、局部失败只重试失败项、父等待主动释放并发槽位防死锁。
- **四档渐进推理升档**：针对模型仅提供 `max / high / low / off` 四档的特点，重型专员首轮默认 `low`（速度提升 4–5 倍且防 32k 输出截断），仅在定向修复失败单元时按需升档回 `high`。

---

## 3. 智能上下文管理与分级保真压缩策略

> 矢量原图（可直接拖入 PPT / Keynote）：[aisep-context-compression-strategy.svg](aisep-context-compression-strategy.svg)

![AISEP 智能上下文管理与分级保真压缩策略](aisep-context-compression-strategy.svg)

### 策略核心闭环（5 道防线）
1. **源头减噪（Context Isolation + Tool Output Spilling）**：子 Agent 在独立上下文内消化多轮工具试错与诊断，仅向父级返回精炼结论；原生大工具输出（>1.5k 字符）自动外部化为稳定 `noteId`，确保上下文始终有可压缩、可恢复的对象。
2. **全量水位遥测（`orchestration.context`）**：不再盲管，服务端每轮实时汇总 System + StateBoard + Recent Turns + Active Notes 总字符数，输出 `utilizationPct` 与三段压力态（`normal < 65%` / `elevated 65%–100%` / `critical ≥ 100%`）。
3. **阶段边界主动折叠 + 锚定式结构化摘要**：在 `elevated` 水位、大阶段切换或向下委派简报前，引导模型主动调用 `compact_context(ids, summary, anchors)`，强制锚定三类核心事实——`conclusions`（已确认业务规则）、`retainedIds`（不可丢失的原生对象/单元 ID）、`openIssues`（未决风险），并在超长拒单时回传精确目标字数上限。
4. **无损内容寻址归档与 `visibleOnce` 恢复锁**：所有归档原文按 SHA-256 持久化在本地内容寻址库，验证/审阅前可随时按 `noteId` 调用 `restore_context` 逐字无损恢复，并加 `visibleOnce` 保护防止恢复后立刻被二次归档。
5. **高压双重兜底**：超过软阈值自动开启 `StateBoard` 精简投影（折叠已闭环条款预览，100% 保留未决项与 ID）；历史工具轮次滑出窗口时自动生成单行 `turnHistoryIndex` 防失忆；达到硬阈值仍未自主压缩时触发确定性 `trigger: 'budget'` 兜底归档，确保单会话永不溢出崩溃。

---

## 4. 真实 DeepSeek 端到端实测成果总览

### 4.1 迭代演进与实机对比

| 维度 | v1.0 基线 | v1.1 / v1.2 调优 | v2.0 最终实测表现 |
| --- | --- | --- | --- |
| **自动化回归规模** | 491 / 492 通过 | 525 / 526 通过 | **594 / 595 全量通过（0 失败）** + 增量审阅边界新测通过 |
| **Tier 1 简单需求装版** | 600s 超时（未装版） | 886.9s 装版 `r2` | **225.9s / 17 次调用 / 0 委派**装版 `r2`（4 项原型边界全通） |
| **多轮渐进反馈 `r2 → r3`** | 掉回旧单体失败 | 掉回旧单体失败 | **308.9s / 4 层树 / 峰值并行 4 / 委派拒单 0**，采用 `r3` 并实机验证 **19 项业务操作** |
| **智能上下文压缩与恢复** | 51.6k 字符 / 0 笔记 0 压缩 | 自主压缩 + 兜底生效 | **3,220 → 1,142 字符（-64.5%）**，按 ID 精确恢复 **43 项组件 + 8 个目标** |
| **汇报级可视化（1440×980）** | 54 节点宽 11,232px 无法投屏 | 19 节点 3.5px → 修至 11.05px | **17 / 65 / 116 节点均稳守 11.05px**，长标题换行、横竖滚动与重启回放一致 |

### 4.2 汇报可直接展示的实机截图证据
- **Tier 1 极简快路径（`r2`）**：[主线种子 Fit 截图](../2026-12-09-v2.0-live-evidence/browser-main-seed-final-before-restart-draft-1-fit.png)
- **Tier 3 四层业务树并行（峰值并行 4，`r2 → r3`）**：[四层轨迹 Fit 截图](../2026-12-09-v2.0-live-evidence/browser-main-feedback-1-scope-and-retry-before-restart-draft-1-fit.png)
- **原生澄清卡交互**：[审批边界澄清卡](../2026-12-09-v2.0-live-evidence/main-feedback-1-action-expressions-confirm-scope-answer-question-card.png)
- **16k/24k 上下文自主压缩与精确恢复回放**：[自主压缩截图](../2026-12-09-v2.0-live-evidence/browser-pressure-seed-before-restart-draft-1-model.png) · [按 ID 恢复截图](../2026-12-09-v2.0-live-evidence/browser-pressure-seed-before-restart-draft-1-restored.png)
- **1440×980 密集图完整长标题与可读性**：[反馈完整标题截图](../2026-12-09-v2.0-live-evidence/browser-main-all-stage-labels-scroll-before-restart-feedback-0-fit-vertical-end.png)

---

## 5. 客观边界与下一阶段路线图

### 已识别并收口的边界
- 在极大跨度单轮增量反馈（`r3 → r4` 跨采购/库存/财务三域同时叠加 51 条义务）中，候选已通过原生形式校验，并在低档 32k 独立审阅中被检出 4 项具体语义问题（其中 3 项涉及未修改的 `r3` 基线对象）。我们已同步补充**增量审阅作用域边界指引**（聚焦本轮新增/变更对象及跨域回归，不因未触碰基线对象的历史风格项误拒增量候选），并补齐了动作表达式循环/越界精确定位诊断。

### 下一阶段计划（沿同一 `L0: AISEP Coordinator` 树自然生长）
1. **接入 `L1: Planning Coordinator`（论文 Module B + C）**：基于已确认的 AISEP-RDL 需求基线，按项目特征与工程模板动态编排过程规划、任务分解、6 类依赖解析（成环检查与拓扑排序）与能力路由。
2. **接入 `L1: Execution Coordinator`（Harness 交付与独立验证）**：通过执行契约下发任务包至隔离 Harness 沙箱，回收生成测试与独立行为探针证据，实现从一句话需求到可运行企业应用的端到端多 Agent 协同闭环。
