# R3 · 结构化引用与会话边界回执

## 结果与边界

用户输入与引用分开传输；服务端按项目、会话、试用身份、工作版、预览及稳定目标重新核验引用。当前规则可用于只读解释或发起业务修改；历史规则作为注明版本的背景重读，不替代现行规则、用户原话或实答。同名新规则不冒充已删除的旧编号。记录引用还核验项目、身份和记录状态；失败保留输入并允许恢复。模型建议、引用中的记录和历史事实均不作为实答或批准。

自由 HTML 的 CSS 位置尚无可验证的唯一性与存活证明，标为 `page-location-unverified`：可以讨论，但不能据此发布业务或外观修改。恢复精确局部修改需要页面提供可验证的目标唯一性、存活和版本绑定接口。

本轮在已有共享文件上做局部修改，并行差异不全属于 R3。主要入口为 `code/server/core/conversation-reference.mjs`、`kernel-trial.mjs`、`code/studio-prototype/src/conversation-reference.mjs`、`KernelWorkspace.jsx`、`KernelConversation.jsx`，以及本目录对应的 HTTP、客户端和 Chrome 定向测试。`selected-routing.test.mjs` 的模拟响应按请求行为和数据识别，不再依赖旧提示词；保留当轮真实答复与业务效果检查。

## 反例与复验

- [HTTP](http.log)：13/13。覆盖当前规则的解释和实际业务预览、原生元素业务及样式变更、历史同编号变化与删除、错误项目/身份/会话/版本/预览、记录变化或跨项目失效、重启恢复和未核实 CSS 位置。业务变更检查新契约的拒绝与成功行为。均为注入回复。
- [客户端](client.log)：7/7。覆盖同项目同身份恢复、版本和答复隔离。
- [Chrome](chrome.log)：1/1。隔离真实 HTTP 服务、4 次模拟模型调用；验证原话分离、失败保留、身份和项目切换、原生元素/记录引用；拦截单次请求模拟引用版本变化，服务拒绝且保留草稿与引用、未调用模型。关键截图：[当前引用](01-current-citation.png)、[失败保留](02-failure-preserved.png)、[元素](03-element-citation.png)、[记录](04-record-citation.png)、[版本失效](05-stale-version-preserved.png)。
- [路由与停止回归](regression.log)：52/52；[停止 Chrome](interruptChrome.log)：1/1，5 次模拟模型调用。没有跑全量。
- [身份反例](http-actor-before.log)、[重启反例](http-resume-before.log)和 [CSS 反例](http-css-before.log)保留修复前失败。修复后分别限制带引用方案的身份、对重启后的页面引用重新核验并绑定会话、拒绝将未核实 CSS 目标用于修改。

调用均为模拟；上述自动操作不是产品用户批准。R3 授权的至多一次真实混合业务与样式请求未执行，不能把此前 R1 的失败实测写成通过。R4 的设备预约验证另行计数和报告。
