# AISEP 主提案 v10 · 8 元组原生 DSL、模块化增量编译与双轨 Coding Harness 交付闭环

2026 年 12 月 26 日 · v10（接替 v09；涵盖 8 元组原生展示层、模块化子系统增量编译、多模态附件与策略热更新、双视角商业级重构以及阶段 4 双轨交付闭环）

## 核心文档索引（4 份互相对照，零重复）

| 文档 | 职责边界 | 何时必读 |
| --- | --- | --- |
| **本文（v10 总纲）** | 研究目标、8 元组架构、当前实测基线与阶段 4 交付闭环实况 | 每次开新任务先读 |
| [01 · 产品定位与双视角交互规范](docs/01-product-ux.md) | 用户版极简体验、设置栏、对话与点选样式、开发者版 6 顶栏视图 | 改 Studio 前端、交互或展示层时 |
| [02 · 内核契约、自主路由与动态编排](docs/02-architecture-and-routing.md) | `rdl-k/1` 内核与 `extern`、8 元组原生 DSL、自主策略路由、双轨交付 | 改 `code/kernel/`、`code/server/` 或适配器时 |
| [03 · 递进案例、演示剧本与泛化评测](docs/03-cases-and-acceptance.md) | 留言板阶梯 L0–L9、多工厂 ERP 毁灭性升级案例、泛化题库口径 | 跑验证、做演示、设计实验或写论文评测时 |

**保留原始依据**：[研究论文](../paper/AISEP.pdf) · [周会原始纪要](meeting/AISEP周会-元宝笔记.txt) · [实验证据库](evidence/) · [评测开发集](benchmarks/) · [汇报素材](presentation/)

---

## 1. 相对 v09 的实质里程碑

1. **8 元组形式化规格与商业级原生展示层 `Spec = ⟨R, E, C, Q, I, S, G, P⟩`**：
   - 将展示层 `P` 正式纳入 8 元组（`code/kernel/dsl/presentation.mjs` + `code/kernel/render/native-runtime.js` + `native-app.css`），彻底取代由 LLM 直接手写脆弱整页 HTML 的做法；静态校验 `β_P` 绑定与变更稳定性审计（`verifyChangeStability`），点选细粒度子元素支持 1-hop 样式直改（~1.1s、0 业务规则调用）并持久化进 `P.overrides[]` 样式记忆。
   - 商业化桌面 SaaS 质感重构：浅色克制侧栏、行级操作自动收拢为行内按钮 + 预填右侧抽屉、实时搜索筛选与计数，清除用户界面的所有内部工程术语；支持**二级子系统企业平台壳层**（顶栏 `subsystems[]` 切换 + 左侧按子系统收口导航）。
2. **用轻量模型（`deepseek-flash`）驾驭大型多子系统平台的深层突破**：
   - **模块化增量编译器**（`code/kernel/dsl/modular-compiler.mjs`）：通过 `MODULAR_DELTA_PROMPT` 与 `compileContractDelta` 仅生成新增/变更增量，宿主自动冻结未改模块、自动回填旧自测 `initial` 与 `expect.rows` 新增可空列默认值、自动同步扩展实体既有 `insert/delete` 命令的 `modifies`，彻底打破单体 32K JSON 输出天花板。
   - **运行时与验证闭环统一**：`runtime.mjs` 前置统一非 `target` `ref(entity)` 外键校验返回 `invalid/TYPE`；`expectation.mjs` 在多实体演进时增量聚焦验证，并引入**黑盒验收自审机制**（作者返回 `ruleEdits: []` 辩护时仅回传原话与前置步骤复核算术，不泄露契约代码，兼顾严格性与零误杀）；对齐阶段改用独立 `surgicalPrompt` + `json_object` + 自愈重试。
3. **Coding Agent 级工作台与开发者版 6 顶栏维护面板**：
   - 接入统一多模态附件（图片/剪贴板/原型截图/PDF/扫描件 PyMuPDF 视觉/Word/Excel/CSV）、256K 上下文仪表盘、AI 自动项目标题、检查点回退（`undoToTurn` + `rollbackToVersion` 原子回滚 SQLite 与安全归档）。
   - 开发者模式扁平化为 6 个一级顶栏标签：`原型 · 8 元组 DSL · 多 Agent 协作 · 知识与技能 · 系统策略 · 交付`，支持 8 元组全貌检视（`KernelTuple8View`）、多 Agent 协作回放动画（`KernelSwarmCanvas`）、文档技能与 `runtime-policy.json` 热更新。
4. **阶段 4 · 规格驱动双轨 Coding Harness 交付闭环**：
   - **标准化规格交接包 `aisep-handoff/1`**（`code/kernel/export/handoff.mjs`）：每次交付输出 `handoff/HANDOFF.md`、`ACCEPTANCE.md`、`contract.json`、`presentation.json`、`handoff-manifest.json`，支持 `kernel-backed`（默认：内核保底 + Harness 定制外围/扩展）与 `full-stack-spec`（全栈按规格重写）两种边界策略。
   - **可插拔 Coding Harness 适配器**（`code/kernel/adapters/harness-adapter.mjs` + `deepseek-harness-runner.mjs`）：
     - **轨道 A · `kernel-native`**（默认，0 Token 毫秒级同构导出 + 自动运行 `node tests/acceptance.mjs` 黑盒验收）；
     - **轨道 B · `deepseek-harness`**（自动检测并真实调用本机 DeepSeek Harness Desktop SDK JSON-RPC stdio 运行时，流式回传工具调用轨迹，完工后强制经 AISEP 黑盒验收裁判并支持有界反例自愈）；
     - 同一接口已预留 **`codex-cli`、`claude-code`、`antigravity-agent`** 槽位（标记 `planned`）。
   - **一键正式运行闭环**：Studio 支持直接在交付弹窗与开发者「交付」面板中新建本地正式账号、一键启停独立应用（不携带试用数据）、一键在浏览器打开运行中的正式应用及在线检阅 `aisep-handoff/1` 交接包。

---

## 2. 一句话定位与核心共识

AISEP 面向桌面浏览器 Web 软件工程场景，通过自主智能路由与 8 元组形式化规格 `Spec = ⟨R, E, C, Q, I, S, G, P⟩`，让轻量模型（默认 `deepseek-flash`）也能稳健构建、增量演进并交付多角色、多子系统的商业级桌面 Web 应用。**需求原型与正式交付共享同一份形式化规格与同一套独立黑盒验收裁判**：先在 Studio 通过交互原型试错并锁定规格，再通过轨道 A（内核同构极速交付）或轨道 B（DeepSeek Harness 等可插拔 Coding Agent 交接）生成并验收独立可运行应用。

**不可动摇的工程与产品红线**：
- **零领域特判**：`code/kernel/{runtime,gen,export,client,dsl,render}` 禁止任何具体业务领域字面量，由 `domain-guard.test.mjs` 强制门禁；`runtime/` 与 `export/` 零第三方 npm 依赖。
- **能力靠结构不靠堆大模型**：主流程默认 `deepseek-flash` + 256K 工作预算，复杂任务靠模块化增量编译、静态影响图隔离与独立黑盒核验保障稳定性。
- **确定性边界与诚实证据**：推荐不等于用户回答，自动化测试不等于真人上线批准；真实模型调用、归档重放、合成测试与未测项必须严格区分。

---

## 3. 当前实测基线（2026-12-26 可核实实测结果）

| 验证项 | 实测结果 | 关键数据与证据 |
| --- | --- | --- |
| **毁灭性多子系统架构升级实测**（真实 `deepseek-flash`，将 2 实体 ERP 降级为「供应链子系统」并在其上新建「集团多工厂经营平台」） | **端到端一次通过**（修复前 `6m39s / 139K tok / 409 失败` → 修复后 **`1m53s / 67,601 tok / 4 次调用 / 200 通过`**） | 提速 **3.5×**、降耗 **51%**；升级至 `R=4 / E=4 / C=9 / Q=5 / I=6 / S=7 / 2 子系统 4 视图`；SQLite 无损保留 `2` 条旧记录（`clearedRows=0`）；紫色加粗 `25件` 样式记忆与 `material` 全部 7 项冻结规则哈希零漂移 |
| **阶段 4 轨道 A（`kernel-native` 极速交付 + 自动验收 + 独立启服）** | **297/297 真实 HTTP 验收全绿**（`35.4s` / 0 Token） | 7 组契约场景（60 步）+ 15 组独立场景（185 步）+ 52 项匿名/角色/登出检查全通过（`unresolved=0`）；Studio 一键建号 `gm_demo`、一键起服 `:4398`、正式空库零泄漏试用数据 |
| **阶段 4 轨道 B（真实本机 `DeepSeek Harness` SDK 交接 + AISEP 验收裁判）** | **真实 SDK 跑通 + 297/297 验收全绿**（`89.1s` / 0 次返工 / `40,459` tok） | `deepseek-v4-flash` 在 `kernel-backed` 策略下读取 `aisep-handoff/1`、流式执行 13 条工具事件、生成 `handoff/DEPLOYMENT_CHECKLIST.md`（2,609 B），随后通过 AISEP 黑盒验收裁判 |
| **内核与阶段 4 自动化测试** | `domain-guard` **6/6 PASS** · `modular-subsystem` + `stage4-handoff` + `export` + `runtime` + `route-turn` + `wave2` **全绿** · Studio Vite `build` **0 错误** | 零领域词泄漏、零非法外部依赖、零前端构建报错 |

**尚未完成的研究验证与工程边界（如实保留）**：
- **H1–H4 论文正式对照批测**：跨 20–24 道冻结桌面 Web 任务（含留出集）与直连 DeepSeek Harness（无 8 元组规格）、固定瀑布流水线、单 Agent 的系统性定量对照尚未跑完。
- **轨道 B `full-stack-spec` 全栈重写实测**：交接协议与策略开关已就绪，但复杂多子系统下的全栈自由重写 + 跨轮反例自愈尚待专门批测。
- **外部编码代理接入**：`Codex CLI`、`Claude Code`、`Antigravity` 已按同一接口预留为 `planned`，尚未接入具体 CLI 进程驱动。
- **阶梯未覆盖边界**：L6（时间窗口与 `extern` 排序）、L7（附件权限跟随）、L8（人工改代码回流规格）、L9（万行级性能与多租户压测）仍待后续实测。

---

## 4. 下一步优先级

1. **论文定量对照实验（H1–H4）**：复用本套 `aisep-handoff/1` 与 `DeepSeek Harness` 实机适配器，在冻结评测集上运行「AISEP 8 元组规格交接 vs 直连裸 DeepSeek Harness」同题同模型对照，产出可复现论文数据表。
2. **轨道 B 深度场景扩展**：在 `full-stack-spec` 策略下实测带外部 `gaps[]` 的工程补齐与失败反例自动修复闭环；按需补齐 `Codex CLI` / `Claude Code` 适配器。
3. **浏览器回归套件同步**：同步全量 Playwright 端到端测试以覆盖二级子系统壳层、8 元组仪表盘与阶段 4 一键交付/启停链路。
