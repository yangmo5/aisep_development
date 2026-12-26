# 原 V1 业务补测

2026 年 12 月 23 日 08:32（UTC+8）。三案在[本地公开接口轮](api-R0tBiO/summary.json)和[归档原页 Chrome 轮](chrome-Vv8nJI/summary.json)均通过，各有 14 笔成功、5 笔预期拒绝。Chrome 轮的 14 笔由页面操作触发，逐笔比对响应、页面随后发出的查询与独立读回。两轮的每笔拒绝都核对相关身份的公开查询及 SQLite 文件哈希，前后相同。

| 任务 | 归档原页实测 | 公开接口拒绝及读回 |
| --- | --- | --- |
| 报销 | 甲提交 200 元自动通过、201 元待点头。负责人审批后，甲刷新见 201 元通过。乙只见自己的 241 元，仍待审。[待审](chrome-Vv8nJI/expense-pending-201-and-control.png) · [本人审批后](chrome-Vv8nJI/expense-owner-approved-201.png) | 甲自审、负责人提交均为 `403 ROLE`。甲、乙和负责人的查询与 SQLite 均不变。[接口记录](api-R0tBiO/expense.json) · [Chrome 记录](chrome-Vv8nJI/expense.json) |
| 工具柜 | 管理员登记 A-01、A-02。甲借 A-01、乙借 A-02。甲归还后，A-01 空闲，A-02 仍借出且仍在乙的借用列表内。[归还后原页](chrome-Vv8nJI/tools-owner-returned-other-still-borrowed.png) | 乙有权归还自己的 A-02，代还 A-01 收到 `403 GUARD`，两件及两人的借用记录均不变。[接口记录](api-R0tBiO/tools.json) · [Chrome 记录](chrome-Vv8nJI/tools.json) |
| 分批发货 | 首单 17 件依次发 5、4，欠数为 12、8。输入 9 件时页面禁用提交，点按无请求。补发 8 件后刷新，首单已发 17、欠 0，标「已发完」且按钮禁用。对照单已发 0、仍欠 13，可继续登记。[余 8](chrome-Vv8nJI/shipment-remaining-8.png) · [界面拦截](chrome-Vv8nJI/shipment-overship-blocked.png) · [刷新后完结](chrome-Vv8nJI/shipment-completed-and-control-after-reload.png) | 剩 8 件时发 9、发完后再发 1，均为 `403 GUARD`。两个订单的公开读回与 SQLite 均不变。[接口记录](api-R0tBiO/shipment.json) · [Chrome 记录](chrome-Vv8nJI/shipment.json) |

## 环境与边界

- 契约的 V1 安装快照与生成末稿一致，页面直接取最终归档 HTML。脚本记录归档前后 SHA-256。运行使用当前工作区的公开内核实现。原工作版、原试用回执及[首测表](../first-pass.md)保持原样。
- 每案每轮从空 SQLite 开始。用内核自带的本地 HTTP 宿主、标准页面沙箱和与 Studio 一致的合成试用角色。Chrome 为本机 159，视口 1280×800。六个宿主使用独立临时端口。运行结束后关闭宿主并清理临时库。4383、4385 未接触，真实模型调用为 0。[复跑脚本](run.mjs)
- 报销和工具柜的拒绝由对应试用身份走公开命令。其浏览器拒绝文案未测试。对照单保留在 13 件，已验它仍可登记，未对它发货。这批是原 V1 的隔离补测，原 Studio 三栏首测仍见[首测记录](../first-pass.md)。
