# AISEP Studio

AISEP Studio 是面向软件工程需求的桌面浏览器 Web 工具。用户从自然语言开始，通过对话澄清业务，通过右侧交互原型和内置数据流先试用主要流程，确认当前工作版后再生成正式应用。生成的软件当前只考虑在电脑上部署和使用。

当前交互保持三栏布局。左侧管理项目，中间进行自然对话，右侧试用原型。最新回复下方显示一份按角色、动作、条件和结果组织的当前项目理解。只有影响业务结果的未决选择才显示问题卡，每轮最多四题。规则详情、RDL、工程依据和应用入口按需打开。

## 当前依据

- [主提案 2026-12-26 v10](../proposal/2026-12-26-aisep-proposal-v10.md) · [论文](../paper/AISEP.pdf) · [周会纪要](../proposal/meeting/AISEP周会-元宝笔记.txt)
- [01 · 产品定位与双视角交互规范](../proposal/docs/01-product-ux.md)
- [02 · 内核契约、自主路由与动态编排](../proposal/docs/02-architecture-and-routing.md)
- [03 · 递进案例、6 幕演示与泛化评测](../proposal/docs/03-cases-and-acceptance.md)
- [界面设计约定](docs/ui/DESIGN.md) · [界面验收清单](docs/ui/acceptance.md)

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

首次发送需求时创建 Kernel 项目。用户版的中栏保留对话、问题卡和当前项目理解，右栏直接试用。左下角切换到开发者版可查看同一项目，试用身份和未提交的输入会保留。开发者右栏有四个入口，默认保留正在操作的原型：

| 我想知道什么 | 去哪里看 |
| --- | --- |
| 为什么会有这条规则，刚才改了什么 | 「理解与规则」先看本轮变化、保持条件与分歧。展开行看依据和 DSL，通过「全部规则」「变更对照」「知识库」查看对应材料。 |
| 换个人还能做什么 | 「原型」切换试用身份或试填。展开「同一记录核对」，选择记录并记下起点，完成业务操作后再次核对。 |
| 这轮耗时在哪里，哪些任务同时执行 | 「运行」选择一轮对话或交付。点图上的节点查看执行者、依赖、耗时、用量与产物。 |
| 当前稿对应哪些文件，导出了什么 | 「交付」默认跟随当前稿，可选历史修订并返回「跟随当前稿」。按版本和实际导出包查看源码、验收、独立启动、升级预演和切换记录。 |

预览中可继续在中栏提出修改。可用「撤回一步」退回上一稿，用「放弃」结束整组预览，或最后一次点击「采用」。右上「生成应用」在预览期间锁定；采用或放弃后打开当前已采用工作稿的工程审阅，确认导出后才在项目的 `exports/` 目录生成独立应用。

左下角可切换中英文，需要补译项目展示文字时主动选择「翻译此项目为中文」。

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
