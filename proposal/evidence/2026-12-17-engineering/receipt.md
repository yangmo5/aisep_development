# 12 月 17 日从原型到独立应用的执行记录

北京时间 2026 年 12 月 17 日 01:09:02 开工，预定 10:09 左右完成最后一项。按[任务书](../../plans/2026-12-17-aisep-engineering-app.md)的业务判据核验。所有浏览器审阅、采用、生成请求与部署由测试身份在副本中执行，均无真人交付确认。未修改原件或复制试用记录到正式库。下方时间为北京时间，JSON 时间用 UTC。

## 01:09–01:22 从试用到起草

[开工快照](baseline.json)含八份工作版、独立试用状态摘要、起止和配置。产品默认工程执行器为 internal，本轮隔离试验使用 DeepSeek 工程适配器 high，普通模型沿用 Flash high。先保留[名称及公开查询失败](native-red.log)，改为按实际证据和操作类型提供起草。公开查询只声明匿名成功，受限查询保留拒绝验证。第一组 68 项定向检查通过。[首次回放](replay-b.json) 7/8 可保存验收建议。剩余镜片属于试算表，原示例未覆盖编辑。新试算表从创建时带编辑和无目标拒绝。旧试算表另用原输入构造两个同名目标，按稳定标识只改一个，保留原场景。[初次补录](replay-c.json)因空身份字段不合规格而失败，纠正后[复测](replay-d.json) 8/8，所有原试用数据摘要相同，零自动确认、零模型起草。这一结果限于草稿。

## 01:16–01:28 第一次真实工程

原始隔离项目在 code/data/studio-engineering-1217，单独保留。首轮回放[一步等待错误](clinic-first/walk.json)和[应用方案刷新时误判](clinic-resume/walk.json)均发生在浏览器脚本中。修正后[确认并生成](clinic-launch/walk.json)由浏览器完整提交，未截获或替换生成请求，实际 run 为 r_mxqeaneo_bbce。浏览器刷新恢复观察到工程图，系统指令被当作英文用户消息。原因是语义摘要和记录文件摘要错配。已为两种标识分别绑定，保留真实原话。

[用量账本](usage.jsonl)第一轮工程观察到 40 条模型消息、42 次工具调用，合计报告 4,566,051 token，其中 4,385,408 缓存，53,009 非缓存输入和 127,634 输出。底层重试及中断时的在途用量未知。01:27:23 在隔离项目主动停止长上下文生成以保留余量，外部进程终止确认未能取得，未发布。关闭本次试验服务器后脚本轮询报 fetch failed。保留原现场，未手改执行锁、未沿用生成文件。原 4356 服务独立。

**复盘**　七条条件仍为泛化英文句，未把原型计算、约束与关联操作呈现给用户。工程侧既有预填只识别少数模型类型，诊所和打印落入重写业务界面的长上下文路径。优先改共用编译和身份交接，使正式界面能复用声明的字段、关系、角色和条件。用两领域和原始冻结规格复验。其余已知 token 余量 433,949。先做本地独立验证，把有限的实发留给有明确价值的操作。预计余 8 小时 41 分钟。

## 01:28–01:54 两个领域首次独立运行

[编译前的五项失败](linked-red.log)中，验收只描述一般行为，关联单据没有正式界面绑定。当前从已采用的操作、必需键查询、更新目标、表头、权限和约束提取正式界面。金额沿用规格声明的单位，计时输入以当地民用时间按分钟换算。外部设计、特殊约束、未覆盖的操作仍需工程编写。见[两类真规格与生成回归](linked-next.log)、[本地执行边界](local-green.log)、[镜片编辑与旧表回放](sheet-tests2.log)。仅完整预填、无附加开发任务、无图、无额外指示、原样绑定生成请求时走本地编译。仍执行计划、独立检查、正式工程核验与发布。运行编号、执行器和检查回执在 `code/data/studio-engineering-1217b/projects/<项目>/runs/`。本轮不允许外部工程再次实发，实测本地路径没有调用适配器。运行版本见[冻结清单](frozen-b2.json)。

| 环节 | 诊所 | 共享打印 |
| --- | --- | --- |
| 浏览器发出启动请求，经原工程服务发布 | [r_mxqf5r7k_1fb1](clinic-b2/walk.json)，`rev_001` | [r_mxqf7zkg_9fc8](print-b/walk.json)，`rev_001` |
| 部署后从 Studio 打开登录页 | [部署重试](clinic-retry/walk.json) | [打开应用](print-deploy/walk.json) |
| 空库开始，由浏览器操作并逐次读 SQLite | [五单、两批、三笔应收](clinic-business/result.json) | [三账号、两张打印任务](print-business/result.json) |
| 关闭隔离 Studio 后，从独立备份恢复并启动 | [旧账和库存一致](clinic-independent/result.json) | [三角色登录和任务状态](print-independent/result.json) |

**第一版业务结果**　诊所首单 80 元，另一个批次 70 元，两剂 140 元。按输入「确认时按批号扣一剂」，两剂也只扣一次。缺货、取消后和重复确认都返回拒绝，完整业务数据无变化。打印在未确认齐和手工标记缺料时拒绝，另一单三方确认后开打，三个账号读取一致。首版不能处理失败后重打或自动计算克数。试用数据未迁移。两个原库均作[独立备份与另库恢复](backup-b1.json)，恢复前后业务内容一致，业务验证脚本见[共同入口](application.mjs)、[诊所](clinic.mjs)与[打印](printing.mjs)。

**仍然失败的交互**　[第一次脚本](clinic-b/walk.json)误判异步审阅。两次真实发布均因脚本未展开菜单，在进入部署前终止，另一次浏览器接续部署，不计连续全程。诊所[另一项目正在构建时](clinic-deploy/walk.json)提示可部署却无按钮。两项目同时操作时第一次诊所部署健康检查超时，见[当次记录](clinic-redeploy/walk.json)，单独重试成功。采用方案后仍重复审阅。工程页[默认展示英文图](clinic-b2/resume.png)，中栏收到的系统请求已正确显示中文，但完工消息仍是英文。

**复盘**　对独立备份可用性已有正证据。需再验真实同库升级、完全连续的浏览器流程、普通启动器、新题和异常回退。状态读取 CPU 采样中，三次请求共约 13 秒，其中 5.2 秒在计算执行器指纹。该性能样本来自另一个无部署记录的副本，仅用于定位。后续先处理升级；对性能改动用同一输入对照，保留有实际差异时重验的约束。到 01:54 已知模型增量零，尚余 433,949 token，预计余 8 小时 15 分钟。

## 01:54–02:26 同库升级与第一条连续路径

在 b 副本[人工替换旧验收建议的脚本](clinic-v2edit/walk.json)在等待部署时超时，后台随后完成。第二版虽能打开，[同库首笔新单](clinic-business-v2/result.json)却返回 422。旧记录没有新引入的历史费率，导致下一次写入重新验证全部记录时失败。此前检查使用空库，没有发现。现在仅对有可核对前版、同一收费动作和字段结构的固定费率转为分单费率，在正式启动事务中补充缺失的原费率，再复核金额。已有历史值不覆盖，无法证明旧费率、金额矛盾或校验失败则中止。见[真实升级备份回放](upgrade-workspace.log)和[用例](upgrade.test.mjs)。

工作版第二次起草仍显示旧收费，是因原建议被当成手写条件沿用。现在按历史审阅记录来源及摘要更新受变更影响的生成部分，保留人工备注，手写冲突留给用户复核。见[变更与工程回归](changed-green.log)。在[冻结代码 c](frozen-c.json)与新副本使用默认 internal 配置，仅走完整可编译部分。以下每次审阅都是测试模拟，真实请求直达 Studio，没有替换生成或部署请求。

- [第一版 r_mxqgdjyw_b315](clinic-c/walk.json)一次浏览器连续走完原型、审阅、生成、刷新、部署、打开。[第一版合成账](clinic-business-c/result.json)包含五张单和两批库存。
- [反馈、试用、采用](clinic-change-c/change.json)和[第二版 r_mxqgk740_470b](clinic-v2c/walk.json)同样完成，验收中不再需要手改旧价。部署初始化记录显示两个 revision 指向同一数据目录。
- [第二版实际办理](clinic-business-v2c/result.json)从第一版 80、70、140 元三笔和 5/0 两批库存继续。09:00 手填开封，12:59 成功收 85 元，13:00 返回 409。拒绝前后完整业务数据相同，最终库存 4/0。原三笔固定价 20 元，新单 25 元。不能据此推定所有模式变化都能自动迁移。

**复盘**　已经证明两版的实际同库业务，但首次配置、重复审阅、生成和部署时的等待、旧应用能否在失败期间继续使用仍需实测。点击至打开仍需数分钟。新进度页已有[13 条测试](progress-tests.log)，尚未在这次冻结代码中启用。下一步检查旧服务生命周期、真实等待、用户账号和简化必要确认。继续在独立副本试共享打印。新增外部模型调用零，已知余量 433,949 token。预计余 7 小时 43 分钟。

## 02:26–02:54 启动、并行使用与改需求期间的连续性

[共享打印 c](print-c/walk.json)以默认执行器一次连续生成、部署和打开，[三个角色](print-business-c/result.json)登录后完成交接，首版缺料、未确认齐仍被拒绝。先在[两应用同浏览器](two-tabs-c.json)发现先登录的一方需再次登录。修正应用间的登录状态隔离，在 e 副本[重新生成诊所](clinic-e/walk.json)和[共享打印](print-e/walk.json)，两者的[诊所业务](clinic-business-e/result.json)和[打印业务](print-business-e/result.json)都通过，[同一浏览器刷新后两页均保留登录](two-tabs-e.json)。测试使用实际页面，未读取浏览器凭据。见[应用生成回归](tabs.log)。

[两份备份](backup-c2.json)分别恢复到新目录。关闭测试 Studio 后，独立启动[第二版诊所](c-restore-clinic/result.json)和[共享打印](c-restore-print/result.json)，在浏览器核对旧库存和账目、开打状态。另把 Studio 重启，原目录[重新部署](c-reopen/walk.json)并[登录原库](c-reopen-biz/result.json)，四笔应收和两批库存保持。验证脚本读取发布目录，核对构建摘要。原独立副本地址与后续固定地址区分。

**交互与性能**　旧 c 第二版读项目、读部署和再读项目分别为 [17,012、62,987、16,689 毫秒](c-timing.json)。CPU 采样表明同一次读取中，健康检查多次重复核验大批文件。把读取限定在一次操作里，加入工作版、生成的语义代码、应用文件和证据指纹。e 版第一版同类请求分别为 [5,835、3,930、5,399 毫秒](e-timing.json)。初始版本和后台负载不同，不据此计算严格提速倍数。新进度页[第一次打开失败](clinic-d/walk.json)，空运行错误取值。修正后发现刷新时 [00:00](clinic-e/resume.png) 和[完工记录未返回时误判](clinic-e/finished.png)。改用真实事件的 time，区分等待回执和无可部署版。351 个模块在本次磁盘上每轮全读约 360 毫秒，文件属性核对约 3 毫秒。新增摘要复用后仍核对完整目录成员、文件身份、大小和高精度变更时间，在状态检查结束时重读内容。见[23 条回归](status-green.log)。

**下一步改变**　编辑工作版后，[实际旧应用被关闭](old-e.json)，原因是部署把需求变化与运行中的版本失效混为一谈。当前优先在已持有的进程上核验原发布证据，独立标识旧版入口。不能用历史发布启动任意旧程序或当作新版本完成。[前版入口测试](predecessor-tests.log)只覆盖投影，须继续实测。另在采用本机应用方案后比较整个工作版，纯工程变更才允许用户一次明确沿用验收、范围和查询权限。见[两项最初失败](continuation-red.log)、[同条件复测](continuation.log)。补充本机创建账号向导，验证取消、错误密码、角色、重复账号与正常创建，见[管理工具试验](operator.log)。准备浏览器完整复验及独立交付包。

**新题**　[四条短句与业务反例](unseen.md)在实发前独立拟定，见[内容摘要](unseen-sha.json)。本阶段新增模型调用零，余 433,949 已知 token。预计余 7 小时 15 分钟。

## 02:54–03:10 变更期间旧版、独立下载和陌生短句

**连续性**　f 副本的[诊所首版](clinic-f/walk.json)和[第一轮实办](clinic-business-f/result.json)成功。在[提交并采用变更](clinic-change-f/change.json)后，Studio 已识别工作版过期，仍保留原版服务。[原地址两次 200](old-f.json)，[登录后核实三笔旧账](previous-business-f/result.json)。对已持有的进程核实原有发布身份，不允许以旧版冒充当前工作版。[第二版](clinic-v2f/walk.json) 39/39 步通过，启动后[旧账不变，239 分钟收 85 元，240 分钟拒绝](clinic-business-v2f/result.json)。[共享打印](print-f/walk.json) 16/16 步，[三角色实办](print-business-f/result.json)通过。[两份备份](backup-f2.json)恢复到不同目录。上述三次工程页计时分别为 30、35 和 24 秒，并非整段审阅到打开的耗时。[f 诊所二版状态读取](f-timing-v2.json)为 5,824、4,023、5,692 毫秒。原应用和规则改动期间共存已实测，尚需验证实际发布拒绝和切换中的恢复。

**账号和交付**　增加本地终端账号开通、明确数据目录和独立空库 ZIP。用新副本[诊所 g](clinic-g/walk.json)和[业务](clinic-business-g/result.json)复验。[首次下载](download-g/result.json)测试等待普通 response 超时。改为监听浏览器真实下载，独立请求核对散列，[1280×800 中文键盘下载](download-g2/result.json) 41,575 字节，两份相同，过期版本请求 409。不能由此推断压缩包能运行，下一步独立解压验证。全量回归已启动。

**陌生短句**　真实模型首答[阅读](unseen/N1-initial/turn.json)可记录书名和当前页，[录音棚](unseen/N2-initial/turn.json)出现了尺寸、损耗、采购的离题问题，[校刊](unseen/N3-initial/turn.json)有交稿和通过，[调拨](unseen/N4-initial/turn.json)只有单据状态。[补充录音时间和计费规则](unseen/N2-answer/turn.json)后得到可表达的分段公式。固定采购文案来自统一入口对计算工具的默认问题卡。优先解决语境误导，再检验实际计算与存储。尚无一题完成盲测全部业务。实发 6 次 33,423 token，含一笔追加展示调用。累计已知 4,599,474，余 400,526，外部工程不再实发。预计余约 6 小时 59 分。

## 03:10–03:33 解压交付、长流程退化与计费反例

**独立交付**　[1440×900 英文下载](download-g3/result.json)与中文 ZIP 摘要一致。用 [ZIP 完整性与目录核对](portable-g-unpack.json)验证 20 项，解压到含空格和中文的目录。真实运行 `01-setup.cmd`，经本地终端选择护士角色、输入合成账号和私密口令、显式确认。`02-start.cmd` 所调用的 `node server.mjs --desktop` 在解压目录启动。[执行记录](portable-g-run.json)、[首次空库实办](portable-g-first/result.json)和[重启回读](portable-g-read/result.json)均成功。启动脚本的第二个命令文件尚未直接双击。原向导和启动提示均为英文。[实测重现](cli-zh-red.log)后改为结合原始需求、动作与标题，中文角色复用原型词汇。[19 项定向回归](cli-zh-green.log)通过。另在本轮 4367 实验服务关闭的情况下，从 f 的独立备份启动[诊所二版](restore-f-clinic/result.json)和[打印一版](restore-f-print/result.json)，旧账号、账和各任务状态保留。

**性能优化反例**　[首次全量](full-initial.log)共 1,455 项，1,449 通过，失败计数 5（含嵌套父测试），跳过 1。模拟文件属性不变、检查器内容变化，缓存跨越了独立审核边界，导致生命周期读取 500 或第二次审核未执行。[最小反例](validator-red.log)复现。限定仅在同步计算中复用，状态读取在进入和退出时重读内容。[涉及的 20 项](validator-green.log)通过。全量仍需复验。

**部署显示异常**　h 的[诊所](clinic-h/walk.json)和[共享打印](print-h/walk.json)均实际生成部署。浏览器原页却没有打开应用入口。打印实际 POST 返回运行中，后续 GET 允许打开，[界面](print-h/after-deploy-2.png)却显示旧连接错误。原因是另一种本机应用连接独立请求超过 4 秒，错误回执覆盖已验证的版本。新窗口无第二次部署即可打开[诊所](reopen-h/walk.json)和[打印](reopen-print-h/walk.json)，[诊所](clinic-business-h/result.json)和[打印](print-business-h/result.json)业务均通过。调整为当前可核实的生成部署优先，切换时忽略过期连接响应。[回归前](app-priority-red.log)和[回归后](app-priority-green.log)。

**运行版连续性**　h [改需求后](clinic-change-h/change.json)[旧服务可用](old-h.json)，[核对三笔应收](previous-business-h/result.json)。第一次检查不可用的[模拟条件](outage-h.json)晚于调度，模拟接口被调用零次，[实际第二版通过并发布](clinic-block-h/walk.json)。此例不能作为缺少前置会拦截的证据。没有发出二版部署请求，首版却已停止。[同浏览器访问未能进入](two-tabs-h.json)，[按发布记录独立复核](history-h.json)仍能匹配先前身份和完整文件。优先改到真实工程事件触发受控故障，再核对发布完成到部署前的存活期。

**录音计费**　[首答后实际办理](unseen/N2-business/result.json)60、61、90、91 分钟得到 90、125、125、160 元。0、721 分钟未写入，刷新保留。缺少 500 元合计。第一次[改价](unseen/N2-change/turn.json)实发走 surface-change，脚本只等 conversation 导致超时，[重读](unseen/N2-after-change/result.json)原有记录保留，尚无变更通过证据。[先失败](sheet-intake-red.log)，随后允许模型按实际业务设计问题，老采购问题继续回放。新增逐笔按显示精度合计，未更改可勾选试算的精度逻辑。[20 项定向测试](sheet-intake-green.log)。[同一短句再试](unseen/N2-initial2/turn.json)四个计费问题，优惠缺少用户依据，仍嫌啰嗦。[答复后](unseen/N2-answer2/turn.json)[再次实办](unseen/N2-business2/result.json)，四笔、500.00 元，拒绝和刷新均通过。未验证变更生效日和正式应用。

**成本和排序**　Studio 已知 9 次 44,352 token，累计 4,610,403，余 389,597。工程外部仍为第一轮一次。优先完成真实发布失败和旧版存活的证据，再按用户能否独立使用评估陌生需求。预计余 6 小时 36 分。

## 03:33–03:47 首次重试暴露旧进程提前停止

[原页面直接打开](clinic-i/walk.json)恢复。[首版业务](clinic-business-i/result.json)、[改动工作版](clinic-change-i/change.json)、[旧应用读账](previous-business-i/result.json)后，在工程开始事件临时模拟独立检查器不可用。[拒绝核对](check-block-i.json)的 15 个文件及输入、计划对应本次工程。未导入，未发布，只有首版，旧账未变。第一次读旧版脚本错误地将需求已采用当成工作版仍过期，改按已采用和运行版身份分别判断。[实际点重试](retry-i/result.json)没有再次审批，工程通过，03:38:12 首版仍可用，03:38:16 只读状态后已停止，发生在点部署之前。[之后显式部署](deploy-after-retry-i/walk.json)和[二版业务](business-after-retry-i/result.json)仍可完成。缺口是换版连续性。

[最小复现](installed-red.log)显示同一项目读取新环境会覆盖运行版的环境快照，即使两个版本都不调用模型。按环境分别记录仍被运行进程持有的快照，保留显式环境修改时失效的行为。[定向回归](installed-green.log)通过。干净 j 副本[首版](clinic-j/walk.json)、[五笔试办](clinic-business-j/result.json)、[再次模拟](outage-j.json)与[闸门核对](check-block-j.json)完成。旧版仍返回 200，三笔账与库存没变。下一步在不部署的窗口核实正常重试是否仍会中断业务。不能由此推断安装中断后会自动恢复。

[阅读工具同名记录](unseen/N1-resume/result.json)保留了 0、84 页。原首测在查询加载时就读空列表。[补充约束](unseen/N1-supplement/turn.json)没有进入具体修改，只反问修改哪一项。另发现接入提示词升级后旧版表单识别回退，[最小反例](historical-collection-red.log)与[复测](historical-collection-green.log)保留。已用最初两本书的副本另起无实发工程，检查是否能从原始短句生成。已知用量仍为 4,610,403，余 389,597。预计余 6 小时 22 分。

## 03:47–03:55 重试、恢复、下载及陌生短句真实交付

[界面重试](retry-j/result.json)一次请求沿用已审核输入，首版地址在重试、二版发布后、读取部署状态后均为 200。[点部署前旧账号再查](predeploy-j/result.json)未变。[部署二版](deploy-after-retry-j/walk.json)后[同库办理](business-after-retry-j/result.json)核对三笔原账、239 和 240 分钟两侧。打印[首版部署](print-j/walk.json)和[三个角色交接](print-business-j/result.json)通过。[浏览器同一配置两应用](two-tabs-j.json)均不需要重新登录。[备份](backup-j2.json)后关闭本次 4367 实验 Studio，从两份副本独立启动，[诊所](restore-j-clinic/result.json)和[打印](restore-j-print/result.json)均可读回。原 4356 未改。仍未模拟安装中途故障。

[诊所首次下载](download-j/result.json)时另一项目正在生成。头部显示运行中，却出现[英文静态预览](download-j/app.png)，没有下载。`openSystem` 用了跨项目的调度忙碌状态。[复现](busy-red.log)后仅将打开运行版改成本项目核验，保留部署互斥。[回归](busy-green.log)通过。空闲时[1280 中文](download-j2/result.json)与[1440 英文](download-print-j/result.json)均能用键盘展开账号命令和下载。两份 ZIP 解压到带中文和空格的新目录，直接执行 `01-setup.cmd`、`02-start.cmd`。分别[诊所二版](portable-j-run.json)和[打印首版](portable-print-j-run.json)向导、启动为中文，空库实办与关停再启动均通过。繁忙时的下载还需新版本复测。

[第二次全量回归](full-second.log)共 1,465 项，通过 1,464，跳过 1，失败 0，早于后续清单改动。N1 旧试用副本[第一次正式生成](read-k/walk.json)触发工程模型请求，被实验限制拦住。原本清单要带导出或图表等呈现效果才会进入本地生成。用全新领域[课程进度复现](personal-red.log)再修通用清单分支，[定向 28 项](personal-green.log)。[干净副本重跑](read-l/walk.json)生成、检查、安装、打开成功。首次登录脚本[错误等待空表格](personal-l/error.png)，实际为空状态。修正选择器后[实办](personal-l2/result.json)确认空库、同名书、只改第二本和刷新 0/84。最初短句没有要求总页数，不能当成整题通过。

当前最大缺口转到用户如何修改已经用过的工作版，以及改动能否像诊所一样保留既有数据。先处理纸面和实际差异最大的跨角色打印变更，并推进阅读约束。工程实发未增加，已知 4,610,403，剩 389,597，时间约余 6 小时 14 分。

## 03:55–04:23 共享任务的反馈定位与历史授权

**原始失败**　打印首版同一任务重复开始在[已生成服务的内存副本](print-repeat-j.json)返回成功且没有变化。向 4370 发送[封存原话](print-change-initial/result.json)，实发 5 次 87,274 token，约 147 秒，返回内部错误 `FEEDBACK_SCOPE_OUTSIDE`，工作版未改变。审阅请求的记录表、操作和例子被拒绝。直接复现[匹配的对象](scope-red.log)是“提交人”，可关联对象为空。按同一业务键的必需条件和实际写入角色指向受约束操作，[复测](scope-green.log)正确识别开始动作。真实改名和明确引用角色仍只指向角色。

**修复重点**　保留原有三方确认和缺料拒绝。在具有同一键、可验证确认关系的操作上，用一次模型仅提取执行动作、批准人、无需额外批准的重试次数、预留量、单位和用户的动作名。由共用实现编译动作、前置要求与可独立复验的场景。手填可用量和需要量。第一次开始单独校验，失败每次写原因，前两次可直接重打，之后每次均需单独批准。授权按既有角色，尚未绑定创建任务的个人。原任务从零次起算，仅存最近的原因，未模拟仓库自动扣减。首次[缺少入口](repeat-policy-red.log)，首次编译[两个动作共享表达式导致错用输入](repeat-policy-1.log)，复制各自输入表达式后[五个场景](repeat-policy-3.log)通过。

[m 副本原话试用](print-preview-m/result.json) 1 次 726 token，模型 1.861 秒，实际预览 19g 不够、20g 刚好成功，采用后旧记录仍在且试填未写入。[首次审阅脚本](print-v2m/walk.json)误用了诊所条件。修正后[未填新字段授权原因](print-next-m/walk.json)，再[显式填入后](print-final-m/walk.json)仍无法采用。最小复现[新旧授权均指向首句](query-source-red.log)，用户填原因也会被拒。让实际修改存储与查询投影的反馈对应自己的需求原文，保留显式授权。用上一版比对计算新增字段。[先失败](query-label-red.log)，[显式模拟授权](query-label-1.log)与[相关 31 项](query-label-regression.log)通过。只改展示的要求不会取得权限。

[n 副本首版](print-n/walk.json)与[三角色](print-business-n/result.json)通过，[同一句反馈](print-preview-n/result.json) 1 次 697 token，1.707 秒，复验 19 和 20g。接着验证升级、同库保留、授权消费和重启。累计已知 4,699,100，余 300,900，预计余 5 小时 46 分。

## 04:23–04:37 新动作不能沿用已经过期的接口

[n 真实审阅](print-next-n/walk.json)显示了新增字段。填写理由后查询授权成功，但点确认时，旧方案的六个操作仍被当作最新版。采用规格被 `APPLICATION_PROFILE_INVALID` 拒绝，没有开始构建。基于该项目历史的[隔离复现](rebind-environment.mjs)先后暴露[缺少差异提示](rebind-red.log)、[旧方案被当成自然语言需求](rebind-source.log)、[每条业务场景全部引用旧工程方案](rebind-scenario.log)。

解决办法是保留对完整接口和角色的检查。在已有规格审阅后比对操作、参数和绑定。由本机整理的方案可以按工作版重新整理，定制方案仍显式审阅。只能替换当前用户看到的那一份方案，历史不删。核对实际工程差异后单独重放业务，保留所有业务来源。只有工程方案变化时才允许再次确认沿用刚审过的内容。过期替换、变更的访问权限和未授权的操作不能自动通过。[复现转绿](rebind-green.log)得到两个新增操作、一处填写变化，共八个操作。[定向检查 16 项](rebind-tests.log)通过，另用陶艺价目表复现输入、定制配置和旧版拒绝，含新增用例的[同组 11 项](rebind-native.log)通过，重叠测试不累加。

[o 干净首版](print-o/walk.json)在[三方交接](print-business-o/result.json)后看见成功与缺料各一单。[同句反馈](print-preview-o/result.json)一次 900 token，再次验证 19g 不够和 20g 刚好。04:36:25 [二版](print-next-o/walk.json)通过浏览器进入实际工程。累计已知 4,700,000 token，包含 Studio 17 次 133,949，剩 300,000。未报告的用量仍未知。

## 04:37–04:48 从跨角色升级到两份离线数据库

[打印二版业务](print-v2-business-o/result.json)在同一数据库中读取首版两单与原账号。三个身份通过中文表单发起 18 次业务请求，9 次成功，9 次按预期拒绝且业务库状态不变。另有一次[全空格原因](print-v2-business-o/missing-reason.png)在表单拦截并保留用量。J-201 不能重复开始，前两次重打不用再批准，第三次须提交人同意。已有授权时若 119−100 只余 19，拒绝且不消耗授权。120−100 余 20 时成功，第四次又被拒。J-202 仍缺料。新任务 J-203 走三方确认和两次余量边界，结果正确。[单独调用已生成业务层](print-repeat-o.json)给足用量后仍拒绝重复开始，修复了[最初的假成功](print-repeat-j.json)。[最终页面](print-v2-business-o/final.png)布尔列太多，需要提高辨识度。批准按角色而非具体创建人，手填用量，未扣实物库存，失败原因只保留最近一次。

[诊所重新走首版](clinic-o/walk.json)、[实办](clinic-business-o/result.json)、[变更试用](clinic-change-o/change.json)、[旧账复读](previous-business-o/result.json)、[第二版工程](clinic-next-o/walk.json)和[升级同库](clinic-v2-business-o/result.json)。只有填写项变化也能识别。旧账 80、70、140 元，09:00 至 12:59 收 85 元，至 13:00 拒绝且无额外扣减。两个项目各自[诊所备份](backup-oclinic.json)和[打印备份](backup-o2.json)恢复到新目录。关闭本次实验 Studio 4374 后，独立启动 [4376 诊所](restore-clinic-o/result.json)与 [4375 打印](restore-print-o/result.json)，两套数据库都可用原测试账号读回。

[并行下载首试](download-print-o/result.json)证明旧修复只覆盖打开，另一个项目生成时下载收到 JSON。[空闲时](download-print-o2/result.json)成功。[失败回归](download-red.log)定位到下载与部署共用全局锁，改为下载只核对当前工程和已安装版本。前端核对 ZIP 后再交给浏览器保存，失败留在原页。[定向回归](download-green.log)通过。另一个问题是旧版停止后才发现新应用和历史数据不兼容。加入运行版的数据库副本试运行，试运行完再停旧版和备份。测试覆盖复制期间继续写入、错误的数据库结构、启动失败与保留原数据。[新增用例失败](rehearse-red.log)和[14 项通过](rehearse-green.log)均保留。接着做真实并发下载、正常切换和模拟失败，不能断言全面自动回滚。

## 04:48–04:55 并行下载和在线试启动

[p 副本下载](download-busy-p/result.json)在另一个项目生成期间返回 41,704 字节 ZIP，页面与直接下载摘要一致，过期版本返回 409。首条[时间记录](overlap-p.json)误读了结束字段，补用实际运行记录的 endedAt 校验，[完整时间对照](overlap-confirm-p.json)显示 04:50:23.533 开始，04:51:12.939 结束，下载 04:50:24.042 至 04:50:50.051，全程重叠。该诊所[二版升级](clinic-next-p/walk.json)在旧版仍在线时从同一数据库的副本[试启动候选](upgrade-preflight-p.json)，3.509 秒后通过。[升级后实办](clinic-v2-business-p/result.json)和[另一个项目](personal-p/result.json)均通过。仅覆盖此次正常切换，不推断所有故障可回滚。

## 04:55–05:13 从一句阅读记录到带约束的第二版

[原句](unseen/N1-initial/turn.json)只有书名与当前页。当前页不能超过总页数、版本区分和初始值不能从原句推出。[封存补充](unseen/N1-supplement.txt)后需要一次能同时处理字段和行内限制的操作。用车间订单先做[失败复现](list-red.log)，遇到[旧试用数据迁移问题](list-1.log)后[保留原值](list-3.log)，再修[应用未接布尔字段](list-client-red.log)，[32 项](list-5.log)通过。整数旧值未知，新增可选文字为空，开关默认关闭。默认隐藏可切回，不改变查询权限。原有权限和增列授权仍须分别核对。

[首版生成](read-q/walk.json)在[应用中](personal-q/result.json)登记两本同名书，分别 0 与 84 页。原型的[首次补充](read-flow-q/result.json)用时 184 毫秒即被模型服务拒绝，HTTP 400，用量未知。JSON 响应模式没有在提示里明说 JSON，[先失败](list-json-red.log)再[修复](list-json-green.log)。[同句再试](read-flow-qr/result.json)使用 962 token，加搁置开关 631 token。预览后分别明确采用，301 大于 300 时输入保留，旧表不变。首次搁置后脚本在列表装载中误读到 0 行。[接续复读](read-flow-qr2/result.json)通过，切换全部不会写入，取消搁置后保持原页码。已增加列表装载状态。

[二版生成和部署](read-next-qr/walk.json)成功，旧账号仍可登录。首版记录总页数待补且无试用备注。[第一次独立实办](personal-v2-qr/result.json)依次补录两版，正好读完仍可见，301 被拒。搁置后刚收到写请求响应时脚本读到旧的两行，[截图已是一行](personal-v2-qr/error.png)。[同一数据库接续](personal-v2-qr2/result.json)先核对已搁置的唯一行，再测刷新、找回、恢复、同名新增和未填备注默认值。[恢复到新目录](backup-q2.json)，关掉 4374 后在 [4377 登录复读三本](restore-read-q/result.json)。

**阶段复盘**　表单与服务实际有限制，二版审阅仅列出字段。[订单审阅先失败](list-review-red.log)再[通过](list-review-green.log)，现从同一工作版显示数字界限、预填、可选文字和可逆隐藏。工程用例也曾[缺少上限拒绝](list-bound-red.log)，补上新增与修改的上限拒绝，[定向回归通过](list-bound-green.log)。接下来从干净副本复验，再查计费工作表能否保留旧账和真实交付。05:13 已知累计 4,701,593，含 Studio 20 次尝试，其中 19 次已知 135,542，1 次未知。余 298,407，不再调用外部工程适配器。

## 05:13–05:18 阅读全链路复验与下一项

用[冻结版本 r](frozen-r.json)从原始短句生成的工作版再走一次。[首版](read-r/walk.json)部署后，[同名两本书](personal-r/result.json)分别为 0 与 84 页。[原句补充和变更](read-flow-r/result.json)两次实际模型调用，1,239 与 659 token。两次预览均明确采用，实际操作、默认隐藏、恢复和重载连续通过。[新版审阅](read-next-r/walk.json)包括总页数最小 1、当前页初值 0、非负、不得超过总页数、备注可选及搁置可恢复。二版工程通过后[独立应用开办](personal-v2-r/result.json)完成所有原始数据、越界、回读和隐藏复读，无需接续运行。[下载](download-read-r/result.json)为 44,848 字节，过期请求 409。录音棚旧有试算不能直接编译到同一正式界面，维修工费测试[先失败](sheet-app-red.log)，改为打包相同计算与录入逻辑，整张表通过计算后才允许写入，见[通过](sheet-app-green.log)和[20 项回归](sheet-app-regression.log)。下一步检查真实应用、跨期计价和另两项协作短句。已知累计 4,703,491，余 296,509。

## 05:18–05:31 第四个应用及结算生效日

[录音棚首版](sound-s/walk.json)与[独立实办](sound-business-s/result.json)无试用数据，60、61、90、91 分钟收 90、125、125、160 元。0、721、1.5 拒绝，整库不变，刷新合计 500.00 元。最初工作表只保存输入值，如果直接改系数会让旧账按新价投影。定向用维修计价而非录音领域，从[未支持变价](sheet-rate-red.log)加入按业务日生效的单价和服务端赋值的计价版本。核对按日期排序后的稳定标识，[跨两次调价和未来日预付旧单](sheet-rate-math.log)通过。新规则只选原公式中唯一的单价乘项。原公式、其他数值、时间单位、舍入和历史单据均保留。历史记录未另存货币凭证，依赖原公式和版本链可复算，尚不等同于不可变会计账簿。

变更以预览时本机日期解析，明确展示年月日。跨日按哪天判断由测试人员根据封存答案在预览中选择。[预览前失败](sheet-preview-red.log)和[确认回归](sheet-preview-green.log)覆盖假日期、假价格、临时改动、过期和第二次改价。原工程[审阅只显示编号](sheet-label-red.log)，现在[写明日期和新旧价](sheet-label-green.log)。[交互相关 44 项](sheet-ui-regression.log)通过。

[干净首版 t](sound-t/walk.json)与[独立四笔账](sound-business-t/result.json)后，用[原话改价](sound-change-t/result.json)。一次 Flash high，999 token。在预览内把日期依据从结算日期改成录音开始日，未额外请求模型，确认后预存四笔保留。原型 2026-12-31、2027-01-01 同为 61 分钟，分别 125、130 元，合计 755 元。[运行中的首版正式库](sound-prior-t/result.json)仍为 500 元。[二版审阅与部署](sound-next-t/walk.json)后，[实办](sound-v2-t/result.json)在以上两笔之外增加 1 月 2 日的 91、60 分钟，各收 170、90 元。721 分钟拒绝。共 8 笔 1,015 元，刷新相同。[下载](download-sound-t/result.json)为 64,193 字节。[备份](backup-t2.json)恢复到新目录并关闭测试 Studio 后，[4383 再登录](restore-sound-t/result.json)八笔与总额不变。业务日期来自手填，服务器不推断录音时长或采集支付，跨期演算使用合成未来日期。

## 05:28–05:33 两项新题暴露共同断点

[校刊补充](unseen/N3-supplement/turn.json)和[库房补充](unseen/N4-supplement/turn.json)分别走了流程变更和清单增列，均返回 409。另起副本分别点击[校刊继续分析](unseen/N3-supplement-full/turn.json)和[库房继续分析](unseen/N4-supplement-full/turn.json)，两例都没有进一步实发分析。定位到 FEEDBACK_TARGET_REQUIRED，反馈要求先在已有对象中找到一个目标，但实际是多个操作和新的业务对象。把旧表继续加列也不能证明库存已扣减。下一步先核对能否在明确预览、不丢数据的条件下调整工作版的业务结构，再补交接、退回重提、在途和到货。已知累计 4,708,994，其中 Studio 27 次尝试已知 142,943，一次未知。余 291,006，预计余约 4 小时 36 分。

## 05:33–05:58 由简单交接转入有退回意见的协作

四条新题从耗时低的清单一路做到多人协作后，问题转向了后续原话能否真正改变业务结构。图纸、展签两组本地验证先得到[失败](revision-red.log)。直接提交后[还不能逐字段复审](revision-1.log)。增加条件判断后[一个场景超过八步](revision-2.log)，拆分成权限、退回和修改三个可分别复验的场景后[通过](revision-green.log)。对只有第一句、无业务记录和无审批的工作版，可以先比较新的业务结构再由用户采用。[失败](shape-red.log)后能变更，起草验收又因保存草稿没有成功回放被[阻断](shape-1.log)，补齐后[通过](shape-green.log)。生成物从[缺编辑器](proof-package-red.log)到[相关 17 项通过](proof-package-green.log)。已有记录、已确认结构或明确的个人查阅范围不能用这条路径直接替换。

[校刊原句之后的第一次补充 w](proof-w/result.json)实发 1,704 token，模型同时把主编号列入内容，拒绝生成。[重复字段测试](shape-key-red.log)后只合并同名、必填、单行文本编号，仍拒绝其他类型或可选冲突，[结果](shape-key-green.log)。[wb 同句重试](proof-wb/result.json)实发 1,400 token。原来是指定个人接收，新预览明示编辑和校对都能看所有稿件，原提交人才能改。[同名稿原型](proof-trial-wb/result.json)退回 E1，通过 E2，空白原因未写入，修改重送后 E1 通过。[首版生成并打开](proof-build-wb/walk.json)和[两个测试账号](proof-business-wb/result.json)复现相同操作。校刊软件记录何时能排版，范围不含实际排版。

项目理解已更新，对话却仍只显示最初的建议。已采用的流程反馈未被对话投影读取。[两个用例先失败](feedback-red.log)，加入工作版变更和替换结构的来源，原话与选择的生效日分开记录，[17 项通过](feedback-green.log)。[新副本 wc](proof-wc/result.json)再发相同补充，实发 2,743 token。刷新后只有一次原话和对应答复。补了直接提交选项、认领后保存、按字段退回和明确个人可见的限制，见[先失败](proof-intake-red.log)和[28 项回归](proof-intake-green.log)。尚未把原来按人交接的所有项目转换成共享流程。

[重审变更](proof-change-wb/result.json)实发 318 token。[原型二版](proof-trial2-wb/result.json)原样、只改标题均保留通过，正文变更后必须重交，三版提交和原意见都在。[第一次二版工程](proof-next-wb/walk.json)审阅文本正确，要求对三个查询全部解释扩大查看范围，测试停在此处。核对[前后差异](proof-access-wb.json)，角色、行范围、字段未扩大，仅新增修改操作和业务来源。根据真实反馈、声明动作和服务端记录的新增操作核对旧范围，只有原范围可完整重建才允许重新确认；仍然必须由用户明确授权，不自动沿用。见[失败](scope-action-red.log)、[12 项回归](scope-action-green.log)和[相同项目复读](proof-access-replay.json)。后续用新的完整隔离副本复验。已知累计 4,715,159，余 284,841。

## 05:58–06:10 校刊跨角色和改正文重审

[新副本首轮](proof-wc/result.json)保留编辑补充和选择。先在[试用区](proof-trial-wc/result.json)办理，再[生成](proof-build-wc/walk.json)，用两个[应用账号](proof-business-wc/result.json)核对同题 E1 和 E2 分离、空白理由拒绝、退回和再次提交。[变更](proof-change-wc/result.json)后在[试用区](proof-trial2-wc/result.json)和[同库二版](proof-v2-wc/result.json)重复检验，只改标题、原样保存均可继续排版，改正文需要重审。三次提交和第一次意见保留。[工程二版](proof-next-wc/walk.json)通过 36 步，[下载](download-proof-wc/result.json)为 53,571 字节。4387 关闭后，在 4388 从[备份](backup-wc2.json)独立[读回](proof-restore-wc/result.json)两稿、四次提交、十二条事件。排版是状态，未做排版编辑器。

[全量测试第三轮](full-third.log)发现应用环境替换接受空的旧环境标识。收紧替换条件后[定向测试](env-replacement-green.log)通过。重新输入[一句校刊需求并回答](unseen/N3-answer-wc/turn.json)的结果仍然提到认领和重复的通过文案，见[修改前](shorts-red.log)和[修改后](shorts-green.log)。这条新建路径与已有工作版中途变更分别核验。

## 06:10–06:35 调拨从首笔移库到在途和收货

调拨以来源、目标、业务键、数量和操作形成共同声明。原型和交付软件读取同一份规则，各用自己的数据。首轮[工程失败](move-failure-xa.json)时，原型能算库存，生成服务缺少 `sum`。补齐共用运行时的求和、角色判断、必填、集合成员和文本运算后，见[回归](transfer-runtime-green.log)。[第二次首版](move-xb/result.json)和[二版](move-v2-xb/result.json)的数字正确，但甲乙两个库房变成了一号库二号库，只作诊断。对明确的并列简称恢复共同后缀，核对模型结果、工作版和项目理解，[先失败](transfer-names-red.log)，[再通过](transfer-names-green.log)。

[第三次解释](move-xc/result.json)及[变更](move-change-xc/result.json)分别实发 1,432 和 286 token。[首版试用](move-trial-xc/result.json)、[工程 14 步](move-build-xc/walk.json)、[空库使用](move-business-xc/result.json)均按甲库、乙库和款号加尺码办理。M 从 8、1 调 5 后为 3、6，L 仍为 3、0。[二版试用](move-trial2-xc/result.json)、[工程 18 步](move-next-xc/walk.json)和[实际应用](move-v2-xc/result.json)在发出后是 1、6、在途 2，收货后是 1、8、在途 0。两个窗口重复收货时第二次未写入。另有[下载](download-move-xc/result.json)、[备份](backup-xc2.json)和 4391 停机后 4392 [独立复读六条流水](move-restore-xc/result.json)。[新建短需求](unseen/N4-initial-xa/turn.json)的[两道题](unseen/N4-answer-xa/turn.json)也能进入[首版试用](move-short-trial-xa/result.json)。部分收货、审批、采购、批次和序列号未覆盖。

## 06:35–06:56 失败升级能否留住旧服务和恢复入口

先前验证过独立检查器缺席会挡住发布。这次在[试验服务器](fault-start.mjs)仅改一次性演练副本，将一笔旧费写成 161，不改运行库和生成程序。yd 的脚本地址错误使[第一次](clinic-next-yd/walk.json)未注入，随后[部署成功](clinic-precheck-yd/walk.json)不计失败演练。ye [真正触发](test-history-ye.json) `DEPLOYMENT_UPGRADE_PRECHECK_FAILED`，[HTTP 409](clinic-next-ye/walk.json)，[旧账号仍能读账](after-interrupt-ye/result.json)，刷新后却找不到原因。

由运行实例保留失败候选的完整标识和原因，读取时只对同一次运行和同一候选显示。换包、重启或成功替换后不再沿用。[失败测试](precheck-red.log)和[18 项回归](precheck-green.log)。yf [干净副本](test-history-yf.json)再次制造失败，[页面记录](clinic-next-yf/walk.json)显示旧版仍运行，刷新后[重试部署和打开运行版](clinic-next-yf/reopened.png)均可见。[旧版三笔账和库存](after-interrupt-yf/result.json)不变。[再次部署](clinic-retry-yf/walk.json)后[旧账 80、新账 85 和 239/240 分钟边界](clinic-v2-business-yf/result.json)正确，[下载](download-clinic-yf/result.json) 43,404 字节。覆盖停旧版前的候选试运行失败，未证明切换中断时自动回滚或 Studio 进程重启后继续显示同一错误。

## 06:56–07:22 三方确认的可读性和真实入口复核

[早期打印表](print-v2-business-o/final.png)把多列是、否都放在主表。根据同一动作和每项唯一填写角色合并连续确认列，保留独立的库存和开打状态。[先失败](handoff-display-red.log)，[回归通过](handoff-display-green.log)。集中复验中[首版](print-business-za/result.json)能[按键展开](print-business-za/pending.png)六项，[二版](print-v2-business-za/result.json)重打和批准约束仍在。[最终画面](print-v2-business-za/final.png)中第二张任务三人都确认，库存仍不足，不能开打。

[同一 Studio 的集中复验](check-six-za.json)从 07:10 开始，代码清单见[快照](frozen-za.json)。独立的 4397 副本上，[真实浏览器](entry-entry/result.json)八份项目均出现本地验收草稿，打开首屏没有写入，每份只提交一次本地起草。零模型、零确认、零发布，试用摘要未改。与[临时副本离线回放](replay-final.json)一致。留言板浏览公开，账号与内容管理查询仅管理员。后续用测试身份单独推进镜片和留言板。镜片[发布并打开](lens-entry/walk.json)，[同名业务](lens-business-entry/result.json)两组分别计算，拒绝零值时完整保留输入，只改第二组后刷新仍可读。留言板[转入需要模型的路径](forum-entry/walk.json)，离线测试不允许调用，未交付。

[第四轮全量测试](full-fourth.log)发现增加求和等运算后服务体积超过原 18 KiB 限制。合并重复的有序比较、逐行谓词和按键处理，未改阈值，[14 项通过](compact-green.log)。重新[输入校刊一句话](unseen/N3-initial-rethink/turn.json)、[回答两题](unseen/N3-answer-rethink/turn.json)后直接填稿件，项目理解不再提认领。[两个试用身份](proof-short-trial-rethink/result.json)完成退回、改稿、重交与刷新，未改写最初盲测结论。

## 07:22–07:43 将列表、比例、按次计量交给正式应用

共用登记册视图和投影后，原型与正式应用都使用稳定记录编号，服务端提供历史事件编号和时间。[首次失败](register-app-red.log)和[49 项通过](register-app-green.log)。[征询表首次构建](votes-regs/walk.json)留下[六个差异](field-order-failures.json)。预期与得到的对象内容相同，仅属性顺序不同。改用结构比较，继续严格校验数组次序和类型。[失败用例](replay-records-red.log)和[11 项通过](replay-records-green.log)。[重新生成](votes-regb/walk.json)后，[两单元四户](votes-business-regb/result.json)可以各有一户 101。筛选乙单元后列表两条，同意比例仍以全部四户为分母。修改乙 101 后从 1/4 到 2/4，甲 101 不变，保留五条历史。[筛选状态](votes-business-regb/filtered.png)和[修改结果](votes-business-regb/updated.png)。可调整阈值若没有相应查询，仍然不能走该交付路径。

[饮水应用的测试](activity-app-red.log)覆盖授权列表、初始设置和定时器。[定向回归](activity-app-green.log)通过后，[首次构建](water-build-watera/walk.json)仍未通过独立检查。在空库运行实际管理程序，发现把列表的空值写入了整数字段。改为按列类型初始化，不改变生成物。[再次生成](water-build-waterb/walk.json)后，从目标 2000、快捷 250、间隔 60 分钟、默认关闭开始，改到目标 1500 和快捷 300。[浏览器实测](water-business-waterb/result.json)当日累计 750、剩余 750，补录 1、6、7 天前后，[七天窗口](water-business-waterb/week.png)排除第七天前的记录。计时 60,645 毫秒[显示到期提醒](water-business-waterb/due.png)，第二窗口关闭后原窗口跨过下个间隔无重复提醒。用[备份](backup-waterb1.json)在新目录[独立启动](restore-waterb1.json)并[复读六笔](restore-water-waterb/result.json)。范围限单一使用者的计量记录与页内提醒。未证明关浏览器后仍会通知、每人独立目标或启动小于两秒。

## 07:43–07:55 区分正式应用、独立副本和常规重启

[集中回放](check-six-za.json)六个项目各完成两版，07:43:18 结束。[备份和恢复](backup-za2.json)逐库比较业务记录。关闭实验 Studio 后，在 4401–4406 [重新打开六份独立应用](restore-za2.json)，测试账号均可登录。下载物不含已有账号或业务数据。[第一轮 Windows 实机安装](portable-za.json)四份通过、两份失败，定位到测试程序中文字转码错误，未改变生成包或放宽校验。[同一批包的再次安装](portable-zaprime.json)六份通过。每份在带中文和空格路径解压，检查 CRC，用 `01-setup.cmd` 建账号，`02-start.cmd` 启动，从空库写入，再次启动并复读。

与此同时，[常规 Studio 重新打开 za](deploy-normal-za.json)六份均提示历史工程过期。以诊所为例，[两份代码逐项比较](drift-detail.json)工作版、候选、查询授权、场景、模型和查询内容一致，规格摘要不同。`identity.mjs` 将需求和 DSL 执行程序纳入实现摘要。生成与重新启动之间程序升级，原证据无法继续使用。保留此约束并区分两项问题。相同代码能否重新启动，升级后用户能否恢复到正确审阅入口。

## 07:55–08:15 从统计提示补到真实晋级规则

[旧版训犬应用](dogs-regb/walk.json)可以生成，[4 次全成功](level-regb/result.json)竟可直接标记达标。转用组装考核构建[首批反例](progress-red.log)。条件必须来自明确的晋级要求、有序唯一档位、固定次数门槛、比例和分子上界。仅提示、数值不一致和不明确的额外列不会自动变成硬规则。用整数乘法比较原始比例，避免显示值四舍五入改变结论。录入从 0/0 开始，成功、失败、另记各走同一条原子写入，历史保留操作者。新档需上档达标，禁止改档跳级或破坏已启用的上档。

旧工作版已有三档未达标数据。[原本无法采用](level-readonly-red.log)，改为[后续未解锁档位只读](level-readonly-green.log)，历史不合格却已标为合格的冲突仍需先处理。[对话预览与模拟采用](level-regd-feedback/result.json)前后数据摘要相同，第一档增加另记和一次失败，达到 4/5，刷新后原第二档恢复填写。[首个工程复验](dogs-regd/walk.json)在起草失败。独立核对程序不会预测按次操作，补齐计数和历史快照的预期结果，保留[失败](level-release-red.log)与[51 项回归](level-release-green.log)。

新副本[原型复验](level-rege-feedback/result.json)后通过[真实构建](dogs-rege/walk.json)。[第一次正式操作](level-rege-app/result.json)数据库已写入 4/6，测试在页面完成回读前就读取按钮状态。改成等待当前行和对应历史后，用[下载包](download-level-rege/result.json)从空库[再次实测](portable-level-level-rege-first/result.json)。4/4 被挡，另记不改变次数，4/5 刚好达标。第二档一个窗口已从 4/5 变为 4/6，另一个窗口仍能提交，服务端拒绝并返回 409，历史仍为十条。[重启包](portable-level-level-rege-read/result.json)和[同代码常规 Studio 重启](deploy-normal-rege.json)均可打开，[常规版读回](level-rege-normal/result.json)两档十条历史。

## 08:15–08:18 升级验证器后的入口

按工作版相同直接显示已确认，会让历史版本和当前审阅状态混淆。[故障测试](currency-red.log)后，版本列表标出当前验证器变化和需更新的审阅。旧包与授权不自动续用。[23 项回归](currency-green.log)。浏览器[首测](review-stale/result.json)仍进入已结束的生成进度，原因是右上角只看到了上次的开发阶段。改为通过已有的需求讨论切换进入复核。[再次打开](review-stale2/result.json)显示「重新核对」及具体原因，无 POST、无构建、不替用户作决定。[复核画面](review-stale2/review.png)。
