# 生成审阅浏览器回归

2026-12-23 08:41（UTC+8），系统 Chrome `159.0.8154.113`。两份定向文件合计 **10/10 通过，零失败、零跳过**。

旧日志的 `not ok 44` 在关闭的「角色权限速览」里等待 `table`。`not ok 58` 在关闭的「工程详情」里查找 64 位契约哈希。新用户版审阅先展示导出内容和当前项目理解，两项仍可从各自的展开入口读到。 [原 L4 失败](../../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/command.stdout.log#L265) · [原 Studio 失败](../../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/command.stdout.log#L414) · [生产审阅](../../../../../code/agent-v1/ui/studio/kernel-export.js#L18)

| 从隔离副本 `code/` 执行 | 结果 | 验证内容 |
| --- | --- | --- |
| `node --test --test-concurrency=1 --test-reporter=tap kernel/test/export.browser.mjs` | 1/1，退出 `0`，[TAP](aisep-export-detail-z4dB1w/export.stdout.log) | 打开 V4 审阅，先确认业务摘要可见及两处默认折叠。逐项展开后核对完整权限表格可见、哈希与原归档一致。返回恢复焦点和试用记录，确认前没有导出目录。原合成确认继续验证仓库外应用、四个账号、22 项检查、备份恢复和打包验收。 [L4 子进程](aisep-export-detail-z4dB1w/export-trace/188792-1.stdout.log) |
| `node --test --test-concurrency=1 --test-reporter=tap kernel/test/studio.browser.mjs` | 9/9，退出 `0`，[TAP](aisep-export-detail-z4dB1w/studio.stdout.log) | 打开 V1 审阅，核对业务摘要、原规则分歧提示和默认折叠。用 Enter 展开工程详情，保留 64 位哈希断言。Escape 返回焦点并保留试用记录，随后走原合成确认和导出回执。 |

改动只在 [L4 Studio 回放](../../../../../code/kernel/ladder/l4/export-studio.mjs#L137) 和 [Studio 浏览器测试](../../../../../code/kernel/test/studio.browser.mjs#L144)。`git diff --check` 通过。复跑沿用原源码与归档隔离器及回环端口守卫，两份文件分别使用新的仓库外 `TEMP`、`TMP`、`TMPDIR`。4383、4385 的监听进程前后一致。两份测试使用归档回复或模拟响应，真实模型调用为零。合成点击只作为测试证据。此次未复跑全量及原日志中范围外的子测 127。 [运行入口](replay.mjs) · [退出记录、临时目录及端口观察](aisep-export-detail-z4dB1w/result.json)
