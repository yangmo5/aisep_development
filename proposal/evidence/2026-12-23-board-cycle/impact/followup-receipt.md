# 留言板「理解与规则」首屏复核

2026 年 12 月 23 日 · 已核对开发协作配置为 GPT-6.2 Sol Max。内置浏览器核对 V2 修改前后的首屏，独立 Chrome 保存实图。验收复用交接清单中的静止副本。采用副本和 L2 阻断副本分别有 47、75 个项目文件，源目录与副本的逐文件哈希均与清单相符。产品模型调用、项目写请求及外部请求均为零。 [交接清单](../../../../tmp/board-cycle-live/handoff.json) · [读回及哈希](followup-readback.json)

| 画面 | 实际结果 | 证据 |
| --- | --- | --- |
| 01 · V2，1280 × 800 | `user` 显示名称从「任何人」改为「班级成员」。`listMessages` 前后均由 `user` 执行，`where` 都是 `true`。首屏同时看到「仍可读取全部留言」「准入未证实」和新增的「删除自己的留言」。按 Enter 展开改名行，从读取规则的链接进入 DSL，定位 `queries/0`。右栏 651 px，表实际 617 px，两行首屏完整可见。 | [中文实拍](followup-01-v2-1280.png) |
| 02 · V1，1280 × 800 | 历史只读。实际问了发布与可见范围、能否修改或删除两题。两题原样提交同一文本，首屏保留两题，在第二题标「同第 1 题实答」。编辑和删除没有单独的业务答复。 | [V1 实拍](followup-02-v1-1280.png) |
| 03 · V2，1440 × 900 | 切到 English 后显示 `All records still readable`、`Admission unverified`。角色前后名称沿用项目原始标签。表实际 672 px，两个变化均完整显示。 | [英文实拍](followup-03-v2-english-1440.png) |
| 04 · L2 阻断，1440 × 900 | 静止快照返回 `UNVERIFIED_CHANGE`，工作版 V2，预览为空。首屏显示本轮要求未落实及原样回答。失败轮次没有影响表。 | [失败实拍](followup-04-l2-blocked-1440.png) |
| 05 · K6，1280 × 800 | `teacherPostsPending` 的既有留言初始 `approved=false`。只显示「老师已有的留言（未通过）」在该场景中学生查不到，标「场景预期／未测」。既有记录缺少可显示的初始状态时用「场景中的既有记录」。 | [K6 实拍](followup-05-k6-pending-only-1280.png) · [原始合同](../../2026-12-21-K6/live-2/raw/08.txt) |
| 06 · K9 归档，1440 × 900 | 独立场景第 1 步中 `stu-a` 实测创建 #1，规则置为待审核。第 2 步同人查询该记录，预期 1 条，实测 0 条。归档回放同时提供原始计划、观测和分歧，首屏显示作者本人读不到刚创建的待审留言。普通 Studio 响应仅提供核验摘要，页面保留同一处通用分歧与记录数。 | [K9 实拍](followup-06-k9-archive-1440.png) · [计划](../../2026-12-21-K9/counterexample/expectations.json) · [观测](../../2026-12-21-K9/counterexample/observations-1.json) · [分歧](../../2026-12-21-K9/counterexample/comparison-1.json) |

V2 中栏仍显示当时的生成答复，答复声称「只有班级成员能进入」。上面的合同对照仅能证明已有角色的读取规则，因此开发者首屏明确标出准入证据缺口。原始局部页面检查和独立用例总数保持各自含义。

## 定向测试与分工

`node --test --test-concurrency=1 --test-reporter=spec code/studio-prototype/tests/kernel-impact.test.mjs code/studio-prototype/tests/kernel-inspector.test.mjs` 通过 65/65，跳过 0。`git diff --check` 通过。两档浏览器无横向溢出或页面异常。

变更限于 Inspector、影响表及对应的定向测试。Inspector 接收 Workspace 提供的 `trialReadback`，只在请求定位成功且所选轮次为当前试用请求时，在影响表后显示。Workspace 在实际读回存在且可关联时提供节点，集成测试由 Plato 负责。
