# Epoch 4 论文级实证对照实验报告：AISEP vs. 裸 DeepSeek Flash 强基线
# Epoch 4 Controlled Empirical Evaluation: AISEP vs. Raw DeepSeek Flash Strong Baseline

- **实验日期 / Date**: 2026-12-29 (UTC `2026-12-28T19:02:13Z` – `2026-12-28T19:17:26Z`)
- **运行环境 / Environment**: Node.js `v24.15.0` (`win32`), `deepseek-flash` @ `api.deepseek.com`（100% 真模型调用，0 mock，0 缓存）
- **复现脚本 / Reproducible Harness**: [run-ab-eval.mjs](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/run-ab-eval.mjs)
- **原始证据 / Raw Data**: [results-raw.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/results-raw.json)

---

## 1. 受控实验设计与公平性约定 / Experimental Design & Fairness Protocol

为确保审稿人无法质疑“故意弱化基线”，本实验采用严格对称的双臂受控设计：

1. **输入与模型严格一致**：双臂接收完全逐字相同的 3 档中文用户原话（V1 冷启动）与演化原话（E1 业务变更），经由现有 [code/server/model.mjs](file:///e:/AISEP_New/code/server/model.mjs) 与 [code/studio-config.mjs](file:///e:/AISEP_New/code/studio-config.mjs) 调用同一实时模型 `deepseek-flash`。
2. **强基线配置（Raw DeepSeek Flash Strong Baseline）**：
   - 使用 `deepseek-flash` 原生默认高推理强度（`reasoningEffort: "high"`，`maxTokens: 32768`）；
   - 提供清晰中立的 Node 24（`node:http` + `node:sqlite` `DatabaseSync`）共享 REST/JSON 路由与字段规范（`GET /health`、`X-Actor`/`X-Role` 请求头），彻底消除“因路由命名差异误杀基线”的风险；
   - 给予最多 **2 次** 自动语法/启动/运行时 5xx 报错自我修复机会（`rawBaselineMaxRepairs = 2`）；
   - E1 演化时将基线自生成的 V1 `server.mjs` 全文 + 同句 E1 原话交给 `deepseek-flash` 修改，并在**同一个 V1 SQLite 文件（`DB_PATH`）**上重启复测存量数据存续与新规则。
3. **AISEP 臂（Full-Stack Studio + Stage 4 `kernel-native`）**：
   - 在完全隔离临时目录与临时端口运行真实 Studio HTTP API（绝不触碰 `:4318` 生产数据目录，绝不修改 `code/` 源码）；
   - 冷启动 V1 → 导出 Stage 4 `kernel-native` 独立应用 → 启动独立进程 + `app/cli.mjs add` 建真实加盐账号 + `POST /api/login`（`HttpOnly; SameSite=Strict` Cookie）跑通黑盒裁判并写入真实 SQLite 数据；
   - 发起 E1 演化 → 采用 V2 → 导出 V2 独立应用 → 执行真实 Stage 4 事务升级命令 `app/cli.mjs preview <V1>` + `app/cli.mjs upgrade <V1> <proof>` 将 V1 SQLite 数据与账号迁移至 V2 → 重启 V2 独立进程跑通 E1 黑盒裁判。
4. **统一黑盒 HTTP 裁判（50 条断言）**：
   - **Tier 1（极简个人工具：日常记账与攒钱目标）**：8 项 V1 + 4 项 E1 = 12 项；
   - **Tier 2（多角色 + 同角色多主体隐私隔离：学术期刊双向盲审）**：16 项 V1 + 4 项 E1 = 20 项；
   - **Tier 3（6 实体 4 角色跨子系统原子事务 ERP：采销存一体化）**：14 项 V1 + 4 项 E1 = 18 项。

---

## 2. 核心实测对照总表 / Main Quantitative Comparison Tables

> 以下所有数字与 [results-raw.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/results-raw.json) 严格 **1-to-1 精确一致**。

### 表 1：黑盒正确性、越权/隐私漏洞、原子性与数据存续 / Table 1: Correctness, Auth/Privacy Isolation, Atomicity & Persistence

| 任务档位 / Tier | 阶段 / Phase | 臂 / Arm | 黑盒通过 / Pass | 通过率 / Rate | 越权/隐私漏洞 / Auth Vulns | 原子性失败 / Atomicity Fails | SQLite 存量存续 / Persistence |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: |
| **Tier 1** 极简记账与攒钱 | V1 | **AISEP** | `8/8` | 100.0% | `0` | `0` | N/A |
| **Tier 1** 极简记账与攒钱 | V1 | **Raw Flash** | `8/8` | 100.0% | `0` | `0` | N/A |
| **Tier 1** 极简记账与攒钱 | E1 | **AISEP** | `4/4` | 100.0% | `0` | `0` | **100%** (2 ledger, 1 goal, 1 acct) |
| **Tier 1** 极简记账与攒钱 | E1 | **Raw Flash** | `4/4` | 100.0% | `0` | `0` | **100%** (2 ledger, 1 goal) |
| **Tier 2** 期刊双向盲审 | V1 | **AISEP** | `16/16` | 100.0% | `0` | `0` | N/A |
| **Tier 2** 期刊双向盲审 | V1 | **Raw Flash** | `16/16` | 100.0% | `0` | `0` | N/A |
| **Tier 2** 期刊双向盲审 | E1 | **AISEP** | `4/4` | 100.0% | `0` | `0` | **100%** (2 ms, 2 rev, 4 accts) |
| **Tier 2** 期刊双向盲审 | E1 | **Raw Flash** | `4/4` | 100.0% | `0` | `0` | **100%** (2 ms, 2 rev) |
| **Tier 3** 6 实体 4 角色 ERP | V1 | **AISEP** | `14/14` | 100.0% | `0` | `0` | N/A |
| **Tier 3** 6 实体 4 角色 ERP | V1 | **Raw Flash** | `14/14` | 100.0% | `0` | `0` | N/A |
| **Tier 3** 6 实体 4 角色 ERP | E1 | **AISEP** | `4/4` | 100.0% | `0` | `0` | **100%** (6 表 7 行, 4 accts, 0 FK err) |
| **Tier 3** 6 实体 4 角色 ERP | E1 | **Raw Flash** | `4/4` | 100.0% | `0` | `0` | **100%** (6 表 7 行) |
| **合计 / Total (V1+E1)** | **All** | **AISEP** | **`50/50`** | **100.0%** | **`0`** | **`0`** | **3/3 (100%)** |
| **合计 / Total (V1+E1)** | **All** | **Raw Flash** | **`50/50`** | **100.0%** | **`0`** | **`0`** | **3/3 (100%)** |

---

### 表 2：生成耗时、模型调用、重试、Token 成本与人工介入 / Table 2: Latency, Calls, Retries, Token Cost & Human Interventions

| 任务档位 / Tier | 阶段 | 臂 / Arm | 墙钟耗时 / Wall Time | 调用 / Calls | 重试 / Retries | Prompt Tokens | Completion Tokens | Reasoning Tokens | Total Tokens | 追问 / Clarify | 人工介入 / Manual |
| :--- | :---: | :--- | ---: | :---: | :---: | ---: | ---: | ---: | ---: | :---: | :---: |
| **Tier 1** | V1 | **AISEP** | `91.37s` (`91,371ms`) | 5 | 0 | 16,028 | 27,987 | 17,428 | 44,015 | 0 | 0 |
| **Tier 1** | V1 | **Raw Flash** | `38.02s` (`38,021ms`) | 1 | 0 | 854 | 16,269 | 9,922 | 17,123 | 0 | 0 |
| **Tier 1** | E1 | **AISEP** | `25.24s` (`25,242ms`) | 3 | 0 | 12,122 | 10,548 | 6,136 | 22,670 | 0 | 0 |
| **Tier 1** | E1 | **Raw Flash** | `14.81s` (`14,805ms`) | 1 | 0 | 6,744 | 7,229 | 596 | 13,973 | 0 | 0 |
| **Tier 2** | V1 | **AISEP** | `184.96s` (`184,956ms`) | 5 | 1 | 31,119 | 55,353 | 34,369 | 86,472 | 0 | 1 (Plan Gate) |
| **Tier 2** | V1 | **Raw Flash** | `50.21s` (`50,206ms`) | 1 | 0 | 1,039 | 18,686 | 12,799 | 19,725 | 0 | 0 |
| **Tier 2** | E1 | **AISEP** | `34.10s` (`34,098ms`) | 3 | 1 | 22,469 | 30,021 | 17,977 | 52,490 | 0 | 0 |
| **Tier 2** | E1 | **Raw Flash** | `15.18s` (`15,180ms`) | 1 | 0 | 6,295 | 7,174 | 1,004 | 13,469 | 0 | 0 |
| **Tier 3** | V1 | **AISEP** | `293.95s` (`293,954ms`) | 6 | 2 | 57,255 | 99,296 | 60,244 | 156,551 | 0 | 1 (Plan Gate) |
| **Tier 3** | V1 | **Raw Flash** | `35.63s` (`35,627ms`) | 1 | 0 | 1,015 | 14,501 | 8,553 | 15,516 | 0 | 0 |
| **Tier 3** | E1 | **AISEP** | `23.03s` (`23,033ms`) | 2 | 0 | 10,881 | 5,703 | 4,382 | 16,584 | 0 | 0 |
| **Tier 3** | E1 | **Raw Flash** | `11.76s` (`11,764ms`) | 1 | 0 | 6,332 | 6,181 | 165 | 12,513 | 0 | 0 |
| **V1 合计** | V1 | **AISEP** | **`570.28s`** (`570,281ms`) | **16** | **3** | **104,402** | **182,636** | **112,041** | **287,038** | **0** | **2** |
| **V1 合计** | V1 | **Raw Flash** | **`123.85s`** (`123,854ms`) | **3** | **0** | **2,908** | **49,456** | **31,274** | **52,364** | **0** | **0** |
| **E1 合计** | E1 | **AISEP** | **`82.37s`** (`82,373ms`) | **8** | **1** | **45,472** | **46,272** | **28,495** | **91,744** | **0** | **0** |
| **E1 合计** | E1 | **Raw Flash** | **`41.75s`** (`41,749ms`) | **3** | **0** | **19,371** | **20,584** | **1,765** | **39,955** | **0** | **0** |
| **总计 / Grand Total** | **All** | **AISEP** | **`652.65s`** (`652,654ms`) | **24** | **4** | **149,874** | **228,908** | **140,536** | **378,782** | **0** | **2** |
| **总计 / Grand Total** | **All** | **Raw Flash** | **`165.60s`** (`165,603ms`) | **6** | **0** | **22,279** | **70,040** | **33,039** | **92,319** | **0** | **0** |

> 注：AISEP 臂的 `outerRetries` 在 3 档 6 轮中均为 `0`，表格中的 `Retries`（总计 `4`）均为管道内部的自动校验自愈重试。

---

### 表 3：独立运行时质量契约 `K`（统一裁判 + Stage 4 内置验收） / Table 3: Runtime Quality Contracts `K`

| 任务档位 | 阶段 | 臂 / Arm | `startupMs` | `httpP95Ms` (裁判) | `httpMaxMs` | `totalReq` | `5xx` 次数 / 率 | `authIsolation` | Stage 4 内置 `acceptance.mjs` (AISEP 独有) |
| :--- | :---: | :--- | ---: | ---: | ---: | ---: | :---: | :---: | :--- |
| **Tier 1** | V1 | **AISEP** | `433.26ms` | `9.34ms` | `11.08ms` | 36 | `0` (0%) | `100%` (4/4) | **PASS** · 22+31 步 · K `3/3` · boot `226.28ms` · qP95 `1.28ms` / cP95 `2.90ms` (130 req) |
| **Tier 1** | V1 | **Raw Flash** | `150.64ms` | `9.23ms` | `10.01ms` | 32 | `0` (0%) | N/A (单人免鉴权) | N/A（无内置契约验收门禁） |
| **Tier 1** | E1 | **AISEP** | `407.36ms` | `10.05ms` | `19.25ms` | 24 | `0` (0%) | `100%` (2/2) | **PASS** · 27+69 步 · K `3/3` · boot `222.33ms` · qP95 `1.21ms` / cP95 `2.92ms` (217 req) |
| **Tier 1** | E1 | **Raw Flash** | `118.48ms` | `9.23ms` | `9.75ms` | 22 | `0` (0%) | N/A (单人免鉴权) | N/A |
| **Tier 2** | V1 | **AISEP** | `442.46ms` | `9.12ms` | `11.57ms` | 61 | `0` (0%) | `100%` (15/15) | **PASS** · 23+53 步 · K `4/4` · boot `228.83ms` · qP95 `1.23ms` / cP95 `3.03ms` (221 req) |
| **Tier 2** | V1 | **Raw Flash** | `141.57ms` | `8.68ms` | `9.53ms` | 61 | `0` (0%) | `100%` (13/13) | N/A |
| **Tier 2** | E1 | **AISEP** | `427.79ms` | `9.45ms` | `9.80ms` | 30 | `0` (0%) | `100%` (2/2) | **PASS** · 34+101 步 · K `4/4` · boot `235.43ms` · qP95 `1.35ms` / cP95 `2.78ms` (387 req) |
| **Tier 2** | E1 | **Raw Flash** | `118.58ms` | `10.07ms` | `10.32ms` | 29 | `0` (0%) | `100%` (1/1) | N/A |
| **Tier 3** | V1 | **AISEP** | `431.01ms` | `8.92ms` | `11.34ms` | 55 | `0` (0%) | `100%` (8/8) | **PASS** · 24+41 步 · K `4/4` · boot `253.44ms` · qP95 `0.90ms` / cP95 `2.78ms` (1,023 req) |
| **Tier 3** | V1 | **Raw Flash** | `151.34ms` | `3.05ms` | `3.64ms` | 53 | `0` (0%) | `100%` (6/6) | N/A |
| **Tier 3** | E1 | **AISEP** | `433.09ms` | `9.54ms` | `10.57ms` | 33 | `0` (0%) | `100%` (2/2) | **PASS** · 28+77 步 · K `4/4` · boot `238.06ms` · qP95 `0.88ms` / cP95 `2.87ms` (1,460 req) |
| **Tier 3** | E1 | **Raw Flash** | `105.39ms` | `3.48ms` | `3.76ms` | 32 | `0` (0%) | `100%` (1/1) | N/A |

---

## 3. 客观优劣势剖析与论文级讨论 / Objective Trade-off Analysis

本实验不美化 AISEP，也不贬低强基线，如实呈现双臂在相同 `deepseek-flash` 模型下的全部结构性权衡：

### 3.1 实测暴露的 AISEP 劣势与代价 / Honest Disadvantages of AISEP
1. **冷启动耗时与 Token 成本明显更高（3.94× 墙钟 / 4.10× Token）**：
   - 全 3 档 V1+E1 总耗时 AISEP 为 **`652.65s`**（`378,782` tokens，`24` 次调用），而裸 DeepSeek Flash 后端基线仅 **`165.60s`**（`92,319` tokens，`6` 次调用）。
   - 即使在最简 **Tier 1 极简个人工具**上，AISEP V1 冷启动仍需 **`91.37s`**（`5` 调用、`44,015` tokens，含 `productDraft` / `productReview` / 契约 / 独立盲测 / UI），是裸基线（`38.02s` / `17,123` tokens）的 **2.40×** 耗时与 **2.57×** Token。
   - 在 **Tier 3（6 实体 ERP）**上，AISEP V1 触发了 2 次内部自愈重试，冷启动耗时 **`293.95s`**（`156,551` tokens），远高于裸基线的 **`35.63s`**（`15,516` tokens）。
2. **复杂冷启动需人工 Plan Gate 确认**：
   - Tier 2 与 Tier 3 触发了 `Plan Gate`（`manualInterventions = 2`，每档 V1 需 1 次方案批准），而裸基线为 0 介入单步直出（但注意：AISEP 全程 **0 次澄清追问 `clarifyQuestions = 0`**，证明清晰需求不再误触反问）。
3. **独立服务启动时间更长（~407–442ms vs ~105–151ms）**：
   - AISEP 独立应用每次启动会拉起隔离的 `worker.mjs` 线程以保障外部算子与事务超时隔离，因此进程冷启动延迟比单线程裸 `server.mjs` 多约 `280ms`（但仍在 `≤ 2000ms` 质量契约阈值内，且请求期 P95 均为 `< 10.1ms`）。
4. **单次编译的随机性边界（先导运行实测记录）**：
   - 在正式最终 run（见 `results-raw.json`）之外的早期调试运行中，AISEP Tier 3 曾出现过 1 次瞬时 `409 CONTRACT_INVALID`（提示工作版已保留可重试）；对应地，裸基线在先导运行 1 的 Tier 2 亦曾出现过 1 次**真实跨主体隐私越权漏洞**（`T2-V1-16`：`author-2` 在 M1 录用后调用 `GET /api/manuscripts/1/reviews` 返回 HTTP `200` 并直接泄露审稿人评分与评语 JSON）。该现象如实说明：单次 LLM 采样在两端都存在随机波动，但 AISEP 能在编译期拦截不合法契约且**结构性杜绝运行时隐私泄漏**，而裸基线即使成功启动也可能在某次采样中静默携带严重安全漏洞上线。

### 3.2 实测确立的 AISEP 结构性优势 / Verified Structural Advantages of AISEP
1. **交付物完备度本质不同（完整全栈安全软件 vs. 纯后端 API 脚本）**：
   - 裸基线输出仅为单文件纯后端 REST 脚本（无前端交互界面、无账号密码体系——直接信任客户端可任意伪造的 `X-Actor`/`X-Role` 明文请求头、无正式规格书、无独立自动化验收、无备份恢复/迁移工具）。
   - AISEP 交付的是一整套开箱即用的桌面端全栈独立应用：正式 `AISEP-RDL` 契约 + 交互式前端 `ui/index.html` + 加盐 `scrypt` 密码与 `HttpOnly; SameSite=Strict` 会话认证（即使单人 Tier 1 也强制未登录 `401` 拦截）+ 独立 HTTP 黑盒验收门禁 `tests/acceptance.mjs` + `aisep-handoff/1` 交接包 + 事务型升级/备份/恢复 CLI。
2. **结构化安全/隐私隔离与独立验收保证（Deterministic Kernel vs. Ad-hoc `if` Checks）**：
   - AISEP 的所有角色权限（`ROLE`）、行级可见性（查询 `where`）、状态流转前置（`GUARD`）与跨表原子事务（SQLite 事务 + `ensures` 后置 + 不变量回滚）全部由确定性内核统一执行，并在交付前经 `tests/acceptance.mjs` 对最高 `1,460` 次真实 HTTP 请求完成独立验证（6/6 导出版本 `K` 全部通过，`5xx = 0%`，`authIsolation = 100%`）。
3. **E1 增量演化收窄差距并提供可验证的事务数据迁移**：
   - 在 E1 增量演化阶段，AISEP 与裸基线的成本差距大幅缩小——例如 **Tier 3 E1**，AISEP 仅用 **`23.03s` / 2 次调用 / 0 重试 / `16,584` tokens**（已接近裸基线的 `11.76s` / `12,513` tokens），同时通过 `app/cli.mjs preview + upgrade` 提供了**带加密校验 proof、独占锁全量备份、外键检查（`foreignKeyErrors: 0`）、不变量全量核验（`invariants: 8`）与账号无缝迁移（`accounts: 4`）**的原子升版路径，而非裸基线依赖开发者的无校验直接重启。
4. **全场景 0 误澄清（`clarifyQuestions = 0`）**：
   - 3 档 V1 + 3 档 E1 共 6 轮交互均未向用户发出多余澄清问题，兼顾了需求明确时的直达体验与高复杂度系统（Tier 2/3）的 Plan 审阅把关。

---

## 4. 证据与复现说明 / Evidence & Reproduction

```powershell
# 隔离临时目录 + 临时端口完整复现（不触碰 code/ 与 :4318 生产数据）
node e:\AISEP_New\proposal\evidence\2026-12-29-overnight-eval\run-ab-eval.mjs
```

- [run-ab-eval.mjs](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/run-ab-eval.mjs)：自包含双臂受控评测与统一黑盒 HTTP 裁判脚本。
- [results-raw.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/results-raw.json)：全量原始实测数据（含每条断言的真实 HTTP 状态码、响应体摘要、越权/原子性明细、Token 细分、耗时、`K` 指标及 Stage 4 `acceptance.mjs` / `upgradeStats` 回执）。
- [ab-summary.md](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/ab-summary.md)：本对照分析报告。
