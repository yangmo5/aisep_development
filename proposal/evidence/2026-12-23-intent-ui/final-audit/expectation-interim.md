# 独立预期纠正中间账

本次厘清两个独立执行目录。发起与结算按目录和调用序号匹配，分别核对原 `usage.jsonl`、`launch-1.json` 和 `summary.json`。两笔发起的请求指纹不同。初稿归档重放、请求预检和离线复跑用量增量均为 0。 [中间账明细](expectation-interim.json) · [冻结阶段账](stage.json)

| 范围 | 确认调用 | 已知输入 | 已知完成 | 已知合计 |
| --- | ---: | ---: | ---: | ---: |
| 早先宽提示 `live-correction` | 1 | 2,599 | 10,255 | 12,854 |
| 本轮限定字段 `time-only` | 1 | 6,608 | 3,675 | 10,283 |
| 两次独立纠正合计 | **2** | **9,207** | **13,930** | **23,137** |

两笔的用量均已结算，未知用量、未结算发起、传输重试和摘要差异均为 0。原始输入失败随重放留档。上次的 4/4 仍按重写后的四场景记录，这次的 6/6 单列。 [宽提示账本](../expectation-input/live-correction/live/usage.jsonl) · [限定字段账本](../expectation-input/time-only/live/usage.jsonl) · [核验回执](../expectation-input/time-only/receipt.md)

冻结阶段账是 **367 次、3,371,683 已知 token**。叠加上述两笔为 **369 次、3,394,820 已知 token**。这份小计只覆盖冻结账及两笔纠正。冻结账仍保留一项当时未结算的发起，其他实验的增长、归档和在途结果留待最终统一对账。金额未知。 [阶段回执](receipt.md) · [增量标识](expectation-interim.json)

在仓库根目录复跑中间账。脚本仅读两个纠正目录的计量产物和冻结阶段账，结果输出到终端。完整模式沿用原来的 `--delta`。隔离夹具同时覆盖同指纹独立实发、模拟镜像排除、未结算发起、失败和未知用量。

```powershell
node proposal/evidence/2026-12-23-intent-ui/final-audit/audit-usage.mjs --expectation-interim
```
