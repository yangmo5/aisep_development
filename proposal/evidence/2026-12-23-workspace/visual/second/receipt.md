# 第一次制页试验与报销候选

**交付一份可装入 4386 新项目的报销候选。** 它沿用原 200 元归档契约，保留本轮 DeepSeek 的暖纸色、衬线标题、录入骨架和状态配色。人工补全个人记录、待办、按钮及回读，并在 480 和 760 宽把 56 像素高的金额框与提交键对齐。完整模型首稿的实操通过数为 **0/3**。底稿组合器、适配器及三次原稿均在实验区，默认制页入口沿用原路径。 [候选清单与文件指纹](candidate.json) · [候选快照](recovery/model-paper-release/snapshot/) · [安装入口](install-snapshot.mjs) · [过程与首败](process.md)

## Chrome 实拍

| 状态 | 前稿或基线 | 交付候选 |
| --- | --- | --- |
| 480 px，两笔本人报销 | [旧金额与提交键](browser/control/expense/previous/embed-480/02-results.png) | [金额、已通过与待审批](browser/release/expense/experiment/embed-480/02-results.png) |
| 760 px，主任务与拒绝 | [旧报销列表](browser/control/expense/previous/embed-760/02-results.png) | [本人提交后](browser/release/expense/experiment/embed-760/02-results.png) · [第二位负责人被拒后](browser/release/expense/experiment/embed-760/06-stale-denied.png) |
| 1440 × 900，独立应用 | [旧待办](browser/control/expense/previous/standalone-1440/04-pending.png) | [审批前](browser/release/expense/experiment/standalone-1440/04-pending.png) · [审批后](browser/release/expense/experiment/standalone-1440/05-approved.png) · [提交者刷新](browser/release/expense/experiment/standalone-1440/07-reloaded.png) |
| React Studio 实际右栏 |  | [1440 × 900 本人两笔单](studio/isolated/1440-results.png) · [1280 × 800 负责人待办](studio/isolated/1280-approval.png) · [1280 × 800 切回并刷新](studio/isolated/1280-reloaded.png) |

**作者看图。** 在 480 px，金额从 136 × 44 变为 270 × 56，提交键从 88 × 44 变为 118 × 56，仍在右侧同行。760 px 的金额为 506 × 56。事由独占一行，金额和主动作比旧版更容易定位。已通过与待审批的文字、颜色和右侧对齐有一致节奏，结果仍在首屏。相应代价是提交键下移，480 px 的按钮顶边从 96 到 285，首屏信息密度下降。负责人仅看待办，金额与动作在同一条记录里，Studio 中显示已授权的提交人别名。此为作者看图，暂无盲评。 [480 px 几何](browser/release/expense/experiment/embed-480/result.json) · [760 px 几何](browser/release/expense/experiment/embed-760/result.json) · [前稿几何](browser/control/expense/previous/embed-480/result.json)

## 行为证据

- 在两个嵌入宽度及真实导出的独立应用上，鼠标提交 200 元即通过，金额栏按 Enter 提交 300 元进入待审批。两笔均只写一次，列表来自真实回读。零元由控件检查拦下，两个输入原样保留。另一同事查到空列表。 [480](browser/release/expense/experiment/embed-480/result.json) · [760](browser/release/expense/experiment/embed-760/result.json) · [独立应用](browser/release/expense/experiment/standalone-1440/result.json)
- 两位负责人同时打开同一笔待办。先点的人通过，后点的人得到 `TARGET`，同一页面重读后移除待办，并就地显示原因。拒绝前后的持久行逐字段相同。提交者刷新后仍读到已通过。独立发布使用项目现有发布器，实际登录并办理。三个尺寸均记录了零脚本错误、零 CSP 报错和零外部请求。 [同单拒绝实拍](browser/release/expense/experiment/embed-760/06-stale-denied.png) · [独立请求及 SQLite 对照](browser/release/expense/experiment/standalone-1440/result.json)
- 用当前工作树构建到临时目录的 React Studio 创建两个隔离项目，经 `startTrial` 安装同一快照。两档右栏实际提交、换同事、切负责人处理、再切回并刷新，模型调用为零。归档的同契约独立验收为 5/5，另有本轮 Chrome 实操证据。 [Studio 实录](studio/isolated/result.json) · [同契约独立验收](recovery/model-paper-release/snapshot/verification.json)

## 集成

候选目录含 `contract.json`、`labels.json`、`design.json`、`ui/index.html` 和同契约的 `verification.json`。可在 4386 新建 Kernel 项目后，用 `installExpenseSnapshot(projectDir)` 初始化工作版，再通过现有 workbench 读回。安装器只接受新工作库路径。新实例创建自己的工作库和试用身份。安装兼容性已在使用同一接口的隔离实例验证。 [快照清单](candidate.json) · [安装器](install-snapshot.mjs) · [隔离安装与照片](studio/isolated/result.json)
