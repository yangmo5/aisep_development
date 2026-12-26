# 理解实验工具

从项目根目录运行。离线命令预加载 `offline-guard.mjs`，阻断网络并拒绝访问封存题和本机环境文件。逐题回放默认只列摘要。附请求编号才显示该次开发请求和原始响应。

```powershell
$ev = 'proposal/evidence/2026-12-23-intent-ui'
$guard = "./$ev/offline-guard.mjs"
node --import $guard "$ev/summarize-intent.mjs" first/dev,second/dev
node --import $guard "$ev/audit-second-dev.mjs"
node --import $guard "$ev/diagnosis/open-count/verify.mjs" --check
node --import $guard "$ev/replay-intent.mjs" diagnosis/open-count 1-draft 05
node --import $guard --test --test-concurrency=1 "$ev/test-candidate-offline.mjs" "$ev/test-compare-offline.mjs" "$ev/test-controlled-batches-offline.mjs"
```

`summarize-intent.mjs` 从原 meter 的 `usage.jsonl` 汇总实调，逻辑量再加核实过的复用。重试单列，解析失败与调用失败按次去重。模拟从实测汇总中排除。没有用量的调用记未知。已落盘的发起标记若缺少结算行，列为未结算，不能由已知 token 推定费用。历史记录缺少实际结算金额与缓存计价明细。

## 第三版开发批次

```powershell
$third = Get-Content -LiteralPath "$ev/third.json" -Raw | ConvertFrom-Json
node --import $guard "$ev/freeze-candidate.mjs" --verify third
node --import $guard "$ev/third-pilot.mjs" --check $third.digest
```

冻结第三版时使用带离线保护的 `freeze-candidate.mjs --freeze third`。该命令已执行，清单在 `third.json`，源码副本在 `tmp/intent-ui/third`。校验指定的首稿提示、源码、Node 版本和研究锁。冻结只复制允许清单中的代码、公开实践及依赖，逐一检查副本内容。重复冻结会报错。

六题预检核对 05、06、07、09、13、16 的原话、完整提示、请求字段、阶段、重试号、模型、`high`、输出上限、客户端和 meter 摘要，再比对原始回复、归档摘要及用量。`--check` 用冻结管线重建 C、D 首次复核请求，只报告请求是否相同、差异字段和可复用情况。`verifiedDrafts` 须为 6。旧回执缺失的服务端点、服务端修订号和超时标为未知，按已批准的记录口径复用。

下列执行命令仅用于获准的六题批次。实调入口才用项目 `loadEnvFile` 解析工作区的 `code/.env`。凭据仅用于当前进程构造冻结副本内的原 meter。六题调用上限为 12，并发为 1，批次 token 上限 480,000，单次输出上限 32,768。每次发起前按保守输入量和完整输出上限预留 token。预算不足时记录停止。实调用量未知或存在未结算发起时查回执，保留已开始的批次。

```powershell
# 六题一次性入口，已有启动记录时拒绝执行
node "$ev/third-pilot.mjs" --execute-authorized-six $third.digest
```

C、D 分别落盘。D 引用同题 C 的草案。完整复核请求相同才共享响应，包括原样重放被解析器拒绝的响应和相同修正请求。存在专项依据差异时分别运行。续跑入口先核对六题已经完整结算，并在同一个冻结副本只选择其余十题。启动后同样用原 meter、`high` 和本机项目加载器。十题上限为 32 次。第二个数字是先预留当次完整输出的批次 token 上限，本批取 1,280,000。已有启动标记时拒绝重开。

```powershell
# 仅在其余十题单独获准后执行
node "$ev/candidate-run.mjs" --execute-third remaining $third.digest 32 1280000
```

```powershell
node --import $guard "$ev/summarize-intent.mjs" third/dev C,D 05,06,07,09,13,16
node --import $guard "$ev/review-intent.mjs" third/dev C,D 05,06,07,09,13,16
node --import $guard "$ev/audit-third.mjs" sample
node --import $guard "$ev/audit-third.mjs" remaining
```

`audit-third.mjs` 逐次校验发起记录、实调参数、已落盘响应、复用链和两段的唯一请求指纹。正式金额待供应商账单，原 meter 的请求数和 token 可独立复算。

## 最终留出运行

最终候选完全确认后，先在离线保护下运行 `freeze-candidate.mjs --preview candidate`，再按授权用 `--freeze candidate` 和 `--verify candidate`。最终清单为 `final-candidate.json`，副本为 `tmp/intent-ui/candidate`。A 使用首次冻结的直接回答提示，B 使用经 `baseline.json` 核对的旧代码。C、D 使用候选副本并共享草案。旧、新两组已核对相同传输客户端和 meter，旧代码和候选使用同一份冻结的公开解析依赖。最终清单与历史 `compare.mjs` 的开关分开。

明确授权最终留出后，唯一运行入口为 `candidate-run.mjs --execute-final hold <最终摘要> <调用上限> <token上限>`。该命令一次性预留 `candidate/hold` 的 A、B、C、D，并从项目加载实调配置。首测、失败、已发起未结算与后续评阅分别有凭据。封存结果需另行获准后使用 `summarize-intent.mjs --read-final candidate/hold`、`replay-intent.mjs --read-final candidate/hold ...` 或 `review-intent.mjs --read-final candidate/hold`。本轮的最终工具验证只使用假数据和开发归档。
