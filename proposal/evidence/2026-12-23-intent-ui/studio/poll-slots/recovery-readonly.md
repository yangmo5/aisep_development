# poll-slots 失败后的原题卡恢复核验

2026 年 12 月 23 日 07:49:03–07:49:09（UTC+8），用系统 Chrome `159.0.8154.113` 的独立上下文打开 [4385 同一项目](http://127.0.0.1:4385/?project=p_20261222_bbc072)。原题卡仍可用。新浏览器没有预填历史模拟答复。手动选回三项后，回到第 1 题选择「自己填写」，第 2、3 题逐字保持原选择，第三题「提交回答」可用。本次停在按钮前。

## 原题卡与已发答复

首轮卡 `50273aa7-7fa3-4fd8-b2d3-f795cf419aa7` 的三个首项都标「AI 建议」。历史模拟答复 `a70b19b9-d193-4f6b-8556-ff40dd08140d` 三题都取首项，实发原文如下。

| 题目 | 已发模拟答复 |
| --- | --- |
| 1. 如何区分填写人 | 发起人预先录入成员名单，成员从名单中选自己，名单外的人不能提交 |
| 2. 本人可否修改 | 可以随时修改，重新提交覆盖本人原选择，每个空档仍最多计 1 人 |
| 3. 提交后可否调整候选 | 首个有效提交后候选空档固定，确需调整就新建一次时间选择 |

第 1 题另列「不建名单，成员自行填写姓名；相同姓名视为同一人」。该备选会把两名同名成员合成一名，与原话按「每个人」计数冲突。它仍同时出现在用户版题卡和开发者版选项里，历史模拟答复选择的是名单首项。 [原题卡与计量](receipt.json) · [实发答复](requests/a70b19b9-d193-4f6b-8556-ff40dd08140d/intent.json)

## 接口失败与页面现场

历史生成仍为 `failed`，HTTP `409 CONTRACT_INVALID`。第一次契约输出记录 `OUTPUT_TRUNCATED`，内部修正仍在 `sortTieAndHighlight.initial.TimeSlot.start` 被拒。答复轮维持 2 次真实模型调用、66,500 tokens。服务端对话只有原 `clarification` 轮，工作版、预览和可续画检查点均为空。没有原型或第一笔投票。 [原 HTTP 失败](requests/a70b19b9-d193-4f6b-8556-ff40dd08140d/result.json) · [首稿截断](requests/a70b19b9-d193-4f6b-8556-ff40dd08140d/generation/contract-failure-1.json) · [修正失败](requests/a70b19b9-d193-4f6b-8556-ff40dd08140d/generation/contract-failure-2.json)

新浏览器的用户版显示「有 3 个问题会影响实际操作」及「提交回答后生成原型」。开发者版显示「暂无工作版」「正在等待澄清回答」和 `0/3`，可展开自由产品草案，标为「AI 草案 · 未经确认」。两版都未显示那次接口错误或三条历史模拟实答。页面可用的恢复动作是原题卡的逐题回改及末题「提交回答」，页面没有「只续画原型」入口。 [用户版原卡](../../visual/live-trials/poll-slots/recovery-readonly/01-1280-user-original.png) · [开发者版原卡](../../visual/live-trials/poll-slots/recovery-readonly/02-1440-developer-original.png) · [自由产品草案](../../visual/live-trials/poll-slots/recovery-readonly/03-1440-developer-product-draft.png)

Chrome 中先手动选回原三项，再经「上一题」退回第 1 题，填入测试字样「〔本地草稿核验，未提交〕同名成员各自计数。」。空白自填时「下一题」禁用。填写后再次逐题前进，第 2、3 题仍选原首项，末题提交按钮可用。草稿留在该隔离浏览器的 `localStorage`，同一上下文刷新能恢复这三项，另一新上下文仍显示空白原卡。测试文字未发送，原模拟答复以历史失败请求中的实发记录为准。 [第 1 题自填](../../visual/live-trials/poll-slots/recovery-readonly/04-1440-user-q1-custom.png) · [末题提交前](../../visual/live-trials/poll-slots/recovery-readonly/05-1440-user-q3-ready.png)

## 提交接线与核验边界

由实测草稿用前端序列化逻辑离线得到 `confirm-intake`，携带原卡 `intakeRequestId`、同一 `intakeHash` 和三条答案，只有第 1 题不同。4385 实际提供的前端脚本将「提交回答」接到同项目 `POST /api/projects/p_20261222_bbc072/requirement-space/conversation`，为该次操作创建新请求号。服务端核对原题卡 ID、哈希及三条非空答案。当前没有可用候选检查点，按代码会进入 `generateTurn`。本次验证到浏览器控件启用和代码接线，未点击提交，服务端是否接受新实答及生成结果未测。 [浏览器记录及未发送请求体](recovery-browser.json) · [前端提交](../../../../../code/studio-prototype/src/useKernelProject.js) · [原卡与生成接线](../../../../../code/agent-v1/server/core/kernel-trial.mjs)

实例 ID `bc6426a8-7860-407b-b7dc-5df16e97d239`，PID `144996`，启动器指纹 `3cf97cb6ad03cd95aacf88985b37764a34f9b9d9e57881ad6a06300ee7371854`。未重启。已列入指纹的题卡前端、续画判断和服务端入口与启动记录一致，`product-review.mjs`、`ui-check.mjs` 的当前工作树哈希已变化。本次按旧进程实测，时间字段修复后的生成未测。浏览器仅放行同源 GET，未发现写请求或新增模型调用。前后项目文件、原归档、两个请求的在途状态与用量账本均一致。控制台只有 Vite 热更新 WebSocket 提示，页面正常。 [请求、DOM、指纹和文件对账](recovery-browser.json)
