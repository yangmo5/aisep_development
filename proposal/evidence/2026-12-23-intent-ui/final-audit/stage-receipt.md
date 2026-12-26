# 真实模型调用计量阶段回执

截至 **2026 年 12 月 23 日 07:18:57（UTC+8）**，去重后台账确认 **367 次真实 DeepSeek Flash 调用，3,371,683 token**。输入 657,778，输出 2,713,905，其中推理 2,280,406 已包含在输出中。确认的 367 次用量齐全，供应商结算金额未知。另有一笔发起记录等待用量，后续调用留待增量审计。

| 分段 | 真实调用 | 已知 token |
| --- | ---: | ---: |
| 意图 A/B/C/D 开发三版 | 150 | 799,696 |
| 留出原批与独立增量 | 41 | 167,989 |
| 意图与协议诊断 | 48 | 345,191 |
| 视觉实验含两轮独立重画 | 26 | 591,614 |
| Studio 前两批、r2–r5、实验室 r3 | 91 | 1,407,788 |
| 新增结果复核与专项探针 | 10 | 56,511 |
| 在途的两种读法实验 | 1 | 2,894 |
| **合计** | **367** | **3,371,683** |

## 计分器答复与尚未收尾的请求

- **points-r5** 首轮题卡 2 次、4,379 token。浏览器核对题卡后，由隔离运行器提交一次合成答案。答复触发契约 18,948、独立预期 12,031、制页 22,228，共 **3 次、53,207 token**，重试 0。首轮加答复共 5 次、57,586 token。后续两个独立视觉实验各重画一次，共 35,483 token，另计于视觉。按钮试用新增调用 0 次。[浏览器回执](../studio/live-4385/README.md) · [答复逐次用量](../studio/points-r5-live/requests/28772d21-5002-42e1-93c4-8e5c8b9ab832/model/9f4f9953-f31e-4b2e-964e-c35795b0cad7/usage.jsonl) · [首次重画](../visual/task-first/live/points-r5/usage.jsonl) · [恢复重画](../visual/render-recovery/live/points-r5/usage.jsonl)
- **lab-r3** 首轮 2 次、16,902 token，答后 6 次、145,031 token，答后有三次纠正、一次截断。答复运行中先读到两条尚未归档的原账本调用，共 35,807 token。归档补齐后仍只计一次，后续新增四条才增加 109,224 token。[回执](../studio/lab-r3/receipt.json) · [答复进度](../studio/logs/studio-progress-lab-r3.jsonl) · [原用量](../../../../tmp/intent-ui/studio/projects/p_20261222_d7091f/kernel/e608044a-b71e-471c-8fd7-d8af8ad7152f/usage.jsonl)
- **在途实验**。两种读法的首批有五个计划案例。截止时第 19 题首稿已落盘 1 次、2,894 token，随后的一笔复核只有发起记录，是否完成和用量仍未知。本批尚无结束摘要。[启动](../two-readings/initial/started.json) · [已结账本](../two-readings/initial/19/usage.jsonl) · [在途发起](../two-readings/initial/19/launch-2.json)

## 对账差异、失败与证据边界

- 共读入 336 份 `usage.jsonl` 的 524 行，其中 367 条实调用量、91 条 Studio 归档镜像、66 条离线模拟或夹具。另核对 142 条显式复用引用。原留出 23C 复核在发出前触及计量上限，增量中才真实发出。`points` 和 `points-r2` 的首轮文本哈希相同，各有独立执行标识，两次首轮均入账。[逐次台账](stage.json) · [23C 停止](../candidate/hold/C/23/meter-stop-2.json) · [增量发起](../hold-increment/hold/C/23/launch-1.json)
- 367 次中有 25 条 `retry > 0`、17 条 `finish: length`。紧凑复核保存 7 次解析拒绝及其中两次纠正。Studio 原 `points` 与 `lab-r2` 答复最终返回 409，已实调的请求保留。`lab` 与 `expense` 缺客户端 `result.json`，服务端终态与模型用量齐全。[紧凑复核原失败](../diagnosis/concise/protocol-audit.md) · [Studio 原回执](../studio/README.md)
- 66 项原摘要对账一致。Studio r2 文字中的 16 次、328,197 token 指三项答复，含首轮为 22 次、358,900 token。`lab-r2` 的「未重试」指整次答复未重发。该答复内部有 4 条模型纠正调用。早期部分来源未留逐调用发起标记，本表用其真实用量与对应摘要交叉核对。供应商账单、全量缓存计价与历史部署版本仍缺证据。[r2 原回执](../studio/README.md) · [逐段索引](README.md)
