# L4 导出与 L5 升级的 Windows 浏览器诊断

2026 年 12 月 23 日，本机 UTC+08:00。宿主运行 Node.js 24.15.0、SQLite 3.51.3、libuv 1.51.0、Playwright 1.65.1 和系统 Chrome 159.0.8154.113。前一批相关进程退出后才开始定向测试。每次测试使用独立的仓库外系统临时目录。

## 历史失败

| 运行 | 观察到的结果 |
| --- | --- |
| 较早的 `code-browser` | L4 在 141 毫秒内触发仓库外目录断言。启动器默认把 `TEMP`、`TMP` 和 `TMPDIR` 指到仓库内。L4 在打开 Studio 前就拒绝了该目录。 [日志](../../../../tmp/closeout-20261223/logs/code-browser.log#L141) · [目录断言](../../../../code/kernel/ladder/l4/delivery.mjs#L55) |
| `code-browser-retest-final3` | 119 项中 118 项通过，L4 通过。L5 已走完 Chrome，随后 `Packaged acceptance` 阶段的独立 `node tests/acceptance.mjs` 进程返回 `3221226505`（`0xC0000409`）。外层用例由断言报失败，套件退出 1。06:09–06:47 的 Windows Application 日志没有 1000 或 1001 事件，故障模块未知。 [失败栈](../../../../tmp/closeout-20261223/logs/code-browser-retest-final3.log#L142) · [升级阶段](../../../../code/kernel/ladder/l5/upgrade.mjs#L173) · [宿主核查](../../../../tmp/closeout-20261223/diagnosis/host-observations.json) |
| `upgrade-browser-final3` | 历史对照将 L5 全链路临时目录外置，两项通过，退出 0。 [日志](../../../../tmp/closeout-20261223/logs/upgrade-browser-final3.log) · [回执](../../../../tmp/closeout-20261223/logs/upgrade-browser-final3.json) |
| `code-browser-retest-final4` | L4 运行 37.018 秒后记为失败。外置目录遗留 `local-accept-E44XCr`，含 15 个测试 SQLite 文件，最后一个写于 06:39:25，表明已进入随包验收。日志最后更新于 06:44:12，缺少失败栈、末尾统计和 JSON 回执。仓库内测试目录还留有 L5、Chrome profile 和 Playwright artifacts。L4 的具体错误、L5 结果及整批退出状态无法从这份记录确定。 [日志](../../../../tmp/closeout-20261223/logs/code-browser-retest-final4.log#L48) · [遗留目录时间](../../../../tmp/closeout-20261223/diagnosis/host-observations.json) |

原批次通过 `npm run test:browser` 和 `--test-concurrency=1` 串行运行。重测的外置目录经 `isolate.mjs` 仅传给 L4 阶梯子进程，单独执行 `upgrade-browser` 时才由启动器对 L5 全链路外置。批次加载 `isolate.mjs` 和 `observe-csv.mjs`，随包验收由 `standalone.mjs` 使用环境白名单单独启动，白名单排除了 `NODE_OPTIONS`。批次结束后启动器才写 JSON 回执，`standalone.mjs` 的失败断言只传递随包命令名称及子进程状态。 [批次入口](../../../../code/package.json#L14) · [启动器](../../../../tmp/closeout-20261223/run-check.ps1#L31) · [L4 外置钩子](../../../../tmp/closeout-20261223/isolate.mjs#L23) · [子进程](../../../../code/kernel/ladder/standalone.mjs#L7)

## 本机定向对照

| 观察 | 结果 |
| --- | --- |
| 06:59 启动的 L4/L5 联合定向 | 原用例与断言无改动，采用系统 Chrome，测试进程的 `TEMP`、`TMP` 和 `TMPDIR` 从启动起全部外置，省去两项收尾预加载。3 项通过，0 失败，0 跳过，退出 0。L4 39.655 秒，L5 30.264 秒，另一个建档表单用例 5.774 秒。 [TAP](../../../../tmp/closeout-20261223/diagnosis/targeted-l4-l5.tap.log) · [运行回执](../../../../tmp/closeout-20261223/diagnosis/targeted-l4-l5.json) |
| 随包验收脱离 Chrome | 从 `final4` 的合成 V5 包只复制程序和验收夹具。保留原 `node tests/acceptance.mjs`、120 秒上限和环境白名单。12 个场景、53 个步骤与 22 个独立 HTTP 检查通过。耗时 11.180 秒，原始退出码 `0x00000000`，stderr 为空。acceptance、server、worker、runtime 和 storage 的 SHA-256 与当前源码一致。 [标准输出](../../../../tmp/closeout-20261223/diagnosis/packaged-v5-standalone.stdout.log) · [退出回执](../../../../tmp/closeout-20261223/diagnosis/packaged-v5-standalone.json) · [哈希](../../../../tmp/closeout-20261223/diagnosis/host-observations.json) |
| 随包服务回收探针 | 用同一个合成 HTTP 夹具在回环随机端口做两种退出。主动关闭对照记录了 `server-closed` 和退出 0。通过实际 `standalone.serve()` 执行一笔请求并返回时，父进程等到了子进程退出，事件为 `code:null, signal:SIGTERM`。夹具的 SIGTERM 处理器、关闭回调和 JS exit 处理器均未执行。 [关闭探针](../../../../tmp/closeout-20261223/diagnosis/serve-shutdown-probe.json) · [回收路径](../../../../code/kernel/ladder/standalone.mjs#L15) |

联合定向在 `code/` 执行。

```powershell
node --test --test-concurrency=1 --test-reporter=tap kernel/test/export.browser.mjs kernel/test/upgrade.browser.mjs
```

可确认的环境问题是旧启动器会触发 L4 的仓库外目录断言。可确认的回收行为是本机 `serve()` 强制结束随包 HTTP 子进程，跳过其正常关闭处理。正式随包验收则在另一个 Node 进程按场景在随机端口启动 HTTP，并依次等待 `app.close()` 关闭 HTTP 和 SQLite worker。历史异常落在这个进程内，现有证据无法连接两条路径。本轮保留历史失败，未复现 `0xC0000409`，尚无可定位到产品源码的稳定复现。 [随包验收](../../../../code/kernel/export/acceptance.mjs#L14) · [应用关闭](../../../../code/kernel/export/server.mjs#L82) · [worker 关闭](../../../../code/kernel/export/worker.mjs#L44)

## 末轮建议

1. 前一批结束后，使用系统 Chrome 和新的系统临时目录串行启动。测试进程和 L4/L5 后代从启动起都使用仓库外的 `TEMP`、`TMP`、`TMPDIR`。若沿用旧批次的 `.env` 防护预加载，注意它的 `AISEP_CLOSEOUT_CASE_TEMP` 路径约束与系统临时变量各自独立。 [预加载约束](../../../../tmp/closeout-20261223/isolate.mjs#L6)
2. 保存实时 TAP、运行回执、失败阶段和内层进程的原始 `status`、`signal`、启动错误及随包验收 stdout/stderr。异常时保留该批隔离目录，把红项计入本轮。若 `0xC0000409` 再出现，用场景编号、HTTP 与 worker 关闭边界缩小范围，再根据进程级证据判断是否需要修回收逻辑。

本轮只执行定向诊断。定向测试前后及结束核查时，4383 和 4385 的监听 PID 分别为 211868 和 205604。三个新测试临时目录均已回收，结束时未找到引用这些目录的 Node 或 Chrome 进程。产物仅写入指定记录目录，现有服务、浏览器、用户数据、`.env`、产品与测试源码均未改动，未提交。只读 `Get-Command` 找到 `C:\Users\MoreYoung\AppData\Local\agy\bin\agy.exe`，未解析到 `antigravity`、`ag` 和 `antigravity-cli`，未启动 CLI。 [前后状态](../../../../tmp/closeout-20261223/diagnosis/targeted-l4-l5.json) · [结束状态与 CLI](../../../../tmp/closeout-20261223/diagnosis/host-observations.json)
