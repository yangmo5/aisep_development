# AISEP 通宵自进化晨间战报（2026-12-29 · Epochs 0–5）

> **一句话成果**：从基线 `d851ce20` 出发历经 5 轮真模型闭环自进化，清零 `p_20261228_796a40` 全部 **10 项真实缺陷（D1–D10）**，将 8 实体 Mega-ERP 冷启动从 `309.5s / 6 次重试` 压缩至 **`143.6s / 0 重试`**、`pipeline.mjs` 瘦身至 **`830` 行**，跑通 **4 类异构业务与 10 实体 4 子系统集团 ERP**，产出可复现的 **3 档论文级 A/B 对照实证**，真机打通并修复 **轨道 B 5 项核心缺陷（TB-1/2/3/4/8）**，最终实现全量 `npm test` **`1231/1231 PASS`（0 FAIL）** 与真 Chromium 1440×900 / 1280×800 终审全绿。

---

## 1. 早起 3 分钟验货总览

- **回滚安全基线**：Git 标签 `pre-overnight-20261229`（指向 `d851ce20`），全程未触碰 `:4318` 生产数据目录与本机 `.env` 密钥，随时可一键无损回滚。
- **Studio 实时入口**：[`http://127.0.0.1:4318/`](http://127.0.0.1:4318/)（门禁 4 只读核查 `GET /` 返回 **`HTTP 200` / `881` bytes**，在线正常）。
- **推荐立即体验（点开 `p_20261228_796a40`《集团供应链与质检财务一体化平台》的 4 个瞬间）**：
  1. **顶栏对齐与深青色穿透（D1 + D8）**：进入项目即见右上角主按钮显示 `已导出 V2` 且右缘 **`0px` 溢出**（1440×900 下 `right=1424/1440`；1280×800 下 `right=1268/1280`），右侧原生原型主标题 `物料台账` 保持 E2 深青色 `#0f766e`（`rgb(15, 118, 110)`），控制台 `0` 报错、`0` 条 404。
  2. **2-hop 外键可读摘要与单行编码徽章（D6 + D7）**：切入采购/质检等关联单据视图，外键列与详情抽屉直接展开父编码可读摘要（如 `#1 · SUP-SZ-001 · MAT-MCU-32 · 30`）；全 16 视图短编码徽章 `0` 折行。
  3. **切换试用身份核验 RBAC 剪枝（D2）**：右上切换试用身份为 `sales-1`（销售员甲），依次查看「物料台账 / 仓区管理 / 供应商管理」3 个只读视图——**`0` 越权新建按钮**；切至「客户档案 / 销售出库单」则正常展示契约授权新建按钮。
  4. **展开「当前版本理解」胶囊看项目蓝图与泳道（D3 + D9）**：在中栏最新回复下点开蓝图，在展开态（3 子系统 / 8 对象 / 13 标签）与折叠态（4 标签）间切换——均 **`0` 卡片互撞、`0` 标签压卡、`0` 标签互撞、`0` 顶部左侧裁切**；切至业务泳道核对全 8 模块规则均已中文化，**`0` 裸英文 `inv_*` ID**。

### Epochs 1–5 原子提交与文件改动索引

| Epoch | Commit SHA / 状态 | 改动规模 | 核心交付内容与代表文件 |
| :---: | :---: | :---: | :--- |
| **Epoch 0** | `d851ce20` (`pre-overnight-20261229`) | 基线快照 | 8 实体 Mega-ERP `p_20261228_796a40` 实测基线与 D1–D10 缺陷清单 |
| **Epoch 1** | `e3e0e459` | 18 文件 (`+3,063 / -211`) | 清零 D1–D10 全部 10 项 UX / RBAC / 蓝图防碰撞 / 元数据与计量缺陷；新增 [overnight-epoch1.test.mjs](file:///e:/AISEP_New/code/kernel/test/overnight-epoch1.test.mjs) |
| **Epoch 2** | `bc6ca484` | 11 文件 (`+2,239 / -1,245`) | [pipeline.mjs](file:///e:/AISEP_New/code/kernel/gen/pipeline.mjs) 瘦身 1,769 → **830 行**（拆出 [ui-pipeline.mjs](file:///e:/AISEP_New/code/kernel/gen/ui-pipeline.mjs) / [contract-helpers.mjs](file:///e:/AISEP_New/code/kernel/gen/contract-helpers.mjs) / [plan-and-revise.mjs](file:///e:/AISEP_New/code/kernel/gen/plan-and-revise.mjs)）；根治 8 实体 6 次重试；收紧显式存量处置路由 |
| **Epoch 3** | `497e0c8e` | 16 文件 (`+979 / -54`) | 12 项零领域硬编码通用根因加固（`RC1–RC12`）；通过 4 类异构业务与 10 实体 4 子系统集团 ERP；新增 [overnight-epoch3.test.mjs](file:///e:/AISEP_New/code/kernel/test/overnight-epoch3.test.mjs) |
| **Epoch 4** | `50ec65e5` | 6 文件 (`+5,520 / -0`) | 产出可复现 3 档 AISEP vs 裸 DeepSeek Flash 评测与轨道 B 审计证据包（`code/` 零改动） |
| **Epoch 5** | 本次封板提交（4/4 终审门禁全绿） | 40 改 + 1 新建 (`+352 / -111` + 331 行测试) | 修复轨道 B **TB-1/2/3/4/8** 与 7 处真实代码缺陷（含 Windows/Node 24 `worker.mjs` 并发关库崩 `0xC0000409`）；清零全部陈旧断言；新增 [overnight-epoch5.test.mjs](file:///e:/AISEP_New/code/kernel/test/overnight-epoch5.test.mjs) |

---

## 2. Epoch 0 → Epoch 5 自进化前后实测曲线表

> 下表全部数字严格来自 [2026-12-29-overnight-log.md](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-log.md)、[track-b-audit.md](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/track-b-audit.md) 与 [epoch5-release-gate.json](file:///C:/Users/MoreYoung/.gemini/antigravity/brain/9eee1095-24a0-4294-8329-9ac6fa92b64b/scratch/epoch5-release-gate.json)。

| 观测维度 | Epoch 0 基线 (`d851ce20`) | 进化后终审实测（Epochs 1–5） | 变化结论与证据依据 |
| :--- | :--- | :--- | :--- |
| **D1–D10 真实缺陷** | **10 项待清零**（E2 样式未穿透、RBAC 越权按钮、蓝图碰撞、`design` 丢失、枚举英文括号、2-hop FK 不可读、徽章折行、顶栏溢出、泳道裸 ID、重试计数错） | **10/10 全部清零**（Epoch 1 拦截修复 D8 +57.3px/+11.9px 溢出，Epoch 5 双分辨率零回归） | 真实 Chromium 1440×900 & 1280×800 逐项像素/DOM 复验通过 |
| **8 实体 Mega-ERP 冷启动** | `309.5s`（模型累计 `376.1s`） / 12–13 calls / **6 次重试**（白耗 93.4s） / 峰值 `16,177` tok / 0 截断 | 墙钟 **`143.6s`**（模型累计 **`160.9s`**） / **`7 calls`** / **`0 次重试`** / 单波最大 `16,550` tok / 0 截断 | 提速 **~57%**，重试彻底归零；Stage 4 `K=9/9`、`httpP95=1.6ms` |
| **E1 局部限额演进** | 误触 **3 题澄清卡**（`9.3s–9.4s`）+ `55.9s` 编译（共 `64.9s–65.3s`） | **`0 题澄清`** / **`24.2s` 墙钟**（3 calls / 0 重试），8/8 实体与 13/14 命令哈希冻结，3/3 记录存续 | 清晰存量处置需求直达编译，E1 耗时压缩 **62.7%** |
| **`pipeline.mjs` 代码规模** | `1,769` 行（巨型单文件） | **`830` 行**（`< 900` 红线），拆出 3 个职责模块（218 / 521 / 361 行） | 11/11 导出兼容、0 循环依赖、0 npm 依赖；`domain-guard` **`6/6 PASS`** |
| **Case A（回合制裁判机）** | 未验证跨域泛化 | **PASS**：`136.98s` / 4 calls / 0 retries / 0 澄清；SQLite 12/12；Stage 4 **`K=4/4`**（P95 `168.18ms`） | 验证非 ERP 状态机与回合裁决零硬编码直通 |
| **Case B（双向盲审隐私隔离）** | 未验证同角色多主体隔离 | **PASS**：`161.68s (1 retry, 30,543 tok)` → **`96.55s`（0 retries, `15,761` tok）**；SQLite 16/16；Stage 4 **`K=4/4`**（P95 `161.36ms`） | 跨角色 + 同角色多主体隐私隔离 100% 闭环 |
| **Case C（极简个人记账与攒钱）** | 曾误触 E1 3 题澄清 + `plan-gate` | **PASS**：冷启动/E1 均 **0 澄清**、`planApproved=false`、`15,245` tok，E1 `29.58s`（存量 100% 存续）；Stage 4 V2 **`K=3/3`**（P95 `162.76ms`） | 诚实留存边界：冷启动墙钟仍为 `132.4s`（双轮 `reviewProduct` 占 `37.3s`） |
| **Case D（10 实体 5 角色 4 子系统集团 ERP）** | 首轮触 `CONTRACT_INVALID` / `UNVERIFIED_CHANGE`，峰值 `22,170` tok | **20/20 ALL PASS**：冷启动 `206.2s` / 4 waves / 9 calls / 1 retry (`6.8s low`) / 峰值 **`18,165`（`< 20K`）** / 0 截断；E1 `25s`（10/10 存续）；E2 `0.9s`；Stage 4 **`K=4/4`**（53+100 步，P95 **`1.36ms`**，2,126 req 0 错） | 突破 10 实体 4 子系统集团级规模，库存 `50→150→140→100` 原子闭环 |
| **轨道 B（`deepseek-harness`）** | 未经真机边界审计，存在 9 项缺陷（TB-1..9） | 真机 0 mock 跑通 `single-guided` (`46.64s`) 与 `workflow-dag` (`221.08s`)；8 实体 DAG `12` 任务/`25` 边/`7` 波次/`Γ=62/62`；Epoch 5 根治 **TB-1/2/3/4/8** + 清理 TB-9 | [overnight-epoch5.test.mjs](file:///e:/AISEP_New/code/kernel/test/overnight-epoch5.test.mjs) **4/4 PASS**（TB-5/6/7 留作下阶段边界） |
| **全量 `npm test`（`code/`）** | 存在 81+ 历史/迁移失败项及并发关库崩 | **EXIT=0，`1231/1231 PASS`（0 FAIL, 0 SKIP）**，耗时 `77.79s`（Kernel/Server `1133/1133` + 前端构建 `4.19s` + Studio 单测 `98/98`） | 中途拦截并根治 Windows/Node 24 `worker.mjs` 并发退库 `0xC0000409` |
| **前端生产构建 & 真 Chromium 双分辨率终审** | D1/D2/D3/D6/D7/D8/D9 未闭环 | `npm run build` **0 错 / `4.28s` / `4655` 模块**；隔离 `:4339` 1440×900 & 1280×800 **ALL PASS**（0 console/pageerror/4xx5xx、0px 溢出、0 碰撞、0 越权）；`:4318` `HTTP 200` | 附 1440×900 工作台与蓝图全窗口终审截图（见第 5 节索引） |

---

## 3. 论文级实证对照精华（AISEP vs 裸 DeepSeek Flash + 轨道 B 实测边界）

### 3.1 受控双臂 A/B 实测核心数据（1-to-1 精确数字）

在 **完全相同的 3 档中文原话（V1 + E1）**、**同一实时模型 `deepseek-flash`（0 mock / 0 缓存）**、**同一 50 条黑盒 HTTP 裁判** 下完成双臂评测；裸基线配置为强基线（原生 `reasoningEffort: "high"`、清晰共享 REST 规范、最多 2 轮自动报错修复、同 SQLite 文件 E1 演化）。原始数据见 [results-raw.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/results-raw.json) 与 [ab-summary.md](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/ab-summary.md)。

| 指标类别 | AISEP（全栈 Studio + Stage 4 `kernel-native`） | 裸 `deepseek-flash` 强基线（纯后端 REST） | 诚实对比与解读 |
| :--- | :---: | :---: | :--- |
| **黑盒功能 & 隔离通过率（最终干净 run）** | **`50/50`**（100.0%，0 越权 / 0 原子失败） | **`50/50`**（100.0%，0 越权 / 0 原子失败） | 先导 run 中裸基线 Tier 2 曾现真实隐私泄密（`T2-V1-16` HTTP 200 漏 `review_note`）；AISEP Tier 3 曾现 1 次编译期拦截 `409 CONTRACT_INVALID`（不放行不合法契约） |
| **V1 冷启动合计（3 档）** | **`570.28s`** / `16` calls / `3` 内部重试 / **`287,038` tok** | **`123.85s`** / `3` calls / `0` 重试 / **`52,364` tok** | 冷启动阶段 AISEP 耗时 `4.60×`、Token `5.48×`（含产品复核、契约、盲测、UI 与 Plan Gate） |
| **E1 增量演化合计（3 档）** | **`82.37s`** / `8` calls / `1` 内部重试 / **`91,744` tok** | **`41.75s`** / `3` calls / `0` 重试 / **`39,955` tok** | **增量演化大幅贴近基线**：Tier 3 E1 仅 **`23.03s` / `16,584` tok** vs 裸基线 **`11.76s` / `12,513` tok** |
| **总计（3 档 V1 + E1）** | **`652.65s`** / `24` calls / `4` 内部重试 / **`378,782` tok** | **`165.60s`** / `6` calls / `0` 重试 / **`92,319` tok** | **诚实代价：总耗时 `3.94×`、总 Token `4.10×`**；全程 **0 误澄清**，Tier 2/3 V1 含 `2` 次 Plan Gate 确认 |
| **独立进程冷启动 / 裁判 P95** | `407.36–442.46ms` / `8.92–10.05ms` | `105.39–151.34ms` / `3.05–10.07ms` | AISEP 因隔离 `worker.mjs` 线程多 ~280ms 启动开销，请求 P95 均 `< 10.1ms` |
| **交付物与独立验收门禁** | **全栈 UI + 加盐 `scrypt` / `HttpOnly` Cookie 认证 + `acceptance.mjs` 6/6 PASS（最高 1,460 req / 0% 5xx）+ 事务升级迁移（加密 proof / 全量备份 / 0 FK 错）** | 单文件纯后端脚本（信任明文可伪造 `X-Actor`/`X-Role` 请求头、无前端 UI、无内置验收与事务升级工具） | AISEP 的 4× 前期开销换取的是**确定性内核执行、结构化隐私/权限保证、独立自动化验收与可验证升版迁移** |

### 3.2 轨道 B（`deepseek-harness` + `workflow-dag`）实测边界划分

- **已实测跑通（0 mock，本机 `DeepSeek Harness.exe v0.3.0-rc.1`）**：
  - `single-guided`（`kernel-backed`，2 实体）：**PASS**，`46.64s`（0 修复），`572,721` tokens，实改 `ui/index.html`，`acceptance.mjs` `K=3/3`；
  - `workflow-dag`（`kernel-backed`，1 实体 7 节点 / 6 波次）：**PASS**，`221.08s`，`acceptance.mjs` `K=3/3`；
  - 8 实体 Mega-ERP `p_20261228_796a40` DAG 编译：**12 TaskContract、25 条 6 族边、7 无环波次、`Γ=62/62`、9 技能 259 KB**，`aisep-release/1` `verified`。
- **Epoch 5 已修复并单测验证（`overnight-epoch5.test.mjs` 4/4 PASS）**：
  - **TB-1**：Studio 导出账本正确读取 `handoff.workflow` 并映射任务状态 / 技能 / 波次；
  - **TB-2**：`workflow-dag` 完整聚合各波次 token 用量并写入 `handoff/harness-receipt.json`；
  - **TB-3**：Track B 验证通过后原子重封 `release-manifest.json` 并落盘新哈希 `checks/acceptance.json`（失败时严禁重封）；
  - **TB-4**：修复 `workflow-compiler.mjs` `routed?.owner` 技能归属（不再全员退化为 `delivery-worker`）；
  - **TB-8 / TB-9**：修复 `catalogs.mjs` `TASK-ARCH-002` 拼写与历史单测陈旧断言。
- **剩余待做项（诚实界定，未宣称完成）**：
  - **TB-5**：`server/index.mjs`（认 `dsh` CLI）与 `deepseek-harness-runner.mjs`（仅启动 Desktop `DeepSeek Harness.exe`）的探测/启动路径对齐；
  - **TB-6**：`full-stack-spec` 策略的交接契约与 `tests/acceptance.mjs` 验收入口解耦（保留 ESM 导出或纯黑盒外部 HTTP 模式）；
  - **TB-7**：`kernel-backed` + `workflow-dag` 跳过已冻结的后端内核节点（`TASK-DEV-001/002` 等），避免重复拉起 DSH 进程白耗 `124.9s`；
  - **其他边界**：`codex-cli` / `claude-code` / `antigravity-agent` 当前仍为 `planned` 占位桩；Stage 4 对 `execution-core.mjs` 的 `createSharedWorkspace` / `inheritPreservedArtifacts` 尚未统一接入。

---

## 4. 仍存在的硬边界 & 待项目负责人拍板的 Top 3 决策

**当前诚实硬边界**：(1) 极简单人应用冷启动仍需 `91–132s`（显著慢于裸模型单次直出）；(2) 轨道 B 仍余 TB-5/6/7 与外部 CLI 桩未闭环；(3) 复杂 6+ 实体系统在单次 LLM 采样下仍存在低概率瞬时 `409 CONTRACT_INVALID`（工作版保留可安全重试，需持续观察分布）。

### 决策 1：单人极简工具冷启动提速（是否精简双轮 `reviewProduct`？）
- **背景证据**：Case C 跳过 `plan-gate` 后冷启动仍需 **`132.4s`**（其中双轮 `reviewProduct` 占 **`37.3s`**）；Tier 1 在 A/B 对照中亦需 **`91.37s`**（裸基线 `38.02s`）。
- **选项 A（推荐）**：设立严格确定性低风险门槛（`角色 = 1` 且 `实体 <= 2` 且无跨实体账务/隐私隔离约束），仅对命中该门槛的首轮需求启用**单轮轻量复核**（保留完整独立 `expectation` 验收；一旦 E1 演进引入多角色/复杂规则即自动恢复双轮审查），目标将极简冷启动压进 `< 60s`。
  - *后果*：单人轻工具冷启动体验提速 ~35–45%，Token 显著下降；边界风险由独立契约编译与 `expectation` 兜底，不会削弱多角色/高风险系统审查强度。
- **选项 B**：全档位坚持双轮 `reviewProduct`。
  - *后果*：架构零分支，但单人极简场景在用户体感与论文小规模对比表上持续处于 2.4×–3.5× 耗时劣势。

### 决策 2：轨道 B 剩余项（`TB-5 / TB-6 / TB-7`）下一阶段优先级
- **背景证据**：Epoch 5 已清零 TB-1/2/3/4/8；剩余 `TB-7` 单项即可消除 `workflow-dag` 下对冻结后端节点重复拉起 DSH 白耗的 **`124.9s`**，`TB-5` 关系跨机可用性，`TB-6` 仅影响 `full-stack-spec` 自由重写模式。
- **选项 A（推荐）**：按 **`TB-7 → TB-5 → TB-6`** 顺序分步推进——先落地 `TB-7` 把 8 实体 Mega-ERP 的 `workflow-dag` 预计耗时从 8–12 分钟压至 2–3 分钟，随即补 `TB-5` 消除仅装 `dsh` CLI 机器的“UI 显绿点击报错”部署坑，`TB-6` 视论文是否需要 `full-stack-spec` 实验再启动。
  - *后果*：投入产出比最高，短周期内可产出完整的 8 实体轨道 B 真机端到端数据。
- **选项 B**：打包一次做完 `TB-5/6/7` 并补齐 `execution-core.mjs` 共享工作区统一接入后再验证。
  - *后果*：架构最完整，但会占用额外 1–2 个开发周期并推迟论文素材定稿。
- **选项 C**：暂缓轨道 B 剩余项，集中资源推进 Track A 论文撰写与主提案更新。
  - *后果*：Track A 进度最快，但轨道 B 在多实体 `workflow-dag` 上仍受 125s+ 无效开销拖累。

### 决策 3：是否触发主提案更新至 `v11` 并确定 `:4318` 永久演示项目组合
- **背景证据**：现行主提案为 [2026-12-26-aisep-proposal-v10.md](file:///e:/AISEP_New/proposal/2026-12-26-aisep-proposal-v10.md)；本轮已产出一手 A/B 实证、4 类跨域 + 10 实体规模突破、轨道 B 真机边界及 `1231/1231` 全绿发布门禁，已构成研究判断与实验结论的实质更新。
- **选项 A（推荐）**：按协作约定重写主提案至 **`v11`**（并归档/回收 `v10`）；在 `:4318` 保留 `p_20261228_796a40`（8 实体经典基线）的同时，新增 **Case B（学术期刊双向盲审隐私隔离）** 作为高区分度永久演示项目（直击裸基线先导运行暴露的跨主体泄密反例），并按周会展示需求补充导入 **Case D（10 实体 4 子系统集团 ERP）** 展示规模上限。
  - *后果*：周会汇报与论文实验可直接引用最新 `v11` 与真机可点项目，无需另建演示页。
- **选项 B**：暂维持 `v10`，待决策 1（`< 60s` 极简提速）与决策 2（`TB-7` 落地）完成后一次性换版 `v11`，`:4318` 暂不新增项目。
  - *后果*：减少一次主提案重写，但 `v10` 中的实验数据与当前工程现状存在一轮滞后。

---

## 5. 完整可复现证据索引表

| 证据类别 | 文件与可点击链接 | 说明 |
| :--- | :--- | :--- |
| **晨间总战报（本文）** | [2026-12-29-overnight-report.md](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-report.md) | 3 分钟验货总览、Epoch 0–5 演化曲线、A/B 精华与 Top 3 决策 |
| **通宵逐轮实证日志** | [2026-12-29-overnight-log.md](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-log.md) | Epochs 0–4 全过程时间线、根因拆解与反例复盘 |
| **论文级 A/B 对照报告** | [ab-summary.md](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/ab-summary.md) | 3 档 V1+E1 AISEP vs 裸 DeepSeek Flash 1-to-1 量化总表与优劣剖析 |
| **A/B 原始实测数据** | [results-raw.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/results-raw.json) | 100 条黑盒 HTTP 断言、Token 细分、耗时、`K` 指标与升级迁移统计 |
| **A/B 可复现评测脚本** | [run-ab-eval.mjs](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/run-ab-eval.mjs) | 隔离端口/临时目录一键复现脚本（0 改动源码，0 触碰 `:4318`） |
| **轨道 B 边界审计报告** | [track-b-audit.md](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/track-b-audit.md) | `deepseek-harness` 真机 Probe B1/B2、8 实体 DAG 编译与 TB-1..9 审计 |
| **轨道 B 结构化实证** | [track-b-audit.json](file:///e:/AISEP_New/proposal/evidence/2026-12-29-overnight-eval/track-b-audit.json) | Probe B1/B2 与 Mega-ERP DAG 编译全量原始 JSON |
| **Epoch 5 终审门禁回执** | [epoch5-release-gate.json](file:///C:/Users/MoreYoung/.gemini/antigravity/brain/9eee1095-24a0-4294-8329-9ac6fa92b64b/scratch/epoch5-release-gate.json) | 门禁 1–4 实测 JSON（`1231/1231 PASS`、构建、Chromium 双分辨率、`:4318`） |
| **终审截图 · 工作台 (1440×900)** | [final-1440x900-workbench.png](file:///C:/Users/MoreYoung/.gemini/antigravity/brain/3d60906a-4192-4fe0-8f63-9c793ae2532b/final-1440x900-workbench.png) | 真 Chromium 1440×900 三栏工作台、顶栏 `已导出 V2` 与原生原型终审 |
| **终审截图 · 项目蓝图 (1440×900)** | [final-1440x900-blueprint.png](file:///C:/Users/MoreYoung/.gemini/antigravity/brain/3d60906a-4192-4fe0-8f63-9c793ae2532b/final-1440x900-blueprint.png) | 真 Chromium 1440×900 8 实体 3 子系统项目模块关系蓝图终审 |
| **回归单测（Epochs 1–5）** | [overnight-epoch1.test.mjs](file:///e:/AISEP_New/code/kernel/test/overnight-epoch1.test.mjs) · [overnight-epoch2.test.mjs](file:///e:/AISEP_New/code/kernel/test/overnight-epoch2.test.mjs) · [overnight-epoch3.test.mjs](file:///e:/AISEP_New/code/kernel/test/overnight-epoch3.test.mjs) · [overnight-epoch5.test.mjs](file:///e:/AISEP_New/code/kernel/test/overnight-epoch5.test.mjs) | 覆盖 D1–D10、多波次 0 重试、RC1–RC12 及 TB-1/2/3/4/8 隔离回归测试 |
| **瘦身内核核心文件** | [pipeline.mjs](file:///e:/AISEP_New/code/kernel/gen/pipeline.mjs) · [ui-pipeline.mjs](file:///e:/AISEP_New/code/kernel/gen/ui-pipeline.mjs) · [contract-helpers.mjs](file:///e:/AISEP_New/code/kernel/gen/contract-helpers.mjs) · [plan-and-revise.mjs](file:///e:/AISEP_New/code/kernel/gen/plan-and-revise.mjs) | 一核两态重构后的 830 行主管线及拆分模块 |
| **现行主提案（对照基准）** | [2026-12-26-aisep-proposal-v10.md](file:///e:/AISEP_New/proposal/2026-12-26-aisep-proposal-v10.md) | 当前 `v10` 主提案，供决策 3 评估升级 `v11` |
