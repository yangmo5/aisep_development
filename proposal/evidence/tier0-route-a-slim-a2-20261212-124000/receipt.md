# Tier 0 路线 A 回执 · 预置语义 RDL 服务 + 自包含内联简报（同一冻结 Round-2 草稿）

**Run ID**：`20261212-124000`（标签 `tier0-route-a-slim-a2`）
**执行时间**：2026-12-12T13:59:06.945Z → 2026-12-12T14:07:20.116Z
**执行方案**：[2026-12-12-route-a-a2-turn-token-slimming-plan.md](../../2026-12-12-route-a-a2-turn-token-slimming-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（与锁定规格一致）
**Node / OS**：v24.15.0 · win32
> 注：本次路由根没有独立 `manifest.json`（A2 复算入口不写 manifest）；冻结规格哈希与 Node/OS 取自同一冻结规格的 Step 2 manifest（同一 `5ea149a9…` 指纹）。

> **同条件对照**：与 Step 2 完全同一份冻结 Round-2 Tier 0 草稿（`p_20261212_6fc3f4`），`0` 次 A1a、`0` 次 S2 LLM、`0` 次 B 组重跑、`0` 次手动 Retry；A2 = `deepseek-v4-flash / low`，`AISEP_DSH_MAX_REPAIRS=1`，A2 上限 10 分钟。
> **脱敏**：只含结构化计数、分类与结论，不含密钥、密码、Cookie 或原始模型输出。

## 1. 路线 A 目标 vs 实测

| 指标 | Step 2（同草稿） | 路线 A 实测 | 方案目标 | 达标 |
| --- | --- | --- | --- | --- |
| A2 assistant 回合 | 51 | 23 | <= 18 | ❌ |
| A2 工具调用总数 | 59 | 22 | — | — |
| A2 墙钟 | 7m26s | 5m39s | <= 3m00s | ❌ |
| A2 Total tokens | 3,592,550 | 947,961 | <= 600,000 | ❌ |
| `B-01`–`B-04` | 4/4 | 4/4 | `4/4` | ✅ |

- A2 阶段：`completed`，harness attempts 1；模型/effort = `deepseek-v4-flash / low`。
- A2 attempt：status=`completed`、verified=`true`、revision=`rev_001`。
- 部署：status=`running`、url=`http://127.0.0.1:58309`、revision=`rev_001`。

### 执行尝试（本数据根每一次 A2 运行）

| run | 状态 | 开始时间 | 错误 |
| --- | --- | --- | --- |
| `r_mxkhe61d_edcb` | `failed` | 2026-12-12T13:59:25.201Z | `scaffoldSeeded is not defined` |
| `r_mxkhezg2_c7d3` | `failed` | 2026-12-12T14:00:03.314Z | `scaffoldSeeded is not defined` |
| `r_mxkhgkrr_d9a4` | `completed` | 2026-12-12T14:01:17.607Z | — |

> 早于成功运行的两条是 harness 装配缺陷（`scaffoldSeeded is not defined`）：在**任何模型调用之前**失败，`0` tokens、`0` 工具调用；修复装配后重跑得到本回执的实测运行，失败运行未产生 A2 成本。

### 未达方案目标的原因（实测归因）

| 残留成本项 | 实测 | 结论 |
| --- | --- | --- |
| 每回合复读的上下文（cache read / 回合） | 38,394 tokens | A2 的 Token 由“回合数 × 每回合上下文”决定；预置与内联简报已把回合压到 23，此时**每回合约 3.8 万 tokens 的固定上下文**成为主导项。 |
| 工具调用结构 | 22 次（read-inputs 0 / rdl-write 0） | 方案要消灭的三类浪费（找路读输入、手写语义引擎、手算合同哈希）已全部为 0。 |
| 剩余回合构成 | app-backend 9 / app-frontend 2 / tests-smoke 4 / rdl-read 5 / other 2 | 剩余回合全部是“写 6 个业务文件 + 自检”；app-frontend 只有 2 次，说明模型把两个前端文件合批写了。 |

> 要把 A2 进一步压到 `<= 600K` / `<= 18` 回合 / `<= 3m`，下一步不是继续削预置范围，而是**缩小每回合的固定上下文**（例如把 24 KB 的通用指令块按 seeded 场景裁成 ~6 KB、或把 14 KB 内联简报压到 6 KB 以内）并进一步合批写文件；这属于新一步的范围，本步不擅自扩大。

## 2. A2 工具调用分类（同一冻结草稿）

| 分类 | Step 2 次数 | 路线 A 次数 | 变化 |
| --- | --- | --- | --- |
| `read-inputs`（读大 JSON / brief / instructions） | 26 | 0 | -26 |
| `rdl-write`（重写 business-service / contract） | 0 | 0 | 0 |
| `rdl-read`（只读已预置服务/合同） | 6 | 5 | -1 |
| `app-backend`（application/lib 等） | 6 | 9 | +3 |
| `app-frontend`（application/public） | 0 | 2 | +2 |
| `tests-smoke`（run-checks / migrate / login / server） | 3 | 4 | +1 |
| `other` | 18 | 2 | -16 |
| **合计** | 59 | 22 | -62.7% |

> 口径：分类由两侧 `attempt-1/provider-events.jsonl` 中同一分类器逐条计算。文件目标优先于偶然提及：写 `tests/run-checks` → `tests-smoke`，写 `application/public/**` → `app-frontend`，写 `application/lib/**` → `app-backend`；只有在**写入目标是** `business-service.mjs` / `generated-contract.json` 时才算 `rdl-write`（执行或读取该服务只算 `rdl-read`）；`read-inputs` 仅命中 `inputs/`、brief、specification、instructions 等输入侧读取。两侧规则完全一致，因此可比。

## 3. 回合 / 墙钟 / Token 降幅

| 指标 | Step 2 | 路线 A | 变化 | 倍数 |
| --- | --- | --- | --- | --- |
| A2 assistant 回合 | 51 | 23 | -54.9% | 2.22× |
| A2 工具调用 | 59 | 22 | -62.7% | 2.68× |
| A2 墙钟 | 7m26s | 5m39s | -23.9% | 1.31× |
| A2 Input tokens | 84,171 | 35,024 | -58.4% | 2.40× |
| A2 Output tokens | 44,571 | 29,865 | -33.0% | 1.49× |
| A2 Cache read tokens | 3,463,808 | 883,072 | -74.5% | 3.92× |
| A2 Total tokens | 3,592,550 | 947,961 | -73.6% | 3.79× |

## 4. `B-01`–`B-04`（必须保持 4/4）

| 用例 | 结果 | 失败断言 |
| --- | --- | --- |
| `B-01` | ✅ 通过 | — |
| `B-02` | ✅ 通过 | — |
| `B-03` | ✅ 通过 | — |
| `B-04` | ✅ 通过 | — |

合计 **4/4**（含停服与同库重启持久化验证，未手工修改生成应用源码）。

## 5. A-1 / A-2 落地证据（同一草稿）

| 项 | 实测值 |
| --- | --- |
| 预置的 `rdl/generated/business-service.mjs` | 53,922 字节（编译后 AST 解释器） |
| 预置的 `generated-contract.json` | 17 个文件的精确 SHA-256 + 7 个 binding |
| 内联简报大小（`inputs/brief.md` 与 prompt 同源） | 14,020 字节 |
| 模型侧仍需编写的文件数 | 6 |
| A2 工作区 application/ 文件数 | 15 |
| 导入的 business-service.mjs 字节 = 预置字节 | 53,922 字节 → ✅ 未被改写 |
| 导入的 generated-contract.json 字节 | 14,067 字节（预置基准未记录，见 contract 文件的 exact digest） |

前 6 条工具调用样本（脱敏、截断）：

- `appBackend` — `$ErrorActionPreference = 'Stop' $root = (Get-Location).Path $lib = Join-Path $root 'application/lib' $pub = Join-Path $root 'application/public' $test`
- `appBackend` — `$ErrorActionPreference = 'Stop' $root = (Get-Location).Path $lib = Join-Path $root 'application/lib' $http = @' import { CSRF_HEADER } from './auth.mj`
- `other` — `$ErrorActionPreference = 'Stop' $root = (Get-Location).Path $pub = Join-Path $root 'application/public' $html = @' <!doctype html> <html lang=\"en\"> `
- `appBackend` — `$ErrorActionPreference = 'Stop' $root = (Get-Location).Path $tests = Join-Path $root 'tests' $test = @' import assert from 'node:assert/strict'; impor`
- `testsSmoke` — `node tests/run-checks.mjs"}`
- `testsSmoke` — `$ErrorActionPreference = 'Stop' $p = 'tests/run-checks.mjs' $c = Get-Content -LiteralPath $p -Raw $c = $c.Replace(\"import { fileURLToPath } from 'nod`

## 6. 离线门禁与全量回归

- 离线预检：**PASSED**（exit 0），测试 19/19，fail 0，墙钟 0m10s；0 次真实模型请求。
- 全量回归：`npm test`（`code/`）exit 0，tests 657 / pass 656 / **fail 0** / skipped 1，墙钟 2m49s；含 `agent-v1/tests/route-a-rdl-service.test.mjs`（5 用例：预置服务子进程协议、contract 哈希、V1→V2 非覆盖、内联 prompt 清理、写入边界）。

## 7. 与冻结 B 组基线的最终对比（路线 B 的起点）

| 组别 | A2 回合 | 墙钟 | Total tokens | `B-01`–`B-04` |
| --- | --- | --- | --- | --- |
| A 组 · 路线 A（本轮 A2） | 23 | 5m39s | 947,961 | 4/4 |
| B 组 · DSH 直出基线（`20261212-124000`，未重跑） | 1 会话 | 1m01s | 86,266 | 4/4 |
| 倍率（A2 / B） | — | 5.56× | 10.99× | — |

## 8. 边界与可复现性

- **A-1**：`application-scaffold-seeder.mjs` 由编译后的 `model` + `queryModule` 派生零依赖 AST 解释器；服务优先读取 `../../application/native/specification.json`（V3 原生发布），否则使用内嵌的同一份规格。`generated-contract.json` 由平台按已预置字节写出精确 `path/sha256/bytes`，模型不需要也不允许重算。
- **A-2**：`buildHarnessInstructions` 在 `scaffoldSeeded` 时内联完整简报（SQL DDL、actions/queries/AST 契约、已预置模块与 `handleApiRequest` 签名、6 个待写文件），路径改为 `../inputs` / `../instructions`，并删除强迫读取 6 个大 JSON、读 instructions、手写 `business-service.mjs` / `generated-contract.json` 的旧指令；未预置时保持旧 Prompt 不变。
- **同条件**：`--a2-replay` 直接复用 `20261212-124000` 的 Round-2 冻结草稿，`0` 次 A1a / `0` 次 S2 LLM / `0` 次 B 组重跑 / `0` 次手动 Retry；A2 上限 `10` 分钟。
- **可复现**：`node run.mjs --offline --group-a-only --fast-confirm --step2-scaffold` 重跑离线门禁；`node run.mjs --route-a --a2-replay --source-project=<id>` 重跑本轮 A2；`node run.mjs --receipt-route-a` 重生成回执。
- **工件**：`code/data/tier0-route-a-slim-a2-20261212-124000/` 下为 `manifest.json`、`route-a-contract.json`、`a-result.json`、`acceptance/A/summary.json`、`npm-test.json`、`logs/a2-replay.events.jsonl` 与 `aisep-a2-replay/`。
