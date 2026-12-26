# 短需求真实 Studio 贯通

2026 年 12 月 23 日，北京时间。真实 Studio 首次新建、单笔保存、刷新读回和跨身份可见性通过。初次混合请求因 CSS 校验被拒。修复版回放原答后实发一次，生成绿色按钮预览，V1 本人读取规则继续生效。双人写入正对照通过。 [可交互项目](http://127.0.0.1:4396/?project=p_20261223_c3e95a) · [初次运行的只读协作记录](http://127.0.0.1:4392/?project=p_20261223_c3e95a&view=collaboration)

## 候选和预检

实发使用 4392 的隔离 React Studio、Chrome 159 和原生 Kernel 入口。预检使用空项目目录和单独的协作查询夹具，实发在独立空目录新建合成项目。各次预检沿用当时各自的候选。

| 冻结候选 SHA-256 前缀 | Chrome 与协作 GET | 定向 | 首败 |
| --- | --- | --- | --- |
| `07763a6fd83c` | Chrome 打开空工作台，草稿未发；写入门闩返回 403 | 未运行 | 预检后共享副本变化。 [预检](r-J1GD95/preflight.json) |
| `6aaab3485ed1` | Chrome 通过，协作 GET 200，零模型调用 | 61/62 | 协作集成期待 `AFTER_CHECK`，实际为 `VERIFY_THEN_VIEW`。 [原始日志](r-RRsIOX/targeted-tests.log) |
| `272f4e482ead` | Chrome 通过，协作 GET 200，零模型调用 | 66/67 | 上一首败通过，新接入的 Studio 回放缺 `commands.create` 目标。 [原始日志](r-qqwKww/targeted-tests.log) |
| `78e186b87353` | Chrome 通过，协作 GET 200，零模型调用 | 66/67 | 协作目标断言通过。同一用例 Windows 清理时 SQLite 尚未关闭，目录删除返回 `EPERM`。 [原始日志](r-Ozf8c8/targeted-tests.log) |
| `49debb23b94b` | Chrome 通过，协作 GET 200，零模型调用 | 65/67 | SQLite 清理通过。公开投影再次丢失逐规则目标，同时另一个集成用例记录的制页节点缺前置边。 [原始日志](r-JMXbnj/targeted-tests.log) |

已将预检断言和原始日志交给 A/C 源码组。各次预检分别按对应指纹汇总。实发候选的路由首轮、生成、任务计划和协作四文件共 67 项，66 通过、1 失败、0 跳过。

## 实发启动

按 18:02 后确认的准入条件，固定候选 `78e186b87353c49b627b06f624475060900eb38252d6dd7f24ce88d8f31bd417`（2,055 个文件）。18:03:05 由实际 Chrome 在 4392 创建隔离项目 `p_20261223_c3e95a`「今天完成了什么」并发送一次原话。项目创建 HTTP 200，DeepSeek 第一次传输收到 HTTP 200 响应头，协作 GET HTTP 200 读到正在运行的首稿节点。正常客户端经 Studio 的标准 `loadEnvFile` 取得配置，实际调用模型为 `deepseek-flash`，每调用上限 32,768 token。 [本轮开启记录](r-Ozf8c8/live-authorized.json) · [浏览器原始过程](r-Ozf8c8/browser.jsonl) · [运行中截图](r-Ozf8c8/1798020172573-observe.png)

## 首次原型与实际试用

“我想做一个下班前随手记下今天完成了什么的小工具”直接生成 V1，零题卡、零补答。协作记录为 `graph / VERIFY_AND_VIEW`，独立核验与制页在首稿后并行启动，18:06:19 安装完成。项目理解显示独立验收 2/2。 [首稿截图](r-Ozf8c8/1798020172576-observe.png) · [首稿运行状态](r-Ozf8c8/1798020172579-observe-native.json)

18:06:39，Chrome 以林夏（`owner-1`）在右栏填“整理周会纪要”，点击“记下一条”一次。`addNote` 响应成功（seq 13），生成页面随后发出 `myNotes`（seq 15），服务端应答和可见列表均包含该笔。刷新后仍可见（seq 24）。切陈晨（`owner-2`）时查询结果和可见列表均无该笔（seq 27），切回林夏恢复（seq 30）。两人同角色，V1 查询 `myNotes.where` 比较记录的 `_createdBy` 与 `actor.id`。 [保存和读回](r-Ozf8c8/entry-read.json) · [保存结果截图](r-Ozf8c8/1798020172582-entry-read.png) · [陈晨对照](r-Ozf8c8/1798020172590-switched-identity.png)

## 混合请求与首败

18:07:16 发送一次“把保存按钮换成绿色，另外只能看到自己写的内容”。首个模型结果给出样式编辑和沿用本人过滤的说明。内核复用 V1 业务契约，并在尝试局部样式编辑失败后记录 `delegate / STYLE_REPLAN`，目标为 `view`，保留项为规则和数据。18:08:01 制页节点失败，API 返回 HTTP 409 `UI_INVALID`。用户版显示“页面生成 2 次仍未通过检查”，并呈现“只续画原型”。本轮已包含一次自动纠错。 [唯一发送记录](sent-mixed.json) · [首个失败响应](r-Ozf8c8/first-native-failure.json) · [拒绝截图](r-Ozf8c8/1798020172597-native-failure.png)

同指纹离线复现了三次校验的具体位置。初始路由首项把背景和边框两条声明合并为一个锚点。首个制页结果也合并了多条声明，并提出增加自定义属性。两者在首个编辑处被 `UI_EDIT_SCOPE` 拒绝。自动纠错拆开了声明，单独的绿色 `background` 通过原校验，第二条 `border:1px solid #2f7d4f` 仍被拒。当前限制接受 `border-color`，拒绝 `border` 简写。整批提交失败使可用的背景编辑也未落地。离线复验只执行原校验器，零外部调用。 [制页首败](r-Ozf8c8/native-final/project-kernel/175e3e2d-423d-4780-bdb6-faacea0b123c/ui-failure-1.json) · [自动纠错诊断](r-Ozf8c8/native-final/project-kernel/175e3e2d-423d-4780-bdb6-faacea0b123c/ui-failure-2.json) · [复验证据](r-Ozf8c8/verified-result.json)

工作版仍为 V1，契约和生成页 SHA-256 前后一致，预览未创建。实际按钮底色仍为 `rgb(169, 80, 44)`。失败之后通过 Chrome 再验证同一笔入库记录，林夏刷新可见（seq 42），陈晨不可见（seq 45），切回林夏可见（seq 48）。每次同时检查真实 `myNotes` 应答和页面可见文字。这次证明了 V1 原有的内核读取边界及拒绝后的保留。新增读取规则和成功改色均未发生。 [失败后按钮](r-Ozf8c8/1798020172604-save-style.png) · [失败后跨身份](r-Ozf8c8/1798020172610-switched-identity.png) · [复验证据](r-Ozf8c8/verified-result.json)

## 真实调用和收尾

| 用户轮次 | 北京时间，开始至结算 | 墙钟 | 调用 | 输入 / 输出 token | 合计 token |
| --- | --- | ---: | ---: | ---: | ---: |
| 首次新建 | 18:03:05.078 至 18:06:19.287 | 194.209 秒 | 3 | 11,965 / 30,852 | 42,817 |
| 混合请求 | 18:07:16.690 至 18:08:01.318 | 44.628 秒 | 3 | 29,973 / 6,571 | 36,544 |
| 共计 | | | 6 | 41,938 / 37,423 | 79,361 |

首轮用量为首稿 12,659、独立验收 2,957、界面 27,201。混合轮为契约判断 13,859、界面 10,529、自动纠错 12,156。六次传输的响应头均为 HTTP 200，六条原生用量均已结算，页面拒绝由 Kernel 返回。程序节点单独展示，用量以底层模型调用计。普通试用、刷新、切身份和开发者版查看的新增模型调用为零。 [原生对账](r-Ozf8c8/native-final/accounting.json) · [传输记录](r-Ozf8c8/native-final/transport.jsonl)

18:10:21 从 Studio 开发者版进入“协作”，可见首轮已完成、混合轮失败，以及混合轮的程序失败和两个已执行的界面子节点。18:11:26 关闭测试 Chrome。封存后隔离 4392 保留只读展示，项目和协作入口核对均为 HTTP 200，发出数仍为 6、在途为 0。该实例的写入入口已关，功能试用以封存前的 Chrome 证据为准。项目数据保存在本轮隔离根。执行结束重新计算的 2,055 个源文件指纹与开跑时完全一致。根目录 `git diff --check` 返回 0，Git 报出现有 CRLF 转 LF 提示。 [协作截图](r-Ozf8c8/1798020172615-collaboration.png) · [公开协作记录](r-Ozf8c8/native-final/orchestration.json) · [封存核对](r-Ozf8c8/verified-result.json)

以上为初次真实运行的独立结算，共 6 次模型调用、79,361 token。以下补测保留上述工作版、证据和首败。

## 双人写入正对照

从已封存的 4392 实际 V1 和试用库复制到单独的 4395 实例，启动前逐文件核对复制内容，使用初次指纹 `78e186b87353`。林夏原有一笔“整理周会纪要”（记录 1）。18:18:42 陈晨在 Chrome 以同角色另一身份点击一次保存，写入“归档设计草图”（记录 2）。随后切人、刷新，分别核对服务端 `myNotes` 和生成页的可见文字。林夏只读到记录 1，陈晨只读到记录 2，新增模型调用为零。4395 验证后停止，数据副本留存。 [核验明细](r-z4TiEI/positive-control.json) · [原始浏览器过程](r-z4TiEI/browser.jsonl) · [林夏](r-z4TiEI/1798021118295-switched-identity.png) · [陈晨](r-z4TiEI/1798021118301-switched-identity.png)

正对照启动先遇到 4393 已占用（`EADDRINUSE`），改用空闲的 4395。隔离启动工具首次未识别新增的对照模式，返回 `INVALID_INSTANCE`。修正工具后成功启动，两次启动首败均发生在业务操作前。 [启动诊断](r-x6fRuD/startup-failure.jsonl)

## 修复后回放、实发与交付

修复后固定候选 `ee8333a86701db9c2242be67a34f7f06703cd15a89d751aad52bae73f53ade1b`（2,057 文件）。新实例复制自 4392 原 V1 和单笔试用记录。原中断和已失败协作轮次保留，复制件只移除了用于接续页面的临时指针，以便相同原话重新走完整路由。正对照的第二条记录继续保存在 4395 的独立数据副本。 [复制范围和指纹](r-ZDDGTV/fork-input.json) · [候选清单](r-ZDDGTV/native-final/source.json)

18:20:25 至 18:20:29，从实际 V1 采用的 HTML 和契约出发，使用 4392 的原始 `04.txt`（SHA-256 `5d23ed09445e115c35f65f860e1b22483cf374ba7a1c3d357440b7bd8d2cd5bb`）重走修复后的路由和 Chrome 页面检查。结果为 `direct / LOCAL_CHANGE`，编辑后 HTML 与归档补丁的精确应用一致，契约相同，零制页重试、零外部调用。 [同候选原答回放](r-ZDDGTV/04-replay.json)

18:20:58.468 通过 4396 的正常 Studio 对话实发同一句混合请求一次，18:21:11.660 结算，耗时 13.192 秒。真实路由为 `direct / LOCAL_CHANGE`，模型决定样式编辑，Kernel 检查并生成预览。DeepSeek 调用 1 次、11,420 token（输入 9,830、输出 1,590），零重试、零新增失败。追加后两段实发共 7 次调用、90,781 token。 [修复轮原始过程](r-ZDDGTV/browser.jsonl) · [修复轮核算](r-ZDDGTV/native-final/accounting.json) · [协作截图](r-ZDDGTV/1798021246493-collaboration.png)

绿色预览的实际按钮背景为 `rgb(47, 125, 79)`。原 V1 与预览的完整业务契约逐项相同，读取条件仍在 Kernel 查询。林夏刷新有本人的记录（seq 31），陈晨看不到该记录（seq 34），切回林夏读到原记录（seq 37）。预览保持待采用。 [绿色按钮截图](r-ZDDGTV/1798021246482-save-style.png) · [陈晨对照](r-ZDDGTV/1798021246488-switched-identity.png) · [同版本复核](r-ZDDGTV/repair-verified.json)

18:23:22 以相同源码和项目数据启动 4396 的交互入口。18:24:03 用没有联调请求头的新 Chrome 会话打开，Studio 和实际查询均 HTTP 200，可见原记录和绿色按钮，对话输入可用。切换过程中没有新增模型调用。4392 保持只读并保留首败，既有服务与项目使用各自的数据。 [可交互项目](http://127.0.0.1:4396/?project=p_20261223_c3e95a) · [交接核验](r-ZDDGTV/handoff.json) · [交接截图](r-ZDDGTV/handoff.png)

采用、导出和部署未实测。修复版运行了精确原答回放和指定实发复验。根目录 `git diff --check` 复核返回 0，显示既有 CRLF 转 LF 提示。联调只写 `tmp/route-first/` 与本证据目录。旧 G3 b01 保持用户中止状态。
