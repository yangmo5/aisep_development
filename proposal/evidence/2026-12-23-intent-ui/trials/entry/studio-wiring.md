# Studio 首笔入口真实接线回执

## 结论

首笔入口检查已经进入 Studio 的实际 Kernel 新项目生成路径。隔离 HTTP 回放从 `startServer` 创建新项目开始，确认首轮生成经过 `kernel-trial.mjs` 的默认 `inspectPage`，再进入 `generateUi` 的检查回调。lab 原件在真实浏览器检查中产生 `UI_ENTRY_DISABLED`，生成流程把它作为已有 UI 单次纠正机制的诊断输入，修订页通过后安装。契约、角色和规则没有被修订页改写。

回放使用隔离临时目录、离线模型响应、Playwright Chrome 和隔离项目。没有调用模型，没有连接 4385，没有修改真实项目或服务状态。

## 真实接线链路

`kernel-trial.mjs` 的默认 `inspectPage` 先记录 `inspectView` 阶段。没有当前工作版时，它调用 `validateUi` 并补入 `checkCreate:true`。已有当前工作版时，它沿用原来的检查选项。调用方显式提供检查器时，仍按调用方提供的检查器执行。

`generateUi` 的 `check(html)` 调用传入的 `inspect`，保存检查结果后再返回已验证页面。Studio 的生成调用把 `inspectPage` 传入 `generateUi`。本次测试通过 HTTP 入口走到了这一调用链，没有直接调用内部函数替代入口。

首轮 HTTP 调用先完成 product-draft 和 product-review。显式确认后，离线响应记录到 contract、expectation、ui、ui。首稿是归档的 lab 原件，第一次检查返回 `UI_ENTRY_DISABLED`。第二次 UI 响应使用明确标注为测试夹具的有效页面。断言确认只有一次纠正，修订前后的 contract 完全相同，最终工作版为第 1 版并标记为已对齐。

成功回放约耗时 5.5 秒，包含首稿检查和一次修订。一次 UI 检查只启动一个 Chrome。失败回放覆盖 `UI_INVALID` 和 `VIEW_INTERRUPTED`。请求返回 409 后保留恢复输入和错误点，隔离重启后显式续画只发起 UI 检查，不重做 contract、expectation 或原话处理。

安装后的页面用真实浏览器填写“仪器名称”、点击“登记仪器”，页面返回 command 成功和随后 query 回读。重复确认、读取工作台、打开 iframe 以及这次试用点击没有启动生成或首笔检查。已安装项目的排版反馈只执行普通 UI 检查，首笔检查没有打开。

## 定向测试

```text
cd code
node --test --test-concurrency=1 --test-reporter=spec kernel/test/ui-entry.browser.mjs kernel/test/studio-entry.browser.mjs
```

结果为 24/24 通过，0 失败，0 跳过，总耗时约 87 秒。覆盖内容包括

- lab 原件在真实 registrar-1 身份、独立空库、有效文本输入和真实字段绑定下被识别为首笔入口禁用
- practice、shipment、expense 的离线归档页首笔入口可执行
- 同名字段、重复表单、备用控件、另一提交入口、无效身份、内核拒绝、原生约束和动态控件变化保留为观察
- UI_INVALID 和模型传输中断后的显式续画
- 新项目 HTTP 入口、一次有效纠正、契约不变、安装后真实点击和已安装项目不重复检查

已有检查器回归回执记录 87/87 通过，动态控件独立回执记录 1/1 通过。本次收口没有重跑这两份回归，也没有运行 `npm test`、`npm run test:kernel` 或 `npm run test:browser`。

## 未覆盖项目

本次 Studio HTTP 首次生成回放只使用 lab 原件。tools、frame、advice、fridge 没有走新的 Studio HTTP 首次生成链路。practice、shipment、expense 仅在离线归档页上验证了入口检查逻辑，4385 的真实业务试用另有回执。4385 五个真实试用项目没有被重新生成，也没有因为本次检查而写入业务数据。lab 的真实登记按钮禁用现场仍然保留，预约相交拒绝、首尾相接可订和不同仪器对照没有取得真实预约结果。

## 改动文件

- [kernel-trial.mjs](../../../../../code/agent-v1/server/core/kernel-trial.mjs)
- [ui-check.mjs](../../../../../code/kernel/ui-check.mjs)
- [ui-entry.browser.mjs](../../../../../code/kernel/test/ui-entry.browser.mjs)
- [studio-entry.browser.mjs](../../../../../code/kernel/test/studio-entry.browser.mjs)
- [studio-entry-lab.html](../../../../../code/kernel/test/fixtures/studio-entry-lab.html)
- 本目录的 `README.md` 和本回执

本次没有改 `pipeline.mjs`。工作区中其他未提交改动保持原状。
