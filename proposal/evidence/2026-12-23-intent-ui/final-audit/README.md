# 调用去重审计交付索引

- [最终回执](receipt.md)公布结账口径、冻结账增量、失败记载和去重结果。
- [最终台账](final.json)保存每次调用的原文件与行号、请求及运行身份、原摘要对照、静态复用、排除项、未结检查和来源 SHA-256。机器记账时间使用 UTC。文件以 `--delta` 生成。
- [冻结台账](stage.json)和[原阶段回执](stage-receipt.md)保留 2026 年 12 月 23 日 07:18:57（UTC+8）的视图。[原独立预期中间账](expectation-interim.md)及其[机器账](expectation-interim.json)只包含冻结账和两次纠正。中间账的原「阶段回执」链接对应现存的 `stage-receipt.md`。
- [只读统计脚本](audit-usage.mjs)读取本轮隔离证据和已登记的合成 Studio 原账本。默认输出完整 JSON，`--summary` 输出汇总，`--delta` 用 `stage.json` 核对逐笔增量、已解决的待结项及旧账差异，`--expectation-interim` 只复算两笔独立预期纠正。结果写到标准输出，用 Node.js 24.15.0 验证。

```powershell
$audit = 'proposal/evidence/2026-12-23-intent-ui/final-audit/audit-usage.mjs'
node $audit --summary
$increment = (node $audit --delta) -join [Environment]::NewLine | ConvertFrom-Json
$increment.delta | ConvertTo-Json -Depth 10
```

最终台账的 763 个来源指纹均已核验。复跑时，Studio 生命周期日志已追加三条停启事件，保存时的原字节前缀指纹和逐笔计量一致。该日志只提供运行背景，模型实发由用量、发起及结束证据确认。[最终台账](final.json) · [Studio 生命周期日志](../studio-launch.jsonl)

## 意图开发与留出

每个格写作「真实调用数 / token」。开发与留出均从该阶段各组的 `usage.jsonl` 取值，发起、预算停止和显式复用的证据在对应试验单元目录。

| 分段 | A | B | C | D | 原账本与原摘要 |
| --- | ---: | ---: | ---: | ---: | --- |
| 第一版开发 | 16 / 33,565 | 32 / 124,510 | 32 / 216,931 | 6 / 67,758 | [账本](../first/dev/) · [原统计](../first/dev/stats.json) · [同批复核汇总](../stats-first-dev-phase2.json) |
| 第二版开发 | — | — | 32 / 164,937 | 2 / 27,895 | [账本](../second/dev/) · [原统计](../stats-second-dev.json) |
| 第三版开发 | — | — | 26 / 132,193 | 4 / 31,907 | [账本](../third/dev/) · [试跑 7 / 42,814](../third/dev/sample-finished.json) · [余题 23 / 121,286](../third/dev/remaining-finished.json) · [整批摘要](../third/dev/summary.json) |
| 留出原批 | 7 / 15,938 | 14 / 56,362 | 13 / 66,890 | 1 / 4,774 | [账本](../candidate/hold/) · [原统计](../hold-summary.json) · [停止回执](../candidate/hold/hold-finished.json) |
| 留出独立增量 | 1 / 1,738 | 2 / 7,063 | 3 / 15,224 | 0 / 0 | [账本](../hold-increment/hold/) · [结束回执](../hold-increment/continuation-finished.json) · [原计量审计](../hold-increment/meter-audit.json) |

三版开发与留出 C/D 的复用保留原调用引用。第三版试跑已包含在第三版整批。留出 23C 的首稿留在原批，续算中首稿复用、复核新增。留出 23D 使用 23C 原首稿与本次复核结果，24D 使用 24C 的已有结果。[23C 首稿复用](../hold-increment/hold/C/23/reuse-1.json) · [23D 复核复用](../hold-increment/hold/D/23/reuse-2.json) · [24D 复核复用](../hold-increment/hold/D/24/reuse-2.json)

## 诊断、视觉与新增结果试验

| 分段 | 真实调用 | 已知 token | 原账本与原摘要 |
| --- | ---: | ---: | --- |
| 四题控制变量 | 20 | 141,605 | `no-draft` 4 / 41,649、`new-draft` 8 / 40,889、`decision-first` 4 / 29,461、`role-review` 4 / 29,606。[原账本与摘要](../diagnosis/) · [合计回执](../diagnosis/report.md) |
| 分歧数对照 | 18 | 100,195 | 1-draft 6 / 25,579、2-review 6 / 36,826、3-combined 6 / 37,790。[原账本](../diagnosis/open-count/) · [原摘要](../diagnosis/open-count/summary.json) |
| 紧凑复核 | 10 | 103,391 | 8 个首份请求、2 个纠正请求。[原账本](../diagnosis/concise/dev/) · [原摘要](../diagnosis/concise/summary.json) |
| 第一批视觉 | 11 | 253,267 | [原账本](../visual/live-X02Z7O/) · [原摘要](../visual/live-X02Z7O/visual-summary.md) · [发起标记](../visual/live-requests/) |
| 第二批视觉 | 7 | 150,700 | [原账本](../visual/live-second-tmsabS/) · [原摘要](../visual/live-second-tmsabS/visual-summary.md) · [发起标记](../visual/live-requests/) |
| 同契约指令对照 | 4 | 107,814 | [原账本](../visual/brief-comparison/live-rGyXjt/) · [逐次原摘要](../visual/brief-comparison/live-rGyXjt/summary.json) |
| 新的任务优先制页 | 2 | 65,204 | `points-r5` 28,877、`lab-r2` 36,327 并截断。[原账本](../visual/task-first/live/) · [发起标记](../visual/task-first/claims/) · [原摘要](../visual/task-first/live/summary.json) |
| 关闭推理的制页恢复 | 2 | 14,629 | `lab-r2` 8,023 出页，`points-r5` 6,606 后因 `UI_RECORD_BINDING` 失败。档位以实际传输的关闭推理标记为准，两笔推理 token 均为 0。[原账本](../visual/render-recovery/live/) · [实发标记](../visual/render-recovery/live/claims/) · [原摘要](../visual/render-recovery/live/summary.json) |
| 结果复核的四条旧题 | 4 | 29,560 | 19、20、22、24 保留已计量的首稿，各实发一次复核。[账本和发起](../outcome-review/live/) · [首稿来源](../outcome-review/archive-replay.json) |
| 结果复核的两条新题 | 4 | 16,903 | 衣物捐赠 2 / 9,650、自行车记录 2 / 7,253。[发起](../outcome-review/live/outcome-started.json) · [原摘要](../outcome-review/live/outcome-finished.json) |
| 补充专项探针 | 2 | 10,048 | [账本和发起](../outcome-review/guidance-probe/) · [原摘要](../outcome-review/guidance-probe/outcome-finished.json) |
| 两种读法对照初批 | 10 | 59,857 | 19、20、24、22、浇水记录五题各两次。第 19 题首稿在冻结账，剩余 9 次、56,963 token 已合账。[启动](../two-readings/initial/started.json) · [原摘要](../two-readings/initial/finished.json) · [第 19 题账本](../two-readings/initial/19/usage.jsonl) |
| 两种读法迁移批 | 0 | 0 | 原计划两题，`proceed: false`，未发起。[冻结计划](../two-readings/plan.json) · [结案门槛](../two-readings/gate.json) · [实验回执](../two-readings/receipt.md) |
| 平台事实首次复核 | 4 | 52,104 | poll-slots 18,121、lab-r3 9,165、roster-required 21,278、bike-log 3,540。用启动清单和逐案原账核对，后两案后续阶段被本地拦截。[启动](../platform-facts/live-compare-001/run-started.json) · [各案原账](../platform-facts/live-compare-001/) · [原摘要](../platform-facts/live-compare-001/run-finished.json) |
| 平台事实独立短版 | 1 | 7,123 | lab-r3 单次复核。[启动](../platform-facts/short-live-lab-r3-001/run-started.json) · [发起](../platform-facts/short-live-lab-r3-001/launch-1.json) · [原账](../platform-facts/short-live-lab-r3-001/usage.jsonl) · [原摘要](../platform-facts/short-live-lab-r3-001/run-finished.json) |
| 平台事实联合复核 | 3 | 20,786 | poll-slots 10,437、lab-r3 6,935、bike-log 3,414。逐案原账与逐笔发起均在批次目录。[启动](../platform-facts/joint-review-001/run-started.json) · [逐案用量](../platform-facts/joint-review-001/) · [原摘要](../platform-facts/joint-review-001/run-finished.json) |
| 独立预期宽提示纠正 | 1 | 12,854 | 旧回复首轮重放零调用，真实纠正一笔。[发起](../expectation-input/live-correction/live/launch-1.json) · [原账](../expectation-input/live-correction/live/usage.jsonl) · [原摘要](../expectation-input/live-correction/live/summary.json) |
| 独立预期限定时间字段纠正 | 1 | 10,283 | 独立实发一笔，保留完整六案。[发起](../expectation-input/time-only/live/launch-1.json) · [原账](../expectation-input/time-only/live/usage.jsonl) · [原摘要](../expectation-input/time-only/live/summary.json) |

第二批视觉沿用第一批的五份可用页面，另有一份旧失败无页面。任务优先制页的历史用量统计覆盖 42 笔既有视觉和 Studio 记录，复算中的实调仍由各自原账本提供。被拦截的视觉批次记录为 0 次。离线用量行包含视觉 dry run 61 条、紧凑复核假纠正 4 条、`pilot-meter-check` 夹具 1 条。该夹具的账本格式标为 `live`，隔离夹具记录为 `level: fixture`、0 毫秒、5 个模拟 token，保留在排除项中。[历史制页账](../visual/task-first/archived-usage.json) · [拦截记录](../visual/live-second-kXclTB/blocked.json) · [夹具原账](../../../../tmp/intent-ui/pilot-meter-check-XsMAas/usage.jsonl)

## 真实 Studio 各批

| 分段 | 真实调用 | 已知 token | 原账本来源 |
| --- | ---: | ---: | --- |
| 首批 | 18 | 246,087 | [画框 7 / 73,906](../studio/frame/) · [意见箱 5 / 65,641](../studio/advice/) · [计分器 6 / 106,540](../studio/points/) |
| 第二批 | 34 | 571,934 | [欠货 6 / 86,592](../studio/shipment/) · [练琴 7 / 101,456](../studio/practice/) · [实验室 8 / 150,335](../studio/lab/) · [报销 6 / 104,047](../studio/expense/) · [工具柜 7 / 129,504](../studio/tools/) |
| r2 计分器 | 6 | 53,262 | 首轮 2 / 4,028，答后 4 / 49,234。[原账本](../studio/points-r2/) |
| r2 实验室 | 10 | 227,520 | 首轮 2 / 9,468，答后 8 / 218,052，答复 409。[原账本](../studio/lab-r2/) |
| r2 意见箱 | 6 | 78,118 | 首轮 2 / 17,207，答后 4 / 60,911。[原账本](../studio/advice-r2/) |
| r3 计分器 | 2 | 4,726 | [首轮原账本](../studio/points-r3/) |
| r4 计分器 | 2 | 6,622 | [首轮原账本](../studio/points-r4/) |
| r5 计分器首轮 | 2 | 4,379 | [首轮原账本](../studio/points-r5/) |
| r5 计分器答后 | 3 | 53,207 | [答后原账本](../studio/points-r5-live/) · [浏览器交接与操作核验](../studio/live-4385/README.md) |
| 新增实验室 r3 | 8 | 161,933 | 首轮 2 / 16,902，答后 6 / 145,031。[归档](../studio/lab-r3/) · [答复进度](../studio/logs/studio-progress-lab-r3.jsonl) · [原账本](../../../../tmp/intent-ui/studio/projects/p_20261222_d7091f/kernel/e608044a-b71e-471c-8fd7-d8af8ad7152f/usage.jsonl) |
| poll-slots 首轮 | 2 | 13,841 | 请求 `50273aa7-7fa3-4fd8-b2d3-f795cf419aa7`。[原回执](../studio/poll-slots/receipt.json) |
| poll-slots 旧答 | 2 | 66,500 | 请求 `a70b19b9-d193-4f6b-8556-ff40dd08140d`，409。[原回执](../studio/poll-slots/receipt.json) |
| poll-slots 改答 | 2 | 69,147 | 请求 `e871cbfa-af47-4379-8db9-8ea45947c960`，409。[实际发起](../studio/poll-slots-reanswer/dispatch.json) · [终态](../studio/poll-slots-reanswer/receipt.json) · [隔离原账](../../../../tmp/intent-ui/studio/projects/p_20261222_bbc072/kernel/8473e0e8-f97e-4b4e-abdc-1b3ee7101e15/usage.jsonl) · [归档镜像](../studio/poll-slots-reanswer/requests/e871cbfa-af47-4379-8db9-8ea45947c960/model/8473e0e8-f97e-4b4e-abdc-1b3ee7101e15/usage.jsonl) |

Studio 以项目、请求、模型运行和调用序号共同标识一次执行。原账本优先，归档按身份补齐与交叉核对。同一项目后续答复可共享模型运行目录，当次请求字段区分阶段。启动与进度日志定位过程、客户端中断和待补终态。浏览器试用的业务写入单独记录。其他批次以单元目录和调用序号标识，真实发起指纹用于核对，`reuses` 中的引用与 `launches` 中的发起各自保留。[Studio 启动与请求](../studio/logs/) · [隔离启动原记录](../studio-launch.jsonl)
