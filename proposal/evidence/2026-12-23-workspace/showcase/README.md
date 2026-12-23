# 4387 工作台联调回执

2026 年 12 月 23 日。4387 以产品模式继续运行，使用原数据根 `tmp/workspace-final/studio` 和六个原项目。真人采用与正式导出均为 0。

启动器和 `npm run start:studio` 共用 `studioKernel()` 的默认产品配置。本机配置解析为 `rdl`、`workflow-v3` 和已配置的 `deepseek-flash`，推理强度仍随原产品按任务调整。新项目和预览中的后续反馈可直接用中栏发送。验收在临时产品实例创建并读取空项目，在 4387 核对已有项目的反馈草稿和发送入口。本次验证的模型传输与对话提交均为 0。 [启动切换与两档 Chrome 回执](product-final-result.json)

| 项目 | 可以现场核对 | Chrome 1440×900 / 1280×800 |
| --- | --- | --- |
| [500 元改口预览](http://127.0.0.1:4387/?project=p_20261223_0dab3f) | 旧 300 元待批，新 300 和 500 元直接通过，501 元待批。甲、乙和两位负责人看到各自授权的记录。 | [1440 本人和当前理解](screens/product-final-threshold-1440.png) · [1280 本人](screens/product-final-threshold-1280.png) · [1280 负责人](screens/threshold-final-manager-a-1280.png) |
| [同稿工程审阅](http://127.0.0.1:4387/?project=p_20261223_26d7bf) | 在专用副本模拟采用同一份契约与页面，右上「生成应用」打开 V2 审阅。该副本另实点旧 300 元通过，原提交人看到结果。主预览仍保留旧 300 元待批。 | [1440 审阅](screens/product-final-review-modal-1440.png) · [1280 审阅](screens/product-final-review-modal-1280.png) |
| [选填备注预览](http://127.0.0.1:4387/?project=p_20261223_d4d9c4) | 留空的 200 元通过，带备注的 201 元待批。备注刷新可见，两位同事不互见，负责人只读授权待办。 | [1440 本人](screens/note-chrome-claimant-1440.png) · [1280 负责人](screens/note-chrome-manager-1280.png) |
| [报销视觉候选](http://127.0.0.1:4387/?project=p_20261223_bfd2ef) | `visual/second` 暖纸色模型底稿经人工补全的交互版。浏览器实际录入 200 与 300 元，查看本人和负责人列表。 | [1440 本人](screens/visual-expense-chrome-claimant-1440.png) · [1280 负责人](screens/visual-expense-chrome-manager-1280.png) |
| [计分视觉参考](http://127.0.0.1:4387/?project=p_20261223_07a047) | 作者参考稿。键盘记左方首分，鼠标记右方一分，刷新读回 1:1。`visual/second` 计分首稿的右方首分未到达命令端点。 | [1440 首分](screens/visual-points-chrome-score-1440.png) · [1280 平局](screens/visual-points-chrome-score-1280.png) |
| [预约视觉参考](http://127.0.0.1:4387/?project=p_20261223_70aca0) | 作者参考稿。相邻预约成功，重叠提交返回 `GUARD`，保留时间输入，前后两笔读回逐字段相同。归档独立验收仍为 1/6。 | [1440 刷新读回](screens/visual-booking-chrome-bookings-1440.png) · [1280 拒绝与输入](screens/visual-booking-chrome-bookings-1280.png) |

## 500 元与备注如何接入

基线复制 4386 连续修改项目中已验的 V1 工作库和完整对话日记。原始问题、三条存档实际选择、布局和去备注轮次均保留。首轮实际选择来自原实验的模拟回答。两条业务改口通过正常 `conversation` 接口，走独立重放、历史保持检查、局部制页、Chrome 页面验收和预览安装。500 元用 DeepSeek 原首份规则，合并前 **6/6**，合并后 **15/15**，保留 63 项旧断言和三条基线业务记录。新页面经 DeepSeek 实发，仅替换两处面向不同角色的说明，原 CSS、脚本和控件逐字保留。 [基线和三条回答](base-threshold.json) · [首份契约来源与预览](replay-threshold-live.json) · [实际页面差异](threshold-model-edits.json) · [检查与摘要](threshold-page.json)

真实 Chrome 通过表单点击和 Enter 提交 300、500、501，逐笔核对页面自己发出的查询和可见状态。零元由原有表单提示拦截，输入保留，试单逐字段一致。两位负责人都读到旧 300、旧 422 与新 501，主预览保留旧单的「点头」入口。工程审阅副本实际点头那笔旧 300，原提交人读到已通过。打开和返回审阅均为零请求。 [提交原始记录](threshold-chrome.json) · [两档联调](threshold-delivery.json) · [旧单审批与审阅](review-chrome.json) · [相同契约与页面摘要](simulated-review.json)

开发者六个顶层视图均操作过。DSL 预览查到新单写入 500，V1 仍显示 200，变更展开同一路径的前后值，知识库已打开项目与全库。直接进入「代码与交付」默认跟随当前稿，500 元项目首次进入显示「预览 · V2」。显式选择的已采用版、历史版本以及规则指向的修订保留原选择。「跟随当前稿」恢复自动选择。被撤回或放弃而失效的指定修订提示不可用。工程审阅只开放已采用版本，现场保留同稿模拟采用副本。 [默认预览 1440](screens/product-final-delivery-default-1440.png) · [默认预览 1280](screens/product-final-delivery-default-1280.png) · [明确选择 V1](screens/product-final-delivery-adopted-1280.png) · [同稿页面源码](screens/product-final-delivery-page-1440.png)

先前 Chrome 核对了预览契约、页面与上一修订。切回原型及刷新后，同一身份保留对话、事由和金额草稿，换人隔离。 [理解](screens/threshold-final-developer-understanding-1440.png) · [DSL](screens/threshold-final-developer-dsl-preview-1440.png) · [变更](screens/threshold-final-developer-change-1280.png) · [知识](screens/threshold-final-developer-knowledge-1280.png) · [原型与草稿](screens/threshold-final-draft-return-1280.png)

「加个选填备注。」首先重放原独立分歧并得到 `409 UNVERIFIED_CHANGE`。这一步附一条空修正的合成响应，保留原首败。随后以明确允许留空、省略或传 `null` 的归档原话、契约和独立稿，从同一布局接续制页。窄幅纠正只把拒绝后的待办读回归到已验证的负责人，独立 **9/9**，合并后 **18/18**。本轮实际制页新增下一行备注，Chrome 在同一宿主两档窗口逐项比对金额和提交按钮的坐标及宽高，均一致。首试的未落实记录仍在备注项目里。 [首试](replay-note-first.json) · [9/9 归档来源](../expectations/README.md) · [实发预览](replay-note-live.json) · [模型页与独立检查](note-page.json) · [两档几何与操作](note-delivery.json)

## 模型计量

| 原现场制页实发 `deepseek-flash` | 输入 | 输出 | 其中推理 | 总 token | 模型用时 | Studio 整轮 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 500 元局部制页 | 3,911 | 420 | 257 | 4,331 | 1.916 秒 | 4.889 秒 |
| 明确空值后的备注制页 | 3,987 | 6,120 | 5,090 | 10,107 | 22.442 秒 | 24.656 秒 |
| 合计 | 7,898 | 6,540 | 5,347 | **14,438** | **24.358 秒** | |

两次实发均一次成功。出站包含对应变更、必要的动作和查询声明、稳定行为及既有合成项目页面。归档输入与模拟计量通过当时的试验客户端注入，原轮次的混合计量页会显示 `simulated`。切换产品入口后，新请求使用产品自己的用量记录。归档回放现在从单独命令启动临时数据根，以历史原词、契约、独立预期和制页结果复验。备注首败沿用合成的空修正，原回执及实发账本均保留。 [500 元账本](threshold-page.json) · [备注账本](note-page.json) · [备注首败](replay-note-first.json) · [离线回放命令](replay.mjs)

## 同端口恢复

在 `E:/AISEP_New` 执行。`start` 可安全复用 4387，`restart` 核对实例号、PID 和数据根。在途写入、发布任务或端口被其他服务占用时会报错退出。日志在 `tmp/workspace-final/studio-launch.jsonl`。

```powershell
node proposal/evidence/2026-12-23-workspace/showcase/launch.mjs status
node proposal/evidence/2026-12-23-workspace/showcase/launch.mjs start
node proposal/evidence/2026-12-23-workspace/showcase/launch.mjs restart
```

离线回放可从同一目录运行。

```powershell
node proposal/evidence/2026-12-23-workspace/showcase/replay.mjs
```

产品模式复验确认六个现场项目文件、契约和页面摘要一致，两档 Chrome 重新打开六个深链。同一浏览器标签页恢复了对话、事由和金额草稿。4385、4386 保持原 PID，4383 验证时无监听，4386 的六个旧项目文件摘要一致。当前运行源码的 Git HEAD、工作树摘要、实例号和 PID 见最新回执。旧固定演示的工作库与更早归档的差异已记录在原回执。 [产品模式复验](product-final-result.json) · [原重启回执](restart-verified-result.json) · [联调发现](defects.md)
