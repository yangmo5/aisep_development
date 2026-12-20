# Tier 0 路线 A-lite 回执 · 精确接口速查卡 + 压缩简报/服务（同一冻结 Round-2 草稿）

**Run ID**：`20261212-124000`（标签 `tier0-route-a-lite`）
**执行时间**：2026-12-12T14:41:05.999Z → 2026-12-13T06:14:57.662Z
**执行方案**：[2026-12-12-route-a-lite-precision-tuning-plan.md](../../2026-12-12-route-a-lite-precision-tuning-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（与锁定规格一致）
**Node / OS**：v24.15.0 · win32

> **同条件**：与 Step 2 / 路线 A 完全同一份冻结 Round-2 Tier 0 草稿；`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组、`0` 次手动 Retry；A2 = `deepseek-v4-flash / low`，`AISEP_DSH_MAX_REPAIRS=1`，A2 上限 10 分钟。
> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出。

## 1. A-lite 达标线核验

| 指标 | Step 2 | 路线 A | 路线 A-lite 实测 | A-lite 目标 | 达标 |
| --- | --- | --- | --- | --- | --- |
| A2 assistant 回合 | 51 | 23 | 17 | ≤ 18（理想 ≤ 12） | ✅ |
| 翻看已预置文件次数 | — | 12 | 5 | = 0 | ❌ |
| A2 工具调用 | 59 | 22 | 16 | — | — |
| A2 墙钟 | 7m26s | 5m39s | 6m15s | ≤ 3m00s | ❌ |
| A2 Total tokens | 3,592,550 | 947,961 | 296,374 | ≤ 600,000（理想 ≤ 350,000） | ✅ |
| `B-01`–`B-04` | 4/4 | 4/4 | 4/4 | `4/4` | ✅ |

- A2 阶段：`completed`，harness attempts 1；模型/effort = `deepseek-v4-flash / low`。
- A2 attempt：status=`completed`、verified=`true`、revision=`rev_001`。
- 部署：status=`running`、url=`http://127.0.0.1:63602`、revision=`rev_001`。

## 2. 精简结果（简报 / 预置服务 / 速查卡）

| 项 | 路线 A | A-lite 实测 | 要求 |
| --- | --- | --- | --- |
| 内联简报（`inputs/brief.md` 与 prompt 同源） | 14,020 B | 7,913 B | ≤ 7,500 B（测试 ≤ 8 KB） |
| 预置 `business-service.mjs` | 53,922 B | 15,470 B | ≤ 15,000 B（测试 ≤ 16 KB） |
| 内嵌 fallback（gzip+base64） | 未压缩 JSON | — | 仅运行时必需字段 |
| 预置文件数 / binding 数 | 17 / 7 | 17 / 7 | 不变 |
| 模型待写文件数 | 6 | 6 | 6 |

离线预检自检：

| 检查项 | 结果 |
| --- | --- |
| 预置文件数 | 20 |
| 迁移字节与契约 SQL 一致 | ✅ |
| `inputs/brief.md` 大小 | 5,810 B |
| 模型侧文件数 | 3 |
| 全部预置路径通过写入边界 | ✅ |
| `AISEP_DSH_EFFORT=low` / `MAX_REPAIRS=1` / 0 Multi-Agent | ✅ |

## 3. 预置文件读取次数（反向验证纪律）

| 分类 | Step 2 | 路线 A | A-lite |
| --- | --- | --- | --- |
| `seeded-reads`（读取任何已预置文件） | 6 | 12 | 5 |
| `read-inputs`（读取 inputs/ 与 instructions/） | 26 | 0 | 0 |
| `rdl-write`（重写 service/contract） | 0 | 0 | 5 |
| `rdl-read`（执行/读取 service） | 6 | 5 | 1 |
| `app-backend` | 6 | 9 | 7 |
| `app-frontend` | 0 | 2 | 2 |
| `tests-smoke` | 3 | 4 | 1 |
| `other` | 18 | 2 | 0 |
| **合计** | 59 | 22 | 16 |

前 6 条工具调用样本（脱敏、截断）：

- `appBackend` — `New-Item -ItemType Directory -Force -Path application/public, tests | Out-Null; Get-Location | Select-Object -ExpandProperty Path"}`
- `rdlWrite` — `$in = Join-Path $env:TEMP 'aisep_probe_in.json'; $out = Join-Path $env:TEMP 'aisep_probe_out.json'; $req = @{ kind='command'; id='action.topic.create'`
- `rdlWrite` — `$in = Join-Path $env:TEMP 'aisep_probe_in2.json'; $out = Join-Path $env:TEMP 'aisep_probe_out2.json'; $req = @{ kind='command'; id='action.topic.creat`
- `rdlWrite` — `$variants = @( @{name='flatworld_nested'; world=@{ 'field.topic.rows'=@(); 'field.reply.rows'=@() }; input=@{create=@{topicId='t1';title='Hello';body=`
- `rdlWrite` — `$in = Join-Path $env:TEMP 'aisep_probe_q_in.json'; $out = Join-Path $env:TEMP 'aisep_probe_q_out.json'; $req = @{ kind='query'; id='query.topic.list';`
- `rdlWrite` — `$cases = @( @{name='dup'; kind='command'; id='action.topic.create'; world=@{ 'field.topic.rows'=@(@{topicId='t1';title='x';body='y';authorName='z'}); `

## 4. `B-01`–`B-04`（必须保持 4/4）

| 用例 | 结果 | 失败断言 |
| --- | --- | --- |
| `B-01` | ✅ 通过 | — |
| `B-02` | ✅ 通过 | — |
| `B-03` | ✅ 通过 | — |
| `B-04` | ✅ 通过 | — |

合计 **4/4**（含停服与同库重启持久化验证，未手工修改生成应用源码）。

## 5. 离线门禁与全量回归

- 离线预检：**PASSED**（exit 0），测试 19/19，fail 0，墙钟 0m24s；0 次真实模型请求。
- 全量回归：`npm test`（`code/`）exit 0，tests 657 / pass 656 / **fail 0** / skipped 1，墙钟 3m00s。

## 6. 本数据根每次 A2 运行

| run | 状态 | 开始时间 | 错误 |
| --- | --- | --- | --- |
| `r_mxkiw4zp_4e28` | `failed` | 2026-12-12T14:41:23.269Z | `DeepSeek process exit or observed Windows descendant cleanup could not be confirmed; retain the workspace execution lease.` |
| `r_mxkjbbxt_913c` | `failed` | 2026-12-12T14:53:12.113Z | `DeepSeek process exit or observed Windows descendant cleanup could not be confirmed; retain the workspace execution lease.` |
| `r_mxkjtuci_702c` | `failed` | 2026-12-12T15:07:35.778Z | `Independent implementation checks failed: application-delivery.` |
| `r_mxkkasl2_6953` | `failed` | 2026-12-12T15:20:46.646Z | `DeepSeek process exit or observed Windows descendant cleanup could not be confirmed; retain the workspace execution lease.` |
| `r_mxkkp5xw_bf16` | `completed` | 2026-12-12T15:31:57.140Z | — |
| `r_mxkl36hu_0c3e` | `completed` | 2026-12-12T15:42:51.042Z | — |

## 7. 与冻结 B 组基线的对比（路线 B 的起点）

| 组别 | A2 回合 | 墙钟 | Total tokens | `B-01`–`B-04` |
| --- | --- | --- | --- | --- |
| A 组 · 路线 A-lite | 17 | 6m15s | 296,374 | 4/4 |
| B 组 · DSH 直出基线（`20261212-124000`，未重跑） | 1 会话 | 1m01s | 86,266 | 4/4 |
| 倍率（A2 / B） | — | 6.14× | 3.44× | — |

## 8. 边界与可复现性

- **手术 1（速查卡）**：简报新增「Pre-seeded exports and return contracts」，逐字给出 `command`/`query` 的 `status` 枚举（`allowed`/`denied`，绝无 `applied`）、`db.mjs`/`auth.mjs`/`handleApiRequest` ctx/`manage.mjs`/`auth.js` 的签名，以及 Windows ESM 规则（相对路径或 `pathToFileURL()`）。
- **手术 2（压缩）**：简报去掉 `sourceRefs`、`nullable/nonEmpty` 默认值、完整 projection AST 与冗余表格；`business-service.mjs` 的内嵌 fallback 改为 gzip+base64 的运行时最小规格（仅 `entities/roles/actions/constraints/queries`），并精简解释器源码。
- **手术 3（纪律）**：`scaffoldSeeded=true` 时提示词明确「NEVER read a pre-seeded file / `../inputs` / `../instructions`」，要求 2–4 批写完 6 个文件后只跑一次 `tests/run-checks.mjs` 与一次合并 smoke；非 V3 路径保持旧 Prompt 不变。
- **同条件**：`--a2-replay` 复用 `20261212-124000` 的 Round-2 冻结草稿，`0` 次 A1a / `0` 次 S2 LLM / `0` 次 B 组重跑 / `0` 次手动 Retry。A2 安全上限在最后一次尝试放宽到 18 分钟（见"预算口径"），模型自身用时单列。
- **可复现**：`node run.mjs --offline --group-a-only --fast-confirm --step2-scaffold`；`node run.mjs --route-a-lite --a2-replay --source-project=<id>`；`node run.mjs --receipt-route-a-lite`。
- **工件**：`code/data/tier0-route-a-lite-20261212-124000/` 下为 `route-a-contract.json`、`a-result.json`、`acceptance/A/summary.json`、`npm-test.json`、`logs/a2-replay.events.jsonl` 与 `aisep-a2-replay/`。
