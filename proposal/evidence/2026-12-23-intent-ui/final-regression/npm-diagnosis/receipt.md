# 2026-12-23 · 两项 npm 回归的隔离复查

两项原测试在 `E:\ad-511x8m\ws\code` 通过，各自 1/1、无跳过。完整重跑采用同样的路径形态，在 `E:\` 顶层建立新的随机短目录，直接从其 `ws\code` 启动，`TEMP`、`TMP`、`TMPDIR` 与空白用户目录同样留在该短根内，沿用已有的本地回环隔离。这里只做定向验证。 [Studio TAP](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986858389/studio-short-root.stdout.log) · [脚手架 TAP](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986858389/scaffold-short-root.stdout.log)

## 对照结果

| 副本路径 | 2798 · Studio 实例复用 | 1527 · 脚手架端到端 |
| --- | --- | --- |
| 系统临时目录深层路径，`MOREYO~1` 别名 | 失败，实例标识不同。 [TAP](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986659477/studio-short.stdout.log) | 失败，第二次生成自检 9/9，最终报作者调用上限。 [TAP](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986659477/scaffold-short.stdout.log) |
| 同一个物理副本，规范长路径 `MoreYoung` | 通过。 [TAP](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986659477/studio-long.stdout.log) | 失败。第一轮作者结束后，独立工程验收返回 `APPLICATION_SUITE_FAILED`，内层为 `APPLICATION_MANAGEMENT_FAILED`。 [TAP](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986780413/scaffold-long.stdout.log) · [自检与独立验收回执](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986780413/scaffold-long.trace.jsonl) |
| 同卷仓库外规范短根 `E:\ad-511x8m\ws\code` | 通过。 [退出记录](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986858389/studio-short-root.json) | 通过。第一轮独立验收成功，原测试同时核对 5 次 mock 调用、发布和应用证书。 [退出记录](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986858389/scaffold-short-root.json) · [独立验收回执](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986858389/scaffold-short-root.trace.jsonl) |
| 同卷仓库外规范深根，保留短临时目录 | 未安排，路径加深对照只验证脚手架。 | 失败。`manage.mjs migrate` 的 `--data-dir` 长 265 字符，子进程退出 1，标准错误为 `manage.mjs: unable to open database file`。 [TAP](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797987093180/scaffold-depth-control.stdout.log) · [管理子进程原始记录](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797987093180/scaffold-depth-control.trace.jsonl#L9) |

**2798** 两条启动链指向同一物理 `studio.mjs`，Unicode 数据目录和配置摘要一致。直接 Node 入口保留 8.3 拼法，PowerShell 用 `$PSScriptRoot` 传规范路径。`readStudioConfig` 把 `path.resolve(root)` 的路径文本纳入实例标识，两条路径由此产生不同哈希。 [同路径核对](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986659477/studio-identity.json) · [实例标识计算](../../../../../code/studio-config.mjs#L48)

**1527** mock 首次生成的远程 CSS 和越界导入按原断言被拒绝，修正后的自检按原样通过 9 项。长路径下，首次真正失败的是工程验收的应用管理子进程，随后作者被要求重修，原 mock 在该阶段只继续发 `finish`，第二轮触发上限。短根首轮就通过独立验收。该复查保留原 mock、断言和调用上限。 [原测试](../../../../../code/agent-v1/tests/scaffold-model-author.test.mjs#L336) · [独立检查触发重试](../../../../../code/agent-v1/server/harness/deepseek-executor.mjs#L385)

同卷对照将新副本加深 59 字符，系统临时目录仍在短根。迁移子进程的原始错误与独立验收的失败码一致，`APPLICATION_MANAGEMENT_FAILED` 来自管理子进程的非零退出。验证了两种目录布局的结果，精确长度阈值尚未测量。 [深根布局](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797987093180/setup.json) · [管理进程退出检查](../../../../../code/agent-v1/server/core/generated-application-process.mjs#L436)

## 复跑与范围

从 `E:\AISEP_New` 用 Node 执行，脚本复制源码、依赖和允许的测试夹具，在仓库外创建新副本，测试只用新建合成项目。私有配置、既有数据库和服务端口 4383、4385 被隔离在外。沿用 Arendt 的复制和隔离策略，使用本任务自己的脚本副本。

```powershell
node tmp/closeout-20261223/test-diagnosis/run.mjs --short-root
node tmp/closeout-20261223/test-diagnosis/run.mjs
node tmp/closeout-20261223/test-diagnosis/run.mjs --scaffold-receipt
node tmp/closeout-20261223/test-diagnosis/run.mjs --same-volume-depth
```

原始全量结果为 3,002 通过、2 失败、3 跳过。定向副本与原批快照仅三处源码不同，均在 Kernel 导出、Studio 浏览器测试或前端 CSS，本任务两项测试及其相关生产文件哈希一致。 [原全量 TAP](../../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/20-code-test/command.stdout.log#L18108) · [原全量启动记录](../../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/20-code-test/result.json) · [副本摘要](../../../../../tmp/closeout-20261223/test-diagnosis/attempt-1797986858389/setup.json) · [复跑脚本](../../../../../tmp/closeout-20261223/test-diagnosis/run.mjs)
