# AISEP 全链路项目指导包 $T_p^{(r)}$ 实证与稳定性消融报告

> **用途**：可直接用于论文 Evaluation 章节与项目负责人最终验收的一手实证报告。  
> **实测日期**：2026-12-29｜**模型**：真实 `deepseek-flash`（`api.deepseek.com`，无缓存独立冷启动）｜**总冷启动规模**：4 阶段 × 20 次 = **80 次独立冷启动**  
> **回滚安全标签**：`pre-guidance-stability-20261229`（指向基线提交 `dccad37f`）｜**关键落地提交**：`a4ab6a28`、`99b1aeee`  
> **数据完整性声明**：本报告所有指标均与仓库原始实测产物 1-to-1 核验，未修改任何源码、未触碰生产端口 `:4318` 与 `.env`，零凭空估算。

---

## 1. 一页核心结论

**一句话成果**：在不改动原有 59 份工程模板与 18 份工程实践任何一字节（**0 字节差异**）的前提下，我们将论文定义的全链路项目指导包 $T_p^{(r)}$ 完整贯通至 Module A（澄清、契约、独立核验、原生 UI 模式）、Module B/C（过程规划、`boundPractices`、Eq. 16 任务拆解、Eq. 18 $E_{\text{template}}$ 依赖边）、Stage 4 交付交接与 React Studio 开发者版；在 80 次真实 `deepseek-flash` 无缓存冷启动消融（`N=10 × 2`）中，**4 维稳定性指标 100% 超过目标门禁**，其中严格 4D 联合稳定率由基线 **25.0%** 跃升至 **90.0%**（**+65.0 pp / 3.6×**），4D 综合均值由 **70.00%** 跃升至 **95.63%**（**+25.63 pp**），同时平均墙钟耗时下降 **19.2%**、平均 Token 消耗下降 **6.5%**、输出截断次数下降 **83.3%**，全量回归 **1259/1259 PASS**、真 Chromium 1440×900 / 1280×800 双分辨率终审 **0 错误 / 0 溢出**。

### 关键基线与提交谱系

| 节点 | Git 引用 | 核心内容 | 变更规模 |
| :--- | :--- | :--- | :--- |
| **安全回滚基线** | Tag `pre-guidance-stability-20261229` (`dccad37f`) | Epoch 5 完成态，全量回归 `1231/1231 PASS`；作为 Baseline 消融对照基准 | 基线对照 |
| **全链路指导包主提交** | Commit `a4ab6a28` | `feat(guidance): wire full-pipeline T_p^(r) ProjectGuidancePack across Module A/B/C, UI patterns & Studio` | 30 文件，`+5592 / -138` |
| **稳定性收敛终审提交** | Commit `99b1aeee` | `fix(stability): prevent flat subsystem backfill, add intake 300s timeout, lock surgical effort, close blind-audit fallback` | 12 文件，`+1038 / -47` |

### 4 维稳定率跃升总览（`Baseline dccad37f` → `After-Final 99b1aeee`，Overall `N=20`）

| 评估维度 | 核心指标 | 目标门禁 | Baseline (`dccad37f`) | After-Final (`99b1aeee`) | 绝对跃升 | 达标判定 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **Dim 1：端到端执行** | 一次冷启动成功率 `successRate` | ≥ 90% | 75.0% (15/20) | **95.0%** (19/20) | **+20.0 pp** | PASS |
| **Dim 1：零重试率** | `zeroRetryRate`（0 次模型重试） | 观察指标 | 20.0% (4/20) | **40.0%** (8/20) | **+20.0 pp** | 显著改善 |
| **Dim 2：路由与澄清** | 路由元组众数一致率 `routeConsistency` | ≥ 90% | 90.0% (18/20) | **100.0%** (20/20) | **+10.0 pp** | PASS |
| **Dim 3：黑盒业务语义** | 独立裁判 14/14 满分率 `strict100Rate` | ≥ 80% | 75.0% (15/20) | **95.0%** (19/20) | **+20.0 pp** | PASS |
| **Dim 3：防降智下限** | 最差 2 次均值 `worst2PassRate` | 不低于基线 | 50.0% | **75.0%** | **+25.0 pp** | PASS |
| **Dim 4：视觉壳层** | `visualShellConsistency` | ≥ 80% | 45.0% | **95.0%** | **+50.0 pp** | PASS |
| **Dim 4：布局结构** | `layoutStructConsistency` | ≥ 80% | 35.0% | **90.0%** | **+55.0 pp** | PASS |
| **Dim 4：UI 联合一致** | `uiCombinedConsistency` | 综合观察 | 25.0% | **90.0%** | **+65.0 pp** | 跃升 3.6× |
| **4D 严格联合稳定** | `strictJoint4DRate`（四维同时命中） | 综合核心 | 25.0% (5/20) | **90.0%** (18/20) | **+65.0 pp (3.6×)** | 跃升 3.6× |
| **4D 综合均值** | `compositeMean4DRate` | 综合核心 | 70.00% | **95.63%** | **+25.63 pp** | 跃升显著 |
| **成本与稳定性副指标** | 平均墙钟耗时 / 平均 Token / 截断数 | 不恶化 | 258.9s / 114,217 / 6 次 | **209.2s / 106,788 / 1 次** | **-19.2% / -6.5% / -83.3%** | 三降共赢 |

---

## 2. 论文公式逐项兑现矩阵（Eq. 1 / Eq. 2 / §3.4 / Eq. 16 / Eq. 18 $E_{\text{template}}$ / §5.3）

对照 [论文 AISEP.pdf](file:///e:/AISEP_New/paper/AISEP.pdf)，本轮实现将共享知识库 $L^{(v)}$、轮次项目指导包 $T_p^{(r)}$、四级权威优先级、Module B 过程规划、Module C 任务拆解与模板依赖边 $E_{\text{template}}$ 以及受审核共享库演化全部以确定性纯代码与原子 JSON 落盘形式兑现，**零新增运行时模型调用**。

### 2.1 公式与代码落地逐项对照表

| 论文条款 / 公式 | 形式化定义与工程语义 | 核心代码落地入口 | 关键机制与实测验证 |
| :--- | :--- | :--- | :--- |
| **Eq. (1)**<br>静态共享库检索与组装 $T_p^{(r_0)}$ | $T_p^{(r_0)} = \text{Retrieve}(L^{(v)}, R_p^{(0)}, M_p)$：从不可变共享工程库 $L^{(v)}$（59 模板 + 18 实践 + 4 UI 实践 + 5 UI 模式卡 + 13 Skills）确定性组装项目级指导包 `aisep-guidance-pack/1` | [template-index.mjs](file:///e:/AISEP_New/code/server/knowledge/template-index.mjs)、[ui-pattern-library.mjs](file:///e:/AISEP_New/code/server/knowledge/ui-pattern-library.mjs)、[guidance-pack.mjs](file:///e:/AISEP_New/code/server/knowledge/guidance-pack.mjs) | 启动只读解析 59 模板（A=8 / B=15 / C=14 / D=12 / E=10，含 25 Module A + 33 Module B/C + 1 份 `mobile_app` 强制排除出自动选择），33 条额外条款，`runnable_acceptance` 解析 R1–R8；输出带 `packHash`（SHA-256）的纯 JSON 切片，受控字符预算（`intakeChecks` ≤500、`contractRules` ≤900、`wavePlan` ≤300、`verificationChecks` ≤900、`uiHints` ≤500）。覆盖于 [guidance-pack.test.mjs](file:///e:/AISEP_New/code/kernel/test/guidance-pack.test.mjs)。 |
| **Eq. (2)**<br>项目级局部适配 $T_p^{(r+1)}$ | $T_p^{(r+1)} = \text{Adapt}(T_p^{(r)}, R_p^{(r)}, W_p^{(r)}, F_p^{(r)})$：基于正式 AISEP-RDL $M$ 计算三态差异（`covered` / `missing` / `conflict`），沉淀项目局部规则（L3）并递增轮次 $r$ | [practice-adaptation.mjs](file:///e:/AISEP_New/code/server/knowledge/practice-adaptation.mjs)、[guidance-pack.mjs](file:///e:/AISEP_New/code/server/knowledge/guidance-pack.mjs)、[kernel-knowledge-library.mjs](file:///e:/AISEP_New/code/server/core/kernel-knowledge-library.mjs) | `computePracticeDiff` 基于 $M$ 精确检查多角色授权、数值不变量、状态守卫、表现层绑定 $\beta_P$、质量契约 $K$ 与编译缺口；项目局部适配仅写入该项目 `<projectDir>/kernel/guidance-pack.json`，与共享库 $L^{(v)}$ 严格隔离；只读 GET 接口（`readOrAssembleGuidancePack`）绝不写盘。 |
| **§3.4**<br>Module A 需求澄清、契约生成、独立核验与原生表现层 $P$ | 将 $T_p^{(r)}$ 切片注入产品复核、冷启动分波、契约起草、独立验收反例、原生 UI 表现层生成，严格遵守 L1 > L2 > L3 > L4 | [guidance-prompt.mjs](file:///e:/AISEP_New/code/kernel/gen/guidance-prompt.mjs)、[product-intake.mjs](file:///e:/AISEP_New/code/kernel/gen/product-intake.mjs)、[cold-start-decomposer.mjs](file:///e:/AISEP_New/code/kernel/gen/cold-start-decomposer.mjs)、[plan-and-revise.mjs](file:///e:/AISEP_New/code/kernel/gen/plan-and-revise.mjs)、[expectation.mjs](file:///e:/AISEP_New/code/kernel/gen/expectation.mjs)、[presentation-gen.mjs](file:///e:/AISEP_New/code/kernel/gen/presentation-gen.mjs)、[ui-pipeline.mjs](file:///e:/AISEP_New/code/kernel/gen/ui-pipeline.mjs)、[presentation.mjs](file:///e:/AISEP_New/code/kernel/dsl/presentation.mjs) | 5 张可组合桌面 UI 模式卡（[1.0.0.json](file:///e:/AISEP_New/code/software_engineering_templates/ui-patterns/1.0.0.json)，经 [manifest.json](file:///e:/AISEP_New/code/software_engineering_templates/ui-patterns/manifest.json) 启动同步 SHA-256 校验）从形式化指标 $M$ 确定性选择基准壳层；`99b1aeee` 进一步防止扁平模式（`role-workflow-review` 等）误回填子系统、增加 `intake` 300s 超时保护、锁定 surgical 阶段的 effort 档位并关闭盲审回退缺口。覆盖于 [guidance-module-a.test.mjs](file:///e:/AISEP_New/code/kernel/test/guidance-module-a.test.mjs)。 |
| **Module B & Eq. (16)**<br>过程规划与任务拆解 | 基于 $M$ 做 7 维项目画像、受控方法论选择、阶段实践绑定 `boundPractices`，并将任务验收准则与交付证据注入任务树且保持对象覆盖率 $\Gamma = 1.0$ | [process-planner.mjs](file:///e:/AISEP_New/code/kernel/orchestration/process-planner.mjs)、[task-decomposer.mjs](file:///e:/AISEP_New/code/kernel/orchestration/task-decomposer.mjs) | `selectMethodology` 接受来自 $T_p^{(r)}$ 的 `methodologySignals`，但总加权严格封顶 `MAX_METHODOLOGY_GUIDANCE_BOOST = 2`（防止 L3 越权推翻形式化画像）；`bindStagePractices` 将模板、实践、UI 实践、L3 局部规则和 L4 演进规则按阶段绑定为 `boundPractices`；`decomposeTasks` 注入去重 `acceptanceCriteria`、`templateGuidanceRefs` 与至多 3 条 `deliveryEvidence`，且严格维持覆盖率 `coverage.ratio === 1`。 |
| **Eq. (18) $E_{\text{template}}$**<br>依赖图模板先序边 | $G = (T, E),\; E = E_{\text{artifact}} \cup E_{\text{stage}} \cup E_{\text{template}} \cup E_{\text{gate}} \cup E_{\text{ambiguity}} \cup E_{\text{resource}}$ | [dependency-resolver.mjs](file:///e:/AISEP_New/code/kernel/orchestration/dependency-resolver.mjs)、[workflow-compiler.mjs](file:///e:/AISEP_New/code/kernel/orchestration/workflow-compiler.mjs)、[execution-core.mjs](file:///e:/AISEP_New/code/kernel/orchestration/execution-core.mjs) | 从 `slices.processHints.templateEdges` 解析组件级/任务级先序边并打标 `sourceId`/`sourceIds`；若端点在轻量项目中未激活，则记入 `diagnostics.skippedTemplateEdges` 而**绝不虚构任务**；若模板边引入环，Kahn 拓扑排序严格报错 `acyclic: false`、`CYCLE_DETECTED`，**绝不静默丢边**；未传 `guidancePack` 时保持与基线字节级兼容。 |
| **§5.3 & Stage 4 Handoff**<br>受审核共享库演化与可溯源交付 | 共享库 $L^{(v)} \to L^{(v+1)}$ 只能经候选提案与显式人工审核晋升；交付包 `aisep-handoff/1` 同步固化 `guidance-pack.json` 与 `HANDOFF.md` §6.5 | [practice-adaptation.mjs](file:///e:/AISEP_New/code/server/knowledge/practice-adaptation.mjs)、[handoff.mjs](file:///e:/AISEP_New/code/kernel/export/handoff.mjs)、[KernelLibrary.jsx](file:///e:/AISEP_New/code/studio-prototype/src/KernelLibrary.jsx)、[index.mjs](file:///e:/AISEP_New/code/server/index.mjs) | `proposeLibraryCandidate` / `reviewLibraryCandidate` 强制隔离项目局部适配与共享库升级；Stage 4 Handoff 写出 `handoff/guidance-pack.json` 与 `HANDOFF.md` §6.5（含命中模板、$E_{\text{template}}$ 边与交付证据），同时保证 `release-manifest.json` **逐字节不变**且 `inspectRelease().integrity === 'verified'`。覆盖于 [guidance-module-bc.test.mjs](file:///e:/AISEP_New/code/kernel/test/guidance-module-bc.test.mjs) 与 [guidance-library-ui.test.mjs](file:///e:/AISEP_New/code/studio-prototype/tests/guidance-library-ui.test.mjs)。 |

### 2.2 源资产不可变守卫与四级权威优先级

1. **不可变资产 0 字节变更守卫**：
   - `git diff pre-guidance-stability-20261229..HEAD -- code/software_engineering_templates/catalog.json code/software_engineering_templates/registry.json code/software_engineering_templates/practices/ 'code/software_engineering_templates/*_template.md'` 输出精确为 **0 字节**。
   - [guidance-pack.test.mjs](file:///e:/AISEP_New/code/kernel/test/guidance-pack.test.mjs) 对 [registry.json](file:///e:/AISEP_New/code/software_engineering_templates/registry.json) 中全部 **59 份** `*_template.md` 逐文件重算 SHA-256，与 `sourceHash` 100% 逐字节一致；[catalog.json](file:///e:/AISEP_New/code/software_engineering_templates/catalog.json) 与 18 份工程实践均保持原样只读。
   - [domain-guard.test.mjs](file:///e:/AISEP_New/code/kernel/test/domain-guard.test.mjs) **6/6 PASS**，确保全链路零行业硬编码分支，全部规则来源于通用领域知识层与形式化结构 $M$。
2. **L1 > L2 > L3 > L4 四级权威优先级（`GUIDANCE_PRECEDENCE`）**：
   - 在 [guidance-pack.mjs](file:///e:/AISEP_New/code/server/knowledge/guidance-pack.mjs) 与 [guidance-prompt.mjs](file:///e:/AISEP_New/code/kernel/gen/guidance-prompt.mjs) 中刚性定义为：`L1:user_text > L2:user_answers > L3:guidance_pack_Tp > L4:reversible_model_defaults`。
   - **防幻觉约束**：所有注入至 Module A 的 L3 规则均显式禁止模型凭 L3 虚构用户原话未提及的实体、流程或伪造 `sources` 引用。
   - **L1 风格解锁（`lockShell`）**：当用户原话未显式指定视觉风格时，`selectUiPattern` 设 `lockShell = true` 锁定确定性商业桌面壳层；一旦用户原话包含显式配色/导航/主题指令（中英文正则及十六进制色值），立即置 `userExplicitStyle = true`、`lockShell = false`，无条件让位给 L1。

### 2.3 Module B/C 真实 `boundPractices` 与 $E_{\text{template}}$ 实测结果

- **确定性单元测试验证（[guidance-module-bc.test.mjs](file:///e:/AISEP_New/code/kernel/test/guidance-module-bc.test.mjs)）**：
  - 在多角色审批规格下，`compileProcessPlan` 输出按 5 阶段对齐的 `boundPractices`（`requirement` 绑定 `security_review` + `role-visibility-check` + `local-audit-rule`；`implementation` 绑定 `data_model` + `role-handoff`；`verification` 绑定 `v_model` + `security_review`），方法论加权净增 `2`（精准受限于上限 `<= 2`）。
  - `resolveDependencies` 真实注入 3 条活跃 $E_{\text{template}}$ 边：`TASK-ARCH-003 -> TASK-QA-002`（`sourceId: security_review`）、`TASK-ARCH-001 -> TASK-QA-001`（`sourceId: data_model`）、`TASK-REQ-001 -> TASK-QA-001`（`sourceId: v_model`）；在单人紧凑规格下跳过 2 条未激活端点边记入 `skippedTemplateEdges` 且任务数保持 `6`（零虚构任务）；在反向环路测试中准确检出 `acyclic: false`、`CYCLE_DETECTED` 并阻断派发（`dispatchable: false`）。
- **Studio 真实 ERP 项目实测（`p_20261228_796a40`，见 [tp-final-e2e-gate.json](file:///C:/Users/MoreYoung/.gemini/antigravity/brain/9eee1095-24a0-4294-8329-9ac6fa92b64b/scratch/tp-final-e2e-gate.json)）**：
  - 自动组装 `T_p^(r0) · 规格 V2 · SHA-256 cbe8802aff00`，L1 挂载 `59 模板 · 18 实践 · 4 UI · 5 模式卡`，L2 命中 `6 模板 · 6 实践 · 4 UI (模式卡 multi-subsystem-platform · 排除 0)`。
  - 5 处全链路生效矩阵真实渲染为：`Module A-1 澄清复核: 生效 · 3 项`、`Module A-2 契约起草: 生效 · 6 项`、`Module A-3 独立验收: 生效 · 6 项`、`Module A-4 原生 UI 模式 (multi-subsystem-platform): 生效 · 8 项`、**`Module B/C 过程与 E_template: 生效 · 19 项 (5 条规划边)`**。

---

## 3. `N=10 × 2` 无缓存稳定性消融对比总表（80 次真实 `deepseek-flash` 独立冷启动实测历程）

### 3.1 实验协议与对照严格性

- **脚本与样本一字未改**：4 个阶段全程使用同一份只读基准脚本 [run-stability-ablation.mjs](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/run-stability-ablation.mjs) 与完全一致的 2 个高复杂度中文自然语言需求提示词（`concurrency=4`，每样本 `N=10`，每阶段 `20` 次，总计 **80 次**真实冷启动）：
  - **Sample 1**：二手手机质检与双人独立复核系统（论文 §4 核心案例：4 角色、4 实体、双盲隔离、同人禁重提、分歧仲裁、终态锁证据、未批准禁交付，配 14 项独立黑盒裁判断言）。
  - **Sample 2**：6 实体 4 角色采销存原子 ERP（Epoch 4 Tier 3：6 实体、4 角色、跨表原子入库累库存、发货扣库存且库存不足必须拒绝且零写入，配 14 项独立黑盒裁判断言）。
- **零缓存冷启动隔离**：每次 run 在 `$env:TEMP` 下创建全新隔离工作区与随机端口 `:0` 独立 Studio/Kernel 服务，不共享数据库、不共享上下文、不复用任何产物，且每阶段开头均执行 DeepSeek `seed=42` 探针确认服务端模型与指纹一致（`model=deepseek-flash`，`httpStatus=200`，`systemFingerprint=73542ed2c8053d571c85d712aa4ac397`）。
- **四阶段实测原始 JSON 证据**：
  1. **Baseline (`dccad37f`)**：[baseline-n10.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/baseline-n10.json)（`02:26:28Z – 02:48:52Z`，约 22m24s）
  2. **After-R1 (`a4ab6a28`)**：[after-n10.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/after-n10.json)（`03:07:12Z – 03:33:20Z`，约 26m08s）
  3. **After-R2（稳定性首轮补丁预验）**：[after-n10-v2.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/after-n10-v2.json)（`03:46:27Z – 04:05:56Z`，约 19m29s；记录 `gitHead=a4ab6a28` 工作区补丁态，随后与扁平子系统防回填、effort 锁定等一并提交为 `99b1aeee`）
  4. **After-Final (`99b1aeee`)**：[after-n10-final.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/after-n10-final.json)（`04:12:33Z – 04:31:31Z`，约 18m58s，干净提交终审）

### 3.2 Overall（Sample 1 + Sample 2 均值，每阶段 `N=20`）4 维消融总表

| 指标 | Baseline (`dccad37f`) | After-R1 (`a4ab6a28`) | After-R2 (`v2`) | After-Final (`99b1aeee`) | Baseline → Final 变化 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Dim 1: `successRate`**（一次成功率） | 75.0% (15/20) | 80.0% (16/20) | 95.0% (19/20) | **95.0%** (19/20) | **+20.0 pp** |
| **Dim 1: `zeroRetryRate`**（零重试率） | 20.0% (4/20) | 50.0% (10/20) | 30.0% (6/20) | **40.0%** (8/20) | **+20.0 pp** |
| **Dim 2: `routeConsistency`**（路由一致率） | 90.0% | 100.0% | 100.0% | **100.0%** | **+10.0 pp** |
| **Dim 3: `strict100Rate`**（14/14 语义满分率） | 75.0% (15/20) | 80.0% (16/20) | 95.0% (19/20) | **95.0%** (19/20) | **+20.0 pp** |
| **Dim 3: `worst2PassRate`**（最差 2 次均值） | 50.0% | 50.0% | 75.0% | **75.0%** | **+25.0 pp** |
| **Dim 4: `visualShellConsistency`**（视觉壳层一致） | 45.0% | 80.0% | 95.0% | **95.0%** | **+50.0 pp** |
| **Dim 4: `layoutStructConsistency`**（布局结构一致） | 35.0% | 55.0% | 75.0% | **90.0%** | **+55.0 pp** |
| **Dim 4: `uiCombinedConsistency`**（UI 联合一致） | 25.0% | 55.0% | 75.0% | **90.0%** | **+65.0 pp** |
| **Overall: `strictJoint4DRate`**（严格 4D 联合） | 25.0% (5/20) | 55.0% (11/20) | 75.0% (15/20) | **90.0%** (18/20) | **+65.0 pp (3.6×)** |
| **Overall: `compositeMean4DRate`**（4D 综合均值） | 70.00% | 81.87% | 93.75% | **95.63%** | **+25.63 pp** |

### 3.3 Sample 1（论文 §4 二手手机双盲质检，`N=10`）分阶段明细

| 指标 | Baseline (`dccad37f`) | After-R1 (`a4ab6a28`) | After-R2 (`v2`) | After-Final (`99b1aeee`) | 阶段关键演进 |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `successRate` | 50.0% (5/10) | 60.0% (6/10) | 90.0% (9/10) | **90.0%** (9/10) | **+40.0 pp** |
| `zeroRetryRate` | 0.0% (0/10) | 30.0% (3/10) | 0.0% (0/10) | **10.0%** (1/10) | +10.0 pp |
| 失败错误码分布 | `NO_PRESENTATION`: 2<br>`UNVERIFIED_CHANGE`: 3 | `MODEL_ERROR`: 1<br>`UNVERIFIED_CHANGE`: 3 | `UNVERIFIED_CHANGE`: 1 | `CONTRACT_INVALID`: 1 | `NO_PRESENTATION` 与 `UNVERIFIED_CHANGE` 全部清零 |
| `routeConsistency` | 80.0%（`[0,true,1]`:8, `[0,true,2]`:2） | 100.0%（`[0,true,1]`:10） | 100.0%（`[0,true,1]`:10） | **100.0%**（`[0,true,1]`:10） | **+20.0 pp**，彻底消除分波漂移 |
| `strict100Rate`（14/14） | 50.0% (5/10) | 60.0% (6/10) | 90.0% (9/10) | **90.0%** (9/10) | **+40.0 pp**（成功内 `9/9=100%`） |
| `worst2PassRate` | 0.0% | 0.0% | 50.0% | **50.0%** | **+50.0 pp**（防降智下限大幅上移） |
| `enumSignatureConsistency` | 50.0% | 60.0% | 90.0% | **90.0%** | **+40.0 pp**（成功内枚举签名 100% 一致） |
| `contractShapeConsistency` | 10.0% | 10.0% | 20.0% | **20.0%** | 等价建模自由度（见 §5.1 说明） |
| `visualShellConsistency` | 20.0%（漂移 3 种壳层） | 60.0% | 90.0% | **90.0%**（`clean-saas/indigo/comfortable`） | **+70.0 pp**（成功内 `9/9=100%`） |
| `layoutStructConsistency` | 20.0% | 30.0% | 50.0% | **90.0%**（`["sidebar",4,0,true,true]`） | **+70.0 pp**（较 V2 +40 pp，成功内 `9/9=100%`） |
| `uiCombinedConsistency` | 0.0% | 30.0% | 50.0% | **90.0%** | **+90.0 pp**（从 0 跃升至 90%） |
| `strictJoint4DRate` | 0.0% (0/10) | 30.0% (3/10) | 50.0% (5/10) | **90.0%** (9/10) | **+90.0 pp** |
| `compositeMean4DRate` | 50.00% | 66.25% | 87.50% | **92.50%** | **+42.50 pp** |

### 3.4 Sample 2（6 实体 4 角色采销存原子 ERP，`N=10`）分阶段明细

| 指标 | Baseline (`dccad37f`) | After-R1 (`a4ab6a28`) | After-R2 (`v2`) | After-Final (`99b1aeee`) | 阶段关键演进 |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `successRate` | 100.0% (10/10) | 100.0% (10/10) | 100.0% (10/10) | **100.0%** (10/10) | 40/40 保持 100% 零失败 |
| `zeroRetryRate` | 40.0% (4/10) | 70.0% (7/10) | 60.0% (6/10) | **70.0%** (7/10) | **+30.0 pp** |
| `routeConsistency` | 100.0% | 100.0% | 100.0% | **100.0%** | 40/40 锁定 `[0,true,1]` |
| `strict100Rate`（14/14） | 100.0% (10/10) | 100.0% (10/10) | 100.0% (10/10) | **100.0%** (10/10) | 40/40 全部 `14/14` 零降智 |
| `worst2PassRate` | 100.0% | 100.0% | 100.0% | **100.0%** | 始终满格 100% |
| `enumSignatureConsistency` | 100.0% | 100.0% | 100.0% | **100.0%** | 40/40 枚举签名唯一 |
| `contractShapeConsistency` | 10.0% | 20.0% | 20.0% | **20.0%** | +10.0 pp |
| `visualShellConsistency` | 70.0%（漂移 4 种配色） | 100.0% | 100.0% | **100.0%**（`compact-erp/blue/compact`） | **+30.0 pp**，三轮连续 10/10 锁定 |
| `layoutStructConsistency` | 50.0% | 80.0% | 100.0% | **90.0%**（9/10 `["sidebar",6,3,true,true]`） | **+40.0 pp**（仅 #2 为 `subsystemCount=0`） |
| `uiCombinedConsistency` | 50.0% | 80.0% | 100.0% | **90.0%** | **+40.0 pp** |
| `strictJoint4DRate` | 50.0% (5/10) | 80.0% (8/10) | 100.0% (10/10) | **90.0%** (9/10) | **+40.0 pp** |
| `compositeMean4DRate` | 90.00% | 97.50% | 100.00% | **98.75%** | **+8.75 pp** |

### 3.5 防降智证明（最差 2 次质量下限与全 80 次黑盒行为审计）

为了防止“通过放松语义校验或削弱建模复杂度来虚高稳定率”，本基准采用**独立自适应 SQLite/HTTP 黑盒裁判**对每一次生成的真实运行原型执行 14 项业务、越权拒绝、双盲/原子扣减不变量测试：

- **零语义退化铁证**：4 阶段共 80 次独立冷启动中，所有成功产出原型的 **69 次运行**（Baseline 15 + R1 16 + R2 19 + Final 19）全部取得 **`14/14`（100.0%）** 满分；不存在任何“勉强成功但漏掉双盲/扣减/越权约束”的伪成功样本。
- **下限显著抬升**：Overall `worst2PassRate` 由 Baseline 的 **50.0%** 跃升至 Final 的 **75.0%**（**+25.0 pp**），其中 Sample 1 的 `worst2PassRate` 由 **0.0%**（原 5 次失败拉低后 2 名全为 0）跃升至 **50.0%**（`sortedPassRates: [0, 1, 1, 1, 1, 1, 1, 1, 1, 1]`），Sample 2 始终保持 **100.0%**。

### 3.6 耗时、调用次数、重试、Token 与输出截断成本对比

| 阶段 | 范围 | 平均墙钟耗时 (s) | 最大墙钟耗时 (s) | 平均模型调用 | 平均重试次数 | 平均总 Token | 20 次累计总 Token（Prompt / Completion / Reasoning） | 输出截断次数（涉及 run 数） |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Baseline (`dccad37f`)** | S1 / S2<br>**Overall** | 315.0 / 202.8<br>**258.9** | 527.4 / 306.5<br>527.4 | 6.90 / 4.70<br>**5.80** | 2.30 / 0.70<br>**1.50** | 139,497 / 88,937<br>**114,217** | **2,284,341**<br>(773,151 / 1,511,190 / 1,011,388) | **6 次** (4 runs)<br>S1:6 / S2:0 |
| **After-R1 (`a4ab6a28`)** | S1 / S2<br>**Overall** | 334.1 / 232.1<br>**283.1** | 520.9 / 309.2<br>520.9 | 5.20 / 4.30<br>**4.75** | 1.40 / 0.30<br>**0.85** | 95,016 / 80,086<br>**87,551** | **1,751,015**<br>(588,722 / 1,162,293 / 768,010) | **2 次** (2 runs)<br>S1:2 / S2:0 |
| **After-R2 (`v2`)** | S1 / S2<br>**Overall** | 248.7 / 185.7<br>**217.2** | 353.2 / 247.2<br>353.2 | 6.60 / 4.40<br>**5.50** | 2.60 / 0.40<br>**1.50** | 123,072 / 80,211<br>**101,641** | **2,032,823**<br>(759,544 / 1,273,279 / 816,778) | **5 次** (5 runs)<br>S1:5 / S2:0 |
| **After-Final (`99b1aeee`)** | S1 / S2<br>**Overall** | 259.4 / 159.1<br>**209.2** | 395.9 / 263.7<br>395.9 | 6.50 / 4.30<br>**5.40** | 2.70 / 0.30<br>**1.50** | 134,717 / 78,859<br>**106,788** | **2,135,764**<br>(806,484 / 1,329,280 / 855,793) | **1 次** (1 run)<br>S1:1 / S2:0 |
| **Baseline → Final 变化** | **Overall** | **-19.2%** | **-24.9%** | **-6.9%** | 持平 (0.00) | **-6.5%** | **-6.5%**（节省 148,577 tokens） | **-83.3%**（6→1 次） |

> **演进因果归因**：  
> - **R1 (`a4ab6a28`)**：$T_p^{(r)}$ 与 UI 模式库介入后，立刻消灭了基线的 `NO_PRESENTATION`（2→0）、将路由一致率锁至 `100%`、将 `visualShellConsistency` 从 `45%` 推升至 `80%`（S2 达 `100%`）；但 S1 仍受限于双盲独立验证回退与子系统漂移。  
> - **R2 (`v2`)**：增强契约自检与独立验收稳定性后，S1 成功率由 `60% → 90%`，S2 首次达成 `strictJoint4DRate = 100%`；但 S1 因 `role-workflow-review` 扁平模式偶发回填子系统（`subsystemCount` 在 0/1/2/3 间抖动），导致 S1 `layoutStruct` 停留在 `50%`，且出现 5 次截断。  
> - **Final (`99b1aeee`)**：精准阻断扁平模式子系统误回填、增加 `intake` 300s 超时守卫、锁定 surgical 阶段 effort 档位并关闭盲审回退漏洞后，S1 `layoutStruct` 一举从 `50% → 90%`（**成功 run 内 9/9 = 100% 完全锁定**），总输出截断从 `5 次 → 1 次`，Overall 严格 4D 联合稳定率跃升至 **`90.0%`**。

---

## 4. 全量回归与真 Chromium 开发者版 $T_p^{(r)}$ 面板终审证据

所有发布门禁与双分辨率浏览器终审均在干净提交 `99b1aeee` 上执行，完整结构化快照固化于 [tp-final-e2e-gate.json](file:///C:/Users/MoreYoung/.gemini/antigravity/brain/9eee1095-24a0-4294-8329-9ac6fa92b64b/scratch/tp-final-e2e-gate.json)（隔离副本端口 `:4339`，测试结束后进程与临时目录已完全清理，生产端口 `:4318` 与 `.env` 零触碰）。

### 4.1 5 项自动化与浏览器终审门禁总览

| 门禁编号 | 核验项 | 精确结果 | 判定 |
| :---: | :--- | :--- | :---: |
| **Gate 1** | 源资产零篡改（59 模板 & 18 实践） | `git diff pre-guidance-stability-20261229..HEAD` 差异 **0 字节** | PASS |
| **Gate 2** | 静态守卫（无领域分支 & 主管线行数） | [domain-guard.test.mjs](file:///e:/AISEP_New/code/kernel/test/domain-guard.test.mjs) **6/6 PASS** (`EXIT=0`)；[pipeline.mjs](file:///e:/AISEP_New/code/kernel/gen/pipeline.mjs) = **837 行**（上限 `< 900`） | PASS |
| **Gate 3** | 全量自动化测试 `npm test`（`e:/AISEP_New/code`） | **`EXIT=0`，1259/1259 PASS，0 FAIL，0 SKIPPED**<br>（Kernel/Server `1156/1156` 耗时 `77.20s` + `studio-prototype` `103/103` 耗时 `13.31s`；较基线 `1231` 净增 **28 项**全链路指导包专项测试） | PASS |
| **Gate 4** | 前端生产构建 `npm run build`（`code/studio-prototype`） | **`EXIT=0`，0 错误**（4655 modules，Vite 构建 `5.60s`，Sites 与 offline 单文件构建均完整就绪） | PASS |
| **Gate 5** | 真 Chromium 双分辨率端到端终审（`1440×900` & `1280×800`） | 双分辨率均 **0 console error / 0 pageerror / 0 HTTP 404/5xx / 0 自动模型调用 / 0px 水平溢出** | PASS |

### 4.2 真 Chromium 用户版零回归与开发者版 $T_p^{(r)}$ 面板逐项实测（项目 `p_20261228_796a40`）

| 视图与检查项 | 1440×900 实测值 | 1280×800 实测值 | 结论 |
| :--- | :--- | :--- | :---: |
| **用户版三栏布局** | 左 `228px` + 中 `425px` + 右 `788px`，`0px` 溢出 | 左 `202px` + 中 `378px` + 右 `700px`，`0px` 溢出 | PASS |
| **顶栏状态与原生样式覆盖** | `已导出 V2` `0px` 溢出；原生标题 `物料台账` = `rgb(15, 118, 110)` (`#0f766e`) | `已导出 V2` `0px` 溢出；原生标题 `物料台账` = `rgb(15, 118, 110)` (`#0f766e`) | PASS |
| **权限隔离实测** | 切换 `sales-1`（许言·销售员）只读视图，越权新建按钮 = **0** | 切换 `sales-1`（许言·销售员）只读视图，越权新建按钮 = **0** | PASS |
| **架构蓝图（Graph）折叠/展开** | 展开 3 子系统 `28` SVG paths → 折叠 3/3 `10` paths → 再展开 `28` paths；**0 碰撞 / 0 裁切** | 展开 3 子系统 `28` SVG paths → 折叠 3/3 `10` paths → 再展开 `28` paths；**0 碰撞 / 0 裁切** | PASS |
| **开发者版「指导包 $T_p$」面板** | `T_p^(r0) · 规格 V2 · SHA-256 cbe8802aff00`；L1–L4 4 卡溯源条（L1=`59 模板 · 18 实践 · 4 UI · 5 模式卡`）；5 处生效矩阵（A-1:3 / A-2:6 / A-3:6 / A-4:8 / B/C `E_template`:19 含 5 条规划边）；16 条命中溯源明细；`0px` 溢出 | L1–L4 4 卡完整、5 处生效矩阵完整、`0px` 溢出 | PASS |
| **开发者版「实践全库」目录与搜索** | 3 标签页与实时筛选正常：`工程实践 (18+4)` (`22→2→22`, 搜“权限”) / `工程模板 (59)` (`59→1→59`, 搜“inventory”) / `UI 模式卡 (5)` (`5→1→5`, 搜“ledger”)；`0px` 溢出 | 3 标签页与搜索筛选结果完全一致，`0px` 溢出 | PASS |

### 4.3 真 Chromium 终审截图证据

- **1440×900 开发者版「指导包 $T_p$」面板、L1–L4 溯源条与 5 处全链路生效矩阵**：[final-1440-tp-guidance-panel.png](file:///C:/Users/MoreYoung/.gemini/antigravity/brain/062f5544-1139-4865-8b2c-cfc2445a0566/final-1440-tp-guidance-panel.png)
- **1440×900 开发者版「实践全库」与 59 份只读工程模板目录**：[final-1440-template-catalog.png](file:///C:/Users/MoreYoung/.gemini/antigravity/brain/062f5544-1139-4865-8b2c-cfc2445a0566/final-1440-template-catalog.png)

---

## 5. 诚实边界与一键复现命令

### 5.1 诚实边界与残留现象（论文 Limitations / Threats to Validity 可直接引用）

1. **高复杂状态机场景下仍存在约 5%–10% 的单次失败残余**：
   - 在 Final (`99b1aeee`) 轮次中，虽然此前最主要的 `UNVERIFIED_CHANGE` 与 `NO_PRESENTATION` 已全部清零，但 `sample1_phone_qc #3` 仍发生 1/10 次 `CONTRACT_INVALID`（`contract` 阶段 2 次调用均未通过静态语义校验，0 截断，当前工作版与输入被安全保留）。在 R2 轮次中也曾观测到 1/10 次 `UNVERIFIED_CHANGE`。这表明在 `deepseek-flash` 规模模型上，面对双盲隔离与多态终裁组合约束时，单轮自动生成仍有约 ~5%–10% 的尾部校验失败概率，需由现有安全恢复机制交由用户重试或微调。
2. **极低概率单次截断与长尾延迟**：
   - 全 20 次 Final 冷启动中，`sample1_phone_qc #5` 在 `contract` 阶段触发唯一 1 次输出截断（较 Baseline 6 次大幅下降 83.3%）。尽管重试自愈使其最终以 `14/14` 满分和众数 UI 指纹通过，但单次墙钟耗时被拉长至 `395.9s`（高于 S1 均值 `259.4s`）。
3. **多子系统布局分组存在 1/10 偶发平铺**：
   - 在 Final 轮次中，`sample2_erp_6ent #2` 出现 1/10 次未生成 `subsystems` 分组（`layoutStructKey=["sidebar",6,0,true,true]`，对比其余 9 次众数 `["sidebar",6,3,true,true]`）。该次运行在业务语义（`14/14`）、权限隔离和视觉壳层（`compact-erp/blue/compact`）上依然 100% 达标，但导致 Sample 2 的 `layoutStructConsistency` 从 R2 的 `100%` 回到 `90%`。
4. **契约形状绝对同构率（`contractShapeConsistency`）与行为等价率（`strict100Rate`）的本质区别**：
   - 两样本在 Final 轮次中的 `contractShapeConsistency` 均为 `20%`（例如 Sample 1 的 9 次成功运行中出现了 `[4,4,7,5,5]`、`[4,4,8,5,1]`、`[4,4,9,8,3]` 等不同 `(roles, entities, commands, queries, invariants)` 计数元组），而同一批运行在独立黑盒行为裁判上达到 **`95%` 总通过率（成功 run 内 `19/19 = 100%`）** 与 **`95%` 枚举签名一致率（成功 run 内 `19/19 = 100%`）**。
   - **方法论启示**：同一份自然语言业务规格在形式化建模时天然存在多个合法且行为完全等价的拆分粒度（如将“录入外观结论并提交”合并为单命令或拆分为两条命令）。因此，论文评估应明确区分“**外部可观测行为等价率**”与“**内部 AST/形状绝对同构率**”，将前者（配合核心枚举状态机签名一致性）作为主指标，避免过度约束模型合法建模空间。

### 5.2 一键复现命令（Windows PowerShell 5.1，安全只读、不触碰 `:4318`）

```powershell
# 1. 核验关键提交与 59 份模板 / 18 份实践 0 字节不可变守卫
Set-Location e:\AISEP_New
git log pre-guidance-stability-20261229..HEAD --oneline --stat
git diff pre-guidance-stability-20261229..HEAD -- code/software_engineering_templates/catalog.json code/software_engineering_templates/registry.json code/software_engineering_templates/practices/ 'code/software_engineering_templates/*_template.md'

# 2. 静态守卫（无领域硬编码分支 + pipeline.mjs 行数上限）
node --test e:\AISEP_New\code\kernel\test\domain-guard.test.mjs
(Get-Content e:\AISEP_New\code\kernel\gen\pipeline.mjs).Count

# 3. 全量自动化回归（预期：1259/1259 PASS，0 FAIL，0 SKIPPED）
Set-Location e:\AISEP_New\code
npm test

# 4. React Studio 前端生产构建（预期：EXIT=0，0 错误）
Set-Location e:\AISEP_New\code\studio-prototype
npm run build

# 5. 复现 N=10 x 2 无缓存真实模型稳定性消融（完全隔离临时目录与端口 :0，需有效 code/.env）
Set-Location e:\AISEP_New
node proposal/evidence/2026-12-29-guidance-ablation/run-stability-ablation.mjs --mode after --n 10 --concurrency 4 --out proposal/evidence/2026-12-29-guidance-ablation/repro-after-n10.json

# 6. （可选）如需对照基线，使用独立 git worktree 检出回滚标签并在隔离目录运行，切勿覆盖主工作区
# git worktree add e:\AISEP_New_baseline pre-guidance-stability-20261229
```

---

## 附录：一手实证索引

- 基准脚本：[run-stability-ablation.mjs](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/run-stability-ablation.mjs)
- 消融实测数据：[baseline-n10.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/baseline-n10.json)、[after-n10.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/after-n10.json)、[after-n10-v2.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/after-n10-v2.json)、[after-n10-final.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-guidance-ablation/after-n10-final.json)
- 终审门禁与双分辨率 E2E 快照：[tp-final-e2e-gate.json](file:///C:/Users/MoreYoung/.gemini/antigravity/brain/9eee1095-24a0-4294-8329-9ac6fa92b64b/scratch/tp-final-e2e-gate.json)
- 专项回归测试：[guidance-pack.test.mjs](file:///e:/AISEP_New/code/kernel/test/guidance-pack.test.mjs)、[guidance-module-a.test.mjs](file:///e:/AISEP_New/code/kernel/test/guidance-module-a.test.mjs)、[guidance-module-bc.test.mjs](file:///e:/AISEP_New/code/kernel/test/guidance-module-bc.test.mjs)、[guidance-library-ui.test.mjs](file:///e:/AISEP_New/code/studio-prototype/tests/guidance-library-ui.test.mjs)
