# poll-slots 同项目模拟改答回执

2026 年 12 月 23 日，UTC+8。Chrome 于 **08:15:34.365** 从 `p_20261222_bbc072` 的原题卡发出本轮唯一一次提交 `e871cbfa-af47-4379-8db9-8ea45947c960`，08:18:40.013 收到 HTTP `409 CONTRACT_INVALID`，用时约 185.65 秒。服务端仍只有原首轮 `clarification`，没有工作版、预览或续画点。多选、同档一票、两人改选、候选固定、个人可见范围、并列与领先及刷新读回均未实测。此次结果属于模拟改答恢复，原答复的首次生成失败保持原结论和原文件。[真实项目](http://127.0.0.1:4385/?project=p_20261222_bbc072) · [唯一发件](dispatch.json) · [终态](result.json) · [原失败](../poll-slots/receipt.json)

## 原卡与模拟实答

原卡号 `50273aa7-7fa3-4fd8-b2d3-f795cf419aa7`，哈希 `00e9a49d2ba8f7cab7409e237e8a61769fd618b36ffe9f84c367b4ca1a5603f1`。第 1 题首项为「发起人预先录入成员名单，成员从名单中选自己，名单外的人不能提交」，标为「AI 建议」。另一项为「不建名单，成员自行填写姓名；相同姓名视为同一人」。上次 `a70b19b9-d193-4f6b-8556-ff40dd08140d` 的模拟答复选了三题首项。本轮只改第 1 题，其余两题逐字沿用。验收判据全部留在本地。[原题卡实图](../../visual/live-trials/poll-slots/reanswer/20261223001531649/01-original-card.png) · [前次答复](../poll-slots/requests/a70b19b9-d193-4f6b-8556-ff40dd08140d/intent.json)

| 实际操作 | 发送的原文 | 实图 |
| --- | --- | --- |
| 第 1 题「自己填写」 | 用当前登录的社团成员身份区分本人，同名成员仍分别计数，不需要另建名单或填写姓名。 | [自填](../../visual/live-trials/poll-slots/reanswer/20261223001531649/02-custom-q1.png) |
| 第 2 题原首项 | 可以随时修改，重新提交覆盖本人原选择，每个空档仍最多计 1 人 | [原选择](../../visual/live-trials/poll-slots/reanswer/20261223001531649/03-original-q2.png) |
| 第 3 题原首项 | 首个有效提交后候选空档固定，确需调整就新建一次时间选择 | [原选择](../../visual/live-trials/poll-slots/reanswer/20261223001531649/04-original-q3.png) |

## 失败分层与用量

| DeepSeek Flash 实际调用 | 结果 | 输入 tokens | 输出 tokens | 合计 tokens | 耗时 |
| --- | --- | ---: | ---: | ---: | ---: |
| 契约首稿 | 达到 32,768 输出上限，`OUTPUT_TRUNCATED` | 5,811 | 32,768 | 38,579 | 127.376 秒 |
| 管线内唯一契约修正 | 完整返回，契约自测以 `TARGET` 拒绝空档操作 | 13,125 | 17,443 | 30,568 | 58.217 秒 |
| 本轮合计 | 1 次 Chrome 提交触发 2 笔模型调用，实付金额未知 | 18,936 | 50,211 | 69,147 | 185.593 秒 |

修正稿的 `removeSlot` 和 `joinSlot` 通过 `slotId` 定位 `Slot`。同实体可见性查询 `viewSlots` 需要 `pollId`，两条命令都未声明它。实际诊断的 `command` 和 `caps` 上下文均缺 `pollId`。空库自测的 `removeSlot`、同名成员汇总与候选锁定自测的 `joinSlot` 因此返回 `denied/TARGET`。原失败的修正稿在 `sortTieAndHighlight.initial.TimeSlot.start` 被拒，本轮止于不同的契约自测，后续独立预期及制页均未运行。[首稿错误](requests/e871cbfa-af47-4379-8db9-8ea45947c960/generation/contract-failure-1.json) · [修正错误与目标诊断](requests/e871cbfa-af47-4379-8db9-8ea45947c960/generation/contract-failure-2.json) · [两次实际计量与原始输出目录](requests/e871cbfa-af47-4379-8db9-8ea45947c960/model/8473e0e8-f97e-4b4e-abdc-1b3ee7101e15/usage.jsonl)

## 失败现场

原提交窗口明确提示「生成的业务规则未通过检查。 回答还在题卡上。可以原样再提交，也可以只改其中一题。」页上有「错误详情」「重新载入」，原卡停在第 3 题并保留选中项。右栏为「提交回答后生成原型」。浏览器记录本轮仅一个提交 POST，后续重提、续画、正式批准、导出和部署均为 0。原失败归档经文件哈希核对完整保留。[失败实图](../../visual/live-trials/poll-slots/reanswer/20261223001531649/05-response.png) · [Chrome 过程](browser-runs/20261223001531649.json) · [机器回执](receipt.json)

作答时 4385 实例为 `90b0df1f-e87c-4b4c-8623-adf8d3cc9a46`，启动器抽样指纹 `19a6c86015fdf427d1675cdb6109b87abc117853d40c14acc0d7c7713b80b98b`，生产树指纹 `7f4bb3080acdedab7d9f798ac935711dd99c0bfd6df4a744877fd5d3ec718a7d`。08:19:34 写入的 `expectation.mjs` 后续修改属于最终只读复核实例。该实例另有指纹、四项目实图与题卡检查归档。[最终验收](../live-4385/final/README.md)
