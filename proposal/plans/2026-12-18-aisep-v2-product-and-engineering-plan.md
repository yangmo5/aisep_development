# AISEP v2.1 完整产品与工程架构细化方案（PRD + TDD）

**版本**：v2.1 Deepened Product & Engineering Blueprint  
**日期**：2026 年 12 月 18 日  
**受众**：产品负责人、UI/UX 设计师、前后端工程师、Agent 与软件工程运行时研发  
**上游依据**：[AISEP 研究论文](../../paper/AISEP.pdf) · [现行主提案 v07](../2026-12-20-aisep-proposal-v07.md) · [新版 Design Goals 与冷血评判](./2026-12-18-design-goals-and-architecture-critique.md)  
**交互概念原型**：见配套视觉原型 Artifact `aisep_v2_studio_blueprint.html`  
**文档边界**：本方案落在 `proposal/plans/`，用于产品与研发细化对齐；**未改动**根目录下现行主提案 `proposal/2026-12-17-aisep-proposal-v08.md` 与任何业务源代码；第 6 章单独列出尚未与负责人拍板的 6 项细节，绝不越权预设结论。

---

## 0. 顶层设计哲学与已对齐共识（Executive Consensus）

### 0.1 来自 `v08` 与论文的客观基线（不美化现状）
对照 [原始十二题基线](../evidence/2026-12-19-heldout/receipt.md) 与 [AISEP 论文 §4.5 / Table 1–2](../../paper/AISEP.pdf)，当前 `code/agent-v1/` 暴露出四类结构性瓶颈：
1. **陌生需求首试通过率 0 / 12**：[12 道陌生需求基准](../evidence/2026-12-19-heldout/receipt.md)中，AISEP 与直接 Harness 首试全部通过均为 `0/12`；核心根因是业务限制被降级成普通提示文本、多轮反馈命中不到内部标识符（`FEEDBACK_TARGET_REQUIRED` 空候选死胡同）或被纯 ASCII 正则误杀。
2. **多智能体协调成本极高且脆弱**：`agent-v1/server/core/` 膨胀到 **139 个领域碎片文件**，`agents/` 内并存多套协调器与 7 版 `local-repair`；6 道复杂题中仅 Coordinator 就消耗 **57 / 115 次调用（占比 ~50%，526,405 tokens，85 秒）** 仍中止 4/6。
3. **论文 Module B / C 处于空心化状态**：[development-task-plan.mjs](../../code/agent-v1/server/engine2/development-task-plan.mjs#L27-L36) 仅有 2 个硬编码方法论选项（7/7 次生成全选同一项），且 7 次发布 `executionScheduled` 全部为 `false`，底层依旧由单次长作业直接编写。
4. **应用自测通过不等于业务边界正确**：手机质检单次生成消耗 **38,624,538 tokens（占实验总量 96.2%）**，自带测试 `19/19` 通过，但独立黑盒探针仅过 `10/13（76.9%）`，漏掉了跨视图覆盖（E01）、豁免条件（E02）和过期版本冲突返回 201 而非 409（H08）。

与此同时，近期针对轻量留言板（`p_20261217_a233b0`，实测 **3 分 40 秒、14 次调用、694,208 tokens、0 控制台/HTTP 错误**）的改造已经证明了一套高性价比路线：**封存核心安全与业务语义底座 + 开放前端视觉与轻量扩展层 + 无头浏览器视觉门禁**。

### 0.2 v2.1 五大顶层架构原则（已对齐共识）

> **微内核 + 万物皆插件（Microkernel + Everything is a Plugin） × 同源双模选择性投影（One Kernel, Dual Visual Lenses） × 人类是视觉动物（Intelligent UI First） × AI 动态设计 SDLC（Dynamic Process over Atomic Plugins） × 最小闭环先行（Minimal Closed-Loop First）**

| 原则 | 核心工程与产品含义 | 对应修正的 v2.0 偏差 |
| :--- | :--- | :--- |
| **1. 微内核 + 万物皆插件** | 内核严格控制在 **6 个核心文件**，绝对零领域特判；所有能力无论首版是否实装，**一律先定义为标准强类型插件接口**，模块之间仅通过事件与契约接口通信。 | 防止 `agent-v2` 重演 `core/` 139 文件膨胀悲剧。 |
| **2. 同源双模 · 选择性投影** | PM/业务小白与开发者使用**同一个系统内核的两种选择性视觉视图**。业务侧零代码噪音，**同时必须通过可视化微件而非纯文本墙呈现业务语义**；开发者侧透视真实方法论决策、动态插件图与探针回执。 | 修正 v2.0 “视角 A 只用自然语言展示”的片面表述，升级为“自然语言 + 业务可视化”。 |
| **3. 全流体响应式 + 颜值即生产力** | 取消任何桌面固定窗口宽高假设，构建完全流体的响应式工作台；原型与项目理解全面对标 **OpenAI Intelligent UI / Canvas**，拒绝千篇一律的 CRUD 后台表单与死板四段式文案表。 | 修正 v2.0 写死 `1440×900 / 1280×800` 与僵化`角色→动作→条件→结果`表格的错误。 |
| **4. AI 动态设计 SDLC（拒绝写死流程）** | 扩充方法论蓝图库并提供原子级 SDLC 执行插件，把流程组装权交给 AI：极简计算器 **1 个 Agent 直接闭环**；复杂多角色账本由 AI 动态拼装 DAG 并由微内核**真实按节点调度执行**（绝无假动画）。 | 修正 v2.0 固定 5 节点 DAG 与 2 选 1 方法论的僵化设计。 |
| **5. 最小闭环先行，插件渐进生长** | 先用极简架构打通“输入 → 自适应理解微件 → Fancy 原型 → 动态生成部署”最小端到端闭环，再逐块填满高级插件并冲刺陌生基准高分。 | 避免一次性全量重工导致周期失控。 |

---

## 第一章：产品与视觉交互详细方案（PRD — 对标 OpenAI Intelligent UI）

### 1.1 全响应式流体桌面工作台（100% Fluid Responsive Shell）

AISEP Studio 当前专注电脑浏览器 Web 端，**严禁针对特定显示器分辨率写死固定宽度或像素断点死布局**。工作台采用 **CSS Grid + 可拖拽分栏手柄（Resizable Splitters）+ CSS Container Queries（`@container`）**，自适应任意窗口拉伸与分屏比例：

| 视口宽度区间（容器自适应） | 工作台三区排布行为 | 导航与次级面板形态 |
| :--- | :--- | :--- |
| **宽屏桌面（`>= 1440px`）** | 左侧项目列表（可折叠，默认 `240px`） + 中栏对话与智能理解微件（弹性 `34%~42%`） + 右栏 Fancy 原型或双透镜对照画布（剩余全部空间） | 顶部全局模式开关与当前项目阶段操作条全量展开 |
| **标准笔记本 / 半屏桌面（`1024px ~ 1439px`）** | 左侧自动收敛为 `56px` 图标轨道（悬停或点击展开抽屉），中栏与右栏保持 `42% : 58%` 拖拽分栏 | 次要控制收纳进「`…`」胶囊菜单，主体内容零挤压 |
| **窄分屏 / 小窗口（`< 1024px`）** | 自动转为双焦点页签联动（`对话与理解` ⇄ `交互原型 / 工程透镜`），切换保留滚动与表单草稿 | 零横向滚动条，卡片内部网格自动从双列退化为单列 |

> [!NOTE]
> `1440×900` 与 `1280×800` 仅作为无头浏览器自动化视觉回归测试（`stage.cdp-visual-audit`）的抽样检查视口，绝不是界面设计上的固定目标尺寸。

---

### 1.2 同源双透镜选择性投影矩阵（One Kernel, Dual Selective Lenses）

PM/业务人员（含远期零基础用户）与 AISEP 研发/维护者面对的是**同一份微内核实时状态（同一个 `ArtifactStore` 与 `EventBus`）**，而非两套割裂系统。每个插件在交付产物时同步提供两种投影（Creator Projection 与 Developer Projection），确保**底层一变、双视角零延迟同步**：

| 系统层面 | 模式 A：创造者视觉视图（PM / 业务小白） | 模式 B：开发者工程透镜（开发者 / 维护者） | 目标软件独立运行态（Standalone App） |
| :--- | :--- | :--- | :--- |
| **设计目标** | **可视化 + 低认知负荷 + Fancy 结果直达** | **全链路透明可观测 + 可干预 + 零假数据** | **干净纯粹的最终业务软件** |
| **项目理解区** | **多态自适应可视化理解微件**（公式卡、规则胶囊、状态流转 SVG 微图），全部用业务图形与通俗中文呈现 | 在同卡片旁展开：语义契约 `RDL v2 IR` 增量 Diff、各原语命中数、`provisional` 暂定标志位与未决边界清单 | **彻底不可见** |
| **需求澄清交互** | 四选项最佳实践卡片（附来源徽标与一键悬停预演） | 额外显示：触发澄清的原因标签、候选 `PracticePack` 检索耗时、各选项绑定的精确 RDL 不变量 ID | **彻底不可见** |
| **原型与构造过程** | 对标 OpenAI Intelligent UI 的高颜值互动原型 + 温和的阶段状态胶囊（如“正在校准计算规则与界面布局…”） | **AI Process Designer 实况面板**：复杂度打分、选中的方法论蓝图与裁剪原因、动态生成的原子插件 DAG 实时拓扑图、单节点耗时/Token/Artifact Hash 与重跑按钮 | 彻底剥离 AISEP 对话框、切人器与监控壳；单角色应用按需开放注册，多角色强制后台开户 |
| **质量与部署反馈** | 人类可读的业务验证摘要（例如：“已模拟 5 条超限边界、余额为负拦截成功，可点击「启动正式版」”） | 完整 HTTP + SQLite 红队黑盒探针回执明细（状态码 `401/403/409`、数据库前/后行快照比对）、部署进程 PID 与 Claim 锁状态 | 独立桌面 Web 应用独立运行与热升级 |
| **严禁出现的内容** | AST 标识符（如 `action.work.add0`）、SHA-256 Hash、JSON Schema 报错、英文堆栈异常 | 严禁画任何无后端实时 `EventBus` 事件驱动的“伪进度条”或硬编码模拟图 | 严禁残留原型试填数据、`ai-trial` 控制条或开发者调试按钮 |

---

### 1.3 多态自适应「智能理解微件（Adaptive Understanding Widget）」

彻底废除 v2.0 中一刀切的“角色 → 动作 → 条件 → 结果”四段式表格。最新回复下方全局依然**只保留唯一一份**当前项目理解，但它不再是死板文字表，而是根据 `SemanticContract` 的语义维度**自动变形为最贴合该业务的可视化微件**：

```mermaid
flowchart TD
    IR["内核 SemanticContract IR"] --> Classify{"检测核心语义维度"}
    Classify -- "无多角色且无持久化台账\n仅含输入参数与计算/计时公式" --> FormA["形态 I：极简工具 / 公式微件\n(输入芯片 → 实时算式/逻辑流 → 边界胶囊)\n零角色表 / 零权限矩阵"]
    Classify -- "单角色或轻量公开交互\n含实体字段、周期定时或轻量互斥规则" --> FormB["形态 II：个人追踪 / 轻互动微件\n(实体字段微卡 + 周期/防刷规则胶囊 + 统计指标徽章)"]
    Classify -- "多角色协作 / 多步状态流转\n或含历史快照与并发账本" --> FormC["形态 III：流转与权限协同微件\n(交互式状态机 SVG 泳道 + 角色权限芯片矩阵 + 不可变快照锁)"]
    FormA & FormB & FormC --> Footer["末行统一视觉芯片：区分 用户指定技术 vs 系统默认建议"]
```

三种自适应形态的具体产品规范如下：

1. **形态 I — 工具 / 计算 / 换算类微件（例如：复利计算器、房贷对比器、单位换算工具）**
   - **视觉构成**：完全不显示“谁（角色）/ 权限”等冗余栏位；顶部为蓝色输入参数芯片（如 `本金` `年化利率` `年限`），中间是一张内联可视化算式与响应式关系卡（附带可拖动验证核心公式的迷你试算条），底部是红/琥珀色异常边界胶囊（如 `年限 <= 0 时拦截提示`、`利率上限 100%`）。
   - **价值**：小白一眼看懂“我输入的数是怎么算成结果的”，无任何多余企业管理术语干扰。
2. **形态 II — 个人追踪 / 轻量互动内容类微件（例如：喝水记录仪、番茄钟打卡、轻量化留言板）**
   - **视觉构成**：左侧展示核心对象结构微卡（如 `饮水记录：毫升数、时间戳` + `留言：内容、作者、点赞数`），右侧用可点击的规则胶囊直观列出自动化与约束（例如 `⏱️ 每 45 分钟触发饮水提醒`、`🛡️ 禁止给自己点赞`、`👤 支持新访客注册`）。本轮刚新增或修改的胶囊带有呼吸高亮边与「本轮新增」角标。
3. **形态 III — 多角色协同 / 状态流转 / 账本类微件（例如：宠物诊所、设备借还、多级审批报销）**
   - **视觉构成**：顶部为轻量 SVG **可视化状态机流转图**（节点代表状态如 `草稿 -> 已确认 -> 已结算`，连线边上直接挂守卫条件小胶囊）；下方展示分角色权限矩阵芯片（每角色一个色块，列出可点操作与行级可见范围）；涉及价格/规则变更时，冻结历史快照的字段带有锁定徽标 `🔒 原价冻结`。
4. **一致化约束（单一数据源铁律）**：三种形态的全部图形与胶囊标签均直接从微内核 `workingContract` 与对应插件的 `projectCreatorView()` 实时投影得出，**绝不允许单独修改解释文案而不改变底层契约**。

---

### 1.4 商业化四选项动态探查提问卡（4-Option Best-Practice Inquiry Card）

- **克制触发原则**：当意图明确（如“做一个复利计算器”或“把喝水提醒改成 45 分钟”）时，**零追问**，直接生成或更新理解微件与原型；只有当存在**会导致数据模型、状态口径、计费规则或权限边界分叉**的关键未决问题时，才在对话中栏输出 **1 张合并卡片（严格 `1~4` 题）**，支持逐题切换修改、底栏一键提交。
- **商业化四槽位标准规范**：

| 槽位 | 视觉徽标 | 内容与来源 | 底层动作 |
| :--- | :--- | :--- | :--- |
| **选项 A（首项）** | `★ 推荐 · 业内最佳实践` | 源自匹配命中的 `PracticePack`（旁注来源名与版本，如 `医疗/宠物收费防篡改规范 v2.1`），悬停可预览“选此项对原型流程的具体改变” | 直接绑定可执行的 RDL 不变量与配套红队探针 |
| **选项 B** | `轻量敏捷方案` | 行业内常见的低约束快启做法（如“暂不锁价，允许未收款单据跟随最新单价自动重算”） | 绑定轻量约束或放开限制 |
| **选项 C** | `严格管控 / 专家方案` | 面向高合规/强审计场景的严格策略（如“锁价之外，任何改价必须填写原因并记录双人复核日志”） | 叠加审计实体与强守卫前置校验 |
| **选项 D** | `自定义规则 / 暂按推荐试用` | 点击展开单行输入框（输入第 4 种规则）或快捷勾选“先按推荐跑原型，后面再调” | 若选“暂缓”，将决策标记为 `provisional` 允许先试跑并在生成正式版前提醒确认 |

---

### 1.5 对标 OpenAI Intelligent UI 的高颜值原型生成系统（Fancy Generative Prototype Canvas）

过去 AISEP 原型之所以像“简陋后台表单”，是因为渲染器把每个对象硬映射为“左表单 + 右表格”。v2 彻底实现**结构与视觉完全解耦**：

1. **Headless 响应式状态桥（`window.aisepTrialBridge`）**：
   - 微内核只负责状态持久化、试用身份隔离、表达式计算、命令守卫校验与影响预览快照；
   - 原型 UI 层通过轻量桥接 API（`getState()`, `dispatch(cmd, payload)`, `switchActor(id)`, `selectReference(target)`）驱动任意现代组件，**内核不再限制页面长什么样**。
2. **四大内置高质感审美基因母版（Aesthetic Archetypes）**：
   AI 根据需求所属品类自动挑选并融合视觉基调（也可在多轮中通过一句“换成暗黑极客风 / 卡片 Bento 风”秒级重绘而不丢失任何业务规则和试填数据）：
   - *Tactile Utility Glass*：适用于计算器、计时器、效率工具（圆润拟物按钮、即时数字跳变、细腻滑块与渐进阴影）；
   - *Warm Editorial Community*：适用于留言板、问答、轻量内容社区（舒展留白、卡片层级、头像色调区分、丝滑评论流）；
   - *Data Bento Studio*：适用于习惯打卡、喝水/健身追踪、个人收支面板（不对称 Bento Grid、SVG 环形进度条、7 日趋势微柱图）；
   - *Precision SaaS Workbench*：适用于宠物诊所、库存借还、协同工单（高信息密度但克制的边框体系、状态徽章、抽屉式详情预览）。
3. **原型顶栏常驻微交互**：
   - **试用身份切换胶囊**：仅当模型存在匿名/公开语义时才出现「游客」；切换身份即时重置视图可见数据与操作权限按钮，同时严格保留未提交草稿隔离；
   - **无副作用「点选元素引用」开关**：开启后点击原型上的任意卡片/按钮/数字指标，只在对话框写入精确结构化引用（如 `引用：每日饮水目标环`），绝不误触发业务逻辑；
   - **隔离预览与「采用变更」浮条**：多轮修改永远先在隔离副本（Forked Trial）渲染并给出受影响项对比预览，试填记录绝不污染主工作版，点击「采用变更」后原子切换版本。

---

## 第二章：微内核与「万物皆插件（Everything is a Plugin）」工程架构（TDD Part 1）

### 2.1 微内核边界定义（`kernel/` 严格控制在 6 个核心文件）

为了彻底根治 `agent-v1/server/core/` 膨胀到 139 个文件、逻辑互相纠缠的顽疾，v2 严格实行**微内核边界铁律**：微内核内不得出现任何业务领域词汇（如 `guestbook`、`activity`、`clinic`、`countdown`），也不能写死某个具体大模型调用链或特定页面结构。微内核只承担 4 项基础职责：

1. **`artifact-store.mjs`（不可变产物与版本快照库）**：管理需求原文、语义契约 `ContractIR`、UI 生成包、DAG 执行计划及生成产物；每次写入生成严格单调版本与 SHA-256 摘要，保证**可回溯、防篡改、双视图同源**。
2. **`event-bus.mjs`（统一运行态事件与双视角 SSE 总线）**：任何插件的启动、进度、决策依据、规则变更、红队探测结果全部以标准事件写入事件流，**同时推送给创造者视图（过滤/可视化投影）与开发者透镜（全量技术透视）**。
3. **`contract-ir.mjs`（RDL v2 通用语义契约核心与求值器）**：将业务收敛为 4 类正交原语（可单独使用第 1 类，不再强迫所有工具都有角色）：
   - `Data & Formulas`（实体字段、关联引用、计算公式、不可变历史快照声明）；
   - `Commands & Guards`（用户动作、前置条件断言、跨记录聚合约束、幂等拒绝反馈）；
   - `Actors & Visibility`（可选的多角色定义、`$actor` 归属、行级可见范围）；
   - `Views & Triggers`（派生统计、环形/趋势视图投影、定时周期触发器）。
4. **`plugin-host.mjs`（插件注册中心与生命周期宿主）**：加载、校验 `AisepPluginContract`，管理插件能力的启用/禁用/Stub 占位、强类型 Schema 校验与异常隔离。
5. **`dag-scheduler.mjs`（真实拓扑 DAG 调度器）**：读取 AI 编排或插件产出的有向无环图 `G = (V, E)`，校验无环性与上下游产物契约闭环后，按就绪度并行/串行真实调度执行，记录真实的 `executionScheduled: true` 与每节点遥测台账。
6. **`server.mjs`（统一 HTTP/SSE 服务网关）**：极简网关与权限转发，将具体业务端点分发给对应注册插件处理。

---

### 2.2 标准插件契约接口定义（`AisepPluginContract`）

“Everything is a Plugin”的核心在于**先定义稳定清晰的接口，再按需填充或替换实现**。即使某个高端能力（例如“从 Figma 导入视觉规范”或“一键发布至远程 Docker 集群”）在最小闭环首版暂不实现，也必须先以符合此契约的 Stub 插件声明在注册表中：

```typescript
export type PluginCategory =
  | 'intake-router'    // 意图评估与澄清策略
  | 'knowledge'        // 行业最佳实践知识包与外部规范源
  | 'spec-visualizer'  // 多态智能理解微件投影器
  | 'ui-composer'      // OpenAI Intelligent UI 风格原型/前端生成器
  | 'methodology'      // SDLC 方法论策略蓝图
  | 'sdlc-stage'       // 供 AI 动态编排的原子工程执行积木
  | 'harness'          // 底层代码生成执行器适配（内置/DSK/第三方）
  | 'deployer';        // 本地进程托管 / 容器 / 云端发布器

export interface AisepPluginContract<TIn = any, TOut = any> {
  /** 全局唯一插件标识，如 "stage.redteam-blackbox" */
  id: string;
  version: string;
  category: PluginCategory;
  displayName: string;

  /** 是否为首版最小闭环已实装；false 表示当前为标准接口占位（Stub），对 AI 编排器不可用或降级提示 */
  implemented: boolean;

  /** 供 AI Process Designer 读取的能力描述与开销画像 */
  descriptor: {
    summary: string;
    costTier: 'zero_llm' | 'fast_single_call' | 'multi_step_agent' | 'headless_runtime';
    estimatedLatencyMs: number;
    supportsParallel: boolean;
    /** 触发挂载条件提示，供 AI 动态编排时参考 */
    recommendedWhen: string[];
  };

  /** 上下游强类型契约：DAG Validator 用此校验连边是否合法，杜绝 AI 编排出断链假图 */
  ioContract: {
    inputArtifactTypes: string[];
    outputArtifactTypes: string[];
  };

  /** 核心执行入口 */
  execute(ctx: PluginExecContext, inputs: TIn): Promise<PluginExecResult<TOut>>;

  /** 同源双模核心接口：将同一份产物分别投影为 PM 视觉微件与开发者技术详情 */
  projectCreatorView?(artifact: TOut): CreatorVisualWidget | null;
  projectDeveloperView?(artifact: TOut, telemetry: NodeTelemetry): DeveloperInspectorBlock | null;
}
```

---

### 2.3 七大插件族全景清单（严格区分 `MVP 最小闭环实现` 与 `首版接口预留 Stub`）

| 插件族 | 插件 ID | 状态分类 | 职责与核心输入/输出契约 |
| :--- | :--- | :--- | :--- |
| **1. 路由与澄清** | `intake.semantic-router` | **MVP 必选实装** | 替代旧版 6 条正则孤岛；一次 JSON 调用识别意图类型、复杂度与需要激活的插件组 |
| | `intake.four-option-clarifier` | **MVP 必选实装** | 结合未决语义与知识库包，产出 0~4 题四选项最佳实践提问卡并回写 `ContractIR` |
| **2. 商业知识库** | `knowledge.practice-pack-local` | **MVP 必选实装** | 轻量两段检索本地版本化 `PracticePack` JSON 仓库，支撑四选项推荐与红队断言 |
| | `knowledge.enterprise-rag-adapter` | *Interface Stub 预留* | 远期对接企业内部 Wiki / 合规手册规范源，对齐同一 `searchPractices()` 接口 |
| **3. 理解与界面生成** | `ui.adaptive-spec-projector` | **MVP 必选实装** | 根据 `ContractIR` 自动选择形态 I/II/III 可视化理解微件渲染方案 |
| | `ui.intelligent-prototype-composer` | **MVP 必选实装** | 基于 Headless 状态桥与 4 套审美基因母版生成高颜值互动原型（含离线 HTML 导出） |
| | `ui.figma-design-importer` | *Interface Stub 预留* | 远期导入外部设计稿 Token 与组件规范，直接注入 `ui-composer` 上下文 |
| **4. SDLC 方法论库** | `method.direct-micro-app` | **MVP 必选实装** | 面向极简计算器/单页工具：裁剪角色与复杂阶段，1 个 Agent 直接出码+自检 |
| | `method.rapid-prototype-agile` | **MVP 必选实装** | 面向个人追踪/轻互动社区：快速契约固化 + 前后端合成 + CDP 视觉检查 |
| | `method.contract-parallel-tdd` | **MVP 必选实装** | 面向多角色协同：契约冻结后服务层与开放 UI 并行开发，加挂核心权限与接口验收 |
| | `method.high-assurance-ledger` | **Phase 3 实装** | 面向资金账本/历史快照/热升级：强制包含旧库迁移预演与全量红队对抗门禁 |
| **5. 原子执行积木** | `stage.single-agent-app-gen` | **MVP 必选实装** | 极简场景专用：单个 Agent 一次性完成轻量应用全栈创作（无冗余传话） |
| | `stage.contract-freeze` | **MVP 必选实装** | 将 `ContractIR` 确定性编译为 SQL DDL + OpenAPI/JSON 操作契约 |
| | `stage.sealed-backend-gen` | **MVP 必选实装** | 确定性合成 Sealed 安全后端（Auth/CSRF/scrypt/业务守卫/`extensions.sqlite` 边界） |
| | `stage.open-ui-composer` | **MVP 必选实装** | 专注创作高颜值 `index.html`、`app.js`、`theme.css` 与 `extensions.mjs` |
| | `stage.cdp-visual-audit` | **MVP 必选实装** | 无头浏览器多视口截图与 Console/溢出/白屏/交互零报错检查 |
| | `stage.sqlite-migration-rehearsal` | **Phase 3 实装** | 在隔离副本灌入旧版数据演练同库升级，验证历史账单/费率数值不变形 |
| | `stage.redteam-blackbox` | **Phase 3 实装** | 隔离源码上下文，启动真实进程与 SQLite 执行越权、409 冲突与反例黑盒探针 |
| | `stage.security-compliance-scan` | *Interface Stub 预留* | 远期对接企业级静态安全/依赖漏洞扫描插件 |
| **6. 执行底座 Harness** | `harness.builtin-author` | **MVP 必选实装** | 内置受控工具调用作者（基于 DeepSeek API，低协调损耗） |
| | `harness.deepseek-cli-adapter` | *Phase 2 可选实装* | 标准化封装外部 DeepSeek Harness 进程，方便同题盲测对比与切换 |
| | `harness.external-mcp-coder` | *Interface Stub 预留* | 远期接入外部 Coding Agent / MCP 执行器 |
| **7. 部署与运行时** | `deployer.local-sqlite-mgr` | **MVP 必选实装** | 托管本地应用启停、心跳监测与显式 `deployment/stop` 清理残留 Claim 锁（解决 409 卡死） |
| | `deployer.docker-cloud-exporter` | *Interface Stub 预留* | 远期打包 Dockerfile 或推送至云托管环境的标准发布接口 |

---

## 第三章：AI 动态编排 SDLC 与弹性多智能体机制（TDD Part 2）

### 3.1 告别死板流程图：由 AI 依据需求动态设计执行 DAG

v2 彻底抛弃“要么写死单文件，要么不管什么题都走同一条 5 节点重型流水线”的做法。AISEP 引入 **`AI Process Designer`（方法论与动态流程架构师）**，工作流程如下：

1. **感知输入**：读取当前冻结的 `ContractIR` 复杂度向量（实体数、是否存在角色权限隔离、是否含状态机/财务快照、是否涉及旧库升级）、命中的 `PracticePack` 风险标签，以及 `PluginHost` 中**所有 `implemented: true` 的原子 Stage 插件清单与它们的 `ioContract`**。
2. **选型与动态裁剪/组装**：
   - 从「方法论蓝图库」选定基础策略模板（`M1` ~ `M4`）；
   - 按实际业务特点动态增删 `sdlc-stage` 原子插件（例如：无财务与历史版本数据时裁掉迁移预演；有计算公式时将边界断言参数注入检查节点）；
   - 输出一份结构化的 **`DAGPlan.json`**，其中每个节点包含选配理由（展示在开发者透镜中），每条边明确传递的 `Artifact` 类型。
3. **微内核静态合法性校验（Graph Validator）**：
   - 在真正花钱调大模型之前，微内核 `dag-scheduler.mjs` 用纯确定性代码校验 AI 编排出的 `DAGPlan.json`：
     - 图必须严格无环（DAG）；
     - 除起始节点外，每个被选中原子插件声明的所有 `inputArtifactTypes` 必须在它的祖先节点 `outputArtifactTypes` 中全部满足；
     - 强制性安全规则兜底：只要 `ContractIR` 包含 `>= 2` 个角色或资金/配额守卫，且当前环境已启用 `stage.redteam-blackbox`，若 AI 漏挂该节点则由校验器强制打回重编或自动补挂。
4. **真实调度与全实况反馈（Real Execution, Zero Fake UI）**：
   - 开发者透镜里看到的每一个节点、连线、进度脉冲、阻塞原因和产物 Hash，**100% 由 `dag-scheduler.mjs` 真实发出 SSE 事件驱动**；支持单节点失败时原地「仅重跑此节点及其直接下游」，避免全盘重来烧光 Token。

### 3.2 三种典型复杂度的 AI 动态编排实战对比

下面的 Mermaid 图展示了**同一套微内核与插件池**，在面对三种不同复杂度的真实任务时，由 AI 动态生成截然不同的真实执行流：

```mermaid
flowchart LR
    subgraph C1["场景 1：复利与通胀计算器（极简工具 -> 1-Agent 极速流）"]
        direction LR
        A1["stage.single-agent-app-gen\n[单 Agent 一次性创作计算器前后端]"] --> A2["stage.cdp-visual-audit\n[公式边界断言 + 视口零报错检查]"] --> A3["stage.local-deploy\n[本地一键托管]"]
    end

    subgraph C2["场景 2：轻量留言板（公开+单角色扩展 -> 敏捷并行流）"]
        direction LR
        B1["stage.contract-freeze\n[冻结留言/点赞/注册契约]"] --> B2["stage.sealed-backend-gen\n[确定性安全内核 + 注册鉴权]"]
        B1 --> B3["stage.open-ui-composer\n[AI 自由创作 Editorial UI + extensions.mjs]"]
        B2 & B3 --> B4["stage.cdp-visual-audit"] --> B5["stage.local-deploy"]
    end

    subgraph C3["场景 3：社区宠物诊所 v2 升级（多角色账本+改价 -> 高保障对抗 DAG）"]
        direction LR
        D1["stage.contract-freeze\n[冻结诊疗单状态机+快照费率]"] --> D2["stage.sqlite-migration-rehearsal\n[灌入 v1 旧账演练无损迁移]"]
        D1 --> D3["stage.sealed-backend-gen"]
        D1 --> D4["stage.open-ui-composer"]
        D2 & D3 & D4 --> D5["stage.cdp-visual-audit"]
        D5 --> D6["stage.redteam-blackbox\n[独立隔离进程：IDOR越权 + 409冲突 + 旧单原价冻结探针]"]
        D6 -- "100% 探针通过" --> D7["stage.local-deploy\n[停机确认 + 备份热升级]"]
    end
```

### 3.3 独立红队探针插件（`stage.redteam-blackbox`）的关键工程价值

吸取 [AISEP 论文 Table 2](../../paper/AISEP.pdf) 中“应用生成方自带测试 19/19 全绿、但独立红队探针仍查出 3/13 严重漏洞”的真实教训：
- **上下文物理隔离**：`stage.redteam-blackbox` **禁止读取生成阶段写的业务源码与自带单测**，只输入：`[用户原始原话, 澄清问答记录, 冻结的 ContractIR, 命中 PracticePack 中的 redTeamProbes]`。
- **按风险弹性施测**：
  - 对于纯计算/单机小工具（无账号隔离、无资金台账），不浪费耗时跑多角色 HTTP 渗透，仅在 `cdp-visual-audit` 内顺带执行**极值/非法输入数学断言**（关于极简工具是否完全免除红队还是跑轻量版，见第 6 章待沟通项 4）；
  - 对于多角色协同、配额/库存扣减或计费账本，启动独立沙盒应用进程并发起真实 HTTP + SQLite 探针：**① 越权读/写拦截（401/403 + 零写入）**；**② 业务边界反例拒收与事务回滚**；**③ 过期版本号并发提交必须返回 `409 Conflict`**（修复论文 H08 盲区）；**④ 进程重启与热升级前后历史数据一致性**。

---

## 第四章：轻量级商业化动态知识库（TDD Part 3）

### 4.1 为什么不重型化，却能商业化沉淀

业内最佳实践与领域经验模板是 AISEP 区别于普通 Coding Agent（如直接跑 DeepSeek Harness）的核心商业资产。v2 不引入重型外部向量数据库（避免运维负担与长文档噪声稀释注意力），采用**“结构化可执行知识包（`PracticePack v2`） + 两段式轻量索引 + 双轨防污染演化”**：

```json
{
  "id": "practice.finance.historical-rate-snapshot",
  "version": "2.1.0",
  "commercialTier": "core_standard",
  "domainTags": ["billing", "pricing", "clinic", "order", "ledger"],
  "triggerSignals": ["price_change", "historical_records", "settlement"],
  "summary": "调价或变更计费标准后，历史已确认单据保留当时费率快照，仅后续新单据按新标准结算。",
  "decisionTemplate": {
    "question": "调整收费标准后，此前已登记但尚未结清的旧单据按什么价格算？",
    "options": {
      "A_best_practice": {
        "label": "旧单据锁定发生时原价，仅新单据按新价计算（推荐）",
        "rdlPatch": { "snapshotField": "appliedUnitFee", "freezeOnStates": ["confirmed", "settled"] }
      },
      "B_lightweight": {
        "label": "所有未结清草稿与旧单据统一按最新价格重算",
        "rdlPatch": { "snapshotField": null }
      },
      "C_strict_expert": {
        "label": "旧单锁原价，且每次改价强制填写调整理由并生成审计日志",
        "rdlPatch": { "snapshotField": "appliedUnitFee", "auditRequired": true }
      }
    }
  },
  "rdlInvariants": [
    "command(update_fee_rule) MUST NOT mutate entity rows where status != 'draft'"
  ],
  "redTeamProbes": [
    {
      "id": "probe.rate_freeze_01",
      "description": "按旧价建单并确认 -> 管理员改价 -> 验证旧单总额不变 && 新建单据采用新价"
    }
  ],
  "provenance": { "author": "aisep_core_team", "reviewedAt": "2026-12-18", "regressionFixtures": ["clinic-v2"] }
}
```

### 4.2 两段式秒级检索与防污染铁律

1. **两阶段轻量检索（耗时 `< 1s`）**：
   - *第一阶段（纯本地 O(1) 预筛）*：用 `domainTags` 与 `triggerSignals` 从本地索引目录中筛出 Top-15 紧凑摘要（总计 `< 900 tokens`）；
   - *第二阶段（语义精挑）*：由 `intake.semantic-router` 在同一跳内点选最贴切的 `<= 4` 条 `PracticePack` 注入澄清与编排上下文。
2. **双作用域防污染演化（保护核心商业资产）**：
   - 单个用户在某个项目里提出的特例偏好（如“本诊所 VIP 客户周五免费”）**绝不回写全局库**，只存放在项目私有的 `.aisep/local-adaptations.json`；
   - 真正具有跨客户复用价值的新规律，必须经过开发者抽离为标准 `PracticePack`、补齐正反例回归测试并通过人工 Review 后，以 `semver` 升级号发布进全局库，且**已确认的老项目继续钉死原版本 Hash，不因全局升级发生静默漂移**。

---

## 第五章：最小闭环先行（MVP Skeleton）与渐进迭代路线

遵循“先把极简结构与最小闭环留下来，代码高度解耦、然后逐步挂载插件打磨效果”的路线，建议新建干净的 **`code/agent-v2/`**（与 `code/agent-v1/` 隔离共存，见待沟通项 6）：

### 5.1 极简目标代码结构

```text
code/agent-v2/
├── kernel/                          # 【微内核：严格 <= 6 个核心文件，零业务特判】
│   ├── server.mjs                   # 统一 HTTP / SSE 网关
│   ├── event-bus.mjs                # 双视图同源实时事件流
│   ├── artifact-store.mjs           # 不可变产物快照与版本 Hash 存储
│   ├── contract-ir.mjs              # RDL v2 四原语校验与确定性求值器（核心复用 v1 evaluator）
│   ├── plugin-host.mjs              # 插件注册表、IO 契约验证与 Stub 管理
│   └── dag-scheduler.mjs            # AI 动态 DAG 合法性校验与真实拓扑调度器
├── plugins/                         # 【万物皆插件：按 7 大接口分类物理隔离】
│   ├── _contracts/                  # 标准 TypeScript/JSDoc 插件接口定义（所有远期能力先立接口）
│   ├── intake/                      # semantic-router, four-option-clarifier
│   ├── knowledge/                   # practice-pack-local (+ packs/*.json), enterprise-rag.stub
│   ├── visual/                      # adaptive-spec-projector, intelligent-prototype-composer, figma.stub
│   ├── methodologies/               # M1_direct, M2_agile, M3_parallel_tdd, M4_ledger
│   ├── stages/                      # single-agent-app-gen, contract-freeze, sealed-backend-gen,
│   │                                # open-ui-composer, cdp-visual-audit, migration-rehearsal, redteam-blackbox
│   ├── harnesses/                   # builtin-author, deepseek-cli-adapter, mcp-coder.stub
│   └── deployers/                   # local-sqlite-mgr (含 deployment/stop 锁恢复), docker-cloud.stub
└── ui/                              # 【同源双模全流体桌面界面】
    ├── shell/                       # 响应式分栏壳层 + 创造者/开发者切换控制器
    ├── creator-widgets/             # 多态自适应理解微件（形态 I/II/III）+ 四选项卡 + Fancy 画布容器
    └── dev-lens/                    # AI Process Designer 实况图 + 插件契约观察器 + 红队探针回执台
```

### 5.2 四阶段渐进里程碑（由简入繁，每步可独立运行验证）

| 里程碑 | 聚焦范围 | 核心交付与可演示验证闭环 |
| :--- | :--- | :--- |
| **Milestone 1：微内核 + 同源双模最小闭环** | 搭起 6 文件 `kernel/`、7 大 `_contracts/` 接口及最小插件集 | 跑通 **“复利计算器（形态 I + 1-Agent 直达）”** 与 **“轻量留言板（形态 II + 基础前后端构建 + 显式停机锁恢复）”**，在同界面切换「创造者视觉 / 开发者透镜」实测同源同步。 |
| **Milestone 2：Intelligent UI 视觉升级 + 知识库接入** | 实装 4 套视觉基因母版、`PracticePack` 本地检索与四选项卡片 | 跑通 **“喝水记录仪（含 45 分钟倒计时多轮自然演进）”** 与 **无副作用元素点选 + 隔离预览采用**；原型颜值对标 OpenAI Intelligent UI。 |
| **Milestone 3：AI 动态 SDLC 编排 + 红队黑盒门禁** | 实装 `AI Process Designer`、4 套方法论蓝图、同库迁移预演与独立红队插件 | 跑通 **“宠物诊所 v1→v2（多角色账本 + 历史费率冻结 + 同库热升级）”**；故意注入“丢掉 409 校验”或“篡改旧单价格”缺陷，验证 `stage.redteam-blackbox` 100% 实测拦住发布。 |
| **Milestone 4：插件扩充与陌生 12 题基准盲测** | 补全垂直域插件与方法论策略，冻结版本重跑论文对比实验 | 在隔离目录盲测 [前轮 12 道陌生需求](../evidence/2026-12-19-heldout/receipt.md)，目标首试通过率从 `0/12` 提升至 `>= 9/12`，`executionScheduled = true` 达到 `100%`，协调耗时占比压至 `< 10%`。 |

---

## 第六章：待与项目负责人沟通确认的细节清单（Open Questions for Discussion）

以下 **6 项具体交互与工程细节** 您此前尚未明确指令，因此本文档**绝不擅自拍板**，请您在审阅方案与交互概念原型后逐项给出倾向：

### 问题 1：同源双透镜（「创造者视觉视图」vs「开发者工程透镜」）的界面切换与共存方式
- **背景**：两者共用同一套微内核数据，但目标用户在工作台上如何切换最顺手？
- **可选方案**：
  - **方案 A（推荐用于演示与日常高频对照）**：工作台顶部通栏常驻两枚显眼的切换胶囊 **`创造者视图` | `开发者透镜`**（外加一个 **`双屏对照`** 快捷开关），点击瞬间在同屏完成视图投影切换；
  - **方案 B（极简小白零打扰）**：默认主屏永远是纯创造者视图，仅通过右上角 `工程洞察` 图标或快捷键 `Ctrl+Shift+I` 从右侧滑出可调宽度的开发者分屏抽屉；
  - **方案 C（配置/权限分流）**：通过启动模式或 URL 参数（如 `?lens=dev`）决定是否展示开发者切换按钮，普通最终客户账号彻底隐藏切换入口。

### 问题 2：Fancy 原型画布（OpenAI Intelligent UI 风格）的前端沙盒技术选型
- **背景**：要让普通工具、个人追踪、复杂协作软件都能稳定达到极高视觉审美，需要确定允许原型代码使用哪一层前端设施。
- **可选方案**：
  - **方案 A（强烈建议，视觉上限最高）**：原型运行在受控同源隔离 `<iframe>` 中，由微内核本地离线预置 **Tailwind CSS 离线引擎 + 一套极轻量原生物理图标与 SVG 数据图表原语**（不连外网 CDN，离线独立应用也可随包导出），AI 只需专注空间排版、色彩节奏与交互质感；
  - **方案 B（最轻依赖）**：保持纯手写语义化 HTML + 原生 JS + AI 生成单个 `theme.css`（零额外样式运行时，但复杂仪表盘与动效精致度上限受大模型手写纯 CSS 的冗长度限制）。

### 问题 3：AI 动态设计出 SDLC 流程图后，开跑前是否需要人工确认流程本身？
- **背景**：在用户点击「生成正式应用」时，AI Process Designer 会动态拼出本次要跑的原子插件 DAG。
- **可选方案**：
  - **方案 A（按角色分层决策 — 建议）**：在**创造者视图**下，点击「确认生成应用」后底层直接按 AI 编排的最优 DAG 自动开工（不拿技术节点图烦扰小白）；只有在**开发者透镜**下，支持设置“生成前先暂停预览 DAG”，允许工程师手动拖拽增删节点或切换方法论后再点开跑；
  - **方案 B（强审阅制）**：无论哪个视图，正式构建前都先弹出一次可视化的“AI 本次拟采用工程流水线预览”，点击批准才启动；
  - **方案 C（全自动运行时可干预）**：一律直接开跑，运行中在开发者面板可实时暂停、编辑后续未跑节点或单节点重跑。

### 问题 4：极简工具（如计算器/纯展示计算页）是否豁免独立红队黑盒测试？
- **背景**：独立黑盒红队探针需要拉起进程并打 HTTP/数据库对抗用例，会增加约 15~30 秒与额外 Token；对于没有多角色、没有数据库账本的极简计算器是否有必要强制跑？
- **可选方案**：
  - **方案 A（AI 按风险自动裁剪 — 建议）**：交由 `AI Process Designer` 裁决——纯计算/单机小工具自动裁掉重量级 HTTP 红队，只保留 **`cdp-visual-audit` 内的公式边界与 UI 零报错断言**（耗时可压到极短）；一旦检测到多角色权限、配额扣减或历史费率账本，内核强制锁死必须挂载完整 `stage.redteam-blackbox`；
  - **方案 B（全量强制）**：任何正式交付物无论大小一律强制经过独立红队节点。

### 问题 5：商业化动态知识库（`PracticePack`）首批优先精耕的行业领域包
- **背景**：原有 `software_engineering_templates/` 共有 40 余份偏泛化的通用工程文档。v2 首批打算提炼并配齐红队探针的 **12~16 个高价值商业知识包**，您希望优先围绕哪几个垂直场景沉淀资产？
  - ① **通用账号安全与防刷防自赞包**（注册、权限隔离、不能给自己点赞/审批）；
  - ② **预约 / 借还 / 库存时间窗与配额扣减包**（先借后还、库存原子锁、超期规则）；
  - ③ **报价 / 计费 / 历史费率冻结与退款账本包**（单价快照、改价不追溯已确认账单）；
  - ④ **多级协同审批与状态流转审计包**（撤回条件、409 并发冲突、修改留痕）；
  - 或您心里已有首批打算重点对接/演示的特定行业方向？

### 问题 6：新微内核的代码落位策略
- **可选方案**：
  - **方案 A（强烈建议）**：新建干净的 **`code/agent-v2/`** 独立演进，完整封存保留 `code/agent-v1/` 作为基线对照组与演示兜底，彻底摆脱 139 个旧文件包袱；
  - **方案 B**：继续留在 `code/agent-v1/` 目录下通过环境变量开关做新旧内核替换。
