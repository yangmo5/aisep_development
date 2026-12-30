# P9 隔离展示交付回执

记录时间：2026-12-30 08:39（本机 UTC+08）。本轮已收口。没有调用真实模型、外部 Harness 或部署服务，没有读取或输出 `.env`，没有修改 Q/H/U、4861、4865、原始项目、原始批准或既有服务。

## 当前入口

P9 使用当前工作区代码快照，监听 `127.0.0.1:4873`，当前健康检查为 `ok:true`。三个项目均是合成档案的独立副本：

- 采购 V1 回退：[物料采购与库存入库管理](http://127.0.0.1:4873/?project=p_20261229_77bed7)
- 留言板 V2 回退：[轻量留言板](http://127.0.0.1:4873/?project=p_20261229_758d69)
- G7 时分补丁采用版：[合成设备预约](http://127.0.0.1:4873/?project=p_20261229_8509e5)

选择依据仍是：Q7 没有项目级最新通过；H8 的 47/47 是角色恢复定向测试，不是项目级交付通过；预约使用 G7 归档重放和模拟采用记录。三者均没有被写成真人批准。

## 最小启动与重启

在仓库根目录执行：

```powershell
node tmp/goal-20261230/p9-delivery/run.mjs snapshot
node tmp/goal-20261230/p9-delivery/run.mjs start
node tmp/goal-20261230/p9-delivery/run.mjs restart
node tmp/goal-20261230/p9-delivery/run.mjs stop
```

当前常驻进程记录在 [`process.json`](../../../../tmp/goal-20261230/p9-delivery/process.json)，服务日志在 [`server.log`](../../../../tmp/goal-20261230/p9-delivery/server.log)。`snapshot` 只允许写入新隔离目录，发现已有快照会拒绝覆盖；运行数据在 P9 `data`，演练数据在 P9 `rehearsal-data`。

## 实测结果

Chrome 在 1280×800 和 1440×900 都从稳定直达进入三个项目的工作台，确认了：

- 采购 V1：用户入口、采购单管理、采购单 #1 和 #2 的真实实体 ID；#1 显示 `#1 · 合成物料甲 · 20 / 已到货`，#2 显示 `#1 · 合成物料甲 · 20 / 已批准入库`。两条详情截图见 [`p9-procurement-v1-order-1-1440.png`](p9-procurement-v1-order-1-1440.png) 和 [`p9-procurement-v1-order-2-1440.png`](p9-procurement-v1-order-2-1440.png)。
- 留言板 V2：成员入口显示三条真实档案留言；切换到“非班级成员”后显示“暂无可见页面”，恢复成员后留言读回。截图见 [`p9-board-v2-user-entry-1440.png`](p9-board-v2-user-entry-1440.png) 和 [`p9-board-v2-identity-outsider-1.png`](p9-board-v2-identity-outsider-1.png)。
- 设备预约：进入预约页，预约 #2 使用设备 A、日期 `2026-12-31`、`09:40–10:00`，时分版内容可读，刷新读回通过。截图见 [`p9-booking-minute-detail-1440.png`](p9-booking-minute-detail-1440.png)。
- 三个项目都进入开发者“规格 / 执行 / 交付”并留下 1280、1440 截图；例如采购截图为 [`p9-procurement-v1-developer-交付-1440.png`](p9-procurement-v1-developer-交付-1440.png)。

## 失败和限制

首次三项目全貌回放的失败原件已保留在 [`browser-showcase.json`](browser-showcase.json) 和各项目的 `*-failure-1280.png` / `*-failure-1440.png`。最初失败原因是脚本直接操作零尺寸的隐藏 `data-testid="kernel-actor"` `<select>`，没有走 Studio 可见的身份菜单；这不是业务授权放宽或产品写入。改用可见身份菜单后，三项目的身份切换、陌生身份显示和恢复身份均已走通。

最终六个回放条目仍标为失败，原因是回到用户版时脚本寻找“用户版”，而当前 Studio 设置中的可见名称是既有入口“用户版/用户”组合中的另一渲染文本，导致回放在开发者三页截图之后停止。该失败没有隐藏产品缺陷结论，也没有改变项目数据；本轮按要求不再继续改脚本或扩展验证。可用最小入口是上面的三个稳定直达链接，用户版可以直接从默认工作台使用，开发者页截图已经保存。

浏览器报告中的模型对话 POST 为 `0`、Kernel command 为 `0`、外部请求为 `0`。有 2 条浏览器 404 控制台记录，来自留言板回放的非核心资源请求，未影响页面、身份可见性或读回；详见报告。三份源档案与 P9 `data`、`rehearsal-data` 的哈希均一致：采购 142 个文件、留言板 75 个文件、预约 32 个文件。

## 证据入口

- 快照清单：[`snapshot-manifest.json`](snapshot-manifest.json)
- 浏览器报告：[`browser-showcase.json`](browser-showcase.json)
- 快照脚本：[`snapshot.mjs`](../../../../tmp/goal-20261230/p9-delivery/snapshot.mjs)
- 启动编排：[`run.mjs`](../../../../tmp/goal-20261230/p9-delivery/run.mjs)
- 隔离代码副本：[`runtime/code`](../../../../tmp/goal-20261230/p9-delivery/runtime/code)

本回执中的仓库根目录引用统一使用 `../../../../tmp` 和 `../../../../code`，没有沿用此前错误的 `../../../tmp` 或 `../../../code`。
