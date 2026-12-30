# AISEP Studio

AISEP Studio 是面向软件工程需求的桌面浏览器 Web 工具。用户从自然语言开始，通过对话澄清业务，通过右侧交互原型和内置数据流先试用主要流程，确认当前工作版后再生成正式应用。生成的软件当前只考虑在电脑上部署和使用。

当前交互保持三栏布局。左侧管理项目，中间进行自然对话，右侧试用原型。本轮用户版从回复下的版本摘要打开整份项目理解，查看角色、业务与变化，退出后继续试用。问题卡每轮最多四题。规则详情、RDL、工程依据和应用入口按需打开。

## 当前依据

- [主提案 2026-12-30 v06](../proposal/2026-12-30-aisep-proposal-v06.md) · [论文](../paper/AISEP.pdf) · [周会纪要](../proposal/meeting/AISEP周会-元宝笔记.txt)
- [01 · 产品与交互](../proposal/docs/01-product-ux.md)
- [02 · 研究架构与工程实现](../proposal/docs/02-architecture-and-routing.md)
- [03 · 案例与验收](../proposal/docs/03-cases-and-acceptance.md)
- [04 · 重构与工作区管理方案](../proposal/docs/04-antigravity-implementation-plan.md)
- [05 · 真实项目开发与交付任务书](../proposal/docs/05-live-studio-delivery.md) · [12 月 31 日现场操作卡](../proposal/presentation/2026-12-31-studio-live-card.md)
- [界面设计约定](docs/ui/DESIGN.md) · [界面验收清单](docs/ui/acceptance.md)

## 当前整合状态

- 2026 年 12 月 30 日核对时，远端 `main` 为 `333438d6`，包含此前恢复点 `156f7cc2`。独立分支 `refactor/aisep-20261230` 上的五批代码截至 `47098fb8`，当时远端未列出同名分支。
- [五批回执](../proposal/evidence/2026-12-30-refactor/README.md)与[独立审阅](../proposal/evidence/2026-12-30-refactor/astra-review.md)需对照阅读。回执报告非浏览器 1,796 通过、1 跳过，Studio 浏览器累计 60 通过、5 跳过，Kernel 浏览器首次 235/238，复跑两项恢复。历史 `export.browser.mjs` 仍缺教师读回证据。真实模型首句到独立应用的验收进度以本轮新回执为准。
- [重构前回归](../proposal/evidence/2026-12-30-goal/ui-and-convergence-receipt.md)与 [P9 演练](../proposal/evidence/2026-12-30-goal/p9-delivery/receipt.md)仅作历史对照，旧端口和合成归档不能作为本轮实际生成入口。

[产品规范](../proposal/docs/01-product-ux.md)允许低影响、易改且可撤销的假设先进入原型并标明暂定，重大分歧先问清。原型采用方案 C 的设计方向，允许模型编写前端与自定义组件，通过 P 绑定输入、命令和查询，所有业务读写经过 Kernel。两项设计要求的完整实现仍待核验。

核心研究目标是持续需求演进中的正确性与交付质量。用版本化 AISEP-RDL 追踪改口、保留行为和历史数据，用用户原话与独立实测核对各版。本轮从[改造前的交互和执行路径](../proposal/evidence/2026-12-30-understanding-routing/review.md)出发，复验与已知限制见[迭代记录](../proposal/evidence/2026-12-30-goal/progress.md)。

## 从需求到工程交付

[论文](../paper/AISEP.pdf)图 2 将软件工程层分为三个模块。A 需求编译把业务目标与澄清回答组织成版本化规格，供用户试用原型。B 过程规划根据确认规格选择方法、阶段与工程实践。C 任务编排解析交付物、依赖、能力和执行约束。执行环境接收工作流，返回产物、检查结果与失败证据。工作台本轮的策略选择与正式交付计划分开查看。

AISEP-RDL 按 §3.3 式（3）定义为 `M = ⟨R, S, C, Q, I, K, A, P⟩`，依次是角色、类型化状态模型、命令、查询、不变量、质量契约、验收规格和界面绑定。运行格式、项目指导与代码入口见[架构映射](../proposal/docs/02-architecture-and-routing.md)。论文原始案例、仓库实验和[清理后回归](../proposal/evidence/2026-12-29-workspace-review/receipt.md)的计数分开引用。

## 启动 Studio

需要 Node.js 24 或更高版本。首次安装在仓库根目录运行：

```powershell
npm --prefix code ci
npm --prefix code/studio-prototype ci
```

从仓库根目录运行 `./start-aisep.ps1`，或在 `code/` 运行 `npm start`。默认地址为 `http://127.0.0.1:4318/`。脚本自动打开浏览器，可加 `-NoBrowser`。在 `code/` 运行 `npm run config`（或根目录 `./start-aisep.ps1 -CheckConfig`）核对实际配置。`npm run start:studio` 保留为 Vite 开发入口，默认端口 4327。

项目默认保存在 `code/data/studio/`。单独试验时可指定数据目录和端口（相对目录按 `code/` 解析）：

```powershell
.\start-aisep.ps1 -Port 4320 -DataDir .\data\studio-local
```

生成界面时，Playwright 调用本机桌面 Chrome 做实测。安装在非默认路径时，可通过 `CHROME_PATH` 指定。配置优先顺序为命令行参数、进程环境、`code/.env` 和内置默认值；配置示例见 [.env.example](.env.example)。本机 `.env`、密钥和真实项目数据不应提交或公开。

## 使用工作台

首次发送需求时创建 Kernel 项目。用户版的中栏保留对话、问题卡和折叠式当前项目理解，右栏直接试用。左下角切换到开发者版可查看同一项目，试用身份和未提交的输入会保留。本轮将开发者右栏顶栏收为四个项目入口。知识与策略保留查阅和维护路径。

| 我想知道什么 | 去哪里看 |
| --- | --- |
| 换个人还能做什么、同一记录前后差异 | 「原型」切换试用身份或试填，点选元素添加引用或调整样式，核对跨身份可见性。 |
| 为什么会有这条规则，8 元组与变更冻结情况 | 「规格」查看 `R / S / C / Q / I / K / A / P` 全貌、模块化关系图、变更稳定性回执、样式记忆与原始 JSON。 |
| 这轮耗时在哪里，各步骤如何协作 | 「执行」选择一轮对话或交付，查看有记录的执行者、依赖、反例、修复与模型用量。 |
| 有哪些行业实践、模板或文档技能 | 「知识与技能」查阅实践、工程模板与文档解析技能。实际使用情况要查项目与轮次记录。 |
| 当前运行参数、路由与附件策略是什么 | 在开发者的「系统策略」中管理 `runtime-policy.json`。生效情况按下一轮的实际调用记录核对。 |
| 当前稿对应哪些文件，如何交付与独立启停 | 「交付」查看 `aisep-handoff/1` 交接包、轨道 A/B 交付记录、黑盒验收、一键建号/启停独立应用与升级预演记录。 |

预览中可继续在中栏提出修改。可用「撤回一步」退回上一稿，用「放弃」结束整组预览，或最后一次点击「采用」。右上「生成应用」在预览期间锁定；采用或放弃后打开当前已采用工作稿的工程审阅，确认导出后才在项目的 `exports/` 目录生成独立应用。内核直接导出与外部 Harness 执行分别记录，后者可产生工具及模型用量。

左下角设置中可切换中英文，需要补译项目展示文字时主动选择「翻译此项目为中文」。

## 目录结构与主要入口

- `studio-prototype/`：React 工作台界面、构建脚本、同源 Kernel 服务（[local/start.mjs](studio-prototype/local/start.mjs)、[local/kernel-service.mjs](studio-prototype/local/kernel-service.mjs)）及工作台测试。
- `kernel/`：业务内核运行时、生成管线（[gen/pipeline.mjs](kernel/gen/pipeline.mjs)、[gen/prompts.mjs](kernel/gen/prompts.mjs)、[gen/visual-foundation.mjs](kernel/gen/visual-foundation.mjs)）、导出器、阶梯运行器及内核测试，详见 [kernel/README.md](kernel/README.md)。
- `server/` 与 `shared/`：精简后的 Kernel 专属服务端（[server/index.mjs](server/index.mjs)）、存储、模型配置、Kernel 试用与知识库及少数共享 UI 辅助模块。
- `software_engineering_templates/`：集中维护的工程模板与行业实践库（[practices/](software_engineering_templates/practices/)）。
- `studio-config.mjs`：统一配置解析。
- `trial-backend.mjs`：只读核对或检查单项目执行器与契约的命令行工具。
- `test/`：根级配置回归测试（`studio-config.test.mjs`）。
- `docs/`：界面设计约定、验收清单与参考规范。
- `data/`：本机 Studio 项目和试用运行数据（勿作为临时文件清理）。

历史实验脚本、旧 MVP 与传统 Studio 入口已清理；正式实验回执与历史证据保留在仓库 `../proposal/evidence/`，汇报材料保留在 `../proposal/presentation/`。

## 验证

在 `code/` 中运行以下命令：

```powershell
npm run config         # 核对生效配置
npm run test:kernel    # 运行业务内核测试
npm run test:studio    # 运行 React Studio 单元测试
npm test               # 全量非浏览器回归（根级 + 内核 + 构建 + Studio 单元）
npm run test:browser   # 桌面浏览器端到端验收（需要本机 Chrome 与 Playwright）
```

针对界面任务，按照 [界面验收清单](docs/ui/acceptance.md) 使用鼠标和键盘走真实桌面流程（1440×900、1280×800）。运行结果不能替代用户确认，实验脚本也不能作为正式交付批准。
