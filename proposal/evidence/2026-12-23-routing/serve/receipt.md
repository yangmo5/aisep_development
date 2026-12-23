# 路由联调、常驻 Studio 与合入回执

2026 年 12 月 23 日，北京时间。[4420 最终工作台](http://127.0.0.1:4420/?project=p_20261223_b010f7) 可直接看报销 V2 预览并在右栏试填。它运行与已合入根 `code/` 同一指纹的 React Studio 和 Kernel，使用正常产品模式及 DeepSeek Flash 配置，无实验调用次数上限，只监听本机。五个初始项目来自固定的合成数据副本。4409 保留原进程、数据目录和访问入口。 [4420 启动记录](../../../../tmp/swarm-work/runs/run-RDUQM4/launch.jsonl) · [合成数据清单](../../../../tmp/swarm-work/runs/run-RDUQM4/showcase-inputs.json) · [4420 Chrome 核验](showcase-run-RDUQM4-final/browser.json)

| 4420 最终入口 | 起始工作版与操作 | 4409 原入口 |
| --- | --- | --- |
| [报销本 · 连续修改实测](http://127.0.0.1:4420/?project=p_20261223_b010f7) | V1 已采用，含 500 元门槛和状态样式的 V2 待采用。右栏可看新 300、500、501 元和旧单。 | [原报销本](http://127.0.0.1:4409/?project=p_20261223_b010f7) |
| [报销本 · 500 元新单复测](http://127.0.0.1:4420/?project=p_20261223_b01a10) | 从合成 V1 按精简提示独立实发一次改口，保留 V2 待采用稿和试填。 | [原复测项目](http://127.0.0.1:4409/?project=p_20261223_b01a10) |
| [独立采用与导出副本](http://127.0.0.1:4420/?project=p_20261223_b010e2) | 同一两步稿的独立项目，可放弃或采用。采用后按确认流程导出。下文的自动验收发生在 4391。 | [原导出副本](http://127.0.0.1:4409/?project=p_20261223_b010e2) |
| [随手记 · 今天完成了什么](http://127.0.0.1:4420/?project=p_20261223_c3e95a) | 来自 4396 的成功现场。输入一条后点绿色「记下一条」，实测色值为 `rgb(47, 125, 79)`。 [固定副本清单](../../../../tmp/swarm-work/showcase-imports/import-YbAMIV/import.json) | [原随手记](http://127.0.0.1:4409/?project=p_20261223_c3e95a) |
| [记分板](http://127.0.0.1:4420/?project=p_20261223_be09e8) | 保留首验阻塞和按人工技术提示修正后的待采用原型。原独立 Chrome 实点了双侧加减、零下限、清零和刷新。 | [原记分板](http://127.0.0.1:4409/?project=p_20261223_be09e8) |
| [新建客户端](http://127.0.0.1:4420/) | 在左栏点「新建项目」，即可进入普通输入框。本轮只填本地草稿。 | [原客户端](http://127.0.0.1:4409/) |

4420 的报销两条深链均已选中指定轮次。复测轮显示实际采用的契约产物通向核验和制页。 [报销原 500 元轮](http://127.0.0.1:4420/?project=p_20261223_b010f7&view=collaboration&run=094518b8-e6d6-4790-af6d-2889cb9f80f4) · [精简提示复测轮](http://127.0.0.1:4420/?project=p_20261223_b01a10&view=collaboration&run=9a5250cd-8b52-449e-a33a-3bbf76a77240)

随手记直接修改轮为 **1 笔、11,420 token、4 节点**。记分板委派修复轮为 **5 节点**，首轮并行图为 **9 节点、9 条边**。最终版的「准备试用」在两个分支的模型子调用下方。以上用量来自原运行，打开深链实发 0 笔。 [随手记直接修改](http://127.0.0.1:4420/?project=p_20261223_c3e95a&view=collaboration&run=9a65b8e5-ae03-4aef-bc64-a9f9f840042c) · [记分板委派修复](http://127.0.0.1:4420/?project=p_20261223_be09e8&view=collaboration&run=cd97d559-acc3-473b-83af-9297b5f7da18) · [记分板并行首轮](http://127.0.0.1:4420/?project=p_20261223_be09e8&view=collaboration&run=07e3514f-50d3-423d-96b2-8b38c46949d8) · [随手记用量对账](short-direct-accounting.json)

4420 的 Chrome 验收通过五项目、五条深链和新建草稿，业务写入 0 笔。只在 4421 的同版隔离副本用页面写入一条随手记，经实际查询读回。将该副本从 PID `185432` 重启为 `218152`，沿用原数据目录，再次通过页面读回同一条记录，并打开五个项目和五条深链。4420 首开和 4421 重启前后的三次 Chrome 验收均无页面异常、无新增外部模型调用。 [写入后读回](showcase-run-idYFze-before-restart/browser.json) · [重启记录](../../../../tmp/swarm-work/runs/run-idYFze/restart-d641cc65-a1d4-42df-9af1-57c11252d8b5.json) · [重启后读回](showcase-run-idYFze-after-restart/browser.json)

### 4420 机器重启后手动恢复

保留 `tmp/swarm-work/instance-4420.json` 和 `tmp/swarm-work/runs/run-RDUQM4/`。其中 `studio/` 是 4420 的原数据和用户试填，`code/` 是启动时固定的 `candidate-5PgWuT` 源码，`source.json` 是逐文件清单。保留工作区已安装的依赖和现有本机产品配置。 [4420 实例记录](../../../../tmp/swarm-work/instance-4420.json) · [冻结候选清单](../../../../tmp/swarm-work/validation/candidate-5PgWuT/source.json)

在 PowerShell 执行以下命令。`resume-live` 校验冻结源码的 SHA-256，沿用原数据目录和 4420 端口；已运行时返回当前实例。`start-live` 用于从样本创建新实例。恢复由人工触发。

```powershell
Set-Location -LiteralPath 'E:/AISEP_New'
$routingSourceSha = '456b06a96fdb9ff36c47c79b64baff216ed46b1d1648a9b035bddd0bec8b5946'
node tmp/swarm-work/launch.mjs resume-live --port=4420 --source=candidate-5PgWuT --expect-sha=$routingSourceSha
```

启动结果应显示 `run-RDUQM4`、原 `studio` 数据目录和 `mode: live`，然后打开同一地址。若端口占用或指纹核对失败，先核查原实例和原目录。 [恢复后的固定入口](http://127.0.0.1:4420/?project=p_20261223_b010f7)

恢复命令已在停下的 4421 内部副本复验，仍用原数据和同一份源码，Chrome 再次读回那一条随手记，新增模型调用 0 笔。19:06 已结束 4421，保留数据和证据。4420 用同一命令核对时仍为原进程 PID `187128`。 [恢复后的 Chrome 回执](showcase-run-idYFze-after-resume/browser.json) · [恢复与关停记录](4421-resume-and-close.json)

4409 于 18:40:19 从 `candidate-CmItgh` 启动，2,057 个源文件 SHA-256 为 `e26688aad39d36010bc182f546eb935cb5221533e9532ca21aba8fd13ab754db`，含 v05 对应 README。记分板 29 项在原试验服务关停后固定，18:45 追加到同一进程。最终复查时 4409 仍为 PID `234660`，旧端口的用户操作留在原实例。 [4409 源码指纹](../../../../tmp/swarm-work/runs/run-8uZ7xK/source.json) · [启动数据清单](../../../../tmp/swarm-work/runs/run-8uZ7xK/showcase-inputs.json) · [记分板追加清单](../../../../tmp/swarm-work/runs/run-8uZ7xK/showcase-score-added.json) · [4409 原协作图及入口](../receipt.md#如何看出路由真的改变了工作) · [4409 原报销首轮](http://127.0.0.1:4409/?project=p_20261223_b010f7&view=collaboration&run=094518b8-e6d6-4790-af6d-2889cb9f80f4)

[4408 阶段入口](http://127.0.0.1:4408/?project=p_20261223_b010f7) 当时使用 `candidate-HUlPpx`，2,055 个源文件 SHA-256 为 `c8ca2662f3e4d449fb2732e432f92dd62f775ec4718900656c5f246eaf4b83a2`。该地址的同 ID 短项目保留棕色旧现场。4388 保留报销首败和只读问答，4394 保留实际样式复测，4387 沿用自己的数据。 [4408 Chrome 记录](showcase-run-LIDMZc/browser.json) · [4388 初次指纹](../../../../tmp/swarm-work/runs/run-BS81Za/source.json)

## 报销实发与浏览

| 实发操作 | 结果 | 次数 | 已知 token | HTTP 墙钟 |
| --- | --- | ---: | ---: | ---: |
| 4388，从现在起500元以内提交就过，只改新单 | HTTP 200，独立验收 16/16。Chrome 提交新 300、500、501 元，读回新 300 和 500 通过、501 和旧 300 待批。换人隔离、负责人仍可处理旧单、刷新读回均通过。 [请求及用量](live-run-BS81Za/round-01-result.json) · [Chrome](live-run-BS81Za/threshold-1440.json) | 3 | 55,817 | 233.179 秒 |
| 4388，让已通过的状态更醒目一点，其他都别动 | HTTP 409 `UI_INVALID`，记录 `STYLE_REPLAN`，第一步预览、契约和已采用版仍在。 [响应](live-run-BS81Za/round-02-response.json) · [用量](live-run-BS81Za/round-02-usage.json) | 3 | 29,704 | 16.948 秒 |
| 4388，现在的金额门槛是什么？ | HTTP 200，回答新单含 500 元直接通过，已待批的旧单仍待负责人处理。刷新保留预览、表单草稿、对话草稿和试用记录。 [回答](live-run-BS81Za/round-03-turn.json) · [Chrome](live-run-BS81Za/question-1440.json) | 1 | 11,444 | 3.456 秒 |
| 4394，同一句样式复测 | HTTP 200，形成第二步待采用预览。1440×900、1280×800 的 Chrome 均看到已通过徽标变化，核对了待批样式、契约、脚本摘要和记录。实发仍是 `STYLE_REPLAN`，依次调用契约判断、低档制页、高档纠正。 [响应](live-run-8wtUEP/style-retry-result.json) · [用量](live-run-8wtUEP/style-retry-usage.json) · [1440](live-run-8wtUEP/emphasis-1440.json) · [1280](live-run-8wtUEP/emphasis-1280.json) | 3 | 30,088 | 19.523 秒 |
| 4410，新提示复测同一句 500 元改口 | HTTP 200，独立验收 14/14。Chrome 核对三笔新单、旧单可审批、同事隔离与刷新读回。保留 V1 已采用，V2 仍待采用。浏览器验收额外实发 0 笔。 [响应](live-run-JmALxT/round-01-result.json) · [用量](live-run-JmALxT/round-01-usage.json) · [Chrome](live-run-JmALxT/threshold-1440.json) | 3 | 37,373 | 165.705 秒 |

报销实发截至 18:38:54.953 共 **13 笔、164,426 token**。4388 的 7 笔与 4394 的 3 笔原合计 10 笔、127,053 token，4410 独立复测增加 3 笔、37,373 token。实例带入的历史调用按最初发送计一次。绿色短需求另计 7 笔、90,781 token。记分板另计 6 笔、102,861 token，原试用脚本增量实发 0 笔。A 的合成首稿和精简首稿各实发一笔，分别为 20,670 和 8,422 token。样式局部路径仅有归档重放，4394 的真实样式轮仍需要 3 笔。 [短需求](../first/receipt.md) · [记分板用量](../chain/model-usage.json) · [归档重放](../A/4388-style-replay.json) · [合成首稿](../A/synthetic-baseline.json) · [精简首稿](../A/synthetic-compact.json)

同一句 500 元改口，旧版用 3 笔、48,810 token、301.474 秒。4410 比 4388 首轮少用 67.474 秒、18,444 token，仍需 3 笔。首笔接受了六处局部补丁，模型提出核验及核验后检查旧行为。有效执行计划来源为内核，补入制页。真正接受的首答发布 `contract.json`，核验和制页各自依赖该产物，实测重叠 12.269 秒。预览等待旧行为保留检查及制页完成。独立作者一次用时 122.953 秒。每个版本取样一次，独立场景数也有变化，稳定性和平均成本待测。 [旧版账本](../../2026-12-23-workspace/product/actor-repair-01/LEDGER.md) · [4410 核对](live-run-JmALxT/checked-chain.json)

## 独立交付

4391 使用和 4394 两步预览相同的合成快照，分别启动放弃副本和采用副本。放弃副本拒绝预览中直接导出和过期预览采用。放弃后 V1 保留，重新预览可恢复同一份最终契约和样式，界面把两步合成一步，放弃前的临时试填未恢复。采用副本先由负责人身份批准旧 300 元单，随后由脚本采用 V2。少确认的导出返回 `EXPORT_CONFIRMATION`，确认后产生独立包。[放弃试验](live-run-8wtUEP/isolated-discard-run-Bpwiir.json) · [采用、导出及启动](live-run-8wtUEP/isolated-deliver-run-IrQbtR.json)

包自带验收验证 6 个作者场景的 35 步、16 项基础检查和 16 个独立场景的 206 步，均通过。另从导出包的核对副本运行正式启动命令，匿名查询返回 401，登录后首次查询为空，提交 500 元后重新查询得到已通过。原导出包保留干净的首次安装状态。启动和验收记录指向同一发布指纹 `1bfcf2e7846683a61f07231a1d522ed055c617571d7b1e21e6d58758246fdf61`。以上交付试验实发 0 笔，采用和导出属于脚本模拟确认，真人采用授权及正式部署均未取得。[原导出包说明](../../../../tmp/swarm-work/runs/run-IrQbtR/studio/projects/p_20261223_b010f7/exports/V2-d13e363d-cb66-4053-a61f-686dd5c548f0/README.md)

[合成报销 V2 干净交付 ZIP](reimbursement-v2-clean.zip) 来自原始导出目录。29 个清单文件的字节数和 SHA-256 与清单逐项一致，连同清单共 30 个文件。实际解压后再次核对全部内容和启动、验收说明。包内只有发布文件，首次启动前无账号库、业务库和试用记录。封包没有发请求。[ZIP 核对记录](reimbursement-v2-clean.json)

## 根目录校验式合入

以已合入的 `candidate-t8ixcc` 为基线，比对根 `code/` 和 `candidate-HUlPpx`。计划只有 11 项替换，冲突和根侧独立改动均为 0。每项写入前后校验哈希，应用后再按全部源文件核对，根目录与该候选一致。`git diff --check -- code` 退出 0，保留 Git 的既有换行提示。[合入清单](../../../../tmp/swarm-work/merge-plans/plan-8LZzps/merge-plan.json) · [应用回执](../../../../tmp/swarm-work/merge-plans/plan-8LZzps/apply-efIRH9/result.json) · [全源读回](../../../../tmp/swarm-work/merge-plans/plan-orEYvw/merge-plan.json)

4408 对应候选的定向测试 32/33，当时协作图缺少实际接受的 `contract.json` 节点。C 随后定向 37/37，并用 4388 原回复完成隔离重放。4409 对应 `candidate-CmItgh` 定向 43/43，且 4410 用这份源码确认真实契约边。18:39 合入根目录，20 项写入无冲突，双方一致的 v05 README 保留原字节。根目录 2,057 项逐文件读回与 4409 启动候选一致，`git diff --check -- code` 通过。本轮这里运行的是定向检查。 [C 的回放](../C/receipt.md) · [4409 同版定向](focused-CmItgh.txt) · [应用回执](../../../../tmp/swarm-work/merge-plans/plan-bb0c1c/apply-VK3pml/result.json) · [全源读回](../../../../tmp/swarm-work/merge-plans/plan-bb0c1c/root-readback.json)

18:58:23，以 `candidate-CmItgh` 为基线将 D 最终布局与 A 新增通用页面检查合入根目录。校验原件哈希后替换 6 项、新增 2 项，零冲突、零根侧独立改动。根 `code/`、4420 和重启副本均为 `candidate-5PgWuT`，含 v05 README 的 **2,059 个源文件**完整 SHA-256 为 `456b06a96fdb9ff36c47c79b64baff216ed46b1d1648a9b035bddd0bec8b5946`。根目录逐文件读回和 `git diff --check -- code` 通过。 [合入回执](../../../../tmp/swarm-work/merge-plans/plan-TgSLIL/apply-u6Sk6T/result.json) · [根目录全源读回](../../../../tmp/swarm-work/merge-plans/plan-dyJ93N/root-readback.json) · [4420 同版源码清单](../../../../tmp/swarm-work/runs/run-RDUQM4/source.json)

联合候选的页面及领域词守卫定向 7/7，协作图定向 11/11。记分板首轮图在 1440×900、1280×800 和展开画布均为 9 条边、零交叉。早期共享定向首败是公开重规划理由及产物名的白名单断言，最终候选单测复查 1/1。A 在冻结副本的定向为 143/143，包含两项 Chrome 场景。 [最终页面定向](final-page-5PgWuT.txt) · [最终协作图定向](final-layout-5PgWuT.txt) · [早期首败](shared-focused-01.txt) · [白名单同版复查](final-public-replan-5PgWuT.txt) · [A 冻结记录](../A/receipt.md#首笔写入后的页面操作)

A 的新检查在可判定的首笔写入场景核对真实回读和获准的后续按钮。归档首份完整页面复现了获准动作仍禁用，归档纠正版通过左右起步及后续操作，权限拒绝与另有入口的对照也通过。新页面提示及自动纠正效果仍待实发。记分板历史修正经过人工技术提示，样式首败和原始响应保留。最终验收未发新的产品生成请求，旧批次保持暂停，独立全量回归另计，真人采用和正式部署仍待授权。 [通用页面检查回放](../A/ui-follow-up-replay.json) · [记分板原首败及修正](../chain/receipt.md)
