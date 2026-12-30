# 留言板与设备预约集成实测

**结论**　[现场版和独立应用](launch.md)保留同一发布标识的班级留言板 V6。审后刷新、独立应用重启、开发者审核规则和新增页面声明的核对见文末。两次统一姓名的修改都未生成可采用的 V7。设备后续改口见[时间试验](time.md)。下文按实验阶段保留当时结果。

## 第一阶段

2026-12-30 中国时间在固定代码 `8a52dbe688edd1d62ba03784c7d4da19f61449aa` 上，真实 Chrome 与隔离 Studio 副本完成留言板 V5 跨身份前后对照；模拟教师只通过 `#7`，`#6` 仍待审。发现用户对话暴露内部标识、留言列表错标“我的留言”、设备预约缺少查询条件入口、计分器右栏隐藏右方分数。设备预约唯一一轮变更运行 398.7 秒后由模拟用户停止，未得到候选预览，新规则的拒绝边界和跨设备结果未测。这里是本轮新观察；[旧现场回执](../2026-12-31-live/README.md)只用于定位源项目，不能当作本轮通过证据。

## 执行配置和隔离

- 执行进程启动参数核对为 `gpt-6.1-terra / max`；项目模型与开发执行模型分开。本轮真实模型用量文件记录模型为 `deepseek-flash`。Node `24.15.0`、npm `11.14.0`、Chrome `159.0.8154.113`、Playwright `1.65.1`；桌面无头真实 Chrome，截图 1440×900，浏览器资料为本次新建的独立目录。
- 起始分支 `refactor/aisep-20261230`，起始 HEAD `8a52dbe688edd1d62ba03784c7d4da19f61449aa`，起始工作区干净。过程中同一工作树发生并发修改和新提交；20:39 前观察到 HEAD 前进至 `6aae6dd2`，未经复跑不能将本回执结果归于新提交。执行时从起始提交经 `git archive` 在隔离目录提取代码并复制运行依赖；独立进程使用正常配置加载器，私有配置只留在进程内，不打印、复制或写入回执。
- 实测 Studio 使用 `127.0.0.1:57385`，数据目录 `E:\AISEP_New\tmp\astra-integration\terra-20261230\studio-pinned`；浏览器资料 `E:\AISEP_New\tmp\astra-integration\terra-20261230\chrome-profile-pinned`。端口由系统分配，服务和浏览器均已只针对本任务关闭。启动复现见下。源 `E:\AISEP_New\tmp\live-20261231-main\studio` 未写入；复制时排除导出包里的 `.dsh-home` 本机账号目录，未携带 `.env` 或账号密钥。其余 729 文件复制前后源文件稳定且逐字节 SHA-256 相同，13 个 SQLite 完整性检查全部 `ok`，复制时无 WAL/SHM；保留只读种子 `E:\AISEP_New\tmp\astra-integration\terra-20261230\studio-pinned-seed` 和工作副本，前者未参与模拟操作。
- 最初直接从并发工作树启动，20:12 截图时相关源码已被他人修改，故 `00-v5-loaded-1440.png` 仅是并发观察；固定代码和新种子重新运行后的截图、请求和结论如下。并发文件不接管、不回退。20:37 只读远端核对：`origin/main=333438d682fec656fa9dc2fde7c1d1222ab978f9`、`origin/refactor/aisep-20261230=8a52dbe688edd1d62ba03784c7d4da19f61449aa`；本轮不推送。
- 冻结材料 `E:\AISEP_New\tmp\astra-integration\terra-20261230\freeze.md`；网络摘要 `...\network.json`、设备请求摘要 `...\equipment-network.json` 和 `...\equipment-events.json`，只记录操作、测试身份和业务键，不记密钥。截图均在 `E:\AISEP_New\tmp\astra-integration\terra-20261230\screenshots\`；不提交数据、浏览器资料、截图或原始模型输出。脚本操作与所有批准均为测试用户模拟，不是负责人或真人批准。

## V5：一条记录在另一人视角的前后对照

样本 `p_20261230_3d2179`，V5；学生甲 `member-1`、学生乙 `member-2`、教师 `teacher-1`、班外 `visitor-1`。冻结旧留言 `#2`、教师留言 `#4`、待审 `#6` 和 `#7`。这是基于旧现场合成项目复制的一次独立实测，不是从空项目重新生成的样本。

| 步骤 | 本轮页面与请求实测 | 截图文件（均位于上述截图目录） |
| --- | --- | --- |
| 学生甲读回 | 查询 `listMessages` 返回 `#1/#2/#4/#6/#7`，本人待审记录存在；老师的 `#4` 也在列表中。 | `10-pinned-v5-student-a-1440.png` |
| 学生乙审批前 | 实际 DOM 和 `member-2` 的 `listMessages` 响应为 `#1/#2/#4`；旧 `#2` 的详情可打开，`#6/#7` 不在列表及查询响应中。由于无可打开的待审详情入口，未单独测待审详情请求。 | `11-pinned-student-b-before-1440.png`、`12-student-b-old-detail-1440.png` |
| 学生越权 | 浏览器真实同源请求以 `member-2` 审批 `#7` 得 `denied/ROLE`，删除他人 `#2` 得 `denied/GUARD`；HTTP 均为 200，需以业务状态判断拒绝。拒绝前后对全部 SQLite 表逻辑内容计算 SHA-256 均为 `a5462f615d9ea0bc8c42f27ab3c712747be9be27b21ff19e6dccf2d5c4708aa6`。 | `network.json` 中有身份、请求和响应摘要 |
| 教师模拟审批 | `teacher-1` 待审队列为 `#6/#7`；在真实 UI 精确点击 `#7` 的“审核通过”，命令返回 `ok`，随后队列仅 `#6`。没有批准 `#6`。 | `14-teacher-pending-before-1440.png`、`15-teacher-after-simulated-approval-1440.png` |
| 学生乙审批后 | 同一 `member-2` 切回并刷新，DOM 和新查询结果为 `#1/#2/#4/#7`，详情标题是同一 `#7`；`#6` 仍不可见。 | `16-pinned-student-b-after-refresh-1440.png`、`17-student-b-approved-detail-1440.png` |
| 班外与本人能力 | `visitor-1` 页面显示访问受限；列表、待审查询及发帖请求均 `denied/ROLE`，拒绝前后整库逻辑摘要同为 `75597db36f2f31f4b07ec4703e3137a8af9efdca221734349aa4f548e7387006`。甲更改乙头像被 `GUARD` 拒绝且输入保留，本人头像修改后刷新保留、乙头像不变；另创建并删除本轮自有 `#8`。教师发帖表单正确标明直接公开，本轮未新增教师留言。已有账号姓名修改 UI 未见；`setupProfile` 初始姓名路径没有新有效身份，未实测，不能宣称完整无姓名写入能力。 | `18-visitor-1440.png`、`21-other-avatar-attempt-1440.png`、`22-own-avatar-after-refresh-1440.png`、`23-own-message-created-1440.png`、`24-own-message-delete-1440.png`、`26-teacher-post-form-1440.png` |

**第一处偏差：用户版内部名。** 在学生甲正常打开 V5 时，中栏历史回复可见 `view_Message`、`view_Profile`、`view_TeacherMessages`、`root_TeacherMessages`；预期为用户可核实的业务变化。固定代码复现截图 `10-pinned-v5-student-a-1440.png`，本次操作前后的乙、教师画面分别保存在 `11-...` 和 `14-...`。该偏差在打开页面时即存在，不是由本次审批造成。真实用户版 `body` 可读文本和截图一致。

**第二处偏差：列表标题误导。** 乙审批前列表标题与计数为“我的留言/我的留言数”，但实际 `#1/#2` 属于甲、`#4` 属于教师；审批后乙仍无本人记录，列表却显示四条。用户可能将全班可见记录误判为本人记录，截图见 `11-...` 和 `16-...`。这里判断的是标签，不把全班列表当作权限错误。项目标题为“留言”，概括但不足以辨识班级情境，属标题质量观察；教师发布对话框与直接公开规则一致。

普通试用前后该项目 8 份 `usage.jsonl` 内容散列完全相同，真实模型调用数由 38 保持 38；该数字是副本历史累计，不是本轮新增 38 次。没有进行生成应用或正式交付。

## 跨领域：设备预约与计分器

设备预约独立样本 1 次：`p_20261230_b8b88c`，真实模型，正常 UI 从空项目输入 **“帮我做设备预约”**，没有注入规格、代码、未来答卷或修改生成结果。冻结唯一变更为 **“每次预约固定30分钟，同一台设备的两次预约之间至少间隔10分钟；已有预约保持不变，其他设备不受影响。”** 预期在冻结文件中先于发送记录：设备 A 旧预约 09:00–09:30 保留，09:39 拒绝且无写入、09:40 可约，设备 B 不受 A 限制，刷新读回。此预期取自用户本次给出的要求及 04 §6；相关案例可能已出现在生成侧项目材料中，不称为盲测。

首句发送 `20:25:13`，`20:26:10` 出现 3 个问题；分别模拟选择“提交即占用”“已登录用户只能为自己预约”“设备管理方先登记设备”，`20:27:26` 一次提交。`20:28:43` 收到首版生成响应，首句至响应约 209.9 秒、提交回答至响应约 77.4 秒，包含人工答题等待；20:29:05 另一次页面观察确认 V1 可见。管理方在界面登记设备 A `#1`、设备 B `#2`；预约人通过界面建立预约 `#1`（2026-12-31 本地 09:00–09:30），刷新后页面和查询读回。

**跨领域偏差：可查数据没有可用入口。** 预约页明确要求先对照占用时段，但“设备预约时段”只显示“此视图需要查询条件，暂不能显示记录”，页面没有对应输入控件。测试脚本调用现有只读 `listDeviceBookings` 并传设备 `#1` 时，真实 Kernel 响应有同一旧预约，表明数据和查询可返回，普通用户界面却无法触发该查询；这项直接查询单列为诊断，不冒充用户点击。截图 `40-equipment-booker-empty-1440.png`、`42-equipment-first-booking-1440.png`、`43-equipment-booking-after-refresh-1440.png`，请求见 `equipment-events.json`。登记、预约、刷新操作前后用量文件散列不变，调用数保持 6。

唯一变更 `20:31:51.741` 发送；`20:38:30.482` 时仍在修正规则，测试用户点击“停止生成”，耗时 398.741 秒。界面提示已停止但已发送的模型请求可能仍在完成；随后关闭本轮隔离服务前用量无新增，实际网络侧账单仍未知。刷新后仍为 V1，无候选预览，旧预约保留（`47-equipment-before-stop-1440.png`、`48-equipment-after-stop-1440.png`、`49-equipment-v1-after-stop-refresh-1440.png`）。没有执行第二次变更，也未采用模拟候选；09:39、09:40、设备 B 新规则、变更后的拒绝无写入均未测。

| 真实模型阶段 | 完成调用 | 重试调用 | 输入 tokens | 输出 tokens（含推理） | 总 tokens | 已记录模型耗时之和 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 首轮及回答后生成 | 6 | 1 | 22,344 | 40,571 | 62,915 | 160.322 秒 |
| 唯一变更，模拟停止前 | 6 | 3 | 52,217 | 86,555 | 138,772 | 399.399 秒 |
| 合计 | 12 | 4 | 74,561 | 127,126 | 201,687 | 559.721 秒 |

推理 tokens 分别为 28,041 和 68,664；上述为 `usage.jsonl` 中完成调用的已知用量，调用耗时之和不等于墙钟。接口金额、计费缓存与停止后外部结算均未知，不估价。模型输出及完整提示不纳入回执。

已有乒乓球项目 `p_20261230_010b2b` 是不同领域的只读界面对照：右栏可见表头缺“右方得分”，新窗口同一表格该列可见；顶部比分仍可见。截图 `27-pingpong-actual-1440.png` 和 `28-pingpong-independent-1440.png`。该对照不是本轮新建真实模型项目，也未重测计分和撤回。

## 复现与等待最终代码

可用本机脚本 `E:\AISEP_New\tmp\astra-integration\terra-20261230\replay-v5.cjs`：创建新的独立种子副本、随机端口与独立 Chrome，自动比较乙的同一记录审批前后、越权拒绝、教师仅审批 `#7` 和 `#6` 待审，同时记录内部名及截图。它使用测试身份模拟审批，不调用模型、不代表真人批准。

```powershell
Set-Location -LiteralPath 'E:\AISEP_New'
node 'tmp/astra-integration/terra-20261230/replay-v5.cjs' --output='E:\AISEP_New\tmp\astra-integration\terra-20261230\replay-new-unique'
```

该脚本固定使用 `baseline\code`；换最终代码时，先把负责人指定的提交导出到新的隔离目录、准备运行依赖，再用 `--code-root='<隔离目录>\code'` 指定，输出目录必须是 `terra-20261230` 下尚不存在的新目录。脚本已在固定版实测通过：`replay-check-02/result.json` 和同目录截图。首次 `replay-check-01` 由于脚本把点击前尚未结束的异步查询误判为审批后结果而失败；修正为等待包含 `#6` 且不含 `#7` 的新查询后通过。该误报是脚本问题，保留失败结果，不算产品失败。脚本未覆盖头像、班外、设备新规则、独立应用或全部 UI 断言，需人工补验。

如需打开本轮设备项目（服务已停，端口重新分配，保留现有数据与 V1），运行：

```powershell
Set-Location -LiteralPath 'E:\AISEP_New'
node 'tmp/astra-integration/terra-20261230/start-pinned.mjs' --port=0 '--data-dir=E:\AISEP_New\tmp\astra-integration\terra-20261230\studio-pinned'
# 从输出读取端口，在浏览器打开 http://127.0.0.1:<端口>/?project=p_20261230_b8b88c
```

此启动脚本使用起始固定版本，不代表当前最终代码。下一步等负责人指定最终提交后，用种子复跑 V5 和截图/请求；再用相同独立预期处理设备项目，只有另获授权才安排新的模型尝试。没跑全量 `npm test`，没有修生产代码、覆盖旧回执、修改源数据或推送；独立应用、真人批准和变更后设备边界均未测。

## 2026-12-30 新版留言板隔离执行

本节的 `fresh/`、`v5/`、`approval/` 及其他本机证据均相对 `E:\AISEP_New\tmp\astra-integration\board-next\`；临时目录、数据和截图不纳入 Git。以下结论独立于本回执第一阶段。

- 2026-12-30，Asia/Shanghai。启动命令头核对：`codex.exe exec --model gpt-6.1-terra --effort max`。这是开发执行模型，Studio 的产品模型按实际用量记录。
- 启动前独立预期见 `freeze.md`。原始种子 `terra-20261230/studio-pinned-seed` 只读；第一阶段回执的旧结果仅作线索。
- 初查 HEAD `440ffd90b852a677a337d8c27cdca7072abd629a`，分支 `refactor/aisep-20261230`，同时存在他人代码修改；首阶段回执已提交 `4a7dd26d`。隔离启动时另记实际 SHA 和并发状态。
- 本轮模拟操作不是负责人批准；未验证事项不计为通过。

## 本轮预检与空项目

- 只读种子复制得到 729 个文件，源前后稳定、逐文件相同，13 个 SQLite 完整性检查通过、无 WAL/SHM；校验详情 `seed-copy.json`。工作副本 `v5/studio`。已排除私密配置和密钥目录。
- Git archive 快照 `440ffd90b852a677a337d8c27cdca7072abd629a`，两份依赖锁与先前隔离基线一致，复制 11,568 个依赖文件；使用随机端口和独立 Chrome 资料。其余工作树变更未纳入。`preflight-concurrent-status.txt` 记录预检时并发文件。
- V5 在该快照经独立服务优雅退出、重用同一 `v5/studio` 后以同一 SHA 重启。教师查询和真实页面的待审队列为 `#6`、`#7`；本人及旧记录读回为 `#1/#2/#4/#6/#7`。截图 `v5/03-pending-after-same-code-restart.png`，事件 `v5/preflight-events.json`。这是同代码重启，不是跨代码升级；未消费两条待审。试用和重启用量记录为新增 0 次。
- 新空项目 `p_20261230_0317bb` 由独立服务及独立 Chrome 资料创建。2026-12-30 20:55:18.664 +08:00 通过 UI 仅发送一次 `我想做一个轻量的留言板软件`；服务为隔离快照 `440ffd90b852a677a337d8c27cdca7072abd629a`，当时端口 59647。`fresh/01-first-sent.png` 为发送后画面。20:56:20.181 收到真实响应并显示三题（61.517 秒）；测试者逐题选择 AI 建议：仅登录用户发布、访客可浏览、首版不提供删除；20:57:36.497 一次提交（含人工查看和选择约 76.316 秒），未提前提供任何后续规则。`fresh/02-question-1.png` 至 `04-question-3.png` 及 `fresh/answers.json` 保存题目与实答。
- 20:58:27.489 原型响应完成，回答提交至原型 50.992 秒、首句至原型 188.825 秒（含上述人工等待）。真实页面以 `member-1` 经表单发布 `测试留言：你好`，返回 `ok`、新编号 `#1`；20:59:37 刷新后页面及查询均读回 `#1`。截图 `fresh/06-v1-ready.png`、`08-first-post.png`、`09-first-post-after-refresh.png`，事件 `fresh/events.json`。历史 V5 和新项目数据相互隔离。
- 截至首次试用完成，空项目用量文件记录 `deepseek-flash` 6 次完成调用、1 次重试、输入 20,118 / 输出 27,616 / 总计 47,734 tokens（其中推理 21,114），模型耗时累计 115.035 秒；金额和外部结算未知。不是将旧种子的 38 次历史调用计入新项目。
- 21:01 将两个隔离服务均从 `440ffd90b852a677a337d8c27cdca7072abd629a` 优雅停服（退出码 0），用新归档提交 `90cac835a5dcd0c58b04807d3ee7d0c22c87d8a6`、相同各自数据目录重启。空项目 `#1` 在页面与查询继续可见；V5 教师查询为 `#1/#2/#4/#6/#7`，旧 `#2/#4` 在页面可见，待审列表和查询仍为 `#6/#7`。见 `upgrade-start.json`、`upgrade-readback.json`、`upgrade-old-readback.json`、`fresh/10-after-upgrade-readback.png` 及 `v5/04-...`、`v5/05-...`。两项目重启及读回期间的已记录新增模型调用均为 0。初次自动抓取旧留言 DOM 发生在 iframe 尚未填充时，结果为空，不判产品失败；随后精确匹配“全部留言”按钮时未包含按钮计数而超时，重观察后按按钮实际可访问名称操作，才得到上述页面证据。
- V5 新改口 21:02:59.607 由测试者经 UI 原样发送一次，输入见 `freeze.md` 和 `v5/correction-attempt.json`，实际代码为 `90cac835a5dcd0c58b04807d3ee7d0c22c87d8a6`。发送前核查发现已提交版本含角色连续性提示，但相关校验实现仍在并发工作树中，不能归因于该 SHA；本轮新原话直接指定教师应有能力，故在已固定代码上进行一次授权实测。截图 `v5/06-before-correction.png`、`v5/07-correction-sent.png`。

## V6 演练：有具体失败，未导出

- 21:04:43.472，唯一一次改口请求以 HTTP 200 返回候选预览，发送至响应 **103.865 秒**；测试者在预览先试后于 21:09:16.360 模拟点击采用，UI 标示 V6。模拟动作不是负责人批准。产生的真实模型用量 `deepseek-flash` 3 次、0 重试、输入 18,928 / 输出 28,554 / 总计 47,482 tokens，其中推理 22,115，已记录模型耗时 120.272 秒；金额及外部结算未知。预览、模拟采用和查看审阅未新增已记录调用。历史种子的 38 次调用不纳入本轮。
- 预览里 `teacher-1` 直接发布临时 `#8`，学生乙实时看见 `#8`；教师删除这条本人记录后，乙读回不再有 `#8`。旧 `#2/#4` 与待审 `#6/#7` 保留。先在预览给教师按身份名建立资料 `#3`，再更换头像；刷新读回新头像，另两人头像未变。预览数据不会带入工作版。截图 `v5/09-...` 至 `18-...`。
- 预览中针对他人 `#2` 执行删除、改他人头像，以及通过 `setupProfile` 再次修改已有教师资料姓名，均返回 `denied/GUARD`（HTTP 200，需看业务状态）；三项直接请求为诊断，不冒充 UI。预览库 `kernel/previews/23d3dd52-7c6d-45a0-aa6d-40d2068e9203.sqlite` 在三次拒绝前后全表逻辑摘要均为 `eb6f1cdaa1f9766dd612e11cd66972e18559e7a0b8ab02476d2c3e46063bbb2a`，5 表 20 行。`v5/preview-negative.json`、`v5/19-preview-rejected-readback.png`。这只证明已有资料不能再次通过该命令修改，不能证明首次建立时姓名锁定。
- 模拟采用后同 SHA、同数据目录优雅重启，教师队列仍 `#6/#7`，查询仍有 `#1/#2/#4/#6/#7`，详情 `v5/adopt-restart.json` 与 `21-v6-after-restart-pending.png`。停止本任务演示写服务后，复制为 `approval/studio`：748 文件、逐字节相同、源稳定，13 SQLite 完整性通过、无 sidecar，回执 `approval/studio-copy-result.json`。演示副本维持两条未审，审批均只在另一份副本。
- 审批副本中，乙审批前的页面与查询为 `#1/#2/#4`；教师在 UI 仅通过 `#7`，乙刷新读回相同 `#7`，`#6` 仍待审。另由甲新建待审 `#8`，乙审前看不到，教师队列为 `#6/#8`；模拟通过 `#8` 后，乙刷新看见同一 `#8`、`#6` 仍待审。旧 `#2/#4` 仍在。截图 `approval/05-...` 至 `12-...`、`approval/events.json`。审批副本的 `#8` 与被删除的预览 `#8` 是不同隔离数据库中的不同记录。
- 班外 `visitor-1` 在审批副本页面显示“访问受限”；实际列表、待审查询和发布探针均 `denied/ROLE`。但打开 V6“生成应用”的审阅显示待核对项“成员与访客角色都可以查看全部留言”，要求勾选全部保留才能生成，与既有“仅本班师生”及实际拒绝冲突。截图 `v5/22-delivery-review.png`、`approval/01-outsider.png`，诊断 `approval/outsider.json`。没有勾选该冲突建议或点击确认生成。
- **阻断：教师首次资料可自定不同显示名。** 在审批副本（不影响演示副本），试用身份 `teacher-1` 的既有身份名为“许言”，尚无个人资料；UI“设置个人资料”要求输入显示名，将其填为“错误姓名示例”后 `setupProfile` 返回 `ok`，生成资料 `#3`，页面显示资料所属人“许言”、显示名“错误姓名示例”，刷新仍在。截图 `approval/02-teacher-new-name-attempt.png`、`03-teacher-new-name-result.png`、`04-teacher-wrong-name-after-refresh.png`，事件 `approval/events.json`。实际证明的是首次资料显示名可自选、与“姓名不能自己改/由管理员设置”的要求和页面说明冲突；身份选择器中的主体名未证明被改。预览中用同名建立资料后再试改名被拒，不能掩盖这个反例。
- 因姓名边界失败，且交付审阅存在冲突建议，原型整体未通过；依照授权停止在生成前，没有新 kernel-native 包、独立空库、独立测试账号、独立运行或真人批准。没有做生产代码修复或重复发送真实改口。下一步需有针对首次资料姓名的确定修复及审阅建议处理后重新验收；如再次线上尝试，遵循最多一次必要修复再试的上限。未等待设备补丁、未测设备与最终回归，未运行全量 `npm test`。

## 恢复与成本

新空项目与 V6 演示副本均已停服并保留；以下从仓库根目录执行，终端输出随机端口后在浏览器打开相应 URL。启动加载现有项目环境但不复制或打印私密配置；停止用 Ctrl+C。V6 仍有上述失败，不应作为通过的演示版。

```powershell
Set-Location -LiteralPath 'E:\AISEP_New'
node 'tmp/astra-integration/board-next/start.mjs' --sha=90cac835a5dcd0c58b04807d3ee7d0c22c87d8a6 --port=0 '--data-dir=E:\AISEP_New\tmp\astra-integration\board-next\v5\studio'
# http://127.0.0.1:<输出端口>/?project=p_20261230_3d2179
# 另开终端启动空项目：
node 'tmp/astra-integration/board-next/start.mjs' --sha=90cac835a5dcd0c58b04807d3ee7d0c22c87d8a6 --port=0 '--data-dir=E:\AISEP_New\tmp\astra-integration\board-next\fresh\studio'
# http://127.0.0.1:<输出端口>/?project=p_20261230_0317bb
```

两条线上用户输入合计已记录真实模型调用 9 次、重试 1 次、输入 39,046 / 输出 56,170 / 合计 95,216 tokens（推理 43,229）；金额未知。审批副本 `approval/studio` 保留失败姓名和已消费的 `#7/#8`，不是演示数据。所有本任务服务均已优雅退出（`shutdown.json`）。

## 2026-12-30 V6→V7 隔离实测与 fresh 备选（21:28—21:45）

**结果：V7 未生成，未取得可交付独立包。** 测试者对现有留言板 V6 在正常 Studio 中发送一次新增决定，服务返回 `BUSINESS_REGRESSION`，保持 V6。fresh 独立项目的访客和发布路径通过本轮部分对照，但生成审阅包含未落实的署名建议，测试者未确认，也未导出。本节的所有测试身份操作均为模拟，不代表负责人批准。

### 隔离、输入及计量

- 测试执行器启动日志显示 `gpt-6.1-terra / max`；该开发执行模型不等同 Studio 模型。开工分支 `refactor/aisep-20261230`，HEAD `dbfba168e433c5468900b7b4fcde764138795f77`；工作树已有他人的并发修改。代码通过 `prepare.py snapshot` 从该提交归档，复用 11,568 个隔离依赖文件，两份锁文件与隔离基线相同；`8de50dad9c2b702916432c5a5d09a00b2dee8458` 是该提交祖先。测试不纳入其他未提交文件。
- V6 种子复制到新的 `v7-run-2129/studio`，748 个文件逐字节一致、源前后稳定、13 个 SQLite 完整性检查通过且无 WAL/SHM。停服原种子没有启动或改写。新独立 Chrome 与 Studio 端口 `64321`；项目 `p_20261230_3d2179`。教师页面及查询在发送前显示 `#6/#7` 待审、旧 `#2/#4` 在库中。截图和网络摘要保存在本机 `tmp/astra-integration/board-next/v7-run-2129/`，未入 Git。
- 发送前独立预期见 `tmp/astra-integration/board-next/freeze-v7.md`。本轮唯一新增用户决定原话（不是原始需求）：“姓名由班级统一提供，首次设置资料也不能自己填写或修改姓名，已有资料的姓名保留；所有班级成员都只能更换自己的头像。只有班内师生可以看到留言，班外访客不能查看。其他发布、审核和删除规则不变。”相关案例可能进入生成端上下文，故不称盲测。
- 模拟用户 21:31:03.151（Asia/Shanghai）从正常 UI 发送一次，21:33:42.317 请求返回 HTTP 409，约 159.166 秒；错误详情为 `BUSINESS_REGRESSION`。界面显示未通过保持检查、V6 与试用数据保持、输入留在输入框。没有出现题卡，因此没有问题或实答；没有再次发送、采用或审批。失败截图 `05-generation-check.png`、`06-error-detail.png`，请求时间 `model-requests.json`，请求 ID `c0cad910-1162-4815-8156-56b3bdeed67d`。
- 该次新增请求的用量按历史文件前后差分：`deepseek-flash` 完成 4 次，其中重试 1 次；输入 42,865、输出 45,535、合计 88,400 tokens，推理 36,173 tokens，记录模型耗时之和 175.041 秒。模型耗时之和不等于墙钟；金额和外部结算未知。

### 保持检查与审阅来源

- 当前 V6 的 `kernel.current.contract.scenarios[id=profileAvatarFlow].steps[0]` 用 `{name, avatar}` 调用 `setupProfile` 并要求成功；本轮诊断候选 `kernel/bdcdc313-55cb-435f-85e8-29d51b4d6b63/contract.json` 的 `setupProfile` 已移除 `name` 输入，姓名写入 `actor.attr name`，guard 要求该属性非空。旧场景 actor 只有 `id/roles`，而 `preservation-failure.json` 记录 `profileAvatarFlow`、`step: 1`。旧场景与本轮授权变更之间是否应被重新解释、无名身份回退账号是否能工作，均需开发侧复验；不能把失败候选当成可试用 V7，也不能将其他先前通过的回放当作本次保持检查通过。
- 历史 V6 审阅截图 `tmp/astra-integration/board-next/v5/22-delivery-review.png` 要求确认“成员与访客角色都可以查看全部留言”；V6 实际 `listMessages.roles` 为 `member, teacher`。本轮副本 `projects/p_20261230_3d2179/kernel/conversation.json` 的 `$.turns[7].result.aiDefaults[1]` 仍保存 `viewByMemberAndVisitor`，其 `sourceRef` 指向 `6d4dcfd3-2d94-46f8-b350-b581f88bcdb3/turn`，前面各轮也有复制；具体指针与 RDL 对照 `v7-run-2129/v6-review-source.json`。此历史审阅项未确认；本次无 V7，所以尚不能判断 V7 审阅或业务通过。

### Fresh 备选：部分通过，审阅阻塞

- 从未运行的 `seeds/studio-fresh` 新复制 `fresh-fallback-2139/studio`，31 文件逐字节一致、源稳定、2 个 SQLite 完整性检查通过、无 sidecar；固定同一代码 SHA、独立 Chrome、端口 `52647`。此项目 `p_20261230_0317bb` 原始需求为“我想做一个轻量的留言板软件”，先前题卡实答是仅登录用户发布、所有访客查看、首版不提供删除；独立预期 `fresh-fallback-2139/freeze.md`。
- V1 已有 `#1` 在页面及查询读回。测试登录用户 `member-2` 从 UI 发布 `#2`，访客 `visitor-1` 页面和查询刷新后读回 `#1/#2`；访客无发布按钮、也没有删除命令/按钮。访客直接请求 `publishMessage` 是诊断而非 UI，返回 `denied/ROLE`，拒绝前后整库逻辑摘要均为 `f0280e2edced7d319c8f610aab767d6cae975565692e24b78fd14dc2ca0fe499`。截图 `fresh-fallback-2139/02-05`，记录 `events-final.json` 与拒绝前后摘要；普通试用和审阅新增已记录模型调用 0。
- “生成应用”审阅要求一次勾选保留六条未验证建议，其中 `signature-display` 宣称留言有可选署名；实际 V1 `message` 实体和发布命令只有 `content`，当前页面只显示正文。还有两条追加与高亮建议，短暂高亮未测。截图 `fresh-fallback-2139/06-delivery-review.png`，来源 `projects/p_20261230_0317bb/kernel/conversation.json` 的 `$.turns[1].result.aiDefaults[2]`，实际审阅和来源 `fresh-fallback-2139/review-source.json`，契约 `v1-workbench.json`。未勾选、未模拟确认生成，避免把未落实建议称为已确认。独立空数据库、账号、包内行为、release manifest 混版核对和真人批准均未测。

### 停服副本与后续

- 两个 Studio 进程及本任务 Chrome 已关闭；Studio 退出码均为 0，分别记于 `v7-run-2129/shutdown.json` 和 `fresh-fallback-2139/shutdown.json`。停服后克隆 `seeds/studio-v7-blocked-20261230-2145`（767 文件、13 数据库）与 `seeds/studio-fresh-fallback-20261230-2145`（31 文件、2 数据库），复制前后源稳定、逐文件相同、完整性均通过。只读核查前者 `#6/#7` 为 `pending`，`#2/#4` 为 `approved`，旧计分器项目仍存在；fresh 副本包含 `#1/#2`。这些是接力副本，不是已验收的 V7 和独立包。
- 可复制命令和身份、缺口写在本机 `tmp/astra-integration/board-next/HANDOFF-V7-2145.md`；先克隆再启动，禁止直接启动种子。关键动态见 `v7-status.md`。修复须明确提交后重新归档固定版本，核对祖先关系；真实改口在客观修复后最多再尝试一次。没有修生产代码、推送、修改他人进程、覆盖旧种子或冒充真人确认。

### 21:49—21:52 补充诊断与审阅项核查

- 在固定 SHA 的隔离内存 Kernel 中，针对未采用的候选契约直接调用 `setupProfile`：旧场景提供 `{name,avatar}` 返回 `invalid/TYPE`；只提供头像且 actor 缺少 `attrs.name` 返回 `error/EXPRESSION`；`attrs.name` 为“张三”时成功并保存该姓名；属性为空时返回 `denied/GUARD`。各失败例前后 `listProfiles` 均为空；这是候选的直接诊断，不是 UI 或已采用版本的验收。最初测试脚本误用不开放的 `stateDigest`，错误单独保留，改为前后查询后得上述结果。参数、结果和脚本在 `v7-run-2129/candidate-name-diagnostic.json`、`name-diagnostic.mjs`；不证明正常 Studio 身份一定缺该属性，但证明该候选没有实现无名账号回退。
- 另将停服 fresh 验证副本克隆到 `fresh-verification-2151/studio`，同 SHA、独立 Chrome、随机端口 `54696`，没有修改种子。模拟登录用户在 UI 提交纯空格得到 `denied/GUARD`、输入保留，查询仍只返回 `#1/#2`；随后提交首尾带空格的有效内容，UI 追加 `#3`，刷新查询原始内容仍保留空格，重开表单为空。DOM 与样式观察未看到新留言短暂高亮，不能确认审阅中相关建议。截图 `01-05`、记录 `results.json` 与 `reopen.json`。此普通试用新增模型调用 0；进程 `82208` 于 21:51:58 正常退出（`shutdown.json`）。该补测不改变上述审阅未确认、无独立包的结论。

### 21:54 V6 独立审批对照及 fresh 交付风险

- 从停服 `seeds/studio-v7-blocked-20261230-2145` 另克隆 `approval-v6-only-2154/studio`，固定 SHA、独立 Chrome、随机端口 `60665`。学生乙审批前页面和 `listMessages` 均有 `#1/#2/#4`、没有 `#6/#7`；教师通过 UI 仅模拟通过 `#7`，待审列表只剩 `#6`；学生乙切回并刷新后，同一 `#7` 出现在页面及查询，旧 `#2/#4` 保留。截图 `approval-v6-only-2154/01-04` 与 `events.json`。模拟审批不是真人批准，该副本已消费 `#7`，不能当演示种子；服务进程 `93524` 于 21:54:58 正常退出。再次只读核对停服展示副本，`#6/#7` 仍为 `pending`。这是 V6 对照，不是 V7 验收。
- 固定 SHA 的 `kernel/export/server.mjs` 第 47—55 行对无 session 请求首页显示登录，除登录外的 API 返回 `SESSION_REQUIRED`；这与 fresh 实答“所有访客可直接浏览”可能冲突。本轮尚未生成独立包，此项是代码审阅风险而非实测包结果；后续应在真实包用未登录浏览器核对，不以已登录 visitor 账号替代匿名访问。

### 21:50—21:55 Fresh 离线诊断包：匿名直读实测失败

- 以上代码风险现已在**实际独立包**中复现。按负责人额外授权，从原本停服的 `seeds/studio-fresh` 新克隆 `fresh-qa-2150/studio`，31 文件逐字节相同、源稳定，2 个 SQLite 完整性检查通过，无 sidecar；旧种子未启动或修改。使用 Git 归档快照 `dbfba168e433c5468900b7b4fcde764138795f77` 原有 `kernel/export/index.mjs` 的 `exportApplication`，从只读的已模拟采用 V1 读取规格，按同版本 Studio 渲染器生成页面，离线构建 `fresh-qa-2150/package`。**未确认审阅的任何冲突项，未模拟 Studio 导出确认；该包仅供隔离 QA，不是正式交付或用户批准。**
- 项目 `p_20261230_0317bb` 的业务版本 V1、契约 hash `47ac5bbf9ff4be4a23a6c12a794902f650bb49fcecdc4b8376492be650135695`、页面 hash `8fcab9e57daeac4445db022e56ba9648af2795d257fb29167334302c48d3f7ab`、release hash `bbccc2c64f5359d13a17e1fb10f5e475dee9c2107e1f0d6b92dc56c8230c2d3c` 与导出清单核对一致。无外观覆盖；不能由此证明与修复后的新版 Studio 页面一致。本机记录 `fresh-qa-2150/build-result.json`、`package/release-manifest.json` 和 `HANDOFF.md`。
- 在单独包副本 `run-package`、独立空库与全新随机测试身份、随机端口 `56291`，Chrome 1280×800 实测：未登录打开首页只出现登录表单，匿名请求 `GET /api/q/listMessages` 得 401 `SESSION_REQUIRED`。这与该项目测试实答“所有访客可直接浏览留言”冲突，**不能称该包通过业务验收**。截图 `fresh-qa-2150/01-anonymous-login-required.png`，完整结果 `browser-result.json`。此时未使用 Studio 试用身份代替匿名请求。
- 同一独立副本中，登录 member 通过 UI 发布新 `#1`；登录 visitor 刷新后通过 UI 看到同一条，visitor 的诊断发布请求返回 HTTP 403 `denied/ROLE`、前后查询相同。截图 `02-member-published.png`、`03-visitor-after-refresh.png`。测试数据库仅在 `run-package`，不是无账号、无业务数据的 `package` 种子；随机口令只存在测试进程内。服务和 Chrome 已退出。
- `package` 内执行 `node tests/acceptance.mjs` 退出 0：契约 3 场景 11 步、记录为独立预期 3 场景 16 步，79 次 HTTP，4/4 包内默认质量项通过；生成与预期可能共享依据，且该检查没有覆盖匿名直读要求。报告 `package/checks/acceptance.json`。本次离线打包及验证新增模型调用 0、费用 0；原首轮真实模型成本见前文。已将种子、身份、停服状态与匿名失败明确告知负责本机启动的 Planck；它不是班级留言板 V6/V7 的包。

### 21:57—22:02 Fresh 审阅修复复测与 Studio 导出：匿名访问失败

- 以明确提交的审阅修复 `ed391473ebf7d3daad25330e20837c80f4c7e192` 为固定快照；Git 祖先核对确认 `8de50dad9c2b702916432c5a5d09a00b2dee8458` 与原固定 `dbfba168e433c5468900b7b4fcde764138795f77` 都是其祖先。归档代码和依赖后，从停服 fresh 副本新克隆 `fresh-review-fix-2157/studio`，独立 Chrome、随机端口 `52751`。原始 fresh 种子未修改。项目 `p_20261230_0317bb` 的原始需求和实答见前文，不能称为 V7。
- 正常 UI 的生成审阅明确写明未单独核验的建议不会因确认成为用户同意、已实现功能或验收依据；`signature-display` 标示无规则绑定、未单独核验。数据来源为该项目 `kernel/conversation.json` 的 `$.turns[1].result.aiDefaults[2]`，修复后的审阅对象为 `fresh-review-fix-2157/review.json` 中 `review.items[id=signature-display]`，确认范围为 `implemented_working_version`；截图 `01-fixed-review.png`。这次只验证 fresh 审阅措辞与范围，没有 V7 可供复测。测试者模拟确认已实现工作版，未确认署名、高亮等未核验建议；`confirm.json` 记录了限定范围和模拟身份，不代表真人批准。
- 21:58:49 从 Studio UI 模拟发起 `kernel-native` 生成，21:58:57 出现已生成提示。Studio V1、包和 `release-manifest.json` 的业务版本均为 1，契约 hash 均为 `47ac5bbf9ff4be4a23a6c12a794902f650bb49fcecdc4b8376492be650135695`，页面 hash 均为 `8fcab9e57daeac4445db022e56ba9648af2795d257fb29167334302c48d3f7ab`，release hash 为 `bbccc2c64f5359d13a17e1fb10f5e475dee9c2107e1f0d6b92dc56c8230c2d3c`；版本和三个对照结果见 `fresh-review-fix-2157/release-comparison.json`。包内自动检查通过 3 场景/11 步，记录为独立预期的 3 场景/16 步，4/4 默认质量项通过；生成与预期依据的独立性未知，这些检查没有覆盖匿名直接浏览。
- 新生成包隔离复制至 `fresh-native-verify-2159/bundle`，确认空库后新建独立 member、visitor 账号，服务随机端口 `51577`。member 从真实 UI 发布 `#1` 并刷新读回；登录 visitor 页面和查询看到同一条，发布按钮不可用；对 visitor 发布的诊断请求返回 HTTP 403 `denied/ROLE`，拒绝前后数据版本和业务行一致。`verification.json`、`visitor-denial.json` 和截图 `02-05` 为证，诊断请求不冒充页面点击。
- **整体未通过：**独立未登录 Chrome 在留言存在前后均只看到登录页，真实 `GET /api/q/listMessages` 返回 HTTP 401 `SESSION_REQUIRED`，与该项目原实答“所有访客可直接浏览留言”冲突；截图 `01-anonymous-landing.png`、`06-anonymous-after-publish.png`，记录 `anonymous-after.json`。登录 visitor 成功并不证明匿名可读。Studio 自测通过不能覆盖这个反例，此包不能作为验收通过的正式交付，更不是 V7。
- 本任务 Studio 进程 `91384` 与应用进程 `95636`、浏览器均已关闭，进程退出码 0（两个 `shutdown.json`）。试用、审阅、生成和本轮包实测新增已记录模型调用 0。测试口令没有写入命令行、日志、截图或 Git；测试数据库只在隔离副本，试用数据未迁入包。
- 停服后另存 `seeds/studio-fresh-review-fixed-20261230-2202`（80 文件、2 SQLite 完整性检查通过）和仅供诊断的 `packages/fresh-v1-anonymous-fails-20261230-2202`（48 文件、0 数据库）；复制前后源稳定且逐字节一致，复制记录位于同级 `*-copy-result.json`。可复制启动说明为本机 `tmp/astra-integration/board-next/HANDOFF-V7-2207.md`，使用前先克隆；不要启动或修改种子。当前缺口仍是 V7 的保持检查、姓名来源与无名回退，以及 fresh 独立包的匿名访问。

### 22:09—22:11 保持检查修复定向复验与停服种子核对

- 明确提交 `8d914762fc7292cb2b62fb57131bff2e6ff0077c` 处理独立见证支持下旧场景命令输入收窄；归档时复用 `dbfba168` 的隔离依赖 11,568 文件，两份锁文件一致。Git 祖先关系确认 `8de50dad` 和审阅修复 `ed391473` 均为该提交祖先。只在归档快照运行 `node --test kernel/test/preservation-input-narrowing.test.mjs`，Node 子进程退出 0、6 项通过，日志 `tmp/astra-integration/board-next/preservation-input-test-2209.log`；外围 Python 向 GBK 终端打印 Unicode 勾号时发生编码错误，完整测试日志已保存并读回。测试不能证明真实 V7 业务或姓名身份属性已修复。
- 对 `seeds/studio-v7-blocked-20261230-2145` 使用 SQLite immutable 只读核查：#2/#4 `approved`，#6/#7 `pending`，旧计分器项目存在，完整性通过且无 SQLite sidecar。另将 fresh 诊断包克隆到 `handoff-smoke-2209/bundle`，其 start API 在随机端口 53821 启动后关闭；匿名查询仍返回 401。源种子未启动或写入。最新接力说明为 `HANDOFF-V7-2207.md`，下一步需有姓名身份来源及无名回退的明确修复后，才考虑最多一次真实变更重试。

### 22:00—22:22 V6 审阅修正后的官方导出及独立包补测

- 此节更新前文“V6 尚无独立包”的旧状态。固定代码 `ed391473ebf7d3daad25330e20837c80f4c7e192`，包含 `8de50dad` 与 `dbfba168`；在 `seeds/studio-v6` 停服种子上克隆到 `v6-official-qa-2154/studio`，748 文件逐字节一致，源稳定，13 个 SQLite 完整性通过，无 sidecar。项目 `p_20261230_3d2179`，Studio 随机端口 `52762`。演示数据旧 `#2/#4` 为 approved，`#6/#7` 保持 pending，旧计分器 `p_20261230_010b2b` 仍存在；22:14 以 SQLite immutable 只读复核，原监听无进程。
- UI 的生成审阅把此前“成员与访客均可看留言”列为不带入本次应用的历史冲突建议，来源为该项目 `kernel/conversation.json` 中 `$.turns[7].result.aiDefaults[1]`，对象 id `viewByMemberAndVisitor`，与当前 `queries.listMessages.roles` 不含 visitor 相对照；截图 `v6-official-qa-2154/02-review.png`、`03-review-expanded.png`，结构见 `review.json`、`review-details.json`。当前建议 `postByMember` 标为未单独核验；审阅确认范围为 `implemented_working_version`，未核验建议不因确认变成用户同意或验收依据。
- 22:00:22—22:01:17，测试者在隔离 Studio UI 模拟勾选限定范围并确认 `kernel-native` 导出；不是人类批准。原导出为 `v6-official-qa-2154/studio/projects/p_20261230_3d2179/exports/V6-dce22981-05fc-47ef-a2bf-6d94f2d6bf48`，复制成无业务库、无账号的 `v6-official-qa-2154/package`，50 文件逐字节相同、源稳定、0 数据库。自动检查报告 20 个有来源预期场景 168 步、9 个标记独立场景 55 步；生成依据的实际独立性未知，不能替代独立业务验证。截图 `05-export-result.png`；`export-ui-result.json` 记录范围和结果。审阅、导出和普通试用本次已记录新增模型调用 0。
- 已采用 Studio V6 和包清单业务版本、契约与页面一致：contract `37a07004e22c8e79a848971b7008887cc5ebce3582a06951e828f588468f4068`，pageHash `0b439978fdd65739628192adc52f8f2ab236b9610c43a35fc6420740a95b68cc`，uiHash `5d1417229264cd2c4e68e74e268b9716081f4b66f234b8d1b21107cb9e1f3bb2`，externHash `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945`，releaseHash `522f7ebc7b36da0d5805a82efbda5ea784f488a2bad3084bd44d6f23d7b3a62d`。详见 `release-comparison.json`、`package/release-manifest.json`、`package-copy-result.json`；该核对不保证全部业务通过。
- 在与包种子分离的 `run-package` 中，使用新随机口令账号、真实 Chrome 和空库：visitor 查询返回 403 `denied/ROLE`；学生 UI 发布 `#1`，另一学生审核前查询为空，教师页面看到待审 `#1`；教师模拟审核后另一学生页面显示同一条，截图 `06-07`、`14-15`。教师首次建档可填身份以外姓名并保存，真实包截图 `16-17`；这确认 **V6 首次设名仍有明确限制**，界面“管理员设置，不能自行修改”的文字与首次行为不符。已有资料不能再次通过 setupProfile 改名的旧对照不排除首次自填。
- 初次继续脚本把实际“发布并公开”按钮误写为“提交并公开”，等待超时后异常退出；不把选择器错误当作产品失败，未完成步骤不计通过。再用 `package-teacher-verify.mjs` 在同一隔离工作副本中新建独立模拟教师和学生，教师 UI 直接发布 `#2`，学生无需审核即看到；独立包服务随机端口 `63465` 关闭后以 `63493` 重启，学生仍看到 `#2`，两次服务和 Chrome 已关闭。`package-teacher-result.json`、截图 `19-21`；包种子未建立账号或修改数据库，测试口令只存进程内。此补测新增模型调用 0。
- 停服 Studio 和同版 package 已直接交接给 Planck，拷贝后启动、安全建号与具体局限见本机 `tmp/astra-integration/board-next/HANDOFF-V6-OFFICIAL-2215.md`。试用数据不会迁入独立空库；既有 V6、fresh 与计分器原种子保留。该包供现场常规流程演练，不能称 V6 全通过或 V7，也不代表负责人批准。

### 22:21—22:26 V6→V7 唯一次真实复测：409，停止

- 以 `8d914762fc7292cb2b62fb57131bff2e6ff0077c` 固定快照，在未消费 V6 种子的新克隆 `tmp/astra-integration/board-next/v7-retry-real-2219/studio` 和隔离 Chrome 中实测项目 `p_20261230_3d2179`。克隆检查 748 个文件逐字节一致、13 个 SQLite 完整性通过、无 sidecar；原种子未启动或修改。新增决定于北京时间 2026-12-30 22:21:54.232 在 UI 作为**一条消息发送一次**，不是该项目原始需求，原话为：

  > 姓名由班级统一提供，首次设置资料也不能自己填写或修改姓名，已有资料的姓名保留；所有班级成员都只能更换自己的头像。只有班内师生可以看到留言，班外访客不能查看。其他发布、审核和删除规则不变。
  >
  > 首次给自己设头像时不再填写姓名，姓名由班级提供；现有登录身份没有姓名字段时，统一使用登录账号显示；保留已有姓名。

- 此次 UI 发出一个 `POST /api/projects/p_20261230_3d2179/requirement-space/conversation`；22:26:32.498 收到 HTTP 409，墙钟耗时 **278.266 秒**。无题卡或实答。响应为 `BUSINESS_REGRESSION`，`recovery.workingPreserved=true`，`diagnostic.rule=profileAvatarFlow`、`step=1`；页面称 V6 与试用数据保持原样、输入保留。源种子及副本 `working.sqlite` 主文件 SHA-256 均为 `fcde02683efbb636454f60bfde2b8850ff698191bfc926fc0000de2e1636cbcc` 且无 sidecar，但文件相同和服务声明不等于逐项业务验收。请求及响应见 `v7-retry-real-2219/network-events.json`、`response-409.json`，失败页面 `05-failed.png`、`06-error-details.png`，数据库核对 `database-hashes.json`。
- 系统用量记录该次 UI 请求内部的 live `deepseek-flash` **9 次调用**，其中 5 次记录的 `retry>0`（4 次 `semantic-failure`，1 次 `retry`）；输入 **89,449**、输出 **82,137**、总计 **171,586 tokens**，输出中 reasoning **66,091 tokens**。逐次模型时长相加 **287.710 秒**，与墙钟耗时不是同一指标，不能相加；金额未知。调用与重试的阶段、token 和毫秒详见 `v7-retry-real-2219/usage-observed.json` 及 `studio/projects/p_20261230_3d2179/kernel/3875e652-c026-4b5b-899f-0d4fd09bcc2b/usage.jsonl`。未再次发送或调用模型。
- 最终失败候选目录 `tmp/astra-integration/board-next/v7-retry-real-2219/studio/projects/p_20261230_3d2179/kernel/1aa5188f-183e-405d-b05d-27d76c6e64e7` 已直接告知 Hegel。`preservation-failure.json` 仅有规则和步号；候选 `contract.json` 的 `setupProfile` 只接收头像、姓名写入 `actor.id`；其 `replay.json` 自测 passed 不表示保持检查或真实 V7 通过。中间 `contract-failure-1.json` 的缺 `_createdBy`、`alignment-failure.json` 的 `RULE_EDIT_INVALID` 和比较记录不能单独确定最终根因。Hegel 独立报告该固定 SHA 的授权来源关联存在跨域反例；本次没有验证该反例，不把本次结果称作通用安全证明。
- 未获得可审阅 V7；真实姓名与账号回退、旧姓名、头像权限、旧记录逐项核对、模拟采用、官方导出和独立包均未完成或未测。唯一一次复测到此停止。V7 本任务浏览器及 Studio 已停，原端口 `62804` 与进程 `94636` 不存在；不影响其他服务。

### 22:33—22:39 V6 审后截图纠正与开发者版只读核对

- **纠正本回执 21:54 段的截图依据：**`approval-v6-only-2154/04-student-after-refresh.png` 只拍到“正在准备原型...”，不能用该图证明审后页面已显示。原 `events.json` 的页面请求记录仍表明学生乙 `member-2` 审前 `listMessages` 为 `#1/#2/#4`，教师在 UI 模拟只通过 `#7` 后待审查询仅剩 `#6`，学生乙审后及刷新查询均为 `#1/#2/#4/#7`；模拟审批不是真人批准。原审前页面截图 `01-student-before.png` 已目视确认显示 `#1/#2/#4`。
- 从已消费、停服的 `approval-v6-only-2154/studio` 新克隆 `v6-approved-proof-2230/studio`，767 文件逐字节一致、源稳定、13 个 SQLite 完整性通过且无 sidecar；未使用或改动待审演示种子。固定 `dbfba168e433c5468900b7b4fcde764138795f77`，Chrome 全新上下文、端口 `52620`；在 UI 选学生乙并刷新，监听页面实际发出的 `listMessages`：返回 `#1/#2/#4/#7`，与审前相同记录逐项相等且唯一新增 `#7`，无 `#6`。加载遮罩消失后的页面实际行与查询内容一致：`#7` 为“图书馆见”，未见 `#6` 的“操场见”。截图已目视核对：`v6-approved-proof-2230/03-student-after-refresh-visible.png`（完整工作台及学生身份）、`04-student-after-refresh-frame.png`（原型局部）；审前及审后查询、可见行、时间和身份见 `student-proof-result.json`，脚本 `student-proof.mjs`。没有再次审批。
- 补拍的第一次尝试虽然从 iframe 读到记录，截图 `01-02` 仍被外层加载遮罩覆盖，不能作为可见页面证据；保留 `attempt1-result-frame-loaded-but-overlay.json`。第二次增加等待遮罩消失，再拍到上述 `03-04`。两次补拍端口 `61724`、`52620` 和进程 `93472`、`96344` 均已停；`shutdown-observed.json` 留有只读核对。该截图证明的是审批后克隆的可见状态，前后审批动作及前态以原 `events.json` 和原审前截图为据。
- 补拍会话关闭后，在同一个已消费克隆新开只读 Chrome/Studio 会话（端口 `52937`）查看开发者版；不是复用先前已关闭的浏览器。实际入口：左下角用户设置 → 选择“开发者” → 关闭设置 → “规格” → “查看完整规约与规则” → “条件与结果” → 下拉选择“审核通过留言”。已加载图 `07-developer-approval-flow.png` 显示 `approveMessage`、老师、待审条件 `reviewStatus = "pending"` 和 `GUARD` 拒绝分支；展开“执行细节与源码位置”可见必填整数 ID、按 ID 定位 Message、将状态写为 `approved` 及对应断言。再展开“依据与页面绑定”可见来源 `s7` 原话“学生新发的留言要老师审核，通过前只有自己和老师能看”，图 `09-developer-approval-sources.png` 和 `developer-inspect-result.json` 为证。
- 开发者界面同时明确显示“源码中未找到这条规则的页面标记”；这限制从该面板追踪页面绑定，不能据此断言审核功能不存在或已通过。默认流程图只写“尝试写入”，具体状态变更需展开执行细节；图本身也不能替代另一身份的前后查询。原检查使用 `dbfba168`，又在相同已消费克隆、官方交接代码 `ed391473` 和端口 `63850` 做只读对照，看到相同规则、来源和缺少页面标记的提示，截图 `official-view/09-developer-approval-sources.png`、详情 `official-view/developer-inspect-result.json`；不是生成或独立验收。一次截图定位脚本因同名文本选择器歧义失败后在同一克隆修正，保留 `developer-selector-error-result.json`。两个版本查看时的非 GET 仅观察到 Kernel 请求，没有发送对话或生成请求；相关浏览器及端口 `52937`、`63850` 已关闭。
- 独立 V6 包另有时效限制：学生新发包内 `#3` 后，已打开的教师会话切到待审视图等待 15 秒未显示该条；测试副本数据库中记录为 pending，另一学生仍不可见。重启应用并新开教师会话后，查询及页面均看到同一 `#3`，教师 UI 模拟通过后另一学生刷新可见。证据 `v6-official-qa-2154/package-student-result.json`、`package-student-error.png`、`package-review-refresh-result.json` 和截图 `25-26`；此处未单独刷新教师会话。随后在另一个包副本中已核实刷新同一教师页面再进入待审列表即可看到新留言，见[运行复测](launch.md)。该局限及 V6 首次建档仍可自填姓名均已告知 Planck，不能将 V6 称为全部通过。

### 22:47—22:53 开发者版 P 声明展示修复与隔离复拍

- 4338 现场版为 `8d914762`，4339 试验版为 `ca9f3663a0a23fe2302d4175cce5b9ad9d868092`。本次增量提交 `3ce10bcd160bbd4e485eb72d033e31d64e456b70` 仅修改 Studio 的 `kernel-rules-sources.mjs`、`KernelRules.jsx` 并增加独立浏览器测试。它尚未替换、部署或重启现场服务，也不修改现场独立应用包。真实 UI 截图使用干净 ca9f 快照加上述两个源码文件的隔离副本，并非现场运行版。
- `pageBinding` 保留既有 HTML 静态标记路径；对原生页面仅从唯一、合法的 `script#aisep-native-spec[type=application/json]` 的 `aisep-p/1` 的 `presentation.views[].root`，按渲染器节点类型和子槽读取精确命令或查询绑定。规则本体、注释、普通脚本、非绑定槽、损坏或重复 native spec 均不作为节点；重复节点 ID 不报告。识别结果仅为 **P 声明**，不代表节点当前可见、已点击或独立行为验证。原生声明不提供“在原型定位”按钮；中英文均明确限定。
- 在已消费的 `v6-approved-proof-2230/studio` 克隆、单独代码副本 `v6-approved-proof-2230/p-binding-overlay/code` 和独立 Chrome 中只读查看 V6 `approveMessage`。页面确实展示 `btn_listPendingMessages_approveMessage`（button，`command="approveMessage"`）及 `/presentation/views/2/root/children/2/children/0/rowActions/0`；已目视核对加载完成的中英文截图 `v6-approved-proof-2230/10-p-binding-v6-zh.png`、`11-p-binding-v6-en.png`，操作脚本与请求记录为 `p-binding-ui.mjs`、`p-binding-ui-result.json`。仅观测到一次 caps 和两次 query，无对话发送、生成或模型调用；未经模拟审批。首次隔离启动因任务代码目录名不为 `code` 失败，调整该任务目录后成功，失败不计通过。
- 本任务隔离 Studio 的随机端口 59258 对应命令进程已以 Ctrl+C 退出（退出码 1），关闭后 `netstat -ano` 未发现该端口；本次 Chrome 已退出，未操作其他服务。测试命令在 `code/studio-prototype` 下执行 `node --test --test-concurrency=1 tests/kernel-rules.browser.mjs tests/presentation-binding.browser.mjs`，真实 Chrome 5/5 通过、无 skip；覆盖 P 命令/查询、静态 HTML 路径和无关文本、错误槽、重复脚本、损坏 JSON 等反例。未跑全量 npm test；这不是独立行为验收。真实 V6 数据和图片只在 tmp，未提交种子、私密配置或构建包。
- Hegel 随后在新代码上对上述最后一次真实失败候选及复制的 V6 数据进行离线只读重放：`tmp/2026-12-30-input-authority-review-2240/real-v7-result.json` 记录 `independentAlignment=false`、复核调用 0，`profileAvatarFlow` 第 1 步仍为 `BUSINESS_REGRESSION / OUTCOME_EVIDENCE_MISSING`；旧步骤预期 `ok id=1`，实际 `invalid / TYPE / setupProfile`。候选无条件使用 `actor.id` 不能证明有姓名优先、无姓名回退登录账号，且 id 不自动等于账号。该重放不是原 409 的完整根因，也不是新一轮真实 UI 或模型复试；V7 仍未通过。
