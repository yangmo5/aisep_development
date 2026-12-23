# AISEP Studio

AISEP Studio 是面向软件工程需求的桌面浏览器 Web 工具。用户从自然语言开始，通过对话澄清业务，通过右侧交互原型和内置数据流先试用主要流程，确认当前工作版后再生成正式应用。生成的软件当前只考虑在电脑上部署和使用。

当前交互保持三栏布局。左侧管理项目，中间进行自然对话，右侧试用原型。最新回复下方显示一份按角色、动作、条件和结果组织的当前项目理解。只有影响业务结果的未决选择才显示问题卡，每轮最多四题。规则详情、RDL、工程依据和应用入口按需打开。

## 当前依据

- [主提案 2026-12-23 v07](../proposal/2026-12-23-aisep-proposal-v07.md) · [主入口、界面与实际改稿](../proposal/evidence/2026-12-23-studio-main/receipt.md) · [论文](../paper/AISEP.pdf)
- [智能路由与协作图](../proposal/plans/2026-12-23-adaptive-routing.md) · [智能路由回执与旧实例](../proposal/evidence/2026-12-23-routing/receipt.md)
- [连续预览与开发者视图方案](../proposal/plans/2026-12-23-aisep-prototype-change-and-developer-views.md) · [连续预览回执](../proposal/evidence/2026-12-23-workspace/receipt.md)
- [业务理解与界面联合迭代](../proposal/plans/2026-12-23-intent-ui.md) · [上一轮摘要](../proposal/evidence/2026-12-23-intent-ui/receipt.md#v03-summary)
- [内核与留言板阶梯方案](../proposal/plans/2026-12-21-kernel-and-board-ladder.md)（当前开发顺序） · [完整构想](../proposal/plans/2026-12-20-aisep-complete-vision.md)
- [2026-12-18 开发技术方案](../proposal/plans/2026-12-18-aisep-v2-development.md)（历史参考）
- [业务版本与 RDL 方案](../proposal/plans/2026-12-18-business-versions-and-rdl.md)
- [架构讨论简报](../proposal/presentation/AISEP-Gemini-Carbon-2026-12-20.pdf) · [架构讨论记录](../proposal/evidence/2026-12-20-architecture-proposal/gemini-carbon-review.md)
- [界面设计约定](docs/ui/DESIGN.md)
- [界面验收清单](docs/ui/acceptance.md)

## 启动 Studio

日常使用 React 工作台和 Kernel。需要 Node.js 24 或更高版本。首次安装在仓库根目录运行以下命令。

```powershell
npm --prefix code ci
npm --prefix code/studio-prototype ci
```

从仓库根目录运行 `./start-aisep.ps1`，或在 `code/` 运行 `npm start`。默认地址为 `http://127.0.0.1:4318/`。脚本自动打开浏览器，可加 `-NoBrowser`。在 `code/` 运行 `npm run config` 核对实际配置。`npm run start:studio` 保留为开发入口，默认端口 4327。

项目默认保存在 `code/data/studio/`。单独试验时可指定数据目录和端口。相对目录按 `code/` 解析，避免同时在多个进程里改写同一个项目。

```powershell
.\start-aisep.ps1 -Port 4320 -DataDir .\data\studio-local
```

生成界面时，Playwright 调用本机桌面 Chrome 做实测。安装在非默认路径时，可通过 `CHROME_PATH` 指定。历史演示服务使用独立的快照和数据目录，见 [4420 路由现场](../proposal/evidence/2026-12-23-routing/serve/receipt.md) 和 [4387 连续预览现场](../proposal/evidence/2026-12-23-workspace/showcase/README.md)。

## 使用工作台

首次发送需求时创建 Kernel 项目。用户版的中栏保留对话、问题卡和当前项目理解，右栏直接试用。左下角切换到开发者版可查看同一项目，试用身份和未提交的输入会保留。当前试用四组导航，首页内容仍待产品复核。

| 我想知道什么 | 去哪里看 |
| --- | --- |
| 为什么会有这条规则，刚才改了什么 | 「理解与规则」的「概览」按轮次列出原话、实答、引用和检查。「规则与 DSL」查看条件、权限和契约。「变更」对比已采用版和预览。「知识库」可查看本项目依据及全部实践。 |
| 换个人还能做什么 | 「原型」切换试用身份、试填或选择具体记录。 |
| 这轮耗时在哪里，哪些任务同时执行 | 「运行」选择一轮对话或交付。点图上的节点查看执行者、依赖、耗时、用量与产物。旧协作链接仍可直达，回放不改变原型。 |
| 当前稿对应哪些文件，导出了什么 | 「交付」默认跟随当前稿，可选历史修订并返回「跟随当前稿」。源码、差异、导出包和检查按各自版本展示。 |

原型的「试用身份」菜单可用方向键选人、回车切换、Esc 关闭。显示姓名是试用别名，数据和命令使用稳定编号。查询按当前契约决定每个身份可读的记录，草稿按身份保存。新项目从原话开始，先自由起草，再由独立请求对照原话和适用实践复核，只就未定的业务选择提出零至四题。

预览中可继续在中栏提出修改。新一稿接着眼前的稿改，「变更」始终对照已采用版看累计影响。生成失败后仍可试上一稿。可用「撤回一步」退回上一稿，用「放弃」结束整组预览，或最后一次点击「采用」。纯外观采用记为同一业务版的页面修订，预览试填留在预览副本。 [连续预览与试填实测](../proposal/evidence/2026-12-23-workspace/navigation/receipt.md)

右上「生成应用」在预览期间锁定。采用或放弃后，它在用户版和开发者版都打开当前已采用工作稿的工程审阅，供核对业务规则、检查和交付影响。「返回原型」可继续试用。浏览各视图及打开或返回审阅无需模型或构建。未落实的要求会拦截确认，解决并采用或明确撤回后才可继续。「确认导出」后才在项目的 `exports` 目录生成独立应用。 [同稿审阅与交付证据](../proposal/evidence/2026-12-23-workspace/showcase/README.md)

新版只列出 Kernel 项目和标有「样例」的浏览器本地示例。旧项目仍可从下方入口打开。直接打开离线 HTML 或静态托管文件只能使用本地样例，真实 Kernel 需要本机开发或预览服务。见[接入回执](../proposal/evidence/2026-12-22-studio-kernel-switch/receipt.md)。

## 打开旧项目

传统 Studio 继续读取原数据目录。在仓库根目录执行 `.\start-aisep.ps1 -Legacy` 或在 `code/` 执行 `npm run start:legacy`。端口已占用时另选端口，例如 `.\start-aisep.ps1 -Legacy -Port 4321`。旧项目不自动迁移。以下两种开关用于传统工作台的历史复验。

### 在传统 Studio 试用 Kernel

在仓库根目录打开独立 PowerShell 窗口，运行以下命令。需要本地模型配置、Playwright 和 Chrome，见[内核说明](kernel/README.md)。

```powershell
$env:AISEP_STUDIO_TRIAL_BACKEND = 'kernel'
node code/studio.mjs --port 4399 --data-dir ../tmp/studio-kernel
```

开关只影响新项目。用纯文字提出需求，必要时回答问题卡。右侧可以换试用身份、选择记录引用、重置数据和预览改动。跨结构改动会在预览中显示可保留或将清空的试用记录影响，采用前需要确认相应影响。放弃保留工作库。预览试填不随采用带回。中栏的当前规则与只读历史来自同一项目的契约。已采用的 `kernel` 工作版可以打开“生成应用”审阅。关闭或返回不导出，用户明确确认后才生成独立目录。导出位置为项目目录下的 `exports/V<版本号>-<UUID>/`。在该目录按 README 建立账号，再运行 `node app/server.mjs`。应用从空库启动，不复制试用记录。见 [K6 桌面验收](../proposal/evidence/2026-12-21-K6/receipt.md)、[K7 独立应用验收](../proposal/evidence/2026-12-21-K7/receipt.md) 和 [K8 正式升级验收](../proposal/evidence/2026-12-21-K8/receipt.md)。

### 在传统 Studio 试用 RDL v2

传统入口默认使用 `legacy`。历史隔离工作区有[九个项目](../proposal/evidence/2026-12-20-audience/receipt.md)。可以打开[未回答的留言板问题卡](http://127.0.0.1:4398/?project=p_20261220_f4c46c)，也可以直接试用[先审后发](http://127.0.0.1:4398/?project=p_20261220_9dbc0a)、[合唱团活动名额](http://127.0.0.1:4398/?project=p_20261220_09441d)和两种工单规则下的[全体维修员](http://127.0.0.1:4398/?project=p_20261220_4474ff)与[实际结单人](http://127.0.0.1:4398/?project=p_20261220_3fa4b5)。两个工单项目便于对照。连续两次修改同一工作版另在[独立副本](../proposal/evidence/2026-12-20-audience/repairContinuous.json)中完成。

若服务已关闭，在项目根目录另开 PowerShell 窗口运行以下命令，保持该窗口运行。开关仅在此窗口生效。

```powershell
$env:AISEP_STUDIO_TRIAL_BACKEND = 'rdl-v2'
node code/studio.mjs --port 4398 --data-dir ../tmp/audience/release
```

此命令启动已有数据目录，无法重建被删除的项目。开关仅指定新项目的试用后端。统一首轮可从业务声明开始，支持的工作版使用 `rdl/2`，其他能力沿用原路径。试用页面的普通操作无需模型，提交新的需求或回答会继续使用当前模型配置。

在仓库根目录通过[项目工具](trial-backend.mjs)查看单个项目。加 `--contract` 可在本机查看绑定工作版的 JSON，样例可能含私有输入。加 `--set rdl-v2` 或 `--set legacy` 可对指定项目切换执行器，选用目标项目的真实目录与编号。下面的命令只读。

```powershell
node code/trial-backend.mjs --project p_20261220_3fa4b5 --data-dir ../tmp/audience/release
```

上轮的[陶艺审批等六个项目](../proposal/evidence/2026-12-20-rdl-v2/receipt.md)仍在原目录，可在设置相同开关后用 `node code/studio.mjs --port 4397 --data-dir ../tmp/rdl-v2/studio` 单独启动。

已启用项目使用 `dsl/requirement-space/trials.sqlite` 保存试用会话。首次写入可承接旧 JSON。切回原执行器后继续使用同一个 SQLite 库，不会还原旧快照或重编译历史规则。保留整个项目目录用于备份。当前 `extern` 仅供受信的服务端实现和测试，不接受浏览器上传脚本。

## 查看实际配置

在 `code/` 运行

```powershell
npm run config
```

根目录的 `./start-aisep.ps1 -CheckConfig` 同样只查看配置。需要核对传统工作台时，可加 `-Legacy`。

端口、数据目录和工作流优先采用命令行参数，其次是进程环境、`code/.env` 和内置默认值。React 工作台的新项目始终使用 Kernel。`AISEP_STUDIO_TRIAL_BACKEND` 只控制传统入口的新项目。使用真实模型时，通过 Studio 模型设置或本机配置启用服务。配置示例见 [.env.example](.env.example)。本机 `.env`、密钥和真实项目数据不应提交或公开。

## 用一句话开始

1. 新建项目，输入「我想做一个轻量的留言板软件」。有业务选择需要确认时，可以选择问题卡里的建议，也可以自己填写。
2. 在最新回复下核对「项目理解」，在右栏试用。需要改动时，可用「选择元素」引用对象，再在中栏说明改法。
3. 如果要求「学生发布的留言经过老师审核，同学才能看到」，就用学生甲发布，换学生乙查看，老师通过后再用学生乙核对同一条留言。查看历史理解时，右侧仍是当前工作版。
4. 主要流程符合预期后，点「生成应用」进入审阅。确认当前范围后再启动工程生成。原型试填数据与正式应用数据分开保存。

左下角可以切换中英文。需要补译项目展示文字时，使用「翻译此项目为中文」。

## 主要入口

- 默认启动 [React 工作台](studio-prototype/local/start.mjs) · [同源 Kernel 服务](studio-prototype/local/kernel-service.mjs) · [传统入口](studio.mjs)
- Studio 配置解析 [studio-config.mjs](studio-config.mjs)
- HTTP 服务 [agent-v1/server/index.mjs](agent-v1/server/index.mjs)
- 工作台 [界面](studio-prototype/src) · [生成管线](kernel/gen/pipeline.mjs) · [界面指令](kernel/gen/prompts.mjs) · [随页样式](kernel/gen/visual-foundation.mjs) · [执行内核](kernel/runtime)
- 传统统一理解 [agent-v1/server/core/unified-intake.mjs](agent-v1/server/core/unified-intake.mjs)
- 工作区编译 [agent-v1/server/core/workspace-draft.mjs](agent-v1/server/core/workspace-draft.mjs)
- 需求工作流 [agent-v1/server/requirements/space/agents/workflow](agent-v1/server/requirements/space/agents/workflow)
- 传统界面和共享试用组件 [agent-v1/ui/studio](agent-v1/ui/studio)
- 原型与变更 [组合规则](agent-v1/server/core/composable-draft.mjs) · [原生试用](agent-v1/server/requirements/space/hci/prototype-trials.mjs) · [变更预览](agent-v1/server/core/composable-change.mjs)
- 工程生成 [已采纳需求包的生成提示](agent-v1/server/engine2/prompt.mjs) · [外部执行器任务包](agent-v1/server/harness/task-package.mjs) · [应用设计](docs/ui/generated-app.md)
- 项目资料 [project_knowledge](project_knowledge) · [行业实践及版本](software_engineering_templates/practices/)
- 工程模板库 [software_engineering_templates](software_engineering_templates)

## 验证

在 `code/` 用 `npm run test:kernel` 单独验证[新业务内核](kernel/README.md)。[K1 回执](../proposal/evidence/2026-12-21-K1/receipt.md)列出三领域手写契约和回滚证据。[K2 回执](../proposal/evidence/2026-12-21-K2/receipt.md)记录外部算法的约束和拒绝。[K3 回执](../proposal/evidence/2026-12-21-K3/receipt.md)记录两种桌面尺寸下的 L2 审核和 1,000 行观测。[K3 性能复测](../proposal/evidence/2026-12-21-K3-perf/receipt.md)覆盖 1,000 和 10,000 行。浏览器验收需要 Playwright 与本机 Chrome。独立的 L0–L3 生成命令和预算见[内核说明](kernel/README.md)。[K4](../proposal/evidence/2026-12-21-K4/receipt.md)记录生成与绑定，[U1](../proposal/evidence/2026-12-21-U1/receipt.md)对比界面输出与截图，[K5](../proposal/evidence/2026-12-21-K5/receipt.md)核对副本试填、放弃和采用。[K5-check](../proposal/evidence/2026-12-21-K5-check/receipt.md)记录姊妹领域实测，[K6](../proposal/evidence/2026-12-21-K6/receipt.md)验证 Studio 原型与项目理解。[K7](../proposal/evidence/2026-12-21-K7/receipt.md)验证独立应用、认证、Chrome、重启和 SQLite 备份恢复。

在 `code/studio-prototype/` 先运行 `npm run build`，再执行 `npm test` 和 `npm run test:sites`。在 `code/studio-prototype/` 用 `node --test --test-concurrency=1 tests/*.browser.mjs` 检查工作台。部分历史用例需要本机归档。以下命令在 `code/` 中运行。

```powershell
npm test
npm run test:browser
```

桌面浏览器测试需要本机 Chrome 和 Node.js 能加载的 Playwright。针对界面任务，按照 [界面验收清单](docs/ui/acceptance.md) 使用鼠标和键盘走真实流程。重点检查需求理解、问题卡、原型试用、拒绝路径、刷新恢复、语言切换和生成前审阅。

## 目录边界

- `data/` 保存本机 Studio 项目和试用数据，属于运行数据，不要作为临时文件清理。
- `test/` 和 `agent-v1/tests/` 保存可复用的回归测试。
- `experiments/` 保存可重放的实验脚本和固定输入。
- `../proposal/evidence/` 保存正式实验回执和历史证据。
- `../proposal/presentation/` 保存汇报材料。
- 根目录 `tmp/` 和 `agent-v1/tests/.tmp/` 用于短期实验。清理前核对运行中实例的数据目录和日志。旧回执中的端口和临时路径属于当时的环境，已清理的试用副本需要重新准备。

产品用户的完整使用方式、实验结果和限制以主提案及其证据目录为准。运行结果不能替代用户确认，实验脚本也不能作为正式交付批准。
