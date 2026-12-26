# 4385 Studio 实测回执

2026 年 12 月 23 日 06:37 至 06:49（UTC+8）。两项均为隔离项目的 V1，可在本机试用。[意见箱](http://127.0.0.1:4385/?project=p_20261222_a98a7a) · [乒乓球记分器](http://127.0.0.1:4385/?project=p_20261222_163582)

使用系统 Chrome 159.0.8154.113。三栏工作台窗口为 1280×800，窄右栏实测 501×712。独立 Chrome 窗口为 1440×900，同一 Studio 项目通过「展开工作区」铺到 1440×836。两个项目的两种宽度都没有页面级横向溢出。参与者、业务数据及题卡答复均为合成，正式采用、生成和部署均为零。

## 意见箱 `advice-r2`

林夏与陈晨分别通过页面提交一条合成意见，两次 HTTP 200，各显示「已提交」。主试用库由空表增加 `#1`、`#2` 两行。对同两笔记录切换林夏、陈晨、周宁和苏晴。两位成员的能力响应均无列表查询，页面无意见记录，也未发意见查询；两位主持人查询返回相同的 `#1` 与 `#2`，返回行仅含 `_id`、`body`。记录 DOM 中只有业务编号和正文，未发现隐藏的提交人字段、姓名或作者识别属性。两位主持人均具有同一角色的读取资格。[两笔提交与换人原始记录](advice-r2/01-narrow-studio.json) · [窄栏主持人](../../visual/live-trials/advice-r2/02-narrow-readonly/04-host-a-after.png) · [独立窗主持人](../../visual/live-trials/advice-r2/03-wide-chrome-window/07-host-b-same-records.png)

只读查询两条合成记录的 SQLite 行确认，`#1`、`#2` 分别保存 `member-1`、`member-2` 的 `_createdBy` 关联。页面说明与实测一致，主持人看不到提交者。此轮试用新增模型调用 0 次。[窄栏实际请求和 DOM](advice-r2/02-narrow-readonly.json) · [独立窗实际请求和 DOM](advice-r2/03-wide-chrome-window.json)

首次换回两位成员，各自已成功提交的正文都回填在自己的输入框里。切换到另一位成员未看到该正文，开启新的 Chrome 会话后输入框为空。首轮的鼠标拖动也未将右栏缩到目标宽度，实际为 661px，随后用分隔条键盘调整到 501px 并做只读复测。原失败与截图均保留；复测未重复投递。[甲回填现场](../../visual/live-trials/advice-r2/01-narrow-studio/05-a-own-and-other.png) · [新会话甲的表单](../../visual/live-trials/advice-r2/03-wide-chrome-window/05-a-own-and-other.png)

## 乒乓球记分器 `points-r5`

原题卡 `f8e496ad-b6c4-4286-b6ea-9e543e069aa2` 的首项在页面上标为「AI 建议」，无预选。按原文选择「按标准单局规则：先到11分的一方获胜；10:10后需领先2分才获胜；比赛结束后锁定比分，重新开局后才能继续记分。」通过 `studio-run.mjs answer` 提交一次，Studio 请求 `28772d21-5002-42e1-93c4-8e5c8b9ab832`，状态 `prototype`。`points-r5-live` 用于归档这次模拟作答，仍指向原项目。独立测试样例和判据留在本地。[原题卡与首轮](../points-r5/receipt.json) · [答前截图](../../visual/live-trials/points-r5/00-question-card-verified/01-original-unanswered-card.png) · [实际请求](../points-r5-live/requests/28772d21-5002-42e1-93c4-8e5c8b9ab832/intent.json) · [服务端实答](../points-r5-live/requests/28772d21-5002-42e1-93c4-8e5c8b9ab832/turn.json)

Studio 约 106.9 秒后安装 V1。单次提交按既有管线触发 3 次 DeepSeek Flash 调用，共 53,207 token。契约 18,948，独立预期 12,031，制页 22,228，三次均为第一次请求。金额未知。原先首轮的 2 次、4,379 token 单列；试用阶段无新增调用。Studio 自带的独立检查为 7/7。[答复回执](../points-r5-live/receipt.json) · [逐次用量](../points-r5-live/requests/28772d21-5002-42e1-93c4-8e5c8b9ab832/model/9f4f9953-f31e-4b2e-964e-c35795b0cad7/usage.jsonl)

| 实际操作 | 结果 | 截图 |
| --- | --- | --- |
| 窄栏从空库按键到 10 平 | 每次仅所点一方加 1，10 平仍进行中 | [10 平](../../visual/live-trials/points-r5/02-left-narrow-studio/02-ten-all.png) |
| 左方再点一次 | 11 比 10，胜负未定，两侧仍能加分 | [11 比 10](../../visual/live-trials/points-r5/02-left-narrow-studio/03-eleven-ten-continues.png) |
| 左方再点一次 | 12 比 10，左方胜并锁分 | [左方胜](../../visual/live-trials/points-r5/02-left-narrow-studio/04-left-wins-twelve-ten.png) |
| 分别点两侧锁分键并刷新 | 加分键为原生禁用，零命令请求，SQLite 哈希、对局行与命令回执数一致。刷新后原型重新读取并显示左方胜 | [锁分](../../visual/live-trials/points-r5/02-left-narrow-studio/locked-left-win-no-write.png) · [刷新](../../visual/live-trials/points-r5/02-left-narrow-studio/05-left-win-refresh.png) |
| 独立窗口点「重新开局」 | 12 比 10 回到 0 比 0，胜负清空，两侧重新可用 | [重新开局](../../visual/live-trials/points-r5/03-right-wide-chrome-window/02-restarted-zero-zero.png) |
| 右方从零连续记分 | 0 比 10 继续，0 比 11 判右方胜 | [右方胜](../../visual/live-trials/points-r5/03-right-wide-chrome-window/04-right-wins-zero-eleven.png) |
| 右方终态点击两侧并刷新 | 再次无加分命令，试用库无写入，刷新恢复 0 比 11 和右方胜 | [锁分](../../visual/live-trials/points-r5/03-right-wide-chrome-window/locked-right-win-no-write.png) · [刷新](../../visual/live-trials/points-r5/03-right-wide-chrome-window/05-right-win-refresh.png) |

窄栏共 22 条成功命令，独立窗 12 条。逐条核对按钮命令、页面随后发出的 `currentGame` 实际响应以及可见比分。两局终态共四次指针点击均命中加分按钮。浏览器拦截非试用写入，本轮实际请求中未发生此类请求。[左局逐笔记录](points-r5/02-left-narrow-studio.json) · [右局逐笔记录](points-r5/03-right-wide-chrome-window.json)

Chrome 控制台报告计分页的内联样式被 CSP 拦截，实测的比分、胜负、操作和恢复仍通过。10 平及 11 比 10 的状态均显示「进行中」，平分后的规则在下方说明。首份题卡浏览器记录的定位断言将界面的标题和正文当成整句，失败截图保留；随后分别核对标题、正文和服务端原文再提交。[首测定位失败](points-r5/00-original-question-card.json) · [复核题卡](points-r5/00-question-card-verified.json)

## 实例与交接

启动记录、端口监听和隔离数据根均核对。两次排空后通过启动器重启，用于加载两次变化的生成管线。意见箱实测实例 PID 196628，计分答复和实测实例 PID 205604。[首轮重启前](before-restart.json) · [意见箱实例](after-restart.json) · [计分答复前的差异](before-answer.json) · [计分实例](after-answer-restart.json) · [启动器日志](../../studio-launch.jsonl)

最终保留 PID 205604 监听 4385，写入、断连写入及发布任务数均为 0。收尾时工作树中的 `KernelConversation.jsx` 指纹已变化，保留完成试用的实例供复核。试用库保留两条合成意见和右方胜的 0 比 11，可在计分器中直接点「重新开局」。[结束状态](finish.json)
