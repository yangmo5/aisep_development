# 第一批真实右栏试用 · 2026 年 12 月 23 日

**画框两笔计算通过。意见箱部分通过，两名主持人均能读同一批意见，组员页“不记录提交人”的承诺与实际留存冲突。计分器停在生成失败。**

## 计划核对

按[生成前冻结的任务](../studio-tasks.md)和[离线计划](offline-plan.md)，独立核对画框两组手算、意见箱两人提交与跨身份读取、计分器的加分及清零。计分器生成失败后只保留归档。计划项目不计为实测。

## 已实际执行

| 项目 | 结果 | 快速查证 |
|---|---|---|
| [画框](frame/acceptance.md) | 两笔命令成功。页面真实回读 384 厘米和 500 厘米。空框数只出现前端提示，无写请求。两位师傅重载后均读到编号 2 | [两笔手算及输入](frame/two-calculations.png) · [拒绝后重载](frame/empty-and-reload.png) · [请求序列](frame/identities-1797964293002/browser.json) |
| [意见箱](advice/acceptance.md) | 两人各提交成功一次，另有一次空正文命令被拒。两位主持人均能读取同一条及后续两条，刷新结果相同。每行仅 `_id`、`body`。两位组员均无读入口 | [两人反馈](advice/two-members.png) · [两位主持人](advice/two-hosts.png) · [切回组员](advice/return-to-member.png) · [请求序列](advice/identities-1797964293000/browser.json) |
| [计分器生成回执](../studio/points/receipt.json) | `p_20261222_a96899` 的回答轮失败，HTTP 409、`UI_INVALID`。未进入右栏试用，未重提或重新生成 | 只引用原始失败现场，无计分、清零或锁分实测 |

**意见箱的两项关键限制**

1. [题卡](../studio/advice/requests/8e09ee39-7bef-4e35-9b5b-a66dbfee6efb/turn.json)问的是换任后历史意见归属。[模拟回答](../studio/advice/requests/9b9670a6-7c60-4893-a2b8-edd312d482b6/intent.json)要求“暂不考虑换主持人，只有当前主持人能读所有意见”。系统按 `host` 角色放行。周宁和苏晴两个不同试用身份同时具备同一批记录的读取资格。若要求唯一现任个人，当前没有落实。未做换任操作。
2. 主持人没有收到系统附带的作者字段。首条带“甲”字来自脚本输入。[组员页](advice/identities-1797964293000/05-member-2-ready.png)写“意见不记录提交人”，[试用库只读比对](advice/storage-after-1797964324832.json)确认 1、2 号的 `_createdBy` 分别匹配 `member-1`、`member-2`。这一提示误导了提交人。

## 证据范围

- [服务进程](listener-4385-197020.json)与[启动记录](../studio-process.json)和两个项目创建轮次中的实例信息一致。真实浏览器仅连接 `127.0.0.1:4385`，Node PID 197020。8 份独立浏览器记录含 41 张右栏原图，4 次脚本中断保留。对照图按原尺寸上下排列，裁掉底部留白。隔离 Chrome 1440×900，未运行其他端口或其他项目的业务试用。
- [浏览器辅助模块](../trial-browser.mjs)对项目和方法设限。各轮共 5 次试用 `command`，包括 2 次计算、2 次有效意见和 1 次空正文拒绝。复验只新增陈晨的 1 次提交，[写入意图](advice/member-2-once.json)只防止误重跑，成功以[响应及后续读取](advice/identities-1797964293000/browser.json)为证。没有模型请求、真实采用、发布、生成或真人确认。
- [内存样本复核](advice/contract-only-1797964376741.json)独立于浏览器和[试用库只读核对](advice/storage-after-1797964324832.json)。仅在内存样本中测过组员读取的 `ROLE` 拒绝。真实右栏的组员页面没有发读取请求。
- [画框首次](frame/live-1797963054784/acceptance.md) · [画框第二次](frame/live-1797963291206/acceptance.md) · [意见箱首次](advice/live-1797963068126/acceptance.md) · [意见箱第二次](advice/live-1797963295606/acceptance.md)。四次中断的原稿分存为 `acceptance.original.md`，现行报告分别列计划和实测。原始 `browser.json` 和原图均保留。旧脚本仅作历史取证，直接重跑会重复写入。
