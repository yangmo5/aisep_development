# P8 用户连续操作与最小复跑回执

记录时间：2026-12-30 08:11（本机 UTC+08）。本轮没有调用真实模型、外部 Harness 或部署服务，没有读取或输出 `.env`，没有修改 Q/H/U 范围、4861 展示版、4865 候选版或原始项目。

## 结果和入口

- 已建立只含采购 V1 合成副本的隔离 Studio，监听 `127.0.0.1:4872`：[采购 V1 P8 隔离入口](http://127.0.0.1:4872/?project=p_20261229_77bed7)。该端口是本轮演练端口，不是待负责人选择的最终统一端口。
- 最小入口：[run.mjs](../../../../tmp/goal-20261230/p8-delivery/run.mjs)。首次准备、启动、浏览器验收、停止分别执行：

  ```powershell
  node tmp/goal-20261230/p8-delivery/run.mjs snapshot
  node tmp/goal-20261230/p8-delivery/run.mjs start
  node tmp/goal-20261230/p8-delivery/run.mjs browser
  node tmp/goal-20261230/p8-delivery/run.mjs stop
  ```

  `snapshot` 只允许创建新目录，发现已有快照会拒绝覆盖。运行时数据来自 [P7 合成采购档案](../../../../tmp/goal-20261230/showcase-refresh-next/rehearsal-data/projects/p_20261229_77bed7)，分别复制到独立的 `data` 与 `rehearsal-data`；当前工作区代码在创建时做源文件快照，`.env` 被排除，依赖只复用本机已安装包的 junction。来源、哈希和只读结果见 [snapshot-manifest.json](snapshot-manifest.json) 与 [readonly-check.json](readonly-check.json)。

## 连续操作实测

在 Chrome 隔离上下文、1440×900 下走了同一条用户路径：

1. 从原型默认页进入“采购单管理”，按真实 `data-aisep-entity=purchaseOrder`、`data-aisep-id=2` 点击采购单 #2。
2. 详情显示真实关联物料 `#1 · 合成物料甲 · 20`，状态原文为“已批准入库”（用户所说的入账状态在该版本使用这个业务标签）。截图：[采购单 #2 详情](p8-procurement-order2-1440.png)。
3. 切到开发者“规格”“执行”“交付”，三个视图都等待异步面板完成后截图：[规格](p8-developer-规格-1440.png)、[执行](p8-developer-执行-1440.png)、[交付](p8-developer-交付-1440.png)。
4. 返回用户原型，采购单详情仍保持打开；身份前后均为 `buyer-1`。为验证草稿保留，在浏览器本地输入了未提交的 `P8连续实测草稿（不提交）`，没有发送对话；往返后内容保持，未产生 Kernel command。

完整机器记录：[browser-continuity.json](browser-continuity.json)。结果为 `ok:true`、模型对话 POST `0`、Kernel command `0`、外部请求 `0`。模拟浏览器草稿不属于用户业务数据，也未写入项目文件。

## 失败定位和处理

- 首次回放失败是验收脚本选择器过宽：它在默认“物料库存”页把可见数字 `2` 当成采购单目标，随后等待不存在的引用浮层。失败截图为 [p8-procurement-failure-1440.png](p8-procurement-failure-1440.png)，真实结构记录在 [ui-inspect.json](ui-inspect.json)。修复仅改 P8 回放脚本，显式进入 `app::nav.view_purchaseOrder` 并按采购单实体 ID `2` 定位；没有改产品页面。
- 首次启动脚本在 `spawn().unref()` 后强制 `process.exit(0)`，Windows Node 报 `uv_async` 断言，但服务已经健康监听。改为自然返回后，停止再启动退出码为 0，`/api/health` 返回 200；服务日志保留在 `tmp/goal-20261230/p8-delivery/server.log`。

## 交付账户和批准边界

P8 没有启动正式生成包，也没有替用户创建账户。需要账户的正式包仍由开发者“交付”视图中的既有本地账号设置入口处理，用户可自行填写；本轮没有保存或展示任何凭据。P7 的脚本确认摘要保留在 [synthetic-approval.json](synthetic-approval.json)，明确标为 `automated test only`、`humanApproval:false`，不能当真人批准。

P7 回执中指向仓库根目录的链接已统一从 `../../../tmp`、`../../../code` 修正为 `../../../../tmp`、`../../../../code`：[P7 回执](../showcase-refresh/receipt.md)。最终统一端口和展示构建仍等待负责人后续通知。
