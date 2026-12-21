# K4 生成与阶梯回执 · 2026-12-21

**未达成第 5 节验收，停在 K4。** `kernel/K4` 基于已推送的 K3-perf 合并提交 `b2d3fe3`。首个提交 `b6c3767` 仅冻结 [L0–L2 话术、答题意图与检查](../../../code/kernel/ladder/board/levels.json)。随后先写测试，再实现记账、生成和阶梯运行。冻结内容未改，`rdl-k/1`、`runtime/`、`code/agent-v1/` 未改。

## 正式运行受阻

在仓库根目录运行 `node code/kernel/ladder/run.mjs --suite board --to L2 --runs 3 --out proposal/evidence/2026-12-21-K4/live`，退出码 1。当前进程未给既有模型客户端提供配置，第一轮 L0 收到 `MODEL_NOT_CONFIGURED`，在发请求前停止。此前在 `tmp/kernel-k3perf-k4/live` 首次运行结果相同。未读取本机配置文件，未切换模型。

- [汇总](live/summary.json)与[停止事件](live/run-1/usage.jsonl)显示，产品与评测绑定各 0 次真实请求、0 token、0 次重试，归档重放 0 次。无已完成的真实运行，首次契约样本 0 份，通过率为 `null`，无法判断是否达到 80%。未测真实三轮连续成绩及姊妹领域生成。没有进入 K5，未合入 main。
- 恢复需要宿主在启动进程中预先提供 `DEEPSEEK_API_KEY`，并按[运行说明](../../../code/kernel/README.md)用新的空目录重跑三轮。每轮产品和绑定共用 20 次、400,000 token 上限，分组写 `usage.jsonl`。首次契约含至多一次修正，界面也最多修正一次。真实运行须三次中至少两次连续通过 L2、用量完整且契约通过率不低于 80%。

## 离线证据

[模拟客户端](../../../code/kernel/test/ladder-simulation.mjs)把手写契约的操作编号改名，提供预设问题、页面和绑定。实际执行契约校验、自带场景、独立 SQLite 检查、HTTP、1440×900 Chrome 切身份和点击，核对新记录的两个属性及服务端详情。每级的检查数据和浏览器数据单独建库，下一轮生成沿用上轮契约。自动回答与点击无真人批准效力。提示中的[借阅示例](../../../code/kernel/gen/library.json)独立通过回放。

[单轮模拟汇总](simulated/summary.json)与[模拟用量](simulated/usage.jsonl)另存。产品 7 次、700 个模拟 token，绑定 3 次、300 个模拟 token，重试和人工干预均为 0。以上为固定测试数据，不计入真实模型成绩或费用。按仓库规则截图在本地 `simulated/L0` 至 `simulated/L2` 下保留。模拟复验可在 `code/` 运行 `node --test --test-concurrency=1 kernel/test/ladder.browser.mjs`。

| 级别 | 问题数 | 独立检查 | 桌面操作 |
| --- | ---: | ---: | --- |
| L0 | 1 | [6/6](simulated/L0/checks.json) | 通过 |
| L1 | 0 | [9/9](simulated/L1/checks.json) | 通过 |
| L2 | 0 | [17/17](simulated/L2/checks.json) | 通过 |

## 回归与失败记录

在 `code/` 运行，Windows、Node v24.15.0、已安装的 Playwright 和 Chrome。全量包含内核，浏览器单独串行执行。

| 命令 | 通过 | 失败 | 跳过 | 秒 |
| --- | ---: | ---: | ---: | ---: |
| `npm run test:kernel` | 111 | 0 | 0 | 3.743 |
| `npm run test:browser` | 4 | 0 | 0 | 29.683 |
| `npm test` | 2,220 | 0 | 1 | 198.219 |

全量仅跳过既有符号链接测试，Windows 不允许创建合成链接。未修改权限。

新测试最初因模块尚未实现失败。原静态检查放行缺少选择属性的页面，补测还暴露了动态引用、修正中断漏计失败样本、未知用量显示为零和总表丢失预算停止原因。修复后 45 项定向检查通过。另用[独立反例](../../../code/kernel/test/ladder.test.mjs)删除作者可见例外并缩减自带场景，自带回放仍过，独立检查在 L2 失败，连续成绩停在 L1。绑定缺失、歧义、二次无效输出、用量缺失和超预算均按预期停止。
