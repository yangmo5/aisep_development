# 真实模型调用计量最终回执

2026 年 12 月 23 日 08:31:32（UTC+8），最终确认 **392 次真实 DeepSeek Flash 调用，3,681,284 token**。其中输入 725,585，输出 2,955,699，推理 2,483,331 已包含在输出中。相对 07:18:57 冻结账补入 **25 次、309,601 token**，旧账无撤证、改量或换源。已归档实发的用量未知项和未结发起均为 **0**。缺供应商账单和完整缓存计价，金额未知。 [最终逐笔台账](final.json) · [冻结账](stage.json) · [原阶段回执](stage-receipt.md)

| 分段 | 真实调用 | 已知 token |
| --- | ---: | ---: |
| 意图 A/B/C/D 三版开发 | 150 | 799,696 |
| 留出原批与独立增量 | 41 | 167,989 |
| 意图与协议诊断 | 48 | 345,191 |
| 视觉实验含独立重画 | 26 | 591,614 |
| Studio 各批、r2–r5、lab-r3、poll-slots | 97 | 1,557,276 |
| 结果复核与专项探针 | 10 | 56,511 |
| 两种读法初批 | 10 | 59,857 |
| 平台事实三批 | 8 | 80,013 |
| 独立预期两次纠正 | 2 | 23,137 |
| **合计** | **392** | **3,681,284** |

## 冻结账之外的补记

| 分段 | 真实调用 | 已知 token | 原凭据 |
| --- | ---: | ---: | --- |
| 平台事实首次复核 | 4 | 52,104 | [启动](../platform-facts/live-compare-001/run-started.json) · [结算](../platform-facts/live-compare-001/run-finished.json) |
| 平台事实独立短版 | 1 | 7,123 | [发起](../platform-facts/short-live-lab-r3-001/launch-1.json) · [结算](../platform-facts/short-live-lab-r3-001/run-finished.json) |
| 平台事实联合复核 | 3 | 20,786 | [启动](../platform-facts/joint-review-001/run-started.json) · [结算](../platform-facts/joint-review-001/run-finished.json) |
| 独立预期宽提示纠正 | 1 | 12,854 | [原账本](../expectation-input/live-correction/live/usage.jsonl) |
| 独立预期限定时间字段纠正 | 1 | 10,283 | [原账本](../expectation-input/time-only/live/usage.jsonl) |
| 两种读法初批余量 | 9 | 56,963 | [完整结算](../two-readings/initial/finished.json) |
| Studio poll-slots 首轮 | 2 | 13,841 | [首轮与旧答回执](../studio/poll-slots/receipt.json) |
| Studio poll-slots 旧答 | 2 | 66,500 | [首轮与旧答回执](../studio/poll-slots/receipt.json) |
| Studio poll-slots 改答 | 2 | 69,147 | [发起](../studio/poll-slots-reanswer/dispatch.json) · [终态](../studio/poll-slots-reanswer/receipt.json) |
| **增量合计** | **25** | **309,601** | [逐笔增量](final.json) |

- 两种读法初批的 10 次全部结算。第 19 题首稿 1 次、2,894 token 已在冻结账，同题当时待结的复核现已匹配。两道迁移题因门槛未通过，实际发起 0 次。[既有待结发起](../two-readings/initial/19/launch-2.json) · [原始账本](../two-readings/initial/19/usage.jsonl) · [迁移门槛](../two-readings/gate.json)
- poll-slots 的首轮、旧答与改答是同一合成项目的三个独立请求。改答请求 `e871cbfa-af47-4379-8db9-8ea45947c960` 的两笔逐行匹配原账与归档，各计一次。旧答和改答均为 `CONTRACT_INVALID`（409），各保留一次截断和一次模型纠正。[改答归档](../studio/poll-slots-reanswer/requests/e871cbfa-af47-4379-8db9-8ea45947c960/model/8473e0e8-f97e-4b4e-abdc-1b3ee7101e15/usage.jsonl)
- 两笔独立预期纠正各实发一次，传输重试 0。宽提示实发稿缩减了验收，历史回放为 4/4。完整纠正稿在原契约为 6/6，在只查本人冲突的错误契约为 5/6。后续保护修复及回放增量 0 次，历史 1/6 留档。[两笔计量中间账](expectation-interim.md) · [保护修复与两份实发稿回放](../expectation-input/time-only/preservation-guard-receipt.md)

## 既有实发与失败

- points-r5 首轮 2 次、4,379 token。浏览器核对题卡后，隔离运行器提交答案，产生契约 18,948、独立预期 12,031、制页 22,228，共 3 次、53,207 token。首轮加答复共 5 次、57,586 token。按钮试用增量 0 次。[浏览器回执](../studio/live-4385/README.md) · [答后原账](../studio/points-r5-live/requests/28772d21-5002-42e1-93c4-8e5c8b9ab832/model/9f4f9953-f31e-4b2e-964e-c35795b0cad7/usage.jsonl)
- lab-r3 原 Studio 首轮 2 次、16,902 token，答后 6 次、145,031 token，答后含三次纠正、一次截断。视觉 task-first 与 off 各 2 次，分别 65,204 和 14,629 token，均已在冻结账。task-first 保留一次截断，off 保留一次界面绑定失败，off 两笔的实发记录均关闭推理、推理 token 为 0。[lab-r3 回执](../studio/lab-r3/receipt.json) · [task-first](../visual/task-first/live/summary.json) · [off](../visual/render-recovery/live/summary.json)
- 全账保留 29 条 `retry > 0`、19 条输出截断和紧凑复核的 7 次解析拒绝。平台事实首次四题各实发一次复核，归档首稿复用增量为 0，后续两案在本地以 `UNEXPECTED_MODEL_STAGE` 停止。原预算下短版预检未发，独立短版批次实发一次。原 Studio `points` 与 `lab-r2` 答复返回 `UI_INVALID`（409）。`lab` 与 `expense` 缺客户端结果文件，有服务端终态和完整用量。[平台事实原回执](../platform-facts/receipt.md) · [紧凑复核失败](../diagnosis/concise/protocol-audit.md) · [Studio 原回执](../studio/README.md)

## 去重与证据边界

355 份原账本和归档共 555 条可读用量行，分为 **392 条独立实发、97 条 Studio 归档镜像、66 条离线模拟或夹具**。另核对 142 条显式复用引用和 133 个逐笔发起标记，91 项摘要与逐笔用量一致。Studio 按项目、请求、模型运行及调用序号识别实发。同文案下不同请求的真实重发分别计量。早期部分调用用启动清单、原账本和原摘要交叉核对。审计全程只读本轮合成证据，发起模型请求 0 次。 [逐段来源、复跑命令和历史差异](README.md) · [逐笔用量与来源指纹](final.json)
