结论：index.mjs:1085,4458 对 adopt 有 409 锁，不提前写原版；前端单靠 previewSource 做门禁，有 4 确定问题与 2 推测。

【确定问题】
1. lifecycle 回包清 previewSource（卡住/错标/误解锁/非预期调用）：project-session.js:234 置 null 且活跃 run 不重建。反例：在途 lifecycle 晚于 run_started 返回且停在发布前，未迭代 studio.js:889 禁 iterate；已开副本 studio.js:898 解锁采用（点击 409）改常规提示，conversation.js:1306 放行完整分析，openReview 放行，右上角失构建标。
2. development 态直发绕过 previewOnly（非预期调用）：studio.js:660 放开就绪，conversation.js:1306 只拦 requirements。反例：刷新未迭代发“老师直发”进 sendEngineering（运行中 409；run_finished 后 lifecycle 未回包时发，触发非预期工程调用）。
3. run 结束 lifecycle 失败卡住：project-session.js:263 不清 previewSource。反例：聊天已显“V2 · 应用已生成…”，lifecycle 失败则副本永久显“正在生成 V2”且禁采用。
4. 验证/部署与 visual 错标：studio.js:898 漏判验证/部署（后端 409）；workspace-preview.js:126 切态覆写提示，visual 失败且 V2 结束文案变“尚未采用…”但采用仍禁。

【推测】
1. index.mjs:4458 只放行 linked-display 预览，另 3 路由 409；若 studio.js:608 的 8 类或右侧入口命中，必 409 或丢草稿。
2. studio.js:897 传 analyze：回退绕过 submit 会非预期调模型；被 previewOnly 拦且已清输入则丢草稿。
