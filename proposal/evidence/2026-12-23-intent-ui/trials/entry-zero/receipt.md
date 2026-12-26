# 零输入首笔可用性复测

2026 年 12 月 23 日，本机 UTC+08:00。使用系统 Chrome、归档契约与生成 HTML 对照，真实模型调用 0 次。每次鼠标操作在独立浏览器上下文和全新内存内核进行，HTTP 仅绑定回环随机端口。另开一个空内核用同一操作者和同一组输入独立验证写入。 [归档原页](../../studio/points-r5-live/requests/28772d21-5002-42e1-93c4-8e5c8b9ab832/generation/ui/index.html) · [探针](probe.mjs)

## 真实操作和首败

| 页面及身份 | Chrome 操作、回读和检查结果 |
| --- | --- |
| 归档原页，`scorer-1`、`scorer-2` | 各从空库开始，左、右首分都能点。页面发出各自唯一的 `scoreLeftStart {}` 或 `scoreRightStart {}`，真实回读分别是 1–0 和 0–1。原页的“重新开局”从空库禁用。 |
| 只在归档副本上让两侧首分持续禁用，同两名操作者 | 两名操作者均见到两侧按钮。实点分别超时，发出 0 次提交，空库没有变化。另一个空内核用同身份和 `{}` 执行成功。原检查把两项都记为 `unsupported-input`，首笔错误断言因缺少拒绝而失败。 |
| 只在归档副本禁用左侧，`scorer-1` | 右侧实点后回读 0–1，左侧禁用只作观察。 |
| 归档原页，无记分角色的访客 | 左侧按钮不可点，0 次页面提交，独立内核据同一身份返回 `ROLE`。 |
| 私人练琴归档原页，`user-1` | 在独立空库通过原表单添加一首 15 分钟的练习曲，页面和独立内核回读均为一条未完成记录。既有检查仍确认 `addPiece` 可操作。 [Chrome 实点](practice.json) |

[改动前的六次 Chrome 回放](before.json) · [缺失诊断的红灯](red.tap.log) · [归档原页截图](archive-empty.png) · [两侧禁用副本截图](both-disabled-empty.png)

## 纠正门槛

零输入动作复用真实角色、空库、页面本身发出的空查询和已稳定的命令绑定。独立内核需要用 `{}` 实际成功插入，再原样重放该页面的同一授权查询，读回新行及偏离声明默认值的业务字段。本次还要求该字段属于同一身份对新行有权继续执行的更新。补测发现，合法清空空队列可以写出一条值为 1 的回执，而队列在前后都为空。仅凭非默认值会误发 `UI_ENTRY_DISABLED`，收紧后该反例保留观察。只写默认值的重置、能力未就绪、内核拒绝和绑定不明也只作观察。无后续更新证据的一次性写入留待业务实测。 [清空回执红灯](red-clear-receipt.tap.log)

只有同一身份没有可证实的其他首笔路径，且相关可见原生按钮在就绪后持续禁用时，才发出已有的 `UI_ENTRY_DISABLED`。存在其他表单、启用的入口、选择或展开控件时，保留观察。补测的脚本绑定卡片和被遮挡按钮曾分别误触发纠正，加入 Chrome 点击目标观察和按钮中央命中核对后，两项均只作观察。生产探针不执行页面命令、不代填零输入操作、不更改页面，也不增加生成阶段或纠正次数。 [空库检查](../../../../../code/kernel/ui-check.mjs) · [原有首笔约定](../entry/README.md) · [补测红灯](red-alternative-visibility.tap.log)

既有文本与整数首笔检查继续核对已绑定表单是否能提交，原有门槛和断言均保留。新测试同时覆盖明确守卫拒绝、默认值重置、清空回执、异步启用、授权角色隔离以及离线单次纠正。两侧都卡住的副本只触发一次离线修订，右侧可用的副本直接保留。 [入口测试](../../../../../code/kernel/test/ui-entry.browser.mjs) · [加入清空回执前的零输入定向 18/18](zero-focused-final.tap.log)

## 测试记录

在 `code/` 用 Node 串行执行指定文件，Playwright 使用本机 Chrome。六次独立 HTTP 实点与检查器输出另存 JSON。

```powershell
node --test --test-concurrency=1 --test-reporter=tap kernel/test/ui-entry.browser.mjs kernel/test/studio-entry.browser.mjs kernel/test/ui.browser.mjs kernel/test/ui-display.browser.mjs kernel/test/ui-record-probe.browser.mjs kernel/test/upgrade.browser.mjs
```

清空回执补测前，六个文件共 71 项通过，0 失败、0 跳过，Node 退出 0。最终回放中的六个 HTTP 端口均为随机回环端口，外部临时目录已回收。4383 的 PID 保持 211868，4385 的监听 PID 在记录窗口内由 214220 变为 144996。测试只使用本地临时数据、隔离浏览器和随机端口，未操作这两个服务。 [串行回归](regression-final.tap.log) · [Chrome 回放](final.json) · [运行与端口记录](run-final.json)

清空回执门槛加入后，`ui-entry.browser.mjs` 和 `studio-entry.browser.mjs` 串行共 43 项通过，0 失败、0 跳过，Node 退出 0。练琴归档的独立 Chrome 实点和检查器回放也退出 0。 [末轮入口与 Studio 测试](entry-final.tap.log) · [练琴回放输出](probe-practice.log)
