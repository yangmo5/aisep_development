# 复核阶段的身份、初始数据和写入授权

2026 年 12 月 23 日。四次真实复核只替换第二阶段提示，复用归档首稿和生产入口 `generateCandidate`。首稿仍只收到 `text`。短版候选及评估已归档，生产提示恢复到实验前的基线。

## 真实复核结果

| 案例 | 按响应正文复核 |
| --- | --- |
| [poll-slots](live-compare-001/poll-slots/intake.json) | 题卡从三题变为两题。按当前操作者记录选择和去重，明确「不用另填姓名」。旧脚本匹配到「姓名」误报为重建身份。允许谁参与仍是会改变权限的选择。发出后固定空档和汇总查看范围在正文里仍有待用户确认的默认。 |
| [lab-r3](live-compare-001/lab-r3/intake.json) | 唯一一题仍在确认时段首尾相接。正文写同事从现有仪器清单中选择，首个仪器对象怎样进入应用以及谁可建档均未处理。[此前的契约](../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20/snapshot/contract.json)又允许所有实验室成员登记，原话授权的是同事预约。 |
| [roster-required](live-compare-001/roster-required/comparison.json) | 归档种子实际是合租水电费分摊，旧基线也指向请求文件。无有效名册对照。运行报 `UNEXPECTED_MODEL_STAGE`，不能计作成功。保留下来的 [复核正文](live-compare-001/roster-required/intake.json)另设了只读链接和访问规则，缺乏原话依据。 |
| [bike-log](live-compare-001/bike-log/intake.json) | 已保存的检查点显示英文零题，筛选不改变总额。外层脚本在后续阶段报 `UNEXPECTED_MODEL_STAGE`。只判读该复核检查点，未验证后续生成。 |

## 短版提示与生产决策

**现实已有实物不代表应用已建档。** 空白工作版已有当前操作者的稳定身份，业务台账、名录和写入权仍需业务依据。当前身份能提供归属和去重，名单成员、资格和唯一现任各自需要依据。试用样例不进入业务库。短版要求说明第一笔业务数据如何建立，保留原话明确的名册、导入、代办、公开匿名和其他识别方式。仅在未定的权限会改变必要业务结果时才澄清。[宿主事实和基线](00-baseline.md) · [短版完整提示](short-review-prompt.txt)

项目原 meter 共记录 4 次 DeepSeek Flash high 请求、52,104 已知 token、0 次重试。补测预算剩 2 次、37,896 token。通过生产入口离线重建的 `lab-r3` 请求数据与首次实测完全一致，按原计量规则保留 32,768 的生成上限时需预留 40,705 token，超出余量 2,809。定向搜索归档也未找到原话明确指定业务名册且带原样首稿的匹配项。未新增请求或重跑失败。[真实计量](live-compare-001/run-finished.json) · [预算预检](short-preflight/preflight.json)

短版通过 64 项定向测试。候选的真实效果仍未验证。生产提示已按归档恢复并核对 SHA-256 `dd4bd255f31c34f52a0044b9103ce52ee009672cdffe0cd339f726f7454459c7`。恢复后通过 63 项定向回归，覆盖复核提示、产品入口及领域隔离。

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/product-review.test.mjs code/kernel/test/product-review-pipeline.test.mjs code/kernel/test/domain-guard.test.mjs
```

## 中栏溢出只读核查

[1440×900 截图](../visual/review-clarity/expense-developer-1440.png)中的费用项目，前三步越过理解卡片的右边界，并被中栏边界截断。流程用按钮渲染。中栏网格没有覆盖全局按钮的 `white-space: nowrap`，生成审阅的同类按钮显式允许换行。这是截图与源码对照的最可能原因，未改 CSS 或运行服务。[全局按钮](../../../../code/studio-prototype/src/controls.css#L71) · [中栏流程](../../../../code/studio-prototype/src/kernel-workspace.css#L702) · [审阅按钮](../../../../code/studio-prototype/src/kernel-workspace.css#L745)
