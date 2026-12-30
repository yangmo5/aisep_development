# V6 本机演练启动回执

2026-12-30，所有演练在独立可写副本完成。当前 Studio 的代码快照为 `8d914762fc7292cb2b62fb57131bff2e6ff0077c`，不是会继续变化的共享工作区。此版为 V6，**不是 V7，也不是最终验收通过**。导出确认、身份操作与审核均由测试者模拟，不代表真人批准。

## 入口与使用

- Studio：[留言板](http://127.0.0.1:4338/?project=p_20261230_3d2179)、[计分器](http://127.0.0.1:4338/?project=p_20261230_010b2b)。进入 Studio 后也可按现有入口新建项目；此入口本轮未重新生成新项目。
- [同版独立应用](http://127.0.0.1:4398/) 使用独立空库和演练账号。该库与 Studio 试用数据互不迁移，因此不会预置 Studio 的 #6/#7。
- 运行目录：`C:\Users\MoreYoung\AppData\Local\AISEP-Live-V6-20261230-2213`。双击其中 `open-student-a.cmd`、`open-student-b.cmd`、`open-teacher.cmd`、`open-visitor.cmd`，分别在独立 Chrome 窗口预登录；关闭窗口即结束对应入口。账号及随机口令在本 Windows 用户的受限目录中受 DPAPI 保护，不需查看明文。模拟账号、模拟确认不是人类批准。
- 同目录 `start.cmd`、`stop.cmd`、`restart.cmd`、`status.cmd` 只控制该目录可核实的进程。端口冲突或进程身份不符会拒绝启动或停止；不要处理其他服务。服务重启后独立应用需重新登录。`status` 为监听和 HTTP 健康检查，不代表业务验收。
- 本机受限的冷备在同一运行目录下 `seeds/studio`、`seeds/native-app`；还保留之前的独立 V6 运行目录 `C:\Users\MoreYoung\AppData\Local\AISEP-Live-Current-20261230-2128`。冷备不直接启动或建号。若独立应用要从空包重置，先停服并另存现有 `data` 和 `credentials`，复制冷备到全新位置，再用 `tools/accounts.mjs` 创建新账号；不可拿原凭据配新库。失败时保留已另存的数据，不覆盖原库。相关工具及边界见 `tools/live-current/README.md`。

Studio 通过原有配置加载器使用本机配置，本轮没有读取或复制 `.env` 内容，也没有修改模型全局配置；只读页面、回读和测试没有真实模型调用。普通演练使用本机服务，单表离线 HTML 仅是原型副本，不能等同于独立应用服务或正式部署。

需要从冷备恢复初始演练状态时，可在 PowerShell 中执行以下命令；它先在新的候选目录校验两份冷备，停服后将当前整份数据和凭据移入独立恢复点，不直接修改数据库。该操作会使恢复点之后的演练记录不再出现在新环境中，旧记录仍保存在恢复点。若任一步报错，停止执行并保留候选与恢复点，再检查现场；不要删除或覆盖它们。

```powershell
$ErrorActionPreference = 'Stop'
$run = 'C:\Users\MoreYoung\AppData\Local\AISEP-Live-V6-20261230-2213'
$copy = 'E:\AISEP_New\tools\live-current\clone-seed.py'
$id = [guid]::NewGuid().ToString('N')
$incoming = Join-Path $run ("reset-candidate-" + $id)
$saved = Join-Path $run ("saved-before-reset-" + $id)
New-Item -ItemType Directory -Path (Join-Path $incoming 'data') | Out-Null
python $copy (Join-Path $run 'seeds/studio') (Join-Path $incoming 'data/studio')
if ($LASTEXITCODE -ne 0) { throw 'Studio 冷备复制失败' }
python $copy (Join-Path $run 'seeds/native-app') (Join-Path $incoming 'data/native-app')
if ($LASTEXITCODE -ne 0) { throw '独立包冷备复制失败' }
node (Join-Path $run 'tools/control.mjs') stop
if ($LASTEXITCODE -ne 0) { throw '停服失败，原数据未切换' }
New-Item -ItemType Directory -Path $saved | Out-Null
Move-Item -LiteralPath (Join-Path $run 'data') -Destination (Join-Path $saved 'data')
Move-Item -LiteralPath (Join-Path $run 'credentials') -Destination (Join-Path $saved 'credentials')
Move-Item -LiteralPath (Join-Path $incoming 'data') -Destination (Join-Path $run 'data')
node (Join-Path $run 'tools/accounts.mjs')
if ($LASTEXITCODE -ne 0) { throw '建号失败；保留恢复点并检查现场' }
node (Join-Path $run 'tools/control.mjs') start
if ($LASTEXITCODE -ne 0) { throw '启动失败；保留恢复点并检查现场' }
node (Join-Path $run 'tools/check-release.mjs') $run (Join-Path $run 'data/native-app') p_20261230_3d2179 4338
if ($LASTEXITCODE -ne 0) { throw '同版校验失败' }
Write-Output ("旧数据和凭据已保留于 " + $saved)
```

以上恢复命令为操作说明；本轮验证了单独复制、停启、持久化及新建演练账号，**没有对正在提供演练入口的实例执行整套重置**。

## 同版与运行证据

Huygens 提供停服冷备与官方 UI 导出的 kernel-native 包，交接为 `tmp/astra-integration/board-next/HANDOFF-V6-OFFICIAL-2215.md`。复制时源目录无 SQLite sidecar、复制期间未变；Studio 799 文件、13 个 SQLite 数据库的复制摘要和完整性通过，包 50 文件逐字节一致。停服是交接确认，不由复制脚本自行证明。副本的 Studio 已在 4338 运行，独立包在 4398 运行；启动时和切换端口后均核验版本及包完整性：

| 项 | 值 |
| --- | --- |
| 版本 | 6 |
| contract hash | `37a07004e22c8e79a848971b7008887cc5ebce3582a06951e828f588468f4068` |
| page hash | `0b439978fdd65739628192adc52f8f2ab236b9610c43a35fc6420740a95b68cc` |
| UI hash | `5d1417229264cd2c4e68e74e268b9716081f4b66f234b8d1b21107cb9e1f3bb2` |
| extern hash | `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945` |
| release hash | `522f7ebc7b36da0d5805a82efbda5ea784f488a2bad3084bd44d6f23d7b3a62d` |

Studio 在 1440×900、1280×800 均打开两个项目且原型可见；只读检查阻断其他网络及写入请求。停止再启动并迁回 4338 后，教师查询仍读到待审 #6/#7 和原有 #2/#4，独立应用教师账号仍可预登录。四个演练账号的预登录检查均通过。

同版包的另一个可丢弃副本中，HTTP 模拟覆盖 visitor 查询拒绝、学生留言审前不可见、教师审核后另一学生可见、另一学生删除被拒且回读不变、教师直接发布立即可见及两条记录重启后读回（`tmp/astra-integration/terra-v6-20261230-2218/native-roundtrip.mjs`）。Huygens 另以真实 Chrome 在其一次性包副本补测教师直接发布、另一学生可见及重启读回，见 `tmp/astra-integration/board-next/v6-official-qa-2154/package-teacher-result.json` 与 19–21 截图。其先前脚本用错按钮名称导致超时，该次超时不计产品失败或通过。

包内已有验收在一次性副本中通过：契约自测 11 场景/72 步，独立场景 29 场景/223 步；4 项质量检查只针对本机回放条件。该集合没有覆盖首次显示名的已知反例，不能据此声称 V6 业务全部通过或正式部署达标。

## 已知局限

V6 首次设置个人资料时可以自行填写与身份不同的显示名并保存，已有资料的姓名不能再通过设置命令修改；界面称显示名由管理员设置与首次行为不一致。截图见交接中的 `16-package-name-editable.png`、`17-package-name-saved.png`。旧审阅中还出现“访客可查看全部留言”的建议与班内可见要求冲突；实际 visitor 查询在上述检查中被拒绝。不能用模拟批准消除这两项分歧。

本轮未使用真实模型，未测新需求生成、真实模型连通性、真实用户批准、正式部署和完整浏览器回归。当前运行冻结 `8d914762`；后续共享工作区提交是否应纳入运行版，需另行对照、在独立副本验证后决定，不应直接覆盖正在演练的数据。

## 本轮 Kernel 修订补充

`dbfba168` 为有具体来源、命令或查询及步骤的单实体验收分歧启用候选级规则补丁，`from` 对照当前候选而非旧版；失败保留路径与实际值反馈。原始独立场景仍须重放。最初切片的 `proposal/evidence/2026-12-30-incremental-alignment/receipt.md` 记录同一合成场景修订请求 **34,777→3,208 字节**、模拟响应 **1,570→268 字节**，两边各 1 次修订请求；其当时所述 expectation 未修复，已由后续提交 `dbce3c65` 补上来源、公开接口、操作来源及验证上下文绑定，旧档无绑定时重新生成独立预期，失败回放不丢原场景。

另一次固定输入模拟回放（`tmp/astra-integration/terra-live-20261230-2128/compare-reuse.mjs`）中，旧实现多发 1 次独立验收请求（提示 13,237、数据 645 UTF-8 字节），新实现复用已绑定计划为 0 次；两者各修订 1 次并通过。数字是离线模拟，不是实际模型 token 或等待时间。`f7606ab8` 补充角色复核候选与修订预算处理。2026-12-30 22:23 对四组定向用例复跑 21/21，通过单实体、预约时长、隐私反例、旧档/来源/接口变化和角色预算；未由本执行者运行全量 `npm test` 或真实模型。
