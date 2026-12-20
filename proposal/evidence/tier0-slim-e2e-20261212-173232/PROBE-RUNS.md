# 精简主链路回执的探针运行记录（非最终结果）

**权威结果**：[receipt.md](./receipt.md)（run `20261212-173232`）。

本目录旁还有若干同标签的探针 run（`tier0-slim-e2e-<run-id>/`），它们是同一方案的调试与缺陷定位过程，**不是最终测量结果**，请勿引用其结论：

| 探针 run | 停止位置 | 原因与处置 |
| --- | --- | --- |
| `20261212-170346` | A2 起点 | `POST /messages` 对异步启动返回 `202 {accepted, runId}`，驱动只接受 200 → 误报 `GENERATION_START_FAILED`。已修驱动（接受 200/202）。 |
| `20261212-170636` | A2 内 attempt-1 | 生成完整应用，但独立交付校验失败：`-shm`/`-wal` 旁文件使“归档必须精确包含绑定证据”检查失败（生产校验缺陷）。attempt-2 触及 10 分钟墙上限。已修校验（私有临时副本观测）。 |
| `20261212-171959` | A2 内 attempt-1 | 生成应用完成，交付校验失败于 `Migration file bytes differ from the exact adopted SQL`（Windows 文本写入 CRLF，契约为 LF）。已在 `DEVELOPMENT_PROMPT` 明确字节一致要求。`20261212-170500` 与 `tier0-slim-e2e-offline-dev` 仅为离线预检/计数探测。 |
| `20261212-173232`（最终） | 全链路完成 | A1a → S2（0-LLM，~5 s）→ A2（`deepseek-v4-flash/low`，1 attempt，7m08s）→ 部署 → B-01–B-04（2/4；剩余失败为 A1a 草稿语义：`query.reply.visible` 未表达 `hidden = false` / `topicId` 过滤）。 |

最终验收在同一不可变发布包（`rev_001`，buildHash `1fa5a611…`）上复跑，0 次模型调用、未重新生成、未改生成源码；适配器修复了运维建号 `--data-dir`、账号复用、请求字段逐字符错配、持久化探针硬编码 `replies` 表四项缺陷。冻结 B 组基线从未重跑。
