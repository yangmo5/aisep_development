# 4386 Studio 连续修改与试用现场

2026 年 12 月 23 日（UTC+8）。此处的项目、身份和业务数据都用于隔离试用。模型请求通过本机 Studio 的 Kernel `conversation` 接口发出，沿用现有 DeepSeek 配置。采用动作由脚本执行了一次，属于试用验证。

## 打开项目

| 项目 | 可以直接核对的内容 | Chrome 桌面实图 |
| --- | --- | --- |
| [报销本 · 改前基线](http://127.0.0.1:4386/?project=p_20261223_4d9cae) | 归档原话、三条实答、原契约和旧布局。200 元直接通过，旧 300 元等负责人处理。同事乙另有一笔 422 元。 | [1440×900](screens/base-1440.png) · [1280×800](screens/base-1280.png) |
| [报销本 · 连续修改实测](http://127.0.0.1:4386/?project=p_20261223_b010f7) | 真实 DeepSeek 生成的布局修订已在隔离 V1 模拟采用。状态、两种身份的列表和原始问答可继续查看。 | [改后 1440×900](screens/live-navigation-1440-after-refresh.png) · [改后 1280×800](screens/live-navigation-1280-after-refresh.png) |
| [报销本 · 500 元固定回放](http://127.0.0.1:4386/?project=p_20261223_5340e3) | 手工构造的只改新单预览，沿用实测布局。旧 300 仍待批，新 300 已通过，501 待批。两位负责人都能看待办。 | [本人 1440×900](screens/final-threshold-1440-claimant.png) · [负责人 1280×800](screens/final-threshold-1280-manager.png) |
| [报销本 · 备注候选](http://127.0.0.1:4386/?project=p_20261223_67f573) | `visual/` 事先由模型生成的页面及选填备注固定契约。带备注 200 元通过，留空 201 元可提交且待批，刷新读回。 | [1440×900](screens/expense-verified-1440-trial.png) · [1280×800](screens/expense-verified-1280-trial.png) |
| [乒乓球计分 · 制页候选](http://127.0.0.1:4386/?project=p_20261223_e757e9) | `visual/` 事先由模型生成的页面。在空局给左方记首分，再给右方加一分，刷新读回 1:1。 | [1:0 · 1440×900](screens/points-1440-trial.png) · [1:1 · 1280×800](screens/points-1280-trial.png) |
| [共享仪器预约 · 制页候选](http://127.0.0.1:4386/?project=p_20261223_fdc27c) | `visual/` 事先由模型生成的页面。离心机 A 的 09:00–10:00 和 10:00–11:00 均可读。重叠预约被 `GUARD` 拒绝，前后两笔记录逐字段相等。 | [刷新后 1440×900](screens/booking-verified-1440-trial.png) · [拒绝 1280×800](screens/booking-verified-1280-trial.png) |

候选的安装复用了 `startTrial`。原始项目文件、SQLite 工作库和试用身份由 4386 独立创建。原问答来自归档，归档的答复本身是原试验的模拟回答。计分安装时恢复了同契约的完整独立验收，`visual/` 快照内的摘要仅用于追溯。各个安装回执包含真实候选来源、输入哈希和工作版摘要。[报销](install-live.json) · [备注](install-expense.json) · [计分](install-points.json) · [预约](install-booking.json)

## 真实模型与累计改动

| 轮次 | 观察结果 | 证据 |
| --- | --- | --- |
| 调整布局 | 金额框 112 → 172 px，高度 36 → 40 px，字高配置 14 → 19 px。提交键 84 → 92 px，位于右侧同一行。两档右栏实际宽 748 / 661 px，契约与原有操作保持。 | [请求与模型账本](layout.result.json) · [旧布局几何](capture-base.json) · [新布局几何](capture-layout.json) |
| 「加个选填备注。」 | 首试 HTTP 409 `UNVERIFIED_CHANGE`，布局继续可试。独立预期要求 `note: null` 返回 `TYPE`。实际选填文本接受该输入，自动纠正把空值改存空串，独立预期仍不同意写入。 | [首次失败](note.result.json) |
| 一次明确空白语义的修正 | 允许留空、省略或传 `null`，要求继承原有可见范围。客户端达到 Node 原先的响应头时限。服务端最终进度归零，未产生修正轮次或新预览，原布局仍可试。独立验收改在 `role_boundaries` 第 7 步失败，实际 `pendingApprovals` 返回 `ROLE`。通过只读接口收回最终状态，随后将验收脚本的 HTTP 客户端改为明确的整体超时。 | [修正回收](correction.result.json) · [客户端首败](transport-failures.jsonl) |
| 「去掉备注，保留刚才的样式。」 | 提交到仍生效的布局预览，返回第 2 稿。字段表、业务契约、页面源码均与第 1 稿一致。两档 Chrome 的金额框和提交键位置、宽高逐项一致。脚本采用一次，仍为 V1，仅保留一条外观修订，三条基线记录一致。实际装入的备注字段删除路径待测。 | [真实请求](remove.result.json) · [两档几何](capture-remove.json) · [模拟采用](adoption.result.json) |
| 「从现在起500元以内提交就过，只改新单」 | HTTP 409 `UNVERIFIED_CHANGE`。独立验收 5/6，零元仍拒绝，但预期 `TYPE`、内核 `GUARD`，和旧契约的正金额校验分层不一致。自动纠正后仍拒绝安装预览，现有 V1 外观和基线记录保留。生成审阅仍可打开已采用 V1，失败改口没有留下可见的未落实记录，后续应核对交付门禁。 | [请求与工作版读回](future.result.json) · [独立预期差异](rejected-candidate.json) |

真实 500 元候选契约带一个默认 200 的 `approvalLimit` 字段，新单写入 500。用现有内核在另一份新 SQLite 库单独回放该拒绝候选，8/8 检查通过，包含旧 300 可审批、新 300 直接通过、新 501 待批、另一同事只见本人和零元仍按 `GUARD` 拒绝。这次回放只执行已经生成的契约。真实 Studio 的制页、连续修改后的采用与交付仍未完成。[候选来源、隔离执行与诊断](rejected-candidate.json)

| 真实 `deepseek-flash` 请求 | 调用 | 其中产品自动纠正 | 账本 token | 模型耗时 | Studio 请求耗时 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 布局 | 2 | 0 | 17,941 | 15.21 秒 | 17.50 秒 |
| 备注 | 3 | 1 | 55,062 | 198.58 秒 | 199.56 秒 |
| 备注一次有据修正 | 3 | 1 | 78,000 | 328.64 秒 | 客户端超时，服务端结果用只读接口收回 |
| 去备注 | 2 | 0 | 21,224 | 29.91 秒 | 86.84 秒 |
| 500 元 | 3 | 1 | 59,397 | 139.85 秒 | 141.08 秒 |
| 合计 | **13** | **3** | **231,624** | **712.19 秒** | |

调用数均有产品账本记录，未知用量为 0。采用、固定回放、候选安装、浏览器读回、导航和审阅的新增模型调用均为 0。[逐次调用、工序、输入输出与推理 token](audit-current.json)

固定回放的 7 项检查均通过。新单 200、201、300、500 元提交即通过，501 元待批。旧 300 元继续待批，两位负责人均得到旧 300 和新 501 的可点审批编号。另一位同事只见自己的 422 元单。同事审批、负责人提交均被拒，拒绝前后的读回一致。Chrome 在两档视口实际切人并刷新。检查实图时发现固定副本的中栏仍沿用 V1 的 200 元说明，修正其预览摘要后，两档实测中栏与右栏均说明新单 500 元。固定回放使用合成数据，零模型调用、零正式交付。[固定契约与页面来源](fixed-preview.result.json) · [动作与回读](fixed-cases.result.json) · [修正前对照](screens/reloaded-threshold-1280-manager.png) · [摘要修正](fixed-display-alignment.json) · [两档最终实录](browser-final-threshold.json)

## 浏览器验收

系统 Chrome 159.0.8154.113 在 1440×900、1280×800 打开报销基线和真改后项目。切换到同事乙后填写对话和金额表单草稿，依次打开开发者版的 DSL 权限、变更、项目知识、实践库、契约和页面源码，再回用户版。两类草稿与同一身份跨刷新保留，切回甲看不到乙的草稿。两档均实际打开生成审阅并返回，审阅期间零网络请求。全程无业务提交、模型请求或构建请求。[基线实测](browser-baseline-navigation.json) · [重启后真改项目实测](browser-live-navigation.json)

| 开发者版实图 | 1440×900 | 1280×800 |
| --- | --- | --- |
| DSL 权限矩阵 | [实图](screens/live-navigation-1440-dsl.png) | [实图](screens/live-navigation-1280-dsl.png) |
| 变更对照 | [实图](screens/live-navigation-1440-changes.png) | [实图](screens/live-navigation-1280-changes.png) |
| 项目知识 | [实图](screens/live-navigation-1440-knowledge-project.png) | [实图](screens/live-navigation-1280-knowledge-project.png) |
| 页面源码 | [实图](screens/live-navigation-1440-page-source.png) | [实图](screens/live-navigation-1280-page-source.png) |
| 刷新返回后 | [实图](screens/live-navigation-1440-after-refresh.png) | [实图](screens/live-navigation-1280-after-refresh.png) |

三处浏览器脚本首败均保留。实践搜索是 `searchbox`，原脚本查找 `textbox`。备注留空以空串保存，原断言要求 `null`。预约拒绝的实际反馈是「未新增预约：请调整起止时间后重试」，原脚本只匹配重叠字样。修正均在本目录验收脚本内，备注复验直接读回已存记录，预约复验仅重试拒绝路径。[导航首败](browser-baseline-nav.json) · [备注首败](browser-expense.json) · [预约首败](browser-booking.json) · [计分命令](browser-points.json) · [备注复核](browser-expense-verified.json) · [预约复核](browser-booking-verified.json)

## 数据与启动

隔离数据在 `E:/AISEP_New/tmp/workspace-4386/studio`。每个深链的项目号对应 `projects/<项目号>/kernel/`，其中 `working.sqlite` 为采用工作版，`conversation.json` 为真实或归档轮次，`previews/` 为当前预览副本。模型原始使用账本位于该项目 `kernel/<运行号>/usage.jsonl`。Vite 缓存与发布目录都在隔离根内。

从 `E:/AISEP_New` 运行下列任一命令。`start` 会复用已核对身份的实例；端口被其他服务占用时查找 4387–4396。需要应用代码更新时，`restart` 只结束当前启动器确认的实例，在无在途写入时重新加载代码，继续使用原隔离数据。该入口通过运行时读取既有配置，工作区配置文件无需更新。

```powershell
node proposal/evidence/2026-12-23-workspace/live/launch.mjs status
node proposal/evidence/2026-12-23-workspace/live/launch.mjs start
node proposal/evidence/2026-12-23-workspace/live/launch.mjs restart
```

`install.mjs` 可核对这批项目的安装及来源。`capture.mjs`、`browser.mjs`、`audit.mjs` 可重复做独立读回，新的截图使用新标签。`real.mjs` 实发前以独占方式落盘请求，已有请求记录时会停止重发。`fixed.mjs` 只在专用固定回放项目上建立预览。

第一版启动器会把已由客户端断开的模型请求一直计成在途。确认所有已发轮次均停止且无发布任务后，用记录中的实例号和 PID 排空并重启 4386，修正了断连计数回收。随后原启动命令成功复用实例，常规 `restart` 也实测成功。六项目契约、页面、SQLite 工作库和可见数据跨重启一致，固定预览库也逐字节一致。当前端口 4386 正常监听，原 4385 的 PID 206460 保持。本轮 4383 在开始和验收时均未见监听。[重启前](audit-before-recycle.json) · [重启后](audit-current.json) · [最终实例](audit-final.json)
