# 留言板 L4–L5 交付接力

2026 年 12 月 23 日。交付环境使用 `main` 基线 `7c7c5e40f50af81c8f7080a395f8a4f3ea3f2620`、Node 24.15.0 和真实 Chrome 159.0.8154.113，桌面窗口 1440 × 900。测试项目、账号、数据和确认均在隔离副本中。

[本机试用｜K6 归档 V4 上实发的 V5](http://127.0.0.1:51718/?project=p_20261223_5964ea)。切到学生许言，写「试用样本 · 图书馆一楼」的修订。切到老师李然，可以查看并通过修订。另一条「试用样本 · 带课本」已准备了一份待审新文，切到学生徐悦可对照公开旧文。右上角「生成应用」可审阅 V5 交付。试用只用合成数据，外部模型已禁用，无需正式账号。服务只绑定本机，数据另存 `archive-v5-demo`，原测试证据与新链副本单独保留。[编辑入口](archive-live-l5/demo-v5-edit.png) · [待审现场](archive-live-l5/demo-v5-pending.png) · [交付审阅](archive-live-l5/demo-v5-delivery.png) · [试用记录](archive-live-l5/demo.json)

## 本轮新链

北京时间 23:31:25，项目 `p_20261223_b7f6c5` 在同一项目链采用 V3。对受引导实发答复做固定回放，保留 `user` 与三笔既有试用记录，新增 `teacher` 和审核通过，核验 25/25，回放新增实发 0。23:37:12，新链按产品默认链路实发的 V4 已经放弃、重开并采用，无未决预览，核验 42/42。静止副本含 8 条试用记录，其中 7、8、9 号仍待审。[V3 静止清单](../../../../tmp/board-cycle-live/run-20261223-233036/snapshots/L2-V3/manifest.json) · [V4 静止清单](../../../../tmp/board-cycle-live/run-20261223-233036/snapshots/L3-V4/manifest.json) · [实发账本](../live/receipt.md)

### 新链 L4

交付侧逐文件核对 109 个文件及 SQLite，复制并用 Chrome 打开「生成应用」。查看 V4 契约指纹和规则，返回时没有导出，再次打开并确认才生成 30 文件的包。试用库字节保持一致，审阅到导出新增模型调用 0。包指纹 `637654be90b2f4f4dfdab8017b5bd299ac22ddf91714916f74478938e02fde5e`，内附 CLI、发布记录与迁移模块核对通过。[审阅](live-l4/studio-review.png) · [返回](live-l4/studio-return.png) · [已导出](live-l4/studio-exported.png) · [清单与指纹](live-l4/studio.json)

关闭试用 Studio 后，复制交付包独立启动。初始业务记录和账号均为 0，匿名访问被拒。CLI 新建老师与两名学生，HTTP 19 项通过，L4.17–19 缺班外角色未测。Chrome 核实老师发文立即可见、学生待审对另一人不可见、老师通过后另一人刷新在原编号读到。重启后重新登录仍保持，恢复备份后原 5 行逐行相同。随包验收通过、正式库不受验收写入影响。[通过前](live-l4/app-reader-before.png) · [通过后](live-l4/app-reader-after.png) · [重启后](live-l4/app-restart-reader.png) · [独立验收](live-l4/standalone.json)

### 新链 L5

23:38 左右从该 V4 的另一隔离副本发冻结原话，与 L4 独立验收并行。首次走产品默认链路，真实 DeepSeek 两笔、46,027 tokens，返回 `409 CONTRACT_INVALID`。首答尝试用 `ruleEdits` 增加来源等结构，被 `RULE_EDIT_INVALID` 拒绝。其自动纠错只给了一份计划，缺少合同版本字段。工作版仍为 V4。[首败截图](live-l5/l5-1-send-result.png) · [首答诊断](../../../../tmp/board-cycle-delivery/live-l5/studio/projects/p_20261223_b7f6c5/kernel/3c53e9ce-94ff-40e4-9b69-07181920dc11/contract-failure-1.json) · [自动纠错诊断](../../../../tmp/board-cycle-delivery/live-l5/studio/projects/p_20261223_b7f6c5/kernel/3c53e9ce-94ff-40e4-9b69-07181920dc11/contract-failure-2.json)

23:42:28 从 Chrome 用同一句原话做一次工程引导复试。只在合同阶段加完整契约格式提示，沿用标准校验。首份完整契约仍把上下文里的 `fixtureEntities` 写进自测，产品拒绝后自动纠正。纠正稿通过 7/7 独立场景和 367 项旧行为保留检查，制页后返回 `200`。Studio 显示 V5 预览核验 51/51，保留 8 条试用记录，清空 0，未出现澄清卡。引导轮实际向 DeepSeek 请求 4 笔、143,620 tokens，客户端注入使 Studio 内账标为 `simulated`，以传输账本证实实发。新链 L5 两轮共 6 笔、189,647 tokens。归档分支的 5 笔另计。[引导提示](live-l5/l5-2-retry-guidance.json) · [引导传输账本](live-l5/l5-2-retry-transport.jsonl) · [两轮结果](live-l5/generation.json) · [引导首答诊断](../../../../tmp/board-cycle-delivery/live-l5/studio/projects/p_20261223_b7f6c5/kernel/5d00d52c-b215-4cac-bfe9-34d357208586/contract-failure-1.json) · [独立核验](../../../../tmp/board-cycle-delivery/live-l5/studio/projects/p_20261223_b7f6c5/kernel/5d00d52c-b215-4cac-bfe9-34d357208586/comparison.json) · [保留校验](../../../../tmp/board-cycle-delivery/live-l5/studio/projects/p_20261223_b7f6c5/kernel/5d00d52c-b215-4cac-bfe9-34d357208586/preservation.json)

只在另开的测试副本模拟采用 V5，审阅、返回后确认导出 30 文件，增量模型调用 0。包指纹 `ef52431f27bedee3514f6f6525305d0d407da87ccc633786bd6cf1c29ffc7daf`，核对同版发布源码。原已交接的 V4 保留。[预览](live-l5/l5-2-retry-preview.png) · [采用](live-l5/l5-studio-adopted.png) · [审阅](live-l5/studio-review.png) · [返回](live-l5/studio-return.png) · [导出](live-l5/studio-exported.png) · [包指纹](live-l5/studio.json)

截至北京时间 23:49，独立包完成预演、切换和重启。实际切换前后比对 200 条既有合成记录、3 个账号、旧幂等请求和编号序列。180 条公开记录按原编号读回，20 条待审按作者、老师和另一名学生分别核对。原库字节一致，旧包可恢复切换备份。预演后有新写入时，旧凭证返回 `STALE`，新增写入保留且没有生成目标库。新记录编号 201、202。Chrome 实点编辑与通过，学生乙在通过前读旧文、通过后在 1 号读新文，2 号对照不变。三账号重登成功，重启后读回仍一致。随包验收覆盖 15 个自测场景 87 步、51 个独立场景 488 步，正式库在验收前后字节一致。[独立升级记录](live-l5/migration.json) · [乙通过前](live-l5/upgrade-reader-before.png) · [老师审阅](live-l5/upgrade-review.png) · [乙通过后](live-l5/upgrade-reader-after.png)

**L5 验收未全过。** 作者能提交修订，刷新后只见旧文。待审查询 `listPendingEdits` 对作者返回 `403 ROLE`，老师可读，乙的所有授权查询都未返回新文。作者读回违反 L5.7，现有 51 个独立场景没有发现这项缺口。班外角色缺失，班外拒绝未测。六类升级拒绝路径只在历史分支逐类复验，新链独立升级本次验证了旧预演失效。上述采用、导出和升级均为合成副本的测试确认。[作者刷新](live-l5/upgrade-author.png) · [接口和 Chrome 断言](live-l5/migration.json) · [冻结验收](../../../../code/kernel/ladder/board/L5.json)

### 新链 L2 的失败记录

保留此前两次首败。L0 原样确认得到 `409 CONTRACT_INVALID`，首答与自动纠错的计划任务结构均未通过解析。按原题卡恢复后形成 V1，随后采用 L1 的 V2。L2 首次也得到 `409 CONTRACT_INVALID`，场景预期 `GUARD`、实际 `TARGET`，自动纠错输出未能解析。首次原样恢复返回 `UNVERIFIED_CHANGE`，独立核验把 491 字符当成超过 500。另造的 501 字符对照被拒且未写入。23:09 的定向离线补丁只改错写的样本，保留预期，归档场景 5/5、58 步通过。[L0 首败](../live/first-failure.json) · [L2 首败](../live/l2-first-failure.json) · [边界对照](../live/l2-boundary-control.json) · [补丁复验](../../../../tmp/board-cycle-live/run-20261223-222804/l2-repair-readback.json)

23:10:22 从原题卡恢复，23:15:21 返回 `409 UNVERIFIED_CHANGE`，同人分设的公开和个人查询出现 17 处指定查询读回分歧。随后同一 V2 的归档答复回放通过 5 个场景 58 步和 Chrome 检查，完整产品流程在 `commands.postMessage` 返回 `409 BUSINESS_REGRESSION`。这些失败均保留。[原题卡恢复响应](../../../../tmp/board-cycle-live/run-20261223-222804/chrome-results/L2-after-length-fix-turn-error.json) · [归档回放失败快照](../../../../tmp/board-cycle-live/run-20261223-232100/snapshots/L2-archive-preservation-block/manifest.json)

23:27:38，受引导的 L2 实发已独立核验 8/8，生成页面通过 Chrome 检查。旧行为保留门槛随后返回 `409 BUSINESS_REGRESSION`，指向 `everyoneSeesAllMessages` 第 3 步，项目当时仍为 V2。此后通过的 V3 属于上述固定回放。[V2 失败快照](../../../../tmp/board-cycle-live/run-20261223-232410/snapshots/L2-guided-live-blocked/manifest.json) · [保留校验失败](../../../../tmp/board-cycle-live/run-20261223-232410/snapshots/L2-guided-live-blocked/studio/projects/p_20261223_b7f6c5/kernel/e531217d-96f1-4798-8c7f-6adb9283351f/preservation-failure.json) · [Chrome 现场](../../../../tmp/board-cycle-live/run-20261223-232410/screens/L2-guided-live-business-regression.png)

## K6 归档 V4 副本上的 L5 实发

23:26 左右，从已用本轮发布代码通过 L4 的 K6 V4 合成项目 `p_20261223_5964ea` 复制到独立目录 `archive-live-l5`。Chrome 原样发出「以后允许学生编辑自己的留言。旧内容继续展示，新内容老师通过才替换。」只发一次，无澄清。请求 `c4f45427-7c5c-4723-a250-c82e0df7dc83` 返回 `200` 并形成 V5 预览。V4 在预览时保持已采用，预演保留 1 条试用记录、清空 0，独立核验 13/13。[Chrome 预览](archive-live-l5/l5-1-send-preview.png) · [产品响应与账本](archive-live-l5/generation.json) · [独立首发标记](../../../../tmp/board-cycle-delivery/archive-live-l5/archive-l5-send-once.json)

这一轮共 5 笔真实 DeepSeek，113,462 tokens，均有用量。其中 2 笔是产品内部纠错。首份合同的场景用了未允许的 `fixtureEntities` 字段，首次制页达到长度上限，两处失败均留证，回合最终返回预览。后续采用、审阅、返回、确认导出与独立迁移新增调用 0。[合同首答失败](../../../../tmp/board-cycle-delivery/archive-live-l5/studio/projects/p_20261223_5964ea/kernel/f2f4493e-20fe-4e90-981b-4fddea7da768/contract-failure-1.json) · [制页首答失败](../../../../tmp/board-cycle-delivery/archive-live-l5/studio/projects/p_20261223_5964ea/kernel/f2f4493e-20fe-4e90-981b-4fddea7da768/ui-before-alignment/ui-failure-1.json)

在该合成副本模拟采用并确认导出，共 30 个文件，导出前后与当次主线发布源码一致。按实际 V4、V5 契约和页面绑定，在独立应用从 200 条既有合成记录、4 个账号开始升级。CLI 预演不写原库，预演后插入新记录会拒绝旧凭证并返回 `STALE`。成功切换保留 200 行、4 个账号、原幂等请求与编号序列，旧包可从切换备份恢复。四个原账号重登成功。Chrome 用学生甲提交修订，乙在老师通过前只看到同编号旧文，通过后看到新文，2 号对照不变。重启后重新登录，仍可读到新文。随包验收通过。该链覆盖历史 V4 起步的真实 L5 和独立升级，V4 之前仍归 K6 历史来源。[采用](archive-live-l5/l5-studio-adopted.png) · [审阅](archive-live-l5/studio-review.png) · [返回](archive-live-l5/studio-return.png) · [已导出](archive-live-l5/studio-exported.png) · [包指纹](archive-live-l5/studio.json) · [乙通过前](archive-live-l5/upgrade-reader-before.png) · [老师审阅](archive-live-l5/upgrade-review.png) · [乙通过后](archive-live-l5/upgrade-reader-after.png) · [升级逐项记录](archive-live-l5/migration.json)

## 历史归档备用

| 阶段 | 本轮在隔离环境中复核的结果 | 证据 |
| --- | --- | --- |
| L4 · 当前 React Studio | 从 K6 已接纳的四份归档业务稿重建试用项目。Chrome 点「生成应用」，展开工程详情核对 V4 与契约哈希，点「返回原型」，再打开并点「确认导出」。打开与返回均零写入；确认才产生一次导出。交付目录与当前试用稿同一契约、同一页面，共 30 个文件，试用库字节保持不变。 | [审阅](archive-l4/studio-review.png) · [返回](archive-l4/studio-return.png) · [已导出](archive-l4/studio-exported.png) · [逐项记录](archive-l4/studio.json) |
| L4 · 独立运行 | 关闭自己的 Studio 后复制整包，按 README 启动，初始 0 行、0 账号。CLI 另建老师、甲、乙和班外人员。独立 HTTP 22/22。Chrome 实点老师发布、甲提交、乙读不到待审、老师通过、乙在同一编号读回、班外拒绝。独立应用重启后，甲仍可看自己的待审，乙看不到。备份后的临时加写在恢复后消失，原 5 行逐行一致。随包验收 9 个自测场景 30 步，另有 18 项通用权限与会话检查；该历史 V4 重建未带入独立预期场景。 | [乙通过前](archive-l4/app-reader-before.png) · [乙通过后](archive-l4/app-reader-after.png) · [重启后乙](archive-l4/app-restart-reader.png) · [重启后甲](archive-l4/app-restart-author.png) · [逐项记录](archive-l4/standalone.json) |
| L5 · 历史迁移 | 从 K7 原交付清单重建并逐文件核对 24 项，用 K8 归档生成结果走迁移。200 条既有合成行（180 公开、20 待审）、4 个账号和序列 200 保留，完整性检查通过。六种拒绝路径均保持原库且没有发布目标库。原库 SHA‑256 保持，旧版能从切换备份恢复。L5 9/9；Chrome 用原账号实点修订和审核，乙通过前只见 1 号的旧文，通过后 1 号显示新文，2 号对照不变。随包验收 11 个自测场景 48 步，11 个独立场景 66 步。 | [作者](archive-l5/author.png) · [乙通过前](archive-l5/reader-before.png) · [老师审阅](archive-l5/review.png) · [乙通过后](archive-l5/reader-after.png) · [逐项记录](archive-l5/summary.json) |

本轮归档备用新增模型调用 0。L5 回执中的 3 笔、31,986 tokens 来自 2026 年 12 月 21 日的生成归档。L4 当前 React 导出的包与 L5 归档所用的 K7 原包共享 V4 契约和页面，包级清单和运行时代码另有差异。两项分开记分。[K6](../../2026-12-21-K6/receipt.md) · [K7](../../2026-12-21-K7/receipt.md) · [K8](../../2026-12-21-K8/receipt.md)

另用通用接力脚本，把上表当前 React 实际导出的 V4 包迁到按 K8 归档重新导出的 V5 包。200 行、4 个账号、原幂等请求和序列均通过核对。预演后加入新写入时拒绝旧凭证切换；在干净副本上实际升级后，Chrome 用原账号完成修订和通过，重启复登录后同编号的新正文仍可读。这次复验也使用归档契约和合成库。[接力脚本复验](archive-l5/portable-summary.json) · [Chrome 通过后](archive-l5/portable-reader-after.png)

### 本轮发布代码复验 · 历史业务稿

23:14 起以本轮主线发布代码重导出两包。V4 经 Chrome 审阅、返回、确认，独立 HTTP 22/22，重启和恢复通过。V5 经随包 CLI 在 200 条既有行上预演和切换，四个原账号可登录，旧请求和序列保留。额外副本新写入后拒绝旧预演凭证，记录为 `STALE`，没有生成目标库。成功副本中老师通过学生甲修订后，乙重登读到同编号新文，另一个编号保持原文。包内验证新增了可按包识别的启动、验收、预演、拒绝和切换记录。业务稿来自 K6 和 K8，本次仍计归档复验，新增调用 0。[L4 导出与指纹](archive-mainline-l4/studio.json) · [独立运行](archive-mainline-l4/standalone.json) · [L5 迁移与发布记录](archive-mainline-l5/summary.json) · [通过前](archive-mainline-l5/upgrade-reader-before.png) · [老师审阅](archive-mainline-l5/upgrade-review.png) · [通过后](archive-mainline-l5/upgrade-reader-after.png)

前后均逐件检查包清单，每包 30 文件。V4 包为 `7917728142d14609ed62a5f288e8b89d9997e4a298110cd0ae87b0ad678d023b`，V5 包为 `c6898c32c1b6797e678186228ee07d4bf19b46b8bbaa1ba37c8d15c9a59a06b2`。两包的 `cli.mjs`、`release-record.mjs`、`upgrade.mjs` 与 `migration.mjs` 同当次根源码逐字节一致。[V4 清单](../../../../tmp/board-cycle-delivery/archive-mainline-l4/studio/projects/p_20261223_5964ea/exports/V4-d1f3b109-9e73-4587-ac8b-d23a3ef02eb3/release-manifest.json) · [V5 清单](../../../../tmp/board-cycle-delivery/upgrade-tool-mainline-01/archived-export/release-manifest.json)

## 接力与复跑

- 新链需要 L3 已采用、无未决预览和待落实改口的静止合成项目快照。交接须给项目 ID、业务版本、契约哈希和已做过的权限检查。交付侧复制时逐文件核对并对 SQLite 做 `quick_check`。双方各写各自目录。
- 在根目录将 `TMP`、`TEMP` 和 `TMPDIR` 指向 `tmp/board-cycle-delivery/scratch/`。L4 可用 `node tmp/board-cycle-delivery/react-delivery.mjs archive-l4`，再用 `node tmp/board-cycle-delivery/standalone-delivery.mjs archive-l4`。重复运行用新的 `archive-*` 名保存独立回执。历史 L5 使用 `code/kernel/ladder/l5/upgrade.mjs` 的 `verifyUpgrade`，显式把 `archive` 指向 `proposal/evidence/2026-12-21-K8/integrated`。[本轮脚本与新链接力说明](../../../../tmp/board-cycle-delivery/README.md)
- 51718 试用使用独立数据目录。若机器重启，可按同一说明从已有副本恢复端口和试用数据。未设置自启动。[本机试用恢复](../../../../tmp/board-cycle-delivery/README.md#本机试用恢复)
- 自动确认仅用于合成项目的本地验收。公开发布、生产部署和真实用户确认均未发生。旧 G3 批次未启动。
