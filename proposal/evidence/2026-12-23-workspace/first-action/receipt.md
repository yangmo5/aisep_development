# 首笔真实操作观测回执

日期为 2026-12-23。使用 Node.js 24.15.0 与系统 Chrome 159.0.8154.113，离线运行 Studio 首轮制页调用的 `generateUi` 和 `validateUi({ checkCreate: true })`。两份 HTML 与契约的摘要见前后重放记录。模型调用为 0。 [原反例过程](../visual/second/process.md)

## 反例重放

| 页面 | 修改前 | 修改后 |
| --- | --- | --- |
| 练琴 `recovery/practice-fence` | `addPiece` 被标为 `actionable` | 两次检查后报 `UI_ENTRY_NATIVE_SUBMIT` |
| 计分 `runs/score` | `scoreLeftStart` 和 `scoreRightStart` 均被标为 `actionable` | 两次检查后报 `UI_ENTRY_UNBOUND` |

练琴页填入有效值后，点击到达 `addPiece` 按钮。Chrome 的安全日志记录了沙箱对原生表单提交的阻止，页面注册的 `submit` 处理没有收到事件。计分页两个首分按钮均收到真实点击，点击前后均未观察到可接手的页面监听、命令请求或界面变化。

两份原稿各进入现有的一次纠正。重复返回原稿时，`generateUi` 以 `UI_INVALID` 结束，临时目录无 `ui/index.html`。另用同一契约和两份合成修订作为第二次回复，练琴用按钮点击保留表单校验，计分给按钮注册点击。两份修订均通过，命令请求仅到隔离路由。 [修改前](before.json) · [同稿复验](after.json) · [修订回放](repaired.json)

确认步骤的委托点击返回 `observed / screen-changed`。延迟提交同时出现沙箱告警时，已有点击处理，保留 `observed / activation-unproven`。异步委托提交的请求到达隔离路由并被中止，返回 `actionable`。直接设置 `onclick` 的无输入按钮也通过。

未分类的自定义控件返回 `observed / unsupported-activation`。 [定向 Chrome 日志](ui-first-action.browser.log)

## 运行结果

- `code/kernel/test/ui-first-action.browser.mjs` 通过 7/7
- 现有 `code/kernel/test/ui-entry.browser.mjs` 通过 40/40
- `code/kernel/test/domain-guard.test.mjs` 通过 5/5
- `node --check code/kernel/ui-check.mjs` 通过
- `git diff --check -- code/kernel/ui-check.mjs` 通过

前测四项未通过，原检查仅验证控件可点击。中间试做把已有表单内的 `type=button` 也纳入新诊断，导致原有通过用例变成观察结果，已收回到本次两种原生入口。旧断言照原样运行。 [前测日志](tests-before.log) · [现有回归日志](ui-entry.browser.log)

## 隔离边界

回放使用已有隔离 Chromium 上下文、每次独立的来源和内存 Kernel。页面读合成空库，预期命令的浏览器请求在路由内中止。`actionable` 在这条路径上证明请求到达隔离路由，业务执行和写后读回仍由独立验收覆盖。原有能力核验和空库业务证明继续执行。HTTP 拦截、沙箱、禁止下载和禁用 Service Worker 继续生效，回放的 WebSocket 在隔离上下文内关闭。

新增纠正需要明确的命令绑定、有效输入、真实点击及隔离空库的业务证明。点击后的短观察窗口检查界面变化、浏览器对话框、查询、监听和命令请求。`UI_ENTRY_UNBOUND` 仅用于无输入原生按钮，且同一身份的全部可能首笔入口都得到相同结论。

`UI_ENTRY_NATIVE_SUBMIT` 还需要提交监听、Chrome 沙箱阻止记录、没有送达 `submit` 的观测，以及未见其他操作监听或替代控件。确认、异步、委托、遮挡和浏览器证据不全时，保留观察结果。普通有输入的 `type=button` 和已核实的旧式绑定沿用原可点击性检查。观察限于空库首屏和当次点击，分步、键盘完成和写后业务结果需要独立验收。

## 文件

- 页面检查改动在 [ui-check.mjs](../../../../code/kernel/ui-check.mjs)
- 定向浏览器测试在 [ui-first-action.browser.mjs](../../../../code/kernel/test/ui-first-action.browser.mjs)
- 入口重放脚本在 [replay.mjs](replay.mjs)
`ui-check.mjs` 以开工时工作树为基线核对，差异集中于创建检查和独立辅助函数。`checkTargetSwitch` 的现有导入和调用均在原位置。
